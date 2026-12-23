import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { tryRun } from './process.ts';

const BEGIN = '__PRPG_PATH__';
const WINDOWS = process.platform === 'win32';

/** Приложение из Finder видит короткий PATH: настоящий спрашиваем у оболочки входа, один раз. */
async function loginPath(): Promise<string> {
  if (WINDOWS) return '';
  const shell = process.env.SHELL && isAbsolute(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
  const r = await tryRun(shell, ['-lic', `printf '%s%s%s' '${BEGIN}' "$PATH" '${BEGIN}'`], { timeoutMs: 8_000, env: cleanEnv() });
  return r.stdout.split(BEGIN)[1] ?? '';
}

function extraDirs(): string[] {
  const h = homedir();
  return WINDOWS
    ? ['.local\\bin', 'AppData\\Roaming\\npm', '.bun\\bin'].map((d) => join(h, d))
    : ['/opt/homebrew/bin', '/usr/local/bin', join(h, '.local/bin'), join(h, '.npm-global/bin'), join(h, '.bun/bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
}

/** Ключи и настройки чужих запусков: исполнитель платит входом пользователя, а не ключом из окружения. */
const FOREIGN = /^(ANTHROPIC_|OPENAI_|CLAUDE|CODEX_|AWS_|GOOGLE_|AZURE_|GITHUB_TOKEN$|GH_TOKEN$|NODE_OPTIONS$|ELECTRON_|GIT_|npm_|DYLD_|LD_PRELOAD$)/;
const KEEP = new Set(['CLAUDE_CONFIG_DIR', 'CODEX_HOME']);

function cleanEnv(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && (KEEP.has(e[0]) || !FOREIGN.test(e[0]))));
}

/** Имена найденных ключей — только чтобы сказать о них пользователю. */
export const ignoredKeys = (): string[] => ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].filter((k) => process.env[k]);

/** На Mac `/usr/bin/git` — обёртка Xcode: на каждый запуск она заново ищет настоящий git, а мы зовём его сотнями. `xcode-select`, в отличие от неё, не предлагает установить инструменты. */
const SHIM = '/usr/bin/git';
async function realGit(): Promise<string> {
  const r = await tryRun('/usr/bin/xcode-select', ['-p'], { timeoutMs: 5_000, env: cleanEnv() });
  const dir = r.stdout.trim();
  return r.code === 0 && isAbsolute(dir) ? join(dir, 'usr/bin/git') : SHIM;
}
const runs = async (p: string): Promise<boolean> => { try { await access(p, constants.X_OK); return (await stat(p)).isFile(); } catch { return false; } };

export interface Programs {
  find(name: string): Promise<string | null>;
  env(extra?: Record<string, string>): Promise<Record<string, string>>;
  /** Забыть найденное: пользователь только что поставил программу. */
  refresh(): void;
}

/** `first` — папка с подставными программами для тестов. */
export function createPrograms(first?: string): Programs {
  let dirs: Promise<string[]> | null = null;
  let git: Promise<string> | null = null;
  const search = (): Promise<string[]> => (dirs ??= loginPath().then((p) => {
    const all = [...(first ? [first] : []), ...p.split(delimiter), ...(process.env.PATH ?? '').split(delimiter), ...extraDirs()];
    return [...new Set(all.filter((d) => isAbsolute(d)))];
  }));
  return {
    async find(name) {
      for (const d of await search()) {
        for (const f of WINDOWS ? [`${name}.exe`, `${name}.cmd`] : [name]) {
          const p = join(d, f);
          if (!await runs(p)) continue;
          if (p !== SHIM || process.platform !== 'darwin') return p;
          // Xcode могли убрать или обновить, пока мы работаем: тогда остаётся обёртка.
          const real = await (git ??= realGit());
          return await runs(real) ? real : p;
        }
      }
      return null;
    },
    async env(extra = {}) {
      return { ...cleanEnv(), PATH: (await search()).join(delimiter), ...extra };
    },
    refresh() { dirs = null; git = null; },
  };
}

/** PATH, где рядом с программой первым стоит её собственная папка: `node` от nvm лежит там же. */
export const withOwnDir = (env: Record<string, string>, file: string): Record<string, string> =>
  ({ ...env, PATH: [dirname(file), env.PATH ?? ''].join(delimiter) });
