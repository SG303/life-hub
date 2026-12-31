import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'web/src/**/*.test.ts'],
    environment: 'node',
    globalSetup: './test/global-setup.ts',
    env: { LOG_LEVEL: 'silent' },
    testTimeout: 15_000,
  },
});
