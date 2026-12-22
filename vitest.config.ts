import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

/** Половина ядер: во время прогона на Mac можно работать. Тесты испытаний запускают vitest внутри vitest — ему хватает одного процесса, иначе каждый занял бы все ядра. */
export default defineConfig({ test: { setupFiles: ['tests/cleanup.ts'], include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'], exclude: ['tests/e2e/**', 'tests/live/**'], testTimeout: 20_000, minWorkers: 1, maxWorkers: Math.max(1, Math.floor(availableParallelism() / 2)), env: { VITEST_MIN_FORKS: '1', VITEST_MAX_FORKS: '1' } } });
