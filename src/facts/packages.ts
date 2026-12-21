import { join } from 'node:path';
import { isOwnCode } from '../core/files.ts';
import { isLockFile, LOCK_LIMIT } from '../core/locks.ts';
import { readText } from '../platform/files.ts';
import { dart } from './locks/dart.ts';
import { isDockerfile } from './locks/docker.ts';
import { dotnet } from './locks/dotnet.ts';
import { elixir } from './locks/elixir.ts';
import { go } from './locks/go.ts';
import { jvm } from './locks/jvm.ts';
import { others } from './locks/others.ts';
import { php } from './locks/php.ts';
import { python } from './locks/python.ts';
import { ruby } from './locks/ruby.ts';
import { rust } from './locks/rust.ts';
import { baseOf, calm, isName, isVersion, nothing, several, UNREAD, type Files, type Found, type Gap, type Pack, type Reader } from './locks/types.ts';
import type { FactInput } from './types.ts';

export type { Ecosystem, Found, Gap, Pack } from './locks/types.ts';

/** Всё, кроме npm и Swift: их читает `deps.ts`. */
export interface Packages extends Found {
  /** Файлы зависимостей в служебных папках: пользователю не едут, их не смотрели. */
  aside: string[];
  /** Зависимости на других языках есть, прочитали мы их или нет. */
  any: boolean;
}

const READERS: readonly Reader[] = [python, go, rust, ruby, php, jvm, dotnet, dart, elixir, others];
/** Служебные папки: скрипты, проверки и примеры пользователю не едут. */
const ASIDE = /(^|\/)(node_modules|vendor|third_party|examples?|samples?|fixtures?|testdata|tests?|__tests__|e2e|docs?|bench(marks?)?|tools?|scripts?|\.build|Pods|\.venv|venv)\//i;
export const isAside = (f: string): boolean => ASIDE.test(f);
const MANIFEST = /^(package\.json|Package\.swift|pyproject\.toml|setup\.(py|cfg)|Pipfile|[\w.-]*requirements[\w.-]*\.txt|go\.mod|Cargo\.toml|Gemfile|gems\.rb|composer\.json|build\.gradle(\.kts)?|pom\.xml|[\w.-]+\.(cs|fs|vb)proj|pubspec\.yaml|mix\.exs|Podfile|conanfile\.(txt|py)|vcpkg\.json|environment\.ya?ml|build\.sbt)$/i;
/** Файл, по которому считаются библиотеки и версия платформы: список, блокировка, образ, закреплённая версия. */
export const isLibraryFile = (f: string): boolean => isLockFile(f) || MANIFEST.test(baseOf(f)) || isDockerfile(f) || /^(\.(python|ruby|node)-version|\.nvmrc|\.tool-versions|global\.json|go\.(sum|work)|libs\.versions\.toml|project\.(yml|pbxproj)|Podfile\.lock|conan\.lock|bun\.lockb|pip\.(conf|ini)|[\w.-]+\.gradle(\.kts)?|[\w.-]+\.(gemspec|podspec))$/i.test(baseOf(f));

