import { EVIL } from '../core/quest.ts';
import { cvss3, levelOf, type Severity } from './cvss.ts';
import { compareVersions, hasAny, inRange, none, offline, type Deps } from './deps.ts';
import { isObj, objects, partsOf, str, tidy } from './locks/types.ts';
import { isAside, sane, type Ecosystem, type Gap, type Pack, type Packages } from './packages.ts';
import { looked, measured, plural, type Fact, type FactInput, type Net } from './types.ts';

const API = 'https://api.osv.dev/v1';
/** На всю сверку. Записей бывают сотни, поэтому предел общий, а не на запрос. */
const LIMIT = 60_000;
const AT_ONCE = 16;
/** Номер записи идёт в адрес запроса и в текст задания. */
const ID = /^[A-Z][A-Za-z]*-[\w.:-]{1,80}$/;
const TITLES: Partial<Record<Ecosystem, string>> = { 'crates.io': 'Rust', PyPI: 'Python', RubyGems: 'Ruby', Packagist: 'PHP', NuGet: '.NET', Pub: 'Dart', Hex: 'Elixir', SwiftURL: 'Swift' };

interface Entry { id: string; /** Запись о вредоносном пакете, а не о дыре в обычном. */ evil: boolean; aliases: string[]; severity: Severity | null; /** Оценка есть, но считать её не умеем. */ v4: boolean; vector: number | null; title: string; fixed: string | null }
interface Hit { pack: Pack; id: string; /** Пакет вредоносный: опасен уже при установке. */ evil: boolean; severity: Severity | null; v4: boolean; title: string; fixed: string | null }

const WORDS: Record<string, Severity> = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'low', MEDIUM: 'low', LOW: 'low' };
const scoreOf = (v: Record<string, unknown>): { vector: number | null; v4: boolean } => {
  const list = objects(v.severity);
  const three = list.map((s) => cvss3(str(s.score))).filter((n) => n !== null);
  return { vector: three.length > 0 ? Math.max(...three) : null, v4: list.some((s) => s.type === 'CVSS_V4') };
};
const wordOf = (v: Record<string, unknown>): Severity | null => WORDS[str(isObj(v.database_specific) ? v.database_specific.severity : '').toUpperCase()] ?? null;

/** Ближайшая версия с исправлением: первая из названных, что новее нашей. */
function fixOf(v: Record<string, unknown>, p: Pack): string | null {
  const all = objects(v.affected).filter((a) => isObj(a.package) && str(a.package.ecosystem) === p.ecosystem && str(a.package.name).toLowerCase() === p.name.toLowerCase())
    .flatMap((a) => objects(a.ranges)).filter((r) => r.type !== 'GIT').flatMap((r) => objects(r.events)).map((e) => str(e.fixed)).filter((f) => /^\d[\w.+~!-]{0,60}$/.test(f) && compareVersions(f, p.version) > 0);
  return all.sort(compareVersions)[0] ?? null;
}

/** Запись по номеру: `null` — такой нет, `undefined` — база не ответила. */
type Lookup = (id: string) => Promise<Record<string, unknown> | null | undefined>;

function client(net: Net): { ask: Lookup; post(body: unknown): Promise<Record<string, unknown> | null> } {
  const end = Date.now() + LIMIT;
  let free = AT_ONCE;
  const queue: (() => void)[] = [];
  const take = async (): Promise<void> => { if (free > 0) { free -= 1; return; } await new Promise<void>((r) => queue.push(r)); };
  const give = (): void => { const n = queue.shift(); if (n) n(); else free += 1; };
  /** Один повтор: база изредка обрывает ответ. */
  const twice = async (url: string, body?: unknown): Promise<unknown> => {
    await take();
    try {
      for (let i = 0; ; i += 1) {
        const left = end - Date.now();
        if (left <= 0) throw new Error('Время вышло');
        let timer: NodeJS.Timeout | undefined;
        try { return await Promise.race([net.json(url, body), new Promise((_, no) => { timer = setTimeout(() => no(new Error('Время вышло')), left); })]); } catch (e) { if (i > 0) throw e; } finally { clearTimeout(timer); }
      }
    } finally { give(); }
  };
  const seen = new Map<string, ReturnType<Lookup>>();
  return {
    ask(id) {
      let p = seen.get(id);
      if (!p) { p = twice(`${API}/vulns/${encodeURIComponent(id)}`).then((v) => (v === null ? null : isObj(v) ? v : undefined), () => undefined); seen.set(id, p); }
      return p;
    },
    async post(body) { try { const v = await twice(`${API}/querybatch`, body); return isObj(v) ? v : null; } catch { return null; } },
  };
}

