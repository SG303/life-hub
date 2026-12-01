import { describe, expect, it } from 'vitest';
import { compactLabel, markAllReadLabel } from './format.ts';

const today = '2026-11-26';

describe('compactLabel', () => {
  it('shows the due date for overdue and upcoming tasks', () => {
    expect(compactLabel('2026-11-24', 'Haushalt', today)).toBe('Seit 2 Tagen');
    expect(compactLabel('2026-11-27', 'Haushalt', today)).toBe('Morgen');
  });

  it('shows the list instead of «Heute» for tasks due today', () => {
    expect(compactLabel(today, 'Admin', today)).toBe('Admin');
  });

  it('shows the list or nothing for tasks without a due date', () => {
    expect(compactLabel(null, 'Haushalt', today)).toBe('Haushalt');
    expect(compactLabel(null, null, today)).toBe('');
    expect(compactLabel(today, null, today)).toBe('');
  });
});

describe('markAllReadLabel', () => {
  it('formats plural labels per feed filter', () => {
    expect(markAllReadLabel('', 24)).toBe('Alle 24 als gelesen markieren');
    expect(markAllReadLabel('news', 12)).toBe('Alle 12 News als gelesen markieren');
    expect(markAllReadLabel('video', 8)).toBe('Alle 8 Videos als gelesen markieren');
    expect(markAllReadLabel('podcast', 5)).toBe('Alle 5 Podcasts als gelesen markieren');
  });

  it('formats singular labels when exactly one unread item remains', () => {
    expect(markAllReadLabel('', 1)).toBe('1 Eintrag als gelesen markieren');
    expect(markAllReadLabel('news', 1)).toBe('1 News-Eintrag als gelesen markieren');
    expect(markAllReadLabel('video', 1)).toBe('1 Video als gelesen markieren');
    expect(markAllReadLabel('podcast', 1)).toBe('1 Podcast als gelesen markieren');
  });
});
