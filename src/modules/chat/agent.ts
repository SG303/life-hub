import type { AgentConfig } from '../../config.js';

/** OpenAI Chat Completions content parts; `file` (PDF) is an OpenAI extension other servers may reject. */
export type AgentContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } };

export interface AgentMessage {
  /** `system` only for the fixed CHART_INSTRUCTIONS; context snapshots always travel in user messages. */
  role: 'system' | 'user' | 'assistant';
  /** Plain text, or content parts for a user message with attachments. */
  content: string | AgentContentPart[];
}

/** German duration for error messages, e.g. «2 Minuten», «90 Sekunden», «1 Stunde». */
export function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds % 3600 === 0) return seconds === 3600 ? '1 Stunde' : `${seconds / 3600} Stunden`;
  if (seconds % 60 === 0) return seconds === 60 ? '1 Minute' : `${seconds / 60} Minuten`;
  return seconds === 1 ? '1 Sekunde' : `${seconds} Sekunden`;
}

export class AgentError extends Error {
  /** `timeout`: nothing received for the idle timeout; `max_duration`: the turn hit its hard cap; `cancelled`: stopped by the user. */
  readonly reason: 'not_configured' | 'timeout' | 'max_duration' | 'cancelled' | 'unreachable' | 'http' | 'invalid';
  readonly status?: number;
  /** The limit that was hit, for `timeout` and `max_duration`. */
  readonly limitMs?: number;

  constructor(reason: AgentError['reason'], status?: number, limitMs?: number) {
    super(reason);
    this.reason = reason;
    this.status = status;
    this.limitMs = limitMs;
  }

  /** German message shown in the chat. Never includes upstream bodies or secrets. */
  get userMessage(): string {
    switch (this.reason) {
      case 'not_configured':
        return 'Kein Agent konfiguriert. Bitte AGENT_BASE_URL und AGENT_MODEL setzen.';
      case 'timeout':
        return this.limitMs ? `Der Agent hat seit ${formatDuration(this.limitMs)} nichts mehr gesendet.` : 'Der Agent hat nicht rechtzeitig geantwortet.';
      case 'max_duration':
        return `Der Agent hat die maximale Dauer von ${formatDuration(this.limitMs ?? 0)} überschritten.`;
      case 'cancelled':
        return 'Abgebrochen.';
      case 'unreachable':
        return 'Der Agent ist nicht erreichbar.';
      case 'http':
        return `Der Agent hat einen Fehler gemeldet (HTTP ${this.status ?? '?'}).`;
      default:
        return 'Die Antwort des Agenten war ungültig.';
    }
  }
}

export type FetchLike = typeof fetch;

/** A tool the agent runs: from OpenAI `delta.tool_calls` (name only) or Hermes' `hermes.tool.progress` event. */
export interface AgentToolEvent {
  name: string;
  /** Upstream tool call id, used to match the completion. */
  id?: string;
  /** Short description of the call, e.g. the command (Hermes). */
  detail?: string;
  status: 'running' | 'done';
}

/**
 * Choices Life Hub offers, in display order. Hermes' `always` is left out on purpose: it adds the whole
 * pattern category to Hermes' permanent allowlist for every channel, which belongs in Hermes' own config.
 */
export const APPROVAL_CHOICES = ['once', 'session', 'deny'] as const;
export type ApprovalChoice = (typeof APPROVAL_CHOICES)[number];

/** Limits for the untrusted approval text; a longer command is only offered for denial. */
export const APPROVAL_LIMITS = { command: 4000, description: 300 } as const;

/** A validated Hermes `approval.request` (canonical session authority only). */
export interface AgentApprovalRequest {
  /** The streaming completion id Hermes uses as run id. */
  runId: string;
  requestId: string;
  generation: number;
  command: string;
  description: string;
  /** False when the command is missing or was cut, or the description was cut: then only `deny` is offered. */
  complete: boolean;
  choices: ApprovalChoice[];
}

