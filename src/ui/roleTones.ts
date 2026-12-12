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

export const ROLE_TONE_CLASSES: Record<RoleTone, string> = {
  neutral: 'bg-subtle text-fg-secondary border-border-subtle',
  accent: 'bg-accent-subtle text-accent dark:text-indigo-300 border-indigo-500/20',
  emerald:
    'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
  amber: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20',
  rose: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20',
  violet:
    'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/20',
  sky: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20',
  teal: 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/20',
};

export function isRoleTone(value: string): value is RoleTone {
  return value in ROLE_TONE_CLASSES;
}
