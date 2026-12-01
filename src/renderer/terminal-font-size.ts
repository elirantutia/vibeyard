import type { Terminal } from '@xterm/xterm';
import { appState } from './state.js';

export const DEFAULT_TERMINAL_FONT_SIZE = 14;

/** Min/max terminal font (px) — keyboard nudges by 1 within this range. */
export const TERMINAL_FONT_MIN = 10;
export const TERMINAL_FONT_MAX = 32;

/** Every integer px for Preferences (matches shortcut steps). */
export const TERMINAL_FONT_SIZE_OPTIONS: readonly number[] = Array.from(
  { length: TERMINAL_FONT_MAX - TERMINAL_FONT_MIN + 1 },
  (_, i) => TERMINAL_FONT_MIN + i,
);

/** The persisted terminal font size, rounded and clamped; the default when unset or invalid. */
export function getEffectiveTerminalFontSize(): number {
  const n = appState.preferences?.terminalFontSize;
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_TERMINAL_FONT_SIZE;
  return Math.min(TERMINAL_FONT_MAX, Math.max(TERMINAL_FONT_MIN, Math.round(n)));
}

/** Apply a font size to one terminal and force a full redraw. Callers refit afterwards. */
export function applyXtermFontSize(terminal: Terminal, fontSize: number): void {
  terminal.options.fontSize = fontSize;
  terminal.refresh(0, Math.max(0, terminal.rows - 1));
}

/** Nudge the preference by one px; a no-op at either end of the range. */
export function stepTerminalFontSize(direction: 1 | -1): void {
  const cur = getEffectiveTerminalFontSize();
  const next = Math.min(TERMINAL_FONT_MAX, Math.max(TERMINAL_FONT_MIN, cur + direction));
  if (next === cur) return;
  appState.setPreference('terminalFontSize', next);
}
