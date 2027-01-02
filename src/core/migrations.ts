import type { DatabaseSync } from 'node:sqlite';
import { canonicalItemUrl } from './url.js';

export interface Migration {
  version: number;
  sql: string;
  run?: (db: DatabaseSync) => void;
}

/**
 * Forward-only schema migrations. Never edit a released migration; add a new one.
 * Each runs in its own transaction and bumps `PRAGMA user_version`.
 */
export const migrations: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE tasks (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        note TEXT,
        due_date TEXT,
        category TEXT,
        done INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX tasks_open_due ON tasks (done, due_date);

      CREATE TABLE feed_sources (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL UNIQUE,
        site_url TEXT,
        type TEXT NOT NULL CHECK (type IN ('news', 'video', 'podcast')),
        type_auto INTEGER NOT NULL DEFAULT 0,
        etag TEXT,
        last_modified TEXT,
        last_fetched_at TEXT,
        last_attempt_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE feed_items (
        id INTEGER PRIMARY KEY,
        source_id INTEGER NOT NULL REFERENCES feed_sources (id) ON DELETE CASCADE,
        dedup_key TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT,
        summary TEXT NOT NULL DEFAULT '',
        published_at TEXT,
        fetched_at TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        is_bookmarked INTEGER NOT NULL DEFAULT 0,
        UNIQUE (source_id, dedup_key)
      );
      CREATE INDEX feed_items_listing ON feed_items (is_read, published_at);

      CREATE TABLE feed_seen_items (
        source_id INTEGER NOT NULL REFERENCES feed_sources (id) ON DELETE CASCADE,
        dedup_key TEXT NOT NULL,
        seen_at TEXT NOT NULL,
        PRIMARY KEY (source_id, dedup_key)
      );

      CREATE TABLE chat_threads (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        context_type TEXT CHECK (context_type IN ('task', 'feed_item')),
        context_ref_id INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE chat_messages (
        id INTEGER PRIMARY KEY,
        thread_id INTEGER NOT NULL REFERENCES chat_threads (id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'error')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX chat_messages_thread ON chat_messages (thread_id, id);
    `,
  },
  {
    // Chat list states (pinned, snoozed, settled), modelled on T3 Code's thread list.
    version: 2,
    sql: `
      ALTER TABLE chat_threads ADD COLUMN pinned_at TEXT;
      ALTER TABLE chat_threads ADD COLUMN snoozed_until TEXT;
      ALTER TABLE chat_threads ADD COLUMN settled_at TEXT;
      ALTER TABLE chat_threads ADD COLUMN unsettled_at TEXT;
      ALTER TABLE chat_threads ADD COLUMN auto_settle INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    // Persisted tool-call trace per completed assistant reply.
    version: 3,
    sql: `
      ALTER TABLE chat_messages ADD COLUMN tool_trace TEXT;
    `,
  },
  {
    // Expiring feed bookmarks and persisted app settings.
    version: 4,
    sql: `
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      INSERT INTO app_settings (key, value) VALUES ('bookmark_expiry_days', '14');

      ALTER TABLE feed_items ADD COLUMN bookmark_expires_at TEXT;
      UPDATE feed_items
      SET bookmark_expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+14 days')
      WHERE is_bookmarked = 1 AND bookmark_expires_at IS NULL;
      CREATE INDEX feed_items_bookmarked ON feed_items (is_bookmarked, bookmark_expires_at);
    `,
  },
  {
    // YouTube without Shorts: channel feeds move to the long-form uploads feed (playlist UULF…)
    // and stored Shorts are removed. Their tombstones in feed_seen_items keep them from returning.
    // Only URLs ending right after the channel ID are rewritten (12 + 24 characters).
    version: 5,
    sql: `
      UPDATE feed_sources
      SET url = replace(url, '?channel_id=UC', '?playlist_id=UULF'), etag = NULL, last_modified = NULL
      WHERE (url GLOB 'https://www.youtube.com/feeds/videos.xml?channel_id=UC*'
          OR url GLOB 'https://youtube.com/feeds/videos.xml?channel_id=UC*')
        AND length(url) = length(substr(url, 1, instr(url, '?channel_id=UC') - 1)) + 36
        AND NOT EXISTS (
          SELECT 1 FROM feed_sources other
          WHERE other.url = replace(feed_sources.url, '?channel_id=UC', '?playlist_id=UULF')
        );
      DELETE FROM feed_items
      WHERE url GLOB 'https://www.youtube.com/shorts/*' OR url GLOB 'https://youtube.com/shorts/*'
         OR url GLOB 'https://m.youtube.com/shorts/*';
    `,
  },
  {
    // Chats an external agent starts over MCP (`post_to_chat`): origin marker, «Neu» until
    // opened, and per-message origin for the daily posting limit.
    version: 6,
    sql: `
      ALTER TABLE chat_threads ADD COLUMN started_by_agent INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE chat_threads ADD COLUMN unread INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE chat_messages ADD COLUMN posted_by_agent INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    // The agent's own follow-up list («Agent») and the «Vom Agenten» marker on tasks it creates.
    version: 7,
    sql: `
      CREATE TABLE agent_items (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        note TEXT,
        follow_up_date TEXT,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped', 'taken_over')),
        close_reason TEXT,
        task_id INTEGER REFERENCES tasks (id) ON DELETE SET NULL,
        chat_thread_id INTEGER REFERENCES chat_threads (id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        closed_at TEXT
      );
      CREATE INDEX agent_items_status ON agent_items (status, closed_at);

      ALTER TABLE tasks ADD COLUMN created_by_agent INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    // Feed pictures: the entry's image URL from the feed and the channel picture (podcast cover).
    version: 8,
    sql: `
      ALTER TABLE feed_items ADD COLUMN image_url TEXT;
      ALTER TABLE feed_sources ADD COLUMN image_url TEXT;
    `,
  },
  {
    // Cross-feed deduplication by normalized article URL: store canonical URLs on items and
    // tombstones, backfill existing rows, and remove duplicate copies from other sources
    // (preserving all bookmarked items).
    version: 9,
    sql: `
      ALTER TABLE feed_items ADD COLUMN canonical_url TEXT;
      CREATE INDEX feed_items_canonical_url ON feed_items (canonical_url) WHERE canonical_url IS NOT NULL;

      ALTER TABLE feed_seen_items ADD COLUMN canonical_url TEXT;
      CREATE INDEX feed_seen_items_canonical_url ON feed_seen_items (canonical_url) WHERE canonical_url IS NOT NULL;
    `,
    run: (db) => {
      const items = db
        .prepare(
          `SELECT id, source_id, dedup_key, url, fetched_at, is_read, is_bookmarked, image_url
           FROM feed_items
           WHERE url IS NOT NULL`,
        )
        .all() as {
        id: number;
        source_id: number;
        dedup_key: string;
        url: string;
        fetched_at: string;
        is_read: number;
        is_bookmarked: number;
        image_url: string | null;
      }[];

      const setCanonical = db.prepare('UPDATE feed_items SET canonical_url = ? WHERE id = ?');
      const byCanonical = new Map<string, typeof items>();
      for (const item of items) {
        const canonical = canonicalItemUrl(item.url);
        if (!canonical) continue;
        setCanonical.run(canonical, item.id);
        const group = byCanonical.get(canonical);
        if (group) group.push(item);
        else byCanonical.set(canonical, [item]);
      }

      const ensureSeen = db.prepare(
        `INSERT INTO feed_seen_items (source_id, dedup_key, seen_at, canonical_url)
         VALUES (?, ?, ?, NULL)
         ON CONFLICT(source_id, dedup_key) DO UPDATE SET canonical_url = NULL`,
      );
      const deleteItem = db.prepare('DELETE FROM feed_items WHERE id = ?');

      for (const group of byCanonical.values()) {
        const sources = new Set(group.map((item) => item.source_id));
        if (sources.size <= 1) continue;

        const bookmarked = group.filter((item) => item.is_bookmarked === 1);
        let keptSources: Set<number>;
        if (bookmarked.length > 0) {
          keptSources = new Set(bookmarked.map((item) => item.source_id));
        } else {
          const winner = [...group].sort((a, b) => {
            if (a.is_read !== b.is_read) return b.is_read - a.is_read;
            const aImg = a.image_url !== null ? 1 : 0;
            const bImg = b.image_url !== null ? 1 : 0;
            if (aImg !== bImg) return bImg - aImg;
            if (a.fetched_at !== b.fetched_at) return a.fetched_at < b.fetched_at ? -1 : 1;
            return a.id - b.id;
          })[0]!;
          keptSources = new Set([winner.source_id]);
        }

        for (const item of group) {
          if (item.is_bookmarked === 1 || keptSources.has(item.source_id)) continue;
          ensureSeen.run(item.source_id, item.dedup_key, item.fetched_at);
          deleteItem.run(item.id);
        }
      }

      db.exec(`
        UPDATE feed_seen_items
        SET canonical_url = (
          SELECT i.canonical_url FROM feed_items i
          WHERE i.source_id = feed_seen_items.source_id AND i.dedup_key = feed_seen_items.dedup_key
        )
        WHERE EXISTS (
          SELECT 1 FROM feed_items i
          WHERE i.source_id = feed_seen_items.source_id AND i.dedup_key = feed_seen_items.dedup_key
            AND i.canonical_url IS NOT NULL
        );
      `);
    },
  },
  {
    // Chat attachments (photos, PDFs, text files). The bytes live in DATA_DIR/chat-files/<id>;
    // an upload stays unattached (message_id NULL) until it is sent and is pruned after a day.
    version: 10,
    sql: `
      CREATE TABLE chat_attachments (
        id INTEGER PRIMARY KEY,
        message_id INTEGER REFERENCES chat_messages (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'pdf', 'text')),
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        -- Order within the message, as the user arranged the files.
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX chat_attachments_message ON chat_attachments (message_id);
    `,
  },
  {
    // Replies cut short by a cancel, timeout or failure: shown to the user, left out of the agent history.
    version: 11,
    sql: `ALTER TABLE chat_messages ADD COLUMN incomplete INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    // Feed lists read newest first straight from an index instead of sorting every stored entry; the
    // per-source index answers the unread counts. `feed_items_listing` could do neither.
    version: 12,
    sql: `
      DROP INDEX feed_items_listing;
      CREATE INDEX feed_items_newest ON feed_items (COALESCE(published_at, fetched_at) DESC, id DESC, source_id);
      CREATE INDEX feed_items_newest_unread ON feed_items (COALESCE(published_at, fetched_at) DESC, id DESC, source_id)
        WHERE is_read = 0;
      CREATE INDEX feed_items_source_read ON feed_items (source_id, is_read);
    `,
  },
  {
    // The one account of this app and its sessions. Points in time are UTC in ISO 8601.
    version: 13,
    sql: `
      CREATE TABLE users (
        -- Always 1: there is only one account, even when two setups run at the same time.
        id INTEGER PRIMARY KEY CHECK (id = 1),
        username TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );
      CREATE TABLE sessions (
        -- SHA-256 of the token in the cookie.
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
    `,
  },
  {
    // Keys of other programs. The key itself is never stored.
    version: 14,
    sql: `
      CREATE TABLE api_keys (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        -- SHA-256 of the key.
        key_hash TEXT NOT NULL UNIQUE,
        -- 'read' or 'write', checked in the code: a CHECK could not be extended later.
        access TEXT NOT NULL,
        -- Set for the key of a signed-in device (at most one each), which ends with its session.
        session_id TEXT UNIQUE REFERENCES sessions (id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );
    `,
  },
  {
    // Code and values (JSON) next to stored German texts, so other languages can show them. Rows from
    // before stay without and are shown in German.
    version: 15,
    sql: `
      ALTER TABLE chat_messages ADD COLUMN detail TEXT;
      ALTER TABLE feed_sources ADD COLUMN last_error_detail TEXT;
    `,
  },
  {
    // The identity at the central sign-in service (OpenID Connect) that the account is connected to.
    version: 16,
    sql: `
      CREATE TABLE oidc_links (
        user_id INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
        -- \`iss\` and \`sub\` of the ID token.
        issuer TEXT NOT NULL,
        subject TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
];
