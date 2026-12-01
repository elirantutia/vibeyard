// Shared type definitions used across main, preload, and renderer processes.

import type { TeamDomain } from './team-config.js';

export const ZOOM_MIN = 0.75;
export const ZOOM_MAX = 2.0;

// --- Provider ---

export type ProviderId = 'claude' | 'codex' | 'copilot' | 'gemini';
export type PendingPromptTrigger = 'session-start' | 'first-output' | 'startup-arg';

/**
 * UI language tag. Defined here (rather than imported from `renderer/i18n.ts`)
 * because `shared/` is the lowest common denominator between main and
 * renderer; the renderer is the source of truth for the actual catalog.
 */
export type Locale = 'en' | 'zh-CN';

export interface CliProviderCapabilities {
  sessionResume: boolean;
  costTracking: boolean;
  contextWindow: boolean;
  hookStatus: boolean;
  configReading: boolean;
  shiftEnterNewline: boolean;
  pendingPromptTrigger: PendingPromptTrigger;
  planModeArg?: string;
  systemPromptInjection: boolean;
}

export interface CliProviderMeta {
  id: ProviderId;
  displayName: string;
  binaryName: string;
  capabilities: CliProviderCapabilities;
  defaultContextWindowSize: number;
}

// --- Git ---

export interface GitWorktree {
  path: string;
  head: string;
  branch: string | null;
  isBare: boolean;
}

export interface GitFileEntry {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';
  area: 'staged' | 'working' | 'untracked' | 'conflicted';
}

// --- Provider Config ---

export interface McpServer { name: string; url: string; status: string; scope: 'user' | 'project'; filePath: string }
export interface Agent { name: string; model: string; category: 'plugin' | 'built-in'; scope: 'user' | 'project'; filePath: string }
export interface Skill { name: string; description: string; scope: 'user' | 'project'; filePath: string }
export interface Command { name: string; description: string; scope: 'user' | 'project'; filePath: string }
export interface ProviderConfig { mcpServers: McpServer[]; agents: Agent[]; skills: Skill[]; commands: Command[] }
export type ClaudeConfig = ProviderConfig;

// --- Cost / Context (shared with renderer modules) ---

export interface CostInfo {
  totalCostUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalDurationMs: number;
  totalApiDurationMs: number;
  model?: string;
}

export interface ContextWindowInfo {
  totalTokens: number;
  contextWindowSize: number;
  usedPercentage: number;
}

// --- Session / State ---

export type SessionType =
  | 'mcp-inspector'
  | 'diff-viewer'
  | 'file-reader'
  | 'remote-terminal'
  | 'browser-tab'
  | 'project-tab'
  | 'kanban'
  | 'team';

export interface SessionRecord {
  id: string;
  name: string;
  type?: SessionType;
  providerId?: ProviderId;
  args?: string;
  /** Custom environment variables (raw `KEY=VALUE` lines) injected into the PTY on spawn. */
  envVars?: string;
  cliSessionId: string | null;
  mcpServerUrl?: string;
  diffFilePath?: string;
  diffArea?: string;
  worktreePath?: string;
  fileReaderPath?: string;
  fileReaderLine?: number;
  createdAt: string;
  userRenamed?: boolean;
  cost?: CostInfo;
  contextWindow?: ContextWindowInfo;
  remoteHostName?: string;
  shareMode?: 'readonly' | 'readwrite';
  browserTabUrl?: string;
  /** When true, the browser-tab webview uses an isolated partition that doesn't see imported cookies/passwords. */
  browserIsolated?: boolean;
  /** Persisted: identifies which TeamMember spawned this session, if any. */
  teamMemberId?: string;
  /** Persisted: id of the tab that created this session via external control (vibeyard-ctl). Grants that tab rename/close rights. */
  createdBy?: string;
  /** Persisted, sticky: which Profile backs this session's CLI config dir. Resume must reuse it. */
  profileId?: string;
  /** Transient: initial prompt to inject on first spawn. Not persisted. */
  pendingInitialPrompt?: string;
  /** Transient: system prompt to attach on first spawn. Not persisted (resume must not re-inject). */
  pendingSystemPrompt?: string;
  /** Transient: name passed as `claude --name` on first spawn (external new-session). Not persisted (resume keeps Claude's stored name). */
  pendingCliName?: string;
}

