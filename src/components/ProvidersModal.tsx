import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  Terminal,
  XCircle,
} from 'lucide-react';
import { formatApiError, type CliProviderId, type CliProviderStatus } from '../lib/api';
import { useProvidersStore } from '../stores/providersStore';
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
  const defaultModels = useProvidersStore((state) => state.defaultModels);
  const recheckProviders = useProvidersStore((state) => state.recheckProviders);
  const setDefaultProvider = useProvidersStore((state) => state.setDefaultProvider);
  const setDefaultModel = useProvidersStore((state) => state.setDefaultModel);
  const showToast = useToastStore((state) => state.showToast);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [modelDrafts, setModelDrafts] = useState<Partial<Record<CliProviderId, string>>>({});

  const readyCount = providers.filter((p) => p.ready).length;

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
      showToast('Select the command and press Ctrl+C to copy it.');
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
        <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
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
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-fg-primary">
            <p className="font-semibold">No AI tool is ready yet</p>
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
                    ? 'border-accent bg-accent-subtle'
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
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-2xs font-medium text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Ready
                        </span>
                      ) : provider.installed ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-2xs font-medium text-amber-700 dark:text-amber-300">
                          <AlertCircle className="h-3 w-3" />
                          Needs sign-in
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-muted">
                          <XCircle className="h-3 w-3" />
                          Not installed
                        </span>
                      )}
                      {isDefault ? (
                        <span className="rounded-full bg-accent px-2 py-0.5 text-2xs font-semibold text-white dark:bg-indigo-600">
                          Default
                        </span>
                      ) : null}
                    </div>
                    {provider.ready && (
                      <p className="mt-1 text-xs text-fg-secondary">{provider.statusNote}</p>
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
                      ? 'Run this command in your terminal, sign in, then select Re-check.'
                      : provider.installHint.replaceAll(String.fromCharCode(96), '')}</p>
                    <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 font-mono text-xs text-fg-primary">
                      <span className="flex items-center gap-1.5 truncate">
                        <Terminal className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                        <span className="truncate">{provider.loginCommand}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyCommand(provider.id, provider.loginCommand)}
                        className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-hover hover:text-fg-primary"
                      >
                        {copiedId === provider.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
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
      </div>
    </Modal>
  );
}
