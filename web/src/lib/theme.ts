export type ThemeChoice = 'system' | 'light' | 'dark';

export const THEME_OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Hell' },
  { value: 'dark', label: 'Dunkel' },
];

/** Browser bar colours; keep them in sync with --bg in app.css. */
export const THEME_COLOR = { light: '#e6e7e1', dark: '#191a18' } as const;

export function parseTheme(raw: string | null): ThemeChoice {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}
