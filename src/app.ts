import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Config } from './config.js';
import { backupDatabase, openDatabase, type Db } from './core/db.js';
import { type Access, type ApiCaller, errorBody, handleApi, HttpError, parseJson, readBody, readBytes, requestUrl, Router, sendJson, type Session } from './core/http.js';
import { followsBrowser, requestLanguage } from './core/language.js';
import { log } from './core/log.js';
import {
  bearerToken,
  hostnameOf,
  ipMatcher,
  isAllowedHost,
  isJsonContentType,
  isMutating,
  isSameOrigin,
  requestOrigin,
  setSecurityHeaders,
} from './core/security.js';
import { serveStatic } from './core/static.js';
import { createMcpHandler, MIN_TOKEN_LENGTH, postTokenUsable } from './mcp/server.js';
import { createAuthModule, notSignedIn, type AuthModule, type KeyAccess } from './modules/auth/index.js';
import { createChatModule, type ChatModule } from './modules/chat/index.js';
import { createCockpitModule } from './modules/cockpit/index.js';
import { createFeedsModule, type BytesFetcher, type FeedsModule, type Fetcher } from './modules/feeds/index.js';
import { createIntegrationsModule, type IntegrationsModule } from './modules/integrations/index.js';
import { createTasksModule, type TasksModule } from './modules/tasks/index.js';
import { describeApi } from './openapi/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const API_BODY_LIMIT = 2 * 1024 * 1024;
const HEALTH = '/api/v1/health';
const SESSION = '/api/v1/auth/session';
/** An answer that stays open (the live reply in a chat) ends this soon after its session. */
const SESSION_CHECK_MS = 15_000;

export function readVersion(): string {
  try {
    const file = path.resolve(import.meta.dirname, '../../package.json');
    return (JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string }).version;
  } catch {
    return '0.0.0';
  }
}

/** Last-resort boundary: a failing request must never become an unhandled rejection that ends the process. */
function failRequest(res: http.ServerResponse, error: unknown): void {
  log.error('request failed', { error: String(error) });
  if (!res.headersSent) sendJson(res, 500, errorBody(new HttpError(500, 'internal')));
  else res.destroy();
}

/** Refuses a request whose key is not valid or does not have the right the route asks for. */
function checkKey(granted: KeyAccess | undefined, needed: Access | undefined): void {
  if (!granted) throw new HttpError(401, 'invalid_key');
  if (!needed || needed === 'sign-in') throw new HttpError(403, 'session_required');
  if (needed === 'write' && granted !== 'write') throw new HttpError(403, 'key_read_only');
}

export interface AppOverrides {
  db?: Db;
  fetcher?: Fetcher;
  imageFetcher?: BytesFetcher;
  agentFetch?: typeof fetch;
  sessionCheckMs?: number;
}

