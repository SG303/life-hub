import { describe, expect, it } from 'vitest';
import { returnPath, signInPath } from './returnTo';

describe('return address after signing in', () => {
  const origin = 'https://hub.example';
  it('keeps path and query', () => {
    expect(signInPath('/', '')).toBe('/anmelden');
    const path = signInPath('/chat', '?thread=5&nachricht=7');
    expect(returnPath(new URLSearchParams(path.split('?')[1]).get('ziel'), origin)).toBe('/chat?thread=5&nachricht=7');
  });
  it('never leaves the app and never loops', () => {
    for (const ziel of [null, '', '//evil.example', '/\\evil.example', 'https://evil.example/x', 'javascript:alert(1)', '/anmelden?ziel=/anmelden', '/einrichten', 'http://[']) {
      expect(returnPath(ziel, origin), String(ziel)).toBe('/');
    }
  });
});
