import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  MINION_PALETTES,
  type MinionPaletteId,
} from '../minions/palettes';
import {
  MINION_CHARACTERS,
  type MinionCharacterId,
} from '../minions/sprites';
import { MONO_FONT, type NothingPalette } from '../theme/tokens';
import { MinionAvatar } from './MinionAvatar';

export interface PixelLookPickerProps {
  characterId: string;
  paletteId: string;
  onChangeCharacter: (characterId: MinionCharacterId) => void;
  onChangePalette: (paletteId: MinionPaletteId) => void;
  palette: NothingPalette;
  monoAvatars: boolean;
  disabled?: boolean;
}

const PALETTE_LIST = Object.values(MINION_PALETTES);

export function PixelLookPicker({
  characterId,
  paletteId,
  onChangeCharacter,
  onChangePalette,
  palette,
  monoAvatars,
  disabled = false,
}: PixelLookPickerProps) {
  const activeChar =
    MINION_CHARACTERS.find((c) => c.id === characterId) ?? MINION_CHARACTERS[0]!;
  const activePal =
    MINION_PALETTES[paletteId as MinionPaletteId] ?? MINION_PALETTES.sky;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: palette.surface,
          borderColor: palette.borderSubtle,
          opacity: disabled ? 0.65 : 1,
        },
      ]}
    >
      {/* Live preview */}
      <View style={styles.previewRow}>
        <MinionAvatar
          characterId={activeChar.id}
          paletteId={activePal.id}
          size={64}
          mono={monoAvatars}
          wellColor={palette.botWell}
        />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={[styles.previewLabel, { color: palette.fgMuted }]}>
            PIXEL AVATAR
          </Text>
          <Text style={[styles.previewName, { color: palette.fgPrimary }]}>
            {activeChar.name} · {activePal.label}
          </Text>
          <Text style={[styles.previewHint, { color: palette.fgSecondary }]}>
            Choose a pixel character and colour palette.
          </Text>
        </View>
      </View>

      {/* 12 pixel characters */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.charStrip}
      >
        {MINION_CHARACTERS.map((ch) => {
          const selected = ch.id === activeChar.id;
          return (
            <Pressable
              key={ch.id}
              disabled={disabled}
              onPress={() => onChangeCharacter(ch.id)}
              accessibilityLabel={`Character ${ch.name}`}
              style={({ pressed }) => [
                styles.charChip,
                {
                  backgroundColor: selected ? palette.surface2 : palette.canvas,
                  borderColor: selected ? palette.danger : palette.borderSubtle,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <MinionAvatar
                characterId={ch.id}
                paletteId={activePal.id}
                size={34}
                mono={monoAvatars}
                wellColor={palette.botWell}
              />
              <Text
                style={[
                  styles.charName,
                  { color: selected ? palette.fgPrimary : palette.fgMuted },
                ]}
                numberOfLines={1}
              >
                {ch.name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* 9 palettes */}
      <View style={styles.paletteStrip}>
        {PALETTE_LIST.map((pal) => {
          const selected = pal.id === activePal.id;
          return (
            <Pressable
              key={pal.id}
              disabled={disabled}
              onPress={() => onChangePalette(pal.id)}
              accessibilityLabel={`Palette ${pal.label}`}
              style={({ pressed }) => [
                styles.swatchOuter,
                {
                  borderColor: selected ? palette.fgPrimary : palette.borderSubtle,
                  backgroundColor: selected ? palette.surface2 : 'transparent',
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <View style={[styles.swatchDot, { backgroundColor: pal.body }]} />
              <Text
                style={[
                  styles.swatchText,
                  { color: selected ? palette.fgPrimary : palette.fgMuted },
                ]}
              >
                {pal.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 12,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  previewLabel: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  previewName: {
    fontSize: 15,
    fontWeight: '700',
  },
  previewHint: {
    fontSize: 12,
  },
  charStrip: {
    gap: 8,
    paddingVertical: 2,
  },
  charChip: {
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 4,
    width: 64,
  },
  charName: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  paletteStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  swatchOuter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  swatchDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
  },
  swatchText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
});
