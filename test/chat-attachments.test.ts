import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { openMemoryDatabase } from '../src/core/db.ts';
import { ATTACHMENT_LIMITS, AgentClient, AttachmentStore, ChatService, type AgentContentPart } from '../src/modules/chat/index.ts';
import { PROBE_PDF_BASE64, PROBE_SENTENCE } from '../src/tools/probe-files.ts';
import { tempDir, testConfig, signIn } from './helpers.ts';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
/** A readable one-page PDF. */
const READABLE_PDF = Buffer.from(PROBE_PDF_BASE64, 'base64');
/** Passes as a PDF by its first bytes but cannot be read. */
const pdf = (size = 64) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(Math.max(0, size - 9), 0x20)]);

interface Body {
  messages: { role: string; content: string | AgentContentPart[] }[];
}

/** Drops the fixed chart instruction (tested in chat.test.ts) so indexes address the conversation. */
function withoutSystem(body: Body): Body {
  return { ...body, messages: body.messages.filter((message) => message.role !== 'system') };
}

function setup(respond: (body: Body) => Response = () => Response.json({ choices: [{ message: { role: 'assistant', content: 'Gesehen' } }] })) {
  const config = testConfig({ AGENT_BASE_URL: 'http://agent.example/v1', AGENT_MODEL: 'vision-test' });
  const db = openMemoryDatabase();
  const dir = tempDir();
  const bodies: Body[] = [];
  const agent = new AgentClient(config.agent, (async (_url: string, init?: RequestInit) => {
    const body = withoutSystem(JSON.parse(String(init!.body)) as Body);
    bodies.push(body);
    return respond(body);
  }) as typeof fetch);
  const store = new AttachmentStore(db, dir);
  const chat = new ChatService(db, agent, config.agent, { task: () => undefined, feedItem: () => undefined }, 'Europe/Zurich', store);
  return { chat, store, bodies, db, dir };
}

function parts(body: Body): AgentContentPart[] {
  const content = body.messages.at(-1)!.content;
  if (!Array.isArray(content)) throw new Error('expected content parts');
  return content;
}

describe('attachment uploads', () => {
  it('accepts pictures, PDFs and UTF-8 text files by content and rejects everything else', () => {
    const { store } = setup();
    expect(store.upload(JPEG, 'foto.jpg')).toMatchObject({ kind: 'image', mime: 'image/jpeg', name: 'foto.jpg' });
    expect(store.upload(PNG, 'C:\\fakepath\\shot.png')).toMatchObject({ kind: 'image', mime: 'image/png', name: 'shot.png' });
    expect(store.upload(pdf(), 'rechnung.pdf')).toMatchObject({ kind: 'pdf', mime: 'application/pdf' });
    expect(store.upload(Buffer.from('a;b\n1;2'), 'liste.csv')).toMatchObject({ kind: 'text' });

    expect(() => store.upload(Buffer.from('PK\x03\x04zip'), 'archiv.zip')).toThrow(/nicht unterstützt/);
    expect(() => store.upload(Buffer.from('<svg/>'), 'bild.svg')).toThrow(/nicht unterstützt/);
    expect(() => store.upload(Buffer.from([0x61, 0xff, 0xfe]), 'kaputt.txt')).toThrow(/UTF-8/);
    expect(() => store.upload(Buffer.alloc(0), 'leer.txt')).toThrow(/leer/);
    expect(() => store.upload(Buffer.concat([JPEG, Buffer.alloc(ATTACHMENT_LIMITS.imageBytes)]), 'gross.jpg')).toThrow(/max\. 5 MB/);
    expect(() => store.upload(Buffer.alloc(ATTACHMENT_LIMITS.textBytes + 1, 0x61), 'lang.md')).toThrow(/max\. 200 KB/);
  });
});

