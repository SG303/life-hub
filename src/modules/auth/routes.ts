import { say, type Field } from '../../core/messages.js';
import { HttpError, input, reply, Router, type ApiRequest, type Session } from '../../core/http.js';
import { KEY_LIMITS, type ApiKeyService, type KeyAccess } from './keys.js';
import { clearedSessionCookie, FLOW_COOKIE, flowCookie, readCookie, sessionCookie } from './cookie.js';
import { FLOW_SECONDS, type OidcClient, type Problem, type Purpose } from './oidc.js';
import { notSignedIn, type AuthService, type SessionInfo } from './service.js';

/** Unlike `input.string`: a password is taken as typed, never trimmed, and never too long to be compared. */
function secret(value: unknown, field: Field): string {
  if (typeof value !== 'string' || value === '') throw new HttpError(400, 'invalid_field', say('field_missing', { field }));
  if (value.length > 1000) throw new HttpError(400, 'invalid_field', say('field_too_long', { field }));
  return value;
}

/** The server lets only signed-in browsers through to routes without an access level. */
function sessionOf(req: ApiRequest): Session {
  if (!req.session) throw notSignedIn();
  return req.session;
}

function keyAccess(value: unknown): KeyAccess {
  if (value === undefined) return 'read';
  if (value !== 'read' && value !== 'write') throw new HttpError(400, 'invalid_field', say('field_invalid', { field: 'access' }));
  return value;
}

