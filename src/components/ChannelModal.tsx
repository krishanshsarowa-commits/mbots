import { useEffect, useId, useMemo, useState } from 'react';
import { Hash, Trash2, Users } from 'lucide-react';
import { formatApiError, type Channel, type Role } from '../lib/api';
import { useChannelsStore } from '../stores/channelsStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, Input, Modal, RoleBadge, cn } from '../ui';

export interface ChannelModalProps {
  open: boolean;
  channel?: Channel | null;
  onClose: () => void;
  onSaved?: (channel: Channel) => void;
  onDeleted?: () => void;
}

export function ChannelModal({
  open,
  channel = null,
  onClose,
  onSaved,
  onDeleted,
}: ChannelModalProps) {
  const minions = useMinionsStore((state) => state.minions);
  const roles = useRolesStore((state) => state.roles);
  const createChannel = useChannelsStore((state) => state.createChannel);
  const updateChannel = useChannelsStore((state) => state.updateChannel);
  const deleteChannel = useChannelsStore((state) => state.deleteChannel);
  const showToast = useToastStore((state) => state.showToast);

  const nameId = useId();
  const topicId = useId();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const roleMap = useMemo(() => {
    const map = new Map<string, Role>();
    for (const r of roles) map.set(r.id, r);
    return map;
  }, [roles]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    setConfirmDelete(false);
    if (channel) {
      setName(channel.name);
      setDescription(channel.description);
      setSelectedIds(channel.memberIds);
    } else {
      setName('');
      setDescription('');
      // Default to pinned minions or first 5 teammates
      const roster = useMinionsStore.getState().minions;
      const pinned = roster.filter((m) => m.pinnedAt !== null).map((m) => m.id);
      setSelectedIds(
        pinned.length >= 2 ? pinned : roster.slice(0, 5).map((m) => m.id),
      );
    }
  }, [open, channel]);

  const toggleMember = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
    if (error) setError(null);
  };

  const handleSave = async () => {
    if (saving || confirmDelete) return;
    const cleanName = name.trim().replace(/^#+/, '').trim();
    if (!cleanName) {
      setError('Enter a name for this channel.');
      return;
    }
    if (selectedIds.length === 0) {
      setError('Choose at least one teammate to include.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (channel) {
        const updated = await updateChannel({
          id: channel.id,
          name: cleanName,
          description: description.trim(),
          memberIds: selectedIds,
        });
        showToast(`Updated #${updated.name}`);
        onSaved?.(updated);
      } else {
        const created = await createChannel({
          name: cleanName,
          description: description.trim(),
          memberIds: selectedIds,
        });
        showToast(`Created #${created.name}`);
        onSaved?.(created);
      }
      onClose();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!channel || saving) return;
    setSaving(true);
    try {
      const removedName = channel.name;
      await deleteChannel(channel.id);
      showToast(`Deleted #${removedName}`);
      onDeleted?.();
      onClose();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const isEdit = Boolean(channel);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (confirmDelete) setConfirmDelete(false);
        else if (!saving) onClose();
      }}
      title={isEdit ? `Edit #${channel!.name}` : 'New team channel'}
      description="Group teammates together in one shared chat with @mention handoffs."
      size="md"
      footer={
        <>
          <div>
            {isEdit ? (
              confirmDelete ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void handleDelete()}
                    disabled={saving}
                  >
                    Confirm delete
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmDelete(false)}
                    disabled={saving}
                  >
                    Keep
                  </Button>
                </div>
              ) : (
                <Button
                  variant="dangerGhost"
                  size="sm"
                  onClick={() => setConfirmDelete(true)}
                  disabled={saving}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </Button>
              )
            ) : (
              <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
                Cancel
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isEdit ? (
              <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
                Cancel
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleSave()}
              disabled={saving || confirmDelete || minions.length === 0}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {saving
                  ? 'Saving…'
                  : isEdit
                    ? 'Save changes'
                    : 'Create channel'}
              </span>
            </Button>
          </div>
        </>
      }
    >
      <div className="space-y-4">
        {error ? (
          <div
            role="alert"
            className="rounded-md border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
          >
            {error}
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor={nameId} className="block text-xs font-semibold text-fg-primary">
            Channel name
          </label>
          <Input
            id={nameId}
            value={name}
            maxLength={60}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. Leadership, Launch Week, Sales & Ops"
            leadingIcon={<Hash className="h-3.5 w-3.5" />}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={topicId} className="block text-xs font-semibold text-fg-primary">
            Topic <span className="font-normal text-fg-muted">(optional)</span>
          </label>
          <Input
            id={topicId}
            value={description}
            maxLength={240}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What does this group focus on?"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fg-primary">
              Teammates ({selectedIds.length} selected)
            </span>
            {minions.length > 0 ? (
              <div className="flex items-center gap-2 text-2xs">
                <button
                  type="button"
                  onClick={() => setSelectedIds(minions.map((m) => m.id))}
                  className="font-medium text-fg-primary hover:underline"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-fg-muted hover:text-fg-primary hover:underline"
                >
                  Clear
                </button>
              </div>
            ) : null}
          </div>

          {minions.length === 0 ? (
            <p className="rounded-lg border border-border-subtle bg-subtle/40 px-3 py-4 text-center text-xs text-fg-muted">
              Hire at least one minion before creating a channel.
            </p>
          ) : (
            <div
              role="group"
              aria-label="Channel teammates"
              className="max-h-56 overflow-y-auto mbots-scroll space-y-1.5 pr-0.5"
            >
              {minions.map((minion) => {
                const checked = selectedIds.includes(minion.id);
                const role = roleMap.get(minion.roleId);
                return (
                  <label
                    key={minion.id}
                    className={cn(
                      'flex items-center gap-2.5 rounded-md border px-2.5 py-2 cursor-pointer focus-within:ring-2 focus-within:ring-inset focus-within:ring-border-focus transition-colors duration-fast',
                      checked
                        ? 'border-border-strong bg-active'
                        : 'border-border-subtle bg-surface hover:bg-hover',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleMember(minion.id)}
                      className="h-4 w-4 rounded accent-accent cursor-pointer"
                    />
                    <Avatar
                      characterId={minion.characterId}
                      paletteId={minion.paletteId}
                      expression="idle"
                      staticFace
                      size="sm"
                      name={minion.name}
                    />
                    <span className="text-sm font-medium text-fg-primary truncate">
                      {minion.name}
                    </span>
                    {role ? <RoleBadge label={role.name} tone={role.tone} /> : null}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
