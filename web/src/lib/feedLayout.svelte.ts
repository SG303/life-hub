import { parseFeedLayouts, type FeedLayout, type FeedLayoutKey } from './feedLayout';

const KEY = 'life-hub.feed-layout';

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** This device's «Karten / Liste» choice per filter in Feeds. */
export const feedLayouts = $state(parseFeedLayouts(read()));

export function setFeedLayout(key: FeedLayoutKey, layout: FeedLayout): void {
  feedLayouts[key] = layout;
  try {
    localStorage.setItem(KEY, JSON.stringify(feedLayouts));
  } catch {
    // Private mode or blocked storage: the choice still applies until the page reloads.
  }
}
