import { mkdir, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { NO_GIT, type Git } from '../platform/git.ts';
import { exists, removeDir } from '../platform/files.ts';
import { tryRun } from '../platform/process.ts';
import type { Programs } from '../platform/programs.ts';
import { explain } from '../platform/trouble.ts';
import { trusted } from '../platform/trust.ts';
import { githubName } from './repo.ts';
import { W } from './words/index.ts';

const S = W.github;

export type GithubFail = 'noGh' | 'noLogin' | 'noAccess' | 'sso' | 'gone' | 'empty' | 'offline' | 'stopped' | 'disk' | 'failed';
export class GithubError extends Error {
  constructor(readonly kind: GithubFail, message: string) { super(message); }
}

const NAME = '[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+';
/** Вход `gh` разрешает и запись, поэтому читать можно только то, что здесь названо. */
const READS: readonly RegExp[] = [
  /^user$/,
  /^user\/repos\?[\w=&,]+$/,
  new RegExp(`^repos/${NAME}$`),
  new RegExp(`^repos/${NAME}/(releases|actions/runs|actions/workflows|dependabot/alerts|security-advisories|issues|branches|pulls|languages|contents/[A-Za-z0-9_./-]*)(\\?[\\w=&,]+)?$`),
  new RegExp(`^repos/${NAME}/git/trees/[A-Za-z0-9_./-]+(\\?recursive=1)?$`),
];

/** Аргументы `gh api` на чтение. Всё прочее бросает: так запись нельзя вызвать даже по ошибке. */
export function readArgs(path: string, pages = false): string[] {
  if (!READS.some((r) => r.test(path)) || path.includes('..')) throw new Error(S.forbidden(path));
  return ['api', '--method', 'GET', ...(pages ? ['--paginate', '--slurp'] : []), '-H', 'Accept: application/vnd.github+json', path];
}

export interface RepoInfo { name: string; closed: boolean; sizeKb: number; branch: string | null; pushedAt: string | null; about: string; language: string | null; issues: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export function repoInfo(v: unknown): RepoInfo | null {
  if (!isObj(v) || typeof v.full_name !== 'string') return null;
  return {
    name: v.full_name, closed: v.private === true, sizeKb: typeof v.size === 'number' ? v.size : 0, branch: str(v.default_branch),
    pushedAt: str(v.pushed_at), about: str(v.description) ?? '', language: str(v.language), issues: v.has_issues === true,
  };
}

/** Код отказа своего диска. Сеть и GitHub тоже отвечают «Permission denied», их строки пропускаем. */
function diskCode(said: string): string | null {
  const own = said.split('\n').filter((l) => !/failed to connect|couldn't connect|dial tcp|remote:|HTTP \d/i.test(l)).join('\n');
  if (/No space left on device|Disk quota exceeded/i.test(own)) return 'ENOSPC';
  if (/Read-only file system/i.test(own)) return 'EROFS';
  if (/: Operation not permitted/i.test(own)) return 'EPERM';
  return /: Permission denied|insufficient permission for adding/i.test(own) ? 'EACCES' : null;
}
const OFFLINE = /could not resolve|failed to connect|couldn't connect|error connecting|connection (?:was|reset|refused|closed|timed)|network is|timed? ?out|dial tcp|no such host|\b(?:SSL|TLS|EOF\b)|hung up|RPC failed|too slow|HTTP 5\d\d/i;
/** Имена папок и адреса в ответе — чужие слова: репозиторий `connect-app` не должен сойти за обрыв связи. */
const plain = (raw: string): string => raw.replace(/\r/g, '\n').replace(/(?<!\w)'[^'\n]*'/g, '').replace(/https?:\/\/\S+/g, '').replace(/returned error: (?=\d)/g, 'HTTP ');

export function githubFailure(raw: string, repo?: string): GithubError {
  const text = plain(raw);
  const disk = diskCode(text);
  if (disk) return new GithubError('disk', explain({ code: disk }));
  if (raw === NO_GIT) return new GithubError('failed', S.noGit);
  if (/not logged|gh auth login|authentication|HTTP 401|bad credentials/i.test(text)) return new GithubError('noLogin', S.noLogin);
  if (/SAML|SSO/i.test(text)) return new GithubError('sso', S.sso(repo));
  if (/rate limit|HTTP 429/i.test(text)) return new GithubError('offline', S.limit);
  if (/HTTP 403|permission|denied/i.test(text)) return new GithubError('noAccess', S.noAccess(repo));
  if (/HTTP 404|not found|could not read/i.test(text)) return new GithubError('gone', S.gone(repo));
  if (raw.trim() === '' || OFFLINE.test(text)) return new GithubError('offline', S.offline);
  const lines = raw.split(/[\r\n]/).map((l) => l.trim()).filter((l) => l !== '' && !/^[[{]/.test(l));
  const said = (lines.findLast((l) => /^(fatal|error|gh):/i.test(l)) ?? lines.at(-1))?.replaceAll(homedir(), '~').slice(0, 200);
  return new GithubError('failed', S.failed(repo, said ?? null));
}

export interface Github {
  status(signal?: AbortSignal): Promise<{ state: 'ready' | 'missing' | 'login' | 'offline'; login: string | null }>;
  read(path: string, pages?: boolean, signal?: AbortSignal): Promise<unknown>;
  repos(signal?: AbortSignal): Promise<RepoInfo[]>;
  repo(link: string, signal?: AbortSignal): Promise<RepoInfo>;
  /** Своя копия со всей историей, без рабочих файлов. Остановленную загрузку можно продолжить. */
  fetch(repo: string, dir: string, opts: { signal?: AbortSignal; onProgress?: (share: number) => void }): Promise<void>;
  /** Обычная папка с проектом для задания. */
  download(repo: string, to: string, opts: { signal?: AbortSignal; onProgress?: (share: number) => void }): Promise<void>;
}

/** Тот же GitHub, но каждый запрос прерывает `signal`. */
export const stoppable = (g: Github, signal: AbortSignal): Github => ({ ...g, status: () => g.status(signal), read: (path, pages) => g.read(path, pages, signal), repos: () => g.repos(signal), repo: (link) => g.repo(link, signal) });

/** Загрузка молчит две минуты — обрываем: предел в полчаса нужен большим репозиториям, а не зависшим. */
const STUCK = ['http.lowSpeedLimit=1', 'http.lowSpeedTime=120'].flatMap((v) => ['-c', v]);

/** Скачиваем рядом под своим именем: недокачанное после сбоя не примешь за готовую папку, и убрать его можно, не задев чужого. В имени весь репозиторий: `a/app` и `b/app` бывают в одной папке. */
export const partOf = (repo: string, to: string): string => join(dirname(to), `.${repo.replace(/[^\w.-]/g, '+')}.productrpg-part`);

export function createGithub(programs: Programs, git: Git, origin = 'https://github.com'): Github {
  const gh = async (args: readonly string[], signal?: AbortSignal): Promise<{ out: string; err: string; code: number }> => {
    const file = await programs.find('gh');
    if (!file) throw new GithubError('noGh', S.noGh);
    const r = await tryRun(file, args, { env: await programs.env({ GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' }), timeoutMs: 60_000, keep: 60_000_000, ...(signal ? { signal } : {}) });
    if (r.stopped === 'signal') throw new GithubError('stopped', S.stopped);
    return { out: r.stdout, err: r.stderr, code: r.code };
  };

  /** Открытый репозиторий читается и без `gh`. */
  const open = async (path: string, signal?: AbortSignal): Promise<unknown> => {
    let r: Response;
    try { await trusted(signal); r = await fetch(`https://api.github.com/${path}`, { signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]), headers: { Accept: 'application/vnd.github+json' } }); } catch { throw new GithubError('offline', S.offline); }
    if (!r.ok) throw githubFailure(`HTTP ${r.status} ${r.headers.get('x-ratelimit-remaining') === '0' ? 'rate limit' : ''}`, path.split('/').slice(1, 3).join('/'));
    return await r.json() as unknown;
  };

  const read = async (path: string, pages = false, signal?: AbortSignal): Promise<unknown> => {
    const args = readArgs(path, pages);
    const r = await gh(args, signal);
    if (r.code !== 0) throw githubFailure(r.err + r.out, /^repos\/([^/]+\/[^/?]+)/.exec(path)?.[1]);
    try { return JSON.parse(r.out) as unknown; } catch { throw new GithubError('offline', S.odd); }
  };

  /** Ключ даёт сам `gh`, приложение его не видит. */
  const credentials = async (): Promise<string[]> => {
    const file = await programs.find('gh');
    return [...STUCK, '-c', 'credential.helper=', ...(file ? ['-c', `credential.helper=!'${file.replaceAll("'", "'\\''")}' auth git-credential`] : [])];
  };
  const url = (repo: string): string => {
    if (!new RegExp(`^${NAME}$`).test(repo)) throw new Error(S.badName);
    return `${origin}/${repo}.git`;
  };
  const progress = (onProgress?: (s: number) => void) => (line: string): void => {
    const m = /Receiving objects:\s+(\d+)%/.exec(line);
    if (m) onProgress?.(Number(m[1]) / 100);
  };

  return {
    async status(signal) {
      const file = await programs.find('gh');
      if (!file) return { state: 'missing', login: null };
      const r = await gh(['api', '--method', 'GET', 'user'], signal);
      if (r.code === 0) { try { return { state: 'ready', login: str((JSON.parse(r.out) as Record<string, unknown>).login) }; } catch { /* ниже */ } }
      return { state: githubFailure(r.err + r.out).kind === 'noLogin' ? 'login' : 'offline', login: null };
    },
    read,
    async repos(signal) {
      const pages = await read('user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member', true, signal);
      return (Array.isArray(pages) ? pages.flat() : []).map(repoInfo).filter((r): r is RepoInfo => r !== null);
    },
    async repo(link, signal) {
      const name = /^[\w.-]+\/[\w.-]+$/.test(link.trim()) ? link.trim() : githubName(link);
      if (!name) throw new GithubError('gone', S.notLink);
      let v: unknown;
      try { v = await read(`repos/${name}`, false, signal); } catch (e) {
        if (!(e instanceof GithubError) || (e.kind !== 'noGh' && e.kind !== 'noLogin')) throw e;
        v = await open(`repos/${name}`, signal);
      }
      const info = repoInfo(v);
      if (!info) throw new GithubError('gone', S.notFound(name));
      return info;
    },
    async fetch(repo, dir, opts) {
      const from = url(repo);
      const auth = await credentials();
      if (!(await exists(join(dir, 'HEAD')))) {
        await mkdir(dir, { recursive: true });
        const r = await git(dir, ['init', '--bare', '--quiet', '.']);
        if (r.code !== 0) throw githubFailure(r.stderr, repo);
      }
      const take = async (more: string[]): Promise<void> => {
        const r = await git(dir, [...auth, 'fetch', '--progress', '--prune', '--no-recurse-submodules', ...more, from, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*', '+HEAD:refs/prpg/head'], {
          timeoutMs: 30 * 60_000, ...(opts.signal ? { signal: opts.signal } : {}), onLine: progress(opts.onProgress),
        });
        if (r.stopped) throw new GithubError('stopped', S.loadStopped);
        if (r.code !== 0) {
          if (/couldn't find remote ref HEAD|remote HEAD|no matching/i.test(r.stderr)) throw new GithubError('empty', S.empty);
          throw githubFailure(r.stderr, repo);
        }
      };
      // Сначала последний коммит, потом история: остановка между ними не теряет сделанное.
      if (!(await git.text(dir, ['rev-parse', '--verify', '--quiet', 'refs/prpg/head']))) await take(['--depth=1']);
      await take((await git.text(dir, ['rev-parse', '--is-shallow-repository']))?.trim() === 'true' ? ['--unshallow'] : []);
    },
    async download(repo, to, opts) {
      if (await exists(to)) throw new Error(S.taken(to));
      const part = partOf(repo, to);
      await removeDir(part);
      const r = await git('/', [...(await credentials()), 'clone', '--progress', '--no-recurse-submodules', url(repo), part], {
        timeoutMs: 30 * 60_000, ...(opts.signal ? { signal: opts.signal } : {}), onLine: progress(opts.onProgress),
      });
      if (r.stopped || r.code !== 0) await removeDir(part);
      if (r.stopped) throw new GithubError('stopped', S.loadStopped);
      if (r.code !== 0) throw githubFailure(r.stderr, repo);
      // Пока скачивали, папку могли создать.
      if (await exists(to)) { await removeDir(part); throw new Error(S.taken(to)); }
      await rename(part, to);
    },
  };
}
