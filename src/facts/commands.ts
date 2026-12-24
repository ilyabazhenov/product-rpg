import { join, normalize } from 'node:path';
import { readText } from '../platform/files.ts';
import type { FactInput } from './types.ts';

/** Есть ли в проекте команды из правила. `skip` — судить не по чему: другая папка на диске или имя собирают на ходу. null — это не команда. */
export type Commands = (from: string, text: string) => Promise<'ok' | 'bad' | 'skip' | null>;
type Seen = 'ok' | 'bad' | 'skip';

const MAKEFILE = /(^|\/)(GNUmakefile|[Mm]akefile)$/;
const PACKAGE = /(^|\/)package\.json$/;
/** Есть и без записи в `scripts`. */
const BUILT_IN = /^(install|i|ci|add|remove|exec|dlx|init|publish|link|run|outdated|audit|view|pack|version|create|prefix|root|x|-.*)$/;
/** Ключи make, у которых значение идёт отдельным словом. */
const WITH_VALUE = new Set(['-I', '-o', '-W', '--include-dir', '--old-file', '--what-if']);
const TARGET = /^\w[\w.-]*$/;

const dirOf = (f: string): string => f.split('/').slice(0, -1).join('/');
/** Место внутри проекта от его корня; null — снаружи или имя собирают на ходу. */
function inside(at: string, to: string): string | null {
  const dir = to.replace(/^(["'])(.*)\1$/, '$2');
  if (!dir || /^[/~-]|[$<>`*]/.test(dir)) return null;
  const path = normalize(join(at || '.', dir)).replace(/\/+$/, '');
  return path === '.' ? '' : path.startsWith('..') ? null : path;
}

/** Цели make. `open` — часть из них мы не видим: сказать, что цели нет, нельзя. */
interface Targets { names: Set<string>; open: boolean }

async function targetsOf(x: Pick<FactInput, 'dir' | 'files'>, file: string, seen = new Set<string>()): Promise<Targets> {
  seen.add(file);
  const out: Targets = { names: new Set(), open: false };
  const text = await readText(join(x.dir, file));
  if (text === null) return { ...out, open: true };
  for (const line of text.split('\n')) {
    const more = /^[-s]?include\s+([^#]+)/.exec(line);
    for (const name of more ? more[1]!.trim().split(/\s+/) : []) {
      // Пути у include — от папки, где запускают make, а не от самого файла.
      const path = inside(dirOf([...seen][0]!), name);
      if (path !== null && seen.has(path)) continue;
      // В файле окружения целей не бывает, и в git его не кладут.
      if (path === null || !x.files.includes(path) || seen.size >= 20) { out.open ||= !/(^|\/)\.env[\w.]*$/.test(name); continue; }
      const got = await targetsOf(x, path, seen);
      out.open ||= got.open;
      for (const t of got.names) out.names.add(t);
    }
    const rule = more ? null : /^([^\s#:=][^#:=]*)::?(?!=)/.exec(line);
    for (const t of rule ? rule[1]!.trim().split(/\s+/) : []) if (TARGET.test(t)) out.names.add(t); else out.open ||= /[%$]/.test(t);
  }
  return out;
}

/** Команды проекта по папкам. Папку в правиле не назвали — подойдёт любая: о ней часто говорит соседняя фраза. */
export async function commandsOf(x: Pick<FactInput, 'dir' | 'files'>): Promise<Commands> {
  const scripts = new Map<string, Set<string>>();
  for (const f of x.files.filter((p) => PACKAGE.test(p))) {
    try { const j = JSON.parse((await readText(join(x.dir, f))) ?? '{}') as { scripts?: Record<string, string> }; scripts.set(dirOf(f), new Set(Object.keys(j.scripts ?? {}))); } catch { /* не разобрался */ }
  }
  const makefiles = x.files.filter((p) => MAKEFILE.test(p));
  const known = new Map<string, Promise<Targets>>();
  const read = (file: string): Promise<Targets> => { const was = known.get(file) ?? targetsOf(x, file); known.set(file, was); return was; };
  const isDir = (d: string): boolean => d === '' || x.files.some((f) => f.startsWith(`${d}/`));

  /** `at` — папка, названная в команде; null — не названа. */
  const npm = (name: string, at: string | null): Seen => {
    if (at === null) return [...scripts.values()].some((s) => s.has(name)) ? 'ok' : 'bad';
    // npm берёт ближайший package.json вверх по папкам.
    for (let d = at; ; d = dirOf(d)) { const s = scripts.get(d); if (s) return s.has(name) ? 'ok' : 'bad'; if (d === '') return 'bad'; }
  };
  const make = async (words: readonly string[], start: string | null): Promise<Seen | null> => {
    let at = start;
    let file: string | null = null;
    const goals: string[] = [];
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i]!;
      if (w.startsWith('#') || /^[<>]|^\d>/.test(w)) break;
      const dir = /^(?:-C|--directory=)(.+)$/.exec(w)?.[1] ?? (w === '-C' || w === '--directory' ? words[i += 1] ?? '' : null);
      const from = /^(?:-f|--(?:make)?file=)(.+)$/.exec(w)?.[1] ?? (/^(-f|--(make)?file)$/.test(w) ? words[i += 1] ?? '' : null);
      if (dir !== null) { at = inside(at ?? '', dir); if (at === null || !isDir(at)) return 'skip'; }
      else if (from !== null) file = from;
      else if (WITH_VALUE.has(w)) i += 1;
      else if (/^(-[jl]|--(jobs|load-average))$/.test(w)) { if (/^[\d.]+$/.test(words[i + 1] ?? '')) i += 1; }
      else if (w.startsWith('-') || /^\w+[:?+]?=/.test(w)) continue;
      else if (TARGET.test(w)) goals.push(w);
      else return 'skip';
    }
    if (goals.length === 0) return null;
    const path = file === null ? null : inside(at ?? '', file);
    if (file !== null && (path === null || !x.files.includes(path))) return 'skip';
    const files = path !== null ? [path] : makefiles.filter((f) => at === null || dirOf(f) === at);
    const all = await Promise.all(files.map(read));
    // Папку не назвали — речь скорее всего о корне: недочитанный Makefile в глубине цель не оправдывает.
    const main = at === null && files.some((f) => dirOf(f) === '');
    const open = all.some((t, i) => t.open && (!main || dirOf(files[i]!) === '' || path !== null));
    return open || goals.every((g) => all.some((t) => t.names.has(g))) ? 'ok' : 'bad';
  };

  return async (from, text) => {
    const got: Seen[] = [];
    /** undefined — ушли из проекта: дальше команды не про него. */
    let at: string | null | undefined = null;
    let outer: string | null | undefined = null;
    for (const raw of text.split(/&&|\|\|?|;/)) {
      const part = raw.trim();
      if (part.startsWith('(')) outer = at;
      const words = part.replace(/^\(\s*/, '').replace(/\s*\)$/, '').split(/\s+/);
      if (words[0] === 'cd') {
        // Правило из папки `web` может считать путь и от неё, и от корня.
        const tries: string[] = at === undefined ? [] : [at ?? '', ...(at === null ? [dirOf(from)] : [])].map((d) => inside(d, words[1] ?? '')).filter((d): d is string => d !== null && isDir(d));
        at = tries[0];
        if (at === undefined) got.push('skip');
      } else {
        const run = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/.exec(words.join(' '))?.[1];
        const name = run !== undefined && !BUILT_IN.test(run) ? run : undefined;
        if (words[0] === 'make' && words.length > 1) { const v = at === undefined ? 'skip' : await make(words.slice(1), at); if (v) got.push(v); }
        else if (name !== undefined) got.push(at === undefined ? 'skip' : npm(name, at));
      }
      if (part.endsWith(')')) at = outer;
    }
    return got.includes('bad') ? 'bad' : got.includes('ok') ? 'ok' : got.length > 0 ? 'skip' : null;
  };
}
