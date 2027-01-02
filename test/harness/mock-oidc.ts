import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import http from 'node:http';

/**
 * A small OpenID Connect provider with real signatures (RS256), strict like Pocket ID: known client
 * and redirect address, PKCE with S256, codes that work once. `behavior` makes it misbehave.
 */
export interface MockOidcBehavior {
  /** Who signs in. */
  subject: string;
  /** Replaces claims of the ID token. */
  claims: Record<string, unknown>;
  /** Signs with a key that is not published. */
  foreignKey: boolean;
  /** Accepts requests and never answers. */
  silent: boolean;
}

const NORMAL: MockOidcBehavior = { subject: 'subject-1', claims: {}, foreignKey: false, silent: false };
const keyPair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export interface MockOidc {
  server: http.Server;
  behavior: MockOidcBehavior;
  /** Paths of all requests so far. */
  requests: string[];
  /** Everything secret that went to the app, to look for in logs. */
  secrets: string[];
  reset(): void;
  /** What the page of the provider does when someone confirms or cancels: the address to go back to. */
  answer(authorizationUrl: string, outcome?: 'approve' | 'deny'): string;
}

export function createMockOidc(options: { issuer: () => string; clientId: string; clientSecret: string; redirectUri: () => string }): MockOidc {
  const published = keyPair();
  const foreign = keyPair();
  const codes = new Map<string, { nonce: string | null; challenge: string }>();

  const mock: MockOidc = {
    server: http.createServer((req, res) => void handle(req, res)),
    behavior: { ...NORMAL },
    requests: [],
    secrets: [],
    reset() {
      mock.behavior = { ...NORMAL };
      mock.requests.length = 0;
    },
    answer(authorizationUrl, outcome = 'approve') {
      const query = new URL(authorizationUrl).searchParams;
      const expected = {
        response_type: 'code',
        client_id: options.clientId,
        redirect_uri: options.redirectUri(),
        scope: 'openid',
        code_challenge_method: 'S256',
      };
      for (const [name, value] of Object.entries(expected)) {
        if (query.get(name) !== value) throw new Error(`authorization request: ${name} is ${query.get(name)}`);
      }
      const back = new URL(options.redirectUri());
      back.searchParams.set('state', query.get('state') ?? '');
      if (outcome === 'deny') {
        back.searchParams.set('error', 'access_denied');
        return back.href;
      }
      const code = randomBytes(16).toString('hex');
      codes.set(code, { nonce: query.get('nonce'), challenge: query.get('code_challenge') ?? '' });
      mock.secrets.push(code);
      back.searchParams.set('code', code);
      return back.href;
    },
  };

  function idToken(nonce: string | null): string {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: options.issuer(), sub: mock.behavior.subject, aud: options.clientId, iat: now, exp: now + 300, nonce, ...mock.behavior.claims };
    const content = `${base64url({ alg: 'RS256', typ: 'JWT', kid: 'key-1' })}.${base64url(claims)}`;
    const key = mock.behavior.foreignKey ? foreign.privateKey : published.privateKey;
    return `${content}.${sign('sha256', Buffer.from(content), key).toString('base64url')}`;
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', options.issuer());
    mock.requests.push(url.pathname);
    if (mock.behavior.silent) return;
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const issuer = options.issuer();
    if (url.pathname === '/.well-known/openid-configuration') {
      return json(200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks.json`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (url.pathname === '/jwks.json') {
      return json(200, { keys: [{ ...published.publicKey.export({ format: 'jwk' }), kid: 'key-1', alg: 'RS256', use: 'sig' }] });
    }
    if (url.pathname === '/authorize') {
      // A page with links, so the way back starts on the provider's site as in real life.
      const link = (outcome: 'approve' | 'deny') => mock.answer(url.href, outcome).replaceAll('&', '&amp;');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Mock provider</title><a href="${link('approve')}">Approve</a> <a href="${link('deny')}">Deny</a>`);
      return;
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const form = new URLSearchParams(raw);
      const code = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      if (form.get('client_id') !== options.clientId || form.get('client_secret') !== options.clientSecret) return json(401, { error: 'invalid_client' });
      const verifier = form.get('code_verifier') ?? '';
      mock.secrets.push(verifier);
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      if (!code || challenge !== code.challenge || form.get('redirect_uri') !== options.redirectUri()) return json(400, { error: 'invalid_grant' });
      const tokens = { access_token: randomBytes(16).toString('hex'), id_token: idToken(code.nonce) };
      mock.secrets.push(tokens.access_token, tokens.id_token);
      return json(200, { ...tokens, token_type: 'Bearer', expires_in: 300 });
    }
    json(404, { error: 'not_found' });
  }

  return mock;
}
