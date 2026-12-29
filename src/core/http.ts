import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';

/** An error with an HTTP status and a stable machine-readable code. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A signed-in browser; created and checked by the auth module. */
export interface Session {
  /** SHA-256 of the token in the cookie; the token itself is never stored. */
  id: string;
  userId: number;
  username: string;
}

export interface ApiRequest {
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  /** Address of the direct peer (behind a reverse proxy: the proxy). */
  client: string;
  /** Whether the browser reached the app over HTTPS. */
  secure: boolean;
  session?: Session;
}

/** What the server knows about the sender, next to the request itself. */
export type ApiCaller = Pick<ApiRequest, 'client' | 'secure' | 'session'>;

export interface ApiReply {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly isReply: true;
}

export interface ApiStreamReply {
  readonly isStream: true;
  write(req: IncomingMessage, res: ServerResponse): void | Promise<void>;
}

/** Return value of a handler: a JSON body (status 200), an explicit `reply()`, or a `streamReply()`. */
export type ApiHandler = (req: ApiRequest) => unknown;

export function reply(status: number, body?: unknown, headers?: Record<string, string>): ApiReply {
  return { status, body, headers, isReply: true };
}

export function streamReply(write: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): ApiStreamReply {
  return { isStream: true, write };
}

function isReply(value: unknown): value is ApiReply {
  return typeof value === 'object' && value !== null && (value as ApiReply).isReply === true;
}

function isStreamReply(value: unknown): value is ApiStreamReply {
  return typeof value === 'object' && value !== null && (value as ApiStreamReply).isStream === true;
}

/**
 * Who may use a route besides a signed-in browser: `read` and `write` name the API key that is
 * needed, `public` needs nothing, `sign-in` is for a browser that is not signed in yet (never for
 * keys). Without a level only a signed-in browser may use it.
 */
export type Access = 'public' | 'sign-in' | 'read' | 'write';

interface Route {
  method: string;
  parts: string[];
  handler: ApiHandler;
  /** Set for upload routes: the body is passed as raw bytes (a `Buffer`) up to this size instead of as JSON. */
  rawLimit?: number;
  access?: Access;
}

/** Tiny path router: `/tasks/:id` style patterns, exact segment matching. */
export class Router {
  private readonly routes: Route[] = [];

  add(method: string, pattern: string, handler: ApiHandler, options: Pick<Route, 'rawLimit' | 'access'> = {}): this {
    this.routes.push({ method, parts: pattern.split('/').filter(Boolean), handler, ...options });
    return this;
  }

  /** POST route that receives the request body as raw bytes (any content type), at most `limit` bytes. */
  upload(pattern: string, limit: number, handler: ApiHandler): this {
    return this.add('POST', pattern, handler, { rawLimit: limit });
  }

  get(pattern: string, handler: ApiHandler, access?: Access): this {
    return this.add('GET', pattern, handler, { access });
  }

  post(pattern: string, handler: ApiHandler, access?: Access): this {
    return this.add('POST', pattern, handler, { access });
  }

  patch(pattern: string, handler: ApiHandler, access?: Access): this {
    return this.add('PATCH', pattern, handler, { access });
  }

  delete(pattern: string, handler: ApiHandler, access?: Access): this {
    return this.add('DELETE', pattern, handler, { access });
  }

  /** Mounts all routes of `other` below `prefix`. */
  mount(prefix: string, other: Router): this {
    const head = prefix.split('/').filter(Boolean);
    for (const route of other.routes) this.routes.push({ ...route, parts: [...head, ...route.parts] });
    return this;
  }

  /** All routes with their access level, as `METHOD /path`. */
  list(): { route: string; access: Access | undefined }[] {
    return this.routes.map((route) => ({ route: `${route.method} /${route.parts.join('/')}`, access: route.access }));
  }

  match(
    method: string,
    path: string,
  ): (Pick<Route, 'handler' | 'rawLimit' | 'access'> & { params: Record<string, string> }) | 'method' | undefined {
    const segments = path.split('/').filter(Boolean);
    let pathMatched = false;
    for (const route of this.routes) {
      const params = matchParts(route.parts, segments);
      if (!params) continue;
      pathMatched = true;
      if (route.method === method) return { handler: route.handler, params, rawLimit: route.rawLimit, access: route.access };
    }
    return pathMatched ? 'method' : undefined;
  }
}

