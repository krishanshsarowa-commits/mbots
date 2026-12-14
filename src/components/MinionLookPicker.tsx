import { useId } from 'react';
import {
  MINION_CHARACTERS,
  MINION_PALETTES,
  MINION_PALETTE_IDS,
  getMinionCharacter,
  type MinionCharacterId,
  type MinionPaletteId,
} from '../minions';
import { Avatar, Input, cn } from '../ui';

export interface MinionLookPickerProps {
  name: string;
  onNameChange: (name: string) => void;
  characterId: MinionCharacterId;
  onCharacterChange: (characterId: MinionCharacterId) => void;
  paletteId: MinionPaletteId;
  onPaletteChange: (paletteId: MinionPaletteId) => void;
  nameError?: string | null;
  autoFocusName?: boolean;
}

export function MinionLookPicker({
  name,
  onNameChange,
  characterId,
  onCharacterChange,
  paletteId,
  onPaletteChange,
  nameError,
  autoFocusName = false,
}: MinionLookPickerProps) {
  const nameInputId = useId();
  const errorId = useId();
  const selectedCharacter = getMinionCharacter(characterId);
  const selectedPalette = MINION_PALETTES[paletteId];
  const displayName = name.trim() || selectedCharacter.name;

  return (
    <div className="space-y-5">
      {/* Live preview + name input */}
      <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-border-subtle bg-sidebar/70 p-4">
        <Avatar
          characterId={characterId}
          paletteId={paletteId}
          expression="idle"
          staticFace
          size="xl"
          name={displayName}
        />
        <div className="w-full flex-1 min-w-0 space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <label
              htmlFor={nameInputId}
              className="text-xs font-semibold text-fg-primary"
            >
              Minion name
            </label>
            <span className="text-2xs text-fg-muted">
              {name.trim().length}/40
            </span>
          </div>
          <Input
            id={nameInputId}
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            maxLength={40}
            placeholder="e.g. Bramble"
            aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? errorId : undefined}
            autoFocus={autoFocusName}
            wrapperClassName={cn(
              'h-9',
              nameError ? 'border-danger focus-within:border-danger focus-within:ring-danger/20' : null,
            )}
          />
          {nameError ? (
            <p id={errorId} role="alert" className="text-xs text-danger">
              {nameError}
            </p>
          ) : (
            <p className="text-xs text-fg-muted">
              {selectedCharacter.name} · {selectedPalette.label}
            </p>
          )}
        </div>
      </div>

      {/* Character picker */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-fg-primary">
            Choose a character
          </span>
          <span className="text-2xs text-fg-muted">
            {MINION_CHARACTERS.length} characters
          </span>
        </div>
        <div
          role="radiogroup"
          aria-label="Choose a character"
          className="grid grid-cols-4 sm:grid-cols-6 gap-2"
        >
          {MINION_CHARACTERS.map((char) => {
            const active = char.id === characterId;
            return (
              <button
                key={char.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onCharacterChange(char.id)}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-lg border p-2 text-center',
                  'transition-colors duration-fast ease-out',
                  active
                    ? 'border-accent bg-active text-fg-primary shadow-xs'
                    : 'border-border-subtle bg-surface text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                <Avatar
                  characterId={char.id}
                  paletteId={active ? paletteId : char.defaultPalette}
                  expression="idle"
                  staticFace
                  size="sm"
                  name={char.name}
                />
                <span className="w-full truncate text-2xs font-medium">
                  {char.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Color palette picker */}
      <div>
        <span className="mb-2 block text-xs font-semibold text-fg-primary">
          Color palette
        </span>
        <div
          role="radiogroup"
          aria-label="Color palette"
          className="flex flex-wrap gap-2"
        >
          {MINION_PALETTE_IDS.map((pid) => {
            const palette = MINION_PALETTES[pid];
            const active = pid === paletteId;
            return (
              <button
                key={pid}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={palette.label}
                onClick={() => onPaletteChange(pid)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium',
                  'transition-colors duration-fast ease-out',
                  active
                    ? 'border-accent bg-active text-fg-primary'
                    : 'border-border-subtle bg-surface text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-3.5 w-3.5 rounded-full border border-black/15 shrink-0"
                  style={{ backgroundColor: palette.body }}
                />
                <span>{palette.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
