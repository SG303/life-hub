import { HttpError, input, reply, Router, type ApiRequest, type Session } from '../../core/http.js';
import { clearedSessionCookie, sessionCookie } from './cookie.js';
import type { AuthService } from './service.js';

/** Unlike `input.string`: a password is taken as typed, never trimmed, and never too long to be compared. */
function secret(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') throw new HttpError(400, 'invalid_field', `Feld «${field}» fehlt.`);
  if (value.length > 1000) throw new HttpError(400, 'invalid_field', `Feld «${field}» ist zu lang.`);
  return value;
}

export function authRoutes(auth: AuthService): Router {
  const required = (req: ApiRequest): Session => {
    if (!req.session) throw new HttpError(401, 'not_signed_in', 'Du bist nicht angemeldet.');
    return req.session;
  };
  /** Starts a session in this browser; one it already had ends. */
  const signedIn = (req: ApiRequest, status: number, token: string) => {
    if (req.session) auth.endSession(req.session);
    return reply(status, auth.info(auth.resolve(token)?.session), { 'Set-Cookie': sessionCookie(token, req.secure) });
  };
  return new Router()
    .get('/session', (req) => auth.info(req.session))
    .post('/setup', async (req) => {
      const data = input.object(req.body);
      const token = await auth.setup(req.client, {
        code: input.string(data.code, 'Einrichtungscode', 100, true)!,
        username: input.string(data.username, 'Benutzername', 200, true)!,
        password: secret(data.password, 'Passwort'),
      });
      return signedIn(req, 201, token);
    })
    .post('/login', async (req) => {
      const data = input.object(req.body);
      const token = await auth.login(req.client, {
        username: input.string(data.username, 'Benutzername', 200, true)!,
        password: secret(data.password, 'Passwort'),
      });
      return signedIn(req, 200, token);
    })
    .post('/logout', (req) => {
      if (req.session) auth.endSession(req.session);
      return reply(204, undefined, { 'Set-Cookie': clearedSessionCookie(req.secure) });
    })
    .post('/password', async (req) => {
      const session = required(req);
      const data = input.object(req.body);
      await auth.changePassword(req.client, session, {
        current: secret(data.current, 'Bisheriges Passwort'),
        password: secret(data.password, 'Neues Passwort'),
      });
      return auth.info(session);
    })
    .delete('/sessions/others', (req) => {
      const session = required(req);
      auth.endOtherSessions(session);
      return auth.info(session);
    });
}
