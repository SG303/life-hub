/**
 * The longest time browsers accept. When a session really ends is decided on the server: a phone
 * may use it only through its key for months, and then the cookie must still be there.
 */
const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

/** Own name per app: cookies are shared between all ports of a host. */
export const SESSION_COOKIE = 'life_hub_session';

/** `secure` follows the scheme the browser uses: over plain HTTP it would drop a Secure cookie. */
export function sessionCookie(token: string, secure: boolean): string {
  return attributes(token, MAX_AGE_SECONDS, secure);
}

export function clearedSessionCookie(secure: boolean): string {
  return attributes('', 0, secure);
}

function attributes(value: string, maxAge: number, secure: boolean): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function sessionToken(cookieHeader: string | undefined): string | undefined {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [name, value] = part.trim().split('=', 2);
    if (name === SESSION_COOKIE) return value || undefined;
  }
  return undefined;
}
