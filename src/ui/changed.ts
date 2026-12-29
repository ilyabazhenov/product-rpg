import type { AppState, HeroView } from '../contract/state.ts';
import { ofProgram } from '../core/change.ts';
import { kitFor } from '../core/checks.ts';
import type { Stat } from '../core/types.ts';
import { day, jobOf, sinceText } from './format.ts';
import { T } from './texts.ts';

const DAY = 86_400_000;
const dayStart = (t: number): number => new Date(t).setHours(0, 0, 0, 0);

export interface Changed { hero: HeroView; /** Последний коммит. */ editedAt: string; /** С какого дня не перечитывали код хотя бы для одной характеристики. */ studiedAt: string }

/**
 * Начало последней оценки, у каждой характеристики своей; берём самую давнюю: перепроверили одну — остальные посчитаны по старому коду.
 * `assessedAt` — конец оценки, а коммит, сделанный во время неё, она уже не видела.
 */
function studiedAt(h: HeroView): string | null {
  if (h.assessedAt === null) return null;
  const kit = kitFor(h);
  // Ответ бывает и старше последнего запуска: включили то, о чём в нём не спрашивали. Оставленный сверен с кодом в день `kept`.
  const said = (s: Stat): string[] => kit.asks(s).flatMap((c) => { const a = ofProgram(h.answers[c.id]); return a?.judge.by === 'model' ? [a.kept?.at ?? a.at] : []; });
  const read = kit.assessed.flatMap((s) => { const run = h.runs.filter((r) => r.reason === 'assess' && !r.missing && r.stats.includes(s)).at(-1)?.at; return run ? [run, ...said(s)] : []; });
  return read.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? h.assessedAt;
}

/** Герои с коммитами после оценки, сначала свежие правки. Занятых и тех, чью оценку прервали, не берём: о них уже говорит список дел. */
export function changedHeroes({ heroes, jobs }: Pick<AppState, 'heroes' | 'jobs'>): Changed[] {
  return heroes.flatMap((hero): Changed[] => {
    const studied = studiedAt(hero);
    if (studied === null || hero.left || jobOf(jobs, hero.id)) return [];
    const edited = hero.sourceViews.flatMap((s) => s.lastCommitAt ?? []).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    return edited !== undefined && Date.parse(edited) > Date.parse(studied) ? [{ hero, editedAt: edited, studiedAt: studied }] : [];
  }).sort((a, b) => Date.parse(b.editedAt) - Date.parse(a.editedAt));
}

/** «сегодня», «вчера», «3 дня назад», «2 недели назад». */
export function ago(iso: string, now = Date.now()): string {
  const days = Math.round((dayStart(now) - dayStart(Date.parse(iso))) / DAY);
  return days < 2 ? day(iso, now) : T.units.ago(sinceText(days * DAY));
}
