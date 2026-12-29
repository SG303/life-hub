/** Civil dates (`YYYY-MM-DD`) for the quick due-date choices. */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Today on this device. */
export function localToday(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday after `date`; on a Monday that is the one a week later. */
export function nextMonday(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, (8 - weekday) % 7 || 7);
}

/** «Heute», «Morgen» and «Montag»; on a Sunday tomorrow already is Monday, so it is offered once. */
export function dueChoices(today: string): { label: string; date: string }[] {
  const tomorrow = addDays(today, 1);
  const monday = nextMonday(today);
  return [
    { label: 'Heute', date: today },
    { label: 'Morgen', date: tomorrow },
    ...(monday === tomorrow ? [] : [{ label: 'Montag', date: monday }]),
  ];
}

/** How old the last answer of a connected app is: «Stand von 09:12.», with the date when it is from another day. */
export function sinceLabel(iso: string): string {
  const date = new Date(iso);
  const time = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' }).format(date);
  if (Date.now() - date.getTime() < 20 * 60 * 60_000) return `Stand von ${time}.`;
  return `Stand vom ${new Intl.DateTimeFormat('de-CH', { day: 'numeric', month: 'numeric' }).format(date)}, ${time}.`;
}
