import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // For the modules of the web app that hold state (`*.svelte.ts`).
  plugins: [svelte()],
  test: {
    include: ['test/**/*.test.ts', 'web/src/**/*.test.ts'],
    environment: 'node',
    globalSetup: './test/global-setup.ts',
    env: { LOG_LEVEL: 'silent' },
    testTimeout: 15_000,
  },
});
