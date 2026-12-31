import type { FeedConfig } from '../../config.js';
import { transaction, type Db } from '../../core/db.js';
import { HttpError } from '../../core/http.js';
import { log } from '../../core/log.js';
import { germanText, parseMessage, say, type Message } from '../../core/messages.js';
import { nowIso } from '../../core/time.js';
import { canonicalItemUrl } from '../../core/url.js';
import { FetchError, safeFetch, type FetchOptions, type Fetcher } from './net.js';
import { parseOpml } from './opml.js';
import { dedupKey, FeedParseError, parseFeed, type ParsedFeed, type ParsedItem } from './parser.js';
import { safeHttpUrl, truncate } from './sanitize.js';
import {
  channelFeedFallback,
  isShortsLink,
  isYouTubeUrl,
  preferLongFormFeed,
  resolveYouTubeFeed,
  YouTubeResolveError,
} from './youtube.js';

export const FEED_TYPES = ['news', 'video', 'podcast'] as const;
export type FeedType = (typeof FEED_TYPES)[number];

export const BOOKMARK_EXPIRY_OPTIONS = [7, 14, 30, null] as const;
export type BookmarkExpiryDays = (typeof BOOKMARK_EXPIRY_OPTIONS)[number];
export const DEFAULT_BOOKMARK_EXPIRY_DAYS: BookmarkExpiryDays = 14;

export interface BookmarkSettings {
  bookmarkExpiryDays: BookmarkExpiryDays;
}

export interface FeedSource {
  id: number;
  title: string;
  url: string;
  siteUrl: string | null;
  type: FeedType;
  lastFetchedAt: string | null;
  /** German; `lastErrorDetail` has the same for other languages, unless it was stored before 0.37. */
  lastError: string | null;
  lastErrorDetail: Message | null;
  createdAt: string;
  itemCount: number;
  unreadCount: number;
}

export interface FeedItem {
  id: number;
  sourceId: number;
  sourceTitle: string;
  /** Feed address of the source, so clients can hand a podcast to a podcast app. */
  sourceUrl: string;
  type: FeedType;
  title: string;
  url: string | null;
  summary: string;
  publishedAt: string | null;
  fetchedAt: string;
  read: boolean;
  bookmarked: boolean;
  bookmarkExpiresAt: string | null;
  bookmarkExpired: boolean;
  /** Same-origin address of the entry's picture (served from the image cache), or `null`. */
  imageUrl: string | null;
}

export interface ItemFilter {
  type?: FeedType;
  unread?: boolean;
  bookmarked?: boolean;
  expiredBookmarks?: boolean;
  sourceId?: number;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface ItemStatePatch {
  read?: boolean;
  bookmarked?: boolean;
  /**
   * Controls bookmark expiry while bookmarked:
   * - `'extend'`: reset expiry from now using the current default (or `null` when Off).
   * - `'permanent'`: clear expiry (`null`, never expires).
   * - ISO timestamp string or `null`: set an explicit expiry (used for undo restore).
   */
  bookmarkExpiry?: 'extend' | 'permanent' | string | null;
}

export interface ExpiredBookmarksSummary {
  items: FeedItem[];
  total: number;
  defaultExpiryDays: BookmarkExpiryDays;
}

export type FeedsCockpitSummary = Record<FeedType, { items: FeedItem[]; unreadCount: number }> & {
  expiredBookmarks: ExpiredBookmarksSummary;
};

export interface RefreshResult {
  refreshed: number;
  failed: number;
  newItems: number;
}

export interface OpmlImportResult {
  added: number;
  skipped: number;
  invalid: number;
}

interface SourceRow {
  id: number;
  title: string;
  url: string;
  site_url: string | null;
  type: FeedType;
  type_auto: number;
  etag: string | null;
  last_modified: string | null;
  last_fetched_at: string | null;
  last_attempt_at: string | null;
  last_error: string | null;
  last_error_detail: string | null;
  created_at: string;
  item_count?: number;
  unread_count?: number;
}

interface ItemRow {
  id: number;
  source_id: number;
  source_title: string;
  source_url: string;
  type: FeedType;
  title: string;
  url: string | null;
  summary: string;
  published_at: string | null;
  fetched_at: string;
  is_read: number;
  is_bookmarked: number;
  bookmark_expires_at: string | null;
  image_url: string | null;
  source_image_url: string | null;
}

/** Only while it matches the text: an older version, after going back to it, writes nothing but the text. */
function errorDetail({ last_error: text, last_error_detail: stored }: SourceRow): Message | null {
  const detail = stored ? parseMessage(JSON.parse(stored)) : undefined;
  return detail && germanText(detail) === text ? detail : null;
}

function toSource(row: SourceRow): FeedSource {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    siteUrl: row.site_url,
    type: row.type,
    lastFetchedAt: row.last_fetched_at,
    lastError: row.last_error,
    lastErrorDetail: errorDetail(row),
    createdAt: row.created_at,
    itemCount: row.item_count ?? 0,
    unreadCount: row.unread_count ?? 0,
  };
}

