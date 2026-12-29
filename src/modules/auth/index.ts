/**
 * Public interface of the auth module: the one account, its sessions, the first setup
 * and the keys of other programs. Signing in is optional for now: no other route asks for a session yet.
 */
import type { Db } from '../../core/db.js';
import type { Router, Session } from '../../core/http.js';
import { sessionCookie, sessionToken } from './cookie.js';
import { ApiKeyService } from './keys.js';
import { authRoutes } from './routes.js';
import { AuthService } from './service.js';

export { KEY_LIMITS, KEY_PREFIX, type ApiKey, type KeyAccess } from './keys.js';
export { AuthService, SESSION_DAYS, type SessionInfo } from './service.js';
export { SETUP_CODE_FILE } from './setupCode.js';

export interface AuthModule {
  service: AuthService;
  keys: ApiKeyService;
  routes: Router;
  /** Reads the session of a request; when that extends it, `setCookie` renews the browser's cookie. */
  sessionFrom(cookieHeader: string | undefined, secure: boolean, setCookie: (value: string) => void): Session | undefined;
}

export function createAuthModule(db: Db, dataDir: string): AuthModule {
  const service = new AuthService(db, dataDir);
  const keys = new ApiKeyService(db, service);
  return {
    service,
    keys,
    routes: authRoutes(service, keys),
    sessionFrom(cookieHeader, secure, setCookie) {
      const token = sessionToken(cookieHeader);
      const found = token ? service.resolve(token) : undefined;
      if (token && found?.extended) setCookie(sessionCookie(token, secure));
      return found?.session;
    },
  };
}
