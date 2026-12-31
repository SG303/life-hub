export type ThemeChoice = 'system' | 'light' | 'dark';

export const THEME_OPTIONS: ThemeChoice[] = ['system', 'light', 'dark'];

/** Browser bar colours; keep them in sync with --bg in app.css. */
export const THEME_COLOR = { light: '#f0f0ed', dark: '#191a18' } as const;

export function parseTheme(raw: string | null): ThemeChoice {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}
