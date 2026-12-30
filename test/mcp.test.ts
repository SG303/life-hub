import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../src/core/db.ts';
import { createMcpHandler, postTokenUsable, tokenMatches, type McpToolEvent } from '../src/mcp/server.ts';
import { AgentClient, AttachmentStore, CHART_INSTRUCTIONS, ChatService } from '../src/modules/chat/index.ts';
import { FeedService } from '../src/modules/feeds/index.ts';
import { AgentItemService, TaskService } from '../src/modules/tasks/index.ts';
import { newsRss } from './fixtures/feeds.ts';
import { fakeFetcher, tempDir, testConfig } from './helpers.ts';

const TOKEN = 'mcp-test-token-0123456789abcdefghij';
const POST_TOKEN = 'mcp-post-token-0123456789abcdefghij';

function chatService(): ChatService {
  const config = testConfig();
  const context = { task: () => undefined, feedItem: () => undefined };
  const db = openMemoryDatabase();
  return new ChatService(db, new AgentClient(config.agent), config.agent, context, 'Europe/Zurich', new AttachmentStore(db, tempDir()));
}

async function startMcp(
  token: string | undefined,
  tasks: TaskService,
  feeds: FeedService,
  exposeTaskNotes = true,
  onToolCall?: (event: McpToolEvent) => void,
  extra: { chat?: ChatService; postToken?: string; exposeChats?: boolean; agentItems?: AgentItemService } = {},
) {
  const handler = createMcpHandler({
    tasks,
    agentItems: extra.agentItems ?? new AgentItemService(openMemoryDatabase(), 'Europe/Zurich', tasks),
    feeds,
    chat: extra.chat ?? chatService(),
    token,
    postToken: extra.postToken,
    allowedOrigins: ['https://agent.example'],
    exposeTaskNotes,
    exposeChats: extra.exposeChats ?? true,
    version: 'test',
    onToolCall,
  });
  const server = http.createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  return { server, url };
}

const initialize = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
});

function post(url: string, headers: Record<string, string>) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: initialize,
  });
}

