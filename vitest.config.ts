import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { setupFiles: ['tests/cleanup.ts'], include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'], exclude: ['tests/e2e/**', 'tests/live/**'], testTimeout: 20_000 } });
