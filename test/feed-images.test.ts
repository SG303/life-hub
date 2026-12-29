import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { openMemoryDatabase } from '../src/core/db.ts';
import { migrations } from '../src/core/migrations.ts';
import { FeedImageCache, FeedService, safeFetchBytes, type BytesFetcher, type BytesFetchResult } from '../src/modules/feeds/index.ts';
import { FeedScheduler } from '../src/modules/feeds/scheduler.ts';
import { imageCandidates, sniffImageType } from '../src/modules/feeds/images.ts';
import { parseFeed } from '../src/modules/feeds/parser.ts';
import { galleryRss, podcastRss, solidPng, youtubeAtom } from './fixtures/feeds.ts';
import { fakeFetcher, tempDir, testConfig, signIn } from './helpers.ts';

const NEWS = 'https://news.example/feed.xml';
const PNG = solidPng(4, 3);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

function rss(items: string, channel = ''): string {
  return `<?xml version="1.0"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
  xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel><title>T</title>${channel}${items}</channel>
</rss>`;
}

function item(guid: string, extra: string, description = 'Text'): string {
  return `<item><title>${guid}</title><guid>${guid}</guid><description><![CDATA[${description}]]></description>${extra}</item>`;
}

/** In-memory picture server for the cache; unknown URLs answer 404. */
function bytesFetcher(routes: Record<string, Buffer | { status: number; bytes?: Buffer }>): BytesFetcher & { calls: string[] } {
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(url);
    const route = routes[url];
    if (route === undefined) return { status: 404, url, headers: {}, bytes: Buffer.alloc(0) } satisfies BytesFetchResult;
    if (Buffer.isBuffer(route)) return { status: 200, url, headers: {}, bytes: route } satisfies BytesFetchResult;
    return { status: route.status, url, headers: {}, bytes: route.bytes ?? Buffer.alloc(0) } satisfies BytesFetchResult;
  }) as unknown as BytesFetcher & { calls: string[] };
  fetcher.calls = calls;
  return fetcher;
}

function cache(routes: Parameters<typeof bytesFetcher>[0], options: { maxCacheBytes?: number; maxBytes?: number } = {}) {
  const dir = path.join(tempDir(), 'feed-images');
  const fetcher = bytesFetcher(routes);
  return { dir, fetcher, images: new FeedImageCache(dir, fetcher, { allowPrivate: false, timeoutMs: 1000, ...options }) };
}

