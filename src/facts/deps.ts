import { join } from 'node:path';
import { readText } from '../platform/files.ts';
import { committed, found, looked, measured, plural, type Fact, type FactInput } from './types.ts';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const major = (v: string): number => { const m = /(\d+)(?:\.(\d+))?/.exec(v); return m ? (m[1] === '0' ? Number(m[2] ?? 0) / 1000 : Number(m[1])) : NaN; };
const YEAR = 365.25 * 86_400_000;
const DAY = 86_400_000;

interface Dep { name: string; version: string; ships: boolean; from: string; swift?: string }
export interface Deps { npm: Dep[]; swift: Dep[]; all: { name: string; version: string; ships: boolean | null }[]; manifests: string[]; locks: string[]; unlocked: string[]; /** Версии из блокировки прочитать не вышло. */ unread: string[] }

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

async function readObj(x: FactInput, f: string): Promise<Record<string, unknown>> {
  try { const v = JSON.parse((await readText(join(x.dir, f), 30_000_000)) ?? '') as unknown; return isObj(v) ? v : {}; } catch { return {}; }
}

/** Версия прямой библиотеки: из блокировки, той же большой версии, что объявлена. Нет блокировки — по объявленному. */
function pick(list: ReadonlySet<string> | undefined, range: string): string | undefined {
  const asked = /\d+(\.\d+)*/.exec(range)?.[0];
  const sorted = [...(list ?? [])].sort(compareVersions).reverse();
  return sorted.find((v) => asked !== undefined && major(v) === major(asked)) ?? sorted[0] ?? asked;
}