/** Outcome of answering an approval upstream: `resolved`, or `not_pending` (expired, already answered, stale). */
export type ApprovalAnswer = 'resolved' | 'not_pending';

export interface AgentStreamCallbacks {
  onDelta: (text: string) => void;
  onTool?: (tool: AgentToolEvent) => void;
  /** Hermes waits for the user to approve a command. */
  onApproval?: (request: AgentApprovalRequest) => void;
  /** The upstream completion id (Hermes' run id), reported once from the first chunk. */
  onRunId?: (runId: string) => void;
}

export interface AgentStreamOptions {
  /** Aborting it cancels the turn (`reason: 'cancelled'`) and closes the upstream request. */
  signal?: AbortSignal;
}

interface HermesToolProgress {
  tool?: unknown;
  label?: unknown;
  toolCallId?: unknown;
  status?: unknown;
}

// Start with a letter or digit, so `.` or `..` can never turn into a path segment.
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;

// C0/C1 controls (except tab and newline), bidi controls and invisible or blank-looking characters that could disguise a command.
const HIDDEN_CHARS =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\p{Cf}\u115F\u1160\u180E\u2028\u2029\u3164\uFFA0\u{E0000}-\u{E007F}]/gu;

/** Makes hidden characters visible as `⟨U+202E⟩` so the user sees exactly what Hermes sent. */
export function revealHidden(value: string): string {
  return value.replace(HIDDEN_CHARS, (char) => `⟨U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`);
}

/** Validates an untrusted `approval.request` payload; `undefined` drops it (Hermes then denies on its own timeout). */
export function parseApprovalRequest(data: unknown): AgentApprovalRequest | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const raw = data as Record<string, unknown>;
  const { run_id: runId, request_id: requestId, execution_generation: generation, choices } = raw;
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) return undefined;
  // Without request id and generation an answer could resolve a different prompt; legacy Hermes is not supported.
  if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) return undefined;
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0) return undefined;
  if (!Array.isArray(choices)) return undefined;
  const offered = APPROVAL_CHOICES.filter((choice) => choices.includes(choice));
  if (!offered.includes('deny')) return undefined;
  const command = revealHidden(typeof raw.command === 'string' ? raw.command.replace(/\r\n?/g, '\n') : '');
  const rawDescription = typeof raw.description === 'string' ? raw.description.replace(/\s+/g, ' ').trim() : '';
  const description = revealHidden(rawDescription.slice(0, APPROVAL_LIMITS.description));
  if (!command.trim() && !description) return undefined;
  // Only what the user can read in full may be granted: a command that fits and a description that was not cut.
  const complete = Boolean(command.trim()) && command.length <= APPROVAL_LIMITS.command && rawDescription.length <= APPROVAL_LIMITS.description;
  return {
    runId,
    requestId,
    generation,
    command: command.slice(0, APPROVAL_LIMITS.command),
    description,
    complete,
    // Like Hermes' own cards: what cannot be shown in full can only be denied.
    choices: complete ? offered : ['deny'],
  };
}

interface SseChunk {
  id?: unknown;
  error?: unknown;
  choices?: {
    delta?: {
      content?: unknown;
      tool_calls?: { index?: number; id?: string; function?: { name?: unknown } }[];
    };
    message?: { content?: unknown };
  }[];
}

const STREAM_FALLBACK_STATUSES = new Set([400, 422, 501]);

/**
 * Deadlines of one turn: an idle timer reset on every byte from the agent (SSE keepalives
 * included) and a hard cap. `signal` aborts the upstream request; `error()` says why.
 */
class TurnClock {
  private readonly controller = new AbortController();
  private readonly idleMs: number;
  private idleTimer: NodeJS.Timeout | undefined;
  private readonly maxTimer: NodeJS.Timeout;
  private why: AgentError | undefined;
  private readonly onCancel = () => this.stop(new AgentError('cancelled'));
  private readonly external: AbortSignal | undefined;

