import { describe, it, expect } from 'vitest';
import { ctlOptionArgs, unsupportedCtlOptions, invalidCtlOptionValue, looserPermissionMode } from './ctl-options';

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
