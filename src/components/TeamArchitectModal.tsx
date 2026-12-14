import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Loader2,
  Pencil,
  Pin,
  RotateCcw,
  Sparkles,
  Users,
  Wand2,
} from 'lucide-react';
import {
  cancelArchitectProposal,
  hireArchitectTeam,
  MAX_PINNED_MINIONS,
  proposeArchitectTeam,
  type ArchitectProposal,
  type CliProviderId,
  type HireArchitectTeamResult,
  type ProposedMinion,
} from '../lib/api';
import { plainText } from '../lib/ownerText';
import { MINION_CHARACTERS, MINION_PALETTES, MINION_PALETTE_IDS } from '../minions';
import { useChannelsStore } from '../stores/channelsStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useProvidersStore } from '../stores/providersStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, Modal, RoleBadge, cn } from '../ui';

export interface TeamArchitectModalProps {
  open: boolean;
  onClose: () => void;
  onOpenProviders: () => void;
  onTeamHired?: (result: HireArchitectTeamResult) => void;
}

type ArchitectStep = 1 | 2 | 3;

interface EditableProposedMinion extends ProposedMinion {
  included: boolean;
  pin: boolean;
  expanded: boolean;
  appearanceOpen: boolean;
}

const TEAM_SIZE_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
  caption: string;
}> = [
  { value: 3, label: 'Starter crew', caption: '3 minions' },
  { value: 5, label: 'Core team', caption: '5 minions' },
  { value: 7, label: 'Full team', caption: '7 minions' },
];

const INSPIRATION_CHIPS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: 'Software',
    prompt:
      'We’re a small software business building invoicing tools for shops. I need help sorting customer feedback, following up with leads and planning launches.',
  },
  {
    label: 'Agency / Consulting',
    prompt:
      'We are a 4-person client services agency. I need help keeping client updates on schedule, qualifying new leads, tracking project profitability, and polishing proposals.',
  },
  {
    label: 'E-commerce store',
    prompt:
      'We run an independent online store. I want help writing stronger product listings, planning seasonal campaigns, answering customer questions, and watching margins and stock.',
  },
  {
    label: 'Local service',
    prompt:
      'We run a local service business serving neighborhood customers. I need help responding quickly to inquiries, organizing weekly schedules, requesting reviews, and tracking expenses.',
  },
  {
    label: 'Solo creator',
    prompt:
      'I run a solo newsletter and video business. I want help planning weekly content, repurposing posts, managing sponsor outreach, and keeping my finances organized.',
  },
  {
    label: 'Operations',
    prompt:
      'We are a growing small business with busy weekly operations. I want a reliable crew to simplify our routines, keep vendor renewals tidy, track cash flow, and prepare weekly summaries.',
  },
];

// A closing dialog may still be stopping its provider. Drain that request before
// the next dialog can claim the shared Architect reservation.
let stopping: Promise<void> = Promise.resolve();

function stopProposal(request: Promise<ArchitectProposal>) {
  let settled = false;
  const done = request.catch(() => undefined).then(() => { settled = true; });
  stopping = (async () => {
    // A cancel can arrive before the asynchronous desktop command registers.
    while (!settled) {
      if (await cancelArchitectProposal().catch(() => true)) break;
      await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 40))]);
    }
    await done;
  })();
}