  constructor(idleMs: number, maxMs: number, external?: AbortSignal) {
    this.idleMs = idleMs;
    this.external = external;
    this.maxTimer = setTimeout(() => this.stop(new AgentError('max_duration', undefined, maxMs)), maxMs);
    this.activity();
    if (external?.aborted) this.onCancel();
    else external?.addEventListener('abort', this.onCancel, { once: true });
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Something arrived from the agent: restart the idle timer. */
  activity(): void {
    if (this.why) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stop(new AgentError('timeout', undefined, this.idleMs)), this.idleMs);
  }

  private stop(reason: AgentError): void {
    if (this.why) return;
    this.why = reason;
    this.dispose();
    this.controller.abort(reason);
  }

  /** The abort reason, or `fallback` when the request failed on its own. */
  error(fallback: AgentError['reason']): AgentError {
    return this.why ?? new AgentError(fallback);
  }

  get aborted(): boolean {
    return this.why !== undefined;
  }

  dispose(): void {
    clearTimeout(this.idleTimer);
    clearTimeout(this.maxTimer);
    this.external?.removeEventListener('abort', this.onCancel);
  }
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/**
 * Thin client for any OpenAI-compatible `/chat/completions` endpoint.
 * `AGENT_BASE_URL` includes the API prefix, e.g. `http://agent.example:8642/v1`.
 */
export class AgentClient {
  private readonly config: AgentConfig;
  private readonly fetchImpl: FetchLike;
  private statusCache: { at: number; reachable: boolean } | undefined;

  constructor(config: AgentConfig, fetchImpl: FetchLike = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  get configured(): boolean {
    return Boolean(this.config.baseUrl && this.config.model);
  }

  get model(): string | null {
    return this.config.model ?? null;
  }

  private headers(accept = 'application/json'): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: accept };
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
    return headers;
  }

