/** The deployment commit Render supplies; `unknown` is explicit when metadata is unavailable. */
export function readVersion(env: Record<string, string | undefined>): string {
  const commit = env['RENDER_GIT_COMMIT']?.trim();
  return commit && commit.length > 0 ? commit : 'unknown';
}
