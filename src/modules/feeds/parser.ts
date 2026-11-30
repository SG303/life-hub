import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { decodeEntities, htmlToText, safeHttpUrl, truncate } from './sanitize.js';

export interface ParsedItem {
  guid: string | null;
  videoId: string | null;
  link: string | null;
  title: string;
  summary: string;
  publishedAt: string | null;
  hasAudio: boolean;
  /** Absolute http(s) URL of the entry's picture, if the feed offers one. */
  image: string | null;
}

export interface ParsedFeed {
  title: string;
  siteUrl: string | null;
  isPodcast: boolean;
  /** Channel picture (podcast cover); used for podcast episodes without their own image. */
  image: string | null;
  items: ParsedItem[];
}

export class FeedParseError extends Error {}

const ARRAY_TAGS = new Set(['item', 'entry', 'link', 'enclosure', 'outline', 'category']);

export function createXmlParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    processEntities: true,
    htmlEntities: true,
    isArray: (name) => ARRAY_TAGS.has(name),
  });
}

/** Rejects documents that declare entities (XXE / entity expansion attacks). */
export function assertNoEntityDeclarations(xml: string): void {
  if (/<!ENTITY/i.test(xml)) throw new FeedParseError('XML with entity declarations is not accepted');
}

type Node = Record<string, unknown>;

function asNode(value: unknown): Node | undefined {
  if (Array.isArray(value)) return asNode(value[0]);
  return typeof value === 'object' && value !== null ? (value as Node) : undefined;
}

/** Text content of an element that may be a string, number or `{ '#text': ... }`. */
export function textOf(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return textOf(value[0]);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') return textOf((value as Node)['#text']);
  return '';
}

