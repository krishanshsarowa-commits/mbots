export type RoleTone =
  | 'neutral'
  | 'accent'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'violet'
  | 'sky'
  | 'teal';

export interface RoleToneOption {
  id: RoleTone;
  label: string;
  swatchClass: string;
}

export const ROLE_TONE_OPTIONS: readonly RoleToneOption[] = [
  { id: 'accent', label: 'Indigo', swatchClass: 'bg-indigo-500' },
  { id: 'emerald', label: 'Emerald', swatchClass: 'bg-emerald-500' },
  { id: 'amber', label: 'Amber', swatchClass: 'bg-amber-500' },
  { id: 'rose', label: 'Rose', swatchClass: 'bg-rose-500' },
  { id: 'violet', label: 'Violet', swatchClass: 'bg-violet-500' },
  { id: 'sky', label: 'Sky', swatchClass: 'bg-sky-500' },
  { id: 'teal', label: 'Teal', swatchClass: 'bg-teal-500' },
  { id: 'neutral', label: 'Slate', swatchClass: 'bg-slate-500' },
];

export function isRoleTone(value: string): value is RoleTone {
  return ROLE_TONE_OPTIONS.some((option) => option.id === value);
}
