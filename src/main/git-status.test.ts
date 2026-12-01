import { vi } from 'vitest';
import type { ExecFileException } from 'child_process';

// Mock child_process and fs before importing the module
vi.mock('child_process', () => ({
  execFile: vi.fn(),
}));

vi.mock('fs', () => ({
  readFileSync: vi.fn(),
  promises: {
    rm: vi.fn(),
  },
}));

vi.mock('./store', () => ({
  loadState: vi.fn(),
}));

import { execFile } from 'child_process';
import { readFileSync, promises as fsPromises } from 'fs';
import * as path from 'path';
import {
  getGitStatus,
  getGitFiles,
  getGitDiff,
  getGitWorktrees,
  gitDiscardFile,
  resolveWorktreeDestination,
  createGitWorktree,
  isPathWithinKnownLinkedWorktree,
  clearWorktreeRootsCache,
} from './git-status';
import { loadState } from './store';

const mockExecFile = vi.mocked(execFile);
const mockLoadState = vi.mocked(loadState);
const mockReadFileSync = vi.mocked(readFileSync);
const mockRm = vi.mocked(fsPromises.rm);

function simulateExecFile(err: ExecFileException | null, stdout: string) {
  mockExecFile.mockImplementationOnce((_cmd, _args, _opts, callback) => {
    (callback as (err: ExecFileException | null, stdout: string) => void)(err, stdout);
    return undefined as never;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getGitStatus', () => {
  it('parses branch name', async () => {
    simulateExecFile(null, '# branch.head main\n');
    const status = await getGitStatus('/test');
    expect(status.isGitRepo).toBe(true);
    expect(status.branch).toBe('main');
  });

  it('parses ahead/behind', async () => {
    simulateExecFile(null, '# branch.head main\n# branch.ab +3 -1\n');
    const status = await getGitStatus('/test');
    expect(status.ahead).toBe(3);
    expect(status.behind).toBe(1);
  });

  it('counts staged changes (X != .)', async () => {
    simulateExecFile(null, '1 M. N... 100644 100644 100644 abc def file.ts\n');
    const status = await getGitStatus('/test');
    expect(status.staged).toBe(1);
    expect(status.modified).toBe(0);
  });

  it('counts working tree changes (Y != .)', async () => {
    simulateExecFile(null, '1 .M N... 100644 100644 100644 abc def file.ts\n');
    const status = await getGitStatus('/test');
    expect(status.staged).toBe(0);
    expect(status.modified).toBe(1);
  });

  it('counts both staged and modified', async () => {
    simulateExecFile(null, '1 MM N... 100644 100644 100644 abc def file.ts\n');
    const status = await getGitStatus('/test');
    expect(status.staged).toBe(1);
    expect(status.modified).toBe(1);
  });

  it('counts rename entries (type 2)', async () => {
    simulateExecFile(null, '2 R. N... 100644 100644 100644 abc def R100\told.ts\tnew.ts\n');
    const status = await getGitStatus('/test');
    expect(status.staged).toBe(1);
  });

  it('counts unmerged entries', async () => {
    simulateExecFile(null, 'u UU N... 100644 100644 100644 100644 abc def ghi file.ts\n');
    const status = await getGitStatus('/test');
    expect(status.conflicted).toBe(1);
  });

  it('counts untracked files', async () => {
    simulateExecFile(null, '? new-file.ts\n? another.ts\n');
    const status = await getGitStatus('/test');
    expect(status.untracked).toBe(2);
  });

  it('returns NOT_A_REPO on error', async () => {
    simulateExecFile(new Error('not a git repo') as ExecFileException, '');
    const status = await getGitStatus('/test');
    expect(status.isGitRepo).toBe(false);
    expect(status.branch).toBeNull();
  });

  it('handles complex output with all entry types', async () => {
    const output = [
      '# branch.head feature/test',
      '# branch.ab +2 -0',
      '1 M. N... 100644 100644 100644 abc def staged.ts',
      '1 .M N... 100644 100644 100644 abc def modified.ts',
      '2 R. N... 100644 100644 100644 abc def R100\told.ts\tnew.ts',
      'u UU N... 100644 100644 100644 100644 abc def ghi conflict.ts',
      '? untracked.ts',
      '',
    ].join('\n');

    simulateExecFile(null, output);
    const status = await getGitStatus('/test');

    expect(status.branch).toBe('feature/test');
    expect(status.ahead).toBe(2);
    expect(status.behind).toBe(0);
    expect(status.staged).toBe(2); // M. + R.
    expect(status.modified).toBe(1); // .M
    expect(status.conflicted).toBe(1);
    expect(status.untracked).toBe(1);
  });
});

describe('getGitFiles', () => {
  it('returns file entries with correct status and area', async () => {
    simulateExecFile(null, '1 A. N... 100644 100644 100644 abc def added.ts\n');
    const files = await getGitFiles('/test');
    expect(files).toEqual([{ path: 'added.ts', status: 'added', area: 'staged' }]);
  });

  it('creates entries for both staged and working changes', async () => {
    simulateExecFile(null, '1 MM N... 100644 100644 100644 abc def both.ts\n');
    const files = await getGitFiles('/test');
    expect(files).toHaveLength(2);
    expect(files[0]).toEqual({ path: 'both.ts', status: 'modified', area: 'staged' });
    expect(files[1]).toEqual({ path: 'both.ts', status: 'modified', area: 'working' });
  });

  it('handles rename entries with tab-delimited paths', async () => {
    simulateExecFile(null, '2 R. N... 100644 100644 100644 abc def R100\told.ts\tnew.ts\n');
    const files = await getGitFiles('/test');
    expect(files).toEqual([{ path: 'new.ts', status: 'renamed', area: 'staged' }]);
  });

  it('handles deleted files', async () => {
    simulateExecFile(null, '1 D. N... 100644 100644 100644 abc def removed.ts\n');
    const files = await getGitFiles('/test');
    expect(files).toEqual([{ path: 'removed.ts', status: 'deleted', area: 'staged' }]);
  });

  it('handles unmerged files', async () => {
    simulateExecFile(null, 'u UU N... 100644 100644 100644 100644 abc def ghi\tconflict.ts\n');
    const files = await getGitFiles('/test');
    expect(files).toEqual([{ path: 'conflict.ts', status: 'conflicted', area: 'conflicted' }]);
  });

  it('handles untracked files', async () => {
    simulateExecFile(null, '? new-file.ts\n');
    const files = await getGitFiles('/test');
    expect(files).toEqual([{ path: 'new-file.ts', status: 'untracked', area: 'untracked' }]);
  });

  it('returns empty array on error', async () => {
    simulateExecFile(new Error('not a git repo') as ExecFileException, '');
    const files = await getGitFiles('/test');
    expect(files).toEqual([]);
  });
});

describe('getGitDiff', () => {
  it('returns formatted diff for untracked files', async () => {
    mockReadFileSync.mockReturnValueOnce('line1\nline2\n');
    const diff = await getGitDiff('/test', 'new.ts', 'untracked');
    expect(diff).toContain('--- /dev/null');
    expect(diff).toContain('+++ b/new.ts');
    expect(diff).toContain('+line1');
    expect(diff).toContain('+line2');
  });

  it('returns error message when untracked file cannot be read', async () => {
    mockReadFileSync.mockImplementationOnce(() => { throw new Error('ENOENT'); });
    const diff = await getGitDiff('/test', 'missing.ts', 'untracked');
    expect(diff).toBe('(unable to read file)');
  });

  it('calls git diff --cached for staged files', async () => {
    simulateExecFile(null, 'diff --cached output');
    await getGitDiff('/test', 'file.ts', 'staged');

    expect(mockExecFile).toHaveBeenCalledWith(
      'git',
      ['diff', '--cached', '--', 'file.ts'],
      expect.any(Object),
      expect.any(Function),
    );
  });

  it('calls git diff for working tree files', async () => {
    simulateExecFile(null, 'diff output');
    await getGitDiff('/test', 'file.ts', 'working');

    expect(mockExecFile).toHaveBeenCalledWith(
      'git',
      ['diff', '--', 'file.ts'],
      expect.any(Object),
      expect.any(Function),
    );
  });

  it('returns "(no diff available)" on error with no stdout', async () => {
    mockExecFile.mockImplementationOnce((_cmd, _args, _opts, callback) => {
      (callback as (err: ExecFileException | null, stdout: string) => void)(
        new Error('err') as ExecFileException,
        '',
      );
      return undefined as never;
    });
    const diff = await getGitDiff('/test', 'file.ts', 'working');
    expect(diff).toBe('(no diff available)');
  });
});

describe('gitDiscardFile', () => {
  it('removes an untracked file via fs.rm with recursive+force', async () => {
    mockRm.mockResolvedValueOnce(undefined);
    await gitDiscardFile('/repo', 'new.ts', 'untracked');
    expect(mockRm).toHaveBeenCalledWith(path.join('/repo', 'new.ts'), { recursive: true, force: true });
    expect(mockExecFile).not.toHaveBeenCalled();
  });

  it('removes an untracked folder (path with trailing slash)', async () => {
    mockRm.mockResolvedValueOnce(undefined);
    await gitDiscardFile('/repo', 'e2e/', 'untracked');
    expect(mockRm).toHaveBeenCalledWith(path.join('/repo', 'e2e/'), { recursive: true, force: true });
  });

  it('runs git checkout for working-tree changes', async () => {
    simulateExecFile(null, '');
    await gitDiscardFile('/repo', 'file.ts', 'working');
    expect(mockExecFile).toHaveBeenCalledWith(
      'git',
      ['checkout', '--', 'file.ts'],
      expect.any(Object),
      expect.any(Function),
    );
    expect(mockRm).not.toHaveBeenCalled();
  });
});

describe('getGitWorktrees', () => {
  it('parses porcelain output with main and linked worktree', async () => {
    const output = [
      'worktree /repo',
      'HEAD abc1234567890abcdef1234567890abcdef123456',
      'branch refs/heads/main',
      '',
      'worktree /repo-feature',
      'HEAD def4567890abcdef1234567890abcdef1234567890',
      'branch refs/heads/feature-branch',
      '',
    ].join('\n');

    simulateExecFile(null, output);
    const worktrees = await getGitWorktrees('/repo');

    expect(worktrees).toHaveLength(2);
    expect(worktrees[0]).toEqual({
      path: '/repo',
      head: 'abc1234567890abcdef1234567890abcdef123456',
      branch: 'main',
      isBare: false,
    });
    expect(worktrees[1]).toEqual({
      path: '/repo-feature',
      head: 'def4567890abcdef1234567890abcdef1234567890',
      branch: 'feature-branch',
      isBare: false,
    });
  });

  it('handles detached HEAD worktree', async () => {
    const output = [
      'worktree /repo',
      'HEAD abc123',
      'branch refs/heads/main',
      '',
      'worktree /repo-detached',
      'HEAD def456',
      'detached',
      '',
    ].join('\n');

    simulateExecFile(null, output);
    const worktrees = await getGitWorktrees('/repo');

    expect(worktrees).toHaveLength(2);
    expect(worktrees[1]).toEqual({
      path: '/repo-detached',
      head: 'def456',
      branch: null,
      isBare: false,
    });
  });

  it('handles bare worktree', async () => {
    const output = [
      'worktree /repo.git',
      'HEAD abc123',
      'bare',
      '',
      'worktree /repo-wt',
      'HEAD def456',
      'branch refs/heads/main',
      '',
    ].join('\n');

    simulateExecFile(null, output);
    const worktrees = await getGitWorktrees('/repo.git');

    expect(worktrees).toHaveLength(2);
    expect(worktrees[0].isBare).toBe(true);
    expect(worktrees[0].branch).toBeNull();
    expect(worktrees[1].isBare).toBe(false);
    expect(worktrees[1].branch).toBe('main');
  });

  it('returns empty array on error', async () => {
    simulateExecFile(new Error('not a git repo') as ExecFileException, '');
    const worktrees = await getGitWorktrees('/test');
    expect(worktrees).toEqual([]);
  });

  it('handles single worktree (no linked)', async () => {
    const output = [
      'worktree /repo',
      'HEAD abc123',
      'branch refs/heads/main',
      '',
    ].join('\n');

    simulateExecFile(null, output);
    const worktrees = await getGitWorktrees('/repo');

    expect(worktrees).toHaveLength(1);
    expect(worktrees[0].path).toBe('/repo');
  });
});

describe('resolveWorktreeDestination', () => {
  it('makes a bare folder name a sibling of the repo root', () => {
    expect(resolveWorktreeDestination(path.join('/code', 'repo'), 'repo-feature'))
      .toBe(path.join('/code', 'repo-feature'));
  });

  it('keeps an absolute path', () => {
    const abs = path.resolve('/elsewhere', 'wt');
    expect(resolveWorktreeDestination(path.join('/code', 'repo'), abs)).toBe(abs);
  });

  it('returns an empty string for a blank path', () => {
    expect(resolveWorktreeDestination('/code/repo', '   ')).toBe('');
  });
});

describe('createGitWorktree', () => {
  it('runs git worktree add with -b when a new branch is given', async () => {
    const repo = path.join('/code', 'repo');
    simulateExecFile(null, '');
    await createGitWorktree(repo, 'repo-feature', ' feature ');
    expect(mockExecFile).toHaveBeenCalledWith(
      'git',
      ['worktree', 'add', '-b', 'feature', path.join('/code', 'repo-feature'), 'HEAD'],
      { cwd: repo, timeout: 120_000 },
      expect.any(Function),
    );
  });

  it('omits -b without a branch name', async () => {
    const repo = path.join('/code', 'repo');
    simulateExecFile(null, '');
    await createGitWorktree(repo, 'repo-feature');
    expect(mockExecFile.mock.calls[0][1]).toEqual(['worktree', 'add', path.join('/code', 'repo-feature'), 'HEAD']);
  });

  it('rejects a blank worktree path without calling git', async () => {
    await expect(createGitWorktree('/code/repo', '  ')).rejects.toThrow('Worktree path is required');
    expect(mockExecFile).not.toHaveBeenCalled();
  });
});

describe('isPathWithinKnownLinkedWorktree', () => {
  const porcelain = [
    'worktree /repo',
    'HEAD abc123',
    'branch refs/heads/main',
    '',
    'worktree /repo-feature',
    'HEAD def456',
    'branch refs/heads/feature',
    '',
  ].join('\n');

  beforeEach(() => {
    clearWorktreeRootsCache();
    mockLoadState.mockReturnValue({ projects: [{ path: '/repo' }] } as ReturnType<typeof loadState>);
  });

  it('is false before the worktrees of a project have been listed', () => {
    expect(isPathWithinKnownLinkedWorktree(path.resolve('/repo-feature', 'src', 'a.ts'))).toBe(false);
  });

  it('allows the root of a linked worktree and files under it', async () => {
    simulateExecFile(null, porcelain);
    await getGitWorktrees('/repo');
    expect(isPathWithinKnownLinkedWorktree(path.resolve('/repo-feature'))).toBe(true);
    expect(isPathWithinKnownLinkedWorktree(path.resolve('/repo-feature', 'src', 'a.ts'))).toBe(true);
  });

  it('rejects a sibling directory that merely shares the worktree prefix', async () => {
    simulateExecFile(null, porcelain);
    await getGitWorktrees('/repo');
    expect(isPathWithinKnownLinkedWorktree(path.resolve('/repo-feature-secrets', 'a.ts'))).toBe(false);
    expect(isPathWithinKnownLinkedWorktree(path.resolve('/elsewhere', 'a.ts'))).toBe(false);
  });

  it('ignores worktrees listed for a path that is not a known project', async () => {
    mockLoadState.mockReturnValue({ projects: [{ path: '/other' }] } as ReturnType<typeof loadState>);
    simulateExecFile(null, porcelain);
    await getGitWorktrees('/repo');
    expect(isPathWithinKnownLinkedWorktree(path.resolve('/repo-feature', 'a.ts'))).toBe(false);
  });

  it('forgets the roots when listing worktrees fails', async () => {
    simulateExecFile(null, porcelain);
    await getGitWorktrees('/repo');
    simulateExecFile(new Error('not a git repo') as ExecFileException, '');
    await getGitWorktrees('/repo');
    expect(isPathWithinKnownLinkedWorktree(path.resolve('/repo-feature', 'a.ts'))).toBe(false);
  });
});