function parseDate(value: string): string | null {
  if (!value) return null;
  const date = new Date(value.trim());
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function atomLink(links: unknown, base: string | undefined): string | null {
  if (!Array.isArray(links)) return safeHttpUrl(textOf(links), base);
  const nodes = links.map((link) => (typeof link === 'string' ? { '#text': link } : (link as Node)));
  const preferred =
    nodes.find((link) => (link['@_rel'] ?? 'alternate') === 'alternate' && link['@_href']) ??
    nodes.find((link) => link['@_href']) ??
    nodes.find((link) => textOf(link));
  if (!preferred) return null;
  return safeHttpUrl(String(preferred['@_href'] ?? textOf(preferred)), base);
}

function title(value: unknown): string {
  return truncate(htmlToText(textOf(value), 1000).replace(/\s+/g, ' '), 300) || '(ohne Titel)';
}

function hasAudioEnclosure(item: Node): boolean {
  const enclosures = Array.isArray(item.enclosure) ? (item.enclosure as Node[]) : [];
  const links = Array.isArray(item.link) ? (item.link as unknown[]) : [];
  const enclosureLinks = links
    .map((link) => asNode(link))
    .filter((link): link is Node => link !== undefined && link['@_rel'] === 'enclosure');
  return [...enclosures, ...enclosureLinks].some((node) => String(node['@_type'] ?? '').startsWith('audio/'));
}

const MAX_IMAGE_URL = 2000;

function toList(value: unknown): Node[] {
  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  return list.map((entry) => asNode(entry)).filter((entry): entry is Node => entry !== undefined);
}

function imageUrl(value: unknown, base: string | undefined): string | null {
  const raw = typeof value === 'string' ? decodeEntities(value) : '';
  const url = safeHttpUrl(raw, base);
  return url && url.length <= MAX_IMAGE_URL ? url : null;
}

const IMAGE_FILE = /\.(jpe?g|png|gif|webp|avif)(\?|#|$)/i;

/** Media RSS pictures (`media:content`, `media:thumbnail`, also inside `media:group`): the widest one wins. */
function mediaImage(node: Node, base: string | undefined): string | null {
  const candidates: { url: string; width: number }[] = [];
  const collect = (holder: Node) => {
    for (const content of toList(holder['media:content'])) {
      const medium = String(content['@_medium'] ?? '');
      const type = String(content['@_type'] ?? '');
      const raw = String(content['@_url'] ?? '');
      const isImage = medium ? medium === 'image' : type ? type.startsWith('image/') : IMAGE_FILE.test(raw);
      const url = isImage ? imageUrl(raw, base) : null;
      if (url) candidates.push({ url, width: Number(content['@_width']) || 0 });
    }
    for (const thumbnail of toList(holder['media:thumbnail'])) {
      const url = imageUrl(String(thumbnail['@_url'] ?? ''), base);
      if (url) candidates.push({ url, width: Number(thumbnail['@_width']) || 0 });
    }
  };
  collect(node);
  for (const group of toList(node['media:group'])) collect(group);
  return candidates.reduce<{ url: string; width: number } | undefined>(
    (best, next) => (!best || next.width > best.width ? next : best),
    undefined,
  )?.url ?? null;
}

/** `<enclosure>` (RSS) or `<link rel="enclosure">` (Atom) with an image type. */
function enclosureImage(node: Node, base: string | undefined): string | null {
  for (const enclosure of toList(node.enclosure)) {
    if (String(enclosure['@_type'] ?? '').startsWith('image/')) return imageUrl(String(enclosure['@_url'] ?? ''), base);
  }
  for (const link of toList(node.link)) {
    if (link['@_rel'] === 'enclosure' && String(link['@_type'] ?? '').startsWith('image/')) {
      return imageUrl(String(link['@_href'] ?? ''), base);
    }
  }
  return null;
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

/** The widest candidate of a `srcset` with width descriptors, if any. */
function widestFromSrcset(srcset: string): string | undefined {
  let best: { url: string; width: number } | undefined;
  for (const part of srcset.split(',')) {
    const [url, descriptor] = part.trim().split(/\s+/);
    const width = /^(\d+)w$/.exec(descriptor ?? '')?.[1];
    if (url && width && (!best || Number(width) > best.width)) best = { url, width: Number(width) };
  }
  return best?.url;
}

/** First real picture in untrusted HTML; tracking pixels (1×1) are skipped. */
function htmlImage(html: string, base: string | undefined): string | null {
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const tiny = ['width', 'height'].some((name) => {
      const value = attribute(tag, name);
      return value !== undefined && Number.parseInt(value, 10) <= 1;
    });
    if (tiny) continue;
    const srcset = attribute(tag, 'srcset');
    const url = imageUrl((srcset && widestFromSrcset(srcset)) || attribute(tag, 'src'), base);
    if (url) return url;
  }
  return null;
}

function itunesImage(node: Node, base: string | undefined): string | null {
  return imageUrl(String(asNode(node['itunes:image'])?.['@_href'] ?? ''), base);
}

/** Picture of an entry: Media RSS, image enclosure, iTunes episode image, first `<img>` in the HTML. */
function entryImage(node: Node, html: string[], base: string | undefined): string | null {
  return (
    mediaImage(node, base) ??
    enclosureImage(node, base) ??
    itunesImage(node, base) ??
    html.reduce<string | null>((found, text) => found ?? htmlImage(text, base), null)
  );
}

function parseRssItem(item: Node, base: string | undefined): ParsedItem {
  const guid = textOf(item.guid).trim() || null;
  const description = textOf(item['content:encoded']) || textOf(item.description) || textOf(item['itunes:summary']);
  return {
    guid,
    videoId: null,
    link: atomLink(item.link, base),
    title: title(item.title),
    summary: htmlToText(description),
    publishedAt: parseDate(textOf(item.pubDate) || textOf(item['dc:date'])),
    hasAudio: hasAudioEnclosure(item),
    image: entryImage(item, [textOf(item['content:encoded']), textOf(item.description)], base),
  };
}

function parseAtomEntry(entry: Node, base: string | undefined): ParsedItem {
  const media = asNode(entry['media:group']);
  const description =
    textOf(entry.summary) || textOf(entry.content) || (media ? textOf(media['media:description']) : '');
  const videoId = textOf(entry['yt:videoId']).trim() || null;
  return {
    guid: textOf(entry.id).trim() || null,
    videoId,
    link: atomLink(entry.link, base),
    title: title(entry.title),
    summary: htmlToText(description),
    publishedAt: parseDate(textOf(entry.published) || textOf(entry.updated)),
    hasAudio: hasAudioEnclosure(entry),
    image:
      entryImage(entry, [textOf(entry.content), textOf(entry.summary)], base) ??
      (/^[\w-]{6,20}$/.test(videoId ?? '') ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null),
  };
}

/** Parses an RSS 2.0, RSS 1.0 (RDF) or Atom document. `baseUrl` resolves relative links. */
export function parseFeed(xml: string, baseUrl?: string): ParsedFeed {
  assertNoEntityDeclarations(xml);
  let doc: Node;
  try {
    doc = createXmlParser().parse(xml) as Node;
  } catch {
    throw new FeedParseError('Invalid XML');
  }

  const rss = asNode(doc.rss);
  const rdf = asNode(doc['rdf:RDF']);
  const atom = asNode(doc.feed);

  if (rss || rdf) {
    const channel = asNode((rss ?? rdf)!.channel) ?? {};
    const rawItems = (rss ? channel.item : rdf!.item) ?? [];
    const items = (Array.isArray(rawItems) ? rawItems : [rawItems]).map((item) => parseRssItem(item as Node, baseUrl));
    const isPodcast =
      Object.keys(channel).some((key) => key.startsWith('itunes:')) || items.some((item) => item.hasAudio);
    return {
      title: title(channel.title),
      siteUrl: atomLink(channel.link, baseUrl),
      isPodcast,
      image: itunesImage(channel, baseUrl) ?? imageUrl(textOf(asNode(channel.image)?.url), baseUrl),
      items,
    };
  }

  if (atom) {
    const rawEntries = atom.entry ?? [];
    const items = (Array.isArray(rawEntries) ? rawEntries : [rawEntries]).map((entry) =>
      parseAtomEntry(entry as Node, baseUrl),
    );
    // A channel's long-form uploads feed is titled just "Videos"; its author is the channel name.
    const isLongFormUploads = textOf(atom['yt:playlistId']).startsWith('UULF');
    const author = textOf(asNode(atom.author)?.name);
    return {
      title: title(isLongFormUploads && author ? author : atom.title),
      siteUrl: atomLink(atom.link, baseUrl),
      isPodcast: items.some((item) => item.hasAudio),
      image: itunesImage(atom, baseUrl) ?? imageUrl(textOf(atom.logo), baseUrl),
      items,
    };
  }

  throw new FeedParseError('Not an RSS or Atom feed');
}

/** Deterministic per-source identity: `guid` -> `yt:videoId` -> `link` -> content hash. */
export function dedupKey(item: ParsedItem): string {
  if (item.guid) return `guid:${item.guid}`;
  if (item.videoId) return `yt:${item.videoId}`;
  if (item.link) return `link:${item.link}`;
  const hash = createHash('sha256')
    .update([item.title, item.publishedAt ?? '', item.summary].join('\u0000'))
    .digest('hex');
  return `hash:${hash}`;
}
