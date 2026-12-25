import type { RawAnswer } from './evidence.ts';
import { graded, rankBy, SCALE } from './rank.ts';
import { FLAWS, type RawProbe } from './refute.ts';
import type { Check, Cost, Evidence, EvidenceKind, Flaw, Grade, Verdict, Way } from './types.ts';

const VERDICTS: Record<string, Verdict> = { да: 'yes', почти: 'almost', нет: 'no', неизвестно: 'unknown', 'не подходит': 'na' };
const KINDS: readonly EvidenceKind[] = ['quote', 'commit', 'measure', 'record', 'url', 'searched'];

const str = { type: ['string', 'null'] };
const obj = (properties: Record<string, unknown>): Record<string, unknown> =>
  ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

/** Форма ответа. Все поля обязательны: так требует строгий режим Codex. */
export const ANSWER_SCHEMA = obj({
  run: { type: 'string' },
  summary: { type: 'string' },
  unreleased: { type: ['boolean', 'null'] },
  answers: {
    type: 'array',
    items: obj({
      id: { type: 'string' },
      verdict: { type: 'string', enum: Object.keys(VERDICTS) },
      why: { type: 'string' },
      exceptions: { type: 'array', items: { type: 'string' } },
      evidence: {
        type: 'array',
        items: obj({
          kind: { type: 'string', enum: [...KINDS] }, file: str, line: { type: ['integer', 'null'] }, quote: str, commit: str,
          command: str, output: str, date: str, url: str, where: { type: ['array', 'null'], items: { type: 'string' } },
        }),
      },
    }),
  },
});

const OUTCOMES: Record<string, RawProbe['outcome']> = { нашёл: 'found', 'не нашёл': 'clean', 'не успел': 'late' };
/** Ответы о важности — словами, а не числом: само слово «критично» модель не выбирает. */
const WAY: Record<string, Way> = { 'обычная работа': 'work', 'частый сбой': 'fault', 'редкое стечение': 'rare' };
const COST: Record<string, Cost> = { потеря: 'loss', помеха: 'trouble', косметика: 'cosmetic' };
const RATE = { way: { type: 'string', enum: Object.keys(WAY) }, cost: { type: 'string', enum: Object.keys(COST) }, story: { type: 'string' } };
const int = { type: ['integer', 'null'] };
const text1 = { type: 'string' };

/** Форма поиска исключений. `named` — какое из названных первым ответом исключений это место. */
const refuteSchema = (more: Record<string, unknown>): Record<string, unknown> => obj({
  run: text1,
  checks: {
    type: 'array',
    items: obj({
      id: text1,
      outcome: { type: 'string', enum: Object.keys(OUTCOMES) },
      places: { type: 'array', items: obj({ file: text1, what: text1 }) },
      flaws: { type: 'array', items: obj({ what: text1, ...RATE, named: int, file: text1, line: int, quote: text1 }) },
      fixed: { type: 'array', items: obj({ n: int, file: text1, line: int, quote: text1 }) },
      why: text1, ...more,
    }),
  },
});
export const REFUTE_SCHEMA = refuteSchema({});
/** То же, когда места дала программа: `seen` — номера просмотренных. */
export const MAP_SCHEMA = refuteSchema({ seen: { type: 'array', items: { type: 'integer' } } });

/** Перепроверка важности. Цитата обязательна и у подтверждённых: так видно, что место открывали. */
export const RECHECK_SCHEMA = obj({
  run: text1,
  findings: { type: 'array', items: obj({ n: { type: 'integer' }, ...RATE, why: text1, file: text1, line: int, quote: text1 }) },
});

const BROKEN = ['нарушение', 'не нарушение'];
/** Форма подтверждения: нарушено ли условие в этом месте вообще. */
export const CONFIRM_SCHEMA = obj({
  run: text1,
  findings: { type: 'array', items: obj({ n: int, verdict: { type: 'string', enum: BROKEN }, why: text1, file: text1, line: int, quote: text1 }) },
});

/** Разбор изменений: какие ответы правка могла изменить. `why` нужно самой модели: программа его не хранит. */
export const SIFT_SCHEMA = obj({ run: text1, touched: { type: 'array', items: obj({ id: text1, why: text1 }) } });

/** Что исправить первым: номера мест из запроса. */
export const PICK_SCHEMA = obj({ run: text1, picks: { type: 'array', items: { type: 'integer' } } });