/** Записи с общим номером говорят об одном и том же: GHSA, CVE, GO и PYSEC. */
function merge(list: Entry[]): Entry[][] {
  const out: { ids: Set<string>; list: Entry[] }[] = [];
  for (const e of list) {
    const ids = [e.id, ...e.aliases];
    const same = out.filter((g) => ids.some((i) => g.ids.has(i)));
    const one = { ids: new Set([...same.flatMap((g) => [...g.ids]), ...ids]), list: [...same.flatMap((g) => g.list), e] };
    for (const g of same) out.splice(out.indexOf(g), 1);
    out.push(one);
  }
  return out.map((g) => g.list);
}

/** У части вредоносных пакетов номера MAL нет, только GHSA с пометкой «встроенный вредоносный код». */
const isMalware = (id: string, v: Record<string, unknown>): boolean => id.startsWith('MAL-') || (isObj(v.database_specific) && Array.isArray(v.database_specific.cwe_ids) && v.database_specific.cwe_ids.includes('CWE-506'));

/** Насколько опасно: оценка самой записи, потом её пары GHSA, потом CVSS 3, потом запись CVE. */
async function judge(group: Entry[], pack: Pack, ask: Lookup): Promise<Hit | null | undefined> {
  const order = (a: Severity): number => ['critical', 'high', 'low'].indexOf(a);
  const best = (l: (Severity | null)[]): Severity | null => l.filter((s) => s !== null).sort((a, b) => order(a) - order(b))[0] ?? null;
  const main = group.find((e) => e.id.startsWith('GHSA-')) ?? group[0]!;
  let severity = best(group.map((e) => e.severity));
  let v4 = group.some((e) => e.v4);
  const known = new Set(group.map((e) => e.id));
  const pairs = (kind: string): string[] => [...new Set(group.flatMap((e) => e.aliases))].filter((a) => a.startsWith(kind) && !known.has(a) && ID.test(a)).slice(0, 4);
  const look = async (kind: string, score: boolean): Promise<boolean> => {
    for (const id of pairs(kind)) {
      const v = await ask(id);
      if (v === undefined) return false;
      if (v === null || v.withdrawn) continue;
      const s = scoreOf(v);
      v4 ||= s.v4;
      severity = best([severity, wordOf(v), score && s.vector !== null ? levelOf(s.vector) : null]);
    }
    return true;
  };
  if (severity === null && !(await look('GHSA-', true))) return undefined;
  severity ??= best(group.map((e) => (e.vector === null ? null : levelOf(e.vector))));
  if (severity === null && !(await look('CVE-', true))) return undefined;
  if (severity === 'low') return null;
  return { pack, id: main.id, evil: group.some((e) => e.evil), severity, v4, title: main.title, fixed: group.map((e) => e.fixed).find((f) => f !== null) ?? null };
}

const short = (p: Pack): string => (p.ecosystem === 'SwiftURL' ? p.name.split('/').at(-1)! : p.ecosystem === 'Go' && p.name === 'stdlib' ? 'Go' : p.name);
const label = (p: Pack): string => `${short(p)} ${p.version}`;
const few = (l: readonly string[], n: number): string => `${l.slice(0, n).join(', ')}${l.length > n ? ` и ещё ${l.length - n}` : ''}`;

