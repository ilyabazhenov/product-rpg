import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { inFacts } from '../core/evidence.ts';
import { isOffice } from '../core/files.ts';
import { isLockFile, LOCK_LIMIT } from '../core/locks.ts';
import { cloneDir, exists, inside, realPath, removeDir, walk } from '../platform/files.ts';
import type { Git } from '../platform/git.ts';

/** Откуда берём историю: рабочая папка или своя копия без рабочих файлов. */
export interface Repo { dir: string; git: boolean; ref: string }

const SECRET = /(^|\/)(\.env(?![^/]*\.(example|sample|template|dist)$)(\.[^/]*)?|[^/]*\.(pem|p12|pfx|key|keystore|jks|mobileprovision)|id_(rsa|ed25519|ecdsa)|\.netrc|\.npmrc|credentials\.json)$/i;
const HEAVY = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|mp[34]|m4a|wav|flac|ogg|mov|avi|mkv|webm|zip|gz|tgz|bz2|xz|7z|rar|dmg|pkg|exe|msi|deb|rpm|jar|war|so|dylib|dll|a|o|node|onnx|gguf|bin|safetensors|mlmodelc?|woff2?|ttf|otf|eot|pdf|pptx?|docx?|xlsx?|key|sqlite3?|db|parquet)$/i;
const SKIP_DIR = /^(node_modules|\.git|\.build|build|dist|out|release|DerivedData|Pods|\.venv|venv|target|\.next|coverage|__pycache__)$/;
const BIG = 1_500_000;

export const isSecretFile = (f: string): boolean => SECRET.test(f);
export const isHeavyFile = (f: string): boolean => HEAVY.test(f);

export interface Snapshot { dir: string; files: string[]; commit: string | null; /** Не показаны: секреты, картинки, большие файлы, ссылки. */ left: string[]; date: string }

export async function headOf(git: Git, r: Repo): Promise<{ hash: string; at: string } | null> {
  const t = await git.text(r.dir, ['show', '-s', '--format=%H %cI', r.ref]);
  const [hash, at] = (t ?? '').trim().split(' ');
  return hash && at ? { hash, at } : null;
}

export const isGit = async (git: Git, dir: string): Promise<boolean> => (await git.text(dir, ['rev-parse', '--git-dir'])) !== null;
export const topLevel = async (git: Git, dir: string): Promise<string | null> => (await git.text(dir, ['rev-parse', '--show-toplevel']))?.trim() || null;

/** Когда строки файла попали в историю: самая поздняя из них. `commit` null — файл на диске, незакоммиченное считается нынешним; `copy` — его содержимое в снимке: сам файл могли уже изменить. */
export async function lineTime(git: Git, r: Repo, commit: string | null, file: string, line: number, count: number, copy?: string): Promise<string | null> {
  // Пути коммита идут от корня репозитория, а источник может быть папкой внутри него.
  const dir = commit ? (await topLevel(git, r.dir)) ?? r.dir : r.dir;
  const t = await git.text(dir, ['blame', '--no-textconv', '--no-ignore-revs-file', '--line-porcelain', '-L', `${line},+${Math.max(1, count)}`, ...(commit ? [commit] : copy ? ['--contents', copy] : []), '--', file]);
  const times = [...(t ?? '').matchAll(/^committer-time (\d+)$/gm)].map((m) => Number(m[1]));
  const last = new Date(Math.max(...times) * 1000);
  return Number.isNaN(last.getTime()) ? null : last.toISOString();
}

/** owner/name из адреса GitHub. */
export function githubName(url: string): string | null {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/|github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(url.trim());
  return m && m[2] !== '.' && m[2] !== '..' ? `${m[1]}/${m[2]}` : null;
}

export async function remoteOf(git: Git, dir: string): Promise<string | null> {
  const t = await git.text(dir, ['config', '--get-regexp', '^remote\\..*\\.url$']);
  const lines = (t ?? '').split('\n').filter(Boolean).sort((a, b) => Number(b.startsWith('remote.origin.')) - Number(a.startsWith('remote.origin.')));
  for (const l of lines) { const n = githubName(l.slice(l.indexOf(' ') + 1)); if (n) return n; }
  return null;
}

