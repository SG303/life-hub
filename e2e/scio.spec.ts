import { expect, test } from '@playwright/test';
import { api, fixturesForApp, nav } from './support.ts';

test.afterEach(async ({ request }) => {
  await api(request).patch('/integrations/scio/settings', { enabled: false, url: null });
});

test('connects Scio under Mehr and shows due decks as a shelf in Heute', async ({ page }) => {
  const scio = `${await fixturesForApp()}/scio`;
  await page.goto('/');
  await expect(page.getByTestId('scio-shelf')).toHaveCount(0);

  await nav(page, 'Mehr');
  const section = page.getByTestId('app-scio');
  await section.getByLabel('Adresse von Scio').fill(`${scio}/nothing-here`);
  await section.getByRole('button', { name: 'Verbindung prüfen' }).click();
  await expect(section.getByRole('alert')).toContainText('Unter dieser Adresse antwortet kein Scio.');

  await section.getByLabel('Adresse von Scio').fill(`${scio}/`);
  await section.getByRole('button', { name: 'Verbindung prüfen' }).click();
  await expect(section.getByRole('status')).toContainText('4 Decks gefunden');
  await section.getByRole('button', { name: 'Speichern' }).click();
  await expect(section.getByRole('status')).toContainText('erscheinen in «Heute»');
  await expect(section.getByRole('button', { name: 'An', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await nav(page, 'Heute');
  const shelf = page.getByTestId('scio-shelf');
  await expect(shelf).toContainText('23 fällig, 12/20 heute');
  const decks = shelf.getByTestId('scio-deck');
  await expect(decks).toHaveCount(3); // Genetik has nothing due
  await expect(decks.first()).toContainText('Zellbiologie');
  await expect(decks.first()).toHaveAttribute('href', `${scio}/flashcards/11/study`);
  await expect(shelf.getByRole('link', { name: /Alle Decks in Scio/ })).toHaveAttribute('href', `${scio}/flashcards`);

  await nav(page, 'Mehr');
  await page.getByTestId('app-scio').getByRole('button', { name: 'Aus', exact: true }).click();
  await nav(page, 'Heute');
  await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  await expect(page.getByTestId('scio-shelf')).toHaveCount(0);
});

test('Heute leaves Scio out when nothing is due', async ({ page, request }) => {
  const scio = `${await fixturesForApp()}/scio-done`;
  await api(request).patch('/integrations/scio/settings', { enabled: true, url: scio });
  // Wait until Scio has answered before checking that its shelf stays away.
  const answered = page.waitForResponse((res) => res.url().endsWith('/api/v1/integrations/scio'));
  await page.goto('/');
  expect((await (await answered).json()).data.dueToday).toBe(0);
  await expect(page.getByTestId('scio-shelf')).toHaveCount(0);
});

test('uses an API key for Scio, names a rejected one in Heute and links to the setting', async ({ page }) => {
  const scio = `${await fixturesForApp()}/scio-locked`;
  await page.goto('/mehr');
  const section = page.getByTestId('app-scio');
  const key = section.getByLabel('API-Schlüssel aus Scio');
  await section.getByLabel('Adresse von Scio').fill(scio);
  await section.getByRole('button', { name: 'Verbindung prüfen' }).click();
  await expect(section.getByRole('alert')).toContainText('Scio verlangt einen API-Schlüssel.');
  await key.fill('scio_wrong');
  await section.getByRole('button', { name: 'Speichern' }).click();
  await expect(section.getByRole('status')).toContainText('Gespeichert');
  await expect(key).toHaveValue('');
  await expect(key).toHaveAttribute('placeholder', 'Hinterlegt');

  await nav(page, 'Heute');
  const shelf = page.getByTestId('scio-shelf');
  await expect(shelf).toContainText('Scio nimmt den Schlüssel nicht mehr an.');
  await shelf.getByRole('link', { name: 'Neuen Schlüssel eintragen' }).click();
  await expect(page).toHaveURL(/\/mehr$/);
  await expect(section.getByRole('heading', { name: 'Verbundene Apps' })).toBeInViewport();

  await key.fill('scio_fixture-key');
  await section.getByRole('button', { name: 'Speichern' }).click();
  await expect(section.getByRole('status')).toContainText('Gespeichert');
  await section.getByRole('button', { name: 'Verbindung prüfen' }).click(); // with the stored key
  await expect(section.getByRole('status')).toContainText('4 Decks gefunden');
  await nav(page, 'Heute');
  await expect(shelf.getByTestId('scio-deck')).toHaveCount(3);

  // The stored settings arrive late: they must not overwrite the address typed in the meantime.
  await page.route('**/integrations/scio/settings', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await nav(page, 'Mehr');
  await section.getByLabel('Adresse von Scio').fill(`${scio}/moved`);
  await expect(section).toContainText('wird beim Speichern entfernt');
  await section.getByLabel('Adresse von Scio').fill(scio);
  await section.getByRole('button', { name: 'Schlüssel entfernen' }).click();
  await expect(section.getByRole('status')).toContainText('Schlüssel entfernt.');
  await expect(key).toHaveAttribute('placeholder', '');
});
