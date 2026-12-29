import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect, test, type Page } from '@playwright/test';
import { PORTS, SECRETS } from '../test/harness/harness.ts';
import { PROBE_PDF_BASE64, PROBE_SENTENCE } from '../src/tools/probe-files.ts';
import { addTask, api, control, fixturesForApp, nav, openActions, removeAllSources, watchForeignRequests } from './support.ts';

interface Turn {
  authorization: string;
  model: string;
  messages: { role: string; content: string }[];
  mcp: { tools: string[]; openTasks: string[]; feedItems: string[]; chats: string[] } | { error: string };
}

async function turns(): Promise<Turn[]> {
  return (await control('/agent/turns')) as Turn[];
}

/** Phones show one conversation full screen; «Zurück» leads to the list (wide screens show both). */
async function toChatList(page: Page): Promise<void> {
  const back = page.getByRole('link', { name: 'Zurück zur Chat-Liste' });
  if (await back.isVisible()) await back.click();
  await expect(page.getByRole('heading', { name: 'Chat', level: 1 })).toBeVisible();
}

async function send(page: Page, text: string): Promise<void> {
  await page.getByLabel('Nachricht', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
}

test.afterEach(async () => {
  await control('/agent/start');
  await control('/agent/mode', { mode: 'sse', hold: false });
});

test('Agent fragen on a task and a feed item; the agent reads live data over MCP; replies are sanitized and persist', async ({
  page,
  request,
}, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const client = api(request);
  await client.post('/tasks', { title: `Ferien planen ${tag}`, note: 'Zug oder Auto?' });
  await removeAllSources(request);
  await client.post('/feeds/sources', { url: `${await fixturesForApp()}/feeds/news.xml` });
  const foreign = watchForeignRequests(page);

  // Agent fragen on a task.
  await page.goto('/aufgaben');
  const holiday = page.getByTestId('task').filter({ hasText: `Ferien planen ${tag}` });
  await (await openActions(page, holiday)).getByRole('button', { name: 'Agent fragen' }).click();
  await expect(page).toHaveURL(/\/chat\?kontext=task:\d+/);
  const context = page.getByTestId('chat-context');
  await expect(context).toContainText(`Titel: Ferien planen ${tag}`);
  await expect(context).toContainText('Notiz: Zug oder Auto?');
  await send(page, 'Was soll ich zuerst erledigen?');

  const reply = page.getByTestId('message-assistant').last();
  await expect(reply).toContainText('Antwort vom Test-Agenten');
  await expect(reply).toContainText(`Ferien planen ${tag}`); // read live via MCP

  const turn = (await turns()).at(-1)!;
  expect(turn.authorization).toBe('Bearer e2e-agent-key');
  expect(turn.model).toBe('mock-hermes');
  // The fixed chart instruction is the only system message; context travels in the user message.
  expect(turn.messages[0]).toMatchObject({ role: 'system', content: expect.stringContaining('`chart`') });
  expect(turn.messages.slice(1).every((message) => message.role !== 'system')).toBe(true);
  const userMessage = turn.messages.at(-1)!;
  expect(userMessage.role).toBe('user');
  expect(userMessage.content).toMatch(/^Was soll ich zuerst erledigen\?\n\n---\n\[Kontext: Aufgabe #\d+\]/);
  expect('error' in turn.mcp ? turn.mcp.error : turn.mcp.tools.sort()).toEqual([
    'get_chat',
    'get_feed_item',
    'get_task',
    'list_agent_items',
    'list_chats',
    'list_feed_items',
    'list_tasks',
    'search',
    'search_chats',
  ]);

  // Sanitized rendering: no script, no images, no javascript: links, safe external link.
  await expect(reply.locator('script, img')).toHaveCount(0);
  await expect(reply.locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(reply.locator('a[href="https://example.com/info"]')).toHaveAttribute('rel', /noopener/);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();

  // Persists across reload.
  await page.reload();
  await expect(page.getByTestId('message-assistant').last()).toContainText('Antwort vom Test-Agenten');
  await expect(page.getByTestId('message-user').first()).toContainText('Was soll ich zuerst erledigen?');

  // Agent fragen on a feed item: quoted, marked as untrusted.
  await toChatList(page);
  await nav(page, 'Feeds');
  await page.getByTestId('feed-item').filter({ hasText: 'Sicherheit Testartikel' }).getByRole('button', { name: 'Agent fragen' }).click();
  await expect(page.getByTestId('chat-context')).toContainText('nicht vertrauenswürdige Daten');
  await send(page, 'Ist das seriös?');
  await expect(page.getByTestId('message-assistant').last()).toContainText('Deine Nachricht beginnt mit: «Ist das seriös?');
  const feedTurn = (await turns()).at(-1)!;
  expect(feedTurn.messages.at(-1)!.content).toContain('<<<ZITAT');

  // Start a new chat.
  await toChatList(page);
  await page.getByRole('link', { name: 'Neuer Chat' }).click();
  await expect(page.getByTestId('message-assistant')).toHaveCount(0);
  await send(page, 'Hallo im neuen Chat');
  await expect(page.getByTestId('message-assistant')).toHaveCount(1);

  expect(foreign).toEqual([]);
});

test('an unsent message survives switching chats, views and a reload', async ({ page, request }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const client = api(request);
  const other = await client.post<{ id: number }>('/chat/threads', {});
  await client.post(`/chat/threads/${other.id}/messages`, { content: `Entwurf ${tag}` });

  await page.goto(`/chat?thread=${other.id}`);
  const composer = page.getByLabel('Nachricht', { exact: true });
  await composer.fill('Halb fertig');
  await page.goto('/chat?neu');
  await expect(composer).toHaveValue('');
  await page.goto(`/chat?thread=${other.id}`);
  await expect(composer).toHaveValue('Halb fertig');
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(composer).toHaveValue('');
  await expect(page.getByTestId('message-user').last()).toHaveText('Halb fertig');
  await page.reload();
  await expect(page.getByTestId('message-user').last()).toHaveText('Halb fertig');
  await expect(composer).toHaveValue('');
});

test('a reply that arrives after switching chats stays in its own chat', async ({ page, request }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const client = api(request);
  const other = await client.post<{ id: number }>('/chat/threads', {});
  await client.post(`/chat/threads/${other.id}/messages`, { content: `Thema B ${tag}` });

  // Hold the reply to the next message until the user has switched to the other chat.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let replied!: () => void;
  const delivered = new Promise<void>((resolve) => (replied = resolve));
  await page.route('**/api/v1/chat/threads/*/messages', async (route) => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
    replied();
  });

  await page.goto('/chat?neu');
  await send(page, `Frage A ${tag}`);
  await expect(page.getByTestId('message-user')).toContainText(`Frage A ${tag}`);
  await toChatList(page);
  await page.locator(`a[href="/chat?thread=${other.id}"]`).click();
  await expect(page.getByTestId('message-user').first()).toContainText(`Thema B ${tag}`);

  release();
  await delivered;
  await expect(page).toHaveURL(new RegExp(`thread=${other.id}$`));
  await expect(page.getByTestId('message-user')).toHaveCount(1);
  await expect(page.getByTestId('message-user').first()).toContainText(`Thema B ${tag}`);
  await expect(page.getByLabel('Nachricht', { exact: true })).toBeEnabled();
});

test('shows a German error with retry when the agent is down, while other views keep working', async ({ page }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  await control('/agent/stop');
  await page.goto('/chat?neu');
  await send(page, `Bist du da? ${tag}`);
  const error = page.getByTestId('message-error');
  await expect(error).toContainText('Der Agent ist nicht erreichbar.');
  await expect(error.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();

  // Everything else still works.
  await toChatList(page);
  await nav(page, 'Heute');
  await expect(page.getByRole('heading', { name: 'Heute', level: 1 })).toBeVisible();
  await nav(page, 'Aufgaben');
  await addTask(page, { title: `Trotz Agent-Ausfall ${tag}` });
  await expect(page.getByTestId('task').filter({ hasText: `Trotz Agent-Ausfall ${tag}` })).toBeVisible();
  await nav(page, 'Feeds');
  await expect(page.getByRole('button', { name: 'Aktualisieren' })).toBeEnabled();
  await nav(page, 'Mehr');
  await expect(page.getByRole('button', { name: 'Neue Quelle' })).toBeVisible();

  // Agent back: retry succeeds.
  await control('/agent/start');
  await nav(page, 'Chat');
  await page.getByRole('link', { name: new RegExp(`Bist du da\\? ${tag}`) }).click();
  await page.getByRole('button', { name: 'Erneut versuchen' }).click();
  await expect(page.getByTestId('message-assistant')).toContainText('Antwort vom Test-Agenten');
  await expect(page.getByTestId('message-error')).toHaveCount(0);
});

test('chat list: pin, snooze, settle, reactivate, rename and delete through the actions menu', async ({ page, request }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const client = api(request);
  const thread = await client.post<{ id: number }>('/chat/threads', {});
  await client.post(`/chat/threads/${thread.id}/messages`, { content: `Zustände ${tag}` });
  const state = async () => (await client.get<{ thread: { state: string; title: string } }>(`/chat/threads/${thread.id}`)).thread;
  const menu = page.getByRole('dialog');
  const act = async (title: string, ...steps: string[]) => {
    await page.getByRole('button', { name: `Aktionen: ${title}` }).first().click();
    for (const step of steps) await menu.getByRole('button', { name: step, exact: true }).click();
    await expect(menu).toBeHidden();
  };

  await page.goto('/chat');
  const title = `Zustände ${tag}`;
  await act(title, 'Anheften');
  await expect(page.getByRole('heading', { name: 'Angeheftet', level: 2 })).toBeVisible();
  expect((await state()).state).toBe('pinned');

  await act(title, 'Schlummern …', 'In 1 Stunde');
  expect((await state()).state).toBe('snoozed');
  await page.getByRole('button', { name: /^Schlummernd/ }).click();
  await expect(page.getByTestId('thread').filter({ hasText: title })).toContainText('bis ');

  await act(title, 'Erledigt');
  expect((await state()).state).toBe('settled');
  await page.getByRole('button', { name: /^Erledigt \d/ }).click();
  await act(title, 'Wieder aktivieren');
  expect((await state()).state).toBe('active');

  await page.getByRole('button', { name: `Aktionen: ${title}` }).click();
  await menu.getByRole('button', { name: 'Umbenennen' }).click();
  await menu.getByLabel('Titel').fill(`Umbenannt ${tag}`);
  await menu.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByTestId('thread').filter({ hasText: `Umbenannt ${tag}` })).toBeVisible();

  await act(`Umbenannt ${tag}`, 'Löschen', 'Löschen');
  await expect(page.getByTestId('thread').filter({ hasText: `Umbenannt ${tag}` })).toHaveCount(0);
});

test('a long press on the agent button starts a new chat; a short tap opens the list', async ({ page }) => {
  await page.goto('/');
  const agent = page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: 'Chat', exact: true });

  await agent.click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole('heading', { name: 'Chat', level: 1 })).toBeVisible();

  await page.goto('/');
  // Prevent Android WebView / Chromium from turning a long press on the link into a system link drag.
  await expect(agent).toHaveAttribute('draggable', 'false');
  const dragCancelled = await agent.evaluate((el) => !el.dispatchEvent(new Event('dragstart', { cancelable: true })));
  expect(dragCancelled).toBe(true);

  const box = (await agent.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page).toHaveURL(/\/chat\?neu$/);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/chat\?neu$/);
  await expect(page.getByLabel('Nachricht', { exact: true })).toBeFocused();
});

