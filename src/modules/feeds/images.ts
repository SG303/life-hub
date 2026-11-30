import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { log } from '../../core/log.js';
import { FetchError, type BytesFetcher, type FetchOptions } from './net.js';

/** Largest picture accepted from a feed. */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Upper bound of the whole image cache; the oldest pictures go first. */
export const IMAGE_CACHE_MAX_BYTES = 500 * 1024 * 1024;
/** A picture that could not be fetched is not tried again before this. */
const RETRY_AFTER_MS = 60 * 60 * 1000;

const ACCEPT = 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.5';

export interface CachedImage {
  bytes: Buffer;
  contentType: string;
}

/**
 * Detects the picture format from its first bytes. Only raster formats a
 * browser shows as a plain image are accepted (no SVG, which can carry script).
 */
export function sniffImageType(bytes: Buffer): string | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  const ascii = (start: number, end: number) => bytes.subarray(start, end).toString('latin1');
  if (bytes.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif';
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length >= 12 && ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'image/avif';
  return undefined;
}

/**
 * Addresses to try for a picture, best first. SRF only lists 320 px wide
 * pictures in its feeds; the same picture exists at 1280 px.
 */
export function imageCandidates(url: string): string[] {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'www.srf.ch' && parsed.pathname.startsWith('/static/cms/images/')) {
      const upgraded = parsed.pathname.replace(/\/(\d+)ws\//, (match, width: string) => (Number(width) < 1280 ? '/1280ws/' : match));
      if (upgraded !== parsed.pathname) {
        parsed.pathname = upgraded;
        return [parsed.toString(), url];
      }
    }
  } catch {
    // An invalid address is tried as is and fails there.
  }
  return [url];
}

function cacheKey(url: string): string {
  return createHash('sha256').update(url).digest('hex');
}

export interface ImageCacheOptions {
  allowPrivate: boolean;
  timeoutMs: number;
  maxBytes?: number;
  maxCacheBytes?: number;
}

/**
 * Fetches feed pictures on first use and keeps them on disk, so browsers only
 * ever load pictures from Life Hub itself. Files are named by the hash of the
 * original URL; their format is detected again when served.
 */
export class FeedImageCache {
  private readonly dir: string;
  private readonly fetcher: BytesFetcher;
  private readonly options: Required<ImageCacheOptions>;
  private readonly inflight = new Map<string, Promise<CachedImage | undefined>>();
  private readonly failedAt = new Map<string, number>();
  private totalBytes: number | undefined;

  constructor(dir: string, fetcher: BytesFetcher, options: ImageCacheOptions) {
    this.dir = dir;
    this.fetcher = fetcher;
    this.options = { maxBytes: IMAGE_MAX_BYTES, maxCacheBytes: IMAGE_CACHE_MAX_BYTES, ...options };
  }

  /** Returns the picture for `url` from disk or fetches it; `undefined` if it is unavailable. */
  get(url: string, now = Date.now()): Promise<CachedImage | undefined> {
    const key = cacheKey(url);
    const cached = this.read(key);
    if (cached) return Promise.resolve(cached);
    const failed = this.failedAt.get(key);
    if (failed !== undefined && now - failed < RETRY_AFTER_MS) return Promise.resolve(undefined);
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this.fetchAndStore(url, key, now).finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    return pending;
  }

  /** Deletes cached pictures whose original URL is no longer in `inUse` (and leftovers of interrupted writes). */
  prune(inUse: Set<string>): number {
    const keep = new Set([...inUse].map(cacheKey));
    let removed = 0;
    try {
      for (const name of fs.readdirSync(this.dir)) if (name.endsWith('.tmp')) fs.rmSync(path.join(this.dir, name), { force: true });
    } catch {
      // No cache directory yet.
    }
    for (const file of this.files()) {
      if (keep.has(file.name)) continue;
      this.remove(file.name, file.size);
      removed++;
    }
    return removed;
  }

  private read(key: string): CachedImage | undefined {
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(path.join(this.dir, key));
    } catch {
      return undefined;
    }
    const contentType = sniffImageType(bytes);
    return contentType ? { bytes, contentType } : undefined;
  }

  private async fetchAndStore(url: string, key: string, now: number): Promise<CachedImage | undefined> {
    for (const candidate of imageCandidates(url)) {
      const image = await this.fetchOne(candidate);
      if (!image) continue;
      this.store(key, image.bytes);
      this.failedAt.delete(key);
      return image;
    }
    this.failedAt.set(key, now);
    return undefined;
  }

  private async fetchOne(url: string): Promise<CachedImage | undefined> {
    const options: FetchOptions = {
      allowPrivate: this.options.allowPrivate,
      timeoutMs: this.options.timeoutMs,
      maxBytes: this.options.maxBytes,
      headers: { Accept: ACCEPT },
    };
    try {
      const response = await this.fetcher(url, options);
      if (response.status < 200 || response.status >= 300) return undefined;
      const contentType = sniffImageType(response.bytes);
      if (!contentType || response.bytes.length > this.options.maxBytes) return undefined;
      return { bytes: response.bytes, contentType };
    } catch (error) {
      log.warn('feed image fetch failed', { reason: error instanceof FetchError ? error.reason : 'error' });
      return undefined;
    }
  }

  private store(key: string, bytes: Buffer): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const target = path.join(this.dir, key);
      const temp = `${target}.${process.pid}.tmp`;
      fs.writeFileSync(temp, bytes);
      fs.renameSync(temp, target);
      this.totalBytes =
        this.totalBytes === undefined ? this.files().reduce((sum, file) => sum + file.size, 0) : this.totalBytes + bytes.length;
      if (this.totalBytes > this.options.maxCacheBytes) this.evict();
    } catch (error) {
      log.warn('feed image could not be cached', { error: String(error) });
    }
  }

  /** Removes the oldest pictures until the cache fits its limit again. */
  private evict(): void {
    const files = this.files().sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = files.reduce((sum, file) => sum + file.size, 0);
    for (const file of files) {
      if (total <= this.options.maxCacheBytes) break;
      this.remove(file.name, file.size);
      total -= file.size;
    }
    this.totalBytes = total;
  }

  private remove(name: string, size: number): void {
    try {
      fs.unlinkSync(path.join(this.dir, name));
      if (this.totalBytes !== undefined) this.totalBytes -= size;
    } catch {
      // Already gone.
    }
  }

  private files(): { name: string; size: number; mtimeMs: number }[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    return names.flatMap((name) => {
      if (!/^[0-9a-f]{64}$/.test(name)) return [];
      try {
        const stat = fs.statSync(path.join(this.dir, name));
        return [{ name, size: stat.size, mtimeMs: stat.mtimeMs }];
      } catch {
        return [];
      }
    });
  }
}
