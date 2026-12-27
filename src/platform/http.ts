import { isIP } from 'node:net';
import { PRIVATE } from './net.ts';
import { trusted } from './trust.ts';
import { words } from './words/index.ts';

function ownHost(u: URL): boolean {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || /\.(local|localhost)$/.test(host) || (isIP(host) > 0 && PRIVATE.test(host) && !/^::ffff:/i.test(host));
}
/** Модель работает на этом компьютере или в своей сети. Испорченный адрес чужим сервисом не считаем. */
export const isOwn = (url: string): boolean => { try { return ownHost(new URL(url)); } catch { return true; } };

/** Адрес сервиса с моделями, как его вставил человек → основа без хвоста. Ключ и код уходят сюда, поэтому без шифрования — только в свою сеть. */
export function serviceUrl(raw: string): string {
  const text = raw.trim();
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { throw new Error(words().http.address); }
  if (u.username || u.password) throw new Error(words().http.login);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ownHost(u))) throw new Error(words().http.open);
  const path = u.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|completions|models|responses)$/, '').replace(/\/+$/, '');
  return u.origin + path;
}

export interface Sent { status: number; res: Response; /** Через сколько просят вернуться, мс. */ retryAfter: number | null }

/** Запрос сервису. Переадресации не следуем: код и ключ ушли бы туда, на что согласия не давали. */
export async function send(url: string, o: { key: string | null; body?: unknown; signal: AbortSignal }): Promise<Sent> {
  await trusted(o.signal);
  const res = await fetch(url, {
    method: o.body === undefined ? 'GET' : 'POST', redirect: 'manual', signal: o.signal,
    headers: { Accept: 'application/json, text/event-stream', ...(o.key ? { Authorization: `Bearer ${o.key}` } : {}), ...(o.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
  });
  const after = res.headers.get('retry-after');
  const wait = after === null ? NaN : /^\d+(\.\d+)?$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
  return { status: res.status, res, retryAfter: Number.isFinite(wait) ? Math.max(0, wait) : null };
}

/** Данные событий потока. Строки `: keep-alive` и пустые пропускаем. */
export async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const text = new TextDecoder();
  let rest = '';
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    rest += text.decode(part, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop()!;
    for (const l of lines) if (l.startsWith('data:')) yield l.slice(5).trim();
  }
  if (rest.startsWith('data:')) yield rest.slice(5).trim();
}
