import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { trusted } from './trust.ts';
import { words } from './words/index.ts';

/** Сколько ждём чужой сервер. */
const WAIT = 20_000;

export class NetError extends Error {}

export async function getJson(url: string, init: { body?: unknown; signal?: AbortSignal } = {}): Promise<unknown> {
  let r: Response;
  try {
    await trusted(init.signal);
    r = await fetch(url, {
      signal: AbortSignal.any([AbortSignal.timeout(WAIT), ...(init.signal ? [init.signal] : [])]),
      ...(init.body === undefined ? {} : { method: 'POST', body: JSON.stringify(init.body), headers: { 'Content-Type': 'application/json' } }),
    });
  } catch { throw new NetError(words().net.offline); }
  if (r.status === 404) return null;
  if (!r.ok) throw new NetError(words().net.status(r.status));
  try { return await r.json() as unknown; } catch { throw new NetError(words().net.odd); }
}

export const PRIVATE = /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|f[cd]|fe80|::ffff:)/i;

/** Чужой адрес открываем, только если он ведёт в открытую сеть. */
async function reach(url: URL): Promise<boolean> {
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  try {
    const all = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
    return all.length > 0 && all.every((a) => !PRIVATE.test(a.address));
  } catch { return false; }
}

/** Открывается ли адрес. Не пустили или не ответили — нет. */
export async function urlAnswers(raw: string, signal?: AbortSignal): Promise<boolean> {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  // До проверки адреса, а не после: пока ждём, имя могло бы увести в свою сеть.
  try { await trusted(signal); } catch { return false; }
  for (let hop = 0; hop < 5; hop += 1) {
    if (signal?.aborted || !(await reach(url))) return false;
    try {
      const r = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(WAIT), ...(signal ? [signal] : [])]), headers: { Range: 'bytes=0-0' } });
      await r.body?.cancel().catch(() => undefined);
      const to = r.headers.get('location');
      if (r.status >= 300 && r.status < 400 && to) { url = new URL(to, url); continue; }
      return r.ok || r.status === 416;
    } catch { return false; }
  }
  return false;
}
