import { describe, it, expect } from 'vitest';
import { ctlOptionArgs, unsupportedCtlOptions, invalidCtlOptionValue, looserPermissionMode, looserThanProjectMode, savedPermissionMode } from './ctl-options';

describe('ctl options', () => {
  it('renders spawn flags in a fixed order, and nothing when there are no options', () => {
    expect(ctlOptionArgs('claude', { permissionMode: 'plan', effort: 'high', model: 'opus' })).toBe('--model opus --effort high --permission-mode plan');
    expect(ctlOptionArgs('claude', {})).toBeUndefined();
    expect(ctlOptionArgs('claude', undefined)).toBeUndefined();
  });

  it('drops stored values that fail validation instead of rendering them', () => {
    expect(ctlOptionArgs('claude', { model: 'x&calc.exe', effort: 'high' })).toBe('--effort high');
    expect(ctlOptionArgs('claude', { model: '--dangerously-skip-permissions' })).toBeUndefined();
    expect(ctlOptionArgs('claude', { permissionMode: 'bypassPermissions' })).toBeUndefined();
    expect(ctlOptionArgs('claude', { model: 42 as unknown as string })).toBeUndefined();
  });

  it('renders no flags for a provider without a mapping', () => {
    expect(ctlOptionArgs('codex', { model: 'o3' })).toBeUndefined();
  });

  it('names the first unsupported option', () => {
    expect(unsupportedCtlOptions('claude', { model: 'opus', effort: 'low', permissionMode: 'plan' })).toBeNull();
    expect(unsupportedCtlOptions('gemini', { effort: 'low' })).toBe("--effort is not supported for provider 'gemini'");
  });

  it('allows only the safe permission modes', () => {
    for (const ok of ['manual', 'plan', 'acceptEdits']) expect(invalidCtlOptionValue('permissionMode', ok)).toBeNull();
    for (const bad of ['bypassPermissions', 'auto', 'dontAsk', 'default']) expect(invalidCtlOptionValue('permissionMode', bad)).not.toBeNull();
  });
});

describe('looserPermissionMode', () => {
  it.each([
    ['plan', 'plan', true], ['manual', 'plan', false], ['acceptEdits', 'plan', false],
    ['plan', 'manual', true], ['manual', 'manual', true], ['acceptEdits', 'manual', false],
    ['manual', 'default', true], ['acceptEdits', 'default', false],
    ['acceptEdits', 'acceptEdits', true],
    ['acceptEdits', 'auto', true], ['acceptEdits', 'bypassPermissions', true],
    ['plan', 'dontAsk', true], ['manual', 'dontAsk', false],
    ['plan', null, true], ['manual', null, false],
  ])('%s from a caller in %s allowed: %s', (requested, caller, allowed) => {
    expect(looserPermissionMode(requested as string, caller as string | null) === null).toBe(allowed);
  });
});

describe('looserPermissionMode for a caller whose provider never reports a mode', () => {
  it.each([['plan', true], ['manual', true], ['acceptEdits', false]])('%s allowed: %s', (requested, allowed) => {
    expect(looserPermissionMode(requested as string, null, false) === null).toBe(allowed);
  });
  it('says the provider does not report, not that the mode is pending', () => {
    expect(looserPermissionMode('acceptEdits', null, false)).toContain('does not report');
  });
});

describe('savedPermissionMode', () => {
  it.each([
    [undefined, null], ['', null], ['--verbose', null],
    ['--permission-mode plan', 'plan'], ['--verbose --permission-mode=acceptEdits', 'acceptEdits'],
    ['--permission-mode plan --permission-mode acceptEdits', 'acceptEdits'],
    ['--permission-mode=acceptEdits --permission-mode default', 'default'],
    ["--permission-mode 'plan'", "'plan'"], ['--no-permission-mode plan', null],
  ])('%s -> %s', (args, mode) => {
    expect(savedPermissionMode(args as string | undefined)).toBe(mode);
  });
});

it('reads no saved mode for a provider without a permission-mode flag', () => {
  expect(savedPermissionMode('--permission-mode plan', 'codex')).toBeNull();
  expect(looserThanProjectMode('acceptEdits', '--permission-mode plan', 'codex')).toBeNull();
});

describe('looserThanProjectMode', () => {
  it.each([
    ['acceptEdits', undefined, true], ['acceptEdits', '--verbose', true],
    ['acceptEdits', '--permission-mode plan', false], ['manual', '--permission-mode plan', false], ['plan', '--permission-mode plan', true],
    ['acceptEdits', '--permission-mode default', false], ['manual', '--permission-mode default', true],
    ['acceptEdits', '--permission-mode bypassPermissions', true], ['acceptEdits', '--permission-mode auto', true],
    ['acceptEdits', '--permission-mode dontAsk', false], ['plan', '--permission-mode dontAsk', true],
    ['manual', '--permission-mode weird', false], ['plan', '--permission-mode weird', true],
  ])('%s with project args %s allowed: %s', (requested, args, allowed) => {
    expect(looserThanProjectMode(requested as string, args as string | undefined) === null).toBe(allowed);
  });
});
