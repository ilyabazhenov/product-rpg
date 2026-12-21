import { closedGap, dirOf, hostIn, listed, NO_LOCK, nothing, named, pathFrom, several, UNREAD, type Files, type Found, type Pack } from './types.ts';
import { kid, kids, value, xml, type Tag } from './xml.ts';

const OPEN = ['repo.maven.apache.org', 'repo1.maven.org', 'repo.maven.org', 'maven.google.com', 'dl.google.com', 'plugins.gradle.org', 'jcenter.bintray.com', 'jitpack.io', 'www.jitpack.io', 'oss.sonatype.org', 's01.oss.sonatype.org', 'central.sonatype.com', 'repo.spring.io', 'packages.confluent.io', 'repository.apache.org'];
const foreign = (url: string): boolean => /^https?:/i.test(url) && !hostIn(url, OPEN);
/** Большие открытые владельцы: соседняя группа у них — такая же открытая библиотека. */
const PUBLIC = /^(org\.(apache|eclipse|jetbrains|springframework|sonatype|jboss|wildfly|jenkins-ci|kie|junit|testcontainers|mybatis)|com\.(google|fasterxml)|io\.(quarkus|quarkiverse|micronaut|helidon|dropwizard))$/;
/** Чья группа: `com.acme.shop` и `com.acme.billing` — одна компания, а у `io.github.имя` важно имя. */
const topOf = (group: string): string => group.split('.').slice(0, /^(com|io)\.(github|gitlab|gitee)\./.test(group) ? 3 : 2).join('.');
const ownerOf = (group: string): string => (PUBLIC.test(topOf(group)) ? group : topOf(group));
const inside = (group: string, own: ReadonlySet<string>): boolean => [...own].some((g) => { const o = ownerOf(g); return o !== '' && (group === o || group.startsWith(`${o}.`)); });

