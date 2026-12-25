export type TextSize = 'small' | 'normal' | 'large';

export const TEXT_SIZE_OPTIONS: { value: TextSize; label: string }[] = [
  { value: 'small', label: 'Klein' },
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Gross' },
];

export function parseTextSize(raw: string | null): TextSize {
  return raw === 'small' || raw === 'large' ? raw : 'normal';
}
