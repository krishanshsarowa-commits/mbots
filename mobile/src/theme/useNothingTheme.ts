import { useColorScheme } from 'react-native';
import { useMobileStore } from '../store/mobileStore';
import { getNothingPalette, type NothingPalette, type ResolvedTheme } from './tokens';

export function useNothingTheme(): {
  palette: NothingPalette;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  monoAvatars: boolean;
} {
  const system = useColorScheme();
  const pref = useMobileStore((s) => s.themePreference);
  const avatarStyle = useMobileStore((s) => s.avatarStyle);

  const resolvedTheme: ResolvedTheme =
    pref === 'system' ? (system === 'light' ? 'light' : 'dark') : pref;

  return {
    palette: getNothingPalette(resolvedTheme),
    resolvedTheme,
    isDark: resolvedTheme === 'dark',
    monoAvatars: avatarStyle === 'mono',
  };
}
