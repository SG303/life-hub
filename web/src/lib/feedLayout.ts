import type { FeedType } from './api';

/** «Karten» shows feed pictures above the text, «Liste» is the compact text list. */
export type FeedLayout = 'cards' | 'list';

/** One choice per filter in Feeds: «Alle» and each feed type. */
export type FeedLayoutKey = FeedType | 'all';

export type FeedLayoutSettings = Record<FeedLayoutKey, FeedLayout>;

const KEYS: FeedLayoutKey[] = ['all', 'news', 'video', 'podcast'];

/** Reads the stored choices; anything missing or unknown falls back to «Karten». */
export function parseFeedLayouts(raw: string | null): FeedLayoutSettings {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) stored = parsed as Record<string, unknown>;
  } catch {
    // Broken value: start from the defaults.
  }
  return Object.fromEntries(KEYS.map((key) => [key, stored[key] === 'list' ? 'list' : 'cards'])) as FeedLayoutSettings;
}