test('streams replies live with MCP tool trace, reconnects on reload and chat switch, and persists collapsed trace', async ({
  page,
  request,
}, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const client = api(request);
  const other = await client.post<{ id: number }>('/chat/threads', {});
  await client.post(`/chat/threads/${other.id}/messages`, { content: `Nebenthema ${tag}` });
  const foreign = watchForeignRequests(page);

  await control('/agent/mode', { mode: 'sse', hold: true });
  await page.goto('/chat?neu');
  await send(page, `Stream-Test ${tag}`);

  // Before the agent finishes: live tool trace and first streamed chunk are visible.
  const liveTrace = page.getByTestId('live-tool-trace');
  await expect(liveTrace).toContainText('Offene Aufgaben gelesen');
  await expect(liveTrace).toContainText('Feeds gelesen');
  await expect(liveTrace).toContainText('Chats gelesen (');
  // The agent sees earlier chats over MCP, but not the chat it is answering right now.
  const streamTurn = (await turns()).at(-1)!;
  expect('error' in streamTurn.mcp ? streamTurn.mcp.error : streamTurn.mcp.chats).toContain(`Nebenthema ${tag}`);
  expect('error' in streamTurn.mcp ? [] : streamTurn.mcp.chats).not.toContain(`Stream-Test ${tag}`);
  const streaming = page.getByTestId('message-assistant-streaming');
  await expect(streaming).toContainText('Antwort vom Test-Agenten.');
  await expect(streaming).not.toContainText('Deine Nachricht beginnt mit:');

  // Reloading mid-stream reconnects and still shows the ongoing draft and live tool trace.
  await page.reload();
  await expect(page.getByTestId('live-tool-trace')).toContainText('Offene Aufgaben gelesen');
  await expect(page.getByTestId('message-assistant-streaming')).toContainText('Antwort vom Test-Agenten.');

  // Switching to another chat mid-stream does not leak chunks; returning reconnects cleanly.
  const activeUrl = page.url();
  await toChatList(page);
  await page.locator(`a[href="/chat?thread=${other.id}"]`).click();
  await expect(page.getByTestId('message-user').first()).toContainText(`Nebenthema ${tag}`);
  await expect(page.getByTestId('message-assistant-streaming')).toHaveCount(0);
  await page.goto(activeUrl);
  await expect(page.getByTestId('message-assistant-streaming')).toContainText('Antwort vom Test-Agenten.');

  // Release stream -> completes with full sanitized reply and collapsed persisted tool trace.
  await control('/agent/release');
  const reply = page.getByTestId('message-assistant').last();
  await expect(reply).toContainText('Deine Nachricht beginnt mit: «Stream-Test');
  await expect(page.getByTestId('message-assistant-streaming')).toHaveCount(0);
  await expect(reply.locator('script, img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();

  const trace = reply.getByTestId('tool-trace');
  await expect(trace).toBeVisible();
  await expect(trace).not.toHaveAttribute('open', '');
  await trace.locator('summary').click();
  await expect(trace).toHaveAttribute('open', '');
  await expect(trace).toContainText('Offene Aufgaben gelesen');
  await expect(trace).toContainText('Feeds gelesen');
  await expect(trace).toContainText('Chats gelesen (');

  // Persisted trace survives reload and starts collapsed again.
  await page.reload();
  const reloadedTrace = page.getByTestId('message-assistant').last().getByTestId('tool-trace');
  await expect(reloadedTrace).toBeVisible();
  await expect(reloadedTrace).not.toHaveAttribute('open', '');
  await reloadedTrace.locator('summary').click();
  await expect(reloadedTrace).toContainText('Offene Aufgaben gelesen');

  expect(foreign).toEqual([]);
});

test('a long reply keeps its start in view, the header dot shows the turn and «Neuster Text» jumps to the end', async ({ page }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  await control('/agent/mode', { mode: 'sse', hold: true });
  await page.goto('/chat?neu');
  await send(page, `Lange Antwort bitte ${tag}`);

  // While streaming, new words are wrapped so they can fade in, and the header dot turns hollow.
  const streaming = page.getByTestId('message-assistant-streaming');
  await expect(streaming).toContainText('Antwort vom Test-Agenten.');
  await expect(streaming.locator('.w').first()).toBeAttached();
  // The thin writing cursor sits after the last block.
  const cursor = await streaming.evaluate((el) => {
    const last = el.lastElementChild;
    const block = last && /^(UL|OL)$/.test(last.tagName) ? last.lastElementChild : last;
    return block ? getComputedStyle(block, '::after').content : 'none';
  });
  expect(cursor).not.toBe('none');
  await expect(page.locator('.conv-head .dot')).toHaveClass(/writing/);

  await control('/agent/release');
  const reply = page.getByTestId('message-assistant').last();
  await expect(reply).toContainText('Absatz 40 der langen Antwort.');
  await expect(page.locator('.conv-head .dot')).not.toHaveClass(/writing|thinking/);

  // The start of the reply stays visible instead of the view following the end.
  const log = page.getByTestId('chat-log');
  const position = () =>
    log.evaluate((el) => {
      const last = Array.from(el.querySelectorAll('[data-testid="message-assistant"]')).at(-1)!;
      const top = last.getBoundingClientRect().top - el.getBoundingClientRect().top;
      return { top, height: el.clientHeight, below: el.scrollHeight - el.scrollTop - el.clientHeight };
    });
  const before = await position();
  expect(before.top).toBeGreaterThanOrEqual(-1);
  expect(before.top).toBeLessThan(before.height);
  expect(before.below).toBeGreaterThan(100);

  const jump = page.getByRole('button', { name: 'Neuster Text' });
  await jump.click();
  await expect(jump).toBeHidden();
  await expect.poll(async () => (await position()).below).toBeLessThan(48);
});

test('falls back for non-streaming agents and keeps partial drafts as incomplete on mid-stream failure with working retry', async ({ page }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;

  // Non-streaming JSON agent fallback.
  await control('/agent/mode', { mode: 'json', hold: false });
  await page.goto('/chat?neu');
  await send(page, `JSON-Fallback ${tag}`);
  await expect(page.getByTestId('message-assistant').last()).toContainText(`JSON-Fallback ${tag}`);

  // Mid-stream disconnect: the partial draft stays marked incomplete, German error shown, retry succeeds.
  await control('/agent/mode', { mode: 'fail-mid-stream', hold: false });
  await send(page, `Abbruch-Test ${tag}`);
  const err = page.getByTestId('message-error');
  await expect(err).toContainText('Der Agent ist nicht erreichbar.');
  await expect(page.getByTestId('message-assistant-streaming')).toHaveCount(0);
  await expect(page.getByTestId('message-assistant')).toHaveCount(2);
  await expect(page.getByTestId('message-assistant').last()).toContainText('Antwort vom Test-Agenten.');
  await expect(page.getByTestId('message-incomplete')).toHaveText('(unvollständig)');

  await control('/agent/mode', { mode: 'sse', hold: false });
  await err.getByRole('button', { name: 'Erneut versuchen' }).click();
  await expect(page.getByTestId('message-error')).toHaveCount(0);
  await expect(page.getByTestId('message-assistant').last()).toContainText(`Abbruch-Test ${tag}`);
});

test('a long Hermes turn shows its tool steps live and the stop button cancels it, keeping the partial reply', async ({ page }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  await control('/agent/mode', { mode: 'hermes', hold: true });
  await page.goto('/chat?neu');
  await send(page, `Hermes-Test ${tag}`);

  // Hermes' own tool step shows up live; keepalives keep the turn running.
  await expect(page.getByTestId('live-tool-trace')).toContainText('terminal: ls -la');
  await expect(page.getByTestId('message-assistant-streaming')).toContainText('Antwort vom Test-Agenten.');
  const stop = page.getByRole('button', { name: 'Antwort abbrechen' });
  await expect(page.getByRole('button', { name: 'Senden' })).toHaveCount(0);
  await stop.click();

  const err = page.getByTestId('message-error');
  await expect(err).toHaveText(/Abgebrochen\./);
  await expect(page.getByTestId('message-assistant-streaming')).toHaveCount(0);
  const partial = page.getByTestId('message-assistant').last();
  await expect(partial).toContainText('Antwort vom Test-Agenten.');
  await expect(partial.getByTestId('message-incomplete')).toHaveText('(unvollständig)');
  await expect(page.getByRole('button', { name: 'Senden' })).toBeVisible();

  // Retrying lets the turn finish; the reply keeps Hermes' step in its trace.
  await control('/agent/mode', { mode: 'hermes', hold: false });
  await err.getByRole('button', { name: 'Erneut versuchen' }).click();
  await expect(page.getByTestId('message-error')).toHaveCount(0);
  const reply = page.getByTestId('message-assistant').last();
  await expect(reply).toContainText(`Hermes-Test ${tag}`);
  await expect(reply.getByTestId('message-incomplete')).toHaveCount(0);
  await reply.getByTestId('tool-trace').locator('summary').click();
  await expect(reply.getByTestId('tool-trace')).toContainText('terminal: ls -la');

  // The persisted state survives a reload.
  await page.reload();
  await expect(page.getByTestId('message-incomplete')).toHaveCount(1);
});

test('Hermes asks for approval: the card stays in view above the composer, survives a reload and the answer reaches Hermes', async ({ page }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  await page.goto('/chat?neu');
  await send(page, `Freigabe testen ${tag}`);

  const gate = page.getByTestId('approval');
  await expect(gate).toBeVisible();
  await expect(gate.getByRole('heading', { name: 'Der Agent möchte einen Befehl ausführen' })).toBeVisible();
  await expect(gate).toContainText('delete in root path');
  await expect(gate.getByTestId('approval-command')).toHaveText('rm -rf /tmp/lifehub-probe');
  await expect(gate.getByRole('button', { name: 'Einmal erlauben' })).toBeVisible();
  await expect(gate.getByRole('button', { name: 'Für diese Sitzung erlauben' })).toBeVisible();
  // «Immer» is never offered from Life Hub.
  await expect(gate.getByRole('button', { name: /Immer/ })).toHaveCount(0);
  await expect(gate).toBeInViewport();

  // A reload brings the open approval back from the live snapshot.
  await page.reload();
  await expect(gate).toBeVisible();
  await gate.getByRole('button', { name: 'Ablehnen' }).click();
  await expect(gate).toHaveCount(0);

  const reply = page.getByTestId('message-assistant').last();
  await expect(reply).toContainText('Die Freigabe wurde verweigert.');
  await reply.getByTestId('tool-trace').locator('summary').click();
  await expect(reply.getByTestId('tool-trace')).toContainText('Freigabe abgelehnt: delete in root path');

  // Allowing once lets the command run.
  await send(page, `Freigabe testen nochmals ${tag}`);
  await gate.getByRole('button', { name: 'Einmal erlauben' }).click();
  await expect(page.getByTestId('message-assistant').last()).toContainText('Befehl ausgeführt (once).');
});

test('an external agent starts a chat over MCP: marked «Vom Agenten» and «Neu», counted on the Chat button, answered normally', async ({
  page,
}, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const mcp = new Client({ name: 'e2e-scheduled-job', version: '1.0.0' });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORTS.mcp}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${SECRETS.mcpPostToken}` } },
    }),
  );
  const posted = await mcp.callTool({
    name: 'post_to_chat',
    arguments: {
      title: `Morgen-Briefing ${tag}`,
      text: 'Guten Morgen! **3 Aufgaben** sind seit 2 Wochen überfällig – aufräumen?\n\n<img src=x onerror="window.__pwned=1">',
    },
  });
  await mcp.close();
  expect(posted.isError).toBeFalsy();

  await page.goto('/');
  const dockBadge = page.getByTestId('chat-unread');
  await expect(dockBadge).toHaveText('1');
  await nav(page, 'Chat');
  const row = page.getByRole('link', { name: new RegExp(`Morgen-Briefing ${tag}`) });
  await expect(row).toContainText('Neu, Vom Agenten, gerade eben');

  // Opening the chat acknowledges it: «Neu» and the count on the Chat button disappear.
  await row.click();
  const briefing = page.getByTestId('message-assistant').first();
  await expect(briefing.locator('strong')).toHaveText('3 Aufgaben');
  await expect(briefing.locator('img')).toHaveCount(0);
  await expect(dockBadge).toBeHidden();
  await send(page, 'Ja, zeig sie mir');
  await expect(page.getByTestId('message-assistant').last()).toContainText('Antwort vom Test-Agenten');
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();

  // The agent saw its own message in the history.
  const turn = (await turns()).at(-1)!;
  expect(turn.messages.map((message) => message.role)).toEqual(['system', 'user', 'assistant', 'user']);
  expect(turn.messages[2]!.content).toContain('3 Aufgaben');

  await toChatList(page);
  await expect(dockBadge).toBeHidden();
  await expect(page.getByRole('link', { name: new RegExp(`Morgen-Briefing ${tag}`) })).not.toContainText('Neu');
  await expect(page.getByRole('link', { name: new RegExp(`Morgen-Briefing ${tag}`) })).toContainText('Vom Agenten');
});

/** A JPEG wider than 2048 px with an EXIF block that carries a fake GPS marker. */
async function photoWithGps(page: Page, marker: string): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 1000;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#56652a';
    context.fillRect(0, 0, 3000, 1000);
    return canvas.toDataURL('image/jpeg', 0.6).split(',')[1]!;
  });
  const jpeg = Buffer.from(base64, 'base64');
  const payload = Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from(marker)]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(payload.length + 2);
  // APP1 segment right after the start-of-image marker.
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), length, payload, jpeg.subarray(2)]);
}

const PDF = Buffer.from(PROBE_PDF_BASE64, 'base64');

test('attaches a photo and a PDF: downscaled without metadata, previewed, sent to the agent as parts and kept in the chat', async ({
  page,
  request,
}, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const marker = `GPS-SECRET-${tag}`;
  await page.goto('/chat?neu');
  const picker = page.getByTestId('file-input');
  const photo = await photoWithGps(page, marker);
  await picker.setInputFiles([
    { name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: photo },
    { name: 'brief.pdf', mimeType: 'application/pdf', buffer: PDF },
  ]);
  const tiles = page.getByTestId('draft-attachment');
  await expect(tiles).toHaveCount(2);
  await expect(tiles.nth(0).getByRole('img', { name: 'IMG_0001.jpg' })).toBeVisible();
  await expect(tiles.nth(1)).toContainText('brief.pdf');

  // Unsupported types are refused with a German message; a third file can be removed again.
  await picker.setInputFiles({ name: 'vertrag.docx', mimeType: 'application/msword', buffer: Buffer.from('PK') });
  await expect(page.getByRole('alert')).toContainText('Dateityp nicht unterstützt');
  await picker.setInputFiles({ name: 'notiz.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notiz') });
  await expect(tiles).toHaveCount(3);
  await page.getByRole('button', { name: 'Anhang «notiz.md» entfernen' }).click();
  await expect(tiles).toHaveCount(2);

  await send(page, 'Was steht da?');
  const sent = page.getByTestId('message-attachments').last();
  await expect(sent.getByRole('img', { name: 'IMG_0001.jpg' })).toBeVisible();
  await expect(sent.getByRole('link', { name: /brief\.pdf/ })).toBeVisible();
  await expect(page.getByTestId('draft-attachment')).toHaveCount(0);
  await expect(page.getByTestId('message-assistant').last()).toContainText('«Was steht da? [Bild] [PDF brief.pdf]»');

  const last = (await turns()).at(-1)!.messages.at(-1)!.content as unknown as { type: string; text?: string }[];
  expect(last.map((part) => part.type)).toEqual(['text', 'image_url', 'text']);
  expect(last[2]!.text).toContain(PROBE_SENTENCE);

  // The stored picture is at most 2048 px wide and has lost its metadata.
  const image = sent.getByRole('img', { name: 'IMG_0001.jpg' });
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2048);
  const bytes = await (await request.get((await image.getAttribute('src'))!)).body();
  expect(bytes.includes(Buffer.from(marker))).toBe(false);

  // Still there after a reload.
  await page.reload();
  await expect(page.getByTestId('message-attachments').last().getByRole('img', { name: 'IMG_0001.jpg' })).toBeVisible();
});

test('the agent draws charts: placeholder while streaming, tooltip, legend, values, missing source, invalid blocks, theme and lazy loading', async ({
  page,
}, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  const cspErrors: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) cspErrors.push(message.text());
  });
  const chartChunks: string[] = [];
  page.on('request', (request) => {
    if (/\/assets\/render-[^/]+\.js$/.test(request.url())) chartChunks.push(request.url());
  });

  // A reply without charts does not load Chart.js.
  await page.goto('/chat?neu');
  await send(page, `Ohne Grafik ${tag}`);
  await expect(page.getByTestId('message-assistant').last()).toContainText('Antwort vom Test-Agenten');
  expect(chartChunks).toEqual([]);

  // While the chart block streams, only the placeholder shows, never the raw JSON.
  await control('/agent/mode', { mode: 'sse', hold: true });
  await send(page, `Grafik zeigen ${tag}`);
  const streaming = page.getByTestId('message-assistant-streaming');
  await expect(streaming.locator('.chart-block[data-chart-state="streaming"]')).toHaveText('Grafik wird erstellt …');
  await expect(streaming).not.toContainText('Strompreis');
  await control('/agent/release');

  const reply = page.getByTestId('message-assistant').filter({ hasText: 'Ende der Grafiken.' });
  await expect(reply.locator('.chart-block[data-chart-state="ready"]')).toHaveCount(4);
  await expect(reply.locator('canvas')).toHaveCount(3);
  await expect(reply.locator('.chart-src').first()).toBeHidden();
  expect(chartChunks.length).toBeGreaterThan(0);

  // Key figures.
  await expect(reply.locator('.chart-tile')).toHaveCount(2);
  await expect(reply.locator('.chart-tile').first()).toContainText('27.7 Rp./kWh');

  // Line chart: tooltip with Swiss numbers and unit, linked source, value table.
  const line = reply.locator('figure.chart-line');
  await expect(line.locator('.chart-title')).toContainText('Strompreis Beispiel');
  const canvas = line.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  // Inside the plot area, near the last point (the axis labels pad the edges).
  await page.mouse.move(box.x + box.width - 30, box.y + box.height / 2);
  await expect(line.locator('.chart-tip')).toBeVisible();
  // One of the last two years, depending on the width: year, then the value with its unit.
  await expect(line.locator('.chart-tip')).toHaveText(/^(2025|2026)(29|27\.7) Rp\.\/kWh$/);
  await expect(line.locator('.chart-source a')).toHaveAttribute('href', 'https://example.com/strompreise');
  await line.getByRole('button', { name: 'Werte anzeigen' }).click();
  await expect(line.locator('.chart-table tbody tr')).toHaveCount(10);
  await expect(line.locator('.chart-table')).toContainText('32.1');

  // Stacked bars: legend toggles a series; no source gives a visible note.
  const bar = reply.locator('figure.chart-bar');
  await expect(bar.locator('.chart-source')).toHaveText('Keine Quelle angegeben');
  const netz = bar.getByRole('button', { name: 'Netz' });
  await expect(netz).toHaveAttribute('aria-pressed', 'true');
  await netz.click();
  await expect(netz).toHaveAttribute('aria-pressed', 'false');

  // Doughnut: one legend entry per segment, source as plain text.
  const ring = reply.locator('figure.chart-doughnut');
  await expect(ring.locator('.chart-legend-item')).toHaveCount(4);
  await expect(ring.locator('.chart-source')).toHaveText('Quelle: Beispielquelle');

  // Markdown table: wrapped for scrolling, aligned without inline styles.
  await expect(reply.locator('.table-wrap > table th.align-right')).toHaveText('Preis');

  // «Darstellung» pins data-theme on <html> (lib/theme.svelte.ts); live charts recolour without reload.
  const pixels = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
  const before = await pixels();
  const dark = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme === 'dark');
  await page.evaluate((toDark) => (document.documentElement.dataset.theme = toDark ? 'dark' : 'light'), !dark);
  await expect.poll(pixels).not.toBe(before);

  // Invalid blocks show their text with a note instead of a chart.
  await control('/agent/mode', { mode: 'sse', hold: false });
  await send(page, `Kaputte Grafik ${tag}`);
  const broken = page.getByTestId('message-assistant').filter({ hasText: 'Kaputte Grafik.' });
  await expect(broken.locator('.chart-error')).toHaveCount(2);
  await expect(broken.locator('.chart-error').first()).toHaveText('Grafik konnte nicht angezeigt werden.');
  await expect(broken.locator('.chart-src').first()).toBeVisible();

  // Charts are part of the stored message and come back after a reload.
  await page.reload();
  await expect(page.getByTestId('message-assistant').filter({ hasText: 'Ende der Grafiken.' }).locator('.chart-block[data-chart-state="ready"]')).toHaveCount(4);
  expect(cspErrors).toEqual([]);
});

test('edits a sent message in the composer: later messages go, the draft survives, the agent answers again', async ({ page }, info) => {
  const tag = `${info.project.name}-${Date.now()}`;
  await page.goto('/chat?neu');
  await send(page, `Erste Frage ${tag}`);
  await expect(page.getByTestId('message-assistant')).toHaveCount(1);
  await send(page, `Zweite Frage ${tag}`);
  await expect(page.getByTestId('message-assistant')).toHaveCount(2);

  const composer = page.getByLabel('Nachricht', { exact: true });
  await composer.fill('Angefangener Text');
  await page.getByRole('button', { name: 'Nachricht bearbeiten' }).first().click();
  await expect(composer).toHaveValue(`Erste Frage ${tag}`);
  await expect(composer).toBeFocused();
  await expect(page.getByTestId('edit-bar')).toContainText('die 3 Nachrichten danach gelöscht');
  await page.getByRole('button', { name: 'Bearbeiten abbrechen' }).click();
  await expect(composer).toHaveValue('Angefangener Text');
  await expect(page.getByTestId('message-user')).toHaveCount(2);

  await page.getByRole('button', { name: 'Nachricht bearbeiten' }).first().click();
  await composer.fill(`Bessere Frage ${tag}`);
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByTestId('message-assistant')).toHaveCount(1);
  await expect(page.getByTestId('message-assistant')).toContainText(`«Bessere Frage ${tag}»`);
  await expect(page.getByTestId('message-user')).toHaveText([`Bessere Frage ${tag}`]);
  await expect(composer).toHaveValue('Angefangener Text');
  await page.reload();
  await expect(page.getByTestId('message-user')).toHaveText([`Bessere Frage ${tag}`]);
});

test.describe('text typed while the confirmation of a sent message is still on its way', () => {
  const storedDrafts = (page: Page) => page.evaluate(() => localStorage.getItem('life-hub.chat-drafts') ?? '');

  /** The server takes the next message at once, but its answer to the browser waits for the returned function. */
  async function holdConfirmation(page: Page, fail = false): Promise<() => Promise<void>> {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    await page.route(
      /\/chat\/threads\/\d+\/messages$/,
      async (route) => {
        const response = fail ? undefined : await route.fetch();
        await gate;
        await (response ? route.fulfill({ response }) : route.abort());
      },
      { times: 1 },
    );
    return async () => {
      // The list is loaded again once the confirmation has been handled.
      const handled = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().endsWith('/chat/threads'));
      open();
      await handled;
    };
  }

  /** A chat with one finished turn. */
  async function startChat(page: Page, text: string): Promise<string> {
    await page.goto('/chat?neu');
    await send(page, text);
    await expect(page.getByTestId('message-assistant')).toHaveCount(1);
    return page.url();
  }

  test('stays in the same chat after a reload; without new text the sent one is gone', async ({ page }) => {
    await startChat(page, 'Erste Frage');
    const composer = page.getByLabel('Nachricht', { exact: true });

    let confirm = await holdConfirmation(page);
    await composer.pressSequentially('Zweite Frage');
    expect(await storedDrafts(page)).toContain('"Zweite Frage"'); // to the last letter
    await page.getByRole('button', { name: 'Senden' }).click();
    await expect(composer).toHaveValue('');
    expect(await storedDrafts(page)).toContain('"Zweite Frage"');
    await confirm();
    expect(await storedDrafts(page)).toBe('');
    await expect(page.getByTestId('message-assistant')).toHaveCount(2);

    confirm = await holdConfirmation(page);
    await send(page, 'Dritte Frage');
    await expect(composer).toHaveValue('');
    await composer.pressSequentially('Schon weiter getippt');
    await confirm();
    await expect(composer).toHaveValue('Schon weiter getippt');
    await page.reload();
    await expect(page.getByTestId('message-assistant')).toHaveCount(3);
    await expect(composer).toHaveValue('Schon weiter getippt');
  });

  test('keeps a newly typed draft even when it repeats the sent text', async ({ page }) => {
    await startChat(page, 'Erste Frage');
    const composer = page.getByLabel('Nachricht', { exact: true });
    const confirm = await holdConfirmation(page);
    await send(page, 'Noch einmal');
    await expect(composer).toHaveValue('');
    await composer.pressSequentially('Noch einmal');
    await confirm();
    await page.reload();
    await expect(composer).toHaveValue('Noch einmal');
  });

  test('stays when the view or the chat was changed meanwhile', async ({ page }) => {
    const other = await startChat(page, 'Anderer Chat');
    const chat = await startChat(page, 'Dieser Chat');
    const composer = page.getByLabel('Nachricht', { exact: true });
    const openChat = async (url: string) => {
      await toChatList(page);
      await page.locator(`a[href$="thread=${new URL(url).searchParams.get('thread')}"]`).first().click();
      await expect(page).toHaveURL(url);
    };

    // Left for another chat: the sent text goes, what was typed there stays.
    let confirm = await holdConfirmation(page);
    await send(page, 'Gesendet und gewechselt');
    await openChat(other);
    await composer.fill('Entwurf im anderen Chat');
    await confirm();
    const stored = await storedDrafts(page);
    expect(stored).toContain('Entwurf im anderen Chat');
    expect(stored).not.toContain('Gesendet und gewechselt');

    // Left for another chat and back again, with new text in the first one.
    await openChat(chat);
    await expect(page.getByTestId('message-assistant')).toHaveCount(2);
    confirm = await holdConfirmation(page);
    await send(page, 'Gesendet und zurück');
    await openChat(other);
    await openChat(chat);
    await composer.fill('Neu nach der Rückkehr');
    await confirm();
    await page.reload();
    await expect(composer).toHaveValue('Neu nach der Rückkehr');
    await page.goto(other);
    await expect(composer).toHaveValue('Entwurf im anderen Chat');
  });

  test('stays when sending fails; without new text the sent one comes back', async ({ page }) => {
    await startChat(page, 'Erste Frage');
    const composer = page.getByLabel('Nachricht', { exact: true });

    let confirm = await holdConfirmation(page, true);
    await send(page, 'Kommt nicht an');
    await expect(composer).toHaveValue('');
    await confirm();
    await expect(composer).toHaveValue('Kommt nicht an');
    await page.reload();
    await expect(composer).toHaveValue('Kommt nicht an');

    confirm = await holdConfirmation(page, true);
    await page.getByRole('button', { name: 'Senden' }).click();
    await expect(composer).toHaveValue('');
    await composer.pressSequentially('Neuer Text');
    await confirm();
    await expect(composer).toHaveValue('Neuer Text');
    await page.reload();
    await expect(composer).toHaveValue('Neuer Text');
  });
});

test('copies a whole reply and a single code block', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/chat?neu');
  await send(page, 'Code zeigen');
  await expect(page.getByTestId('message-assistant')).toBeVisible();
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.getByRole('button', { name: 'Code kopieren' }).click();
  expect(await clipboard()).toBe('ls -la\necho "<fertig>"');
  await page.getByRole('button', { name: 'Antwort kopieren' }).click();
  expect(await clipboard()).toContain('**Code vom Test-Agenten.**');

  // Android WebViews may refuse the clipboard API; the fallback still copies.
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.getByRole('button', { name: 'Code kopieren' }).click();
  await expect.poll(clipboard).toBe('ls -la\necho "<fertig>"');
});

test('searches all chats and opens the found message', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now()}`;
  await page.goto('/chat?neu');
  await send(page, `Überfällige Rechnung ${tag}`);
  await expect(page.getByTestId('message-assistant')).toHaveCount(1);
  await send(page, 'Lange Antwort bitte');
  await expect(page.getByTestId('message-assistant')).toHaveCount(2);
  await toChatList(page);

  const field = page.getByRole('searchbox', { name: 'Chats durchsuchen' });
  await field.fill(`überfällige rechnung ${tag}`);
  const results = page.getByTestId('chat-search');
  await expect(results.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText('1 Chat', { exact: true })).toBeVisible();
  await results.getByRole('link', { name: /^Du:/ }).click();
  await expect(page).toHaveURL(/nachricht=\d+/);
  await expect(page.getByTestId('message-user').first()).toBeInViewport();

  await toChatList(page);
  await expect(field).toHaveValue(`überfällige rechnung ${tag}`);
  await field.fill('gibtesnicht-xyz');
  await expect(page.getByText('Nichts gefunden zu «gibtesnicht-xyz».')).toBeVisible();
  await page.getByRole('button', { name: 'Suche leeren' }).click();
  await expect(page.getByRole('heading', { name: 'Aktiv' })).toBeVisible();
});
