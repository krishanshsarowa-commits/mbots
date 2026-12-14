import { useEffect, useId, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { plainText } from '../lib/ownerText';
import { formatApiError, type CliProviderId, type CliProviderStatus } from '../lib/api';
import { PROVIDER_IDS, PROVIDER_LABELS, useProvidersStore } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Modal, cn } from '../ui';

export interface ProvidersModalProps {
  open: boolean;
  onClose: () => void;
}

export function ProvidersModal({ open, onClose }: ProvidersModalProps) {
  const providers = useProvidersStore((state) => state.providers);
  const loading = useProvidersStore((state) => state.loading);
  const defaultProviderId = useProvidersStore((state) => state.defaultProviderId);
  const backupProviderId = useProvidersStore((state) => state.backupProviderId);
  const defaultModels = useProvidersStore((state) => state.defaultModels);
  const backupModels = useProvidersStore((state) => state.backupModels);
  const recheckProviders = useProvidersStore((state) => state.recheckProviders);
  const setDefaultProvider = useProvidersStore((state) => state.setDefaultProvider);
  const setBackupProvider = useProvidersStore((state) => state.setBackupProvider);
  const setDefaultModel = useProvidersStore((state) => state.setDefaultModel);
  const setBackupModel = useProvidersStore((state) => state.setBackupModel);
  const showToast = useToastStore((state) => state.showToast);

  const backupSelectId = useId();
  const backupModelInputId = useId();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [modelDrafts, setModelDrafts] = useState<Partial<Record<CliProviderId, string>>>({});
  const [backupModelDrafts, setBackupModelDrafts] = useState<Partial<Record<CliProviderId, string>>>({});

  const readyCount = providers.filter((p) => p.ready).length;
  const selectedBackupStatus = backupProviderId
    ? providers.find((p) => p.id === backupProviderId)
    : undefined;

  const handleRecheck = async () => {
    try {
      const next = await recheckProviders();
      const count = next.filter((p) => p.ready).length;
      showToast(
        count > 0
          ? `${count} AI ${count === 1 ? 'provider' : 'providers'} ready`
          : 'No signed-in AI providers found yet',
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSetDefault = async (id: CliProviderId, name: string) => {
    try {
      await setDefaultProvider(id);
      showToast(`${name} set as default provider`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSaveModel = async (provider: CliProviderStatus) => {
    const val = (modelDrafts[provider.id] ?? defaultModels[provider.id] ?? '').trim();
    try {
      await setDefaultModel(provider.id, val || null);
      showToast(
        val
          ? `Default model for ${provider.name} saved`
          : `${provider.name} reset to automatic model`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSetBackup = async (raw: string) => {
    const next = raw ? (raw as CliProviderId) : null;
    try {
      await setBackupProvider(next);
      showToast(
        next
          ? `${PROVIDER_LABELS[next]} set as automatic backup provider`
          : 'Automatic backup provider turned off',
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSaveBackupModel = async (providerId: CliProviderId, value: string) => {
    const clean = value.trim();
    try {
      await setBackupModel(providerId, clean || null);
      showToast(
        clean
          ? `Backup model for ${PROVIDER_LABELS[providerId]} saved`
          : `Backup model for ${PROVIDER_LABELS[providerId]} set to automatic`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  useEffect(() => {
    if (!copiedId) return;
    const timer = setTimeout(() => setCopiedId(null), 1500);
    return () => clearTimeout(timer);
  }, [copiedId]);

  const handleCopyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(id);
    } catch {
      showToast('Could not copy. Please sign in directly with your AI tool.');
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
      description="Choose one AI tool for your team. You can change it for each minion in Profile."
      footer={footer}
      size="lg"
    >
      <div className="space-y-3">
        {loading && providers.length === 0 && (
          <p role="status" className="p-4 text-sm text-fg-secondary">Checking this computer for AI tools…</p>
        )}
        {readyCount === 0 && !loading ? (
          <div className="rounded-lg border border-danger-border bg-danger-subtle p-3 text-xs text-fg-primary">
            <p className="font-semibold text-danger-ink">No AI tool is ready yet</p>
            <p className="mt-1 text-fg-secondary">
              Install and sign in to any tool below (OpenCode, Claude Code, Codex, or Antigravity),
              then click <strong>Re-check</strong>. You can still hire and organize minions in the
              meantime.
            </p>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3">
          {providers.map((provider) => {
            const isDefault = defaultProviderId === provider.id;
            const currentModelValue =
              modelDrafts[provider.id] ?? defaultModels[provider.id] ?? '';
            const savedModelValue = defaultModels[provider.id] ?? '';
            const modelDirty = currentModelValue.trim() !== savedModelValue.trim();

            return (
              <div
                key={provider.id}
                className={cn(
                  'rounded-lg border p-3 transition-colors duration-fast',
                  isDefault
                    ? 'border-border-strong bg-surface-2 shadow-xs'
                    : 'border-border-subtle bg-surface',
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-semibold text-fg-primary">
                        {provider.name}
                      </h3>
                      {provider.ready ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 text-2xs font-medium text-fg-primary">
                          <CheckCircle2 className="h-3 w-3" />
                          Ready
                        </span>
                      ) : provider.installed ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-2xs font-medium text-danger-ink">
                          <AlertCircle className="h-3 w-3" />
                          Needs sign-in
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-muted">
                          <XCircle className="h-3 w-3" />
                          Not installed
                        </span>
                      )}
                      {isDefault ? (
                        <span className="rounded-full bg-accent px-2 py-0.5 text-2xs font-semibold text-accent-fg">
                          Default
                        </span>
                      ) : null}
                    </div>
                    {provider.ready && (
                      <p className="mt-1 text-xs text-fg-secondary">{plainText(provider.statusNote)}</p>
                    )}
                  </div>

                  {provider.ready && !isDefault ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleSetDefault(provider.id, provider.name)}
                    >
                      Set as default
                    </Button>
                  ) : null}
                </div>

                {!provider.ready ? (
                  <div className="mt-2 text-xs text-fg-secondary space-y-1.5">
                    <p>{provider.installed
                      ? 'Sign in to ' + provider.name + ', then select Re-check.'
                      : 'Install ' + provider.name + ' and sign in, then select Re-check.'}</p>
                    <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary">
                      <span className="flex items-center gap-1.5 truncate">
                        <span>Sign-in shortcut</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyCommand(provider.id, provider.loginCommand)}
                        className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-hover hover:text-fg-primary"
                      >
                        {copiedId === provider.id ? (
                          <>
                            <Check className="h-3 w-3 text-fg-primary" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy shortcut</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label
                      htmlFor={`default-model-${provider.id}`}
                      className="text-2xs font-medium text-fg-muted"
                    >
                      Default model
                    </label>
                    {provider.models.length > 0 ? (
                      <select
                        id={`default-model-${provider.id}`}
                        value={currentModelValue}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          void setDefaultModel(provider.id, nextVal || null).then(() => {
                            showToast(
                              nextVal
                                ? `Default model set to ${nextVal}`
                                : `${provider.name} set to automatic model`,
                            );
                          }).catch((err) => showToast(formatApiError(err)));
                        }}
                        className="h-8 flex-1 min-w-[180px] rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                      >
                        <option value="">Automatic</option>
                        {provider.models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <>
                        <input
                          id={`default-model-${provider.id}`}
                          type="text"
                          maxLength={120}
                          value={currentModelValue}
                          onChange={(e) =>
                            setModelDrafts((prev) => ({
                              ...prev,
                              [provider.id]: e.target.value,
                            }))
                          }
                          placeholder="Automatic"
                          className="h-8 flex-1 min-w-[180px] rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                        />
                        {modelDirty ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleSaveModel(provider)}
                          >
                            Save
                          </Button>
                        ) : null}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Global Backup AI Provider */}
        <div className="rounded-lg border border-border-strong bg-surface-2 p-3.5 space-y-2.5">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-fg-primary" aria-hidden="true" />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-fg-primary">
                Automatic backup AI provider
              </h3>
              <p className="text-2xs text-fg-secondary">
                Scheduled work can switch providers if the first one is unavailable. A teammate’s profile can override this choice.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor={backupSelectId}
                className="block text-2xs font-medium text-fg-muted mb-1"
              >
                Backup AI tool
              </label>
              <select
                id={backupSelectId}
                disabled={loading}
                value={backupProviderId ?? ''}
                onChange={(e) => void handleSetBackup(e.target.value)}
                className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              >
                <option value="">None (off)</option>
                {PROVIDER_IDS.map((pid) => {
                  const status = providers.find((p) => p.id === pid);
                  return (
                    <option key={pid} value={pid}>
                      {PROVIDER_LABELS[pid]}
                      {status && !status.ready ? ' (not signed in)' : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            {backupProviderId ? (
              <div>
                <label
                  htmlFor={backupModelInputId}
                  className="block text-2xs font-medium text-fg-muted mb-1"
                >
                  Backup model
                </label>
                {selectedBackupStatus && selectedBackupStatus.models.length > 0 ? (
                  <select
                    id={backupModelInputId}
                    value={backupModels[backupProviderId] ?? ''}
                    onChange={(e) => void handleSaveBackupModel(backupProviderId, e.target.value)}
                    className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                  >
                    <option value="">Automatic (provider default)</option>
                    {backupModels[backupProviderId] && !selectedBackupStatus.models.includes(backupModels[backupProviderId]) ? (
                      <option value={backupModels[backupProviderId]}>{backupModels[backupProviderId]}</option>
                    ) : null}
                    {selectedBackupStatus.models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="flex items-center gap-1">
                    <input
                      id={backupModelInputId}
                      type="text"
                      maxLength={120}
                      value={backupModelDrafts[backupProviderId] ?? backupModels[backupProviderId] ?? ''}
                      onChange={(e) =>
                        setBackupModelDrafts((prev) => ({
                          ...prev,
                          [backupProviderId]: e.target.value,
                        }))
                      }
                      placeholder="Automatic"
                      className="min-w-0 flex-1 h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                    />
                    {(backupModelDrafts[backupProviderId] ?? backupModels[backupProviderId] ?? '').trim() !==
                    (backupModels[backupProviderId] ?? '').trim() ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          void handleSaveBackupModel(
                            backupProviderId,
                            backupModelDrafts[backupProviderId] ?? '',
                          )
                        }
                      >
                        Save
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
          </div>
          {selectedBackupStatus && !selectedBackupStatus.ready ? (
            <p role="status" className="text-xs font-medium text-danger-ink">
              Sign in to {selectedBackupStatus.name} to use this backup.
            </p>
          ) : backupProviderId && backupProviderId === defaultProviderId &&
            (backupModels[backupProviderId] ?? '') === (defaultModels[backupProviderId] ?? '') ? (
            <p role="status" className="text-xs font-medium text-danger-ink">
              This matches your default. Choose a different provider or model for those schedules.
            </p>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
