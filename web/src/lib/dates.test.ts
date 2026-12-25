import { describe, expect, it } from 'vitest';
import { addDays, dueChoices, localToday, nextMonday } from './dates';

describe('civil dates', () => {
  it('formats the local day and adds days across months and years', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('finds the next Monday from every weekday', () => {
    expect(nextMonday('2026-12-25')).toBe('2026-12-28'); // Friday
    expect(nextMonday('2026-12-27')).toBe('2026-12-28'); // Sunday
    expect(nextMonday('2026-12-28')).toBe('2027-01-04'); // Monday
  });

  it('offers Monday only when it is not tomorrow', () => {
    expect(dueChoices('2026-12-25').map((choice) => choice.label)).toEqual(['Heute', 'Morgen', 'Montag']);
    expect(dueChoices('2026-12-27').map((choice) => choice.label)).toEqual(['Heute', 'Morgen']);
  });
});