interface Entry { mode: string; size: number; path: string }
async function tree(git: Git, r: Repo): Promise<Entry[]> {
  const t = await git.text(r.dir, ['ls-tree', '-r', '-l', '-z', '--full-tree', r.ref]);
  return (t ?? '').split('\0').filter(Boolean).map((l) => {
    const tab = l.indexOf('\t');
    const [mode, , , size] = l.slice(0, tab).split(/\s+/);
    return { mode: mode!, size: Number(size) || 0, path: l.slice(tab + 1) };
  });
}

/**
 * Путь из чужого репозитория, по которому можно писать и читать: git хранит и `..`, и такой файл лёг бы вне нашей папки. Списки git пропускаем через неё.
 * Папка с именем наших фактов в проекте — подделка: в снимок не берём на любой глубине.
 */
export const safePath = (p: string): boolean => !p.startsWith('/') && !p.split('/').includes('..') && !inFacts(p);
const wanted = (e: Entry): boolean => e.mode.startsWith('100') && safePath(e.path) && !isSecretFile(e.path) && !isHeavyFile(e.path) && e.size <= (isLockFile(e.path) ? LOCK_LIMIT : BIG);

/** Снимок коммита: файлы из истории, а не из рабочей папки. Ничего из проекта не запускается. */
export async function snapshotCommit(git: Git, r: Repo, dest: string): Promise<Snapshot> {
  const head = await headOf(git, r);
  if (!head) throw new Error('В проекте ещё нет коммитов');
  const all = await tree(git, r);
  const take = all.filter(wanted).map((e) => e.path);
  await mkdir(dest, { recursive: true });
  await checkout(git, r.dir, head.hash, dest, take);
  return { dir: dest, files: take, commit: head.hash, date: head.at, left: all.filter((e) => !wanted(e)).map((e) => e.path) };
}

const OFFICE_LIMIT = 80_000_000;
const OFFICE_MAX = 30;
/** Слайды и документы снимка целиком, в свою временную папку. `path` null — файл слишком большой, лишний или не выписался. */
export async function officeFiles(git: Git, r: Repo, snap: Snapshot, dest: string): Promise<{ file: string; path: string | null }[]> {
  const names = snap.left.filter((f) => isOffice(f) && safePath(f) && !/(^|\/)~\$/.test(f)).sort();
  const sizes = snap.commit ? new Map((await tree(git, { ...r, ref: snap.commit })).filter((e) => e.mode.startsWith('100')).map((e) => [e.path, e.size])) : null;
  const take: string[] = [];
  for (const f of names) {
    // Папка по пути может оказаться ссылкой наружу.
    const s = sizes || !(await inside(r.dir, f)) ? null : await lstat(join(r.dir, f)).catch(() => null);
    const size = sizes ? sizes.get(f) : s?.isFile() ? s.size : undefined;
    if (size !== undefined && size <= OFFICE_LIMIT && take.length < OFFICE_MAX) take.push(f);
  }
  await mkdir(dest, { recursive: true });
  if (snap.commit && take.length > 0) await checkout(git, r.dir, snap.commit, dest, take);
  else for (const f of take) { await mkdir(dirname(join(dest, f)), { recursive: true }); await copyFile(join(r.dir, f), join(dest, f)); }
  return names.map((file) => ({ file, path: take.includes(file) ? join(dest, file) : null }));
}

/** Файлы папки без git: всё, кроме сборок и библиотек. */
export const plainFiles = (dir: string, links = false): Promise<string[]> => walk(dir, (n, d) => (d ? SKIP_DIR.test(n) : false), undefined, links);

/** Снимок рабочей папки: то, что не исключено из git. Без git — все файлы, кроме сборок. */
export async function snapshotFolder(git: Git, dir: string, hasGit: boolean, dest: string): Promise<Snapshot> {
  const listed = hasGit
    ? ((await git.text(dir, ['ls-files', '-z', '-co', '--exclude-standard'])) ?? '').split('\0').filter(Boolean)
    : await plainFiles(dir, true);
  const files: string[] = [];
  const left: string[] = [];
  for (const f of [...new Set(listed)].filter(safePath)) {
    const s = await lstat(join(dir, f)).catch(() => null);
    // По ссылке не ходим, но помним о ней, как и в снимке коммита: «файла нет» было бы неправдой.
    if (s?.isSymbolicLink()) { left.push(f); continue; }
    if (!s?.isFile()) continue;
    // Папка по пути может оказаться ссылкой наружу.
    if (!wanted({ mode: '100644', size: s.size, path: f }) || !(await inside(dir, f))) { left.push(f); continue; }
    await mkdir(dirname(join(dest, f)), { recursive: true });
    await copyFile(join(dir, f), join(dest, f));
    files.push(f);
  }
  return { dir: dest, files, commit: null, left, date: new Date().toISOString() };
}

