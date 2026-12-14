import { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  GitFork,
  MessageSquare,
  Sparkles,
  Users,
} from 'lucide-react';
import { formatApiError, type Minion, type Role } from '../lib/api';
import { useBotExpression } from '../stores/botActivityStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, BotStatusBadge, Button, Modal, RoleBadge, cn } from '../ui';

export interface OrgChartModalProps {
  open: boolean;
  onClose: () => void;
  onSelectMinion: (minionId: string) => void;
}

function collectDescendantIds(
  rootId: string,
  childrenMap: Map<string, Minion[]>,
): Set<string> {
  const result = new Set<string>();
  const stack = [...(childrenMap.get(rootId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (result.has(cur.id)) continue;
    result.add(cur.id);
    for (const child of childrenMap.get(cur.id) ?? []) {
      stack.push(child);
    }
  }
  return result;
}

interface OrgTreeNodeProps {
  minion: Minion;
  depth: number;
  allMinions: Minion[];
  roleMap: Map<string, Role>;
  childrenMap: Map<string, Minion[]>;
  busyId: string | null;
  collapsed: Record<string, boolean>;
  onToggleCollapse: (id: string) => void;
  onChangeManager: (minionId: string, nextManagerId: string | null) => void;
  onOpenChat: (minionId: string) => void;
}

function OrgTreeNode({
  minion,
  depth,
  allMinions,
  roleMap,
  childrenMap,
  busyId,
  collapsed,
  onToggleCollapse,
  onChangeManager,
  onOpenChat,
}: OrgTreeNodeProps) {
  const role = roleMap.get(minion.roleId);
  const expression = useBotExpression(minion.id);
  const reports = childrenMap.get(minion.id) ?? [];
  const isCollapsed = Boolean(collapsed[minion.id]);
  const descendants = useMemo(
    () => collectDescendantIds(minion.id, childrenMap),
    [minion.id, childrenMap],
  );
  const validManagers = useMemo(
    () =>
      allMinions.filter((m) => m.id !== minion.id && !descendants.has(m.id)),
    [allMinions, minion.id, descendants],
  );

  return (
    <li className={cn('relative list-none', depth > 0 && depth <= 4 &&
      'before:absolute before:top-8 before:-left-4 before:w-4 before:border-t-2 before:border-border-strong after:absolute after:-top-2 after:-left-4 after:bottom-0 last:after:bottom-auto last:after:h-[42px] after:border-l-2 after:border-border-strong')}>
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2.5 shadow-xs transition-colors duration-fast hover:border-border-strong',
          depth === 0 && reports.length > 0 && 'border-border-strong bg-surface-2',
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {reports.length > 0 ? (
            <button
              type="button"
              onClick={() => onToggleCollapse(minion.id)}
              aria-expanded={!isCollapsed}
              aria-label={isCollapsed ? `Expand ${minion.name}'s team` : `Collapse ${minion.name}'s team`}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg-primary"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          ) : (
            <span className="w-6 shrink-0 max-[850px]:hidden" aria-hidden="true" />
          )}

          <Avatar
            characterId={minion.characterId}
            paletteId={minion.paletteId}
            expression={expression}
            size="md"
            name={minion.name}
            className="shrink-0"
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-fg-primary truncate">
                {minion.name}
              </span>
              {role ? <RoleBadge label={role.name} tone={role.tone} /> : null}
              <BotStatusBadge expression={expression} />
              {reports.length > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-primary">
                  <Users className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>
                    Manages {reports.length}
                  </span>
                </span>
              ) : null}
            </div>
            {role?.purpose ? (
              <p className="mt-0.5 text-xs text-fg-secondary truncate">
                {role.purpose}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="flex items-center gap-2 text-xs text-fg-secondary">
            <span className="hidden sm:inline">Reports to</span>
            <select
              aria-label={`Manager for ${minion.name}`}
              value={minion.managerId ?? ''}
              disabled={busyId !== null}
              data-manager-for={minion.id}
              title={allMinions.find((m) => m.id === minion.managerId)?.name ?? 'Reports directly to you'}
              onChange={(e) =>
                onChangeManager(minion.id, e.target.value ? e.target.value : null)
              }
              className="h-8 w-36 rounded-md border border-border-strong bg-surface px-2 text-xs font-medium text-fg-primary focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
            >
              <option value="">You</option>
              {validManagers.map((candidate) => {
                const cRole = roleMap.get(candidate.roleId)?.name;
                return (
                  <option key={candidate.id} value={candidate.id} title={cRole}>
                    {candidate.name}
                  </option>
                );
              })}
            </select>
          </label>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenChat(minion.id)}
            aria-label={`Chat with ${minion.name}`}
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden min-[850px]:inline">Chat</span>
          </Button>
        </div>
      </div>

      {reports.length > 0 && !isCollapsed ? (
        <ul className={cn('mt-2 space-y-2', depth < 4 && 'ml-6 pl-4 max-[850px]:ml-2')}>
          {reports.map((child) => (
            <OrgTreeNode
              key={child.id}
              minion={child}
              depth={depth + 1}
              allMinions={allMinions}
              roleMap={roleMap}
              childrenMap={childrenMap}
              busyId={busyId}
              collapsed={collapsed}
              onToggleCollapse={onToggleCollapse}
              onChangeManager={onChangeManager}
              onOpenChat={onOpenChat}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function OrgChartModal({
  open,
  onClose,
  onSelectMinion,
}: OrgChartModalProps) {
  const minions = useMinionsStore((state) => state.minions);
  const setManager = useMinionsStore((state) => state.setManager);
  const autoOrganizeTeam = useMinionsStore((state) => state.autoOrganizeTeam);
  const roles = useRolesStore((state) => state.roles);
  const showToast = useToastStore((state) => state.showToast);

  const treeRef = useRef<HTMLUListElement>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [organizing, setOrganizing] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const roleMap = useMemo(() => {
    const map = new Map<string, Role>();
    for (const r of roles) map.set(r.id, r);
    return map;
  }, [roles]);

  const { roots, childrenMap, managerCount } = useMemo(() => {
    const byId = new Set(minions.map((m) => m.id));
    const map = new Map<string, Minion[]>();
    const topLevel: Minion[] = [];
    for (const m of minions) {
      if (m.managerId && byId.has(m.managerId)) {
        const list = map.get(m.managerId) ?? [];
        list.push(m);
        map.set(m.managerId, list);
      } else {
        topLevel.push(m);
      }
    }
    // Managers first, then CEO, then alphabetical/recent
    topLevel.sort((a, b) => {
      const aCount = map.get(a.id)?.length ?? 0;
      const bCount = map.get(b.id)?.length ?? 0;
      if (aCount !== bCount) return bCount - aCount;
      if ((a.roleId === 'ceo') !== (b.roleId === 'ceo')) return a.roleId === 'ceo' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return { roots: topLevel, childrenMap: map, managerCount: map.size };
  }, [minions]);

  const handleChangeManager = async (minionId: string, nextManagerId: string | null) => {
    if (busyId || organizing) return;
    setBusyId(minionId);
    try {
      const updated = await setManager(minionId, nextManagerId);
      const mgr = nextManagerId ? minions.find((m) => m.id === nextManagerId) : null;
      showToast(
        mgr
          ? `${updated.name} now reports to ${mgr.name}`
          : `${updated.name} now reports directly to you`,
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyId(null);
      requestAnimationFrame(() => {
        const selects = treeRef.current?.querySelectorAll<HTMLSelectElement>('select');
        Array.from(selects ?? []).find((el) => el.dataset.managerFor === minionId)?.focus();
      });
    }
  };

  const handleAutoOrganize = async () => {
    if (organizing || minions.length < 2) return;
    setOrganizing(true);
    try {
      await autoOrganizeTeam();
      showToast('Team reporting lines organized');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setOrganizing(false);
    }
  };

  const handleOpenChat = (minionId: string) => {
    onSelectMinion(minionId);
    onClose();
  };

  const hasUnassignedPeers = minions.length >= 2 && roots.length > 1;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Team org chart"
      description="Choose who each teammate reports to. Managers can assign work and bring the answers back to you."
      size="xl"
      footer={
        <>
          <span className="text-xs text-fg-muted">
            {minions.length} {minions.length === 1 ? 'minion' : 'minions'}
            {managerCount > 0 ? ` · ${managerCount} ${managerCount === 1 ? 'manager' : 'managers'}` : ''}
          </span>
          <div className="flex items-center gap-2">
            {hasUnassignedPeers ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleAutoOrganize()}
                disabled={organizing || Boolean(busyId)}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{organizing ? 'Organizing…' : 'Auto-organize team'}</span>
              </Button>
            ) : null}
            <Button variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      }
    >
      {minions.length === 0 ? (
        <div className="py-10 text-center space-y-2">
          <GitFork className="mx-auto h-8 w-8 text-fg-muted" aria-hidden="true" />
          <p className="text-sm font-medium text-fg-primary">No teammates hired yet</p>
          <p className="text-xs text-fg-muted">
            Hire at least two minions to set up managers and automatic task delegation.
          </p>
        </div>
      ) : (
        <ul ref={treeRef} className="space-y-2.5" aria-label="Organization hierarchy">
          {roots.map((root) => (
            <OrgTreeNode
              key={root.id}
              minion={root}
              depth={0}
              allMinions={minions}
              roleMap={roleMap}
              childrenMap={childrenMap}
              busyId={organizing ? 'all' : busyId}
              collapsed={collapsed}
              onToggleCollapse={(id) =>
                setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }))
              }
              onChangeManager={(id, mgr) => void handleChangeManager(id, mgr)}
              onOpenChat={handleOpenChat}
            />
          ))}
        </ul>
      )}
    </Modal>
  );
}
