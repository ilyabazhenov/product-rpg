import { parse } from 'smol-toml';
import { isObj } from './types.ts';

/** null — файл сломан или его нет. */
export function toml(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try { const v: unknown = parse(text); return isObj(v) ? v : null; } catch { return null; }
}
export function json(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try { const v = JSON.parse(text.replace(/^\uFEFF/, '')) as unknown; return isObj(v) ? v : null; } catch { return null; }
}
