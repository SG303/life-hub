import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { germanText, say } from '../../../../src/core/messages';
import { ApiError } from '../api';
import { dueLabel } from '../batzen';
import { formatValue } from '../charts/spec';
import { dueChoices } from '../dates';
import { ago, dueLabel as taskDue, lastUsed, taskMeta } from '../format';
import { renderMarkdown } from '../markdown';
import { snoozePresets, wakeLabel } from '../snooze';
import { de } from './de';
import { en } from './en';
import { LANGUAGES, serverText, setLanguage, tr } from './index.svelte';
import { englishText } from './messages';

beforeAll(() => vi.stubGlobal('document', { documentElement: { lang: 'de-CH' }, cookie: '' }));
afterEach(() => setLanguage('de'));

/** All texts, functions as their source. */
const texts = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : typeof value === 'function' ? [String(value)] : Object.values(value as object).flatMap(texts);

describe('language', () => {
  it('changes every text at once, sets lang and remembers the choice', () => {
    expect(tr.common.save).toBe('Speichern');
    setLanguage('en');
    expect(tr.common.save).toBe('Save');
    expect(document.documentElement.lang).toBe('en-CH');
    expect(document.cookie).toMatch(/^life_hub_lang=en; path=\/; max-age=\d+; samesite=lax$/);
    setLanguage('de');
    expect(document.documentElement.lang).toBe('de-CH');
    expect(LANGUAGES.map((option) => option.label)).toEqual(['Deutsch', 'English']);
  });

  it('has the same keys in both, no German in English and no ß in German', () => {
    const keys = (value: object): unknown => Object.entries(value).map(([key, child]) => (typeof child === 'object' ? [key, keys(child as object)] : key));
    expect(keys(en)).toEqual(keys(de));
    const other = { ...en, language: undefined }; // names both languages
    expect(texts({ ...other, language: '' }).filter((text) => /[äöüÄÖÜß«»]|\b(und|nicht|der|ist|oder|kein)\b/.test(text))).toEqual([]);
    expect(texts(de).filter((text) => text.includes('ß'))).toEqual([]);
  });
});

describe('dates and numbers in English', () => {
  const now = new Date(2026, 11, 30, 10, 0); // Wednesday
  const today = '2026-12-30';

  it('uses Swiss formats with English words', () => {
    const german = formatValue(1234.5, 'CHF');
    setLanguage('en');
    const before = (ms: number) => ago(new Date(now.getTime() - ms).toISOString(), now.getTime());
    expect([before(0), before(5 * 60_000), before(3 * 3_600_000), before(26 * 3_600_000), before(60 * 3_600_000)]).toEqual([
      'just now', '5 min ago', '3 h ago', 'yesterday', '2 days ago',
    ]);
    expect(before(20 * 86_400_000)).toBe('10 Dec 2026');
    expect([-2, -1, 0, 1, 3, 20].map((days) => taskDue(new Date(Date.UTC(2026, 11, 30 + days)).toISOString().slice(0, 10), today))).toEqual([
      '2 days ago', 'Yesterday', 'Today', 'Tomorrow', 'Saturday', '19 Jan',
    ]);
    expect(taskMeta({ dueDate: null, category: 'Home', createdByAgent: true }, today).rest).toBe('Home, From the agent');
    expect(dueChoices(today).map((choice) => choice.label)).toEqual(['Today', 'Tomorrow', 'Monday']);
    expect(snoozePresets(now).map((preset) => preset.label)).toEqual(['In 1 hour', 'In 3 hours', 'Today, 18:00', 'Tomorrow, 09:00', 'Monday, 09:00']);
    expect(wakeLabel(new Date(2027, 0, 1, 9).toISOString(), now)).toBe('Friday 09:00');
    expect(dueLabel({ month: '2027-01', names: ['Bike', 'Car'], more: 2 })).toBe('Due in January: Bike, Car and 2 more');
    expect(tr.files.megabytes(1.44)).toBe('1.4 MB');
    expect(formatValue(1234.5, 'CHF')).toBe(german);
  });

  it('says when a key was used, in both languages', () => {
    const used = (ms: number) => lastUsed(new Date(now.getTime() - ms).toISOString(), now.getTime());
    const all = () => [lastUsed(null), used(0), used(5 * 60_000), used(26 * 3_600_000), used(20 * 86_400_000)];
    expect(all()).toEqual(['noch nie benutzt', 'gerade benutzt', 'vor 5 Min. benutzt', 'gestern benutzt', 'zuletzt am 10. Dez. 2026 benutzt']);
    setLanguage('en');
    expect(all()).toEqual(['never used', 'used just now', 'last used 5 min ago', 'last used yesterday', 'last used on 10 Dec 2026']);
  });

  it('counts one and many', () => {
    setLanguage('en');
    expect([0, 1, 2].map((n) => tr.sources.entries(n, 0))).toEqual(['0 entries, 0 unread', '1 entry, 0 unread', '2 entries, 0 unread']);
    expect([tr.feeds.markAll('', 1), tr.feeds.markAll('news', 1), tr.feeds.markAll('video', 8), tr.feeds.markAll('', 24)]).toEqual([
      'Mark 1 entry as read', 'Mark 1 news entry as read', 'Mark all 8 videos as read', 'Mark all 24 as read',
    ]);
  });

  it('is in the parts of a reply that Life Hub adds', () => {
    setLanguage('en');
    expect(renderMarkdown('```\nx\n```')).toContain('aria-label="Copy code"');
    expect(renderMarkdown('```chart\n{', { streaming: true })).toContain('Drawing the chart …');
  });
});

describe('messages of the server', () => {
  it('are German as sent and English by code and values', () => {
    const cases = [
      [say('field_too_long', { field: 'title', max: 200 }), '“Title” is too long (max. 200 characters).'],
      [say('feed_status', { status: 503 }), 'The server answered with status 503.'],
      [say('app_key_rejected', { app: 'Scio' }), 'Scio no longer accepts the key.'],
      [say('agent_silent', { seconds: 120 }), 'The agent has sent nothing for 2 minutes.'],
      [say('list_read', { what: 'tasks_open', list: 'Haushalt', count: 3 }), 'Read open tasks (“Haushalt”) (3)'],
      [say('list_reading', { what: 'feeds', type: 'news', only: 'unread' }), 'Reading unread news …'],
      [say('step_failed', { step: say('item_reading', { item: 'task', id: 4 }) }), 'Reading task #4 failed'],
      [say('item_missing', { item: 'feed_item', id: 9 }), 'Feed entry #9 not found'],
      [say('approval', { outcome: 'once', subject: 'delete in root path' }), 'Approved (once): delete in root path'],
    ] as const;
    for (const [message, english] of cases) {
      setLanguage('de');
      expect(serverText(germanText(message), message)).toBe(germanText(message));
      setLanguage('en');
      expect(serverText(germanText(message), message)).toBe(english);
    }
  });

  it('stay as they are without a code or with one this page does not know', () => {
    setLanguage('en');
    expect(serverText('Der Agent ist nicht erreichbar.', null)).toBe('Der Agent ist nicht erreichbar.');
    expect(serverText('Neu', { code: 'from_the_future' as never })).toBe('Neu');
    expect(englishText({ code: 'constructor' as never })).toBeUndefined();
  });

  it('follow the language also in an error that is already shown', () => {
    const error = new ApiError(400, () => serverText('Titel fehlt.', say('title_missing')), 'invalid_field');
    expect(error.message).toBe('Titel fehlt.');
    setLanguage('en');
    expect(error.message).toBe('The title is missing.');
    expect(String(error)).toBe('Error: The title is missing.');
  });
});

