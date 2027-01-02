import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { openDatabase } from '../src/core/db.ts';
import { log } from '../src/core/log.ts';
import { migrations } from '../src/core/migrations.ts';
import { SETUP_CODE_FILE } from '../src/modules/auth/index.ts';
import { testConfig } from './helpers.ts';

const PASSWORD = 'ein gutes Passwort';
const DAY = 24 * 60 * 60 * 1000;

/**
 * Every route and who may use it: `public` and `sign-in` are the only ones open without a session or
 * key, `read` and `write` also take a key, `session` only a signed-in browser. A new route has to be
 * added here on purpose.
 */
const ACCESS = {
  public: ['GET /api/v1/health'],
  'sign-in': ['GET /api/v1/auth/session', 'POST /api/v1/auth/setup', 'POST /api/v1/auth/login', 'POST /api/v1/auth/oidc/login', 'GET /api/v1/auth/oidc/callback'],
  read: [
    'GET /api/v1/openapi.json',
    'GET /api/v1/cockpit',
    'GET /api/v1/tasks',
    'GET /api/v1/tasks/categories',
    'GET /api/v1/tasks/:id',
    'GET /api/v1/agent-items',
    'GET /api/v1/feeds/settings',
    'GET /api/v1/feeds/sources',
    'GET /api/v1/feeds/items',
    'GET /api/v1/feeds/items/:id',
    'GET /api/v1/feeds/items/:id/image',
    'GET /api/v1/chat/status',
    'GET /api/v1/chat/threads',
    'GET /api/v1/chat/unread',
    'GET /api/v1/integrations/scio',
  ],
  write: [
    'POST /api/v1/tasks',
    'PATCH /api/v1/tasks/:id',
    'DELETE /api/v1/tasks/:id',
    'DELETE /api/v1/agent-items/:id',
    'POST /api/v1/agent-items/:id/convert',
    'POST /api/v1/feeds/sources',
    'PATCH /api/v1/feeds/sources/:id',
    'DELETE /api/v1/feeds/sources/:id',
    'POST /api/v1/feeds/opml',
    'POST /api/v1/feeds/refresh',
    'POST /api/v1/feeds/items/mark-read',
    'PATCH /api/v1/feeds/items/:id',
  ],
  session: [
    'POST /api/v1/auth/logout',
    'POST /api/v1/auth/password',
    'DELETE /api/v1/auth/sessions/others',
    'POST /api/v1/auth/oidc/link',
    'DELETE /api/v1/auth/oidc/link',
    'GET /api/v1/auth/keys',
    'POST /api/v1/auth/keys',
    'DELETE /api/v1/auth/keys/:id',
    'PATCH /api/v1/feeds/settings',
    'GET /api/v1/chat/context',
    'GET /api/v1/chat/search',
    'POST /api/v1/chat/threads',
    'GET /api/v1/chat/threads/:id',
    'PATCH /api/v1/chat/threads/:id',
    'DELETE /api/v1/chat/threads/:id',
    'GET /api/v1/chat/threads/:id/stream',
    'POST /api/v1/chat/attachments',
    'GET /api/v1/chat/attachments/:id',
    'DELETE /api/v1/chat/attachments/:id',
    'POST /api/v1/chat/threads/:id/messages',
    'POST /api/v1/chat/threads/:id/messages/:messageId/edit',
    'POST /api/v1/chat/threads/:id/cancel',
    'POST /api/v1/chat/threads/:id/approvals/:approvalId',
    'POST /api/v1/chat/threads/:id/retry',
    'GET /api/v1/integrations/scio/settings',
    'PATCH /api/v1/integrations/scio/settings',
    'POST /api/v1/integrations/scio/check',
    'GET /api/v1/integrations/batzen',
    'GET /api/v1/integrations/batzen/settings',
    'PATCH /api/v1/integrations/batzen/settings',
    'POST /api/v1/integrations/batzen/check',
  ],
};

interface Res {
  status: number;
  body: Record<string, unknown> & { error?: { code: string } };
  setCookie: string | null;
  text: string;
}

