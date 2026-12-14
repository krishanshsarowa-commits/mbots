import { useEffect, useId, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import { formatApiError, type ConnectedApp } from '../lib/api';
import { useAppsStore } from '../stores/appsStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Input, Modal, cn } from '../ui';

interface ServerConfig {
  url?: string;
  command?: string;
  args?: string[];
  headerNames?: string[];
  envNames?: string[];
}

export function ComposioKeyCard() {
  const composioStatus = useAppsStore((s) => s.composioStatus);
  const saveComposioKey = useAppsStore((s) => s.saveComposioKey);
  const showToast = useToastStore((s) => s.showToast);

  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const apiKeyInputId = useId();

  const handleSaveKey = async () => {
    if (savingKey) return;
    const trimmed = apiKeyDraft.trim();
    if (!trimmed) {
      showToast('Enter your Composio API key first.');
      return;
    }
    setSavingKey(true);
    try {
      await saveComposioKey(trimmed);
      setApiKeyDraft('');
      setEditingKey(false);
      showToast('Composio connected');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearKey = async () => {
    if (savingKey) return;
    setSavingKey(true);
    try {
      await saveComposioKey('');
      setEditingKey(false);
      showToast('Composio API key cleared');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingKey(false);
    }
  };

  return (
    <div className="rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5">
      {composioStatus.configured && !editingKey ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-fg-primary" aria-hidden="true" />
            <span className="font-medium text-fg-primary">Composio key saved</span>
            <span className="rounded-full bg-subtle px-2 py-0.5 font-mono text-2xs text-fg-muted border border-border-subtle">
              {composioStatus.maskedKey}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => setEditingKey(true)}>
              Update key
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={savingKey}
              onClick={() => void handleClearKey()}
            >
              Clear
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={apiKeyInputId}
              className="flex items-center gap-1.5 text-xs font-medium text-fg-primary"
            >
              <KeyRound className="h-3.5 w-3.5 text-fg-primary" aria-hidden="true" />
              <span>Composio API key</span>
            </label>
            {editingKey ? (
              <button
                type="button"
                onClick={() => {
                  setEditingKey(false);
                  setApiKeyDraft('');
                }}
                className="text-2xs text-fg-muted hover:text-fg-primary"
              >
                Cancel
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={apiKeyInputId}
              type="password"
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              placeholder="Paste your API key"
              wrapperClassName="min-w-[170px] flex-1"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={savingKey || !apiKeyDraft.trim()}
              onClick={() => void handleSaveKey()}
            >
              {savingKey ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : null}
              <span>Save & verify</span>
            </Button>
          </div>
          <p className="text-2xs text-fg-muted">
            Find your key at composio.dev. M Bots stores it privately on this computer.
          </p>
        </div>
      )}
    </div>
  );
}

export interface DirectMcpFormModalProps {
  open: boolean;
  editingApp: ConnectedApp | null;
  onClose: () => void;
  onSaved?: (app: ConnectedApp) => void;
}

export function DirectMcpFormModal({
  open,
  editingApp,
  onClose,
  onSaved,
}: DirectMcpFormModalProps) {
  const saveDirectMcp = useAppsStore((s) => s.saveDirectMcp);
  const showToast = useToastStore((s) => s.showToast);

  const [directKind, setDirectKind] = useState<'mcp_http' | 'mcp_stdio'>('mcp_http');
  const [directName, setDirectName] = useState('');
  const [directUrl, setDirectUrl] = useState('');
  const [directHeaderName, setDirectHeaderName] = useState('Authorization');
  const [directHeaderValue, setDirectHeaderValue] = useState('');
  const [directCommand, setDirectCommand] = useState('');
  const [directArgs, setDirectArgs] = useState('');
  const [directEnvKey, setDirectEnvKey] = useState('');
  const [directEnvValue, setDirectEnvValue] = useState('');
  const [editingConfig, setEditingConfig] = useState<ServerConfig | null>(null);
  const [clearSecret, setClearSecret] = useState(false);
  const [savingDirect, setSavingDirect] = useState(false);

  const directNameId = useId();
  const directUrlId = useId();
  const directCmdId = useId();

  useEffect(() => {
    if (!open) return;
    let config: ServerConfig = {};
    if (editingApp) {
      try {
        config = JSON.parse(editingApp.configJson) as ServerConfig;
      } catch {
        config = {};
      }
    }
    setEditingConfig(editingApp ? config : null);
    setDirectKind(editingApp?.kind === 'mcp_stdio' ? 'mcp_stdio' : 'mcp_http');
    setDirectName(editingApp?.name ?? '');
    setDirectUrl(config.url ?? '');
    setDirectHeaderName(config.headerNames?.[0] ?? 'Authorization');
    setDirectHeaderValue('');
    setDirectCommand(config.command ?? '');
    setDirectArgs(config.args?.join('\n') ?? '');
    setDirectEnvKey(config.envNames?.[0] ?? '');
    setDirectEnvValue('');
    setClearSecret(false);
  }, [open, editingApp]);

  const parsedArgs = directArgs
    .split('\n')
    .map((arg) => arg.trim())
    .filter(Boolean);
  const savedSecret = Boolean(
    editingConfig?.headerNames?.length || editingConfig?.envNames?.length,
  );
  const targetChanged =
    Boolean(editingApp && editingConfig) &&
    (directKind === 'mcp_http'
      ? directUrl.trim() !== (editingConfig?.url ?? '')
      : directCommand.trim() !== (editingConfig?.command ?? '') ||
        JSON.stringify(parsedArgs) !== JSON.stringify(editingConfig?.args ?? []));
  const hasNewSecret = Boolean(
    (directKind === 'mcp_http' ? directHeaderValue : directEnvValue).trim(),
  );

  const handleSaveDirect = async () => {
    if (savingDirect) return;
    const name = directName.trim();
    if (!name) {
      showToast('Give this app a short name.');
      return;
    }
    if (hasNewSecret && !(directKind === 'mcp_http' ? directHeaderName : directEnvKey).trim()) {
      showToast('Enter a name for the credential.');
      return;
    }
    if (targetChanged && savedSecret && !hasNewSecret && !clearSecret) {
      showToast('Enter the credential for this server or remove the saved one.');
      return;
    }
    setSavingDirect(true);
    try {
      const headers =
        directKind === 'mcp_http' && directHeaderName.trim() && directHeaderValue.trim()
          ? { [directHeaderName.trim()]: directHeaderValue.trim() }
          : undefined;
      const env =
        directKind === 'mcp_stdio' && directEnvKey.trim() && directEnvValue.trim()
          ? { [directEnvKey.trim()]: directEnvValue.trim() }
          : undefined;
      const saved = await saveDirectMcp({
        id: editingApp?.id,
        kind: directKind,
        name,
        category: 'custom',
        iconKey: directKind === 'mcp_http' ? 'globe' : 'terminal',
        url: directKind === 'mcp_http' ? directUrl.trim() : undefined,
        headers,
        command: directKind === 'mcp_stdio' ? directCommand.trim() : undefined,
        args: directKind === 'mcp_stdio' ? parsedArgs : undefined,
        env,
        replaceSecrets: !editingApp || hasNewSecret || clearSecret || Boolean(targetChanged),
      });
      if (saved.status === 'connected') {
        showToast(`${saved.name} connected (${saved.tools.length} actions discovered)`);
      } else {
        showToast(saved.lastError ?? `${saved.name} saved — check settings and click Test.`);
      }
      onSaved?.(saved);
      onClose();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingDirect(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!savingDirect) onClose();
      }}
      title={editingApp ? 'Edit Direct MCP Server' : 'Add Direct MCP Server'}
      description="Only add servers you trust. A local command runs on this computer with your account’s permissions."
      size="md"
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSaveDirect();
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-fg-secondary">Connection type</span>
          <div className="inline-flex rounded-full border border-border-subtle bg-subtle p-0.5 text-2xs">
            <button
              type="button"
              aria-pressed={directKind === 'mcp_http'}
              disabled={Boolean(editingApp)}
              onClick={() => setDirectKind('mcp_http')}
              className={cn(
                'rounded-full px-2.5 py-1 font-medium transition-colors duration-fast',
                directKind === 'mcp_http'
                  ? 'bg-accent text-accent-fg'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              Remote URL
            </button>
            <button
              type="button"
              aria-pressed={directKind === 'mcp_stdio'}
              disabled={Boolean(editingApp)}
              onClick={() => setDirectKind('mcp_stdio')}
              className={cn(
                'rounded-full px-2.5 py-1 font-medium transition-colors duration-fast',
                directKind === 'mcp_stdio'
                  ? 'bg-accent text-accent-fg'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              Local Command
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          <div>
            <label
              htmlFor={directNameId}
              className="block text-2xs font-medium text-fg-secondary mb-1"
            >
              App name
            </label>
            <Input
              id={directNameId}
              value={directName}
              onChange={(e) => setDirectName(e.target.value)}
              placeholder="e.g., Company CRM, Linear, Local SQLite"
            />
          </div>

          {savedSecret ? (
            <div className="space-y-1 rounded-lg border border-border-subtle bg-surface-2 p-2.5 text-xs text-fg-secondary">
              <p>
                {targetChanged
                  ? 'The server changed. Enter a new credential or remove the saved one.'
                  : 'Leave the secret blank to keep the saved credential.'}
              </p>
              <label className="flex items-center gap-2 text-fg-primary">
                <input
                  type="checkbox"
                  checked={clearSecret}
                  disabled={hasNewSecret}
                  onChange={(e) => setClearSecret(e.target.checked)}
                />
                Remove saved credential
              </label>
            </div>
          ) : null}

          {directKind === 'mcp_http' ? (
            <>
              <div>
                <label
                  htmlFor={directUrlId}
                  className="block text-2xs font-medium text-fg-secondary mb-1"
                >
                  Server URL
                </label>
                <Input
                  id={directUrlId}
                  value={directUrl}
                  onChange={(e) => setDirectUrl(e.target.value)}
                  placeholder="https://mcp.yourcompany.com/mcp"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-2xs font-medium text-fg-secondary mb-1">
                    Header name (optional)
                  </label>
                  <Input
                    aria-label="Header name"
                    autoComplete="off"
                    value={directHeaderName}
                    onChange={(e) => setDirectHeaderName(e.target.value)}
                    placeholder="Authorization"
                  />
                </div>
                <div>
                  <label className="block text-2xs font-medium text-fg-secondary mb-1">
                    Secret value (optional)
                  </label>
                  <Input
                    type="password"
                    aria-label="Secret value"
                    autoComplete="off"
                    disabled={clearSecret}
                    value={directHeaderValue}
                    onChange={(e) => setDirectHeaderValue(e.target.value)}
                    placeholder="Bearer ..."
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor={directCmdId}
                    className="block text-2xs font-medium text-fg-secondary mb-1"
                  >
                    Command
                  </label>
                  <Input
                    id={directCmdId}
                    value={directCommand}
                    onChange={(e) => setDirectCommand(e.target.value)}
                    placeholder="npx"
                  />
                </div>
                <div>
                  <label className="block text-2xs font-medium text-fg-secondary mb-1">
                    Arguments (one per line)
                  </label>
                  <textarea
                    aria-label="Arguments (one per line)"
                    rows={2}
                    className="w-full rounded-md border border-border-subtle bg-surface px-2 py-1 text-xs text-fg-primary"
                    value={directArgs}
                    onChange={(e) => setDirectArgs(e.target.value)}
                    placeholder={'-y\n@modelcontextprotocol/server-github'}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-2xs font-medium text-fg-secondary mb-1">
                    Variable name (optional)
                  </label>
                  <Input
                    aria-label="Variable name"
                    autoComplete="off"
                    value={directEnvKey}
                    onChange={(e) => setDirectEnvKey(e.target.value)}
                    placeholder="GITHUB_TOKEN"
                  />
                </div>
                <div>
                  <label className="block text-2xs font-medium text-fg-secondary mb-1">
                    Secret value (optional)
                  </label>
                  <Input
                    type="password"
                    aria-label="Secret value"
                    autoComplete="off"
                    disabled={clearSecret}
                    value={directEnvValue}
                    onChange={(e) => setDirectEnvValue(e.target.value)}
                    placeholder="Stored privately on this PC"
                  />
                </div>
              </div>
            </>
          )}
        </div>

        <p className="text-xs text-fg-secondary">
          {directKind === 'mcp_stdio'
            ? 'Only run commands you trust. Put passwords and keys in the secret field, never in arguments.'
            : 'Use HTTPS for remote servers. Keep keys out of the address and put them in the secret field.'}
        </p>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border-subtle">
          <Button variant="ghost" size="sm" disabled={savingDirect} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={savingDirect} type="submit">
            {savingDirect ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : null}
            <span>{editingApp ? 'Save & test' : 'Connect & discover tools'}</span>
          </Button>
        </div>
      </form>
    </Modal>
  );
}
