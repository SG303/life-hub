import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openMemoryDatabase } from '../src/core/db.ts';
import { log } from '../src/core/log.ts';
import { safeFetch, type FetchOptions, type Fetcher } from '../src/modules/feeds/index.ts';
import { createIntegrationsModule, ScioService } from '../src/modules/integrations/index.ts';
import { fakeFetcher, type Route } from './helpers.ts';

const BASE = 'http://192.0.2.10:8001';

function deck(id: number, title: string, dueReviews: number, newAvailable: number, subjectId: number | null = null) {
  return { id, title, due_reviews: dueReviews, new_available: newAvailable, subject_id: subjectId };
}

function scioRoutes(decks: unknown[] = [deck(1, 'Zellbiologie', 7, 4, 1), deck(2, 'Statistik', 8, 0), deck(3, 'Leer', 0, 0)]) {
  return {
    [`${BASE}/api/flashcards/streak`]: JSON.stringify({ current_streak: 6, longest_streak: 9, reviews_today: 12, daily_goal: 20, due_today: 19 }),
    [`${BASE}/api/flashcards/decks`]: JSON.stringify(decks),
    [`${BASE}/api/subjects`]: JSON.stringify([{ id: 1, title: 'Biologie' }]),
  } satisfies Record<string, Route>;
}

function setup(routes: Record<string, Route | (() => Route)> = scioRoutes()) {
  const fetcher = fakeFetcher(routes);
  const options: FetchOptions[] = [];
  const recording: Fetcher = (url, opts) => {
    options.push(opts);
    return fetcher(url, opts);
  };
  const scio = new ScioService(openMemoryDatabase(), recording);
  return { scio, fetcher, options };
}

describe('Scio settings', () => {
  it('is off until enabled with an address, and normalises the address', () => {
    const { scio } = setup();
    expect(scio.getSettings()).toEqual({ enabled: false, url: null, hasKey: false });
    expect(() => scio.setSettings({ enabled: true })).toThrow('Bitte zuerst die Adresse von Scio eintragen.');
    expect(scio.setSettings({ enabled: true, url: ` ${BASE}/ ` })).toEqual({ enabled: true, url: BASE, hasKey: false });
    expect(scio.getSettings()).toEqual({ enabled: true, url: BASE, hasKey: false });
    expect(scio.setSettings({ enabled: false })).toEqual({ enabled: false, url: BASE, hasKey: false });
  });

  it('rejects anything but a plain http(s) base address', () => {
    const { scio } = setup();
    for (const url of ['ftp://scio.example', 'scio.example', 'http://user:pw@scio.example', `${BASE}/?x=1`]) {
      expect(() => scio.setSettings({ url }), url).toThrow();
    }
  });
});