// --- Team ---

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  description?: string;
  domain?: TeamDomain;
  systemPrompt: string;
  source: 'predefined' | 'custom';
  sourceUrl?: string;
  createdAt: number;
  updatedAt: number;
  /** When true, member is mirrored as a CLI-provider agent file at ~/.<cli>/agents/<slug>.md. */
  installAsAgent?: boolean;
  /** Sticky slug assigned on first install; preserved across renames so the right file is removed. */
  agentSlug?: string;
}

export interface TeamData {
  members: TeamMember[];
  predefinedCache?: { fetchedAt: number; suggestions: TeamMember[] };
}

// --- CLI Provider Profiles ---

/**
 * A named CLI-provider profile backed by a separate config directory, injected
 * via the provider's config-dir env var (e.g. CLAUDE_CONFIG_DIR). Lets a user
 * isolate multiple licenses/logins (work vs personal). Currently only the
 * 'claude' provider injects it; the interface stays uniform for future providers.
 */
export interface Profile {
  id: string;
  name: string;
  providerId: ProviderId;
  /** Absolute, resolved config dir (managed under ~/.vibeyard/profiles/<id> or a custom path). */
  configDir: string;
  /** True when configDir is the auto-managed path; false when the user supplied a custom path. */
  managed: boolean;
  createdAt: number;
}

export interface ArchivedSession {
  id: string;
  name: string;
  providerId: ProviderId;
  cliSessionId: string | null;
  createdAt: string;
  closedAt: string;
  bookmarked?: boolean;
  teamMemberId?: string;
  /** Preserved so a resumed session reuses the same profile config dir (CLAUDE_CONFIG_DIR). */
  profileId?: string;
  cost: {
    totalCostUsd: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalDurationMs: number;
  } | null;
}

export interface InitialContextSnapshot {
  sessionId: string;
  timestamp: string;
  totalTokens: number;
  contextWindowSize: number;
  usedPercentage: number;
}

export interface DeepSearchResult {
  providerId: ProviderId;
  cliSessionId: string;
  projectSlug: string;
  projectCwd: string;
  snippet: string;
  score: number;
  /** Title derived from the first user message — fallback when Vibeyard has no name for this session. */
  derivedName?: string;
  /** Profile whose config dir holds this transcript, so resume reopens under the right CLAUDE_CONFIG_DIR. */
  profileId?: string;
}

/** Limits a deep search to one project's transcripts. */
export interface DeepSearchScope {
  projectPath: string;
  /** CLI session ids Vibeyard already ties to the project; in scope even if their transcript cwd differs. */
  cliSessionIds?: string[];
}

export interface ProjectInsightsData {
  initialContextSnapshots: InitialContextSnapshot[];
  dismissed: string[];
}

// --- Board ---

export type ColumnBehavior = 'inbox' | 'active' | 'terminal' | 'none';

export interface BoardColumn {
  id: string;
  title: string;
  order: number;
  behavior: ColumnBehavior;
  color?: string;
  locked?: boolean;
}

