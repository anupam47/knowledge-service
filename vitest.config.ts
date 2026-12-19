import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
      // Floors derived from the verified Phase 2.4 coverage baseline.
      thresholds: {
        statements: 70,
        branches: 80,
        functions: 75,
        lines: 70,
      },
    },
  },
});
