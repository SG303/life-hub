import { describe, expect, it } from 'vitest';
import { centralProblem, inWebView } from './centralSignIn';

describe('central sign-in', () => {
  it('takes only known outcomes from the address', () => {
    expect(centralProblem('not_linked')).toBe('not_linked');
    for (const value of [null, '', 'linked', 'toString', '<b>x</b>']) expect(centralProblem(value)).toBeUndefined();
  });

  it('tells a web view from the browser', () => {
    const chrome = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
    const webView = 'Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36';
    expect([inWebView(chrome), inWebView(webView)]).toEqual([false, true]);
  });
});
