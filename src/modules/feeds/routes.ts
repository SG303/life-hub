import { say } from '../../core/messages.js';
import { HttpError, Router, input, reply, streamReply } from '../../core/http.js';
import type { FeedImageCache } from './images.js';
import { OPML_MAX_BYTES } from './opml.js';
import {
  BOOKMARK_EXPIRY_OPTIONS,
  FEED_TYPES,
  type BookmarkExpiryDays,
  type FeedService,
  type FeedType,
  type ItemStatePatch,
} from './service.js';

function feedType(value: unknown): FeedType | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (!FEED_TYPES.includes(value as FeedType)) throw new HttpError(400, 'invalid_field', say('invalid_type'));
  return value as FeedType;
}

function bookmarkExpiryDays(value: unknown): BookmarkExpiryDays {
  if (value === null) return null;
  if (typeof value === 'number' && BOOKMARK_EXPIRY_OPTIONS.includes(value as BookmarkExpiryDays)) {
    return value as BookmarkExpiryDays;
  }
  throw new HttpError(400, 'invalid_field', say('invalid_expiry_days'));
}

function bookmarkExpiryPatch(value: unknown): ItemStatePatch['bookmarkExpiry'] {
  if (value === undefined) return undefined;
  if (value === null || value === 'extend' || value === 'permanent') return value;
  if (typeof value === 'string' && value.length <= 64) return value;
  throw new HttpError(400, 'invalid_field', say('field_not_valid', { field: 'bookmarkExpiry' }));
}

/** Optional: skip sources tried within this many seconds (sent when the app is opened). */
function refreshMaxAge(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 86_400) {
    throw new HttpError(400, 'invalid_field', say('field_not_valid', { field: 'maxAge' }));
  }
  return value * 1000;
}

export function feedRoutes(feeds: FeedService, images: FeedImageCache): Router {
  return new Router()
    .get('/settings', () => feeds.getBookmarkSettings(), 'read')
    .patch('/settings', ({ body }) => {
      const data = input.object(body);
      return feeds.setBookmarkSettings({ bookmarkExpiryDays: bookmarkExpiryDays(data.bookmarkExpiryDays) });
    })
    .get('/sources', () => ({ items: feeds.listSources(), refreshing: feeds.isRefreshing }), 'read')
    .post('/sources', async ({ body }) => {
      const data = input.object(body);
      const source = await feeds.addSource({
        url: input.string(data.url, 'url', 2000, true)!,
        type: feedType(data.type),
        title: input.string(data.title, 'title', 200),
      });
      return reply(201, source);
    }, 'write')
    .patch('/sources/:id', async ({ params, body }) => {
      const data = input.object(body);
      return feeds.updateSource(input.id(params.id), {
        title: input.string(data.title, 'title', 200),
        type: feedType(data.type),
        url: input.string(data.url, 'url', 2000),
      });
    }, 'write')
    .delete('/sources/:id', ({ params }) => {
      feeds.deleteSource(input.id(params.id));
      return reply(204);
    }, 'write')
    .post('/opml', ({ body }) => {
      const data = input.object(body);
      const result = feeds.importOpml(input.string(data.opml, 'opml', OPML_MAX_BYTES, true)!);
      if (result.added > 0) void feeds.refreshAll({ onlyDue: true });
      return result;
    }, 'write')
    .post('/refresh', ({ body }) => feeds.refreshAll({ maxAgeMs: refreshMaxAge(input.object(body ?? {}).maxAgeSeconds) }), 'write')
    .get('/items', ({ query }) => {
      const source = query.get('source');
      const offset = Number(query.get('offset') ?? 0);
      return feeds.listItems({
        type: feedType(query.get('type')),
        unread: query.get('unread') === '1',
        bookmarked: query.get('bookmarked') === '1',
        expiredBookmarks: query.get('expired') === '1',
        sourceId: source ? input.id(source) : undefined,
        query: query.get('q')?.slice(0, 200) || undefined,
        limit: input.limit(query.get('limit'), 50, 200),
        offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
      });
    }, 'read')
    .post('/items/mark-read', ({ body }) => ({ updated: feeds.markAllRead(feedType(input.object(body).type)) }), 'write')
    .get('/items/:id', ({ params }) => feeds.requireItem(input.id(params.id)), 'read')
    .get('/items/:id/image', async ({ params }) => {
      const source = feeds.itemImageSource(input.id(params.id));
      const image = source ? await images.get(source) : undefined;
      if (!image) throw new HttpError(404, 'image_unavailable');
      return streamReply((_req, res) => {
        res.writeHead(200, {
          'Content-Type': image.contentType,
          'Content-Length': image.bytes.length,
          'Cache-Control': 'private, max-age=86400',
        });
        res.end(image.bytes);
      });
    }, 'read')
    .patch('/items/:id', ({ params, body }) => {
      const data = input.object(body);
      return feeds.setItemState(input.id(params.id), {
        read: input.boolean(data.read, 'read'),
        bookmarked: input.boolean(data.bookmarked, 'bookmarked'),
        bookmarkExpiry: bookmarkExpiryPatch(data.bookmarkExpiry),
      });
    }, 'write');
}