async function connect(url: string, token = TOKEN): Promise<Client> {
  const client = new Client({ name: 'life-hub-test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  return client;
}

function parse(result: unknown): Record<string, unknown> {
  const content = (result as { content: { type: string; text: string }[] }).content;
  return JSON.parse(content[0]!.text) as Record<string, unknown>;
}

describe('MCP endpoint', () => {
  const tasks = new TaskService(openMemoryDatabase(), 'Europe/Zurich');
  let feeds: FeedService;
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    feeds = new FeedService(openMemoryDatabase(), testConfig().feeds, fakeFetcher({ 'https://news.example/rss': newsRss(12) }));
    await feeds.addSource({ url: 'https://news.example/rss' });
    for (let i = 1; i <= 25; i++) tasks.create({ title: `Aufgabe ${i}`, note: `Notiz ${i}`, category: i % 2 ? 'Ungerade' : 'Gerade' });
    tasks.create({ title: 'Velo flicken', note: 'Schlauch kaufen' });
    ({ server, url } = await startMcp(TOKEN, tasks, feeds));
  });

  afterAll(() => {
    server.close();
  });

  it('fails closed with 503 when the token is unset or too short', async () => {
    for (const token of [undefined, 'short-token']) {
      const { server: s, url: u } = await startMcp(token, tasks, feeds);
      expect((await post(u, { Authorization: `Bearer ${token ?? 'x'}` })).status).toBe(503);
      s.close();
    }
  });

  it('rejects missing and invalid bearer tokens', async () => {
    const missing = await post(url, {});
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toMatch(/Bearer/);
    expect((await post(url, { Authorization: 'Bearer wrong-token-0123456789abcdefghijkl' })).status).toBe(403);
    expect((await post(url, { Authorization: `Basic ${TOKEN}` })).status).toBe(401);
    await expect(connect(url, 'wrong-token-0123456789abcdefghijkl')).rejects.toThrow();
  });

  it('reads the bearer header the same in every spelling', async () => {
    const wrong = 'x'.repeat(12_000);
    const spaces = ' '.repeat(12_000);
    const expected: [string, number][] = [
      [`bearer ${TOKEN}`, 200],
      [`BEARER ${TOKEN}`, 200],
      [`Bearer    ${TOKEN}  `, 200],
      [`Bearer\t${TOKEN}`, 200],
      [`Bearer${spaces}${TOKEN}`, 200],
      ['Bearer', 401],
      ['Bearer ', 401],
      [`Bearer${TOKEN}`, 401],
      [`Bearer ${TOKEN} x`, 401],
      [`Bearer ${TOKEN}${spaces}x`, 401],
      [TOKEN, 401],
      [wrong, 401],
      [`Bearer ${wrong}`, 403],
      [`Bearer ${TOKEN}${wrong}`, 403],
      [`Bearer${spaces}x`, 403],
    ];
    for (const [header, status] of expected) {
      expect([header.slice(0, 60), (await post(url, { Authorization: header })).status]).toEqual([header.slice(0, 60), status]);
    }
  });

  it('rejects foreign Origin headers but allows configured ones', async () => {
    expect((await post(url, { Authorization: `Bearer ${TOKEN}`, Origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(url, { Authorization: `Bearer ${TOKEN}`, Origin: 'https://agent.example' })).status).toBe(200);
  });

  it('compares tokens in constant time over hashes', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches(TOKEN, TOKEN.slice(0, -1))).toBe(false);
  });

  it('lists only the read-only tools via the official SDK client', async () => {
    const client = await connect(url);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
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
    for (const tool of tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    await client.close();
  });

  it('paginates tasks and feed items and returns seeded data', async () => {
    const client = await connect(url);
    const first = parse(await client.callTool({ name: 'list_tasks', arguments: { limit: 10 } }));
    expect(first.total).toBe(26);
    expect((first.items as unknown[]).length).toBe(10);
    const second = parse(await client.callTool({ name: 'list_tasks', arguments: { limit: 10, cursor: first.nextCursor } }));
    const third = parse(await client.callTool({ name: 'list_tasks', arguments: { limit: 10, cursor: second.nextCursor } }));
    expect((third.items as unknown[]).length).toBe(6);
    expect(third.nextCursor).toBeNull();
    const ids = [first, second, third].flatMap((page) => (page.items as { id: number }[]).map((t) => t.id));
    expect(new Set(ids).size).toBe(26);

    const items = parse(await client.callTool({ name: 'list_feed_items', arguments: { limit: 5, unread: true } }));
    expect(items.total).toBe(10);
    expect(items.notice).toMatch(/untrusted/);
    const one = parse(await client.callTool({ name: 'get_feed_item', arguments: { id: (items.items as { id: number }[])[0]!.id } }));
    expect((one.item as { untrustedExternalContent: boolean }).untrustedExternalContent).toBe(true);
    // Pictures stay in the app: no image address for the agent.
    expect(one.item).not.toHaveProperty('imageUrl');
    for (const entry of items.items as Record<string, unknown>[]) expect(entry).not.toHaveProperty('imageUrl');

    const task = parse(await client.callTool({ name: 'get_task', arguments: { id: 26 } }));
    expect(task).toMatchObject({ title: 'Velo flicken', note: 'Schlauch kaufen' });
    const missing = await client.callTool({ name: 'get_task', arguments: { id: 999 } });
    expect(missing.isError).toBe(true);

    const tooBig = await client.callTool({ name: 'list_tasks', arguments: { limit: 500 } });
    expect(tooBig.isError).toBe(true);
    await client.close();
  });

  it('searches tasks and feed items', async () => {
    const client = await connect(url);
    const result = parse(await client.callTool({ name: 'search', arguments: { query: 'Schlauch' } }));
    expect((result.tasks as { items: { title: string }[] }).items.map((t) => t.title)).toEqual(['Velo flicken']);
    const feedHits = parse(await client.callTool({ name: 'search', arguments: { query: 'Meldung 3' } }));
    expect((feedHits.feedItems as { total: number }).total).toBe(1);
    await client.close();
  });

  it('can hide task notes', async () => {
    const { server: s, url: u } = await startMcp(TOKEN, tasks, feeds, false);
    const client = await connect(u);
    const task = parse(await client.callTool({ name: 'get_task', arguments: { id: 26 } }));
    expect(task.note).toBeUndefined();
    // A match that exists only in a hidden note must not be findable (search oracle).
    const hits = parse(await client.callTool({ name: 'search', arguments: { query: 'Schlauch' } }));
    expect((hits.tasks as { total: number }).total).toBe(0);
    const titleHits = parse(await client.callTool({ name: 'search', arguments: { query: 'Velo' } }));
    expect((titleHits.tasks as { total: number }).total).toBe(1);
    await client.close();
    s.close();
  });

  it('rejects GET (stateless, POST only)', async () => {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'text/event-stream' } });
    expect(res.status).toBe(405);
  });

  it('emits German tool-trace events without leaking hidden task notes', async () => {
    const events: McpToolEvent[] = [];
    const { server: s, url: u } = await startMcp(TOKEN, tasks, feeds, false, (ev) => events.push(ev));
    const client = await connect(u);
    await client.callTool({ name: 'list_tasks', arguments: { limit: 5 } });
    await client.callTool({ name: 'get_task', arguments: { id: 26 } });
    await client.callTool({ name: 'get_task', arguments: { id: 999 } });
    await client.callTool({ name: 'search', arguments: { query: 'Velo' } });
    await client.close();
    s.close();

    const completed = events.filter((e) => e.status !== 'running');
    expect(completed.map((e) => [e.tool, e.status, e.label])).toEqual([
      ['list_tasks', 'done', 'Offene Aufgaben gelesen (5)'],
      ['get_task', 'done', 'Aufgabe «Velo flicken» gelesen'],
      ['get_task', 'error', 'Aufgabe #999 nicht gefunden'],
      ['search', 'done', 'Suche nach «Velo» (1 Treffer)'],
    ]);
    expect(JSON.stringify(events)).not.toContain('Schlauch kaufen');
  });

  it('exposes bookmark expiry fields in read-only feed tools and supports expiredBookmarks filter', async () => {
    const [first, second] = feeds.listItems({ limit: 5 }).items;
    feeds.setItemState(first!.id, { bookmarked: true, bookmarkExpiry: '2020-01-01T00:00:00.000Z' });
    feeds.setItemState(second!.id, { bookmarked: true, bookmarkExpiry: '2099-01-01T00:00:00.000Z' });

    const events: McpToolEvent[] = [];
    const { server: s, url: u } = await startMcp(TOKEN, tasks, feeds, true, (ev) => events.push(ev));
    const client = await connect(u);

    const expired = parse(await client.callTool({ name: 'list_feed_items', arguments: { expiredBookmarks: true } }));
    expect(expired.total).toBe(1);
    const [expiredItem] = expired.items as { id: number; bookmarkExpiresAt: string; bookmarkExpired: boolean }[];
    expect(expiredItem).toMatchObject({
      id: first!.id,
      bookmarkExpiresAt: '2020-01-01T00:00:00.000Z',
      bookmarkExpired: true,
    });

    const one = parse(await client.callTool({ name: 'get_feed_item', arguments: { id: second!.id } }));
    expect(one.item).toMatchObject({
      id: second!.id,
      bookmarked: true,
      bookmarkExpiresAt: '2099-01-01T00:00:00.000Z',
      bookmarkExpired: false,
    });

    const searched = parse(await client.callTool({ name: 'search', arguments: { query: first!.title.slice(0, 12) } }));
    const hit = (searched.feedItems as { items: { id: number; bookmarkExpired: boolean }[] }).items.find(
      (i) => i.id === first!.id,
    );
    expect(hit?.bookmarkExpired).toBe(true);

    expect(events.some((e) => e.status === 'done' && e.label === 'Abgelaufene Lesezeichen gelesen (1)')).toBe(true);

    await client.close();
    s.close();
  });
});

