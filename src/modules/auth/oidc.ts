import { randomBytes } from 'node:crypto';
import * as client from 'openid-client';
import type { OidcConfig } from '../../config.js';
import { HttpError } from '../../core/http.js';
import { log } from '../../core/log.js';
import { LOOPBACK_NAMES } from '../../core/security.js';

/** Where the central service sends the browser back to, below `APP_URL`. */
export const CALLBACK_PATH = '/api/v1/auth/oidc/callback';
/** How long someone may take to sign in at the central service. */
export const FLOW_SECONDS = 10 * 60;
/** For every single request to the central service. */
const TIMEOUT_SECONDS = 5;
/** After a failed discovery the service is left alone for this long. */
const RETRY_MS = 10_000;
/** Anyone can start a flow, so the oldest are dropped before they fill the memory. */
const MAX_FLOWS = 500;

/** Signing in and connecting are different purposes: the way back of one never counts for the other. */
export type Purpose = { kind: 'login'; returnTo: string } | { kind: 'link'; sessionId: string };
export type Problem = 'denied' | 'expired' | 'unreachable' | 'failed';
/** Who the central service says it is. Nothing else of its answer is kept. */
export interface Identity {
  issuer: string;
  subject: string;
}

interface Flow {
  purpose: Purpose;
  state: string;
  nonce: string;
  verifier: string;
  expires: number;
}

/**
 * The talk with the central service (OpenID Connect, authorization code flow with PKCE). Discovery
 * and all checks of its answers are done by `openid-client`. What belongs to a flow stays in the
 * memory of the server; the browser that began it holds only a random id in a cookie.
 */
export class OidcClient {
  private readonly config: OidcConfig;
  private readonly flows = new Map<string, Flow>();
  private discovery: Promise<client.Configuration> | undefined;
  private retryAt = 0;

  constructor(config: OidcConfig) {
    this.config = config;
  }

  /** The way back leads to `APP_URL`, so only a browser that uses this address has the cookie then. */
  offeredAt(origin: string): boolean {
    return origin === this.config.appUrl;
  }

  isIssuer(issuer: string): boolean {
    return URL.canParse(issuer) && new URL(issuer).href === this.config.issuer.href;
  }

  /** Begins a flow: the address to send the browser to and the id for its cookie. */
  async begin(purpose: Purpose): Promise<{ url: string; id: string }> {
    let configuration: client.Configuration;
    try {
      configuration = await this.discover();
    } catch {
      throw new HttpError(503, 'oidc_unreachable');
    }
    const flow: Flow = {
      purpose,
      state: client.randomState(),
      nonce: client.randomNonce(),
      verifier: client.randomPKCECodeVerifier(),
      expires: Date.now() + FLOW_SECONDS * 1000,
    };
    const url = client.buildAuthorizationUrl(configuration, {
      redirect_uri: this.config.appUrl + CALLBACK_PATH,
      scope: 'openid',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: await client.calculatePKCECodeChallenge(flow.verifier),
      code_challenge_method: 'S256',
    });
    const id = randomBytes(32).toString('base64url');
    for (const [key, { expires }] of this.flows) {
      if (this.flows.size < MAX_FLOWS && expires > Date.now()) break;
      this.flows.delete(key);
    }
    this.flows.set(id, flow);
    return { url: url.href, id };
  }

  /** Takes the flow of a browser that comes back. It counts once, whatever happens next. */
  take(id: string | undefined): Flow | undefined {
    const flow = id === undefined ? undefined : this.flows.get(id);
    if (!flow) return undefined;
    this.flows.delete(id!);
    return flow.expires > Date.now() ? flow : undefined;
  }

  /** Checks the answer and exchanges its code for the identity. */
  async finish(flow: Flow, query: URLSearchParams): Promise<Identity | Problem> {
    try {
      // From APP_URL, never from the request.
      const url = new URL(this.config.appUrl + CALLBACK_PATH);
      url.search = query.toString();
      const tokens = await client.authorizationCodeGrant(await this.discover(), url, {
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        pkceCodeVerifier: flow.verifier,
        idTokenExpected: true,
      });
      const claims = tokens.claims()!;
      return { issuer: claims.iss, subject: claims.sub };
    } catch (error) {
      if (error instanceof client.AuthorizationResponseError && error.error === 'access_denied') return 'denied';
      log.warn('central sign-in failed', { reason: reasonOf(error) });
      return isOutage(error) ? 'unreachable' : 'failed';
    }
  }

  /** Asked only when someone needs it. Simultaneous flows share one question, and a good answer is kept. */
  private discover(): Promise<client.Configuration> {
    if (this.discovery) return this.discovery;
    if (Date.now() < this.retryAt) return Promise.reject(new Error('central service did not answer a moment ago'));
    const { issuer, clientId, clientSecret } = this.config;
    // `loadConfig` allows http only for an issuer on this machine.
    const insecure = issuer.protocol === 'http:' && LOOPBACK_NAMES.has(issuer.hostname);
    this.discovery = client
      .discovery(issuer, clientId, clientSecret, undefined, {
        timeout: TIMEOUT_SECONDS,
        // The signature of the ID token is checked as well, not only the TLS connection it came through.
        execute: [client.enableNonRepudiationChecks, ...(insecure ? [client.allowInsecureRequests] : [])],
      })
      .catch((error: unknown) => {
        this.discovery = undefined;
        this.retryAt = Date.now() + RETRY_MS;
        log.warn('central sign-in service cannot be used', { reason: reasonOf(error) });
        throw error;
      });
    return this.discovery;
  }
}

/** The service did not answer, as opposed to an answer that is refused. */
function isOutage(error: unknown): boolean {
  const { code } = error as { code?: unknown };
  return code === 'OAUTH_TIMEOUT' || (error instanceof TypeError && code === undefined);
}

/** Only fixed codes for the log: messages and causes of these errors can contain tokens and addresses. */
function reasonOf(error: unknown): string {
  const { error: answered, code, cause } = error as { error?: unknown; code?: unknown; cause?: { code?: unknown } };
  const known = [answered, code, cause?.code].find((value) => typeof value === 'string' && /^\w{1,60}$/.test(value));
  return (known as string | undefined) ?? 'unknown';
}
