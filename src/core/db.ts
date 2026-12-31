import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { followBrowser } from './language.js';
import { migrations } from './migrations.js';
import { log } from './log.js';

export type Db = DatabaseSync;

export const DB_FILE = 'life-hub.db';

/** How many copies from before the first start of a version without migrations are kept. */
export const PRE_UPDATE_KEEP = 3;

/** Row in `app_settings` with the version that started last; `user_version` counts the migrations. */
const VERSION_KEY = 'last_version';

/**
 * Opens the database in `dataDir`, applies pragmas and pending migrations. With `version`, the
 * first start of another version copies the database even when it brings no migrations.
 */
export function openDatabase(dataDir: string, options: { backupKeep?: number; version?: string } = {}): Db {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, DB_FILE);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA synchronous = NORMAL');
  const migrated = migrate(db, dataDir, options.backupKeep ?? 7);
  if (options.version) noteVersion(db, dataDir, options.version, migrated);
  return db;
}

/** Opens a throwaway in-memory database with the full schema, for tests. */
export function openMemoryDatabase(): Db {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db, undefined, 0);
  return db;
}

/** Returns whether migrations ran; an existing database was copied before them. */
function migrate(db: Db, dataDir: string | undefined, backupKeep: number): boolean {
  const current = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  const pending = migrations.filter((m) => m.version > current);
  if (pending.length === 0) return false;
  if (current > 0 && dataDir) {
    const file = backupDatabase(db, dataDir, 'pre-migration', backupKeep);
    log.info('pre-migration backup written', { file: path.basename(file) });
  }
  for (const migration of pending) {
    transaction(db, () => {
      db.exec(migration.sql);
      migration.run?.(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
    });
    log.info('migration applied', { version: migration.version });
  }
  if (current === 0) followBrowser(db);
  return true;
}

/**
 * Notes `version` in the database, after copying it unless the migrations already did. A failed copy
 * does not stop the start: the schema is unchanged, so the previous version still works with it. The
 * version is then not noted and the next start tries again. The note is in the database, so it is
 * right after a backup is restored, too.
 */
function noteVersion(db: Db, dataDir: string, version: string, migrated: boolean): void {
  const last = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(VERSION_KEY) as { value: string } | undefined;
  if (last?.value === version) return;
  if (!migrated) {
    try {
      const file = backupDatabase(db, dataDir, 'pre-update', PRE_UPDATE_KEEP);
      log.info('pre-update backup written', { file: path.basename(file), from: last?.value, to: version });
    } catch (error) {
      log.error('pre-update backup failed, starting without it; the next start tries again', { to: version, error: String(error) });
      return;
    }
  }
  try {
    db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      VERSION_KEY,
      version,
    );
  } catch (error) {
    // Only means one more copy on the next start.
    log.error('version could not be noted in the database', { version, error: String(error) });
  }
}

/** Runs `fn` inside an immediate transaction. Keep network I/O outside. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Writes an online backup with `VACUUM INTO` to `<dataDir>/backups` and keeps the
 * newest `keep` files with the same prefix. The file gets its name once it is complete.
 */
export function backupDatabase(db: Db, dataDir: string, prefix: string, keep: number): string {
  const dir = path.join(dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let file = path.join(dir, `${prefix}-${stamp}.db`);
  for (let n = 1; fs.existsSync(file); n++) file = path.join(dir, `${prefix}-${stamp}-${n}.db`);
  const unfinished = path.join(dir, `.${prefix}.tmp`);
  fs.rmSync(unfinished, { force: true });
  try {
    db.prepare('VACUUM INTO ?').run(unfinished);
    fs.renameSync(unfinished, file);
  } catch (error) {
    fs.rmSync(unfinished, { force: true });
    throw error;
  }
  const old = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(`${prefix}-`) && name.endsWith('.db'))
    .sort()
    .reverse()
    .slice(keep);
  for (const name of old) fs.rmSync(path.join(dir, name));
  return file;
}

/**
 * Restores a backup file into `dataDir`. The database must be closed. Removes
 * stale `-wal` and `-shm` files so SQLite does not replay them onto the backup.
 */
export function restoreDatabase(dataDir: string, backupFile: string): void {
  const file = path.join(dataDir, DB_FILE);
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
  fs.copyFileSync(backupFile, file);
}
