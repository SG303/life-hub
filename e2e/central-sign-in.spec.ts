import { expect, test, type Page } from '@playwright/test';
import { ACCOUNT, api, BASE, control, saveSignedIn } from './support.ts';

const PROVIDER = 'http://localhost:4630';
const CENTRAL = 'Weiter mit zentralem Login';

// These tests sign in themselves. The provider runs only next to an app outside of Docker.
test.use({ storageState: { cookies: [], origins: [] } });
test.skip(process.env.E2E_APP === 'docker', 'plain http is allowed only for a provider on the same machine');
test.beforeEach(() => control('/oidc', {}));
test.afterAll(() => saveSignedIn());

const account = (page: Page) => page.getByTestId('account');
const signInPage = (page: Page) => page.getByRole('heading', { name: 'Anmelden', level: 1 });

async function signInWithPassword(page: Page) {
  await page.getByLabel('Benutzername').fill(ACCOUNT.username);
  await page.getByLabel('Passwort').fill(ACCOUNT.password);
  await page.getByRole('button', { name: 'Anmelden' }).click();
}

async function connect(page: Page, password = ACCOUNT.password) {
  const sheet = page.getByRole('dialog', { name: 'Zentralen Login verbinden' });
  if (!(await sheet.isVisible())) await account(page).getByRole('button', { name: 'Zentralen Login verbinden nicht verbunden' }).click();
  await sheet.getByLabel('Passwort').fill(password);
  await sheet.getByRole('button', { name: 'Verbinden', exact: true }).click();
  return sheet;
}

/** On the page of the provider, which is another site. */
async function atProvider(page: Page, answer: 'Approve' | 'Deny') {
  await expect(page).toHaveURL((url) => url.origin === PROVIDER);
  await page.getByRole('link', { name: answer }).click();
}

test('connects under «Mehr», signs in without the password, and disconnects', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  await page.goto('/mehr');
  await signInWithPassword(page);
  const sheet = await connect(page, 'falsches Passwort');
  await expect(sheet.getByRole('alert')).toHaveText('Das Passwort ist falsch.');
  await expect(sheet.getByLabel('Passwort')).toBeFocused();
  await connect(page);
  await atProvider(page, 'Deny');
  await expect(account(page).getByRole('alert')).toHaveText('Im zentralen Login abgebrochen.');
  await expect(page).toHaveURL(`${BASE}/mehr`);
  await connect(page);
  await atProvider(page, 'Approve');
  await expect(account(page).getByRole('status')).toHaveText('Der zentrale Login ist verbunden.');
  await expect(account(page).getByRole('status')).toBeInViewport();
  await page.reload();
  await expect(account(page).getByRole('button', { name: 'Zentralen Login trennen verbunden' })).toBeVisible();

  await account(page).getByRole('button', { name: 'Abmelden', exact: true }).click();
  await expect(signInPage(page)).toBeVisible();
  await page.goto('/aufgaben?neu');
  await page.getByRole('button', { name: CENTRAL }).click();
  await atProvider(page, 'Approve');
  // Back at the address that was asked for.
  await expect(page.getByRole('dialog', { name: 'Neue Aufgabe' })).toBeVisible();
  await expect(page).toHaveURL(/\/aufgaben$/);
  const cookies = await page.context().cookies(`${BASE}/api/v1/auth/oidc/callback`);
  expect(cookies.map(({ name }) => name)).toEqual(['life_hub_session']);

  await page.goto('/mehr');
  await account(page).getByRole('button', { name: 'Zentralen Login trennen' }).click();
  await account(page).getByRole('button', { name: 'Trennen', exact: true }).click();
  await expect(account(page).getByRole('status')).toHaveText('Der zentrale Login ist getrennt.');
  await expect(account(page).getByRole('button', { name: 'Zentralen Login verbinden' })).toBeVisible();
  // The wrong password above, nothing else.
  expect(problems).toEqual([expect.stringContaining('status of 400')]);
});

test('says why it did not work, and the password still does', async ({ page }) => {
  await page.goto('/feeds');
  await page.getByRole('button', { name: CENTRAL }).click();
  await atProvider(page, 'Approve');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Dieser zentrale Login ist nicht verbunden.');
  await page.getByRole('button', { name: 'English' }).click();
  await expect(alert).toContainText('This central sign-in is not connected.');
  await page.getByRole('button', { name: 'Deutsch' }).click();
  // Leaving for the provider and coming back by the browser's own button leaves a page that works.
  await page.getByRole('button', { name: CENTRAL }).click();
  await expect(page).toHaveURL((url) => url.origin === PROVIDER);
  await page.goBack();
  await expect(page.getByRole('button', { name: CENTRAL })).toBeEnabled();
  await signInWithPassword(page);
  await expect(page).toHaveURL(`${BASE}/feeds`);
});

test('is not offered where it cannot work: at another address, in a web view, over an open page', async ({ page, browser }) => {
  await page.goto('http://127.0.0.1:4600/anmelden');
  await expect(signInPage(page)).toBeVisible();
  await expect(page.getByRole('button', { name: CENTRAL })).toHaveCount(0);

  const userAgent = 'Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36';
  const context = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, locale: 'de-CH', userAgent });
  const app = await context.newPage();
  await app.goto('/mehr');
  await expect(signInPage(app)).toBeVisible();
  await expect(app.getByRole('button', { name: CENTRAL })).toHaveCount(0);
  await signInWithPassword(app);
  await expect(account(app)).toContainText('im Browser verbinden');
  await context.close();

  // The sheet keeps what was typed; going to another site would lose it.
  await page.goto('/aufgaben');
  await signInWithPassword(page);
  await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
  await page.getByLabel('Titel').fill('Bleibt stehen');
  await page.context().clearCookies();
  await page.getByRole('button', { name: 'Hinzufügen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Bitte neu anmelden' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: CENTRAL })).toHaveCount(0);
  await sheet.getByLabel('Passwort').fill(ACCOUNT.password);
  await sheet.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByTestId('task').filter({ hasText: 'Bleibt stehen' })).toHaveCount(1);
  for (const { id } of (await api(page.request).get<{ items: { id: number }[] }>('/tasks?q=Bleibt')).items) await api(page.request).delete(`/tasks/${id}`);
});
