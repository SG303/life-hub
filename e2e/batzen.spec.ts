import { expect, test } from '@playwright/test';
import { api, fixturesForApp, nav } from './support.ts';

test.afterEach(async ({ request }) => {
  await api(request).patch('/integrations/batzen/settings', { enabled: false, url: null });
});

test('connects Batzen under Mehr and shows a due check-in on Heute until the key is refused', async ({ page }) => {
  const batzen = `${await fixturesForApp()}/batzen`;
  await page.goto('/mehr');
  const section = page.getByTestId('app-batzen');
  const key = section.getByLabel('API-Schlüssel aus Batzen');
  await section.getByLabel('Adresse von Batzen').fill(batzen);
  await section.getByRole('button', { name: 'Verbindung prüfen' }).click();
  await expect(section.getByRole('alert')).toContainText('Batzen verlangt einen API-Schlüssel.');
  await key.fill('batzen_fixture-key');
  await section.getByRole('button', { name: 'Verbindung prüfen' }).click();
  await expect(section.getByRole('status')).toHaveText('Verbindung ok.');
  await section.getByRole('button', { name: 'Speichern' }).click();
  await expect(section.getByRole('status')).toContainText('Gespeichert.');
  await expect(key).toHaveValue('');

  await nav(page, 'Heute');
  const hint = page.getByTestId('batzen-hint');
  await expect(hint.getByRole('link', { name: 'Check-in fällig' })).toHaveAttribute('href', `${batzen}/check-in`);
  await expect(hint).not.toContainText(/CHF|\d{3}/);
  await expect(hint.getByRole('button')).toHaveCount(0); // nothing to tick off

  await nav(page, 'Mehr');
  await key.fill('batzen_revoked');
  await section.getByRole('button', { name: 'Speichern' }).click();
  await expect(section.getByRole('status')).toContainText('Gespeichert.');
  await nav(page, 'Heute');
  await expect(hint).toContainText('Batzen nimmt den Schlüssel nicht mehr an.');
  await hint.getByRole('link', { name: 'Neuen Schlüssel eintragen' }).click();
  await expect(page).toHaveURL(/\/mehr$/);
  await expect(section.getByLabel('Adresse von Batzen')).toBeInViewport();
});

test('Heute names what is due this month, and looks as before when nothing is', async ({ page }) => {
  // The server shows this only from the 1st to the 7th (test/batzen.test.ts), so its answer is given here.
  const answer = (data: unknown, over = {}) => ({ enabled: true, state: 'ok', error: null, code: null, updatedAt: new Date().toISOString(), data, ...over });
  const pages = { url: 'https://batzen.example/', checkInUrl: 'https://batzen.example/check-in' };
  let json: unknown = answer({ due: { month: '2027-01', names: ['Haftpflicht', 'Velokasse'], more: 3 }, checkInDue: false, ...pages });
  await page.route('**/api/v1/integrations/batzen', (route) => route.fulfill({ json }));
  await page.goto('/');
  const hint = page.getByTestId('batzen-hint');
  await expect(hint.getByRole('link')).toHaveText('Im Januar fällig: Haftpflicht, Velokasse und 3 weitere');
  await expect(hint.getByRole('link')).toHaveAttribute('href', pages.url);

  for (json of [
    { enabled: false },
    answer({ due: null, checkInDue: false, ...pages }),
    answer(null, { state: 'error', error: 'Batzen ist nicht erreichbar.' }),
  ]) {
    const answered = page.waitForResponse('**/api/v1/integrations/batzen');
    await page.reload();
    await answered;
    await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
    await expect(hint).toHaveCount(0);
  }
});
