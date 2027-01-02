import type { SessionInfo } from './api';
import { SessionGate } from './sessionGate';

/**
 * Whether this browser is signed in. `state` is what the server said when the page was opened
 * (`unknown` until then, `unreachable` without an answer); an expiry while the page is open is `expired`.
 */
export const session = $state({
  state: 'unknown' as SessionInfo['state'] | 'unknown' | 'unreachable',
  username: '',
  /** The sign-in page offers the central sign-in, too. */
  central: false,
  expired: false,
  asking: false,
  resumed: 0,
});

/** Keeps what the server said. Also ends the waiting of refused requests after signing in. */
export function rememberSession(info: SessionInfo): void {
  if (info.state === 'signed_in') session.username = info.username;
  // A page that is open stays open: an expiry is handled over it, not by leaving it.
  else if (session.state === 'signed_in' || session.state === 'unreachable') return;
  session.state = info.state;
  session.central = info.state === 'signed_out' && info.centralSignIn === 'available';
}

export const gate = new SessionGate(session, async () => {
  try {
    // Not through `api`, whose requests end up here.
    const response = await fetch('/api/v1/auth/session', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const info = (await response.json()) as SessionInfo;
    rememberSession(info);
    return info.state === 'signed_in';
  } catch {
    return false;
  }
});
