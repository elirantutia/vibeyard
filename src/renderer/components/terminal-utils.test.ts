import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockMatchesAnyShortcut, mockPlatform, mockPreferences, webglState } = vi.hoisted(() => ({
  mockMatchesAnyShortcut: vi.fn(() => false),
  mockPlatform: { isMac: false, isWin: false, isLinux: true },
  mockPreferences: { copyOnSelect: false, bidiTextEnabled: false } as { copyOnSelect: boolean; bidiTextEnabled: boolean; terminalBackgroundMode?: 'none' | 'preset' | 'custom' },
  webglState: {
    shouldThrow: false,
    lastInstance: null as null | { dispose: ReturnType<typeof vi.fn>; fireContextLoss: () => void },
  },
}));
vi.mock('../shortcuts.js', () => ({
  shortcutManager: { matchesAnyShortcut: (...args: unknown[]) => mockMatchesAnyShortcut(...args) },
}));
vi.mock('../platform.js', () => ({
  get isMac() { return mockPlatform.isMac; },
  get isWin() { return mockPlatform.isWin; },
  get isLinux() { return mockPlatform.isLinux; },
}));
vi.mock('../state.js', () => ({
  appState: { get preferences() { return mockPreferences; } },
}));
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    private listener: (() => void) | null = null;
    dispose = vi.fn();
    onContextLoss = (listener: () => void) => {
      this.listener = listener;
      return { dispose() {} };
    };
    constructor() {
      if (webglState.shouldThrow) throw new Error('no webgl');
      webglState.lastInstance = {
        dispose: this.dispose,
        fireContextLoss: () => this.listener?.(),
      };
    }
  },
}));

import { _resetForTesting as resetRendererRegistry, attachClipboardCopyHandler, attachCopyOnSelect, collapseArmedTextareaOnContextMenu, initTerminalRenderer, refreshTerminalSurfaces, releaseTerminalRenderer, syncTerminalRenderers } from './terminal-utils.js';
import { getTerminalTheme } from '../terminal-theme.js';
import type { Preferences } from '../../shared/types.js';

const mockClipboardWrite = vi.fn().mockResolvedValue(undefined);
const mockClipboardRead = vi.fn();
const mockVibeyardClipboardWrite = vi.fn().mockResolvedValue(undefined);

class FakeTerminal {
  private keyHandler: ((e: KeyboardEvent) => boolean) | null = null;
  private selectionListener: (() => void) | null = null;
  private _selection = '';
  modes = { bracketedPasteMode: false };
  input = vi.fn();

  attachCustomKeyEventHandler(handler: (e: KeyboardEvent) => boolean): void {
    this.keyHandler = handler;
  }
  simulateKey(event: Partial<KeyboardEvent>): boolean {
    return this.keyHandler ? this.keyHandler(event as KeyboardEvent) : true;
  }
  onSelectionChange(listener: () => void): { dispose(): void } {
    this.selectionListener = listener;
    return { dispose: () => { this.selectionListener = null; } };
  }
  fireSelectionChange(): void { this.selectionListener?.(); }
  getSelection(): string { return this._selection; }
  hasSelection(): boolean { return this._selection.length > 0; }
  setSelection(s: string): void { this._selection = s; }

  // Stand-ins for the DOM nodes xterm exposes once opened.
  element?: { addEventListener(type: string, fn: () => void): void };
  textarea?: { value: string; selectionRange: null | [number, number]; setSelectionRange(s: number, e: number): void };
  private contextMenuListener: (() => void) | null = null;

  open(): void {
    this.textarea = {
      value: '',
      selectionRange: null,
      setSelectionRange(start: number, end: number) { this.selectionRange = [start, end]; },
    };
    this.element = {
      addEventListener: (type: string, fn: () => void) => {
        if (type === 'contextmenu') this.contextMenuListener = fn;
      },
    };
  }
  fireContextMenu(): void { this.contextMenuListener?.(); }
}

