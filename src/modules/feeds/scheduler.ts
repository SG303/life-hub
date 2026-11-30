import { log } from '../../core/log.js';
import type { FeedImageCache } from './images.js';
import type { FeedService } from './service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Timers for the feed poller and the retention cleanup (items and their cached
 * pictures). On start it catches up
 * overdue sources and prunes once; afterwards it refreshes every
 * `intervalMs` and prunes daily. Overlap is prevented by `FeedService.refreshAll`.
 */
export class FeedScheduler {
  private readonly service: FeedService;
  private readonly intervalMs: number;
  private readonly images: FeedImageCache | undefined;
  private timers: NodeJS.Timeout[] = [];

  constructor(service: FeedService, intervalMs: number, images?: FeedImageCache) {
    this.service = service;
    this.intervalMs = intervalMs;
    this.images = images;
  }

  start(): void {
    this.prune();
    void this.refresh(true);
    this.timers.push(setInterval(() => void this.refresh(false), this.intervalMs));
    this.timers.push(setInterval(() => this.prune(), DAY_MS));
    for (const timer of this.timers) timer.unref();
  }

  stop(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
  }

  private async refresh(onlyDue: boolean): Promise<void> {
    try {
      const result = await this.service.refreshAll({ onlyDue });
      log.info('feeds refreshed', { ...result, onlyDue });
    } catch (error) {
      log.error('feed refresh crashed', { error: String(error) });
    }
  }

  private prune(): void {
    try {
      const result = this.service.pruneRetention();
      const images = this.images?.prune(this.service.imageSourcesInUse()) ?? 0;
      if (result.items || images) log.info('feed retention cleanup', { ...result, images });
    } catch (error) {
      log.error('feed retention cleanup failed', { error: String(error) });
    }
  }
}
