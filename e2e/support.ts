import os from 'node:os';
import path from 'node:path';
import { expect, request as playwrightRequest, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { ACCOUNT } from '../test/harness/harness.ts';

export { ACCOUNT };

/** Cookies of a signed-in browser; every test starts with them (see playwright.config.ts). */
export const SIGNED_IN = path.join(os.tmpdir(), 'life-hub-e2e-session.json');

/** Signs in as a new device and keeps its cookies for the tests that follow. */
export async function saveSignedIn(): Promise<void> {
  const context = await playwrightRequest.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  await api(context).post('/auth/login', ACCOUNT);
  await context.storageState({ path: SIGNED_IN });
  await context.dispose();
}

export const BASE = 'https://127.0.0.1:4643';
export const CONTROL = 'http://127.0.0.1:4610/__control';

/** Base URL of the fixture server as Life Hub sees it (differs in Docker mode). */
export async function fixturesForApp(): Promise<string> {
  const info = (await (await fetch(`${CONTROL}/info`)).json()) as { fixturesForApp: string };
  return info.fixturesForApp;
}

/** Opens the ⋯ action sheet of a task or feed entry and returns it. */
export async function openActions(page: Page, row: Locator): Promise<Locator> {
  await row.getByRole('button', { name: /^Aktionen:/ }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  return sheet;
}

export async function control(path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${CONTROL}${path}`, {
    method: path.endsWith('turns') ? 'GET' : 'POST',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`control ${path}: ${res.status}`);
  return res.json();
}

/** Same-origin JSON API calls (the API rejects writes without a matching Origin). */
export function api(request: APIRequestContext) {
  const headers = { Origin: BASE, 'Content-Type': 'application/json' };
  return {
    get: async <T>(path: string) => (await (await request.get(`/api/v1${path}`)).json()) as T,
    post: async <T>(path: string, data: unknown) => {
      const res = await request.post(`/api/v1${path}`, { headers, data });
      expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
      return (await res.json()) as T;
    },
    patch: async <T>(path: string, data: unknown) => {
      const res = await request.patch(`/api/v1${path}`, { headers, data });
      expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
      return (await res.json()) as T;
    },
    delete: async (path: string) => {
      const res = await request.delete(`/api/v1${path}`, { headers: { Origin: BASE } });
      expect(res.ok()).toBeTruthy();
    },
  };
}

export async function removeAllSources(request: APIRequestContext): Promise<void> {
  const client = api(request);
  const { items } = await client.get<{ items: { id: number }[] }>('/feeds/sources');
  for (const source of items) await client.delete(`/feeds/sources/${source.id}`);
}

/** Records every request that leaves the app's origin (e.g. remote images). */
export function watchForeignRequests(page: Page): string[] {
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(BASE) && !url.startsWith('data:')) foreign.push(url);
  });
  return foreign;
}

/** Runs steps in the «Filter und Ansicht» sheet of Feeds and closes it again. */
export async function withFeedFilter(page: Page, run: (sheet: Locator) => Promise<void>): Promise<void> {
  await page.getByRole('button', { name: 'Filter und Ansicht' }).click();
  const sheet = page.getByRole('dialog', { name: 'Filter und Ansicht' });
  await run(sheet);
  await sheet.getByRole('button', { name: 'Schliessen' }).click();
  await expect(sheet).toBeHidden();
}

/** Switches «Nur ungelesene» or «Nur gemerkte» in Feeds. */
export async function toggleFeedFilter(page: Page, name: 'Nur ungelesene' | 'Nur gemerkte'): Promise<void> {
  await withFeedFilter(page, (sheet) => sheet.getByRole('button', { name }).click());
}

/** Navigates via the main navigation (the dock). */
export async function nav(page: Page, label: 'Heute' | 'Aufgaben' | 'Feeds' | 'Chat' | 'Mehr'): Promise<void> {
  await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: label, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
}

/** Opens the «Neue Aufgabe» sheet on Aufgaben, fills it and saves. */
export async function addTask(page: Page, task: { title: string; dueDate?: string; category?: string }): Promise<void> {
  await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
  const sheet = page.getByRole('dialog', { name: 'Neue Aufgabe' });
  await sheet.getByLabel('Titel').fill(task.title);
  if (task.dueDate !== undefined) await sheet.getByLabel('Fällig').fill(task.dueDate);
  if (task.category !== undefined) await sheet.getByLabel('Liste').fill(task.category);
  await sheet.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(sheet).toBeHidden();
}

export function civilToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
}
