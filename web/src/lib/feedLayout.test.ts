import { describe, expect, it } from 'vitest';
import { parseFeedLayouts } from './feedLayout';

describe('parseFeedLayouts', () => {
  it('defaults every filter to cards and keeps stored list choices', () => {
    expect(parseFeedLayouts(null)).toEqual({ all: 'cards', news: 'cards', video: 'cards', podcast: 'cards' });
    expect(parseFeedLayouts('{"podcast":"list","news":"grid"}')).toEqual({ all: 'cards', news: 'cards', video: 'cards', podcast: 'list' });
    expect(parseFeedLayouts('not json')).toEqual({ all: 'cards', news: 'cards', video: 'cards', podcast: 'cards' });
    expect(parseFeedLayouts('null')).toEqual({ all: 'cards', news: 'cards', video: 'cards', podcast: 'cards' });
  });
});
