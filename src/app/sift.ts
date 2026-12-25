import { readSift, SIFT_SCHEMA } from '../core/form.ts';
import type { Answer, Check } from '../core/types.ts';
import type { AskContext } from './assess.ts';
import type { Diff } from './changes.ts';
import { siftPrompt, SIFT_SYSTEM } from './prompts.ts';
import { talk } from './recheck.ts';

/** Прежний ответ, о котором спрашиваем. `files` — что менялось с него, если не вся правка: ответы бывают даны по разным коммитам. */
export interface Sifted { check: Check; answer: Answer; files: readonly string[] | null }

/** Правка перед глазами, поэтому читать нужно немного. */
const TURNS = 15;

/** Какие ответы правка могла изменить. Модель дважды не ответила по форме или сорвалась — считаем задетыми все: молчание ответа не сохраняет. */
export async function sift(c: AskContext, list: readonly Sifted[], diff: Diff): Promise<Set<string>> {
  if (list.length === 0) return new Set();
  const ids = list.map((x) => x.check.id);
  const got = await talk<Set<string>>(c, { kind: 'sift', system: SIFT_SYSTEM, prompt: (x) => siftPrompt(x, list, diff), schema: SIFT_SCHEMA, read: (json, run) => readSift(json, run, ids), turns: TURNS, again: true }, false);
  return got ?? new Set(ids);
}
