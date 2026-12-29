import type { Db } from '../../core/db.js';
import { civilToday } from '../../core/time.js';
import type { Fetcher } from '../feeds/index.js';
import { AppConnection, type AppReader, type AppSettings, type AppSettingsPatch, type AppSummary } from './connection.js';

/** What is due shows on the first days of its month: the point is to see when larger amounts come up. */
const HINT_DAYS = 7;
/** Up to this many names are listed; with more, the first two and how many follow. */
const NAMES_MAX = 3;
const NAME_LENGTH = 80;
/** While Batzen is unreachable, its last answer is of use this long. */
const STALE_MS = 24 * 60 * 60_000;

export interface BatzenData {
  /** Names, never amounts; null outside the first days of the month or with nothing due. */
  due: { month: string; names: string[]; more: number } | null;
  checkInDue: boolean;
  /** Pages of Batzen to open. */
  url: string;
  checkInUrl: string;
}

export type BatzenSummary = AppSummary<BatzenData>;

/** Kept in memory only, so nothing of it reaches the database or its backups. */
interface Answer {
  bills: { name: string; month: string }[];
  checkInDue: boolean;
  url: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Read-only client for a Batzen instance (github.com/SG303/batzen): what is due this month and whether a check-in is. */
export class BatzenService {
  private readonly connection: BatzenConnection;
  private readonly timeZone: string;

  constructor(db: Db, fetcher: Fetcher, timeZone: string) {
    this.connection = new BatzenConnection(db, fetcher);
    this.timeZone = timeZone;
  }

  getSettings(): AppSettings {
    return this.connection.getSettings();
  }

  setSettings(patch: AppSettingsPatch): AppSettings {
    return this.connection.setSettings(patch);
  }

  /** Tests an address and key without saving them. */
  async check(url: unknown, key?: string): Promise<{ ok: true }> {
    await this.connection.check(url, key);
    return { ok: true };
  }

  /** What `Heute` shows now; the day counts at the time of asking, not when Batzen answered. */
  async summary(now: Date = new Date()): Promise<BatzenSummary> {
    const summary = await this.connection.summary(now);
    if (!summary.enabled) return summary;
    const { data, updatedAt } = summary;
    const tooOld = summary.state === 'error' && updatedAt !== null && now.getTime() - Date.parse(updatedAt) > STALE_MS;
    return { ...summary, data: data && !tooOld ? this.view(data, now) : null };
  }

  private view({ bills, checkInDue, url }: Answer, now: Date): BatzenData {
    const today = civilToday(this.timeZone, now);
    const month = today.slice(0, 7);
    // By their own month: an answer from before midnight must not name last month's as due.
    const names = Number(today.slice(8)) <= HINT_DAYS ? bills.filter((bill) => bill.month === month).map((bill) => bill.name) : [];
    const shown = names.length <= NAMES_MAX ? names : names.slice(0, NAMES_MAX - 1);
    return {
      due: names.length ? { month, names: shown, more: names.length - shown.length } : null,
      checkInDue,
      url: `${url}/`,
      checkInUrl: `${url}/check-in`,
    };
  }
}

class BatzenConnection extends AppConnection<Answer> {
  constructor(db: Db, fetcher: Fetcher) {
    // A minute, so a check-in that was just made disappears soon.
    super(db, fetcher, { id: 'batzen', name: 'Batzen', cacheMs: 60_000 });
  }

  check(url: unknown, key?: string): Promise<Answer> {
    return this.probe(url, key, (read) => this.load(read, ''));
  }

  protected async load(read: AppReader, url: string): Promise<Answer> {
    const [bills, checkIn] = await Promise.all([read('/api/v1/bills?months=1'), read('/api/v1/check-in')]);
    if (!isRecord(bills) || !Array.isArray(bills.bills) || !isRecord(checkIn) || typeof checkIn.due !== 'boolean') throw this.notThisApp();
    return {
      // Batzen sends the amounts along; they are dropped here and go nowhere.
      bills: bills.bills.flatMap((bill: unknown) =>
        isRecord(bill) && typeof bill.name === 'string' && bill.name.trim() && typeof bill.month === 'string'
          ? [{ name: bill.name.trim().slice(0, NAME_LENGTH), month: bill.month }]
          : [],
      ),
      checkInDue: checkIn.due,
      url,
    };
  }
}
