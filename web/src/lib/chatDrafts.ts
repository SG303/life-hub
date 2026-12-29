/**
 * Unsent chat messages, one per chat, kept on this device so switching views (or
 * Android closing the app) does not lose them. Text only; attachments are not kept.
 */

const KEY = 'life-hub.chat-drafts';
const MAX_DRAFTS = 20;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

function store(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function parseDrafts(raw: string | null): [string, string][] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is [string, string] =>
        Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && typeof entry[1] === 'string',
    );
  } catch {
    return [];
  }
}

/** `key` is the chat id, the context of a new chat, or `neu`. */
export function readDraft(key: string, storage = store()): string {
  try {
    return parseDrafts(storage?.getItem(KEY) ?? null).find(([id]) => id === key)?.[1] ?? '';
  } catch {
    return '';
  }
}

export function hasDrafts(storage = store()): boolean {
  try {
    return parseDrafts(storage?.getItem(KEY) ?? null).length > 0;
  } catch {
    return false;
  }
}

/** When signing out: what was typed is private. */
export function clearDrafts(storage = store()): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    // Nothing was stored then.
  }
}

/** An empty text removes the draft; the oldest ones go first when there are too many. */
export function writeDraft(key: string, text: string, storage = store()): void {
  try {
    const others = parseDrafts(storage?.getItem(KEY) ?? null).filter(([id]) => id !== key);
    const next = text.trim() ? [...others, [key, text] as [string, string]].slice(-MAX_DRAFTS) : others;
    if (next.length) storage?.setItem(KEY, JSON.stringify(next));
    else storage?.removeItem(KEY);
  } catch {
    // Private mode, blocked or full storage: the draft lives only in the composer.
  }
}
