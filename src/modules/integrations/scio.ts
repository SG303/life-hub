import type { Db } from '../../core/db.js';
import type { Fetcher } from '../feeds/index.js';
import { AppConnection, type AppReader, type AppSummary } from './connection.js';

const SCIO_MAX_DECKS = 8;

export interface ScioDeck {
  id: number;
  title: string;
  subject: string | null;
  /** Reviews due now plus new cards available today. */
  due: number;
  dueReviews: number;
  newAvailable: number;
  studyUrl: string;
}

export interface ScioData {
  dueToday: number;
  reviewsToday: number;
  dailyGoal: number;
  currentStreak: number;
  deckCount: number;
  /** Decks with due cards, most due first, at most `SCIO_MAX_DECKS`. */
  decks: ScioDeck[];
  decksUrl: string;
}

export type ScioSummary = AppSummary<ScioData>;

const count = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0);
const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

/** Read-only client for a Scio instance (github.com/SG303/scio): due flashcards per deck, streak and daily goal. */
export class ScioService extends AppConnection<ScioData> {
  constructor(db: Db, fetcher: Fetcher) {
    super(db, fetcher, { id: 'scio', name: 'Scio', cacheMs: 5 * 60_000 });
  }

  /** Tests an address without saving it; returns the number of decks found. */
  check(url: unknown, key?: string): Promise<{ deckCount: number }> {
    return this.probe(url, key, async (read) => {
      const decks = await read('/api/flashcards/decks');
      if (!Array.isArray(decks)) throw this.notThisApp();
      return { deckCount: decks.length };
    });
  }

  protected async load(read: AppReader, url: string): Promise<ScioData> {
    const [streak, decks, subjects] = await Promise.all([
      read('/api/flashcards/streak'),
      read('/api/flashcards/decks'),
      // Subject names are a nicety: without them the cards just show no subject.
      read('/api/subjects').catch(() => []),
    ]);
    return this.parse(url, streak, decks, subjects);
  }

  private parse(base: string, streakRaw: unknown, decksRaw: unknown, subjectsRaw: unknown): ScioData {
    const streak = record(streakRaw);
    if (!streak || !Array.isArray(decksRaw)) throw this.notThisApp();
    const subjects = new Map<number, string>();
    if (Array.isArray(subjectsRaw)) {
      for (const raw of subjectsRaw) {
        const subject = record(raw);
        if (subject && Number.isSafeInteger(subject.id) && typeof subject.title === 'string') {
          subjects.set(subject.id as number, subject.title.slice(0, 120));
        }
      }
    }
    const decks: ScioDeck[] = [];
    for (const raw of decksRaw) {
      const deck = record(raw);
      if (!deck || !Number.isSafeInteger(deck.id) || (deck.id as number) <= 0 || typeof deck.title !== 'string') continue;
      const dueReviews = count(deck.due_reviews);
      const newAvailable = count(deck.new_available);
      if (dueReviews + newAvailable === 0) continue;
      const id = deck.id as number;
      decks.push({
        id,
        title: deck.title.slice(0, 120),
        subject: Number.isSafeInteger(deck.subject_id) ? (subjects.get(deck.subject_id as number) ?? null) : null,
        due: dueReviews + newAvailable,
        dueReviews,
        newAvailable,
        studyUrl: `${base}/flashcards/${id}/study`,
      });
    }
    decks.sort((a, b) => b.due - a.due || a.title.localeCompare(b.title, 'de-CH'));
    return {
      dueToday: count(streak.due_today),
      reviewsToday: count(streak.reviews_today),
      dailyGoal: count(streak.daily_goal),
      currentStreak: count(streak.current_streak),
      deckCount: decksRaw.length,
      decks: decks.slice(0, SCIO_MAX_DECKS),
      decksUrl: `${base}/flashcards`,
    };
  }
}
