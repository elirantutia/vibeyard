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

/**
 * A child may not get fewer prompts than its caller has: a caller in plan mode can't open an
 * acceptEdits worker to make the edits it can't. Returns why `requested` is looser than the
 * caller's last-reported mode, or null. An unknown caller mode (not reported yet) allows only plan.
 */
export function looserPermissionMode(requested: string, callerMode: string | null): string | null {
  const rank = (m: string) => (CTL_PERMISSION_MODES as readonly string[]).indexOf(m);
  // Modes outside the ctl list: these already skip prompts, so they bound nothing below them.
  const callerRank = callerMode === 'auto' || callerMode === 'bypassPermissions' ? Infinity
    : callerMode === 'default' ? rank('manual')
    : callerMode && rank(callerMode) >= 0 ? rank(callerMode) : 0; // dontAsk, unknown or unreported: plan only
  if (rank(requested) <= callerRank) return null;
  return `--permission-mode ${requested} is looser than the calling tab's own mode (${callerMode ?? 'not reported yet'})`;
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
