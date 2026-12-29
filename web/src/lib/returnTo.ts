/** Where signing in leads: back to the address that needed it, never to another site. */
export function signInPath(path: string, search: string): string {
  const from = path + search;
  return from === '/' ? '/anmelden' : `/anmelden?ziel=${encodeURIComponent(from)}`;
}

export function returnPath(ziel: string | null, origin: string): string {
  try {
    const url = new URL(ziel ?? '/', origin);
    if (url.origin !== origin || ['/anmelden', '/einrichten'].includes(url.pathname)) return '/';
    return url.pathname + url.search;
  } catch {
    return '/';
  }
}
