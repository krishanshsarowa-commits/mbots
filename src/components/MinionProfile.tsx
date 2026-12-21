import { applyPlainEdits, memoryNotes, plainText } from '../lib/ownerText';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Brain,
  CalendarClock,
  Clock,
  Cpu,
  FolderOpen,
  GitFork,
  Globe,
  Laptop,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Shield,
  ShieldCheck,
  UserMinus,
} from 'lucide-react';
import {
  formatApiError,
  getMinionMemory,
  getMinionRunLog,
  openMinionFolder,
  setMinionMemory,
  type Automation,
  type BotChoice,
  type Minion,
  type PermissionLevel,
  type Role,
} from '../lib/api';
import { formatEffortLabel } from '../lib/modelChoices';
import { formatScheduleSummary } from '../lib/scheduleFormat';
import { PERMISSION_OPTIONS } from '../lib/starterPrompts';
import { isTauriEnvironment } from '../lib/tauri';
import { useAppsStore } from '../stores/appsStore';
import { useAutomationsStore } from '../stores/automationsStore';
import { useBotExpression } from '../stores/botActivityStore';
import { useBrowserStore } from '../stores/browserStore';
import { useChannelsStore } from '../stores/channelsStore';
import { useChatStore } from '../stores/chatStore';
import { useComputersStore } from '../stores/computersStore';
import { useMinionsStore } from '../stores/minionsStore';
import {
  resolveEffectiveAccount,
  useProvidersStore,
} from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, BotStatusBadge, Button, Modal, RoleBadge, cn } from '../ui';
import { AppAccessControl } from './AppAccessControl';
import { AppIcon } from './AppIcon';
import { EditMinionModal } from './EditMinionModal';
import { ModelPickerTrigger } from './ModelPickerTrigger';
const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((m) => ({ default: m.MarkdownContent })),
);
const BrowserSettingsPanel = lazy(() =>
  import('./BrowserSettingsPanel').then((m) => ({ default: m.BrowserSettingsPanel })),
);
const AutomationEditorModal = lazy(() =>
  import('./AutomationEditorModal').then((m) => ({ default: m.AutomationEditorModal })),
);

type ProfileTab = 'instructions' | 'apps' | 'browser' | 'automations' | 'memory' | 'activity';

export interface MinionProfileProps {
  minion: Minion;
  role: Role | undefined;
  initialTab?: ProfileTab;
  onBackToChat?: () => void;
  onOpenProviders?: (accountId?: string | null) => void;
  onOpenApps?: () => void;
  onOpenAutomations?: () => void;
  onAskInChat?: (prompt: string) => void;
}

