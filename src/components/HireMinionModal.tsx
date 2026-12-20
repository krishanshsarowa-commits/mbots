import { useChannelsStore } from '../stores/channelsStore';
import { applyPlainEdits, plainText } from '../lib/ownerText';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, Plus } from 'lucide-react';
import { formatApiError, type BotChoice } from '../lib/api';
import {
  getMinionCharacter,
  type MinionCharacterId,
  type MinionPaletteId,
} from '../minions';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import {
  Avatar,
  Button,
  Input,
  Modal,
  ROLE_TONE_OPTIONS,
  RoleBadge,
  type RoleTone,
  cn,
} from '../ui';
import { MinionLookPicker } from './MinionLookPicker';
import { ModelPickerTrigger } from './ModelPickerTrigger';

export interface HireMinionModalProps {
  open: boolean;
  onClose: () => void;
  onOpenProviders?: (accountId: string | null) => void;
}

type HireStep = 1 | 2 | 3;

const STEPS: ReadonlyArray<{ num: HireStep; label: string }> = [
  { num: 1, label: 'Pick a role' },
  { num: 2, label: 'Look & name' },
  { num: 3, label: 'Review' },
];

const DEFAULT_CHARACTER = getMinionCharacter('bramble');

export function HireMinionModal({ open, onClose, onOpenProviders }: HireMinionModalProps) {
  const roles = useRolesStore((state) => state.roles);
  const createRole = useRolesStore((state) => state.createRole);
  const hireMinion = useMinionsStore((state) => state.hireMinion);
  const showToast = useToastStore((state) => state.showToast);

  const customNameId = useId();
  const customPurposeId = useId();
  const customInstructionsId = useId();
  const reviewInstructionsId = useId();

  const [step, setStep] = useState<HireStep>(1);
  const [selectedRoleId, setSelectedRoleId] = useState<string>('ceo');
  const [customRoleMode, setCustomRoleMode] = useState(false);

  // Custom role inline fields
  const [customRoleName, setCustomRoleName] = useState('');
  const [customRolePurpose, setCustomRolePurpose] = useState('');
  const [customRoleInstructions, setCustomRoleInstructions] = useState('');
  const [customRoleTone, setCustomRoleTone] = useState<RoleTone>('violet');
  const [customRoleError, setCustomRoleError] = useState<string | null>(null);

  // Step 2: look & name
  const [characterId, setCharacterId] = useState<MinionCharacterId>(DEFAULT_CHARACTER.id);
  const [paletteId, setPaletteId] = useState<MinionPaletteId>(
    DEFAULT_CHARACTER.defaultPalette,
  );
  const [name, setName] = useState(DEFAULT_CHARACTER.name);
  const [nameCustomized, setNameCustomized] = useState(false);
  const [paletteCustomized, setPaletteCustomized] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  // Step 3: instructions & primary AI choice draft (preserved across Back / validation / Manage AI accounts)
  const [instructions, setInstructions] = useState('');
  const [choice, setChoice] = useState<BotChoice>({
    selectionMode: 'fixed',
    accountId: null,
    modelId: null,
    reasoningEffort: null,
  });
  const [submitting, setSubmitting] = useState(false);

  // Reset modal state only when opening
  useEffect(() => {
    if (!open) return;
    const currentRoles = useRolesStore.getState().roles;
    const firstRole = currentRoles[0];
    setStep(1);
    setSelectedRoleId(firstRole?.id ?? 'ceo');
    setCustomRoleMode(false);
    setCustomRoleName('');
    setCustomRolePurpose('');
    setCustomRoleInstructions('');
    setCustomRoleTone('violet');
    setCustomRoleError(null);

    setCharacterId(DEFAULT_CHARACTER.id);
    setPaletteId(DEFAULT_CHARACTER.defaultPalette);
    setName(DEFAULT_CHARACTER.name);
    setNameCustomized(false);
    setPaletteCustomized(false);
    setNameError(null);
    setInstructions(plainText(firstRole?.instructions ?? ''));
    setChoice({ selectionMode: 'fixed', accountId: null, modelId: null, reasoningEffort: null });
    setSubmitting(false);
  }, [open]);

  const selectedRole = roles.find((r) => r.id === selectedRoleId) ?? roles[0] ?? null;

  const handleCharacterChange = (nextCharId: MinionCharacterId) => {
    setCharacterId(nextCharId);
    const char = getMinionCharacter(nextCharId);
    if (!nameCustomized) {
      setName(char.name);
      setNameError(null);
    }
    if (!paletteCustomized) {
      setPaletteId(char.defaultPalette);
    }
  };

  const handlePaletteChange = (nextPaletteId: MinionPaletteId) => {
    setPaletteId(nextPaletteId);
    setPaletteCustomized(true);
  };

  const handleNameChange = (value: string) => {
    setName(value);
    setNameCustomized(true);
    if (nameError) {
      const trimmed = value.trim();
      if (trimmed.length > 0 && trimmed.length <= 40) {
        setNameError(null);
      }
    }
  };

  const handleNextFromStep1 = async () => {
    if (customRoleMode) {
      const trimmedName = customRoleName.trim();
      const trimmedPurpose = customRolePurpose.trim();
      const trimmedInstructions = customRoleInstructions.trim();
      if (!trimmedName) {
        setCustomRoleError('Please give your custom role a name.');
        return;
      }
      if (!trimmedPurpose) {
        setCustomRoleError('Please add a short one-line purpose for this role.');
        return;
      }
      if (!trimmedInstructions) {
        setCustomRoleError('Please write starting instructions for this role.');
        return;
      }

      setSubmitting(true);
      setCustomRoleError(null);
      try {
        const created = await createRole({
          name: trimmedName,
          purpose: trimmedPurpose,
          instructions: trimmedInstructions,
          tone: customRoleTone,
        });
        setSelectedRoleId(created.id);
        setInstructions(plainText(created.instructions));
        setCustomRoleMode(false);
        setStep(2);
      } catch (err) {
        setCustomRoleError(formatApiError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!selectedRole) return;
    setInstructions(plainText(selectedRole.instructions));
    setStep(2);
  };

  const handleNextFromStep2 = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Please enter a name for this minion.');
      return;
    }
    if (trimmed.length > 40) {
      setNameError('Name must be 40 characters or fewer.');
      return;
    }
    setNameError(null);
    setStep(3);
  };

  const handleHire = async () => {
    if (!selectedRole || submitting) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setStep(2);
      setNameError('Please enter a name for this minion.');
      return;
    }

    setSubmitting(true);
    try {
      const hired = await hireMinion({
        name: trimmedName,
        roleId: selectedRole.id,
        characterId,
        paletteId,
        instructions: instructions.trim()
          ? applyPlainEdits(selectedRole.instructions, instructions.trim())
          : selectedRole.instructions,
        choice,
      });
      useChannelsStore.getState().selectChannel(null);
      onClose();
      showToast(`${hired.name} joined your team`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBodyKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter') return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const target = event.target as HTMLElement | null;
    if (!target || !event.currentTarget.contains(target)) return;
    // Let Enter work naturally inside textareas and on buttons
    if (target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return;

    event.preventDefault();
    if (step === 1) {
      void handleNextFromStep1();
    } else if (step === 2) {
      handleNextFromStep2();
    } else {
      void handleHire();
    }
  };

  const stepIndicator = (
    <ol aria-label="Hiring steps" className="flex flex-wrap items-center gap-2">
      {STEPS.map((item, idx) => {
        const done = step > item.num;
        const current = step === item.num;
        return (
          <li key={item.num} className="flex items-center gap-2">
            <span
              aria-current={current ? 'step' : undefined}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
                current
                  ? 'bg-accent text-accent-fg'
                  : done
                    ? 'bg-accent-subtle text-accent'
                    : 'bg-subtle text-fg-muted',
              )}
            >
              {done ? (
                <Check className="h-3 w-3" aria-hidden="true" />
              ) : (
                <span>{item.num}</span>
              )}
              <span>{item.label}</span>
            </span>
            {idx < STEPS.length - 1 ? (
              <span aria-hidden="true" className="h-px w-4 bg-border-strong" />
            ) : null}
          </li>
        );
      })}
    </ol>
  );

  const trimmedDisplayName = name.trim() || getMinionCharacter(characterId).name;

  const footer = (
    <>
      <div>
        {step > 1 ? (
          <Button
            variant="ghost"
            onClick={() => setStep((prev) => (prev === 3 ? 2 : 1))}
            disabled={submitting}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back</span>
          </Button>
        ) : (
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
        )}
      </div>

      <div className="flex items-center gap-2">
        {step === 1 ? (
          <Button
            variant="primary"
            onClick={() => void handleNextFromStep1()}
            disabled={submitting}
          >
            <span>{customRoleMode ? 'Save role & continue' : 'Next'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}

        {step === 2 ? (
          <Button variant="primary" onClick={handleNextFromStep2}>
            <span>Next</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}

        {step === 3 ? (
          <Button
            variant="action"
            onClick={() => void handleHire()}
            disabled={submitting}
            aria-label={submitting ? 'Creating agent…' : `Create agent (Hire ${trimmedDisplayName})`}
          >
            <span>{submitting ? 'Creating…' : 'Create agent'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Hire a minion"
      description="Choose a business role, pick a look, and tailor how they work with you."
      headerExtra={stepIndicator}
      footer={footer}
      size="lg"
    >
      <div onKeyDown={handleBodyKeyDown}>
        {step === 1 ? (
          <div className="space-y-4">
            <div
              role="radiogroup"
              aria-label="Choose a business role"
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
            >
              {roles.map((role) => {
                const active = !customRoleMode && selectedRoleId === role.id;
                return (
                  <button
                    key={role.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setCustomRoleMode(false);
                      setSelectedRoleId(role.id);
                      setCustomRoleError(null);
                    }}
                    className={cn(
                      'flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left',
                      'transition-colors duration-fast ease-out',
                      active
                        ? 'border-accent bg-active shadow-xs'
                        : 'border-border-subtle bg-surface hover:bg-hover',
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-fg-primary">
                        {role.name}
                      </span>
                      {active ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
                    </div>
                    <p className="text-xs text-fg-muted line-clamp-2">{role.purpose}</p>
                  </button>
                );
              })}

              {/* Custom role card */}
              <button
                type="button"
                role="radio"
                aria-checked={customRoleMode}
                onClick={() => {
                  setCustomRoleMode(true);
                  setCustomRoleError(null);
                }}
                className={cn(
                  'flex flex-col items-start justify-center gap-1.5 rounded-lg border border-dashed p-3 text-left',
                  'transition-colors duration-fast ease-out',
                  customRoleMode
                    ? 'border-accent bg-active shadow-xs'
                    : 'border-border-strong bg-sidebar/50 hover:bg-hover',
                )}
              >
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-fg-primary">
                  <Plus className="h-4 w-4 text-accent" aria-hidden="true" />
                  <span>Custom role</span>
                </span>
                <p className="text-xs text-fg-muted">
                  Define a new role tailored to your business.
                </p>
              </button>
            </div>

            {customRoleMode ? (
              <div className="rounded-xl border border-border-subtle bg-sidebar/60 p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-muted">
                  New custom role
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor={customNameId}
                      className="block text-xs font-medium text-fg-primary"
                    >
                      Role name
                    </label>
                    <Input
                      id={customNameId}
                      value={customRoleName}
                      onChange={(e) => setCustomRoleName(e.target.value)}
                      maxLength={40}
                      placeholder="e.g. Bookkeeper"
                    />
                  </div>
                  <div className="space-y-1">
                    <span className="block text-xs font-medium text-fg-primary">
                      Badge color
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {ROLE_TONE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          aria-label={`Badge color ${opt.label}`}
                          aria-pressed={customRoleTone === opt.id}
                          onClick={() => setCustomRoleTone(opt.id)}
                          className={cn(
                            'h-6 w-6 rounded-full flex items-center justify-center border transition-transform duration-fast',
                            customRoleTone === opt.id
                              ? 'border-fg-primary scale-110'
                              : 'border-transparent opacity-80 hover:opacity-100',
                          )}
                        >
                          <span className={cn('h-4 w-4 rounded-full', opt.swatchClass)} />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={customPurposeId}
                    className="block text-xs font-medium text-fg-primary"
                  >
                    One-line purpose
                  </label>
                  <Input
                    id={customPurposeId}
                    value={customRolePurpose}
                    onChange={(e) => setCustomRolePurpose(e.target.value)}
                    maxLength={160}
                    placeholder="What this role helps you take care of every week"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={customInstructionsId}
                    className="block text-xs font-medium text-fg-primary"
                  >
                    Starting instructions
                  </label>
                  <textarea
                    id={customInstructionsId}
                    rows={4}
                    value={customRoleInstructions}
                    onChange={(e) => setCustomRoleInstructions(e.target.value)}
                    placeholder="Describe their responsibilities, communication style, and what to always check with you before doing."
                    className="w-full rounded-md border border-border-subtle bg-surface px-3 py-2 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                </div>

                {customRoleError ? (
                  <p role="alert" className="text-xs text-danger">
                    {customRoleError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <MinionLookPicker
            name={name}
            onNameChange={handleNameChange}
            characterId={characterId}
            onCharacterChange={handleCharacterChange}
            paletteId={paletteId}
            onPaletteChange={handlePaletteChange}
            nameError={nameError}
            autoFocusName
          />
        ) : null}

        {step === 3 && selectedRole ? (
          <div className="space-y-4">
            <div className="flex items-center gap-4 rounded-xl border border-border-subtle bg-sidebar/70 p-4">
              <Avatar
                characterId={characterId}
                paletteId={paletteId}
                expression="idle"
                staticFace
                size="lg"
                name={trimmedDisplayName}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-semibold text-fg-primary truncate">
                    {trimmedDisplayName}
                  </h3>
                  <RoleBadge label={selectedRole.name} tone={selectedRole.tone} />
                </div>
                <p className="mt-1 text-xs text-fg-muted">{selectedRole.purpose}</p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor={reviewInstructionsId}
                  className="text-xs font-semibold text-fg-primary"
                >
                  Instructions for {trimmedDisplayName}
                </label>
                <span className="text-2xs text-fg-muted">
                  You can edit these anytime later
                </span>
              </div>
              <textarea
                id={reviewInstructionsId}
                rows={7}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-2.5 text-sm leading-relaxed text-fg-primary focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </div>

            <div className="rounded-xl border border-border-subtle bg-surface-2 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-fg-primary">
                  AI account, model &amp; effort
                </div>
                <p className="mt-0.5 text-2xs text-fg-muted">
                  Defaults to your workspace account, or choose Auto or a fixed model before creating.
                </p>
              </div>
              <ModelPickerTrigger
                value={choice}
                mode="hire"
                roleId={selectedRoleId}
                ariaLabel={`AI account and model for ${trimmedDisplayName}`}
                onApply={async (next) => {
                  setChoice(next);
                }}
                onManage={(accountId) => onOpenProviders?.(accountId)}
                className="shrink-0"
              />
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
