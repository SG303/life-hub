import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase } from '../src/core/db.ts';
import { migrations } from '../src/core/migrations.ts';
import { AuthService } from '../src/modules/auth/index.ts';
import { createMockOidc, type MockOidc } from './harness/mock-oidc.ts';
import { signIn, testConfig } from './helpers.ts';

const APP_URL = 'https://hub.example';
const CLIENT = { clientId: 'life-hub', clientSecret: 'very-secret-client-secret' };
const CALLBACK = '/api/v1/auth/oidc/callback';
/** What a reverse proxy with HTTPS sends. */
const PROXIED = { 'X-Forwarded-Host': 'hub.example', 'X-Forwarded-Proto': 'https' };
const PASSWORD = 'ein gutes Passwort';

let idp: MockOidc;
let issuer: string;
let config: Config;
let app: App;
let base: string;
/** Cookie of the browser signed in with the password. */
let cookie: string;
let output: string[];

const listen = (server: http.Server, port = 0) => new Promise<void>((resolve) => void server.listen(port, '127.0.0.1', resolve));
const close = (server: http.Server) =>
  new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
const portOf = (server: http.Server) => (server.address() as { port: number }).port;

async function start(env: Record<string, string> = {}) {
  config = testConfig({
    TRUSTED_PROXIES: '127.0.0.1',
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: CLIENT.clientId,
    OIDC_CLIENT_SECRET: CLIENT.clientSecret,
    APP_URL,
    ...(config && { DATA_DIR: config.dataDir }),
    ...env,
  });
  app = createApp(config);
  await app.start();
  base = `http://127.0.0.1:${portOf(app.uiServer)}`;
}

interface Res {
  status: number;
  location: string | null;
  cookies: string[];
  body: Record<string, unknown> & { error?: { code: string } };
}

