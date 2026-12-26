import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect, test } from '@playwright/test';
import { PORTS, SECRETS } from '../test/harness/harness.ts';
import { api, civilToday, control, nav, openActions } from './support.ts';

/** Calls a Life Hub MCP tool with the posting token, like an agent with write access. */
async function agentCall(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const mcp = new Client({ name: 'e2e-agent', version: '1.0.0' });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORTS.mcp}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${SECRETS.mcpPostToken}` } },
    }),
  );
  const result = (await mcp.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  await mcp.close();
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>;
}

function yesterday(): string {
  const [y, m, d] = civilToday().split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
}

test.afterEach(async () => {
  await control('/agent/mode', { mode: 'sse', hold: false });
});

test('the agent keeps a visible follow-up list: chat link, strike with Undo, convert into a task, and agent tasks on Heute', async ({
  page,
  request,
}, info) => {
  const tag = `${info.project.name}-${Date.now()}`;

  // An entry created while exactly one chat turn runs links back to that chat.
  await control('/agent/mode', { mode: 'sse', hold: true });
  await page.goto('/chat?neu');
  await page.getByLabel('Nachricht', { exact: true }).fill(`Velo-Planung ${tag}`);
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByTestId('message-assistant-streaming')).toBeVisible();
  await agentCall('add_agent_item', { title: `Velomech nachfragen ${tag}`, note: 'Offerte für die Bremsen', followUpDate: yesterday() });
  await expect(page.getByTestId('live-tool-trace')).toContainText(`Merkt sich «Velomech nachfragen ${tag}»`);
  await control('/agent/release');
  await expect(page.getByTestId('message-assistant-streaming')).toHaveCount(0);

  // Entries and a task from a scheduled run (no chat), one with an HTML payload, one already closed.
  await agentCall('add_agent_item', { title: `<img src=x onerror="window.__pwned=1"> ${tag}` });
  await agentCall('add_agent_item', { title: `Wird gestrichen ${tag}` });
  const parcel = (await agentCall('add_agent_item', { title: `Paket abholen ${tag}` })).item as { id: number };
  await agentCall('close_agent_item', { id: parcel.id, status: 'done', reason: 'Paket ist da' });
  await agentCall('create_task', { title: `Steuern einreichen ${tag}`, dueDate: civilToday() });

  await page.goto('/aufgaben');
  const section = page.getByRole('region', { name: 'Agent' });
  const velo = section.getByTestId('agent-item').filter({ hasText: `Velomech nachfragen ${tag}` });
  await expect(velo).toContainText('Nachfassen: Gestern');
  await expect(velo).toContainText('Offerte für die Bremsen');
  await expect(velo.getByRole('link', { name: `Aus Chat «Velo-Planung ${tag}»` })).toBeVisible();
  const payload = section.getByTestId('agent-item').filter({ hasText: `onerror="window.__pwned=1"> ${tag}` });
  await expect(payload).toContainText('<img src=x');
  await expect(payload.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();

  // The agent's task is a normal task with the «Vom Agenten» marker.
  await expect(page.getByTestId('task').filter({ hasText: `Steuern einreichen ${tag}` })).toContainText('Vom Agenten');

  // Closed entries sit collapsed under «Abgeschlossen».
  await section.getByText(/^Abgeschlossen/).click();
  await expect(section.getByTestId('agent-item').filter({ hasText: `Paket abholen ${tag}` })).toContainText('Erledigt: Paket ist da');

  // Strike with Undo, then strike for good: the agent no longer sees it.
  const doomed = () => section.getByTestId('agent-item').filter({ hasText: `Wird gestrichen ${tag}` });
  await (await openActions(page, doomed())).getByRole('button', { name: 'Streichen' }).click();
  await expect(doomed()).toHaveCount(0);
  await page.getByTestId('undo-toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(doomed()).toBeVisible();
  await (await openActions(page, doomed())).getByRole('button', { name: 'Streichen' }).click();
  await expect(page.getByTestId('undo-toast')).toBeHidden();
  await page.reload();
  await expect(velo).toBeVisible();
  await expect(doomed()).toHaveCount(0);
  const listed = (await agentCall('list_agent_items', {})).items as { id: number; title: string; status: string; taskId: number | null }[];
  expect(listed.some((item) => item.title === `Wird gestrichen ${tag}`)).toBe(false);

  // The chat link opens the chat the entry came from.
  await velo.getByRole('link', { name: /^Aus Chat/ }).click();
  await expect(page.getByTestId('message-user').first()).toContainText(`Velo-Planung ${tag}`);
  await page.goto('/aufgaben');

  // Convert: prefilled «Neue Aufgabe», then the entry reads «Von dir übernommen».
  await (await openActions(page, velo)).getByRole('button', { name: 'In Aufgabe umwandeln' }).click();
  const sheet = page.getByRole('dialog', { name: 'Neue Aufgabe' });
  await expect(sheet.getByLabel('Titel')).toHaveValue(`Velomech nachfragen ${tag}`);
  await expect(sheet.getByLabel('Fällig')).toHaveValue(yesterday());
  await expect(sheet.getByLabel('Notiz (optional)')).toHaveValue('Offerte für die Bremsen');
  await sheet.getByLabel('Titel').fill(`Velomech anrufen ${tag}`);
  await sheet.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(sheet).toBeHidden();
  const converted = page.getByTestId('task').filter({ hasText: `Velomech anrufen ${tag}` });
  await expect(converted).toBeVisible();
  await expect(converted).not.toContainText('Vom Agenten');
  const closed = page.getByRole('region', { name: 'Agent' }).getByTestId('agent-item').filter({ hasText: `Velomech nachfragen ${tag}` });
  await expect(closed).toContainText('Von dir übernommen');
  const after = (await agentCall('list_agent_items', {})).items as { title: string; status: string; taskId: number | null }[];
  expect(after.find((item) => item.title === `Velomech nachfragen ${tag}`)).toMatchObject({ status: 'taken_over', taskId: expect.any(Number) });

  // Heute shows the agent's task due today with its marker.
  await nav(page, 'Heute');
  await expect(page.getByTestId('task').filter({ hasText: `Steuern einreichen ${tag}` })).toContainText('Vom Agenten');

  // Leave no dated tasks behind: other specs read the first open tasks.
  const client = api(request);
  const mine = await client.get<{ items: { id: number }[] }>(`/tasks?q=${encodeURIComponent(tag)}`);
  for (const task of mine.items) await client.delete(`/tasks/${task.id}`);
});
