import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Terminal } from '@xterm/xterm';

const mockPrefs: { terminalFontSize?: unknown } = {};
const mockSetPreference = vi.fn();

vi.mock('./state.js', () => ({
  appState: {
    get preferences() {
      return { terminalFontSize: mockPrefs.terminalFontSize };
    },
    setPreference: (...args: unknown[]) => mockSetPreference(...args),
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mockPrefs.terminalFontSize = undefined;
});

describe('getEffectiveTerminalFontSize', () => {
  it('returns default when unset', async () => {
    const { getEffectiveTerminalFontSize, DEFAULT_TERMINAL_FONT_SIZE } = await import('./terminal-font-size.js');
    expect(getEffectiveTerminalFontSize()).toBe(DEFAULT_TERMINAL_FONT_SIZE);
  });

  it('returns default for a non-numeric or non-finite value', async () => {
    const { getEffectiveTerminalFontSize, DEFAULT_TERMINAL_FONT_SIZE } = await import('./terminal-font-size.js');
    mockPrefs.terminalFontSize = '18';
    expect(getEffectiveTerminalFontSize()).toBe(DEFAULT_TERMINAL_FONT_SIZE);
    mockPrefs.terminalFontSize = Number.NaN;
    expect(getEffectiveTerminalFontSize()).toBe(DEFAULT_TERMINAL_FONT_SIZE);
  });

  it('clamps to 10–32', async () => {
    const { getEffectiveTerminalFontSize } = await import('./terminal-font-size.js');
    mockPrefs.terminalFontSize = 4;
    expect(getEffectiveTerminalFontSize()).toBe(10);
    mockPrefs.terminalFontSize = 99;
    expect(getEffectiveTerminalFontSize()).toBe(32);
    mockPrefs.terminalFontSize = 17.5;
    expect(getEffectiveTerminalFontSize()).toBe(18);
  });
});

describe('TERMINAL_FONT_SIZE_OPTIONS', () => {
  it('lists every integer size in range, including the default', async () => {
    const { TERMINAL_FONT_SIZE_OPTIONS, TERMINAL_FONT_MIN, TERMINAL_FONT_MAX, DEFAULT_TERMINAL_FONT_SIZE } = await import('./terminal-font-size.js');
    expect(TERMINAL_FONT_SIZE_OPTIONS[0]).toBe(TERMINAL_FONT_MIN);
    expect(TERMINAL_FONT_SIZE_OPTIONS[TERMINAL_FONT_SIZE_OPTIONS.length - 1]).toBe(TERMINAL_FONT_MAX);
    expect(TERMINAL_FONT_SIZE_OPTIONS).toHaveLength(TERMINAL_FONT_MAX - TERMINAL_FONT_MIN + 1);
    expect(TERMINAL_FONT_SIZE_OPTIONS).toContain(DEFAULT_TERMINAL_FONT_SIZE);
  });
});

describe('applyXtermFontSize', () => {
  it('sets the font size and redraws every row', async () => {
    const { applyXtermFontSize } = await import('./terminal-font-size.js');
    const terminal = { options: { fontSize: 14 }, rows: 30, refresh: vi.fn() };
    applyXtermFontSize(terminal as unknown as Terminal, 18);
    expect(terminal.options.fontSize).toBe(18);
    expect(terminal.refresh).toHaveBeenCalledWith(0, 29);
  });
});

describe('stepTerminalFontSize', () => {
  it('steps one px from the default when unset', async () => {
    const { stepTerminalFontSize } = await import('./terminal-font-size.js');
    stepTerminalFontSize(1);
    expect(mockSetPreference).toHaveBeenCalledWith('terminalFontSize', 15);
    stepTerminalFontSize(-1);
    expect(mockSetPreference).toHaveBeenLastCalledWith('terminalFontSize', 13);
  });

  it('does not write at either end of the range', async () => {
    const { stepTerminalFontSize } = await import('./terminal-font-size.js');
    mockPrefs.terminalFontSize = 32;
    stepTerminalFontSize(1);
    mockPrefs.terminalFontSize = 10;
    stepTerminalFontSize(-1);
    expect(mockSetPreference).not.toHaveBeenCalled();
  });
});
