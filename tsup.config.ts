import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'tsup';

function tryGit(cmd: string): string | null {
  try {
    const out = execSync(cmd, {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    })
      .toString('utf8')
      .trim();
    return out || null;
  } catch {
    return null;
  }
}

export default defineConfig({
  entry: ['server/src/index.ts', 'server/src/mcp-stdio.ts'],
  outDir: 'dist/server',
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  splitting: false,
  esbuildOptions(options) {
    options.alias = {
      '@shared': path.resolve(__dirname, 'shared/src'),
    };
  },
  onSuccess: async () => {
    const srcMigrations = path.resolve(__dirname, 'server/src/db/migrations');
    const dstMigrations = path.resolve(__dirname, 'dist/server/migrations');
    if (fs.existsSync(srcMigrations)) {
      fs.cpSync(srcMigrations, dstMigrations, { recursive: true });
    }

    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')
    ) as { version?: string };
    const commit =
      process.env.APP_COMMIT?.trim() ||
      process.env.GIT_COMMIT?.trim() ||
      process.env.GITHUB_SHA?.trim() ||
      tryGit('git rev-parse HEAD') ||
      'unknown';
    const branch =
      process.env.GIT_BRANCH?.trim() ||
      process.env.GITHUB_REF_NAME?.trim() ||
      tryGit('git rev-parse --abbrev-ref HEAD') ||
      'unknown';

    const buildInfo = {
      version: process.env.APP_VERSION?.trim() || pkg.version || '1.0.0',
      commit,
      shortCommit: commit !== 'unknown' ? commit.slice(0, 7) : 'unknown',
      branch,
      builtAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.resolve(__dirname, 'dist/server/build-info.json'),
      JSON.stringify(buildInfo, null, 2) + '\n',
      'utf8'
    );
  },
});
