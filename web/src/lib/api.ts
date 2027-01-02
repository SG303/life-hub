/** Typed client for the `/api/v1` JSON API. The UI talks to the backend only through this module. */

import { untrack } from 'svelte';
import { gate, rememberSession, session } from './session.svelte';
import type { RequestKind } from './sessionGate';
import type { Message } from '../../../src/core/messages';
import { serverText, tr } from './i18n/index.svelte';

export type FeedType = 'news' | 'video' | 'podcast';
export type BookmarkExpiryDays = 7 | 14 | 30 | null;

export interface FeedSettings {
  bookmarkExpiryDays: BookmarkExpiryDays;
}

export interface ItemStatePatch {
  read?: boolean;
  bookmarked?: boolean;
  bookmarkExpiry?: 'extend' | 'permanent' | string | null;
}

export interface Task {
  id: number;
  title: string;
  note: string | null;
  dueDate: string | null;
  category: string | null;
  done: boolean;
  /** Created by the external agent («Vom Agenten»). */
  createdByAgent: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** An entry on the agent's own follow-up list («Agent»). Text is agent-written: render as plain text only. */
export interface AgentItem {
  id: number;
  title: string;
  note: string | null;
  followUpDate: string | null;
  status: 'open' | 'done' | 'dropped' | 'taken_over';
  closeReason: string | null;
  taskId: number | null;
  chatId: number | null;
  chatTitle: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface FeedSource {
  id: number;
  title: string;
  url: string;
  siteUrl: string | null;
  type: FeedType;
  lastFetchedAt: string | null;
  lastError: string | null;
  lastErrorDetail: Message | null;
  createdAt: string;
  itemCount: number;
  unreadCount: number;
}

export interface FeedItem {
  id: number;
  sourceId: number;
  sourceTitle: string;
  sourceUrl: string;
  type: FeedType;
  title: string;
  url: string | null;
  summary: string;
  publishedAt: string | null;
  fetchedAt: string;
  read: boolean;
  bookmarked: boolean;
  bookmarkExpiresAt: string | null;
  bookmarkExpired: boolean;
  /** Same-origin picture address, served by Life Hub's image cache. */
  imageUrl: string | null;
}

export interface ChatThread {
  id: number;
  title: string;
  contextType: 'task' | 'feed_item' | null;
  contextRefId: number | null;
  createdAt: string;
  updatedAt: string;
  pending: boolean;
  state: 'pinned' | 'active' | 'snoozed' | 'settled';
  snoozedUntil: string | null;
  woke: boolean;
  settledAt: string | null;
  autoSettle: boolean;
  startedByAgent: boolean;
  unread: boolean;
}

export interface ThreadPatch {
  title?: string;
  pinned?: boolean;
  snoozedUntil?: string | null;
  settled?: boolean;
  autoSettle?: boolean;
  read?: boolean;
}

/** A Hermes approval request of the running turn; command and description are untrusted plain text. */
export interface ChatApproval {
  id: string;
  command: string;
  description: string;
  /** False: the command was too long to show in full, so it can only be denied. */
  complete: boolean;
  choices: ApprovalChoice[];
  answering: boolean;
  createdAt: string;
}

export type ApprovalChoice = 'once' | 'session' | 'deny';

export interface ToolTraceStep {
  id: string;
  tool: string;
  label: string;
  status: 'running' | 'done' | 'error';
  source: 'mcp' | 'agent';
  /** What `label` says, for other languages than German. */
  message?: Message;
}

/** A file sent with a chat message, served same-origin at `url`. */
export interface ChatAttachment {
  id: number;
  name: string;
  kind: 'image' | 'pdf' | 'text';
  mime: string;
  size: number;
  url: string;
}

export interface ChatMessage {
  id: number;
  threadId: number;
  role: 'user' | 'assistant' | 'error';
  content: string;
  /** What an error says, for other languages than German. */
  detail: Message | null;
  toolTrace: ToolTraceStep[];
  /** Reply cut short by a cancel, timeout or failure. */
  incomplete: boolean;
  attachments: ChatAttachment[];
  createdAt: string;
}

/** A chat found by the search, with up to three excerpts, newest first. */
export interface ChatSearchHit {
  thread: ChatThread;
  snippets: { messageId: number; role: 'user' | 'assistant'; text: string; attachment?: Pick<ChatAttachment, 'name' | 'kind'> }[];
}

export interface Cockpit {
  generatedAt: string;
  tasks: { today: string; overdue: Task[]; dueToday: Task[]; upcoming: Task[]; openCount: number };
  feeds: Record<FeedType, { items: FeedItem[]; unreadCount: number }> & {
    expiredBookmarks: { items: FeedItem[]; total: number; defaultExpiryDays: BookmarkExpiryDays };
  };
}

/** Whether this browser is signed in; `setup` means there is no account yet. */
export type SessionInfo =
  | { state: 'setup' }
  | { state: 'signed_out'; centralSignIn?: 'available' }
  | { state: 'signed_in'; username: string; otherSessions: number; centralSignIn?: 'linked' | 'linked_elsewhere' | 'unlinked' };

export type KeyAccess = 'read' | 'write';

/** A key of another program; the key itself is returned only when it is created. */
export interface ApiKey {
  id: number;
  name: string;
  access: KeyAccess;
  /** Belongs to a signed-in device (the Android app); revoking it signs that device out. */
  device: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Address and key of a connected app. */
export interface AppSettings {
  enabled: boolean;
  url: string | null;
  /** Whether a key is stored; the key itself never comes back. */
  hasKey: boolean;
}

/** `key`: a string stores it, null removes it, left out keeps it (unless the address changes). */
export type AppSettingsPatch = { enabled?: boolean; url?: string | null; key?: string | null };

export interface ScioDeck {
  id: number;
  title: string;
  subject: string | null;
  due: number;
  dueReviews: number;
  newAvailable: number;
  studyUrl: string;
}

export interface ScioData {
  dueToday: number;
  reviewsToday: number;
  dailyGoal: number;
  currentStreak: number;
  deckCount: number;
  decks: ScioDeck[];
  decksUrl: string;
}

type AppSummary<Data> =
  | { enabled: false }
  | { enabled: true; state: 'ok' | 'error'; error: string | null; detail: Message | null; code: 'key_rejected' | 'key_required' | null; updatedAt: string | null; data: Data | null };

export type ScioSummary = AppSummary<ScioData>;

export interface BatzenData {
  /** Names without amounts, only on the first days of the month. */
  due: { month: string; names: string[]; more: number } | null;
  checkInDue: boolean;
  url: string;
  checkInUrl: string;
}

export type BatzenSummary = AppSummary<BatzenData>;

export interface ChatContext {
  type: 'task' | 'feed_item';
  id: number;
}

export class ApiError extends Error {
  readonly status: number;
  /** Machine-readable error code from the API, e.g. `approval_expired`. */
  readonly code: string | undefined;

