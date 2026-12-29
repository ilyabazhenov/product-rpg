import type { AppState, HeroView } from '../contract/state.ts';
import { kitFor } from '../core/checks.ts';
import { STAT_NAMES } from '../core/names.ts';
import type { Place } from './app.ts';
import { jobOf } from './format.ts';
import { T } from './texts.ts';

export type HeroTab = 'stats' | 'quests' | 'lessons' | 'trials' | 'history';
export const TABS: readonly HeroTab[] = ['stats', 'quests', 'lessons', 'trials', 'history'];

/** Экран героя, у которого есть «назад». */
type Inner = Extract<Place, { from?: Place }>;
const isInner = (p: Place): p is Inner => 'id' in p && p.at !== 'hero';

/** Вкладка экрана; у настроек героя её нет. */
export function tabOf(p: Place): HeroTab | null {
  switch (p.at) {
    case 'hero': return p.tab ?? 'stats';
    case 'assess': case 'run': return 'stats';
    case 'quest': case 'checkAll': return 'quests';
    case 'trial': return 'trials';
    default: return null;
  }
}

/** Переход: вложенный экран помнит, откуда его открыли, но только внутри одного героя. */
export function enter(now: Place, to: Place): Place {
  if (!isInner(to) || to.from || !('id' in now) || now.id !== to.id) return to;
  // Такой экран уже есть в цепочке — берём его начало: иначе «назад» ходил бы по кругу.
  for (let p: Place | undefined = now; p; p = isInner(p) ? p.from : undefined) if (p.at === to.at) return withFrom(to, isInner(p) ? p.from : undefined);
  // Ход оценки возвращает туда, откуда открыли её форму: сама форма уже не нужна.
  return withFrom(to, to.at === 'run' && now.at === 'assess' ? now.from : now);
}
const withFrom = (to: Inner, from: Place | undefined): Place => (from ? { ...to, from } : to);

/** Куда ведут «назад» и Esc. */
export function back(p: Place): Place {
  if (p.at === 'hero') return p.stat ? { at: 'hero', id: p.id, ...(p.tab ? { tab: p.tab } : {}) } : { at: 'armory' };
  if (!isInner(p)) return { at: 'armory' };
  return p.from ?? { at: 'hero', id: p.id, tab: tabOf(p) ?? 'stats' };
}

/** Имя места на кнопке «назад». */
export function nameOf(p: Place, state: Pick<AppState, 'heroes'>): string {
  const N = T.places;
  if (p.at !== 'hero') return N[p.at];
  const hero = state.heroes.find((h) => h.id === p.id);
  return p.stat && hero ? STAT_NAMES[p.stat] : N[p.tab ?? 'stats'];
}

/** Место, которого больше нет, заменяем ближайшим живым. Живое возвращается как есть. */
export function valid(p: Place, state: Pick<AppState, 'heroes' | 'jobs'>): Place {
  if (!('id' in p)) return p;
  const hero = state.heroes.find((h) => h.id === p.id);
  if (!hero) return { at: 'armory' };
  const job = jobOf(state.jobs, p.id);
  // Сменили ступень — характеристики в наборе могло не остаться.
  if (p.at === 'hero' && p.stat && kitFor(hero).asks(p.stat).length === 0) return { at: 'hero', id: p.id };
  if (p.at === 'run' && !job) return { at: 'hero', id: p.id };
  if (p.at === 'quest' && !hero.tasks.some((q) => q.id === p.quest)) return { at: 'hero', id: p.id, tab: 'quests' };
  // Проверка началась: её ход виден в «Заданиях».
  if (p.at === 'checkAll' && hero.batch?.live) return { at: 'hero', id: p.id, tab: 'quests' };
  // Бой начался: вернёмся к нему или к его итогу, а не к новой ставке.
  if (p.at === 'trial' && p.fresh && job?.kind === 'trial') { const { fresh: _, ...rest } = p; return rest; }
  return p;
}

/** Порядок в полосе — кого завели раньше: место героя не меняется ни от уровня, ни от возврата после удаления. */
export const inOrder = (heroes: readonly HeroView[]): HeroView[] => [...heroes].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

/** Герой из полосы: там, где его оставили. Нажали на открытого — «Характеристики». */
export const visit = (now: Place, id: string, left: ReadonlyMap<string, Place>): Place => ('id' in now && now.id === id ? undefined : left.get(id)) ?? { at: 'hero', id };

/** Куда вернуться, когда окно откроется заново на другом языке. */
const RETURN = 'prpg-return';
export const returnTo = {
  set: (to: 'language'): void => window.sessionStorage.setItem(RETURN, to),
  take: (): string | null => { const to = window.sessionStorage.getItem(RETURN); window.sessionStorage.removeItem(RETURN); return to; },
};
