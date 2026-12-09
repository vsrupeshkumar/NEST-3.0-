import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'src/core/**',
        'src/security/**',
        'src/os/**',
        'src/resolvers/**',
        'src/integrations/**',
        'src/storage/**',
        'src/labs/**',
        'src/memory/**',
        'src/audit/**',
        'src/resolution/**',
      ],
      reporter: ['text-summary', 'json-summary'],
      // Ratchet: set just under the measured baseline (2026-12-03); raise, never lower.
      thresholds: { statements: 84, branches: 74, functions: 85, lines: 87 },
    },
  },
});
