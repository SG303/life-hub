import { tr } from './i18n/index.svelte';
import MarkdownIt from 'markdown-it';

/**
 * Markdown renderer for untrusted assistant replies:
 * - raw HTML is escaped, never rendered;
 * - images are disabled (no remote image requests / data exfiltration);
 * - links must be absolute `http:`/`https:` and open in a new tab without referrer.
 */
const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
md.disable(['image']);

md.validateLink = (url: string): boolean => {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx]!;
  token.attrSet('target', '_blank');
  token.attrSet('rel', 'noopener noreferrer nofollow');
  return defaultLinkOpen(tokens, idx, options, env, self);
};

/** `lines`: source lines of a reply that is still streaming; an unclosed `chart` fence then shows a placeholder. */
type RenderEnv = { lines?: string[] } & Record<string, unknown>;

/** Two sheets, and the tick shown for a moment after copying; same shapes as in Icon.svelte. */
const COPY_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path class="copy-idle" d="M9 8h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM5 15V5a1 1 0 0 1 1-1h9"/>' +
  '<path class="copy-done" d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

const chartWait = () => `<p class="chart-wait">${tr.charts.drawing}</p>`;

/** A fence is closed when its last source line is the closing marker (markdown-it keeps unclosed fences open to the end). */
function fenceClosed(map: [number, number] | null, markup: string, lines: string[]): boolean {
  if (!map || map[1] - map[0] < 2) return false;
  const last = (lines[map[1] - 1] ?? '').trim();
  return last.endsWith(markup[0]!.repeat(3)) && /^[>\s]*(`{3,}|~{3,})$/.test(last);
}

/*
 * ```chart blocks become a `.chart-block`: the escaped JSON stays hidden under a placeholder
 * until lib/charts mounts it (or reveals it when it cannot be drawn).
 */
const defaultFence = md.renderer.rules.fence!;
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx]!;
  const lines = (env as RenderEnv | undefined)?.lines;
  if (token.info.trim() !== 'chart') {
    const code = defaultFence(tokens, idx, options, env, self);
    // The copy button comes with the finished reply (Chat.svelte handles the tap).
    return lines ? code : `<div class="code-block">${code}<button class="copy-code" type="button" aria-label="${tr.chat.copyCode}">${COPY_ICON}</button></div>\n`;
  }
  if (lines && !fenceClosed(token.map, token.markup, lines)) {
    return `<div class="chart-block" data-chart-state="streaming">${chartWait()}</div>\n`;
  }
  return `<div class="chart-block" data-chart-state="pending">${chartWait()}<pre class="chart-src"><code>${md.utils.escapeHtml(token.content)}</code></pre></div>\n`;
};

// Wide tables scroll sideways inside the reply instead of widening the page.
md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n';
md.renderer.rules.table_close = () => '</table></div>\n';

// Column alignment as a class: the CSP blocks inline style attributes.
for (const rule of ['th_open', 'td_open'] as const) {
  md.renderer.rules[rule] = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]!;
    const align = /text-align:(left|center|right)/.exec(String(token.attrGet('style') ?? ''))?.[1];
    token.attrs = (token.attrs ?? []).filter(([name]) => name !== 'style');
    if (align) token.attrJoin('class', `align-${align}`);
    return self.renderToken(tokens, idx, options);
  };
}

/** Renders a reply; `streaming` marks text that is still arriving. */
export function renderMarkdown(text: string, options: { streaming?: boolean } = {}): string {
  const env: RenderEnv = options.streaming ? { lines: text.split('\n') } : {};
  return md.render(text, env);
}
