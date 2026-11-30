/** Public interface of the feeds module. Other modules import only from here. */
import type { FeedConfig } from '../../config.js';
import type { Db } from '../../core/db.js';
import type { Router } from '../../core/http.js';
import path from 'node:path';
import { FeedImageCache } from './images.js';
import { safeFetchBytes, type BytesFetcher, type Fetcher } from './net.js';
import { feedRoutes } from './routes.js';
import { FeedScheduler } from './scheduler.js';
import { FeedService } from './service.js';

export type {
  BookmarkExpiryDays,
  BookmarkSettings,
  ExpiredBookmarksSummary,
  FeedItem,
  FeedsCockpitSummary,
  FeedSource,
  FeedType,
  ItemFilter,
  ItemStatePatch,
  RefreshResult,
} from './service.js';
export { BOOKMARK_EXPIRY_OPTIONS, DEFAULT_BOOKMARK_EXPIRY_DAYS, FEED_TYPES, FeedService } from './service.js';
export type { BytesFetcher, BytesFetchResult, Fetcher, FetchOptions, FetchResult } from './net.js';
export { FetchError, safeFetch, safeFetchBytes } from './net.js';
export { FeedImageCache } from './images.js';

export interface FeedsModule {
  service: FeedService;
  images: FeedImageCache;
  scheduler: FeedScheduler;
  routes: Router;
  /** Summary for the `Heute` cockpit: newest unread items per type plus expired bookmarks. */
  cockpit: { id: string; summary(now: Date): unknown };
}

/** Directory below `DATA_DIR` that caches feed pictures (not part of the backups). */
export const FEED_IMAGE_DIR = 'feed-images';

export function createFeedsModule(
  db: Db,
  config: FeedConfig,
  options: { dataDir: string; fetcher?: Fetcher; imageFetcher?: BytesFetcher },
): FeedsModule {
  const service = new FeedService(db, config, options.fetcher);
  const images = new FeedImageCache(path.join(options.dataDir, FEED_IMAGE_DIR), options.imageFetcher ?? safeFetchBytes, {
    allowPrivate: config.allowPrivateUrls,
    timeoutMs: config.fetchTimeoutMs,
  });
  return {
    service,
    images,
    scheduler: new FeedScheduler(service, config.refreshIntervalMs, images),
    routes: feedRoutes(service, images),
    cockpit: { id: 'feeds', summary: (now) => service.cockpitSummary(5, 5, now) },
  };
}
