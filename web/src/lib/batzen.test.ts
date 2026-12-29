import { describe, expect, it } from 'vitest';
import { dueLabel } from './batzen';

describe('dueLabel', () => {
  it('names the month and what is due', () => {
    expect(dueLabel({ month: '2027-01', names: ['Haftpflicht', 'Velokasse'], more: 0 })).toBe('Im Januar fällig: Haftpflicht, Velokasse');
    expect(dueLabel({ month: '2027-03', names: ['Haftpflicht', 'Velokasse'], more: 3 })).toBe('Im März fällig: Haftpflicht, Velokasse und 3 weitere');
  });
});
