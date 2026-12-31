import { expect, test, type Page } from '@playwright/test';
import { ACCOUNT, addTask, api, control, fixturesForApp, nav, openActions, removeAllSources, saveSignedIn } from './support.ts';

// The app speaks German and English. Changing the language draws the texts again, but never loads
// the page again or builds a part of it anew: what is being typed stays.

type Kept = { kept?: boolean };
const lang = (page: Page) => page.evaluate(() => document.documentElement.lang);
const choose = (page: Page, name: 'Deutsch' | 'English') => page.getByRole('button', { name, exact: true }).click();

/** Marks the page and an element in it; a page loaded again or an element built again would not have the mark. */
async function mark(page: Page, selector: string) {
  await page.evaluate((s) => {
    (window as unknown as Kept).kept = true;
    (document.querySelector(s) as unknown as Kept).kept = true;
  }, selector);
}
const kept = (page: Page, selector: string) =>
  page.evaluate((s) => Boolean((window as unknown as Kept).kept && (document.querySelector(s) as unknown as Kept | null)?.kept), selector);

/** The dock with English names; on a phone an open chat covers it. */
async function navEnglish(page: Page, label: string) {
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: label, exact: true }).click();
}

test.describe('without a choice, in an English browser', () => {
  test.use({ locale: 'en-US', storageState: { cookies: [], origins: [] } });

  // A new installation ends the session the other tests use.
  test.afterAll(() => saveSignedIn());

  test('a new installation is English from the first byte, from the setup on; the choice stays', async ({ page }) => {
    await control('/app/fresh');
    const first = await page.goto('/');
    expect(await first!.text()).toContain('<html lang="en-CH"');
    await expect(page).toHaveTitle('Set up your account – Life Hub');
    await page.getByLabel('Setup code').fill('AAAA-AAAA');
    await page.getByLabel('User name').fill(ACCOUNT.username);
    await page.getByLabel('Password', { exact: true }).fill(ACCOUNT.password);
    await page.getByLabel('Repeat password').fill(ACCOUNT.password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('alert')).toHaveText('The setup code is wrong.');
    await page.getByLabel('Setup code').fill(((await control('/app/setup-code')) as { code: string }).code);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();

    await page.context().clearCookies();
    await page.goto('/');
    await expect(page).toHaveTitle('Sign in – Life Hub');

    // The error of the server and what was typed stay when the language changes.
    await page.getByLabel('User name').fill('someone');
    await page.getByLabel('Password').fill('wrong password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Wrong user name or password.');
    await page.getByLabel('Password').fill('half a pass');
    await mark(page, 'input[name="username"]');
    await choose(page, 'Deutsch');
    await expect(page.getByRole('alert')).toHaveText('Benutzername oder Passwort ist falsch.');
    await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
    await expect(page).toHaveTitle('Anmelden – Life Hub');
    await expect(page.getByLabel('Benutzername')).toHaveValue('someone');
    await expect(page.getByLabel('Passwort')).toHaveValue('half a pass');
    expect(await kept(page, 'input[name="username"]')).toBe(true);
    expect(await lang(page)).toBe('de-CH');

    await page.getByLabel('Benutzername').fill(ACCOUNT.username);
    await page.getByLabel('Passwort').fill(ACCOUNT.password);
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  });

  test('an installation from before stays German until someone chooses', async ({ page }) => {
    await control('/app/german-only');
    const first = await page.goto('/anmelden');
    expect(await first!.text()).toContain('<html lang="de-CH"');
    await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
    await choose(page, 'English');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(await (await page.reload())!.text()).toContain('<html lang="en-CH"');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });
});

