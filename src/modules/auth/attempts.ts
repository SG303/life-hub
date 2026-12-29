const MAX_FAILURES = 5;
const LOCK_MS = 60_000;
/** Failed attempts older than this are forgotten. */
const FORGET_MS = 15 * 60_000;
/** Upper bound for tracked keys, so a flood of addresses or names cannot fill the memory. */
const MAX_KEYS = 10_000;

/** Slows down guessing (in memory): five wrong attempts lock a key for a minute. */
export class Attempts {
  /** In insertion order, oldest attempt first. */
  private readonly failures = new Map<string, { count: number; lockedUntil: number; last: number }>();

  /**
   * Counts an attempt under every key before the secret is checked, so parallel requests cannot
   * slip past the limit. Returns the seconds until the next attempt is allowed (and counts
   * nothing), or 0. After a correct secret, `clear` takes the attempt back.
   */
  take(keys: string[], now = Date.now()): number {
    const wait = Math.max(0, ...keys.map((key) => this.lockedFor(key, now)));
    if (wait) return wait;
    for (const key of keys) {
      const entry = this.failures.get(key) ?? { count: 0, lockedUntil: 0, last: 0 };
      entry.count++;
      entry.last = now;
      if (entry.count >= MAX_FAILURES) {
        entry.count = 0;
        entry.lockedUntil = now + LOCK_MS;
      }
      this.failures.delete(key);
      this.failures.set(key, entry);
    }
    for (const key of this.failures.keys()) {
      if (this.failures.size <= MAX_KEYS) break;
      this.failures.delete(key);
    }
    return 0;
  }

  clear(keys: string[]): void {
    for (const key of keys) this.failures.delete(key);
  }

  private lockedFor(key: string, now: number): number {
    const entry = this.failures.get(key);
    if (!entry) return 0;
    const left = entry.lockedUntil - now;
    if (left > 0) return Math.ceil(left / 1000);
    if (entry.lockedUntil || now - entry.last > FORGET_MS) this.failures.delete(key);
    return 0;
  }
}
