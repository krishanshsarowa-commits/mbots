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
  Pin,
  RotateCcw,
  Sparkles,
  Users,
  Wand2,
} from 'lucide-react';
import {
  cancelArchitectProposal,
  formatApiError,
  hireArchitectTeam,
  MAX_PINNED_MINIONS,
  proposeArchitectTeam,
  type ArchitectProposal,
  type CliProviderId,
  type HireArchitectTeamResult,
  type ProposedMinion,
} from '../lib/api';
import { plainText } from '../lib/ownerText';
import { MINION_PALETTE_IDS, type MinionPaletteId } from '../minions';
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
}

const TEAM_SIZE_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
  caption: string;
}> = [
  { value: 3, label: 'Starter crew', caption: '3 minions' },
  { value: 5, label: 'Core team', caption: '5 minions' },
  { value: 7, label: 'Full leadership', caption: '7 minions' },
];

const INSPIRATION_CHIPS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: 'Software / SaaS',
    prompt:
      'We are a small software business building a B2B web app. I spend too much time juggling customer feedback, sales outreach, marketing launches, and monthly finances.',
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
    label: 'Local service business',
    prompt:
      'We run a local service business serving neighborhood customers. I need help responding quickly to inquiries, organizing weekly schedules, requesting reviews, and tracking expenses.',
  },
  {
    label: 'Solo creator',
    prompt:
      'I run a solo newsletter and video business. I want help planning weekly content, repurposing posts, managing sponsor outreach, and keeping my finances organized.',
  },
  {
    label: 'Operations & back office',
    prompt:
      'We are a growing small business with busy weekly operations. I want a reliable crew to tighten SOPs, keep vendor renewals tidy, track cash flow, and prepare weekly summaries.',
  },
];

