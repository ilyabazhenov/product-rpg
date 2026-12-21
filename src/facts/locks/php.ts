import { json } from './toml.ts';
import { closedGap, dirOf, hostIn, isObj, named, NO_LOCK, nothing, objects, str, UNREAD, type Files, type Found } from './types.ts';

export async function php(x: Files): Promise<Found> {
  const out = nothing();
  for (const f of named(x, 'composer.lock')) {
    out.locks.push(f);
    const j = json(await x.text(f));
    if (!j || !Array.isArray(j.packages)) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    let closed = 0;
    for (const p of objects(j.packages)) {
      if (isObj(p.dist) && p.dist.type === 'path') continue;
      // Packagist просит сообщать об установках: у закрытых реестров этого адреса нет.
      if (!hostIn(str(p['notification-url']), ['packagist.org', 'repo.packagist.org'])) { closed += 1; continue; }
      out.packs.push({ ecosystem: 'Packagist', name: str(p.name), version: str(p.version).replace(/^v/, ''), ships: true, from: f });
    }
    out.gaps.push(...closedGap(f, closed));
  }
  for (const f of named(x, 'composer.json')) {
    if (x.list.includes(`${dirOf(f)}composer.lock`)) continue;
    const j = json(await x.text(f));
    if (!j || Object.keys(isObj(j.require) ? j.require : {}).some((n) => n.includes('/'))) { out.unlocked.push(f); out.gaps.push({ from: f, why: j ? NO_LOCK : UNREAD }); }
  }
  return out;
}
