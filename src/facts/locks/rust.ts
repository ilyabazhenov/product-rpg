import { toml } from './toml.ts';
import { above, closedGap, dirOf, isObj, named, NO_LOCK, nothing, objects, str, UNREAD, type Files, type Found } from './types.ts';

const OPEN = /^(registry\+https:\/\/github\.com\/rust-lang\/crates\.io-index|sparse\+https:\/\/index\.crates\.io\/)/;
/** «^1.2», «0.7», «=1.0.3» → часть, в которой версии совместимы. */
const line = (v: string): string => { const [a = '', b = '', c = ''] = (/\d+(\.\d+)*/.exec(v)?.[0] ?? '').split('.'); return a !== '0' ? a : b !== '0' ? `0.${b}` : `0.0.${c}`; };

export async function rust(x: Files): Promise<Found> {
  const out = nothing();
  const files = new Map<string, Record<string, unknown> | null>();
  for (const f of named(x, 'Cargo.toml')) files.set(f, toml(await x.text(f)));
  const shared = new Map<string, unknown>();
  for (const j of files.values()) if (isObj(j?.workspace) && isObj(j.workspace.dependencies)) for (const [n, d] of Object.entries(j.workspace.dependencies)) shared.set(n, d);

  /** Прямые из `[dependencies]`: настоящее имя → объявленные версии. Необязательные и для других систем сюда не входят. */
  const direct = new Map<string, Set<string>>();
  const some = new Set<string>();
  for (const [f, j] of files) {
    if (!j) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    for (const [n, d] of Object.entries(isObj(j.dependencies) ? j.dependencies : {})) {
      const from = isObj(d) && d.workspace === true ? shared.get(n) : d;
      const all = { ...(isObj(from) ? from : { version: from }), ...(isObj(d) && d.optional === true ? { optional: true } : {}) } as Record<string, unknown>;
      if (all.path !== undefined && all.version === undefined) continue;
      some.add(f);
      if (all.optional === true) continue;
      const real = str(all.package) || n;
      direct.set(real, (direct.get(real) ?? new Set()).add(line(str(all.version))));
    }
    if (isObj(j.target) || isObj(j['build-dependencies'])) some.add(f);
  }
  for (const f of named(x, 'Cargo.lock')) {
    out.locks.push(f);
    const j = toml(await x.text(f));
    if (!j || !Array.isArray(j.package)) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    let closed = 0;
    const list = objects(j.package);
    const count = new Map<string, number>();
    for (const p of list) count.set(str(p.name), (count.get(str(p.name)) ?? 0) + 1);
    for (const p of list) {
      // Без источника — пакет из этого же проекта.
      if (p.source === undefined) continue;
      if (!OPEN.test(str(p.source))) { closed += 1; continue; }
      const asked = direct.get(str(p.name));
      const ships = asked !== undefined && (count.get(str(p.name)) === 1 || asked.has(line(str(p.version)))) ? true : null;
      out.packs.push({ ecosystem: 'crates.io', name: str(p.name), version: str(p.version), ships, from: f });
    }
    out.gaps.push(...closedGap(f, closed));
  }
  for (const f of some) if (above(x, dirOf(f), ['Cargo.lock']) === undefined) { out.unlocked.push(f); out.gaps.push({ from: f, why: NO_LOCK }); }
  return out;
}