function matchParts(parts: string[], segments: string[]): Record<string, string> | undefined {
  if (parts.length !== segments.length) return undefined;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const segment = segments[i]!;
    if (part.startsWith(':')) {
      try {
        params[part.slice(1)] = decodeURIComponent(segment);
      } catch {
        return undefined;
      }
    } else if (part !== segment) {
      return undefined;
    }
  }
  return params;
}

/** Parses the request target. Returns `undefined` for malformed targets such as `//`. */
export function requestUrl(req: IncomingMessage, base: string): URL | undefined {
  try {
    return new URL(req.url ?? '/', base);
  } catch {
    return undefined;
  }
}

/** Whether the client accepts this content encoding (`Accept-Encoding`, honouring `q=0`). */
export function acceptsEncoding(req: IncomingMessage, encoding: 'br' | 'gzip'): boolean {
  return String(req.headers['accept-encoding'] ?? '')
    .split(',')
    .some((part) => {
      const [name, ...params] = part.split(';').map((value) => value.trim().toLowerCase());
      return name === encoding && !params.some((param) => /^q=0(\.0*)?$/.test(param));
    });
}

/** Smaller JSON fits into one network packet anyway. */
const GZIP_MIN_BYTES = 1400;

export function sendJson(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  const plain = Buffer.from(JSON.stringify(body));
  const gzip = plain.length >= GZIP_MIN_BYTES && acceptsEncoding(res.req, 'gzip');
  const bytes = gzip ? gzipSync(plain) : plain;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    Vary: 'Accept-Encoding',
    ...(gzip && { 'Content-Encoding': 'gzip' }),
  });
  res.end(bytes);
}

export async function readBytes(req: IncomingMessage, limit: number, tooLarge = 'Request body too large'): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'payload_too_large', tooLarge);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return (await readBytes(req, limit)).toString('utf8');
}

export function parseJson(text: string): unknown {
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body is not valid JSON');
  }
}

/** Dispatches an API request to `router` and writes the JSON response. */
export async function handleApi(
  router: Router,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  body: unknown,
  caller: ApiCaller,
): Promise<void> {
  const method = req.method ?? 'GET';
  try {
    const match = router.match(method, url.pathname);
    if (match === undefined) throw new HttpError(404, 'not_found', 'Not found');
    if (match === 'method') throw new HttpError(405, 'method_not_allowed', 'Method not allowed');
    const result = await match.handler({ method, path: url.pathname, params: match.params, query: url.searchParams, body, ...caller });
    if (isStreamReply(result)) await result.write(req, res);
    else if (isReply(result)) {
      for (const [name, value] of Object.entries(result.headers ?? {})) res.setHeader(name, value);
      sendJson(res, result.status, result.body);
    }
    else sendJson(res, 200, result);
  } catch (error) {
    if (error instanceof HttpError) {
      if (!res.headersSent) sendJson(res, error.status, { error: { code: error.code, message: error.message } });
    } else {
      throw error;
    }
  }
}

/** Input validation helpers: throw a 400 `HttpError` with a German message. */
export const input = {
  object(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new HttpError(400, 'invalid_body', 'Ungültige Anfrage.');
    }
    return value as Record<string, unknown>;
  },
  id(value: string | undefined): number {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'invalid_id', 'Ungültige ID.');
    return id;
  },
  string(value: unknown, field: string, max: number, required = false): string | undefined {
    if (value === undefined || value === null || value === '') {
      if (required) throw new HttpError(400, 'invalid_field', `Feld «${field}» fehlt.`);
      return undefined;
    }
    if (typeof value !== 'string') throw new HttpError(400, 'invalid_field', `Feld «${field}» ist ungültig.`);
    const trimmed = value.trim();
    if (required && trimmed === '') throw new HttpError(400, 'invalid_field', `Feld «${field}» fehlt.`);
    if (trimmed.length > max) throw new HttpError(400, 'invalid_field', `Feld «${field}» ist zu lang (max. ${max} Zeichen).`);
    return trimmed;
  },
  boolean(value: unknown, field: string): boolean | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'boolean') throw new HttpError(400, 'invalid_field', `Feld «${field}» ist ungültig.`);
    return value;
  },
  limit(value: string | null, fallback: number, max: number): number {
    if (value === null || value === '') return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'invalid_query', 'Ungültiger Parameter «limit».');
    return Math.min(n, max);
  },
};
