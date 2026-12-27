import { tryRun, type RunOptions, type RunResult } from './process.ts';
import type { Programs } from './programs.ts';
import { words } from './words/index.ts';

/** Пустое дерево: атрибуты из проекта не читаются, значит, и его фильтры не запускаются. */
const NO_ATTRS = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
/** Чужой проект ничего не запускает при чтении: ни хуков, ни слежения, ни фильтров, ни проверки подписей, ни своей команды ssh, ни отличий внутри подмодуля: их git ищет отдельным запуском, без наших запретов. */
const QUIET = [
  'core.hooksPath=/dev/null', 'core.fsmonitor=false', 'core.quotePath=false', 'protocol.ext.allow=never', 'submodule.recurse=false', 'diff.submodule=short', 'diff.external=', 'core.pager=cat',
  'log.showSignature=false', 'core.sshCommand=false', 'core.askPass=',
].flatMap((v) => ['-c', v]);
/** Команды, которые прогоняют файлы через фильтры из настроек. */
const FILTERED = new Set(['status', 'diff', 'checkout-index', 'blame']);

/** Где сама команда: перед ней бывает `--git-dir=…`. */
const commandAt = (args: readonly string[]): number => args.findIndex((a) => !a.startsWith('--'));
/**
 * Правки внутри подмодуля git ищет отдельным запуском в нём самом, уже с его настройками: сработал бы фильтр оттуда. Поэтому внутрь не заглядываем,
 * новый коммит подмодуля виден и так. Только параметром: настройку перебила бы `submodule.<имя>.ignore` из проекта.
 */
const ownOnly = (args: readonly string[]): readonly string[] => {
  const at = commandAt(args);
  return ['status', 'diff'].includes(args[at] ?? '') ? args.toSpliced(at + 1, 0, '--ignore-submodules=dirty') : args;
};

/** Ответ вместо git, когда самой программы нет. Это код, а не текст: по нему отказ узнаёт `sources`, поэтому слово одно на всех языках. */
export const NO_GIT = 'git не найден';

export interface Git {
  (dir: string, args: readonly string[], opts?: RunOptions): Promise<RunResult>;
  /** stdout удачного запуска; null — git отказал. */
  text(dir: string, args: readonly string[], opts?: RunOptions): Promise<string | null>;
}

/** Тот же git, но каждую его команду прерывает `signal`. Прерванная похожа на отказ: перед записью результата сигнал надо проверить. */
export function stoppable(git: Git, signal: AbortSignal): Git {
  const more = (o: RunOptions = {}): RunOptions => ({ signal, ...o });
  return Object.assign((dir: string, args: readonly string[], o?: RunOptions) => git(dir, args, more(o)), { text: (dir: string, args: readonly string[], o?: RunOptions) => git.text(dir, args, more(o)) });
}

export function createGit(programs: Programs): Git {
  const raw = async (dir: string, args: readonly string[], opts: RunOptions): Promise<RunResult> => {
    const file = await programs.find('git');
    if (!file) return { stdout: '', stderr: NO_GIT, code: -1, stopped: null, crashed: false, ms: 0 };
    const env = await programs.env({ GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GIT_NO_LAZY_FETCH: '1', GIT_ATTR_SOURCE: NO_ATTRS, LC_ALL: 'en_US.UTF-8', ...opts.env });
    return tryRun(file, [...QUIET, '-C', dir, ...args], { timeoutMs: 120_000, keep: 200_000_000, ...opts, env });
  };
  /** Фильтр можно включить и мимо дерева, через `.git/info/attributes`: обнуляем все, какие есть в настройках. */
  const noFilters = async (dir: string, args: readonly string[]): Promise<Record<string, string>> => {
    const at = args.slice(0, commandAt(args));
    const r = await raw(dir, [...at, 'config', '--includes', '--name-only', '-z', '--get-regexp', '^filter\\.'], {});
    // 1 — фильтров нет; любой другой отказ значит, что прочитать настройки не вышло.
    if (r.code !== 0 && r.code !== 1) throw new Error(words().git.config);
    const names = [...new Set(r.stdout.split('\0').flatMap((k) => /^filter\.(.+)\.[^.]+$/s.exec(k)?.[1] ?? []))];
    const pairs = names.flatMap((n) => [['clean', ''], ['smudge', ''], ['process', ''], ['required', 'false']].map(([k, v]) => [`filter.${n}.${k!}`, v!] as const));
    return Object.fromEntries([['GIT_CONFIG_COUNT', String(pairs.length)], ...pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])]) as Record<string, string>;
  };
  const call = async (dir: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> => {
    if (!args.some((a) => FILTERED.has(a))) return raw(dir, args, opts);
    let safe: Record<string, string>;
    try { safe = await noFilters(dir, args); } catch (e) { return { stdout: '', stderr: e instanceof Error ? e.message : String(e), code: -1, stopped: null, crashed: false, ms: 0 }; }
    return raw(dir, ownOnly(args), { ...opts, env: { ...opts.env, ...safe } });
  };
  return Object.assign(call, {
    async text(dir: string, args: readonly string[], opts?: RunOptions) {
      const r = await call(dir, args, opts);
      return r.code === 0 ? r.stdout : null;
    },
  });
}
