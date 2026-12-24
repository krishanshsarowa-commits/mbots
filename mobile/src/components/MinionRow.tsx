import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, Pin, SlidersHorizontal } from 'lucide-react-native';
import type { MobileMinionSummary } from '../../../shared/mobile-protocol';
import type { BotExpression } from '../minions/sprites';
import { MONO_FONT, type NothingPalette } from '../theme/tokens';
import { MinionAvatar } from './MinionAvatar';

export interface MinionRowProps {
  minion: MobileMinionSummary;
  expression?: BotExpression;
  palette: NothingPalette;
  monoAvatars: boolean;
  onPress: () => void;
  onPressProfile?: () => void;
}

function formatRoleLabel(roleId: string): string {
  switch (roleId.toLowerCase()) {
    case 'ceo':
      return 'Chief of Staff';
    case 'cfo':
      return 'CFO';
    case 'sales':
      return 'Sales Executive';
    case 'marketing':
      return 'Marketing Lead';
    case 'ops':
      return 'Operations';
    case 'support':
      return 'Customer Support';
    default:
      return roleId.charAt(0).toUpperCase() + roleId.slice(1);
  }
}

function formatPermission(level: string): string {
  switch (level) {
    case 'autonomous':
    case 'full':
      return 'Can act';
    case 'auto_edits':
      return 'Auto edits';
    case 'read_only':
      return 'Read only';
    default:
      return 'Ask first';
  }
}

export function MinionRow({
  minion,
  expression = 'idle',
  palette,
  monoAvatars,
  onPress,
  onPressProfile,
}: MinionRowProps) {
  const computerLabel =
    minion.computerAssignmentMode === 'auto'
      ? 'Auto computer'
      : minion.assignedComputerId
        ? 'Assigned peer'
        : 'Host PC';
  const activityLabel =
    expression === 'thinking'
      ? 'Thinking…'
      : expression === 'working'
        ? 'Working…'
        : expression === 'error'
          ? 'Error'
          : null;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: palette.surface,
          borderColor:
            expression === 'thinking' || expression === 'working'
              ? palette.borderStrong
              : palette.borderSubtle,
          opacity: pressed ? 0.84 : 1,
        },
      ]}
    >
      <MinionAvatar
        characterId={minion.characterId}
        paletteId={minion.paletteId}
        expression={expression}
        size={44}
        mono={monoAvatars}
        wellColor={palette.botWell}
      />

      <View style={styles.body}>
        <View style={styles.nameLine}>
          <Text style={[styles.name, { color: palette.fgPrimary }]} numberOfLines={1}>
            {minion.name}
          </Text>
          {minion.pinned ? <Pin size={12} color={palette.fgMuted} /> : null}
          {activityLabel ? (
            <View
              style={[
                styles.liveBadge,
                {
                  backgroundColor:
                    expression === 'error' ? palette.dangerSubtle : palette.subtle,
                  borderColor:
                    expression === 'error' ? palette.dangerBorder : palette.borderStrong,
                },
              ]}
            >
              <Text
                style={[
                  styles.liveBadgeText,
                  { color: expression === 'error' ? palette.dangerInk : palette.fgPrimary },
                ]}
              >
                {activityLabel}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.meta, { color: palette.fgSecondary }]} numberOfLines={1}>
          {formatRoleLabel(minion.roleId)} · {computerLabel}
        </Text>
      </View>

      <View style={styles.trailing}>
        <View
          style={[
            styles.permBadge,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <Text style={[styles.permText, { color: palette.fgMuted }]}>
            {formatPermission(minion.permissionLevel)}
          </Text>
        </View>
        {onPressProfile ? (
          <Pressable
            onPress={(ev) => {
              ev.stopPropagation();
              onPressProfile();
            }}
            hitSlop={8}
            accessibilityLabel={`Manage ${minion.name}`}
            style={[
              styles.manageBtn,
              { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
            ]}
          >
            <SlidersHorizontal size={13} color={palette.fgPrimary} />
          </Pressable>
        ) : null}
        <ChevronRight size={16} color={palette.fgMuted} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  name: {
    fontSize: 15,
    fontWeight: '600',
  },
  meta: {
    fontSize: 12.5,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  manageBtn: {
    width: 28,
    height: 28,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  permText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '600',
  },
  liveBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  liveBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
});
