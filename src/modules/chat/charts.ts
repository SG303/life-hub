/**
 * Fixed instruction that teaches the agent the `chart` block format the web UI draws
 * (validated in web/src/lib/charts/spec.ts; keep the limits in sync, a test checks them).
 * Sent as the only system message of every chat turn and repeated in the `post_to_chat` tool.
 */
export const CHART_INSTRUCTIONS = [
  'Life Hub renders your replies as Markdown and can draw charts. When numbers are easier to grasp as a chart',
  '(a trend over time, a comparison, shares of a whole, a few key figures), add a fenced code block with the',
  'info string `chart` that contains exactly one JSON object:',
  '- line: {"type":"line","title":"…","unit":"…","x":[2024,2025],"series":[{"name":"…","values":[1.5,2]}],"area":false}',
  '- bar: like line, plus optional "horizontal":true and "stacked":true',
  '- doughnut (shares): {"type":"doughnut","title":"…","unit":"…","x":["label A","label B"],"series":[{"name":"…","values":[60,40]}]}',
  '- stats (key figures): {"type":"stats","items":[{"label":"…","value":27.7,"unit":"…"}]}',
  'Every chart needs "source":{"label":"…","url":"https://…"} naming where the numbers come from.',
  'Each series has exactly one value per x entry. Use plain JSON numbers (dot as decimal separator, no thousands separators).',
  'Limits: at most 4 series per chart, 60 values per series, 8 doughnut segments, 4 stats items and 5 chart blocks per reply;',
  'anything beyond is shown as raw text instead of a chart. Never invent numbers; use a chart only when it helps.',
  'Markdown tables are fine for small sets of values. Do not write HTML or scripts.',
].join('\n');