interface Swift { names: Map<Pack, string[]>; entries: Map<Pack, Entry[]>; gaps: Gap[] }

/**
 * Пакеты Swift: настоящее имя репозитория и его собственные записи об уязвимостях.
 * osv.dev различает регистр, а в проекте имя пишут как угодно. Закрытый репозиторий наружу не называем.
 */
async function swiftOf(net: Net, packs: readonly Pack[]): Promise<Swift> {
  const out: Swift = { names: new Map(), entries: new Map(), gaps: [] };
  const read = (path: string): Promise<unknown> => net.github(path).catch(() => null);
  const one = async (p: Pack): Promise<void> => {
    const repo = `repos/${p.name.slice('github.com/'.length)}`;
    const [about, v] = await Promise.all([read(repo), read(`${repo}/security-advisories?per_page=100&state=published`)]);
    if (isObj(about) && about.private === true) { out.gaps.push({ from: p.from, why: 'закрытый репозиторий, его не сверяли' }); return; }
    const full = isObj(about) ? str(about.full_name) : '';
    if (!full || !Array.isArray(v)) out.gaps.push({ from: p.from, why: `GitHub не ответил о ${short(p)}` });
    if (full) out.names.set(p, [...new Set([swiftName(full), ...(swiftName(full).toLowerCase() === p.name.toLowerCase() ? [] : [p.name])])]);
    out.entries.set(p, objects(v).filter((a) => ID.test(str(a.ghsa_id)) && objects(a.vulnerabilities).some((w) => inRange(p.version, str(w.vulnerable_version_range), str(w.patched_versions)))).map((a) => {
      const patched = /\d[\w.]*/.exec(objects(a.vulnerabilities).map((w) => str(w.patched_versions)).find(Boolean) ?? '')?.[0] ?? null;
      return { id: str(a.ghsa_id), evil: false, aliases: str(a.cve_id) ? [str(a.cve_id)] : [], severity: WORDS[str(a.severity).toUpperCase()] ?? null, v4: false, vector: null, title: tidy(str(a.summary)), fixed: patched };
    }));
  };
  const queue = packs.filter((q) => q.ecosystem === 'SwiftURL');
  const end = Date.now() + LIMIT;
  await Promise.all(Array.from({ length: 4 }, async () => { for (let p = queue.shift(); p; p = queue.shift()) if (Date.now() < end) await one(p); else out.gaps.push({ from: p.from, why: `GitHub не ответил о ${short(p)}` }); }));
  return out;
}