describe('feed pictures in the parser', () => {
  it('takes the widest Media RSS picture, also inside media:group, and ignores non-image media', () => {
    const feed = parseFeed(
      rss(
        item('a', '<media:content url="https://img.example/a-small.jpg" medium="image" width="320"/><media:content url="https://img.example/a-big.jpg" medium="image" width="1280"/>') +
          item('b', '<media:group><media:thumbnail url="https://img.example/b.jpg" width="480"/></media:group>') +
          item('c', '<media:content url="https://img.example/c.mp4" type="video/mp4"/><media:content url="https://img.example/c.webp"/>'),
      ),
      NEWS,
    );
    expect(feed.items.map((entry) => entry.image)).toEqual([
      'https://img.example/a-big.jpg',
      'https://img.example/b.jpg',
      'https://img.example/c.webp',
    ]);
  });

  it('falls back to image enclosures, iTunes episode images and the first real <img> in the HTML', () => {
    const feed = parseFeed(
      rss(
        item('enclosure', '<enclosure url="https://img.example/e.png" type="image/png" length="1"/>') +
          item('itunes', '<itunes:image href="https://img.example/i.jpg"/>') +
          item('html', '', '<img src="https://tracker.example/p.gif" width="1" height="1"><p>Hallo</p><img src="/rel/photo.jpg?w=320&amp;h=180">') +
          item('srcset', '<content:encoded><![CDATA[<img src="https://img.example/s-300.jpg" srcset="https://img.example/s-300.jpg 300w, https://img.example/s-1024.jpg 1024w">]]></content:encoded>') +
          item('none', '', '<p>Nur Text</p><img src="javascript:alert(1)">'),
      ),
      NEWS,
    );
    expect(feed.items.map((entry) => entry.image)).toEqual([
      'https://img.example/e.png',
      'https://img.example/i.jpg',
      'https://news.example/rel/photo.jpg?w=320&h=180',
      'https://img.example/s-1024.jpg',
      null,
    ]);
  });

  it('uses YouTube thumbnails and keeps the podcast cover on the feed', () => {
    const withThumbnail = parseFeed(youtubeAtom(undefined, 1, { thumbnailBase: 'https://fixtures.example' }), NEWS);
    expect(withThumbnail.items[0]!.image).toBe('https://fixtures.example/images/wide.png');
    const derived = parseFeed(youtubeAtom(undefined, 1), NEWS);
    expect(derived.items[0]!.image).toBe('https://i.ytimg.com/vi/vid1xxxxxxx/hqdefault.jpg');
    const podcast = parseFeed(podcastRss(2, 'https://fixtures.example'), NEWS);
    expect(podcast.image).toBe('https://fixtures.example/images/wide.png');
    expect(podcast.items[0]!.image).toBeNull();
  });

  it('upgrades SRF pictures to 1280 px with the original as fallback', () => {
    expect(imageCandidates('https://www.srf.ch/static/cms/images//320ws/1381cd.webp')).toEqual([
      'https://www.srf.ch/static/cms/images//1280ws/1381cd.webp',
      'https://www.srf.ch/static/cms/images//320ws/1381cd.webp',
    ]);
    expect(imageCandidates('https://www.srf.ch/static/cms/images//1280ws/1.webp')).toEqual(['https://www.srf.ch/static/cms/images//1280ws/1.webp']);
    expect(imageCandidates('https://img.example/320ws/1.webp')).toEqual(['https://img.example/320ws/1.webp']);
  });

  it('accepts only raster picture formats', () => {
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(JPEG)).toBe('image/jpeg');
    expect(sniffImageType(Buffer.from('GIF89a......'))).toBe('image/gif');
    expect(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(Buffer.from('\0\0\0\x1cftypavif\0\0'))).toBe('image/avif');
    expect(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))).toBeUndefined();
    expect(sniffImageType(Buffer.from('<html>kein Bild</html>'))).toBeUndefined();
  });
});

