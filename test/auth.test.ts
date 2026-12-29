import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { openDatabase } from '../src/core/db.ts';
import { log } from '../src/core/log.ts';
import { migrations } from '../src/core/migrations.ts';
import { AuthService, SETUP_CODE_FILE } from '../src/modules/auth/index.ts';
import { testConfig } from './helpers.ts';

const PASSWORD = 'ein gutes Passwort';
const DAY = 24 * 60 * 60 * 1000;

interface Res {
  status: number;
  body: Record<string, unknown> & { error?: { code: string; message: string } };
  setCookie: string | null;
  text: string;
}

let config: Config;
let app: App;
let base: string;
let codeFile: string;

async function start() {
  app = createApp(config);
  await app.start();
  base = `http://127.0.0.1:${(app.uiServer.address() as { port: number }).port}`;
}

beforeEach(async () => {
  config = testConfig({ TRUSTED_PROXIES: '127.0.0.1' });
  codeFile = path.join(config.dataDir, SETUP_CODE_FILE);
  await start();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await app.stop();
  fs.rmSync(config.dataDir, { recursive: true, force: true });
});

async function call(method: string, route: string, options: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}): Promise<Res> {
  const res = await fetch(`${base}/api/v1${route}`, {
    method,
    headers: {
      Origin: base,
      ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
      ...(options.cookie && { Cookie: options.cookie }),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {}, setCookie: res.headers.get('set-cookie'), text };
}

const cookieOf = (res: Res) => res.setCookie!.split(';')[0]!;
const readCode = () => fs.readFileSync(codeFile, 'utf8').trim();
const setup = (over: Record<string, unknown> = {}) =>
  call('POST', '/auth/setup', { body: { username: 'alex', password: PASSWORD, ...over, code: over.code ?? readCode() } });
const login = (password = PASSWORD, username = 'alex') => call('POST', '/auth/login', { body: { username, password } });
const session = async (cookie?: string) => (await call('GET', '/auth/session', { cookie })).body;

describe('first setup', () => {
  it('needs the code from the server; the file is private and gone afterwards', async () => {
    expect(await session()).toEqual({ state: 'setup' });
    expect(readCode()).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(fs.statSync(codeFile).mode & 0o777).toBe(0o600);

    const wrong = await setup({ code: 'AAAA-AAAA' });
    expect(wrong).toMatchObject({ status: 400, body: { error: { code: 'invalid_code' } } });
    expect((await call('POST', '/auth/setup', { body: { username: 'alex', password: PASSWORD } })).status).toBe(400);
    expect(await session()).toEqual({ state: 'setup' });

    const created = await setup({ code: ` ${readCode().toLowerCase().replace('-', ' ')} `, username: ' Alex ' });
    expect(created).toMatchObject({ status: 201, body: { state: 'signed_in', username: 'alex', otherSessions: 0 } });
    expect(fs.existsSync(codeFile)).toBe(false);
    expect(await session(cookieOf(created))).toMatchObject({ state: 'signed_in', username: 'alex' });
    // Without a session nothing about the account is revealed.
    expect(await session()).toEqual({ state: 'signed_out' });
  });

  it('refuses weak passwords and invalid names', async () => {
    expect((await setup({ password: 'zu kurz' })).body.error?.code).toBe('invalid_password');
    expect((await setup({ password: 'x'.repeat(201) })).body.error?.code).toBe('invalid_password');
    expect((await setup({ username: 'a b' })).body.error?.code).toBe('invalid_username');
  });

  it('lets only one of several simultaneous setups win', async () => {
    const code = readCode();
    const results = await Promise.all(['alex', 'robin', 'kim'].map((username) => setup({ code, username })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(app.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
    expect((await setup({ code })).body.error?.code).toBe('account_exists');
  });

  it('locks after five wrong codes, also when they arrive at once', async () => {
    const code = readCode();
    const results = await Promise.all(Array.from({ length: 12 }, () => setup({ code: 'AAAA-AAAA' })));
    expect(results.filter((r) => r.status === 400)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(7);
    expect((await setup({ code })).status).toBe(429);
  });

  it('writes a new code on every start until the account exists', async () => {
    const first = readCode();
    await app.stop();
    await start();
    expect(readCode()).not.toBe(first);
    expect((await setup({ code: first })).body.error?.code).toBe('invalid_code');
    expect((await setup()).status).toBe(201);
    await app.stop();
    fs.writeFileSync(codeFile, 'left over');
    await start();
    expect(fs.existsSync(codeFile)).toBe(false);
  });
});

describe('sign in', () => {
  it('sets an HttpOnly cookie; Secure only when the browser uses HTTPS', async () => {
    await setup();
    const direct = await login();
    expect(direct.status).toBe(200);
    expect(direct.setCookie).toMatch(/^life_hub_session=[\w-]{43}; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax$/);

    const proxied = { Origin: 'https://hub.example', 'X-Forwarded-Host': 'hub.example', 'X-Forwarded-Proto': 'https' };
    const https = await call('POST', '/auth/login', { body: { username: 'alex', password: PASSWORD }, headers: proxied });
    expect(https.status).toBe(200);
    expect(https.setCookie).toMatch(/; SameSite=Lax; Secure$/);
    expect(await session(cookieOf(https))).toMatchObject({ state: 'signed_in', otherSessions: 2 });
  });

  it('rejects a wrong or missing Origin and changes nothing', async () => {
    const cookie = cookieOf(await setup());
    const body = { username: 'alex', password: PASSWORD };
    for (const Origin of ['http://evil.example', 'null', base.replace('http:', 'https:'), '']) {
      expect((await call('POST', '/auth/login', { body, headers: { Origin } })).status, Origin).toBe(403);
      expect((await call('POST', '/auth/logout', { body: {}, cookie, headers: { Origin } })).status, Origin).toBe(403);
      expect((await call('DELETE', '/auth/sessions/others', { cookie, headers: { Origin } })).status, Origin).toBe(403);
    }
    expect(await session(cookie)).toMatchObject({ state: 'signed_in', otherSessions: 0 });
  });

  it('answers the same for an unknown name and a wrong password', async () => {
    await setup();
    const wrong = await login('falsches Passwort');
    const unknown = await login(PASSWORD, 'robin');
    expect(wrong.status).toBe(400);
    expect(unknown).toEqual(wrong);
  });

  it('locks after five wrong passwords, also when they arrive at once', async () => {
    const cookie = cookieOf(await setup());
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => login(`falsch ${i}`)));
    expect(results.filter((r) => r.status === 400)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(7);
    expect((await login()).status).toBe(429); // even the right one has to wait
    expect(await session(cookie)).toMatchObject({ state: 'signed_in' }); // signed-in devices are not affected

    const later = Date.now() + 61_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    expect((await login()).status).toBe(200);
  });

  it('ends the previous session of the same browser', async () => {
    const cookie = cookieOf(await setup());
    const again = await call('POST', '/auth/login', { body: { username: 'alex', password: PASSWORD }, cookie });
    expect(again.body).toMatchObject({ otherSessions: 0 });
    expect(await session(cookie)).toEqual({ state: 'signed_out' });
  });
});

describe('sessions', () => {
  it('signs out this device only, and clears its cookie', async () => {
    const first = cookieOf(await setup());
    const second = cookieOf(await login());
    const out = await call('POST', '/auth/logout', { body: {}, cookie: first });
    expect(out.status).toBe(204);
    expect(out.setCookie).toMatch(/^life_hub_session=; Path=\/; Max-Age=0;/);
    expect(await session(first)).toEqual({ state: 'signed_out' });
    expect(await session(second)).toMatchObject({ state: 'signed_in' });
  });

  it('signs out all other devices', async () => {
    const first = cookieOf(await setup());
    const second = cookieOf(await login());
    expect(await session(first)).toMatchObject({ otherSessions: 1 });
    expect((await call('DELETE', '/auth/sessions/others', { cookie: first })).body).toMatchObject({ state: 'signed_in', otherSessions: 0 });
    expect(await session(second)).toEqual({ state: 'signed_out' });
    expect((await call('DELETE', '/auth/sessions/others', { cookie: second })).status).toBe(401);
  });

  it('lasts 90 days on the server from the last use, extended at most once a day by any request', async () => {
    const cookie = cookieOf(await setup());
    const { expires_at } = app.db.prepare('SELECT expires_at FROM sessions').get() as { expires_at: string };
    expect(Math.round((Date.parse(expires_at) - Date.now()) / DAY)).toBe(90);
    expect((await call('GET', '/tasks', { cookie })).setCookie).toBeNull();

    const left = (days: number) => app.db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() + days * DAY).toISOString());
    left(1);
    expect((await call('GET', '/health', { cookie })).setCookie).toBeNull(); // health never looks at sessions
    const used = await call('GET', '/tasks', { cookie });
    expect(cookieOf(used)).toBe(cookie);
    expect(used.setCookie).toContain('Max-Age=34560000');
    expect((await call('GET', '/tasks', { cookie })).setCookie).toBeNull();

    left(-1);
    expect(await session(cookie)).toEqual({ state: 'signed_out' });
  });
});

describe('password', () => {
  it('changes only with the current one and signs out the other devices', async () => {
    const first = cookieOf(await setup());
    const second = cookieOf(await login());
    const change = (current: string, password: string, cookie?: string) => call('POST', '/auth/password', { body: { current, password }, cookie });
    expect((await change(PASSWORD, 'ein neues Passwort')).status).toBe(401);
    expect((await change('falsch', 'ein neues Passwort', first)).body.error?.code).toBe('wrong_password');
    expect((await change(PASSWORD, 'kurz', first)).body.error?.code).toBe('invalid_password');
    expect((await change(PASSWORD, 'ein neues Passwort', first)).body).toMatchObject({ state: 'signed_in', otherSessions: 0 });
    expect(await session(second)).toEqual({ state: 'signed_out' });
    expect((await login()).status).toBe(400);
    expect((await login('ein neues Passwort')).status).toBe(200);
  });

  // The command itself runs in scripts/docker-smoke.sh; like it, this uses its own database connection.
  it('can be reset from outside while the app runs, which signs out every device', async () => {
    const db = openDatabase(config.dataDir);
    const outside = new AuthService(db, config.dataDir);
    expect(await outside.resetPassword()).toBeUndefined();
    const cookie = cookieOf(await setup());
    const reset = await outside.resetPassword();
    db.close();
    expect(reset).toMatchObject({ username: 'alex', password: expect.stringMatching(/^[\w-]{16}$/) });
    expect(await session(cookie)).toEqual({ state: 'signed_out' });
    expect((await login()).status).toBe(400);
    expect((await login(reset!.password)).status).toBe(200);
  });
});

describe('password changed while another request is being checked', () => {
  // The service reads the stored hash before its first await, so what follows the call runs in between.
  const NEW_HASH = 'scrypt$16384$8$1$AAAA$AAAA';
  const resetMeanwhile = () => {
    app.db.prepare('UPDATE users SET password_hash = ?').run(NEW_HASH);
    app.db.exec('DELETE FROM sessions');
  };
  const count = () => (app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n;
  const storedHash = () => (app.db.prepare('SELECT password_hash AS hash FROM users').get() as { hash: string }).hash;

  it('issues no session for the old password', async () => {
    await setup();
    const pending = app.auth.service.login('192.0.2.1', { username: 'alex', password: PASSWORD });
    resetMeanwhile();
    await expect(pending).rejects.toMatchObject({ status: 400, code: 'invalid_credentials' });
    expect(count()).toBe(0);
  });

  it('does not overwrite the newer password', async () => {
    const token = cookieOf(await setup()).split('=')[1]!;
    const { session } = app.auth.service.resolve(token)!;
    const pending = app.auth.service.changePassword('192.0.2.1', session, { current: PASSWORD, password: 'ein neues Passwort' });
    resetMeanwhile();
    await expect(pending).rejects.toMatchObject({ status: 400, code: 'wrong_password' });
    expect(storedHash()).toBe(NEW_HASH);
  });

  it('refuses a change from a device that was signed out meanwhile', async () => {
    const token = cookieOf(await setup()).split('=')[1]!;
    const { session } = app.auth.service.resolve(token)!;
    const before = storedHash();
    const pending = app.auth.service.changePassword('192.0.2.1', session, { current: PASSWORD, password: 'ein neues Passwort' });
    app.db.exec('DELETE FROM sessions');
    await expect(pending).rejects.toMatchObject({ status: 401, code: 'not_signed_in' });
    expect(storedHash()).toBe(before);
  });
});

describe('secrets and openness', () => {
  it('never logs, returns or stores the code, the password or the token', async () => {
    const lines: string[] = [];
    for (const level of ['info', 'warn', 'error'] as const) {
      vi.spyOn(log, level).mockImplementation((message, fields) => void lines.push(JSON.stringify([message, fields])));
    }
    await app.stop();
    await start();
    const code = readCode();
    const responses = [await setup({ code: 'AAAA-AAAA' }), await setup(), await login('falsches Passwort'), await login()];
    const token = cookieOf(responses.at(-1)!).split('=')[1]!;
    expect(lines.join('\n')).toContain(SETUP_CODE_FILE);
    const stored = JSON.stringify([app.db.prepare('SELECT * FROM users').all(), app.db.prepare('SELECT * FROM sessions').all()]);
    for (const place of [lines.join('\n'), responses.map((r) => r.text).join('\n'), stored]) {
      for (const secret of [code, code.replace('-', ''), PASSWORD, 'falsches Passwort', token, 'scrypt$'].slice(0, place === stored ? 5 : 6)) {
        expect(place).not.toContain(secret);
      }
    }
  });

  it('opens the app with a session, and closes it again at once when that ends', async () => {
    const cookie = cookieOf(await setup());
    expect((await call('POST', '/tasks', { cookie, body: { title: 'angemeldet' } })).status).toBe(201);
    expect((await call('GET', '/tasks', { cookie })).status).toBe(200);
    const out = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
    expect(out.headers.get('clear-site-data')).toBe('"cache"');
    expect((await call('GET', '/tasks', { cookie })).body.error?.code).toBe('not_signed_in');
  });

  it('leads a file opened in its own tab to the sign-in page and back, and nothing else', async () => {
    const open = (target: string, headers = {}) => fetch(`${base}${target}`, { redirect: 'manual', headers: { 'Sec-Fetch-Dest': 'document', ...headers } });
    const res = await open('/api/v1/chat/attachments/7?x=1');
    expect([res.status, res.headers.get('location')]).toEqual([303, '/anmelden?ziel=%2Fapi%2Fv1%2Fchat%2Fattachments%2F7%3Fx%3D1']);
    expect((await open('/api/v1/health')).status).toBe(200);
    expect((await open('/api/v1/tasks', { 'Sec-Fetch-Dest': 'image' })).status).toBe(401);
  });

  it('ends a live answer soon after its session ended elsewhere', async () => {
    await app.stop();
    app = createApp({ ...config, agent: { ...config.agent, baseUrl: 'http://agent.example/v1', model: 'm' } }, {
      sessionCheckMs: 20,
      agentFetch: (async (_url: unknown, init?: RequestInit) =>
        new Response(new ReadableStream({ start: (c) => init?.signal?.addEventListener('abort', () => c.error(init.signal!.reason)) }), {
          headers: { 'Content-Type': 'text/event-stream' },
        })) as typeof fetch,
    });
    await app.start();
    base = `http://127.0.0.1:${(app.uiServer.address() as { port: number }).port}`;
    const cookie = cookieOf(await setup());
    const thread = app.chat.service.createThread();
    app.chat.service.startSend(thread.id, { content: 'Los' });
    const res = await fetch(`${base}/api/v1/chat/threads/${thread.id}/stream`, { headers: { Cookie: cookie } });
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: snapshot');
    await new Promise((resolve) => setTimeout(resolve, 80));
    app.db.exec('DELETE FROM sessions');
    await expect(
      (async () => {
        while (!(await reader.read()).done);
      })(),
    ).rejects.toThrow();
    await app.chat.service.cancel(thread.id);
  });
});

describe('migration 13', () => {
  it('adds the tables to a filled database after a backup and keeps the data', async () => {
    await app.stop();
    fs.rmSync(config.dataDir, { recursive: true });
    const later = migrations.splice(migrations.findIndex((m) => m.version === 13));
    try {
      const old = openDatabase(config.dataDir);
      old.exec("INSERT INTO tasks (title, created_at, updated_at) VALUES ('bleibt', '2026-01-01', '2026-01-01')");
      old.close();
    } finally {
      migrations.push(...later);
    }
    await start();
    expect(app.tasks.service.list({ status: 'all', limit: 5 }).items).toMatchObject([{ title: 'bleibt' }]);
    expect(fs.readdirSync(path.join(config.dataDir, 'backups')).filter((name) => name.startsWith('pre-migration-'))).toHaveLength(1);
    expect((await setup()).status).toBe(201);
    expect(() => app.db.exec("INSERT INTO users VALUES (2, 'x', 'x', 'x', NULL)")).toThrow(/CHECK/);
  });
});
