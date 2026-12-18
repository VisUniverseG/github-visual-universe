import { describe, expect, it } from 'vitest';
import { readVersion } from './version.js';

describe('readVersion', () => {
  it('uses the deployment commit when Render supplies it', () => {
    expect(readVersion({ RENDER_GIT_COMMIT: ' 0123456789abcdef  ' })).toBe('0123456789abcdef');
  });

  it('reports unavailable metadata explicitly', () => {
    expect(readVersion({})).toBe('unknown');
    expect(readVersion({ RENDER_GIT_COMMIT: '   ' })).toBe('unknown');
  });
});
