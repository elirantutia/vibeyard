/**
 * The project's folder on *this* machine, or undefined when it has none: a
 * remote (SSH) project's `path` is on its host. Every project-folder feature
 * (git, file listing, shell cwd, the fs sandbox) asks this instead of checking
 * `remoteHost` itself.
 */
export function localProjectFolder(project: { path: string; remoteHost?: string }): string | undefined {
  return project.remoteHost || !project.path ? undefined : project.path;
}