const PAIR: Record<string, string> = { '{': '}', '(': ')' };
/** Где кончается скобка, открытая на месте `at`. */
function closing(code: string, at: number): number {
  const [open, close] = [code[at]!, PAIR[code[at]!]!];
  let depth = 0;
  for (let i = at; i < code.length; i += 1) if (code[i] === open) depth += 1; else if (code[i] === close && (depth -= 1) === 0) return i;
  return code.length;
}
/** Тела всех блоков с этим именем; вложенные в уже найденный отдельно не считаем. */
function bodies(code: string, name: RegExp): string[] {
  const out: string[] = [];
  let end = 0;
  for (const m of code.matchAll(name)) {
    if (m.index < end) continue;
    const at = m.index + m[0].length - 1;
    end = closing(code, at);
    out.push(code.slice(at + 1, end));
  }
  return out;
}
/** Код без содержимого скобок. */
function outside(code: string): string {
  let out = '';
  for (let i = 0; i < code.length; i += 1) { out += code[i]!; if (code[i]! in PAIR) i = closing(code, i) - 1; }
  return out;
}
const NEAR = /^(file:|\.{0,2}\/|\$\{?(rootDir|projectDir|buildDir|(rootProject|project)\.(projectDir|rootDir|buildDir))\b(?![\w.]))/;
const KNOWN = /^(mavenCentral|google|gradlePluginPortal|mavenLocal|jcenter|maven|ivy|flatDir|exclusiveContent|if|else)$/;
/** Все ли источники в блоке открыты. Адрес не строкой прочитать нельзя, а папка рядом закрытым реестром не бывает. */
function allOpen(block: string): boolean {
  if ([...outside(block).matchAll(/\b(\w+)\s*[({]/g)].some((m) => !KNOWN.test(m[1]!))) return false;
  return bodies(block, /\b(maven|ivy)\s*[({]/g).every((b) => {
    const urls = [...b.matchAll(/["']([^"'\n]*)["']/g)].map((m) => m[1]!).filter((s) => /^https?:/i.test(s) || NEAR.test(s));
    return urls.length > 0 && !urls.some(foreign);
  });
}
const FOR_TESTS = /test|debug|lint|annotationProcessor|kapt|ksp|detekt|jacoco/i;

/** Без пояснений в косых чертах. Незакрытое начало — это маска файлов вроде `**\/*.java`: её оставляем. */
const noBlocks = (t: string): string => t.split('/*').map((p, i) => { const end = i === 0 ? -2 : p.indexOf('*/'); return end === -2 ? p : end < 0 ? `/*${p}` : p.slice(end + 2); }).join('');

async function gradle(x: Files, out: Found): Promise<void> {
  // Реестр бывает записан и в служебной папке: `apply from: 'scripts/repos.gradle'`.
  const scripts = (x.every ?? x.list).filter((f) => /\.gradle(\.kts)?$/.test(f) && !/(^|\/)node_modules\//.test(f));
  const main = new Set(x.list);
  let far = false;
  if (!scripts.some((f) => main.has(f)) && named(x, 'gradle.lockfile').length === 0) return;
  const own = new Set<string>();
  const blocks: string[] = [];
  const asks: string[] = [];
  for (const f of scripts) {
    const t = await x.text(f);
    if (t === null) { if (main.has(f)) out.gaps.push({ from: f, why: UNREAD }); far = true; continue; }
    const full = noBlocks(t).replace(/(^|\s)\/\/.*$/gm, '');
    // Туда выкладывают, а не берут оттуда.
    const code = bodies(full, /\bpublishing\s*\{/g).reduce((c, b) => c.replace(b, () => ''), full);
    const group = /^\s*group\s*=?\s*["']([\w.-]+)["']/m.exec(code)?.[1];
    if (group) own.add(group);
    blocks.push(...bodies(code, /\brepositories\s*\{/g), ...bodies(code, /\brepositories\s*\.\s*(?:maven|ivy)\s*[({]/g).map((b) => `maven {${b}}`));
    if (/\bapply\s*\(?\s*from\s*[:=]\s*(?:uri\()?["']https?:/.test(code)) far = true;
    if (main.has(f) && /(^|\/)build\.gradle(\.kts)?$/.test(f) && /(?:^|[{;])\s*(?!test|androidTest|debug)\w*(?:implementation|api|compile|compileOnly|runtimeOnly)\b\s*(?:\(|["'\w])/im.test(code)) asks.push(f);
  }
  const closedRepo = far || !blocks.every(allOpen);
  const locks = named(x, 'gradle.lockfile');
  for (const f of locks) {
    out.locks.push(f);
    const t = await x.text(f);
    if (t === null) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    let closed = 0;
    let odd = 0;
    for (const l of t.split(/\r?\n/)) {
      const m = /^([^#:=\s]+):([^:=\s]+):([^:=\s]+)=(\S*)$/.exec(l);
      if (!m) { if (l.trim() !== '' && !/^(#|empty=)/.test(l)) odd += 1; continue; }
      const confs = m[4]!.split(',').filter(Boolean);
      const ships: Pack['ships'] = confs.some((c) => /(^r|R)untimeClasspath$/.test(c) && !FOR_TESTS.test(c)) ? true : confs.length > 0 && confs.every((c) => FOR_TESTS.test(c)) ? false : null;
      if (ships === false) continue;
      if (closedRepo || inside(m[1]!, own)) { closed += 1; continue; }
      out.packs.push({ ecosystem: 'Maven', name: `${m[1]!}:${m[2]!}`, version: m[3]!, ships, from: f });
    }
    // Реестр мог быть назван там, куда мы не смотрим: имена не отдаём, пока не видно, что он открытый.
    if (blocks.length === 0) { const n = out.packs.length; out.packs = out.packs.filter((p) => p.from !== f); if (out.packs.length < n) out.gaps.push({ from: f, why: 'не видно, из какого реестра библиотеки, их не сверяли' }); }
    out.gaps.push(...several(f, 'строк не разобрать', odd), ...closedGap(f, closed));
  }
  for (const f of asks) if (!locks.includes(`${dirOf(f)}gradle.lockfile`)) { out.unlocked.push(f); out.gaps.push({ from: f, why: NO_LOCK }); }
}

/** Длиннее имена, версии и свойства не бывают. */
const LONG = 300;

interface Pom { file: string; tag: Tag; parent: Pom | null }

async function maven(x: Files, out: Found): Promise<void> {
  const files = named(x, 'pom.xml');
  const poms = new Map<string, Pom>();
  for (const f of files) {
    const tag = kid(xml(await x.text(f)) ?? undefined, 'project');
    if (tag) poms.set(f, { file: f, tag, parent: null }); else out.gaps.push({ from: f, why: UNREAD });
  }
  for (const p of poms.values()) {
    if (!kid(p.tag, 'parent')) continue;
    const path = value(p.tag, 'parent', 'relativePath') || '../pom.xml';
    const to = pathFrom(p.file, path);
    p.parent = to === null ? null : poms.get(to) ?? poms.get(`${to.replace(/^\.\/?$|\/$/, '')}/pom.xml`.replace(/^\//, '')) ?? null;
    if (p.parent === p) p.parent = null;
  }
  const line = (p: Pom): Pom[] => { const l: Pom[] = []; for (let q: Pom | null = p; q && !l.includes(q); q = q.parent) l.push(q); return l; };
  const group = (p: Pom): string => value(p.tag, 'groupId') || value(p.tag, 'parent', 'groupId');
  const mine = new Set([...poms.values()].map((p) => `${group(p)}:${value(p.tag, 'artifactId')}`));
  // Родитель снаружи — тоже своя компания, если это не известный открытый проект.
  const own = new Set([...poms.values()].flatMap((p) => [group(p), ...[value(p.tag, 'parent', 'groupId')].filter((g) => !PUBLIC.test(topOf(g)))]));
  const closedRepo = [...poms.values()].some((p) => [...kids(kid(p.tag, 'repositories'), 'repository'), ...kids(kid(p.tag, 'profiles'), 'profile').flatMap((q) => kids(kid(q, 'repositories'), 'repository'))].some((r) => { const u = value(r, 'url'); return foreign(u) || u.startsWith('${'); }));
  for (const p of poms.values()) {
    const up = line(p);
    const fill = (s: string): string => {
      let v = s;
      // Свойства ссылаются друг на друга: без предела десяток строк разворачивается в гигабайты.
      for (let i = 0; i < 5 && v.length <= LONG && v.includes('${'); i += 1) v = v.replace(/\$\{([^}]+)\}/g, (all, n: string) => (/^(project|pom)\.version$/.test(n) ? value(p.tag, 'version') || value(p.tag, 'parent', 'version') : /^(project|pom)\.groupId$/.test(n) ? group(p) : up.map((q) => value(q.tag, 'properties', n)).find((q) => q !== '' && q.length <= LONG) ?? all));
      return v.length <= LONG ? v : '';
    };
    const nameOf = (d: Tag): string => `${fill(value(d, 'groupId'))}:${fill(value(d, 'artifactId'))}`;
    const managed = new Map<string, Tag>();
    for (const m of up.flatMap((q) => kids(kid(q.tag, 'dependencyManagement', 'dependencies'), 'dependency'))) if (!managed.has(nameOf(m))) managed.set(nameOf(m), m);
    let closed = 0;
    let any = false;
    let loose = false;
    const lost: string[] = [];
    for (const d of up.flatMap((q) => kids(kid(q.tag, 'dependencies'), 'dependency'))) {
      const name = nameOf(d);
      const same = managed.get(name);
      if (/^(test|provided|system)$/.test(value(d, 'scope') || value(same, 'scope')) || mine.has(name)) continue;
      any = true;
      if (closedRepo || inside(name.split(':')[0]!, own)) { closed += 1; continue; }
      const version = fill(value(d, 'version') || value(same, 'version'));
      if (/SNAPSHOT|^[[(]|,|^(LATEST|RELEASE)$/.test(version)) loose = true;
      if (!/^\d/.test(version)) { lost.push(name); continue; }
      out.packs.push({ ecosystem: 'Maven', name, version, ships: value(d, 'optional') === 'true' ? null : true, from: p.file });
    }
    if (!any) continue;
    (loose ? out.unlocked : out.locks).push(p.file);
    if (lost.length > 0) out.gaps.push(listed(p.file, 'версия задана не здесь', lost));
    out.gaps.push(...closedGap(p.file, closed), { from: p.file, why: 'вложенных библиотек в файле нет' });
  }
}

export async function jvm(x: Files): Promise<Found> {
  const out = nothing();
  await gradle(x, out);
  await maven(x, out);
  return out;
}
