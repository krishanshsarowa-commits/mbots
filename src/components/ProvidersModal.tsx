import { RefreshCw } from 'lucide-react';
import { formatApiError } from '../lib/api';
import { useProvidersStore } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Modal, cn } from '../ui';
import { ProvidersView } from './ProvidersView';

export interface ProvidersModalProps {
  open: boolean;
  onClose: () => void;
  /** Optional account to repair from a bot’s profile or chat. */
  initialAccountId?: string | null;
}

export function ProvidersModal({ open, onClose, initialAccountId = null }: ProvidersModalProps) {
  const loading = useProvidersStore((s) => s.loading);
  const recheckAccounts = useProvidersStore((s) => s.recheckAccounts);
  const showToast = useToastStore((s) => s.showToast);

  const handleRecheck = async () => {
    try {
      const next = await recheckAccounts();
      const count = next.filter((a) => a.enabled && a.ready).length;
      showToast(
        count > 0
          ? `${count} AI ${count === 1 ? 'account' : 'accounts'} ready on This computer`
          : 'No AI accounts ready yet',
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const footer = (
    <>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void handleRecheck()}
        disabled={loading}
      >
        <RefreshCw className={cn('h-3.5 w-3.5', loading && 'motion-safe:animate-spin')} />
        <span>{loading ? 'Checking…' : 'Re-check'}</span>
      </Button>
      <Button variant="primary" size="sm" onClick={onClose}>
        Done
      </Button>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="AI Providers"
      description="Manage AI accounts on This computer. Assign a specific account to any teammate in Profile."
      footer={footer}
      size="xl"
      bodyClassName="p-0 flex flex-col"
    >
      <ProvidersView mode="modal" onClose={onClose} initialAccountId={initialAccountId} />
    </Modal>
  );
}
