import { describe, expect, it } from 'vitest';
import { taskMeta } from './format.ts';
import { tr } from './i18n/index.svelte.ts';

const markAllReadLabel = tr.feeds.markAll;

const today = '2026-11-26';

const task = (dueDate: string | null, category: string | null, createdByAgent = false) => ({ dueDate, category, createdByAgent });

describe('taskMeta', () => {
  it('shows the due date for overdue and upcoming tasks', () => {
    expect(taskMeta(task('2026-11-24', 'Haushalt'), today, true)).toEqual({ due: 'Seit 2 Tagen', rest: 'Haushalt' });
    expect(taskMeta(task('2026-11-27', null), today)).toEqual({ due: 'Morgen', rest: '' });
  });

  it('leaves out «Heute» on Heute only', () => {
    expect(taskMeta(task(today, 'Admin'), today, true)).toEqual({ due: '', rest: 'Admin' });
    expect(taskMeta(task(today, 'Admin'), today)).toEqual({ due: 'Heute', rest: 'Admin' });
  });

  it('names the agent as origin and is empty for a bare task', () => {
    expect(taskMeta(task(null, 'Haushalt', true), today)).toEqual({ due: '', rest: 'Haushalt, Vom Agenten' });
    expect(taskMeta(task(null, null), today)).toEqual({ due: '', rest: '' });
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
