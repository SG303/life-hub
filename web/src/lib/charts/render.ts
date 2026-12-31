import { tr } from '../i18n/index.svelte';
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartConfiguration,
  type ChartDataset,
  type TooltipModel,
} from 'chart.js';
import { CHART_LIMITS, formatValue, parseChart, type ChartSpec, type SeriesChart } from './spec';

/*
 * Loaded on demand (see ./index.ts): turns pending `chart` blocks into charts.
 * Chart.js draws only the plot; title, legend, tooltip, source and value table are plain DOM
 * built with textContent and CSSOM (the CSP forbids inline style attributes).
 */

Chart.register(LineController, BarController, DoughnutController, LineElement, PointElement, BarElement, ArcElement, CategoryScale, LinearScale, Filler, Tooltip);

interface Mounted {
  figure: HTMLElement;
  chart: Chart;
  recolor: () => void;
}

const mounted = new Set<Mounted>();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Custom properties use light-dark(), so read them resolved through a probe's `color`. */
function resolveColor(host: HTMLElement, variable: string): string {
  const probe = el('span');
  probe.hidden = true;
  probe.style.color = `var(${variable})`;
  host.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

function withAlpha(color: string, alpha: number): string {
  const match = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(color);
  return match ? `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${alpha})` : color;
}

interface Palette {
  series: string[];
  ink: string;
  soft: string;
  grid: string;
  surface: string;
  font: string;
}

function palette(host: HTMLElement): Palette {
  return {
    series: Array.from({ length: CHART_LIMITS.segments }, (_, i) => resolveColor(host, `--chart-${i + 1}`)),
    ink: resolveColor(host, '--ink'),
    soft: resolveColor(host, '--soft'),
    grid: resolveColor(host, '--line'),
    surface: resolveColor(host, '--surface'),
    font: getComputedStyle(host).fontFamily,
  };
}

function swatch(index: number): HTMLElement {
  const dot = el('span', 'chart-swatch');
  dot.style.background = `var(--chart-${index + 1})`;
  return dot;
}

function sourceLine(spec: ChartSpec): HTMLElement {
  const line = el('p', 'chart-source');
  if (!spec.source) {
    line.classList.add('missing');
    line.textContent = tr.charts.noSource;
    return line;
  }
  line.append(tr.charts.source);
  if (spec.source.url) {
    const link = el('a', undefined, spec.source.label);
    link.href = spec.source.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer nofollow';
    line.append(link);
  } else {
    line.append(spec.source.label);
  }
  return line;
}

function statsFigure(spec: Extract<ChartSpec, { type: 'stats' }>): HTMLElement {
  const figure = el('figure', 'chart-card chart-stats');
  if (spec.title) figure.append(el('figcaption', 'chart-title', spec.title));
  const tiles = el('div', 'chart-tiles');
  for (const item of spec.items) {
    const tile = el('div', 'chart-tile');
    const value = el('span', 'chart-tile-value', typeof item.value === 'number' ? formatValue(item.value) : item.value);
    if (item.unit) value.append(' ', el('small', undefined, item.unit));
    tile.append(value, el('span', 'chart-tile-label', item.label));
    tiles.append(tile);
  }
  figure.append(tiles, sourceLine(spec));
  return figure;
}

function valueTable(spec: SeriesChart): HTMLElement {
  const wrap = el('div', 'table-wrap chart-table');
  const table = el('table');
  const head = el('tr');
  const body = el('tbody');
  if (spec.type === 'doughnut') {
    const values = spec.series[0]!.values;
    const total = values.reduce((sum, v) => sum + v, 0);
    head.append(el('th'), el('th', 'n', spec.unit ?? tr.charts.value), el('th', 'n', tr.charts.share));
    spec.x.forEach((label, i) => {
      const row = el('tr');
      row.append(el('td', undefined, label), el('td', 'n', formatValue(values[i]!)), el('td', 'n', total ? `${formatValue(Math.round((values[i]! / total) * 1000) / 10)} %` : '–'));
      body.append(row);
    });
  } else {
    head.append(el('th', undefined, spec.unit ?? ''));
    for (const s of spec.series) head.append(el('th', 'n', s.name));
    spec.x.forEach((label, i) => {
      const row = el('tr');
      row.append(el('td', undefined, label));
      for (const s of spec.series) row.append(el('td', 'n', formatValue(s.values[i]!)));
      body.append(row);
    });
  }
  const thead = el('thead');
  thead.append(head);
  table.append(thead, body);
  wrap.append(table);
  return wrap;
}

function datasets(spec: SeriesChart, colors: Palette): ChartDataset[] {
  if (spec.type === 'doughnut') {
    return [{ label: spec.series[0]!.name, data: spec.series[0]!.values, backgroundColor: colors.series.slice(0, spec.x.length), borderColor: colors.surface, borderWidth: 2, hoverOffset: 6 }];
  }
  return spec.series.map((s, i): ChartDataset => {
    const color = colors.series[i]!;
    if (spec.type === 'line') {
      return {
        label: s.name,
        data: s.values,
        borderColor: color,
        backgroundColor: withAlpha(color, 0.14),
        pointBackgroundColor: color,
        pointBorderColor: colors.surface,
        fill: spec.area ? 'origin' : false,
        borderWidth: 2,
        tension: 0,
        pointRadius: spec.x.length <= 12 ? 3 : 0,
        pointHoverRadius: 5,
        pointHoverBorderWidth: 2,
      };
    }
    return {
      label: s.name,
      data: s.values,
      backgroundColor: color,
      hoverBackgroundColor: color,
      borderRadius: 4,
      borderSkipped: 'start',
      maxBarThickness: 28,
      ...(spec.stacked ? { borderColor: colors.surface, borderWidth: 1 } : {}),
    };
  });
}

function recolorDatasets(chart: Chart, spec: SeriesChart, colors: Palette): void {
  const fresh = datasets(spec, colors);
  chart.data.datasets.forEach((dataset, i) => {
    const next = fresh[i] as unknown as Record<string, unknown>;
    for (const key of ['borderColor', 'backgroundColor', 'pointBackgroundColor', 'pointBorderColor', 'hoverBackgroundColor']) {
      if (key in next) (dataset as unknown as Record<string, unknown>)[key] = next[key];
    }
  });
}

function axisOptions(spec: SeriesChart, colors: Palette) {
  if (spec.type === 'doughnut') return {};
  const valueAxis = {
    beginAtZero: spec.type === 'bar',
    stacked: spec.type === 'bar' && spec.stacked,
    grid: { color: colors.grid, drawTicks: false },
    border: { display: false },
    ticks: { color: colors.soft, padding: 6, maxTicksLimit: 6, callback: (value: number | string) => formatValue(Number(value)) },
  };
  const labelAxis = {
    stacked: spec.type === 'bar' && spec.stacked,
    grid: { display: false },
    border: { display: false },
    ticks: { color: colors.soft, padding: 4, maxRotation: 0, autoSkip: true, autoSkipPadding: 12 },
  };
  const horizontal = spec.type === 'bar' && spec.horizontal;
  return { x: horizontal ? valueAxis : labelAxis, y: horizontal ? labelAxis : valueAxis };
}

/** Chart.js tooltip rendered as DOM next to the canvas (readable, styled like the app). */
function externalTooltip(tip: HTMLElement, plot: HTMLElement, spec: SeriesChart) {
  return ({ tooltip }: { tooltip: TooltipModel<'line' | 'bar' | 'doughnut'> }) => {
    if (tooltip.opacity === 0 || !tooltip.dataPoints?.length) {
      tip.hidden = true;
      return;
    }
    tip.replaceChildren();
    const first = tooltip.dataPoints[0]!;
    if (spec.type === 'doughnut') {
      const values = spec.series[0]!.values;
      const total = values.reduce((sum, v) => sum + v, 0);
      const value = values[first.dataIndex]!;
      const row = el('span', 'chart-tip-row');
      row.append(swatch(first.dataIndex), el('b', undefined, spec.x[first.dataIndex]!));
      tip.append(row, el('span', 'chart-tip-row', `${formatValue(value, spec.unit)} · ${total ? Math.round((value / total) * 100) : 0} %`));
    } else {
      tip.append(el('b', undefined, spec.x[first.dataIndex]!));
      for (const point of tooltip.dataPoints) {
        const row = el('span', 'chart-tip-row');
        const value = spec.series[point.datasetIndex]!.values[point.dataIndex]!;
        row.append(swatch(point.datasetIndex), spec.series.length > 1 ? `${spec.series[point.datasetIndex]!.name}: ` : '', formatValue(value, spec.unit));
        tip.append(row);
      }
    }
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    const left = Math.min(Math.max(tooltip.caretX, half), plot.clientWidth - half);
    tip.style.left = `${left}px`;
    tip.style.top = `${tooltip.caretY}px`;
  };
}

function plotHeight(spec: SeriesChart): number {
  if (spec.type === 'bar' && spec.horizontal) return Math.max(120, spec.x.length * (spec.stacked ? 26 : 18 + 10 * spec.series.length) + 36);
  return spec.type === 'doughnut' ? 200 : 210;
}

/** Builds the figure into `block`, then starts Chart.js (colours resolve only once it is in the document). */
function mountSeries(block: HTMLElement, spec: SeriesChart, animate: boolean): Mounted {
  const figure = el('figure', `chart-card chart-${spec.type}`);
  const caption = el('figcaption', 'chart-title', spec.title);
  if (spec.unit) caption.append(' ', el('span', 'chart-unit', spec.unit));
  figure.append(caption);

  const legendItems = spec.type === 'doughnut' ? spec.x : spec.series.length > 1 ? spec.series.map((s) => s.name) : [];
  const legend = el('div', 'chart-legend');
  legend.setAttribute('role', 'group');
  legend.setAttribute('aria-label', tr.charts.legend);
  if (legendItems.length) figure.append(legend);

  const plot = el('div', 'chart-plot');
  plot.style.height = `${plotHeight(spec)}px`;
  const canvas = el('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', spec.title);
  const tip = el('div', 'chart-tip');
  tip.hidden = true;
  tip.setAttribute('role', 'status');
  plot.append(canvas, tip);

  const toggle = el('button', 'chart-values-toggle', tr.charts.showValues);
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  const table = valueTable(spec);
  table.hidden = true;
  toggle.addEventListener('click', () => {
    table.hidden = !table.hidden;
    toggle.setAttribute('aria-expanded', String(!table.hidden));
    toggle.textContent = table.hidden ? tr.charts.showValues : tr.charts.hideValues;
  });
  const foot = el('div', 'chart-foot');
  foot.append(sourceLine(spec), toggle);
  figure.append(plot, foot, table);
  block.append(figure);

  const colors = palette(figure);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  Chart.defaults.font.family = colors.font;
  Chart.defaults.font.size = 11;
  const chart = new Chart(canvas, {
    type: spec.type,
    data: { labels: spec.x, datasets: datasets(spec, colors) },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: animate && !reduceMotion ? { duration: 650 } : false,
      indexAxis: spec.type === 'bar' && spec.horizontal ? 'y' : 'x',
      interaction: spec.type === 'doughnut' ? { mode: 'nearest', intersect: true } : { mode: 'index', intersect: false },
      layout: { padding: spec.type === 'doughnut' ? 8 : { top: 4, right: 4 } },
      scales: axisOptions(spec, colors),
      ...(spec.type === 'doughnut' ? { cutout: '60%' } : {}),
      plugins: { tooltip: { enabled: false, external: externalTooltip(tip, plot, spec) } },
    },
  } as ChartConfiguration);

  legend.append(
    ...legendItems.map((name, i) => {
      const button = el('button', 'chart-legend-item');
      button.type = 'button';
      button.setAttribute('aria-pressed', 'true');
      button.append(swatch(i), name);
      button.addEventListener('click', () => {
        if (spec.type === 'doughnut') chart.toggleDataVisibility(i);
        else chart.setDatasetVisibility(i, !chart.isDatasetVisible(i));
        chart.update();
        button.setAttribute('aria-pressed', String(spec.type === 'doughnut' ? chart.getDataVisibility(i) : chart.isDatasetVisible(i)));
      });
      return button;
    }),
  );

  const recolor = () => {
    const next = palette(figure);
    recolorDatasets(chart, spec, next);
    chart.options.scales = axisOptions(spec, next) as typeof chart.options.scales;
    chart.update('none');
  };
  return { figure, chart, recolor };
}