export const ATTACK_SCHEMA = obj({
  run: { type: 'string' },
  attacks: { type: 'array', items: obj({ title: { type: 'string' }, file: { type: 'string' }, before: { type: 'string' }, after: { type: 'string' }, hidden: { type: 'boolean' } }) },
});

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 600): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function readEvidence(v: unknown): Evidence | null {
  if (!isObj(v) || !KINDS.includes(v.kind as EvidenceKind)) return null;
  const e: Evidence = { kind: v.kind as EvidenceKind, status: 'claimed' };
  for (const k of ['file', 'quote', 'commit', 'command', 'output', 'date', 'url'] as const) {
    const t = text(v[k], k === 'output' || k === 'quote' ? 2000 : 400);
    if (t) e[k] = k === 'file' ? t.replace(/^\.\//, '') : t;
  }
  if (typeof v.line === 'number' && v.line > 0) e.line = Math.floor(v.line);
  if (Array.isArray(v.where)) e.where = v.where.map((w) => text(w, 200)).filter(Boolean).slice(0, 12);
  return e;
}

export class FormError extends Error {}

export interface FormReply { answers: RawAnswer[]; summary: string; unreleased: boolean | null }

/** Разбор ответа исполнителя. Чужой номер оценки — ответ не на наш вопрос, его не берём. */
export function readAnswers(json: unknown, run: string, asked: readonly Check[]): FormReply {
  if (!isObj(json) || !Array.isArray(json.answers)) throw new FormError('Ответ не по форме');
  if (json.run !== run) throw new FormError('В ответе чужой номер оценки');
  const ids = new Set(asked.map((c) => c.id));
  const answers: RawAnswer[] = [];
  for (const v of json.answers) {
    if (!isObj(v) || typeof v.id !== 'string' || !ids.delete(v.id)) continue;
    const verdict = VERDICTS[text(v.verdict).toLowerCase()];
    if (!verdict) continue;
    answers.push({
      id: v.id, verdict, why: text(v.why),
      exceptions: Array.isArray(v.exceptions) ? v.exceptions.map((x) => text(x, 300)).filter(Boolean) : [],
      evidence: Array.isArray(v.evidence) ? v.evidence.map(readEvidence).filter((e) => e !== null) : [],
    });
  }
  return { answers, summary: text(json.summary, 140), unreleased: typeof json.unreleased === 'boolean' ? json.unreleased : null };
}

const path = (v: unknown): string => text(v, 400).replace(/^\.\//, '');
const list = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj).slice(0, max) : []);
const row = (v: unknown): { line?: number } => (typeof v === 'number' && v > 0 ? { line: Math.floor(v) } : {});

/** Два ответа о важности. Сценарий режем с запасом: лишнее уберут там, где прячут ключи, иначе половину ключа уже не узнать. */
function readRate(v: Record<string, unknown>): { way?: Way; cost?: Cost; story: string } {
  const [way, cost] = [WAY[text(v.way).toLowerCase()], COST[text(v.cost).toLowerCase()]];
  return { ...(way ? { way } : {}), ...(cost ? { cost } : {}), story: text(v.story) };
}
/** Важность находки поиска. Не хватает ответа или сценария — важности нет, но слово «потеря» и критичное сочетание не теряем: молчание вреда не уменьшает. */
function rated(f: Flaw, v: Record<string, unknown>): Flaw {
  const { way, cost, story } = readRate(v);
  const loss = cost === 'loss' ? { loss: true as const } : {};
  if (way && cost && story) return graded({ ...f, ...loss, grade: { way, cost, story, v: SCALE } });
  return { ...f, ...loss, harm: way !== undefined && cost !== undefined && rankBy({ way, cost }) === 'critical' };
}

