import type { BatzenData } from './api';

/** «Im Januar fällig: Haftpflicht, Velokasse und 3 weitere» */
export function dueLabel({ month, names, more }: NonNullable<BatzenData['due']>): string {
  const name = new Intl.DateTimeFormat('de-CH', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  return `Im ${name} fällig: ${names.join(', ')}${more ? ` und ${more} weitere` : ''}`;
}
