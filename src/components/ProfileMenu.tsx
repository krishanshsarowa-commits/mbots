import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { cn } from '../ui';

const ProfileMenuItems = lazy(() =>
  import('./ProfileMenuItems').then((m) => ({ default: m.ProfileMenuItems })),
);

export interface ProfileMenuProps {
  onOpenMuse?: () => void;
  onOpenBriefing?: () => void;
  onOpenAutomations?: () => void;
  onOpenArchitect: () => void;
  onOpenOrgChart: () => void;
  onOpenApps: () => void;
  onOpenRoles: () => void;
  onOpenProviders: () => void;
  onOpenComputers?: () => void;
  onOpenPhoneAccess?: () => void;
  providerAttention?: boolean;
}

export function ProfileMenu(props: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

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
        event.preventDefault();
        close();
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
    <div ref={containerRef} className="relative w-full">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Settings — Open profile and theme menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'relative w-full flex flex-col items-center justify-center gap-1 rounded-md px-1 py-2',
          'transition-colors duration-fast ease-out select-none',
          open
            ? 'bg-accent text-accent-fg'
            : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
        )}
      >
        <Settings className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
        <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-[0.01em] truncate max-w-full">
          Settings
        </span>
        {props.providerAttention ? (
          <span
            aria-label="AI provider setup needed"
            className="pointer-events-none absolute right-2 top-1.5 h-2 w-2 rounded-full bg-danger ring-2 ring-rail"
          />
        ) : null}
      </button>

      {open ? (
        <Suspense fallback={null}>
          <ProfileMenuItems {...props} close={close} />
        </Suspense>
      ) : null}
    </div>
  );
}
