import { tr } from './i18n/index.svelte';

const DAY_MS = 24 * 60 * 60 * 1000;

function civilToUtc(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

/** Human due label relative to `today` (both `YYYY-MM-DD`). */
export function dueLabel(dueDate: string, today: string): string {
  const diff = Math.round((civilToUtc(dueDate) - civilToUtc(today)) / DAY_MS);
  if (diff === 0) return tr.time.today;
  if (diff === 1) return tr.time.tomorrow;
  if (diff === -1) return tr.time.yesterday;
  if (diff < 0) return tr.time.overdue(-diff);
  const date = new Date(civilToUtc(dueDate));
  return diff < 7 ? tr.time.weekday(date) : tr.time.day(date);
}

/**
 * Line below a task title: the due date (left out on Heute for tasks due today,
 * where it goes without saying), then the list and where the task came from.
 */
export function taskMeta(
  task: { dueDate: string | null; category: string | null; createdByAgent: boolean },
  today: string,
  onToday = false,
): { due: string; rest: string } {
  return {
    due: task.dueDate && !(onToday && task.dueDate === today) ? dueLabel(task.dueDate, today) : '',
    rest: [task.category, task.createdByAgent ? tr.common.byAgent : ''].filter(Boolean).join(', '),
  };
}

export function isOverdue(dueDate: string | null, today: string): boolean {
  return dueDate !== null && dueDate < today;
}

/** "vor 5 Min.", "vor 3 Std.", "vor 2 Tagen", else a short date. */
export function ago(iso: string | null, now: number = Date.now()): string {
  if (!iso) return '';
  const diff = now - Date.parse(iso);
  if (diff < 60_000) return tr.time.justNow;
  if (diff < 60 * 60_000) return tr.time.minutesAgo(Math.floor(diff / 60_000));
  if (diff < DAY_MS) return tr.time.hoursAgo(Math.floor(diff / (60 * 60_000)));
  if (diff < 7 * DAY_MS) {
    const days = Math.floor(diff / DAY_MS);
    return days === 1 ? tr.time.dayAgo : tr.time.daysAgo(days);
  }
  return tr.time.date(new Date(iso));
}

/** When a key was used last, as part of a line. */
export function lastUsed(iso: string | null, now: number = Date.now()): string {
  if (!iso) return tr.keys.neverUsed;
  const diff = now - Date.parse(iso);
  if (diff < 60_000) return tr.keys.usedNow;
  return diff < 7 * DAY_MS ? tr.keys.used(ago(iso, now)) : tr.keys.usedOn(ago(iso, now));
}
