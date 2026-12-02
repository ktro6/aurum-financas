import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared/src'),
      '@': path.resolve(__dirname, 'client/src'),
    },
  },
  test: {
    environment: 'node',
    include: ['server/tests/**/*.test.ts'],
  },
});
