import { describe, expect, it } from 'vitest';
import { splitExcerpt } from './searchExcerpt.ts';

describe('splitExcerpt', () => {
  it('finds the match regardless of case, umlauts included, and drops Markdown marks', () => {
    expect(splitExcerpt('…**3 Aufgaben** sind Überfällig, `ls`…', 'überfällig')).toEqual({ before: '…3 Aufgaben sind ', match: 'Überfällig', after: ', ls…' });
  });

  it('shows the excerpt unmarked when the match is not in it', () => {
    expect(splitExcerpt('Nur der Titel passt', 'velo')).toEqual({ before: 'Nur der Titel passt', match: '', after: '' });
  });
});
