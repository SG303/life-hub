import type { FeedItem, FeedType } from './api';

/**
 * The Feeds view as it was left: filter, loaded entries and scroll position. It lives as
 * long as the page, so a trip to a chat or another tab comes back to the same place.
 */
export const feedsView = $state<{
  type: FeedType | '';
  unread: boolean;
  bookmarked: boolean;
  items: FeedItem[];
  total: number;
  scrollY: number;
  /** The entry at the top of the screen and where it stood; more exact than `scrollY`, as heights off screen are estimates. */
  anchor: { id: string; top: number } | null;
}>({ type: '', unread: true, bookmarked: false, items: [], total: 0, scrollY: 0, anchor: null });

/** Opens Feeds fresh with one type selected (from Heute). */
export function showFeedType(type: FeedType): void {
  Object.assign(feedsView, { type, unread: true, bookmarked: false, items: [], total: 0, scrollY: 0, anchor: null });
}
