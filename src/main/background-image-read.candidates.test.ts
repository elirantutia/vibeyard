import { describe, it, expect, vi } from 'vitest';

vi.mock('./platform', () => ({ isWin: true }));

import { collectBackgroundImageCandidates } from './background-image-read';

describe('collectBackgroundImageCandidates (Windows)', () => {
  it('maps a /mnt/<drive>/ path to the Windows drive path', () => {
    const c = collectBackgroundImageCandidates('/mnt/c/Users/u/bg.png');
    expect(c.some((p) => p.endsWith('C:\\Users\\u\\bg.png'))).toBe(true);
  });

  it('does not offer a unix-style absolute path as a candidate', () => {
    const c = collectBackgroundImageCandidates('/home/u/bg.png');
    expect(c.some((p) => p.includes('home'))).toBe(false);
  });
});
