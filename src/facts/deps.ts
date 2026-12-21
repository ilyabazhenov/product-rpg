import { join } from 'node:path';
import { readText } from '../platform/files.ts';
import { isName, isVersion, tidy } from './locks/types.ts';
import { isAside, packagesAt, type Pack, type Packages } from './packages.ts';
import { committed, looked, measured, type Fact, type FactInput } from './types.ts';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const major = (v: string): number => { const m = /(\d+)(?:\.(\d+))?/.exec(v); return m ? (m[1] === '0' ? Number(m[2] ?? 0) / 1000 : Number(m[1])) : NaN; };
const YEAR = 365.25 * 86_400_000;
const DAY = 86_400_000;

interface Dep { name: string; version: string; ships: boolean; from: string; swift?: string }
export interface Deps { npm: Dep[]; swift: Dep[]; all: { name: string; version: string; ships: boolean | null }[]; manifests: string[]; locks: string[]; unlocked: string[]; /** Из них те, где есть что-то для пользователя: чего именно, без блокировки не узнать. */ loose: string[]; /** Здесь есть библиотеки Swift, которые сверить не с чем. */ blind: string[]; /** Версии из блокировки прочитать не вышло. */ unread: string[] }

const LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
const dirOf = (f: string): string => (f.includes('/') ? f.slice(0, f.lastIndexOf('/') + 1) : '');
/** Среда, которая едет пользователю, хотя объявлена для разработки. */
const PLATFORMS = new Set(['electron']);