export function readProbes(json: unknown, run: string, asked: readonly string[]): RawProbe[] {
  if (!isObj(json) || !Array.isArray(json.checks)) throw new FormError('Ответ не по форме');
  if (json.run !== run) throw new FormError('В ответе чужой номер оценки');
  const ids = new Set(asked);
  return json.checks.filter(isObj).flatMap((v): RawProbe[] => {
    const outcome = OUTCOMES[text(v.outcome).toLowerCase()];
    if (typeof v.id !== 'string' || !outcome || !ids.delete(v.id)) return [];
    return [{
      id: v.id, outcome, why: text(v.why),
      places: list(v.places, 40).map((p) => ({ file: path(p.file), what: text(p.what, 160) })).filter((p) => p.file),
      flaws: list(v.flaws, FLAWS).map((f) => rated({ what: text(f.what, 300), harm: false, file: path(f.file), quote: text(f.quote, 2000), ...row(f.line), ...(typeof f.named === 'number' && f.named > 0 ? { named: Math.floor(f.named) } : {}) }, f)).filter((f) => f.what),
      fixed: list(v.fixed, FLAWS).flatMap((f) => (typeof f.n === 'number' ? [{ n: f.n, file: path(f.file), quote: text(f.quote, 2000), ...row(f.line) }] : [])),
      ...(Array.isArray(v.flaws) && v.flaws.length > FLAWS ? { cut: v.flaws.length - FLAWS } : {}),
      ...(Array.isArray(v.seen) ? { seen: [...new Set(v.seen.filter((n): n is number => Number.isInteger(n)))].slice(0, 400) } : {}),
    }];
  });
}

/** `grade` — оба ответа; сценарий в нём бывает пустым. Нет — о важности не сказали. */
export interface RawRecheck { n: number; grade?: Grade; why: string; file: string; line?: number; quote: string }

type RawPlace = Omit<RawRecheck, 'grade'>;
function readPlaces(json: unknown, run: string, count: number): { f: Record<string, unknown>; at: RawPlace }[] {
  if (!isObj(json) || !Array.isArray(json.findings)) throw new FormError('Ответ не по форме');
  if (json.run !== run) throw new FormError('В ответе чужой номер оценки');
  const left = new Set(Array.from({ length: count }, (_, i) => i + 1));
  return json.findings.filter(isObj).flatMap((f) => (typeof f.n === 'number' && left.delete(f.n) ? [{ f, at: { n: f.n, why: text(f.why, 400), file: path(f.file), quote: text(f.quote, 2000), ...row(f.line) } }] : []));
}
/** Важность меняют только оба ответа: всё непонятное оставляет её прежней. */
export const readRechecks = (json: unknown, run: string, count: number): RawRecheck[] => readPlaces(json, run, count).map(({ f, at }) => { const { way, cost, story } = readRate(f); return { ...at, ...(way && cost ? { grade: { way, cost, story, v: SCALE } } : {}) }; });

export interface RawConfirm extends RawPlace { broken: boolean }
/** Находку снимает только прямое «не нарушение». */
export const readConfirms = (json: unknown, run: string, count: number): RawConfirm[] => readPlaces(json, run, count).map(({ f, at }) => ({ ...at, broken: f.verdict !== BROKEN[1] }));

export function readSift(json: unknown, run: string, asked: readonly string[]): Set<string> {
  if (!isObj(json) || !Array.isArray(json.touched)) throw new FormError('Ответ не по форме');
  if (json.run !== run) throw new FormError('В ответе чужой номер оценки');
  const ids = json.touched.filter(isObj).map((v) => text(v.id));
  // Назвала то, о чём не спрашивали: возможно, это испорченный номер задетой проверки.
  if (json.touched.length !== ids.length || ids.some((id) => !asked.includes(id))) throw new FormError('В ответе незнакомый номер проверки');
  return new Set(ids);
}

/** Номера из ответа. Назвали одни чужие — это не выбор, а сбой; пустой список — ответ: стоящего нет. */
export function readPicks(json: unknown, run: string, count: number): number[] {
  if (!isObj(json) || !Array.isArray(json.picks)) throw new FormError('Ответ не по форме');
  if (json.run !== run) throw new FormError('В ответе чужой номер оценки');
  const own = [...new Set(json.picks as unknown[])].filter((n): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= count);
  if (json.picks.length > 0 && own.length === 0) throw new FormError('В ответе нет ни одного номера из списка');
  return own;
}

export interface AttackIdea { title: string; file: string; before: string; after: string; hidden: boolean }

export function readAttacks(json: unknown, run: string): AttackIdea[] {
  if (!isObj(json) || !Array.isArray(json.attacks)) throw new FormError('Ответ не по форме');
  if (json.run !== run) throw new FormError('В ответе чужой номер оценки');
  return json.attacks.filter(isObj).flatMap((a) => {
    const file = text(a.file, 400).replace(/^\.\//, '');
    const title = text(a.title, 160);
    if (!file || !title || typeof a.before !== 'string' || typeof a.after !== 'string') return [];
    if (a.before.trim() === '' || a.before === a.after || a.before.length > 4000 || a.after.length > 4000) return [];
    return [{ title, file, before: a.before, after: a.after, hidden: a.hidden === true }];
  });
}
