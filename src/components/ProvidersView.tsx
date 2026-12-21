import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  FolderLock,
  Laptop,
  Loader2,
  LogIn,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Stethoscope,
  Trash2,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import {
  formatApiError,
  type AutoCostPreference,
  type CliProviderId,
  type ProviderAccountState,
  type ProviderAccountStatus,
  type ProviderCapabilities,
} from '../lib/api';
import { plainText } from '../lib/ownerText';
import { useComputersStore } from '../stores/computersStore';
import { useMinionsStore } from '../stores/minionsStore';
import {
  PROVIDER_IDS,
  PROVIDER_LABELS,
  useProvidersStore,
} from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Button, DotText, IconButton, Input, Modal, cn } from '../ui';

export type ProvidersFilter = 'all' | 'ready' | 'needs_setup';

export interface ProvidersViewProps {
  onClose?: () => void;
  /** 'workspace' for full view opened from Settings; 'modal' for contextual ProvidersModal. */
  mode?: 'workspace' | 'modal';
  /** Optional account to repair from a bot's profile or chat. */
  initialAccountId?: string | null;
  /** Optional bridge to Usage & optional outside CLI history workspace. */
  onOpenUsage?: () => void;
}

/** Keeps visible provider copy owner-friendly without raw technical acronyms. */
function friendlyCopy(raw: string): string {
  return plainText(raw)
    .replace(/\bCLI\b/g, 'tool')
    .replace(/\bJSON\b/g, 'structured')
    .replace(/\bslug\b/gi, 'name');
}

function isNeedsSetupState(state: ProviderAccountState): boolean {
  return state !== 'ready';
}

function StatusPill({ state }: { state: ProviderAccountState }) {
  switch (state) {
    case 'ready':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 text-2xs font-medium text-fg-primary">
          <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Ready</span>
        </span>
      );
    case 'needs_sign_in':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-2xs font-medium text-danger-ink">
          <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Needs sign-in</span>
        </span>
      );
    case 'needs_attention':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-2xs font-medium text-danger-ink">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Needs attention</span>
        </span>
      );
    case 'disabled':
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-muted">
          <Ban className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Disabled</span>
        </span>
      );
    case 'not_installed':
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-muted">
          <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Not installed</span>
        </span>
      );
  }
}