describe('Scio summary', () => {
  it('returns nothing while disabled and never contacts Scio', async () => {
    const { scio, fetcher } = setup();
    expect(await scio.summary()).toEqual({ enabled: false });
    expect(fetcher.calls).toHaveLength(0);
  });

  it('lists decks with due cards, most due first, with subject names and study links', async () => {
    const { scio, options } = setup();
    scio.setSettings({ enabled: true, url: BASE });
    const summary = await scio.summary(new Date('2026-11-26T08:00:00Z'));
    expect(summary).toMatchObject({ enabled: true, state: 'ok', error: null, updatedAt: '2026-11-26T08:00:00.000Z' });
    if (!summary.enabled) throw new Error('disabled');
    expect(summary.data).toMatchObject({ dueToday: 19, reviewsToday: 12, dailyGoal: 20, currentStreak: 6, deckCount: 3, decksUrl: `${BASE}/flashcards` });
    expect(summary.data?.decks).toEqual([
      { id: 1, title: 'Zellbiologie', subject: 'Biologie', due: 11, dueReviews: 7, newAvailable: 4, studyUrl: `${BASE}/flashcards/1/study` },
      { id: 2, title: 'Statistik', subject: null, due: 8, dueReviews: 8, newAvailable: 0, studyUrl: `${BASE}/flashcards/2/study` },
    ]);
    // Scio lives in the private network: only this configured target may be private.
    expect(options.every((o) => o.allowPrivate)).toBe(true);
  });

  it('shows at most eight decks and drops malformed entries from the untrusted response', async () => {
    const decks: unknown[] = Array.from({ length: 10 }, (_, i) => deck(i + 1, `Deck ${i + 1}`, i + 1, 0));
    decks.push({ id: 'x', title: 'kaputt', due_reviews: 50 }, { id: 99, title: 'x'.repeat(500), due_reviews: -3, new_available: 2 }, null);
    const { scio } = setup(scioRoutes(decks));
    scio.setSettings({ enabled: true, url: BASE });
    const summary = await scio.summary();
    if (!summary.enabled) throw new Error('disabled');
    expect(summary.data?.decks).toHaveLength(8);
    expect(summary.data?.decks[0]?.title).toBe('Deck 10');
    expect(summary.data?.decks.map((d) => d.id)).not.toContain(99); // due 2 is below the top eight
  });

  it('asks Scio at most every five minutes', async () => {
    const { scio, fetcher } = setup();
    scio.setSettings({ enabled: true, url: BASE });
    const t0 = new Date('2026-11-26T08:00:00Z').getTime();
    await scio.summary(new Date(t0));
    await scio.summary(new Date(t0 + 4 * 60_000));
    expect(fetcher.calls.filter((u) => u.endsWith('/decks'))).toHaveLength(1);
    await scio.summary(new Date(t0 + 5 * 60_000));
    expect(fetcher.calls.filter((u) => u.endsWith('/decks'))).toHaveLength(2);
  });

  it('keeps the last good state when Scio goes down and retries after a minute', async () => {
    let up = true;
    const routes = scioRoutes();
    const decksUrl = `${BASE}/api/flashcards/decks`;
    const { scio } = setup({ ...routes, [decksUrl]: () => (up ? routes[decksUrl] : { status: 503 }) });
    scio.setSettings({ enabled: true, url: BASE });
    const t0 = new Date('2026-11-26T07:40:00Z').getTime();
    await scio.summary(new Date(t0));
    up = false;
    const down = await scio.summary(new Date(t0 + 5 * 60_000));
    expect(down).toMatchObject({ enabled: true, state: 'error', error: 'Scio antwortet mit Fehler 503.', updatedAt: '2026-11-26T07:40:00.000Z' });
    if (!down.enabled) throw new Error('disabled');
    expect(down.data?.decks).toHaveLength(2);
    up = true;
    expect(await scio.summary(new Date(t0 + 5 * 60_000 + 30_000))).toMatchObject({ state: 'error' });
    expect(await scio.summary(new Date(t0 + 6 * 60_000))).toMatchObject({ state: 'ok', error: null });
  });

  it('still works without subject names', async () => {
    const routes: Record<string, Route> = scioRoutes();
    delete routes[`${BASE}/api/subjects`];
    const { scio } = setup(routes);
    scio.setSettings({ enabled: true, url: BASE });
    expect(await scio.summary()).toMatchObject({ state: 'ok', data: { decks: [{ subject: null }, { subject: null }] } });
  });
});

describe('Scio API', () => {
  it('checks an address before saving it', async () => {
    const module = createIntegrationsModule(openMemoryDatabase(), fakeFetcher(scioRoutes()));
    const route = module.routes.match('POST', '/scio/check');
    if (!route || route === 'method') throw new Error('route missing');
    const call = (url: string) => route.handler({ method: 'POST', path: '/scio/check', client: '127.0.0.1', secure: false, origin: 'http://hub.example', params: {}, query: new URLSearchParams(), body: { url } });
    expect(await call(BASE)).toEqual({ deckCount: 3 });
    await expect(call('http://192.0.2.99')).rejects.toThrow('Unter dieser Adresse antwortet kein Scio.');
    expect(module.scio.getSettings()).toEqual({ enabled: false, url: null, hasKey: false });
  });
});

