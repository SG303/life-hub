import { api } from './api';

/** Sources fetched within this time are fresh enough when the app is opened again. */
const MAX_AGE_SECONDS = 5 * 60;

/** `done` counts finished refreshes, so views can reload their entries. */
export const feedRefresh = $state({ running: false, done: 0 });

/** Fetches the feeds in the background: when the app opens and when it returns to the foreground. */
export async function refreshFeedsOnOpen(): Promise<void> {
  if (feedRefresh.running) return;
  feedRefresh.running = true;
  try {
    await api.refresh(MAX_AGE_SECONDS);
    feedRefresh.done++;
  } catch {
    // Offline or server restarting: the entries already shown stay.
  } finally {
    feedRefresh.running = false;
  }
}