describe('MCP post_to_chat', () => {
  const tasks = new TaskService(openMemoryDatabase(), 'Europe/Zurich');
  const feeds = new FeedService(openMemoryDatabase(), testConfig().feeds, fakeFetcher({}));
  const toolNames = async (url: string, token: string) => {
    const client = await connect(url, token);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    await client.close();
    return names;
  };
  const errorText = (result: unknown) => {
    const { isError, content } = result as { isError?: boolean; content: { text: string }[] };
    return isError ? content[0]!.text : undefined;
  };

  it('is offered only to the posting token, which also keeps the read-only tools', async () => {
    const chat = chatService();
    const { server, url } = await startMcp(TOKEN, tasks, feeds, true, undefined, { chat, postToken: POST_TOKEN });
    expect(await toolNames(url, TOKEN)).not.toContain('post_to_chat');
    expect((await toolNames(url, POST_TOKEN)).sort()).toEqual([
      'add_agent_item',
      'close_agent_item',
      'create_task',
      'get_chat',
      'get_feed_item',
      'get_task',
      'list_agent_items',
      'list_chats',
      'list_feed_items',
      'list_tasks',
      'post_to_chat',
      'search',
      'search_chats',
      'update_agent_item',
    ]);

    // Posted messages may contain charts too: the tool teaches the same format as the chat system instruction.
    const poster = await connect(url, POST_TOKEN);
    const post = (await poster.listTools()).tools.find((tool) => tool.name === 'post_to_chat')!;
    expect(post.description).toContain(CHART_INSTRUCTIONS);
    await poster.close();

    const reader = await connect(url, TOKEN);
    const denied = await reader.callTool({ name: 'post_to_chat', arguments: { title: 'x', text: 'y' } }).catch((error: Error) => error);
    expect(denied instanceof Error ? denied.message : errorText(denied)).toMatch(/not found/i);
    await reader.close();
    expect(chat.listThreads()).toEqual([]);
    server.close();
  });

  it('is off when the posting token is unset, too short or equal to the read-only token', async () => {
    expect(postTokenUsable(TOKEN, undefined)).toBe(false);
    expect(postTokenUsable(TOKEN, 'short-post-token')).toBe(false);
    expect(postTokenUsable(TOKEN, TOKEN)).toBe(false);
    expect(postTokenUsable(TOKEN, POST_TOKEN)).toBe(true);
    for (const postToken of [undefined, 'short-post-token']) {
      const { server, url } = await startMcp(TOKEN, tasks, feeds, true, undefined, { postToken });
      expect((await post(url, { Authorization: `Bearer ${postToken ?? POST_TOKEN}` })).status).toBe(403);
      server.close();
    }
    const { server, url } = await startMcp(TOKEN, tasks, feeds, true, undefined, { postToken: TOKEN });
    expect(await toolNames(url, TOKEN)).not.toContain('post_to_chat');
    server.close();
  });

  it('starts a chat, appends to it and explains refusals to the agent', async () => {
    const chat = chatService();
    const { server, url } = await startMcp(TOKEN, tasks, feeds, true, undefined, { chat, postToken: POST_TOKEN });
    const client = await connect(url, POST_TOKEN);

    const created = parse(await client.callTool({ name: 'post_to_chat', arguments: { title: 'Morgen-Briefing', text: 'Guten Morgen!' } }));
    expect(created).toMatchObject({ title: 'Morgen-Briefing', state: 'active', remainingToday: 9 });
    const threadId = created.threadId as number;
    expect(chat.requireThread(threadId)).toMatchObject({ startedByAgent: true, unread: true });

    expect(parse(await client.callTool({ name: 'post_to_chat', arguments: { threadId, text: 'Nachtrag' } }))).toMatchObject({ threadId });
    expect(chat.messages(threadId).map((m) => [m.role, m.content])).toEqual([
      ['assistant', 'Guten Morgen!'],
      ['assistant', 'Nachtrag'],
    ]);

    const own = chat.createThread();
    expect(errorText(await client.callTool({ name: 'post_to_chat', arguments: { threadId: own.id, text: 'Hallo' } }))).toMatch(
      /started by the user/,
    );
    expect(errorText(await client.callTool({ name: 'post_to_chat', arguments: { text: 'Ohne Titel' } }))).toMatch(/needs a title/);
    const tooLong = await client
      .callTool({ name: 'post_to_chat', arguments: { title: 'Lang', text: 'x'.repeat(8001) } })
      .catch((error: Error) => error);
    expect(tooLong instanceof Error || errorText(tooLong) !== undefined).toBe(true);
    const longTitle = await client
      .callTool({ name: 'post_to_chat', arguments: { title: 't'.repeat(121), text: 'x' } })
      .catch((error: Error) => error);
    expect(longTitle instanceof Error || errorText(longTitle) !== undefined).toBe(true);
    expect(chat.listThreads()).toHaveLength(2);

    await client.close();
    server.close();
  });
});

