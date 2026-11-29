// Named, typed CLI options a vibeyard-ctl caller may set on a tab it opens
// with `new-session`. There is no way to change them on a running tab: Claude's
// /model and /effort also save a global default for new sessions. This is an allowlist, not an args
// passthrough: each option has its own value check, every value is one argv
// token that never starts with '-', and each provider maps only the options its
// CLI has a flag for. Anything else is rejected, never silently dropped.

export type CtlOptionName = 'model' | 'effort' | 'permissionMode';

/** Options a ctl caller requested for a tab. Stored on the session, so restarts and resume-from-history keep them. */
export interface CtlSessionOptions {
  model?: string;
  effort?: string;
  permissionMode?: string;
}

export const CTL_OPTION_NAMES: readonly CtlOptionName[] = ['model', 'effort', 'permissionMode'];

/** The option as the client and error messages spell it. */
export const CTL_OPTION_FLAGS: Record<CtlOptionName, string> = { model: '--model', effort: '--effort', permissionMode: '--permission-mode' };

/** A model id or alias (e.g. `opus`, `claude-opus-5-5`, `claude-opus-5-5[1m]`): one token, never starting with '-'. */
export const CTL_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,127}$/;
export const CTL_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
/** Strictest first. Never bypassPermissions, auto or dontAsk; and see `looserPermissionMode` for the caller bound. */
export const CTL_PERMISSION_MODES = ['plan', 'manual', 'acceptEdits'] as const;

/** Whether a provider's hook writer reports `permission_mode` (see INSPECTOR_FIELDS in claude-cli.ts). A session without a provider is Claude. */
export function reportsPermissionMode(providerId: string | undefined): boolean {
  return (providerId ?? 'claude') === 'claude';
}

const permissionRank = (m: string) => (CTL_PERMISSION_MODES as readonly string[]).indexOf(m);

/** Rank of a mode a CLI reports or a project saves. Modes that already skip prompts bound nothing; dontAsk or an unknown mode allows only plan. */
function boundRank(mode: string): number {
  if (mode === 'auto' || mode === 'bypassPermissions') return Infinity;
  if (mode === 'default') return permissionRank('manual');
  return Math.max(permissionRank(mode), 0);
}

const exceeds = (requested: string, bound: string) => permissionRank(requested) > boundRank(bound);

/**
 * A child may not get fewer prompts than its caller has: a caller in plan mode can't open an
 * acceptEdits worker to make the edits it can't. Returns why `requested` is looser than the
 * caller's last-reported mode, or null. A caller that reports modes but has not yet allows only
 * plan; a caller whose provider never reports one (`callerReports` false) allows up to manual,
 * which still prompts for every tool.
 */
export function looserPermissionMode(requested: string, callerMode: string | null, callerReports = true): string | null {
  if (!exceeds(requested, callerMode ?? (callerReports ? 'plan' : 'manual'))) return null;
  return callerMode === null && !callerReports
    ? `--permission-mode ${requested} is not allowed: the calling tab's provider does not report its own permission mode, so only plan or manual can be requested`
    : `--permission-mode ${requested} is looser than the calling tab's own mode (${callerMode ?? 'not reported yet'})`;
}

/**
 * The last `<flag> X` / `<flag>=X` in a project's saved default args, where flag is the provider's
 * permission-mode flag; null when absent or the provider has none. No unquoting: providers split
 * saved args on whitespace and pass quotes through, so this is the token the CLI gets.
 */
export function savedPermissionMode(defaultArgs: string | undefined, providerId = 'claude'): string | null {
  const flag = CTL_PROVIDER_OPTIONS[providerId]?.permissionMode?.flag;
  if (!flag || !defaultArgs) return null;
  // Flags are the fixed `--name` constants below: no regex metacharacters to escape.
  return [...defaultArgs.matchAll(new RegExp(`(?:^|\\s)${flag}(?:=|\\s+)(\\S+)`, 'g'))].at(-1)?.[1] ?? null;
}

/**
 * The ctl flags come after the target project's saved args, so they win. A request must not
 * loosen a mode the project saved: returns why, or null.
 */
export function looserThanProjectMode(requested: string, defaultArgs: string | undefined, providerId = 'claude'): string | null {
  const saved = savedPermissionMode(defaultArgs, providerId);
  if (saved === null || !exceeds(requested, saved)) return null;
  return `--permission-mode ${requested} is looser than the target project's saved --permission-mode ${saved}`;
}

/** The reason a value is not allowed, or null when it is. */
export function invalidCtlOptionValue(name: CtlOptionName, value: string): string | null {
  switch (name) {
    case 'model':
      return CTL_MODEL_RE.test(value) ? null : `'model' must be a model id or alias such as claude-opus-5-5 (up to 128 letters, digits and . _ : / @ [ ] -, not starting with '-')`;
    case 'effort':
      return (CTL_EFFORT_LEVELS as readonly string[]).includes(value) ? null : `'effort' must be one of ${CTL_EFFORT_LEVELS.join(', ')}`;
    case 'permissionMode':
      return (CTL_PERMISSION_MODES as readonly string[]).includes(value) ? null : `'permissionMode' must be one of ${CTL_PERMISSION_MODES.join(', ')}`;
  }
}

interface ProviderOption {
  /** The CLI flag the value is passed with at spawn. */
  flag: string;
}

/**
 * Per-provider mapping, verified against each CLI's own --help. A provider or
 * option missing here is unsupported. Verified: Claude Code 2.1.325
 * (`--model`, `--effort`, `--permission-mode`).
 */
export const CTL_PROVIDER_OPTIONS: Readonly<Record<string, Partial<Record<CtlOptionName, ProviderOption>>>> = {
  claude: {
    model: { flag: '--model' },
    effort: { flag: '--effort' },
    permissionMode: { flag: '--permission-mode' },
  },
};

/**
 * The options that are set and valid. Stored options come back from state.json, so they are
 * re-checked here rather than trusted: a hand-edited value must never reach the spawn line
 * (on Windows a `.cmd` CLI is started through cmd.exe).
 */
function setOptions(options: CtlSessionOptions | undefined): Array<[CtlOptionName, string]> {
  return CTL_OPTION_NAMES.flatMap((n) => {
    const v = options?.[n];
    return typeof v === 'string' && v && !invalidCtlOptionValue(n, v) ? [[n, v] as [CtlOptionName, string]] : [];
  });
}

/** Why these (already validated) options can't be used with this provider, or null when all can. */
export function unsupportedCtlOptions(providerId: string, options: CtlSessionOptions): string | null {
  const map = CTL_PROVIDER_OPTIONS[providerId] ?? {};
  for (const [name] of setOptions(options)) {
    if (!map[name]) return `${CTL_OPTION_FLAGS[name]} is not supported for provider '${providerId}'`;
  }
  return null;
}

/** The spawn flags for a session's ctl options, e.g. `--model opus --effort high`; undefined when there are none. */
export function ctlOptionArgs(providerId: string, options: CtlSessionOptions | undefined): string | undefined {
  const map = CTL_PROVIDER_OPTIONS[providerId] ?? {};
  const parts = setOptions(options).flatMap(([name, value]) => (map[name] ? [`${map[name]!.flag} ${value}`] : []));
  return parts.length ? parts.join(' ') : undefined;
}
