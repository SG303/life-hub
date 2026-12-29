import { expect, test, type Browser, type Page } from '@playwright/test';
import { ACCOUNT, control, nav } from './support.ts';

const DIRECT = 'http://127.0.0.1:4600';
const account = (page: Page) => page.getByTestId('account');

async function signIn(page: Page, password = ACCOUNT.password) {
  await page.getByLabel('Benutzername').fill(ACCOUNT.username);
  await page.getByLabel('Passwort').fill(password);
  await page.getByRole('button', { name: 'Anmelden' }).click();
}

async function cookieOf(page: Page) {
  return (await page.context().cookies()).find((cookie) => cookie.name === 'life_hub_session');
}

/** Another browser, straight on the HTTP port without the proxy. */
async function otherDevice(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: DIRECT, locale: 'de-CH' });
  const page = await context.newPage();
  await page.goto('/anmelden');
  await signIn(page);
  await expect(account(page)).toContainText(ACCOUNT.username);
  return page;
}

// The harness serves one app to all projects, so only the first one meets the empty state.
test('creates the account with the code from the server', async ({ page }) => {
  await page.goto('/mehr');
  await expect(account(page)).toContainText('Life Hub ist');
  test.skip(await account(page).getByRole('link', { name: 'Anmelden' }).isVisible(), 'the account exists already');

  await account(page).getByRole('link', { name: 'Konto einrichten' }).click();
  await expect(page).toHaveTitle('Konto einrichten – Life Hub');
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(0);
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
  await expect(page).toHaveURL(/\/mehr$/);
  await expect(account(page).getByRole('heading', { name: 'Konto' })).toBeInViewport();
  await expect(account(page)).toContainText(ACCOUNT.username);
});

test('signs in and out; the session survives a reload and the app stays open without it', async ({ page }) => {
  await page.goto('/einrichten'); // the account exists: leads to signing in
  await expect(page).toHaveURL(/\/anmelden$/);
  await signIn(page, 'falsches Passwort');
  await expect(page.getByRole('alert')).toHaveText('Benutzername oder Passwort ist falsch.');
  await expect(page.getByLabel('Passwort')).toHaveValue('');
  await expect(page.getByLabel('Passwort')).toBeFocused();
  await signIn(page);
  await expect(account(page)).toContainText(ACCOUNT.username);
  expect(await cookieOf(page)).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' });
  expect(await page.evaluate(() => document.cookie)).toBe('');

  await page.reload();
  await expect(account(page)).toContainText(ACCOUNT.username);
  await account(page).getByRole('button', { name: 'Abmelden', exact: true }).click();
  await expect(account(page).getByRole('link', { name: 'Anmelden' })).toBeVisible();
  expect(await cookieOf(page)).toBeUndefined();
  await nav(page, 'Aufgaben');
  await expect(page.getByRole('heading', { name: 'Aufgaben', level: 1 })).toBeVisible();
});

test('signs out other devices and changes the password', async ({ page, browser }) => {
  const other = await otherDevice(browser);
  expect(await cookieOf(other)).toMatchObject({ httpOnly: true, secure: false });
  await page.goto('/anmelden');
  await signIn(page);
  await account(page).getByRole('button', { name: /^Andere Geräte abmelden/ }).click();
  await account(page).getByRole('button', { name: 'Abmelden', exact: true }).first().click();
  await expect(account(page)).toContainText('Die anderen Geräte sind abgemeldet.');
  await other.reload();
  await expect(account(other).getByRole('link', { name: 'Anmelden' })).toBeVisible();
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
