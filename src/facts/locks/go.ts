import { images, isDockerfile } from './docker.ts';
import { closedGap, dirOf, named, nothing, UNREAD, type Files, type Found, type Pack } from './types.ts';

/** Узлы, где модули открыты всем. У файла Go источника нет, поэтому незнакомый узел считаем закрытым. */
const OPEN = new Set([
  'github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org', 'git.sr.ht', 'golang.org', 'google.golang.org', 'cloud.google.com', 'gopkg.in', 'go.uber.org', 'k8s.io', 'sigs.k8s.io', 'gorm.io', 'go.opentelemetry.io', 'go.opencensus.io',
  'go.etcd.io', 'go.mongodb.org', 'go.starlark.net', 'go.yaml.in', 'go.mozilla.org', 'go.temporal.io', 'go.step.sm', 'go.dedis.ch', 'go4.org', 'modernc.org', 'gonum.org', 'honnef.co', 'filippo.io', 'dario.cat', 'cel.dev', 'connectrpc.com', 'entgo.io', 'ariga.io',
  'mvdan.cc', 'rsc.io', 'gotest.tools', 'oras.land', 'helm.sh', 'istio.io', 'knative.dev', 'lukechampine.com', 'nhooyr.io', 'pgregory.net', 'howett.net', 'tailscale.com', 'fyne.io', 'gioui.org', 'gocloud.dev', 'software.sslmate.com', 'inet.af', 'zombiezen.com',
  'charm.land', 'maunium.net', 'layeh.com', 'moul.io', 'emperror.dev', 'contrib.go.opencensus.io', 'code.gitea.io', 'gitea.com', 'gitea.dev', 'gomodules.xyz', 'tags.cncf.io', 'cyphar.com', 'aead.dev', 'golang.zx2c4.com', 'golang.design', 'xorm.io', 'goftp.io', 'gvisor.dev', '9fans.net', 'al.essio.dev', 'go.bug.st', 'go.senan.xyz', 'cuelabs.dev', 'cuelang.org', 'buf.build', 'storj.io', 'bazil.org', 'sourcegraph.com', 'git.apache.org',
]);
const SHARED = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org', 'git.sr.ht', 'gitea.com']);
/** Чей модуль: узел и владелец. */
const ownerOf = (m: string): string => { const [h = '', o = ''] = m.toLowerCase().split('/'); return SHARED.has(h) ? `${h}/${o}` : h; };
const under = (path: string, mod: string): boolean => path === mod || path.startsWith(`${mod}/`);

interface Mod { module: string; go: string; toolchain: string; need: { name: string; version: string; indirect: boolean; /** Каким именем модуль зовут в коде: при замене остаётся прежнее. */ path: string }[] }