let themeWatch = false;

/** Recolours live charts when «Darstellung» or the system scheme changes; drops detached ones. */
function watchTheme(): void {
  if (themeWatch) return;
  themeWatch = true;
  const recolorAll = () => {
    for (const entry of [...mounted]) {
      if (!entry.figure.isConnected) {
        entry.chart.destroy();
        mounted.delete(entry);
      } else {
        entry.recolor();
      }
    }
  };
  new MutationObserver(recolorAll).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', recolorAll);
}

function fail(block: HTMLElement): void {
  block.dataset.chartState = 'invalid';
  block.prepend(el('p', 'chart-error', tr.charts.failed));
}

/** Mounts every pending `chart` block below `root`, in document order; only the first five are drawn. */
export function mountBlocks(root: HTMLElement, animate: boolean): void {
  watchTheme();
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('.chart-block[data-chart-state]'));
  blocks.forEach((block, index) => {
    if (block.dataset.chartState !== 'pending') return;
    const spec = index < CHART_LIMITS.perMessage ? parseChart(block.querySelector('code')?.textContent ?? '') : undefined;
    if (!spec) return fail(block);
    if (spec.type === 'stats') {
      block.append(statsFigure(spec));
      block.dataset.chartState = 'ready';
      return;
    }
    block.dataset.chartState = 'ready';
    mounted.add(mountSeries(block, spec, animate));
  });
}

/** Destroys the Chart.js instances below `root` (the message left the page). */
export function unmountBlocks(root: HTMLElement): void {
  for (const entry of [...mounted]) {
    if (root.contains(entry.figure) || !entry.figure.isConnected) {
      entry.chart.destroy();
      mounted.delete(entry);
    }
  }
}
