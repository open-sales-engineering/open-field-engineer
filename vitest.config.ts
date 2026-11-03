import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/server/**/*.test.ts'],
    environment: 'node',
    maxWorkers: 2,
    restoreMocks: true,
    clearMocks: true,
  },
});
