const TRACKING_PREFIXES = ['utm_', 'mtm_', 'pk_'];
const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'igshid',
  '_hsenc',
  '_hsmi',
  'wt_mc',
  'wt_zmc',
  'xtor',
  'at_medium',
  'at_campaign',
]);

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  return TRACKING_PARAMS.has(lower) || TRACKING_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Normalizes an article URL for cross-feed deduplication: unifies http/https,
 * drops leading `www.`, strips fragments, trailing slashes and known tracking
 * parameters, and sorts remaining query parameters.
 *
 * Returns `null` for non-http(s) URLs and bare site roots (no path or query),
 * so feeds that point every entry at a homepage are never collapsed.
 */
export function canonicalItemUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  url.protocol = 'https:';
  url.username = '';
  url.password = '';
  if (url.hostname.startsWith('www.') && url.hostname.slice(4).includes('.')) {
    url.hostname = url.hostname.slice(4);
  }
  url.hash = '';
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';

  for (const key of [...url.searchParams.keys()]) {
    if (isTrackingParam(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();

  if (url.pathname === '/' && url.search === '') return null;
  return url.toString();
}
