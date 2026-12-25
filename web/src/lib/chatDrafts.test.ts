import { describe, expect, it } from 'vitest';
import { parseDrafts, readDraft, writeDraft } from './chatDrafts';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    size: () => data.size,
  };
}

describe('chat drafts', () => {
  it('keeps one text per chat and forgets it once it is empty', () => {
    const storage = memory();
    writeDraft('5', 'Halb fertig', storage);
    writeDraft('neu', 'Neue Frage', storage);
    expect(readDraft('5', storage)).toBe('Halb fertig');
    expect(readDraft('neu', storage)).toBe('Neue Frage');
    writeDraft('5', '  ', storage);
    writeDraft('neu', '', storage);
    expect(readDraft('5', storage)).toBe('');
    expect(storage.size()).toBe(0);
  });

  it('keeps only the newest twenty and survives broken storage', () => {
    const storage = memory();
    for (let id = 1; id <= 25; id++) writeDraft(String(id), `Text ${id}`, storage);
    expect(readDraft('5', storage)).toBe('');
    expect(readDraft('6', storage)).toBe('Text 6');
    expect(parseDrafts('{kaputt')).toEqual([]);
    expect(parseDrafts('[["a",1],["b","ok"]]')).toEqual([['b', 'ok']]);
  });
});
