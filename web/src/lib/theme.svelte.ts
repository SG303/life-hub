import { parseTheme, THEME_COLOR, type ThemeChoice } from './theme';

const KEY = 'life-hub.theme';

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** This device's light/dark choice; stored in the browser like the link app settings. */
export const theme = $state({ choice: parseTheme(read()) });

/** Pins data-theme on <html> (CSS light-dark() follows it) and the browser bar colour. */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') delete root.dataset.theme;
  else root.dataset.theme = choice;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme = meta.media.includes('dark') ? 'dark' : 'light';
    meta.content = THEME_COLOR[choice === 'system' ? scheme : choice];
  }
}

export function setTheme(choice: ThemeChoice): void {
  theme.choice = choice;
  applyTheme(choice);
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Private mode or blocked storage: the choice still applies until the page reloads.
  }
}