/** Original picture URL of an item: its own, or the channel cover for podcast episodes. */
function originalImage(row: Pick<ItemRow, 'type' | 'image_url' | 'source_image_url'>): string | null {
  return row.image_url ?? (row.type === 'podcast' ? row.source_image_url : null);
}

function toItem(row: ItemRow, now: string): FeedItem {
  const bookmarked = row.is_bookmarked === 1;
  const bookmarkExpiresAt = bookmarked ? row.bookmark_expires_at : null;
  return {
    id: row.id,
    sourceId: row.source_id,
    sourceTitle: row.source_title,
    sourceUrl: row.source_url,
    type: row.type,
    title: row.title,
    url: row.url,
    summary: row.summary,
    publishedAt: row.published_at,
    fetchedAt: row.fetched_at,
    read: row.is_read === 1,
    bookmarked,
    bookmarkExpiresAt,
    bookmarkExpired: bookmarked && bookmarkExpiresAt !== null && bookmarkExpiresAt <= now,
    imageUrl: originalImage(row) ? `/api/v1/feeds/items/${row.id}/image` : null,
  };
}

// CROSS JOIN makes SQLite walk the items (newest first, by index) and look up each source, never the reverse.
const ITEM_SELECT = `
  SELECT i.id, i.source_id, s.title AS source_title, s.url AS source_url, s.type, i.title, i.url, i.summary,
         i.published_at, i.fetched_at, i.is_read, i.is_bookmarked, i.bookmark_expires_at,
         i.image_url, s.image_url AS source_image_url
  FROM feed_items i CROSS JOIN feed_sources s ON s.id = i.source_id`;

const SOURCE_SELECT = `
  SELECT s.*, COUNT(i.id) AS item_count, COALESCE(SUM(i.is_read = 0), 0) AS unread_count
  FROM feed_sources s LEFT JOIN feed_items i ON i.source_id = s.id`;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Unread, non-bookmarked items are deleted this long after they were fetched. */
export const UNREAD_RETENTION_DAYS = 90;

type FetchedFeed =
  | { notModified: true }
  | { notModified: false; feed: ParsedFeed; etag: string | null; lastModified: string | null };

