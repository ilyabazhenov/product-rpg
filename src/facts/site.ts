import { join } from 'node:path';
import { readText } from '../platform/files.ts';
import type { FactInput } from './types.ts';

const DESCRIPTION = /(^|\/)(README[\w.]*|package\.json|appcast\.xml|index\.html|PRIVACY[\w.]*)$/i;
/** Здесь у каждого своя страница, поэтому один адрес продукта не делает своим весь сервер. */
const SHARED = /^(www\.)?(github\.com|gitlab\.com|bitbucket\.org|npmjs\.com|(docs|sites|play|chrome|chromewebstore)\.google\.com|apps\.apple\.com|t\.me|vk\.com|x\.com|twitter\.com|medium\.com|discord\.(gg|com))$/;
/** Подпись ссылки, за которой стоит сам продукт. «Download Xcode» сюда не подходит, политика конфиденциальности тоже: часто она чужая. */
const LABEL = /^[^\p{L}]*((download|скачать|загрузить)( (for|для|the app|latest|приложение|последн).*)?|(official |project )?(web)?site|home ?page|(официальный )?сайт( проекта| продукта)?|support|feedback|contact( us)?|поддержка|обратная связь)[^\p{L}]*$/iu;
const ASSET = /\.(png|jpe?g|gif|svg|webp|ico|css|m?js|woff2?|mp4|webm)$/i;
const LINK = /https:\/\/[^\s"'<>)\]`]+/g;

const parse = (raw: string): URL | null => { try { const u = new URL(raw.replace(/[.,;:*_]+$/, '')); u.hash = ''; return u; } catch { return null; } };
const host = (u: URL): string => u.hostname.replace(/^www\./, '');
const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const all = (t: string, re: RegExp): string[] => [...t.matchAll(re)].map((m) => m[1]!);

/** Адреса, которые проект сам называет своими: главная страница, загрузка, обращения. */
function declared(file: string, t: string): string[] {
  if (/package\.json$/i.test(file)) return [...all(t, /"(?:homepage|bugs)"\s*:\s*(?:\{[^}]*?"url"\s*:\s*)?"(https:[^"]+)"/g), ...all(t, /"repository"\s*:\s*(?:\{[^}]*?"url"\s*:\s*)?"(?:git\+)?(https:[^"]+)"/g)];
  if (/appcast\.xml$/i.test(file)) return [...all(t, /\burl="(https:[^"]+)"/g), ...all(t, /<link>\s*(https:[^\s<]+)/g)];
  const tags = [...t.matchAll(/<(?:link|meta)\b[^>]*>/gi)].map((m) => m[0]).filter((x) => /\brel=["']?(canonical|alternate)\b|\bproperty=["']?og:url\b/i.test(x));
  const named = [...t.matchAll(/(?<!!)\[([^[\]]*)\]\((https:[^\s)]+)/g)].map((m) => ({ text: m[1]!, url: m[2]! }));
  const html = [...t.matchAll(/<a\b[^>]*?\bhref=["'](https:[^"']+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)].map((m) => ({ text: m[2]!.replace(/<[^>]*>/g, ' '), url: m[1]! }));
  return [...tags.flatMap((x) => all(x, /\b(?:href|content)=["'](https:[^"']+)/gi)), ...[...named, ...html].filter((l) => LABEL.test(l.text)).map((l) => l.url)];
}

/**
 * Адреса самого продукта из его описания: сайт, загрузка, обращения. Примеры из кода, лицензии,
 * счётчики и чужие программы ничего о продукте не говорят, и открывать их незачем.
 */
export async function productUrls(x: FactInput, repos: readonly string[]): Promise<Map<string, string>> {
  const files = x.files.filter((p) => DESCRIPTION.test(p) && p.split('/').length <= 4).slice(0, 12);
  const texts = await Promise.all(files.map(async (f) => {
    const t = ((await readText(join(x.dir, f))) ?? '').replace(/<!--[\s\S]*?-->/g, ' ');
    return { f, t: /\.(json|xml|html)$/i.test(f) ? t : t.replace(/(```|~~~)[\s\S]*?\1|`[^`\n]*`/g, ' ') };
  }));
  const owners = new Set(repos.map((r) => r.split('/')[0]!.toLowerCase()));
  const names = new Set(repos.map((r) => plain(r.split('/')[1] ?? '')).filter((n) => n.length > 3));
  const hosts = new Set<string>();
  const exact = new Set<string>();
  for (const { f, t } of texts) for (const raw of declared(f, t)) {
    const u = parse(raw);
    if (!u) continue;
    exact.add(u.href);
    if (host(u) === 'github.com') { const owner = u.pathname.split('/')[1]; if (owner) owners.add(owner.toLowerCase()); } else if (!SHARED.test(u.hostname)) hosts.add(host(u));
  }
  const own = (u: URL): boolean => exact.has(u.href) || hosts.has(host(u))
    || (host(u) === 'github.com' && owners.has(u.pathname.split('/')[1]!.toLowerCase()))
    || (u.hostname.endsWith('.github.io') && owners.has(u.hostname.split('.')[0]!))
    || (!SHARED.test(u.hostname) && u.hostname.split('.').slice(0, -1).some((l) => names.has(plain(l))));
  const out = new Map<string, string>();
  for (const { f, t } of texts) for (const [raw] of t.matchAll(LINK)) {
    const u = parse(raw);
    if (u && !ASSET.test(u.pathname) && own(u) && !out.has(u.href)) out.set(u.href, f);
  }
  return out;
}