export function MinionProfile({
  minion,
  role,
  initialTab = 'instructions',
  onBackToChat,
  onOpenProviders,
  onOpenApps,
  onOpenAutomations,
  onAskInChat,
}: MinionProfileProps) {
  const botExpression = useBotExpression(minion.id);
  const cachedInstructions = useMinionsStore(
    (state) => state.instructionsCache[minion.id],
  );
  const loadInstructions = useMinionsStore((state) => state.loadInstructions);
  const saveInstructions = useMinionsStore((state) => state.saveInstructions);
  const allMinions = useMinionsStore((state) => state.minions);
  const setManager = useMinionsStore((state) => state.setManager);
  const setPinned = useMinionsStore((state) => state.setPinned);
  const setPermission = useMinionsStore((state) => state.setPermission);
  const setProviderAccount = useMinionsStore((state) => state.setProviderAccount);
  const setBackupProviderAccount = useMinionsStore((state) => state.setBackupProviderAccount);
  const setAssignedComputer = useMinionsStore((state) => state.setAssignedComputer);
  const letGoMinion = useMinionsStore((state) => state.letGoMinion);
  const computersOverview = useComputersStore((state) => state.overview);
  const remoteAccounts = useComputersStore((state) => state.remoteAccounts);
  const loadComputersOverview = useComputersStore((state) => state.loadOverview);
  const loadRemoteAccounts = useComputersStore((state) => state.loadRemoteAccounts);
  const clearMinionState = useChatStore((state) => state.clearMinionState);
  const isBotStreaming = useChatStore((state) => {
    const list = state.threadsByMinionId[minion.id] ?? [];
    if (list.some((t) => Boolean(state.streamingByThreadId[t.id]))) return true;
    const active = state.activeThreadIdByMinionId[minion.id];
    if (active && state.streamingByThreadId[active]) return true;
    return Object.values(state.streamingByThreadId).some((s) => s.minionId === minion.id);
  });
  const [changingPrimary, setChangingPrimary] = useState(false);
  const minionIdRef = useRef(minion.id);
  minionIdRef.current = minion.id;
  const providers = useProvidersStore((state) => state.providers);
  const accounts = useProvidersStore((state) => state.accounts);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const defaultProviderId = useProvidersStore((state) => state.defaultProviderId);
  const defaultAccountId = useProvidersStore((state) => state.defaultAccountId);
  const defaultModels = useProvidersStore((state) => state.defaultModels);
  const connectedApps = useAppsStore((state) => state.apps);
  const minionAppPerms = useAppsStore(
    (state) => state.permissionsByMinionId[minion.id],
  );
  const browserSettings = useBrowserStore((state) => state.settingsByMinionId[minion.id]);
  const browserWorkflows = useBrowserStore((state) => state.workflowsByMinionId[minion.id]);
  const allAutomations = useAutomationsStore((state) => state.automations);
  const automationsLoaded = useAutomationsStore((state) => state.loaded);
  const loadAutomationsData = useAutomationsStore((state) => state.loadAutomationsData);
  const toggleAutomation = useAutomationsStore((state) => state.toggleAutomation);
  const runs = useAutomationsStore((s) => s.runs);
  const stopRun = useAutomationsStore((s) => s.stopRun);
  const triggerRunNow = useAutomationsStore((state) => state.triggerRunNow);
  const showToast = useToastStore((state) => state.showToast);

  const editorId = useId();
  const memoryId = useId();
  const permSelectId = useId();
  const managerSelectId = useId();
  const computerSelectId = useId();
  const remoteAccountSelectId = useId();
  const [savingComputer, setSavingComputer] = useState(false);

  const [activeTab, setActiveTab] = useState<ProfileTab>(initialTab);
  const [autoEditorOpen, setAutoEditorOpen] = useState(false);
  const [editingAuto, setEditingAuto] = useState<Automation | null>(null);
  const [busyAutoId, setBusyAutoId] = useState<string | null>(null);
  const [savedContent, setSavedContent] = useState<string>(plainText(cachedInstructions ?? ''));
  const [draft, setDraft] = useState<string>(plainText(cachedInstructions ?? ''));
  const [instructionsReady, setInstructionsReady] = useState(false);
  const [memoryReady, setMemoryReady] = useState(false);
  const [saving, setSaving] = useState(false);

  const rawMemory = useRef('');
  const [savedMemory, setSavedMemory] = useState<string>('');
  const [memoryDraft, setMemoryDraft] = useState<string>('');
  const [savingMemory, setSavingMemory] = useState(false);

  const [runLog, setRunLog] = useState<string>('');
  const [loadingLog, setLoadingLog] = useState(false);

  const [pinBusy, setPinBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [letGoOpen, setLetGoOpen] = useState(false);
  const [lettingGo, setLettingGo] = useState(false);

  const minionId = minion.id;
  const isPinned = minion.pinnedAt !== null;
  const isDirty = draft !== savedContent;
  const isMemoryDirty = memoryDraft !== savedMemory;

  const effectivePrimary = useMemo(
    () =>
      resolveEffectiveAccount(
        minion,
        accounts,
        defaultAccountId,
        providers,
        defaultProviderId,
        defaultModels,
      ),
    [accounts, defaultAccountId, defaultModels, defaultProviderId, minion, providers],
  );

  const assignedPrimaryAccountId =
    minion.providerAccountId ?? (minion.providerId ? `sys-${minion.providerId}` : null);
  const assignedBackupAccountId =
    minion.backupProviderAccountId ??
    (minion.backupProviderId ? `sys-${minion.backupProviderId}` : null);

  const selectedBackupAccount = useMemo(
    () => (assignedBackupAccountId ? accounts.find((a) => a.id === assignedBackupAccountId) : undefined),
    [accounts, assignedBackupAccountId],
  );

  const selectedBackupStatus = useMemo(() => {
    const pid = minion.backupProviderId;
    return pid ? providers.find((p) => p.id === pid) : undefined;
  }, [minion.backupProviderId, providers]);

  const minionAutomations = useMemo(
    () => allAutomations.filter((a) => a.minionId === minion.id),
    [allAutomations, minion.id],
  );
  const enabledAutomationsCount = useMemo(
    () => minionAutomations.filter((a) => a.enabled).length,
    [minionAutomations],
  );

  useEffect(() => {
    if (activeTab === 'automations' && !automationsLoaded) {
      void loadAutomationsData().catch(() => {});
    }
  }, [activeTab, automationsLoaded, loadAutomationsData]);

  useEffect(() => {
    void loadComputersOverview().catch(() => {});
    void loadRemoteAccounts(null).catch(() => {});
  }, [loadComputersOverview, loadRemoteAccounts]);

  const pairedComputers = useMemo(
    () => (computersOverview?.pairedComputers ?? []).filter((c) => c.status === 'paired'),
    [computersOverview?.pairedComputers],
  );
  const isAutoComputer = minion.computerAssignmentMode === 'auto';
  const assignedComputerId =
    !isAutoComputer && minion.assignedComputerId && minion.assignedComputerId !== 'local'
      ? minion.assignedComputerId
      : null;
  const assignedComputerObj = useMemo(
    () =>
      assignedComputerId
        ? (computersOverview?.pairedComputers ?? []).find((c) => c.deviceId === assignedComputerId) ??
          null
        : null,
    [assignedComputerId, computersOverview?.pairedComputers],
  );
  const accountsOnAssignedComputer = useMemo(
    () =>
      assignedComputerId
        ? remoteAccounts.filter((a) => a.computerId === assignedComputerId)
        : [],
    [assignedComputerId, remoteAccounts],
  );

  const handleAssignedComputerChange = async (nextComputerId: string) => {
    if (savingComputer) return;
    setSavingComputer(true);
    const normalized = nextComputerId || null;
    const isNextAuto = normalized === 'auto';
    try {
      const firstReady =
        normalized && !isNextAuto
          ? remoteAccounts.find((a) => a.computerId === normalized && a.state === 'ready')
              ?.accountId ?? null
          : null;
      await setAssignedComputer(minion.id, normalized, firstReady);
      if (isNextAuto) {
        showToast(`${minion.name} set to Auto computer placement`);
      } else if (!normalized) {
        showToast(`${minion.name} now runs on This computer`);
      } else {
        const target = pairedComputers.find((p) => p.deviceId === normalized);
        showToast(`${minion.name} assigned to ${target?.displayName ?? 'paired computer'}`);
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingComputer(false);
    }
  };

  const handleRemoteAccountChange = async (nextAccountId: string) => {
    if (savingComputer || !assignedComputerId) return;
    setSavingComputer(true);
    try {
      await setAssignedComputer(minion.id, assignedComputerId, nextAccountId || null);
      const acct = accountsOnAssignedComputer.find((a) => a.accountId === nextAccountId);
      showToast(
        acct
          ? `${minion.name} will run with ${acct.name}`
          : `${minion.name} will use the first ready account on ${assignedComputerObj?.displayName ?? 'the paired computer'}`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingComputer(false);
    }
  };

  // The profile is keyed by minion. Changing models must not reset either editor.
  useEffect(() => {
    let cancelled = false;
    void loadInstructions(minionId)
      .then((result) => {
        if (cancelled) return;
        setSavedContent(plainText(result.content));
        setDraft(plainText(result.content));
        setInstructionsReady(true);
        if (result.recreated) {
          showToast('Instructions were missing and restored from the role template.');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        showToast(formatApiError(err));
      });

    void getMinionMemory(minionId)
      .then((mem) => {
        if (cancelled) return;
        rawMemory.current = mem;
        setSavedMemory(memoryNotes(mem));
        setMemoryDraft(memoryNotes(mem));
        setMemoryReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        showToast(formatApiError(err));
      });

    return () => {
      cancelled = true;
    };
  }, [minionId, loadInstructions, showToast]);

  const handleSaveInstructions = useCallback(async () => {
    if (!isDirty || saving) return;
    setSaving(true);
    try {
      await saveInstructions(minionId, applyPlainEdits(cachedInstructions ?? '', draft));
      setSavedContent(draft);
      showToast('Instructions saved');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSaving(false);
    }
  }, [cachedInstructions, draft, isDirty, minionId, saveInstructions, saving, showToast]);

  const handleSaveMemory = useCallback(async () => {
    if (!isMemoryDirty || savingMemory) return;
    setSavingMemory(true);
    try {
      const updated = applyPlainEdits(rawMemory.current, memoryDraft, true);
      await setMinionMemory(minionId, updated);
      rawMemory.current = updated;
      setSavedMemory(memoryDraft);
      showToast('Memory saved');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingMemory(false);
    }
  }, [isMemoryDirty, memoryDraft, minionId, savingMemory, showToast]);

  const handleRefreshLog = useCallback(async () => {
    setLoadingLog(true);
    try {
      const log = await getMinionRunLog(minionId);
      setRunLog(log);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setLoadingLog(false);
    }
  }, [minionId, showToast]);

  useEffect(() => {
    if (activeTab === 'activity') void handleRefreshLog();
  }, [activeTab, handleRefreshLog]);

  // Ctrl/Cmd+S shortcut saves the active editor (Instructions or Memory)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        if (editOpen || letGoOpen || document.querySelector('[role="dialog"]')) return;
        event.preventDefault();
        if (activeTab === 'instructions' && isDirty && !saving) {
          void handleSaveInstructions();
        } else if (activeTab === 'memory' && isMemoryDirty && !savingMemory) {
          void handleSaveMemory();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTab,
    editOpen,
    handleSaveInstructions,
    handleSaveMemory,
    isDirty,
    isMemoryDirty,
    letGoOpen,
    saving,
    savingMemory,
  ]);

  const [savingManager, setSavingManager] = useState(false);
  const handleManagerChange = async (value: string) => {
    if (savingManager) return;
    setSavingManager(true);
    const nextManagerId = value || null;
    try {
      await setManager(minion.id, nextManagerId);
      const mgr = nextManagerId ? allMinions.find((m) => m.id === nextManagerId) : null;
      showToast(
        mgr
          ? `${minion.name} now reports to ${mgr.name}`
          : `${minion.name} now reports directly to you`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingManager(false);
    }
  };

  const validManagers = useMemo(() => {
    const descendants = new Set<string>();
    const stack = allMinions.filter((m) => m.managerId === minion.id);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (descendants.has(cur.id)) continue;
      descendants.add(cur.id);
      for (const child of allMinions) {
        if (child.managerId === cur.id) stack.push(child);
      }
    }
    return allMinions.filter((m) => m.id !== minion.id && !descendants.has(m.id));
  }, [allMinions, minion.id]);

  const handleTogglePin = async () => {
    if (pinBusy) return;
    setPinBusy(true);
    try {
      await setPinned(minion.id, !isPinned);
      showToast(isPinned ? `Unpinned ${minion.name}` : `Pinned ${minion.name}`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPinBusy(false);
    }
  };

  const handleOpenFolder = async () => {
    try {
      await openMinionFolder(minion.id);
      if (!isTauriEnvironment()) {
        showToast('Workspace folders open in the desktop app.');
      }
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handlePrimaryChoiceApply = async (choice: BotChoice) => {
    const chatState = useChatStore.getState();
    const liveActive = chatState.activeThreadIdByMinionId[minion.id];
    const stillStreaming =
      (chatState.threadsByMinionId[minion.id] ?? []).some((t) =>
        Boolean(chatState.streamingByThreadId[t.id]),
      ) ||
      Boolean(liveActive && chatState.streamingByThreadId[liveActive]) ||
      Object.values(chatState.streamingByThreadId).some((s) => s.minionId === minion.id);
    if (changingPrimary || stillStreaming) {
      throw new Error('Wait for this bot’s active reply to finish before changing its AI account or model.');
    }
    const targetMinionId = minion.id;
    const targetMinionName = minion.name;
    setChangingPrimary(true);
    try {
      if (choice.selectionMode === 'auto') {
        await setProviderAccount(targetMinionId, null, null, null, 'auto');
      } else {
        await setProviderAccount(
          targetMinionId,
          choice.accountId,
          choice.modelId,
          choice.reasoningEffort,
        );
      }
      if (choice.selectionMode === 'auto') {
        showToast(`${targetMinionName} now uses Auto model selection`);
      } else {
        const acctName = choice.accountId
          ? accounts.find((a) => a.id === choice.accountId)?.name ?? 'the selected account'
          : 'the default AI account';
        const effortSuffix = choice.reasoningEffort
          ? ` · ${formatEffortLabel(choice.reasoningEffort)}`
          : '';
        showToast(`${targetMinionName} now uses ${acctName}${effortSuffix}`);
      }
    } finally {
      if (minionIdRef.current === targetMinionId) {
        setChangingPrimary(false);
      }
    }
  };

  const handleBackupChoiceApply = async (choice: BotChoice) => {
    await setBackupProviderAccount(minion.id, choice.accountId, choice.modelId);
    const acctName = choice.accountId
      ? accounts.find((a) => a.id === choice.accountId)?.name ?? 'the selected account'
      : 'the app backup setting';
    showToast(
      choice.accountId
        ? `${minion.name}'s backup AI provider set to ${acctName}`
        : `${minion.name} now uses ${acctName}`,
    );
  };

  const handlePermissionChange = async (level: PermissionLevel) => {
    try {
      await setPermission(minion.id, level);
      showToast(`Permission updated`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const enabledAppsCount = useMemo(
    () =>
      connectedApps.filter(
        (a) => a.status === 'connected' && Boolean(minionAppPerms?.[a.id]),
      ).length,
    [connectedApps, minionAppPerms],
  );

  const handleConfirmLetGo = async () => {
    if (lettingGo) return;
    setLettingGo(true);
    try {
      const removedName = minion.name;
      await letGoMinion(minion.id);
      clearMinionState(minion.id);
      void useAutomationsStore.getState().refreshBriefing().catch(() => {});
      useBrowserStore.getState().clearMinionBrowserState(minion.id);
      useChannelsStore.getState().removeMinionFromChannels(minion.id);
      if (useAutomationsStore.getState().loaded) {
        void useAutomationsStore.getState().loadAutomationsData().catch(() => {});
      }
      setLetGoOpen(false);
      showToast(`${removedName} moved to Let go`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setLettingGo(false);
    }
  };

  return (
    <main
      aria-label={`${minion.name} profile`}
      className="flex-1 min-w-0 h-full bg-canvas flex flex-col overflow-y-auto mbots-scroll"
    >
      {/* Profile header */}
      <header className="shrink-0 border-b border-border-subtle px-6 py-4 bg-surface/60">
        <div className="max-w-3xl mx-auto flex flex-col gap-3.5">
          {onBackToChat ? (
            <div className="flex items-center justify-between gap-2">
              <Button variant="ghost" size="sm" onClick={onBackToChat} className="-ml-2">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to chat</span>
              </Button>
              {onOpenProviders ? (
                <Button variant="ghost" size="sm" onClick={() => onOpenProviders(null)}>
                  <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>AI Providers</span>
                </Button>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <Avatar
              characterId={minion.characterId}
              paletteId={minion.paletteId}
              expression={botExpression}
              size="xl"
              name={minion.name}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-semibold tracking-tight text-fg-primary truncate">
                  {minion.name}
                </h1>
                {role ? <RoleBadge label={role.name} tone={role.tone} /> : null}
                <BotStatusBadge expression={botExpression} />
                {isPinned ? (
                  <span className="inline-flex items-center gap-1 rounded-sm bg-subtle px-1.5 py-0.5 text-2xs font-medium text-fg-muted">
                    <Pin className="h-3 w-3" aria-hidden="true" />
                    Pinned
                  </span>
                ) : null}
              </div>
              {role ? (
                <p className="mt-1 text-sm text-fg-secondary">{role.purpose}</p>
              ) : null}

              {/* Action buttons */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleTogglePin()}
                  disabled={pinBusy}
                >
                  {isPinned ? (
                    <>
                      <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Unpin</span>
                    </>
                  ) : (
                    <>
                      <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pin</span>
                    </>
                  )}
                </Button>

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setEditOpen(true)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit</span>
                </Button>

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleOpenFolder()}
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open workspace folder</span>
                </Button>

                <Button
                  variant="dangerGhost"
                  size="sm"
                  onClick={() => setLetGoOpen(true)}
                >
                  <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Let go</span>
                </Button>
              </div>
            </div>
          </div>

          {/* Compact AI Account, Permissions & Reporting strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-border-subtle/70">
            <div className="sm:col-span-2">
              <div className="flex items-center gap-1 text-2xs font-medium text-fg-muted mb-1">
                <Cpu className="h-3 w-3" aria-hidden="true" />
                <span>AI Account, Model &amp; Effort</span>
              </div>
              <ModelPickerTrigger
                value={{
                  selectionMode: minion.modelSelectionMode ?? 'fixed',
                  accountId: assignedPrimaryAccountId,
                  modelId: minion.modelId,
                  reasoningEffort: minion.reasoningEffort ?? null,
                }}
                mode="primary"
                minionId={minion.id}
                roleId={minion.roleId}
                disabled={!providersLoaded || isBotStreaming || changingPrimary}
                ariaLabel={`AI account and model for ${minion.name}`}
                onApply={handlePrimaryChoiceApply}
                onManage={(accountId) => onOpenProviders?.(accountId ?? effectivePrimary.accountId)}
                className="w-full"
              />
            </div>

            <div>
              <label
                htmlFor={permSelectId}
                className="flex items-center gap-1 text-2xs font-medium text-fg-muted mb-1"
              >
                <Shield className="h-3 w-3" />
                <span>Permission level</span>
              </label>
              <select
                id={permSelectId}
                value={minion.permissionLevel}
                onChange={(e) =>
                  void handlePermissionChange(e.target.value as PermissionLevel)
                }
                className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              >
                {PERMISSION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor={managerSelectId}
                className="flex items-center gap-1 text-2xs font-medium text-fg-muted mb-1"
              >
                <GitFork className="h-3 w-3" />
                <span>Reports to</span>
              </label>
              <select
                id={managerSelectId}
                disabled={savingManager}
                value={minion.managerId ?? ''}
                onChange={(e) => void handleManagerChange(e.target.value)}
                className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              >
                <option value="">Top level (you)</option>
                {validManagers.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Assigned Computer (This computer vs Paired Computer) */}
          <div className="rounded-lg border border-border-subtle bg-surface px-3 py-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 items-end">
              <div>
                <label
                  htmlFor={computerSelectId}
                  className="flex items-center gap-1 text-2xs font-medium text-fg-primary mb-1"
                >
                  <Laptop className="h-3 w-3" aria-hidden="true" />
                  <span>Assigned computer</span>
                </label>
                <select
                  id={computerSelectId}
                  data-testid="profile-assigned-computer"
                  disabled={savingComputer || isBotStreaming}
                  value={isAutoComputer ? 'auto' : (assignedComputerId ?? '')}
                  onChange={(e) => void handleAssignedComputerChange(e.target.value)}
                  className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  <option value="">This computer (Pinned)</option>
                  <option value="auto">Auto (eligible computers)</option>
                  {pairedComputers.map((pc) => (
                    <option key={pc.deviceId} value={pc.deviceId}>
                      {pc.displayName} ({pc.platform === 'windows' ? 'Windows' : pc.platform === 'macos' ? 'macOS' : 'Linux'}) · Pinned
                    </option>
                  ))}
                  {assignedComputerId &&
                  !pairedComputers.some((pc) => pc.deviceId === assignedComputerId) ? (
                    <option value={assignedComputerId}>
                      {assignedComputerObj?.displayName ?? assignedComputerId} (unavailable)
                    </option>
                  ) : null}
                </select>
              </div>

              {assignedComputerId ? (
                <div>
                  <label
                    htmlFor={remoteAccountSelectId}
                    className="flex items-center gap-1 text-2xs font-medium text-fg-primary mb-1"
                  >
                    <Cpu className="h-3 w-3" aria-hidden="true" />
                    <span>Remote AI account</span>
                  </label>
                  <select
                    id={remoteAccountSelectId}
                    data-testid="profile-remote-account"
                    disabled={savingComputer || isBotStreaming}
                    value={minion.remoteAccountId ?? ''}
                    onChange={(e) => void handleRemoteAccountChange(e.target.value)}
                    className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                  >
                    <option value="">
                      Auto (first ready on {assignedComputerObj?.displayName ?? 'remote'})
                    </option>
                    {accountsOnAssignedComputer.map((acct) => (
                      <option key={acct.accountId} value={acct.accountId}>
                        {acct.name}
                        {acct.defaultModel ? ` · ${acct.defaultModel}` : ''}
                        {acct.state !== 'ready' ? ' (Not ready)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <p className="text-2xs leading-snug text-fg-secondary sm:col-span-2 lg:col-span-1">
                {isAutoComputer
                  ? 'Auto placement distributes independent tasks across eligible online computers while respecting budgets, isolation, and host-bound browser or Connected App permissions.'
                  : assignedComputerId
                    ? `Pinned to ${assignedComputerObj?.displayName ?? 'this paired computer'} using its own AI accounts. Pinned bots never move automatically.`
                    : pairedComputers.length > 0
                      ? 'Pinned to This computer. Choose Auto to distribute work across eligible computers, or pin to a specific paired computer.'
                      : 'Pinned to This computer. Pair another computer in Settings → Computers to distribute or run bots remotely.'}
              </p>
            </div>
          </div>

          {/* Primary account disabled / needs-setup inline warning with direct jump to repair */}
          {!assignedComputerId && providersLoaded && !effectivePrimary.ready ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-fg-primary"
            >
              <span className="text-danger-ink font-medium">
                {effectivePrimary.disabled
                  ? `${effectivePrimary.accountName} is disabled. Re-enable it or pick another account so ${minion.name} can reply.`
                  : effectivePrimary.state === 'needs_attention'
                    ? `${effectivePrimary.accountName} needs attention before ${minion.name} can reply.`
                    : effectivePrimary.accountId
                      ? `${effectivePrimary.accountName} needs sign-in before ${minion.name} can reply.`
                      : `Connect an AI account so ${minion.name} can reply.`}
              </span>
              {onOpenProviders ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenProviders(effectivePrimary.accountId)}
                >
                  <span>Repair in AI Providers</span>
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* Automatic Backup AI Account & Model */}
          <div className="rounded-lg border border-border-strong bg-surface-2 px-3 py-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 items-end">
              <div className="sm:col-span-2">
                <div className="flex items-center gap-1 text-2xs font-medium text-fg-primary mb-1">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  <span>Backup AI Account &amp; Model</span>
                </div>
                <ModelPickerTrigger
                  value={{
                    accountId: assignedBackupAccountId,
                    modelId: minion.backupModelId,
                    reasoningEffort: null,
                  }}
                  mode="backup"
                  ariaLabel={`Backup AI account and model for ${minion.name}`}
                  onApply={handleBackupChoiceApply}
                  onManage={(accountId) => onOpenProviders?.(accountId ?? assignedBackupAccountId)}
                  className="w-full"
                />
              </div>

              <p className="text-2xs leading-snug text-fg-secondary sm:col-span-2 lg:col-span-1">
                {selectedBackupAccount && !selectedBackupAccount.enabled
                  ? `${selectedBackupAccount.name} is disabled. Enable it or pick another backup account.`
                  : (selectedBackupAccount && !selectedBackupAccount.ready) ||
                      (!selectedBackupAccount && selectedBackupStatus && !selectedBackupStatus.ready)
                    ? 'Sign in to this account in AI Providers before using it as a backup.'
                    : 'If the primary account is unavailable, scheduled work can switch to this backup account or model.'}
              </p>
            </div>
          </div>

          {/* Section tabs */}
          <div role="tablist" aria-label="Profile sections" className="flex flex-wrap items-center gap-1 -mb-4 pt-1">
            {(
              [
                { id: 'instructions', label: 'Instructions', Icon: BookOpen, badge: null },
                {
                  id: 'apps',
                  label: 'Connected Apps',
                  Icon: Plug,
                  badge: enabledAppsCount > 0 ? enabledAppsCount : null,
                },
                {
                  id: 'browser',
                  label: 'Browser',
                  Icon: Globe,
                  badge:
                    (browserWorkflows?.length ?? 0) > 0
                      ? browserWorkflows!.length
                      : browserSettings && browserSettings.accessMode !== 'off'
                        ? 'On'
                        : null,
                },
                {
                  id: 'automations',
                  label: 'Automations',
                  Icon: CalendarClock,
                  badge: enabledAutomationsCount > 0 ? enabledAutomationsCount : null,
                },
                { id: 'memory', label: 'Memory', Icon: Brain, badge: null },
                { id: 'activity', label: 'Activity log', Icon: Clock, badge: null },
              ] as const
            ).map(({ id, label, Icon, badge }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  id={'profile-tab-' + id}
                  aria-controls="profile-panel"
                  tabIndex={active ? 0 : -1}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const tabs = Array.from(event.currentTarget.parentElement!.querySelectorAll('button'));
                    const step = event.key === 'ArrowLeft' ? -1 : 1;
                    const index = (tabs.indexOf(event.currentTarget) + step + tabs.length) % tabs.length;
                    const next = tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : index];
                    next?.focus();
                    next?.click();
                  }}
                  onClick={(event) => {
                    setActiveTab(id);
                    // At compact heights the panel starts below the visible profile.
                    event.currentTarget.parentElement?.scrollIntoView?.({ block: 'start' });
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors duration-fast',
                    active
                      ? 'border-fg-primary text-fg-primary'
                      : 'border-transparent text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                  {badge !== null ? (
                    <span className="rounded-full border border-border-strong bg-subtle px-1.5 py-0.5 font-mono text-2xs font-semibold text-fg-primary">
                      {badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Active tab body */}
      <section
        role="tabpanel"
        id="profile-panel"
        aria-labelledby={'profile-tab-' + activeTab}
        className="flex-1 min-h-[340px] overflow-y-auto mbots-scroll px-6 py-5"
      >
        <div className="max-w-3xl mx-auto h-full flex flex-col gap-3">
          {activeTab === 'instructions' ? (
            <>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <label
                    htmlFor={editorId}
                    className="text-sm font-semibold text-fg-primary"
                  >
                    Instructions
                  </label>
                  <p className="text-xs text-fg-muted">
                    Saved directly to this minion&apos;s workspace. Press Ctrl/Cmd+S to save.
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  {isDirty ? (
                    <span className="text-xs font-medium text-danger-ink">
                      Unsaved changes
                    </span>
                  ) : null}
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void handleSaveInstructions()}
                    disabled={!isDirty || saving}
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{saving ? 'Saving…' : 'Save'}</span>
                  </Button>
                </div>
              </div>

              <textarea
                id={editorId}
                readOnly={!instructionsReady}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="Minion instructions"
                placeholder="Write instructions for how this minion should work…"
                className="flex-1 min-h-[240px] w-full resize-none rounded-xl border border-border-subtle bg-surface p-4 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted shadow-xs focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </>
          ) : activeTab === 'apps' ? (
            <>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-sm font-semibold text-fg-primary">
                    App access for {minion.name}
                  </h2>
                  <p className="text-xs text-fg-muted">
                    Start with <strong>Read only</strong>. With <strong>Can act</strong>, {minion.name} asks before sending messages, moving money or making changes.
                  </p>
                </div>
                {onOpenApps ? (
                  <Button variant="secondary" size="sm" onClick={onOpenApps}>
                    <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Manage Connected Apps</span>
                  </Button>
                ) : null}
              </div>

              {connectedApps.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-strong bg-surface p-8 text-center space-y-2.5">
                  <Plug className="mx-auto h-6 w-6 text-fg-muted" aria-hidden="true" />
                  <p className="text-sm font-medium text-fg-primary">
                    No business apps connected yet
                  </p>
                  <p className="text-xs text-fg-secondary max-w-md mx-auto">
                    Connect Gmail, Stripe, Slack, QuickBooks, HubSpot, or any direct MCP server to give {minion.name} safe access.
                  </p>
                  {onOpenApps ? (
                    <div className="pt-1">
                      <Button variant="primary" size="sm" onClick={onOpenApps}>
                        <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Connect an app</span>
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {connectedApps.map((app) => {
                    const readCount = app.tools.filter((t) => t.riskLevel === 'read').length;
                    const gatedCount = app.tools.length - readCount;
                    const isReady = app.status === 'connected';
                    return (
                      <div
                        key={app.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface p-3.5 shadow-xs"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <AppIcon
                            iconKey={app.iconKey}
                            slug={app.slug}
                            kind={app.kind}
                            name={app.name}
                            attention={!isReady}
                            className="h-9 w-9"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-fg-primary truncate">
                                {app.name}
                              </span>
                              {app.kind !== 'composio' ? (
                                <span className="rounded-full border border-border-subtle bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
                                  {app.kind === 'mcp_http' ? 'Direct MCP · URL' : 'Direct MCP · Local'}
                                </span>
                              ) : null}
                              {!isReady ? (
                                <span className="rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-2xs font-medium text-danger-ink">
                                  Finish setup
                                </span>
                              ) : null}
                            </div>
                            <p className="text-2xs text-fg-muted">
                              {readCount} read only · {gatedCount} {gatedCount === 1 ? 'needs' : 'need'} approval
                            </p>
                          </div>
                        </div>

                        <AppAccessControl appId={app.id} minionId={minion.id} />
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : activeTab === 'browser' ? (
            <Suspense
              fallback={
                <div className="py-8 text-center text-xs text-fg-muted">
                  Loading browser settings…
                </div>
              }
            >
              <BrowserSettingsPanel key={minion.id} minion={minion} onAskInChat={onAskInChat} />
            </Suspense>
          ) : activeTab === 'automations' ? (
            <>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-sm font-semibold text-fg-primary">
                    Scheduled automations for {minion.name}
                  </h2>
                  <p className="text-xs text-fg-muted">
                    Times are local. Review results and requests in Morning Briefing.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {onOpenAutomations ? (
                    <Button variant="secondary" size="sm" onClick={onOpenAutomations}>
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>All automations</span>
                    </Button>
                  ) : null}
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setEditingAuto(null);
                      setAutoEditorOpen(true);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>New schedule</span>
                  </Button>
                </div>
              </div>

              {minionAutomations.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-strong bg-surface p-8 text-center space-y-2.5">
                  <CalendarClock className="mx-auto h-6 w-6 text-fg-muted" aria-hidden="true" />
                  <p className="text-sm font-medium text-fg-primary">
                    No schedules for {minion.name} yet
                  </p>
                  <p className="text-xs text-fg-secondary max-w-md mx-auto">
                    Give {minion.name} a daily or weekly routine so updates are waiting in your Morning Briefing.
                  </p>
                  <div className="pt-1">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setEditingAuto(null);
                        setAutoEditorOpen(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Schedule {minion.name}</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {minionAutomations.map((auto) => {
                    const active = runs.find((r) => r.automationId === auto.id && r.completedAt === null);
                    return (
                      <div
                        key={auto.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface p-3.5 shadow-xs"
                      >
                        <div className="min-w-0 flex-1 basis-60 space-y-1 [overflow-wrap:anywhere]">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-fg-primary">
                              {auto.name}
                            </span>
                            <span
                              className={cn(
                                'rounded-full border px-2 py-0.5 text-2xs font-medium',
                                auto.enabled
                                  ? 'border-border-strong bg-subtle text-fg-primary'
                                  : 'border-border-subtle bg-subtle text-fg-muted',
                              )}
                            >
                              {auto.enabled ? 'Active' : 'Paused'}
                            </span>
                          </div>
                          <p className="text-xs font-medium text-fg-secondary">
                            {formatScheduleSummary(auto.scheduleKind, auto.scheduleTime, auto.scheduleDays, auto.intervalHours)}
                            {active?.status === 'needs_approval' ? ' · Waiting for approval' : null}
                          </p>
                          <p className="text-xs text-fg-secondary line-clamp-2">{auto.prompt}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busyAutoId === auto.id}
                            onClick={async () => {
                              setBusyAutoId(auto.id);
                              try {
                                if (active) {
                                  await stopRun(active.id);
                                  return;
                                }
                                await triggerRunNow(auto.id, defaultProviderId);
                                showToast(`Started "${auto.name}" now.`);
                              } catch (err) {
                                showToast(formatApiError(err));
                              } finally {
                                setBusyAutoId(null);
                              }
                            }}
                          >
                            {!active ? <Play className="h-3 w-3" aria-hidden="true" /> : null}
                            <span>{active ? 'Stop' : 'Run now'}</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busyAutoId === auto.id}
                            onClick={async () => {
                              setBusyAutoId(auto.id);
                              try {
                                await toggleAutomation(auto.id, !auto.enabled);
                                showToast(auto.enabled ? `Paused "${auto.name}".` : `Resumed "${auto.name}".`);
                              } catch (err) {
                                showToast(formatApiError(err));
                              } finally {
                                setBusyAutoId(null);
                              }
                            }}
                          >
                            {auto.enabled ? (
                              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>{auto.enabled ? 'Pause' : 'Resume'}</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Edit ${auto.name}`}
                            onClick={() => {
                              setEditingAuto(auto);
                              setAutoEditorOpen(true);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : activeTab === 'memory' ? (
            <>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <label
                    htmlFor={memoryId}
                    className="text-sm font-semibold text-fg-primary"
                  >
                    Memory
                  </label>
                  <p className="text-xs text-fg-muted">
                    What should {minion.name} remember across conversations?
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  {isMemoryDirty ? (
                    <span className="text-xs font-medium text-danger-ink">
                      Unsaved changes
                    </span>
                  ) : null}
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void handleSaveMemory()}
                    disabled={!isMemoryDirty || savingMemory}
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{savingMemory ? 'Saving…' : 'Save memory'}</span>
                  </Button>
                </div>
              </div>

              <textarea
                id={memoryId}
                readOnly={!memoryReady}
                value={memoryDraft}
                onChange={(event) => setMemoryDraft(event.target.value)}
                aria-label="Minion memory"
                placeholder={'For example\n\nOur financial year starts in April.\nWe review cash flow every Friday.\nKeep weekly updates under five bullet points.'}
                className="flex-1 min-h-[240px] w-full resize-none rounded-xl border border-border-subtle bg-surface p-4 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted shadow-xs focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-sm font-semibold text-fg-primary">Activity log</h2>
                  <p className="text-xs text-fg-muted">
                    Automatic record of completed replies and tasks for {minion.name}.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleRefreshLog()}
                  disabled={loadingLog}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', loadingLog && 'motion-safe:animate-spin')} />
                  <span>Refresh</span>
                </Button>
              </div>

              {loadingLog && !runLog ? (
                <p role="status" className="text-sm text-fg-secondary">Opening activity…</p>
              ) : runLog.trim() ? (
                <div className="rounded-xl border border-border-subtle bg-surface p-4 shadow-xs">
                  <Suspense fallback={<p role="status">Opening activity…</p>}>
                    <MarkdownContent content={runLog} />
                  </Suspense>
                </div>
              ) : (
                <div className="rounded-xl border border-border-subtle bg-surface p-8 text-center text-sm text-fg-muted">
                  Start a conversation with {minion.name} to see requests and results here.
                </div>
              )}
            </>
          )}
        </div>
      </section>

      <EditMinionModal
        minion={minion}
        open={editOpen}
        onClose={() => setEditOpen(false)}
      />

      {autoEditorOpen ? (
        <Suspense fallback={null}>
          <AutomationEditorModal
            open={autoEditorOpen}
            minions={allMinions}
            editing={editingAuto}
            defaultMinionId={minion.id}
            onClose={() => {
              setAutoEditorOpen(false);
              setEditingAuto(null);
            }}
          />
        </Suspense>
      ) : null}

      <Modal
        open={letGoOpen}
        onClose={() => setLetGoOpen(false)}
        title={`Let ${minion.name} go?`}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setLetGoOpen(false)}
              disabled={lettingGo}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleConfirmLetGo()}
              disabled={lettingGo}
            >
              {lettingGo ? 'Moving…' : 'Let go'}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-fg-secondary">
          <strong className="font-semibold text-fg-primary">{minion.name}</strong> will be
          removed from your active team, and their workspace folder will be moved to{' '}
          <strong className="font-semibold text-fg-primary">Let go</strong> so you can
          recover their files anytime. Nothing is permanently deleted.
        </p>
      </Modal>
    </main>
  );
}
