import { isDockerfile } from './docker.ts';
import { json, toml } from './toml.ts';
import { baseOf, calm, closedGap, dirOf, hostIn, isObj, listed, named, NO_LOCK, nothing, objects, pathFrom, reach, several, str, UNREAD, type Files, type Found, type Pack } from './types.ts';

/** Реестры, открытые всем. */
const PYPI = ['pypi.org', 'pypi.python.org', 'files.pythonhosted.org', 'download.pytorch.org'];
/** Все ли адреса в строке настроек открыты: их бывает несколько. Адрес из переменной не прочитать, значит, нет. */
const openLine = (l: string): boolean => l.split(/[\s=]+/).map((w) => w.replace(/^-[if](?=\w)/, '').replace(/^["']|["',\\]+$/g, '')).filter((w) => w !== '' && !w.startsWith('-')).every((w) => hostIn(w, PYPI));
/** Имя по правилам PyPI: регистр, точки и подчёркивания не различаются. */
export const pyName = (n: string): string => n.toLowerCase().replace(/[-_.]+/g, '-');
const REQ = /(^|\/)(requirements[\w.-]*|[\w.-]+[-_]requirements)\.txt$|(^|\/)requirements\/[\w.-]+\.txt$/i;
/** Файл для разработки: по имени самого файла. */
const DEV = /(^|[-_.])(dev|develop|development|tests?|testing|lint|docs?|ci|build|local|typing)([-_.]|$)/i;
const LOCKED = ['uv.lock', 'poetry.lock', 'Pipfile.lock'];

const pack = (name: string, version: string, ships: boolean | null, from: string): Pack => ({ ecosystem: 'PyPI', name: pyName(name), version, ships, from });
const nameOf = (spec: string): string => pyName(/^\s*([A-Za-z0-9][\w.-]*)/.exec(spec)?.[1] ?? '');

/** Папка проекта по пути из блокировки. */
const folder = (from: string, to: string): string[] => { const p = pathFrom(from, to); return p === null ? [] : [p === '.' || p === './' ? '' : `${p.replace(/\/$/, '')}/`]; };

/** Читает блокировку и называет папки проектов, которые в ней учтены. */
function uv(from: string, j: Record<string, unknown>, out: Found): string[] {
  const list = objects(j.package);
  const by = new Map<string, Record<string, unknown>[]>();
  for (const p of list) by.set(pyName(str(p.name)), [...(by.get(pyName(str(p.name))) ?? []), p]);
  const names = (v: unknown): string[] => objects(v).map((d) => pyName(str(d.name)));
  const groups = (v: unknown): string[] => (isObj(v) ? Object.values(v).flatMap(names) : []);
  const own = (p: Record<string, unknown>): boolean => isObj(p.source) && ['editable', 'virtual', 'directory'].some((k) => k in (p.source as object));
  const roots = list.filter(own);
  const next = (n: string): string[] => (by.get(n) ?? []).flatMap((p) => [...names(p.dependencies), ...groups(p['optional-dependencies'])]);
  const main = reach(roots.flatMap((p) => names(p.dependencies)), next);
  // Набор «dev» или «test» среди необязательных — тоже для разработки.
  const extras = (dev: boolean): string[] => roots.flatMap((p) => Object.entries(isObj(p['optional-dependencies']) ? p['optional-dependencies'] : {}).filter(([g]) => DEV.test(g) === dev).flatMap(([, v]) => names(v)));
  const extra = reach(extras(false), next);
  const dev = reach([...roots.flatMap((p) => groups(p['dev-dependencies'])), ...extras(true)], next);
  let closed = 0;
  for (const p of list) {
    if (own(p)) continue;
    const n = pyName(str(p.name));
    const ships = main.has(n) ? true : extra.has(n) || !dev.has(n) ? null : false;
    if (ships === false) continue;
    if (!isObj(p.source) || !hostIn(str(p.source.registry), PYPI)) { closed += 1; continue; }
    out.packs.push(pack(n, str(p.version), ships, from));
  }
  out.gaps.push(...closedGap(from, closed));
  return roots.flatMap((p) => ['editable', 'virtual', 'directory'].flatMap((k) => folder(from, str((p.source as Record<string, unknown>)[k]) || '.')));
}

/** Прямые библиотеки из `pyproject.toml`, которые едут пользователю; `all` — вместе с необязательными наборами. */
function declared(j: Record<string, unknown> | null, all = true): Set<string> {
  const main = new Set<string>();
  const list = (v: unknown, to: Set<string>): void => { if (Array.isArray(v)) for (const s of v) if (typeof s === 'string' && nameOf(s)) to.add(nameOf(s)); };
  const table = (v: unknown, to: Set<string>): void => { if (isObj(v)) for (const n of Object.keys(v)) if (n !== 'python') to.add(pyName(n)); };
  const project = isObj(j?.project) ? j.project : {};
  list(project.dependencies, main);
  if (all && isObj(project['optional-dependencies'])) for (const [g, v] of Object.entries(project['optional-dependencies'])) if (!DEV.test(g)) list(v, main);
  const poetry = isObj(j?.tool) && isObj(j.tool.poetry) ? j.tool.poetry : {};
  table(poetry.dependencies, main);
  if (isObj(poetry.group) && isObj(poetry.group.main)) table(poetry.group.main.dependencies, main);
  // Набор «all» ссылается на сам проект.
  main.delete(pyName(str(project.name)));
  return main;
}

function poetry(from: string, j: Record<string, unknown>, project: Record<string, unknown> | null, out: Found): string[] {
  const direct = declared(project);
  const dirs: string[] = [];
  let closed = 0;
  for (const p of objects(j.package)) {
    const n = pyName(str(p.name));
    const groups = Array.isArray(p.groups) ? p.groups.map(str) : typeof p.category === 'string' ? [p.category] : null;
    const ships = groups ? (groups.includes('main') ? (p.optional === true ? null : true) : false) : direct.has(n) ? (p.optional === true ? null : true) : null;
    const src = isObj(p.source) ? p.source : null;
    if (src?.type === 'directory') dirs.push(...folder(from, str(src.url)));
    if (ships === false || src?.type === 'directory' || src?.type === 'file') continue;
    if (src && !hostIn(str(src.url), PYPI)) { closed += 1; continue; }
    out.packs.push(pack(n, str(p.version), ships, from));
  }
  out.gaps.push(...closedGap(from, closed));
  return dirs;
}

function pipfile(from: string, j: Record<string, unknown>, out: Found): void {
  const sources = objects(isObj(j._meta) ? j._meta.sources : null);
  const open = new Set(sources.filter((s) => hostIn(str(s.url), PYPI)).map((s) => str(s.name)));
  const allOpen = open.size === sources.length;
  let closed = 0;
  for (const [name, p] of Object.entries(isObj(j.default) ? j.default : {})) {
    if (!isObj(p) || p.path !== undefined || p.editable === true) continue;
    if (typeof p.version !== 'string' || !(typeof p.index === 'string' ? open.has(p.index) : allOpen)) { closed += 1; continue; }
    out.packs.push(pack(name, p.version.replace(/^==/, ''), true, from));
  }
  out.gaps.push(...closedGap(from, closed));
}

interface Pins {
  /** Имя → версии: под разные условия их бывает несколько. */
  pins: Map<string, Set<string>>;
  loose: string[];
  closed: number;
  /** Указан реестр, который не для всех. */
  foreign: boolean;
  full: boolean;
  /** Прочитано не всё: файла или того, на что он ссылается, нет. */
  unread: boolean;
  /** Строки, которых не поняли. */
  odd: number;
  /** Сам файл и все, на которые он ссылается. */
  files: Set<string>;
}
const add = (to: Map<string, Set<string>>, n: string, v: Iterable<string>): void => { let s = to.get(n); if (!s) to.set(n, s = new Set()); for (const i of v) s.add(i); };
/** Строка длиннее — это не зависимость. */
const LINE = 4000;

/** Строки `requirements.txt` вместе с теми файлами, на которые он ссылается. `left` — сколько ещё можно прочитать на весь проект. */
async function requirements(x: Files, file: string, left: { files: number; size: number }, up: readonly string[] = []): Promise<Pins> {
  const out: Pins = { pins: new Map(), loose: [], closed: 0, foreign: false, full: false, unread: false, odd: 0, files: new Set([file]) };
  if (up.includes(file)) return { ...out, full: true };
  const raw = await x.text(file);
  left.files -= 1;
  left.size -= raw?.length ?? 0;
  const text = left.files < 0 || left.size < 0 ? null : calm(raw?.replace(/\\\r?\n/g, ' ') ?? null);
  if (text === null) { out.unread = true; return out; }
  out.full = /#\s*via\b|--hash=|autogenerated by (pip-compile|uv)/i.test(text);
  const limits = new Map<string, Set<string>>();
  let own = 0;
  for (const line of text.split('\n')) {
    const l = line.replace(/(^|\s)#.*$/, '').trim();
    if (l === '') continue;
    // Подписей у пакета бывают десятки: длинной строку делают они.
    const short = l.split(/\s--hash/, 1)[0]!;
    if (short.length > LINE) { out.odd += 1; continue; }
    const index = short.startsWith('-') ? short.search(/(?:^|\s)(?:-[if]|--(?:index-url|extra-index-url|find-links))/) : -1;
    if (index >= 0) { if (!openLine(short.slice(index))) out.foreign = true; if (index === 0) continue; }
    const link = /^(?:-([rc])\s*|--(requirement|constraint)[\s=]+)(\S+)/.exec(short);
    if (link) {
      const to = /:\/\//.test(link[3]!) ? null : pathFrom(file, link[3]!);
      if (to === null) { out.unread = true; continue; }
      const v = await requirements(x, to, left, [...up, file]);
      for (const f of v.files) out.files.add(f);
      out.unread ||= v.unread;
      out.odd += v.odd;
      out.foreign ||= v.foreign;
      if (link[1] === 'c' || link[2] === 'constraint') { for (const [n, ver] of v.pins) add(limits, n, ver); continue; }
      for (const [n, ver] of v.pins) add(out.pins, n, ver);
      for (const n of v.loose) out.loose.push(n);
      out.closed += v.closed;
      if (!v.full) own += 1;
      continue;
    }
    // Свой код из папки: чем пользуется он, скажет его собственный файл.
    if (/^(-e|--editable)[\s=]|^\.{1,2}([\\/[;\s]|$)|^\/|^file:/.test(short)) { if (/:\/\//.test(short) && !/^file:/.test(short)) out.closed += 1; continue; }
    if (short.startsWith('-')) continue;
    if (/:\/\//.test(short)) { out.closed += 1; continue; }
    const pin = /^([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*===?\s*([^\s;,*]+)(?=\s|;|$)/.exec(short);
    if (pin) add(out.pins, pyName(pin[1]!), [pin[2]!]); else if (nameOf(short)) out.loose.push(nameOf(short)); else out.odd += 1;
    if (!out.full) own += 1;
  }
  out.loose = [...new Set(out.loose)].filter((n) => { const v = limits.get(n); if (v) add(out.pins, n, v); return !v; });
  out.full = own === 0;
  return out;
}

/** Чужой реестр бывает назван не в списках, а в настройках pip, образе или CI: тогда он действует на все. */
async function elsewhere(x: Files): Promise<boolean> {
  for (const f of named(x, 'pip.conf', 'pip.ini')) {
    let on = false;
    for (const l of ((await x.text(f)) ?? '').split('\n')) {
      const key = /^\s*([\w-]+)\s*=(.*)$/.exec(l);
      if (key) on = /^(extra-index-url|index-url|find-links)$/.test(key[1]!); else if (!/^\s/.test(l)) on = false;
      if (on && !openLine(key ? key[2]! : l)) return true;
    }
  }
  for (const f of x.list.filter((n) => isDockerfile(n) || /^\.github\/workflows\/.*\.ya?ml$|^\.gitlab-ci\.ya?ml$/.test(n))) {
    for (const m of ((await x.text(f)) ?? '').matchAll(/(?:--(?:extra-)?index-url|\bPIP_(?:EXTRA_)?INDEX_URL)[\s=:]+(\S+)/g)) if (!openLine(m[1]!)) return true;
  }
  return false;
}

/** Имена из `install_requires=[…]`. */
function setupNames(text: string): string[] {
  const at = text.search(/install_requires\s*=\s*\[/);
  const out: string[] = [];
  if (at >= 0) for (const m of text.slice(text.indexOf('[', at) + 1, at + 20_000).matchAll(/["']([^"'\n]*)["']|\]/g)) { if (m[0] === ']') break; if (nameOf(m[1]!)) out.push(nameOf(m[1]!)); }
  return out;
}

export async function python(x: Files): Promise<Found> {
  const out = nothing();
  const projects = new Map<string, Record<string, unknown> | null>();
  for (const f of named(x, 'pyproject.toml')) projects.set(f, toml(await x.text(f)));
  /** Папки проектов, у которых есть настоящая блокировка. Блокировка выше по дереву чужой проект не покрывает. */
  const locked = new Set<string>();
  for (const f of named(x, ...LOCKED)) {
    const text = await x.text(f);
    const j = f.endsWith('Pipfile.lock') ? json(text) : toml(text);
    out.locks.push(f);
    locked.add(dirOf(f));
    if (!j || !(f.endsWith('Pipfile.lock') ? isObj(j.default) : Array.isArray(j.package))) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    if (f.endsWith('uv.lock')) for (const d of uv(f, j, out)) locked.add(d);
    else if (f.endsWith('Pipfile.lock')) pipfile(f, j, out);
    else for (const d of poetry(f, j, projects.get(`${dirOf(f)}pyproject.toml`) ?? null, out)) locked.add(d);
  }
  const left = { files: 1000, size: 60_000_000 };
  const lists = new Map<string, Pins>();
  for (const f of x.list.filter((n) => REQ.test(n))) lists.set(f, await requirements(x, f, left));
  /** Файлы, связанные ссылками с чужим реестром: его адрес действует на все, хотя записан в одном. */
  const shut = new Set<string>();
  const everywhere = await elsewhere(x);
  for (let more = true; more;) {
    more = false;
    for (const r of lists.values()) if (everywhere || r.foreign || [...r.files].some((n) => shut.has(n))) for (const n of r.files) if (!shut.has(n)) { shut.add(n); more = true; }
  }
  /** Файл `requirements/prod.txt` описывает проект папкой выше. */
  const homes = (f: string): string[] => [dirOf(f), dirOf(f).replace(/(^|\/)requirements\/$/i, '$1')];
  /** Папка → что названо в её списках; null — есть и то, что назвать нельзя, и пробел уже стоит. */
  const told = new Map<string, Set<string> | null>();
  for (const [f, r] of lists) {
    if (DEV.test(baseOf(f).replace(/\.txt$/i, ''))) continue;
    // Рядом есть настоящая блокировка: этот файл обычно выписан из неё.
    const extra = homes(f).some((d) => locked.has(d));
    if (r.pins.size + r.loose.length + r.closed > 0) for (const d of homes(f)) told.set(d, shut.has(f) || r.closed > 0 || told.get(d) === null ? null : new Set([...(told.get(d) ?? []), ...r.pins.keys(), ...r.loose]));
    out.gaps.push(...several(f, 'строк не разобрать', r.odd));
    if (r.unread) out.gaps.push({ from: f, why: UNREAD });
    if (shut.has(f)) { out.gaps.push(...closedGap(f, r.pins.size + r.closed)); if (!extra) out.unsure.push(f); continue; }
    for (const [n, list] of r.pins) for (const v of list) out.packs.push(pack(n, v, true, f));
    out.gaps.push(...closedGap(f, r.closed));
    if (extra) continue;
    if (r.loose.length > 0) { out.unlocked.push(f); out.gaps.push(listed(f, 'версии не закреплены', r.loose)); }
    else if (r.pins.size > 0 && !r.full) { out.unsure.push(f); out.gaps.push({ from: f, why: 'не видно, перечислены ли вложенные библиотеки' }); }
    else if (r.pins.size > 0) out.locks.push(f);
  }
  /** Список покрывает проект, только если в нём есть всё, что проект называет сам. */
  const covered = (f: string, needs: Iterable<string> = []): boolean => { const t = told.get(dirOf(f)); return locked.has(dirOf(f)) || t === null || (t !== undefined && [...needs].every((n) => t.has(n))); };
  for (const [f, j] of projects) {
    if (covered(f, declared(j, false))) {
      // Наборы по желанию в рабочий список не попадают: это не ошибка проекта, но их версий мы не знаем.
      if (!covered(f, declared(j))) out.gaps.push({ from: f, why: 'версии необязательных наборов не закреплены' });
      continue;
    }
    if (!j) out.gaps.push({ from: f, why: UNREAD });
    else if (declared(j).size > 0 || (Array.isArray(isObj(j.project) ? j.project.dynamic : null) && (j.project as { dynamic: unknown[] }).dynamic.includes('dependencies'))) { out.unlocked.push(f); out.gaps.push({ from: f, why: NO_LOCK }); }
  }
  for (const f of named(x, 'setup.py', 'setup.cfg', 'Pipfile')) {
    const t = await x.text(f);
    if (covered(f, f.endsWith('.py') ? setupNames(t ?? '') : [])) continue;
    if (t === null || (f.endsWith('Pipfile') ? /^\[packages\]\s*\n\s*[\w"]/m.test(t) : /install_requires/.test(t))) { out.unlocked.push(f); out.gaps.push({ from: f, why: NO_LOCK }); }
  }
  return out;
}