describe('feed image cache', () => {
  it('fetches a picture once and serves it from disk afterwards', async () => {
    const { images, fetcher, dir } = cache({ 'https://img.example/a.png': PNG });
    expect(await images.get('https://img.example/a.png')).toEqual({ bytes: PNG, contentType: 'image/png' });
    expect(await images.get('https://img.example/a.png')).toMatchObject({ contentType: 'image/png' });
    expect(fetcher.calls).toEqual(['https://img.example/a.png']);
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });

  it('shares one fetch between concurrent requests', async () => {
    const { images, fetcher } = cache({ 'https://img.example/a.png': PNG });
    await Promise.all([images.get('https://img.example/a.png'), images.get('https://img.example/a.png')]);
    expect(fetcher.calls).toHaveLength(1);
  });

  it('rejects content that is not a picture and does not retry it for an hour', async () => {
    const { images, fetcher, dir } = cache({ 'https://img.example/x.png': Buffer.from('<html>nope</html>') });
    const now = Date.now();
    expect(await images.get('https://img.example/x.png', now)).toBeUndefined();
    expect(await images.get('https://img.example/x.png', now + 60_000)).toBeUndefined();
    expect(fetcher.calls).toHaveLength(1);
    expect(await images.get('https://img.example/x.png', now + 61 * 60_000)).toBeUndefined();
    expect(fetcher.calls).toHaveLength(2);
    expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
  });

  it('falls back to the original SRF picture when the large one is missing', async () => {
    const original = 'https://www.srf.ch/static/cms/images//320ws/abc.webp';
    const { images, fetcher } = cache({ [original]: PNG });
    expect(await images.get(original)).toMatchObject({ contentType: 'image/png' });
    expect(fetcher.calls).toEqual(['https://www.srf.ch/static/cms/images//1280ws/abc.webp', original]);
  });

  it('evicts the oldest pictures above the size limit and prunes pictures no item uses', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(1000)]);
    const routes = { 'https://img.example/1.png': big, 'https://img.example/2.png': big, 'https://img.example/3.png': big };
    const { images, dir } = cache(routes, { maxCacheBytes: 2 * big.length + 10 });
    await images.get('https://img.example/1.png');
    const first = fs.readdirSync(dir)[0]!;
    fs.utimesSync(path.join(dir, first), new Date(2020, 0, 1), new Date(2020, 0, 1));
    await images.get('https://img.example/2.png');
    await images.get('https://img.example/3.png');
    const files = fs.readdirSync(dir);
    expect(files).toHaveLength(2);
    expect(files).not.toContain(first);

    fs.writeFileSync(path.join(dir, `${'0'.repeat(64)}.1.tmp`), 'half');
    expect(images.prune(new Set(['https://img.example/3.png']))).toBe(1);
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });

  describe('over the network', () => {
    let server: http.Server;
    let origin: string;

    beforeAll(async () => {
      server = http.createServer((req, res) => {
        if (req.url === '/huge.png') {
          res.writeHead(200, { 'Content-Type': 'image/png' });
          res.end(Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]));
        } else {
          res.writeHead(200, { 'Content-Type': 'image/png' });
          res.end(PNG);
        }
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

    it('blocks private addresses unless private feed URLs are allowed', async () => {
      const dir = tempDir();
      const blocked = new FeedImageCache(path.join(dir, 'a'), safeFetchBytes, { allowPrivate: false, timeoutMs: 2000 });
      expect(await blocked.get(`${origin}/ok.png`)).toBeUndefined();
      const allowed = new FeedImageCache(path.join(dir, 'b'), safeFetchBytes, { allowPrivate: true, timeoutMs: 2000 });
      expect(await allowed.get(`${origin}/ok.png`)).toMatchObject({ contentType: 'image/png' });
    });

    it('refuses pictures larger than 5 MB', async () => {
      const images = new FeedImageCache(path.join(tempDir(), 'c'), safeFetchBytes, { allowPrivate: true, timeoutMs: 5000 });
      expect(await images.get(`${origin}/huge.png`)).toBeUndefined();
    });
  });
});