let config: Config;
let app: App;
let base: string;
/** The browser that manages the keys. */
let cookie: string;

async function start() {
  app = createApp(config);
  await app.start();
  base = `http://127.0.0.1:${(app.uiServer.address() as { port: number }).port}`;
}

async function call(method: string, route: string, options: { body?: unknown; cookie?: string; key?: string; origin?: string | null } = {}): Promise<Res> {
  const origin = options.origin === undefined ? (options.key === undefined ? base : null) : options.origin;
  const res = await fetch(`${base}/api/v1${route}`, {
    method,
    headers: {
      ...(origin !== null && { Origin: origin }),
      ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
      ...(options.cookie && { Cookie: options.cookie }),
      ...(options.key !== undefined && { Authorization: `Bearer ${options.key}` }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {}, setCookie: res.headers.get('set-cookie'), text };
}

const cookieOf = (res: Res) => res.setCookie!.split(';')[0]!;
const login = async () => cookieOf(await call('POST', '/auth/login', { body: { username: 'alex', password: PASSWORD } }));
const create = async (body: Record<string, unknown> = {}, as = cookie) => {
  const res = await call('POST', '/auth/keys', { body: { name: 'Lern-App', ...body }, cookie: as });
  expect(res.status).toBe(201);
  return res.body as unknown as { id: number; key: string };
};
const device = (as: string) => create({ name: 'Android-App', access: 'write', device: true }, as);
const keys = async (as = cookie) => (await call('GET', '/auth/keys', { cookie: as })).body.items as Record<string, unknown>[];
const works = async (key: string) => (await call('GET', '/tasks', { key })).status === 200;

beforeEach(async () => {
  config = testConfig();
  await start();
  const code = fs.readFileSync(path.join(config.dataDir, SETUP_CODE_FILE), 'utf8').trim();
  cookie = cookieOf(await call('POST', '/auth/setup', { body: { code, username: 'alex', password: PASSWORD } }));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await app.stop();
  fs.rmSync(config.dataDir, { recursive: true, force: true });
});

describe('access levels', () => {
  it('classifies every route on purpose', () => {
    const actual = { public: [], 'sign-in': [], read: [], write: [], session: [] } as Record<string, string[]>;
    for (const { route, access } of app.api.list()) actual[access ?? 'session']!.push(route);
    for (const [level, routes] of Object.entries(ACCESS)) expect(actual[level]!.sort(), level).toEqual([...routes].sort());
  });

  it('enforces the level of every route', async () => {
    const read = (await create()).key;
    const write = (await create({ access: 'write' })).key;
    const run = async (route: string, key: string) => {
      const [method, pattern] = route.split(' ') as [string, string];
      const target = pattern.replace('/api/v1', '').replace(':approvalId', '00000000-0000-0000-0000-000000000000').replace(/:\w+/g, '999');
      const res = await call(method, target, { key, body: method === 'GET' || method === 'DELETE' ? undefined : {} });
      return `${res.status} ${res.body.error?.code ?? ''}`;
    };
    for (const route of [...ACCESS.session, ...ACCESS['sign-in']]) {
      expect(await run(route, read), route).toBe('403 session_required');
      expect(await run(route, write), route).toBe('403 session_required');
    }
    for (const route of ACCESS.write) {
      expect(await run(route, read), route).toBe('403 key_read_only');
      expect(await run(route, write), route).not.toMatch(/^40[13]/);
    }
    for (const route of ACCESS.read) expect(await run(route, read), route).not.toMatch(/^40[13]/);
  });

  it('closes every other route without a session or key, before and after the setup', async () => {
    const closed = [...ACCESS.read, ...ACCESS.write, ...ACCESS.session, 'GET /api/v1/nowhere', 'POST /api/v1/tasks/1/nowhere', 'HEAD /api/v1/tasks'];
    const check = async (where: string) => {
      for (const route of closed) {
        const [method, pattern] = route.split(' ') as [string, string];
        const target = pattern.replace(/:\w+/g, '1');
        for (const cookie of [undefined, 'life_hub_session=', `life_hub_session=${'x'.repeat(43)}`]) {
          const res = await fetch(`${base}${target}`, {
            method,
            headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
            body: method === 'GET' || method === 'HEAD' ? undefined : '{}',
          });
          expect(res.status, `${route} ${where}`).toBe(401);
          if (method !== 'HEAD') expect(((await res.json()) as Res['body']).error?.code, `${route} ${where}`).toBe('not_signed_in');
        }
      }
    };
    await check('with an account');
    expect((await call('GET', '/health')).status).toBe(200);
    expect((await call('GET', '/auth/session')).body).toEqual({ state: 'signed_out' });

    // A new installation: nothing but the setup, although the server is reachable.
    app.db.exec('DELETE FROM users');
    await check('without an account');
    expect((await call('GET', '/auth/session')).body).toEqual({ state: 'setup' });
    expect((await call('POST', '/auth/login', { body: { username: 'alex', password: PASSWORD } })).status).toBe(400);
  });

  it('closes a route without a level to keys', async () => {
    app.api.get('/api/v1/new-feature', () => ({ secret: true }));
    expect((await call('GET', '/new-feature')).status).toBe(401);
    expect((await call('GET', '/new-feature', { cookie })).status).toBe(200);
    expect((await call('GET', '/new-feature', { key: (await create({ access: 'write' })).key })).body.error?.code).toBe('session_required');
  });

  it('shows chat titles to a key, never messages', async () => {
    const { key } = await create();
    app.chat.service.postFromAgent({ title: 'Morgenbriefing', text: 'streng vertraulicher Inhalt' });
    const list = await call('GET', '/chat/threads', { key });
    expect(list.text).toContain('Morgenbriefing');
    for (const route of ACCESS.read.filter((r) => !r.includes(':'))) {
      expect((await call('GET', route.replace('GET /api/v1', ''), { key })).text, route).not.toContain('vertraulich');
    }
  });
});

describe('using a key', () => {
  it('reads and writes without an Origin; a wrong Origin is still refused', async () => {
    const { key } = await create({ access: 'write' });
    expect((await call('POST', '/tasks', { key, body: { title: 'per Schlüssel' } })).status).toBe(201);
    expect((await call('POST', '/tasks', { key, body: { title: 'x' }, origin: base })).status).toBe(201);
    expect((await call('POST', '/tasks', { key, body: { title: 'x' }, origin: 'http://evil.example' })).body.error?.code).toBe('cross_origin');
    // Without a key the Origin is needed as before.
    expect((await call('POST', '/tasks', { cookie, body: { title: 'x' }, origin: null })).status).toBe(403);
  });

  it('refuses a wrong or empty key and a request without one', async () => {
    const { key } = await create();
    for (const wrong of ['lifehub_wrong', key.slice(0, -1), `${key}x`, key.replace('lifehub_', ''), '']) {
      const res = await call('GET', '/tasks', { key: wrong });
      expect([res.status, res.body.error?.code], wrong).toEqual([401, 'invalid_key']);
    }
    expect((await call('GET', '/nowhere', { key: 'lifehub_wrong' })).status).toBe(401);
    expect((await call('GET', '/tasks')).body.error?.code).toBe('not_signed_in');
    expect((await call('GET', '/health', { key: 'lifehub_wrong' })).status).toBe(200);
    const status = async (header: string) => (await fetch(`${base}/api/v1/tasks`, { headers: { Authorization: header } })).status;
    expect([await status(`bearer   ${key}`), await status('Bearer'), await status(`Bearer ${' '.repeat(8000)}x`)]).toEqual([200, 401, 401]);
    // Another scheme is not a key: a reverse proxy may use it for its own sign-in.
    expect((await fetch(`${base}/api/v1/tasks`, { headers: { Authorization: 'Basic eDp5', Cookie: cookie } })).status).toBe(200);
  });

  it('counts only the key, even when a session cookie comes along', async () => {
    const { key } = await create();
    expect((await call('POST', '/tasks', { key, cookie, body: { title: 'x' } })).body.error?.code).toBe('key_read_only');
    expect((await call('GET', '/auth/keys', { key, cookie })).body.error?.code).toBe('session_required');
    expect((await call('GET', '/tasks', { key: 'lifehub_wrong', cookie })).status).toBe(401);
  });

  it('refuses a large upload before reading it', async () => {
    const { key } = await create({ access: 'write' });
    const res = await fetch(`${base}/api/v1/chat/attachments?name=x.txt`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: 'x'.repeat(1000) });
    expect(res.status).toBe(403);
  });

  it('does not work on the MCP endpoint, and MCP tokens do not work here', async () => {
    const { key } = await create({ access: 'write' });
    const mcp = `http://127.0.0.1:${(app.mcpServer.address() as { port: number }).port}/mcp`;
    expect((await fetch(mcp, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: '{}' })).status).toBe(403);
    expect(await works(config.mcpAuthToken!)).toBe(false);
  });

  it('records the last use, at most once a minute', async () => {
    const { key } = await create();
    expect(await keys()).toMatchObject([{ name: 'Lern-App', access: 'read', device: false, lastUsedAt: null }]);
    await works(key);
    const [first] = await keys();
    expect(Date.now() - Date.parse(first!.lastUsedAt as string)).toBeLessThan(5000);
    await works(key);
    expect(await keys()).toEqual([first]);
  });
});

describe('managing keys', () => {
  it('needs a session, defaults to reading and checks the input', async () => {
    for (const [method, route, body] of [['GET', '/auth/keys'], ['POST', '/auth/keys', { name: 'x' }], ['DELETE', '/auth/keys/1']] as const) {
      expect((await call(method, route, { body })).status, method).toBe(401);
    }
    const made = await create();
    expect(made.key).toMatch(/^lifehub_[\w-]{43}$/);
    expect(await keys()).toMatchObject([{ id: made.id, access: 'read' }]);
    for (const body of [{}, { name: ' ' }, { name: 'x'.repeat(61) }, { name: 'x', access: 'admin' }, { name: 'x', device: 1 }]) {
      expect((await call('POST', '/auth/keys', { body, cookie })).status, JSON.stringify(body)).toBe(400);
    }
    for (let i = 1; i < 30; i++) await create();
    expect((await call('POST', '/auth/keys', { body: { name: 'zu viel' }, cookie })).body.error?.code).toBe('too_many_keys');
    await device(cookie); // devices do not count
  });

  it('revokes at once, only that key', async () => {
    const first = await create();
    const second = await create();
    expect((await call('DELETE', `/auth/keys/${first.id}`, { cookie })).status).toBe(204);
    expect([await works(first.key), await works(second.key)]).toEqual([false, true]);
    expect((await call('DELETE', `/auth/keys/${first.id}`, { cookie })).status).toBe(404);
    expect((await call('GET', '/auth/session', { cookie })).body.state).toBe('signed_in');
  });
});

describe('the key of a signed-in device', () => {
  it('replaces the earlier one of the same session', async () => {
    const phone = await login();
    const first = await device(phone);
    const second = await device(phone);
    expect([await works(first.key), await works(second.key)]).toEqual([false, true]);
    expect(await keys()).toMatchObject([{ name: 'Android-App', access: 'write', device: true }]);
  });

  it('ends the session when revoked, so the device cannot fetch a new one', async () => {
    const phone = await login();
    const { id, key } = await device(phone);
    expect((await call('DELETE', `/auth/keys/${id}`, { cookie })).status).toBe(204);
    expect(await works(key)).toBe(false);
    expect((await call('POST', '/auth/keys', { body: { name: 'Android-App', device: true }, cookie: phone })).status).toBe(401);
    expect((await call('GET', '/auth/session', { cookie })).body.state).toBe('signed_in');
  });

  it.each([
    ['signing out on it', (phone: string) => call('POST', '/auth/logout', { body: {}, cookie: phone })],
    ['signing in again on it', (phone: string) => call('POST', '/auth/login', { body: { username: 'alex', password: PASSWORD }, cookie: phone })],
    ['signing out the other devices', () => call('DELETE', '/auth/sessions/others', { cookie })],
    ['changing the password elsewhere', () => call('POST', '/auth/password', { body: { current: PASSWORD, password: 'ein neues Passwort' }, cookie })],
    ['resetting the password', () => app.auth.service.resetPassword()],
  ])('ends by %s; keys made by hand stay', async (_name, act) => {
    const phone = await login();
    const own = await device(phone);
    const manual = await create({}, phone);
    await act(phone);
    expect([await works(own.key), await works(manual.key)]).toEqual([false, true]);
  });

  it('keeps the phone signed in for months while only its widget is used, also for the web page in the app', async () => {
    const phone = await login();
    const { key } = await device(phone);
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    for (let day = 0; day < 200; day += 5) {
      now += 5 * DAY;
      vi.setSystemTime(now);
      expect(await works(key), `day ${day}`).toBe(true);
    }
    // The browser of the same account was not used and is signed out; the phone opens as before.
    expect((await call('GET', '/tasks', { cookie })).status).toBe(401);
    expect((await call('GET', '/tasks', { cookie: phone })).status).toBe(200);
    // Opening the app renews its cookie, which the key alone cannot do.
    const opened = await call('GET', '/auth/session', { cookie: phone });
    expect(opened.body.state).toBe('signed_in');
    expect(opened.setCookie).toContain(`${phone}; Path=/; Max-Age=34560000`);
    clock.mockRestore();
    vi.useRealTimers();
  });

  it('keeps the session alive while only the key is used, and ends with it otherwise', async () => {
    const phone = await login();
    const { key } = await device(phone);
    const left = (days: number) => app.db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() + days * DAY).toISOString());
    left(1);
    expect(await works(key)).toBe(true);
    const { latest } = app.db.prepare('SELECT MAX(expires_at) AS latest FROM sessions').get() as { latest: string };
    expect(Math.round((Date.parse(latest) - Date.now()) / DAY)).toBe(90);
    left(-1);
    expect(await works(key)).toBe(false);
    expect(await keys(await login())).toEqual([]);
  });
});