export interface BoardTask {
  id: string;
  title: string;
  prompt: string;
  notes?: string;
  columnId: string;
  order: number;
  sessionId?: string;
  cliSessionId?: string;
  providerId?: ProviderId;
  /** Profile (CLI config dir) to run this task under; falls back to project/global default when unset. */
  profileId?: string;
  planMode?: boolean;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface TagDefinition {
  name: string;
  color: string;
}

export interface BoardData {
  columns: BoardColumn[];
  tasks: BoardTask[];
  tags?: TagDefinition[];
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  sessions: SessionRecord[];
  activeSessionId: string | null;
  layout: {
    mode: 'tabs' | 'split' | 'swarm';
    splitPanes: string[];
    splitDirection: 'horizontal' | 'vertical';
  };
  board?: BoardData;
  sessionHistory?: ArchivedSession[];
  insights?: ProjectInsightsData;
  defaultArgs?: string;
  /** Default profile applied to new sessions in this project (overridden per-session). */
  defaultProfileId?: string;
  defaultEnv?: string;
  terminalPanelOpen?: boolean;
  terminalPanelHeight?: number;
  readiness?: ReadinessResult;
  readinessHistory?: ReadinessSnapshot[];
  overviewLayout?: OverviewLayout;
  githubLastSeen?: Record<string, string>;
}

// --- Overview Widgets ---

export type OverviewWidgetType =
  | 'readiness'
  | 'provider-tools'
  | 'github-prs'
  | 'github-issues'
  | 'team'
  | 'kanban'
  | 'sessions'
  | 'favorite-sessions'
  | 'usage-stats'
  | 'top-files-by-tokens';

export interface OverviewWidget {
  id: string;
  type: OverviewWidgetType;
  x: number;
  y: number;
  w: number;
  h: number;
  config?: Record<string, unknown>;
}

export interface OverviewLayout {
  gridVersion: 1;
  widgets: OverviewWidget[];
}

// --- GitHub ---

export interface GithubItem {
  number: number;
  title: string;
  state: 'open' | 'closed';
  user: { login: string; avatar_url: string } | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  /** Present on issues that are PRs (Issues API includes PRs); absent on real issues. */
  pull_request?: { url: string };
  /** Optional PR-only fields populated when fetching from /pulls. */
  draft?: boolean;
  merged_at?: string | null;
  comments?: number;
  labels?: { name: string; color: string }[];
}

export interface GithubFetchResult {
  ok: boolean;
  items?: GithubItem[];
  error?: string;
}

export interface GithubRepo {
  owner: string;
  repo: string;
}

export interface Preferences {
  soundOnSessionWaiting: boolean;
  notificationsDesktop: boolean;
  debugMode: boolean;
  sessionHistoryEnabled: boolean;
  insightsEnabled: boolean;
  autoTitleEnabled: boolean;
  confirmCloseWorkingSession: boolean;
  /** Allow tabs to control tabs via vibeyard-ctl. Off by default. */
  externalControlEnabled: boolean;
  zoomFactor?: number;
  defaultProvider?: ProviderId;
  /** UI language tag. See `Locale` for the supported set. */
  locale?: Locale;
  /** Global fallback profile applied when neither the session nor the project specifies one. */
  defaultProfileId?: string;
  statusLineConsent?: 'granted' | 'declined' | null;
  // The foreign statusLine command the user was asked about when they made
  // the consent decision. Used to detect new conflicts (different command)
  // vs the previously-acknowledged one.
  statusLineConsentCommand?: string | null;
  // Same decision for profile config dirs, keyed by resolved dir path. The
  // default ~/.claude keeps the two fields above so existing state needs no
  // migration.
  statusLineConsentByDir?: Record<string, StatusLineConsentRecord>;
  copyOnSelect?: boolean;
  /** Render terminals so RTL runs (Hebrew/Arabic) read in the right direction; see terminal-utils.ts. */
  bidiTextEnabled?: boolean;
  /** Show the plan usage limits (5-hour / 7-day, or gateway spend) in the session status bar. */
  showUsageLimits?: boolean;
  keybindings?: Record<string, string>;
  theme?: 'dark' | 'light';
  readinessExcludedProviders?: ProviderId[];
  sidebarViews?: {
    gitPanel: boolean;
    sessionHistory: boolean;
    discussions: boolean;
    fileTree: boolean;
    /** Show the global cross-project "Active Sessions" section in the sidebar. */
    activeSessions: boolean;
  };
  /**
   * Which live session statuses count as "active" for the global Active Sessions
   * sidebar section. Absent ⇒ the default set (working, input, completed).
   */
  activeSessionStatuses?: {
    working: boolean;
    waiting: boolean;
    input: boolean;
    completed: boolean;
  };
  /** Terminal backdrop (Appearance): background mode + preset/image + dim/surface alpha. */
  terminalBackgroundMode?: TerminalBackgroundMode;
  terminalBackgroundPresetId?: string;
  terminalBackgroundImagePath?: string | null;
  /** 0–1 strength of the scrim painted over the backdrop. */
  terminalBackgroundDim?: number;
  /** 0–1 opacity of the terminal surface over the backdrop. */
  terminalBackgroundSurfaceAlpha?: number;
  boardCardMetrics?: boolean;
  chromeImport?: ChromeImportSummary;
}

export type TerminalBackgroundMode = 'none' | 'preset' | 'custom';

/** Snapshot of the terminal backdrop fields, as stored in an appearance profile. */
export type TerminalBackdropPreferences = Pick<
  Preferences,
  | 'terminalBackgroundMode'
  | 'terminalBackgroundPresetId'
  | 'terminalBackgroundImagePath'
  | 'terminalBackgroundDim'
  | 'terminalBackgroundSurfaceAlpha'
>;

export interface AppearanceProfile {
  id: string;
  name: string;
  backdrop: TerminalBackdropPreferences;
}

/** Normalize optional preference fields into a full backdrop snapshot for profiles. */
export function terminalBackdropFromPreferences(p: Preferences): TerminalBackdropPreferences {
  return {
    terminalBackgroundMode: p.terminalBackgroundMode ?? 'none',
    terminalBackgroundPresetId: p.terminalBackgroundPresetId ?? 'metro',
    terminalBackgroundImagePath: p.terminalBackgroundImagePath ?? null,
    terminalBackgroundDim: p.terminalBackgroundDim ?? 0.28,
    terminalBackgroundSurfaceAlpha: p.terminalBackgroundSurfaceAlpha ?? 0.88,
  };
}

// --- Chrome Import ---

export interface ChromeProfile {
  id: string;
  displayName: string;
}

export interface ChromeImportSummary {
  lastImportedAt: number;
  profileId: string;
  cookieCount: number;
  skippedV11: number;
}

export interface ChromeImportProgress {
  stage: 'starting' | 'copy' | 'cookies' | 'done' | 'error';
  done?: number;
  total?: number;
  skippedV11?: number;
  errors?: number;
  message?: string;
}

export interface ChromeImportOptions {
  profileId: string;
}

export interface ChromeImportResult {
  ok: boolean;
  cookieCount: number;
  skippedV11: number;
  errors: string[];
}

export const BROWSER_DEFAULT_PARTITION = 'persist:vibeyard-browser';

// --- Settings Validation ---

export interface SettingsValidationResult {
  statusLine: 'missing' | 'vibeyard' | 'foreign';
  hooks: 'missing' | 'complete' | 'partial';
  foreignStatusLineCommand?: string;
  hookDetails: Record<string, boolean>;
}

export interface SettingsWarningData {
  sessionId: string;
  statusLine: SettingsValidationResult['statusLine'];
  hooks: SettingsValidationResult['hooks'];
}

export interface StatusLineConsentRecord {
  consent: 'granted' | 'declined';
  command: string;
}

export interface StatusLineConflictData {
  foreignCommand: string;
  /** Set when the conflict is in a profile's config dir rather than ~/.claude. */
  configDir?: string;
}

export interface PersistedState {
  version: 1;
  projects: ProjectRecord[];
  activeProjectId: string | null;
  preferences: Preferences;
  sidebarWidth?: number;
  sidebarCollapsed?: boolean;
  lastSeenVersion?: string;
  appLaunchCount?: number;
  starPromptDismissed?: boolean;
  discussionsLastSeen?: string;
  /** Saved terminal backdrop bundles (Appearance profiles). */
  appearanceProfiles?: AppearanceProfile[];
  /** Last profile applied via Apply / shortcut / menu (for Save-to-profile and menu radio). */
  activeAppearanceProfileId?: string | null;
  team?: TeamData;
  /** Global, provider-scoped CLI profiles (e.g. Claude work/personal config dirs). */
  profiles?: Profile[];
}

// --- AI Readiness ---

export type ReadinessCheckStatus = 'pass' | 'fail' | 'warning';

export type ReadinessEffort = 'low' | 'medium' | 'high';

export interface ReadinessCheck {
  id: string;
  name: string;
  status: ReadinessCheckStatus;
  description: string;
  score: number;
  maxScore: number;
  fixPrompt?: string;
  providerIds?: ProviderId[];
  effort?: ReadinessEffort;
  impact?: number;
  rationale?: string;
  /**
   * Advisory row: shown and filterable like any other check, but excluded from the category
   * score and from quick-win ranking. Used where a single project can produce an unbounded
   * number of rows (one per nested instruction file), which would otherwise let file count
   * dominate a weighted category.
   */
  informational?: boolean;
}

export interface ReadinessCategory {
  id: string;
  name: string;
  weight: number;
  score: number;
  checks: ReadinessCheck[];
}

export interface ReadinessResult {
  overallScore: number;
  categories: ReadinessCategory[];
  scannedAt: string;
}

export interface ReadinessSnapshot {
  timestamp: string;
  overallScore: number;
  categoryScores: Record<string, number>;
}

// --- Cost / Context ---

/** One usage window from Claude's statusLine `rate_limits`. `resets_at` is Unix epoch seconds. */
export interface RateLimitWindow {
  used_percentage?: number;
  resets_at?: number;
}

/**
 * Claude's statusLine `rate_limits` object: present only for Pro/Max/Ultra
 * subscribers (or behind a Claude apps gateway with a spend limit), only after
 * the session's first API response, and each window may be independently absent.
 */
export interface RateLimitsData {
  five_hour?: RateLimitWindow;
  seven_day?: RateLimitWindow;
  spend_limit?: RateLimitWindow & { used_usd?: number; limit_usd?: number; period?: string };
}

/** Work that outlives a Claude turn (a backgrounded shell, a monitor...), as reported by the Stop hook. */
export interface BackgroundTask {
  type: string;
  description: string;
}

export interface CostData {
  cost: { total_cost_usd: number; total_duration_ms: number; total_api_duration_ms: number };
  model?: string;
  rate_limits?: RateLimitsData;
  context_window: {
    total_input_tokens: number;
    total_output_tokens: number;
    context_window_tokens?: number;
    context_window_size?: number;
    used_percentage?: number;
    current_usage: {
      input_tokens: number;
      output_tokens: number;
      cache_creation_input_tokens: number;
      cache_read_input_tokens: number;
    };
  };
}

// --- Tool Failure ---

/**
 * A tool signal from a CLI hook, dispatched by consumers on `tool_name`.
 *
 * Not strictly a *failure*: a `Read` truncated at the token cap is a successful
 * tool call that still arrives here, tagged with `TOKEN_TRUNCATION_SENTINEL`,
 * because it needs the same one-shot file → IPC delivery. Adding a parallel
 * channel would cost a KNOWN_EXTENSIONS entry, a second suffix-stripping branch
 * in `extractSessionId`, an IPC channel and a preload binding — to reach
 * consumers that would still filter by `tool_name` anyway.
 */
export interface ToolFailureData {
  tool_name: string;
  tool_input: Record<string, unknown>;
  error: string;
}

// --- Session Inspector ---

export type InspectorEventType =
  // Core 7 (status + inspector)
  | 'session_start' | 'user_prompt' | 'tool_use' | 'tool_failure'
  | 'stop' | 'stop_failure' | 'permission_request'
  // Inspector-only events
  | 'permission_denied'
  | 'pre_tool_use'
  | 'subagent_start' | 'subagent_stop'
  | 'notification'
  | 'pre_compact' | 'post_compact'
  | 'session_end'
  | 'task_created' | 'task_completed'
  | 'worktree_create' | 'worktree_remove'
  | 'cwd_changed' | 'file_changed' | 'config_change'
  | 'elicitation' | 'elicitation_result'
  | 'instructions_loaded'
  | 'teammate_idle'
  | 'status_update';

export interface InspectorEvent {
  type: InspectorEventType;
  timestamp: number;
  hookEvent: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  error?: string;
  cost_snapshot?: { total_cost_usd: number; total_duration_ms: number };
  context_snapshot?: { total_tokens: number; context_window_size: number; used_percentage: number };
  // Copied verbatim from the hook payload by INSPECTOR_FIELDS in claude-cli.ts.
  // Keep the two lists in step — a name here with no counterpart there is dead.
  tool_use_id?: string;
  duration_ms?: number;
  is_interrupt?: boolean;
  agent_id?: string;
  agent_type?: string;
  agent_transcript_path?: string;
  last_assistant_message?: string;
  prompt?: string;
  message?: string;
  title?: string;
  notification_type?: string;
  source?: string;
  model?: string;
  reason?: string;
  error_details?: string;
  trigger?: string;
  task_id?: string;
  task_subject?: string;
  task_description?: string;
  team_name?: string;
  teammate_name?: string;
  worktree_path?: string;
  file_path?: string;
  event?: string;
  new_cwd?: string;
  old_cwd?: string;
  load_reason?: string;
  memory_type?: string;
  mcp_server_name?: string;
  /** Elicitation discriminator: 'form' | 'url'. */
  mode?: string;
  action?: string;
  elicitation_id?: string;
  content?: string;
  url?: string;
}

export interface ToolUsageStats {
  tool_name: string;
  calls: number;
  failures: number;
  totalCost: number;
}

export interface ContextDataPoint {
  timestamp: number;
  usedPercentage: number;
  totalTokens: number;
}

// --- MCP ---

export interface McpResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

// --- Usage Stats ---

export interface StatsDailyActivity {
  date: string;
  messageCount: number;
  sessionCount: number;
  toolCallCount: number;
}

export interface StatsModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  webSearchRequests: number;
}

