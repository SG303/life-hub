import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { createApp, type App } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { DESCRIPTIONS } from '../src/openapi/index.ts';
import * as schemas from '../src/openapi/schemas.ts';
import { newsRss, solidPng } from './fixtures/feeds.ts';
import { fakeFetcher, testConfig } from './helpers.ts';

const FEED = 'https://news.example/feed.xml';
const OTHER_FEED = 'https://other.example/feed.xml';
const SCIO = 'http://192.0.2.10:8001';

let config: Config;
let app: App;
let base: string;
let key: string;
let spec: Spec;

interface Operation {
  'x-access': string;
  security?: unknown[];
  parameters?: { name: string; in: string }[];
  requestBody?: unknown;
  responses: Record<string, { content?: Record<string, unknown> }>;
}
interface Spec {
  openapi: string;
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown>; responses: Record<string, unknown> };
}

async function call(method: string, target: string, body?: unknown, auth: string | null = key) {
  const res = await fetch(`${base}${target}`, {
    method,
    headers: { ...(auth && { Authorization: `Bearer ${auth}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = res.headers.get('content-type')?.startsWith('application/json');
  return { status: res.status, type: res.headers.get('content-type'), body: json ? ((await res.json()) as Record<string, unknown>) : undefined };
}

beforeAll(async () => {
  config = testConfig();
  app = createApp(config, {
    fetcher: fakeFetcher({
      [FEED]: newsRss(12, 'https://news.example'),
      [OTHER_FEED]: newsRss(2, 'https://other.example'),
      [`${SCIO}/api/flashcards/streak`]: JSON.stringify({ current_streak: 6, reviews_today: 12, daily_goal: 20, due_today: 11 }),
      [`${SCIO}/api/flashcards/decks`]: JSON.stringify([{ id: 1, title: 'Zellbiologie', due_reviews: 7, new_available: 4, subject_id: 1 }]),
      [`${SCIO}/api/subjects`]: JSON.stringify([{ id: 1, title: 'Biologie' }]),
    }),
    imageFetcher: (url) => Promise.resolve({ status: 200, url, headers: { 'content-type': 'image/png' }, bytes: solidPng(4, 4) }),
  });
  await app.start();
  base = `http://127.0.0.1:${(app.uiServer.address() as { port: number }).port}`;
  const code = fs.readFileSync(path.join(config.dataDir, 'setup-code'), 'utf8').trim();
  const token = await app.auth.service.setup('test', { code, username: 'alex', password: 'ein gutes Passwort' });
  key = app.auth.keys.create(app.auth.service.resolve(token)!.session, { name: 'Test', access: 'write', device: false }).key;
  spec = (await call('GET', '/api/v1/openapi.json')).body as unknown as Spec;
});

afterAll(async () => {
  await app.stop();
  fs.rmSync(config.dataDir, { recursive: true, force: true });
});

/** `GET /api/v1/tasks/{id}` as the router writes it. */
const operations = () =>
  Object.entries(spec.paths).flatMap(([target, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({ route: `${method.toUpperCase()} ${target.replace(/\{(\w+)\}/g, ':$1')}`, operation })),
  );

describe('API description', () => {
  it('contains exactly the routes that other programs may use, with the level the server enforces', () => {
    const enforced = app.api.list().filter(({ access }) => access !== undefined && access !== 'sign-in');
    const described = operations().map(({ route, operation }) => ({ route, access: operation['x-access'] }));
    const byRoute = (a: { route: string }, b: { route: string }) => a.route.localeCompare(b.route);
    expect(described.sort(byRoute)).toEqual(enforced.sort(byRoute));
    expect(Object.keys(DESCRIPTIONS).sort()).toEqual(enforced.map(({ route }) => route).sort());
  });

  it('names what a key needs and which errors to expect', () => {
    for (const { route, operation } of operations()) {
      const access = operation['x-access'];
      expect(operation.security, route).toEqual(access === 'public' ? [] : undefined);
      expect('401' in operation.responses, route).toBe(access !== 'public');
      expect('403' in operation.responses, route).toBe(access === 'write');
    }
  });

  it('is valid: every reference exists and every path parameter is declared', () => {
    expect(spec.openapi).toBe('3.1.0');
    const text = JSON.stringify(spec);
    const used = new Set([...text.matchAll(/"\$ref":"([^"]+)"/g)].map((match) => match[1]!));
    for (const ref of used) expect(ref.split('/').slice(1).reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], spec), ref).toBeDefined();
    for (const name of Object.keys(spec.components.schemas)) expect(used, `${name} is unused`).toContain(`#/components/schemas/${name}`);
    expect(text).not.toContain('additionalProperties":false');
    for (const [target, methods] of Object.entries(spec.paths)) {
      const inPath = [...target.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
      for (const operation of Object.values(methods)) {
        expect((operation.parameters ?? []).filter((p) => p.in === 'path').map((p) => p.name), target).toEqual(inPath);
      }
    }
  });

  it('is for key holders; the file in the repository is up to date (npm run openapi)', async () => {
    expect((await call('GET', '/api/v1/openapi.json', undefined, 'lifehub_wrong')).status).toBe(401);
    await expect(`${JSON.stringify(spec, null, 2)}\n`).toMatchFileSnapshot('../docs/openapi.json');
  });
});

describe('real answers match the description', () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  it('for every route', async () => {
    const seen = new Set<string>();
    /** Sends a request as described and checks status, body and answer strictly. */
    const run = async (route: string, options: { id?: unknown; query?: string; body?: unknown } = {}) => {
      seen.add(route);
      const doc = DESCRIPTIONS[route]!;
      const [method, pattern] = route.split(' ') as [string, string];
      expect(Boolean(doc.body), route).toBe(options.body !== undefined);
      doc.body?.parse(options.body);
      const names = new URLSearchParams(options.query);
      for (const [name, value] of names) {
        const schema = doc.query?.[name];
        expect(schema, `${route} ?${name}`).toBeDefined();
        expect(schema!.safeParse(value).success || schema!.safeParse(Number(value)).success, `${route} ?${name}=${value}`).toBe(true);
      }
      const target = pattern.replace(':id', String(options.id)) + (options.query ? `?${options.query}` : '');
      const res = await call(method, target, options.body);
      expect(res.status, `${route} ${JSON.stringify(res.body)}`).toBe(doc.status ?? 200);
      if (doc.response === 'image') expect(res.type).toMatch(/^image\//);
      else if (doc.response) return (doc.response as z.ZodType<Record<string, unknown>>).parse(res.body);
      return {} as Record<string, unknown>;
    };
    type Items = { id: number; title: string }[];

    await run('GET /api/v1/health');
    await run('GET /api/v1/openapi.json');

    const plain = await run('POST /api/v1/tasks', { body: { title: 'Velo putzen' } });
    await run('POST /api/v1/tasks', { body: { title: 'Rechnung', note: 'bis Ende Monat', dueDate: day(-3), category: 'Haushalt', done: false } });
    await run('POST /api/v1/tasks', { body: { title: 'Einkaufen', dueDate: day(3) } });
    await run('PATCH /api/v1/tasks/:id', { id: plain.id, body: { done: true, note: null, dueDate: null, category: null } });
    await run('GET /api/v1/tasks/:id', { id: plain.id });
    const open = await run('GET /api/v1/tasks', { query: 'status=open&category=Haushalt&q=Monat&limit=10' });
    expect(open.items).toHaveLength(1);
    expect((await run('GET /api/v1/tasks')).items).toHaveLength(3);
    await run('GET /api/v1/tasks/categories');

    app.tasks.agentItems.add({ title: 'Nachfragen', note: 'Angebot', followUpDate: day(1) });
    app.tasks.agentItems.add({ title: 'Verworfen' });
    const entries = (await run('GET /api/v1/agent-items')).items as Items;
    await run('POST /api/v1/agent-items/:id/convert', { id: entries[0]!.id, body: { title: 'Selbst nachfragen' } });
    await run('GET /api/v1/agent-items');
    await run('DELETE /api/v1/agent-items/:id', { id: entries[1]!.id });
    await run('DELETE /api/v1/tasks/:id', { id: plain.id });

    await run('GET /api/v1/feeds/settings');
    const source = await run('POST /api/v1/feeds/sources', { body: { url: FEED, type: 'news', title: 'Nachrichten' } });
    const outline = `<opml version="2.0"><body><outline type="rss" text="Andere" xmlUrl="${OTHER_FEED}"/><outline type="rss" text="Fehlt" xmlUrl="https://missing.example/feed"/></body></opml>`;
    expect(await run('POST /api/v1/feeds/opml', { body: { opml: outline } })).toMatchObject({ added: 2 });
    await run('POST /api/v1/feeds/refresh', { body: {} });
    await run('POST /api/v1/feeds/refresh', { body: { maxAgeSeconds: 60 } });
    await run('PATCH /api/v1/feeds/sources/:id', { id: source.id, body: { title: 'Lokales', type: 'news' } });
    const sources = (await run('GET /api/v1/feeds/sources')).items as { lastError: string | null }[];
    expect(sources.filter((s) => s.lastError)).toHaveLength(1); // the shape with an error is covered too

    const list = (await run('GET /api/v1/feeds/items', { query: 'type=news&unread=1&limit=5&offset=1' })).items as (Items[number] & { imageUrl: string | null })[];
    expect(list).toHaveLength(5);
    await run('GET /api/v1/feeds/items', { query: `source=${String(source.id)}&q=a` });
    await run('GET /api/v1/feeds/items/:id', { id: list[0]!.id });
    for (const bookmarkExpiry of ['permanent', 'extend', null, '2020-01-01T00:00:00.000Z']) {
      await run('PATCH /api/v1/feeds/items/:id', { id: list[0]!.id, body: { read: true, bookmarked: true, bookmarkExpiry } });
    }
    expect((await run('GET /api/v1/feeds/items', { query: 'bookmarked=1&expired=1' })).items).toHaveLength(1);
    await run('GET /api/v1/feeds/items/:id/image', { id: list.find((item) => item.imageUrl)!.id });

    app.chat.service.postFromAgent({ title: 'Morgenbriefing', text: 'Guten Morgen' });
    app.chat.service.createThread({ context: { type: 'feed_item', id: list[0]!.id } });
    expect((await run('GET /api/v1/chat/threads')).items).toHaveLength(2);
    expect(await run('GET /api/v1/chat/unread')).toEqual({ count: 1 });
    await run('GET /api/v1/chat/status');

    expect(await run('GET /api/v1/integrations/scio')).toEqual({ enabled: false });
    app.integrations.scio.setSettings({ enabled: true, url: SCIO });
    expect(await run('GET /api/v1/integrations/scio')).toMatchObject({ state: 'ok', data: { decks: [{ title: 'Zellbiologie' }] } });
    app.integrations.scio.setSettings({ url: 'http://192.0.2.99' });
    expect(await run('GET /api/v1/integrations/scio')).toMatchObject({ state: 'error', data: null });

    const summary = (await run('GET /api/v1/cockpit')) as { tasks: { overdue: Items }; feeds: { news: { items: Items }; expiredBookmarks: { items: Items } } };
    expect([summary.tasks.overdue.length, summary.feeds.news.items.length > 0, summary.feeds.expiredBookmarks.items.length]).toEqual([1, true, 1]);

    await run('POST /api/v1/feeds/items/mark-read', { body: { type: 'news' } });
    await run('POST /api/v1/feeds/items/mark-read', { body: {} });
    await run('DELETE /api/v1/feeds/sources/:id', { id: source.id });

    expect([...seen].sort()).toEqual(Object.keys(DESCRIPTIONS).sort());
  });

  it('also for errors and at the described limits', async () => {
    const failures = [
      await call('GET', '/api/v1/tasks/99999'),
      await call('GET', '/api/v1/tasks', undefined, 'lifehub_wrong'),
      await call('POST', '/api/v1/tasks', {}),
      await call('GET', '/api/v1/auth/keys'),
    ];
    expect(failures.map((res) => res.status)).toEqual([404, 401, 400, 403]);
    for (const res of failures) schemas.error.parse(res.body);
    // The server and the description refuse the same titles.
    for (const length of [0, 1, 200, 201]) {
      const body = { title: 'x'.repeat(length) };
      expect((await call('POST', '/api/v1/tasks', body)).status === 201, String(length)).toBe(schemas.newTask.safeParse(body).success);
    }
  });
});