const LANG: Record<string, string> = { py: 'Python', go: 'Go', rs: 'Rust', rb: 'Ruby', php: 'PHP', java: 'Java', kt: 'Kotlin', cs: 'C#', dart: 'Dart', ex: 'Elixir', exs: 'Elixir', scala: 'Scala', c: 'C и C++', cc: 'C и C++', cpp: 'C и C++', h: 'C и C++', hpp: 'C и C++' };
const C = 'C и C++';
const JVM = /^(.*\.gradle(\.kts)?|gradle\.lockfile|pom\.xml|build\.sbt)$/;
/** Файлы, в которых язык называет свои зависимости. */
const OWN: Record<string, RegExp> = {
  Python: /^(pyproject\.toml|setup\.(py|cfg)|Pipfile(\.lock)?|.*requirements.*\.txt|uv\.lock|poetry\.lock|pdm\.lock|pylock.*\.toml|environment\.ya?ml)$/i, Go: /^go\.mod$/, Rust: /^Cargo\.(toml|lock)$/, Ruby: /^(Gemfile(\.lock)?|gems\.(rb|locked)|.*\.gemspec)$/,
  PHP: /^composer\.(json|lock)$/, Java: JVM, Kotlin: JVM, Scala: JVM, 'C#': /^(.*\.(cs|fs|vb)proj|packages\.(config|lock\.json))$/i, Dart: /^pubspec\.(yaml|lock)$/, Elixir: /^mix\.(exs|lock)$/, [C]: /^(conanfile\.(txt|py)|conan\.lock|vcpkg\.json)$/,
};
/** Язык, на котором написано больше всего своих файлов. null — такой, где без файла зависимостей обходятся. */
function mainLanguage(files: readonly string[]): string | null {
  const count = new Map<string, number>();
  for (const f of files) if (isOwnCode(f) && !ASIDE.test(f)) { const l = LANG[f.slice(f.lastIndexOf('.') + 1).toLowerCase()] ?? ''; count.set(l, (count.get(l) ?? 0) + 1); }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

const isPlain = (p: Pack): boolean => isName(p.name) && isVersion(p.version);
/** Разделить на пригодные и пробелы: непонятную версию не сверяем, но и не забываем. */
export function sane(packs: readonly Pack[]): { packs: Pack[]; gaps: Gap[] } {
  const bad = new Map<string, number>();
  for (const p of packs) if (!isPlain(p)) bad.set(p.from, (bad.get(p.from) ?? 0) + 1);
  return { packs: packs.filter(isPlain), gaps: [...bad].flatMap(([from, n]) => several(from, 'версию не разобрать', n)) };
}

const filesOf = (list: readonly string[], every: readonly string[], read: (f: string) => Promise<string | null>): Files => {
  const cache = new Map<string, Promise<string | null>>();
  return { list, every, text: (f) => { let p = cache.get(f); if (!p) { p = read(f).then(calm, () => null); cache.set(f, p); } return p; } };
};

async function readAll(files: Files): Promise<Found> {
  // Один сломанный файл не должен отнять ответ об остальных: не вышло — это пробел.
  const all = await Promise.all(READERS.map((r) => r(files).catch(() => ({ ...nothing(), gaps: [{ from: 'файлы зависимостей', why: UNREAD }] }))));
  return { packs: all.flatMap((r) => r.packs), gaps: all.flatMap((r) => r.gaps), locks: all.flatMap((r) => r.locks), unlocked: all.flatMap((r) => r.unlocked), unsure: all.flatMap((r) => r.unsure) };
}

export async function readPackages(x: FactInput, npmOrSwift: boolean): Promise<Packages> {
  const have = new Set(x.files);
  const every = [...new Set([...x.files, ...x.left])];
  const files = filesOf(every.filter((f) => !ASIDE.test(f)), every, (f) => (have.has(f) ? readText(join(x.dir, f), LOCK_LIMIT) : Promise.resolve(null)));
  const r = await readAll(files);
  const good = sane(r.packs);
  const gaps = [...r.gaps, ...good.gaps];
  const lang = mainLanguage(x.files);
  const touched = r.packs.length + r.gaps.length + r.locks.length + r.unlocked.length + r.unsure.length > 0;
  // Программа написана на этом языке, а чем она пользуется, не записано: это не «зависимостей нет».
  // Код на C рядом с npm и Swift обычно вписан в проект целиком: файла зависимостей у него и не бывает.
  if (lang && !(npmOrSwift && lang === C) && !files.list.some((f) => OWN[lang]!.test(baseOf(f)))) gaps.push({ from: lang, why: 'файла зависимостей нет' });
  const uniq = [...new Map(gaps.map((g) => [`${g.from} ${g.why}`, g])).values()];
  return { ...r, packs: good.packs, gaps: uniq, aside: every.filter((f) => ASIDE.test(f) && !/(^|\/)(node_modules|vendor|third_party|Pods|\.venv|venv)\//i.test(f) && MANIFEST.test(baseOf(f))), any: touched || uniq.length > 0 };
}

/** Версии тех же файлов в прошлом коммите: по ним видно, обновлялись ли библиотеки. */
export async function packagesAt(x: FactInput, commit: string): Promise<Pack[]> {
  if (!x.repo) return [];
  const dir = x.repo.dir;
  const list = (await x.git.text(dir, ['ls-tree', '-r', '--name-only', '-z', '--full-tree', commit]))?.split('\0').filter((f) => f && !ASIDE.test(f) && !f.endsWith('.go')) ?? [];
  const r = await readAll(filesOf(list, list, (f) => x.git.text(dir, ['show', '--no-textconv', `${commit}:${f}`])));
  return sane(r.packs).packs;
}
