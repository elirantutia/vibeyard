import { vi } from 'vitest';

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  mkdirSync: vi.fn(),
}));

vi.mock('os', () => ({
  homedir: () => '/mock/home',
}));

import * as fs from 'fs';
import * as path from 'path';
import { loadState, saveState, saveRendererState, flushState, saveStateSync } from './store';
import type { PersistedState } from './store';
import type { Profile } from '../shared/types';

const mockExistsSync = vi.mocked(fs.existsSync);
const mockReadFileSync = vi.mocked(fs.readFileSync);
const mockWriteFileSync = vi.mocked(fs.writeFileSync);
const mockMkdirSync = vi.mocked(fs.mkdirSync);

const DEFAULT_STATE: PersistedState = {
  version: 1,
  projects: [],
  activeProjectId: null,
  preferences: { soundOnSessionWaiting: true, notificationsDesktop: true, debugMode: false, sessionHistoryEnabled: true, insightsEnabled: true, autoTitleEnabled: true, confirmCloseWorkingSession: true, externalControlEnabled: false, locale: 'en' },
  appearanceProfiles: [],
  activeAppearanceProfileId: null,
};

// Consent keys are resolved paths (settings-guard's profileConsentKey).
const WORK_DIR = path.resolve('/home/u/.claude-work');

function profileAt(configDir: string): Profile {
  return { id: configDir, name: 'p', providerId: 'claude', configDir, managed: false, createdAt: 0 };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('loadState', () => {
  it('returns default state when file does not exist', () => {
    mockExistsSync.mockReturnValue(false);
    expect(loadState()).toEqual(DEFAULT_STATE);
  });

  it('parses valid JSON', () => {
    const state: PersistedState = {
      version: 1,
      projects: [{ id: 'p1', name: 'Test', path: '/test', sessions: [], activeSessionId: null, layout: { mode: 'tabs', splitPanes: [], splitDirection: 'horizontal' } }],
      activeProjectId: 'p1',
      preferences: { soundOnSessionWaiting: true },
    };
    mockExistsSync.mockReturnValue(true);
    mockReadFileSync.mockReturnValue(JSON.stringify(state));
    expect(loadState()).toEqual(state);
  });

  it('returns default state on invalid JSON', () => {
    mockExistsSync.mockReturnValue(true);
    mockReadFileSync.mockReturnValue('not json');
    expect(loadState()).toEqual(DEFAULT_STATE);
  });

  it('returns default state on wrong version', () => {
    mockExistsSync.mockReturnValue(true);
    mockReadFileSync.mockReturnValue(JSON.stringify({ version: 99 }));
    expect(loadState()).toEqual(DEFAULT_STATE);
  });
});

describe('saveState', () => {
  it('debounces writes by 300ms', () => {
    saveState(DEFAULT_STATE);
    expect(mockWriteFileSync).not.toHaveBeenCalled();

    vi.advanceTimersByTime(299);
    expect(mockWriteFileSync).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(mockWriteFileSync).toHaveBeenCalledOnce();
  });

  it('resets timer on rapid calls', () => {
    saveState(DEFAULT_STATE);
    vi.advanceTimersByTime(200);

    const updated = { ...DEFAULT_STATE, activeProjectId: 'p1' };
    saveState(updated);
    vi.advanceTimersByTime(300);

    expect(mockWriteFileSync).toHaveBeenCalledOnce();
    const written = JSON.parse(String(mockWriteFileSync.mock.calls[0][1]));
    expect(written.activeProjectId).toBe('p1');
  });

  it('creates directory if needed', () => {
    mockExistsSync.mockReturnValue(false);
    saveState(DEFAULT_STATE);
    vi.advanceTimersByTime(300);

    expect(mockMkdirSync).toHaveBeenCalledWith(
      expect.stringContaining('.vibeyard'),
      { recursive: true },
    );
  });
});

describe('saveStateSync', () => {
  it('writes immediately without debounce', () => {
    saveStateSync(DEFAULT_STATE);
    expect(mockWriteFileSync).toHaveBeenCalledOnce();
  });
});

describe('flushState', () => {
  it('writes pending state immediately', () => {
    saveState(DEFAULT_STATE);
    flushState();
    expect(mockWriteFileSync).toHaveBeenCalledOnce();
  });
});


describe('pending saves', () => {
  beforeEach(() => {
    mockExistsSync.mockReturnValue(true);
    mockReadFileSync.mockReturnValue(JSON.stringify(DEFAULT_STATE));
  });

  it('loadState returns a save that is not written to disk yet', () => {
    saveState({ ...DEFAULT_STATE, activeProjectId: 'p1' });

    expect(loadState().activeProjectId).toBe('p1');
    vi.advanceTimersByTime(300);
  });

  it('loadState returns a copy of the pending state', () => {
    saveState({ ...DEFAULT_STATE, activeProjectId: 'p1' });

    loadState().activeProjectId = 'changed';

    expect(loadState().activeProjectId).toBe('p1');
    vi.advanceTimersByTime(300);
  });

  it('saveRendererState keeps the statusLine consent written by the main process', () => {
    const byDir = { [WORK_DIR]: { consent: 'declined' as const, command: '/bin/other' } };
    saveState({
      ...DEFAULT_STATE,
      preferences: { ...DEFAULT_STATE.preferences, statusLineConsent: 'granted', statusLineConsentCommand: '/bin/x', statusLineConsentByDir: byDir },
    });

    saveRendererState({
      ...DEFAULT_STATE,
      activeProjectId: 'p2',
      profiles: [profileAt(WORK_DIR)],
      preferences: { ...DEFAULT_STATE.preferences, debugMode: true },
    });
    vi.advanceTimersByTime(300);

    const written = JSON.parse(String(mockWriteFileSync.mock.calls.at(-1)![1]));
    expect(written.activeProjectId).toBe('p2');
    expect(written.preferences.debugMode).toBe(true);
    expect(written.preferences.statusLineConsent).toBe('granted');
    expect(written.preferences.statusLineConsentCommand).toBe('/bin/x');
    expect(written.preferences.statusLineConsentByDir).toEqual(byDir);
  });

  it('saveRendererState drops the statusLine consent of a removed profile', () => {
    const personalDir = path.resolve('/home/u/.claude-personal');
    const record = { consent: 'granted' as const, command: '/bin/other' };
    saveState({
      ...DEFAULT_STATE,
      preferences: { ...DEFAULT_STATE.preferences, statusLineConsentByDir: { [WORK_DIR]: record, [personalDir]: record } },
    });

    saveRendererState({ ...DEFAULT_STATE, profiles: [profileAt(personalDir)] });
    vi.advanceTimersByTime(300);

    const written = JSON.parse(String(mockWriteFileSync.mock.calls.at(-1)![1]));
    expect(written.preferences.statusLineConsentByDir).toEqual({ [personalDir]: record });
  });
});
