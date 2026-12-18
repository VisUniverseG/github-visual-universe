import { execFile } from 'node:child_process';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const webRoot = cwd();
const execFileAsync = promisify(execFile);
const BUILD_TIMEOUT_MS = 15_000;
const CALLBACK_TEST_TIMEOUT_MS = BUILD_TIMEOUT_MS + 5_000;

async function buildAndVerifyCallbackEntrypoint(base: string): Promise<void> {
  const outDir = await mkdtemp(join(tmpdir(), 'gvu-pages-callback-'));
  const secretSentinel = 'callback-build-secret-sentinel';

  try {
    await execFileAsync(
      process.execPath,
      [
        join(webRoot, '..', '..', 'node_modules', 'vite', 'bin', 'vite.js'),
        'build',
        '--config',
        join(webRoot, 'vite.config.ts'),
        '--mode',
        'production',
        '--outDir',
        outDir,
        '--base',
        base,
        '--logLevel',
        'silent',
      ],
      {
        cwd: webRoot,
        env: {
          ...env,
          VITE_BASE_PATH: base,
          GITHUB_APP_CLIENT_SECRET: secretSentinel,
        },
        timeout: BUILD_TIMEOUT_MS,
      },
    );

    const rootHtmlPath = join(outDir, 'index.html');
    const callbackHtmlPath = join(outDir, 'auth', 'callback', 'index.html');
    expect(existsSync(rootHtmlPath)).toBe(true);
    expect(existsSync(callbackHtmlPath)).toBe(true);

    const rootHtml = await readFile(rootHtmlPath, 'utf8');
    const callbackHtml = await readFile(callbackHtmlPath, 'utf8');
    expect(callbackHtml).toBe(rootHtml);
    expect(rootHtml).not.toContain(secretSentinel);

    const assetReferences = [...rootHtml.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)]
      .map(([, reference]) => reference)
      .filter((reference) => /\.(?:m?js|css)(?:[?#]|$)/i.test(reference ?? ''));
    expect(assetReferences.length).toBeGreaterThan(0);

    for (const reference of assetReferences) {
      expect(reference?.startsWith('//')).toBe(false);
      expect(reference?.startsWith(base)).toBe(true);
      const assetPath = decodeURIComponent(
        (reference ?? '').slice(base.length).split(/[?#]/, 1)[0] ?? '',
      );
      expect(assetPath).not.toBe('');
      expect(existsSync(join(outDir, assetPath))).toBe(true);
    }

    const generatedAssets = await readdir(join(outDir, 'assets'));
    const scripts = generatedAssets.filter((asset) => asset.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      const contents = await readFile(join(outDir, 'assets', script), 'utf8');
      expect(contents).not.toContain(secretSentinel);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

describe('GitHub Pages OAuth callback build entrypoint', () => {
  it.each([
    { base: '/', label: 'the default base path' },
    { base: '/github-visual-universe/', label: 'the GitHub Pages project base path' },
  ])(
    'copies the built application HTML using $label',
    async ({ base }) => {
      await buildAndVerifyCallbackEntrypoint(base);
    },
    CALLBACK_TEST_TIMEOUT_MS,
  );
});