/** Что нашла база о списке пакетов. `tools` пользователю не едут: у них считаем только вредоносное. */
async function search(net: Net, packs: readonly Pack[], tools: readonly Pack[]): Promise<{ hits: Hit[]; gaps: Gap[]; answered: boolean }> {
  const swift = await swiftOf(net, packs);
  // Время пошло после GitHub: медленный `gh` не должен отнять его у osv.dev.
  const { ask, post } = client(net);
  const gaps: Gap[] = [...swift.gaps];
  const ids = new Map<Pack, Set<string>>([...packs, ...tools].map((p) => [p, new Set()]));
  const aside = new Set(tools);
  let silent = 0;
  let odd = 0;
  const query = async (part: { pack: Pack; name: string; page?: string }[]): Promise<void> => {
    // Продолжение длинного ответа: предел на случай, если база зациклится.
    for (let turn = 0, left = part; left.length > 0; turn += 1) {
      const r = turn < 20 ? await post({ queries: left.map((q) => ({ package: { name: q.name, ecosystem: q.pack.ecosystem }, version: q.pack.version, ...(q.page ? { page_token: q.page } : {}) })) }) : null;
      const list = r && Array.isArray(r.results) && r.results.length === left.length ? (r.results as unknown[]) : null;
      if (!list) { silent += left.length; return; }
      const more: typeof part = [];
      list.forEach((v, n) => {
        if (!isObj(v)) return;
        const { pack, name } = left[n]!;
        for (const one of objects(v.vulns)) if (ID.test(str(one.id))) ids.get(pack)!.add(str(one.id)); else odd += 1;
        if (str(v.next_page_token)) more.push({ pack, name, page: str(v.next_page_token) });
      });
      left = more;
    }
  };
  const all = [...packs, ...tools].flatMap((pack) => (pack.ecosystem === 'SwiftURL' ? swift.names.get(pack) ?? [] : [pack.name]).map((name) => ({ pack, name })));
  const parts: (typeof all)[] = [];
  for (let i = 0; i < all.length; i += 500) parts.push(all.slice(i, i + 500));
  await Promise.all(parts.map(query));

  const hits: Hit[] = [];
  let lost = 0;
  await Promise.all([...ids].map(async ([pack, set]) => {
    const entries = (await Promise.all([...set].map(async (id): Promise<Entry | null> => {
      const v = await ask(id);
      if (!v) { lost += 1; return null; }
      if (v.withdrawn) return null;
      // Пометки RustSec «заброшена» и «к сведению» — не уязвимости: так же решает cargo audit.
      const about = objects(v.affected).map((a) => (isObj(a.database_specific) ? str(a.database_specific.informational) : ''));
      if (about.length > 0 && about.every(Boolean)) return null;
      const s = scoreOf(v);
      // У записи о вредоносном пакете нет оценки опасности: он опасен весь.
      const evil = isMalware(id, v);
      return { id, evil, aliases: Array.isArray(v.aliases) ? v.aliases.map(str) : [], severity: evil ? 'critical' : wordOf(v), ...s, title: tidy(str(v.summary)), fixed: fixOf(v, pack) };
    }))).filter((e) => e !== null);
    await Promise.all(merge([...entries, ...(swift.entries.get(pack) ?? [])]).map(async (g) => {
      if (aside.has(pack) && !g.some((e) => e.evil)) return;
      const h = await judge(g, pack, ask);
      if (h === undefined) lost += 1; else if (h) hits.push(h);
    }));
  }));
  if (silent > 0) gaps.push({ from: 'osv.dev', why: `нет ответа о ${plural(silent, 'пакете', 'пакетах', 'пакетах')}` });
  if (lost + odd > 0) gaps.push({ from: 'osv.dev', why: `не прочитано записей: ${lost + odd}` });
  return { hits, gaps, answered: silent + lost + odd === 0 };
}

const RANK = { critical: 0, high: 1, low: 2 } as const;
const rank = (h: Hit): number => (h.evil ? -10 : h.pack.ships === true ? 0 : 10) + (h.severity ? RANK[h.severity] : 3);

/** Одно доказательство на пакет. В задание идут номера и версии, а чужие заголовки остаются в пометке: её видно только на экране. */
function proof(hits: readonly Hit[]): Fact['evidence'] {
  const by = new Map<string, Hit[]>();
  for (const h of hits) by.set(`${h.pack.ecosystem} ${label(h.pack)}`, [...(by.get(`${h.pack.ecosystem} ${label(h.pack)}`) ?? []), h]);
  return [...by.values()].slice(0, 8).map((l) => {
    const fixes = l.map((h) => h.fixed).filter((f) => f !== null).sort(compareVersions);
    const to = l.some((h) => h.evil) ? 'вредоносный, удалить' : fixes.length === 0 ? 'исправления нет' : `исправлено в ${fixes.at(-1)!}${fixes.length < l.length ? ', но не всё' : ''}`;
    const e = measured('сверка версий с osv.dev', `${label(l[0]!.pack)}, ${to}: ${few(l.map((h) => `${h.id}${h.severity ? ` ${h.severity}` : ''}`), 6)}`);
    const titles = l.map((h) => h.title).filter(Boolean);
    return { ...e, ...(titles.length > 0 ? { note: few(titles, 3) } : {}) };
  });
}

const swiftName = (gh: string): string => `github.com/${gh}`;

