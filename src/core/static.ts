import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { acceptsEncoding } from './http.js';
import type { Language } from './language.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

function resolveFile(root: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0')) return undefined;
  const file = path.resolve(root, '.' + path.posix.normalize(decoded));
  if (file !== root && !file.startsWith(root + path.sep)) return undefined;
  try {
    return fs.statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

/** Compressed copies the web build writes next to its text files (`web/vite.config.ts`), best first. */
const PRECOMPRESSED = [
  { encoding: 'br', suffix: '.br' },
  { encoding: 'gzip', suffix: '.gz' },
] as const;

/** The page is built in German. The language is in it from the start, so it never shows the wrong one first. */
function inEnglish(html: Buffer): Buffer {
  return Buffer.from(
    html.toString('utf8').replace('<html lang="de-CH"', '<html lang="en-CH"').replace('"/manifest.webmanifest"', '"/manifest.en.webmanifest"'),
  );
}

/**
 * Serves the built frontend from `root`. Unknown paths without a file
 * extension fall back to `index.html` (client-side routing).
 */
export function serveStatic(root: string, req: IncomingMessage, res: ServerResponse, url: URL, language: Language): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  const page = resolveFile(root, '/index.html');
  const file = resolveFile(root, url.pathname) ?? (path.extname(url.pathname) ? undefined : page);
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(language === 'en' ? 'Not found' : 'Nicht gefunden');
    return;
  }
  const immutable = url.pathname.startsWith('/assets/');
  // The English page is changed here and small enough to go uncompressed.
  const translated = file === page && language === 'en';
  const packed = translated ? undefined : PRECOMPRESSED.find(({ encoding, suffix }) => acceptsEncoding(req, encoding) && fs.existsSync(file + suffix));
  const bytes = fs.readFileSync(packed ? file + packed.suffix : file);
  const body = translated ? inEnglish(bytes) : bytes;
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    Vary: file === page ? 'Accept-Encoding, Accept-Language, Cookie' : 'Accept-Encoding',
    ...(packed && { 'Content-Encoding': packed.encoding }),
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}
