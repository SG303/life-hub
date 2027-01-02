import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { transaction, type Db } from '../../core/db.js';
import { HttpError, type Session } from '../../core/http.js';
import { log } from '../../core/log.js';
import { say } from '../../core/messages.js';
import { Attempts } from './attempts.js';
import { hashPassword, PASSWORD_LIMITS, verifyPassword } from './password.js';
import type { Identity } from './oidc.js';
import { normalizeSetupCode, SetupCode } from './setupCode.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A session ends after this long without use. */
export const SESSION_DAYS = 90;

/** `centralSignIn` is there only when the central sign-in is set up and the browser uses `APP_URL`.
 * `linked_elsewhere`: to a service that was set up before; it has to be disconnected first. */
export type SessionInfo =
  | { state: 'setup' }
  | { state: 'signed_out'; centralSignIn?: 'available' }
  | { state: 'signed_in'; username: string; otherSessions: number; centralSignIn?: 'linked' | 'linked_elsewhere' | 'unlinked' };

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest();
const sessionId = (token: string) => sha256(token).toString('hex');
const sessionEnd = (now: Date) => new Date(now.getTime() + SESSION_DAYS * DAY_MS).toISOString();
const normalizeUsername = (value: string) => value.trim().toLowerCase();

const wrongPassword = () => new HttpError(400, 'wrong_password');
export const notSignedIn = () => new HttpError(401, 'not_signed_in');

function checkPassword(password: string): void {
  if (password.length < PASSWORD_LIMITS.min) {
    throw new HttpError(400, 'invalid_password', say('password_too_short', { min: PASSWORD_LIMITS.min }));
  }
  if (password.length > PASSWORD_LIMITS.max) {
    throw new HttpError(400, 'invalid_password', say('password_too_long', { max: PASSWORD_LIMITS.max }));
  }
}

/** The one account of this app, its sessions and the first setup. */
export class AuthService {
  private readonly db: Db;
  private readonly setupCode: SetupCode;
  private readonly attempts = new Attempts();
  /** Compared against when the name is unknown, so both cases take the same time. */
  private readonly dummyHash = hashPassword(randomBytes(16).toString('hex'));

  constructor(db: Db, dataDir: string) {
    this.db = db;
    this.setupCode = new SetupCode(dataDir);
  }

  /** At startup: offers a setup code while no account exists, otherwise clears a leftover one. */
  prepareSetup(): void {
    if (this.user()) {
      this.setupCode.remove();
      return;
    }
    // Only the path: the code is a secret and logs must not contain any.
    log.info('no account yet, the setup code is in a file', { file: this.setupCode.create() });
  }

  info(session: Session | undefined, now = new Date()): SessionInfo {
    if (!session) return { state: this.user() ? 'signed_out' : 'setup' };
    const { others } = this.db
      .prepare('SELECT COUNT(*) AS others FROM sessions WHERE user_id = ? AND id <> ? AND expires_at > ?')
      .get(session.userId, session.id, now.toISOString()) as { others: number };
    return { state: 'signed_in', username: session.username, otherSessions: others };
  }

  /** Creates the account with the code from the server and returns the token of its first session. */
  async setup(client: string, data: { code: string; username: string; password: string }): Promise<string> {
    const exists = () => new HttpError(409, 'account_exists');
    if (this.user()) throw exists();
    const username = normalizeUsername(data.username);
    if (!/^[a-z0-9._-]{2,32}$/.test(username)) {
      throw new HttpError(400, 'invalid_username');
    }
    checkPassword(data.password);

    const keys = [`ip:${client}`, 'setup'];
    this.takeAttempt(keys);
    const code = this.setupCode.value;
    if (!code || !timingSafeEqual(sha256(normalizeSetupCode(data.code)), sha256(code))) {
      throw new HttpError(400, 'invalid_code');
    }
    this.attempts.clear(keys);

    const passwordHash = await hashPassword(data.password);
    // The fixed id lets only one of two simultaneous setups win.
    const { changes } = this.db
      .prepare('INSERT INTO users (id, username, password_hash, created_at) VALUES (1, ?, ?, ?) ON CONFLICT DO NOTHING')
      .run(username, passwordHash, new Date().toISOString());
    if (!changes) throw exists();
    try {
      this.setupCode.remove();
    } catch (error) {
      // Already useless: with an account no code is accepted, and the next start tries again.
      log.warn('setup code file could not be deleted', { error: String(error) });
    }
    log.info('account created');
    return this.createSession(1);
  }

  /** Checks name and password and returns the token of a new session. */
  async login(client: string, data: { username: string; password: string }): Promise<string> {
    const username = normalizeUsername(data.username);
    const keys = [`ip:${client}`, `user:${username}`];
    this.takeAttempt(keys);
    const user = this.user();
    const known = user?.username === username ? user : undefined;
    const ok = await verifyPassword(data.password, known?.password_hash ?? (await this.dummyHash));
    const wrong = () => new HttpError(400, 'invalid_credentials');
    if (!known || !ok) throw wrong();
    // The password may have been changed or reset during the check: the session is issued only while
    // the checked hash is still the stored one, in one transaction because the reset is another process.
    const token = transaction(this.db, () => {
      const { changes } = this.db
        .prepare('UPDATE users SET last_login_at = ? WHERE id = ? AND password_hash = ?')
        .run(new Date().toISOString(), known.id, known.password_hash);
      return changes ? this.createSession(known.id) : undefined;
    });
    if (!token) throw wrong();
    this.attempts.clear(keys);
    return token;
  }

