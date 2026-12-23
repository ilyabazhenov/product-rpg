import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

/** На Mac `git` в PATH — обёртка Xcode, почти вдвое медленнее настоящего, а тесты зовут его тысячами. */
function realGit(): string {
  if (process.platform !== 'darwin') return 'git';
  try {
    const file = join(execFileSync('/usr/bin/xcode-select', ['-p'], { encoding: 'utf8' }).trim(), 'usr/bin/git');
    return existsSync(file) ? file : 'git';
  } catch { return 'git'; }
}

/**
 * Потоков — четверть ядер: каждый запускает ещё git, node и vitest внутри vitest, и на половине ядер прогон занимал весь Mac.
 * Вложенному vitest хватает одного процесса. Оболочка входа — простой `sh`: настройки `zsh` владельца запускают десятки программ, их проверяет `npm run e2e`.
 */
export default defineConfig({ test: { setupFiles: ['tests/cleanup.ts'], include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'], exclude: ['tests/e2e/**', 'tests/live/**'], testTimeout: 20_000, minWorkers: 1, maxWorkers: Math.max(1, Math.floor(availableParallelism() / 4)), env: { VITEST_MIN_FORKS: '1', VITEST_MAX_FORKS: '1', PRPG_GIT: realGit(), ...(process.platform === 'win32' ? {} : { SHELL: '/bin/sh' }) } } });
