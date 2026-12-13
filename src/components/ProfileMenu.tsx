import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { User } from 'lucide-react';
import { IconButton } from '../ui';

const ProfileMenuItems = lazy(() =>
  import('./ProfileMenuItems').then((m) => ({ default: m.ProfileMenuItems })),
);

export interface ProfileMenuProps {
  onOpenBriefing?: () => void;
  onOpenAutomations?: () => void;
  onOpenArchitect: () => void;
  onOpenOrgChart: () => void;
  onOpenApps: () => void;
  onOpenRoles: () => void;
  onOpenProviders: () => void;
}

export function ProfileMenu(props: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    containerRef.current?.querySelector('button')?.focus();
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
        <Suspense fallback={null}>
          <ProfileMenuItems {...props} close={close} />
        </Suspense>
      ) : null}
    </div>
  );
}
