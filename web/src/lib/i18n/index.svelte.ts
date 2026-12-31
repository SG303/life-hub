import type { Message } from '../../../../src/core/messages';
import { de, type Texts } from './de';
import { en } from './en';
import { englishText } from './messages';

/*
 * Reading a text reads the language, so whatever shows one draws it again when the language
 * changes. Nothing is mounted again: what is being typed stays. A text read only once, for example
 * in a constant at module level or into a state, would keep its language: read it where it is
 * shown, or keep a function there.
 */

export type Language = 'de' | 'en';

export const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'de', label: 'Deutsch' }, // every language under its own name
  { value: 'en', label: 'English' },
];

const texts: Record<Language, Texts> = { de, en };

/** Own name per app: cookies are shared between all ports of a host. Read by `src/core/language.ts`. */
const COOKIE = 'life_hub_lang';
const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

// The server has put the language into the page, so the first text already is in the right one.
const page = typeof document === 'undefined' ? undefined : document;
const current = $state({ language: (page?.documentElement.lang.startsWith('en') ? 'en' : 'de') as Language });

/** The texts of the current language by area, for example `tr.common.save`. */
export const tr = new Proxy(de, { get: (_, area) => texts[current.language][area as keyof Texts] });

export const language = () => current.language;

function remember(choice: Language): void {
  document.cookie = `${COOKIE}=${choice}; path=/; max-age=${MAX_AGE_SECONDS}; samesite=lax`;
}

/** This device's language. */
export function setLanguage(choice: Language): void {
  current.language = choice;
  document.documentElement.lang = tr.locale;
  remember(choice);
}

/** At the start: a choice that is used does not expire. */
export function renewLanguage(): void {
  if (document.cookie.split('; ').some((cookie) => cookie.startsWith(`${COOKIE}=`))) remember(current.language);
}

/** A message of the server; `german` is its own text, also the only one for what was stored before there were codes. */
export function serverText(german: string, message: Message | null | undefined): string {
  return (current.language === 'en' && message && englishText(message)) || german;
}
