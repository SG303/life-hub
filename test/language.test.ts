import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { DB_FILE, openMemoryDatabase } from '../src/core/db.ts';
import { germanText, parseMessage, say } from '../src/core/messages.ts';
import { migrations } from '../src/core/migrations.ts';
import { FeedService } from '../src/modules/feeds/index.ts';
import { fakeFetcher, signIn, testConfig } from './helpers.ts';

const PAGE = '<!doctype html><html lang="de-CH"><head><link rel="manifest" href="/manifest.webmanifest" /></head></html>';

/** The database as 0.36.2 left it, with a failed feed and a failed reply. */
function oldDatabase(dir: string): void {
  const db = new DatabaseSync(path.join(dir, DB_FILE));
  for (const migration of migrations.filter(({ version }) => version <= 14)) {
    db.exec(migration.sql);
    migration.run?.(db);
    db.exec(`PRAGMA user_version = ${migration.version}`);
  }
  db.exec(`
    INSERT INTO feed_sources (title, url, type, created_at, last_error)
      VALUES ('Alt', 'https://old.example/feed', 'news', '2026-12-01T00:00:00.000Z', 'Zeitüberschreitung beim Abrufen.');
    INSERT INTO chat_threads (id, title, created_at, updated_at) VALUES (1, 'Alt', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    INSERT INTO chat_messages (thread_id, role, content, created_at) VALUES (1, 'error', 'Der Agent ist nicht erreichbar.', '2026-12-01T00:00:00.000Z');
  `);
  db.close();
}

describe('language of the page', () => {
  let app: App | undefined;
  let config: Config;

  beforeEach(() => {
    config = testConfig();
    fs.writeFileSync(path.join(config.webDir, 'index.html'), PAGE);
  });
  afterEach(async () => {
    await app?.stop();
    app = undefined;
  });

  async function start(): Promise<void> {
    app = createApp(config);
    await app.start();
  }
  async function page(headers: Record<string, string> = {}, url = '/'): Promise<string> {
    const { port } = app!.uiServer.address() as { port: number };
    const response = await fetch(`http://127.0.0.1:${port}${url}`, { headers });
    expect(response.headers.get('vary')).toContain('Cookie');
    return response.text();
  }
  const english = { 'Accept-Language': 'en-US,en;q=0.9,de;q=0.8' };

  it('of a new installation follows the browser, otherwise it is German', async () => {
    await start();
    expect(await page(english)).toContain('lang="en-CH"');
    expect(await page(english, '/mehr')).toContain('href="/manifest.en.webmanifest"');
    expect(await page()).toBe(PAGE);
    expect(await page({ 'Accept-Language': 'fr-CH, de;q=0.7, en;q=0.3' })).toBe(PAGE);
    expect(await page({ 'Accept-Language': 'fr, en;q=0.5' })).toContain('lang="en-CH"');
    expect(await page({ 'Accept-Language': 'en;q=0, *' })).toBe(PAGE);
    // The same after a restart.
    await app!.stop();
    await start();
    expect(await page(english)).toContain('lang="en-CH"');
  });

  it('is the choice of the device when there is one', async () => {
    await start();
    expect(await page({ ...english, Cookie: 'a=b; life_hub_lang=de' })).toBe(PAGE);
    expect(await page({ 'Accept-Language': 'de', Cookie: 'life_hub_lang=en' })).toContain('lang="en-CH"');
    expect(await page({ 'Accept-Language': 'de', Cookie: 'life_hub_lang=xx' })).toBe(PAGE);
  });

  it('of an installation from before stays German until someone chooses, and its stored texts stay readable', async () => {
    oldDatabase(config.dataDir);
    await start();
    expect(await page(english)).toBe(PAGE);
    expect(await page({ ...english, Cookie: 'life_hub_lang=en' })).toContain('lang="en-CH"');
    expect(app!.feeds.service.listSources()).toMatchObject([{ lastError: 'Zeitüberschreitung beim Abrufen.', lastErrorDetail: null }]);
    expect(app!.chat.service.messages(1)).toMatchObject([{ content: 'Der Agent ist nicht erreichbar.', detail: null }]);
  });

  it('is not part of the API: errors are German and say the same with code and values', async () => {
    await start();
    const { port } = app!.uiServer.address() as { port: number };
    const origin = `http://127.0.0.1:${port}`;
    const headers = { ...english, Origin: origin, 'Content-Type': 'application/json', Cookie: await signIn(app!, config) };
    const post = async (url: string, body: unknown) =>
      (await fetch(`${origin}/api/v1${url}`, { method: 'POST', headers, body: JSON.stringify(body) })).json();
    expect(await post('/tasks', { title: 'x'.repeat(201) })).toEqual({
      error: {
        code: 'invalid_field',
        message: 'Feld «Titel» ist zu lang (max. 200 Zeichen).',
        detail: { code: 'field_too_long', values: { field: 'title', max: 200 } },
      },
    });
    expect(await post('/tasks/999/none', {})).toEqual({ error: { code: 'not_found', message: 'Not found', detail: { code: 'not_found' } } });
  });
});

describe('messages', () => {
  it('stores a failed fetch with code and values and drops them when an older version wrote another text', async () => {
    const db = openMemoryDatabase();
    const url = 'https://news.example/feed';
    let status = 200;
    const feed = '<rss version="2.0"><channel><title>News</title><item><title>A</title><guid>1</guid></item></channel></rss>';
    const feeds = new FeedService(db, testConfig().feeds, fakeFetcher({ [url]: () => ({ status, body: feed }) }));
    const { id } = await feeds.addSource({ url });
    status = 503;
    await feeds.refreshSource(id);
    expect(feeds.getSource(id)).toMatchObject({
      lastError: 'Server antwortete mit Status 503.',
      lastErrorDetail: { code: 'feed_status', values: { status: 503 } },
    });
    db.prepare("UPDATE feed_sources SET last_error = 'Antwort ist zu gross.'").run();
    expect(feeds.getSource(id)).toMatchObject({ lastError: 'Antwort ist zu gross.', lastErrorDetail: null });
  });

  it('survives storing and refuses what it does not know', () => {
    const failed = say('step_failed', { step: say('list_reading', { what: 'tasks_open', list: 'Haushalt' }) });
    expect(germanText(failed)).toBe('Offene Aufgaben («Haushalt») lesen fehlgeschlagen');
    expect(parseMessage(JSON.parse(JSON.stringify(failed)))).toEqual(failed);
    for (const value of [null, 'text', { code: 'nope' }, { code: 'toString' }, { code: 1 }]) expect(parseMessage(value)).toBeUndefined();
  });
});
