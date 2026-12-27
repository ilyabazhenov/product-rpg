import { readFile, stat } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import type { Lang } from '../lang/index.ts';

/** Свой адрес окна вместо `file://`: у страницы своё происхождение, а файлы диска ей не видны. */
export const SCHEME = 'app';
export const HOST = 'productrpg';
export const INDEX = `${SCHEME}://${HOST}/index.html`;
/** Язык окна — в его адресе: страница выбирает словарь раньше, чем спросит о состоянии. */
export const indexIn = (l: Lang): string => `${INDEX}?lang=${l}`;

export const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:", "connect-src 'none'", "object-src 'none'",
  "base-uri 'none'", "frame-src 'none'", "frame-ancestors 'none'", "form-action 'none'", "worker-src 'none'", "manifest-src 'none'",
].join('; ');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};

/** Файл окна по адресу; null — адрес не наш или ведёт наружу. */
export function resolvePath(root: string, url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== `${SCHEME}:` || u.host !== HOST || u.username || u.password) return null;
  const parts: string[] = [];
  for (const raw of u.pathname === '/' ? ['index.html'] : u.pathname.split('/').slice(1)) {
    let s: string;
    try { s = decodeURIComponent(raw); } catch { return null; }
    if (!s || s === '.' || s === '..' || /[/\\\0]/.test(s)) return null;
    parts.push(s);
  }
  const path = join(root, ...parts);
  return path.startsWith(root + sep) && TYPES[extname(path)] ? path : null;
}

export async function serve(root: string, req: Request): Promise<Response> {
  const path = req.method === 'GET' ? resolvePath(root, req.url) : null;
  if (!path) return new Response(null, { status: 404 });
  try {
    if (!(await stat(path)).isFile()) return new Response(null, { status: 404 });
    return new Response(await readFile(path), { headers: { 'Content-Type': TYPES[extname(path)]!, 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' } });
  } catch { return new Response(null, { status: 404 }); }
}

export function isOwnPage(url: string): boolean {
  try { const u = new URL(url); return u.protocol === `${SCHEME}:` && u.host === HOST && u.pathname === '/index.html'; } catch { return false; }
}