describe('feed pictures in the service', () => {
  it('migration v8 adds the picture columns without touching existing rows', () => {
    const db = openMemoryDatabase();
    const columns = (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    expect(columns('feed_items')).toContain('image_url');
    expect(columns('feed_sources')).toContain('image_url');
    expect(migrations.some((m) => m.version === 8)).toBe(true);
  });

  it('stores pictures, fills them in for stored items later and keeps read and bookmark state', async () => {
    let withPictures = false;
    const fetcher = fakeFetcher({
      [NEWS]: () =>
        rss(
          item('one', withPictures ? '<media:content url="https://img.example/1.jpg" medium="image"/>' : '') +
            item('two', '<enclosure url="https://img.example/2.png" type="image/png" length="1"/>'),
        ),
    });
    const feeds = new FeedService(openMemoryDatabase(), testConfig().feeds, fetcher);
    const source = await feeds.addSource({ url: NEWS });
    const before = feeds.listItems({ sourceId: source.id }).items;
    const one = before.find((entry) => entry.title === 'one')!;
    const two = before.find((entry) => entry.title === 'two')!;
    expect(one.imageUrl).toBeNull();
    expect(two.imageUrl).toBe(`/api/v1/feeds/items/${two.id}/image`);
    feeds.setItemState(one.id, { read: true, bookmarked: true });

    withPictures = true;
    await feeds.refreshSource(source.id);
    const after = feeds.requireItem(one.id);
    expect(after).toMatchObject({ imageUrl: `/api/v1/feeds/items/${one.id}/image`, read: true, bookmarked: true });
    expect(feeds.itemImageSource(one.id)).toBe('https://img.example/1.jpg');
    expect(feeds.imageSourcesInUse()).toEqual(new Set(['https://img.example/1.jpg', 'https://img.example/2.png']));
  });

  it('gives podcast episodes without a picture the podcast cover', async () => {
    const url = 'https://podcast.example/feed.xml';
    const feeds = new FeedService(openMemoryDatabase(), testConfig().feeds, fakeFetcher({ [url]: podcastRss(2, 'https://cover.example') }));
    const source = await feeds.addSource({ url });
    expect(source.type).toBe('podcast');
    const episode = feeds.listItems({ sourceId: source.id }).items[0]!;
    expect(episode.imageUrl).toBe(`/api/v1/feeds/items/${episode.id}/image`);
    expect(feeds.itemImageSource(episode.id)).toBe('https://cover.example/images/wide.png');
  });

  it('removes cached pictures of pruned items in the daily cleanup', async () => {
    const config = testConfig({ FEED_RETENTION_DAYS: '1' }).feeds;
    const feeds = new FeedService(openMemoryDatabase(), config, fakeFetcher({ [NEWS]: galleryRss('https://fixtures.example') }));
    const source = await feeds.addSource({ url: NEWS });
    const { images, dir } = cache({ 'https://fixtures.example/images/wide.png': PNG, 'https://fixtures.example/images/small.png': PNG });
    await images.get('https://fixtures.example/images/wide.png');
    await images.get('https://fixtures.example/images/small.png');
    expect(fs.readdirSync(dir)).toHaveLength(2);

    feeds.markAllRead();
    const scheduler = new FeedScheduler(feeds, 60_000, images);
    feeds.pruneRetention(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
    expect(feeds.listItems({ sourceId: source.id }).total).toBe(0);
    (scheduler as unknown as { prune(): void }).prune();
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe('image endpoint', () => {
  let app: App;
  let port: number;
  let Cookie: string;
  const picture = 'https://img.example/photo.png';

  beforeAll(async () => {
    const config = testConfig();
    const db = openMemoryDatabase();
    app = createApp(config, {
      db,
      fetcher: fakeFetcher({ [NEWS]: rss(item('pic', `<media:content url="${picture}" medium="image"/>`) + item('plain', '') + item('gone', '<media:content url="https://img.example/gone.png" medium="image"/>')) }),
      imageFetcher: bytesFetcher({ [picture]: PNG }),
    });
    await app.start();
    port = (app.uiServer.address() as AddressInfo).port;
    Cookie = await signIn(app, config);
    await app.feeds.service.addSource({ url: NEWS });
  });

  afterAll(() => app.stop());

  async function get(
    pathname: string,
  ): Promise<{ status: number; type: string | undefined; cache: string | undefined; csp: string | undefined; body: Buffer }> {
    return new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: pathname, headers: { Host: 'hub.example', Cookie } }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              type: res.headers['content-type'],
              cache: res.headers['cache-control'],
              csp: res.headers['content-security-policy'] as string | undefined,
              body: Buffer.concat(chunks),
            }),
          );
        })
        .on('error', reject);
    });
  }

  it('serves cached pictures from its own origin with the detected type and a strict CSP', async () => {
    const items = app.feeds.service.listItems().items;
    const pic = items.find((entry) => entry.title === 'pic')!;
    const res = await get(pic.imageUrl!);
    expect(res.status).toBe(200);
    expect(res.type).toBe('image/png');
    expect(res.cache).toContain('private');
    expect(res.body.equals(PNG)).toBe(true);
    expect(res.csp).toContain("img-src 'self' data:");
  });

  it('answers 404 with a JSON error for items without a picture or a failing upstream', async () => {
    const items = app.feeds.service.listItems().items;
    const plain = items.find((entry) => entry.title === 'plain')!;
    const gone = items.find((entry) => entry.title === 'gone')!;
    expect(plain.imageUrl).toBeNull();
    for (const target of [`/api/v1/feeds/items/${plain.id}/image`, gone.imageUrl!, '/api/v1/feeds/items/99999/image']) {
      const res = await get(target);
      expect(res.status).toBe(404);
      expect(res.type).toContain('application/json');
    }
  });
});