export function goMod(text: string): Mod {
  const out: Mod = { module: '', go: '', toolchain: '', need: [] };
  const swap = new Map<string, { name: string; version: string } | null>();
  let block = '';
  for (const raw of text.split('\n')) {
    const [code = '', ...note] = raw.split('//');
    const w = code.trim().split(/\s+/).map((s) => s.replace(/^["`]|["`]$/g, ''));
    if (w[0] === ')') { block = ''; continue; }
    if (w[1] === '(') { block = w[0]!; continue; }
    const [verb, ...rest] = block ? [block, ...w] : w;
    if (!rest[0]) continue;
    if (verb === 'module') out.module = rest[0];
    else if (verb === 'go') out.go = rest[0];
    else if (verb === 'toolchain') out.toolchain = rest[0];
    else if (verb === 'require' && rest[1]) out.need.push({ name: rest[0], version: rest[1], indirect: /^\s*indirect\b/.test(note.join('//')), path: rest[0] });
    else if (verb === 'replace') { const at = rest.indexOf('=>'); const [n, v] = rest.slice(at + 1); if (at > 0 && n) swap.set(rest[0], v ? { name: n, version: v } : null); }
  }
  // Замена на папку — это свой код, а на другой модуль — другая библиотека.
  out.need = out.need.flatMap((d) => { const s = swap.get(d.name); return s === null ? [] : [{ ...d, ...s }]; });
  return out;
}

/** Что импортирует файл. Дальше шапки не читаем. */
export function goImports(text: string): string[] {
  const head = text.slice(0, /^(func|type|var|const)\b/m.exec(text)?.index ?? text.length);
  return [...head.matchAll(/^\s*(?:import\s+)?(?:[\w.]+\s+)?"([^"\s]+)"/gm)].map((m) => m[1]!);
}

const bare = (v: string): string => v.replace(/^go/, '').replace(/^v/, '');

const EXACT = /^\d+\.\d+\.\d+$/;
/**
 * Go, которым собирают, если версия закреплена полностью. Образ важнее CI: в нём программа и едет.
 * В CI верим, только если версия везде одна: иначе это набор для проверок.
 */
async function builtWith(x: Files): Promise<{ version: string; from: string }[]> {
  const built: { version: string; from: string }[] = [];
  for (const f of x.list.filter(isDockerfile)) for (const i of images(f, await x.text(f))) if (i.name === 'golang') built.push({ version: (i.tag ?? '').split('-')[0]!, from: f });
  if (built.length > 0) return built.every((v) => EXACT.test(v.version)) ? built : [];
  for (const f of named(x, '.tool-versions')) { const v = /^(?:golang|go)\s+(\S+)/m.exec((await x.text(f)) ?? '')?.[1]; if (v && EXACT.test(v)) return [{ version: v, from: f }]; }
  const ci: { version: string; from: string }[] = [];
  for (const f of x.list.filter((n) => /^\.github\/workflows\/.*\.ya?ml$/.test(n))) for (const m of ((await x.text(f)) ?? '').matchAll(/\bgo-version:\s*(.+)/g)) ci.push({ version: m[1]!.replace(/\s#.*$/, '').replace(/^[\s['"]+|[\s\]'"]+$/g, ''), from: f });
  return new Set(ci.map((v) => v.version)).size === 1 && EXACT.test(ci[0]!.version) ? [ci[0]!] : [];
}

export async function go(x: Files): Promise<Found> {
  const out = nothing();
  const mods = named(x, 'go.mod');
  if (mods.length === 0) return out;
  const main = new Set(x.list);
  const code = (x.every ?? x.list).filter((f) => f.endsWith('.go') && !/(^|\/)(vendor|third_party|testdata|node_modules)\//.test(f));
  /** Что зовёт код, код служебных папок и проверки. Папка `internal/tools` бывает и частью программы. */
  const used = new Map<string, { code: Set<string>; aside: Set<string>; test: Set<string> }>();
  const owner = (f: string): string => mods.map(dirOf).filter((d) => f.startsWith(d)).sort((a, b) => b.length - a.length)[0] ?? '';
  for (const f of code) {
    const t = (await x.text(f)) ?? '';
    // Файл только для инструментов: в сборку он не входит.
    if (/^\/\/(go:build|\s*\+build)\s+(tools|ignore)\b/m.test(t.slice(0, 2000))) continue;
    const at = owner(f);
    const u = used.get(at) ?? { code: new Set(), aside: new Set(), test: new Set() };
    used.set(at, u);
    for (const i of goImports(t)) (f.endsWith('_test.go') ? u.test : main.has(f) ? u.code : u.aside).add(i);
  }
  const pinned = await builtWith(x);
  for (const p of pinned) out.packs.push({ ecosystem: 'Go', name: 'stdlib', version: p.version, ships: true, from: p.from });
  for (const f of mods) {
    const text = await x.text(f);
    if (text === null || !/^\s*module\s/m.test(text)) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    const m = goMod(text);
    out.locks.push(f);
    if (pinned.length === 0) {
      const v = bare(m.toolchain || m.go);
      if (/^\d+\.\d+(\.\d+)?$/.test(v)) out.packs.push({ ecosystem: 'Go', name: 'stdlib', version: v, ships: null, from: f, note: 'версия Go в go.mod — нижняя граница, чем собирают, не видно' });
      else out.gaps.push({ from: f, why: 'версия Go не названа' });
    }
    const [big = 0, small = 0] = m.go.split('.').map(Number);
    if (m.need.length > 0 && (big < 1 || (big === 1 && small < 17))) out.gaps.push({ from: f, why: 'до Go 1.17 вложенных библиотек в файле нет' });
    const u = used.get(dirOf(f));
    const names = m.need.map((d) => d.path).sort((a, b) => b.length - a.length);
    const hit = (s: Set<string> | undefined): Set<string> => new Set([...(s ?? [])].flatMap((i) => names.find((n) => under(i, n)) ?? []));
    const [inCode, inAside, inTest] = [hit(u?.code), hit(u?.aside), hit(u?.test)];
    let closed = 0;
    for (const d of m.need) {
      const ships: Pack['ships'] = d.indirect ? null : inCode.has(d.path) ? true : inTest.has(d.path) && !inAside.has(d.path) ? false : null;
      if (ships === false) continue;
      if (!OPEN.has(d.name.split('/')[0]!.toLowerCase()) || ownerOf(d.name) === ownerOf(m.module)) { closed += 1; continue; }
      out.packs.push({ ecosystem: 'Go', name: d.name, version: bare(d.version), ships, from: f });
    }
    out.gaps.push(...closedGap(f, closed));
  }
  return out;
}
