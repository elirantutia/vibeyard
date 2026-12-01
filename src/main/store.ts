import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { PersistedState, Preferences, Profile } from '../shared/types';

export type { SessionRecord, ProjectRecord, Preferences, PersistedState } from '../shared/types';

const STATE_DIR = path.join(os.homedir(), '.vibeyard');
const STATE_FILE = path.join(STATE_DIR, 'state.json');

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function defaultState(): PersistedState {
  return {
    version: 1,
    projects: [],
    activeProjectId: null,
    preferences: { soundOnSessionWaiting: true, notificationsDesktop: true, debugMode: false, sessionHistoryEnabled: true, insightsEnabled: true, autoTitleEnabled: true, confirmCloseWorkingSession: true, externalControlEnabled: false, locale: 'en' },
    appearanceProfiles: [],
    activeAppearanceProfileId: null,
  };
}

export function loadState(): PersistedState {
  // Saves are debounced, so while one is pending the file is behind what was
  // last saved; reading the file then would drop that save.
  if (saveTimer && lastState) return structuredClone(lastState);
  for (const file of [STATE_FILE, STATE_FILE + '.tmp']) {
    try {
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed.version !== 1) continue;
      if (file !== STATE_FILE) {
        console.warn('Recovered state from temp file');
      }
      return parsed;
    } catch {
      continue;
    }
  }
  console.warn('No valid state file found, using defaults');
  return defaultState();
}

export function saveState(state: PersistedState): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
  }
  lastState = state;
  saveTimer = setTimeout(() => {
    writeStateAtomically(state);
    saveTimer = null;
  }, 300);
}

let lastState: PersistedState | null = null;

/**
 * Save a state sent by the renderer. The statusLine consent preferences are
 * written only by the main process, but the renderer saves the whole state it
 * loaded at startup, so they are taken from the current state instead or the
 * renderer's next save would roll them back to their launch-time values.
 */
export function saveRendererState(state: PersistedState): void {
  const current = (lastState ?? loadState()).preferences;
  state.preferences.statusLineConsent = current.statusLineConsent;
  state.preferences.statusLineConsentCommand = current.statusLineConsentCommand;
  state.preferences.statusLineConsentByDir = consentOfLiveProfiles(current.statusLineConsentByDir, state.profiles);
  saveState(state);
}

/**
 * Key of a config dir in `preferences.statusLineConsentByDir`. Lives here, not
 * in settings-guard (which writes the keys), so the pruning below uses the
 * same rule without an import cycle.
 */
export function consentDirKey(configDir: string): string {
  return path.resolve(configDir);
}

/**
 * Drops consent recorded for config dirs no profile uses anymore. The renderer
 * owns the profile list but cannot clear these prefs (see above), so a removed
 * profile's entry is pruned here, on the renderer's next save.
 */
function consentOfLiveProfiles(
  byDir: Preferences['statusLineConsentByDir'],
  profiles: Profile[] | undefined,
): Preferences['statusLineConsentByDir'] {
  if (!byDir) return byDir;
  const liveDirs = new Set((profiles ?? []).map((p) => consentDirKey(p.configDir)));
  return Object.fromEntries(Object.entries(byDir).filter(([dir]) => liveDirs.has(dir)));
}

export function flushState(): void {
  if (lastState) {
    saveStateSync(lastState);
  }
}

export function saveStateSync(state: PersistedState): void {
  writeStateAtomically(state);
}

function writeStateAtomically(state: PersistedState): void {
  try {
    if (!fs.existsSync(STATE_DIR)) {
      fs.mkdirSync(STATE_DIR, { recursive: true });
    }
    const tmpFile = STATE_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.error('Failed to save state:', err);
  }
}
