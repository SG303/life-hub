import { expect, test, type APIRequestContext } from '@playwright/test';
import { api, civilToday, fixturesForApp, nav, removeAllSources } from './support.ts';

interface CockpitTasks {
  tasks: { overdue: { id: number }[]; dueToday: { id: number }[] };
}

/** Leaves nothing open for Heute: no feed entries, no overdue or due-today tasks (Scio is off by default). */
async function clearHeute(request: APIRequestContext): Promise<void> {
  const client = api(request);
  await removeAllSources(request);
  const { tasks } = await client.get<CockpitTasks>('/cockpit');
  for (const task of [...tasks.overdue, ...tasks.dueToday]) await client.patch(`/tasks/${task.id}`, { done: true });
}

test('Heute shows only sections with open items and «Alles erledigt» when nothing is open', async ({ page, request }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const client = api(request);
  await clearHeute(request);

  // Nothing open: only the all-clear line.
  await page.goto('/');
  await expect(page.getByTestId('all-clear')).toHaveText('Alles erledigt');
  await expect(page.getByRole('heading', { name: 'Aufgaben', level: 2 })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Neu in deinen Feeds' })).toHaveCount(0);

  // A task due today brings the tasks card back; ticking it offers an undo.
  const { id: taskId } = await client.post<{ id: number }>('/tasks', { title: `Heute fällig ${tag}`, dueDate: civilToday() });
  await page.reload();
  const card = page.getByRole('heading', { name: 'Aufgaben', level: 2 });
  await expect(card).toBeVisible();
  await expect(page.getByTestId('all-clear')).toHaveCount(0);
  await page.getByTestId('task').filter({ hasText: `Heute fällig ${tag}` }).getByRole('checkbox').check();
  const toast = page.getByTestId('undo-toast');
  await expect(toast).toContainText('Aufgabe erledigt');
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId('all-clear')).toBeVisible();
  await toast.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.getByTestId('task').filter({ hasText: `Heute fällig ${tag}` })).toBeVisible();
  await client.patch(`/tasks/${taskId}`, { done: true });

  // Unread entries bring the feeds area back; reading them all hides it again.
  await client.post('/feeds/sources', { url: `${await fixturesForApp()}/feeds/podcast.xml` });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Neu in deinen Feeds' })).toBeVisible();
  await expect(page.getByTestId('today-podcast')).toBeVisible();
  await client.post('/feeds/items/mark-read', {});
  await page.reload();
  await expect(page.getByTestId('all-clear')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Neu in deinen Feeds' })).toHaveCount(0);

  await removeAllSources(request);
});

test('Heute, Aufgaben and Chat show their last state while the current one loads', async ({ page, request }, info) => {
  const title = `Letzter Stand ${info.project.name}-${Date.now()}`;
  const client = api(request);
  const task = await client.post<{ id: number }>('/tasks', { title, dueDate: civilToday() });
  const thread = await client.post<{ id: number }>('/chat/threads', { title });
  const { title: chatTitle } = await client.patch<{ title: string }>(`/chat/threads/${thread.id}`, { title });
  const taskRow = page.getByTestId('task').filter({ hasText: title });
  const chatRow = page.getByTestId('thread').filter({ hasText: chatTitle });

  await page.goto('/');
  await expect(taskRow).toBeVisible();
  await nav(page, 'Aufgaben');
  await expect(taskRow).toBeVisible();
  await nav(page, 'Chat');
  await expect(chatRow).toBeVisible();

  // The server does not answer for now: every view still opens with what it showed before.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/v1/**', async (route) => {
    await held;
    await route.continue();
  });
  await nav(page, 'Heute');
  await expect(taskRow).toBeVisible();
  await nav(page, 'Aufgaben');
  await expect(taskRow).toBeVisible();
  await nav(page, 'Chat');
  await expect(chatRow).toBeVisible();

  // Then the current state replaces it.
  await client.patch(`/tasks/${task.id}`, { done: true });
  release();
  await nav(page, 'Aufgaben');
  await expect(taskRow).toHaveCount(0);
  await client.delete(`/chat/threads/${thread.id}`);
});
