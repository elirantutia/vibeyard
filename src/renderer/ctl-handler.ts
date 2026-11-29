// Executes external-control commands against live renderer state. Pure over
// injected deps so it can be tested without the DOM; ctl-bridge.ts wires the
// real appState / session-close / terminal-pane functions.
import type { ProjectRecord, SessionRecord, ProviderId, InspectorEvent } from '../shared/types.js';
import { looserPermissionMode, looserThanProjectMode, reportsPermissionMode, unsupportedCtlOptions } from '../shared/ctl-options.js';
import { ctlError, type CtlCommand, type CtlResult, type CtlListEntry, type CtlSessionStatus } from '../shared/ctl-protocol.js';
import type { ExternalSessionOpts } from './state.js';
import { isCliSession } from './session-utils.js';

export interface CtlHandlerDeps {
  projects(): ProjectRecord[];
  addExternalSession(projectId: string, opts: ExternalSessionOpts): SessionRecord | undefined;
  renameSession(projectId: string, sessionId: string, name: string, userRenamed: boolean): void;
  closeSessionWithConfirm(projectId: string, sessionId: string): void;
  needsCloseConfirmation(sessionId: string): boolean;
  hookStatus(sessionId: string): string;
  terminalState(sessionId: string): { spawned: boolean; exited: boolean } | undefined;
  isKnownProvider(providerId: string): boolean;
  /** The provider a new session will actually run on: the requested one, else the default. */
  effectiveProvider(requested?: string): string;
  /** The provider a profile belongs to, or undefined when no such profile exists. */
  profileProvider(profileId: string): string | undefined;
  /** The session's hook events, oldest first. */
  inspectorEvents(sessionId: string): InspectorEvent[];
}

const RENAMEABLE = (s: SessionRecord) => s.type !== 'kanban' && s.type !== 'project-tab';

export function toCtlStatus(hook: string, terminal: { spawned: boolean; exited: boolean } | undefined): CtlSessionStatus {
  if (!terminal || !terminal.spawned) return 'not_started';
  if (terminal.exited) return 'exited';
  if (hook === 'working') return 'working';
  if (hook === 'input') return 'input';
  return 'idle';
}

function normalizePath(p: string): string {
  return p.length > 1 ? p.replace(/[\\/]+$/, '') : p;
}

function findProject(deps: CtlHandlerDeps, ref: string): ProjectRecord | undefined {
  const want = normalizePath(ref);
  return deps.projects().find((p) => p.id === ref || normalizePath(p.path) === want);
}

function findSession(deps: CtlHandlerDeps, sessionId: string): { project: ProjectRecord; session: SessionRecord } | undefined {
  for (const project of deps.projects()) {
    const session = project.sessions.find((s) => s.id === sessionId);
    if (session) return { project, session };
  }
  return undefined;
}

/**
 * The last value the tab's main agent reported for a field in the current run (since the latest
 * SessionStart), or null. Subagent events (agent_id set) are skipped: they carry the subagent's
 * own mode, not the tab's.
 */
function lastReported(events: InspectorEvent[], pick: (e: InspectorEvent) => string | undefined): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].agent_id) continue;
    const v = pick(events[i]);
    if (v) return v;
    if (events[i].hookEvent === 'SessionStart') break;
  }
  return null;
}

function actualOptions(deps: CtlHandlerDeps, s: SessionRecord, status: CtlSessionStatus): CtlListEntry['actual'] {
  // The persisted status-line model is from the previous run until the CLI starts again.
  if (status === 'not_started') return { model: null, effort: null, permissionMode: null };
  const events = deps.inspectorEvents(s.id);
  return {
    model: s.cost?.model || null,
    effort: lastReported(events, (e) => e.effort?.level),
    // Claude reports manual mode as 'default'; show it under the name callers pass.
    permissionMode: lastReported(events, (e) => (e.permission_mode === 'default' ? 'manual' : e.permission_mode)),
  };
}

function owns(callerId: string, session: SessionRecord): boolean {
  return session.id === callerId || session.createdBy === callerId;
}

