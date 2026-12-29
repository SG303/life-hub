import { expect, test, type Browser, type Page } from '@playwright/test';
import { ACCOUNT, control, nav, saveSignedIn } from './support.ts';

const DIRECT = 'http://127.0.0.1:4600';
const account = (page: Page) => page.getByTestId('account');

// These tests sign in themselves and end sessions, so the others get a new one afterwards.
test.use({ storageState: { cookies: [], origins: [] } });
test.afterAll(() => saveSignedIn());

async function signIn(page: Page, password = ACCOUNT.password) {
  await page.getByLabel('Benutzername').fill(ACCOUNT.username);
  await page.getByLabel('Passwort').fill(password);
  await page.getByRole('button', { name: 'Anmelden' }).click();
}

async function cookieOf(page: Page) {
  return (await page.context().cookies()).find((cookie) => cookie.name === 'life_hub_session');
}

async function openAccount(page: Page) {
  await nav(page, 'Mehr');
  await expect(account(page)).toContainText(ACCOUNT.username);
}

/** Another browser, straight on the HTTP port without the proxy. */
async function otherDevice(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: DIRECT, locale: 'de-CH' });
  const page = await context.newPage();
  await page.goto('/anmelden');
  await signIn(page);
  await openAccount(page);
  return page;
}

test('a new installation offers nothing but the setup with the code from the server', async ({ page }) => {
  await control('/app/fresh');
  await page.goto('/aufgaben');
  await expect(page).toHaveURL(/\/einrichten$/);
  await expect(page).toHaveTitle('Konto einrichten – Life Hub');
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(0);
  expect((await page.request.get('/api/v1/tasks')).status()).toBe(401);
  await page.getByLabel('Einrichtungscode').fill('AAAA-AAAA');
  await page.getByLabel('Benutzername').fill(ACCOUNT.username);
  await page.getByLabel('Passwort', { exact: true }).fill(ACCOUNT.password);
  await page.getByLabel('Passwort wiederholen').fill('etwas anderes');
  const submit = page.getByRole('button', { name: 'Konto erstellen' });
  await submit.click();
  await expect(page.getByRole('alert')).toHaveText('Die beiden Passwörter stimmen nicht überein.');
  await page.getByLabel('Passwort wiederholen').fill(ACCOUNT.password);
  await submit.click();
  await expect(page.getByRole('alert')).toHaveText('Der Einrichtungscode stimmt nicht.');
  await expect(page.getByLabel('Einrichtungscode')).toBeFocused();

  const { code } = (await control('/app/setup-code')) as { code: string };
  await page.getByLabel('Einrichtungscode').fill(code.toLowerCase());
  await submit.click();
  await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  await openAccount(page);
});

test('signs in and out; the session survives a reload', async ({ page }) => {
  await page.goto('/einrichten'); // the account exists: leads to signing in
  await expect(page).toHaveURL(/\/anmelden$/);
  await signIn(page, 'falsches Passwort');
  await expect(page.getByRole('alert')).toHaveText('Benutzername oder Passwort ist falsch.');
  await expect(page.getByLabel('Passwort')).toHaveValue('');
  await expect(page.getByLabel('Passwort')).toBeFocused();
  await signIn(page);
  await expect(page).toHaveURL(/\/$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  expect(await cookieOf(page)).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' });
  expect(await page.evaluate(() => document.cookie)).toBe('');

  // Unsent text is private: signing out says that it goes, and removes it.
  await page.goto('/chat?neu');
  await page.locator('#chat-input').fill('Entwurf');
  await page.goto('/mehr');
  await account(page).getByRole('button', { name: 'Abmelden', exact: true }).click();
  await expect(account(page)).toContainText('Chat-Entwürfe auf diesem Gerät werden gelöscht');
  await account(page).getByRole('button', { name: 'Abmelden', exact: true }).click();
  await expect(page).toHaveURL(/\/anmelden$/);
  expect(await cookieOf(page)).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem('life-hub.chat-drafts'))).toBeNull();
  await page.goBack();
  await expect(page.getByLabel('Passwort')).toBeVisible();
});

