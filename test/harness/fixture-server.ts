import http from 'node:http';
import {
  blogAtom,
  CHANNEL_HANDLE,
  CHANNEL_ID,
  channelHtml,
  CONSENT_HANDLE,
  consentHtml,
  galleryRss,
  newsRss,
  opml,
  podcastRss,
  solidPng,
  youtubeAtom,
} from '../fixtures/feeds.ts';

const WIDE_PNG = solidPng(960, 540);
const SMALL_PNG = solidPng(200, 200, [217, 154, 94]);

export const BATZEN_KEY = 'batzen_fixture-key';
export const SCIO_KEY = 'scio_fixture-key';
const scioStreak = { current_streak: 6, longest_streak: 9, reviews_today: 12, daily_goal: 20, due_today: 23 };
const scioSubjects = [
  { id: 1, title: 'Biologie' },
  { id: 2, title: 'Statistik I' },
  { id: 3, title: 'Rechnungswesen' },
];
const scioDecks = [
  { id: 11, title: 'Zellbiologie', subject_id: 1, due_reviews: 7, new_available: 4 },
  { id: 12, title: 'Deskriptive Statistik', subject_id: 2, due_reviews: 8, new_available: 0 },
  { id: 13, title: 'Kostenrechnung', subject_id: 3, due_reviews: 1, new_available: 3 },
  { id: 14, title: 'Genetik', subject_id: 1, due_reviews: 0, new_available: 0 },
];

/**
 * Serves deterministic feeds, a fake YouTube host (handle pages, consent wall,
 * channel feeds) and a sample OPML file. `origin` is the base URL under which
 * Life Hub reaches this server (it can differ from the browser's view).
 */
export function createFixtureHandler(origin: () => string) {
  return (req: http.IncomingMessage, res: http.ServerResponse): boolean => {
    const url = new URL(req.url ?? '/', 'http://fixture.invalid');
    // The fake Scio once more, but only with its API key.
    if (url.pathname.startsWith('/scio-locked/')) {
      if (req.headers.authorization !== `Bearer ${SCIO_KEY}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end('{"detail":"invalid key"}');
        return true;
      }
      url.pathname = url.pathname.replace('/scio-locked/', '/scio/');
    }
    // A fake Batzen instance (github.com/SG303/batzen) under `/batzen`, with a check-in due.
    if (url.pathname.startsWith('/batzen/api/v1/')) {
      const valid = req.headers.authorization === `Bearer ${BATZEN_KEY}`;
      const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit' }).format(new Date());
      const answers: Record<string, unknown> = {
        '/batzen/api/v1/bills': { currency: 'CHF', bills: [{ name: 'Haftpflicht', month, amount: 31234 }] },
        '/batzen/api/v1/check-in': { due: true },
      };
      res.writeHead(valid ? 200 : 401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(valid ? answers[url.pathname] : { error: { code: 'invalid_key', message: 'x' } }));
      return true;
    }
    const send = (status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': type, ...headers });
      res.end(body);
    };
    const xml = 'application/xml; charset=utf-8';
    switch (url.pathname) {
      case '/feeds/news.xml': {
        const requested = Number(url.searchParams.get('count'));
        const count = Number.isInteger(requested) && requested > 0 && requested <= 200 ? requested : 15;
        send(200, 'application/rss+xml; charset=utf-8', newsRss(count, origin()), {
          ETag: count === 15 ? '"news-v1"' : `"news-v1-${count}"`,
        });
        return true;
      }
      case '/feeds/podcast.xml':
        send(200, xml, podcastRss(4, origin()));
        return true;
      case '/feeds/gallery.xml':
        send(200, 'application/rss+xml; charset=utf-8', galleryRss(origin()));
        return true;
      case '/images/wide.png':
        send(200, 'image/png', WIDE_PNG);
        return true;
      case '/images/small.png':
        send(200, 'image/png', SMALL_PNG);
        return true;
      case '/images/not-a-picture.png':
        send(200, 'image/png', '<html>kein Bild</html>');
        return true;
      case '/feeds/blog.xml':
        send(200, 'application/atom+xml', blogAtom());
        return true;
      case '/feeds/videos.xml':
        if (url.searchParams.get('playlist_id') === `UULF${CHANNEL_ID.slice(2)}`) {
          send(200, 'application/atom+xml', youtubeAtom(CHANNEL_ID, 3, { longForm: true, thumbnailBase: origin() }));
        } else if (url.searchParams.get('channel_id') === CHANNEL_ID) {
          send(200, 'application/atom+xml', youtubeAtom(CHANNEL_ID, 3, { shorts: 2 }));
        } else send(404, 'text/plain', 'unknown channel');
        return true;
      case `/${CHANNEL_HANDLE}`:
        send(200, 'text/html; charset=utf-8', channelHtml());
        return true;
      case `/${CONSENT_HANDLE}`:
        send(302, 'text/plain', '', { Location: '/consent?continue=1' });
        return true;
      case '/consent':
        send(200, 'text/html; charset=utf-8', consentHtml());
        return true;
      // A fake Scio instance (github.com/SG303/scio) under `/scio`.
      case '/scio/api/flashcards/streak':
        send(200, 'application/json', JSON.stringify(scioStreak));
        return true;
      case '/scio/api/flashcards/decks':
        send(200, 'application/json', JSON.stringify(scioDecks));
        return true;
      case '/scio/api/subjects':
        send(200, 'application/json', JSON.stringify(scioSubjects));
        return true;
      // The same Scio with nothing due today.
      case '/scio-done/api/flashcards/streak':
        send(200, 'application/json', JSON.stringify({ ...scioStreak, due_today: 0, reviews_today: 20 }));
        return true;
      case '/scio-done/api/flashcards/decks':
        send(200, 'application/json', JSON.stringify(scioDecks.map((deck) => ({ ...deck, due_reviews: 0, new_available: 0 }))));
        return true;
      case '/scio-done/api/subjects':
        send(200, 'application/json', JSON.stringify(scioSubjects));
        return true;
      case '/opml/sample.opml':
        send(
          200,
          'text/x-opml; charset=utf-8',
          opml([
            { url: `${origin()}/feeds/blog.xml?src=opml`, title: 'Testblog (OPML)' },
            { url: `${origin()}/feeds/podcast.xml?src=opml`, title: 'Podcast (OPML)', category: 'Podcasts' },
          ]),
        );
        return true;
      default:
        return false;
    }
  };
}
