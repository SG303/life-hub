import { HttpError, Router, input, reply, streamReply } from '../../core/http.js';
import { APPROVAL_CHOICES, type AgentClient, type ApprovalChoice } from './agent.js';
import { ATTACHMENT_LIMITS } from './attachments.js';
import { CHAT_LIMITS, SEARCH_LIMITS, type ChatService, type ContextType, type ThreadPatch } from './service.js';

function threadPatch(body: unknown): ThreadPatch {
  const data = input.object(body);
  const patch: ThreadPatch = {
    title: input.string(data.title, 'Titel', 500),
    pinned: input.boolean(data.pinned, 'Angeheftet'),
    settled: input.boolean(data.settled, 'Erledigt'),
    autoSettle: input.boolean(data.autoSettle, 'Automatisch erledigen'),
    read: input.boolean(data.read, 'Gelesen'),
  };
  if (data.snoozedUntil === null) patch.snoozedUntil = null;
  else if (data.snoozedUntil !== undefined) patch.snoozedUntil = input.string(data.snoozedUntil, 'Schlummern bis', 40, true);
  return patch;
}

function context(value: unknown): { type: ContextType; id: number } | undefined {
  if (value === undefined || value === null) return undefined;
  const data = input.object(value);
  if (data.type !== 'task' && data.type !== 'feed_item') throw new HttpError(400, 'invalid_field', 'Ungültiger Kontext.');
  return { type: data.type, id: input.id(String(data.id)) };
}

function attachmentIds(value: unknown): number[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > ATTACHMENT_LIMITS.perMessage) {
    throw new HttpError(400, 'invalid_field', `Höchstens ${ATTACHMENT_LIMITS.perMessage} Anhänge pro Nachricht.`);
  }
  return value.map((id) => input.id(String(id)));
}

export function chatRoutes(chat: ChatService, agent: AgentClient): Router {
  const threadState = (id: number) => ({ thread: chat.requireThread(id), messages: chat.messages(id) });
  return new Router()
    .get('/status', () => agent.status(), 'read')
    .get('/context', ({ query }) => {
      const ctx = context({ type: query.get('type'), id: query.get('id') })!;
      return chat.snapshot(ctx.type, ctx.id);
    })
    .get('/threads', () => ({ items: chat.listThreads() }), 'read')
    .get('/search', ({ query }) => chat.searchThreads(input.string(query.get('q')?.trim(), 'Suche', SEARCH_LIMITS.query, true)!))
    .get('/unread', () => ({ count: chat.unreadCount() }), 'read')
    .post('/threads', ({ body }) => {
      const data = input.object(body);
      return reply(201, chat.createThread({ context: context(data.context) }));
    })
    .get('/threads/:id', ({ params }) => threadState(input.id(params.id)))
    .patch('/threads/:id', ({ params, body }) => chat.updateThread(input.id(params.id), threadPatch(body)))
    .delete('/threads/:id', ({ params }) => {
      chat.deleteThread(input.id(params.id));
      return reply(204);
    })
    .get('/threads/:id/stream', ({ params }) => {
      const id = input.id(params.id);
      chat.requireThread(id);
      return streamReply((req, res) => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders();
        let closed = false;
        let unsubscribe = () => {};
        const keepalive = setInterval(() => {
          if (!res.writableEnded && !res.destroyed) res.write(': keepalive\n\n');
        }, 15_000);
        keepalive.unref();
        const finish = () => {
          if (closed) return;
          closed = true;
          clearInterval(keepalive);
          unsubscribe();
          if (!res.writableEnded) res.end();
        };
        req.on('close', finish);
        unsubscribe = chat.subscribe(id, (event) => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
          }
          if (event.type === 'done') finish();
        });
      });
    })
    // The file itself is the body; the name comes as `?name=`. Content decides the type, not the header.
    .upload('/attachments', ATTACHMENT_LIMITS.pdfBytes, ({ body, query }) =>
      reply(201, chat.attachments.upload(body as Buffer, query.get('name'))),
    )
    .get('/attachments/:id', ({ params }) => {
      const id = input.id(params.id);
      const file = chat.attachments.get(id);
      const bytes = file ? chat.attachments.read(id) : undefined;
      if (!file || !bytes) throw new HttpError(404, 'attachment_not_found', 'Anhang nicht gefunden.');
      return streamReply((_req, res) => {
        res.writeHead(200, {
          'Content-Type': file.mime,
          'Content-Length': bytes.length,
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'Cache-Control': 'private, max-age=86400',
        });
        res.end(bytes);
      });
    })
    .delete('/attachments/:id', ({ params }) => {
      chat.attachments.discard(input.id(params.id));
      return reply(204);
    })
    .post('/threads/:id/messages', async ({ params, body }) => {
      const id = input.id(params.id);
      const data = input.object(body);
      const attachments = attachmentIds(data.attachmentIds);
      const payload = {
        // Text may be left out when files are attached; the service checks that one of both is there.
        content: input.string(data.content, 'Nachricht', CHAT_LIMITS.message, !attachments?.length) ?? '',
        context: context(data.context),
        attachmentIds: attachments,
      };
      if (input.boolean(data.async, 'Asynchron')) {
        return reply(202, chat.startSend(id, payload));
      }
      await chat.send(id, payload);
      return threadState(id);
    })
    // Replaces a sent message, drops everything after it and starts the agent turn (always asynchronous).
    .post('/threads/:id/messages/:messageId/edit', ({ params, body }) =>
      reply(202, chat.startEdit(input.id(params.id), input.id(params.messageId), input.string(input.object(body).content, 'Nachricht', CHAT_LIMITS.message) ?? '')),
    )
    // Stops the running agent turn; answers once the partial reply and «Abgebrochen.» are stored.
    .post('/threads/:id/cancel', async ({ params }) => {
      const id = input.id(params.id);
      await chat.cancel(id);
      return threadState(id);
    })
    // Answers an open Hermes approval request of the running turn (only with AGENT_APPROVALS on).
    .post('/threads/:id/approvals/:approvalId', async ({ params, body }) => {
      const id = input.id(params.id);
      const approvalId = params.approvalId ?? '';
      if (!/^[0-9a-f-]{36}$/.test(approvalId)) throw new HttpError(404, 'approval_not_found', 'Diese Freigabe ist nicht mehr offen.');
      const choice = input.object(body).choice;
      if (!APPROVAL_CHOICES.includes(choice as ApprovalChoice)) throw new HttpError(400, 'invalid_choice', 'Diese Antwort ist hier nicht möglich.');
      return { id: approvalId, outcome: await chat.answerApproval(id, approvalId, choice as ApprovalChoice) };
    })
    .post('/threads/:id/retry', async ({ params, body }) => {
      const id = input.id(params.id);
      const data = body ? input.object(body) : {};
      if (input.boolean(data.async, 'Asynchron')) {
        return reply(202, chat.startRetry(id));
      }
      await chat.retry(id);
      return threadState(id);
    });
}
