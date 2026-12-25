const DAY_MS = 24 * 60 * 60 * 1000;

function civilToUtc(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

/** Human due label relative to `today` (both `YYYY-MM-DD`). */
export function dueLabel(dueDate: string, today: string): string {
  const diff = Math.round((civilToUtc(dueDate) - civilToUtc(today)) / DAY_MS);
  if (diff === 0) return 'Heute';
  if (diff === 1) return 'Morgen';
  if (diff === -1) return 'Gestern';
  if (diff < 0) return `Seit ${-diff} Tagen`;
  if (diff < 7) {
    return new Intl.DateTimeFormat('de-CH', { weekday: 'long', timeZone: 'UTC' }).format(civilToUtc(dueDate));
  }
  return new Intl.DateTimeFormat('de-CH', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(civilToUtc(dueDate));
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
    rest: [task.category, task.createdByAgent ? 'Vom Agenten' : ''].filter(Boolean).join(', '),
  };
}

export function isOverdue(dueDate: string | null, today: string): boolean {
  return dueDate !== null && dueDate < today;
}

/** "vor 5 Min.", "vor 3 Std.", "vor 2 Tagen", else a short date. */
export function ago(iso: string | null, now: number = Date.now()): string {
  if (!iso) return '';
  const diff = now - Date.parse(iso);
  if (diff < 60_000) return 'gerade eben';
  if (diff < 60 * 60_000) return `vor ${Math.floor(diff / 60_000)} Min.`;
  if (diff < DAY_MS) return `vor ${Math.floor(diff / (60 * 60_000))} Std.`;
  if (diff < 7 * DAY_MS) {
    const days = Math.floor(diff / DAY_MS);
    return days === 1 ? 'gestern' : `vor ${days} Tagen`;
  }
  return new Intl.DateTimeFormat('de-CH', { day: 'numeric', month: 'short', year: 'numeric' }).format(Date.parse(iso));
}

export const TYPE_LABEL = { news: 'News', video: 'Videos', podcast: 'Podcasts' } as const;
export const TYPE_SINGULAR = { news: 'News', video: 'Video', podcast: 'Podcast' } as const;

const SINGULAR_READ_LABEL: Record<keyof typeof TYPE_LABEL, string> = {
  news: 'News-Eintrag',
  video: 'Video',
  podcast: 'Podcast',
};

/** Button label for marking all unread items of the active feed filter as read. */
export function markAllReadLabel(type: keyof typeof TYPE_LABEL | '', count: number): string {
  if (count === 1) {
    return `1 ${type ? SINGULAR_READ_LABEL[type] : 'Eintrag'} als gelesen markieren`;
  }
  return type ? `Alle ${count} ${TYPE_LABEL[type]} als gelesen markieren` : `Alle ${count} als gelesen markieren`;
}
