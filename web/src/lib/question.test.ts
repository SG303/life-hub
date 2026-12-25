import { describe, expect, it } from 'vitest';
import { isHeadline, splitQuestion } from './question';

describe('user messages in the conversation', () => {
  it('separates the question from the snapshot of «Agent fragen»', () => {
    expect(splitQuestion('Was zuerst?\n\n---\n[Kontext: Aufgabe #3]\nTitel: Ferien')).toEqual({
      question: 'Was zuerst?',
      context: '[Kontext: Aufgabe #3]\nTitel: Ferien',
    });
    expect(splitQuestion('Oben\n\n---\nunten')).toEqual({ question: 'Oben\n\n---\nunten', context: '' });
  });

  it('sets only short questions as a headline', () => {
    expect(isHeadline('Was steht heute an?')).toBe(true);
    expect(isHeadline('a'.repeat(161))).toBe(false);
    expect(isHeadline('1\n2\n3\n4')).toBe(false);
  });
});