/** Выписать файлы коммита в папку: `only` — эти, иначе все. Индекс временный, проект не меняется. */
async function checkout(git: Git, repoDir: string, hash: string, dest: string, only: readonly string[] | null): Promise<void> {
  const gitDir = (await git.text(repoDir, ['rev-parse', '--absolute-git-dir']))?.trim();
  const index = join(tmpdir(), `prpg-index-${randomUUID()}`);
  const env = { GIT_INDEX_FILE: index };
  const at = [`--git-dir=${gitDir ?? ''}`, `--work-tree=${dest}`];
  try {
    const a = await git(dest, [...at, 'read-tree', hash], { env });
    const b = a.code !== 0 ? a : only
      ? await git(dest, [...at, 'checkout-index', '-f', '-z', '--stdin'], { env, stdin: only.map((p) => `${p}\0`).join('') })
      : await git(dest, [...at, 'checkout-index', '-f', '-a'], { env });
    if (!gitDir || b.code !== 0) throw new Error('Не удалось сделать копию проекта');
  } finally { await removeDir(index); }
}

/** Копия проекта. Папку по ссылке раскрываем: иначе «копией» стала бы та же ссылка, и работа шла бы в настоящем проекте. */
async function cloneProject(git: Git, dir: string, dest: string, signal?: AbortSignal): Promise<void> {
  const real = await realPath(dir);
  if (!real) throw new Error('Папки проекта больше нет');
  await cloneDir(real, dest, signal);
  // Рабочие копии внутри проекта пишут в настоящее хранилище: в нашей копии их не держим.
  for (const w of await worktrees(git, real)) if (w.path.startsWith(real + sep)) await removeDir(join(dest, relative(real, w.path)));
}

/**
 * Копия для испытания: последний коммит плюс то, что исключено из git (библиотеки, сборки).
 * Незакоммиченное в неё не попадает. Сам проект только читается.
 */