/** Maps fetch and parse failures to a short message (safe to store and show). */
function describeFeedError(error: unknown): Message {
  if (error instanceof YouTubeResolveError) return say('youtube_unresolved');
  if (error instanceof FeedParseError) return say('feed_not_a_feed');
  if (error instanceof FetchError) {
    switch (error.reason) {
      case 'blocked':
        return say('feed_blocked');
      case 'timeout':
        return say('feed_timeout');
      case 'too_large':
        return say('feed_too_large');
      case 'redirects':
        return say('feed_redirects');
      case 'scheme':
        return say('feed_scheme');
      case 'status':
        return say('feed_status', { status: error.status ?? '?' });
      default:
        return say('feed_network');
    }
  }
  return say('feed_failed');
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export class FeedService {
  private readonly db: Db;
  private readonly config: FeedConfig;
  private readonly fetcher: Fetcher;
  private running: Promise<RefreshResult> | undefined;
  private queued: Promise<RefreshResult> | undefined;

  constructor(db: Db, config: FeedConfig, fetcher: Fetcher = safeFetch) {
    this.db = db;
    this.config = config;
    this.fetcher = fetcher;
  }

  private fetchOptions(headers?: Record<string, string>): FetchOptions {
    return {
      allowPrivate: this.config.allowPrivateUrls,
      timeoutMs: this.config.fetchTimeoutMs,
      maxBytes: this.config.maxBytes,
      headers,
    };
  }

  // ---- Sources -------------------------------------------------------------

  listSources(): FeedSource[] {
    const rows = this.db
      .prepare(`${SOURCE_SELECT} GROUP BY s.id ORDER BY s.type, s.title COLLATE NOCASE`)
      .all() as unknown as SourceRow[];
    return rows.map(toSource);
  }

  getSource(id: number): FeedSource | undefined {
    const row = this.db.prepare(`${SOURCE_SELECT} WHERE s.id = ? GROUP BY s.id`).get(id) as SourceRow | undefined;
    return row ? toSource(row) : undefined;
  }

  private sourceRow(id: number): SourceRow | undefined {
    return this.db.prepare('SELECT * FROM feed_sources WHERE id = ?').get(id) as SourceRow | undefined;
  }

  private requireSourceRow(id: number): SourceRow {
    const row = this.sourceRow(id);
    if (!row) throw new HttpError(404, 'source_not_found');
    return row;
  }

  /** Validates the URL and resolves YouTube channel URLs to their RSS feed. */
  async normalizeUrl(raw: string): Promise<string> {
    const valid = safeHttpUrl(raw);
    if (!valid) throw new HttpError(400, 'invalid_url');
    const url = new URL(valid);
    if (url.username || url.password) throw new HttpError(400, 'invalid_url', say('url_credentials'));
    if (!isYouTubeUrl(url, this.config.youtubeBaseUrl)) return url.toString();
    try {
      return await resolveYouTubeFeed(url, this.config.youtubeBaseUrl, this.fetcher, this.fetchOptions());
    } catch (error) {
      throw new HttpError(422, 'youtube_unresolved', describeFeedError(error));
    }
  }

  /**
   * Fetches and parses a feed. YouTube Shorts are always dropped; if a long-form
   * YouTube feed is gone (404), the channel feed is fetched instead.
   */
  private async fetchFeed(url: string, row?: SourceRow): Promise<FetchedFeed> {
    let fetched: FetchedFeed;
    try {
      fetched = await this.fetchFeedOnce(url, row);
    } catch (error) {
      const fallback = channelFeedFallback(url, this.config.youtubeBaseUrl);
      if (!fallback || !(error instanceof FetchError && error.status === 404)) throw error;
      fetched = await this.fetchFeedOnce(fallback);
    }
    if (!fetched.notModified && isYouTubeUrl(new URL(url), this.config.youtubeBaseUrl)) {
      fetched.feed.items = fetched.feed.items.filter((item) => !isShortsLink(item.link));
    }
    return fetched;
  }

  private async fetchFeedOnce(url: string, row?: SourceRow): Promise<FetchedFeed> {
    const headers: Record<string, string> = {};
    if (row?.last_fetched_at && row.etag) headers['If-None-Match'] = row.etag;
    if (row?.last_fetched_at && row.last_modified) headers['If-Modified-Since'] = row.last_modified;
    const response = await this.fetcher(url, this.fetchOptions(headers));
    if (response.status === 304) return { notModified: true };
    if (response.status < 200 || response.status >= 300) throw new FetchError('status', 'Bad status', response.status);
    const header = (name: string) => {
      const value = response.headers[name];
      return typeof value === 'string' ? truncate(value, 200) : null;
    };
    return {
      notModified: false,
      feed: parseFeed(response.body, response.url),
      etag: header('etag'),
      lastModified: header('last-modified'),
    };
  }

  private detectType(url: string, feed?: ParsedFeed, hint = ''): FeedType {
    if (isYouTubeUrl(new URL(url), this.config.youtubeBaseUrl)) return 'video';
    if (feed?.isPodcast || /podcast/.test(hint)) return 'podcast';
    if (/youtube|video/.test(hint)) return 'video';
    return 'news';
  }

  private assertUniqueUrl(url: string, exceptId?: number): void {
    const row = this.db.prepare('SELECT id FROM feed_sources WHERE url = ?').get(url) as { id: number } | undefined;
    if (row && row.id !== exceptId) throw new HttpError(409, 'duplicate_source');
  }

  /** Subscribes to a feed: resolves YouTube URLs, fetches once and stores the items. */
  async addSource(input: { url: string; type?: FeedType; title?: string }): Promise<FeedSource> {
    const url = await this.normalizeUrl(input.url);
    this.assertUniqueUrl(url);
    let fetched: FetchedFeed;
    try {
      fetched = await this.fetchFeed(url);
    } catch (error) {
      throw new HttpError(422, 'feed_unavailable', describeFeedError(error));
    }
    if (fetched.notModified) throw new HttpError(422, 'feed_unavailable', say('feed_failed'));
    const { feed, etag, lastModified } = fetched;
    const now = nowIso();
    const id = transaction(this.db, () => {
      this.assertUniqueUrl(url);
      const result = this.db
        .prepare(
          `INSERT INTO feed_sources (title, url, site_url, type, type_auto, etag, last_modified, last_fetched_at, last_attempt_at, created_at, image_url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.title || feed.title,
          url,
          feed.siteUrl,
          input.type ?? this.detectType(url, feed),
          input.type ? 0 : 1,
          etag,
          lastModified,
          now,
          now,
          now,
          feed.image,
        );
      const sourceId = Number(result.lastInsertRowid);
      this.applyItems(sourceId, feed.items, true, now);
      return sourceId;
    });
    return this.getSource(id)!;
  }

  async updateSource(id: number, input: { title?: string; type?: FeedType; url?: string }): Promise<FeedSource> {
    const row = this.requireSourceRow(id);
    let url = row.url;
    if (input.url !== undefined) {
      url = await this.normalizeUrl(input.url);
      this.assertUniqueUrl(url, id);
    }
    const urlChanged = url !== row.url;
    this.db
      .prepare(
        `UPDATE feed_sources SET title = ?, type = ?, type_auto = ?, url = ?,
           etag = CASE WHEN ? THEN NULL ELSE etag END,
           last_modified = CASE WHEN ? THEN NULL ELSE last_modified END,
           last_fetched_at = CASE WHEN ? THEN NULL ELSE last_fetched_at END,
           last_error = CASE WHEN ? THEN NULL ELSE last_error END
         WHERE id = ?`,
      )
      .run(
        input.title || row.title,
        input.type ?? row.type,
        input.type ? 0 : row.type_auto,
        url,
        urlChanged ? 1 : 0,
        urlChanged ? 1 : 0,
        urlChanged ? 1 : 0,
        urlChanged ? 1 : 0,
        id,
      );
    if (urlChanged) await this.refreshSource(id);
    return this.getSource(id)!;
  }

  deleteSource(id: number): void {
    this.requireSourceRow(id);
    this.db.prepare('DELETE FROM feed_sources WHERE id = ?').run(id);
  }

  /** Imports feed outlines from OPML without fetching; new sources are refreshed afterwards. */
  importOpml(text: string): OpmlImportResult {
    let parsed: ReturnType<typeof parseOpml>;
    try {
      parsed = parseOpml(text);
    } catch {
      throw new HttpError(422, 'invalid_opml');
    }
    const result: OpmlImportResult = { added: 0, skipped: 0, invalid: parsed.invalid };
    const now = nowIso();
    transaction(this.db, () => {
      const exists = this.db.prepare('SELECT 1 FROM feed_sources WHERE url = ?');
      const insert = this.db.prepare(
        `INSERT INTO feed_sources (title, url, type, type_auto, created_at) VALUES (?, ?, ?, 1, ?)`,
      );
      for (const entry of parsed.entries) {
        const url = preferLongFormFeed(entry.url, this.config.youtubeBaseUrl);
        if (exists.get(url)) {
          result.skipped++;
          continue;
        }
        insert.run(entry.title ?? new URL(url).hostname, url, this.detectType(url, undefined, entry.hint), now);
        result.added++;
      }
    });
    return result;
  }

  // ---- Refresh -------------------------------------------------------------

  /**
   * Inserts unseen items, skipping articles whose normalized URL already exists
   * (or was seen) in another source. On first subscribe only the newest
   * `firstSubscribeUnread` items stay unread; older archive items are stored as read.
   * Stored items that are still in the feed get their picture filled in if they had none.
   * Must run inside a transaction.
   */
  private applyItems(sourceId: number, items: ParsedItem[], firstSubscribe: boolean, now: string): number {
    const ordered = items.map((item, index) => ({ item, index }));
    if (firstSubscribe) {
      ordered.sort((a, b) => {
        const pa = a.item.publishedAt ?? '';
        const pb = b.item.publishedAt ?? '';
        return pa === pb ? a.index - b.index : pa < pb ? 1 : -1;
      });
    }
    const seen = this.db.prepare('SELECT 1 FROM feed_seen_items WHERE source_id = ? AND dedup_key = ?');
    const seenInOtherSource = this.db.prepare(
      `SELECT 1 FROM feed_items WHERE canonical_url = ? AND source_id != ?
       UNION ALL
       SELECT 1 FROM feed_seen_items WHERE canonical_url = ? AND source_id != ?
       LIMIT 1`,
    );
    const insertSeen = this.db.prepare(
      'INSERT OR IGNORE INTO feed_seen_items (source_id, dedup_key, seen_at, canonical_url) VALUES (?, ?, ?, ?)',
    );
    const insertItem = this.db.prepare(
      `INSERT OR IGNORE INTO feed_items (source_id, dedup_key, title, url, canonical_url, summary, published_at, fetched_at, is_read, image_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const fillImage = this.db.prepare(
      'UPDATE feed_items SET image_url = ? WHERE source_id = ? AND dedup_key = ? AND image_url IS NULL',
    );
    const keys = new Set<string>();
    let inserted = 0;
    for (const { item } of ordered) {
      const key = dedupKey(item);
      if (keys.has(key)) continue;
      keys.add(key);
      if (seen.get(sourceId, key)) {
        if (item.image) fillImage.run(item.image, sourceId, key);
        continue;
      }
      const canonical = canonicalItemUrl(item.link);
      if (canonical && seenInOtherSource.get(canonical, sourceId, canonical, sourceId)) {
        insertSeen.run(sourceId, key, now, null);
        continue;
      }
      const read = firstSubscribe && inserted >= this.config.firstSubscribeUnread ? 1 : 0;
      insertItem.run(sourceId, key, item.title, item.link, canonical, item.summary, item.publishedAt, now, read, item.image);
      insertSeen.run(sourceId, key, now, canonical);
      inserted++;
    }
    return inserted;
  }

  /** Fetches one source. Errors are stored on the source, never thrown. Returns new item count or -1 on failure. */
  async refreshSource(id: number): Promise<number> {
    const row = this.sourceRow(id);
    if (!row) return 0;
    const startUrl = row.url;
    const now = nowIso();
    this.db.prepare('UPDATE feed_sources SET last_attempt_at = ? WHERE id = ?').run(now, id);
    try {
      const fetched = await this.fetchFeed(startUrl, row);
      const current = this.sourceRow(id);
      // Discard the response if the source was deleted or its URL changed while fetching.
      if (!current || current.url !== startUrl) return 0;
      return transaction(this.db, () => {
        if (fetched.notModified) {
          this.db.prepare('UPDATE feed_sources SET last_fetched_at = ?, last_error = NULL WHERE id = ?').run(now, id);
          return 0;
        }
        const firstSubscribe = current.last_fetched_at === null;
        const added = this.applyItems(id, fetched.feed.items, firstSubscribe, now);
        const type = firstSubscribe && current.type_auto ? this.detectType(startUrl, fetched.feed, current.type) : current.type;
        this.db
          .prepare(
            `UPDATE feed_sources SET etag = ?, last_modified = ?, last_fetched_at = ?, last_error = NULL,
               site_url = COALESCE(site_url, ?), type = ?, image_url = ? WHERE id = ?`,
          )
          .run(fetched.etag, fetched.lastModified, now, fetched.feed.siteUrl, type, fetched.feed.image, id);
        return added;
      });
    } catch (error) {
      const message = describeFeedError(error);
      this.db.prepare('UPDATE feed_sources SET last_error = ?, last_error_detail = ? WHERE id = ?').run(germanText(message), JSON.stringify(message), id);
      log.warn('feed refresh failed', { sourceId: id, reason: error instanceof FetchError ? error.reason : 'parse' });
      return -1;
    }
  }

  /**
   * Refreshes all sources, or only those not attempted within the refresh
   * interval (`onlyDue`) or within `maxAgeMs`. Single-flight: concurrent calls never overlap; a call made while
   * a run is active waits for one trailing run.
   */
  refreshAll(options: { onlyDue?: boolean; maxAgeMs?: number; now?: Date } = {}): Promise<RefreshResult> {
    if (this.running) {
      this.queued ??= this.running.then(() => {
        this.queued = undefined;
        return this.refreshAll(options);
      });
      return this.queued;
    }
    this.running = this.runRefresh(options).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  get isRefreshing(): boolean {
    return this.running !== undefined;
  }

  private async runRefresh({
    onlyDue = false,
    maxAgeMs = onlyDue ? this.config.refreshIntervalMs : undefined,
    now = new Date(),
  }: {
    onlyDue?: boolean;
    maxAgeMs?: number;
    now?: Date;
  }): Promise<RefreshResult> {
    const rows = (
      maxAgeMs !== undefined
        ? this.db.prepare('SELECT id, url FROM feed_sources WHERE last_attempt_at IS NULL OR last_attempt_at <= ?').all(new Date(now.getTime() - maxAgeMs).toISOString())
        : this.db.prepare('SELECT id, url FROM feed_sources').all()
    ) as { id: number; url: string }[];

    // Sequential per host, at most four hosts in parallel.
    const byHost = new Map<string, number[]>();
    for (const row of rows) {
      const host = new URL(row.url).host;
      byHost.set(host, [...(byHost.get(host) ?? []), row.id]);
    }
    const groups = [...byHost.values()];
    const result: RefreshResult = { refreshed: 0, failed: 0, newItems: 0 };
    const worker = async () => {
      for (let group = groups.shift(); group; group = groups.shift()) {
        for (const id of group) {
          const added = await this.refreshSource(id);
          if (added < 0) result.failed++;
          else {
            result.refreshed++;
            result.newItems += added;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, groups.length) }, worker));
    return result;
  }

  /**
   * Deletes non-bookmarked items: read ones fetched more than `retentionDays` ago, unread ones after
   * `UNREAD_RETENTION_DAYS` (never sooner than read ones).
   * Their tombstones stay until the source is deleted, so they are never re-inserted as unread.
   */
  pruneRetention(now: Date = new Date()): { items: number } {
    const cutoff = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
    const items = this.db
      .prepare('DELETE FROM feed_items WHERE is_bookmarked = 0 AND fetched_at < CASE is_read WHEN 1 THEN ? ELSE ? END')
      .run(cutoff(this.config.retentionDays), cutoff(Math.max(UNREAD_RETENTION_DAYS, this.config.retentionDays))).changes;
    return { items: Number(items) };
  }

  /** Original picture URL of an item (its own or, for podcasts, the channel cover). */
  itemImageSource(id: number): string | null {
    const row = this.db
      .prepare('SELECT s.type, i.image_url, s.image_url AS source_image_url FROM feed_items i JOIN feed_sources s ON s.id = i.source_id WHERE i.id = ?')
      .get(id) as Pick<ItemRow, 'type' | 'image_url' | 'source_image_url'> | undefined;
    if (!row) throw new HttpError(404, 'item_not_found');
    return originalImage(row);
  }

  /** All picture URLs still referenced by stored items, so the image cache can drop the rest. */
  imageSourcesInUse(): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT image_url AS url FROM feed_items WHERE image_url IS NOT NULL
         UNION SELECT image_url FROM feed_sources WHERE image_url IS NOT NULL AND type = 'podcast'`,
      )
      .all() as { url: string }[];
    return new Set(rows.map((row) => row.url));
  }

  // ---- Settings ------------------------------------------------------------

  getBookmarkSettings(): BookmarkSettings {
    const row = this.db.prepare("SELECT value FROM app_settings WHERE key = 'bookmark_expiry_days'").get() as
      | { value: string }
      | undefined;
    if (!row) return { bookmarkExpiryDays: DEFAULT_BOOKMARK_EXPIRY_DAYS };
    if (row.value === 'off') return { bookmarkExpiryDays: null };
    const parsed = Number(row.value);
    if (parsed === 7 || parsed === 14 || parsed === 30) return { bookmarkExpiryDays: parsed };
    return { bookmarkExpiryDays: DEFAULT_BOOKMARK_EXPIRY_DAYS };
  }

  setBookmarkSettings(input: BookmarkSettings): BookmarkSettings {
    if (!BOOKMARK_EXPIRY_OPTIONS.includes(input.bookmarkExpiryDays)) {
      throw new HttpError(400, 'invalid_field', say('invalid_expiry_days'));
    }
    const stored = input.bookmarkExpiryDays === null ? 'off' : String(input.bookmarkExpiryDays);
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value) VALUES ('bookmark_expiry_days', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(stored);
    return { bookmarkExpiryDays: input.bookmarkExpiryDays };
  }

  private defaultExpiryIso(now: Date): string | null {
    const days = this.getBookmarkSettings().bookmarkExpiryDays;
    return days === null ? null : new Date(now.getTime() + days * DAY_MS).toISOString();
  }

  // ---- Items ---------------------------------------------------------------

  listItems(filter: ItemFilter = {}, now: Date = new Date()): { items: FeedItem[]; total: number } {
    const nowStr = now.toISOString();
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.type) {
      where.push('s.type = ?');
      params.push(filter.type);
    }
    if (filter.unread) where.push('i.is_read = 0');
    if (filter.bookmarked) where.push('i.is_bookmarked = 1');
    if (filter.expiredBookmarks) {
      where.push('i.is_bookmarked = 1 AND i.bookmark_expires_at IS NOT NULL AND i.bookmark_expires_at <= ?');
      params.push(nowStr);
    }
    if (filter.sourceId) {
      where.push('i.source_id = ?');
      params.push(filter.sourceId);
    }
    if (filter.query) {
      where.push(`(i.title LIKE ? ESCAPE '\\' OR i.summary LIKE ? ESCAPE '\\')`);
      const like = `%${escapeLike(filter.query)}%`;
      params.push(like, like);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM feed_items i JOIN feed_sources s ON s.id = i.source_id ${clause}`).get(...params) as {
        n: number;
      }
    ).n;
    if (total === 0) return { items: [], total };
    const expiredFirst = Boolean(filter.bookmarked || filter.expiredBookmarks);
    const orderSql = expiredFirst
      ? `ORDER BY
           CASE WHEN i.is_bookmarked = 1 AND i.bookmark_expires_at IS NOT NULL AND i.bookmark_expires_at <= ? THEN 0 ELSE 1 END ASC,
           CASE WHEN i.is_bookmarked = 1 AND i.bookmark_expires_at IS NOT NULL AND i.bookmark_expires_at <= ? THEN i.bookmark_expires_at ELSE NULL END ASC,
           COALESCE(i.published_at, i.fetched_at) DESC, i.id DESC`
      : `ORDER BY COALESCE(i.published_at, i.fetched_at) DESC, i.id DESC`;
    const orderParams = expiredFirst ? [nowStr, nowStr] : [];
    const rows = this.db
      .prepare(`${ITEM_SELECT} ${clause} ${orderSql} LIMIT ? OFFSET ?`)
      .all(...params, ...orderParams, filter.limit ?? 50, filter.offset ?? 0) as unknown as ItemRow[];
    return { items: rows.map((row) => toItem(row, nowStr)), total };
  }

  getItem(id: number, now: Date = new Date()): FeedItem | undefined {
    const row = this.db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id) as ItemRow | undefined;
    return row ? toItem(row, now.toISOString()) : undefined;
  }

  requireItem(id: number, now: Date = new Date()): FeedItem {
    const item = this.getItem(id, now);
    if (!item) throw new HttpError(404, 'item_not_found');
    return item;
  }

  setItemState(id: number, state: ItemStatePatch, now: Date = new Date()): FeedItem {
    const item = this.requireItem(id, now);
    const nextRead = state.read ?? item.read;
    const nextBookmarked = state.bookmarked ?? item.bookmarked;
    if (!nextBookmarked && state.bookmarkExpiry !== undefined) {
      throw new HttpError(400, 'invalid_field', say('expiry_needs_bookmark'));
    }

    let nextExpiresAt: string | null;
    if (!nextBookmarked) {
      nextExpiresAt = null;
    } else if (state.bookmarkExpiry === 'permanent' || state.bookmarkExpiry === null) {
      nextExpiresAt = null;
    } else if (state.bookmarkExpiry === 'extend') {
      nextExpiresAt = this.defaultExpiryIso(now);
    } else if (typeof state.bookmarkExpiry === 'string') {
      const parsed = Date.parse(state.bookmarkExpiry);
      if (!Number.isFinite(parsed)) {
        throw new HttpError(400, 'invalid_field', say('invalid_expiry_date'));
      }
      nextExpiresAt = new Date(parsed).toISOString();
    } else if (!item.bookmarked) {
      // Newly bookmarked: assign current default expiry.
      nextExpiresAt = this.defaultExpiryIso(now);
    } else {
      // Already bookmarked and bookmarkExpiry omitted (e.g. toggling read): keep existing expiry untouched.
      nextExpiresAt = item.bookmarkExpiresAt;
    }

    this.db
      .prepare('UPDATE feed_items SET is_read = ?, is_bookmarked = ?, bookmark_expires_at = ? WHERE id = ?')
      .run(nextRead ? 1 : 0, nextBookmarked ? 1 : 0, nextExpiresAt, id);
    return this.requireItem(id, now);
  }

  markAllRead(type?: FeedType): number {
    const result = type
      ? this.db
          .prepare('UPDATE feed_items SET is_read = 1 WHERE is_read = 0 AND source_id IN (SELECT id FROM feed_sources WHERE type = ?)')
          .run(type)
      : this.db.prepare('UPDATE feed_items SET is_read = 1 WHERE is_read = 0').run();
    return Number(result.changes);
  }

  /** Newest unread items per type, bounded so one feed type never dominates. */
  recentUnread(perType = 5, now: Date = new Date()): Record<FeedType, { items: FeedItem[]; unreadCount: number }> {
    const result = {} as Record<FeedType, { items: FeedItem[]; unreadCount: number }>;
    for (const type of FEED_TYPES) {
      const { items, total } = this.listItems({ type, unread: true, limit: perType }, now);
      result[type] = { items, unreadCount: total };
    }
    return result;
  }

  /** Summary for the `Heute` cockpit: newest unread items per type plus expired bookmarks. */
  cockpitSummary(perType = 5, expiredLimit = 5, now: Date = new Date()): FeedsCockpitSummary {
    const unread = this.recentUnread(perType, now);
    const expired = this.listItems({ expiredBookmarks: true, limit: expiredLimit }, now);
    return {
      ...unread,
      expiredBookmarks: {
        items: expired.items,
        total: expired.total,
        defaultExpiryDays: this.getBookmarkSettings().bookmarkExpiryDays,
      },
    };
  }
}
