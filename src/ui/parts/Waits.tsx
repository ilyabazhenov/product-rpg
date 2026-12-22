import type { ReactNode } from 'react';
import type { WaitKind } from '../../contract/state.ts';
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
/** Здесь поиск программ виден и отменяется без плашки. */
const own = (p: Place): boolean => p.at === 'assess' || p.at === 'trial' || (p.at === 'settings' && p.part !== 'about');

/** Плашка внизу окна: что идёт в фоне дольше двух секунд. */
export function Background() {
  const { state, place } = useApp();
  const list = state.waits.filter((w) => APART.includes(w.kind) && !(w.kind === 'runners' && own(place)));
  const now = useNow(list.length > 0, 500);
  const w = list.filter((x) => now - Date.parse(x.startedAt) >= LONG).sort((a, b) => APART.indexOf(a.kind) - APART.indexOf(b.kind))[0];
  return w ? <div className="pr-background"><WaitLine kind={w.kind} /></div> : null;
}