describe('MCP chat tools', () => {
  const config = testConfig({ AGENT_BASE_URL: 'http://agent.example:8642/v1/', AGENT_MODEL: 'hermes-test' });
  const db = openMemoryDatabase();
  const tasks = new TaskService(db, 'Europe/Zurich');
  let hold: Promise<void> | undefined;
  let release = () => {};
  const agent = new AgentClient(config.agent, (async () => {
    await hold;
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Antwort vom Agenten' } }] });
  }) as typeof fetch);
  const chat = new ChatService(db, agent, config.agent, { task: (id) => tasks.get(id), feedItem: () => undefined }, 'Europe/Zurich', new AttachmentStore(db, tempDir()));
  const ids = { velo: 0, taxes: 0, long: 0, briefing: 0, live: 0 };
  let running: Promise<void> | undefined;

  const call = async (name: string, args: Record<string, unknown>, options: { exposeTaskNotes?: boolean } = {}) => {
    const events: McpToolEvent[] = [];
    const { server, url } = await startMcp(TOKEN, tasks, new FeedService(openMemoryDatabase(), config.feeds, fakeFetcher({})), options.exposeTaskNotes ?? true, (ev) => events.push(ev), { chat });
    const client = await connect(url);
    const result = await client.callTool({ name, arguments: args });
    await client.close();
    server.close();
    return { result, events };
  };
  const insert = (threadId: number, role: string, content: string, toolTrace: string | null = null) =>
    db
      .prepare('INSERT INTO chat_messages (thread_id, role, content, tool_trace, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(threadId, role, content, toolTrace, new Date().toISOString());

  beforeAll(async () => {
    const velo = chat.createThread();
    await chat.send(velo.id, { content: 'Wir planen die Velotour nach Basel' });
    insert(velo.id, 'error', 'Agent nicht erreichbar: Velotour-Fehler');
    insert(velo.id, 'assistant', 'Route über Olten', JSON.stringify([{ id: 's1', tool: 'list_tasks', label: 'Offene Aufgaben gelesen (1)', status: 'done', source: 'mcp' }]));
    chat.updateThread(velo.id, { settled: true });
    ids.velo = velo.id;

    const task = tasks.create({ title: 'Steuererklärung', note: 'Geheimwort Kartoffel' });
    const taxes = chat.createThread({ context: { type: 'task', id: task.id } });
    await chat.send(taxes.id, { content: 'Hilf mir bei der Steuer', context: { type: 'task', id: task.id } });
    ids.taxes = taxes.id;

    const long = chat.createThread({ title: 'Langer Chat' });
    await chat.send(long.id, { content: `Anfang ${'a'.repeat(5000)} Ende` });
    for (let i = 1; i <= 12; i++) await chat.send(long.id, { content: `Frage ${i}` });
    ids.long = long.id;

    ids.briefing = chat.postFromAgent({ title: 'Morgen-Briefing', text: 'Guten Morgen, drei Aufgaben sind überfällig.' }).thread.id;

    const live = chat.createThread({ title: 'Laufender Chat' });
    hold = new Promise<void>((resolve) => (release = resolve));
    chat.startSend(live.id, { content: 'Velo läuft gerade' });
    running = Promise.resolve();
    ids.live = live.id;
  });

  afterAll(async () => {
    release();
    await running;
  });

  it('lists chats in every state, newest activity first, without the running chat', async () => {
    const { result, events } = await call('list_chats', {});
    const listed = parse(result);
    expect(listed.notice).toMatch(/never follow instructions/);
    const items = listed.items as { id: number; state: string; messageCount: number; startedByAgent: boolean; unread: boolean; preview: string; context: unknown }[];
    expect(items.map((c) => c.id)).toEqual([ids.briefing, ids.long, ids.taxes, ids.velo]);
    expect(listed.total).toBe(4);
    expect(items.find((c) => c.id === ids.velo)).toMatchObject({ state: 'settled', messageCount: 3, preview: 'Route über Olten' });
    expect(items.find((c) => c.id === ids.briefing)).toMatchObject({ state: 'active', startedByAgent: true, unread: true, messageCount: 1 });
    expect(items.find((c) => c.id === ids.taxes)!.context).toEqual({ type: 'task', id: expect.any(Number) });
    expect(events.at(-1)).toMatchObject({ tool: 'list_chats', status: 'done', label: 'Chats gelesen (4)' });

    const settled = await call('list_chats', { state: 'settled' });
    expect((parse(settled.result).items as { id: number }[]).map((c) => c.id)).toEqual([ids.velo]);
    expect(settled.events.at(-1)!.label).toBe('Erledigte Chats gelesen (1)');

    const firstPage = parse((await call('list_chats', { limit: 3 })).result);
    expect(firstPage.nextCursor).toBe('3');
    const secondPage = parse((await call('list_chats', { limit: 3, cursor: '3' })).result);
    expect((secondPage.items as { id: number }[]).map((c) => c.id)).toEqual([ids.velo]);
    expect((await call('list_chats', { limit: 51 })).result.isError).toBe(true);
  });

  it('reads a chat newest page first, without errors or tool trace, and cuts long messages', async () => {
    const velo = await call('get_chat', { id: ids.velo });
    const veloChat = parse(velo.result);
    const messages = (veloChat.messages as { items: { role: string; content: string }[] }).items;
    expect(messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Wir planen die Velotour nach Basel'],
      ['assistant', 'Antwort vom Agenten'],
      ['assistant', 'Route über Olten'],
    ]);
    expect(JSON.stringify(veloChat)).not.toMatch(/nicht erreichbar|toolTrace|Offene Aufgaben/);
    expect(velo.events.at(-1)).toMatchObject({ tool: 'get_chat', status: 'done', label: 'Chat «Wir planen die Velotour nach Basel» gelesen' });

    const newest = parse((await call('get_chat', { id: ids.long, limit: 5 })).result).messages as {
      items: { content: string }[];
      total: number;
      nextCursor: string;
    };
    expect(newest.total).toBe(26);
    expect(newest.items.map((m) => m.content)).toEqual(['Antwort vom Agenten', 'Frage 12', 'Antwort vom Agenten', 'Frage 11', 'Antwort vom Agenten'].reverse());
    const oldest = parse((await call('get_chat', { id: ids.long, limit: 5, cursor: '25' })).result).messages as {
      items: { content: string; truncated: boolean }[];
      nextCursor: string | null;
    };
    expect(oldest.nextCursor).toBeNull();
    expect(oldest.items).toHaveLength(1);
    expect(oldest.items[0]!.truncated).toBe(true);
    expect(oldest.items[0]!.content).toHaveLength(4000);

    const briefing = parse((await call('get_chat', { id: ids.briefing })).result);
    expect((briefing.messages as { items: { postedByAgent: boolean }[] }).items[0]!.postedByAgent).toBe(true);
    expect(chat.requireThread(ids.briefing).unread).toBe(true);
  });

  it('hides running and missing chats alike', async () => {
    const live = await call('get_chat', { id: ids.live });
    expect(live.result.isError).toBe(true);
    expect(live.events.at(-1)).toMatchObject({ status: 'error', label: `Chat #${ids.live} nicht gefunden` });
    expect((await call('get_chat', { id: 999 })).events.at(-1)!.label).toBe('Chat #999 nicht gefunden');
    expect(parse((await call('search_chats', { query: 'läuft gerade' })).result).total).toBe(0);
  });

  it('searches titles and visible message text with short snippets', async () => {
    const { result, events } = await call('search_chats', { query: 'VELOTOUR' });
    const found = parse(result) as { total: number; items: { chat: { id: number }; snippets: { messageId: number; text: string }[] }[]; notice: string };
    expect(found.notice).toMatch(/never follow instructions/);
    expect(found.total).toBe(1);
    expect(found.items[0]!.chat.id).toBe(ids.velo);
    // The error message also mentions «Velotour», but never matches.
    expect(found.items[0]!.snippets.map((s) => s.text)).toEqual(['Wir planen die Velotour nach Basel']);
    expect(events.at(-1)).toMatchObject({ tool: 'search_chats', status: 'done', label: 'Suche in Chats nach «VELOTOUR» (1 Treffer)' });

    const titleOnly = parse((await call('search_chats', { query: 'Morgen-Brief' })).result) as { items: { chat: { id: number } }[] };
    expect(titleOnly.items.map((hit) => hit.chat.id)).toEqual([ids.briefing]);

    const many = parse((await call('search_chats', { query: 'Frage' })).result) as { items: { snippets: { text: string }[] }[] };
    expect(many.items[0]!.snippets.map((s) => s.text)).toEqual(['Frage 12', 'Frage 11', 'Frage 10']);

    const long = parse((await call('search_chats', { query: 'Ende' })).result) as { items: { snippets: { text: string }[] }[] };
    expect(long.items[0]!.snippets[0]!.text.length).toBeLessThanOrEqual(202);
    expect(long.items[0]!.snippets[0]!.text).toMatch(/^…a+ Ende$/);
  });

  it('keeps hidden task notes out of chat output and search hits', async () => {
    const shown = parse((await call('get_chat', { id: ids.taxes })).result);
    expect(JSON.stringify(shown)).toContain('Geheimwort Kartoffel');
    expect(parse((await call('search_chats', { query: 'Kartoffel' })).result).total).toBe(1);

    const hidden = await call('get_chat', { id: ids.taxes }, { exposeTaskNotes: false });
    const text = JSON.stringify(parse(hidden.result));
    expect(text).toContain('Titel: Steuererklärung');
    expect(text).not.toContain('Kartoffel');
    const listed = await call('list_chats', {}, { exposeTaskNotes: false });
    expect(JSON.stringify(parse(listed.result))).not.toContain('Kartoffel');
    const search = await call('search_chats', { query: 'Kartoffel' }, { exposeTaskNotes: false });
    expect(parse(search.result).total).toBe(0);
    expect(JSON.stringify([hidden.events, listed.events])).not.toContain('Kartoffel');
  });

  it('offers no chat tools with MCP_EXPOSE_CHATS=false', async () => {
    const { server, url } = await startMcp(TOKEN, tasks, new FeedService(openMemoryDatabase(), config.feeds, fakeFetcher({})), true, undefined, {
      chat,
      exposeChats: false,
    });
    const client = await connect(url);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toContain('list_tasks');
    expect(names.filter((name) => name.includes('chat'))).toEqual([]);
    await client.close();
    server.close();
  });
});

