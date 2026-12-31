import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { openMemoryDatabase } from '../src/core/db.ts';
import { log } from '../src/core/log.ts';
import { FetchError, type Fetcher } from '../src/modules/feeds/index.ts';
import { BatzenService } from '../src/modules/integrations/index.ts';
import { signIn, testConfig } from './helpers.ts';

const BASE = 'https://batzen.example';
const KEY = 'batzen_example-key-0123456789';

/** A Batzen that answers like 0.6.0, amounts included. */
function fakeBatzen() {
  const state = {
    key: KEY as string | null,
    up: true,
    bills: [
      { name: 'Haftpflicht', month: '2027-01', amount: 31234 },
      { name: 'Velokasse', month: '2027-01', amount: 4567 },
    ],
    due: false,
    calls: [] as string[],
  };
  const fetcher: Fetcher = (url, options) => {
    state.calls.push(url);
    if (!state.up) return Promise.reject(new FetchError('network', 'ECONNREFUSED'));
    const answer = (status: number, body: unknown) => Promise.resolve({ status, url, headers: {}, body: JSON.stringify(body) });
    if (options.headers?.Authorization !== `Bearer ${state.key}`) return answer(401, { error: { code: 'invalid_key', message: 'x' } });
    if (url === `${BASE}/api/v1/bills?months=1`) return answer(200, { currency: 'CHF', bills: state.bills });
    if (url === `${BASE}/api/v1/check-in`) return answer(200, { due: state.due });
    return answer(404, {});
  };
  return { state, fetcher };
}

function setup(timeZone = 'Europe/Zurich') {
  const { state, fetcher } = fakeBatzen();
  const batzen = new BatzenService(openMemoryDatabase(), fetcher, timeZone);
  batzen.setSettings({ enabled: true, url: BASE, key: KEY });
  /** The data shown at a local time in Zurich (winter: UTC+1). */
  const at = async (local: string) => {
    const summary = await batzen.summary(new Date(`${local}+01:00`));
    if (!summary.enabled) throw new Error('disabled');
    return summary;
  };
  return { state, batzen, at };
}

describe('Batzen hint', () => {
  it('names what is due from the 1st to the 7th, in the time zone of the app', async () => {
    const { at } = setup();
    const due = { month: '2027-01', names: ['Haftpflicht', 'Velokasse'], more: 0 };
    expect((await at('2027-01-01T00:00:00')).data).toEqual({ due, checkInDue: false, url: `${BASE}/`, checkInUrl: `${BASE}/check-in` });
    expect((await at('2027-01-07T23:59:59')).data?.due).toEqual(due);
    expect((await at('2027-01-08T00:00:00')).data?.due).toBeNull();
    expect((await at('2027-01-31T12:00:00')).data?.due).toBeNull();

    const tokyo = setup('Asia/Tokyo');
    expect((await tokyo.at('2027-01-07T16:00:00')).data?.due).toBeNull(); // the 8th there
  });

  it('changes with the day without asking Batzen again', async () => {
    const { state, at } = setup();
    expect((await at('2027-01-07T23:59:30')).data?.due).not.toBeNull();
    const calls = state.calls.length;
    expect((await at('2027-01-08T00:00:10')).data?.due).toBeNull();
    expect(state.calls).toHaveLength(calls);
  });

  it('never shows last month as due after the month has changed', async () => {
    const { state, at } = setup();
    state.bills = [{ name: 'Steuern', month: '2026-12', amount: 1 }];
    expect((await at('2026-12-31T23:59:30')).data?.due).toBeNull();
    // The answer is still the one from before midnight, or Batzen's clock is behind.
    expect((await at('2027-01-01T00:00:10')).data?.due).toBeNull();
    state.bills = [{ name: 'Haftpflicht', month: '2027-01', amount: 1 }];
    expect((await at('2027-01-01T00:01:00')).data?.due).toEqual({ month: '2027-01', names: ['Haftpflicht'], more: 0 });
  });

  it('shortens many names', async () => {
    const { state, at } = setup();
    const names = (count: number) => (state.bills = Array.from({ length: count }, (_, i) => ({ name: `Posten ${i + 1}`, month: '2027-01', amount: 1 })));
    names(3);
    expect((await at('2027-01-02T08:00:00')).data?.due).toMatchObject({ names: ['Posten 1', 'Posten 2', 'Posten 3'], more: 0 });
    names(5);
    expect((await at('2027-01-02T09:00:00')).data?.due).toMatchObject({ names: ['Posten 1', 'Posten 2'], more: 3 });
  });

  it('shows a check-in on any day until it is made, at most a minute longer', async () => {
    const { state, at } = setup();
    state.due = true;
    expect((await at('2027-01-20T08:00:00')).data).toMatchObject({ due: null, checkInDue: true });
    state.due = false;
    expect((await at('2027-01-20T08:01:00')).data).toMatchObject({ checkInDue: false });
  });

  it('keeps the last state for a day while Batzen is unreachable', async () => {
    const { state, at } = setup();
    state.due = true;
    await at('2027-01-05T08:00:00');
    state.up = false;
    expect(await at('2027-01-05T09:00:00')).toMatchObject({
      state: 'error', error: 'Batzen ist nicht erreichbar.', code: null, updatedAt: '2027-01-05T07:00:00.000Z', data: { due: { names: ['Haftpflicht', 'Velokasse'] }, checkInDue: true },
    });
    expect((await at('2027-01-06T08:00:01')).data).toBeNull();
    state.up = true;
    expect(await at('2027-01-06T08:02:00')).toMatchObject({ state: 'ok', data: { checkInDue: true } });
  });

  it('names a revoked or missing key and shows nothing else', async () => {
    const { state, batzen, at } = setup();
    await at('2027-01-05T08:00:00');
    state.key = null;
    expect(await at('2027-01-05T08:01:00')).toEqual({
      enabled: true, state: 'error', error: 'Batzen nimmt den Schlüssel nicht mehr an.', code: 'key_rejected', updatedAt: null, data: null,
      detail: { code: 'app_key_rejected', values: { app: 'Batzen' } },
    });
    batzen.setSettings({ key: null });
    expect(await at('2027-01-05T08:01:01')).toMatchObject({ error: 'Batzen verlangt einen API-Schlüssel.', code: 'key_required', data: null });
  });

  it('checks address and key before saving, and refuses another app', async () => {
    const { state, batzen } = setup();
    expect(await batzen.check(BASE)).toEqual({ ok: true });
    await expect(batzen.check(BASE, 'wrong')).rejects.toThrow('Batzen nimmt diesen Schlüssel nicht an.');
    await expect(batzen.check(`${BASE}/else`, KEY)).rejects.toThrow('Unter dieser Adresse antwortet kein Batzen.');
    await expect(batzen.check('https://other.example')).rejects.toThrow('Batzen verlangt einen API-Schlüssel.');
    state.bills = 'nonsense' as never;
    await expect(batzen.check(BASE)).rejects.toThrow('Unter dieser Adresse antwortet kein Batzen.');
  });

  it('drops malformed entries of the untrusted answer', async () => {
    const { state, at } = setup();
    state.bills = [null, { name: 7, month: '2027-01' }, { name: ' ', month: '2027-01' }, { name: 'Ohne Monat' }, { name: 'x'.repeat(500), month: '2027-01' }] as never;
    expect((await at('2027-01-03T08:00:00')).data?.due?.names).toEqual(['x'.repeat(80)]);
  });
});