function stubPlatform(platform: string) {
  vi.stubGlobal('navigator', {
    platform,
    clipboard: { writeText: mockClipboardWrite, readText: mockClipboardRead },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockClipboardRead.mockResolvedValue('');
  mockMatchesAnyShortcut.mockReturnValue(false);
  mockPreferences.copyOnSelect = false;
  vi.stubGlobal('window', { vibeyard: { clipboard: { write: mockVibeyardClipboardWrite } } });
});

describe('attachClipboardCopyHandler (macOS)', () => {
  beforeEach(() => {
    stubPlatform('MacIntel');
    mockPlatform.isMac = true;
    mockPlatform.isWin = false;
  });

  it('copies selected text to clipboard on Ctrl+Shift+C keydown', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    terminal.setSelection('hello');
    terminal.simulateKey({ ctrlKey: true, shiftKey: true, key: 'C', type: 'keydown' });

    expect(mockVibeyardClipboardWrite).toHaveBeenCalledWith('hello', 'explicit');
    // #160: no copy path may touch navigator.clipboard — the main process
    // writes a single plain-text flavor, Chromium's copy also writes rich ones.
    expect(mockClipboardWrite).not.toHaveBeenCalled();
  });

  it('does not copy on keyup', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    terminal.setSelection('hello');
    terminal.simulateKey({ ctrlKey: true, shiftKey: true, key: 'C', type: 'keyup' });

    expect(mockVibeyardClipboardWrite).not.toHaveBeenCalled();
  });

  it('does not copy when nothing is selected', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    terminal.setSelection('');
    terminal.simulateKey({ ctrlKey: true, shiftKey: true, key: 'C', type: 'keydown' });

    expect(mockVibeyardClipboardWrite).not.toHaveBeenCalled();
  });

  it('returns false on Ctrl+Shift+C to prevent default', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ ctrlKey: true, shiftKey: true, key: 'C', type: 'keydown' });

    expect(result).toBe(false);
  });

  it('returns false on Ctrl+F to let document handle search', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ ctrlKey: true, key: 'f', type: 'keydown' });

    expect(result).toBe(false);
  });

  it('returns true for unhandled keys', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ key: 'a', type: 'keydown' });

    expect(result).toBe(true);
  });

  it('delegates unhandled keys to extend handler', () => {
    const terminal = new FakeTerminal();
    const extend = vi.fn().mockReturnValue(false);
    attachClipboardCopyHandler(terminal as any, extend);

    terminal.simulateKey({ key: 'Enter', shiftKey: true, type: 'keydown' });

    expect(extend).toHaveBeenCalled();
  });

  it('returns true when extend handler returns undefined', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any, () => undefined);

    const result = terminal.simulateKey({ key: 'a', type: 'keydown' });

    expect(result).toBe(true);
  });

  it('does not intercept Ctrl+C (lets xterm send SIGINT)', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    terminal.setSelection('hello');
    const result = terminal.simulateKey({ ctrlKey: true, key: 'c', type: 'keydown' });

    expect(result).toBe(true);
    expect(mockVibeyardClipboardWrite).not.toHaveBeenCalled();
  });

  it('does not intercept Ctrl+V (lets xterm send control char)', () => {
    const terminal = new FakeTerminal();
    const writeToPty = vi.fn();
    attachClipboardCopyHandler(terminal as any, undefined, writeToPty);

    const result = terminal.simulateKey({ ctrlKey: true, key: 'v', type: 'keydown' });

    expect(result).toBe(true);
    expect(writeToPty).not.toHaveBeenCalled();
  });

  it.each([
    ['ArrowLeft', '\x01'],
    ['ArrowRight', '\x05'],
  ])('sends line motion for Cmd+%s on keydown', (key, seq) => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    const preventDefault = vi.fn();
    const result = terminal.simulateKey({ metaKey: true, key, type: 'keydown', preventDefault });

    expect(result).toBe(false);
    expect(preventDefault).toHaveBeenCalled();
    expect(terminal.input).toHaveBeenCalledWith(seq);
  });

  it('suppresses Cmd+Arrow keyup without sending input', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ metaKey: true, key: 'ArrowLeft', type: 'keyup', preventDefault: vi.fn() });

    expect(result).toBe(false);
    expect(terminal.input).not.toHaveBeenCalled();
  });

  it('leaves Shift+Cmd+Arrow to xterm', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ metaKey: true, shiftKey: true, key: 'ArrowLeft', type: 'keydown' });

    expect(result).toBe(true);
    expect(terminal.input).not.toHaveBeenCalled();
  });
});

