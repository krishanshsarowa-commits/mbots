import { useEffect, useId, useState } from 'react';
import { formatApiError, type Minion } from '../lib/api';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Button, Modal } from '../ui';
import { MinionLookPicker } from './MinionLookPicker';

export interface EditMinionModalProps {
  minion: Minion | null;
  open: boolean;
  onClose: () => void;
}

export function EditMinionModal({ minion, open, onClose }: EditMinionModalProps) {
  const roles = useRolesStore((state) => state.roles);
  const updateMinion = useMinionsStore((state) => state.updateMinion);
  const showToast = useToastStore((state) => state.showToast);
  const roleSelectId = useId();

  const [name, setName] = useState('');
  const [roleId, setRoleId] = useState('');
  const [characterId, setCharacterId] = useState<MinionCharacterId>('bramble');
  const [paletteId, setPaletteId] = useState<MinionPaletteId>('amber');
  const [nameError, setNameError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !minion) return;
    setName(minion.name);
    setRoleId(minion.roleId);
    setCharacterId(minion.characterId);
    setPaletteId(minion.paletteId);
    setNameError(null);
    setSaving(false);
  }, [open, minion]);

  if (!minion) return null;

  const isDirty =
    name.trim() !== minion.name ||
    roleId !== minion.roleId ||
    characterId !== minion.characterId ||
    paletteId !== minion.paletteId;

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Please enter a name for this minion.');
      return;
    }
    if (trimmed.length > 40) {
      setNameError('Name must be 40 characters or fewer.');
      return;
    }

    setSaving(true);
    setNameError(null);
    try {
      const updated = await updateMinion({
        id: minion.id,
        name: trimmed,
        roleId,
        characterId,
        paletteId,
      });
      onClose();
      showToast(`Updated ${updated.name}`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const footer = (
    <>
      <Button variant="ghost" onClick={onClose} disabled={saving}>
        Cancel
      </Button>
      <Button
        variant="primary"
        onClick={() => void handleSave()}
        disabled={saving || !isDirty}
      >
        {saving ? 'Saving…' : 'Save changes'}
      </Button>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Edit ${minion.name}`}
      description="Update their name, role, or appearance."
      footer={footer}
      size="lg"
    >
      <div className="space-y-5">
        <MinionLookPicker
          name={name}
          onNameChange={(val) => {
            setName(val);
            if (nameError && val.trim().length > 0 && val.trim().length <= 40) {
              setNameError(null);
            }
          }}
          characterId={characterId}
          onCharacterChange={setCharacterId}
          paletteId={paletteId}
          onPaletteChange={setPaletteId}
          nameError={nameError}
        />

        <div className="space-y-1.5">
          <label
            htmlFor={roleSelectId}
            className="block text-xs font-semibold text-fg-primary"
          >
            Business role
          </label>
          <select
            id={roleSelectId}
            value={roleId}
            onChange={(e) => setRoleId(e.target.value)}
            className="w-full h-9 rounded-md border border-border-subtle bg-surface px-3 text-sm text-fg-primary focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          >
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name} — {role.purpose}
              </option>
            ))}
          </select>
          <p className="text-xs text-fg-muted">
            Changing a minion&apos;s role does not rewrite its existing instructions.
          </p>
        </div>
      </div>
    </Modal>
  );
}
