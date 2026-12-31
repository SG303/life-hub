import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';

/**
 * Finds texts written directly into a component or module instead of the language files: text
 * between tags, attributes people read or hear, and strings in the code that look like text.
 */

/** The same in every language, or not shown. */
const ALLOWED = new Set(['Life Hub', '– Life Hub', 'Scio', 'Batzen', 'PDF', 'TXT', 'XXXX-XXXX', 'API', 'Deutsch', 'English']);
/** Examples of addresses in empty fields. */
const EXAMPLE = /^(https?:\/\/\S+|org\.example\.app)$/;
/** Lines that are not shown: a title the server stores and the app only looks for, and a note of the format check. */
const NOT_SHOWN = /const UNTITLED = 'Neuer Chat'; \/\/ stays German|ctx\.addIssue\(/;

/** Attributes and component properties that end up on the screen or in a screen reader. */
const READABLE = /^(aria-(label|description|placeholder|roledescription|valuetext)|title|placeholder|alt|label|menuLabel|hint|intro|description|keyLabel|keyHint|enabledMessage)$/;

const WORD = /\p{L}{2,}/u;

/** A string in the code that is text: umlauts, guillemets, or a word with a capital that is followed by another or by a mark. */
const looksLikeText = (s: string) => /[äöüÄÖÜ«»“”]/.test(s) || /^\p{Lu}\p{Ll}+(\s+[\p{L}\d]|\s*[.?!…:]\s*$)/u.test(s) || /\p{L}\s…/u.test(s);
/** German without any of these, in assignments such as `message = 'Kopiert'`. */
const SHOWN = /^(message|error|label|title|text|textContent|placeholder)$/i;

type Node = Record<string, unknown> & { type?: string; start: number };

export function fixedTexts(source: string): string[] {
  const lines = source.split('\n');
  const found: string[] = [];
  const report = (raw: string, node: Node) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    const line = source.slice(0, node.start).split('\n').length;
    if (!WORD.test(text) || ALLOWED.has(text) || EXAMPLE.test(text) || NOT_SHOWN.test(lines[line - 1]!)) return;
    found.push(`${line}: ${text}`);
  };

  const visit = (value: unknown, attribute: string | null) => {
    if (Array.isArray(value)) return value.forEach((v) => visit(v, attribute));
    if (!value || typeof value !== 'object') return;
    const node = value as Node;
    // Errors for developers and types are not on the screen.
    if (/^(ImportDeclaration|StyleSheet|Comment|TS(TypeAlias|Interface)Declaration|TSTypeAnnotation)$/.test(node.type ?? '')) return;
    if (node.type === 'Attribute') attribute = node.name as string;
    if (node.type === 'Property' || node.type === 'AssignmentExpression' || node.type === 'VariableDeclarator') {
      const target = (node.key ?? node.left ?? node.id) as { name?: string; property?: { name?: string } };
      if (SHOWN.test(target.name ?? target.property?.name ?? '')) attribute = 'label';
    }

    const readable = attribute === null || READABLE.test(attribute);
    if (node.type === 'Text' && readable) report(node.data as string, node);
    if (node.type === 'Literal' && typeof node.value === 'string') {
      if (looksLikeText(node.value) || (attribute !== null && readable && /^\p{Lu}/u.test(node.value))) report(node.value, node);
    }
    if (node.type === 'TemplateElement') {
      const { raw } = node.value as { raw: string };
      if (looksLikeText(raw.trim()) || (attribute !== null && readable)) report(raw, node);
    }
    for (const [key, child] of Object.entries(node)) {
      if (!/^(loc|parent|metadata|.*[cC]omments)$/.test(key)) visit(child, attribute);
    }
  };

  const { instance, module, fragment } = parse(source, { modern: true });
  visit([instance?.content, module?.content, fragment], null);
  return found;
}

const web = join(import.meta.dirname, '../web/src');
const read = (file: string) => readFileSync(file, 'utf8');
const files = (dir: string, ending: string) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith(ending) && !f.endsWith('.test.ts') && !f.startsWith('lib/i18n/'));

