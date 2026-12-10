import { useEffect, useRef, useState } from 'react';
import { Check, Monitor, Moon, Sun, User } from 'lucide-react';
import { useThemeStore, type ThemePreference } from '../stores/themeStore';
import { IconButton, cn } from '../ui';

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

export function ProfileMenu() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const preference = useThemeStore((state) => state.preference);
  const setTheme = useThemeStore((state) => state.setTheme);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative flex items-center gap-2">
      <IconButton
        aria-label="Open profile and theme menu"
        aria-haspopup="menu"
        aria-expanded={open}
        variant="subtle"
        active={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <User className="h-4 w-4" />
      </IconButton>

      {open ? (
        <div
          role="menu"
          aria-label="Appearance settings"
          className={cn(
            'absolute left-0 top-10 z-40 w-48 rounded-lg border border-border-subtle',
            'bg-surface p-1.5 shadow-md transition-all duration-fast ease-out',
          )}
        >
          <div className="px-2 py-1.5 text-2xs font-semibold uppercase tracking-wider text-fg-muted">
            Theme
          </div>
          {THEME_OPTIONS.map(({ value, label, Icon }) => {
            const active = preference === value;
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  void setTheme(value);
                  setOpen(false);
                }}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-sm',
                  'transition-colors duration-fast ease-out',
                  active
                    ? 'bg-active text-accent font-medium'
                    : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                <span className="flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                {active ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
