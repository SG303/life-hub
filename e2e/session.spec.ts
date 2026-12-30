import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';
import { ACCOUNT, api, BASE, control, nav } from './support.ts';

const DIRECT = 'http://127.0.0.1:4600';

// Each test signs in as a device of its own, whose session it can end.
test.use({ storageState: { cookies: [], origins: [] } });

async function signedInPage(page: Page, path: string, base = BASE) {
  const res = await page.request.post(`${base}/api/v1/auth/login`, { data: ACCOUNT, headers: { Origin: base } });
  expect(res.ok()).toBe(true);
  // Until the view has loaded: a request that is still on its way when the session ends opens the
  // sheet at once, rightly so, and it then covers what the test wants to click.
  await page.goto(base + path, { waitUntil: 'networkidle' });
}

/** Ends the session on the server, as signing out on another device does; the browser keeps its cookie. */
async function endSession(page: Page, base = BASE) {
  const cookie = (await page.context().cookies(base)).find((c) => c.name === 'life_hub_session')!;
  const other = await playwrightRequest.newContext({ ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  const res = await other.post(`${base}/api/v1/auth/logout`, { data: {}, headers: { Origin: base, Cookie: `${cookie.name}=${cookie.value}` } });
  expect(res.status()).toBe(204);
  await other.dispose();
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Bitte neu anmelden' });
const bar = (page: Page) => page.getByTestId('signed-out-bar');

async function signInAgain(page: Page, password = ACCOUNT.password) {
  await expect(sheet(page).getByLabel('Benutzername')).toHaveValue(ACCOUNT.username);
  await sheet(page).getByLabel('Passwort').fill(password);
  await sheet(page).getByRole('button', { name: 'Anmelden' }).click();
}

function countRequests(page: Page, match: (url: string, method: string) => boolean) {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (match(request.url(), request.method())) seen.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  return seen;
}

test('shows nothing without signing in, and leads back to the address afterwards', async ({ page }) => {
  const asked = countRequests(page, (url) => url.includes('/api/'));
  await page.goto('/aufgaben?neu');
  await expect(page).toHaveURL(/\/anmelden\?ziel=/);
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(0);
  expect(asked).toEqual(['GET /api/v1/auth/session']);
  await page.getByLabel('Benutzername').fill(ACCOUNT.username);
  await page.getByLabel('Passwort').fill(ACCOUNT.password);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByRole('dialog', { name: 'Neue Aufgabe' })).toBeVisible();
  await expect(page).toHaveURL(/\/aufgaben$/);

  // The sign-in page is of no use now, and an address of another site is ignored.
  await page.goto('/anmelden?ziel=https%3A%2F%2Fevil.example%2F');
  await expect(page).toHaveURL(`${BASE}/`);
});

for (const [name, base] of [['behind HTTPS', BASE], ['directly over HTTP', DIRECT]] as const) {
  test(`expired sign-in ${name}: a new task survives «Später» and is saved exactly once`, async ({ page }, info) => {
    const title = `Fenster putzen ${info.project.name} ${name}`;
    await signedInPage(page, '/aufgaben', base);
    const logins = countRequests(page, (url) => url.endsWith('/auth/login'));
    await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
    const form = page.getByRole('dialog', { name: 'Neue Aufgabe' });
    await form.getByLabel('Titel').fill(title);
    await form.getByLabel('Notiz').fill('mit Essig');
    await endSession(page, base);

    await form.getByRole('button', { name: 'Hinzufügen' }).click();
    await expect(sheet(page).getByLabel('Passwort')).toBeFocused();
    await sheet(page).getByRole('button', { name: 'Später' }).click();
    await expect(form.getByRole('alert')).toContainText('nicht mehr angemeldet');
    await expect(form.getByLabel('Titel')).toHaveValue(title);
    await expect(form.getByLabel('Notiz')).toHaveValue('mit Essig');

    await form.getByRole('button', { name: 'Hinzufügen' }).dblclick();
    await signInAgain(page, 'falsches Passwort');
    await expect(sheet(page).getByRole('alert')).toHaveText('Benutzername oder Passwort ist falsch.');
    await signInAgain(page);
    await expect(sheet(page)).toBeHidden();
    await expect(form).toBeHidden();
    await expect(page.getByTestId('task').filter({ hasText: title })).toHaveCount(1);
    await expect(bar(page)).toBeHidden();
    expect(logins).toHaveLength(2);
  });
}

test('a double click saves once, also while signed in', async ({ page }, info) => {
  const title = `Doppelt ${info.project.name}`;
  await signedInPage(page, '/aufgaben');
  // Slow enough that both clicks fall into the same request.
  await page.route('**/api/v1/tasks', async (route) => {
    if (route.request().method() === 'POST') await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
  const form = page.getByRole('dialog', { name: 'Neue Aufgabe' });
  await form.getByLabel('Titel').fill(title);
  await form.locator('form').evaluate((element: HTMLFormElement) => {
    element.requestSubmit();
    element.requestSubmit();
  });
  await expect(form).toBeHidden();
  await expect(page.getByTestId('task').filter({ hasText: title })).toHaveCount(1);
});

test('asks once for a whole view, not again after «Später», and fills the view after signing in', async ({ page }) => {
  await signedInPage(page, '/');
  await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  await endSession(page);
  await nav(page, 'Aufgaben');
  await expect(sheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toBeHidden();
  await expect(bar(page)).toBeVisible();

  for (const view of ['Feeds', 'Mehr', 'Aufgaben'] as const) {
    await nav(page, view);
    await page.waitForTimeout(150);
    await expect(sheet(page)).toBeHidden();
  }
  const loaded = page.waitForResponse((res) => res.url().includes('/api/v1/tasks?') && res.ok());
  await bar(page).getByRole('button', { name: 'Anmelden' }).click();
  await signInAgain(page);
  await loaded;
  await expect(bar(page)).toBeHidden();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('signing in in another tab is enough', async ({ page, context }, info) => {
  const title = `Zwei Tabs ${info.project.name}`;
  await signedInPage(page, '/aufgaben');
  await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
  const form = page.getByRole('dialog', { name: 'Neue Aufgabe' });
  await form.getByLabel('Titel').fill(title);
  await endSession(page);
  await form.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(sheet(page)).toBeVisible();

  const other = await context.newPage();
  await signedInPage(other, '/');
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(sheet(page)).toBeHidden();
  await expect(page.getByTestId('task').filter({ hasText: title })).toHaveCount(1);
});

test('the background neither opens the sheet nor keeps asking', async ({ page }) => {
  await signedInPage(page, '/');
  await page.waitForLoadState('networkidle');
  await endSession(page);
  const asked = countRequests(page, (url) => url.includes('/api/'));
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(200);
  }
  await expect(bar(page)).toBeVisible();
  await expect(sheet(page)).toBeHidden();
  // Each return asks at most whether someone has signed in meanwhile.
  expect(asked.filter((entry) => entry !== 'GET /api/v1/auth/session').length).toBeLessThanOrEqual(2);
  asked.length = 0;
  await page.waitForTimeout(1500);
  expect(asked).toEqual([]);

  // The same again after signing in and a second expiry; the page must stay usable, too.
  await bar(page).getByRole('button', { name: 'Anmelden' }).click();
  await signInAgain(page);
  await expect(sheet(page)).toBeHidden();
  await expect(bar(page)).toBeHidden();
  await page.waitForLoadState('networkidle');
  await endSession(page);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(bar(page)).toBeVisible();
  asked.length = 0;
  await page.waitForTimeout(1000);
  expect(asked).toEqual([]);
});

test.describe('chat', () => {
  test.setTimeout(20_000);

  test.afterEach(async () => {
    await control('/agent/release');
    await control('/agent/mode', { mode: 'sse', hold: false });
  });

  test('a live reply stops asking without a sign-in and goes on after it', async ({ page }) => {
    await signedInPage(page, '/');
    const client = api(page.request);
    const thread = await client.post<{ id: number }>('/chat/threads', {});
    await control('/agent/mode', { mode: 'sse', hold: true });
    await client.post(`/chat/threads/${thread.id}/messages`, { content: 'Was steht an?', async: true });
    await page.goto(`/chat?thread=${thread.id}`);
    await expect(page.getByText('Was steht an?').last()).toBeVisible();

    await endSession(page);
    // As after a lost connection: the page subscribes again by itself.
    const asked = countRequests(page, (url) => url.includes('/api/'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(bar(page)).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(sheet(page)).toBeHidden();
    expect(asked.length).toBeLessThanOrEqual(8);
    asked.length = 0;
    await page.waitForTimeout(2500);
    expect(asked).toEqual([]);

    await bar(page).getByRole('button', { name: 'Anmelden' }).click();
    await signInAgain(page);
    await expect(sheet(page)).toBeHidden();
    await control('/agent/release');
    await expect(page.getByText('Antwort vom Test-Agenten.')).toBeVisible();
  });

  test('a message is kept on this device until it is sent, and sent once', async ({ page }) => {
    await signedInPage(page, '/chat?neu');
    const composer = page.locator('#chat-input');
    await composer.fill('Welche Pflanzen mögen Schatten?');
    await endSession(page);
    const stored = () => page.evaluate(() => localStorage.getItem('life-hub.chat-drafts') ?? '');
    await page.getByRole('button', { name: 'Senden' }).click();
    await expect(sheet(page)).toBeVisible();
    expect(await stored()).toContain('Schatten'); // Android may end the app right now
    await sheet(page).getByRole('button', { name: 'Später' }).click();
    await expect(composer).toHaveValue('Welche Pflanzen mögen Schatten?');

    await page.getByRole('button', { name: 'Senden' }).click();
    await signInAgain(page);
    await expect(page.getByText('Antwort vom Test-Agenten.')).toBeVisible();
    await expect(composer).toHaveValue('');
    expect(await stored()).not.toContain('Schatten');
    const id = Number(new URL(page.url()).searchParams.get('thread'));
    const { messages } = await api(page.request).get<{ messages: { role: string }[] }>(`/chat/threads/${id}`);
    expect(messages.filter((message) => message.role === 'user')).toHaveLength(1);

    // Editing a sent message, put off: still editing, with the new text, and nothing lost below it.
    await page.getByRole('button', { name: 'Nachricht bearbeiten' }).click();
    await composer.fill('Und welche mögen Sonne?');
    await endSession(page);
    await page.getByRole('button', { name: 'Senden' }).click();
    await sheet(page).getByRole('button', { name: 'Später' }).click();
    await expect(composer).toHaveValue('Und welche mögen Sonne?');
    await expect(page.getByText('Antwort vom Test-Agenten.')).toBeVisible();
    await page.getByRole('button', { name: 'Senden' }).click();
    await signInAgain(page);
    await expect(page.getByText('Und welche mögen Sonne?').first()).toBeVisible();
    await expect(composer).toHaveValue('');
  });

  test('an attachment opened in its own tab leads over the sign-in to the file', async ({ page }) => {
    await signedInPage(page, '/');
    const upload = await page.request.post('/api/v1/chat/attachments?name=notiz.txt', { data: Buffer.from('Inhalt der Notiz'), headers: { Origin: BASE, 'Content-Type': 'text/plain' } });
    const { url } = (await upload.json()) as { url: string };
    await endSession(page);
    await page.goto(url);
    await page.getByLabel('Benutzername').fill(ACCOUNT.username);
    await page.getByLabel('Passwort').fill(ACCOUNT.password);
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await expect(page.getByText('Inhalt der Notiz')).toBeVisible();
  });
});