describe('texts belong into the language files', () => {
  it('no component and no module of the web app has a fixed text', () => {
    const components = files(web, '.svelte');
    expect(components.length).toBeGreaterThan(25);
    const found = [
      ...components.flatMap((f) => fixedTexts(read(join(web, f))).map((t) => `${f}:${t}`)),
      ...files(web, '.ts').flatMap((f) => fixedTexts(`<script lang="ts">${read(join(web, f))}</script>`).map((t) => `${f}:${t}`)),
    ];
    expect(found, 'Move these texts to web/src/lib/i18n/de.ts and en.ts').toEqual([]);
  });

  it('no view shows a message of the server without its translation', () => {
    const shown = files(web, '.svelte').flatMap((f) =>
      [...read(join(web, f)).matchAll(/\{(\w+\.)?(step\.label|summary\.error|source\.lastError)\}/g)].map((m) => `${f}: ${m[0]}`),
    );
    expect(shown, 'Use serverText()').toEqual([]);
  });

  it('no module of the server has a German text, apart from what goes to the agent', () => {
    // The API's errors cannot carry a text: `HttpError` takes a `Message`. This finds all other ways.
    const server = join(web, '../../src');
    const TO_AGENT = [
      'core/messages.ts',
      // Snapshots, attachments and notes for the agent, and the names of stored chats.
      'modules/chat/service.ts',
      'modules/chat/attachments.ts',
      'modules/chat/pdf.ts',
      'modules/chat/charts.ts',
      // Command line tools of the owner
      'tools/',
    ];
    // MCP descriptions are English and only name things in the app.
    const NAMES = /«(Agent|Heute|Vom Agenten)»/g;
    const found = files(server, '.ts')
      .filter((f) => !TO_AGENT.some((path) => f.startsWith(path)))
      .flatMap((f) =>
        fixedTexts(`<script lang="ts">${read(join(server, f)).replace(NAMES, '$1')}</script>`)
          .filter((t) => /[äöüÄÖÜ«»]|\b(nicht|kein|keine|ist|oder|und|der|die|das|fehlt|ungültig)\b/i.test(t.replace(/^\d+: /, '')))
          .map((t) => `${f}:${t}`),
      );
    expect(found, 'Add a message to src/core/messages.ts and send it with say()').toEqual([
      // Sent as plain text in the language of the request.
      expect.stringMatching(/^app\.ts:\d+: Host nicht erlaubt/),
      expect.stringMatching(/^core\/static\.ts:\d+: Nicht gefunden$/),
      ...found.filter((t) => t.startsWith('modules/feeds/sanitize.ts')), // HTML entities
    ]);
  });

  it('notices new fixed texts of every kind', () => {
    const found = (code: string) => fixedTexts(code).map((t) => t.replace(/^\d+: /, ''));
    expect(found('<p>Neuer Text {name}</p>')).toEqual(['Neuer Text']);
    expect(found('<button aria-label="Schliessen" class="btn">{tr.common.save}</button>')).toEqual(['Schliessen']);
    expect(found('<input placeholder="Betrag {name}" />')).toEqual(['Betrag']);
    expect(found("<p>{open ? 'Alles schliessen' : 'Öffnen'}</p>")).toEqual(['Alles schliessen', 'Öffnen']);
    expect(found("<Sheet title={open ? 'Offen' : ''} />")).toEqual(['Offen']);
    expect(found("<script>message = 'Kopiert';</script>")).toEqual(['Kopiert']);
    expect(found("<script>const options = [{ value: 'a', label: 'Hell' }];</script>")).toEqual(['Hell']);
    expect(found("<script>node.textContent = 'Wert';</script>")).toEqual(['Wert']);
    expect(found("<script>line.append('Quelle: ');</script>")).toEqual(['Quelle:']);
    expect(found("<script>const s = `Seit ${n} Tagen`;</script>")).toEqual([]);
    expect(found('<p class="Some Class" data-x="Other">{tr.x}</p>')).toEqual([]);
  });
});
