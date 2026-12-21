import { join } from 'node:path';
import { readText as read } from '../platform/files.ts';
import { compareVersions, offline, type Deps } from './deps.ts';
import { images, isDockerfile } from './locks/docker.ts';
import { baseOf, calm, isObj, isVersion, tidy, type Ecosystem } from './locks/types.ts';
import { every, value, xml } from './locks/xml.ts';
import { isAside, type Packages } from './packages.ts';
import { measured, type Fact, type FactInput } from './types.ts';

/** Платформа с точной веткой: `key` — имя в endoflife.date. */
interface Platform { key: string; title: string; version: string; from: string }

const readText = async (f: string): Promise<string | null> => calm(await read(f));

const NPM: [string, string, string][] = [['next', 'nextjs', 'Next.js']];
const FRAMES: [Ecosystem, RegExp, string, string][] = [
  ['PyPI', /^django$/, 'django', 'Django'], ['RubyGems', /^(rails|railties)$/, 'rails', 'Ruby on Rails'], ['Packagist', /^laravel\/framework$/, 'laravel', 'Laravel'],
  ['Packagist', /^symfony\/(framework-bundle|symfony)$/, 'symfony', 'Symfony'], ['Maven', /^org\.springframework\.boot:/, 'spring-boot', 'Spring Boot'],
];
/** Образ Docker → платформа. Последний образ в файле — тот, в котором программа работает. */
const IMAGES: Record<string, [string, string]> = { node: ['nodejs', 'Node.js'], python: ['python', 'Python'], ruby: ['ruby', 'Ruby'], php: ['php', 'PHP'], golang: ['go', 'Go'] };
const PINNED: [RegExp, RegExp, string, string][] = [
  [/^\.python-version$/, /^\s*(\d+\.\d+)/m, 'python', 'Python'], [/^\.ruby-version$/, /^\s*(?:ruby-)?(\d+\.\d+)/m, 'ruby', 'Ruby'], [/^Gemfile\.lock$/, /^RUBY VERSION\s+ruby (\d+\.\d+)/m, 'ruby', 'Ruby'],
];