  private readonly text: () => string;

  constructor(status: number, text: () => string, code?: string) {
    super();
    this.status = status;
    this.text = text;
    this.code = code;
  }

  /** In the language of the moment. */
  override get message(): string {
    return this.text();
  }
}

/** The same change while the first one is still underway (a double click), so it is saved only once. */
const underway = new Map<string, Promise<unknown>>();

/** After this many refusals in a row something is wrong that signing in does not solve. */
const MAX_ATTEMPTS = 5;

function request<T>(method: string, path: string, body?: unknown, kind: RequestKind = method === 'GET' ? 'read' : 'write'): Promise<T> {
  if (kind !== 'write' || body instanceof Blob) return attempt(method, path, body, kind);
  const key = JSON.stringify([method, path, body]);
  const running = underway.get(key);
  if (running) return running as Promise<T>;
  const started = attempt<T>(method, path, body, kind).finally(() => underway.delete(key));
  underway.set(key, started);
  return started;
}

/** Sends a request, and again after signing in if the sign-in had expired (see `SessionGate`). */
async function attempt<T>(method: string, path: string, body: unknown, kind: RequestKind): Promise<T> {
  // Known to fail; the bar that offers to sign in is already there.
  // Not tracked: an effect that sends a request must not run again because of it.
  if (kind === 'background' && untrack(() => session.expired)) throw expired();
  for (let i = 1; ; i++) {
    try {
      return await send<T>(method, path, body);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'not_signed_in')) throw e;
      if (i === MAX_ATTEMPTS || !(await gate.refused(kind))) throw expired();
    }
  }
}

const expired = () => new ApiError(401, () => tr.errors.notSaved, 'not_signed_in');

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    const raw = body instanceof Blob;
    response = await fetch(`/api/v1${path}`, {
      method,
      headers:
        body === undefined
          ? { Accept: 'application/json' }
          : { 'Content-Type': raw ? body.type || 'application/octet-stream' : 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, () => tr.errors.unreachable);
  }
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => undefined)) as { error?: { message?: string; code?: string; detail?: Message } } | undefined;
  if (!response.ok) {
    const { message, detail, code } = data?.error ?? {};
    throw new ApiError(response.status, () => serverText(message ?? tr.errors.status(response.status), detail), code);
  }
  return data as T;
}