export async function readDeps(x: FactInput): Promise<Deps> {
  const shown = new Set([...x.files, ...x.left]);
  const own = x.files.filter((f) => !/(^|\/)(node_modules|examples?|fixtures?|tests?|docs?|bench|\.build)\//.test(f));
  const manifests = own.filter((f) => f === 'package.json' || f.endsWith('/package.json'));
  const locks: string[] = [];
  const unlocked: string[] = [];
  const npm: Dep[] = [];
  const all = new Map<string, Deps['all'][number]>();
  const resolved = new Map<string, Record<string, unknown> | null>();
  const exact = new Map<string, Map<string, Set<string>> | null>();
  for (const f of manifests) {
    const j = await readObj(x, f);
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
    if (!lock) { unlocked.push(f); } else if (!locks.includes(lock)) locks.push(lock);
    let pk: Record<string, unknown> = {};
    if (lock?.endsWith('.json')) {
      if (!resolved.has(lock)) resolved.set(lock, npmPackages(await readObj(x, lock)));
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
      if (version) npm.push({ name, version, ships: prod || PLATFORMS.has(name), from: f });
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
  for (const f of own.filter((p) => p.endsWith('Package.resolved'))) {
    const j = await readObj(x, f);
    if (!locks.includes(f)) locks.push(f);
    const pins = Array.isArray(j.pins) ? j.pins : isObj(j.object) && Array.isArray(j.object.pins) ? j.object.pins : [];
    for (const p of pins.filter(isObj)) {
      const url = String(p.location ?? p.repositoryURL ?? '');
      const version = isObj(p.state) && typeof p.state.version === 'string' ? p.state.version : null;
      const gh = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)?.[1];
      if (version && gh && !swift.some((s) => s.swift === gh)) swift.push({ name: gh.split('/')[1]!, version, ships: true, from: f, swift: gh });
    }
  }
  for (const f of own.filter((p) => p.endsWith('Package.swift'))) {
    const t = (await readText(join(x.dir, f))) ?? '';
    if (/\.package\(\s*(?:name:[^,]+,\s*)?url:/.test(t) && !shown.has(`${dirOf(f)}Package.resolved`)) unlocked.push(f);
  }
  const uniq = new Map(npm.map((d) => [`${d.name}@${d.version}@${d.ships}`, d]));
  return { npm: [...uniq.values()], swift, all: [...all.values()], manifests, locks, unlocked, unread: [...resolved, ...exact].filter(([, v]) => v === null).map(([f]) => f) };
}

const none = (): Fact => ({ verdict: 'na', why: 'Сторонних зависимостей нет', evidence: [looked('package.json', 'Package.swift')] });
const offline = (): Fact => ({ verdict: 'unknown', why: 'Нет связи: сверить версии не с чем', evidence: [] });
const hasAny = (d: Deps): boolean => d.npm.length + d.swift.length + d.unlocked.length > 0;

/** Другой язык: расчёта нет, проверку получает исполнитель. */
const foreign = (x: FactInput, d: Deps): boolean =>
  !hasAny(d) && x.files.some((f) => /(^|\/)(requirements[\w-]*\.txt|pyproject\.toml|Cargo\.toml|go\.mod|Gemfile|composer\.json|build\.gradle(\.kts)?|pom\.xml|Podfile|Cartfile|pubspec\.yaml|.*\.csproj)$/.test(f));

export function pinned(x: FactInput, d: Deps): Fact | null {
  if (foreign(x, d)) return null;
  if (!hasAny(d)) return none();
  if (d.unlocked.length > 0) return { verdict: 'no', why: `Нет файла блокировки для ${d.unlocked.join(', ')}`, evidence: [looked(...LOCKS, 'Package.resolved')] };
  return { verdict: 'yes', why: `Версии закреплены: ${d.locks.join(', ')}`, evidence: [measured('файлы блокировки в git', d.locks.join('\n'))] };
}

interface Vuln { name: string; version: string; id: string; severity: string; title: string; /** Точно едет пользователю. */ sure: boolean }

export async function vulnerable(x: FactInput, d: Deps): Promise<Fact | null> {
  if (foreign(x, d)) return null;
  if (!hasAny(d)) return none();
  if (d.unread.length > 0) return { verdict: 'unknown', why: `Не удалось прочитать версии из ${d.unread.join(', ')}: сверять нечего`, evidence: [] };
  const ships = [...d.all, ...d.npm.filter((n) => !d.all.some((a) => a.name === n.name))].filter((p) => p.ships !== false).map((p) => ({ name: p.name, version: p.version, ecosystem: 'npm', sure: p.ships === true }));
  const list = [...new Map(ships.map((p) => [`${p.name}@${p.version}`, p])).values()];
  if (list.length === 0 && d.swift.length === 0) return { verdict: 'yes', why: 'Пользователю не едет ни одной сторонней библиотеки', evidence: [looked('package.json: только средства разработки')] };
  if (!x.net) return offline();
  const bad: Vuln[] = [];
  try {
    const ids = new Map<string, { name: string; version: string; sure: boolean }>();
    for (let i = 0; i < list.length; i += 500) {
      const part = list.slice(i, i + 500);
      const r = await x.net.json('https://api.osv.dev/v1/querybatch', { queries: part.map((p) => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version })) });
      const results = isObj(r) && Array.isArray(r.results) ? r.results : null;
      if (!results) return offline();
      results.forEach((v, n) => { if (isObj(v) && Array.isArray(v.vulns)) for (const one of v.vulns.filter(isObj)) ids.set(`${String(one.id)} ${part[n]!.name} ${part[n]!.version}`, part[n]!); });
    }
    await Promise.all([...ids].map(async ([key, p]) => {
      const id = key.split(' ')[0]!;
      const v = await x.net!.json(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`);
      // У записи о вредоносном пакете нет оценки опасности: он опасен весь.
      const severity = id.startsWith('MAL-') ? 'critical' : isObj(v) && isObj(v.database_specific) ? String(v.database_specific.severity ?? '') : '';
      if (/^(critical|high)$/i.test(severity)) bad.push({ name: p.name, version: p.version, sure: p.sure, id, severity: severity.toLowerCase(), title: isObj(v) ? String(v.summary ?? '').slice(0, 120) : '' });
    }));
    for (const s of d.swift) {
      const v = await x.net.github(`repos/${s.swift!}/security-advisories?per_page=100&state=published`);
      if (!Array.isArray(v)) return offline();
      for (const a of v.filter(isObj)) {
        if (!/^(critical|high)$/.test(String(a.severity)) || !Array.isArray(a.vulnerabilities)) continue;
        if (a.vulnerabilities.filter(isObj).some((w) => inRange(s.version, String(w.vulnerable_version_range ?? ''), String(w.patched_versions ?? '')))) bad.push({ name: s.name, version: s.version, sure: true, id: String(a.ghsa_id), severity: String(a.severity), title: String(a.summary ?? '').slice(0, 120) });
      }
    }
  } catch { return offline(); }
  const total = list.length + d.swift.length;
  if (bad.length === 0) return { verdict: 'yes', why: `В том, что едет пользователю, опасных уязвимостей не известно: сверено ${plural(total, 'пакет', 'пакета', 'пакетов')}`, evidence: [measured('сверка версий с osv.dev', `пакетов ${total}, критических и высоких 0`)] };
  const sure = bad.some((b) => b.sure);
  const names = [...new Set((sure ? bad.filter((b) => b.sure) : bad).map((b) => `${b.name} ${b.version}`))];
  return {
    verdict: sure ? 'no' : 'unknown', why: `${sure ? '' : 'По файлу блокировки не видно, едет ли это пользователю. '}Критические или высокие уязвимости в ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` и ещё ${names.length - 4}` : ''}`,
    evidence: [measured('сверка версий с osv.dev', bad.slice(0, 12).map((b) => `${b.id} ${b.name} ${b.version} ${b.severity}: ${b.title}`).join('\n'))],
  };
}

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
          return r ? { latest: String(r.tag_name), at: String(r.published_at) } : null;
        }
        const v = await net.json(`https://registry.npmjs.org/${dep.name.replace('/', '%2f')}`);
        if (!isObj(v) || !isObj(v['dist-tags']) || !isObj(v.time)) return null;
        const ver = String(v['dist-tags'].latest);
        return { latest: ver, at: String(v.time[ver] ?? '') };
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

export function behind(x: FactInput, d: Deps, fresh: Fresh[] | null): Fact | null {
  if (foreign(x, d)) return null;
  if (!hasAny(d)) return none();
  if (!fresh) return offline();
  if (fresh.length === 0) return { verdict: 'na', why: 'Пользователю не едет ни одной сторонней библиотеки', evidence: [looked('прямые зависимости')] };
  const gap = (f: Fresh): number => { const [a, b] = [major(f.dep.version), major(f.latest)]; return a < 1 || b < 1 ? (Math.floor(a) === Math.floor(b) ? 0 : b - a) : b - a; };
  const old = fresh.filter((f) => gap(f) > 1);
  if (old.length === 0) return { verdict: 'yes', why: `Все прямые библиотеки отстают не больше чем на одну большую версию: сверено ${fresh.length}`, evidence: [measured('сверка с реестром', fresh.slice(0, 12).map((f) => `${f.dep.name} ${f.dep.version} → ${f.latest}`).join('\n'))] };
  return { verdict: 'no', why: `Отстают больше чем на одну большую версию: ${old.map((f) => `${f.dep.name} ${f.dep.version} при нынешней ${f.latest}`).slice(0, 4).join(', ')}`, evidence: [measured('сверка с реестром', old.map((f) => `${f.dep.name} ${f.dep.version} → ${f.latest}`).join('\n'))] };
}

export function abandoned(x: FactInput, d: Deps, fresh: Fresh[] | null): Fact | null {
  if (foreign(x, d)) return null;
  if (!hasAny(d)) return none();
  if (!fresh) return offline();
  if (fresh.length === 0) return { verdict: 'na', why: 'Пользователю не едет ни одной сторонней библиотеки', evidence: [looked('прямые зависимости')] };
  const old = fresh.filter((f) => x.now - Date.parse(f.at) > 2 * YEAR);
  const line = (f: Fresh): string => `${f.dep.name}: последний выпуск ${f.at.slice(0, 10)}`;
  return old.length === 0
    ? { verdict: 'yes', why: `У каждой прямой библиотеки выпуск был за последние два года: сверено ${fresh.length}`, evidence: [measured('даты выпусков', fresh.slice(0, 12).map(line).join('\n'))] }
    : { verdict: 'no', why: `Больше двух лет без выпусков: ${old.map((f) => f.dep.name).slice(0, 5).join(', ')}`, evidence: [measured('даты выпусков', old.map(line).join('\n'))] };
}

/** Поддержка платформы. Расчёт есть для Electron; остальное решает исполнитель. */
export async function platformSupported(x: FactInput, d: Deps): Promise<Fact | null> {
  const e = d.npm.find((n) => n.name === 'electron');
  if (!e) return null;
  if (!x.net) return offline();
  let v: unknown;
  try { v = await x.net.json('https://endoflife.date/api/electron.json'); } catch { return offline(); }
  const cycles = (Array.isArray(v) ? v : []).filter(isObj);
  const mine = cycles.find((c) => String(c.cycle) === String(Math.floor(major(e.version))));
  if (cycles.length === 0) return offline();
  const eol = mine?.eol;
  const live = mine !== undefined && (eol === false || (typeof eol === 'string' && Date.parse(eol) > x.now));
  const alive = cycles.filter((c) => c.eol === false || (typeof c.eol === 'string' && Date.parse(c.eol) > x.now)).map((c) => String(c.cycle));
  const ev = measured('endoflife.date, Electron', `в проекте ${e.version}; поддерживаются ${alive.join(', ')}`);
  // Список бывает старше новой версии: незнакомая ветка новее всех — поддерживается.
  if (!mine && alive.length > 0 && major(e.version) > Math.max(...alive.map(Number))) return { verdict: 'yes', why: `Electron ${e.version} новее списка поддерживаемых`, evidence: [ev] };
  return live
    ? { verdict: 'yes', why: `Electron ${e.version} поддерживается${typeof eol === 'string' ? ` до ${eol.split('-').reverse().join('.')}` : ''}`, evidence: [ev] }
    : { verdict: 'no', why: `Electron ${e.version} снят с поддержки`, evidence: [ev] };
}

/** Обновлялись ли существующие библиотеки за 90 дней: одна и та же библиотека сменила версию. */
export async function updated(x: FactInput, d: Deps): Promise<Fact | null> {
  if (foreign(x, d)) return null;
  if (!hasAny(d)) return none();
  if (!x.repo) return { verdict: 'unknown', why: 'У проекта нет истории git', evidence: [] };
  const files = [...new Set([...d.npm.map((n) => n.from), ...d.swift.map((s) => s.from), ...d.unlocked])];
  const t = await x.git.text(x.repo.dir, ['log', '--since=90.days', '--no-ext-diff', '--no-textconv', '-p', '-U0', '--format=%x00%H %cs', x.repo.ref, '--', ...files]);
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
    return { verdict: 'yes', why: hit ? `${date.split('-').reverse().join('.')} обновлена ${hit[0]}: ${was.get(hit[0])} → ${hit[1]}` : `${date.split('-').reverse().join('.')} обновлены версии библиотек`, evidence: [committed(hash.slice(0, 10))] };
  }
  const first = (await x.git.text(x.repo.dir, ['log', '--reverse', '--format=%cI', x.repo.ref]))?.split('\n')[0];
  if (first && x.now - Date.parse(first) < 90 * DAY) return { verdict: 'na', why: 'Проекту меньше 90 дней', evidence: [measured('первый коммит', first)] };
  return { verdict: 'no', why: 'За 90 дней версии библиотек не обновлялись', evidence: [measured(`git log --since=90.days -- ${files.slice(0, 4).join(' ')}`, 'обновлений нет')] };
}

export { found };