/** Что из зависимостей продукта точно или возможно едет пользователю. `tools` — средства разработки из общего реестра npm, `closed` — сколько из других мест: их имена наружу не отправляем. */
function shipped(d: Deps, more: Packages): { packs: Pack[]; tools: Pack[]; closed: number; gaps: Gap[] } {
  const lock = d.locks[0] ?? 'package.json';
  const npm: Pack[] = [
    ...d.all.map((p): Pack => ({ ecosystem: 'npm', name: p.name, version: p.version, ships: p.ships, from: lock })),
    ...d.npm.filter((n) => !d.all.some((a) => a.name === n.name)).map((p): Pack => (d.unlocked.includes(p.from) && p.ships
      ? { ecosystem: 'npm', name: p.name, version: p.version, ships: null, from: p.from, note: 'точной версии нет, в package.json только нижняя граница' }
      : { ecosystem: 'npm', name: p.name, version: p.version, ships: p.ships, from: lock })),
  ].filter((p) => p.ships !== false);
  const swift = d.swift.map((s): Pack => ({ ecosystem: 'SwiftURL', name: swiftName(s.swift!), version: s.version.replace(/^v/, ''), ships: true, from: s.from }));
  const good = sane([...npm, ...swift]);
  const uniq = new Map<string, Pack>();
  for (const p of [...good.packs, ...more.packs.filter((q) => q.ships !== false)]) {
    const key = `${p.ecosystem} ${p.name}@${p.version}`;
    const was = uniq.get(key);
    // Один и тот же пакет в двух файлах: точное «едет» важнее «неясно».
    if (!was || (was.ships === null && p.ships === true)) uniq.set(key, p);
  }
  const dev = d.all.filter((p) => p.ships === false && !uniq.has(`npm ${p.name}@${p.version}`));
  const tools = sane(dev.filter((p) => p.open).map((p): Pack => ({ ecosystem: 'npm', name: p.name, version: p.version, ships: false, from: lock }))).packs;
  return { packs: [...uniq.values()], tools, closed: dev.length - tools.length, gaps: [
    ...d.blind.map((from) => ({ from, why: 'библиотека без версии или не с GitHub' })),
    ...d.unread.map((from) => ({ from, why: 'не удалось прочитать версии' })),
    ...d.loose.filter((f) => !isAside(f)).map((from) => ({ from, why: 'нет файла блокировки, точных версий не узнать' })), ...good.gaps, ...more.gaps,
  ] };
}

function counted(packs: readonly Pack[]): string {
  const by = new Map<string, number>();
  for (const p of packs) { const t = TITLES[p.ecosystem] ?? p.ecosystem; by.set(t, (by.get(t) ?? 0) + 1); }
  return `сверено ${plural(packs.length, 'пакет', 'пакета', 'пакетов')}${by.size > 1 ? `: ${[...by].map(([t, n]) => `${t} ${n}`).join(', ')}` : ''}`;
}