describe('finance data stays with the signed-in user', () => {
  let config: Config;
  let app: App;
  let base: string;
  let Cookie: string;
  const fake = fakeBatzen();

  beforeEach(async () => {
    config = testConfig();
    app = createApp(config, { fetcher: fake.fetcher });
    await app.start();
    base = `http://127.0.0.1:${(app.uiServer.address() as { port: number }).port}`;
    Cookie = await signIn(app, config);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await app.stop();
    fs.rmSync(config.dataDir, { recursive: true, force: true });
  });

  it('no amount leaves the server, and no key, other route, MCP tool, log or database file shows anything of it', async () => {
    const lines: string[] = [];
    for (const level of ['info', 'warn', 'error'] as const) {
      vi.spyOn(log, level).mockImplementation((message, fields) => void lines.push(JSON.stringify([message, fields])));
    }
    vi.setSystemTime(new Date('2027-01-03T08:00:00Z'));
    const get = async (route: string, headers: Record<string, string>) => {
      const res = await fetch(`${base}/api/v1${route}`, { headers });
      return { status: res.status, text: await res.text() };
    };
    const saved = await fetch(`${base}/api/v1/integrations/batzen/settings`, {
      method: 'PATCH',
      headers: { Cookie, Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, url: BASE, key: KEY }),
    });
    expect(await saved.json()).toEqual({ enabled: true, url: BASE, hasKey: true });
    const own = await get('/integrations/batzen', { Cookie });
    expect(own.text).toContain('Haftpflicht');
    for (const secret of ['31234', '4567', 'amount', KEY]) expect(own.text).not.toContain(secret);
    expect((await get('/integrations/batzen/settings', { Cookie })).text).not.toContain(KEY);

    const session = app.auth.service.resolve(Cookie.split('=')[1]!)!.session;
    const others: string[] = [];
    for (const access of ['read', 'write'] as const) {
      const { key } = app.auth.keys.create(session, { name: access, access, device: access === 'write' });
      const Authorization = `Bearer ${key}`;
      for (const route of ['/integrations/batzen', '/integrations/batzen/settings']) expect((await get(route, { Authorization })).status).toBe(403);
      for (const { route, access: level } of app.api.list()) {
        if (level !== 'read' || route.includes(':') || !route.startsWith('GET')) continue;
        others.push((await get(route.replace('GET /api/v1', ''), { Authorization })).text);
      }
    }
    const mcp = async (method: string, params: unknown) => {
      const res = await fetch(`http://127.0.0.1:${(app.mcpServer.address() as { port: number }).port}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.mcpAuthToken}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      return res.text();
    };
    others.push(await mcp('tools/list', {}), await mcp('tools/call', { name: 'search', arguments: { query: 'Haftpflicht' } }), await mcp('tools/call', { name: 'list_tasks', arguments: {} }));
    fake.state.up = false;
    vi.setSystemTime(new Date('2027-01-03T08:05:00Z'));
    await get('/integrations/batzen', { Cookie });
    fake.state.up = true;
    expect(lines.join('\n')).toContain('batzen refresh failed');

    app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const file = fs.readFileSync(path.join(config.dataDir, 'life-hub.db'), 'latin1');
    expect(file).toContain(KEY); // it has to be sent, so it is readable there: the README says so
    for (const [place, text] of [['answers', others.join('\n')], ['log', lines.join('\n')], ['database', file]] as const) {
      expect(text, place).not.toContain('Velokasse');
      expect(text, place).not.toContain('31234');
    }
    expect(others.join('\n') + lines.join('\n')).not.toContain(KEY);
  });
});
