import { defineConfig } from 'vitest/config';

/** Проверки на настоящих программах: нужны установленные claude и codex, вход не нужен. */
export default defineConfig({ test: { include: ['tests/live/**/*.test.ts'], fileParallelism: false } });
