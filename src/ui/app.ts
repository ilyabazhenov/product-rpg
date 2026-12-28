import { createContext, useContext, useEffect, useRef } from 'react';
import type { Args, Bridge, Method, Result } from '../contract/api.ts';
import type { AppState, HeroView, UpdateView } from '../contract/state.ts';
import type { Stage, Stat } from '../core/types.ts';
import type { HeroTab } from './places.ts';

declare global { interface Window { prpg: Bridge } }

export type Place =
  | { at: 'armory' } | { at: 'add' } | { at: 'settings'; /** Раздел; без него — «Исполнители». */ part?: 'spend' | 'data' | 'agents' | 'language' | 'about' }
  | { at: 'hero'; id: string; stat?: Stat; /** Какой ответ характеристики сразу раскрыть. */ check?: string; tab?: HeroTab; /** Для кого показать «Задания»; без неё — ступень героя. */ stage?: Stage }
  /** `from` — откуда открыли; ставит `enter`, экраны его не передают. */
  | { at: 'assess'; id: string; stats?: Stat[]; /** Спросить только о том, на что ответа ещё не было. */ missing?: true; from?: Place } | { at: 'run'; id: string; from?: Place } | { at: 'quest'; id: string; /** Номер задания. */ quest: string; from?: Place } | { at: 'trial'; id: string; fresh?: boolean; /** Какой из прошлых боёв открыть; без него — последний. */ trial?: string; from?: Place } | { at: 'checkAll'; id: string; from?: Place } | { at: 'tune'; id: string; from?: Place };

export interface ToastSpec { text: string; tone: 'info' | 'danger' | 'success'; action?: { label: string; run: () => void }; /** Одинаковые сливаются. Обычно это сам текст, но у двух убранных заданий он может совпасть. */ key?: string }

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

/** Пока на экране задания в работе, раз в 8 секунд ищем их изменения: окно может стоять рядом с Claude Code, и фокус оно тогда не получает. */
export function useLook(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const look = (): void => { window.prpg.call('refreshHeroes').catch(() => undefined); };
    look();
    const t = setInterval(look, 8_000);
    return () => clearInterval(t);
  }, [active]);
}

/** Последняя просьба открыть задание: урок собирается дольше, и за это время могли открыть другое или уйти с экрана. */
let asked = 0;
export const moved = (): void => { asked += 1; };

/** Открыть задание. В работу оно не берётся, остальные не трогаем. */
export function useShow(): (hero: HeroView, method: 'showQuest' | 'showLesson' | 'showAttack', key: string) => Promise<void> {
  const { ask, go } = useApp();
  return async (hero, method, key) => {
    const mine = asked += 1;
    const r = await ask(method, hero.id, key);
    if (r && mine === asked) go({ at: 'quest', id: hero.id, quest: r.value });
  };
}

/** Набранное сохраняется само: не реже чем раз в полсекунды, даже если печатать без пауз, при уходе из поля и с экрана и перед закрытием программы. */
export function useAutosave(value: string, saved: string, save: (v: string) => Promise<unknown> | undefined): () => void {
  const now = useRef({ value, saved, save });
  now.current = { value, saved, save };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useRef(async (): Promise<void> => { const x = now.current; if (x.value !== x.saved) await x.save(x.value); }).current;
  // Идущий отсчёт новая буква не сбрасывает.
  useEffect(() => { timer.current ??= setTimeout(() => { timer.current = null; void flush(); }, 500); }, [value, flush]);
  useEffect(() => {
    const leave = (): void => { void flush(); };
    window.addEventListener('pagehide', leave);
    const off = window.prpg.onLeave(flush);
    return () => { window.removeEventListener('pagehide', leave); off(); if (timer.current) clearTimeout(timer.current); timer.current = null; leave(); };
  }, [flush]);
  return () => { void flush(); };
}