export function TeamArchitectModal({
  open,
  onClose,
  onOpenProviders,
  onTeamHired,
}: TeamArchitectModalProps) {
  const existingMinions = useMinionsStore((state) => state.minions);
  const existingChannels = useChannelsStore((state) => state.channels);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const providers = useProvidersStore((state) => state.providers);
  const accounts = useProvidersStore((state) => state.accounts);
  const defaultProviderId = useProvidersStore((state) => state.defaultProviderId);
  const defaultAccountId = useProvidersStore((state) => state.defaultAccountId);
  const showToast = useToastStore((state) => state.showToast);

  const descId = useId();
  const providerSelectId = useId();
  const briefId = useId();
  const proposalSeqRef = useRef(0);
  const running = useRef<Promise<ArchitectProposal> | null>(null);
  const hirePending = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [designTool, setDesignTool] = useState('');
  const [providerChoice, setProviderChoice] = useState<string>('');

  const [step, setStep] = useState<ArchitectStep>(1);
  const [businessDescription, setBusinessDescription] = useState('');
  const [teamSize, setTeamSize] = useState<number>(5);
  const [error, setError] = useState<string | null>(null);

  const [proposal, setProposal] = useState<ArchitectProposal | null>(null);
  const [roster, setRoster] = useState<EditableProposedMinion[]>([]);
  const [businessBrief, setBusinessBrief] = useState('');
  const [saveBriefToMemory, setSaveBriefToMemory] = useState(true);
  const [createTeamChannel, setCreateTeamChannel] = useState(true);
  const [hiring, setHiring] = useState(false);

  const readyDesignOptions = useMemo<
    Array<{
      value: string;
      label: string;
      providerId: CliProviderId;
      accountId: string | null;
    }>
  >(() => {
    if (accounts.length > 0) {
      return accounts
        .filter((a) => a.enabled && a.ready)
        .map((a) => ({
          value: a.profileKind === 'system' ? a.providerId : a.id,
          label: a.name,
          providerId: a.providerId,
          accountId: a.id,
        }));
    }
    return providers
      .filter((p) => p.ready)
      .map((p) => ({
        value: p.id,
        label: p.name,
        providerId: p.id,
        accountId: null,
      }));
  }, [accounts, providers]);

  const defaultOptionValue = useMemo(() => {
    const defAcct = defaultAccountId
      ? accounts.find((a) => a.id === defaultAccountId && a.enabled && a.ready)
      : undefined;
    if (defAcct && (!defaultProviderId || defAcct.providerId === defaultProviderId)) {
      return defAcct.profileKind === 'system' ? defAcct.providerId : defAcct.id;
    }
    return defaultProviderId ?? '';
  }, [accounts, defaultAccountId, defaultProviderId]);

  const selectedDesignOption = useMemo(() => {
    const candidates = [providerChoice, defaultOptionValue, readyDesignOptions[0]?.value];
    for (const val of candidates) {
      if (!val) continue;
      const found = readyDesignOptions.find((opt) => opt.value === val);
      if (found) return found;
    }
    return null;
  }, [defaultOptionValue, providerChoice, readyDesignOptions]);
  const selectedProvider = selectedDesignOption?.value ?? '';
  const existingPinnedCount = useMemo(
    () => existingMinions.filter((m) => m.pinnedAt !== null).length,
    [existingMinions],
  );
  const availablePinSlots = Math.max(0, MAX_PINNED_MINIONS - existingPinnedCount);

  useEffect(() => {
    if (!open) return;
    proposalSeqRef.current += 1;
    setStep(1);
    setBusinessDescription('');
    setTeamSize(5);
    setError(null);
    setProposal(null);
    setRoster([]);
    setBusinessBrief('');
    setSaveBriefToMemory(true);
    setCreateTeamChannel(useChannelsStore.getState().channels.length === 0);
    setProviderChoice('');
    return () => {
      proposalSeqRef.current += 1;
      if (running.current) stopProposal(running.current);
      running.current = null;
    };
  }, [open]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!open || !body) return;
    if (body.parentElement) body.parentElement.scrollTop = 0;
    if (step !== 1 || error) body.focus({ preventScroll: true });
    else if (body.closest('[role="dialog"]')?.contains(document.activeElement)) {
      body.querySelector('textarea')?.focus();
    }
  }, [open, step, error]);

  useEffect(() => {
    setRoster((items) => {
      let slots = availablePinSlots;
      return items.map((m) => m.pin && slots-- <= 0 ? { ...m, pin: false } : m);
    });
  }, [availablePinSlots]);

  const handleClose = () => {
    if (!hirePending.current) onClose();
  };

  const runProposal = async (useStarterBlueprint: boolean) => {
    if (running.current || step !== 1) return;
    const trimmed = businessDescription.trim();
    if (!trimmed) {
      setError('Tell the Architect a little about your business first.');
      return;
    }

    const requestSeq = ++proposalSeqRef.current;
    setError(null);
    setDesignTool(
      useStarterBlueprint ? 'Starter blueprint' : selectedDesignOption?.label ?? 'Architect',
    );
    setStep(2);

    try {
      await stopping;
      if (proposalSeqRef.current !== requestSeq) return;
      running.current = proposeArchitectTeam({
        businessDescription: trimmed,
        teamSize,
        providerId: useStarterBlueprint ? null : selectedDesignOption?.providerId ?? null,
        accountId: useStarterBlueprint ? null : selectedDesignOption?.accountId ?? null,
        detectedDefault: readyDesignOptions[0]?.providerId ?? null,
        useStarterBlueprint,
      });
      const result = await running.current;

      if (proposalSeqRef.current !== requestSeq) {
        return;
      }

      let pinBudget = Math.max(0, MAX_PINNED_MINIONS -
        useMinionsStore.getState().minions.filter((m) => m.pinnedAt !== null).length);
      const editable: EditableProposedMinion[] = result.minions.map((m) => {
        const shouldPin = m.recommendedPin && pinBudget > 0;
        if (shouldPin) pinBudget -= 1;
        return {
          ...m,
          instructions: plainText(m.instructions),
          included: true,
          pin: shouldPin,
          expanded: false,
          appearanceOpen: false,
        };
      });

      setProposal(result);
      setRoster(editable);
      setBusinessBrief(plainText(result.businessBrief));
      setStep(3);
    } catch {
      if (proposalSeqRef.current !== requestSeq) return;
      setError('We couldn’t design your team this time. Your description is saved here.');
      setStep(1);
    } finally {
      if (proposalSeqRef.current === requestSeq) running.current = null;
    }
  };

  const handleCancelGeneration = () => {
    proposalSeqRef.current += 1;
    if (running.current) stopProposal(running.current);
    running.current = null;
    setStep(1);
  };

  const updateRosterItem = (
    id: string,
    updater: (item: EditableProposedMinion) => EditableProposedMinion,
  ) => {
    setRoster((prev) => prev.map((item) => (item.id === id ? updater(item) : item)));
  };

  const selectedItems = useMemo(
    () => roster.filter((m) => m.included),
    [roster],
  );
  const selectedPins = selectedItems.filter((m) => m.pin).length;
  const slotsLeft = Math.max(0, availablePinSlots - selectedPins);
  const invalidName = (m: EditableProposedMinion) => {
    const value = m.name.trim().toLowerCase();
    return !value || Array.from(value).length > 40 || /[/\\]/.test(value) ||
      plainText(value) !== value ||
      existingMinions.some((x) => x.name.trim().toLowerCase() === value) ||
      selectedItems.some((x) => x.id !== m.id && x.name.trim().toLowerCase() === value);
  };
  const hasInvalidName = selectedItems.some(invalidName);
  const missingInstructions = selectedItems.some((m) => m.customRole && !m.customRole.instructions.trim());
  const newCustomRoleCount = useMemo(() => {
    const names = new Set<string>();
    for (const item of selectedItems) {
      if (!item.existingRoleId && item.customRole) {
        names.add(item.customRole.name.trim().toLowerCase());
      }
    }
    return names.size;
  }, [selectedItems]);

  const handleHireAll = async () => {
    if (selectedItems.length === 0 || hasInvalidName || missingInstructions || hirePending.current) return;
    hirePending.current = true;
    setHiring(true);
    setError(null);
    const hadExistingMinions = existingMinions.length > 0;
    let result: HireArchitectTeamResult;
    try {
      result = await hireArchitectTeam({
        businessBrief: businessBrief.trim(),
        saveBusinessBriefToMemory: saveBriefToMemory,
        createTeamChannel: createTeamChannel && selectedItems.length >= 2,
        minions: selectedItems.map((m) => ({
          name: m.name.trim(),
          characterId: m.characterId,
          paletteId: m.paletteId,
          existingRoleId: m.existingRoleId,
          customRole: m.customRole,
          instructions: m.instructions,
          pin: m.pin,
        })),
      });
    } catch {
      setError('We couldn’t save your team. Check the names and available space, then try again.');
      hirePending.current = false;
      setHiring(false);
      return;
    }

    // The hire is committed. Use its receipt directly so a failed reload
    // cannot invite a second submission of an already hired team.
    useRolesStore.setState((state) => ({ roles: [...state.roles, ...result.createdRoles] }));
    useMinionsStore.setState((state) => ({
      minions: [...result.hiredMinions, ...state.minions],
      selectedMinionId: result.leadMinionId,
    }));
    if (result.createdChannel) {
      useChannelsStore.setState((state) => ({
        channels: [result.createdChannel!, ...state.channels],
        selectedChannelId: null,
      }));
    } else {
      useChannelsStore.getState().selectChannel(null);
    }
    onTeamHired?.(result);
    onClose();
    const count = result.hiredMinions.length;
    showToast(
      hadExistingMinions
        ? `Added ${count} new ${count === 1 ? 'minion' : 'minions'} to your team`
        : `Your ${count}-minion team is ready!`,
      2800,
      true,
    );
  };

  const footer =
    step === 1 ? (
      <>
        <Button variant="ghost" size="sm" onClick={handleClose}>
          Cancel
        </Button>
        <div className="flex items-center gap-2">
          {readyDesignOptions.length > 0 ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void runProposal(true)}
                disabled={!businessDescription.trim()}
              >
                <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Starter blueprint</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void runProposal(false)}
                disabled={!businessDescription.trim()}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{error ? 'Retry' : 'Design my team'}</span>
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" size="sm" onClick={onOpenProviders}>
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Set up AI Providers</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void runProposal(true)}
                disabled={!businessDescription.trim()}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Build starter team</span>
              </Button>
            </>
          )}
        </div>
      </>
    ) : step === 2 ? (
      <>
        <span className="text-xs text-fg-muted">
          You’ll review every teammate before anyone is hired.
        </span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void handleCancelGeneration()}
        >
          Cancel
        </Button>
      </>
    ) : (
      <>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setError(null);
            setStep(1);
          }}
          disabled={hiring}
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back</span>
        </Button>
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-xs text-fg-muted">
            {hasInvalidName ? 'Give each teammate a unique name' :
              missingInstructions ? 'Add starting instructions for the new role' : `${selectedItems.length} selected`}
            {!hasInvalidName && !missingInstructions && newCustomRoleCount > 0
              ? ` · ${newCustomRoleCount} custom ${newCustomRoleCount === 1 ? 'role' : 'roles'}`
              : ''}
          </span>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleHireAll()}
            disabled={selectedItems.length === 0 || hasInvalidName || missingInstructions || hiring}
          >
            {hiring ? (
              <>
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
                <span>Hiring team…</span>
              </>
            ) : (
              <>
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  Hire {selectedItems.length}{' '}
                  {selectedItems.length === 1 ? 'minion' : 'minions'}
                </span>
              </>
            )}
          </Button>
        </div>
      </>
    );

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Team Architect"
      description={step === 1
        ? existingMinions.length ? 'Where could your current team use a hand?' : 'Tell us about your business and we’ll suggest who can help.'
        : step === 2 ? undefined : 'Choose who to hire. Select a portrait to change its look or edit a name directly.'}
      bodyClassName="!py-3"
      footer={footer}
      size="xl"
    >
      <div ref={bodyRef} tabIndex={-1} className="space-y-3 [@media(max-height:560px)]:space-y-2 outline-none [overflow-wrap:anywhere]">
        {/* Step indicator */}
        <ol className="flex items-center gap-2 text-xs" aria-label="Architect steps">
          {(
            [
              { num: 1, label: 'Your business' },
              { num: 2, label: 'Team design' },
              { num: 3, label: 'Review & hire' },
            ] as const
          ).map(({ num, label }, idx) => {
            const done = step > num;
            const current = step === num;
            return (
              <li key={num} aria-current={current ? 'step' : undefined} className="flex items-center gap-2">
                {idx > 0 ? <span className="h-px w-5 bg-border-subtle" aria-hidden="true" /> : null}
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium',
                    current
                      ? 'bg-accent text-accent-fg'
                      : done
                        ? 'border border-border-strong bg-subtle text-fg-primary'
                        : 'bg-subtle text-fg-muted',
                  )}
                >
                  {done ? (
                    <Check className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <span>{num}</span>
                  )}
                  <span>{label}</span>
                </span>
              </li>
            );
          })}
        </ol>

        {error ? (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-lg border border-danger-border bg-danger-subtle p-3 text-xs text-fg-primary"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-ink" />
              <p className="leading-relaxed">{error}</p>
            </div>
            {step === 1 && businessDescription.trim() ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void runProposal(true)}
                className="shrink-0"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Use blueprint</span>
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* STEP 1: Describe your business */}
        {step === 1 ? (
          <div className="space-y-4 [@media(max-height:560px)]:space-y-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={descId} className="text-xs font-semibold text-fg-primary">
                  What do you do, and what takes up most of your week?
                </label>
                <span className="text-2xs text-fg-muted">
                  {businessDescription.length}/2000
                </span>
              </div>
              <textarea
                id={descId}
                rows={3}
                maxLength={2000}
                value={businessDescription}
                onChange={(e) => {
                  setBusinessDescription(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="We run a three-person bakery. I’d love help with orders, supplier costs and weekly specials."
                className="w-full rounded-xl border border-border-subtle bg-canvas p-3.5 [@media(max-height:560px)]:p-2 [@media(max-height:560px)]:h-[74px] text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
              <div className="space-y-1.5">
                <p className="text-2xs font-medium text-fg-muted">
                  Start with an example and make it your own.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {INSPIRATION_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        setBusinessDescription(chip.prompt);
                        document.getElementById(descId)?.focus();
                        setError(null);
                      }}
                      aria-pressed={businessDescription === chip.prompt}
                      className={cn('rounded-full border px-2.5 py-1 text-xs font-medium transition-colors duration-fast',
                        businessDescription === chip.prompt
                          ? 'border-accent bg-accent text-accent-fg'
                          : 'border-border-subtle bg-surface text-fg-secondary hover:bg-hover')}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-fg-primary">
                  Team size
                </span>
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Team size">
                  {TEAM_SIZE_OPTIONS.map((opt) => {
                    const active = teamSize === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        tabIndex={active ? 0 : -1}
                        onClick={() => setTeamSize(opt.value)}
                        onKeyDown={(event) => {
                          const delta = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1
                            : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0;
                          if (!delta) return;
                          event.preventDefault();
                          const next = (TEAM_SIZE_OPTIONS.indexOf(opt) + delta + 3) % 3;
                          setTeamSize(TEAM_SIZE_OPTIONS[next]!.value);
                          event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
                        }}
                        className={cn(
                          'relative rounded-lg border px-2.5 py-2.5 text-left transition-colors duration-fast',
                          active
                            ? 'border-accent bg-accent-subtle text-fg-primary ring-1 ring-accent'
                            : 'border-border-subtle bg-surface text-fg-secondary hover:bg-hover',
                        )}
                      >
                        <div className="text-xs font-semibold text-fg-primary">{opt.label}</div>
                        <div className="mt-1 flex justify-between text-xs text-fg-secondary">
                          {opt.caption}
                          {active && <Check className="h-4 w-4 text-fg-primary" aria-hidden="true" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={providerSelectId}
                  className="block text-xs font-semibold text-fg-primary"
                >
                  Design with
                </label>
                {readyDesignOptions.length > 0 ? (
                  <>
                    <select
                      id={providerSelectId}
                      value={selectedProvider}
                      onChange={(e) => setProviderChoice(e.target.value)}
                      className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-fg-primary focus:border-accent focus:outline-none"
                    >
                      {readyDesignOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-2xs text-fg-muted">
                      Shares your description and team names. Chats stay private.
                    </p>
                  </>
                ) : (
                  <div className="rounded-lg border border-danger-border bg-danger-subtle p-2.5 text-xs text-fg-secondary">
                    <strong className="text-danger-ink">{providersLoaded ? 'No AI tool is connected yet.' : 'Checking for AI tools…'}</strong>
                    <p className="mt-1">Build a starter team offline now. Connect an AI tool when you’re ready to chat.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* STEP 2: Designing team */}
        {step === 2 ? (
          <div role="status" className="py-9 flex flex-col items-center text-center">
            <div className="relative mb-5">
              <Avatar
                characterId="cobalt"
                paletteId="amber"
                expression="idle"
                staticFace
                size="xl"
                name="Team Architect"
              />
              <span className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-surface bg-accent text-accent-fg shadow-xs">
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
              </span>
            </div>
            <h3 className="text-base font-semibold tracking-tight text-fg-primary">
              Designing your team of {teamSize}…
            </h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-fg-secondary">
              {designTool} is matching roles to your work and preparing instructions for each teammate.
            </p>
          </div>
        ) : null}

        {/* STEP 3: Review & customize roster */}
        {step === 3 && proposal ? (
          <fieldset disabled={hiring} className="min-w-0 space-y-2.5">
            {/* Summary banner */}
            <div className="rounded-lg border border-border-strong bg-surface-2 px-3 py-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Proposed team</span>
                </span>
                <span className="rounded-full bg-surface px-2 py-0.5 text-2xs font-medium text-fg-muted border border-border-subtle">
                  {proposal.providerName ?? (proposal.source === 'ai' ? 'AI Architect' : 'Starter blueprint')}
                </span>
              </div>
              <p className="mt-1 text-sm leading-snug text-fg-primary">
                {proposal.summary}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 px-1 text-xs text-fg-secondary">
              <strong className="text-fg-primary">Your roster</strong>
              <span className="flex items-center gap-1" role="status">
                <Pin aria-hidden="true" className="h-3.5 w-3.5" />
                {availablePinSlots === 0 ? 'All 3 pins are in use by your current team.'
                  : slotsLeft === 0 ? 'All 3 pins in use. Unpin someone to switch.'
                  : `${slotsLeft} of 3 ${slotsLeft === 1 ? 'pin is' : 'pins are'} available`}
              </span>
            </div>
            {/* Teammate cards */}
            <div className="space-y-2" role="list" aria-label="Proposed teammates">
              {roster.map((item) => {
                const isCustom = !item.existingRoleId && item.customRole !== null;
                const nameBad = item.included && invalidName(item);

                return (
                  <div
                    key={item.id}
                    role="listitem"
                    className={cn(
                      'rounded-lg border px-3 py-2 transition-colors duration-fast',
                      item.included
                        ? 'border-border-subtle bg-surface dark:border-border-strong'
                        : 'border-border-subtle bg-subtle',
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={item.included}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          updateRosterItem(item.id, (prev) => ({
                            ...prev,
                            included: checked,
                            pin: checked ? prev.pin : false,
                          }));
                        }}
                        aria-label={`Include ${item.name}`}
                        className="mt-4 h-4 w-4 shrink-0 rounded border-border-subtle accent-accent cursor-pointer"
                      />

                      <button
                        type="button"
                        disabled={!item.included}
                        onClick={() => updateRosterItem(item.id, (prev) => ({ ...prev, appearanceOpen: !prev.appearanceOpen }))}
                        title="Choose a character and color"
                        aria-expanded={item.appearanceOpen && item.included}
                        aria-label={`Change ${item.name} character and color`}
                        className="relative shrink-0 rounded-lg"
                      >
                        <Avatar
                          characterId={item.characterId}
                          paletteId={item.paletteId}
                          expression="idle"
                          staticFace
                          size="lg"
                          name={item.name}
                        />
                        <Pencil aria-hidden="true" className="absolute bottom-0 right-0 h-4 w-4 rounded-full border border-border-subtle bg-surface p-0.5 text-fg-secondary" />
                      </button>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                            <input
                              type="text"
                              value={item.name}
                              maxLength={40}
                              disabled={!item.included}
                              onChange={(e) =>
                                updateRosterItem(item.id, (prev) => ({
                                  ...prev,
                                  name: e.target.value,
                                }))
                              }
                              aria-invalid={nameBad}
                              aria-label={`Name for ${item.roleName}`}
                              className={cn(
                                'h-7 w-32 max-w-full rounded-sm border bg-canvas px-2 text-sm font-semibold text-fg-primary focus:border-accent focus:outline-none',
                                nameBad ? 'border-danger' : 'border-border-subtle',
                              )}
                            />
                            <RoleBadge className="max-w-full" label={item.roleName} tone={item.roleTone} />
                            {isCustom ? (
                              <span className="rounded-full border border-border-strong bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-primary">
                                New custom role
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={!item.included || (!item.pin && slotsLeft === 0)}
                              onClick={() => updateRosterItem(item.id, (prev) => ({ ...prev, pin: !prev.pin }))}
                              aria-pressed={item.pin}
                              aria-label={item.pin ? `Unpin ${item.name}` : `Pin ${item.name}`}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs font-medium transition-colors duration-fast disabled:opacity-60',
                                item.pin
                                  ? 'border-accent bg-accent text-accent-fg'
                                  : 'border-border-subtle bg-canvas text-fg-muted hover:text-fg-primary',
                              )}
                            >
                              <Pin className="h-3 w-3" aria-hidden="true" />
                              <span>{item.pin ? 'Pinned' : 'Pin'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={!item.included}
                              onClick={() =>
                                updateRosterItem(item.id, (prev) => ({
                                  ...prev,
                                  expanded: !prev.expanded,
                                }))
                              }
                              aria-label={`Edit ${item.name} instructions`}
                              aria-expanded={item.included && item.expanded}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-2xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary disabled:opacity-60"
                            >
                              {item.expanded && item.included ? (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>Instructions</span>
                            </button>
                          </div>
                        </div>
                        <p className="text-xs text-fg-secondary leading-snug">{item.rationale}</p>
                        {nameBad && <p role="alert" className="text-xs text-danger">Enter a unique name without slashes.</p>}
                        {item.appearanceOpen && item.included && (
                          <div className="space-y-2 rounded-md bg-sidebar p-3">
                            <div role="group" aria-label="Character" className="flex flex-wrap items-center gap-2">
                              {MINION_CHARACTERS.map((character) => (
                                <button key={character.id} type="button" aria-label={character.name}
                                  aria-pressed={item.characterId === character.id}
                                  className={cn('flex rounded-md', item.characterId === character.id && 'ring-2 ring-accent')}
                                  onClick={() => updateRosterItem(item.id, (prev) => ({ ...prev, characterId: character.id }))}>
                                  <Avatar characterId={character.id} paletteId={item.paletteId} expression="idle" staticFace size="sm" />
                                </button>
                              ))}
                            </div>
                            <div role="group" aria-label="Color" className="flex flex-wrap items-center gap-2">
                              {MINION_PALETTE_IDS.map((id) => (
                                <button type="button" key={id} aria-label={MINION_PALETTES[id].label}
                                  title={MINION_PALETTES[id].label} aria-pressed={item.paletteId === id}
                                  className={cn('h-6 w-6 rounded-full border-2 border-surface',
                                    item.paletteId === id && 'ring-2 ring-accent')}
                                  style={{ backgroundColor: MINION_PALETTES[id].body }}
                                  onClick={() => updateRosterItem(item.id, (prev) => ({ ...prev, paletteId: id }))} />
                              ))}
                              <span className="text-xs">{MINION_PALETTES[item.paletteId].label}</span>
                            </div>
                          </div>
                        )}
                        {item.expanded && item.included ? (
                          <div className="space-y-1 pt-2">
                            <span className="text-xs font-semibold text-fg-primary">How {item.name} should help</span>
                            {item.customRole && (
                              <p className="text-xs text-fg-secondary">
                                {item.rolePurpose}
                              </p>
                            )}
                            <textarea
                              rows={6}
                              maxLength={8000}
                              value={item.instructions}
                              onChange={(e) =>
                                updateRosterItem(item.id, (prev) => ({
                                  ...prev,
                                  instructions: e.target.value,
                                }))
                              }
                              aria-label={`Instructions for ${item.name}`}
                              className="w-full rounded-lg border border-border-subtle bg-canvas p-2.5 text-sm leading-relaxed text-fg-primary focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none"
                            />
                            {item.customRole && (
                              <label className="block space-y-1 text-xs">
                                <span className="font-semibold text-fg-primary">Starting instructions for future hires in this role</span>
                                <textarea
                                  rows={4}
                                  maxLength={8000}
                                  value={item.customRole.instructions}
                                  onChange={(event) => {
                                    const instructions = event.target.value;
                                    setRoster((items) => items.map((m) =>
                                      m.customRole && m.customRole.name === item.customRole?.name
                                        ? { ...m, customRole: { ...m.customRole, instructions } }
                                        : m,
                                    ));
                                  }}
                                  className="w-full rounded-lg border border-border-subtle bg-canvas p-2.5 text-sm leading-relaxed text-fg-primary focus:border-accent"
                                />
                                {!item.customRole.instructions.trim() && <span role="alert" className="text-danger">Add starting instructions for this role.</span>}
                              </label>
                            )}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Shared business brief -> seeded into each minion's memory */}
            <div className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label
                  htmlFor={briefId}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-primary"
                >
                  <Brain className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  <span>Shared business overview</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-fg-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveBriefToMemory}
                    onChange={(e) => setSaveBriefToMemory(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-accent"
                  />
                  <span>Save to each minion&apos;s memory</span>
                </label>
              </div>
              <p className="text-xs text-fg-secondary">
                {saveBriefToMemory ? 'Each new teammate will remember these details from your first chat.' : 'Your new teammates will start with empty notes.'}
              </p>
              {saveBriefToMemory ? (
                <textarea
                  id={briefId}
                  rows={5}
                  maxLength={4000}
                  value={businessBrief}
                  onChange={(e) => setBusinessBrief(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-canvas p-2.5 text-sm leading-relaxed text-fg-primary focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none"
                />
              ) : null}
            </div>

            {selectedItems.length >= 2 ? (
              <div className="rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap">
                <div className="text-xs">
                  <span className="font-semibold text-fg-primary">Team HQ group channel</span>
                  <p className="text-2xs text-fg-muted">
                    {existingChannels.length === 0
                      ? 'Starts a shared channel where your new team can collaborate with @mentions.'
                      : 'Creates an additional Team HQ channel for these new teammates.'}
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs text-fg-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createTeamChannel}
                    onChange={(e) => setCreateTeamChannel(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-accent"
                  />
                  <span>Create channel</span>
                </label>
              </div>
            ) : null}
          </fieldset>
        ) : null}
      </div>
    </Modal>
  );
}