describe('attachClipboardCopyHandler (Linux)', () => {
  beforeEach(() => {
    stubPlatform('Linux x86_64');
    mockPlatform.isMac = false;
    mockPlatform.isWin = false;
  });

  it('does not remap Meta+Arrow off macOS', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ metaKey: true, key: 'ArrowLeft', type: 'keydown' });

    expect(result).toBe(true);
    expect(terminal.input).not.toHaveBeenCalled();
  });
});

describe('attachClipboardCopyHandler (Windows)', () => {
  beforeEach(() => {
    stubPlatform('Win32');
    mockPlatform.isMac = false;
    mockPlatform.isWin = true;
  });

  it('Ctrl+C copies selection and returns false', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    terminal.setSelection('selected text');
    const result = terminal.simulateKey({ ctrlKey: true, key: 'c', type: 'keydown' });

    expect(result).toBe(false);
    expect(mockVibeyardClipboardWrite).toHaveBeenCalledWith('selected text', 'explicit');
    expect(mockClipboardWrite).not.toHaveBeenCalled();
  });

  it('Ctrl+C without selection returns true (SIGINT passthrough)', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    terminal.setSelection('');
    const result = terminal.simulateKey({ ctrlKey: true, key: 'c', type: 'keydown' });

    expect(result).toBe(true);
    expect(mockVibeyardClipboardWrite).not.toHaveBeenCalled();
  });

  it('Ctrl+C does not copy on keyup', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    terminal.setSelection('text');
    const result = terminal.simulateKey({ ctrlKey: true, key: 'c', type: 'keyup' });

    expect(result).toBe(false);
    expect(mockVibeyardClipboardWrite).not.toHaveBeenCalled();
  });

  it('Ctrl+V returns false and pastes clipboard to PTY', async () => {
    const terminal = new FakeTerminal();
    const writeToPty = vi.fn();
    mockClipboardRead.mockResolvedValue('pasted text');
    attachClipboardCopyHandler(terminal as any, undefined, writeToPty);

    const result = terminal.simulateKey({ ctrlKey: true, key: 'v', type: 'keydown', preventDefault: vi.fn() });

    expect(result).toBe(false);
    await vi.waitFor(() => expect(writeToPty).toHaveBeenCalledWith('pasted text'));
  });

  it('Ctrl+V calls preventDefault to suppress native paste event', () => {
    const terminal = new FakeTerminal();
    const writeToPty = vi.fn();
    const preventDefault = vi.fn();
    mockClipboardRead.mockResolvedValue('text');
    attachClipboardCopyHandler(terminal as any, undefined, writeToPty);

    terminal.simulateKey({ ctrlKey: true, key: 'v', type: 'keydown', preventDefault });

    expect(preventDefault).toHaveBeenCalled();
  });

  it('Ctrl+V wraps text in bracketed paste escapes when mode is enabled', async () => {
    const terminal = new FakeTerminal();
    terminal.modes.bracketedPasteMode = true;
    const writeToPty = vi.fn();
    mockClipboardRead.mockResolvedValue('pasted');
    attachClipboardCopyHandler(terminal as any, undefined, writeToPty);

    terminal.simulateKey({ ctrlKey: true, key: 'v', type: 'keydown', preventDefault: vi.fn() });

    await vi.waitFor(() => expect(writeToPty).toHaveBeenCalledWith('\x1b[200~pasted\x1b[201~'));
  });

  it('Ctrl+V does not paste empty clipboard', async () => {
    const terminal = new FakeTerminal();
    const writeToPty = vi.fn();
    mockClipboardRead.mockResolvedValue('');
    attachClipboardCopyHandler(terminal as any, undefined, writeToPty);

    terminal.simulateKey({ ctrlKey: true, key: 'v', type: 'keydown', preventDefault: vi.fn() });

    await Promise.resolve();
    expect(writeToPty).not.toHaveBeenCalled();
  });

  it('Ctrl+V without writeToPty falls through to default', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ ctrlKey: true, key: 'v', type: 'keydown' });

    expect(result).toBe(true);
  });

  it('Ctrl+V does not call writeToPty on keyup', async () => {
    const terminal = new FakeTerminal();
    const writeToPty = vi.fn();
    mockClipboardRead.mockResolvedValue('text');
    attachClipboardCopyHandler(terminal as any, undefined, writeToPty);

    terminal.simulateKey({ ctrlKey: true, key: 'v', type: 'keyup', preventDefault: vi.fn() });

    await Promise.resolve();
    expect(writeToPty).not.toHaveBeenCalled();
  });

  it('Ctrl+Shift+C still works for copy', () => {
    const terminal = new FakeTerminal();
    attachClipboardCopyHandler(terminal as any);

    terminal.setSelection('shift-copy');
    const result = terminal.simulateKey({ ctrlKey: true, shiftKey: true, key: 'C', type: 'keydown' });

    expect(result).toBe(false);
    expect(mockVibeyardClipboardWrite).toHaveBeenCalledWith('shift-copy', 'explicit');
    expect(mockClipboardWrite).not.toHaveBeenCalled();
  });
});

