import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createFixtureHandler } from './fixture-server.ts';
import { createHttpsProxy } from './https-proxy.ts';
import { createMockAgent, type MockAgentMode } from './mock-agent.ts';
import { createMockOidc } from './mock-oidc.ts';

/**
 * Self-contained test environment: fixture feeds + fake YouTube, a mock
 * OpenAI-compatible agent that calls Life Hub's MCP endpoint, Life Hub itself
 * (as a Node process or a Docker container) and a TLS proxy in front of it.
 * Everything binds to 0.0.0.0 so a container can reach the fixtures.
 */

export const PORTS = { app: 4600, mcp: 4601, fixtures: 4610, agent: 4620, oidc: 4630, https: 4643 };
export const SECRETS = {
  mcpToken: 'e2e-mcp-token-0123456789abcdefghijklmnop',
  mcpPostToken: 'e2e-mcp-post-token-0123456789abcdefghij',
  agentKey: 'e2e-agent-key',
  model: 'mock-hermes',
  oidcSecret: 'e2e-oidc-client-secret',
};
const APP_URL = `https://127.0.0.1:${PORTS.https}`;
/** Another host name than the app's, so browsers treat it as another site. */
const OIDC_ISSUER = `http://localhost:${PORTS.oidc}`;
export const DOCKER = { container: 'life-hub-e2e', volume: 'life-hub-e2e-data' };

export type AppMode = 'node' | 'docker' | 'none';

export interface Harness {
  /** Base URL of fixtures as Life Hub sees them (differs in Docker mode). */
  fixturesForApp: string;
  /** HTTPS URL of Life Hub behind the local proxy. */
  appUrl: string;
  stop(): Promise<void>;
}

function listen(server: http.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => resolve());
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

async function waitForHealth(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORTS.app}/api/v1/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Life Hub did not become healthy');
}

