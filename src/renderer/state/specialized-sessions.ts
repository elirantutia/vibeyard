import type { CliProviderCapabilities, Preferences, Profile, ProjectRecord, ProviderId, SessionRecord } from '../../shared/types.js';
import { isAbsolutePath } from '../../shared/platform.js';
import { ctlOptionArgs } from '../../shared/ctl-options.js';

/** Resolve the provider id for a plan session: override → active session's → default → claude. */
export function resolvePlanProvider(
  project: ProjectRecord,
  prefs: Preferences,
  override: ProviderId | undefined,
): ProviderId {
  const activeSession = project.sessions.find((s) => s.id === project.activeSessionId);
  return override ?? activeSession?.providerId ?? prefs.defaultProvider ?? 'claude';
}

/** Join args strings, skipping empty parts; undefined when nothing is left. */
export function appendArgs(...parts: Array<string | undefined>): string | undefined {
  return parts.filter(Boolean).join(' ').trim() || undefined;
}

/** The args a CLI session spawns with: its own args, then the flags for its vibeyard-ctl options (last, so they win). */
export function sessionSpawnArgs(session: Pick<SessionRecord, 'args' | 'ctlOptions'>, providerId: ProviderId): string {
  return appendArgs(session.args, ctlOptionArgs(providerId, session.ctlOptions)) ?? '';
}

/** Build the args string for a plan session: project default args + plan-mode flag (if enabled). */
export function buildPlanSessionArgs(
  project: ProjectRecord,
  caps: CliProviderCapabilities | null | undefined,
  planMode: boolean,
): string | undefined {
  return appendArgs(project.defaultArgs, planMode ? caps?.planModeArg : undefined);
}

/** Resolve the providerId used when creating a plain CLI session. */
export function resolveCliProvider(prefs: Preferences, override: ProviderId | undefined): ProviderId {
  return override ?? prefs.defaultProvider ?? 'claude';
}

/**
 * Resolve the effective Profile for a session: session > project default > global
 * default > none. Only applies when the profile targets the session's provider
 * (returns undefined on mismatch, so the session uses the default config dir).
 */
export function resolveProfile(
  session: Pick<SessionRecord, 'profileId'> | undefined,
  project: Pick<ProjectRecord, 'defaultProfileId'> | undefined,
  prefs: Pick<Preferences, 'defaultProfileId'>,
  providerId: ProviderId,
  profiles: Profile[],
): Profile | undefined {
  const id = session?.profileId ?? project?.defaultProfileId ?? prefs.defaultProfileId;
  if (!id) return undefined;
  const profile = profiles.find((p) => p.id === id);
  if (!profile || profile.providerId !== providerId) return undefined;
  return profile;
}

export function findExistingDiffViewer(
  project: ProjectRecord,
  filePath: string,
  area: string,
  worktreePath: string | undefined,
): SessionRecord | undefined {
  return project.sessions.find(
    (s) => s.type === 'diff-viewer' && s.diffFilePath === filePath && s.diffArea === area && s.worktreePath === worktreePath,
  );
}

export function findExistingBrowserTab(project: ProjectRecord, url: string): SessionRecord | undefined {
  return project.sessions.find((s) => s.type === 'browser-tab' && s.browserTabUrl === url);
}

/**
 * Normalize a file path against its project the way file-reader sessions store
 * it. Shared so a pre-open existence check and the open itself can never
 * disagree about which path they mean.
 */
export function resolveProjectFilePath(project: ProjectRecord, filePath: string): string {
  return isAbsolutePath(filePath) ? filePath : `${project.path}/${filePath}`;
}

export function findExistingFileReader(project: ProjectRecord, filePath: string): SessionRecord | undefined {
  return project.sessions.find((s) => s.type === 'file-reader' && s.fileReaderPath === filePath);
}

export function findExistingTabByType(
  project: ProjectRecord,
  type: 'project-tab' | 'kanban' | 'team',
): SessionRecord | undefined {
  return project.sessions.find((s) => s.type === type);
}

/** Try to derive a tab title from a URL hostname; fall back to the raw URL or 'Browser'. */
export function browserTabNameFromUrl(url: string | undefined): string {
  if (!url) return 'Browser';
  try { return new URL(url).hostname || url; } catch { return url; }
}
