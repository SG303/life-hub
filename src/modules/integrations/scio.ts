import { transaction, type Db } from '../../core/db.js';
import { HttpError } from '../../core/http.js';
import { log } from '../../core/log.js';
import { FetchError, type Fetcher } from '../feeds/index.js';

/** Successful summaries are reused for 5 minutes, failures retried after 1 minute. */
export const SCIO_CACHE_MS = 5 * 60_000;
export const SCIO_RETRY_MS = 60_000;
export const SCIO_MAX_DECKS = 8;
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 2 * 1024 * 1024;
const URL_MAX = 500;
const KEY_MAX = 500;

export interface ScioSettings {
  enabled: boolean;
  url: string | null;
  /** Whether an API key is stored for this address; the key itself never leaves the server. */
  hasKey: boolean;
}

/** Where to ask and with which key. */
interface Target {
  url: string;
  key: string | null;
}

export interface ScioDeck {
  id: number;
  title: string;
  subject: string | null;
  /** Reviews due now plus new cards available today. */
  due: number;
  dueReviews: number;
  newAvailable: number;
  studyUrl: string;
}

export interface ScioData {
  dueToday: number;
  reviewsToday: number;
  dailyGoal: number;
  currentStreak: number;
  deckCount: number;
  /** Decks with due cards, most due first, at most `SCIO_MAX_DECKS`. */
  decks: ScioDeck[];
  decksUrl: string;
}

export type ScioKeyProblem = 'key_rejected' | 'key_required';

export type ScioSummary =
  | { enabled: false }
  | {
      enabled: true;
      /** `error` keeps the last good `data` (if any) and says why the refresh failed. */
      state: 'ok' | 'error';
      error: string | null;
      /** What to fix under «Mehr», when the error is about the API key. */
      code: ScioKeyProblem | null;
      /** When `data` was fetched successfully. */
      updatedAt: string | null;
      data: ScioData | null;
    };

interface Cache {
  url: string;
  data: ScioData | null;
  updatedAt: string | null;
  error: string | null;
  code: ScioKeyProblem | null;
  attemptAt: number;
}

/** Normalises a user-entered Scio base address; throws a 400 for anything that is not a plain http(s) URL. */
export function normalizeScioUrl(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new HttpError(400, 'invalid_field', 'Bitte die Adresse von Scio eintragen.');
  }
  const value = raw.trim();
  if (value.length > URL_MAX) throw new HttpError(400, 'invalid_field', `Die Adresse ist zu lang (max. ${URL_MAX} Zeichen).`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'invalid_field', 'Die Adresse muss mit http:// oder https:// beginnen.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'invalid_field', 'Die Adresse muss mit http:// oder https:// beginnen.');
  }
  if (url.username || url.password) throw new HttpError(400, 'invalid_field', 'Zugangsdaten in der Adresse sind nicht erlaubt.');
  if (url.search || url.hash) throw new HttpError(400, 'invalid_field', 'Bitte nur die Grundadresse von Scio eintragen.');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

function parseKey(raw: string): string {
  const key = raw.trim();
  // Goes into a request header, so nothing but visible ASCII.
  if (!/^[\x21-\x7e]+$/.test(key) || key.length > KEY_MAX) {
    throw new HttpError(400, 'invalid_field', 'Das ist kein gültiger API-Schlüssel. Kopiere ihn in Scio noch einmal.');
  }
  return key;
}

class ScioKeyError extends HttpError {
  readonly problem: ScioKeyProblem;

  constructor(problem: ScioKeyProblem) {
    super(502, `scio_${problem}`, problem === 'key_rejected' ? 'Scio nimmt den Schlüssel nicht mehr an.' : 'Scio verlangt einen API-Schlüssel.');
    this.problem = problem;
  }
}

function failureMessage(error: unknown): string {
  if (error instanceof HttpError) return error.message;
  if (error instanceof FetchError) {
    if (error.reason === 'timeout') return 'Scio antwortet nicht (Zeitüberschreitung).';
    if (error.reason === 'blocked' || error.reason === 'scheme') return 'Diese Adresse ist nicht erlaubt.';
    if (error.reason === 'too_large') return 'Die Antwort von Scio ist zu gross.';
    return 'Scio ist nicht erreichbar.';
  }
  return 'Scio ist nicht erreichbar.';
}

const count = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0);
const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

/** Read-only client for a Scio instance (github.com/SG303/scio): due flashcards per deck, streak and daily goal. */
export class ScioService {
  private readonly db: Db;
  private readonly fetcher: Fetcher;
  private cache: Cache | undefined;
  private pending: Promise<void> | undefined;
  /** Counts settings changes, so an answer to the old settings is not kept for the new ones. */
  private generation = 0;