  private async postCompletion(messages: AgentMessage[], stream: boolean, clock: TurnClock): Promise<Response> {
    try {
      const response = await this.fetchImpl(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: this.headers(stream ? 'text/event-stream, application/json' : 'application/json'),
        body: JSON.stringify({ model: this.config.model, messages, stream }),
        signal: clock.signal,
        redirect: 'error',
      });
      clock.activity();
      return response;
    } catch {
      throw clock.error('unreachable');
    }
  }

  private async parseJsonCompletion(response: Response, clock: TurnClock, callbacks: AgentStreamCallbacks): Promise<string> {
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw clock.error('invalid');
    }
    const content = (data as SseChunk)?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim() === '') throw new AgentError('invalid');
    callbacks.onDelta(content);
    this.statusCache = { at: Date.now(), reachable: true };
    return content;
  }

  private async readSseCompletion(response: Response, clock: TurnClock, callbacks: AgentStreamCallbacks): Promise<string> {
    const body = response.body;
    if (!body) throw new AgentError('invalid');
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const seenTools = new Set<string>();
    let buffer = '';
    let content = '';
    let done = false;
    // Name of the current SSE event; unnamed events are OpenAI chunks.
    let event = '';
    let runIdSeen = false;

    const handleToolProgress = (payload: string) => {
      let progress: HermesToolProgress;
      try {
        progress = JSON.parse(payload) as HermesToolProgress;
      } catch {
        return;
      }
      const name = text(progress.tool, 200);
      const id = text(progress.toolCallId, 200);
      if (!name || !id) return;
      if (progress.status === 'running') {
        if (seenTools.has(id)) return;
        seenTools.add(id);
        callbacks.onTool?.({ name, id, detail: text(progress.label, 200) || undefined, status: 'running' });
      } else if (progress.status === 'completed' && seenTools.has(id)) {
        callbacks.onTool?.({ name, id, status: 'done' });
      }
    };

    const handlePayload = (raw: string) => {
      const payload = raw.trim();
      if (!payload) return;
      if (event === 'hermes.tool.progress') return handleToolProgress(payload);
      if (event === 'approval.request') {
        let request: AgentApprovalRequest | undefined;
        try {
          request = parseApprovalRequest(JSON.parse(payload));
        } catch {
          return;
        }
        if (request) callbacks.onApproval?.(request);
        return;
      }
      // Other named events (Hermes extensions and the like) are not part of the reply.
      if (event) return;
      if (payload === '[DONE]') {
        done = true;
        return;
      }
      let chunk: SseChunk;
      try {
        chunk = JSON.parse(payload) as SseChunk;
      } catch {
        return;
      }
      if (chunk.error) throw new AgentError('http', 502);
      if (!runIdSeen && typeof chunk.id === 'string' && RUN_ID.test(chunk.id)) {
        runIdSeen = true;
        callbacks.onRunId?.(chunk.id);
      }
      const choice = chunk.choices?.[0];
      const toolCalls = choice?.delta?.tool_calls;
      if (Array.isArray(toolCalls)) {
        for (const call of toolCalls) {
          const name = typeof call?.function?.name === 'string' ? call.function.name.trim() : '';
          if (!name) continue;
          const key = call.id ?? (call.index !== undefined ? `idx:${call.index}:${name}` : name);
          if (!seenTools.has(key)) {
            seenTools.add(key);
            callbacks.onTool?.({ name, status: 'running' });
          }
        }
      }
      const delta = choice?.delta?.content ?? choice?.message?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        content += delta;
        callbacks.onDelta(delta);
      }
    };

    const drainLines = (flush: boolean) => {
      const lines = buffer.split(/\r?\n/);
      buffer = flush ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (done) return;
        if (line === '') event = '';
        else if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) handlePayload(line.slice(5));
      }
    };

    const onAbort = () => {
      void reader.cancel().catch(() => {});
    };
    clock.signal.addEventListener('abort', onAbort, { once: true });

    try {
      if (clock.aborted) throw clock.error('unreachable');
      while (!done) {
        const { value, done: eof } = await reader.read();
        if (clock.aborted) throw clock.error('unreachable');
        if (eof) break;
        clock.activity();
        buffer += decoder.decode(value, { stream: true });
        drainLines(false);
      }
      if (!done) {
        buffer += decoder.decode();
        drainLines(true);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      if (error instanceof AgentError) throw error;
      throw clock.error('unreachable');
    } finally {
      clock.signal.removeEventListener('abort', onAbort);
    }

    if (done) await reader.cancel().catch(() => {});
    if (content.trim() === '') throw new AgentError('invalid');
    this.statusCache = { at: Date.now(), reachable: true };
    return content;
  }

  /**
   * Streams a completion over SSE, falling back automatically when the
   * configured agent ignores or rejects `stream: true`. The turn fails after
   * `timeoutMs` without any data from the agent, after `maxTurnMs` in total,
   * or when `options.signal` aborts.
   */
  async stream(messages: AgentMessage[], callbacks: AgentStreamCallbacks, options: AgentStreamOptions = {}): Promise<string> {
    if (!this.configured) throw new AgentError('not_configured');
    const clock = new TurnClock(this.config.timeoutMs, this.config.maxTurnMs, options.signal);
    try {
      let response = await this.postCompletion(messages, true, clock);
      if (!response.ok) {
        const status = response.status;
        await response.body?.cancel();
        if (STREAM_FALLBACK_STATUSES.has(status)) {
          response = await this.postCompletion(messages, false, clock);
          if (!response.ok) {
            await response.body?.cancel();
            throw new AgentError('http', response.status);
          }
        } else {
          throw new AgentError('http', status);
        }
      }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (contentType.includes('text/event-stream')) {
        return await this.readSseCompletion(response, clock, callbacks);
      }
      return await this.parseJsonCompletion(response, clock, callbacks);
    } finally {
      clock.dispose();
    }
  }

  async complete(messages: AgentMessage[]): Promise<string> {
    return this.stream(messages, { onDelta: () => {} });
  }

  private async control(path: string, init: { method: 'GET' | 'POST'; body?: unknown; timeoutMs?: number }): Promise<Response> {
    if (!this.configured) throw new AgentError('not_configured');
    try {
      return await this.fetchImpl(`${this.config.baseUrl}${path}`, {
        method: init.method,
        headers: this.headers(),
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
        redirect: 'error',
      });
    } catch {
      throw new AgentError('unreachable');
    }
  }

  /** Answers one Hermes approval, addressed by run id, request id and generation (session authority format). */
  async respondApproval(request: Pick<AgentApprovalRequest, 'runId' | 'requestId' | 'generation'>, choice: ApprovalChoice): Promise<ApprovalAnswer> {
    const response = await this.control(`/runs/${encodeURIComponent(request.runId)}/approval`, {
      method: 'POST',
      body: { request_id: request.requestId, execution_generation: request.generation, choice },
    });
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      data = undefined;
    }
    // 409: answered, expired or stale; 404: the run is gone because the turn ended.
    if (response.status === 409 || response.status === 404) return 'not_pending';
    if (!response.ok) throw new AgentError('http', response.status);
    const status = (data as { status?: unknown } | undefined)?.status;
    if (status === 'resolved') return 'resolved';
    // Hermes answers 200 `already_resolved` when the prompt settled in the meantime (timeout, race).
    if (status === 'already_resolved') return 'not_pending';
    throw new AgentError('invalid');
  }

  /** Request ids of the approvals Hermes still waits for in this run; `undefined` when unknown. */
  async pendingApprovals(runId: string): Promise<Set<string> | undefined> {
    try {
      const response = await this.control(`/runs/${encodeURIComponent(runId)}`, { method: 'GET' });
      if (response.status === 404) {
        await response.body?.cancel();
        return new Set();
      }
      if (!response.ok) {
        await response.body?.cancel();
        return undefined;
      }
      const data = (await response.json()) as { pending_controls?: unknown };
      if (!Array.isArray(data.pending_controls)) return undefined;
      const ids = new Set<string>();
      for (const control of data.pending_controls as { kind?: unknown; prompt_id?: unknown }[]) {
        if (control?.kind === 'approval' && typeof control.prompt_id === 'string') ids.add(control.prompt_id);
      }
      return ids;
    } catch {
      return undefined;
    }
  }

  /** Asks Hermes to stop a run (best effort); true when Hermes accepted the request. */
  async stopRun(runId: string): Promise<boolean> {
    try {
      const response = await this.control(`/runs/${encodeURIComponent(runId)}/stop`, { method: 'POST', body: {}, timeoutMs: 3000 });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  }

  /** Non-secret status for the UI: configured model and whether `/models` answers. Cached for 30 s. */
  async status(): Promise<{ configured: boolean; model: string | null; reachable: boolean | null }> {
    if (!this.configured) return { configured: false, model: this.model, reachable: null };
    if (!this.statusCache || Date.now() - this.statusCache.at > 30_000) {
      let reachable: boolean;
      try {
        const response = await this.fetchImpl(`${this.config.baseUrl}/models`, {
          headers: this.headers(),
          signal: AbortSignal.timeout(3000),
          redirect: 'error',
        });
        await response.body?.cancel();
        reachable = response.ok;
      } catch {
        reachable = false;
      }
      this.statusCache = { at: Date.now(), reachable };
    }
    return { configured: true, model: this.model, reachable: this.statusCache.reachable };
  }

  /** Clears the cached reachability, e.g. after a failed turn. */
  markUnreachable(): void {
    this.statusCache = { at: Date.now(), reachable: false };
  }
}