/** Точные версии из блокировок yarn, pnpm и bun: имя → версии. null — формат не прочитан. */
export function lockedVersions(lock: string, text: string): Map<string, Set<string>> | null {
  const out = new Map<string, Set<string>>();
  const put = (n: string, v: string): void => { out.set(n, (out.get(n) ?? new Set()).add(v)); };
  const NAME = '((?:@[^@/\\s"\']+/)?[^@/\\s"\']+)';
  if (lock.endsWith('yarn.lock')) {
    for (const m of text.matchAll(new RegExp(`^"?${NAME}@([^\\n]*):\\n(?: {2}.*\\n)*? {2}version:? "?([^"\\s]+)"?`, 'gm'))) if (!/@(workspace|link|portal|file):/.test(`@${m[2]!}`)) put(/^npm:((?:@[^@/]+\/)?[^@/"]+)@/.exec(m[2]!)?.[1] ?? m[1]!, m[3]!);
  } else if (lock.endsWith('pnpm-lock.yaml')) {
    const part = /^packages:\n([\s\S]*?)(?=^\S|$(?![\s\S]))/m.exec(text)?.[1] ?? '';
    for (const m of part.matchAll(new RegExp(`^ {2}["']?/?${NAME}[@/](\\d+\\.\\d+\\.\\d+[^\\s:'"()_]*)`, 'gm'))) put(m[1]!, m[2]!);
  } else if (lock.endsWith('bun.lock')) {
    for (const m of text.matchAll(new RegExp(`:\\s*\\["${NAME}@(\\d[^"]*)"`, 'g'))) put(m[1]!, m[2]!);
  }
  return out.size > 0 ? out : null;
}

/** Что записано в блокировке npm: путь в node_modules → пакет. null — прочитать не вышло. */
function npmPackages(j: Record<string, unknown>): Record<string, unknown> | null {
  if (isObj(j.packages)) return Object.keys(j.packages).some((k) => k.includes('node_modules/')) ? j.packages : null;
  // Первая версия формата: вложенные зависимости лежат деревом.
  const out: Record<string, unknown> = {};
  const go = (at: string, list: unknown): void => {
    if (!isObj(list)) return;
    for (const [name, p] of Object.entries(list)) {
      if (!isObj(p)) continue;
      // «npm:настоящее-имя@версия» — пакет под другим именем.
      const alias = /^npm:((?:@[^@/]+\/)?[^@/]+)@(.+)$/.exec(String(p.version));
      // Пакет из папки или из git: в реестре его нет, сверять не с чем.
      if (alias || /^\d/.test(String(p.version))) out[`${at}node_modules/${name}`] = { ...(alias ? { name: alias[1], version: alias[2] } : { version: p.version }), dev: p.dev };
      go(`${at}node_modules/${name}/`, p.dependencies);
    }
  };
  go('', j.dependencies);
  return Object.keys(out).length > 0 ? out : null;
}

/** null — файл есть, но прочитать его нельзя. */
async function readObj(x: FactInput, f: string): Promise<Record<string, unknown> | null> {
  try { const v = JSON.parse((await readText(join(x.dir, f), 30_000_000)) ?? '') as unknown; return isObj(v) ? v : null; } catch { return null; }
}

/** Версия прямой библиотеки: из блокировки, той же большой версии, что объявлена. Нет блокировки — по объявленному. */
function pick(list: ReadonlySet<string> | undefined, range: string): string | undefined {
  const asked = /\d+(\.\d+)*/.exec(range)?.[0];
  const sorted = [...(list ?? [])].sort(compareVersions).reverse();
  return sorted.find((v) => asked !== undefined && major(v) === major(asked)) ?? sorted[0] ?? asked;
}

export async function readDeps(x: FactInput): Promise<Deps> {
  const shown = new Set([...x.files, ...x.left]);
  const own = x.files.filter((f) => !isAside(f));
  const manifests = own.filter((f) => f === 'package.json' || f.endsWith('/package.json'));
  const locks: string[] = [];
  const unlocked: string[] = [];
  const loose: string[] = [];
  const unread: string[] = [];
  /** Имена и версии попадают в причины, а оттуда в задание: чужой текст вместо версии не пропускаем. */
  const plain = (s: string, ok: (v: string) => boolean): string => (ok(s) ? s : '?');
  const npm: Dep[] = [];
  const all = new Map<string, Deps['all'][number]>();
  const resolved = new Map<string, Record<string, unknown> | null>();
  const exact = new Map<string, Map<string, Set<string>> | null>();
  for (const f of manifests) {
    const j = await readObj(x, f);
    if (!j) { unread.push(f); continue; }
    const direct = [...Object.entries(isObj(j.dependencies) ? j.dependencies : {}).map((e) => [...e, true] as const), ...Object.entries(isObj(j.devDependencies) ? j.devDependencies : {}).map((e) => [...e, false] as const)];
    if (direct.length === 0) continue;
    // Блокировка лежит рядом или выше: у рабочих областей она одна на всех.
    let d = dirOf(f);
    let lock: string | undefined;
    for (;;) {
      lock = LOCKS.map((n) => d + n).find((n) => shown.has(n));
      if (lock || d === '') break;
      d = dirOf(d.slice(0, -1));
    }
    if (!lock) { unlocked.push(f); if (direct.some(([name, , prod]) => prod || PLATFORMS.has(name))) loose.push(f); } else if (!locks.includes(lock)) locks.push(lock);
    let pk: Record<string, unknown> = {};
    if (lock?.endsWith('.json')) {
      if (!resolved.has(lock)) resolved.set(lock, npmPackages((await readObj(x, lock)) ?? {}));
      pk = resolved.get(lock) ?? {};
    }
    else if (lock && !exact.has(lock)) exact.set(lock, lockedVersions(lock, (await readText(join(x.dir, lock), 30_000_000)) ?? ''));
    const versions = lock ? exact.get(lock) : undefined;
    const sub = dirOf(f).slice(dirOf(lock ?? '').length);
    for (const [name, range, prod] of direct) {
      if (name.startsWith('@types/') || typeof range !== 'string' || /^(workspace|file|link|git|https?):|^\*$/.test(range)) continue;
      const hit = pk[`${sub}node_modules/${name}`] ?? pk[`node_modules/${name}`];
      if (isObj(hit) && hit.link === true) continue;
      const version = isObj(hit) && typeof hit.version === 'string' ? hit.version : pick(versions?.get(name), range);
      if (version) npm.push({ name: plain(name, isName), version: plain(version, isVersion), ships: prod || PLATFORMS.has(name), from: f });
    }
  }
  for (const pk of resolved.values()) for (const [k, v] of Object.entries(pk ?? {})) {
    if (!isObj(v) || !k.includes('node_modules/') || v.link === true || typeof v.version !== 'string') continue;
    const name = typeof v.name === 'string' ? v.name : k.split('node_modules/').at(-1)!;
    const key = `${name}@${v.version}`;
    const ships = (v.dev !== true && v.devOptional !== true) || PLATFORMS.has(name);
    all.set(key, { name, version: v.version, ships: ships || (all.get(key)?.ships ?? false) });
  }
  // Эти блокировки не говорят, что едет пользователю: за прямыми библиотеками — да, за вложенными — неизвестно.
  for (const v of exact.values()) for (const [name, list] of v ?? []) for (const version of list) if (!all.has(`${name}@${version}`)) all.set(`${name}@${version}`, { name, version, ships: npm.some((n) => n.ships && n.name === name) || PLATFORMS.has(name) ? true : null });
  const swift: Dep[] = [];
  const blind = new Set<string>();
  for (const f of own.filter((p) => p.endsWith('Package.resolved'))) {
    const j = await readObj(x, f);
    if (!locks.includes(f)) locks.push(f);
    const pins = Array.isArray(j?.pins) ? j.pins : isObj(j?.object) && Array.isArray(j.object.pins) ? j.object.pins : null;
    if (!pins) { unread.push(f); continue; }
    for (const p of pins.filter(isObj)) {
      const url = String(p.location ?? p.repositoryURL ?? '');
      const version = isObj(p.state) && typeof p.state.version === 'string' ? p.state.version : null;
      const gh = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)?.[1];
      if (!version || !gh) blind.add(f);
      if (version && gh && !swift.some((s) => s.swift === gh && s.version === version)) swift.push({ name: gh.split('/')[1]!, version: plain(version.replace(/^v/, ''), isVersion), ships: true, from: f, swift: gh });
    }
  }
  for (const f of own.filter((p) => p.endsWith('Package.swift'))) {
    const t = (await readText(join(x.dir, f))) ?? '';
    if (/\.package\(\s*(?:name:[^,]{1,200},\s*)?url:/.test(t) && !shown.has(`${dirOf(f)}Package.resolved`)) { unlocked.push(f); loose.push(f); }
  }
  const uniq = new Map(npm.map((d) => [`${d.name}@${d.version}@${d.ships}`, d]));
  return { npm: [...uniq.values()], swift, all: [...all.values()], manifests, locks, unlocked, loose, blind: [...blind], unread: [...unread, ...[...resolved, ...exact].filter(([, v]) => v === null).map(([f]) => f)] };
}

export const none = (): Fact => ({ verdict: 'na', why: 'Сторонних зависимостей нет', evidence: [looked('package.json', 'Package.swift')] });
export const offline = (): Fact => ({ verdict: 'unknown', why: 'Нет связи: сверить версии не с чем', evidence: [], offline: true });
export const hasAny = (d: Deps): boolean => d.npm.length + d.swift.length + d.unlocked.length + d.blind.length + d.unread.length > 0;

const shortList = (l: readonly string[]): string => `${l.slice(0, 5).map((s) => tidy(s)).join(', ')}${l.length > 5 ? ` и ещё ${l.length - 5}` : ''}`;

export function pinned(d: Deps, more: Packages): Fact {
  if (!hasAny(d) && !more.any) return none();
  const open = [...d.unlocked, ...more.unlocked];
  const locks = [...d.locks, ...more.locks];
  if (open.length > 0) return { verdict: 'no', why: `Версии не закреплены в ${shortList(open)}`, evidence: [looked(...open)] };
  if (more.unsure.length > 0 || locks.length === 0) return { verdict: 'unknown', why: more.unsure.length > 0 ? `Не видно, закреплены ли все библиотеки: ${shortList(more.unsure)}` : 'Не видно, чем закреплены версии', evidence: [] };
  return { verdict: 'yes', why: `Версии закреплены: ${shortList(locks)}`, evidence: [measured('файлы блокировки в git', locks.join('\n'))] };
}

/** «Да» по npm и Swift ничего не говорит о библиотеках на других языках: их реестры не спрашиваем. */
const onlyPart = (f: Fact, more: Packages): Fact => {
  if (!more.any || f.verdict === 'no') return f;
  const from = [...new Set([...more.locks, ...more.unlocked, ...more.unsure, ...more.gaps.map((g) => g.from)])];
  return { verdict: 'unknown', why: `Сверяем только npm и Swift, остальные реестры не спрашиваем: ${shortList(from)}`, evidence: [] };
};

const num = (v: string): number[] => v.replace(/^v/, '').split(/[.+-]/).map(Number).filter((n) => !Number.isNaN(n));
export function compareVersions(a: string, b: string): number {
  const [x, y] = [num(a), num(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
/** «>= 2.0, < 2.9.6» из предупреждения GitHub; без диапазона смотрим на исправленную версию. */
export function inRange(v: string, range: string, patched: string): boolean {
  const rules = range.split(',').map((r) => /^\s*(<=|>=|<|>|=)?\s*v?([\d.]+)/.exec(r)).filter((m) => m !== null);
  if (rules.length === 0) { const p = /[\d.]+/.exec(patched)?.[0]; return p !== undefined && compareVersions(v, p) < 0; }
  return rules.every((m) => { const c = compareVersions(v, m[2]!); return m[1] === '<' ? c < 0 : m[1] === '<=' ? c <= 0 : m[1] === '>' ? c > 0 : m[1] === '>=' ? c >= 0 : c === 0; });
}

interface Fresh { dep: Dep; latest: string; at: string }
const cache = new Map<string, Promise<{ latest: string; at: string } | null>>();

/** Последний выпуск каждой прямой библиотеки. Один запрос на библиотеку за запуск приложения. */
export async function freshness(x: FactInput, d: Deps): Promise<Fresh[] | null> {
  if (!x.net) return null;
  const net = x.net;
  const latest = (dep: Dep): Promise<{ latest: string; at: string } | null> => {
    const key = dep.swift ?? dep.name;
    let p = cache.get(key);
    if (!p) {
      p = (async () => {
        if (dep.swift) {
          const v = await net.github(`repos/${dep.swift}/releases?per_page=10`);
          const r = (Array.isArray(v) ? v : []).filter(isObj).find((q) => q.prerelease !== true);
          return r ? { latest: /\d[\w.+-]{0,60}/.exec(String(r.tag_name))?.[0] ?? '?', at: String(r.published_at) } : null;
        }
        const v = await net.json(`https://registry.npmjs.org/${dep.name.replace('/', '%2f')}`);
        if (!isObj(v) || !isObj(v['dist-tags']) || !isObj(v.time)) return null;
        const ver = String(v['dist-tags'].latest);
        return { latest: isVersion(ver) ? ver : '?', at: String(v.time[ver] ?? '') };
      })();
      cache.set(key, p);
      p.catch(() => cache.delete(key));
    }
    return p;
  };
  const list = [...d.npm.filter((n) => n.ships), ...d.swift];
  const out: Fresh[] = [];
  try {
    for (let i = 0; i < list.length; i += 8) {
      const part = list.slice(i, i + 8);
      (await Promise.all(part.map(latest))).forEach((r, n) => { if (r) out.push({ dep: part[n]!, ...r }); });
    }
  } catch { return null; }
  return out;
}

/** Сверять нечего: либо библиотек нет, либо мы их не прочитали. */
const nobody = (d: Deps): Fact => (d.blind.length + d.unread.length > 0
  ? { verdict: 'unknown', why: `Не удалось прочитать версии: ${shortList([...d.unread, ...d.blind])}`, evidence: [] }
  : { verdict: 'na', why: 'Пользователю не едет ни одной сторонней библиотеки', evidence: [looked('прямые зависимости')] });

export const behind = (d: Deps, fresh: Fresh[] | null, more: Packages): Fact => onlyPart(gapOf(d, fresh), more);
function gapOf(d: Deps, fresh: Fresh[] | null): Fact {
  if (!hasAny(d)) return none();
  if (!fresh) return offline();
  if (fresh.length === 0) return nobody(d);
  const gap = (f: Fresh): number => { const [a, b] = [major(f.dep.version), major(f.latest)]; return a < 1 || b < 1 ? (Math.floor(a) === Math.floor(b) ? 0 : b - a) : b - a; };
  const old = fresh.filter((f) => gap(f) > 1);
  if (old.length === 0) return { verdict: 'yes', why: `Все прямые библиотеки отстают не больше чем на одну большую версию: сверено ${fresh.length}`, evidence: [measured('сверка с реестром', fresh.slice(0, 12).map((f) => `${f.dep.name} ${f.dep.version} → ${f.latest}`).join('\n'))] };
  return { verdict: 'no', why: `Отстают больше чем на одну большую версию: ${old.map((f) => `${f.dep.name} ${f.dep.version} при нынешней ${f.latest}`).slice(0, 4).join(', ')}`, evidence: [measured('сверка с реестром', old.map((f) => `${f.dep.name} ${f.dep.version} → ${f.latest}`).join('\n'))] };
}

export const abandoned = (x: FactInput, d: Deps, fresh: Fresh[] | null, more: Packages): Fact => onlyPart(quiet(x, d, fresh), more);
function quiet(x: FactInput, d: Deps, fresh: Fresh[] | null): Fact {
  if (!hasAny(d)) return none();
  if (!fresh) return offline();
  if (fresh.length === 0) return nobody(d);
  const old = fresh.filter((f) => x.now - Date.parse(f.at) > 2 * YEAR);
  const line = (f: Fresh): string => `${f.dep.name}: последний выпуск ${f.at.slice(0, 10)}`;
  return old.length === 0
    ? { verdict: 'yes', why: `У каждой прямой библиотеки выпуск был за последние два года: сверено ${fresh.length}`, evidence: [measured('даты выпусков', fresh.slice(0, 12).map(line).join('\n'))] }
    : { verdict: 'no', why: `Больше двух лет без выпусков: ${old.map((f) => f.dep.name).slice(0, 5).join(', ')}`, evidence: [measured('даты выпусков', old.map(line).join('\n'))] };
}

/** Библиотека, у которой за 90 дней сменилась версия; null — такой нет, undefined — сравнить не с чем. */
async function changed(x: FactInput, now: readonly Pack[]): Promise<string | null | undefined> {
  const was = (await x.git.text(x.repo!.dir, ['log', '-1', '--before=90.days', '--format=%H', x.repo!.ref]))?.trim();
  if (!was) return undefined;
  const versions = (l: readonly Pack[]): Map<string, Set<string>> => { const m = new Map<string, Set<string>>(); for (const p of l) m.set(`${p.ecosystem} ${p.name}`, (m.get(`${p.ecosystem} ${p.name}`) ?? new Set()).add(p.version)); return m; };
  const old = versions(await packagesAt(x, was));
  if (old.size === 0) return undefined;
  for (const [key, set] of versions(now)) {
    const before = old.get(key);
    if (before && ![...set].every((v) => before.has(v))) return `${key.split(' ')[1]!}: ${[...before].join(', ')} → ${[...set].join(', ')}`;
  }
  return null;
}

const ver = (s: string): string => /^[~^]?\d[\w.+-]{0,60}/.exec(s)?.[0] ?? '?';

/** Обновлялись ли существующие библиотеки за 90 дней: одна и та же библиотека сменила версию. */
export async function updated(x: FactInput, d: Deps, more: Packages): Promise<Fact> {
  if (!hasAny(d) && !more.any) return none();
  if (!x.repo) return { verdict: 'unknown', why: 'У проекта нет истории git', evidence: [] };
  const files = [...new Set([...d.npm.map((n) => n.from), ...d.swift.map((s) => s.from), ...d.unlocked])];
  const t = files.length === 0 ? '' : await x.git.text(x.repo.dir, ['log', '--since=90.days', '--no-ext-diff', '--no-textconv', '-p', '-U0', '--format=%x00%H %cs', x.repo.ref, '--', ...files]);
  if (t === null) return { verdict: 'unknown', why: 'Не удалось прочитать историю', evidence: [] };
  for (const c of t.split('\0').filter(Boolean)) {
    const was = new Map<string, string>();
    const now = new Map<string, string>();
    let swift = { minus: '', plus: '' };
    for (const l of c.split('\n')) {
      const m = /^([+-])\s*"(@?[\w./-]+)"\s*:\s*"([~^]?\d[^"]*)"/.exec(l);
      if (m && m[2] !== 'version') (m[1] === '-' ? was : now).set(m[2]!, m[3]!);
      const s = /^([+-])\s*"version"\s*:\s*"(\d[^"]*)"/.exec(l);
      if (s) swift = s[1] === '-' ? { ...swift, minus: s[2]! } : { ...swift, plus: s[2]! };
    }
    const hit = [...now].find(([n, v]) => was.has(n) && was.get(n) !== v);
    const pin = d.swift.length > 0 && swift.minus && swift.plus && swift.minus !== swift.plus && /Package\.resolved/.test(c);
    if (!hit && !pin) continue;
    const [hash = '', date = ''] = c.split('\n')[0]!.split(' ');
    return { verdict: 'yes', why: hit ? `${date.split('-').reverse().join('.')} обновлена ${hit[0]}: ${ver(was.get(hit[0])!)} → ${ver(hit[1])}` : `${date.split('-').reverse().join('.')} обновлены версии библиотек`, evidence: [committed(hash.slice(0, 10))] };
  }
  const first = (await x.git.text(x.repo.dir, ['log', '--reverse', '--format=%cI', x.repo.ref]))?.split('\n')[0];
  if (first && x.now - Date.parse(first) < 90 * DAY) return { verdict: 'na', why: 'Проекту меньше 90 дней', evidence: [measured('первый коммит', first)] };
  if (more.any) {
    const other = await changed(x, more.packs);
    if (other) return { verdict: 'yes', why: `За 90 дней обновлена ${other}`, evidence: [measured('версии сейчас и 90 дней назад', other)] };
    if (other === undefined || more.packs.length === 0 || more.gaps.length > 0) return { verdict: 'unknown', why: `Не удалось сравнить версии: ${shortList([...new Set([...more.locks, ...more.gaps.map((g) => g.from)])])}`, evidence: [] };
    files.push(...more.locks);
  }
  return { verdict: 'no', why: 'За 90 дней версии библиотек не обновлялись', evidence: [measured(`git log --since=90.days -- ${files.slice(0, 4).join(' ')}`, 'обновлений нет')] };
}