  constructor(db: Db, fetcher: Fetcher) {
    this.db = db;
    this.fetcher = fetcher;
  }

  getSettings(): ScioSettings {
    const { enabled, target } = this.read();
    return { enabled, url: target?.url ?? null, hasKey: Boolean(target?.key) };
  }

  /**
   * `key`: a string stores or replaces it, null removes it, undefined keeps it. It belongs to the
   * address it was entered for: with another address it is dropped, never sent there.
   */
  setSettings(patch: { enabled?: boolean; url?: string | null; key?: string | null }): ScioSettings {
    const { enabled: wasEnabled, target } = this.read();
    const current = { enabled: wasEnabled, url: target?.url ?? null };
    const url = patch.url === undefined ? current.url : patch.url === null || patch.url === '' ? null : normalizeScioUrl(patch.url);
    const enabled = patch.enabled ?? current.enabled;
    if (enabled && !url) throw new HttpError(400, 'invalid_field', 'Bitte zuerst die Adresse von Scio eintragen.');
    const kept = url === current.url ? (target?.key ?? null) : null;
    const key = patch.key === undefined ? kept : patch.key === null ? null : parseKey(patch.key);
    if (key && !url) throw new HttpError(400, 'invalid_field', 'Bitte zuerst die Adresse von Scio eintragen.');
    transaction(this.db, () => {
      const upsert = this.db.prepare(
        'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      );
      upsert.run('scio_enabled', enabled ? '1' : '0');
      upsert.run('scio_url', url ?? '');
      if (key) upsert.run('scio_key', JSON.stringify({ url, key }));
      else this.db.prepare("DELETE FROM app_settings WHERE key = 'scio_key'").run();
    });
    if (url !== current.url || key !== (target?.key ?? null) || !enabled) {
      this.cache = undefined;
      this.pending = undefined;
      this.generation++;
    }
    return { enabled, url, hasKey: key !== null };
  }

  private read(): { enabled: boolean; target: Target | null } {
    const rows = this.db
      .prepare("SELECT key, value FROM app_settings WHERE key IN ('scio_enabled', 'scio_url', 'scio_key')")
      .all() as { key: string; value: string }[];
    const map = new Map(rows.map((row) => [row.key, row.value]));
    const url = map.get('scio_url') || null;
    // Stored with its address: an older version may have changed `scio_url` without knowing about keys.
    const stored = JSON.parse(map.get('scio_key') ?? 'null') as { url: string; key: string } | null;
    return {
      enabled: map.get('scio_enabled') === '1' && url !== null,
      target: url ? { url, key: stored?.url === url ? stored.key : null } : null,
    };
  }

  /**
   * Tests an address without saving it; returns the number of decks found. Uses the given key, or
   * the stored one if this is the stored address.
   */
  async check(rawUrl: unknown, rawKey?: string): Promise<{ deckCount: number }> {
    const url = normalizeScioUrl(rawUrl);
    const { target } = this.read();
    const key = rawKey ? parseKey(rawKey) : target?.url === url ? target.key : null;
    try {
      const decks = await this.getJson({ url, key }, '/api/flashcards/decks');
      if (!Array.isArray(decks)) throw this.notScio();
      return { deckCount: decks.length };
    } catch (error) {
      if (error instanceof ScioKeyError) {
        throw rawKey ? new HttpError(502, error.code, 'Scio nimmt diesen Schlüssel nicht an.') : error;
      }
      throw new HttpError(502, 'scio_unreachable', failureMessage(error));
    }
  }

  /** Summary for the `Heute` view; refreshes from Scio when the cached one is older than the cache window. */
  async summary(now: Date = new Date()): Promise<ScioSummary> {
    const { enabled, target } = this.read();
    if (!enabled || !target) return { enabled: false };
    const { url } = target;
    const cache = this.cache?.url === url ? this.cache : undefined;
    const maxAge = cache?.error ? SCIO_RETRY_MS : SCIO_CACHE_MS;
    if (!cache || now.getTime() - cache.attemptAt >= maxAge) {
      if (!this.pending) {
        const refresh = this.refresh(target, now).finally(() => {
          if (this.pending === refresh) this.pending = undefined;
        });
        this.pending = refresh;
      }
      await this.pending;
    }
    const current = this.cache?.url === url ? this.cache : undefined;
    return {
      enabled: true,
      state: current?.error ? 'error' : 'ok',
      error: current?.error ?? null,
      code: current?.code ?? null,
      updatedAt: current?.updatedAt ?? null,
      data: current?.data ?? null,
    };
  }

  private async refresh(target: Target, now: Date): Promise<void> {
    const { url } = target;
    const generation = this.generation;
    const keep = (cache: Omit<Cache, 'url' | 'attemptAt'>) => {
      if (generation === this.generation) this.cache = { url, attemptAt: now.getTime(), ...cache };
    };
    const previous = this.cache?.url === url ? this.cache : undefined;
    try {
      const [streak, decks, subjects] = await Promise.all([
        this.getJson(target, '/api/flashcards/streak'),
        this.getJson(target, '/api/flashcards/decks'),
        // Subject names are a nicety: without them the cards just show no subject.
        this.getJson(target, '/api/subjects').catch(() => []),
      ]);
      keep({ data: this.parse(url, streak, decks, subjects), updatedAt: now.toISOString(), error: null, code: null });
    } catch (error) {
      const message = failureMessage(error);
      log.warn('scio refresh failed', { reason: error instanceof FetchError ? error.reason : message });
      // Without access there is nothing left to show; when Scio is only unreachable the last state stays.
      if (error instanceof ScioKeyError) keep({ data: null, updatedAt: null, error: message, code: error.problem });
      else keep({ data: previous?.data ?? null, updatedAt: previous?.updatedAt ?? null, error: message, code: null });
    }
  }

  private notScio(): HttpError {
    return new HttpError(502, 'scio_invalid', 'Unter dieser Adresse antwortet kein Scio.');
  }

  private async getJson({ url: base, key }: Target, path: string): Promise<unknown> {
    const root = new URL(`${base}/`);
    const result = await this.fetcher(`${base}${path}`, {
      allowPrivate: true,
      timeoutMs: TIMEOUT_MS,
      maxBytes: MAX_BYTES,
      headers: { Accept: 'application/json', ...(key && { Authorization: `Bearer ${key}` }) },
      maxRedirects: 2,
      // The key also stays below the configured path: another app may live on the same host.
      allowRedirect: (next) => next.origin === root.origin && (!key || next.pathname.startsWith(root.pathname)),
    });
    if (result.status === 401) throw new ScioKeyError(key ? 'key_rejected' : 'key_required');
    if (result.status === 404) throw this.notScio();
    if (result.status < 200 || result.status >= 300) {
      throw new HttpError(502, 'scio_status', `Scio antwortet mit Fehler ${result.status}.`);
    }
    try {
      return JSON.parse(result.body) as unknown;
    } catch {
      throw this.notScio();
    }
  }

  private parse(base: string, streakRaw: unknown, decksRaw: unknown, subjectsRaw: unknown): ScioData {
    const streak = record(streakRaw);
    if (!streak || !Array.isArray(decksRaw)) throw this.notScio();
    const subjects = new Map<number, string>();
    if (Array.isArray(subjectsRaw)) {
      for (const raw of subjectsRaw) {
        const subject = record(raw);
        if (subject && Number.isSafeInteger(subject.id) && typeof subject.title === 'string') {
          subjects.set(subject.id as number, subject.title.slice(0, 120));
        }
      }
    }
    const decks: ScioDeck[] = [];
    for (const raw of decksRaw) {
      const deck = record(raw);
      if (!deck || !Number.isSafeInteger(deck.id) || (deck.id as number) <= 0 || typeof deck.title !== 'string') continue;
      const dueReviews = count(deck.due_reviews);
      const newAvailable = count(deck.new_available);
      if (dueReviews + newAvailable === 0) continue;
      const id = deck.id as number;
      decks.push({
        id,
        title: deck.title.slice(0, 120),
        subject: Number.isSafeInteger(deck.subject_id) ? (subjects.get(deck.subject_id as number) ?? null) : null,
        due: dueReviews + newAvailable,
        dueReviews,
        newAvailable,
        studyUrl: `${base}/flashcards/${id}/study`,
      });
    }
    decks.sort((a, b) => b.due - a.due || a.title.localeCompare(b.title, 'de-CH'));
    return {
      dueToday: count(streak.due_today),
      reviewsToday: count(streak.reviews_today),
      dailyGoal: count(streak.daily_goal),
      currentStreak: count(streak.current_streak),
      deckCount: decksRaw.length,
      decks: decks.slice(0, SCIO_MAX_DECKS),
      decksUrl: `${base}/flashcards`,
    };
  }
}
