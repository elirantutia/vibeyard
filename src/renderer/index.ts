import { appState } from './state.js';
import { initSidebar, promptNewProject } from './components/sidebar.js';
import { initTabBar } from './components/tab-bar.js';
import { initSplitLayout } from './components/split-layout.js';
import { initKeybindings } from './keybindings.js';
import { handlePtyData, destroyTerminal, updateCostDisplay, updateContextDisplay, applyThemeToAllTerminals, applyFontSizeToAllTerminals, refreshCostDisplays, rateLimitAccountKey } from './components/terminal-pane.js';
import { setIdle, setHookStatus, notifyInterrupt, setBackgroundTasks } from './session-activity.js';
import { parseCost, setCostData, onChange as onCostChange } from './session-cost.js';
import { applyCliSessionName } from './session-title.js';
import { setContextData, onChange as onContextChange } from './session-context.js';
import { setRateLimits, onChange as onRateLimitsChange } from './account-rate-limits.js';
import { initNotificationSound } from './notification-sound.js';
import { initNotificationDesktop } from './notification-desktop.js';
import { init as initSessionUnread } from './session-unread.js';
import { init as initGithubUnread } from './github-unread.js';
import { initProjectTerminal, handleShellPtyData, handleShellPtyExit, isShellSessionId, applyThemeToAllShells, applyFontSizeToAllShells } from './components/project-terminal.js';
import { syncTerminalRenderers } from './components/terminal-utils.js';
import { startPolling as startGitPolling } from './git-status.js';
import { initDebugPanel, logDebugEvent } from './components/debug-panel.js';
import { initGitPanel } from './components/git-panel.js';
import { initActiveSessions } from './components/active-sessions-panel.js';
import { disconnectInspector } from './components/mcp-inspector.js';
import { initUpdateBanner } from './components/update-banner.js';
import { initSessionHistory } from './components/session-history.js';
import { captureInitialContext } from './session-insights.js';
import { initInsightAlert } from './components/insight-alert.js';
import { initCtlBridge } from './ctl-bridge.js';
import { initToolDetector } from './tools/missing-tool-detector.js';
import { initToolAlert } from './components/tool-alert.js';
import { initLargeFileDetector } from './tools/large-file-detector.js';
import { initLargeFileAlert } from './components/large-file-alert.js';
import { initSettingsGuard } from './components/settings-guard-ui.js';
import { checkWhatsNew } from './components/whats-new-dialog.js';
import { initShareManager, forwardPtyData, endShare, cleanupAllShares } from './sharing/share-manager.js';
import { isSharing } from './sharing/peer-host.js';
import { checkStarPrompt } from './components/star-prompt-dialog.js';
import { addEvents as addInspectorEvents } from './session-inspector-state.js';
import type { InspectorEvent } from '../shared/types.js';
import { getContext } from './session-context.js';
import { initSessionInspector } from './components/session-inspector.js';
import { initFilePrompt } from './components/file-prompt.js';
import { applyThemeToAllRemoteTerminals, applyFontSizeToAllRemoteTerminals } from './components/remote-terminal-pane.js';
import { loadProviderMetas } from './provider-availability.js';
import { setLocale as setI18nLocale, getLocale } from './i18n.js';
import { resolveSystemLocale } from './system-locale.js';
import { rerenderOpenPreferencesModal } from './components/preferences-modal.js';
import type { Locale } from '../shared/types.js';

function initI18n(): void {
  const saved = appState.preferences.locale;
  const initial: Locale = saved ?? resolveSystemLocale(navigator.language);
  setI18nLocale(initial);
  document.documentElement.lang = initial;
  // Persist the resolved locale on first launch so subsequent runs reuse it.
  if (!saved) {
    appState.setPreference('locale', initial);
  }
}
import { initBoard } from './components/board/board-view.js';
import { initBoardSessionSync } from './board-session-sync.js';
import { initTeamView } from './components/team/team-view.js';
import { getZoomFactor } from './zoom.js';
import { getEffectiveTerminalFontSize } from './terminal-font-size.js';
import { confirmAppClose } from './session-close.js';

let isQuitting = false;
window.vibeyard.app.onQuitting(() => {
  isQuitting = true;
  cleanupAllShares();
});

window.vibeyard.app.onConfirmClose(() => {
  confirmAppClose(() => window.vibeyard.app.closeConfirmed());
});