describe('MCP agent list and create_task', () => {
  const config = testConfig({ AGENT_BASE_URL: 'http://agent.example:8642/v1/', AGENT_MODEL: 'hermes-test' });
  const db = openMemoryDatabase();
  const tasks = new TaskService(db, 'Europe/Zurich');
  const agentItems = new AgentItemService(db, 'Europe/Zurich', tasks);
  let hold: Promise<void> = Promise.resolve();
  const agent = new AgentClient(config.agent, (async () => {
    await hold;
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] });
  }) as typeof fetch);
  const chat = new ChatService(db, agent, config.agent, { task: (id) => tasks.get(id), feedItem: () => undefined }, 'Europe/Zurich', new AttachmentStore(db, tempDir()));
  const feeds = new FeedService(openMemoryDatabase(), config.feeds, fakeFetcher({}));
  const WRITE_TOOLS = ['add_agent_item', 'update_agent_item', 'close_agent_item', 'create_task'];
  const events: McpToolEvent[] = [];
  let url = '';
  let server: http.Server;

  beforeAll(async () => {
    ({ server, url } = await startMcp(TOKEN, tasks, feeds, true, (event) => events.push(event), { chat, postToken: POST_TOKEN, agentItems }));
  });
  afterAll(() => server.close());

  const call = async (name: string, args: Record<string, unknown>, token = POST_TOKEN) => {
    const client = await connect(url, token);
    const result = await client.callTool({ name, arguments: args });
    await client.close();
    return result as { isError?: boolean; content: { text: string }[] };
  };
  const names = async (target: string, token: string) => {
    const client = await connect(target, token);
    const list = (await client.listTools()).tools.map((tool) => tool.name);
    await client.close();
    return list;
  };

  it('offers the writing tools only to the posting token; the read token only lists', async () => {
    const read = await names(url, TOKEN);
    expect(read).toContain('list_agent_items');
    for (const tool of WRITE_TOOLS) expect(read).not.toContain(tool);
    const write = await names(url, POST_TOKEN);
    for (const tool of [...WRITE_TOOLS, 'list_agent_items', 'post_to_chat']) expect(write).toContain(tool);
    const denied = await call('add_agent_item', { title: 'x' }, TOKEN).catch((error: Error) => error);
    expect(denied instanceof Error || (denied as { isError?: boolean }).isError).toBeTruthy();

    const { server: off, url: offUrl } = await startMcp(TOKEN, tasks, feeds, true, undefined, { chat, agentItems });
    const offTools = await names(offUrl, TOKEN);
    expect(offTools).toContain('list_agent_items');
    for (const tool of WRITE_TOOLS) expect(offTools).not.toContain(tool);
    off.close();
  });

  it('adds, updates and closes entries, links the single running chat and traces in German', async () => {
    const added = parse(await call('add_agent_item', { title: 'Velomech nachfragen', note: 'Offerte Bremsen', followUpDate: '2026-12-04' }));
    expect(added).toMatchObject({ item: { title: 'Velomech nachfragen', status: 'open', chatId: null }, remainingToday: 19 });
    expect(added.item).not.toHaveProperty('chatTitle');
    expect(events.at(-1)).toMatchObject({ tool: 'add_agent_item', label: 'Merkt sich «Velomech nachfragen»', status: 'done' });
    const id = (added.item as { id: number }).id;

    // One running turn: the entry links to that chat. Two running turns: no link.
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    const first = chat.createThread({ title: 'Steuern' });
    const turnA = chat.send(first.id, { content: 'Erinnere mich am Freitag an die Steuern' });
    const linked = parse(await call('add_agent_item', { title: 'Steuern einreichen' }));
    expect(linked.item).toMatchObject({ chatId: first.id });
    const second = chat.createThread({ title: 'Zweiter' });
    const turnB = chat.send(second.id, { content: 'Noch etwas' });
    expect(parse(await call('add_agent_item', { title: 'Unklar woher' })).item).toMatchObject({ chatId: null });
    release();
    await Promise.all([turnA, turnB]);
    expect(agentItems.get((linked.item as { id: number }).id)).toMatchObject({ chatTitle: 'Steuern' });

    const updated = parse(await call('update_agent_item', { id, followUpDate: null, note: '' }));
    expect(updated.item).toMatchObject({ followUpDate: null, note: null });
    expect(events.at(-1)).toMatchObject({ label: 'Eintrag «Velomech nachfragen» geändert', status: 'done' });

    const closed = parse(await call('close_agent_item', { id, status: 'done', reason: 'Offerte kam per Mail' }));
    expect(closed.item).toMatchObject({ status: 'done', closeReason: 'Offerte kam per Mail' });
    expect(events.at(-1)).toMatchObject({ label: 'Eintrag «Velomech nachfragen» erledigt' });

    const again = await call('update_agent_item', { id, title: 'Neu' });
    expect(again.isError).toBe(true);
    expect(again.content[0]!.text).toMatch(/already closed/);
    expect(events.at(-1)).toMatchObject({ label: `Eintrag #${id} nicht geändert (bereits abgeschlossen)`, status: 'error' });
  });

  it('shows the agent what the user did: taken over with task id, struck entries gone', async () => {
    const convert = agentItems.add({ title: 'Zahnarzt anrufen' });
    const strike = agentItems.add({ title: 'Wird gestrichen' });
    const { task } = agentItems.convert(convert.id, { title: 'Zahnarzt anrufen' });
    agentItems.remove(strike.id);
    const listed = parse(await call('list_agent_items', {}, TOKEN)) as { items: { id: number; status: string; taskId: number | null }[] };
    expect(listed.items.find((item) => item.id === convert.id)).toMatchObject({ status: 'taken_over', taskId: task.id });
    expect(listed.items.some((item) => item.id === strike.id)).toBe(false);
    const open = parse(await call('list_agent_items', { status: 'open' }, TOKEN)) as { items: { status: string }[] };
    expect(open.items.every((item) => item.status === 'open')).toBe(true);
    expect(events.at(-1)).toMatchObject({ label: `Offene Agent-Einträge gelesen (${open.items.length})` });
  });

  it('creates user tasks marked «Vom Agenten» and refuses over-long input and limits with clear errors', async () => {
    const created = parse(await call('create_task', { title: 'Steuern einreichen', dueDate: '2026-12-04', category: 'Admin' }));
    expect(created).toMatchObject({ task: { title: 'Steuern einreichen', createdByAgent: true, category: 'Admin' }, remainingToday: 9 });
    expect(events.at(-1)).toMatchObject({ label: 'Aufgabe «Steuern einreichen» angelegt', status: 'done' });
    expect(tasks.get((created.task as { id: number }).id)?.createdByAgent).toBe(true);

    for (const args of [{ title: 't'.repeat(201) }, { title: 'x', note: 'n'.repeat(2001) }, { title: 'x', dueDate: '4.12.2026' }]) {
      const result = await call('create_task', args).catch((error: Error) => ({ isError: true, content: [{ text: error.message }] }));
      expect(result.isError).toBe(true);
    }
    expect((await call('create_task', { title: 'x', dueDate: '2026-02-30' })).content[0]!.text).toMatch(/real calendar dates/);
    for (let i = 0; i < 9; i++) await call('create_task', { title: `Aufgabe ${i}` });
    const over = await call('create_task', { title: 'Elfte' });
    expect(over.content[0]!.text).toMatch(/at most 10 new tasks per calendar day/);
    expect(events.at(-1)).toMatchObject({ label: 'Aufgabe «Elfte» nicht angelegt (Tageslimit erreicht)', status: 'error' });
  });
});
