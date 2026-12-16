import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'tsup';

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
  },
});
