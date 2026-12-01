import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { expandUserPath } from './fs-utils';
import { loadState } from './store';
import type { GitWorktree, GitFileEntry } from '../shared/types';

export type { GitWorktree, GitFileEntry } from '../shared/types';

export interface GitStatus {
  isGitRepo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  staged: number;
  modified: number;
  untracked: number;
  conflicted: number;
}

const NOT_A_REPO: GitStatus = {
  isGitRepo: false,
  branch: null,
  ahead: 0,
  behind: 0,
  staged: 0,
  modified: 0,
  untracked: 0,
  conflicted: 0,
};

export function getGitStatus(cwd: string): Promise<GitStatus> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['status', '--porcelain=v2', '--branch', '--untracked-files=all'],
      { cwd, timeout: 5000 },
      (err, stdout) => {
        if (err) {
          resolve(NOT_A_REPO);
          return;
        }

        let branch: string | null = null;
        let ahead = 0;
        let behind = 0;
        let staged = 0;
        let modified = 0;
        let untracked = 0;
        let conflicted = 0;

        for (const line of stdout.split('\n')) {
          if (line.startsWith('# branch.head ')) {
            branch = line.slice('# branch.head '.length);
          } else if (line.startsWith('# branch.ab ')) {
            const match = line.match(/\+(\d+) -(\d+)/);
            if (match) {
              ahead = parseInt(match[1], 10);
              behind = parseInt(match[2], 10);
            }
          } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
            // Ordinary/rename entries: XY field is at index 2 (after the type char and space)
            const xy = line.split(' ')[1];
            if (xy && xy.length >= 2) {
              const x = xy[0]; // staged
              const y = xy[1]; // working tree
              if (x !== '.') staged++;
              if (y !== '.') modified++;
            }
          } else if (line.startsWith('u ')) {
            conflicted++;
          } else if (line.startsWith('? ')) {
            untracked++;
          }
        }

        resolve({
          isGitRepo: true,
          branch,
          ahead,
          behind,
          staged,
          modified,
          untracked,
          conflicted,
        });
      }
    );
  });
}

