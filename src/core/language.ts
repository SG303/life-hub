import type { IncomingMessage } from 'node:http';
import type { Db } from './db.js';

/** Languages of the web app. The API itself answers in German with codes (see messages.ts). */
const LANGUAGES = ['de', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Row in `app_settings` that only installations have which never were German only. */
const DEFAULT_KEY = 'default_language';

/** For a new database: without a choice, the language follows the browser. */
export function followBrowser(db: Db): void {
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?)').run(DEFAULT_KEY, 'browser');
}

/** Installations from before there was a choice stay German until someone chooses. */
export function followsBrowser(db: Db): boolean {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(DEFAULT_KEY) as { value: string } | undefined;
  return row?.value === 'browser';
}

const isLanguage = (value: string | undefined): value is Language => LANGUAGES.includes(value as Language);

/** The first language of the browser that the app speaks, by the weights of `Accept-Language`. */
function browserLanguage(header: string | undefined): Language | undefined {
  return (header ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.trim().toLowerCase().split(';');
      const weight = params.map((param) => /^\s*q=([\d.]+)\s*$/.exec(param)?.[1]).find(Boolean);
      return { language: tag.split('-')[0], q: weight === undefined ? 1 : Number(weight) };
    })
    .filter(({ q }) => q > 0)
    .sort((a, b) => b.q - a.q)
    .map(({ language }) => language)
    .find(isLanguage);
}

/** The choice of this device (cookie, written by `web/src/lib/i18n`), otherwise the browser's language, otherwise German. */
export function requestLanguage(req: IncomingMessage, byBrowser: boolean): Language {
  const chosen = /(?:^|;)\s*life_hub_lang=(\w+)/.exec(req.headers.cookie ?? '')?.[1];
  if (isLanguage(chosen)) return chosen;
  return (byBrowser && browserLanguage(req.headers['accept-language'])) || 'de';
}
