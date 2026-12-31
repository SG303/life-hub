export type TextSize = 'small' | 'normal' | 'large';

export const TEXT_SIZE_OPTIONS: TextSize[] = ['small', 'normal', 'large'];

export function parseTextSize(raw: string | null): TextSize {
  return raw === 'small' || raw === 'large' ? raw : 'normal';
}
