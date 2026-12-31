import { z } from 'zod';

/**
 * The `chart` block format the agent writes into a reply (taught by the fixed system instruction
 * in src/modules/chat/charts.ts). Everything in it is untrusted: only this small, fixed shape is
 * accepted, nothing is passed through to Chart.js as-is.
 */
export const CHART_LIMITS = { series: 4, points: 60, segments: 8, stats: 4, perMessage: 5 };

const text = (max: number) => z.string().trim().min(1).max(max);
const number = z.number().refine(Number.isFinite);

/** Only absolute http(s) links survive; anything else keeps the label without a link. */
function safeUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const source = z
  .union([
    text(200).transform((label) => ({ label, url: undefined })),
    z.object({ label: text(200), url: z.string().max(500).optional() }).transform(({ label, url }) => ({ label, url: safeUrl(url) })),
  ])
  .optional();

const series = z.object({ name: text(60), values: z.array(number).min(1).max(CHART_LIMITS.points) });
const labels = (max: number) => z.array(z.union([text(40), number]).transform(String)).min(1).max(max);
const common = { title: text(120), unit: text(24).optional(), source };

const line = z.object({
  type: z.literal('line'),
  ...common,
  x: labels(CHART_LIMITS.points),
  series: z.array(series).min(1).max(CHART_LIMITS.series),
  area: z.boolean().optional(),
});

const bar = z.object({
  type: z.literal('bar'),
  ...common,
  x: labels(CHART_LIMITS.points),
  series: z.array(series).min(1).max(CHART_LIMITS.series),
  horizontal: z.boolean().optional(),
  stacked: z.boolean().optional(),
});

const doughnut = z.object({
  type: z.literal('doughnut'),
  ...common,
  x: labels(CHART_LIMITS.segments),
  series: z.array(series.extend({ values: z.array(number.refine((n) => n >= 0)).min(1).max(CHART_LIMITS.segments) })).length(1),
});

const stats = z.object({
  type: z.literal('stats'),
  title: text(120).optional(),
  source,
  items: z
    .array(z.object({ label: text(60), value: z.union([number, text(24)]), unit: text(24).optional() }))
    .min(1)
    .max(CHART_LIMITS.stats),
});

const chart = z.discriminatedUnion('type', [line, bar, doughnut, stats]).superRefine((spec, ctx) => {
  if (spec.type === 'stats') return;
  for (const s of spec.series) {
    if (s.values.length !== spec.x.length) ctx.addIssue({ code: 'custom', message: `series «${s.name}» needs ${spec.x.length} values` });
  }
});

export type ChartSpec = z.infer<typeof chart>;
export type SeriesChart = Exclude<ChartSpec, { type: 'stats' }>;

/** Parses the text of a `chart` block; `undefined` means it must not be drawn. */
export function parseChart(raw: string): ChartSpec | undefined {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const result = chart.safeParse(json);
  return result.success ? result.data : undefined;
}

// The same in German and English.
const numberFormat = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 2 });

/** Swiss number format with the chart's unit, e.g. «1’234.5 Rp./kWh». */
export function formatValue(value: number | string, unit?: string): string {
  const shown = typeof value === 'number' ? numberFormat.format(value) : value;
  return unit ? `${shown} ${unit}` : shown;
}
