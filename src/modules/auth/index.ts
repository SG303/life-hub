/**
 * Public interface of the auth module: the one account, its sessions, the first setup
 * and the keys of other programs. `src/app.ts` asks it who sends a request.
 */
import type { OidcConfig } from '../../config.js';
import type { Db } from '../../core/db.js';
import type { Router, Session } from '../../core/http.js';
import { sessionCookie, sessionToken } from './cookie.js';
import { ApiKeyService } from './keys.js';
import { OidcClient } from './oidc.js';
import { authRoutes } from './routes.js';
import { AuthService } from './service.js';

export { KEY_LIMITS, KEY_PREFIX, type ApiKey, type KeyAccess } from './keys.js';
export { AuthService, notSignedIn, SESSION_DAYS, type SessionInfo } from './service.js';
export { SETUP_CODE_FILE } from './setupCode.js';

export interface AuthModule {
  service: AuthService;
  keys: ApiKeyService;
  routes: Router;
  /** Reads the session of a request; `setCookie` renews the browser's cookie when that extends it, or always with `renew`. */
  sessionFrom(cookieHeader: string | undefined, secure: boolean, setCookie: (value: string) => void, renew?: boolean): Session | undefined;
}

export function createAuthModule(db: Db, dataDir: string, oidc?: OidcConfig): AuthModule {
  const service = new AuthService(db, dataDir);
  const keys = new ApiKeyService(db, service);
  return {
    service,
    keys,
    routes: authRoutes(service, keys, oidc && new OidcClient(oidc)),
    sessionFrom(cookieHeader, secure, setCookie, renew = false) {
      const token = sessionToken(cookieHeader);
      const found = token ? service.resolve(token) : undefined;
      if (token && found && (found.extended || renew)) setCookie(sessionCookie(token, secure));
      return found?.session;
    },
  };
}