export interface App {
  db: Db;
  auth: AuthModule;
  tasks: TasksModule;
  feeds: FeedsModule;
  chat: ChatModule;
  integrations: IntegrationsModule;
  api: Router;
  uiServer: http.Server;
  mcpServer: http.Server;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createApp(config: Config, overrides: AppOverrides = {}): App {
  const version = readVersion();
  const db = overrides.db ?? openDatabase(config.dataDir, { backupKeep: config.backupKeep, version });
  const auth = createAuthModule(db, config.dataDir, config.oidc);
  const tasks = createTasksModule(db, config.timeZone);
  const feeds = createFeedsModule(db, config.feeds, {
    dataDir: config.dataDir,
    fetcher: overrides.fetcher,
    imageFetcher: overrides.imageFetcher,
  });
  const chat = createChatModule(
    db,
    config.agent,
    { task: (id) => tasks.service.get(id), feedItem: (id) => feeds.service.getItem(id) },
    config.timeZone,
    config.dataDir,
    overrides.agentFetch,
  );
  const cockpit = createCockpitModule([tasks.cockpit, feeds.cockpit]);
  const integrations = createIntegrationsModule(db, overrides.fetcher, config.timeZone);

  let description: ReturnType<typeof describeApi> | undefined;
  const api: Router = new Router()
    .get(HEALTH, () => ({ status: 'ok', version }), 'public')
    .get('/api/v1/openapi.json', () => (description ??= describeApi(api)), 'read')
    .mount('/api/v1/auth', auth.routes)
    .mount('/api/v1/cockpit', cockpit.routes)
    .mount('/api/v1/tasks', tasks.routes)
    .mount('/api/v1/agent-items', tasks.agentItemRoutes)
    .mount('/api/v1/feeds', feeds.routes)
    .mount('/api/v1/chat', chat.routes)
    .mount('/api/v1/integrations', integrations.routes);

  const isTrustedProxy = ipMatcher(config.trustedProxies);
  const byBrowser = followsBrowser(db);

  /** Closes an answer that is still open once its session has ended, e.g. on another device. */
  const endWithSession = (res: http.ServerResponse, session: Session) => {
    const timer = setInterval(() => {
      if (!auth.service.isActive(session)) res.destroy();
    }, overrides.sessionCheckMs ?? SESSION_CHECK_MS);
    timer.unref();
    res.on('close', () => clearInterval(timer));
  };

  const uiServer = http.createServer((req, res) => {
    void (async () => {
      setSecurityHeaders(res);
      const origin = requestOrigin(req, isTrustedProxy);
      // Check the raw Host header too: behind Docker port publishing every client arrives from the
      // bridge gateway, so X-Forwarded-Host alone must not make a DNS-rebound Host acceptable.
      const rawHostname = hostnameOf((req.headers.host ?? '').toLowerCase());
      if (!isAllowedHost(origin.hostname, config.allowedHosts) || !isAllowedHost(rawHostname, config.allowedHosts)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(requestLanguage(req, byBrowser) === 'en' ? 'Host not allowed (ALLOWED_HOSTS).' : 'Host nicht erlaubt (ALLOWED_HOSTS).');
        return;
      }
      const url = requestUrl(req, 'http://app.invalid');
      if (!url) {
        sendJson(res, 400, errorBody(new HttpError(400, 'bad_request')));
        return;
      }
      if (!url.pathname.startsWith('/api/')) {
        serveStatic(config.webDir, req, res, url, requestLanguage(req, byBrowser));
        return;
      }
      const secure = origin.proto === 'https';
      const route = api.match(req.method ?? 'GET', url.pathname);
      const access = typeof route === 'object' ? route.access : undefined;
      // Public routes look at neither key nor session, so health answers without the database.
      const open = access === 'public';
      const key = open ? undefined : bearerToken(req);
      const caller: ApiCaller = { client: req.socket.remoteAddress ?? '', secure, origin: `${origin.proto}://${origin.host}`, cookies: req.headers.cookie };
      try {
        // Who asks is settled before the body is read, so nobody can make the server take a large
        // upload without the right to it. With a key only the key counts, even when a cookie comes along.
        if (key !== undefined) checkKey(auth.keys.use(key), typeof route === 'object' ? access : 'read');
        let body: unknown;
        if (isMutating(req.method)) {
          // A program with a key sends no Origin, and another site cannot make a browser send the key.
          // If there is an Origin, it has to match all the same.
          if ((key === undefined || req.headers.origin !== undefined) && !isSameOrigin(req, origin)) {
            throw new HttpError(403, 'cross_origin');
          }
        }
        if (!open && key === undefined) {
          const setCookie = (cookie: string) => void res.setHeader('Set-Cookie', cookie);
          // The app asks for its session whenever it opens: the moment to renew the cookie, which the
          // key of a device cannot do when it extends the session.
          caller.session = auth.sessionFrom(req.headers.cookie, secure, setCookie, url.pathname === SESSION);
          // Closed unless the route says otherwise, also for addresses that do not exist.
          if (!caller.session && access !== 'sign-in') {
            if (req.headers['sec-fetch-dest'] === 'document') {
              // An attachment opened in its own tab: to the sign-in page and back.
              res.writeHead(303, { Location: `/anmelden?ziel=${encodeURIComponent(url.pathname + url.search)}`, 'Cache-Control': 'no-store' });
              res.end();
              return;
            }
            throw notSignedIn();
          }
        }
        if (isMutating(req.method)) {
          if (typeof route === 'object' && route.rawLimit !== undefined) {
            // Upload routes take the file itself as the body; the route checks its content.
            body = await readBytes(req, route.rawLimit, 'upload_too_large');
            await handleApi(api, req, res, url, body, caller);
            return;
          }
          const text = await readBody(req, API_BODY_LIMIT);
          if (req.method !== 'DELETE' && !isJsonContentType(req)) {
            throw new HttpError(415, 'json_required');
          }
          if (req.method === 'DELETE' && text.trim() !== '' && !isJsonContentType(req)) {
            throw new HttpError(415, 'json_required');
          }
          body = parseJson(text);
        }
        await handleApi(api, req, res, url, body, caller);
        if (caller.session && !res.writableEnded) endWithSession(res, caller.session);
      } catch (error) {
        if (error instanceof HttpError) {
          sendJson(res, error.status, errorBody(error));
          return;
        }
        log.error('request failed', { path: url.pathname, error: String(error) });
        if (!res.headersSent) sendJson(res, 500, errorBody(new HttpError(500, 'internal')));
      }
    })().catch((error: unknown) => failRequest(res, error));
  });

  const mcpServer = http.createServer((req, res) => {
    createMcpHandler({
      tasks: tasks.service,
      agentItems: tasks.agentItems,
      feeds: feeds.service,
      chat: chat.service,
      token: config.mcpAuthToken,
      postToken: config.mcpPostToken,
      allowedOrigins: config.mcpAllowedOrigins,
      exposeTaskNotes: config.mcpExposeTaskNotes,
      exposeChats: config.mcpExposeChats,
      version,
      onToolCall: (event) => chat.service.recordMcpTool(event),
    })(req, res).catch((error: unknown) => failRequest(res, error));
  });

  let backupTimer: NodeJS.Timeout | undefined;
  const pruneAttachments = () => {
    try {
      chat.service.attachments.prune();
    } catch (error) {
      log.error('chat attachment cleanup failed', { error: String(error) });
    }
  };
  const backup = () => {
    try {
      const dir = path.join(config.dataDir, 'backups');
      const latest = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.startsWith('daily-')).sort().at(-1) : undefined;
      if (latest && Date.now() - fs.statSync(path.join(dir, latest)).mtimeMs < DAY_MS - 60 * 60 * 1000) return;
      const file = backupDatabase(db, config.dataDir, 'daily', config.backupKeep);
      log.info('daily backup written', { file: path.basename(file) });
    } catch (error) {
      log.error('daily backup failed', { error: String(error) });
    }
  };

