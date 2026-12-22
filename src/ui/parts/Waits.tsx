import type { ReactNode } from 'react';
import type { Wait, WaitKind } from '../../contract/state.ts';
import { useApp, type Place } from '../app.ts';
import { Button } from '../kit/Button.tsx';
import { T } from '../texts.ts';
import { useNow } from './common.tsx';

export const cancelWait = (kind: WaitKind): void => { window.prpg.call('cancelWait', kind).catch(() => undefined); };

/** Ход и отмена на месте: там, где человек ждёт ответа. */
export const WaitLine = ({ kind, children }: { kind: WaitKind; children?: ReactNode }) => (
  <span className="pr-wait" role="status"><span className="hx-spin" /><span>{children ?? T.waits[kind]}</span><Button variant="ghost" size="sm" onClick={() => cancelWait(kind)}>{T.cancel}</Button></span>
);

/** Быстрое не показываем: мелькало бы при каждом возврате в окно. */
const LONG = 2_000;
/** Этих видов на экране может не быть: их начали не здесь или не человек. */
const APART: readonly WaitKind[] = ['start', 'cleanup', 'heroes', 'recount', 'runners'];
/** Здесь поиск программ виден и отменяется без кружка в полосе. */
const own = (p: Place): boolean => p.at === 'assess' || p.at === 'trial' || (p.at === 'settings' && p.part !== 'about');

/** Что идёт в фоне дольше двух секунд. Показывает полоса отряда. */
export function useBackground(): Wait[] {
  const { state, place } = useApp();
  const list = state.waits.filter((w) => APART.includes(w.kind) && !(w.kind === 'runners' && own(place)));
  const now = useNow(list.length > 0, 500);
  return list.filter((w) => now - Date.parse(w.startedAt) >= LONG).sort((a, b) => APART.indexOf(a.kind) - APART.indexOf(b.kind));
}
