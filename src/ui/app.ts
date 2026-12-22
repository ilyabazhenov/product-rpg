import { createContext, useContext, useEffect, useRef } from 'react';
import type { Args, Bridge, Method, Result } from '../contract/api.ts';
import type { AppState, HeroView, UpdateView } from '../contract/state.ts';
import type { Stat } from '../core/types.ts';
import type { HeroTab } from './places.ts';
import { T } from './texts.ts';

declare global { interface Window { prpg: Bridge } }

export type Place =
  | { at: 'armory' } | { at: 'add' } | { at: 'settings'; /** Раздел; без него — «Исполнители». */ part?: 'data' | 'agents' | 'about' }
  | { at: 'hero'; id: string; stat?: Stat; tab?: HeroTab }
  /** `from` — откуда открыли; ставит `enter`, экраны его не передают. */
  | { at: 'assess'; id: string; stats?: Stat[]; from?: Place } | { at: 'run'; id: string; from?: Place } | { at: 'quest'; id: string; from?: Place } | { at: 'trial'; id: string; fresh?: boolean; /** Какой из прошлых боёв открыть; без него — последний. */ trial?: string; from?: Place } | { at: 'tune'; id: string; from?: Place };

export interface ToastSpec { text: string; tone: 'info' | 'danger' | 'success'; action?: { label: string; run: () => void } }

export interface App {
  state: AppState;
  /** Обновление программы; `null` — ещё не узнали. */
  update: UpdateView | null;
  place: Place;
  go(p: Place): void;
  /** Туда, откуда открыли этот экран. */
  back(): void;
  toast(t: ToastSpec): void;
  /** Запрос к сценариям. Ошибка показывается сама, тогда вернётся `undefined`. */
  ask<M extends Method>(method: M, ...args: Args<M>): Promise<{ value: Result<M> } | undefined>;
}

export const AppContext = createContext<App | null>(null);
export const useApp = (): App => useContext(AppContext)!;
export const useHero = (id: string): HeroView | undefined => useApp().state.heroes.find((h) => h.id === id);
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));

/** Задание в работе: закрытое не в счёт. */
export const questOf = (h: HeroView): HeroView['quest'] => (h.quest && h.quest.state !== 'done' ? h.quest : null);

/** Взять задание и открыть его. Прежнее при этом откладывается, и его можно вернуть. */
export function useTake(): (hero: HeroView, method: 'takeQuest' | 'takeLesson' | 'takeAttack', key: string) => Promise<void> {
  const { ask, go, toast } = useApp();
  return async (hero, method, key) => {
    const was = questOf(hero)?.id;
    if (!(await ask(method, hero.id, key))) return;
    go({ at: 'quest', id: hero.id });
    const now = await window.prpg.call('state').then((s) => s.heroes.find((h) => h.id === hero.id)?.quest?.id, () => was);
    if (was && now !== was) toast({ text: T.hero.replaced, tone: 'info', action: { label: T.undo, run: () => void ask('bringBackQuest', hero.id).then((r) => { if (r) go({ at: 'quest', id: hero.id }); }) } });
  };
}

/** Набранное сохраняется само: через полсекунды, при уходе из поля и с экрана. */
export function useAutosave(value: string, saved: string, save: (v: string) => void): () => void {
  const now = useRef({ value, saved, save });
  now.current = { value, saved, save };
  const flush = useRef(() => { const x = now.current; if (x.value !== x.saved) x.save(x.value); }).current;
  useEffect(() => { const t = setTimeout(flush, 500); return () => clearTimeout(t); }, [value, flush]);
  useEffect(() => flush, [flush]);
  return flush;
}