  const listen = (server: http.Server, port: number) =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, config.host, () => resolve());
    });

  return {
    db,
    auth,
    tasks,
    feeds,
    chat,
    integrations,
    api,
    uiServer,
    mcpServer,
    async start() {
      auth.service.prepareSetup();
      await listen(uiServer, config.port);
      await listen(mcpServer, config.mcpPort);
      if (!config.mcpAuthToken || config.mcpAuthToken.length < MIN_TOKEN_LENGTH) {
        log.warn(`MCP endpoint disabled: MCP_AUTH_TOKEN missing or shorter than ${MIN_TOKEN_LENGTH} characters`);
      }
      if (config.mcpPostToken && !postTokenUsable(config.mcpAuthToken, config.mcpPostToken)) {
        log.warn(`agent writing tools disabled: MCP_POST_TOKEN shorter than ${MIN_TOKEN_LENGTH} characters or equal to MCP_AUTH_TOKEN`);
      }
      if (config.oidc && !isAllowedHost(hostnameOf(new URL(config.oidc.appUrl).host), config.allowedHosts)) {
        log.warn('central sign-in cannot be used: the host of APP_URL is missing in ALLOWED_HOSTS');
      }
      feeds.scheduler.start();
      backup();
      pruneAttachments();
      backupTimer = setInterval(() => {
        backup();
        pruneAttachments();
      }, DAY_MS);
      backupTimer.unref();
      log.info('life-hub started', { version, host: config.host, port: config.port, mcpPort: config.mcpPort });
    },
    async stop() {
      feeds.scheduler.stop();
      if (backupTimer) clearInterval(backupTimer);
      const close = (server: http.Server) =>
        new Promise<void>((resolve) => {
          if (!server.listening) return resolve();
          server.close(() => resolve());
          server.closeAllConnections();
        });
      await Promise.all([close(uiServer), close(mcpServer)]);
      await chat.service.idle();
      db.close();
    },
  };
}
