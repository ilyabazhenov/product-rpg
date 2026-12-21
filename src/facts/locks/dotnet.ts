import { json } from './toml.ts';
import { baseOf, closedGap, dirOf, hostIn, isObj, named, NO_LOCK, nothing, str, UNREAD, type Files, type Found } from './types.ts';
import { every, value, xml } from './xml.ts';

const OPEN = ['api.nuget.org', 'www.nuget.org', 'nuget.org'];

export async function dotnet(x: Files): Promise<Found> {
  const out = nothing();
  const projects = x.list.filter((f) => /\.(cs|fs|vb)proj$/i.test(f));
  const configs = x.list.filter((f) => baseOf(f).toLowerCase() === 'nuget.config');
  let closedRepo = false;
  for (const f of configs) {
    const t = xml(await x.text(f));
    if (!t || every(t, 'packageSources').some((s) => s.kids.some((k) => k.name === 'add' && /^https?:/i.test(k.attrs.value ?? '') && !hostIn(k.attrs.value!, OPEN)))) closedRepo = true;
  }
  /** Папки проверок: пользователю не едут. */
  const tests = new Set<string>();
  /** Нужны только при сборке: анализаторы. */
  const tools = new Map<string, Set<string>>();
  const asks: string[] = [];
  for (const f of projects) {
    const t = xml(await x.text(f));
    if (!t) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    const refs = every(t, 'PackageReference');
    const name = (r: (typeof refs)[number]): string => (r.attrs.Include ?? r.attrs.Update ?? '').toLowerCase();
    if (refs.some((r) => name(r) === 'microsoft.net.test.sdk') || every(t, 'IsTestProject').some((v) => v.text.trim().toLowerCase() === 'true')) { tests.add(dirOf(f)); continue; }
    tools.set(dirOf(f), new Set(refs.filter((r) => /all/i.test(r.attrs.PrivateAssets ?? value(r, 'PrivateAssets'))).map(name)));
    if (refs.length > 0) asks.push(f);
  }
  const locks = named(x, 'packages.lock.json');
  for (const f of locks) {
    if (tests.has(dirOf(f))) continue;
    out.locks.push(f);
    const j = json(await x.text(f));
    if (!j || !isObj(j.dependencies)) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    const closed = new Set<string>();
    const seen = new Set<string>();
    for (const list of Object.values(j.dependencies)) for (const [name, p] of Object.entries(isObj(list) ? list : {})) {
      // Соседний проект того же решения: его имя наружу не отправляем.
      if (!isObj(p) || p.type === 'Project') continue;
      if (closedRepo) { closed.add(name); continue; }
      const key = `${name}@${str(p.resolved)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.packs.push({ ecosystem: 'NuGet', name, version: str(p.resolved), ships: p.type === 'Direct' && !tools.get(dirOf(f))?.has(name.toLowerCase()) ? true : null, from: f });
    }
    out.gaps.push(...closedGap(f, closed.size));
  }
  for (const f of asks) if (!locks.includes(`${dirOf(f)}packages.lock.json`)) { out.unlocked.push(f); out.gaps.push({ from: f, why: NO_LOCK }); }
  for (const f of x.list.filter((n) => baseOf(n).toLowerCase() === 'packages.config')) if (!tests.has(dirOf(f))) { out.locks.push(f); out.gaps.push({ from: f, why: 'этот формат не читаем' }); }
  return out;
}
