import type { Answer, Check, Cost, Flaw, Grade, Rank, Way } from './types.ts';

/** Как сюда попасть: обычная работа, частый сбой (закрыли, сон, нет сети, кончилось место), редкое стечение. */
export const WAYS: readonly Way[] = ['work', 'fault', 'rare'];
/** Что будет: потеря без возврата, помеха, косметика. */
export const COSTS: readonly Cost[] = ['loss', 'trouble', 'cosmetic'];
/** Номер шкалы: сменится смысл слов — старые важности будут значить другое. */
export const SCALE = 1;
/** Столько знаков сценария храним и показываем. */
export const STORY = 200;

const TABLE: Record<Way, Record<Cost, Rank>> = {
  work: { loss: 'critical', trouble: 'important', cosmetic: 'minor' },
  fault: { loss: 'critical', trouble: 'important', cosmetic: 'minor' },
  rare: { loss: 'important', trouble: 'minor', cosmetic: 'minor' },
};
const HEIGHT: Record<Rank, number> = { minor: 0, important: 1, critical: 2 };
export const higher = (a: Rank, b: Rank): boolean => HEIGHT[a] > HEIGHT[b];
const top = (a: Rank, b: Rank): Rank => (higher(b, a) ? b : a);

/** Важность по двум ответам модели: считает её программа. */
export const rankBy = (g: Pick<Grade, 'way' | 'cost'>): Rank => TABLE[g.way][g.cost];
/** Два ответа, которые решают: перепроверка важнее поиска. */
export const gradeOf = (f: Flaw): Grade | undefined => f.recheck?.grade ?? f.grade;
/**
 * Важность находки. Старым и не ответившим хватает `harm`: опасное критично, остальное важно, мелочью без ответов не бывает ничто.
 * Названное потерей не опускается ниже важного, а понижение ждёт подтверждения (`floor`).
 * У проверок с `soft` помеха — мелочь, и подтверждать это незачем. Потерю, критичное и находку без оценки это не трогает.
 */
export function rankOf(f: Flaw): Rank {
  const g = gradeOf(f);
  if (f.soft && g && g.cost !== 'loss' && !f.loss && f.floor !== 'critical') return 'minor';
  const by = g ? rankBy(g) : f.harm ? 'critical' : 'important';
  return top(f.loss ? top(by, 'important') : by, f.floor ?? 'minor');
}
/** Места, которые помним под ответом без поиска, например под прямым «нет». Они ещё на месте, и важность у них известна: молчать о ней нельзя. */
export const remembered = (a: Answer): Flaw[] => (a.known ?? []).filter((f) => !f.agreed && !f.doubt && !isMinor(f));
/** Критичные места, которые держат выпуск. Под «да» человека лежат те, что он не признал. */
export const criticalIn = (a: Answer | undefined): Flaw[] => (!a || a.verdict === 'yes' || a.verdict === 'na' ? [] : [...(a.probe?.flaws ?? []), ...remembered(a)].filter((f) => rankOf(f) === 'critical'));
export const isMinor = (f: Flaw): boolean => rankOf(f) === 'minor';
/** `harm` в файле значит ровно «критично»: его читает и прежняя версия программы. */
export const graded = (f: Flaw): Flaw => { const harm = rankOf(f) === 'critical'; return f.harm === harm ? f : { ...f, harm }; };

/** Метка `soft` по проверке: есть у неё признак — есть и у находки. Ничего не сменилось — та же находка. */
export function softened(f: Flaw, check: Pick<Check, 'soft'> | undefined): Flaw {
  if (!check?.soft === !f.soft) return f;
  const { soft: _, ...rest } = f;
  return check?.soft ? { ...rest, soft: true } : rest;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isGrade = (v: unknown): v is Grade => isObj(v) && WAYS.includes(v.way as Way) && COSTS.includes(v.cost as Cost) && typeof v.story === 'string' && v.story !== '' && v.v === SCALE;
/** Находка из файла: негодная важность отпадает одна, без находки. */
export function savedRank(f: Flaw): Flaw {
  const { grade, loss, floor, soft, recheck, ...rest } = f;
  const { grade: again, ...said } = recheck ?? { harm: false, why: '' };
  return {
    ...rest, ...(isGrade(grade) ? { grade } : {}), ...(loss === true ? { loss } : {}), ...(floor === 'critical' || floor === 'important' ? { floor } : {}), ...(soft === true ? { soft } : {}),
    ...(recheck ? { recheck: { ...said, ...(isGrade(again) ? { grade: again } : {}) } } : {}),
  };
}

/**
 * Ранение: «нет» обязательной проверки, за которым стоит критичное. Места не названы, не все сохранены или важность их не узнали — ранение тоже:
 * сомнение в эту сторону. Считаем в одном месте, чтобы уровень, окно и ответы агенту не разошлись.
 */
export function isWound(c: Pick<Check, 'wound'>, a: Answer | undefined): boolean {
  if (!c.wound || a?.verdict !== 'no') return false;
  const flaws = a.probe?.outcome === 'found' ? a.probe.flaws : [];
  return flaws.length === 0 || a.probe!.cut !== undefined || flaws.some((f) => rankOf(f) === 'critical' || !gradeOf(f));
}

/** Та же находка названа ещё раз в одном поиске: берём более важную, а слово «потеря» помним. Ответ о важности уточняет ту, где его не было. */
export function twice(a: Flaw, b: Flaw): Flaw {
  const blank = !gradeOf(a) !== !gradeOf(b) && !a.harm && !b.harm;
  // Ожидание подтверждения важнее находку не делает: помеха выше мелочи, которую ещё не подтвердили.
  const own = ({ floor: _, ...f }: Flaw): Rank => rankOf(f);
  const one = (blank ? gradeOf(b) : higher(own(b), own(a))) ? b : a;
  return (a.loss || b.loss) && !one.loss ? graded({ ...one, loss: true }) : one;
}

/**
 * Известное место назвали снова. `steady` — его файл с тех пор не менялся: тогда решённая важность держится, и поднять её может только слово «потеря».
 * Иначе верим новому ответу, но понижение ждёт отдельного подтверждения. Прежнее «опасно» и значило потерю.
 */
export function again(was: Flaw, now: Flaw, steady: boolean): Flaw {
  const loss = was.loss === true || now.loss === true || (!gradeOf(was) && was.harm);
  const worse = rankOf(now) === 'critical' && rankOf(was) !== 'critical' && was.what !== now.what;
  const mark = { ...(now.named === undefined ? {} : { named: now.named }), ...(loss ? { loss: true as const } : {}) };
  if (steady && gradeOf(was) && !worse && (!now.loss || was.loss)) return graded({ ...was, ...(now.line === undefined ? {} : { line: now.line }), ...mark });
  const [old, fresh] = [rankOf(was), rankOf(now)];
  if (!higher(old, fresh)) return graded({ ...now, ...mark });
  if (!now.grade) return graded({ ...was, ...mark });
  const next = { ...now, ...mark, floor: old as 'critical' | 'important' };
  // Порог её не держит: спрашивать подтверждение не о чем.
  return graded(isMinor(next) ? { ...now, ...mark } : next);
}