/** Б2. «Да» бывает, только когда известны все версии и опасность каждой находки. */
export async function vulnerable(x: FactInput, d: Deps, more: Packages): Promise<Fact> {
  const { packs, tools, closed, gaps } = shipped(d, more);
  const aside = more.aside.length > 0 ? ` Не смотрели: ${few(more.aside.map((f) => tidy(f)), 3)}.` : '';
  const every = packs.length + tools.length;
  const known = tools.length + closed > 0 ? ` Среди средств разработки вредоносных пакетов не известно: сверено ${tools.length}${closed > 0 ? `, адрес не указан или это другой реестр, не сверено ${closed}` : ''}.` : '';
  // Без блокировки версий не знаем. Пакеты, которые едут пользователю, такой файл называет среди пробелов сам.
  const blind = d.unlocked.filter((f) => !d.loose.includes(f));
  const dev = `${known}${blind.length > 0 ? ` Средства разработки не сверены, нет файла блокировки: ${few(blind.map((f) => tidy(f)), 3)}.` : ''}`;
  if (every === 0 && gaps.length === 0) {
    return hasAny(d) || more.any ? { verdict: 'yes', why: `Пользователю не едет ни одной сторонней библиотеки.${dev}${aside}`, evidence: [looked(...new Set([...d.manifests, ...more.locks, 'только средства разработки']))] } : none();
  }
  if (every > 0 && !x.net) return offline();
  const r = every > 0 && x.net ? await search(x.net, packs, tools) : { hits: [], gaps: [], answered: true };
  const hits = r.hits.sort((a, b) => rank(a) - rank(b) || label(a.pack).localeCompare(label(b.pack)) || a.id.localeCompare(b.id));
  const left = [...gaps, ...r.gaps];
  const missing = left.length > 0 ? `Не проверено: ${left.slice(0, 4).map((g) => `${tidy(g.from)} — ${g.why}`).join('; ')}${left.length > 4 ? ` и ещё ${left.length - 4}` : ''}.` : '';
  const names = (l: readonly Hit[]): string => few([...new Set(l.map((h) => label(h.pack)))], 4);
  // Вместе с причиной: стёртая версия — новый пробел в том же файле, и задание им не закроешь.
  const files = [...new Set(gaps.flatMap(partsOf))];
  const evil = hits.filter((h) => h.evil);
  const sure = hits.filter((h) => !h.evil && h.pack.ships === true && h.severity !== null);
  if (evil.length > 0) {
    const also = sure.length > 0 ? ` Ещё критические или высокие уязвимости в ${names(sure)}.` : '';
    return { verdict: 'no', why: `${EVIL}: ${names(evil)}. Удалите эту версию и смените ключи и пароли, которые были на компьютере, где его ставили.${also}${missing ? ` ${missing}` : ''}`, evidence: proof(hits), gaps: files };
  }
  if (sure.length > 0) return { verdict: 'no', why: `Критические или высокие уязвимости в ${names(sure)}${missing ? `. ${missing}` : ''}`, evidence: proof(hits), gaps: files };
  if (hits.length > 0) {
    const maybe = hits.filter((h) => h.severity !== null);
    const plain = hits.filter((h) => h.severity === null);
    const note = [...new Set(maybe.flatMap((h) => h.pack.note ?? []))][0];
    const say = [
      maybe.length > 0 ? `${note ? `${note[0]!.toUpperCase()}${note.slice(1)}` : 'По файлу блокировки не видно, едет ли это пользователю'}. Критические или высокие уязвимости в ${names(maybe)}.` : '',
      plain.length > 0 ? `Опасность не указана${plain.every((h) => h.v4) ? ' (есть только оценка CVSS 4, её не считаем)' : ''}: ${names(plain)}.` : '', missing,
    ];
    return { verdict: 'unknown', why: say.filter(Boolean).join(' '), evidence: proof(hits) };
  }
  if (left.length > 0) {
    if (!r.answered && gaps.length === 0) return { ...offline(), why: `База уязвимостей ответила не полностью. ${missing}` };
    return { verdict: 'unknown', why: `${packs.length > 0 ? `Среди прочитанного опасных уязвимостей не известно: ${counted(packs)}. ` : ''}${missing}${aside}`, evidence: packs.length > 0 ? [measured('сверка версий с osv.dev', `пакетов ${packs.length}, критических и высоких 0`)] : [], ...(r.gaps.length === 0 ? { gaps: files } : {}) };
  }
  const done = measured('сверка версий с osv.dev', `пакетов ${packs.length}, критических и высоких 0${tools.length > 0 ? `; средств разработки ${tools.length}, вредоносных 0` : ''}`);
  if (packs.length === 0) return { verdict: 'yes', why: `Пользователю не едет ни одной сторонней библиотеки.${dev}${aside}`, evidence: [done] };
  return { verdict: 'yes', why: `В том, что едет пользователю, опасных уязвимостей не известно: ${counted(packs)}${dev || aside ? `.${dev}${aside}` : ''}`, evidence: [done] };
}