async function frameworks(x: FactInput, d: Deps, more: Packages): Promise<Platform[]> {
  // Без блокировки у npm известна только нижняя граница: это не версия.
  const exact = d.npm.filter((n) => n.ships && !d.unlocked.includes(n.from));
  const rn = exact.find((n) => n.name === 'react-native');
  if (rn) return [{ key: 'react-native', title: 'React Native', version: rn.version, from: rn.from }];
  const out: Platform[] = NPM.flatMap(([name, key, title]) => exact.filter((n) => n.name === name).map((n) => ({ key, title, version: n.version, from: n.from })));
  for (const [eco, name, key, title] of FRAMES) for (const p of more.packs) if (p.ecosystem === eco && p.ships === true && name.test(p.name)) { out.push({ key, title, version: p.version, from: p.from }); break; }
  if (!out.some((p) => p.key === 'spring-boot')) for (const f of x.files.filter((n) => !isAside(n) && /(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/.test(n))) {
    const t = await readText(join(x.dir, f));
    const v = f.endsWith('pom.xml')
      ? every(xml(t) ?? undefined, 'parent').filter((p) => value(p, 'artifactId') === 'spring-boot-starter-parent').map((p) => value(p, 'version'))[0]
      : /org\.springframework\.boot["')\s]+version\s*\(?["'](\d[\w.-]*)["']/.exec(t ?? '')?.[1];
    if (v && /^\d/.test(v)) { out.push({ key: 'spring-boot', title: 'Spring Boot', version: v, from: f }); break; }
  }
  return out;
}

/** Язык, на котором программа работает на сервере: из образа, а без него — из файла с точной версией. */
async function runtimes(x: FactInput): Promise<Platform[]> {
  const own = x.files.filter((f) => !isAside(f));
  const out: Platform[] = [];
  for (const f of own.filter(isDockerfile)) {
    const last = images(f, await readText(join(x.dir, f))).at(-1);
    const v = /^\d+(\.\d+)*/.exec(last?.tag ?? '')?.[0];
    const p = last && Object.hasOwn(IMAGES, last.name) ? IMAGES[last.name] : undefined;
    if (p && v) out.push({ key: p[0], title: p[1], version: v, from: f });
  }
  if (out.length > 0) return out;
  for (const f of own) for (const [name, how, key, title] of PINNED) {
    const v = name.test(baseOf(f)) ? how.exec((await readText(join(x.dir, f))) ?? '')?.[1] : undefined;
    if (v && !out.some((p) => p.key === key)) out.push({ key, title, version: v, from: f });
  }
  for (const f of own.filter((n) => /\.(cs|fs|vb)proj$/i.test(n))) {
    const t = (await readText(join(x.dir, f))) ?? '';
    // Проект с проверками пользователю не едет.
    if (/Microsoft\.NET\.Test\.Sdk|<IsTestProject>\s*true/i.test(t)) continue;
    const v = /<TargetFrameworks?>[^<]*\bnet(\d+)\.\d/i.exec(t)?.[1];
    if (v && !out.some((p) => p.key === 'dotnet' && p.version === v)) out.push({ key: 'dotnet', title: '.NET', version: v, from: f });
  }
  return out;
}

const day = (s: string): string => s.split('-').reverse().join('.');

async function check(x: FactInput, p: Platform): Promise<Fact> {
  let v: unknown;
  try { v = await x.net!.json(`https://endoflife.date/api/${p.key}.json`); } catch { return offline(); }
  const cycles = (Array.isArray(v) ? v : []).filter(isObj);
  if (cycles.length === 0) return offline();
  const [a = '', b] = p.version.split(/[.+-]/);
  const mine = cycles.find((c) => String(c.cycle) === `${a}.${b ?? ''}`) ?? cycles.find((c) => String(c.cycle) === a);
  const eol = mine?.eol;
  const until = (c: Record<string, unknown>): boolean => c.eol === false || (typeof c.eol === 'string' && Date.parse(c.eol) > x.now);
  const alive = cycles.filter(until).map((c) => String(c.cycle));
  const ev = measured(`endoflife.date, ${p.title}`, `в проекте ${p.version} (${tidy(p.from)}); поддерживаются ${alive.join(', ')}`);
  const name = `${p.title} ${p.version}`;
  // Список бывает старше новой версии: незнакомая ветка новее всех — поддерживается.
  if (!mine && alive.length > 0 && alive.every((c) => compareVersions(p.version, c) > 0)) return { verdict: 'yes', why: `${name} новее списка поддерживаемых`, evidence: [ev] };
  // Electron ведёт список с первой версии, у остальных старые ветки могли не записать.
  if (!mine && p.key !== 'electron') return { verdict: 'unknown', why: `${name}: такой ветки в списке нет`, evidence: [ev] };
  return mine && until(mine)
    ? { verdict: 'yes', why: `${name} поддерживается${typeof eol === 'string' ? ` до ${day(eol)}` : ''}`, evidence: [ev] }
    : { verdict: 'no', why: `${name} снят с поддержки`, evidence: [ev] };
}

const ORDER = { no: 0, unknown: 1, almost: 2, yes: 3, na: 4 } as const;

/**
 * Т1: главная платформа одна, по старшинству — Electron, React Native, фреймворк, язык сервера.
 * null — платформу по файлам не узнать, решает исполнитель.
 */
export async function platformSupported(x: FactInput, d: Deps, more: Packages): Promise<Fact | null> {
  const e = d.npm.find((n) => n.name === 'electron');
  let list: Platform[] = e ? [{ key: 'electron', title: 'Electron', version: e.version, from: e.from }] : await frameworks(x, d, more);
  if (list.length === 0) list = await runtimes(x);
  if (list.length === 0) return null;
  const odd = list.find((p) => !isVersion(p.version));
  if (odd) return { verdict: 'unknown', why: `${odd.title}: версию в ${tidy(odd.from)} не разобрать`, evidence: [] };
  if (!x.net) return offline();
  const all = await Promise.all(list.map((p) => check(x, p)));
  return all.sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict])[0]!;
}