export interface StatsCache {
  version: number;
  lastComputedDate: string;
  dailyActivity: StatsDailyActivity[];
  dailyModelTokens: { date: string; tokensByModel: Record<string, number> }[];
  modelUsage: Record<string, StatsModelUsage>;
  totalSessions: number;
  totalMessages: number;
  longestSession: { sessionId: string; duration: number; messageCount: number; timestamp: string };
  firstSessionDate: string;
  hourCounts: Record<string, number>;
}

// --- Filesystem IPC ---

/** A single filesystem change emitted by the directory watcher (chokidar-backed). */
export type FsChangeType = 'add' | 'addDir' | 'change' | 'unlink' | 'unlinkDir';

export interface FsChange {
  /** Absolute path of the entry that changed. */
  path: string;
  /** Absolute path of the parent directory (the watched dir the change belongs to). */
  dir: string;
  type: FsChangeType;
}

export type ReadFileResult =
  | { ok: true; content: string }
  | { ok: false; reason: 'binary' | 'error' };

export type FileStatResult =
  | { ok: true; size: number; mtimeMs: number }
  | { ok: false };

export interface TopFile {
  path: string;
  tokens: number;
  size: number;
}

export type TopFilesResult =
  | { ok: true; files: TopFile[]; scanned: number; skipped: number }
  | { ok: false };

/**
 * Why a clipboard write happened. The renderer reports intent; the main process
 * owns what each one means per platform (on Linux a 'selection' copy also
 * populates the X11 PRIMARY selection so middle-click paste works).
 */
export type ClipboardSource = 'selection' | 'explicit';
