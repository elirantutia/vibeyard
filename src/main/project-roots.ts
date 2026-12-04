import * as path from 'path';
import { localProjectFolder } from '../shared/project-folder';

interface RootSource {
  path: string;
  remoteHost?: string;
}

/**
 * Local directories the main-process fs sandbox trusts: each local project's
 * path. Remote (SSH) projects are skipped — their `path` names a directory on
 * the host, not on this machine — and so are empty paths: `'' + sep` is the
 * filesystem root on POSIX and would admit every path.
 */
export function knownProjectRoots(projects: RootSource[]): string[] {
  const roots: string[] = [];
  for (const p of projects) {
    const folder = localProjectFolder(p);
    if (folder) roots.push(path.resolve(folder));
  }
  return roots;
}

/** Whether `resolvedPath` is one of `roots` or inside one. */
export function isWithinRoots(resolvedPath: string, roots: string[]): boolean {
  return roots.some((root) => resolvedPath === root || resolvedPath.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
}