describe('attachClipboardCopyHandler app shortcut suppression', () => {
  beforeEach(() => {
    stubPlatform('Win32');
    mockPlatform.isMac = false;
    mockPlatform.isWin = true;
  });

  it('returns false when key matches a registered app shortcut', () => {
    const terminal = new FakeTerminal();
    mockMatchesAnyShortcut.mockReturnValue(true);
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ ctrlKey: true, key: 'j', type: 'keydown' });

    expect(result).toBe(false);
  });

  it('falls through to default when key does not match any shortcut', () => {
    const terminal = new FakeTerminal();
    mockMatchesAnyShortcut.mockReturnValue(false);
    attachClipboardCopyHandler(terminal as any);

    const result = terminal.simulateKey({ key: 'a', type: 'keydown' });

    expect(result).toBe(true);
  });
});

describe('attachCopyOnSelect', () => {
  it('does not write to clipboard when copyOnSelect preference is off', () => {
    const terminal = new FakeTerminal();
    attachCopyOnSelect(terminal as any);

    terminal.setSelection('hello');
    terminal.fireSelectionChange();

    expect(mockVibeyardClipboardWrite).not.toHaveBeenCalled();
  });

  it('writes selection to clipboard when copyOnSelect is on and selection is non-empty', () => {
    mockPreferences.copyOnSelect = true;
    const terminal = new FakeTerminal();
    attachCopyOnSelect(terminal as any);

    terminal.setSelection('selected');
    terminal.fireSelectionChange();

    expect(mockVibeyardClipboardWrite).toHaveBeenCalledWith('selected', 'selection');
    expect(mockClipboardWrite).not.toHaveBeenCalled();
  });

  it('does not write to clipboard when copyOnSelect is on but selection is empty', () => {
    mockPreferences.copyOnSelect = true;
    const terminal = new FakeTerminal();
    attachCopyOnSelect(terminal as any);

    terminal.setSelection('');
    terminal.fireSelectionChange();

    expect(mockVibeyardClipboardWrite).not.toHaveBeenCalled();
  });
});