/** After signing in: refused requests go on. */
async function signedIn(answer: Promise<SessionInfo>): Promise<SessionInfo> {
  const info = await answer;
  rememberSession(info);
  gate.signedIn();
  return info;
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === false || value === '') continue;
    search.set(key, value === true ? '1' : String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export type TaskPatch = Partial<Pick<Task, 'title' | 'note' | 'dueDate' | 'category' | 'done'>>;

export const api = {
  health: () => request<{ status: string; version: string }>('GET', '/health'),

  /** What the server knows about this browser; never asks to sign in. */
  session: async () => {
    const info = await send<SessionInfo>('GET', '/auth/session');
    rememberSession(info);
    return info;
  },
  setup: (data: { code: string; username: string; password: string }) => signedIn(send<SessionInfo>('POST', '/auth/setup', data)),
  login: (data: { username: string; password: string }) => signedIn(send<SessionInfo>('POST', '/auth/login', data)),
  /** Both answer with the address of the central sign-in service to go to. */
  beginCentralSignIn: (returnTo: string) => send<{ url: string }>('POST', '/auth/oidc/login', { returnTo }),
  beginCentralLink: (current: string) => request<{ url: string }>('POST', '/auth/oidc/link', { current }),
  unlinkCentral: () => request<SessionInfo>('DELETE', '/auth/oidc/link'),
  /** An expired session counts as signed out, too. */
  logout: () =>
    send<void>('POST', '/auth/logout', {}).catch((e: unknown) => {
      if (!(e instanceof ApiError && e.code === 'not_signed_in')) throw e;
    }),
  changePassword: (data: { current: string; password: string }) => request<SessionInfo>('POST', '/auth/password', data),
  signOutOthers: () => request<SessionInfo>('DELETE', '/auth/sessions/others'),
  apiKeys: () => request<{ items: ApiKey[] }>('GET', '/auth/keys'),
  createApiKey: (data: { name: string; access: KeyAccess }) => request<{ id: number; key: string }>('POST', '/auth/keys', data),
  revokeApiKey: (id: number) => request<void>('DELETE', `/auth/keys/${id}`),

  cockpit: () => request<Cockpit>('GET', '/cockpit'),

  tasks: (filter: { status?: string; category?: string; q?: string } = {}) =>
    request<{ items: Task[]; total: number; today: string }>('GET', `/tasks${query(filter)}`),
  categories: () => request<{ items: string[] }>('GET', '/tasks/categories'),
  createTask: (task: TaskPatch) => request<Task>('POST', '/tasks', task),
  updateTask: (id: number, patch: TaskPatch) => request<Task>('PATCH', `/tasks/${id}`, patch),
  deleteTask: (id: number) => request<void>('DELETE', `/tasks/${id}`),

  agentItems: () => request<{ items: AgentItem[]; total: number; today: string }>('GET', '/agent-items'),
  deleteAgentItem: (id: number) => request<void>('DELETE', `/agent-items/${id}`),
  convertAgentItem: (id: number, task: TaskPatch) => request<{ task: Task; item: AgentItem }>('POST', `/agent-items/${id}/convert`, task),

  feedSettings: () => request<FeedSettings>('GET', '/feeds/settings'),
  updateFeedSettings: (settings: FeedSettings) => request<FeedSettings>('PATCH', '/feeds/settings', settings),
  sources: () => request<{ items: FeedSource[]; refreshing: boolean }>('GET', '/feeds/sources'),
  addSource: (source: { url: string; type?: FeedType; title?: string }) => request<FeedSource>('POST', '/feeds/sources', source),
  updateSource: (id: number, patch: { url?: string; type?: FeedType; title?: string }) =>
    request<FeedSource>('PATCH', `/feeds/sources/${id}`, patch),
  deleteSource: (id: number) => request<void>('DELETE', `/feeds/sources/${id}`),
  importOpml: (opml: string) => request<{ added: number; skipped: number; invalid: number }>('POST', '/feeds/opml', { opml }),
  /** Fetches all sources, or with `maxAgeSeconds` only those not fetched within that time. */
  refresh: (maxAgeSeconds?: number) =>
    request<{ refreshed: number; failed: number; newItems: number }>(
      'POST',
      '/feeds/refresh',
      { maxAgeSeconds },
      // With an age it runs by itself when the app opens; without one the user pressed the button.
      maxAgeSeconds === undefined ? 'write' : 'background',
    ),
  items: (filter: { type?: FeedType; unread?: boolean; bookmarked?: boolean; expired?: boolean; limit?: number; offset?: number }) =>
    request<{ items: FeedItem[]; total: number }>('GET', `/feeds/items${query(filter)}`),
  updateItem: (id: number, state: ItemStatePatch) => request<FeedItem>('PATCH', `/feeds/items/${id}`, state),
  markAllRead: (type?: FeedType) => request<{ updated: number }>('POST', '/feeds/items/mark-read', { type }),

  scio: () => request<ScioSummary>('GET', '/integrations/scio'),
  scioSettings: () => request<AppSettings>('GET', '/integrations/scio/settings'),
  updateScioSettings: (patch: AppSettingsPatch) => request<AppSettings>('PATCH', '/integrations/scio/settings', patch),
  checkScio: (url: string, key?: string) => request<{ deckCount: number }>('POST', '/integrations/scio/check', { url, key }),
  batzen: () => request<BatzenSummary>('GET', '/integrations/batzen'),
  batzenSettings: () => request<AppSettings>('GET', '/integrations/batzen/settings'),
  updateBatzenSettings: (patch: AppSettingsPatch) => request<AppSettings>('PATCH', '/integrations/batzen/settings', patch),
  checkBatzen: (url: string, key?: string) => request<{ ok: true }>('POST', '/integrations/batzen/check', { url, key }),
  agentStatus: () => request<{ configured: boolean; model: string | null; reachable: boolean | null }>('GET', '/chat/status'),
  context: (ctx: ChatContext) => request<{ title: string; text: string }>('GET', `/chat/context${query({ type: ctx.type, id: ctx.id })}`),
  threads: (kind?: RequestKind) => request<{ items: ChatThread[] }>('GET', '/chat/threads', undefined, kind),
  searchChats: (q: string) => request<{ items: ChatSearchHit[]; total: number }>('GET', `/chat/search${query({ q })}`),
  unread: () => request<{ count: number }>('GET', '/chat/unread', undefined, 'background'),
  createThread: (context?: ChatContext) => request<ChatThread>('POST', '/chat/threads', { context }),
  thread: (id: number, kind?: RequestKind) =>
    request<{ thread: ChatThread; messages: ChatMessage[] }>('GET', `/chat/threads/${id}`, undefined, kind),
  updateThread: (id: number, patch: ThreadPatch) => request<ChatThread>('PATCH', `/chat/threads/${id}`, patch),
  deleteThread: (id: number) => request<void>('DELETE', `/chat/threads/${id}`),
  send: (id: number, content: string, context?: ChatContext) =>
    request<{ thread: ChatThread; messages: ChatMessage[] }>('POST', `/chat/threads/${id}/messages`, { content, context }),
  startSend: (id: number, content: string, context?: ChatContext, attachmentIds: number[] = []) =>
    request<{ thread: ChatThread; messages: ChatMessage[] }>('POST', `/chat/threads/${id}/messages`, {
      content,
      context,
      attachmentIds,
      async: true,
    }),
  /** Replaces a sent message; everything after it is deleted and the agent answers again. */
  editMessage: (id: number, messageId: number, content: string) =>
    request<{ thread: ChatThread; messages: ChatMessage[] }>('POST', `/chat/threads/${id}/messages/${messageId}/edit`, { content }),
  /** Uploads one file (sent as is, not as JSON); it is attached when a message names its id. */
  uploadAttachment: (file: Blob, name: string) =>
    request<ChatAttachment>('POST', `/chat/attachments${query({ name })}`, file),
  discardAttachment: (id: number) => request<void>('DELETE', `/chat/attachments/${id}`),
  retry: (id: number) => request<{ thread: ChatThread; messages: ChatMessage[] }>('POST', `/chat/threads/${id}/retry`, {}),
  answerApproval: (id: number, approvalId: string, choice: ApprovalChoice) =>
    request<{ id: string; outcome: string }>('POST', `/chat/threads/${id}/approvals/${encodeURIComponent(approvalId)}`, { choice }),
  cancelTurn: (id: number) => request<{ thread: ChatThread; messages: ChatMessage[] }>('POST', `/chat/threads/${id}/cancel`, {}),
  startRetry: (id: number) => request<{ thread: ChatThread; messages: ChatMessage[] }>('POST', `/chat/threads/${id}/retry`, { async: true }),
  streamThread: (
    id: number,
    handlers: {
      onSnapshot: (text: string, steps: ToolTraceStep[], approvals: ChatApproval[]) => void;
      onDelta: (text: string) => void;
      onTool: (step: ToolTraceStep) => void;
      onApproval: (approval: ChatApproval) => void;
      onApprovalClosed: (id: string) => void;
      onDone: (state: { thread: ChatThread; messages: ChatMessage[] }) => void;
      onDisconnect?: () => void;
    },
  ): (() => void) => {
    const source = new EventSource(`/api/v1/chat/threads/${id}/stream`);
    let closed = false;
    const stop = () => {
      if (closed) return;
      closed = true;
      source.close();
    };
    const on = (type: string, fn: (data: unknown) => void) => {
      source.addEventListener(type, (event) => {
        if (closed) return;
        try {
          fn(JSON.parse((event as MessageEvent<string>).data));
        } catch {
          // ignore malformed frame
        }
      });
    };
    on('snapshot', (data) => {
      const payload = data as { text: string; steps: ToolTraceStep[]; approvals?: ChatApproval[] };
      handlers.onSnapshot(payload.text, payload.steps, payload.approvals ?? []);
    });
    on('delta', (data) => {
      const payload = data as { text: string };
      handlers.onDelta(payload.text);
    });
    on('tool', (data) => {
      const payload = data as { step: ToolTraceStep };
      handlers.onTool(payload.step);
    });
    on('approval', (data) => handlers.onApproval((data as { approval: ChatApproval }).approval));
    on('approval_closed', (data) => handlers.onApprovalClosed((data as { id: string }).id));
    on('done', (data) => {
      stop();
      handlers.onDone(data as { thread: ChatThread; messages: ChatMessage[] });
    });
    source.onerror = () => {
      if (closed) return;
      if (source.readyState === EventSource.CLOSED) {
        stop();
        handlers.onDisconnect?.();
      }
    };
    return stop;
  },
};
