import type { BatzenData } from './api';
import { tr } from './i18n/index.svelte';

/** «Im Januar fällig: Haftpflicht, Velokasse und 3 weitere» */
export function dueLabel({ month, names, more }: NonNullable<BatzenData['due']>): string {
  return tr.batzen.due(new Date(`${month}-01T00:00:00Z`), names, more);
}