export function handleCtlCommand(deps: CtlHandlerDeps, callerId: string, command: CtlCommand): CtlResult {
  switch (command.action) {
    case 'new-session': {
      const caller = findSession(deps, callerId);
      const project = command.project !== undefined ? findProject(deps, command.project) : caller?.project;
      if (!project) return ctlError('unknown_project', command.project !== undefined ? `no project '${command.project}'` : 'caller tab no longer exists; pass --project');
      if (command.provider !== undefined && !deps.isKnownProvider(command.provider)) return ctlError('invalid_request', `unknown provider '${command.provider}'`);
      // An explicit profile that doesn't exist, or belongs to another provider
      // than the one that will run, must fail: falling through to the default
      // account would run the worker under the wrong login/license.
      const effective = deps.effectiveProvider(command.provider);
      if (command.profile !== undefined) {
        const owner = deps.profileProvider(command.profile);
        if (owner === undefined) return ctlError('invalid_request', `unknown profile '${command.profile}'`);
        if (owner !== effective) return ctlError('invalid_request', `profile '${command.profile}' is for provider '${owner}', not '${effective}'; pass --provider ${owner}`);
      }
      // Fail rather than start a worker without an option the caller asked for.
      const unsupported = command.options && unsupportedCtlOptions(effective, command.options);
      if (unsupported) return ctlError('invalid_request', unsupported);
      const requestedMode = command.options?.permissionMode;
      if (requestedMode) {
        const callerMode = lastReported(deps.inspectorEvents(callerId), (e) => e.permission_mode);
        const looser = looserPermissionMode(requestedMode, callerMode, reportsPermissionMode(caller?.session.providerId))
          ?? looserThanProjectMode(requestedMode, project.defaultArgs, effective);
        if (looser) return ctlError('invalid_request', looser);
      }
      const session = deps.addExternalSession(project.id, {
        name: command.name,
        initialPrompt: command.prompt,
        providerId: command.provider as ProviderId | undefined,
        profileId: command.profile,
        ctlOptions: command.options,
        createdBy: callerId,
        focus: command.focus === true,
      });
      if (!session) return ctlError('unknown_project', `no project '${project.id}'`);
      return { ok: true, result: { sessionId: session.id, projectId: project.id, name: session.name } };
    }
    case 'rename': {
      const found = findSession(deps, command.sessionId);
      if (!found) return ctlError('unknown_session', `no session '${command.sessionId}'`);
      if (!owns(callerId, found.session)) return ctlError('not_owner', 'a tab can only rename itself and tabs it created');
      if (!RENAMEABLE(found.session)) return ctlError('unsupported', `cannot rename a ${found.session.type} tab`);
      // A rename to the current name is a no-op: calling renameSession would set userRenamed and stop auto-titling.
      if (command.name === found.session.name) return { ok: true, result: { sessionId: found.session.id, name: found.session.name } };
      deps.renameSession(found.project.id, found.session.id, command.name, true);
      return { ok: true, result: { sessionId: found.session.id, name: found.session.name } };
    }
    case 'close': {
      const found = findSession(deps, command.sessionId);
      if (!found) return ctlError('unknown_session', `no session '${command.sessionId}'`);
      if (!owns(callerId, found.session)) return ctlError('not_owner', 'a tab can only close itself and tabs it created');
      const awaiting = deps.needsCloseConfirmation(found.session.id);
      deps.closeSessionWithConfirm(found.project.id, found.session.id);
      return { ok: true, result: { state: awaiting ? 'awaiting_confirmation' : 'closed' } };
    }
    case 'list': {
      let projects = deps.projects();
      if (command.project !== undefined) {
        const project = findProject(deps, command.project);
        if (!project) return ctlError('unknown_project', `no project '${command.project}'`);
        projects = [project];
      }
      const rows: CtlListEntry[] = [];
      for (const project of projects) {
        for (const s of project.sessions) {
          if (!isCliSession(s)) continue;
          if (command.mine && s.createdBy !== callerId) continue;
          const status = toCtlStatus(deps.hookStatus(s.id), deps.terminalState(s.id));
          rows.push({
            projectId: project.id,
            sessionId: s.id,
            name: s.name,
            cliSessionId: s.cliSessionId,
            providerId: s.providerId ?? 'claude',
            status,
            createdBy: s.createdBy ?? null,
            createdAt: s.createdAt,
            cost: s.cost ? { totalCostUsd: s.cost.totalCostUsd } : null,
            requested: { ...s.ctlOptions },
            actual: actualOptions(deps, s, status),
            userRenamed: s.userRenamed === true,
          });
        }
      }
      return { ok: true, result: rows };
    }
  }
}
