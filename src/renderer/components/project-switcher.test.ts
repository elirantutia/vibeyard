import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ProjectRecord } from '../../shared/types.js';

// project-switcher.ts reads appState.projects and subscribes to unread changes.
// Mock both so filterProjects can be exercised as pure logic in the node env.
const mockProjects: ProjectRecord[] = [];
vi.mock('../state.js', () => ({
  appState: {
    get projects() {
      return mockProjects;
    },
  },
}));
vi.mock('../session-unread.js', () => ({
  hasUnreadInProject: () => false,
  onChange: () => () => {},
}));
vi.mock('../session-activity.js', () => ({
  onChange: () => () => {},
}));
vi.mock('../project-status.js', () => ({
  getProjectStatus: () => 'idle',
  STATUS_PRIORITY: ['input', 'working', 'waiting', 'completed'],
}));

import { filterProjects, orderProjects, projectMarker } from './project-switcher.js';

describe('projectMarker', () => {
  it('keeps the accent dot for the current project regardless of status', () => {
    expect(projectMarker('waiting', true, true)).toContain('quick-open-current-marker');
  });

  it('shows the sidebar status dot for a project that needs attention', () => {
    expect(projectMarker('waiting', false, false)).toContain('class="project-status waiting"');
    expect(projectMarker('input', false, false)).toContain('class="project-status input"');
  });

  it('falls back to the completed dot for unread work with no live status', () => {
    expect(projectMarker('idle', false, true)).toContain('class="project-status completed"');
  });

  it('shows nothing for an idle, read project', () => {
    expect(projectMarker('idle', false, false)).toBe('');
  });
});

function project(name: string, path: string): ProjectRecord {
  // Only the fields filterProjects touches need to be real.
  return { name, path } as ProjectRecord;
}

describe('filterProjects', () => {
  beforeEach(() => {
    mockProjects.length = 0;
    mockProjects.push(
      project('Vibeyard', '/Users/dev/code/vibeyard'),
      project('API Server', '/Users/dev/work/api-server'),
      project('docs-site', '/Users/dev/blog/DOCS'),
    );
  });

  it('returns all projects for an empty query', () => {
    expect(filterProjects('')).toHaveLength(3);
  });

  it('matches on project name, case-insensitively', () => {
    const result = filterProjects('vibe');
    expect(result.map((p) => p.name)).toEqual(['Vibeyard']);
  });

  it('matches on project path, case-insensitively', () => {
    // "DOCS" is upper-case in the path; a lower-case query must still match.
    const result = filterProjects('docs');
    expect(result.map((p) => p.name)).toEqual(['docs-site']);
  });

  it('matches a substring that spans multiple projects', () => {
    const result = filterProjects('/users/dev');
    expect(result).toHaveLength(3);
  });

  it('returns an empty list when nothing matches', () => {
    expect(filterProjects('nonexistent-xyz')).toEqual([]);
  });
});

describe('orderProjects', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  const ids = (out: { id: string }[]) => out.map((p) => p.id).join('');
  const none = () => null;

  it('keeps sidebar order when nothing is recent or needs attention', () => {
    expect(ids(orderProjects(list, [], none))).toBe('abcde');
  });

  it('puts recently used projects first, newest first', () => {
    expect(ids(orderProjects(list, ['d', 'b'], none))).toBe('dbace');
  });

  it('follows the recent ones with other projects showing an indicator, by status priority', () => {
    const attention = (p: { id: string }) =>
      p.id === 'c' ? 'completed' : p.id === 'e' ? 'input' : null;
    expect(ids(orderProjects(list, ['d'], attention))).toBe('decab');
  });

  it('does not let an indicator outrank recency among recent projects', () => {
    const attention = (p: { id: string }) => (p.id === 'b' ? 'input' : null);
    expect(ids(orderProjects(list, ['d', 'b'], attention))).toBe('dbace');
  });

  it('ignores recent ids for projects that no longer exist', () => {
    expect(ids(orderProjects(list, ['zz', 'c'], none))).toBe('cabde');
  });
});
