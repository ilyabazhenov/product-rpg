import { above, baseOf, dirOf, gap, nothing, UNREAD, type Files, type Found, type Say } from './types.ts';

/** Менеджеры, о которых osv.dev не знает или отвечает пусто: файл узнаём, но сверить не можем. */
const KNOWN: { lock: RegExp | null; list: RegExp; locks: string[]; why: Say }[] = [
  { lock: /^Podfile\.lock$/, list: /^Podfile$/, locks: ['Podfile.lock'], why: (w) => w.locks.pods },
  { lock: /^conan\.lock$/, list: /^conanfile\.(txt|py)$/, locks: ['conan.lock'], why: (w) => w.locks.conan },
  { lock: null, list: /^vcpkg\.json$/, locks: [], why: (w) => w.locks.vcpkg },
  { lock: /^deno\.lock$/, list: /^$/, locks: [], why: (w) => w.locks.format },
  { lock: null, list: /^build\.sbt$/, locks: [], why: (w) => w.locks.format },
  { lock: /^(pdm\.lock|pylock(\.[\w-]+)?\.toml)$/, list: /^environment\.ya?ml$/, locks: [], why: (w) => w.locks.format },
];

export async function others(x: Files): Promise<Found> {
  const out = nothing();
  for (const f of x.list) for (const k of KNOWN) {
    const n = baseOf(f);
    const locked = k.lock?.test(n) === true;
    if (!locked && !k.list.test(n)) continue;
    if (locked) out.locks.push(f);
    else if (k.locks.length > 0 && above(x, dirOf(f), k.locks) !== undefined) continue;
    else out.unsure.push(f);
    out.gaps.push(gap(f, k.why));
  }
  for (const f of x.list.filter((n) => baseOf(n) === 'Cartfile.resolved')) {
    out.locks.push(f);
    const t = await x.text(f);
    if (t === null) { out.gaps.push(gap(f, UNREAD)); continue; }
    for (const l of t.split('\n').filter((s) => s.trim() !== '')) {
      const m = /^github "([\w.-]+\/[\w.-]+)" "v?(\d[^"]*)"/.exec(l);
      if (m) out.packs.push({ ecosystem: 'SwiftURL', name: `github.com/${m[1]!}`, version: m[2]!, ships: true, from: f }); else out.gaps.push(gap(f, (w) => w.locks.noVersion));
    }
  }
  return out;
}