  /** Changes the password after checking the current one and signs out all other devices. */
  async changePassword(client: string, session: Session, data: { current: string; password: string }): Promise<void> {
    checkPassword(data.password);
    const user = await this.confirmPassword(client, session, data.current);
    const passwordHash = await hashPassword(data.password);
    // As in `login`: another change, a reset or a sign-out may have happened meanwhile and wins.
    transaction(this.db, () => {
      const { changes } = this.db
        .prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?')
        .run(passwordHash, user.id, user.password_hash);
      if (!changes) throw wrongPassword();
      if (!this.isActive(session)) throw notSignedIn();
      this.endOtherSessions(session);
    });
    log.info('password changed');
  }

  /** For what a session alone must not do: someone who took it over does not know the password. */
  async confirmPassword(client: string, session: Session, password: string): Promise<UserRow> {
    const keys = [`ip:${client}`, `user:${session.username}`];
    this.takeAttempt(keys);
    const user = this.user();
    if (!user || !(await verifyPassword(password, user.password_hash))) throw wrongPassword();
    this.attempts.clear(keys);
    return user;
  }

  /**
   * Sets a random password, signs out every device and disconnects the central sign-in, so nobody who
   * had access keeps a way in; undefined without an account.
   */
  async resetPassword(): Promise<{ username: string; password: string; unlinked: boolean } | undefined> {
    const user = this.user();
    if (!user) return undefined;
    const password = randomBytes(12).toString('base64url');
    const passwordHash = await hashPassword(password);
    const unlinked = transaction(this.db, () => {
      this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, user.id);
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      return this.db.prepare('DELETE FROM oidc_links WHERE user_id = ?').run(user.id).changes > 0;
    });
    return { username: user.username, password, unlinked };
  }

  /** Returns the token of a new session if the account is connected to exactly this identity. */
  loginWith({ issuer, subject }: Identity): string | undefined {
    return transaction(this.db, () => {
      const link = this.db.prepare('SELECT user_id FROM oidc_links WHERE issuer = ? AND subject = ?').get(issuer, subject) as
        | { user_id: number }
        | undefined;
      if (!link) return undefined;
      this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), link.user_id);
      return this.createSession(link.user_id);
    });
  }

  /** Connects the account to an identity, unless the session that asked for it has ended meanwhile. Never replaces another one. */
  link(session: Session, { issuer, subject }: Identity): 'linked' | 'already_linked' | 'expired' {
    return transaction(this.db, () => {
      if (!this.isActive(session)) return 'expired';
      const { changes } = this.db
        .prepare('INSERT INTO oidc_links (user_id, issuer, subject, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .run(session.userId, issuer, subject, new Date().toISOString());
      if (!changes) return 'already_linked';
      log.info('central sign-in connected');
      return 'linked';
    });
  }

  /** The service whose identity the account is connected to. */
  linkedIssuer(userId: number): string | undefined {
    return (this.db.prepare('SELECT issuer FROM oidc_links WHERE user_id = ?').get(userId) as { issuer: string } | undefined)?.issuer;
  }

  unlink(session: Session): void {
    this.db.prepare('DELETE FROM oidc_links WHERE user_id = ?').run(session.userId);
    log.info('central sign-in disconnected');
  }

  /** The session of a cookie token. Using it extends it, at most once a day to avoid constant writes. */
  resolve(token: string, now = new Date()): { session: Session; extended: boolean } | undefined {
    const id = sessionId(token);
    const row = this.db
      .prepare(
        `SELECT u.id AS user_id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id = ? AND s.expires_at > ?`,
      )
      .get(id, now.toISOString()) as { user_id: number; username: string } | undefined;
    if (!row) return undefined;
    return { session: { id, userId: row.user_id, username: row.username }, extended: this.extend(id, now) };
  }

  /** Lets a session last its full time again; false when that happened within a day. */
  extend(id: string, now = new Date()): boolean {
    const nextDue = new Date(now.getTime() + (SESSION_DAYS - 1) * DAY_MS).toISOString();
    return this.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ? AND expires_at < ?').run(sessionEnd(now), id, nextDue).changes > 0;
  }

  /** Whether the session still counts; it may have ended since the request was read. */
  isActive(session: Session, now = new Date()): boolean {
    return this.db.prepare('SELECT 1 FROM sessions WHERE id = ? AND expires_at > ?').get(session.id, now.toISOString()) !== undefined;
  }

  endSession(session: Session): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
  }

  endOtherSessions(session: Session): void {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(session.userId, session.id);
  }

  private user(): UserRow | undefined {
    return this.db.prepare('SELECT id, username, password_hash FROM users').get() as UserRow | undefined;
  }

  private createSession(userId: number, now = new Date()): string {
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
    this.db
      .prepare('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sessionId(token), userId, now.toISOString(), sessionEnd(now));
    return token;
  }

  private takeAttempt(keys: string[]): void {
    const wait = this.attempts.take(keys);
    if (wait) throw new HttpError(429, 'too_many_attempts', say('too_many_attempts', { seconds: wait }));
  }
}
