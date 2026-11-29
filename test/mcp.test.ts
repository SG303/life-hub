import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../src/core/db.ts';
import { createMcpHandler, postTokenUsable, tokenMatches, type McpToolEvent } from '../src/mcp/server.ts';
import { AgentClient, ChatService } from '../src/modules/chat/index.ts';
import { FeedService } from '../src/modules/feeds/index.ts';
import { TaskService } from '../src/modules/tasks/index.ts';
import { newsRss } from './fixtures/feeds.ts';
import { fakeFetcher, testConfig } from './helpers.ts';

const TOKEN = 'mcp-test-token-0123456789abcdefghij';
const POST_TOKEN = 'mcp-post-token-0123456789abcdefghij';

function chatService(): ChatService {
  const config = testConfig();
  const context = { task: () => undefined, feedItem: () => undefined };
  return new ChatService(openMemoryDatabase(), new AgentClient(config.agent), config.agent, context, 'Europe/Zurich');
}

async function startMcp(
  token: string | undefined,
  tasks: TaskService,
  feeds: FeedService,
  exposeTaskNotes = true,
  onToolCall?: (event: McpToolEvent) => void,
  posting: { chat?: ChatService; postToken?: string } = {},
) {
  const handler = createMcpHandler({
    tasks,
    feeds,
    chat: posting.chat ?? chatService(),
    token,
    postToken: posting.postToken,
    allowedOrigins: ['https://agent.example'],
    exposeTaskNotes,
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
    expect(tools.map((tool) => tool.name).sort()).toEqual(['get_feed_item', 'get_task', 'list_feed_items', 'list_tasks', 'search']);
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
      'get_feed_item',
      'get_task',
      'list_feed_items',
      'list_tasks',
      'post_to_chat',
      'search',
    ]);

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
