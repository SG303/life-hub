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
}>({ type: '', unread: true, bookmarked: false, items: [], total: 0, scrollY: 0 });

/** Opens Feeds fresh with one type selected (from Heute). */
export function showFeedType(type: FeedType): void {
  Object.assign(feedsView, { type, unread: true, bookmarked: false, items: [], total: 0, scrollY: 0 });
}