describe('secrets and migration', () => {
  it('shows a key once and never logs or stores it', async () => {
    const lines: string[] = [];
    for (const level of ['info', 'warn', 'error'] as const) {
      vi.spyOn(log, level).mockImplementation((message, fields) => void lines.push(JSON.stringify([message, fields])));
    }
    const { key } = await create({ access: 'write' });
    const texts = [(await call('GET', '/auth/keys', { cookie })).text];
    for (const [method, route] of [['GET', '/tasks'], ['GET', '/auth/keys'], ['GET', '/nowhere'], ['DELETE', '/tasks/999']] as const) {
      texts.push((await call(method, route, { key })).text);
    }
    app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    expect(lines).not.toHaveLength(0);
    const random = key.slice('lifehub_'.length);
    expect(lines.join('\n') + texts.join('\n')).not.toContain(random);
    expect(fs.readFileSync(path.join(config.dataDir, 'life-hub.db')).includes(random)).toBe(false);
  });

  it('migration 14 keeps account and sessions of 0.31.0 and makes a backup', async () => {
    const dump = () => JSON.stringify(['users', 'sessions'].map((table) => app.db.prepare(`SELECT * FROM ${table}`).all()));
    const before = dump();
    app.db.exec(`DROP TABLE oidc_links; DROP TABLE api_keys; PRAGMA user_version = 13;
      ALTER TABLE chat_messages DROP COLUMN detail; ALTER TABLE feed_sources DROP COLUMN last_error_detail`);
    await app.stop();
    const later = migrations.splice(migrations.findIndex((m) => m.version === 14));
    openDatabase(config.dataDir).close(); // 0.31.0 accepts this file
    migrations.push(...later);
    await start();
    expect(dump()).toBe(before);
    expect(fs.readdirSync(path.join(config.dataDir, 'backups')).filter((name) => name.startsWith('pre-migration-'))).toHaveLength(1);
    expect(await works((await create()).key)).toBe(true);
  });
});
