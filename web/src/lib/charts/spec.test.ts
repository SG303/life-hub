import { describe, expect, it } from 'vitest';
import { CHART_LIMITS, formatValue, parseChart } from './spec.ts';

const line = {
  type: 'line',
  title: 'Strompreis',
  unit: 'Rp./kWh',
  x: [2024, 2025, 2026],
  series: [{ name: 'Median', values: [32.1, 29, 27.7] }],
  source: { label: 'Beispielquelle', url: 'https://example.com/preise' },
};
const parse = (value: unknown) => parseChart(JSON.stringify(value));
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('chart block format', () => {
  it('accepts the four chart types', () => {
    expect(parse(line)).toMatchObject({ type: 'line', x: ['2024', '2025', '2026'], source: { label: 'Beispielquelle', url: 'https://example.com/preise' } });
    expect(parse({ ...line, type: 'bar', horizontal: true, stacked: true })).toMatchObject({ type: 'bar', horizontal: true });
    expect(parse({ type: 'doughnut', title: 'Anteile', x: ['A', 'B'], series: [{ name: 'Teile', values: [60, 40] }] })).toMatchObject({ type: 'doughnut' });
    expect(parse({ type: 'stats', items: [{ label: 'Median 2026', value: 27.7, unit: 'Rp./kWh' }, { label: 'seit 2017', value: '+37 %' }] })).toMatchObject({
      type: 'stats',
    });
  });

  it('keeps a chart without source (the UI shows a note) and a source given as plain text', () => {
    expect(parse({ ...line, source: undefined })?.source).toBeUndefined();
    expect(parse({ ...line, source: 'ElCom' })?.source).toEqual({ label: 'ElCom', url: undefined });
  });

  it('keeps only http(s) source links', () => {
    expect(parse({ ...line, source: { label: 'x', url: 'javascript:alert(1)' } })?.source).toEqual({ label: 'x', url: undefined });
  });

  it('rejects broken JSON, unknown types and series that do not match x', () => {
    expect(parseChart('{"type":"line",')).toBeUndefined();
    expect(parse({ ...line, type: 'scatter' })).toBeUndefined();
    expect(parse({ ...line, series: [{ name: 'Median', values: [1, 2] }] })).toBeUndefined();
    expect(parse({ ...line, series: [{ name: 'Median', values: [1, 'zwei', 3] }] })).toBeUndefined();
    expect(parse({ ...line, title: '' })).toBeUndefined();
    expect(parse({ type: 'doughnut', title: 'x', x: ['A', 'B'], series: [{ name: 'n', values: [1, -1] }] })).toBeUndefined();
  });

  it('rejects anything over the limits', () => {
    const { series, points, segments, stats } = CHART_LIMITS;
    const x = range(points + 1);
    expect(parse({ ...line, x: range(points), series: [{ name: 'a', values: range(points) }] })).toBeDefined();
    expect(parse({ ...line, x, series: [{ name: 'a', values: x }] })).toBeUndefined();
    expect(parse({ ...line, series: range(series + 1).map((i) => ({ name: `S${i}`, values: [1, 2, 3] })) })).toBeUndefined();
    const ring = (n: number) => ({ type: 'doughnut', title: 'x', x: range(n).map(String), series: [{ name: 'n', values: range(n) }] });
    expect(parse(ring(segments))).toBeDefined();
    expect(parse(ring(segments + 1))).toBeUndefined();
    expect(parse({ type: 'stats', items: range(stats + 1).map((i) => ({ label: `K${i}`, value: i })) })).toBeUndefined();
  });

  it('formats numbers the Swiss way with the unit', () => {
    // ICU versions differ between ' and ’ as group separator; both are Swiss.
    expect(formatValue(1234.5, 'Rp./kWh')).toMatch(/^1['’]234\.5 Rp\.\/kWh$/);
    expect(formatValue(27.7)).toBe('27.7');
    expect(formatValue('+37 %')).toBe('+37 %');
  });
});