/** Account, sessions and keys. No key reaches any of them; without a session only what it takes to get one. */
export function authRoutes(auth: AuthService, keys: ApiKeyService, oidc?: OidcClient): Router {
  const info = (req: ApiRequest, session: Session | undefined): SessionInfo => {
    const answer = auth.info(session);
    if (!session || answer.state !== 'signed_in') {
      return answer.state === 'signed_out' && oidc?.offeredAt(req.origin) ? { ...answer, centralSignIn: 'available' } : answer;
    }
    if (!oidc?.offeredAt(req.origin)) return answer;
    const issuer = auth.linkedIssuer(session.userId);
    return { ...answer, centralSignIn: issuer === undefined ? 'unlinked' : oidc.isIssuer(issuer) ? 'linked' : 'linked_elsewhere' };
  };
  /** Starts a session in this browser; one it already had ends. */
  const signedIn = (req: ApiRequest, status: number, token: string) => {
    if (req.session) auth.endSession(req.session);
    return reply(status, info(req, auth.resolve(token)?.session), { 'Set-Cookie': sessionCookie(token, req.secure) });
  };
  /** Answers with the address of the central service; the page goes there by itself. */
  const begin = async (req: ApiRequest, purpose: Purpose, allow?: () => Promise<unknown>) => {
    if (!oidc?.offeredAt(req.origin)) throw new HttpError(404, 'not_found');
    await allow?.();
    const { url, id } = await oidc.begin(purpose);
    return reply(200, { url }, { 'Set-Cookie': flowCookie(id, FLOW_SECONDS, req.secure) });
  };
  /** The way back from the central service. It always ends on a fixed page of the app, which shows `outcome`. */
  const finish = async (req: ApiRequest) => {
    if (!oidc) throw new HttpError(404, 'not_found');
    const cookies = [flowCookie('', 0, req.secure)];
    const to = (page: string, outcome?: 'linked' | 'already_linked' | 'not_linked' | Problem, returnTo = '/') => {
      const query = new URLSearchParams({ ...(returnTo !== '/' && { ziel: returnTo }), ...(outcome && { oidc: outcome }) }).toString();
      return reply(303, undefined, { Location: page + (query && `?${query}`), 'Set-Cookie': cookies });
    };
    const flow = oidc.take(readCookie(req.cookies, FLOW_COOKIE));
    if (!flow) return to(req.session ? '/mehr' : '/anmelden', 'expired');

    if (flow.purpose.kind === 'link') {
      // Only the session that asked for it, and only while it lasts. Without one the page asks to sign in.
      const { session } = req;
      if (session?.id !== flow.purpose.sessionId) return to('/mehr', 'expired');
      const identity = await oidc.finish(flow, req.query);
      if (typeof identity === 'string') return to('/mehr', identity);
      return to('/mehr', auth.link(session, identity));
    }

    // The sign-in page checks the address and leads on from there, as after the password.
    const { returnTo } = flow.purpose;
    const identity = await oidc.finish(flow, req.query);
    if (typeof identity === 'string') return to('/anmelden', identity, returnTo);
    const token = auth.loginWith(identity);
    if (!token) return to('/anmelden', 'not_linked', returnTo);
    if (req.session) auth.endSession(req.session);
    cookies.push(sessionCookie(token, req.secure));
    return to('/anmelden', undefined, returnTo);
  };
  return new Router()
    .get('/session', (req) => info(req, req.session), 'sign-in')
    .post('/oidc/login', (req) => {
      const { returnTo } = input.object(req.body);
      const usable = typeof returnTo === 'string' && returnTo.startsWith('/') && returnTo.length <= 2000;
      return begin(req, { kind: 'login', returnTo: usable ? returnTo : '/' });
    }, 'sign-in')
    .get('/oidc/callback', finish, 'sign-in')
    .post('/oidc/link', (req) => {
      const session = sessionOf(req);
      // The password, because a connection outlasts the session.
      return begin(req, { kind: 'link', sessionId: session.id }, async () => {
        await auth.confirmPassword(req.client, session, secret(input.object(req.body).current, 'currentPassword'));
        if (auth.linkedIssuer(session.userId) !== undefined) throw new HttpError(409, 'oidc_already_linked');
      });
    })
    .delete('/oidc/link', (req) => {
      const session = sessionOf(req);
      auth.unlink(session);
      return info(req, session);
    })
    .post('/setup', async (req) => {
      const data = input.object(req.body);
      const token = await auth.setup(req.client, {
        code: input.string(data.code, 'setupCode', 100, true)!,
        username: input.string(data.username, 'username', 200, true)!,
        password: secret(data.password, 'password'),
      });
      return signedIn(req, 201, token);
    }, 'sign-in')
    .post('/login', async (req) => {
      const data = input.object(req.body);
      const token = await auth.login(req.client, {
        username: input.string(data.username, 'username', 200, true)!,
        password: secret(data.password, 'password'),
      });
      return signedIn(req, 200, token);
    }, 'sign-in')
    .post('/logout', (req) => {
      auth.endSession(sessionOf(req));
      return reply(204, undefined, {
        'Set-Cookie': clearedSessionCookie(req.secure),
        // Feed pictures and attachments the browser keeps for a day.
        'Clear-Site-Data': '"cache"',
      });
    })
    .post('/password', async (req) => {
      const session = sessionOf(req);
      const data = input.object(req.body);
      await auth.changePassword(req.client, session, {
        current: secret(data.current, 'currentPassword'),
        password: secret(data.password, 'newPassword'),
      });
      return info(req, session);
    })
    .delete('/sessions/others', (req) => {
      const session = sessionOf(req);
      auth.endOtherSessions(session);
      return info(req, session);
    })
    .get('/keys', () => ({ items: keys.list() }))
    // `device: true` is for an app that signed in on this device and needs a key of its own.
    .post('/keys', (req) => {
      const session = sessionOf(req);
      const data = input.object(req.body);
      return reply(
        201,
        keys.create(session, {
          name: input.string(data.name, 'name', KEY_LIMITS.name, true)!,
          access: keyAccess(data.access),
          device: input.boolean(data.device, 'device') ?? false,
        }),
      );
    })
    .delete('/keys/:id', (req) => {
      keys.revoke(input.id(req.params.id));
      return reply(204);
    });
}