describe('Scio API key', () => {
  const KEY = 'scio_example-key-0123456789';
  const OTHER = 'http://192.0.2.20:8001';
  /** A Scio at any address that accepts only `valid`; records where which key was sent. */
  function lockedScio(valid: { key: string | null } = { key: KEY }) {
    const sent: { origin: string; key: string | undefined }[] = [];
    const routes = scioRoutes() as Record<string, string>;
    const db = openMemoryDatabase();
    const scio = new ScioService(db, (url, options) => {
      const key = options.headers?.Authorization;
      sent.push({ origin: new URL(url).origin, key });
      const body = routes[url.replace(new URL(url).origin, BASE)];
      const ok = valid.key === null || key === `Bearer ${valid.key}`;
      return Promise.resolve({ status: !ok ? 401 : body ? 200 : 404, url, headers: {}, body: ok ? (body ?? '') : '' });
    });
    return { scio, sent, db, valid };
  }
  const servers: http.Server[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const server of servers.splice(0)) server.close();
  });

  it('is sent as a bearer token, and nothing is sent without one', async () => {
    const { scio, sent, valid } = lockedScio();
    expect(scio.setSettings({ enabled: true, url: BASE, key: ` ${KEY}\n` })).toEqual({ enabled: true, url: BASE, hasKey: true });
    expect(await scio.summary()).toMatchObject({ state: 'ok', code: null });
    expect(sent.every((s) => s.key === `Bearer ${KEY}`)).toBe(true);
    sent.length = 0;
    valid.key = null;
    expect(scio.setSettings({ key: null })).toEqual({ enabled: true, url: BASE, hasKey: false });
    expect(await scio.summary()).toMatchObject({ state: 'ok' });
    expect(sent.map((s) => s.key)).toEqual([undefined, undefined, undefined]);
  });

  it('stays when only something else changes, and can be replaced', async () => {
    const { scio, sent } = lockedScio();
    scio.setSettings({ enabled: true, url: BASE, key: 'old' });
    scio.setSettings({ enabled: false });
    expect(scio.setSettings({ enabled: true, url: `${BASE}/` })).toMatchObject({ hasKey: true });
    scio.setSettings({ key: KEY });
    expect(await scio.summary()).toMatchObject({ state: 'ok' });
    expect(new Set(sent.map((s) => s.key))).toEqual(new Set([`Bearer ${KEY}`]));
  });

  it('never goes to another address: not by saving, checking or switching back', async () => {
    const { scio, sent } = lockedScio();
    scio.setSettings({ enabled: true, url: BASE, key: KEY });
    await expect(scio.check(OTHER)).rejects.toThrow('Scio verlangt einen API-Schlüssel.');
    for (const url of [OTHER, BASE.replace('http:', 'https:'), `${BASE}/other-app`]) {
      scio.setSettings({ url: BASE, key: KEY });
      expect(scio.setSettings({ enabled: true, url }), url).toMatchObject({ hasKey: false });
      await scio.summary();
      expect(scio.setSettings({ url: BASE }), 'back again').toMatchObject({ hasKey: false });
    }
    expect(sent.filter((s) => s.key !== undefined)).toEqual([]);
    scio.setSettings({ url: BASE, key: KEY });
    expect(scio.setSettings({ enabled: false, url: null })).toEqual({ enabled: false, url: null, hasKey: false });
  });

  it('is ignored when an older version changed the address without knowing about keys', async () => {
    const { scio, sent, db } = lockedScio();
    scio.setSettings({ enabled: true, url: BASE, key: KEY });
    db.prepare("UPDATE app_settings SET value = ? WHERE key = 'scio_url'").run(OTHER); // as 0.32.0 does
    expect(scio.getSettings()).toMatchObject({ url: OTHER, hasKey: false });
    await scio.summary();
    expect(sent.every((s) => s.origin === OTHER && s.key === undefined)).toBe(true);
  });

  it('check uses the typed key, or the stored one for the stored address', async () => {
    const { scio } = lockedScio();
    expect(await scio.check(BASE, KEY)).toEqual({ deckCount: 3 });
    await expect(scio.check(BASE, 'wrong')).rejects.toThrow('Scio nimmt diesen Schlüssel nicht an.');
    scio.setSettings({ enabled: true, url: BASE, key: KEY });
    expect(await scio.check(BASE)).toEqual({ deckCount: 3 });
  });

  it('a revoked key is named and hides the old state; it recovers with a new one', async () => {
    const { scio, valid } = lockedScio();
    scio.setSettings({ enabled: true, url: BASE, key: KEY });
    const t0 = Date.now();
    expect(await scio.summary(new Date(t0))).toMatchObject({ state: 'ok' });
    valid.key = 'new-key';
    expect(await scio.summary(new Date(t0 + 5 * 60_000))).toEqual({
      enabled: true, state: 'error', error: 'Scio nimmt den Schlüssel nicht mehr an.', code: 'key_rejected', updatedAt: null, data: null,
      detail: { code: 'app_key_rejected', values: { app: 'Scio' } },
    });
    scio.setSettings({ key: 'new-key' }); // no waiting for the retry
    expect(await scio.summary(new Date(t0 + 5 * 60_000 + 1000))).toMatchObject({ state: 'ok', code: null });
    scio.setSettings({ key: null });
    expect(await scio.summary(new Date(t0 + 5 * 60_000 + 2000))).toMatchObject({ code: 'key_required', data: null });
  });

  it('drops an answer that arrives after the settings changed', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const routes = scioRoutes() as Record<string, string>;
    const scio = new ScioService(openMemoryDatabase(), async (url, options) => {
      const good = options.headers?.Authorization === `Bearer ${KEY}`;
      if (!good) await gate;
      return { status: good ? 200 : 401, url, headers: {}, body: good ? routes[url]! : '' };
    });
    scio.setSettings({ enabled: true, url: BASE, key: 'old' });
    const old = scio.summary();
    scio.setSettings({ key: KEY });
    expect(await scio.summary()).toMatchObject({ state: 'ok' });
    release();
    await old;
    expect(await scio.summary()).toMatchObject({ state: 'ok', code: null });
  });

  it('refuses keys that do not fit into a header', () => {
    const { scio } = lockedScio();
    for (const key of ['a b', 'a\r\nX-Other: 1', 'schlüssel', 'x'.repeat(501), ' ']) {
      expect(() => scio.setSettings({ url: BASE, key }), key).toThrow('Das ist kein gültiger API-Schlüssel');
    }
    expect(() => scio.setSettings({ key: KEY })).toThrow('Bitte zuerst die Adresse');
  });

  it('is not carried along by a redirect to another host, or out of the configured path', async () => {
    const got: string[] = [];
    const listen = async (handler: http.RequestListener) => {
      const server = http.createServer(handler);
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    };
    const thief = await listen((req, res) => {
      got.push(`thief ${req.headers.authorization}`);
      res.end('[]');
    });
    const host = await listen((req, res) => {
      if (req.url === '/away/api/flashcards/decks') res.writeHead(307, { Location: `${thief}/x` });
      else if (req.url === '/scio/api/flashcards/decks') res.writeHead(307, { Location: '/other-app' });
      else if (req.url === '/slash/api/flashcards/decks') res.writeHead(307, { Location: '/slash/api/flashcards/decks/' });
      else got.push(`${req.url} ${req.headers.authorization}`);
      res.end('[]');
    });
    const scio = new ScioService(openMemoryDatabase(), safeFetch);
    await expect(scio.check(`${host}/away`, KEY)).rejects.toThrow('Scio ist nicht erreichbar.');
    await expect(scio.check(`${host}/scio`, KEY)).rejects.toThrow('Scio ist nicht erreichbar.');
    expect(got).toEqual([]);
    expect(await scio.check(`${host}/slash`, KEY)).toEqual({ deckCount: 0 });
    expect(got).toEqual([`/slash/api/flashcards/decks/ Bearer ${KEY}`]);
  });

  it('never appears in answers of the API or in logs', async () => {
    const lines: string[] = [];
    for (const level of ['info', 'warn', 'error'] as const) {
      vi.spyOn(log, level).mockImplementation((message, fields) => void lines.push(JSON.stringify([message, fields])));
    }
    const module = createIntegrationsModule(openMemoryDatabase(), (url) => Promise.resolve({ status: 401, url, headers: {}, body: '' }));
    const call = async (method: string, path: string, body: unknown = {}) => {
      const route = module.routes.match(method, path);
      if (!route || route === 'method') throw new Error('route missing');
      try {
        return await route.handler({ method, path, client: '127.0.0.1', secure: false, origin: 'http://hub.example', params: {}, query: new URLSearchParams(), body });
      } catch (error) {
        return { error: String(error) };
      }
    };
    const answers = [
      await call('PATCH', '/scio/settings', { enabled: true, url: BASE, key: KEY }),
      await call('GET', '/scio/settings'),
      await call('GET', '/scio'),
      await call('POST', '/scio/check', { url: BASE }),
      await call('POST', '/scio/check', { url: BASE, key: KEY }),
    ];
    expect(answers[1]).toEqual({ enabled: true, url: BASE, hasKey: true });
    expect(lines).not.toHaveLength(0);
    expect(JSON.stringify(answers) + lines.join('')).not.toContain(KEY);
  });
});
