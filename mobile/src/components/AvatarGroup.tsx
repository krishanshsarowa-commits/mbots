import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MONO_FONT, type NothingPalette } from '../theme/tokens';
import { MinionAvatar } from './MinionAvatar';

export interface AvatarGroupMember {
  id: string;
  name?: string;
  characterId: string;
  paletteId: string;
}

export interface AvatarGroupProps {
  members: AvatarGroupMember[];
  size?: number;
  mono?: boolean;
  palette: NothingPalette;
}

export function AvatarGroup({
  members,
  size = 30,
  mono = false,
  palette,
}: AvatarGroupProps) {
  const visible = members.slice(0, 3);
  const extra = Math.max(0, members.length - visible.length);
  const overlap = Math.round(size * 0.28);

  if (visible.length === 0) {
    return (
      <View
        style={[
          styles.fallback,
          {
            width: size,
            height: size,
            backgroundColor: palette.botWell,
            borderColor: palette.borderSubtle,
          },
        ]}
      >
        <Text style={[styles.extraText, { color: palette.fgMuted }]}>#</Text>
      </View>
    );
  }

  return (
    <View style={styles.row}>
      {visible.map((member, idx) => (
        <View
          key={member.id}
          style={[
            styles.slot,
            {
              marginLeft: idx === 0 ? 0 : -overlap,
              borderColor: palette.surface,
              borderRadius: 999,
            },
          ]}
        >
          <MinionAvatar
            characterId={member.characterId}
            paletteId={member.paletteId}
            size={size}
            mono={mono}
            wellColor={palette.botWell}
          />
        </View>
      ))}
      {extra > 0 ? (
        <View
          style={[
            styles.extraPill,
            {
              marginLeft: -Math.round(overlap * 0.7),
              height: size,
              minWidth: size,
              backgroundColor: palette.surface2,
              borderColor: palette.surface,
            },
          ]}
        >
          <Text style={[styles.extraText, { color: palette.fgSecondary }]}>+{extra}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  slot: {
    borderWidth: 2,
    overflow: 'hidden',
  },
  extraPill: {
    borderWidth: 2,
    borderRadius: 999,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallback: {
    borderWidth: 1,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  extraText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
});