export function TeamArchitectModal({
  open,
  onClose,
  onOpenProviders,
  onTeamHired,
}: TeamArchitectModalProps) {
  const existingMinions = useMinionsStore((state) => state.minions);
  const loadMinions = useMinionsStore((state) => state.loadMinions);
  const selectMinion = useMinionsStore((state) => state.selectMinion);
  const loadRoles = useRolesStore((state) => state.loadRoles);
  const providers = useProvidersStore((state) => state.providers);
  const defaultProviderId = useProvidersStore((state) => state.defaultProviderId);
  const showToast = useToastStore((state) => state.showToast);

  const descId = useId();
  const providerSelectId = useId();
  const briefId = useId();
  const proposalSeqRef = useRef(0);

  const [step, setStep] = useState<ArchitectStep>(1);
  const [businessDescription, setBusinessDescription] = useState('');
  const [teamSize, setTeamSize] = useState<number>(5);
  const [selectedProvider, setSelectedProvider] = useState<CliProviderId | ''>('');
  const [error, setError] = useState<string | null>(null);

  const [proposal, setProposal] = useState<ArchitectProposal | null>(null);
  const [roster, setRoster] = useState<EditableProposedMinion[]>([]);
  const [businessBrief, setBusinessBrief] = useState('');
  const [saveBriefToMemory, setSaveBriefToMemory] = useState(true);
  const [hiring, setHiring] = useState(false);

  const readyProviders = useMemo(
    () => providers.filter((p) => p.ready),
    [providers],
  );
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
    setHiring(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setSelectedProvider((current) => {
      if (current && readyProviders.some((p) => p.id === current)) {
        return current;
      }
      if (defaultProviderId && readyProviders.some((p) => p.id === defaultProviderId)) {
        return defaultProviderId;
      }
      return readyProviders[0]?.id ?? '';
    });
  }, [open, defaultProviderId, readyProviders]);

  const handleClose = () => {
    if (hiring) return;
    if (step === 2) {
      proposalSeqRef.current += 1;
      void cancelArchitectProposal();
    }
    onClose();
  };

  const runProposal = async (useStarterBlueprint: boolean) => {
    const trimmed = businessDescription.trim();
    if (!trimmed) {
      setError('Tell the Architect a little about your business first.');
      return;
    }

    const requestSeq = ++proposalSeqRef.current;
    setError(null);
    setStep(2);

    try {
      const result = await proposeArchitectTeam({
        businessDescription: trimmed,
        teamSize,
        providerId: useStarterBlueprint ? null : selectedProvider || null,
        detectedDefault: readyProviders[0]?.id ?? null,
        useStarterBlueprint,
      });

      if (proposalSeqRef.current !== requestSeq) {
        return;
      }

      let pinBudget = availablePinSlots;
      const editable: EditableProposedMinion[] = result.minions.map((m) => {
        const shouldPin = m.recommendedPin && pinBudget > 0;
        if (shouldPin) pinBudget -= 1;
        return {
          ...m,
          instructions: plainText(m.instructions),
          included: true,
          pin: shouldPin,
          expanded: false,
        };
      });

      setProposal(result);
      setRoster(editable);
      setBusinessBrief(plainText(result.businessBrief));
      setStep(3);
    } catch (err) {
      if (proposalSeqRef.current !== requestSeq) {
        return;
      }
      const msg = formatApiError(err);
      setError(msg);
      setStep(1);
    }
  };

  const handleCancelGeneration = async () => {
    proposalSeqRef.current += 1;
    await cancelArchitectProposal();
    setStep(1);
  };

  const updateRosterItem = (
    id: string,
    updater: (item: EditableProposedMinion) => EditableProposedMinion,
  ) => {
    setRoster((prev) => prev.map((item) => (item.id === id ? updater(item) : item)));
  };

  const handleTogglePin = (id: string) => {
    setRoster((prev) => {
      const target = prev.find((m) => m.id === id);
      if (!target || !target.included) return prev;
      if (target.pin) {
        return prev.map((m) => (m.id === id ? { ...m, pin: false } : m));
      }
      const selectedPins = prev.filter((m) => m.included && m.pin).length;
      if (selectedPins >= availablePinSlots) {
        showToast(
          availablePinSlots === 0
            ? 'You already have 3 pinned minions. Unpin one first to pin another.'
            : `You can pin up to ${availablePinSlots} new ${availablePinSlots === 1 ? 'minion' : 'minions'}.`,
        );
        return prev;
      }
      return prev.map((m) => (m.id === id ? { ...m, pin: true } : m));
    });
  };

  const cyclePalette = (id: string) => {
    updateRosterItem(id, (item) => {
      const idx = MINION_PALETTE_IDS.indexOf(item.paletteId);
      const nextPalette: MinionPaletteId =
        MINION_PALETTE_IDS[(idx + 1) % MINION_PALETTE_IDS.length] ?? 'indigo';
      return { ...item, paletteId: nextPalette };
    });
  };

  const selectedItems = useMemo(
    () => roster.filter((m) => m.included),
    [roster],
  );
  const hasInvalidName = selectedItems.some(
    (m) => m.name.trim().length === 0 || m.name.trim().length > 40,
  );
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
    if (selectedItems.length === 0 || hasInvalidName || hiring) return;
    setHiring(true);
    setError(null);
    const hadExistingMinions = existingMinions.length > 0;

    try {
      const result = await hireArchitectTeam({
        businessBrief: businessBrief.trim(),
        saveBusinessBriefToMemory: saveBriefToMemory,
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

      await Promise.all([loadRoles(), loadMinions()]);
      selectMinion(result.leadMinionId);
      onTeamHired?.(result);
      onClose();

      const count = result.hiredMinions.length;
      showToast(
        hadExistingMinions
          ? `Added ${count} new ${count === 1 ? 'minion' : 'minions'} to your team`
          : `Your ${count}-minion team is ready!`,
      );
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setHiring(false);
    }
  };

  const footer =
    step === 1 ? (
      <>
        <Button variant="ghost" size="sm" onClick={handleClose}>
          Cancel
        </Button>
        <div className="flex items-center gap-2">
          {readyProviders.length > 0 ? (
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
                <span>Design my team</span>
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" size="sm" onClick={onOpenProviders}>
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AI Providers</span>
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
          No workspace files are touched until you approve.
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
            {selectedItems.length} selected
            {newCustomRoleCount > 0
              ? ` · ${newCustomRoleCount} custom ${newCustomRoleCount === 1 ? 'role' : 'roles'}`
              : ''}
          </span>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleHireAll()}
            disabled={selectedItems.length === 0 || hasInvalidName || hiring}
          >
            {hiring ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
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
      description={
        existingMinions.length > 0
          ? 'Describe what you need next and the Architect will propose complementary teammates.'
          : 'Describe your business once and assemble a tailored team of minions in about a minute.'
      }
      footer={footer}
      size="xl"
    >
      <div className="space-y-4">
        {/* Step indicator */}
        <ol className="flex items-center gap-2 text-xs" aria-label="Architect steps">
          {(
            [
              { num: 1, label: 'Describe business' },
              { num: 2, label: 'Designing team' },
              { num: 3, label: 'Review & hire' },
            ] as const
          ).map(({ num, label }, idx) => {
            const done = step > num;
            const current = step === num;
            return (
              <li key={num} className="flex items-center gap-2">
                {idx > 0 ? <span className="h-px w-5 bg-border-subtle" aria-hidden="true" /> : null}
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium',
                    current
                      ? 'bg-accent text-white'
                      : done
                        ? 'bg-accent-subtle text-accent'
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
            className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-fg-primary"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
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
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={descId} className="text-xs font-semibold text-fg-primary">
                  What does your business do?
                </label>
                <span className="text-2xs text-fg-muted">
                  {businessDescription.length}/2000
                </span>
              </div>
              <textarea
                id={descId}
                rows={4}
                maxLength={2000}
                value={businessDescription}
                onChange={(e) => {
                  setBusinessDescription(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Tell the Architect about your business, team size, customers, and the weekly tasks you want to delegate…"
                className="w-full rounded-xl border border-border-subtle bg-canvas p-3.5 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
              <div className="space-y-1.5">
                <p className="text-2xs font-medium text-fg-muted">
                  Or pick a starting point and customize it:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {INSPIRATION_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        setBusinessDescription(chip.prompt);
                        setError(null);
                      }}
                      className="rounded-full border border-border-subtle bg-surface px-3 py-1 text-xs font-medium text-fg-secondary hover:border-accent/40 hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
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
                        onClick={() => setTeamSize(opt.value)}
                        className={cn(
                          'rounded-xl border px-2.5 py-2 text-left transition-colors duration-fast',
                          active
                            ? 'border-accent bg-accent-subtle/60 text-fg-primary'
                            : 'border-border-subtle bg-surface text-fg-secondary hover:bg-hover',
                        )}
                      >
                        <div className="text-xs font-semibold text-fg-primary">{opt.label}</div>
                        <div className="text-2xs text-fg-muted">{opt.caption}</div>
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
                  Architect engine
                </label>
                {readyProviders.length > 0 ? (
                  <>
                    <select
                      id={providerSelectId}
                      value={selectedProvider}
                      onChange={(e) =>
                        setSelectedProvider(e.target.value as CliProviderId)
                      }
                      className="w-full h-10 rounded-xl border border-border-subtle bg-canvas px-3 text-sm text-fg-primary focus:border-accent focus:outline-none"
                    >
                      {readyProviders.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (AI-designed custom team)
                        </option>
                      ))}
                    </select>
                    <p className="text-2xs text-fg-muted">
                      Designs custom roles and instructions tailored to your description.
                    </p>
                  </>
                ) : (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-fg-secondary">
                    No AI tool is connected yet. You can still build an instant starter team now
                    and connect an AI tool later to start chatting.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* STEP 2: Designing team */}
        {step === 2 ? (
          <div className="py-12 flex flex-col items-center text-center">
            <div className="relative mb-5">
              <Avatar
                characterId="cobalt"
                paletteId="indigo"
                size="xl"
                name="Team Architect"
                className="shadow-sm"
              />
              <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-surface bg-accent text-white shadow-xs">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              </span>
            </div>
            <h3 className="text-base font-semibold tracking-tight text-fg-primary">
              The Architect is designing your team…
            </h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-fg-secondary">
              Selecting roles, drafting custom specialists for your business, and preparing plain-English instructions.
            </p>
          </div>
        ) : null}

        {/* STEP 3: Review & customize roster */}
        {step === 3 && proposal ? (
          <div className="space-y-4">
            {/* Summary banner */}
            <div className="rounded-xl border border-accent/25 bg-accent-subtle/40 p-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Proposed team</span>
                </span>
                <span className="rounded-full bg-surface px-2 py-0.5 text-2xs font-medium text-fg-muted border border-border-subtle">
                  {proposal.providerName ?? (proposal.source === 'ai' ? 'AI Architect' : 'Starter blueprint')}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-fg-primary">
                {proposal.summary}
              </p>
            </div>

            {/* Teammate cards */}
            <div className="space-y-2.5" role="list" aria-label="Proposed teammates">
              {roster.map((item) => {
                const isCustom = !item.existingRoleId && item.customRole !== null;
                const nameBad =
                  item.included &&
                  (item.name.trim().length === 0 || item.name.trim().length > 40);

                return (
                  <div
                    key={item.id}
                    role="listitem"
                    className={cn(
                      'rounded-xl border p-3.5 transition-colors duration-fast',
                      item.included
                        ? 'border-border-subtle bg-surface'
                        : 'border-border-subtle/60 bg-subtle/40 opacity-65',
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
                        className="mt-2 h-4 w-4 rounded border-border-subtle accent-accent cursor-pointer"
                      />

                      <button
                        type="button"
                        onClick={() => cyclePalette(item.id)}
                        title="Click to switch avatar color"
                        aria-label={`Change ${item.name} color`}
                        className="shrink-0 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent"
                      >
                        <Avatar
                          characterId={item.characterId}
                          paletteId={item.paletteId}
                          size="lg"
                          name={item.name}
                        />
                      </button>

                      <div className="min-w-0 flex-1 space-y-1.5">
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
                              aria-label={`Name for ${item.roleName}`}
                              className={cn(
                                'h-7 w-36 sm:w-44 rounded-md border bg-canvas px-2 text-sm font-semibold text-fg-primary focus:border-accent focus:outline-none',
                                nameBad ? 'border-rose-500' : 'border-border-subtle',
                              )}
                            />
                            <RoleBadge label={item.roleName} tone={item.roleTone} />
                            {isCustom ? (
                              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-2xs font-medium text-accent">
                                New custom role
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={!item.included}
                              onClick={() => handleTogglePin(item.id)}
                              aria-pressed={item.pin}
                              aria-label={item.pin ? `Unpin ${item.name}` : `Pin ${item.name}`}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-2xs font-medium transition-colors duration-fast disabled:opacity-40',
                                item.pin
                                  ? 'border-accent/40 bg-accent-subtle text-accent'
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
                              aria-expanded={item.expanded}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-2xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary disabled:opacity-40"
                            >
                              {item.expanded ? (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>Instructions</span>
                            </button>
                          </div>
                        </div>

                        <p className="text-xs text-fg-secondary leading-relaxed">
                          {item.rationale}
                        </p>

                        {item.expanded ? (
                          <div className="pt-2">
                            <textarea
                              rows={5}
                              value={item.instructions}
                              onChange={(e) =>
                                updateRosterItem(item.id, (prev) => ({
                                  ...prev,
                                  instructions: e.target.value,
                                }))
                              }
                              aria-label={`Instructions for ${item.name}`}
                              className="w-full rounded-lg border border-border-subtle bg-canvas p-2.5 text-xs leading-relaxed text-fg-primary focus:border-accent focus:outline-none"
                            />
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
              {saveBriefToMemory ? (
                <textarea
                  id={briefId}
                  rows={3}
                  maxLength={4000}
                  value={businessBrief}
                  onChange={(e) => setBusinessBrief(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-canvas p-2.5 text-xs leading-relaxed text-fg-primary focus:border-accent focus:outline-none"
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