export async function copyProject(git: Git, r: Repo, dest: string, signal?: AbortSignal): Promise<string[]> {
  const head = r.git ? await headOf(git, r) : null;
  if (r.git && !head) throw new Error('В проекте ещё нет коммитов');
  if (r.git && (await git.text(r.dir, ['rev-parse', '--is-bare-repository']))?.trim() === 'true') {
    await mkdir(dest, { recursive: true });
    await checkout(git, r.dir, head!.hash, dest, null);
    return (await tree(git, r)).map((e) => e.path).filter(safePath);
  }
  await cloneProject(git, r.dir, dest, signal);
  if (!head) return plainFiles(dest);
  const files = (await tree(git, r)).map((e) => e.path).filter(safePath);
  const known = new Set(files);
  const split = (t: string | null): string[] => (t ?? '').split('\0').filter(Boolean).filter(safePath);
  const prefix = (await git.text(r.dir, ['rev-parse', '--show-prefix']))?.trim() ?? '';
  if (prefix) throw new Error('Источник — папка внутри репозитория. Укажите его корень');
  const changed = [...split(await git.text(r.dir, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', head.hash])), ...split(await git.text(r.dir, ['ls-files', '-z', '-o', '--exclude-standard']))];
  // Сначала убираем, потом выписываем: выписанная ссылка увела бы удаление в настоящую папку. `inside` — запас: проект могли менять, пока он копировался.
  for (const f of changed) if (!known.has(f) && await inside(dest, dirname(f))) await removeDir(join(dest, f));
  await checkout(git, r.dir, head.hash, dest, changed.filter((f) => known.has(f)));
  await cutOff(git, dest);
  return files;
}

/** Хранилище в копии ведёт наружу: оно файл, ссылка, внутри есть ссылки или названа чужая рабочая папка. */
async function isBorrowed(git: Git, dest: string, meta: string): Promise<boolean> {
  if (!(await lstat(meta)).isDirectory()) return true;
  for (const e of await readdir(meta, { withFileTypes: true })) if (e.isSymbolicLink() || e.name === 'commondir') return true;
  return (await git(dest, [`--git-dir=${meta}`, 'config', '--includes', '--get', 'core.worktree'])).code !== 1;
}

/** `.git` файлом — рабочая копия чужого хранилища: команды в ней меняли бы настоящий проект. Адреса отправки тоже убираем. */
async function cutOff(git: Git, dest: string): Promise<void> {
  const meta = join(dest, '.git');
  if (!(await exists(meta))) return;
  if (await isBorrowed(git, dest, meta)) { await removeDir(meta); return; }
  // Хранилище называем прямо: испорченное git пропустил бы и взял чужое, из папки выше.
  const own = `--git-dir=${meta}`;
  for (const n of ((await git.text(dest, [own, 'remote'])) ?? '').split('\n').filter(Boolean)) await git(dest, [own, 'remote', 'remove', n]);
}

/** Копия рабочей папки как есть, вместе с незакоммиченным: так проверяем сделанную работу. */
export async function copyWork(git: Git, dir: string, dest: string, signal?: AbortSignal): Promise<void> {
  await cloneProject(git, dir, dest, signal);
  await cutOff(git, dest);
}

/** Отпечаток незакоммиченного: изменился — в папке работали. */
export async function workPrint(git: Git, dir: string): Promise<string | null> {
  const [status, diff] = await Promise.all([git.text(dir, ['status', '--porcelain=v1', '-z', '-uall']), git.text(dir, ['diff', 'HEAD', '--no-ext-diff', '--no-textconv', '--no-renames', '--stat=400'])]);
  if (status === null) return null;
  return status === '' ? '' : createHash('sha256').update(status + (diff ?? '')).digest('hex').slice(0, 16);
}

export interface Worktree { path: string; head: string; branch: string | null }
export async function worktrees(git: Git, dir: string): Promise<Worktree[]> {
  const t = await git.text(dir, ['worktree', 'list', '--porcelain']);
  return (t ?? '').split('\n\n').flatMap((block) => {
    const get = (k: string): string | undefined => block.split('\n').find((l) => l.startsWith(`${k} `))?.slice(k.length + 1);
    const path = get('worktree');
    const head = get('HEAD');
    return path && head && !block.includes('\nprunable') ? [{ path, head, branch: get('branch')?.replace('refs/heads/', '') ?? null }] : [];
  });
}

/** Та же папка во всех рабочих копиях, вместе с ней самой. Папка бывает частью общего репозитория: в копии она там же, а соседние — чужие. */
export async function sameIn(git: Git, dir: string): Promise<{ path: string; copy: Worktree }[]> {
  const [top, own, list] = await Promise.all([topLevel(git, dir), realPath(dir), worktrees(git, dir)]);
  return top && own ? list.map((w) => ({ path: join(w.path, relative(top, own)), copy: w })) : [];
}

/** Файлы, изменившиеся между коммитами; null — сравнить нельзя. */
export async function changedFiles(git: Git, r: Repo, from: string, to: string): Promise<string[] | null> {
  const t = await git.text(r.dir, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', from, to]);
  return t === null ? null : t.split('\0').filter(Boolean);
}

const dirtyLists = (git: Git, dir: string, from = 'HEAD'): Promise<string | null>[] => [git.text(dir, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', from]), git.text(dir, ['ls-files', '-z', '-o', '--exclude-standard'])];
/** Чем папка отличается от коммита: изменённые и новые файлы. */
export async function dirtyFiles(git: Git, dir: string, from: string): Promise<string[]> {
  const [a, b] = await Promise.all(dirtyLists(git, dir, from));
  return [...new Set(`${a ?? ''}\0${b ?? ''}`.split('\0').filter(Boolean))];
}

export interface WorkFiles { base: string | null; files: Record<string, string | null> }
const WORK_MAX = 400;
/** Чем работа отличается от продукта: каждый файл и его содержимое. По ним узнаём её, когда она попадёт в историю. */
export async function workFiles(git: Git, main: Repo, dir: string): Promise<WorkFiles> {
  const head = (await headOf(git, main))?.hash ?? null;
  if (!head) return { base: null, files: {} };
  // Копия могла отстать от продукта: чужие новые файлы — не её работа.
  const base = (await git.text(dir, ['merge-base', head, 'HEAD']))?.trim() || head;
  const split = (t: string | null): string[] => (t ?? '').split('\0').filter((f) => f && !f.includes('\n'));
  const names = [...new Set([...split(await git.text(dir, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', base])), ...split(await git.text(dir, ['ls-files', '-z', '-o', '--exclude-standard']))])];
  if (names.length > WORK_MAX) return { base, files: {} };
  return { base, files: (await hashesOf(git, dir, names)) ?? {} };
}
/** Незакоммиченные файлы папки и их содержимое, пути — от неё самой. null — git не ответил или их слишком много. */
export async function dirtyHashes(git: Git, dir: string): Promise<Record<string, string | null> | null> {
  const lists = await Promise.all([git.text(dir, ['diff', '--name-only', '--relative', '--no-renames', '--no-ext-diff', '-z', 'HEAD']), git.text(dir, ['ls-files', '-z', '-o', '--exclude-standard'])]);
  if (lists.includes(null)) return null;
  const names = [...new Set(lists.join('\0').split('\0').filter((f) => f && !f.endsWith('/')))];
  return names.length > WORK_MAX || names.some((f) => f.includes('\n')) ? null : hashesOf(git, dir, names, HASH_MAX);
}
/** Содержимое каждого файла; null вместо хеша — файла нет или это не файл. Длиннее `big` не читаем: хватит размера и времени. */
async function hashesOf(git: Git, dir: string, names: readonly string[], big = Infinity): Promise<Record<string, string | null> | null> {
  const here: string[] = [];
  const out: Record<string, string | null> = {};
  for (const f of names) {
    const s = await lstat(join(dir, f)).catch(() => null);
    out[f] = s?.isFile() && s.size > big ? `${s.size}:${s.mtimeMs}` : null;
    if (s?.isFile() && s.size <= big) here.push(f);
  }
  const hashes = here.length ? ((await git.text(dir, ['hash-object', '--no-filters', '--stdin-paths'], { stdin: here.map((f) => `${f}\n`).join('') })) ?? '').split('\n').filter(Boolean) : [];
  if (hashes.length !== here.length) return null;
  here.forEach((f, i) => { out[f] = hashes[i]!; });
  return out;
}

const HASH_MAX = 20_000_000;
/** Файлы коммита: путь → права и содержимое. */
async function treeOf(git: Git, dir: string, ref: string): Promise<Map<string, string> | null> {
  const t = await git.text(dir, ['ls-tree', '-r', '--full-tree', '-z', ref]);
  return t === null ? null : new Map(t.split('\0').filter(Boolean).map((l) => { const [mode, , hash] = l.slice(0, l.indexOf('\t')).split(' '); return [l.slice(l.indexOf('\t') + 1), `${mode} ${hash}`]; }));
}
const printOf = (tree: ReadonlyMap<string, string>): string => createHash('sha256').update(JSON.stringify([...tree].sort(([x], [y]) => (x < y ? -1 : 1)))).digest('hex').slice(0, 16);
/**
 * Отпечаток всего, что лежит в рабочей папке: файлы последнего коммита, а поверх них незакоммиченные. Номера коммита в нём нет: сам по себе коммит код не меняет.
 * `workPrint` правку внутри нового файла и правку той же длины не замечает. null — сравнить не с чем: нет git, он не ответил или файлов слишком много.
 */
export async function contentPrint(git: Git, dir: string): Promise<string | null> {
  const top = await topLevel(git, dir);
  if (!top) return null;
  const [tree, ...lists] = await Promise.all([treeOf(git, top, 'HEAD'), ...dirtyLists(git, top)]);
  if (!tree || lists.includes(null)) return null;
  // Рабочую копию внутри проекта git называет папкой, с косой чертой в конце: это другое место.
  const names = [...new Set(lists.join('\0').split('\0').filter((f) => f && !f.endsWith('/')))];
  const files = names.length > WORK_MAX || names.some((f) => f.includes('\n')) ? null : await hashesOf(git, top, names, HASH_MAX);
  if (!files) return null;
  for (const f of names) {
    const s = await lstat(join(top, f)).catch(() => null);
    if (s) tree.set(f, files[f] ? `${s.mode & 0o100 ? '100755' : '100644'} ${files[f]}` : 'не файл'); else tree.delete(f);
  }
  return printOf(tree);
}
/** Тот же отпечаток у коммита: с ним сравниваем папку, в которой после него работали. null — такого коммита здесь нет. */
export async function commitPrint(git: Git, dir: string, commit: string): Promise<string | null> {
  const tree = await treeOf(git, dir, commit);
  return tree && printOf(tree);
}

/** Попала ли работа в историю продукта: каждый её файл встретился в новых коммитах с тем же содержимым. */
export async function landed(git: Git, main: Repo, w: WorkFiles): Promise<boolean> {
  const files = Object.entries(w.files);
  if (!w.base || files.length === 0) return false;
  const t = await git.text(main.dir, ['rev-list', '--objects', `${w.base}..${main.ref}`]);
  if (!t) return false;
  const seen = new Set(t.split('\n'));
  // Переименованный файл новым содержимым не считается, поэтому смотрим и на нынешнее дерево.
  const now = await treeOf(git, main.dir, main.ref);
  if (!now) return false;
  return files.every(([f, h]) => (h === null ? !now.has(f) : seen.has(`${h} ${f}`) || now.get(f)?.split(' ')[1] === h));
}

export const contains = async (git: Git, r: Repo, hash: string): Promise<boolean> => (await git(r.dir, ['merge-base', '--is-ancestor', hash, r.ref])).code === 0;
export const hasCommit = async (git: Git, dir: string, hash: string): Promise<boolean> => (await git(dir, ['cat-file', '-e', `${hash}^{commit}`])).code === 0;
export const showFile = (git: Git, r: Repo, file: string): Promise<string | null> => git.text(r.dir, ['show', '--no-textconv', `${r.ref}:${file}`]);

/** Прежние версии этих файлов — тем же отбором, что и снимок: ни секретов, ни картинок, ни путей наружу. Возвращает, что выписано. */
export async function oldFiles(git: Git, r: Repo, commit: string, names: readonly string[], dest: string): Promise<string[]> {
  const want = new Set(names);
  const take = (await tree(git, { ...r, ref: commit })).filter((e) => want.has(e.path) && wanted(e)).map((e) => e.path);
  await mkdir(dest, { recursive: true });
  if (take.length > 0) await checkout(git, r.dir, commit, dest, take);
  return take;
}

/** Сколько коммитов в истории до этого вместе с ним: чем меньше, тем он раньше. По времени не сравниваем — агент делает несколько коммитов за секунду. */
export async function commitDepth(git: Git, r: Repo, commit: string): Promise<number> {
  const n = Number((await git.text(r.dir, ['rev-list', '--count', commit, '--']))?.trim() || NaN);
  return Number.isFinite(n) ? n : 0;
}

/** Сколько знаков в правке между коммитами. Сам текст никуда не уходит. */
export async function diffSize(git: Git, r: Repo, from: string, to: string, names: readonly string[]): Promise<number> {
  if (names.length === 0) return 0;
  const t = await git.text(r.dir, ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', from, to, '--', ...names.map((f) => `:(top,literal)${f}`)]);
  return t?.length ?? 0;
}

/** Чем отличаются папки `was` и `now` внутри `dir`. Обе собрали мы сами. */
export async function diffDirs(git: Git, dir: string): Promise<string> {
  // Папка не репозиторий, и дерева с пустыми атрибутами в ней нет. `--text` — чтобы `.gitattributes` проекта не спрятал правку.
  const r = await git(dir, ['diff', '--no-index', '--text', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--no-prefix', '--', 'was', 'now'], { env: { GIT_ATTR_SOURCE: undefined } });
  // 1 — отличия есть.
  if (r.code !== 0 && r.code !== 1) throw new Error('Не удалось сравнить код с прежним');
  return r.stdout;
}
