import { tr } from '../i18n/index.svelte';
import './charts.css';

/*
 * Charts in assistant replies. `renderMarkdown` turns each ```chart block into a
 * `.chart-block` with the source hidden under a placeholder; this module mounts them.
 * Chart.js and the format check live in ./render.ts, loaded only when a block shows up.
 */

type Renderer = typeof import('./render');
let renderer: Promise<Renderer> | undefined;

/** Mounts the pending chart blocks below `root`; `animate` only for charts arriving live. */
export function hydrateCharts(root: HTMLElement, animate: boolean): void {
  if (!root.querySelector('.chart-block[data-chart-state="pending"]')) return;
  renderer ??= import('./render');
  renderer.then(
    (module) => module.mountBlocks(root, animate),
    () => {
      renderer = undefined;
      for (const block of root.querySelectorAll<HTMLElement>('.chart-block[data-chart-state="pending"]')) {
        block.dataset.chartState = 'invalid';
        const note = document.createElement('p');
        note.className = 'chart-error';
        note.textContent = tr.charts.failed;
        block.prepend(note);
      }
    },
  );
}

/** Svelte action for a finished assistant message: `{@attach fromAction(charts, () => message.content)}`. */
export function charts(node: HTMLElement, _content: string) {
  hydrateCharts(node, false);
  return {
    update: () => hydrateCharts(node, false),
    destroy: () => void renderer?.then((module) => module.unmountBlocks(node)),
  };
}
