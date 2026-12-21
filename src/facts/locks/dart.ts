import { above, closedGap, dirOf, hostIn, named, NO_LOCK, nothing, UNREAD, type Files, type Found, type Pack } from './types.ts';

const OPEN = ['pub.dev', 'pub.dartlang.org', 'pub.flutter-io.cn'];
const field = (t: string, n: string): string => new RegExp(`^ +${n}: "?([^"\\n]*)"?$`, 'm').exec(t)?.[1]?.trim() ?? '';

export async function dart(x: Files): Promise<Found> {
  const out = nothing();
  for (const f of named(x, 'pubspec.lock')) {
    out.locks.push(f);
    const t = (await x.text(f))?.replace(/\r/g, '');
    const body = t === undefined ? null : /^packages:(?: \{\})?\n([\s\S]*?)(?=^\S|$(?![\s\S]))/m.exec(`${t}\n`)?.[1];
    if (body === undefined || body === null) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    let closed = 0;
    if (body.trim() !== '' && !/^ {2}"?\w+"?:/m.test(body)) out.gaps.push({ from: f, why: UNREAD });
    for (const p of body.split(/^(?= {2}\S)/m)) {
      const name = /^ {2}"?([\w]+)"?:/.exec(p)?.[1];
      if (!name) continue;
      const kind = field(p, 'dependency');
      const from = field(p, 'source');
      if (kind === 'direct dev' || from === 'sdk' || from === 'path') continue;
      if (from !== 'hosted' || !hostIn(field(p, 'url'), OPEN)) { closed += 1; continue; }
      const ships: Pack['ships'] = kind === 'direct main' || kind === 'direct overridden' ? true : null;
      out.packs.push({ ecosystem: 'Pub', name, version: field(p, 'version'), ships, from: f });
    }
    out.gaps.push(...closedGap(f, closed));
  }
  for (const f of named(x, 'pubspec.yaml')) {
    if (above(x, dirOf(f), ['pubspec.lock']) !== undefined) continue;
    const t = await x.text(f);
    if (t === null || /^dependencies:[^\S\n]*\n(?:(?:[ #].*)?\n)*? {2}(?!flutter:|#)\w+:/m.test(t)) { out.unlocked.push(f); out.gaps.push({ from: f, why: NO_LOCK }); }
  }
  return out;
}
