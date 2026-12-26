/** Splits a search excerpt around the first match, without the Markdown marks that only add noise in a list. */
export function splitExcerpt(text: string, query: string): { before: string; match: string; after: string } {
  const plain = text.replace(/\*\*|__|`/g, '');
  const at = plain.toLowerCase().indexOf(query.trim().replace(/\s+/g, ' ').toLowerCase());
  const length = query.trim().replace(/\s+/g, ' ').length;
  if (at < 0 || length === 0) return { before: plain, match: '', after: '' };
  return { before: plain.slice(0, at), match: plain.slice(at, at + length), after: plain.slice(at + length) };
}
