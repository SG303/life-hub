import { createHash, randomBytes } from 'node:crypto';
import { transaction, type Db } from '../../core/db.js';
import { HttpError, type Session } from '../../core/http.js';
import { log } from '../../core/log.js';
import { notSignedIn, type AuthService } from './service.js';

export const KEY_LIMITS = { name: 60, count: 30 } as const;
export const KEY_PREFIX = 'lifehub_';

export type KeyAccess = 'read' | 'write';

/** What the settings show about a key; the key itself is returned only once, when it is created. */
export interface ApiKey {
  id: number;
  name: string;
  access: KeyAccess;
  /** Belongs to a signed-in device (the Android app) and ends with its session. */
  device: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

interface KeyRow {
  id: number;
  name: string;
  access: KeyAccess;
  session_id: string | null;
  created_at: string;
  last_used_at: string | null;
}

// Keys are 256 random bits, so a plain hash is enough: there is nothing to guess.
const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

/** `last_used_at` is written at most this often. */
const USED_MS = 60_000;

/** A key of a device counts only while its session lasts. */
const VALID = `FROM api_keys k LEFT JOIN sessions s ON s.id = k.session_id
  WHERE (k.session_id IS NULL OR s.expires_at > ?)`;

/** Keys with which other programs use the API, one per program. */
export class ApiKeyService {
  private readonly db: Db;
  private readonly auth: AuthService;

  constructor(db: Db, auth: AuthService) {
    this.db = db;
    this.auth = auth;
  }

  list(now = new Date()): ApiKey[] {
    const rows = this.db.prepare(`SELECT k.* ${VALID} ORDER BY k.id`).all(now.toISOString()) as unknown as KeyRow[];
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      access: row.access,
      device: row.session_id !== null,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    }));
  }

  /**
   * Creates a key and returns it, the only time it can be read. A `device` key belongs to the
   * session that asks for it: it replaces an earlier one of that session and ends with it.
   */
  create(session: Session, data: { name: string; access: KeyAccess; device: boolean }): { key: string; id: number } {
    const key = KEY_PREFIX + randomBytes(32).toString('base64url');
    const id = transaction(this.db, () => {
      if (!this.auth.isActive(session)) throw notSignedIn();
      if (data.device) this.db.prepare('DELETE FROM api_keys WHERE session_id = ?').run(session.id);
      const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM api_keys WHERE session_id IS NULL').get() as { n: number };
      if (!data.device && n >= KEY_LIMITS.count) {
        throw new HttpError(409, 'too_many_keys', `Es gibt schon ${KEY_LIMITS.count} Schlüssel. Widerrufe zuerst einen, den du nicht mehr brauchst.`);
      }
      return this.db
        .prepare('INSERT INTO api_keys (name, key_hash, access, session_id, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(data.name, hashKey(key), data.access, data.device ? session.id : null, new Date().toISOString()).lastInsertRowid;
    });
    log.info('api key created', { access: data.access, device: data.device });
    return { key, id: Number(id) };
  }

  /**
   * Revokes a key at once. For a device key the session ends too: with it the device could
   * otherwise fetch itself a new key right away.
   */
  revoke(id: number): void {
    const row = this.db.prepare('SELECT session_id FROM api_keys WHERE id = ?').get(id) as { session_id: string | null } | undefined;
    if (!row) throw new HttpError(404, 'key_not_found', 'Diesen Schlüssel gibt es nicht mehr.');
    if (row.session_id) this.db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    else this.db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
    log.info('api key revoked');
  }

  /** The rights of a key sent with a request, undefined when it is unknown or revoked. */
  use(key: string, now = new Date()): KeyAccess | undefined {
    const row = this.db.prepare(`SELECT k.* ${VALID} AND k.key_hash = ?`).get(now.toISOString(), hashKey(key)) as KeyRow | undefined;
    if (!row) return undefined;
    if (!row.last_used_at || now.getTime() - Date.parse(row.last_used_at) >= USED_MS) {
      this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(now.toISOString(), row.id);
    }
    // A device that is only used through its key (the widget) stays signed in too.
    if (row.session_id) this.auth.extend(row.session_id, now);
    return row.access;
  }
}
