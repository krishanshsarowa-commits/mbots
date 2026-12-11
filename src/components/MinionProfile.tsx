import { useCallback, useEffect, useId, useState } from 'react';
import {
  FolderOpen,
  Pencil,
  Pin,
  PinOff,
  Save,
  UserMinus,
} from 'lucide-react';
import {
  formatApiError,
  openMinionFolder,
  type Minion,
  type Role,
} from '../lib/api';
import { isTauriEnvironment } from '../lib/tauri';
import { useMinionsStore } from '../stores/minionsStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, Modal, RoleBadge } from '../ui';
import { EditMinionModal } from './EditMinionModal';

export interface MinionProfileProps {
  minion: Minion;
  role: Role | undefined;
}

export function MinionProfile({ minion, role }: MinionProfileProps) {
  const cachedInstructions = useMinionsStore(
    (state) => state.instructionsCache[minion.id],
  );
  const loadInstructions = useMinionsStore((state) => state.loadInstructions);
  const saveInstructions = useMinionsStore((state) => state.saveInstructions);
  const setPinned = useMinionsStore((state) => state.setPinned);
  const letGoMinion = useMinionsStore((state) => state.letGoMinion);
  const showToast = useToastStore((state) => state.showToast);

  const editorId = useId();
  const [savedContent, setSavedContent] = useState<string>(cachedInstructions ?? '');
  const [draft, setDraft] = useState<string>(cachedInstructions ?? '');
  const [saving, setSaving] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [letGoOpen, setLetGoOpen] = useState(false);
  const [lettingGo, setLettingGo] = useState(false);

  const minionId = minion.id;
  const isPinned = minion.pinnedAt !== null;
  const isDirty = draft !== savedContent;

  // Synchronously swap to cached text (instant feel, no spinner), then refresh from disk.
  useEffect(() => {
    const cached = useMinionsStore.getState().instructionsCache[minionId] ?? '';
    setSavedContent(cached);
    setDraft(cached);
    setEditOpen(false);
    setLetGoOpen(false);

    let cancelled = false;
    void loadInstructions(minionId)
      .then((result) => {
        if (cancelled) return;
        setSavedContent(result.content);
        setDraft(result.content);
        if (result.recreated) {
          showToast('Instructions were missing and restored from the role template.');
        }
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
      await saveInstructions(minionId, draft);
      setSavedContent(draft);
      showToast('Instructions saved');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSaving(false);
    }
  }, [draft, isDirty, minionId, saveInstructions, saving, showToast]);

  // Ctrl/Cmd+S shortcut to save instructions
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        if (editOpen || letGoOpen) return;
        event.preventDefault();
        if (isDirty && !saving) {
          void handleSaveInstructions();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editOpen, handleSaveInstructions, isDirty, letGoOpen, saving]);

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

  const handleConfirmLetGo = async () => {
    if (lettingGo) return;
    setLettingGo(true);
    try {
      const removedName = minion.name;
      await letGoMinion(minion.id);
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
      className="flex-1 min-w-0 h-full bg-canvas flex flex-col overflow-hidden"
    >
      {/* Profile header */}
      <header className="shrink-0 border-b border-border-subtle px-6 py-5 bg-surface/60">
        <div className="max-w-3xl mx-auto flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <Avatar
              characterId={minion.characterId}
              paletteId={minion.paletteId}
              size="xl"
              name={minion.name}
              className="shadow-xs"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-semibold tracking-tight text-fg-primary truncate">
                  {minion.name}
                </h1>
                {role ? <RoleBadge label={role.name} tone={role.tone} /> : null}
                {isPinned ? (
                  <span className="inline-flex items-center gap-1 rounded-sm bg-subtle px-1.5 py-0.5 text-2xs font-medium text-fg-muted">
                    <Pin className="h-3 w-3" aria-hidden="true" />
                    Pinned
                  </span>
                ) : null}
              </div>
              {role ? (
                <p className="mt-1.5 text-sm text-fg-secondary">{role.purpose}</p>
              ) : null}

              {/* Action buttons */}
              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                <Button
                  variant={isPinned ? 'secondary' : 'secondary'}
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
                  variant="ghost"
                  size="sm"
                  className="text-danger hover:bg-danger-subtle hover:text-danger"
                  onClick={() => setLetGoOpen(true)}
                >
                  <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Let go</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Instructions editor */}
      <section
        aria-label="Instructions"
        className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-6 py-5"
      >
        <div className="max-w-3xl mx-auto h-full flex flex-col gap-3">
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
                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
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
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label="Minion instructions"
            placeholder="Write instructions for how this minion should work…"
            className="flex-1 min-h-[280px] w-full resize-none rounded-xl border border-border-subtle bg-surface p-4 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted shadow-xs focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
      </section>

      <EditMinionModal
        minion={minion}
        open={editOpen}
        onClose={() => setEditOpen(false)}
      />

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
