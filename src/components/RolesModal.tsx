import { applyPlainEdits, plainText } from '../lib/ownerText';
import { useEffect, useId, useMemo, useState } from 'react';
import { Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { formatApiError } from '../lib/api';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import {
  Button,
  Input,
  Modal,
  ROLE_TONE_OPTIONS,
  RoleBadge,
  type RoleTone,
  cn,
} from '../ui';

export interface RolesModalProps {
  open: boolean;
  onClose: () => void;
}

export function RolesModal({ open, onClose }: RolesModalProps) {
  const roles = useRolesStore((state) => state.roles);
  const createRole = useRolesStore((state) => state.createRole);
  const updateRole = useRolesStore((state) => state.updateRole);
  const resetRole = useRolesStore((state) => state.resetRole);
  const deleteRole = useRolesStore((state) => state.deleteRole);
  const minions = useMinionsStore((state) => state.minions);
  const showToast = useToastStore((state) => state.showToast);

  const nameId = useId();
  const purposeId = useId();
  const instructionsId = useId();

  const [creatingNew, setCreatingNew] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [instructions, setInstructions] = useState('');
  const [tone, setTone] = useState<RoleTone>('accent');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const usageCountByRoleId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const minion of minions) {
      counts.set(minion.roleId, (counts.get(minion.roleId) ?? 0) + 1);
    }
    return counts;
  }, [minions]);

  const selectedRole = useMemo(
    () =>
      creatingNew
        ? null
        : (roles.find((r) => r.id === selectedRoleId) ?? roles[0] ?? null),
    [creatingNew, roles, selectedRoleId],
  );

  // Initialize selection when opening the modal
  useEffect(() => {
    if (!open) return;
    const currentRoles = useRolesStore.getState().roles;
    const first = currentRoles[0] ?? null;
    setCreatingNew(false);
    setSelectedRoleId(first?.id ?? null);
    setName(first?.name ?? '');
    setPurpose(first?.purpose ?? '');
    setInstructions(plainText(first?.instructions ?? ''));
    setTone(first?.tone ?? 'accent');
    setError(null);
    setBusy(false);
  }, [open]);

  const selectExistingRole = (roleId: string) => {
    const role = roles.find((r) => r.id === roleId);
    if (!role) return;
    setCreatingNew(false);
    setSelectedRoleId(role.id);
    setName(role.name);
    setPurpose(role.purpose);
    setInstructions(plainText(role.instructions));
    setTone(role.tone);
    setError(null);
  };

  const startNewRole = () => {
    setCreatingNew(true);
    setSelectedRoleId(null);
    setName('');
    setPurpose('');
    setInstructions('');
    setTone('violet');
    setError(null);
  };

  const isDirty = creatingNew
    ? Boolean(name.trim() || purpose.trim() || instructions.trim())
    : Boolean(
        selectedRole &&
          (name.trim() !== selectedRole.name ||
            purpose.trim() !== selectedRole.purpose ||
            instructions.trim() !== plainText(selectedRole.instructions).trim() ||
            tone !== selectedRole.tone),
      );

  const assignedCount = selectedRole
    ? (usageCountByRoleId.get(selectedRole.id) ?? 0)
    : 0;

  const handleSave = async () => {
    const trimmedName = name.trim();
    const trimmedPurpose = purpose.trim();
    const trimmedInstructions = instructions.trim();
    if (!trimmedName) {
      setError('Role name is required.');
      return;
    }
    if (!trimmedPurpose) {
      setError('One-line purpose is required.');
      return;
    }
    if (!trimmedInstructions) {
      setError('Starting instructions are required.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (creatingNew) {
        const created = await createRole({
          name: trimmedName,
          purpose: trimmedPurpose,
          instructions: trimmedInstructions,
          tone,
        });
        setCreatingNew(false);
        setSelectedRoleId(created.id);
        setName(created.name);
        setPurpose(created.purpose);
        setInstructions(plainText(created.instructions));
        setTone(created.tone);
        showToast(`Created role "${created.name}"`);
      } else if (selectedRole) {
        const updated = await updateRole({
          id: selectedRole.id,
          name: trimmedName,
          purpose: trimmedPurpose,
          instructions: applyPlainEdits(selectedRole.instructions, trimmedInstructions),
          tone,
        });
        setName(updated.name);
        setPurpose(updated.purpose);
        setInstructions(plainText(updated.instructions));
        setTone(updated.tone);
        showToast(`Saved "${updated.name}" template`);
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!selectedRole || !selectedRole.builtin || busy) return;
    setBusy(true);
    setError(null);
    try {
      const restored = await resetRole(selectedRole.id);
      setName(restored.name);
      setPurpose(restored.purpose);
      setInstructions(plainText(restored.instructions));
      setTone(restored.tone);
      showToast(`Reset "${restored.name}" to default`);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedRole || selectedRole.builtin || assignedCount > 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const deletedName = selectedRole.name;
      await deleteRole(selectedRole.id);
      const remaining = useRolesStore.getState().roles;
      const next = remaining[0] ?? null;
      setSelectedRoleId(next?.id ?? null);
      setName(next?.name ?? '');
      setPurpose(next?.purpose ?? '');
      setInstructions(plainText(next?.instructions ?? ''));
      setTone(next?.tone ?? 'accent');
      showToast(`Deleted role "${deletedName}"`);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const footer = (
    <>
      <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
        Close
      </Button>
      <div className="flex items-center gap-2">
        {creatingNew ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const first = roles[0];
              if (first) selectExistingRole(first.id);
              else setCreatingNew(false);
            }}
            disabled={busy}
          >
            Cancel
          </Button>
        ) : null}
        <Button
          variant="primary"
          size="sm"
          onClick={() => void handleSave()}
          disabled={busy || !isDirty}
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {busy
              ? 'Saving…'
              : creatingNew
                ? 'Create role'
                : 'Save template'}
          </span>
        </Button>
      </div>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Role library"
      description="Customize starter templates or add custom roles for your team."
      footer={footer}
      size="xl"
      className="h-[min(620px,calc(100vh-1.5rem))] sm:h-[min(620px,calc(100vh-2rem))]"
      bodyClassName="p-0 overflow-hidden flex flex-col"
    >
      <div className="flex flex-col sm:flex-row flex-1 min-h-0">
        {/* Left role list */}
        <aside
          aria-label="Roles list"
          className="w-full sm:w-56 md:w-64 shrink-0 border-b sm:border-b-0 sm:border-r border-border-subtle bg-sidebar/70 flex flex-col min-h-0 max-h-44 sm:max-h-none"
        >
          <div className="p-3 border-b border-border-subtle shrink-0">
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={startNewRole}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New role</span>
            </Button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll p-2 space-y-0.5">
            {roles.map((role) => {
              const active = !creatingNew && selectedRole?.id === role.id;
              const count = usageCountByRoleId.get(role.id) ?? 0;
              return (
                <button
                  key={role.id}
                  type="button"
                  aria-current={active ? 'true' : undefined}
                  onClick={() => selectExistingRole(role.id)}
                  className={cn(
                    'w-full flex flex-col items-start gap-1 rounded-md px-2.5 py-2 text-left',
                    'transition-colors duration-fast ease-out',
                    active ? 'bg-active text-fg-primary' : 'hover:bg-hover',
                  )}
                >
                  <div className="w-full flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-fg-primary">
                      {role.name}
                    </span>
                    <RoleBadge label={role.builtin ? 'Built-in' : 'Custom'} tone={role.tone} />
                  </div>
                  <div className="w-full flex items-center justify-between gap-2 text-2xs text-fg-muted">
                    <span className="truncate">
                      {count === 0
                        ? 'No minions'
                        : `${count} ${count === 1 ? 'minion' : 'minions'}`}
                    </span>
                    {role.isModified ? (
                      <span className="shrink-0 font-medium text-accent">Edited</span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right editor pane */}
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto mbots-scroll p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h3 className="text-sm font-semibold text-fg-primary">
                {creatingNew ? 'New custom role' : (selectedRole?.name ?? 'Select a role')}
              </h3>
              <p className="mt-0.5 text-xs text-fg-muted">
                Editing a role template only affects minions hired in the future.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {!creatingNew && selectedRole?.builtin && selectedRole.isModified ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleReset()}
                  disabled={busy}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset to default</span>
                </Button>
              ) : null}

              {!creatingNew && selectedRole && !selectedRole.builtin ? (
                <Button
                  variant="dangerGhost"
                  size="sm"
                  onClick={() => void handleDelete()}
                  disabled={busy || assignedCount > 0}
                  title={
                    assignedCount > 0
                      ? 'Reassign or let go minions using this role before deleting it.'
                      : 'Delete this custom role'
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </Button>
              ) : null}
            </div>
          </div>

          {!creatingNew && selectedRole && !selectedRole.builtin && assignedCount > 0 ? (
            <p className="rounded-md border border-border-subtle bg-subtle/60 px-3 py-2 text-xs text-fg-muted">
              This custom role is currently used by {assignedCount}{' '}
              {assignedCount === 1 ? 'minion' : 'minions'} and cannot be deleted until
              reassigned.
            </p>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor={nameId}
                className="block text-xs font-medium text-fg-primary"
              >
                Role name
              </label>
              <Input
                id={nameId}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={40}
                placeholder="e.g. Account Manager"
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
                    aria-pressed={tone === opt.id}
                    onClick={() => setTone(opt.id)}
                    className={cn(
                      'h-6 w-6 rounded-full flex items-center justify-center border transition-transform duration-fast',
                      tone === opt.id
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
              htmlFor={purposeId}
              className="block text-xs font-medium text-fg-primary"
            >
              One-line purpose
            </label>
            <Input
              id={purposeId}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              maxLength={160}
              placeholder="A brief summary of what this role is responsible for"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor={instructionsId}
              className="block text-xs font-medium text-fg-primary"
            >
              Starter instructions
            </label>
            <textarea
              id={instructionsId}
              rows={8}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Write clear responsibilities, communication style, and what to always check with the owner before doing."
              className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-2.5 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
          </div>

          {error ? (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
