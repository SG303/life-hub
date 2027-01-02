/**
 * The longest time browsers accept. When a session really ends is decided on the server: a phone
 * may use it only through its key for months, and then the cookie must still be there.
 */
const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

/** Own name per app: cookies are shared between all ports of a host. */
export const SESSION_COOKIE = 'life_hub_session';

/** Id of the central sign-in this browser has begun. */
export const FLOW_COOKIE = 'life_hub_oidc';

/** `secure` follows the scheme the browser uses: over plain HTTP it would drop a Secure cookie. */
export function sessionCookie(token: string, secure: boolean): string {
  return cookie(SESSION_COOKIE, token, '/', MAX_AGE_SECONDS, secure);
}

export function clearedSessionCookie(secure: boolean): string {
  return cookie(SESSION_COOKIE, '', '/', 0, secure);
}

/** Lax, not Strict: the way back is a navigation that begins on the page of the central service. */
export function flowCookie(id: string, maxAge: number, secure: boolean): string {
  return cookie(FLOW_COOKIE, id, '/api/v1/auth/oidc', maxAge, secure);
}

function cookie(name: string, value: string, path: string, maxAge: number, secure: boolean): string {
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function sessionToken(cookieHeader: string | undefined): string | undefined {
  return readCookie(cookieHeader, SESSION_COOKIE);
}

export function readCookie(cookieHeader: string | undefined, wanted: string): string | undefined {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [name, value] = part.trim().split('=', 2);
    if (name === wanted) return value || undefined;
  }
  return undefined;
}
