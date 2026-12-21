import { above, closedGap, dirOf, named, NO_LOCK, nothing, reach, UNREAD, type Files, type Found, type Pack } from './types.ts';

/** Зависимости из `mix.exs`: true — едет, false — только для разработки. */
export function mixDeps(text: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const m of text.replace(/(^|\s)#.*$/gm, '').matchAll(/\{\s*:(\w+)\s*,([^{}]{0,2000})\}/g)) {
    // Зависимость — это версия строкой или место: иначе это другая пара в файле.
    if (!/^\s*(?:"|~|\[?\s*(?:git|github|path|hex|only|in_umbrella|override):)/.test(m[2]!)) continue;
    const only = /\bonly:\s*(\[[^\][]*\]|:\w+)/.exec(m[2]!)?.[1];
    out.set(m[1]!, only === undefined || /:prod\b/.test(only));
  }
  return out;
}

export async function elixir(x: Files): Promise<Found> {
  const out = nothing();
  for (const f of named(x, 'mix.lock')) {
    out.locks.push(f);
    const text = await x.text(f);
    if (text === null) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    interface Row { name: string; version: string; open: boolean; needs: string[]; may: string[] }
    const rows = new Map<string, Row>();
    let bad = 0;
    for (const l of text.split('\n')) {
      const key = /^\s*"([\w-]+)":\s*\{:(\w+),/.exec(l);
      if (!key) continue;
      const m = /\{:hex, :"?([\w-]+)"?, "([^"]+)"/.exec(l);
      if (key[2] !== 'hex' || !m) { rows.set(key[1]!, { name: key[1]!, version: '', open: false, needs: [], may: [] }); if (key[2] === 'hex') bad += 1; continue; }
      const deps = [...l.slice(m.index + m[0].length).matchAll(/\{:(\w+), "[^"]*", \[([^\]{}]*)\]\}/g)];
      // Последняя строка перед суммой — реестр; у закрытого он с именем организации.
      const repo = /\], "([^"]+)"(?:, "[^"]*")?\},?\s*$/.exec(l)?.[1];
      rows.set(key[1]!, { name: m[1]!, version: m[2]!, open: repo === 'hexpm', needs: deps.filter((d) => !/optional: true/.test(d[2]!)).map((d) => d[1]!), may: deps.filter((d) => /optional: true/.test(d[2]!)).map((d) => d[1]!) });
    }
    if (bad > 0 || (rows.size === 0 && /"/.test(text))) out.gaps.push({ from: f, why: UNREAD });
    // У зонтичного проекта блокировка одна, а зависимости записаны и в `apps/*/mix.exs`.
    const roots = new Map<string, boolean>();
    let whole = true;
    /** Названы в файле, но как, мы не поняли: версия из переменной и подобное. */
    const maybe = new Set<string>();
    for (const e of named(x, 'mix.exs').filter((n) => above(x, dirOf(n), ['mix.lock']) === f)) {
      const listed = await x.text(e);
      if (listed === null) { whole = false; continue; }
      for (const [n, v] of mixDeps(listed)) roots.set(n, v || (roots.get(n) ?? false));
      const clear = mixDeps(listed);
      for (const m of listed.matchAll(/\{\s*:(\w+)\s*,/g)) if (!clear.has(m[1]!)) maybe.add(m[1]!);
    }
    const from = (ships: boolean): string[] => [...roots].filter(([, v]) => v === ships).map(([n]) => n);
    const main = reach(from(true), (n) => rows.get(n)?.needs ?? []);
    const wide = reach([...from(true), ...maybe], (n) => [...(rows.get(n)?.needs ?? []), ...(rows.get(n)?.may ?? [])]);
    const dev = reach(from(false), (n) => rows.get(n)?.needs ?? []);
    let closed = 0;
    for (const [key, r] of rows) {
      const ships: Pack['ships'] = main.has(key) ? true : wide.has(key) || !dev.has(key) || !whole ? null : false;
      if (ships === false) continue;
      if (!r.open) { closed += 1; continue; }
      out.packs.push({ ecosystem: 'Hex', name: r.name, version: r.version, ships, from: f });
    }
    out.gaps.push(...closedGap(f, closed));
  }
  for (const f of named(x, 'mix.exs')) {
    if (above(x, dirOf(f), ['mix.lock']) !== undefined) continue;
    const t = await x.text(f);
    if (t === null || mixDeps(t).size > 0) { out.unlocked.push(f); out.gaps.push({ from: f, why: NO_LOCK }); }
  }
  return out;
}