async function call(method: string, target: string, options: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Res> {
  const res = await fetch(base + target, {
    method,
    redirect: 'manual',
    headers: {
      ...PROXIED,
      ...(method !== 'GET' && { Origin: APP_URL, 'Content-Type': 'application/json' }),
      ...(options.cookie && { Cookie: options.cookie }),
      ...options.headers,
    },
    body: method === 'GET' ? undefined : JSON.stringify(options.body ?? {}),
  });
  const text = await res.text();
  return { status: res.status, location: res.headers.get('location'), cookies: res.headers.getSetCookie(), body: text ? JSON.parse(text) : {} };
}

const cookieNamed = (res: Res, name: string) => res.cookies.find((value) => value.startsWith(`${name}=`))?.split(';')[0];
const session = async (as?: string) => (await call('GET', '/api/v1/auth/session', { cookie: as })).body;
const sessions = () => (app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n;
const links = () => app.db.prepare('SELECT user_id, issuer, subject FROM oidc_links').all();

/** Begins a flow and returns the address of the provider and the cookie of the browser. */
async function begin(kind: 'login' | 'link', as?: string, body: unknown = kind === 'link' ? { current: PASSWORD } : {}) {
  const res = await call('POST', `/api/v1/auth/oidc/${kind}`, { cookie: as, body });
  expect(res.status).toBe(200);
  return { url: res.body.url as string, flow: cookieNamed(res, 'life_hub_oidc')!, setCookie: res.cookies[0]! };
}

/** The browser follows the way back to the app. */
async function back(address: string, cookies: (string | undefined)[]) {
  const url = new URL(address);
  expect(url.origin + url.pathname).toBe(APP_URL + CALLBACK);
  return call('GET', url.pathname + url.search, { cookie: cookies.filter(Boolean).join('; ') });
}

async function login(as?: string, body?: unknown) {
  const { url, flow } = await begin('login', undefined, body);
  return back(idp.answer(url), [flow, as]);
}

async function connect(as = cookie) {
  const { url, flow } = await begin('link', as);
  return back(idp.answer(url), [flow, as]);
}

beforeEach(async () => {
  output = [];
  const collect = (chunk: unknown) => output.push(String(chunk)) > 0;
  vi.spyOn(process.stdout, 'write').mockImplementation(collect);
  vi.spyOn(process.stderr, 'write').mockImplementation(collect);
  vi.stubEnv('LOG_LEVEL', '');
  idp = createMockOidc({ ...CLIENT, issuer: () => issuer, redirectUri: () => APP_URL + CALLBACK });
  await listen(idp.server);
  issuer = `http://127.0.0.1:${portOf(idp.server)}`;
  await start();
  cookie = await signIn(app, config);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await app.stop();
  await close(idp.server);
  fs.rmSync(config.dataDir, { recursive: true, force: true });
  config = undefined as unknown as Config;
});

describe('configuration', () => {
  const ALL = { OIDC_ISSUER: 'https://id.example.com', OIDC_CLIENT_ID: 'id', OIDC_CLIENT_SECRET: 'hidden-value', APP_URL: 'https://hub.example.com/' };
  const load = (env: Record<string, string>) => loadConfig({ DATA_DIR: '/tmp/x', ...env }).oidc;
  const message = (env: Record<string, string>) => {
    try {
      load(env);
    } catch (error) {
      return `${String(error)} ${JSON.stringify(error)}`;
    }
    return undefined;
  };

  it('is off without any of the variables, also when they are empty', () => {
    expect(load({})).toBeUndefined();
    expect(load({ OIDC_ISSUER: '', OIDC_CLIENT_ID: ' ', OIDC_CLIENT_SECRET: '', APP_URL: '' })).toBeUndefined();
    expect(load(ALL)).toMatchObject({ clientId: 'id', appUrl: 'https://hub.example.com' });
  });

  it('does not start with only some of them, and names the missing ones without values', () => {
    const keys = Object.keys(ALL) as (keyof typeof ALL)[];
    for (let set = 1; set < 2 ** keys.length - 1; set++) {
      const env = Object.fromEntries(keys.map((key, i) => [key, set & (1 << i) ? ALL[key] : '']));
      const text = message(env);
      for (const key of keys) {
        if (env[key]) expect(text).not.toContain(ALL[key]);
        else expect(text!.split('Missing:')[1]).toContain(key);
      }
    }
  });

  it('refuses addresses that cannot be right or safe, without repeating them', () => {
    for (const APP_URL of ['hub.example.com', 'ftp://hub.example.com', 'https://hub.example.com/app', 'https://u:p@hub.example.com', 'https://hub.example.com/?x']) {
      expect(message({ ...ALL, APP_URL }), APP_URL).toMatch(/APP_URL must be/);
      expect(message({ ...ALL, APP_URL })).not.toContain(APP_URL);
    }
    for (const OIDC_ISSUER of ['id.example.com', 'http://id.example.com', 'https://u:p@id.example.com', 'https://id.example.com/.well-known/openid-configuration']) {
      expect(message({ ...ALL, OIDC_ISSUER }), OIDC_ISSUER).toMatch(/OIDC_ISSUER must be/);
      expect(message({ ...ALL, OIDC_ISSUER })).not.toContain(OIDC_ISSUER);
    }
    expect(load({ ...ALL, OIDC_ISSUER: 'http://localhost:1411' })).toBeDefined();
  });

  it('offers nothing when it is off', async () => {
    await app.stop();
    await start({ OIDC_ISSUER: '', OIDC_CLIENT_ID: '', OIDC_CLIENT_SECRET: '', APP_URL: '' });
    expect(await session()).toEqual({ state: 'signed_out' });
    expect(await session(cookie)).toEqual({ state: 'signed_in', username: 'alex', otherSessions: 0 });
    expect((await call('POST', '/api/v1/auth/oidc/login')).status).toBe(404);
    expect((await call('POST', '/api/v1/auth/oidc/link', { cookie })).status).toBe(404);
    expect((await call('GET', `${CALLBACK}?code=x&state=y`)).status).toBe(404);
    expect(idp.requests).toEqual([]);
  });

  it('is offered only at APP_URL, where the way back leads', async () => {
    expect(await session()).toEqual({ state: 'signed_out', centralSignIn: 'available' });
    const direct = { 'X-Forwarded-Host': '', 'X-Forwarded-Proto': '', Origin: base };
    expect((await call('GET', '/api/v1/auth/session', { headers: direct })).body).toEqual({ state: 'signed_out' });
    expect((await call('POST', '/api/v1/auth/oidc/login', { headers: direct })).status).toBe(404);
  });

  it('warns when ALLOWED_HOSTS lacks the host of APP_URL', async () => {
    expect(output.join('')).not.toContain('ALLOWED_HOSTS');
    await app.stop();
    await start({ APP_URL: 'https://other.example' });
    expect(output.join('')).toContain('the host of APP_URL is missing in ALLOWED_HOSTS');
  });
});

describe('connecting and signing in', () => {
  it('connects while signed in, then signs in with a normal session', async () => {
    expect(await session(cookie)).toMatchObject({ centralSignIn: 'unlinked' });
    const { url, flow, setCookie } = await begin('link', cookie);
    expect(setCookie).toMatch(/^life_hub_oidc=[\w-]{43}; Path=\/api\/v1\/auth\/oidc; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/);
    // Only what the service needs, nothing about the account.
    expect([...new URL(url).searchParams.keys()].sort()).toEqual(
      ['client_id', 'code_challenge', 'code_challenge_method', 'nonce', 'redirect_uri', 'response_type', 'scope', 'state'],
    );
    const linked = await back(idp.answer(url), [flow, cookie]);
    expect([linked.status, linked.location]).toEqual([303, '/mehr?oidc=linked']);
    expect(linked.cookies).toEqual([expect.stringMatching(/^life_hub_oidc=; .*Max-Age=0/)]);
    expect(links()).toEqual([{ user_id: 1, issuer, subject: 'subject-1' }]);
    expect(await session(cookie)).toMatchObject({ centralSignIn: 'linked' });

    const res = await login();
    expect([res.status, res.location]).toEqual([303, '/anmelden']);
    expect(res.cookies.at(-1)).toMatch(/^life_hub_session=[\w-]{43}; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax; Secure$/);
    expect(await session(cookieNamed(res, 'life_hub_session'))).toMatchObject({ state: 'signed_in', username: 'alex', otherSessions: 1 });
  });

  it('replaces the session this browser already had', async () => {
    await connect();
    const res = await login(cookie);
    expect(await session(cookie)).toMatchObject({ state: 'signed_out' });
    expect(await session(cookieNamed(res, 'life_hub_session'))).toMatchObject({ otherSessions: 0 });
  });

  it('leads back to the address that was asked for, and never to another site', async () => {
    await connect();
    expect((await login(undefined, { returnTo: '/chat?thread=5' })).location).toBe('/anmelden?ziel=%2Fchat%3Fthread%3D5');
    for (const returnTo of ['https://evil.example/', 'javascript:alert(1)', 5, `/${'x'.repeat(3000)}`]) {
      expect((await login(undefined, { returnTo })).location).toBe('/anmelden');
    }
    // Stays a value for the sign-in page, which checks it (returnTo.test.ts).
    expect((await login(undefined, { returnTo: '//evil.example' })).location).toBe('/anmelden?ziel=%2F%2Fevil.example');
  });

  it('never signs in anyone who is not connected and creates no account', async () => {
    const refused = async () => {
      const before = sessions();
      const res = await login();
      expect(res.location).toBe('/anmelden?oidc=not_linked');
      expect(cookieNamed(res, 'life_hub_session')).toBeUndefined();
      expect(sessions()).toBe(before);
    };
    await refused();
    await connect();
    // Name and e-mail of the owner do not help another subject.
    idp.behavior = { ...idp.behavior, subject: 'subject-2', claims: { preferred_username: 'alex', email: 'alex@example.com', email_verified: true } };
    await refused();
    expect(app.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
  });

  it('does not accept the same subject of another service, which can be disconnected and replaced', async () => {
    await connect();
    for (const other of ['https://old.example', `${issuer}/`]) {
      app.db.prepare('UPDATE oidc_links SET issuer = ?').run(other);
      // What is shown and what signing in does agree, also for another spelling of the same address.
      expect(await session(cookie), other).toMatchObject({ centralSignIn: 'linked_elsewhere' });
      expect((await login()).location).toBe('/anmelden?oidc=not_linked');
    }
    expect((await call('POST', '/api/v1/auth/oidc/link', { cookie, body: { current: PASSWORD } })).body.error?.code).toBe('oidc_already_linked');
    expect((await call('DELETE', '/api/v1/auth/oidc/link', { cookie })).body).toMatchObject({ centralSignIn: 'unlinked' });
    expect((await connect()).location).toBe('/mehr?oidc=linked');
    expect(cookieNamed(await login(), 'life_hub_session')).toBeDefined();
  });

  it('wants the issuer spelled as the service does, so display and sign-in never disagree', async () => {
    await app.stop();
    await start({ OIDC_ISSUER: `${issuer}/` });
    expect((await call('POST', '/api/v1/auth/oidc/login')).status).toBe(503);
    expect(output.join('')).toContain('"reason":"ISSUER_SPELLING"');
  });

  it('asks for the password before connecting, with the limits of changing it', async () => {
    const link = (body: unknown) => call('POST', '/api/v1/auth/oidc/link', { cookie, body });
    expect((await link({})).body.error?.code).toBe('invalid_field');
    const results = await Promise.all(Array.from({ length: 7 }, () => link({ current: 'falsches Passwort' })));
    expect(results.map((res) => res.body.error?.code).sort()).toEqual([...Array(2).fill('too_many_attempts'), ...Array(5).fill('wrong_password')]);
    for (const res of results) expect([res.cookies, res.body.url]).toEqual([[], undefined]);
    expect((await link({ current: PASSWORD })).status).toBe(429);
    // One limit for both, so neither is a way around the other.
    expect((await call('POST', '/api/v1/auth/password', { cookie, body: { current: PASSWORD, password: 'ein neues Passwort' } })).status).toBe(429);
    expect(idp.requests).toEqual([]);
  });

  it('never replaces a connection, also not when two are on the way', async () => {
    const first = await begin('link', cookie);
    const second = await begin('link', cookie);
    expect((await back(idp.answer(first.url), [first.flow, cookie])).location).toBe('/mehr?oidc=linked');
    idp.behavior.subject = 'subject-2';
    expect((await back(idp.answer(second.url), [second.flow, cookie])).location).toBe('/mehr?oidc=already_linked');
    expect((await call('POST', '/api/v1/auth/oidc/link', { cookie, body: { current: PASSWORD } })).status).toBe(409);
    expect(links()).toEqual([{ user_id: 1, issuer, subject: 'subject-1' }]);
  });

  it('stays connected after changing the password and signing out other devices', async () => {
    await connect();
    expect((await call('POST', '/api/v1/auth/password', { cookie, body: { current: PASSWORD, password: 'ein neues Passwort' } })).body).toMatchObject({ centralSignIn: 'linked' });
    await call('DELETE', '/api/v1/auth/sessions/others', { cookie });
    expect(cookieNamed(await login(), 'life_hub_session')).toBeDefined();
  });

  it('disconnects; signed-in devices and the password keep working', async () => {
    await connect();
    const { url, flow } = await begin('login');
    const res = await call('DELETE', '/api/v1/auth/oidc/link', { cookie });
    expect(res.body).toMatchObject({ state: 'signed_in', centralSignIn: 'unlinked' });
    expect(links()).toEqual([]);
    // Also for someone who was on the way already.
    expect((await back(idp.answer(url), [flow])).location).toBe('/anmelden?oidc=not_linked');
    expect(await session(cookie)).toMatchObject({ state: 'signed_in' });
    expect((await call('POST', '/api/v1/auth/login', { body: { username: 'alex', password: PASSWORD } })).status).toBe(200);
  });

  it('survives a restart; the password reset on the server disconnects', async () => {
    await connect();
    await app.stop();
    await start();
    const { url, flow } = await begin('login');
    const { username, password, unlinked } = (await new AuthService(app.db, config.dataDir).resetPassword())!;
    expect(unlinked).toBe(true);
    expect((await back(idp.answer(url), [flow])).location).toBe('/anmelden?oidc=not_linked');
    expect(links()).toEqual([]);
    await app.stop();
    await start();
    expect(await session(cookie)).toEqual({ state: 'signed_out', centralSignIn: 'available' });
    expect((await call('POST', '/api/v1/auth/login', { body: { username, password } })).status).toBe(200);
    expect((await new AuthService(app.db, config.dataDir).resetPassword())!.unlinked).toBe(false);
  });

  it('migration 16 keeps the account; 0.37.0 opens the database afterwards and the connection stays', async () => {
    await app.stop();
    const db = openDatabase(config.dataDir);
    db.exec('DROP TABLE oidc_links; PRAGMA user_version = 15');
    db.close();
    await start();
    expect(await session(cookie)).toMatchObject({ state: 'signed_in', centralSignIn: 'unlinked' });
    expect(fs.readdirSync(path.join(config.dataDir, 'backups')).filter((name) => name.startsWith('pre-migration-'))).toHaveLength(1);
    await connect();

    await app.stop();
    const later = migrations.splice(migrations.findIndex((m) => m.version === 16));
    openDatabase(config.dataDir).close();
    migrations.push(...later);
    await start();
    expect(cookieNamed(await login(), 'life_hub_session')).toBeDefined();
  });

  it('works directly over HTTP when APP_URL is that address', async () => {
    await app.stop();
    await start({ APP_URL: 'http://hub.example:3000' });
    const headers = { 'X-Forwarded-Host': 'hub.example:3000', 'X-Forwarded-Proto': 'http', Origin: 'http://hub.example:3000' };
    const res = await call('POST', '/api/v1/auth/oidc/login', { headers });
    expect(res.cookies[0]).not.toContain('Secure');
    expect(new URL(res.body.url as string).searchParams.get('redirect_uri')).toBe(`http://hub.example:3000${CALLBACK}`);
  });

  it('builds the way back from APP_URL, whatever the headers say', async () => {
    const res = await call('POST', '/api/v1/auth/oidc/login', { headers: { 'X-Forwarded-Host': 'localhost', Origin: 'https://localhost' } });
    expect(res.status).toBe(404);
    const { url } = await begin('login');
    expect(new URL(url).searchParams.get('redirect_uri')).toBe(APP_URL + CALLBACK);
  });
});

describe('the way back', () => {
  /** Signing in fails with this outcome and leaves nothing behind. */
  async function fails(outcome: string, res: Res) {
    expect([res.status, res.location]).toEqual([303, `/anmelden?oidc=${outcome}`]);
    expect(cookieNamed(res, 'life_hub_session')).toBeUndefined();
  }

  it('refuses ID tokens that are not for this sign-in', async () => {
    await connect();
    const now = Math.floor(Date.now() / 1000);
    const wrong: [string, Partial<MockOidc['behavior']>][] = [
      ['issuer', { claims: { iss: 'https://evil.example' } }],
      ['audience', { claims: { aud: 'another-app' } }],
      ['nonce', { claims: { nonce: 'another-nonce' } }],
      ['missing nonce', { claims: { nonce: undefined } }],
      ['expired', { claims: { iat: now - 7200, exp: now - 3600 } }],
      ['signature', { foreignKey: true }],
    ];
    for (const [name, behavior] of wrong) {
      idp.reset();
      Object.assign(idp.behavior, behavior);
      const { url, flow } = await begin('login');
      const res = await back(idp.answer(url), [flow]);
      expect(idp.requests, name).toContain('/token');
      await fails('failed', res);
    }
    idp.reset();
    expect((await login()).location).toBe('/anmelden');
  });

  it('refuses a wrong or missing state without asking the service', async () => {
    await connect();
    for (const state of ['wrong', null]) {
      const { url, flow } = await begin('login');
      const address = new URL(idp.answer(url));
      if (state) address.searchParams.set('state', state);
      else address.searchParams.delete('state');
      idp.reset();
      await fails('failed', await back(address.href, [flow]));
      expect(idp.requests).toEqual([]);
    }
  });

  it('works only in the browser that began, and once', async () => {
    await connect();
    const { url, flow } = await begin('login');
    const address = idp.answer(url);
    idp.reset();
    await fails('expired', await back(address, [])); // another browser
    await fails('expired', await back(address, ['life_hub_oidc=guessed']));
    expect(idp.requests).toEqual([]);
    expect((await back(address, [flow])).location).toBe('/anmelden');
    await fails('expired', await back(address, [flow])); // again
    await fails('expired', await back(idp.answer(url), [flow])); // with a new code
  });

  it('lets only one of two simultaneous returns win', async () => {
    await connect();
    const { url, flow } = await begin('login');
    const address = idp.answer(url);
    const results = await Promise.all([back(address, [flow]), back(address, [flow])]);
    expect(results.map((r) => r.location).sort()).toEqual(['/anmelden', '/anmelden?oidc=expired']);
  });

  it('does not mix up two browsers', async () => {
    await connect();
    const mine = await begin('login');
    const other = await begin('login');
    await fails('failed', await back(idp.answer(other.url), [mine.flow]));
  });

  it('expires after ten minutes', async () => {
    await connect();
    const { url, flow } = await begin('login');
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000 + 1);
    await fails('expired', await back(idp.answer(url), [flow]));
  });

  it('says when it was cancelled at the service', async () => {
    const signingIn = await begin('login', undefined, { returnTo: '/feeds' });
    expect((await back(idp.answer(signingIn.url, 'deny'), [signingIn.flow])).location).toBe('/anmelden?ziel=%2Ffeeds&oidc=denied');
    const linking = await begin('link', cookie);
    expect((await back(idp.answer(linking.url, 'deny'), [linking.flow, cookie])).location).toBe('/mehr?oidc=denied');
    expect(links()).toEqual([]);
  });

  it('connects only within the session that asked for it', async () => {
    const other = (await call('POST', '/api/v1/auth/login', { body: { username: 'alex', password: PASSWORD } })).cookies[0]!.split(';')[0]!;
    for (const as of [other, undefined]) {
      const { url, flow } = await begin('link', cookie);
      const res = await back(idp.answer(url), [flow, as]);
      expect(res.location).toBe('/mehr?oidc=expired');
    }
    // The session ends while the browser is at the service.
    const { url, flow } = await begin('link', cookie);
    await call('DELETE', '/api/v1/auth/sessions/others', { cookie: other });
    expect((await back(idp.answer(url), [flow, cookie])).location).toBe('/mehr?oidc=expired');
    expect(links()).toEqual([]);
    expect((await call('POST', '/api/v1/auth/oidc/link')).status).toBe(401);
  });

  it('never connects with a flow that was begun for signing in', async () => {
    const { url, flow } = await begin('login');
    expect((await back(idp.answer(url), [flow, cookie])).location).toBe('/anmelden?oidc=not_linked');
    expect(links()).toEqual([]);
    expect(await session(cookie)).toMatchObject({ state: 'signed_in' });
  });

  it('needs the Origin of the app to begin', async () => {
    for (const Origin of ['https://evil.example', 'null', '']) {
      expect((await call('POST', '/api/v1/auth/oidc/login', { headers: { Origin } })).status).toBe(403);
      expect((await call('POST', '/api/v1/auth/oidc/link', { cookie, headers: { Origin } })).status).toBe(403);
      expect((await call('DELETE', '/api/v1/auth/oidc/link', { cookie, headers: { Origin } })).status).toBe(403);
    }
  });
});

describe('when the service does not work', () => {
  const passwordWorks = async () =>
    expect((await call('POST', '/api/v1/auth/login', { body: { username: 'alex', password: PASSWORD } })).status).toBe(200);

  it('starts without asking it, and asks at most once in ten seconds while it is down', async () => {
    expect(idp.requests).toEqual([]);
    const port = portOf(idp.server);
    await close(idp.server);
    await app.stop();
    await start();
    const results = await Promise.all([1, 2, 3].map(() => call('POST', '/api/v1/auth/oidc/login')));
    for (const res of results) expect([res.status, res.body.error?.code, res.cookies]).toEqual([503, 'oidc_unreachable', []]);
    await passwordWorks();

    await listen(idp.server, port);
    expect((await call('POST', '/api/v1/auth/oidc/login')).status).toBe(503);
    expect(idp.requests).toEqual([]);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 10_001);
    await Promise.all([begin('login'), begin('login')]);
    await begin('login');
    expect(idp.requests).toEqual(['/.well-known/openid-configuration']);
  });

  it('gives up on a service that never answers', async () => {
    idp.behavior.silent = true;
    const since = Date.now();
    expect((await call('POST', '/api/v1/auth/oidc/login')).status).toBe(503);
    expect(Date.now() - since).toBeLessThan(8000);
    await passwordWorks();
  }, 15_000);

  it('says so when it fails on the way back', async () => {
    const { url, flow } = await begin('login');
    const address = idp.answer(url);
    await close(idp.server);
    expect((await back(address, [flow])).location).toBe('/anmelden?oidc=unreachable');
    await listen(idp.server);
  });

  it('refuses a service that calls itself something else, and a wrong client secret', async () => {
    const real = issuer;
    issuer = 'https://evil.example';
    expect((await call('POST', '/api/v1/auth/oidc/login')).status).toBe(503);
    issuer = real;
    await app.stop();
    await start({ OIDC_CLIENT_SECRET: 'wrong-client-secret' });
    expect((await login()).location).toBe('/anmelden?oidc=failed');
    expect(output.join('')).toContain('"reason":"invalid_client"');
    await passwordWorks();
  });

  it('logs only known codes, never a word the service chose', async () => {
    for (const [error, reason] of [['server_error', 'server_error'], ['private_word_of_the_service', 'OAUTH_AUTHORIZATION_RESPONSE_ERROR']] as const) {
      const { url, flow } = await begin('login');
      const address = new URL(idp.answer(url, 'deny'));
      address.searchParams.set('error', error);
      expect((await back(address.href, [flow])).location).toBe('/anmelden?oidc=failed');
      expect(output.at(-1)).toContain(`"reason":"${reason}"`);
    }
    expect(output.join('')).not.toContain('private_word');
  });
});

it('keeps codes, tokens, secrets and the identity out of logs and of the database', async () => {
  await connect();
  await login();
  idp.behavior.claims = { aud: 'another-app' };
  const { url, flow } = await begin('login');
  await back(idp.answer(url), [flow]);
  const query = new URL(url).searchParams;
  const secrets = [...idp.secrets, CLIENT.clientSecret, flow.split('=')[1]!, query.get('state')!, query.get('nonce')!];
  expect(secrets.length).toBeGreaterThan(12);
  const logs = output.join('');
  expect(logs).toContain('central sign-in failed');
  app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const stored = fs.readFileSync(path.join(config.dataDir, 'life-hub.db'), 'latin1');
  expect(stored).toContain('subject-1');
  for (const secret of secrets) {
    expect(logs).not.toContain(secret);
    expect(stored).not.toContain(secret);
  }
  expect(logs).not.toContain('subject-1');
});
