import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { knownProjectRoots, isWithinRoots } from './project-roots';

describe('knownProjectRoots', () => {
  it('includes local project paths', () => {
    expect(knownProjectRoots([{ path: '/repo/app' }])).toEqual([path.resolve('/repo/app')]);
  });

  it('never trusts an empty path', () => {
    expect(knownProjectRoots([{ path: '' }])).toEqual([]);
  });

  it('skips paths that live on an SSH host', () => {
    expect(knownProjectRoots([{ path: '/srv/app', remoteHost: 'box' }])).toEqual([]);
  });
});

describe('isWithinRoots', () => {
  const roots = [path.resolve('/repo/app')];

  it('accepts the root itself and paths inside it', () => {
    expect(isWithinRoots(path.resolve('/repo/app'), roots)).toBe(true);
    expect(isWithinRoots(path.join(path.resolve('/repo/app'), 'src', 'x.ts'), roots)).toBe(true);
  });

  it('rejects siblings sharing a prefix and unrelated paths', () => {
    expect(isWithinRoots(path.resolve('/repo/app-other/x'), roots)).toBe(false);
    expect(isWithinRoots(path.resolve('/etc/passwd'), roots)).toBe(false);
  });

  it('rejects everything when there are no roots (only remote projects)', () => {
    expect(isWithinRoots(path.resolve('/etc/passwd'), knownProjectRoots([{ path: '/srv/app', remoteHost: 'box' }]))).toBe(false);
  });
});