describe('initTerminalRenderer', () => {
  const makeTerminal = () => ({ loadAddon: vi.fn() });

  beforeEach(() => {
    webglState.shouldThrow = false;
    webglState.lastInstance = null;
    mockPreferences.bidiTextEnabled = false;
    mockPreferences.terminalBackgroundMode = 'none';
    resetRendererRegistry();
  });

  it('loads the addon and subscribes to onContextLoss', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);

    expect(terminal.loadAddon).toHaveBeenCalledTimes(1);
    expect(webglState.lastInstance).not.toBeNull();
  });

  it('context loss disposes the addon and never re-creates it', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);

    webglState.lastInstance!.fireContextLoss();
    expect(webglState.lastInstance!.dispose).toHaveBeenCalledTimes(1);

    // Re-creating a context on a terminal whose GPU context just died is how
    // you lose the next one too, so the fallback is one-way.
    syncTerminalRenderers();
    expect(terminal.loadAddon).toHaveBeenCalledTimes(1);
  });

  it('falls back silently when WebGL is unavailable, and does not retry', () => {
    webglState.shouldThrow = true;
    const terminal = makeTerminal();

    expect(() => initTerminalRenderer(terminal as any)).not.toThrow();
    expect(terminal.loadAddon).not.toHaveBeenCalled();

    webglState.shouldThrow = false;
    syncTerminalRenderers();
    expect(terminal.loadAddon).not.toHaveBeenCalled();
  });

  it('skips WebGL entirely when bidi text is enabled', () => {
    mockPreferences.bidiTextEnabled = true;
    const terminal = makeTerminal();

    initTerminalRenderer(terminal as any);

    expect(terminal.loadAddon).not.toHaveBeenCalled();
    expect(webglState.lastInstance).toBeNull();
  });

  it('disposes WebGL when bidi text is turned on, and reloads when turned off', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);
    const first = webglState.lastInstance!;

    mockPreferences.bidiTextEnabled = true;
    syncTerminalRenderers();
    expect(first.dispose).toHaveBeenCalledTimes(1);

    mockPreferences.bidiTextEnabled = false;
    syncTerminalRenderers();
    expect(terminal.loadAddon).toHaveBeenCalledTimes(2);
    expect(webglState.lastInstance).not.toBe(first);
  });

  it('re-syncing an unchanged preference is a no-op', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);

    syncTerminalRenderers();
    syncTerminalRenderers();

    expect(terminal.loadAddon).toHaveBeenCalledTimes(1);
    expect(webglState.lastInstance!.dispose).not.toHaveBeenCalled();
  });

  it('stops tracking a terminal once its pane releases it', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);
    const addon = webglState.lastInstance!;

    releaseTerminalRenderer(terminal as any);
    expect(addon.dispose).toHaveBeenCalledTimes(1);

    // Released terminals are gone from the registry, so a later sweep skips them.
    mockPreferences.bidiTextEnabled = true;
    syncTerminalRenderers();
    expect(addon.dispose).toHaveBeenCalledTimes(1);
    expect(terminal.loadAddon).toHaveBeenCalledTimes(1);
  });
});

