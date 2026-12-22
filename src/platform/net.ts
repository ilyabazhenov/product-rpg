import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Сколько ждём чужой сервер. */
const WAIT = 20_000;

export class NetError extends Error {}

export async function getJson(url: string, init: { body?: unknown; signal?: AbortSignal } = {}): Promise<unknown> {
  const signals = [AbortSignal.timeout(WAIT), ...(init.signal ? [init.signal] : [])];
  let r: Response;
  try {
    r = await fetch(url, {
      signal: AbortSignal.any(signals),
      ...(init.body === undefined ? {} : { method: 'POST', body: JSON.stringify(init.body), headers: { 'Content-Type': 'application/json' } }),
    });
  } catch { throw new NetError('Нет связи'); }
  if (r.status === 404) return null;
  if (!r.ok) throw new NetError(`Сервер ответил ${r.status}`);
  try { return await r.json() as unknown; } catch { throw new NetError('Сервер прислал не то'); }
}

export const PRIVATE = /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|f[cd]|fe80|::ffff:)/i;

/** `gone` — страницы нет. `nohost` — имени сайта нет; без интернета так отвечают на любое имя. `unsure` — не открыли сами, сайт не пустил программу или не ответил: о самой странице это ничего не говорит. */
export type LinkState = 'ok' | 'gone' | 'nohost' | 'unsure';

/** Чужой адрес открываем, только если он ведёт в открытую сеть. */
async function reach(url: URL): Promise<LinkState> {
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return 'unsure';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  try {
    const all = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
    return all.length > 0 && all.every((a) => !PRIVATE.test(a.address)) ? 'ok' : 'unsure';
  } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOTFOUND' ? 'nohost' : 'unsure'; }
}

export async function linkState(raw: string, signal?: AbortSignal): Promise<LinkState> {
  let url: URL;
  try { url = new URL(raw); } catch { return 'unsure'; }
  for (let hop = 0; hop < 5; hop += 1) {
    if (signal?.aborted) return 'unsure';
    const at = await reach(url);
    if (at !== 'ok') return at;
    try {
      const r = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(WAIT), ...(signal ? [signal] : [])]), headers: { Range: 'bytes=0-0' } });
      await r.body?.cancel().catch(() => undefined);
      const to = r.headers.get('location');
      if (r.status >= 300 && r.status < 400 && to) { url = new URL(to, url); continue; }
      if (r.ok || r.status === 416) return 'ok';
      return r.status === 404 || r.status === 410 ? 'gone' : 'unsure';
    } catch { return 'unsure'; }
  }
  return 'unsure';
}

export const urlAnswers = async (raw: string, signal?: AbortSignal): Promise<boolean> => (await linkState(raw, signal)) === 'ok';
