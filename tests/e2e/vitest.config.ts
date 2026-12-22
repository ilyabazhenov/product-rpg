import { defineConfig } from 'vitest/config';

/** Собранное приложение целиком, на подставных программах: `npm run e2e`. Испытание в нём запускает настоящий vitest: ему хватает одного процесса. */
export default defineConfig({ test: { include: ['tests/e2e/**/*.test.ts'], testTimeout: 120_000, hookTimeout: 60_000, fileParallelism: false, env: { PRPG_RUN: String(process.pid), VITEST_MIN_FORKS: '1', VITEST_MAX_FORKS: '1' } } });