export function ProvidersView({
  onClose,
  mode = 'workspace',
  initialAccountId = null,
  onOpenUsage,
}: ProvidersViewProps): ReactElement {
  const accounts = useProvidersStore((s) => s.accounts);
  const capabilities = useProvidersStore((s) => s.capabilities);
  const selectedComputerId = useProvidersStore((s) => s.selectedComputerId);
  const setSelectedComputer = useProvidersStore((s) => s.setSelectedComputer);
  const loading = useProvidersStore((s) => s.loading);
  const loaded = useProvidersStore((s) => s.loaded);
  const defaultAccountId = useProvidersStore((s) => s.defaultAccountId);
  const backupAccountId = useProvidersStore((s) => s.backupAccountId);
  const autoCostPreference = useProvidersStore((s) => s.autoCostPreference);
  const defaultModels = useProvidersStore((s) => s.defaultModels);
  const backupModelsByAccountId = useProvidersStore((s) => s.backupModelsByAccountId);
  const busyAccountIds = useProvidersStore((s) => s.busyAccountIds);
  const testResultsByAccountId = useProvidersStore((s) => s.testResultsByAccountId);
  const signInResultsByAccountId = useProvidersStore((s) => s.signInResultsByAccountId);

  const hydrateProviders = useProvidersStore((s) => s.hydrateProviders);
  const recheckAccounts = useProvidersStore((s) => s.recheckAccounts);
  const createAccount = useProvidersStore((s) => s.createAccount);
  const updateAccount = useProvidersStore((s) => s.updateAccount);
  const setAccountEnabled = useProvidersStore((s) => s.setAccountEnabled);
  const setAccountAutoEligible = useProvidersStore((s) => s.setAccountAutoEligible);
  const setAutoCostPreference = useProvidersStore((s) => s.setAutoCostPreference);
  const deleteAccount = useProvidersStore((s) => s.deleteAccount);
  const testAccount = useProvidersStore((s) => s.testAccount);
  const signInAccount = useProvidersStore((s) => s.signInAccount);
  const cancelSignIn = useProvidersStore((s) => s.cancelSignIn);
  const signOutAccount = useProvidersStore((s) => s.signOutAccount);
  const setDefaultAccount = useProvidersStore((s) => s.setDefaultAccount);
  const setBackupAccount = useProvidersStore((s) => s.setBackupAccount);

  const minions = useMinionsStore((s) => s.minions);
  const showToast = useToastStore((s) => s.showToast);
  const computersOverview = useComputersStore((s) => s.overview);
  const remoteAccounts = useComputersStore((s) => s.remoteAccounts);
  const loadComputersOverview = useComputersStore((s) => s.loadOverview);
  const loadRemoteAccounts = useComputersStore((s) => s.loadRemoteAccounts);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [statusFilter, setStatusFilter] = useState<ProvidersFilter>('all');
  const [providerFilter, setProviderFilter] = useState<CliProviderId | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState(() => {
    if (!initialAccountId) return '';
    const target = accounts.find((a) => a.id === initialAccountId);
    return target && (target.state !== 'needs_attention' || target.installed) ? target.name : '';
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [dismissedTestIds, setDismissedTestIds] = useState<Record<string, number>>({});
  const [signingInIds, setSigningInIds] = useState<Record<string, boolean>>({});

  // Add Account modal state
  const [addOpen, setAddOpen] = useState(false);
  const [addProviderId, setAddProviderId] = useState<CliProviderId>('codex');
  const [addName, setAddName] = useState('');
  const [addModel, setAddModel] = useState('');
  const [addBinaryOverride, setAddBinaryOverride] = useState('');
  const [addAdvancedOpen, setAddAdvancedOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addSaving, setAddSaving] = useState(false);

  // Configure Account modal state
  const [configAccountId, setConfigAccountId] = useState<string | null>(null);
  const [configName, setConfigName] = useState('');
  const [configModel, setConfigModel] = useState('');
  const [configBinaryOverride, setConfigBinaryOverride] = useState('');
  const [configAdvancedOpen, setConfigAdvancedOpen] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSaving, setConfigSaving] = useState(false);

  // Remove confirmation modal state
  const [confirmRemoveAccount, setConfirmRemoveAccount] = useState<ProviderAccountStatus | null>(
    null,
  );
  const [removeProfileData, setRemoveProfileData] = useState(true);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Global backup model draft
  const [backupModelDrafts, setBackupModelDrafts] = useState<Record<string, string>>({});

  const searchInputRef = useRef<HTMLInputElement>(null);
  const addNameInputId = useId();
  const addModelInputId = useId();
  const addBinaryInputId = useId();
  const configNameInputId = useId();
  const configModelInputId = useId();
  const configBinaryInputId = useId();
  const backupSelectId = useId();
  const backupModelInputId = useId();

  useEffect(() => {
    if (!loaded && !loading) {
      void hydrateProviders();
    }
  }, [hydrateProviders, loaded, loading]);

  useEffect(() => {
    void loadComputersOverview().catch(() => {});
    void loadRemoteAccounts(null).catch(() => {});
  }, [loadComputersOverview, loadRemoteAccounts]);

  const pairedComputers = useMemo(
    () => (computersOverview?.pairedComputers ?? []).filter((c) => c.status === 'paired'),
    [computersOverview?.pairedComputers],
  );
  const selectedPairedComputer = useMemo(
    () =>
      selectedComputerId !== 'local'
        ? pairedComputers.find((c) => c.deviceId === selectedComputerId) ?? null
        : null,
    [pairedComputers, selectedComputerId],
  );
  const selectedRemoteReadyCount = useMemo(() => {
    if (!selectedPairedComputer) return 0;
    return remoteAccounts.filter(
      (a) => a.computerId === selectedPairedComputer.deviceId && a.state === 'ready',
    ).length;
  }, [remoteAccounts, selectedPairedComputer]);

  // Only a broken program path needs the editor. Keep sign-in and enable within reach.
  const openedInitialRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialAccountId) {
      openedInitialRef.current = null;
      return;
    }
    if (openedInitialRef.current === initialAccountId) return;
    const target = accounts.find((a) => a.id === initialAccountId);
    if (!target) return;
    openedInitialRef.current = initialAccountId;
    if (target.state !== 'needs_attention' || target.installed) {
      setSearchQuery(target.name);
      return;
    }
    setConfigAccountId(target.id);
    setConfigName(target.name);
    setConfigModel(target.defaultModel ?? (target.profileKind === 'system' ? defaultModels[target.providerId] ?? '' : ''));
    setConfigBinaryOverride(target.binaryOverride ?? '');
    setConfigAdvancedOpen(true);
    setConfigError(null);
  }, [accounts, defaultModels, initialAccountId]);

  useEffect(() => {
    if (!copiedKey) return;
    const timer = setTimeout(() => setCopiedKey(null), 1500);
    return () => clearTimeout(timer);
  }, [copiedKey]);

  // Escape closes full workspace when no sub-dialog is open
  useEffect(() => {
    if (mode !== 'workspace' || !onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (
        addOpen ||
        configAccountId ||
        confirmRemoveAccount ||
        document.querySelector('[role="dialog"]')
      ) {
        return;
      }
      if (
        document.activeElement === searchInputRef.current &&
        searchQuery.trim().length > 0
      ) {
        event.preventDefault();
        setSearchQuery('');
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [addOpen, configAccountId, confirmRemoveAccount, mode, onClose, searchQuery]);

  const capabilityByProvider = useMemo(() => {
    const map = new Map<CliProviderId, ProviderCapabilities>();
    for (const c of capabilities) map.set(c.providerId, c);
    return map;
  }, [capabilities]);

  // Live affected minions per account ID (for badges & removal warnings)
  const affectedBotsByAccountId = useMemo(() => {
    const map = new Map<
      string,
      Array<{ id: string; name: string; roles: Array<'Primary' | 'Backup'> }>
    >();
    for (const m of minions) {
      const primaryId = m.providerAccountId ?? (m.providerId ? `sys-${m.providerId}` : null);
      const backupId =
        m.backupProviderAccountId ?? (m.backupProviderId ? `sys-${m.backupProviderId}` : null);
      const addRef = (acctId: string, roleLabel: 'Primary' | 'Backup') => {
        let list = map.get(acctId);
        if (!list) {
          list = [];
          map.set(acctId, list);
        }
        const existing = list.find((item) => item.id === m.id);
        if (existing) {
          if (!existing.roles.includes(roleLabel)) existing.roles.push(roleLabel);
        } else {
          list.push({ id: m.id, name: m.name, roles: [roleLabel] });
        }
      };
      if (primaryId) addRef(primaryId, 'Primary');
      if (backupId) addRef(backupId, 'Backup');
    }
    return map;
  }, [minions]);

  const readyCount = useMemo(
    () => accounts.filter((a) => a.enabled && a.ready).length,
    [accounts],
  );
  const needsSetupCount = useMemo(
    () => accounts.filter((a) => isNeedsSetupState(a.state)).length,
    [accounts],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const selectedRemoteAccounts = useMemo(() => {
    if (!selectedPairedComputer) return [];
    return remoteAccounts.filter((a) => {
      if (a.computerId !== selectedPairedComputer.deviceId) return false;
      if (providerFilter !== 'all' && a.providerId !== providerFilter) return false;
      if (statusFilter === 'ready' && a.state !== 'ready') return false;
      if (statusFilter === 'needs_setup' && a.state === 'ready') return false;
      if (normalizedQuery) {
        const hay = `${a.name} ${PROVIDER_LABELS[a.providerId]} ${a.defaultModel ?? ''}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [normalizedQuery, providerFilter, remoteAccounts, selectedPairedComputer, statusFilter]);
  const filteredAccounts = useMemo(() => {
    return accounts.filter((a) => {
      if (providerFilter !== 'all' && a.providerId !== providerFilter) return false;
      if (statusFilter === 'ready' && !(a.enabled && a.ready)) return false;
      if (statusFilter === 'needs_setup' && !isNeedsSetupState(a.state)) return false;
      if (normalizedQuery) {
        const hay = `${a.name} ${a.providerName} ${PROVIDER_LABELS[a.providerId]}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [accounts, normalizedQuery, providerFilter, statusFilter]);

  const groupedProviders = useMemo(() => {
    return PROVIDER_IDS.filter((pid) => providerFilter === 'all' || providerFilter === pid)
      .map((pid) => ({
        providerId: pid,
        name: PROVIDER_LABELS[pid],
        capability: capabilityByProvider.get(pid),
        items: filteredAccounts.filter((a) => a.providerId === pid),
        totalForProvider: accounts.filter((a) => a.providerId === pid).length,
      }))
      .filter((group) => group.items.length > 0 || (!normalizedQuery && statusFilter === 'all'));
  }, [accounts, capabilityByProvider, filteredAccounts, normalizedQuery, providerFilter, statusFilter]);

  const enabledAccounts = useMemo(
    () => accounts.filter((a) => a.enabled),
    [accounts],
  );

  const selectedBackupAcct = useMemo(
    () => (backupAccountId ? accounts.find((a) => a.id === backupAccountId) ?? null : null),
    [accounts, backupAccountId],
  );

  const defaultAcct = useMemo(
    () => (defaultAccountId ? accounts.find((a) => a.id === defaultAccountId) ?? null : null),
    [accounts, defaultAccountId],
  );

  const configAccount = useMemo(
    () => (configAccountId ? accounts.find((a) => a.id === configAccountId) ?? null : null),
    [accounts, configAccountId],
  );

  const openAddModal = (providerId: CliProviderId = 'codex') => {
    setAddProviderId(providerId);
    setAddName('');
    setAddModel('');
    setAddBinaryOverride('');
    setAddAdvancedOpen(false);
    setAddError(null);
    setAddOpen(true);
  };

  const openConfigureModal = (acct: ProviderAccountStatus, expandAdvanced = false) => {
    setConfigAccountId(acct.id);
    setConfigName(acct.name);
    setConfigModel(
      acct.defaultModel ?? (acct.profileKind === 'system' ? defaultModels[acct.providerId] ?? '' : ''),
    );
    setConfigBinaryOverride(acct.binaryOverride ?? '');
    setConfigAdvancedOpen(expandAdvanced || acct.state === 'needs_attention');
    setConfigError(null);
  };

  const handleCopyCommand = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedKey(key);
    } catch {
      showToast('Could not copy. Run the sign-in command directly in your terminal.');
    }
  };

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

  const handleSetDefault = async (acct: ProviderAccountStatus) => {
    try {
      await setDefaultAccount(acct.id);
      showToast(`${acct.name} set as default account`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleToggleEnabled = async (acct: ProviderAccountStatus) => {
    try {
      const updated = await setAccountEnabled(acct.id, !acct.enabled);
      showToast(
        updated.enabled ? `Enabled ${updated.name}` : `Disabled ${updated.name}`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleTestAccount = async (acct: ProviderAccountStatus) => {
    try {
      const res = await testAccount(acct.id);
      setDismissedTestIds((prev) => {
        const next = { ...prev };
        delete next[acct.id];
        return next;
      });
      showToast(
        res.ok ? `${acct.name} is ready` : friendlyCopy(res.summary),
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSignIn = async (acct: ProviderAccountStatus) => {
    setSigningInIds((prev) => ({ ...prev, [acct.id]: true }));
    try {
      const res = await signInAccount(acct.id);
      if (res.completed) {
        showToast(`${acct.name} is signed in and ready`);
      } else {
        showToast(friendlyCopy(res.message));
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSigningInIds((prev) => {
        const next = { ...prev };
        delete next[acct.id];
        return next;
      });
    }
  };

  const handleCancelSignIn = async (acct: ProviderAccountStatus) => {
    try {
      await cancelSignIn(acct.id);
      showToast(`Cancelled sign-in for ${acct.name}`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSignOut = async (acct: ProviderAccountStatus) => {
    try {
      await signOutAccount(acct.id);
      showToast(`Signed out of ${acct.name}`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleCreateAccount = async () => {
    if (addSaving) return;
    const cap = capabilityByProvider.get(addProviderId);
    if (cap && !cap.supportsIsolatedAccounts) {
      setAddError(friendlyCopy(`${cap.unsupportedReason ?? ''} ${cap.recoveryHint}`.trim()));
      return;
    }
    const cleanName = addName.trim();
    if (!cleanName) {
      setAddError('Enter a name for this account.');
      return;
    }
    setAddSaving(true);
    setAddError(null);
    try {
      const created = await createAccount({
        computerId: selectedComputerId,
        providerId: addProviderId,
        name: cleanName,
        defaultModel: addModel.trim() || null,
        binaryOverride: addBinaryOverride.trim() || null,
      });
      setProviderFilter('all');
      setStatusFilter('all');
      setSearchQuery('');
      setAddOpen(false);
      showToast(
        created.ready
          ? `Added ${created.name}`
          : `Added ${created.name} — sign in to connect its isolated profile`,
      );
    } catch (err) {
      setAddError(friendlyCopy(formatApiError(err)));
    } finally {
      setAddSaving(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!configAccount || configSaving) return;
    const cleanName = configName.trim();
    if (!cleanName) {
      setConfigError('Account name is required.');
      return;
    }
    setConfigSaving(true);
    setConfigError(null);
    try {
      const updated = await updateAccount({
        id: configAccount.id,
        name: cleanName,
        defaultModel: configModel.trim() || null,
        binaryOverride: configBinaryOverride.trim() || null,
      });
      setConfigAccountId(null);
      showToast(`Saved ${updated.name}`);
    } catch (err) {
      setConfigError(friendlyCopy(formatApiError(err)));
    } finally {
      setConfigSaving(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!confirmRemoveAccount || removingId) return;
    setRemovingId(confirmRemoveAccount.id);
    try {
      const removedName = confirmRemoveAccount.name;
      await deleteAccount(confirmRemoveAccount.id, removeProfileData);
      setConfirmRemoveAccount(null);
      if (configAccountId === confirmRemoveAccount.id) {
        setConfigAccountId(null);
      }
      showToast(`Removed ${removedName}`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRemovingId(null);
    }
  };

  const handleSelectBackupAccount = async (rawId: string) => {
    const nextId = rawId || null;
    try {
      await setBackupAccount(nextId);
      const acct = nextId ? accounts.find((a) => a.id === nextId) : null;
      showToast(
        acct
          ? `${acct.name} set as automatic backup account`
          : 'Automatic backup account turned off',
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleToggleAutoEligible = async (acct: ProviderAccountStatus) => {
    const next = !(acct.autoEligible ?? true);
    try {
      await setAccountAutoEligible(acct.id, next);
      showToast(
        next
          ? `${acct.name} allowed in Auto selection`
          : `${acct.name} excluded from Auto (manual pinning still works)`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSetAutoCostPreference = async (pref: AutoCostPreference) => {
    if (pref === autoCostPreference) return;
    try {
      await setAutoCostPreference(pref);
      const label =
        pref === 'save_cost'
          ? 'Save cost'
          : pref === 'best_quality'
            ? 'Best quality'
            : 'Balanced';
      showToast(`Auto cost preference set to ${label}`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleSaveBackupModel = async (accountId: string, model: string) => {
    const clean = model.trim() || null;
    try {
      await setBackupAccount(accountId, clean);
      const acct = accounts.find((a) => a.id === accountId);
      showToast(
        clean
          ? `Backup model for ${acct?.name ?? 'backup account'} saved`
          : `Backup model for ${acct?.name ?? 'backup account'} set to automatic`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const filterItems: ReadonlyArray<{
    id: ProvidersFilter;
    title: string;
    sub: string;
    count: number;
    alert?: boolean;
  }> = [
    {
      id: 'all',
      title: 'All accounts',
      sub: 'All configured profiles',
      count: accounts.length,
    },
    {
      id: 'ready',
      title: 'Ready',
      sub: 'Available to bots',
      count: readyCount,
    },
    {
      id: 'needs_setup',
      title: 'Needs setup',
      sub: 'Sign-in, disabled, or install',
      count: needsSetupCount,
      alert: needsSetupCount > 0 && readyCount === 0,
    },
  ];

  const selectedAddCap = capabilityByProvider.get(addProviderId);
  const selectedAddSystemAcct = useMemo(
    () => accounts.find((a) => a.providerId === addProviderId && a.profileKind === 'system') ?? null,
    [accounts, addProviderId],
  );
  const selectedAddModels = useMemo(() => {
    const set = new Set<string>();
    for (const a of accounts) {
      if (a.providerId === addProviderId) {
        for (const m of a.models) set.add(m);
      }
    }
    return Array.from(set);
  }, [accounts, addProviderId]);

  const affectedBotsForRemove = useMemo(() => {
    if (!confirmRemoveAccount) return [];
    return affectedBotsByAccountId.get(confirmRemoveAccount.id) ?? [];
  }, [affectedBotsByAccountId, confirmRemoveAccount]);

  const backupModelCurrent = backupAccountId
    ? (backupModelsByAccountId[backupAccountId] ?? '')
    : '';
  const backupModelDraft = backupAccountId
    ? (backupModelDrafts[backupAccountId] ?? backupModelCurrent)
    : '';
  const defaultEffectiveModel = defaultAcct
    ? (defaultAcct.defaultModel ??
        (defaultAcct.profileKind === 'system' ? defaultModels[defaultAcct.providerId] ?? '' : ''))
    : '';
  const backupMatchesDefault = Boolean(
    backupAccountId &&
      defaultAccountId &&
      backupAccountId === defaultAccountId &&
      (backupModelCurrent || selectedBackupAcct?.defaultModel || '') === defaultEffectiveModel,
  );

  const renderAccountCard = (acct: ProviderAccountStatus) => {
    const isDefault = defaultAccountId === acct.id;
    const isBusy = Boolean(busyAccountIds[acct.id]);
    const isSigningIn = Boolean(signingInIds[acct.id]);
    const testResult = dismissedTestIds[acct.id] ? undefined : testResultsByAccountId[acct.id];
    const signInResult = signInResultsByAccountId[acct.id];
    const affectedBots = affectedBotsByAccountId.get(acct.id) ?? [];
    const affectedCount = Math.max(affectedBots.length, acct.affectedMinionCount);
    const activeModel =
      acct.defaultModel ?? (acct.profileKind === 'system' ? defaultModels[acct.providerId] ?? null : null);

    return (
      <article
        key={acct.id}
        data-account-card={acct.id}
        className={cn(
          'rounded-xl border p-3.5 transition-colors duration-fast space-y-2.5',
          isDefault
            ? 'border-border-strong bg-surface-2 shadow-xs'
            : acct.state === 'needs_attention'
              ? 'border-danger-border/70 bg-surface'
              : 'border-border-subtle bg-surface',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0 flex-[1_1_19rem] space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-sm font-semibold text-fg-primary [overflow-wrap:anywhere]">
                {acct.name}
              </h3>
              <StatusPill state={acct.state} />
              {isDefault ? (
                <span className="rounded-full bg-accent px-2 py-0.5 text-2xs font-semibold text-accent-fg">
                  Default
                </span>
              ) : null}
              {acct.profileKind === 'isolated' ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-secondary">
                  <FolderLock className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>Isolated</span>
                </span>
              ) : null}
              {activeModel ? (
                <span className="max-w-full rounded-full border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10px] text-fg-secondary [overflow-wrap:anywhere]">
                  {activeModel}
                </span>
              ) : null}
              {acct.enabled && acct.autoEligible === false ? (
                <span className="rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 font-mono text-[10px] text-fg-muted">
                  Manual only
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-fg-secondary">
              <span className="[overflow-wrap:anywhere]">
                {acct.ready && !acct.signedIn
                  ? 'Signed out · Public models available'
                  : friendlyCopy(acct.statusNote)}
              </span>
              {affectedCount > 0 ? (
                <span className="text-2xs font-medium text-fg-muted">
                  · {affectedCount} {affectedCount === 1 ? 'bot' : 'bots'} assigned
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex max-w-full flex-wrap items-center gap-1.5">
            {acct.enabled && acct.ready && !isDefault ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={isBusy}
                aria-label={`Set ${acct.name} as default`}
                onClick={() => void handleSetDefault(acct)}
              >
                <span>Set as default</span>
              </Button>
            ) : null}

            {acct.enabled && acct.installed && !acct.signedIn && acct.state !== 'needs_attention' ? (
              isSigningIn ? (
                <Button
                  variant="dangerGhost"
                  size="sm"
                  aria-label={`Cancel sign-in for ${acct.name}`}
                  onClick={() => void handleCancelSignIn(acct)}
                >
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                  <span>Cancel</span>
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isBusy}
                  aria-label={`Sign in to ${acct.name}`}
                  onClick={() => void handleSignIn(acct)}
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign in</span>
                </Button>
              )
            ) : null}

            {acct.enabled ? (
              <button
                type="button"
                role="switch"
                aria-checked={acct.autoEligible !== false}
                aria-label={`Allow ${acct.name} in Auto`}
                disabled={isBusy}
                onClick={() => void handleToggleAutoEligible(acct)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-fast disabled:opacity-50',
                  acct.autoEligible !== false
                    ? 'border-border-strong bg-surface-2 text-fg-primary hover:bg-hover'
                    : 'border-border-subtle bg-canvas text-fg-muted hover:text-fg-primary hover:bg-hover',
                )}
              >
                <Wand2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Allow in Auto</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'rounded-full px-1.5 py-0.5 font-mono text-[10px]',
                    acct.autoEligible !== false
                      ? 'bg-accent text-accent-fg'
                      : 'border border-border-subtle bg-surface text-fg-muted',
                  )}
                >
                  {acct.autoEligible !== false ? 'On' : 'Off'}
                </span>
              </button>
            ) : null}

            {acct.enabled ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={isBusy}
                aria-label={`Test ${acct.name}`}
                onClick={() => void handleTestAccount(acct)}
              >
                {isBusy && !isSigningIn ? (
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                ) : (
                  <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Test</span>
              </Button>
            ) : null}

            <Button
              variant="ghost"
              size="sm"
              disabled={isBusy}
              aria-label={acct.enabled ? `Disable ${acct.name}` : `Enable ${acct.name}`}
              onClick={() => void handleToggleEnabled(acct)}
            >
              <span>{acct.enabled ? 'Disable' : 'Enable'}</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              disabled={isBusy}
              aria-label={`Configure ${acct.name}`}
              onClick={() => openConfigureModal(acct)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Configure</span>
            </Button>
          </div>
        </div>

        {/* Guided install / manual sign-in shortcut when not ready */}
        {acct.enabled && !acct.ready ? (
          <div className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-fg-secondary space-y-1.5">
            <p>
              {acct.state === 'not_installed'
                ? friendlyCopy(acct.installHint)
                : acct.state === 'needs_attention'
                  ? acct.installed
                    ? 'Check the provider and try again with Test or Re-check.'
                    : 'Open Configure → Advanced setup to check the program path, then select Test.'
                  : `Sign in to ${acct.name}, or run the sign-in command below and select Re-check.`}
            </p>
            {acct.state !== 'needs_attention' && acct.manualLoginCommand ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg-primary">
                <code className="font-mono text-[11px] truncate">{acct.manualLoginCommand}</code>
                <button
                  type="button"
                  onClick={() => void handleCopyCommand(`login:${acct.id}`, acct.manualLoginCommand)}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-fg-secondary hover:bg-hover hover:text-fg-primary"
                >
                  {copiedKey === `login:${acct.id}` ? (
                    <>
                      <Check className="h-3 w-3 text-fg-primary" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Sign-in fallback / terminal guidance when interactive sign-in needs follow-up */}
        {signInResult && !signInResult.completed ? (
          <div
            role="status"
            className="rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-fg-primary space-y-1.5"
          >
            <p className="font-medium text-danger-ink">{friendlyCopy(signInResult.message)}</p>
            {signInResult.recoverySteps.length > 0 ? (
              <ul className="list-disc pl-4 space-y-0.5 text-fg-secondary">
                {signInResult.recoverySteps.map((step) => (
                  <li key={step}>{friendlyCopy(step)}</li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {signInResult.manualCommand ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    void handleCopyCommand(`signin-fallback:${acct.id}`, signInResult.manualCommand)
                  }
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {copiedKey === `signin-fallback:${acct.id}` ? 'Copied command' : 'Copy command'}
                  </span>
                </Button>
              ) : null}
              <Button variant="secondary" size="sm" onClick={() => void handleRecheck()}>
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Re-check</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* Live Test / Repair diagnostics card */}
        {testResult ? (
          <div
            role="status"
            className={cn(
              'rounded-lg border px-3 py-2 text-xs space-y-1.5',
              testResult.ok
                ? 'border-border-strong bg-surface-2 text-fg-primary'
                : 'border-danger-border bg-danger-subtle text-fg-primary',
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <p
                className={cn(
                  'font-medium',
                  testResult.ok ? 'text-fg-primary' : 'text-danger-ink',
                )}
              >
                {friendlyCopy(testResult.summary)}
              </p>
              <IconButton
                aria-label={`Dismiss check result for ${acct.name}`}
                size="sm"
                className="h-5 w-5"
                onClick={() =>
                  setDismissedTestIds((prev) => ({ ...prev, [acct.id]: Date.now() }))
                }
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </IconButton>
            </div>
            {testResult.diagnostics.length > 0 ? (
              <ul className="space-y-0.5 text-2xs text-fg-secondary">
                {testResult.diagnostics.map((line) => (
                  <li key={line}>{friendlyCopy(line)}</li>
                ))}
              </ul>
            ) : null}
            {testResult.recoverySteps.length > 0 ? (
              <ol className="list-decimal pl-4 space-y-0.5 text-2xs text-fg-secondary">
                {testResult.recoverySteps.map((step) => (
                  <li key={step}>{friendlyCopy(step)}</li>
                ))}
              </ol>
            ) : null}
          </div>
        ) : null}
      </article>
    );
  };

  const mainContent = (
    <>
      {mode === 'workspace' ? (
        <header className="shrink-0 border-b border-border-subtle bg-surface px-3 min-[900px]:px-5 py-2.5 min-[900px]:py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <IconButton
                aria-label={sidebarCollapsed ? 'Show provider filters' : 'Hide provider filters'}
                aria-expanded={!sidebarCollapsed}
                title={sidebarCollapsed ? 'Show provider filters' : 'Hide provider filters'}
                size="sm"
                onClick={() => setSidebarCollapsed((prev) => !prev)}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                )}
              </IconButton>
              <div className="min-w-0">
                <h1 className="inline-flex items-center text-fg-primary">
                  <DotText text="AI PROVIDERS" label="AI Providers" height={16} />
                </h1>
                <p className="mt-0.5 text-xs text-fg-secondary truncate">
                  {selectedPairedComputer
                    ? `${selectedPairedComputer.displayName} · ${selectedRemoteReadyCount} ${selectedRemoteReadyCount === 1 ? 'account' : 'accounts'} ready`
                    : `This computer · ${readyCount} ${readyCount === 1 ? 'account' : 'accounts'} ready`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                disabled={loading}
                onClick={() => {
                  if (selectedPairedComputer) {
                    void loadRemoteAccounts(selectedPairedComputer.deviceId);
                  } else {
                    void handleRecheck();
                  }
                }}
              >
                <RefreshCw
                  className={cn('h-3.5 w-3.5', loading && 'motion-safe:animate-spin')}
                  aria-hidden="true"
                />
                <span>{loading ? 'Checking…' : 'Re-check'}</span>
              </Button>
              {!selectedPairedComputer ? (
                <Button variant="primary" size="sm" onClick={() => openAddModal('codex')}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add account</span>
                </Button>
              ) : null}
            </div>
          </div>
        </header>
      ) : (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface-2 px-2.5 py-1 text-xs font-medium text-fg-primary">
              <Laptop className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
              <span>This computer</span>
              <span className="font-mono text-[10px] text-fg-muted">
                {readyCount} ready
              </span>
            </span>

            <div role="group" aria-label="Account status filters" className="flex flex-wrap items-center gap-1">
              {filterItems.map((item) => {
                const active = statusFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(item.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border transition-colors duration-fast',
                      active
                        ? 'border-accent bg-accent text-accent-fg'
                        : 'border-border-subtle bg-surface-2 text-fg-secondary hover:text-fg-primary',
                    )}
                  >
                    <span>{item.id === 'all' ? 'All' : item.title}</span>
                    <span
                      className={cn(
                        'font-mono text-[10px]',
                        active
                          ? 'text-accent-fg/80'
                          : item.alert
                            ? 'text-danger-ink'
                            : 'text-fg-muted',
                      )}
                    >
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <Button variant="primary" size="sm" onClick={() => openAddModal('codex')}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add account</span>
          </Button>
        </div>
      )}

      <div className="relative flex-1 min-h-0 overflow-y-auto mbots-scroll px-3 min-[900px]:px-5 py-4">
        <div className="max-w-4xl mx-auto space-y-4">
          {loading && accounts.length === 0 ? (
            <p role="status" className="p-4 text-sm text-fg-secondary">
              Checking this computer for AI tools…
            </p>
          ) : null}

          {!selectedPairedComputer && loaded && readyCount === 0 && !loading ? (
            <div
              role="status"
              className="rounded-xl border border-danger-border bg-danger-subtle p-3.5 text-xs text-fg-primary"
            >
              <p className="font-semibold text-danger-ink">No AI tool is ready yet</p>
              <p className="mt-1 text-fg-secondary">
                Install and sign in to any tool below (Codex, Claude Code, OpenCode, or Antigravity),
                then select <strong>Re-check</strong>. You can still hire and organize minions in the
                meantime.
              </p>
            </div>
          ) : null}

          {/* Search bar */}
          <div className="flex items-center gap-2">
            <Input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search accounts or providers"
              aria-label="Search accounts"
              wrapperClassName="flex-1 min-w-0 !h-9 !rounded-full px-3 bg-surface"
              className="text-xs [&::-webkit-search-cancel-button]:hidden"
              leadingIcon={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
              trailingSlot={
                searchQuery ? (
                  <IconButton
                    aria-label="Clear account search"
                    size="sm"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="h-5 w-5"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </IconButton>
                ) : null
              }
            />
          </div>

          {selectedPairedComputer ? (
            <div className="space-y-3" data-testid="providers-remote-accounts-panel">
              <div
                role="note"
                className="rounded-xl border border-border-strong bg-surface-2 px-3.5 py-2.5 text-xs text-fg-secondary leading-relaxed"
              >
                <strong className="text-fg-primary">
                  Synced accounts on {selectedPairedComputer.displayName}:
                </strong>{' '}
                Sign-in and credentials stay strictly on {selectedPairedComputer.displayName}. M Bots
                syncs only account names, readiness, models, and isolation support so you can assign
                bots to run on that computer.
              </div>

              {selectedRemoteAccounts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-strong bg-surface p-6 text-center space-y-1.5">
                  <p className="text-sm font-medium text-fg-primary">
                    No synced accounts match on {selectedPairedComputer.displayName}.
                  </p>
                  <p className="text-xs text-fg-secondary">
                    Sign in to an AI provider on {selectedPairedComputer.displayName} and keep it
                    connected over your encrypted session to sync its ready accounts.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedRemoteAccounts.map((acct) => {
                    const assignedBotsCount = minions.filter(
                      (m) =>
                        m.assignedComputerId === selectedPairedComputer.deviceId &&
                        (!m.remoteAccountId || m.remoteAccountId === acct.accountId),
                    ).length;
                    return (
                      <article
                        key={`${acct.computerId}:${acct.accountId}`}
                        data-remote-account-card={acct.accountId}
                        className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-sm font-semibold text-fg-primary">
                                {acct.name}
                              </h3>
                              <StatusPill state={acct.state} />
                              <span className="rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-secondary">
                                {PROVIDER_LABELS[acct.providerId]}
                              </span>
                              {acct.defaultModel ? (
                                <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
                                  {acct.defaultModel}
                                </span>
                              ) : null}
                              <span
                                className={cn(
                                  'rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium',
                                  acct.supportsIsolation
                                    ? 'border-border-strong bg-surface-2 text-fg-primary'
                                    : 'border-border-subtle bg-subtle text-fg-muted',
                                )}
                              >
                                {acct.supportsIsolation
                                  ? 'Isolated knowledge'
                                  : 'Blocked on restricted files'}
                              </span>
                            </div>
                            <p className="text-xs text-fg-secondary">
                              Credentials stay on {selectedPairedComputer.displayName}
                              {assignedBotsCount > 0
                                ? ` · ${assignedBotsCount} ${assignedBotsCount === 1 ? 'bot' : 'bots'} assigned`
                                : ''}
                            </p>
                          </div>
                          <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
                            Read only
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <>
          {/* Grouped account sections by provider */}
          {groupedProviders.length === 0 ? (
            <div className="rounded-xl border border-border-subtle bg-surface p-6 text-center space-y-1.5">
              <p className="text-sm font-medium text-fg-primary">
                No accounts match this filter.
              </p>
              <p className="text-xs text-fg-secondary">
                Clear the search or switch back to All accounts to view every provider on This computer.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedProviders.map((group) => {
                const supportsMulti = group.capability?.supportsIsolatedAccounts ?? group.providerId !== 'antigravity';
                const supportsKnowledgeIsolation =
                  group.capability?.supportsKnowledgeIsolation ??
                  (group.providerId === 'claude' || group.providerId === 'opencode');
                const isolationTitle =
                  group.capability?.knowledgeIsolationMechanism ??
                  group.capability?.knowledgeIsolationUnsupportedReason ??
                  (supportsKnowledgeIsolation
                    ? 'Runs in verified isolated mode when restricted Library files exist.'
                    : 'Local CLI can read files directly; blocked while restricted Library files exist.');
                return (
                  <section
                    key={group.providerId}
                    aria-label={`${group.name} accounts`}
                    className="space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-1.5">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <h2 className="text-xs font-semibold tracking-tight text-fg-primary">
                          {group.name}
                        </h2>
                        <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-fg-muted">
                          {supportsMulti ? 'Isolated accounts' : 'Single account'}
                        </span>
                        <span
                          title={isolationTitle}
                          className={cn(
                            'rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium',
                            supportsKnowledgeIsolation
                              ? 'border-border-strong bg-surface-2 text-fg-primary'
                              : 'border-border-subtle bg-subtle text-fg-muted',
                          )}
                        >
                          {supportsKnowledgeIsolation
                            ? 'Isolated knowledge'
                            : 'Blocked on restricted files'}
                        </span>
                      </div>

                      {supportsMulti ? (
                        <button
                          type="button"
                          onClick={() => openAddModal(group.providerId)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-2xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>Add {group.name} account</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openAddModal(group.providerId)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-2xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
                        >
                          <span>Switch account guide</span>
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">{group.items.map(renderAccountCard)}</div>
                  </section>
                );
              })}
            </div>
          )}

          {/* Workspace Auto Selection Cost Preference */}
          <section
            aria-label="Automatic model selection"
            className="rounded-xl border border-border-strong bg-surface-2 p-3.5 space-y-2.5"
          >
            <div className="flex items-start gap-2">
              <Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-fg-primary" aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="text-xs font-semibold text-fg-primary">
                  Automatic model selection (Auto)
                </h2>
                <p className="text-2xs text-fg-secondary">
                  Applies only to teammates set to Auto. Teammates pinned to a fixed model stay
                  strictly fixed. Turn off Allow in Auto on any account above to keep it manual-only.
                </p>
              </div>
            </div>

            <div
              role="radiogroup"
              aria-label="Auto cost preference"
              className="grid grid-cols-1 sm:grid-cols-3 gap-2"
            >
              {(
                [
                  {
                    id: 'balanced' as const,
                    label: 'Balanced',
                    desc: 'Matches task complexity to model tier while balancing speed and cost.',
                  },
                  {
                    id: 'save_cost' as const,
                    label: 'Save cost',
                    desc: 'Prefers economical models and avoids accounts with active spend warnings.',
                  },
                  {
                    id: 'best_quality' as const,
                    label: 'Best quality',
                    desc: 'Favors frontier models for deep analysis, strategy, and complex actions.',
                  },
                ] as const
              ).map((opt) => {
                const active = autoCostPreference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => void handleSetAutoCostPreference(opt.id)}
                    className={cn(
                      'rounded-lg border p-2.5 text-left transition-colors duration-fast',
                      active
                        ? 'border-accent bg-accent text-accent-fg shadow-xs'
                        : 'border-border-subtle bg-surface text-fg-primary hover:border-border-strong hover:bg-hover',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{opt.label}</span>
                      {active ? (
                        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : null}
                    </div>
                    <p
                      className={cn(
                        'mt-1 text-2xs leading-snug',
                        active ? 'text-accent-fg/85' : 'text-fg-secondary',
                      )}
                    >
                      {opt.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Global Automatic Backup Account */}
          <section
            aria-label="Automatic backup account"
            className="rounded-xl border border-border-strong bg-surface-2 p-3.5 space-y-2.5"
          >
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-fg-primary" aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="text-xs font-semibold text-fg-primary">
                  Automatic backup account
                </h2>
                <p className="text-2xs text-fg-secondary">
                  Scheduled work can switch to this account if the primary account is unavailable. A
                  teammate’s profile can override this choice.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor={backupSelectId}
                  className="block text-2xs font-medium text-fg-muted mb-1"
                >
                  Backup AI account
                </label>
                <select
                  id={backupSelectId}
                  disabled={loading}
                  value={backupAccountId ?? ''}
                  onChange={(e) => void handleSelectBackupAccount(e.target.value)}
                  className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  <option value="">None (off)</option>
                  {enabledAccounts.map((acct) => (
                    <option key={acct.id} value={acct.id}>
                      {acct.name}
                      {!acct.ready ? ' (Needs setup)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {backupAccountId && selectedBackupAcct ? (
                <div>
                  <label
                    htmlFor={backupModelInputId}
                    className="block text-2xs font-medium text-fg-muted mb-1"
                  >
                    Backup model
                  </label>
                  {selectedBackupAcct.models.length > 0 ? (
                    <select
                      id={backupModelInputId}
                      value={backupModelCurrent}
                      onChange={(e) => void handleSaveBackupModel(backupAccountId, e.target.value)}
                      className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                    >
                      <option value="">Automatic (account default)</option>
                      {backupModelCurrent &&
                      !selectedBackupAcct.models.includes(backupModelCurrent) ? (
                        <option value={backupModelCurrent}>{backupModelCurrent}</option>
                      ) : null}
                      {selectedBackupAcct.models.map((m) => (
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
                        value={backupModelDraft}
                        onChange={(e) =>
                          setBackupModelDrafts((prev) => ({
                            ...prev,
                            [backupAccountId]: e.target.value,
                          }))
                        }
                        placeholder="Automatic"
                        className="min-w-0 flex-1 h-8 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                      />
                      {backupModelDraft.trim() !== backupModelCurrent.trim() ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleSaveBackupModel(backupAccountId, backupModelDraft)}
                        >
                          Save
                        </Button>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {selectedBackupAcct && !selectedBackupAcct.ready ? (
              <p role="status" className="text-xs font-medium text-danger-ink">
                Sign in to {selectedBackupAcct.name} to use this backup.
              </p>
            ) : backupMatchesDefault ? (
              <p role="status" className="text-xs font-medium text-danger-ink">
                This matches your default account and model. Choose a different account or model for
                scheduled failover.
              </p>
            ) : null}
          </section>

          {mode === 'workspace' && onOpenUsage ? (
            <section
              aria-label="Usage and outside history"
              className="rounded-xl border border-border-subtle bg-surface p-3.5 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-0.5">
                <h2 className="text-xs font-semibold text-fg-primary">
                  Usage records &amp; optional outside history
                </h2>
                <p className="text-2xs text-fg-secondary">
                  Review M Bots attempt totals or opt in per account to import read-only outside history.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={onOpenUsage}>
                <span>Open Usage</span>
              </Button>
            </section>
          ) : null}
            </>
          )}
        </div>
      </div>

      {/* Add Account / Unsupported-Operation Recovery Modal */}
      <Modal
        open={addOpen}
        onClose={() => {
          if (!addSaving) setAddOpen(false);
        }}
        title="Add AI account"
        description="Create an isolated profile on This computer so two accounts never share credentials or sessions."
        size="md"
        footer={
          selectedAddCap && !selectedAddCap.supportsIsolatedAccounts ? (
            <>
              <Button variant="secondary" size="sm" onClick={() => void handleRecheck()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Re-check</span>
              </Button>
              <Button variant="primary" size="sm" onClick={() => setAddOpen(false)}>
                Done
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={addSaving}
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={addSaving || !addName.trim()}
                onClick={() => void handleCreateAccount()}
              >
                {addSaving ? (
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Create account</span>
              </Button>
            </>
          )
        }
      >
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-fg-primary">Provider</span>
            <div
              role="radiogroup"
              aria-label="Choose AI provider"
              className="grid grid-cols-2 gap-2"
            >
              {PROVIDER_IDS.map((pid) => {
                const cap = capabilityByProvider.get(pid);
                const supported = cap?.supportsIsolatedAccounts ?? pid !== 'antigravity';
                const active = addProviderId === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setAddProviderId(pid);
                      setAddModel('');
                      setAddError(null);
                    }}
                    className={cn(
                      'rounded-lg border px-3 py-2 text-left transition-colors duration-fast',
                      active
                        ? 'border-accent bg-accent-subtle ring-1 ring-accent'
                        : 'border-border-subtle bg-surface hover:bg-hover',
                    )}
                  >
                    <div className="text-xs font-semibold text-fg-primary">
                      {PROVIDER_LABELS[pid]}
                    </div>
                    <div className="mt-0.5 text-2xs text-fg-secondary">
                      {supported ? 'Isolated accounts supported' : 'Single system account only'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedAddCap && !selectedAddCap.supportsIsolatedAccounts ? (
            <div
              role="region"
              aria-label="Single account recovery guidance"
              className="rounded-xl border border-danger-border bg-danger-subtle p-3.5 space-y-2.5 text-xs"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-ink" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-semibold text-danger-ink">
                    Multiple isolated accounts are not supported for {selectedAddCap.name}
                  </p>
                  <p className="text-fg-primary">
                    {friendlyCopy(
                      selectedAddCap.unsupportedReason ??
                        `${selectedAddCap.name} stores a single active login on this computer.`,
                    )}
                  </p>
                  <p className="text-fg-secondary">
                    M Bots will not create a second label that silently shares the same login.
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-border-subtle bg-surface p-2.5 space-y-2">
                <p className="font-semibold text-fg-primary">How to switch accounts safely</p>
                <ol className="list-decimal pl-4 space-y-1 text-fg-secondary">
                  <li>
                    Sign out of the active account:{' '}
                    <code className="font-mono text-[11px] text-fg-primary">
                      {selectedAddCap.logoutCommand}
                    </code>
                  </li>
                  <li>
                    Sign in to the other account:{' '}
                    <code className="font-mono text-[11px] text-fg-primary">
                      {selectedAddCap.loginCommand}
                    </code>
                  </li>
                  <li>Select Re-check so M Bots verifies the active login.</li>
                </ol>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void handleCopyCommand(
                        `switch:${selectedAddCap.providerId}`,
                        `${selectedAddCap.logoutCommand} && ${selectedAddCap.loginCommand}`,
                      )
                    }
                  >
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>
                      {copiedKey === `switch:${selectedAddCap.providerId}`
                        ? 'Copied steps'
                        : 'Copy switch commands'}
                    </span>
                  </Button>
                  {selectedAddSystemAcct && selectedAddSystemAcct.signedIn ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={Boolean(busyAccountIds[selectedAddSystemAcct.id])}
                      onClick={() => void handleSignOut(selectedAddSystemAcct)}
                    >
                      <LogOut className="h-3 w-3" aria-hidden="true" />
                      <span>Sign out {selectedAddSystemAcct.name}</span>
                    </Button>
                  ) : selectedAddSystemAcct && selectedAddSystemAcct.installed ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={Boolean(busyAccountIds[selectedAddSystemAcct.id])}
                      onClick={() => void handleSignIn(selectedAddSystemAcct)}
                    >
                      <LogIn className="h-3 w-3" aria-hidden="true" />
                      <span>Sign in {selectedAddSystemAcct.name}</span>
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="rounded-lg border border-border-subtle bg-surface-2 px-3 py-2 text-2xs text-fg-secondary">
                This account starts cleanly signed out in its own protected folder on This computer.
                Credentials stay on your computer and never mix with other accounts.
              </div>

              {addError ? (
                <p
                  role="alert"
                  className="rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
                >
                  {addError}
                </p>
              ) : null}

              <div>
                <label
                  htmlFor={addNameInputId}
                  className="block text-xs font-medium text-fg-primary mb-1"
                >
                  Account name
                </label>
                <input
                  id={addNameInputId}
                  type="text"
                  maxLength={48}
                  value={addName}
                  onChange={(e) => {
                    setAddName(e.target.value);
                    if (addError) setAddError(null);
                  }}
                  placeholder={`${PROVIDER_LABELS[addProviderId]} · Work`}
                  className="w-full h-9 rounded-md border border-border-subtle bg-canvas px-3 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={addModelInputId}
                  className="block text-xs font-medium text-fg-primary mb-1"
                >
                  Default model <span className="font-normal text-fg-muted">(optional)</span>
                </label>
                {selectedAddModels.length > 0 ? (
                  <select
                    id={addModelInputId}
                    value={addModel}
                    onChange={(e) => setAddModel(e.target.value)}
                    className="w-full h-9 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                  >
                    <option value="">Automatic</option>
                    {selectedAddModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={addModelInputId}
                    type="text"
                    maxLength={120}
                    value={addModel}
                    onChange={(e) => setAddModel(e.target.value)}
                    placeholder="Automatic"
                    className="w-full h-9 rounded-md border border-border-subtle bg-canvas px-3 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                  />
                )}
              </div>

              {/* Collapsed Advanced setup */}
              <div className="border-t border-border-subtle pt-2">
                <button
                  type="button"
                  aria-expanded={addAdvancedOpen}
                  onClick={() => setAddAdvancedOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-secondary hover:text-fg-primary"
                >
                  {addAdvancedOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Advanced setup</span>
                </button>
                {addAdvancedOpen ? (
                  <div className="mt-2 space-y-1.5">
                    <label
                      htmlFor={addBinaryInputId}
                      className="block text-2xs font-medium text-fg-muted"
                    >
                      Custom program path (optional)
                    </label>
                    <input
                      id={addBinaryInputId}
                      type="text"
                      maxLength={512}
                      value={addBinaryOverride}
                      onChange={(e) => setAddBinaryOverride(e.target.value)}
                      placeholder="/usr/local/bin/..."
                      className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 font-mono text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                    />
                    <p className="text-2xs text-fg-muted">
                      Enter an absolute file path to override automatic detection on This computer.
                    </p>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* Configure Account Modal */}
      <Modal
        open={Boolean(configAccount)}
        onClose={() => {
          if (!configSaving) setConfigAccountId(null);
        }}
        title={configAccount ? `Configure ${configAccount.name}` : 'Configure account'}
        description={
          configAccount
            ? `${configAccount.providerName} · ${
                configAccount.profileKind === 'isolated'
                  ? 'Isolated account on This computer'
                  : 'System account on This computer'
              }`
            : undefined
        }
        size="md"
        footer={
          configAccount ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={configSaving}
                onClick={() => setConfigAccountId(null)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={configSaving || !configName.trim()}
                onClick={() => void handleSaveConfig()}
              >
                {configSaving ? (
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                ) : null}
                <span>Save changes</span>
              </Button>
            </>
          ) : undefined
        }
      >
        {configAccount ? (
          <div className="space-y-3.5">
            {configError ? (
              <p
                role="alert"
                className="rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
              >
                {configError}
              </p>
            ) : null}

            <div>
              <label
                htmlFor={configNameInputId}
                className="block text-xs font-medium text-fg-primary mb-1"
              >
                Account name
              </label>
              <input
                id={configNameInputId}
                type="text"
                maxLength={48}
                value={configName}
                onChange={(e) => {
                  setConfigName(e.target.value);
                  if (configError) setConfigError(null);
                }}
                className="w-full h-9 rounded-md border border-border-subtle bg-canvas px-3 text-sm text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={configModelInputId}
                className="block text-xs font-medium text-fg-primary mb-1"
              >
                Default model
              </label>
              {configAccount.models.length > 0 ? (
                <select
                  id={configModelInputId}
                  value={configModel}
                  onChange={(e) => setConfigModel(e.target.value)}
                  className="w-full h-9 rounded-md border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  <option value="">Automatic</option>
                  {configModel && !configAccount.models.includes(configModel) ? (
                    <option value={configModel}>{configModel}</option>
                  ) : null}
                  {configAccount.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={configModelInputId}
                  type="text"
                  maxLength={120}
                  value={configModel}
                  onChange={(e) => setConfigModel(e.target.value)}
                  placeholder="Automatic"
                  className="w-full h-9 rounded-md border border-border-subtle bg-canvas px-3 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                />
              )}
            </div>

            {/* Collapsed Advanced setup */}
            <div className="rounded-xl border border-border-subtle bg-surface-2/70 p-3 space-y-3">
              <button
                type="button"
                aria-expanded={configAdvancedOpen}
                onClick={() => setConfigAdvancedOpen((prev) => !prev)}
                className="w-full flex items-center justify-between gap-2 text-xs font-semibold text-fg-primary"
              >
                <span>Advanced setup</span>
                {configAdvancedOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                )}
              </button>

              {configAdvancedOpen ? (
                <div className="space-y-3 pt-1 border-t border-border-subtle">
                  <div className="space-y-1">
                    <label
                      htmlFor={configBinaryInputId}
                      className="block text-2xs font-medium text-fg-muted"
                    >
                      Custom program path
                    </label>
                    <input
                      id={configBinaryInputId}
                      type="text"
                      maxLength={512}
                      value={configBinaryOverride}
                      onChange={(e) => setConfigBinaryOverride(e.target.value)}
                      placeholder="Automatic detection"
                      className="w-full h-8 rounded-md border border-border-subtle bg-canvas px-2.5 font-mono text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                    />
                    <p className="text-2xs text-fg-muted">
                      Leave empty to use the installed {configAccount.providerName} program on This
                      computer.
                    </p>
                  </div>

                  {configAccount.profileDir ? (
                    <div className="space-y-1">
                      <span className="block text-2xs font-medium text-fg-muted">
                        Isolated profile folder
                      </span>
                      <div className="rounded-md border border-border-subtle bg-canvas px-2.5 py-1.5 font-mono text-[11px] text-fg-secondary break-all">
                        {configAccount.profileDir}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={Boolean(busyAccountIds[configAccount.id]) || !configAccount.enabled}
                      onClick={() => void handleTestAccount(configAccount)}
                    >
                      <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Run diagnostics</span>
                    </Button>

                    {configAccount.signedIn ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={Boolean(busyAccountIds[configAccount.id])}
                        onClick={() => void handleSignOut(configAccount)}
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Sign out</span>
                      </Button>
                    ) : configAccount.enabled && configAccount.installed ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={Boolean(busyAccountIds[configAccount.id])}
                        onClick={() => void handleSignIn(configAccount)}
                      >
                        <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Sign in</span>
                      </Button>
                    ) : null}
                  </div>

                  {testResultsByAccountId[configAccount.id] ? (
                    <div
                      role="status"
                      className={cn(
                        'rounded-lg border px-2.5 py-2 text-2xs space-y-1',
                        testResultsByAccountId[configAccount.id]!.ok
                          ? 'border-border-strong bg-surface text-fg-primary'
                          : 'border-danger-border bg-danger-subtle text-fg-primary',
                      )}
                    >
                      <p className="font-semibold">
                        {friendlyCopy(testResultsByAccountId[configAccount.id]!.summary)}
                      </p>
                      {testResultsByAccountId[configAccount.id]!.diagnostics.map((d) => (
                        <p key={d} className="text-fg-secondary">
                          {friendlyCopy(d)}
                        </p>
                      ))}
                      {testResultsByAccountId[configAccount.id]!.recoverySteps.length > 0 ? (
                        <ol className="list-decimal pl-4 space-y-0.5 text-fg-secondary">
                          {testResultsByAccountId[configAccount.id]!.recoverySteps.map((s) => (
                            <li key={s}>{friendlyCopy(s)}</li>
                          ))}
                        </ol>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="pt-2 border-t border-border-subtle">
                    {configAccount.profileKind === 'isolated' ? (
                      <Button
                        variant="dangerGhost"
                        size="sm"
                        disabled={Boolean(busyAccountIds[configAccount.id])}
                        onClick={() => {
                          setRemoveProfileData(true);
                          setConfirmRemoveAccount(configAccount);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove account</span>
                      </Button>
                    ) : (
                      <p className="text-2xs text-fg-muted">
                        Built-in system accounts cannot be removed. Use Disable on the account card
                        if you do not want bots to use it.
                      </p>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Remove Account Confirmation Modal naming affected bots */}
      <Modal
        open={Boolean(confirmRemoveAccount)}
        onClose={() => {
          if (!removingId) setConfirmRemoveAccount(null);
        }}
        title={confirmRemoveAccount ? `Remove ${confirmRemoveAccount.name}?` : 'Remove account?'}
        description="Removing this isolated account clears its bot assignments and saved sessions."
        size="sm"
        footer={
          confirmRemoveAccount ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={removingId === confirmRemoveAccount.id}
                onClick={() => setConfirmRemoveAccount(null)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={removingId === confirmRemoveAccount.id}
                onClick={() => void handleConfirmRemove()}
              >
                {removingId === confirmRemoveAccount.id ? (
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                ) : null}
                <span>Confirm remove</span>
              </Button>
            </>
          ) : undefined
        }
      >
        {confirmRemoveAccount ? (
          <div className="space-y-3 text-xs leading-relaxed text-fg-secondary">
            {affectedBotsForRemove.length > 0 ? (
              <>
                <p className="text-fg-primary font-medium">
                  {affectedBotsForRemove.length === 1
                    ? '1 bot currently uses this account and will revert to the app default:'
                    : `${affectedBotsForRemove.length} bots currently use this account and will revert to the app default:`}
                </p>
                <ul className="max-h-36 overflow-y-auto mbots-scroll rounded-lg border border-border-subtle bg-surface-2 divide-y divide-border-subtle">
                  {affectedBotsForRemove.map((bot) => (
                    <li
                      key={bot.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5"
                    >
                      <span className="font-medium text-fg-primary truncate">{bot.name}</span>
                      <span className="shrink-0 text-2xs text-fg-muted">
                        {bot.roles.join(' & ')}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>No bots are currently assigned to {confirmRemoveAccount.name}.</p>
            )}

            <label className="flex items-start gap-2 cursor-pointer text-xs text-fg-primary">
              <input
                type="checkbox"
                checked={removeProfileData}
                onChange={(e) => setRemoveProfileData(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded border-border-subtle accent-accent"
              />
              <span>Also delete this account’s isolated profile folder on This computer</span>
            </label>
          </div>
        ) : null}
      </Modal>
    </>
  );

  if (mode === 'modal') {
    return (
      <div
        role="region"
        aria-label="AI Providers"
        className="flex-1 min-h-0 flex flex-col bg-canvas"
      >
        {mainContent}
      </div>
    );
  }

  return (
    <div className="flex-1 min-w-0 h-full flex overflow-hidden bg-canvas">
      {!sidebarCollapsed ? (
        <aside
          aria-label="Provider filters"
          className="w-sidebar shrink-0 h-full flex flex-col border-r border-border-subtle bg-sidebar min-h-0 overflow-y-auto mbots-scroll px-2 min-[900px]:px-2.5 py-3 space-y-5"
        >
          {/* Computers section — local + paired computers */}
          <section aria-label="Computers" className="space-y-1.5">
            <h2 className="px-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
              Computer
            </h2>
            <button
              type="button"
              data-testid="providers-computer-local"
              aria-pressed={selectedComputerId === 'local'}
              onClick={() => setSelectedComputer('local')}
              className={cn(
                'w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors duration-fast',
                selectedComputerId === 'local'
                  ? 'border-border-strong bg-surface shadow-xs'
                  : 'border-transparent hover:bg-hover',
              )}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Laptop className="h-3.5 w-3.5 shrink-0 text-fg-primary" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-fg-primary truncate">
                    This computer
                  </span>
                  <span className="block text-[11px] text-fg-muted truncate">
                    {readyCount} {readyCount === 1 ? 'account' : 'accounts'} ready
                  </span>
                </span>
              </span>
              <span
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full',
                  readyCount > 0 ? 'bg-fg-primary' : 'bg-danger',
                )}
                aria-hidden="true"
              />
            </button>

            {pairedComputers.map((pc) => {
              const pcReadyCount = remoteAccounts.filter(
                (a) => a.computerId === pc.deviceId && a.state === 'ready',
              ).length;
              const selected = selectedComputerId === pc.deviceId;
              return (
                <button
                  key={pc.deviceId}
                  type="button"
                  data-testid={`providers-computer-${pc.deviceId}`}
                  aria-pressed={selected}
                  onClick={() => setSelectedComputer(pc.deviceId)}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors duration-fast',
                    selected
                      ? 'border-border-strong bg-surface shadow-xs'
                      : 'border-transparent hover:bg-hover',
                  )}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Laptop className="h-3.5 w-3.5 shrink-0 text-fg-secondary" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-fg-primary truncate">
                        {pc.displayName}
                      </span>
                      <span className="block text-[11px] text-fg-muted truncate">
                        {pcReadyCount} {pcReadyCount === 1 ? 'account' : 'accounts'} ready
                      </span>
                    </span>
                  </span>
                  <span
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      pcReadyCount > 0 ? 'bg-fg-primary' : 'bg-border-strong',
                    )}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </section>

          {/* Status filters */}
          <section aria-label="Account status" className="space-y-1.5">
            <h2 className="px-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
              Status
            </h2>
            <div className="space-y-0.5">
              {filterItems.map((item) => {
                const selected = statusFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setStatusFilter(item.id)}
                    className={cn(
                      'w-full flex flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors duration-fast',
                      selected
                        ? 'border-border-strong bg-surface shadow-xs'
                        : 'border-transparent hover:bg-hover',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2 w-full">
                      <span className="text-xs font-semibold text-fg-primary truncate">
                        {item.title}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-1.5 py-px font-mono text-[10px] font-semibold',
                          item.alert
                            ? 'border-danger-border text-danger-ink'
                            : 'border-border-subtle text-fg-secondary',
                        )}
                      >
                        {item.count}
                      </span>
                    </span>
                    <span className="text-[11px] text-fg-muted truncate">{item.sub}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Providers quick filter */}
          <section aria-label="Providers" className="space-y-1.5">
            <h2 className="px-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
              Providers
            </h2>
            <div className="space-y-0.5">
              <button
                type="button"
                aria-pressed={providerFilter === 'all'}
                onClick={() => setProviderFilter('all')}
                className={cn(
                  'w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors duration-fast',
                  providerFilter === 'all'
                    ? 'border-border-strong bg-surface font-semibold text-fg-primary shadow-xs'
                    : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                <span className="flex items-center gap-2 truncate">
                  <Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">All providers</span>
                </span>
                <span className="font-mono text-[10px] text-fg-muted">{accounts.length}</span>
              </button>
              {PROVIDER_IDS.map((pid) => {
                const group = accounts.filter((a) => a.providerId === pid);
                const groupReady = group.some((a) => a.enabled && a.ready);
                const selected = providerFilter === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setProviderFilter(pid)}
                    className={cn(
                      'w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors duration-fast',
                      selected
                        ? 'border-border-strong bg-surface font-semibold text-fg-primary shadow-xs'
                        : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                    )}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={cn(
                          'h-1.5 w-1.5 shrink-0 rounded-full',
                          groupReady ? 'bg-fg-primary' : 'bg-border-strong',
                        )}
                        aria-hidden="true"
                      />
                      <span className="truncate">{PROVIDER_LABELS[pid]}</span>
                    </span>
                    <span className="font-mono text-[10px] text-fg-muted">{group.length}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </aside>
      ) : null}

      <main
        aria-label="AI Providers"
        className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-canvas"
      >
        {mainContent}
      </main>
    </div>
  );
}
