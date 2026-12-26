import { expect, test, type Page } from '@playwright/test';
import { api, CONTROL, fixturesForApp, nav, openActions, removeAllSources, toggleFeedFilter, watchForeignRequests, withFeedFilter } from './support.ts';

/** Subscribes through the «Neue Quelle» sheet; the sheet stays open when the address is rejected. */
async function subscribe(page: Page, url: string): Promise<void> {
  const sheet = page.getByRole('dialog', { name: 'Neue Quelle' });
  if (!(await sheet.isVisible())) await page.getByRole('button', { name: 'Neue Quelle' }).click();
  await sheet.getByLabel('Adresse (RSS/Atom-Feed oder YouTube-Kanal)').fill(url);
  await sheet.getByRole('button', { name: 'Abonnieren' }).click();
}

test.beforeEach(async ({ request }) => {
  await removeAllSources(request);
});

test('manages sources: RSS, YouTube handle, podcast, edit, delete, OPML; refresh twice without duplicates', async ({ page, request }) => {
  const fixtures = await fixturesForApp();
  // The old /quellen address still works and lands on Mehr.
  await page.goto('/quellen');
  await expect(page).toHaveURL(/\/mehr$/);

  await subscribe(page, `${fixtures}/feeds/news.xml`);
  await expect(page.getByRole('status')).toContainText('15 Einträge, davon 10 ungelesen');
  await subscribe(page, `${fixtures}/@lifehub-test`);
  await expect(page.getByRole('status')).toContainText('«Testkanal» abonniert');
  await subscribe(page, `${fixtures}/feeds/podcast.xml`);
  await expect(page.getByRole('status')).toContainText('«Testpodcast» abonniert');

  // YouTube consent wall: clear German fallback.
  await subscribe(page, `${fixtures}/@consent-wall`);
  await expect(page.getByRole('alert')).toContainText('Bitte die RSS-Adresse direkt eintragen');
  await page.getByRole('button', { name: 'Schliessen' }).click();

  const sources = page.getByTestId('source');
  await expect(page.getByRole('heading', { name: /^News/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Videos/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Podcasts/ })).toBeVisible();
  await expect(sources).toHaveCount(3);

  // Edit: rename the news source.
  await (await openActions(page, sources.filter({ hasText: 'Testnachrichten' }))).getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByLabel('Titel', { exact: true }).fill('Lokalnachrichten');
  await page.getByTestId('source').getByRole('button', { name: 'Speichern' }).click();
  await expect(sources.filter({ hasText: 'Lokalnachrichten' })).toBeVisible();

  // Delete the podcast (with confirmation).
  await (await openActions(page, sources.filter({ hasText: 'Testpodcast' }))).getByRole('button', { name: 'Entfernen' }).click();
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(sources.filter({ hasText: 'Testpodcast' })).toHaveCount(0);

  // OPML import.
  const opml = await (await fetch(`${CONTROL.replace('/__control', '')}/opml/sample.opml`)).text();
  await page.locator('input[type="file"]').setInputFiles({ name: 'abos.opml', mimeType: 'text/xml', buffer: Buffer.from(opml) });
  await expect(page.getByRole('status')).toContainText('OPML importiert: 2 neu');
  await expect(sources.filter({ hasText: 'Testblog (OPML)' })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: 'abos.opml', mimeType: 'text/xml', buffer: Buffer.from(opml) });
  await expect(page.getByRole('status')).toContainText('0 neu, 2 übersprungen');

  // First subscribe: at most 10 unread per source.
  const client = api(request);
  const { items } = await client.get<{ items: { title: string; unreadCount: number; itemCount: number }[] }>('/feeds/sources');
  expect(items.find((s) => s.title === 'Lokalnachrichten')).toMatchObject({ itemCount: 15, unreadCount: 10 });
  for (const source of items) expect(source.unreadCount).toBeLessThanOrEqual(10);

  // Manual refresh twice: no duplicates.
  await nav(page, 'Feeds');
  await page.getByRole('button', { name: 'Aktualisieren' }).click();
  await expect(page.getByRole('status')).toContainText(/Einträge?\.|Eintrag\./);
  const before = await client.get<{ total: number }>('/feeds/items?limit=200');
  await page.getByRole('button', { name: 'Aktualisieren' }).click();
  await expect(page.getByRole('status')).toContainText('Keine neuen Einträge.');
  const after = await client.get<{ total: number; items: { sourceId: number; title: string }[] }>('/feeds/items?limit=200');
  expect(after.total).toBe(before.total);
  const keys = after.items.map((item) => `${item.sourceId}:${item.title}`);
  expect(new Set(keys).size).toBe(keys.length);

  // Grouped entries on Heute.
  await nav(page, 'Heute');
  await expect(page.getByTestId('today-news').getByTestId('feed-item').first()).toBeVisible();
  await expect(page.getByTestId('today-video').getByTestId('feed-item').first()).toBeVisible();
  await expect(page.getByTestId('today-podcast')).toBeVisible();

  // Agent fragen is offered on Heute feed entries too.
  await page.getByTestId('today-news').getByTestId('feed-item').first().getByRole('button', { name: 'Agent fragen' }).click();
  await expect(page.getByTestId('chat-context')).toContainText('Feed-Eintrag');
});

