import { say, type Field } from '../../core/messages.js';
import { HttpError, input, reply, Router, type ApiRequest, type Session } from '../../core/http.js';
import { KEY_LIMITS, type ApiKeyService, type KeyAccess } from './keys.js';
import { clearedSessionCookie, sessionCookie } from './cookie.js';
import { notSignedIn, type AuthService } from './service.js';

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
export function authRoutes(auth: AuthService, keys: ApiKeyService): Router {
  /** Starts a session in this browser; one it already had ends. */
  const signedIn = (req: ApiRequest, status: number, token: string) => {
    if (req.session) auth.endSession(req.session);
    return reply(status, auth.info(auth.resolve(token)?.session), { 'Set-Cookie': sessionCookie(token, req.secure) });
  };
  return new Router()
    .get('/session', (req) => auth.info(req.session), 'sign-in')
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
      return auth.info(session);
    })
    .delete('/sessions/others', (req) => {
      const session = sessionOf(req);
      auth.endOtherSessions(session);
      return auth.info(session);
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