test('a half-written chat message and an open form survive the change', async ({ page, request }) => {
  await removeAllSources(request);
  await api(request).post('/feeds/sources', { url: `${await fixturesForApp()}/feeds/news.xml` });
  await page.goto('/chat?neu');
  await page.locator('#chat-input').fill('Halb geschrieben, noch nicht');
  await page.evaluate(() => void ((window as unknown as Kept).kept = true));
  if (await page.getByRole('link', { name: 'Zurück zur Chat-Liste' }).isVisible()) await page.getByRole('link', { name: 'Zurück zur Chat-Liste' }).click();
  await nav(page, 'Mehr');

  const source = page.getByTestId('source');
  await (await openActions(page, source)).getByRole('button', { name: 'Bearbeiten' }).click();
  await source.getByLabel('Titel').fill('Noch nicht gespeichert');
  await source.getByLabel('Adresse').fill('https://user:secret@example.com/feed.xml');
  await source.getByRole('button', { name: 'Speichern' }).click();
  await expect(source.getByRole('alert')).toHaveText('Zugangsdaten in Adressen sind nicht erlaubt.');
  await mark(page, '[data-testid="source"] input');

  await choose(page, 'English');
  await expect(page.getByRole('heading', { name: 'More', level: 1 })).toBeVisible();
  await expect(source.getByLabel('Title')).toHaveValue('Noch nicht gespeichert');
  await expect(source.getByRole('alert')).toHaveText('Addresses must not contain a user name or password.');
  expect(await kept(page, '[data-testid="source"] input')).toBe(true);

  await navEnglish(page, 'Chat');
  await page.getByRole('link', { name: 'New chat' }).click();
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Halb geschrieben, noch nicht');
  expect(await page.evaluate(() => (window as unknown as Kept).kept)).toBe(true); // never loaded again
});

test('what the agent did and why it failed is shown in the language of the moment, also in stored chats', async ({ page, request }) => {
  await api(request).post('/tasks', { title: `Velo flicken ${Date.now()}` });
  await page.goto('/mehr');
  await choose(page, 'English');
  await page.goto('/chat?neu');
  await page.getByLabel('Message', { exact: true }).fill('What is open?');
  await page.getByRole('button', { name: 'Send' }).click();
  const steps = page.getByTestId('tool-trace');
  await steps.locator('summary').click();
  await expect(steps).toContainText(/Read open tasks \(\d+\)/);
  await control('/agent/stop');
  await page.getByLabel('Message', { exact: true }).fill('And now?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('message-error')).toContainText('The agent cannot be reached.');
  await control('/agent/start');

  const chat = page.url();
  await page.goto('/mehr');
  await choose(page, 'Deutsch');
  await page.goto(chat);
  await steps.locator('summary').click();
  await expect(steps).toContainText(/Offene Aufgaben gelesen \(\d+\)/);
  await expect(page.getByTestId('message-error')).toContainText('Der Agent ist nicht erreichbar.');
});

test('no page has a German rest in English', async ({ page, request }) => {
  await removeAllSources(request);
  await page.goto('/mehr');
  await choose(page, 'English');
  for (const [label, heading] of [['Today', 'Today'], ['Tasks', 'Tasks'], ['Feeds', 'Feeds'], ['Chat', 'Chat'], ['More', 'More']]) {
    await navEnglish(page, label!);
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Everything people read or hear, without what they wrote themselves (entries of lists).
    const texts = await page.evaluate(() => {
      const copy = document.body.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('li, [lang="de"], .segments[aria-label*="Sprache"], script').forEach((node) => node.remove());
      const labels = [...copy.querySelectorAll('*')].flatMap((node) => ['aria-label', 'title', 'placeholder'].map((name) => node.getAttribute(name) ?? ''));
      return [copy.innerText, ...labels].join('\n').replace('Language / Sprache', '');
    });
    expect(texts).not.toMatch(/[äöüÄÖÜß«»]|\b(und|nicht|kein|keine|der|die|das|ist|oder|mit|neue?r?)\b/i);
  }
  // Back in German a task can be added as before.
  await choose(page, 'Deutsch');
  await nav(page, 'Aufgaben');
  await addTask(page, { title: 'Wieder deutsch' });
});
