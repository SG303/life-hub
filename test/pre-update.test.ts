import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, readVersion } from '../src/app.ts';
import { backupDatabase, DB_FILE, openDatabase, PRE_UPDATE_KEEP, restoreDatabase } from '../src/core/db.ts';
import { migrations } from '../src/core/migrations.ts';
import { tempDir, testConfig } from './helpers.ts';

describe('copy before the first start of a version', () => {
  let dir: string;
  let output: string[];

  beforeEach(() => {
    dir = tempDir();
    output = [];
    const collect = (chunk: unknown) => output.push(String(chunk)) > 0;
    vi.spyOn(process.stdout, 'write').mockImplementation(collect);
    vi.spyOn(process.stderr, 'write').mockImplementation(collect);
    vi.stubEnv('LOG_LEVEL', '');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  /** Opens and closes the database like a start of `version`; versions up to 0.36.1 pass none. */
  const start = (version?: string, title?: string) => {
    const db = openDatabase(dir, { version });
    if (title) db.prepare("INSERT INTO tasks (title, created_at, updated_at) VALUES (?, '2026-01-01', '2026-01-01')").run(title);
    db.close();
  };
  const backups = (prefix = '') => {
    const folder = path.join(dir, 'backups');
    return fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.startsWith(prefix)).sort() : [];
  };
  const titles = (file: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare('SELECT title FROM tasks ORDER BY id').all() as { title: string }[];
    db.close();
    return rows.map((row) => row.title);
  };
  const errors = () => output.filter((line) => line.includes('"level":"error"'));
  /** Runs `fn` as a version that brings a migration. */
  const withMigration = (fn: () => void) => {
    migrations.push({ version: 999, sql: 'CREATE TABLE extra (id INTEGER)' });
    try {
      fn();
    } finally {
      migrations.pop();
    }
  };

  it('copies a database of an older release once, not on a normal restart', () => {
    start(undefined, 'Alt');
    expect(backups()).toEqual([]);
    start('1.0.0', 'Neu');
    expect(backups()).toEqual([expect.stringMatching(/^pre-update-.*\.db$/)]);
    expect(titles(path.join(dir, 'backups', backups()[0]!))).toEqual(['Alt']);
    start('1.0.0');
    start('1.0.0');
    expect(backups()).toHaveLength(1);
  });

  it('needs no copy of a new database, but one before the next version', () => {
    start('1.0.0');
    start('1.0.0');
    expect(backups()).toEqual([]);
    start('1.0.1');
    expect(backups('pre-update-')).toHaveLength(1);
  });

  it('copies again when going back and forward', () => {
    start('1.0.0');
    start('1.0.1');
    start('1.0.0');
    start('1.0.1');
    expect(backups('pre-update-')).toHaveLength(3);
  });

  it('keeps the first copy when a release that notes no version ran in between', () => {
    start(undefined, 'Alt');
    start('1.0.0');
    const first = backups();
    start(undefined, 'Zwischendurch');
    start('1.0.0');
    expect(backups()).toEqual(first);
  });

  it('copies again after a backup from before the version was restored', () => {
    start(undefined, 'Alt');
    start('1.0.0');
    restoreDatabase(dir, path.join(dir, 'backups', backups()[0]!));
    start('1.0.0');
    expect(backups('pre-update-')).toHaveLength(2);
  });

  it('makes only the pre-migration copy when the version brings migrations', () => {
    start('1.0.0', 'Alt');
    withMigration(() => {
      start('1.1.0');
      start('1.1.0');
    });
    expect(backups()).toEqual([expect.stringMatching(/^pre-migration-/)]);
  });

  it('counts its copies on their own', () => {
    start('1.0.0');
    const db = openDatabase(dir);
    const others = ['daily', 'pre-migration'].map((prefix) => path.basename(backupDatabase(db, dir, prefix, 7)));
    db.close();
    for (let i = 1; i <= PRE_UPDATE_KEEP + 2; i++) start(`1.0.${i}`);
    expect(backups()).toEqual(expect.arrayContaining(others));
    const own = backups('pre-update-');
    expect(own).toHaveLength(PRE_UPDATE_KEEP);

    const again = openDatabase(dir);
    for (let i = 0; i < 3; i++) for (const prefix of ['daily', 'pre-migration']) backupDatabase(again, dir, prefix, 1);
    again.close();
    expect(backups('pre-update-')).toEqual(own);
  });

  it('starts without the copy when it fails, says so and tries again on the next start', () => {
    start('1.0.0', 'Alt');
    fs.writeFileSync(path.join(dir, 'backups'), 'not a folder');
    start('1.0.1', 'Neu');
    expect(titles(path.join(dir, DB_FILE))).toEqual(['Alt', 'Neu']);
    expect(errors()).toEqual([expect.stringContaining('1.0.1')]);

    fs.rmSync(path.join(dir, 'backups'));
    start('1.0.1');
    expect(backups('pre-update-')).toHaveLength(1);
    start('1.0.1');
    expect(backups('pre-update-')).toHaveLength(1);
    expect(errors()).toHaveLength(1);
  });

  it('does not start when the copy before a migration fails', () => {
    start('1.0.0', 'Alt');
    fs.writeFileSync(path.join(dir, 'backups'), 'not a folder');
    withMigration(() => expect(() => start('1.1.0')).toThrow());
    const db = new DatabaseSync(path.join(dir, DB_FILE));
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: migrations.at(-1)!.version });
    db.close();
    fs.rmSync(path.join(dir, 'backups'));
    start('1.0.0');
    expect(backups()).toEqual([]); // the failed version was not noted
  });

  it('leaves no unfinished file behind and removes no copy when writing fails', () => {
    start('1.0.0');
    start('1.0.1');
    const before = backups();
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('disk full');
    });
    start('1.0.2');
    expect(rename).toHaveBeenCalled();
    expect(errors()).toHaveLength(1);
    expect(backups()).toEqual(before);
  });

  it('is made by the app with its own version', async () => {
    const config = testConfig({ DATA_DIR: dir });
    start('0.0.1', 'Alt');
    for (let i = 0; i < 2; i++) {
      const app = createApp(config);
      expect(app.db.prepare("SELECT value FROM app_settings WHERE key = 'last_version'").get()).toEqual({ value: readVersion() });
      await app.start();
      await app.stop();
    }
    expect(backups('pre-update-')).toHaveLength(1);
    expect(backups('daily-')).toHaveLength(1);
  });
});