async function main(): Promise<void> {
  // Wire PTY data/exit events from main process
  window.vibeyard.pty.onData((sessionId, data) => {
    if (isShellSessionId(sessionId)) {
      handleShellPtyData(sessionId, data);
    } else if (!isMcpSession(sessionId)) {
      handlePtyData(sessionId, data);
      parseCost(sessionId, data);
      if (data.includes('Interrupted')) {
        notifyInterrupt(sessionId);
      }
      // Forward to P2P share if active
      if (isSharing(sessionId)) {
        forwardPtyData(sessionId, data);
      }
    }
  });

  window.vibeyard.session.onSessionName((sessionId, name, cliSessionId) => {
    if (!appState.hasSession(sessionId)) return;
    logDebugEvent('sessionName', sessionId, name);
    applyCliSessionName(sessionId, name, cliSessionId);
  });

  window.vibeyard.session.onCostData((sessionId, costData) => {
    if (!appState.hasSession(sessionId)) return;
    logDebugEvent('costData', sessionId, costData);
    setCostData(sessionId, costData);
    const accountKey = rateLimitAccountKey(sessionId);
    if (accountKey !== null) setRateLimits(accountKey, costData.rate_limits);
    const contextBefore = getContext(sessionId);
    setContextData(sessionId, costData.context_window);
    captureInitialContext(sessionId, costData.context_window);

    // Bridge cost/context into inspector events so Costs & Context tabs work.
    // Only emit when context actually changed (avoids filling the event buffer with duplicates).
    const contextAfter = getContext(sessionId);
    if (contextAfter && contextAfter !== contextBefore) {
      const syntheticEvent: InspectorEvent = {
        type: 'status_update',
        timestamp: Date.now(),
        hookEvent: 'StatusLine',
        cost_snapshot: {
          total_cost_usd: costData.cost.total_cost_usd ?? 0,
          total_duration_ms: costData.cost.total_duration_ms ?? 0,
        },
        context_snapshot: {
          total_tokens: contextAfter.totalTokens,
          context_window_size: contextAfter.contextWindowSize,
          used_percentage: contextAfter.usedPercentage,
        },
      };
      addInspectorEvents(sessionId, [syntheticEvent]);
    }
  });

  // Limits are per account: one tab's report repaints every tab on that profile.
  onRateLimitsChange(refreshCostDisplays);

  onCostChange((sessionId, cost) => {
    updateCostDisplay(sessionId, cost);
    appState.updateSessionCost(sessionId, cost);
  });

  onContextChange((sessionId, info) => {
    updateContextDisplay(sessionId, info);
    appState.updateSessionContext(sessionId, info);
  });

  window.vibeyard.session.onHookStatus((sessionId, status, hookName) => {
    if (!appState.hasSession(sessionId)) return;
    logDebugEvent('hookStatus', sessionId, hookName ? `${hookName}: ${status}` : status);
    setHookStatus(sessionId, status, hookName);
  });

  window.vibeyard.session.onBackgroundTasks((sessionId, tasks) => {
    if (!appState.hasSession(sessionId)) return;
    logDebugEvent('backgroundTasks', sessionId, { count: tasks.length });
    setBackgroundTasks(sessionId, tasks);
  });

  window.vibeyard.session.onInspectorEvents((sessionId, events) => {
    if (!appState.hasSession(sessionId)) return;
    logDebugEvent('inspectorEvents', sessionId, { count: events.length });
    addInspectorEvents(sessionId, events);
  });

  window.vibeyard.session.onCliSessionId((sessionId, cliSessionId) => {
    logDebugEvent('cliSessionId', sessionId, cliSessionId);
    // Find the project containing this session and persist the CLI session ID
    const project = appState.projects.find(p => p.sessions.some(s => s.id === sessionId));
    if (project) {
      appState.updateSessionCliId(project.id, sessionId, cliSessionId);
    }
  });

  window.vibeyard.pty.onExit((sessionId, exitCode) => {
    logDebugEvent('ptyExit', sessionId, { exitCode });
    if (isShellSessionId(sessionId)) {
      handleShellPtyExit(sessionId, exitCode);
    } else if (!isMcpSession(sessionId) && !isQuitting) {
      // End any active P2P share for this session
      if (isSharing(sessionId)) {
        endShare(sessionId);
      }
      // Auto-close the session when CLI exits (skip during app quit to preserve session state)
      const project = appState.projects.find(p => p.sessions.some(s => s.id === sessionId));
      if (project) {
        destroyTerminal(sessionId);
        appState.removeSession(project.id, sessionId);
      }
    }
  });

  // Load provider metadata before components so capabilities are available synchronously
  await loadProviderMetas();

  // Initialize components
  initSessionUnread();
  initGithubUnread();
  initSidebar();
  initTabBar();
  initSplitLayout();
  initKeybindings();
  initNotificationSound();
  initNotificationDesktop();
  initProjectTerminal();
  initDebugPanel();
  initGitPanel();
  initActiveSessions();
  initSessionHistory();
  initUpdateBanner();
  initInsightAlert();
  initToolDetector();
  initToolAlert();
  initLargeFileDetector();
  initLargeFileAlert();
  initSettingsGuard();
  initShareManager();
  initSessionInspector();
  initBoard();
  initBoardSessionSync();
  initTeamView();
  initFilePrompt();
  startGitPolling();

  function isMcpSession(sessionId: string): boolean {
    for (const project of appState.projects) {
      const session = project.sessions.find(s => s.id === sessionId);
      if (session) return session.type === 'mcp-inspector';
    }
    return false;
  }

  // Log AppState events to debug panel
  const stateEvents = [
    'project-added', 'project-removed', 'project-changed',
    'session-added', 'session-removed', 'session-changed',
    'layout-changed', 'history-changed', 'insights-changed', 'state-loaded',
  ] as const;
  for (const evt of stateEvents) {
    appState.on(evt as Parameters<typeof appState.on>[0], (data) => {
      logDebugEvent('stateEvent', evt, data);
    });
  }

  // Load persisted state
  await appState.load();

  // Initialize the UI locale before anything else renders strings.
  // Persisted choice wins; otherwise fall back to the OS language and persist
  // it so future launches start in the same locale.
  initI18n();
  initCtlBridge();

  // Apply theme from loaded preferences
  const initialTheme = appState.preferences.theme ?? 'dark';
  document.documentElement.dataset.theme = initialTheme;

  // Re-apply theme (and re-theme terminals) whenever preferences change.
  // Also handles locale change: re-translate the open preferences modal in
  // place. Out-of-modal strings (sidebar buttons, tab titles) stay English
  // until a follow-up PR translates them.
  let lastLocale = getLocale();
  let lastAutoTitle = appState.preferences.autoTitleEnabled;
  // New terminals read the font size at construction; existing ones are re-sized
  // only when the value actually changes, because a refit makes the CLI redraw.
  let lastTerminalFontSize = getEffectiveTerminalFontSize();
  appState.on('preferences-changed', () => {
    const terminalFontSize = getEffectiveTerminalFontSize();
    if (terminalFontSize !== lastTerminalFontSize) {
      lastTerminalFontSize = terminalFontSize;
      applyFontSizeToAllTerminals(terminalFontSize);
      applyFontSizeToAllShells(terminalFontSize);
      applyFontSizeToAllRemoteTerminals(terminalFontSize);
    }

    const theme = appState.preferences.theme ?? 'dark';
    document.documentElement.dataset.theme = theme;
    applyThemeToAllTerminals(theme);
    applyThemeToAllShells(theme);
    applyThemeToAllRemoteTerminals(theme);
    // One call covers session panes, project shells and remote panes — they all
    // register with the same renderer registry. Cheap when nothing changed: the
    // per-terminal sync early-returns on a renderer that already matches.
    syncTerminalRenderers();

    // Titles already on disk produce no new fs event (the hook writes only on
    // change), so re-enabling auto-naming needs an explicit replay.
    const autoTitle = appState.preferences.autoTitleEnabled;
    if (autoTitle && !lastAutoTitle) window.vibeyard.session.resyncStatus();
    lastAutoTitle = autoTitle;

    // Status-bar display prefs (usage limits) live in the cost cluster. Repainting
    // it is cheap and idempotent, so no per-pref change tracking.
    refreshCostDisplays();

    const newLocale = appState.preferences.locale;
    if (newLocale && newLocale !== lastLocale) {
      lastLocale = newLocale;
      setI18nLocale(newLocale);
      document.documentElement.lang = newLocale;
      rerenderOpenPreferencesModal();
    }
  });
  // Adding/removing a profile changes whether the status-line profile label is shown.
  appState.on('profiles-changed', () => refreshCostDisplays());

  const savedZoom = getZoomFactor();
  if (savedZoom !== 1.0) window.vibeyard.zoom.set(savedZoom);

  // Auto-open new project modal when no projects exist
  if (appState.projects.length === 0) {
    promptNewProject();
  }

  checkWhatsNew();
  checkStarPrompt();
}

main().catch(console.error);
