import { describe, expect, it } from 'vitest';
import { countFresh } from './freshItems';

const ids = (...values: number[]) => values.map((id) => ({ id }));

describe('countFresh', () => {
  it('counts new entries above the first known one only', () => {
    expect(countFresh(ids(9, 8, 5, 4, 3), ids(5, 4))).toBe(2);
    expect(countFresh(ids(4, 3, 2), ids(5, 4))).toBe(0);
    expect(countFresh(ids(2, 1), [])).toBe(2);
    expect(countFresh([], ids(1))).toBe(0);
  });
});