interface AppController {
  /** The setup code from the file in DATA_DIR, as the owner reads it on the server. */
  setupCode(): string;
  /** Starts again as a new installation, with empty data. */
  fresh(): Promise<void>;
  /** Starts again as an installation from before there was a choice of language. */
  germanOnly(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
}

/** What only databases have that were created since then. */
const FORGET_LANGUAGE = "DELETE FROM app_settings WHERE key = 'default_language'";

function appEnv(hostForApp: string): Record<string, string> {
  return {
    TZ: 'Europe/Zurich',
    ALLOWED_HOSTS: '127.0.0.1,localhost',
    TRUSTED_PROXIES: '127.0.0.1,::1,172.16.0.0/12',
    MCP_AUTH_TOKEN: SECRETS.mcpToken,
    MCP_POST_TOKEN: SECRETS.mcpPostToken,
    AGENT_BASE_URL: `http://${hostForApp}:${PORTS.agent}/v1`,
    AGENT_API_KEY: SECRETS.agentKey,
    AGENT_MODEL: SECRETS.model,
    AGENT_TIMEOUT_MS: '15000',
    AGENT_APPROVALS: 'true',
    ALLOW_PRIVATE_FEED_URLS: 'true',
    YOUTUBE_BASE_URL: `http://${hostForApp}:${PORTS.fixtures}`,
    FEED_REFRESH_INTERVAL_MS: '3600000',
  };
}

function nodeApp(): AppController {
  // One parent for all data directories, removed when the process ends, also after a failed start.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'life-hub-e2e-'));
  const newDataDir = () => fs.mkdtempSync(path.join(root, 'data-'));
  let dataDir = newDataDir();
  let child: ChildProcess | undefined;
  process.once('exit', () => {
    child?.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  });
  const env = {
    ...process.env,
    ...appEnv('127.0.0.1'),
    HOST: '0.0.0.0',
    PORT: String(PORTS.app),
    MCP_PORT: String(PORTS.mcp),
    // Not in Docker: plain http is allowed only for a service on the same machine.
    OIDC_ISSUER,
    OIDC_CLIENT_ID: 'life-hub',
    OIDC_CLIENT_SECRET: SECRETS.oidcSecret,
    APP_URL,
    WEB_DIR: path.resolve('dist/web'),
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'silent',
  };
  const controller: AppController = {
    setupCode: () => fs.readFileSync(path.join(dataDir, 'setup-code'), 'utf8').trim(),
    async start() {
      child = spawn(process.execPath, ['dist/server/server.js'], { env: { ...env, DATA_DIR: dataDir }, stdio: ['ignore', 'inherit', 'inherit'] });
      await waitForHealth();
    },
    async stop() {
      if (!child || child.exitCode !== null) return;
      const exited = new Promise((resolve) => child!.once('exit', resolve));
      child.kill('SIGTERM');
      await exited;
    },
    async restart() {
      await controller.stop();
      await controller.start();
    },
    async fresh() {
      await controller.stop();
      dataDir = newDataDir();
      await controller.start();
    },
    async germanOnly() {
      await controller.stop();
      const db = new DatabaseSync(path.join(dataDir, 'life-hub.db'));
      db.exec(FORGET_LANGUAGE);
      db.close();
      await controller.start();
    },
  };
  return controller;
}

function dockerApp(image: string): AppController {
  const docker = (...args: string[]) => execFileSync('docker', args, { stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
  const remove = () => {
    execFileSync('docker', ['rm', '-f', DOCKER.container], { stdio: 'ignore' });
    execFileSync('docker', ['volume', 'rm', '-f', DOCKER.volume], { stdio: 'ignore' });
  };
  const controller: AppController = {
    setupCode: () => docker('exec', DOCKER.container, 'cat', '/data/setup-code'),
    async start() {
      remove();
      const env = Object.entries(appEnv('host.docker.internal')).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
      docker(
        'run', '-d', '--name', DOCKER.container,
        '--add-host', 'host.docker.internal:host-gateway',
        '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
        '-p', `${PORTS.app}:3000`, '-p', `${PORTS.mcp}:3001`,
        '-v', `${DOCKER.volume}:/data`,
        ...env,
        image,
      );
      await waitForHealth(60_000);
    },
    async stop() {
      remove();
    },
    async restart() {
      docker('restart', DOCKER.container);
      await waitForHealth(60_000);
    },
    fresh: () => controller.start(),
    async germanOnly() {
      docker('exec', DOCKER.container, 'node', '-e', `new (require('node:sqlite').DatabaseSync)('/data/life-hub.db').exec(${JSON.stringify(FORGET_LANGUAGE)})`);
      await controller.restart();
    },
  };
  return controller;
}

/** The account every test and every manual look at the harness signs in with. */
export const ACCOUNT = { username: 'alex', password: 'ein Test-Passwort' };

export async function createAccount(code: string): Promise<void> {
  const origin = `http://127.0.0.1:${PORTS.app}`;
  const res = await fetch(`${origin}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, ...ACCOUNT }),
  });
  if (!res.ok) throw new Error(`Creating the test account failed: ${res.status}`);
}

export async function startHarness(mode: AppMode, image = 'life-hub:test'): Promise<Harness> {
  const hostForApp = mode === 'docker' ? 'host.docker.internal' : '127.0.0.1';
  const fixturesForApp = `http://${hostForApp}:${PORTS.fixtures}`;

  const agent = createMockAgent({
    apiKey: SECRETS.agentKey,
    model: SECRETS.model,
    mcpUrl: `http://127.0.0.1:${PORTS.mcp}/mcp`,
    mcpToken: SECRETS.mcpToken,
  });
  let agentUp = false;
  const startAgent = async () => {
    if (!agentUp) await listen(agent.server, PORTS.agent);
    agentUp = true;
  };
  const stopAgent = async () => {
    if (agentUp) await close(agent.server);
    agentUp = false;
  };

  const oidc = createMockOidc({
    issuer: () => OIDC_ISSUER,
    clientId: 'life-hub',
    clientSecret: SECRETS.oidcSecret,
    redirectUri: () => `${APP_URL}/api/v1/auth/oidc/callback`,
  });

  const app = mode === 'node' ? nodeApp() : mode === 'docker' ? dockerApp(image) : undefined;
  const fixtures = createFixtureHandler(() => fixturesForApp);
  const fixtureServer = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x.invalid');
      const ok = (body: unknown = { ok: true }) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      try {
        if (req.method === 'POST' && url.pathname === '/__control/agent/stop') return ok(await stopAgent());
        if (req.method === 'POST' && url.pathname === '/__control/agent/start') return ok(await startAgent());
        if (req.method === 'POST' && url.pathname === '/__control/agent/mode') {
          let raw = '';
          for await (const chunk of req) raw += chunk;
          agent.setMode(raw.trim() ? (JSON.parse(raw) as Partial<MockAgentMode>) : { mode: 'sse', hold: false });
          return ok();
        }
        if (req.method === 'POST' && url.pathname === '/__control/agent/release') {
          agent.release();
          return ok();
        }
        if (req.method === 'POST' && url.pathname === '/__control/oidc') {
          let raw = '';
          for await (const chunk of req) raw += chunk;
          oidc.reset();
          Object.assign(oidc.behavior, JSON.parse(raw || '{}'));
          return ok();
        }
        if (req.method === 'POST' && url.pathname === '/__control/app/fresh') return ok(await app?.fresh());
        if (req.method === 'POST' && url.pathname === '/__control/app/restart') return ok(await app?.restart());
        if (req.method === 'POST' && url.pathname === '/__control/app/german-only') return ok(await app?.germanOnly());
        if (url.pathname === '/__control/agent/turns') return ok(agent.turns);
        if (req.method === 'POST' && url.pathname === '/__control/app/setup-code') return ok({ code: app?.setupCode() });
        if (url.pathname === '/__control/info') return ok({ fixturesForApp, mode });
        if (!fixtures(req, res)) {
          res.writeHead(404);
          res.end('not found');
        }
      } catch (error) {
        console.error('harness control request failed:', error);
        res.writeHead(500);
        res.end('internal error');
      }
    })();
  });

  const proxy = createHttpsProxy({ host: '127.0.0.1', port: PORTS.app });
  await listen(fixtureServer, PORTS.fixtures);
  await startAgent();
  await listen(oidc.server, PORTS.oidc);
  await app?.start();
  await listen(proxy, PORTS.https);
  if (app) await createAccount(app.setupCode());

  return {
    fixturesForApp,
    appUrl: APP_URL,
    async stop() {
      await close(proxy);
      await app?.stop();
      await stopAgent();
      await close(oidc.server);
      await close(fixtureServer);
    },
  };
}
