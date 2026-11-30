/**
 * Checks once whether the configured agent (AGENT_*) understands chat attachments:
 * sends a picture with a known word and a PDF with a known sentence, each in its own
 * request and in the same format Life Hub uses, and reports whether the reply names them.
 *
 *   docker compose exec life-hub node dist/server/tools/check-attachments.js
 */
import { loadConfig } from '../config.js';
import { AgentClient, type AgentContentPart } from '../modules/chat/index.js';
import { PROBE_PDF_BASE64, PROBE_PNG_BASE64, PROBE_SENTENCE, PROBE_WORD } from './probe-files.js';

export interface ProbeResult {
  kind: 'Bild' | 'PDF';
  ok: boolean;
  detail: string;
}

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, ' ');

async function probe(agent: AgentClient, kind: ProbeResult['kind'], part: AgentContentPart, expected: string): Promise<ProbeResult> {
  const question =
    kind === 'Bild'
      ? 'Welches Wort steht auf dem Bild? Antworte nur mit dem Wort.'
      : 'Welcher Satz steht im PDF? Antworte nur mit dem Satz.';
  try {
    const reply = await agent.complete([{ role: 'user', content: [{ type: 'text', text: question }, part] }]);
    const ok = normalize(reply).includes(normalize(expected));
    return { kind, ok, detail: `Antwort: ${reply.replace(/\s+/g, ' ').trim().slice(0, 200)}` };
  } catch (error) {
    const message = (error as { userMessage?: string }).userMessage ?? (error as Error).message;
    return { kind, ok: false, detail: `Fehler: ${message}` };
  }
}

export async function checkAttachments(agent: AgentClient): Promise<ProbeResult[]> {
  return [
    await probe(agent, 'Bild', { type: 'image_url', image_url: { url: `data:image/png;base64,${PROBE_PNG_BASE64}` } }, PROBE_WORD),
    await probe(
      agent,
      'PDF',
      { type: 'file', file: { filename: 'probe.pdf', file_data: `data:application/pdf;base64,${PROBE_PDF_BASE64}` } },
      'blauen Topf',
    ),
  ];
}

async function main(): Promise<number> {
  const config = loadConfig();
  const agent = new AgentClient(config.agent);
  if (!agent.configured) {
    console.error('Kein Agent konfiguriert: AGENT_BASE_URL und AGENT_MODEL setzen.');
    return 2;
  }
  console.log(`Prüfe ${config.agent.model} unter ${config.agent.baseUrl} …`);
  const results = await checkAttachments(agent);
  for (const result of results) console.log(`${result.ok ? 'OK    ' : 'FEHLER'} ${result.kind}: ${result.detail}`);
  const passed = results.every((result) => result.ok);
  console.log(
    passed
      ? 'Der Agent versteht Bilder und PDFs.'
      : `Der Agent hat nicht alles erkannt (erwartet: «${PROBE_WORD}» und «${PROBE_SENTENCE}»). Anhänge im Chat funktionieren so nicht zuverlässig.`,
  );
  return passed ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main();
