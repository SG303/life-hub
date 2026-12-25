import { parseTextSize, type TextSize } from './textSize';

const KEY = 'life-hub.text-size';

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** This device's «Schriftgrösse»; app.css scales the root font size by data-text on <html>. */
export const textSize = $state({ choice: parseTextSize(read()) });

export function applyTextSize(choice: TextSize): void {
  const root = document.documentElement;
  if (choice === 'normal') delete root.dataset.text;
  else root.dataset.text = choice;
}

export function setTextSize(choice: TextSize): void {
  textSize.choice = choice;
  applyTextSize(choice);
  try {
    if (choice === 'normal') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Private mode or blocked storage: the choice still applies until the page reloads.
  }
}