describe('sending attachments to the agent', () => {
  it('sends pictures as image_url, PDFs and text files as text; plain messages stay strings', async () => {
    const { chat, store, bodies } = setup();
    const thread = chat.createThread();
    await chat.send(thread.id, { content: 'Ohne Anhang' });
    expect(bodies[0]!.messages.at(-1)!.content).toBe('Ohne Anhang');

    const image = store.upload(JPEG, 'brief.jpg');
    const doc = store.upload(READABLE_PDF, 'rechnung.pdf');
    const text = store.upload(Buffer.from('# Notiz\nHallo'), 'notiz.md');
    await chat.send(thread.id, { content: 'Was steht da?', attachmentIds: [image.id, doc.id, text.id] });

    expect(parts(bodies[1]!)).toEqual([
      { type: 'text', text: 'Was steht da?' },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${JPEG.toString('base64')}` } },
      { type: 'text', text: `[PDF: rechnung.pdf]\n[Seite 1]\n${PROBE_SENTENCE}` },
      { type: 'text', text: '[Datei: notiz.md]\n# Notiz\nHallo' },
    ]);
    const stored = chat.messages(thread.id).find((message) => message.content === 'Was steht da?')!;
    expect(stored.attachments.map((file) => [file.name, file.kind, file.url])).toEqual([
      ['brief.jpg', 'image', `/api/v1/chat/attachments/${image.id}`],
      ['rechnung.pdf', 'pdf', `/api/v1/chat/attachments/${doc.id}`],
      ['notiz.md', 'text', `/api/v1/chat/attachments/${text.id}`],
    ]);
    // Sent uploads cannot be sent again or discarded on their own.
    expect(() => chat.startSend(thread.id, { content: 'Nochmals', attachmentIds: [image.id] })).toThrow(/nicht mehr vorhanden/);
    expect(() => store.discard(image.id)).toThrow(/bereits gesendet/);
  });

  it('allows a message with attachments only and names a new chat after the first file', async () => {
    const { chat, store, bodies } = setup();
    const thread = chat.createThread();
    const image = store.upload(JPEG, 'whiteboard.jpg');
    await chat.send(thread.id, { content: '', attachmentIds: [image.id] });
    expect(chat.requireThread(thread.id).title).toBe('whiteboard.jpg');
    expect(parts(bodies[0]!).map((part) => part.type)).toEqual(['image_url']);
    expect(() => chat.startSend(thread.id, { content: '  ' })).toThrow(/fehlt/);
  });

  it('enforces the per-message limits', () => {
    const { chat, store } = setup();
    const thread = chat.createThread();
    const five = Array.from({ length: 5 }, (_, i) => store.upload(JPEG, `${i}.jpg`).id);
    expect(() => chat.startSend(thread.id, { content: 'x', attachmentIds: five })).toThrow(/Höchstens 4/);
    const big = [store.upload(pdf(12 * 1024 * 1024), 'a.pdf').id, store.upload(pdf(12 * 1024 * 1024), 'b.pdf').id];
    expect(() => chat.startSend(thread.id, { content: 'x', attachmentIds: big })).toThrow(/zusammen zu gross/);
  });

  it('re-sends attachments in later turns within the byte budget, newest first, and leaves a placeholder for the rest', async () => {
    const { chat, store, bodies } = setup();
    const thread = chat.createThread();
    const photo = Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024)]);
    const three = (name: string) => [1, 2, 3].map((i) => store.upload(photo, `${name}${i}.jpg`).id);
    await chat.send(thread.id, { content: 'Erste Bilder', attachmentIds: three('alt') });
    await chat.send(thread.id, { content: 'Und Bild 3?' });
    // Still within the budget: the first pictures go along with the follow-up question.
    expect((bodies[1]!.messages[0]!.content as AgentContentPart[]).map((part) => part.type)).toEqual(['text', 'image_url', 'image_url', 'image_url']);

    await chat.send(thread.id, { content: 'Zweite Bilder', attachmentIds: three('neu') });
    const history = bodies[2]!.messages;
    expect((history[0]!.content as AgentContentPart[]).slice(2)).toEqual([
      { type: 'text', text: '[Anhang «alt2.jpg» nicht mehr mitgeschickt]' },
      { type: 'text', text: '[Anhang «alt3.jpg» nicht mehr mitgeschickt]' },
    ]);
    expect((history.at(-1)!.content as AgentContentPart[]).map((part) => part.type)).toEqual(['text', 'image_url', 'image_url', 'image_url']);
  });

  it('answers messages with a PDF, and later ones in the same chat, when the agent takes only text and pictures', async () => {
    // Hermes refuses `file` parts with HTTP 400, also in the history of a later turn.
    const { chat, store, bodies } = setup((body) =>
      body.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => !['text', 'image_url'].includes(part.type)))
        ? new Response('{"error":{"code":"unsupported_content_type"}}', { status: 400 })
        : Response.json({ choices: [{ message: { role: 'assistant', content: 'Gelesen' } }] }),
    );
    const thread = chat.createThread();
    await chat.send(thread.id, { content: 'Was steht im PDF?', attachmentIds: [store.upload(READABLE_PDF, 'topf.pdf').id] });
    await chat.send(thread.id, { content: 'Und sonst?' });
    expect(chat.messages(thread.id).map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(JSON.stringify(bodies[1]!.messages[0]!.content)).toContain(PROBE_SENTENCE);
  });

  it('tells the agent when a PDF cannot be read or has no text instead of failing the message', async () => {
    const { chat, store, bodies } = setup();
    const thread = chat.createThread();
    const scan = Buffer.from(READABLE_PDF.toString('latin1').replace(`(${PROBE_SENTENCE})`, `(${' '.repeat(PROBE_SENTENCE.length)})`), 'latin1');
    await chat.send(thread.id, { content: '', attachmentIds: [store.upload(pdf(), 'kaputt.pdf').id, store.upload(scan, 'scan.pdf').id] });
    const [broken, empty] = parts(bodies[0]!).map((part) => (part.type === 'text' ? part.text : part.type));
    expect(broken).toMatch(/^\[PDF: kaputt\.pdf\]\n\[Das PDF konnte nicht gelesen werden/);
    expect(empty).toMatch(/^\[PDF: scan\.pdf\]\n\[Kein lesbarer Text/);
  });

  it('explains a rejected request with attachments instead of a bare HTTP error', async () => {
    const { chat, store } = setup(() => new Response('{"error":"image input not supported"}', { status: 400 }));
    const thread = chat.createThread();
    await chat.send(thread.id, { content: 'Bild', attachmentIds: [store.upload(JPEG, 'x.jpg').id] });
    expect(chat.messages(thread.id).at(-1)).toMatchObject({
      role: 'error',
      content: expect.stringMatching(/Anhänge nicht verarbeiten.*\(HTTP 400\)/),
    });
  });
});

describe('attachment lifecycle and MCP view', () => {
  it('deletes the files with their chat and prunes uploads that were never sent', async () => {
    const { chat, store, dir } = setup();
    const thread = chat.createThread();
    const sent = store.upload(JPEG, 'a.jpg');
    await chat.send(thread.id, { content: 'x', attachmentIds: [sent.id] });
    const files = path.join(dir, 'chat-files');
    expect(fs.existsSync(path.join(files, String(sent.id)))).toBe(true);
    chat.deleteThread(thread.id);
    expect(fs.existsSync(path.join(files, String(sent.id)))).toBe(false);

    const fresh = store.upload(JPEG, 'b.jpg');
    const stale = store.upload(JPEG, 'c.jpg', new Date(Date.now() - 25 * 60 * 60 * 1000));
    fs.writeFileSync(path.join(files, '9999'), 'stray');
    store.prune();
    expect(store.get(fresh.id)).toBeDefined();
    expect(store.get(stale.id)).toBeUndefined();
    expect(fs.readdirSync(files).sort()).toEqual([String(fresh.id)]);
  });

  it('shows attachments to the MCP chat tools only as name and type, searchable by name but not by content', async () => {
    const { chat, store } = setup();
    const thread = chat.createThread();
    const doc = store.upload(Buffer.from('Geheimer Inhalt XYZ'), 'steuer-notizen.txt');
    await chat.send(thread.id, { content: 'Schau mal', attachmentIds: [doc.id] });
    const read = chat.agentChat(thread.id, { limit: 20, offset: 0, hideTaskNotes: false })!;
    expect(read.items[0]!.content).toBe('Schau mal\n[Anhang: steuer-notizen.txt (Textdatei)]');
    expect(JSON.stringify(read)).not.toContain('Geheimer Inhalt');

    const byName = chat.searchAgentChats('steuer', { limit: 10, hideTaskNotes: false });
    expect(byName.items.map((hit) => [hit.chat.id, hit.snippets.map((s) => s.text)])).toEqual([
      [thread.id, ['[Anhang: steuer-notizen.txt (Textdatei)]']],
    ]);
    expect(chat.searchAgentChats('XYZ', { limit: 10, hideTaskNotes: false }).total).toBe(0);
  });
});

describe('attachment API', () => {
  it('uploads raw files, serves them same-origin, discards unsent ones and sends them with a message', async () => {
    const bodies: Body[] = [];
    const config = testConfig({ ALLOWED_HOSTS: 'localhost', AGENT_BASE_URL: 'http://agent.example/v1', AGENT_MODEL: 'm' });
    const app = createApp(config, {
      db: openMemoryDatabase(),
      agentFetch: (async (_url: string, init?: RequestInit) => {
        bodies.push(withoutSystem(JSON.parse(String(init!.body)) as Body));
        return Response.json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] });
      }) as typeof fetch,
    });
    await app.start();
    const base = `http://127.0.0.1:${(app.uiServer.address() as { port: number }).port}`;
    const Cookie = await signIn(app, config);
    const upload = (bytes: Buffer, name: string, origin = base) =>
      fetch(`${base}/api/v1/chat/attachments?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', Origin: origin, Cookie },
        body: bytes,
      });
    try {
      expect((await upload(JPEG, 'x.jpg', 'http://evil.example')).status).toBe(403);
      const unsupported = await upload(Buffer.from('MZ binary'), 'tool.exe');
      expect(unsupported.status).toBe(415);
      expect(((await unsupported.json()) as { error: { message: string } }).error.message).toMatch(/nicht unterstützt/);

      const created = await upload(pdf(), 'Rechnung März.pdf');
      expect(created.status).toBe(201);
      const file = (await created.json()) as { id: number; url: string; name: string };
      expect(file.name).toBe('Rechnung März.pdf');
      const served = await fetch(`${base}${file.url}`, { headers: { Cookie } });
      expect(served.headers.get('content-type')).toBe('application/pdf');
      expect(served.headers.get('content-disposition')).toContain("filename*=UTF-8''Rechnung%20M%C3%A4rz.pdf");
      expect(Buffer.from(await served.arrayBuffer()).equals(pdf())).toBe(true);

      const extra = (await (await upload(JPEG, 'weg.jpg')).json()) as { id: number };
      expect((await fetch(`${base}/api/v1/chat/attachments/${extra.id}`, { method: 'DELETE', headers: { Origin: base, Cookie } })).status).toBe(204);
      expect((await fetch(`${base}/api/v1/chat/attachments/${extra.id}`, { headers: { Cookie } })).status).toBe(404);

      const thread = (await (
        await fetch(`${base}/api/v1/chat/threads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie }, body: '{}' })
      ).json()) as { id: number };
      const sent = await fetch(`${base}/api/v1/chat/threads/${thread.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base, Cookie },
        body: JSON.stringify({ attachmentIds: [file.id] }),
      });
      expect(sent.status).toBe(200);
      const state = (await sent.json()) as { messages: { attachments: { name: string }[] }[] };
      expect(state.messages[0]!.attachments.map((a) => a.name)).toEqual(['Rechnung März.pdf']);
      expect(parts(bodies[0]!).map((part) => part.type)).toEqual(['text']);
    } finally {
      await app.stop();
    }
  });
});

describe('agent attachment check (tools/check-attachments)', () => {
  it('passes when the agent names the word and the sentence, and reports a rejecting agent clearly', async () => {
    const { checkAttachments } = await import('../src/tools/check-attachments.ts');
    const config = testConfig({ AGENT_BASE_URL: 'http://agent.example/v1', AGENT_MODEL: 'm' });
    const seeing = new AgentClient(config.agent, (async (_url: string, init?: RequestInit) => {
      const part = (JSON.parse(String(init!.body)) as Body).messages[0]!.content[1] as AgentContentPart;
      const content = part.type === 'image_url' ? 'Kaktus' : part.type === 'text' && part.text.includes(PROBE_SENTENCE) ? PROBE_SENTENCE : 'Kein PDF';
      return Response.json({ choices: [{ message: { role: 'assistant', content } }] });
    }) as typeof fetch);
    expect((await checkAttachments(seeing)).map((result) => [result.kind, result.ok])).toEqual([
      ['Bild', true],
      ['PDF', true],
    ]);

    const blind = new AgentClient(config.agent, (async () => new Response('unsupported', { status: 400 })) as typeof fetch);
    const results = await checkAttachments(blind);
    expect(results.every((result) => !result.ok)).toBe(true);
    expect(results[0]!.detail).toContain('HTTP 400');
  });
});