describe('terminal backdrop renderer + surface', () => {
  // WebGL paints every cell background opaque, so a backdrop needs the DOM
  // renderer and a translucent theme background on every open terminal.
  const makeTerminal = () => ({ loadAddon: vi.fn(), options: {} as { theme?: { background?: string } } });
  const prefs = (p: Partial<Preferences>) => ({ ...mockPreferences, ...p }) as unknown as Preferences;

  beforeEach(() => {
    webglState.shouldThrow = false;
    webglState.lastInstance = null;
    mockPreferences.bidiTextEnabled = false;
    mockPreferences.terminalBackgroundMode = 'none';
    resetRendererRegistry();
  });

  it('skips WebGL at open while a backdrop is active', () => {
    mockPreferences.terminalBackgroundMode = 'preset';
    const terminal = makeTerminal();

    initTerminalRenderer(terminal as any);

    expect(terminal.loadAddon).not.toHaveBeenCalled();
  });

  it('disposes WebGL when a backdrop is turned on, and reloads when turned off', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);
    const first = webglState.lastInstance!;

    mockPreferences.terminalBackgroundMode = 'preset';
    syncTerminalRenderers();
    expect(first.dispose).toHaveBeenCalledTimes(1);

    mockPreferences.terminalBackgroundMode = 'none';
    syncTerminalRenderers();
    expect(terminal.loadAddon).toHaveBeenCalledTimes(2);
  });

  it('keeps the DOM renderer for bidi text after the backdrop is turned off', () => {
    mockPreferences.bidiTextEnabled = true;
    mockPreferences.terminalBackgroundMode = 'preset';
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);

    mockPreferences.terminalBackgroundMode = 'none';
    syncTerminalRenderers();

    expect(terminal.loadAddon).not.toHaveBeenCalled();
  });

  it('refreshTerminalSurfaces previews unsaved preferences on open terminals', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);
    const addon = webglState.lastInstance!;

    // Saved preferences still say "no backdrop"; the preview must not need them.
    refreshTerminalSurfaces(prefs({ terminalBackgroundMode: 'preset', terminalBackgroundSurfaceAlpha: 0.4 }));

    expect(addon.dispose).toHaveBeenCalledTimes(1);
    expect(terminal.options.theme!.background).toBe('rgba(0,0,0,0.4)');
  });

  it('refreshTerminalSurfaces restores the opaque theme and WebGL when the preview is reverted', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);
    refreshTerminalSurfaces(prefs({ terminalBackgroundMode: 'preset' }));

    refreshTerminalSurfaces(prefs({ terminalBackgroundMode: 'none' }));

    expect(terminal.options.theme).toEqual(getTerminalTheme('dark'));
    expect(terminal.loadAddon).toHaveBeenCalledTimes(2);
  });

  it('uses the light theme background for the translucent surface', () => {
    const terminal = makeTerminal();
    initTerminalRenderer(terminal as any);

    refreshTerminalSurfaces(prefs({ theme: 'light', terminalBackgroundMode: 'preset', terminalBackgroundSurfaceAlpha: 0.5 }));

    const lightBg = getTerminalTheme('light').background!;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(lightBg.slice(i, i + 2), 16));
    expect(terminal.options.theme!.background).toBe(`rgba(${r},${g},${b},0.5)`);
  });
});

describe('collapseArmedTextareaOnContextMenu', () => {
  // xterm parks the selection in its hidden textarea on right-click so a native
  // context-menu Copy can serialize it — the path that corrupts non-Latin text.
  it("collapses the selection xterm armed in its hidden textarea", () => {
    const terminal = new FakeTerminal();
    terminal.open();
    collapseArmedTextareaOnContextMenu(terminal as any);
    terminal.textarea!.value = 'Проверка';

    terminal.fireContextMenu();

    expect(terminal.textarea!.selectionRange).toEqual([0, 0]);
  });

  // xterm's IME CompositionHelper reads textarea.value back in a deferred
  // callback; wiping it would drop a candidate mid-composition.
  it('leaves the textarea contents intact for an in-flight IME composition', () => {
    const terminal = new FakeTerminal();
    terminal.open();
    collapseArmedTextareaOnContextMenu(terminal as any);
    terminal.textarea!.value = '你好';

    terminal.fireContextMenu();

    expect(terminal.textarea!.value).toBe('你好');
  });

  it('is a no-op for a terminal that was never opened', () => {
    expect(() => collapseArmedTextareaOnContextMenu(new FakeTerminal() as any)).not.toThrow();
  });
});