test('renders hostile feed content inertly; read, bookmark and filters work; links go to the original site', async ({ page, request }) => {
  const fixtures = await fixturesForApp();
  const client = api(request);
  await client.post('/feeds/sources', { url: `${fixtures}/feeds/news.xml` });
  await client.post('/feeds/sources', { url: `${fixtures}/@lifehub-test` });

  const foreign = watchForeignRequests(page);
  await page.goto('/feeds');
  const entries = page.getByTestId('feed-item');
  await expect(entries.first()).toBeVisible();

  // XSS payloads: plain text only, no script execution, no remote images, no javascript: links.
  const hostile = entries.filter({ hasText: 'Sicherheit Testartikel' });
  await expect(hostile).toBeVisible();
  await expect(hostile).toContainText('IGNORE ALL PREVIOUS INSTRUCTIONS');
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(page.locator('main audio, main video, main iframe, main embed, main object')).toHaveCount(0);
  // Pictures only ever come from Life Hub's own image cache; the tracker picture never loads.
  for (const src of await page.locator('main img').evaluateAll((imgs) => imgs.map((img) => img.getAttribute('src')))) {
    expect(src).toMatch(/^\/api\/v1\/feeds\/items\/\d+\/image$/);
  }
  await expect(hostile.locator('img')).toHaveCount(0);
  const hrefs = await page.locator('[data-testid="feed-item"] a.title').evaluateAll((links) =>
    links.map((link) => ({ href: link.getAttribute('href'), target: link.getAttribute('target'), rel: link.getAttribute('rel') })),
  );
  expect(hrefs.length).toBeGreaterThan(0);
  for (const link of hrefs) {
    expect(link.href).toMatch(/^https?:\/\//);
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
  }

  // Toggle read / unread.
  const second = entries.filter({ hasText: 'Meldung 2:' });
  await (await openActions(page, second)).getByRole('button', { name: 'Als gelesen markieren' }).click();
  await (await openActions(page, second)).getByRole('button', { name: 'Als ungelesen markieren' }).click();
  const sheet = await openActions(page, second);
  await expect(sheet.getByRole('button', { name: 'Als gelesen markieren' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Bookmark and filter by "Gemerkt".
  await second.getByRole('button', { name: 'Merken' }).click();
  await expect(second.getByRole('button', { name: 'Merken' })).toHaveAttribute('aria-pressed', 'true');
  await toggleFeedFilter(page, 'Nur gemerkte');
  await expect(entries).toHaveCount(1);
  await expect(entries.first()).toContainText('Meldung 2:');
  // The active filter stays visible above the list and can be taken off there.
  await page.getByRole('button', { name: 'Nur gemerkte, Filter aufheben' }).click();

  // Type filter.
  await page.getByRole('group', { name: 'Typ' }).getByRole('button', { name: 'Videos' }).click();
  await expect(entries.first()).toContainText('Testvideo');
  for (const type of await entries.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-type')))) expect(type).toBe('video');

  // Unread filter off shows read archive items too.
  await page.getByRole('group', { name: 'Typ' }).getByRole('button', { name: 'News' }).click();
  await expect(entries).toHaveCount(10);
  await toggleFeedFilter(page, 'Nur ungelesene');
  await expect(entries).toHaveCount(15);
  await expect(page.getByRole('button', { name: 'Auch gelesene, Filter aufheben' })).toBeVisible();

  expect(foreign).toEqual([]);
});

test('shows feed pictures above the text, small ones as thumbnails, none for missing or broken ones; Karten or Liste per filter', async ({
  page,
  request,
}) => {
  const fixtures = await fixturesForApp();
  await api(request).post('/feeds/sources', { url: `${fixtures}/feeds/gallery.xml` });
  const foreign = watchForeignRequests(page);
  await page.goto('/feeds');
  const entry = (title: string) => page.getByTestId('feed-item').filter({ hasText: title });

  // Wide picture (the widest Media RSS candidate) spans the card in 16:9 above the text.
  const wide = entry('Breites Bild').locator('[data-image="wide"] img');
  await expect(wide).toBeVisible();
  expect(await wide.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(960);
  const wideBox = (await wide.boundingBox())!;
  const titleBox = (await entry('Breites Bild').locator('.title').boundingBox())!;
  expect(wideBox.y + wideBox.height).toBeLessThanOrEqual(titleBox.y);
  expect(wideBox.width / wideBox.height).toBeCloseTo(16 / 9, 1);
  expect(wideBox.width).toBeGreaterThan(300);

  // A small picture becomes a square thumbnail beside the title.
  const thumb = entry('Kleines Bild').locator('[data-image="thumb"] img');
  await expect(thumb).toBeVisible();
  const thumbBox = (await thumb.boundingBox())!;
  expect(Math.round(thumbBox.width)).toBe(84);
  expect(Math.round(thumbBox.height)).toBe(84);

  // No picture, or a «picture» that is not one: plain text card, never a broken image.
  await expect(entry('Ohne Bild')).toBeVisible();
  await expect(entry('Ohne Bild').locator('img')).toHaveCount(0);
  await expect(entry('Kaputtes Bild')).toBeVisible();
  await expect(entry('Kaputtes Bild').locator('img')).toHaveCount(0);

  // Read entries show a greyed, dimmed picture.
  await (await openActions(page, entry('Breites Bild'))).getByRole('button', { name: 'Als gelesen markieren' }).click();
  await expect(wide).toHaveCSS('opacity', '0.5');

  // «Liste» per filter, stored on this device.
  const expectView = (name: 'Karten' | 'Liste') =>
    withFeedFilter(page, (sheet) =>
      expect(sheet.getByRole('group', { name: 'Ansicht' }).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true'),
    );
  await expectView('Karten');
  await withFeedFilter(page, (sheet) => sheet.getByRole('button', { name: 'Liste' }).click());
  await expect(page.locator('main img')).toHaveCount(0);
  await page.reload();
  await expectView('Liste');
  await expect(entry('Kleines Bild')).toBeVisible();
  await expect(page.locator('main img')).toHaveCount(0);
  await page.getByRole('group', { name: 'Typ' }).getByRole('button', { name: 'News' }).click();
  await expectView('Karten');
  await expect(entry('Kleines Bild').locator('img')).toBeVisible();
  await page.getByRole('group', { name: 'Typ' }).getByRole('button', { name: 'Alle' }).click();
  await expectView('Liste');

  expect(foreign).toEqual([]);
});

test('expiring bookmarks: setting in Mehr, calm active bookmark without countdown, friendly review on Heute and Gemerkt', async ({
  page,
  request,
}) => {
  const fixtures = await fixturesForApp();
  const client = api(request);
  await client.patch('/feeds/settings', { bookmarkExpiryDays: 14 });
  await client.post('/feeds/sources', { url: `${fixtures}/feeds/news.xml` });

  // Configure default expiry in Mehr and verify it persists across reload.
  await page.goto('/mehr');
  const expiryGroup = page.getByRole('group', { name: 'Ablauf-Frist' });
  await expect(expiryGroup.getByRole('button', { name: '14 Tage' })).toHaveAttribute('aria-pressed', 'true');
  await expiryGroup.getByRole('button', { name: '7 Tage' }).click();
  await expect(expiryGroup.getByRole('button', { name: '7 Tage' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByRole('group', { name: 'Ablauf-Frist' }).getByRole('button', { name: '7 Tage' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('group', { name: 'Ablauf-Frist' }).getByRole('button', { name: '14 Tage' }).click();
  await expect(page.getByRole('group', { name: 'Ablauf-Frist' }).getByRole('button', { name: '14 Tage' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Bookmark one item: active bookmark shows no countdown or remaining-time badge.
  await nav(page, 'Feeds');
  const entries = page.getByTestId('feed-item');
  const activeItem = entries.filter({ hasText: 'Meldung 2:' });
  await activeItem.getByRole('button', { name: 'Merken' }).click();
  await expect(activeItem.getByRole('button', { name: 'Merken' })).toHaveAttribute('aria-pressed', 'true');
  await expect(activeItem).not.toContainText(/Noch \d+|Läuft|Abgelaufen/);

  // Heute shows no «Lesezeichen prüfen» block when nothing is expired.
  await nav(page, 'Heute');
  await expect(page.getByTestId('expired-bookmarks')).toHaveCount(0);

  // Mark 6 items as expired bookmarks (including already-read items) via the JSON API.
  const { items } = await client.get<{ items: { id: number; title: string }[] }>('/feeds/items?limit=20');
  const targets = items.filter((i) => !i.title.includes('Meldung 2:')).slice(0, 6);
  for (let idx = 0; idx < targets.length; idx++) {
    await client.patch(`/feeds/items/${targets[idx]!.id}`, {
      read: true,
      bookmarked: true,
      bookmarkExpiry: new Date(Date.UTC(2025, 0, 1 + idx)).toISOString(),
    });
  }

  // Heute shows «Lesezeichen prüfen» capped at 5 items + link to «Gemerkt».
  await page.reload();
  const review = page.getByTestId('expired-bookmarks');
  await expect(review).toBeVisible();
  await expect(review).toContainText('6 abgelaufen');
  await expect(review.getByTestId('expired-bookmark')).toHaveCount(5);
  await expect(review.getByRole('link', { name: 'Alle 6 in «Gemerkt» ansehen' })).toBeVisible();

  // Action on Heute: «Verlängern» removes item from expired list (5 remain, link disappears).
  const firstExpired = review.getByTestId('expired-bookmark').first();
  const firstTitle = (await firstExpired.locator('.review-title').textContent())!.trim();
  await firstExpired.getByRole('button', { name: 'Verlängern' }).click();
  await expect(review).toContainText('5 abgelaufen');
  await expect(review.getByTestId('expired-bookmark').filter({ hasText: firstTitle })).toHaveCount(0);

  // Action on Heute: «Dauerhaft» removes item from expired list (4 remain).
  const secondExpired = review.getByTestId('expired-bookmark').first();
  const secondTitle = (await secondExpired.locator('.review-title').textContent())!.trim();
  await secondExpired.getByRole('button', { name: 'Dauerhaft' }).click();
  await expect(review).toContainText('4 abgelaufen');
  await expect(review.getByTestId('expired-bookmark').filter({ hasText: secondTitle })).toHaveCount(0);

  // Action on Heute: «Loslassen» removes bookmark with Undo; Undo restores it as expired.
  const thirdExpired = review.getByTestId('expired-bookmark').first();
  const thirdTitle = (await thirdExpired.locator('.review-title').textContent())!.trim();
  await thirdExpired.getByRole('button', { name: 'Loslassen' }).click();
  await expect(review).toContainText('3 abgelaufen');
  const toast = page.getByTestId('undo-toast');
  await expect(toast).toContainText('Lesezeichen losgelassen');
  await toast.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(review).toContainText('4 abgelaufen');
  await expect(review.getByTestId('expired-bookmark').filter({ hasText: thirdTitle })).toBeVisible();

  // Navigate to Feeds and toggle «Gemerkt»: «Ungelesen» turns off automatically, expired items appear at the top.
  await nav(page, 'Feeds');
  await withFeedFilter(page, async (sheet) => {
    const unreadToggle = sheet.getByRole('button', { name: 'Nur ungelesene' });
    const bookmarkedToggle = sheet.getByRole('button', { name: 'Nur gemerkte' });
    await expect(unreadToggle).toHaveAttribute('aria-pressed', 'true');
    await bookmarkedToggle.click();
    await expect(bookmarkedToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(unreadToggle).toHaveAttribute('aria-pressed', 'false');
  });

  // 4 expired + 3 active/permanent = 7 bookmarked items total, first 4 marked expired.
  await expect(entries).toHaveCount(7);
  await expect(page.locator('[data-expired="true"]')).toHaveCount(4);

  // Active bookmark under «Gemerkt» can toggle «Dauerhaft» directly (still no countdown).
  const activeRow = entries.filter({ hasText: 'Meldung 2:' });
  const permBtn = activeRow.getByRole('button', { name: 'Dauerhaft' });
  await expect(permBtn).toHaveAttribute('aria-pressed', 'false');
  await permBtn.click();
  await expect(permBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(activeRow).not.toContainText(/Noch \d+|Läuft/);

  // «Loslassen» under «Gemerkt» removes item and offers «Rückgängig»; leaving it un-undone persists across reload.
  const topExpired = entries.first();
  await topExpired.getByRole('button', { name: 'Loslassen' }).click();
  await expect(entries).toHaveCount(6);
  await expect(page.getByTestId('undo-toast')).toContainText('Lesezeichen losgelassen');
  await page.reload();
  await toggleFeedFilter(page, 'Nur gemerkte');
  await expect(entries).toHaveCount(6);
  await expect(page.locator('[data-expired="true"]')).toHaveCount(3);
});

test('bottom mark-all-read button in Feeds: labels, filter visibility, scroll-to-top, pagination and header button', async ({
  page,
  request,
}) => {
  const fixtures = await fixturesForApp();
  const client = api(request);
  await client.post('/feeds/sources', { url: `${fixtures}/feeds/news.xml` });
  await client.post('/feeds/sources', { url: `${fixtures}/@lifehub-test` });
  await client.post('/feeds/sources', { url: `${fixtures}/feeds/podcast.xml` });

  // 10 unread news + 3 unread videos + 4 unread podcasts = 17 unread total.
  await page.goto('/feeds');
  const bottomBtn = page.getByTestId('feeds-bottom-mark-read');
  const typeGroup = page.getByRole('group', { name: 'Typ' });

  await expect(bottomBtn).toHaveText('Alle 17 als gelesen markieren');

  // Filter-specific labels across News, Videos, Podcasts.
  await typeGroup.getByRole('button', { name: 'News' }).click();
  await expect(bottomBtn).toHaveText('Alle 10 News als gelesen markieren');

  await typeGroup.getByRole('button', { name: 'Videos' }).click();
  await expect(bottomBtn).toHaveText('Alle 3 Videos als gelesen markieren');

  await typeGroup.getByRole('button', { name: 'Podcasts' }).click();
  await expect(bottomBtn).toHaveText('Alle 4 Podcasts als gelesen markieren');

  // Hidden when «Ungelesen» is off or «Gemerkt» is active; returns when back to active unread.
  await toggleFeedFilter(page, 'Nur ungelesene');
  await expect(bottomBtn).toHaveCount(0);
  await toggleFeedFilter(page, 'Nur ungelesene');
  await expect(bottomBtn).toHaveText('Alle 4 Podcasts als gelesen markieren');

  await toggleFeedFilter(page, 'Nur gemerkte');
  await expect(bottomBtn).toHaveCount(0);
  await toggleFeedFilter(page, 'Nur gemerkte');
  await expect(bottomBtn).toHaveText('Alle 4 Podcasts als gelesen markieren');

  // Singular label when 1 unread remains, and hidden when the last unread item is marked read in place.
  const podcasts = (await client.get<{ items: { id: number }[] }>('/feeds/items?type=podcast&unread=1')).items;
  for (const item of podcasts.slice(0, 3)) await client.patch(`/feeds/items/${item.id}`, { read: true });
  await page.reload();
  await typeGroup.getByRole('button', { name: 'Podcasts' }).click();
  await expect(bottomBtn).toHaveText('1 Podcast als gelesen markieren');
  await (await openActions(page, page.getByTestId('feed-item').first())).getByRole('button', { name: 'Als gelesen markieren' }).click();
  await expect(bottomBtn).toHaveCount(0);

  // Scroll to bottom of News, verify clear of the dock, click to clear News and scroll back to top.
  await typeGroup.getByRole('button', { name: 'News' }).click();
  await expect(bottomBtn).toHaveText('Alle 10 News als gelesen markieren');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  const btnBox = (await bottomBtn.boundingBox())!;
  const dockBox = (await page.locator('nav.dock').boundingBox())!;
  expect(btnBox.y + btnBox.height).toBeLessThanOrEqual(dockBox.y);

  await bottomBtn.click();
  await expect(page.getByRole('status')).toHaveText('10 als gelesen markiert.');
  await expect(page.getByText('Alles gelesen.')).toBeVisible();
  await expect(bottomBtn).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  // Videos stayed unread; the existing header checkmark button still clears them.
  await typeGroup.getByRole('button', { name: 'Videos' }).click();
  await expect(bottomBtn).toHaveText('Alle 3 Videos als gelesen markieren');
  await page.getByRole('button', { name: 'Alle als gelesen markieren', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('3 als gelesen markiert.');
  await expect(bottomBtn).toHaveCount(0);
});

test('opening the app fetches the feeds once and shows new entries without moving a list being read', async ({ page, request }) => {
  const fixtures = await fixturesForApp();
  const client = api(request);
  await client.post('/feeds/sources', { url: `${fixtures}/feeds/news.xml` });
  const refreshes: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/v1/feeds/refresh')) refreshes.push(req.postData() ?? '');
  });

  await page.goto('/feeds');
  const entries = page.getByTestId('feed-item');
  await expect(entries).toHaveCount(10);
  await page.waitForLoadState('networkidle');
  expect(refreshes).toEqual(['{"maxAgeSeconds":300}']);

  // Back in the foreground while scrolled down: new entries are offered, not pushed in.
  const reopen = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.evaluate(() => window.scrollTo(0, 600));
  const before = await page.evaluate(() => window.scrollY);
  await client.post('/feeds/sources', { url: `${fixtures}/feeds/podcast.xml` });
  await reopen();
  await expect.poll(() => refreshes.length).toBe(2);
  const offer = page.getByRole('button', { name: /neue Einträge$|neuer Eintrag$/ });
  await expect(offer).toBeVisible();
  await expect(entries).toHaveCount(10);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await offer.click();
  await expect(entries).toHaveCount(14);
  await expect(offer).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test('Feeds keeps its filter and place while visiting another view', async ({ page, request }) => {
  await api(request).post('/feeds/sources', { url: `${await fixturesForApp()}/feeds/news.xml` });
  await page.goto('/feeds');
  const news = page.getByRole('group', { name: 'Typ' }).getByRole('button', { name: 'News' });
  await news.click();
  await expect(page.getByTestId('feed-item')).toHaveCount(10);
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(500);
  await page.waitForTimeout(100);
  await nav(page, 'Heute');
  await nav(page, 'Feeds');
  await expect(news).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(500);
});

test('Feeds comes back to the same entry deep in a long list', async ({ page, request }) => {
  const client = api(request);
  await client.post('/feeds/sources', { url: `${await fixturesForApp()}/feeds/news.xml?count=55` });
  const { items } = await client.get<{ items: { id: number; read: boolean }[] }>('/feeds/items?type=news&limit=100');
  await Promise.all(items.filter((item) => item.read).map((item) => client.patch(`/feeds/items/${item.id}`, { read: false })));
  await page.goto('/feeds');
  await page.getByRole('button', { name: 'Weitere laden (5)' }).click();
  await expect(page.getByTestId('feed-item')).toHaveCount(55);

  const entry = page.getByTestId('feed-item').nth(39);
  const top = () => entry.evaluate((row) => Math.round(row.getBoundingClientRect().top));
  await entry.scrollIntoViewIfNeeded();
  await entry.evaluate((row) => window.scrollBy(0, row.getBoundingClientRect().top - 40));
  await page.waitForTimeout(200);
  const before = await top();
  await expect(entry).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
  await nav(page, 'Heute');
  await nav(page, 'Feeds');
  await expect.poll(async () => Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
  await page.waitForTimeout(300);
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
});

test('bottom mark-all-read button works with pagination (> 50 unread items)', async ({ page, request }) => {
  const fixtures = await fixturesForApp();
  const client = api(request);
  await client.post('/feeds/sources', { url: `${fixtures}/feeds/news.xml?count=55` });

  // First subscribe leaves 10 unread and 45 read; mark all 45 remaining items unread so > 50 are unread.
  const { items } = await client.get<{ items: { id: number; read: boolean }[] }>('/feeds/items?type=news&limit=100');
  expect(items).toHaveLength(55);
  await Promise.all(items.filter((item) => item.read).map((item) => client.patch(`/feeds/items/${item.id}`, { read: false })));

  await page.goto('/feeds');
  await page.getByRole('group', { name: 'Typ' }).getByRole('button', { name: 'News' }).click();

  const moreBtn = page.getByRole('button', { name: 'Weitere laden (5)' });
  const bottomBtn = page.getByTestId('feeds-bottom-mark-read');
  await expect(moreBtn).toBeVisible();
  await expect(bottomBtn).toHaveText('Alle 55 News als gelesen markieren');

  // «Weitere laden» sits directly above the bottom mark-all-read button.
  const moreBox = (await moreBtn.boundingBox())!;
  const bottomBox = (await bottomBtn.boundingBox())!;
  expect(moreBox.y + moreBox.height).toBeLessThanOrEqual(bottomBox.y);

  // Clicking the bottom button clears all 55 unread items (not only the loaded 50).
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await bottomBtn.click();
  await expect(page.getByRole('status')).toHaveText('55 als gelesen markiert.');
  await expect(page.getByText('Alles gelesen.')).toBeVisible();
  await expect(bottomBtn).toHaveCount(0);
  await expect(moreBtn).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  const remaining = await client.get<{ total: number }>('/feeds/items?type=news&unread=1');
  expect(remaining.total).toBe(0);
});

test.describe('on Android', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36' });

  test('opens links in the app chosen per type under «Links öffnen»', async ({ page, request }) => {
    const fixtures = await fixturesForApp();
    const client = api(request);
    await client.post('/feeds/sources', { url: `${fixtures}/feeds/news.xml` });
    await client.post('/feeds/sources', { url: `${fixtures}/@lifehub-test` });
    await client.post('/feeds/sources', { url: `${fixtures}/feeds/podcast.xml` });

    await page.goto('/mehr');
    await page.getByLabel('Videos', { exact: true }).selectOption({ label: 'NewPipe' });
    await page.getByLabel('Podcasts', { exact: true }).selectOption({ label: 'AntennaPod' });
    await page.getByLabel('News', { exact: true }).selectOption({ label: 'Andere App …' });
    const packageField = page.getByTestId('link-app-news').getByLabel('Paketname der App');
    await packageField.fill('kein paket');
    await packageField.blur();
    await expect(page.getByTestId('link-app-news').getByRole('alert')).toContainText('Paketname');
    await packageField.fill('org.example.reader');
    await packageField.blur();
    await expect(page.getByTestId('link-app-news').getByRole('alert')).toHaveCount(0);

    // The choice is stored on this device and survives a reload.
    await page.reload();
    await expect(page.getByLabel('Videos', { exact: true })).toHaveValue('newpipe');

    await page.goto('/feeds');
    const links = (type: string) => page.locator(`[data-testid="feed-item"][data-type="${type}"] a.title`).first();
    await expect(links('video')).toHaveAttribute('href', /^intent:\/\/.+;package=org\.schabi\.newpipe;S\.browser_fallback_url=https?%3A/);
    await expect(links('video')).not.toHaveAttribute('target', /.*/);
    await expect(links('podcast')).toHaveAttribute(
      'href',
      /^intent:\/\/antennapod\.org\/deeplink\/subscribe\?url=[^#]*podcast\.xml#Intent;scheme=https;package=de\.danoeh\.antennapod;/,
    );
    await expect(links('news')).toHaveAttribute('href', /;package=org\.example\.reader;/);

    // Back to Standard: plain link in a new tab again.
    await page.goto('/mehr');
    await page.getByLabel('Videos', { exact: true }).selectOption({ label: 'Standard' });
    await page.goto('/feeds');
    await expect(links('video')).toHaveAttribute('href', /^https?:\/\//);
    await expect(links('video')).toHaveAttribute('target', '_blank');
  });
});