export function getGitDiff(cwd: string, filePath: string, area: string): Promise<string> {
  return new Promise((resolve) => {
    if (area === 'untracked') {
      // Read file content and format as "all added" diff
      const fullPath = path.join(cwd, filePath);
      try {
        const content = fs.readFileSync(fullPath, 'utf-8');
        const lines = content.split('\n');
        const header = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@\n`;
        const body = lines.map(l => `+${l}`).join('\n');
        resolve(header + body);
      } catch {
        resolve('(unable to read file)');
      }
      return;
    }

    const args = area === 'staged'
      ? ['diff', '--cached', '--', filePath]
      : ['diff', '--', filePath];

    execFile(
      'git',
      args,
      { cwd, timeout: 10000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err && !stdout) {
          resolve('(no diff available)');
          return;
        }
        resolve(stdout);
      }
    );
  });
}

function xyToStatus(ch: string): 'added' | 'modified' | 'deleted' | 'renamed' {
  switch (ch) {
    case 'A': return 'added';
    case 'D': return 'deleted';
    case 'R': return 'renamed';
    default: return 'modified';
  }
}

export function getGitFiles(cwd: string): Promise<GitFileEntry[]> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['status', '--porcelain=v2', '--untracked-files=all'],
      { cwd, timeout: 5000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve([]);
          return;
        }

        const entries: GitFileEntry[] = [];

        for (const line of stdout.split('\n')) {
          if (line.startsWith('1 ') || line.startsWith('2 ')) {
            // Ordinary (1) or rename (2) entry
            const parts = line.split('\t');
            const fields = parts[0].split(' ');
            const xy = fields[1];
            // For type 1: path is last space-delimited field
            // For type 2: path is the second tab-delimited field (new name)
            const path = line.startsWith('2 ') && parts.length >= 2
              ? parts[parts.length - 1]
              : fields[fields.length - 1];

            if (xy && xy.length >= 2) {
              const x = xy[0]; // staged
              const y = xy[1]; // working tree
              if (x !== '.') {
                entries.push({ path, status: xyToStatus(x), area: 'staged' });
              }
              if (y !== '.') {
                entries.push({ path, status: xyToStatus(y), area: 'working' });
              }
            }
          } else if (line.startsWith('u ')) {
            // Unmerged entry
            const parts = line.split('\t');
            const path = parts.length >= 2 ? parts[parts.length - 1] : line.split(' ').pop()!;
            entries.push({ path, status: 'conflicted', area: 'conflicted' });
          } else if (line.startsWith('? ')) {
            const path = line.slice(2);
            entries.push({ path, status: 'untracked', area: 'untracked' });
          }
        }

        resolve(entries);
      }
    );
  });
}

function execGit(cwd: string, args: string[], timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: timeoutMs }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function execGitWithOutput(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: 5000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

export interface GitBranch {
  name: string;
  current: boolean;
}

export async function listGitBranches(cwd: string): Promise<GitBranch[]> {
  const stdout = await execGitWithOutput(cwd, ['branch', '--list']);
  const branches: GitBranch[] = [];
  for (const line of stdout.split('\n')) {
    const trimmed = line.trimEnd();
    if (!trimmed) continue;
    const current = trimmed.startsWith('* ');
    const name = trimmed.slice(2);
    // Skip detached HEAD entries like "(HEAD detached at ...)"
    if (name.startsWith('(')) continue;
    branches.push({ name, current });
  }
  return branches;
}

export async function checkoutGitBranch(cwd: string, branch: string): Promise<void> {
  await execGit(cwd, ['checkout', branch]);
}

export async function createGitBranch(cwd: string, branch: string): Promise<void> {
  await execGit(cwd, ['checkout', '-b', branch]);
}

/**
 * Resolve where a new worktree goes: `~` is expanded, an absolute path is kept,
 * and a bare folder name becomes a sibling of the repo root (the usual layout).
 */
export function resolveWorktreeDestination(repoRoot: string, userWorktreePath: string): string {
  const wtExpanded = expandUserPath(userWorktreePath.trim());
  if (!wtExpanded) return wtExpanded;
  const rootNorm = path.normalize(repoRoot.trim());
  if (path.isAbsolute(wtExpanded)) return path.normalize(wtExpanded);
  return path.normalize(path.join(path.dirname(rootNorm), wtExpanded));
}

/** `git worktree add [-b newBranch] <dest> HEAD`. A checkout can take a while on a big repo. */
export async function createGitWorktree(repoRoot: string, worktreePath: string, newBranch?: string): Promise<void> {
  const wt = resolveWorktreeDestination(repoRoot, worktreePath);
  if (!wt) throw new Error('Worktree path is required');
  const nb = newBranch?.trim();
  const args = nb ? ['worktree', 'add', '-b', nb, wt, 'HEAD'] : ['worktree', 'add', wt, 'HEAD'];
  await execGit(repoRoot, args, 120_000);
}

export function gitStageFile(cwd: string, filePath: string): Promise<void> {
  return execGit(cwd, ['add', '--', filePath]);
}

export function gitUnstageFile(cwd: string, filePath: string): Promise<void> {
  return execGit(cwd, ['reset', 'HEAD', '--', filePath]);
}

export function gitDiscardFile(cwd: string, filePath: string, area: GitFileEntry['area']): Promise<void> {
  if (area === 'untracked') {
    const fullPath = path.join(cwd, filePath);
    return fs.promises.rm(fullPath, { recursive: true, force: true });
  }
  return execGit(cwd, ['checkout', '--', filePath]);
}

/** Queried project path → non-bare worktree roots (for fs access + watchers). */
const worktreeRootsByProject = new Map<string, string[]>();

function worktreeCacheKey(projectPath: string): string {
  return projectPath.replace(/\\/g, '/');
}

export function clearWorktreeRootsCache(): void {
  worktreeRootsByProject.clear();
}

function recordWorktreeRoots(projectPath: string, worktrees: GitWorktree[]): void {
  const roots = worktrees.filter((w) => !w.isBare).map((w) => w.path.replace(/\\/g, '/'));
  worktreeRootsByProject.set(worktreeCacheKey(projectPath), roots);
}

/**
 * True when the path lies under a linked worktree of a known project (sibling dirs, etc.),
 * so fs handlers can read files a session opened from that checkout.
 * Populated when `getGitWorktrees` runs for that project's stored root path.
 */
export function isPathWithinKnownLinkedWorktree(resolvedAbsolute: string): boolean {
  const target = path.resolve(resolvedAbsolute);
  const state = loadState();
  for (const p of state.projects) {
    const roots = worktreeRootsByProject.get(worktreeCacheKey(p.path));
    if (!roots) continue;
    for (const root of roots) {
      const resolvedRoot = path.resolve(root);
      if (target === resolvedRoot || target.startsWith(resolvedRoot + path.sep)) return true;
    }
  }
  return false;
}

export function getGitWorktrees(cwd: string): Promise<GitWorktree[]> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['worktree', 'list', '--porcelain'],
      { cwd, timeout: 5000 },
      (err, stdout) => {
        if (err) {
          worktreeRootsByProject.delete(worktreeCacheKey(cwd));
          resolve([]);
          return;
        }

        const worktrees: GitWorktree[] = [];
        const blocks = stdout.split('\n\n');

        for (const block of blocks) {
          const lines = block.trim().split('\n');
          if (lines.length === 0 || !lines[0]) continue;

          let path = '';
          let head = '';
          let branch: string | null = null;
          let isBare = false;

          for (const line of lines) {
            if (line.startsWith('worktree ')) {
              path = line.slice('worktree '.length);
            } else if (line.startsWith('HEAD ')) {
              head = line.slice('HEAD '.length);
            } else if (line.startsWith('branch ')) {
              const ref = line.slice('branch '.length);
              branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
            } else if (line === 'bare') {
              isBare = true;
            } else if (line === 'detached') {
              branch = null;
            }
          }

          if (path) {
            worktrees.push({ path, head, branch, isBare });
          }
        }

        recordWorktreeRoots(cwd, worktrees);
        resolve(worktrees);
      }
    );
  });
}

export function getGitRemoteUrl(cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', ['remote', 'get-url', 'origin'], { cwd }, (err, stdout) => {
      if (err) { resolve(null); return; }
      const raw = stdout.trim();
      // Normalize SSH (git@github.com:owner/repo.git) to HTTPS
      const ssh = raw.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
      if (ssh) { resolve(`https://${ssh[1]}/${ssh[2]}`); return; }
      // Strip trailing .git from HTTPS URLs
      resolve(raw.replace(/\.git$/, '') || null);
    });
  });
}
