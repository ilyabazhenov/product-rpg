import { BEASTS, HUES, type Beast, type Hue, type Stat } from '../../src/core/types.ts';
import type { Look } from '../look.ts';

export type Reply = 'proof' | 'word' | 'no' | 'unknown';
export interface Hero { beast: Beast; hue: Hue; name: string; replies: Reply[] }

const LETTER: Record<Reply, string> = { proof: 'p', word: 'w', no: 'n', unknown: 'u' };
export const NAME_MAX = 32;
/** Невидимые и управляющие знаки из имени убираем: ими можно перевернуть строку и выдать чужой текст за наш. */
export const cleanName = (s: string): string => s.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, NAME_MAX);

/** Герой целиком помещается в ссылке: сервера у сайта нет. */
export function encode(h: Hero): string {
  const name = cleanName(h.name);
  return `#h=${h.beast}.${h.hue}.${h.replies.map((r) => LETTER[r]).join('')}${name ? `&n=${encodeURIComponent(name)}` : ''}`;
}

/** Столько вопросов было, пока не добавили «ИИ» и «Пользу»: новые стоят в конце, поэтому прежние ссылки открываются. */
const OLD_TOTAL = 10;

/** null — в ссылке нет героя или она повреждена. */
export function decode(hash: string, total: number): Hero | null {
  const m = /^#h=([a-z]+)\.([a-z]+)\.([pwnu]+)(?:&n=([^&]*))?$/.exec(hash);
  if (!m || (m[3]!.length !== total && m[3]!.length !== OLD_TOTAL)) return null;
  const beast = BEASTS.find((b) => b === m[1]);
  const hue = HUES.find((b) => b === m[2]);
  if (!beast || !hue) return null;
  const back = Object.fromEntries(Object.entries(LETTER).map(([k, v]) => [v, k as Reply]));
  let name = '';
  try { name = cleanName(decodeURIComponent(m[4] ?? '')); } catch { /* имя испорчено, герой цел */ }
  return { beast, hue, name, replies: [...m[3]!].map((c) => back[c]!) };
}

/**
 * Прикидка того, что чинить первым, по одному ответу на часть (в приложении задание выбирает src/core/quest.ts):
 * сначала опасное «нет», потом любое «нет», потом то, чего не знаем, потом сказанное на слово. Внутри — порядок вопросов.
 */
export function firstFix(replies: readonly Reply[], wounds: readonly boolean[] = []): number | null {
  const hurt = replies.findIndex((r, i) => r === 'no' && wounds[i]);
  if (hurt >= 0) return hurt;
  for (const r of ['no', 'unknown', 'word'] as const) {
    const i = replies.indexOf(r);
    if (i >= 0) return i;
  }
  return null;
}

const LEVEL: Record<Reply, number> = { proof: 9, word: 4, unknown: 2, no: 1 };
/** Трещина — только опасное «нет». Пока не ответили ни на один вопрос, героя не видно. */
export function lookOf(h: Omit<Hero, 'name'>, stats: readonly Stat[], wounds: readonly boolean[] = []): Look {
  if (h.replies.length === 0) return { beast: h.beast, hue: h.hue, levels: {}, mode: 'fog' };
  const pairs = stats.slice(0, h.replies.length).map((s, i) => [s, h.replies[i]!] as const);
  return { beast: h.beast, hue: h.hue, levels: Object.fromEntries(pairs.map(([s, r]) => [s, LEVEL[r]])), wounds: pairs.filter(([, r], i) => r === 'no' && wounds[i]).map(([s]) => s) };
}
