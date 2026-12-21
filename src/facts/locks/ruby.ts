import { above, baseOf, closedGap, dirOf, hostIn, named, NO_LOCK, nothing, UNREAD, type Files, type Found } from './types.ts';

const OPEN = ['rubygems.org', 'www.rubygems.org', 'index.rubygems.org'];
const LOCKS = ['Gemfile.lock', 'gems.locked'];
/** Средства сборки: пользователю не едут, в какой бы группе ни стояли. */
const TOOLS = /^(cocoapods(-.+)?|fastlane(-.+)?|xcodeproj|xcpretty|jazzy|slather|danger(-.+)?|rubocop(-.+)?|bundler|rake)$/;
const NOT_SHIPPED = /^(development|test|dev|ci|lint|doc|docs)$/;

/** Библиотеки из `Gemfile`: true — едет, false — только для разработки. */
export function gemfile(text: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const stack: boolean[] = [];
  const dev = (s: string): boolean => { const g = [...s.matchAll(/:(\w+)|["'](\w+)["']/g)].map((m) => m[1] ?? m[2]!); return g.length > 0 && g.every((n) => NOT_SHIPPED.test(n)); };
  // Строка, которая кончается запятой, продолжается на следующей.
  for (const raw of text.replace(/,[^\S\n]*(?:#.*)?\n\s*/g, ', ').split('\n')) {
    const l = raw.replace(/(^|\s)#.*$/, '').trim();
    if (l.length > 2000) continue;
    if (/^end\b/.test(l)) { stack.pop(); continue; }
    const gem = /^gem[\s(]+["']([^"']+)["'](.*)$/.exec(l);
    if (gem) {
      const own = /(?:\bgroups?:|:groups?\s*=>)\s*(\[[^\][]*\]|:\w+|["']\w+["'])/.exec(gem[2]!)?.[1];
      const ships = !TOOLS.test(gem[1]!) && !stack.includes(true) && !(own !== undefined && dev(own));
      out.set(gem[1]!, ships || (out.get(gem[1]!) ?? false));
    }
    if (/\bdo(\s*\|[^|]*\|)?$/.test(l)) { const g = /^group[\s(]+(.*?)\)?\s*do\b/.exec(l); stack.push(g !== null && dev(g[1]!)); } else if (/^(if|unless|case|begin)\b/.test(l)) stack.push(false);
  }
  return out;
}

/** Версия без приписки о системе: `1.15.4-x86_64-linux`. */
const bare = (v: string): string => v.replace(/-(x86|x64|arm|aarch|java|universal|mingw|mswin|ruby).*$/, '');

/** Своего кода на Ruby нет — библиотеки нужны только для сборки, как у приложений для iOS. */
const hasCode = (x: Files, dir: string): boolean => x.list.some((n) => n.startsWith(dir) && /\.(rb|ru|rake|erb|haml|slim)$/.test(n) && !/(^|\/)(fastlane\/|gems\.rb$)/.test(n));

export async function ruby(x: Files): Promise<Found> {
  const out = nothing();
  for (const f of named(x, ...LOCKS)) {
    out.locks.push(f);
    const text = await x.text(f);
    if (text === null) { out.gaps.push({ from: f, why: UNREAD }); continue; }
    const listed = await x.text(dirOf(f) + (baseOf(f) === 'gems.locked' ? 'gems.rb' : 'Gemfile'));
    const groups = listed === null ? null : gemfile(listed);
    const runs = hasCode(x, dirOf(f));
    if (!/^(GEM|GIT|PATH)\s*$/m.test(text) && text.trim() !== '') out.gaps.push({ from: f, why: UNREAD });
    let part = '';
    let open: boolean | null = null;
    let closed = 0;
    const seen = new Set<string>();
    for (const l of text.split(/\r?\n/)) {
      if (/^\S/.test(l)) { part = l.trim(); open = null; continue; }
      const remote = /^ {2}remote: (\S+)/.exec(l);
      // Источников в одном блоке бывает несколько, и чей пакет, не видно: открыты должны быть все.
      if (remote) { open = open !== false && hostIn(remote[1]!, OPEN); continue; }
      const gem = /^ {4}(\S+) \(([^)]+)\)$/.exec(l);
      if (!gem || part === 'PATH' || (part !== 'GEM' && part !== 'GIT')) continue;
      const ships = runs ? groups?.get(gem[1]!) ?? null : false;
      if (ships === false) continue;
      if (part === 'GIT' || open !== true) { closed += 1; continue; }
      const key = `${gem[1]!}@${bare(gem[2]!)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.packs.push({ ecosystem: 'RubyGems', name: gem[1]!, version: bare(gem[2]!), ships, from: f });
    }
    out.gaps.push(...closedGap(f, closed));
  }
  for (const f of x.list.filter((n) => /(^|\/)(Gemfile|gems\.rb|[\w.-]+\.gemspec)$/.test(n))) {
    if (above(x, dirOf(f), LOCKS) !== undefined || (!f.endsWith('.gemspec') && !hasCode(x, dirOf(f)))) continue;
    const t = await x.text(f);
    if (t === null || /^\s*(gem[\s(]+["']|\w+\.add_(runtime_)?dependency)/m.test(t)) { out.unlocked.push(f); out.gaps.push({ from: f, why: NO_LOCK }); }
  }
  return out;
}
