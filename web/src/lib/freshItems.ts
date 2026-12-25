/**
 * How many entries at the top of `next` are new compared to what is shown. Only the
 * ones before the first known entry count: further down, unknown entries are older
 * ones that moved up because others were read.
 */
export function countFresh(next: { id: number }[], shown: { id: number }[]): number {
  const known = new Set(shown.map((item) => item.id));
  const first = next.findIndex((item) => known.has(item.id));
  return first < 0 ? next.length : first;
}