test('signs out other devices and changes the password', async ({ page, browser }) => {
  const other = await otherDevice(browser);
  expect(await cookieOf(other)).toMatchObject({ httpOnly: true, secure: false });
  await page.goto('/anmelden');
  await signIn(page);
  await openAccount(page);
  await account(page).getByRole('button', { name: /^Andere Geräte abmelden/ }).click();
  await account(page).getByRole('button', { name: 'Abmelden', exact: true }).first().click();
  await expect(account(page)).toContainText('Die anderen Geräte sind abgemeldet.');
  await other.reload();
  await expect(other).toHaveURL(/\/anmelden\?ziel=%2Fmehr$/);
  await other.context().close();

  const change = async (current: string, next: string) => {
    await account(page).getByRole('button', { name: 'Passwort ändern' }).first().click();
    const sheet = page.getByRole('dialog', { name: 'Passwort ändern' });
    await sheet.getByLabel('Bisheriges Passwort').fill(current);
    await sheet.getByLabel('Neues Passwort', { exact: true }).fill(next);
    await sheet.getByLabel('Neues Passwort wiederholen').fill(next);
    await sheet.getByRole('button', { name: 'Passwort ändern' }).click();
    return sheet;
  };
  const sheet = await change('falsches Passwort', 'ein neues Passwort');
  await expect(sheet.getByRole('alert')).toHaveText('Das bisherige Passwort ist falsch.');
  await sheet.getByRole('button', { name: 'Schliessen' }).click();
  await change(ACCOUNT.password, 'ein neues Passwort');
  await expect(account(page)).toContainText('Passwort geändert.');
  await change('ein neues Passwort', ACCOUNT.password); // back, for the other tests
  await expect(sheet).toBeHidden();
});

test('creates an API key that other programs can use, and revokes it', async ({ page, playwright }, info) => {
  const name = `Lern-App ${info.project.name}`;
  await page.goto('/anmelden');
  await signIn(page);
  await openAccount(page);
  const section = page.getByTestId('api-keys');
  await section.getByRole('button', { name: 'Neuer Schlüssel' }).click();
  const sheet = page.getByRole('dialog', { name: 'Neuer Schlüssel' });
  await expect(sheet.getByRole('button', { name: 'Nur lesen' })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByLabel('Name').fill(name);
  await sheet.getByRole('button', { name: 'Schlüssel erstellen' }).click();

  const shown = page.getByRole('dialog', { name });
  const key = (await shown.getByTestId('new-key').innerText()).trim();
  expect(key).toMatch(/^lifehub_[\w-]{43}$/);
  await shown.getByRole('button', { name: 'Kopieren' }).click();
  await expect(shown.getByRole('button', { name: 'Kopiert' })).toBeVisible();
  await shown.getByRole('button', { name: 'Fertig' }).click();
  await expect(section).toContainText('noch nie benutzt');
  expect(await page.content()).not.toContain(key);

  const program = await playwright.request.newContext({ baseURL: DIRECT, extraHTTPHeaders: { Authorization: `Bearer ${key}` } });
  expect((await program.get('/api/v1/tasks')).status()).toBe(200);
  expect((await program.post('/api/v1/tasks', { data: { title: 'x' } })).status()).toBe(403);
  await page.reload();
  await expect(section).toContainText('Nur lesen, gerade benutzt');

  await section.getByRole('button', { name: `Aktionen: ${name}` }).click();
  await page.getByRole('dialog', { name }).getByRole('button', { name: 'Widerrufen' }).click();
  await expect(section.getByRole('status')).toHaveText(`«${name}» widerrufen.`);
  await expect(section.getByRole('listitem')).toHaveCount(0);
  expect((await program.get('/api/v1/tasks')).status()).toBe(401);
  await program.dispose();
});
