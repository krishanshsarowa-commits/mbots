import { Modal } from '../ui';
import { ConnectedAppsView } from './ConnectedAppsView';

export interface ConnectedAppsModalProps {
  open: boolean;
  onClose: () => void;
  /** Optional app ID to open directly in its detail/permissions view. */
  initialAppId?: string | null;
}

export function ConnectedAppsModal({ open, onClose, initialAppId }: ConnectedAppsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Connected Apps"
      description="Choose the tools each bot can use."
      size="xl"
      bodyClassName="p-0 flex flex-col"
    >
      <ConnectedAppsView onClose={onClose} mode="modal" initialAppId={initialAppId} />
    </Modal>
  );
}
