import { useEffect, useRef, type FocusEvent, type ReactNode } from 'react';
import type { Wait, WaitKind } from '../../contract/state.ts';
import { useApp } from '../app.ts';
import { Button } from '../kit/Button.tsx';
import { useDismiss } from '../kit/dismiss.ts';
import { T } from '../texts.ts';
import { cancelWait } from './Waits.tsx';

/** Фоновые работы в полосе: кружок (его рисует сама полоса) и карточка со строкой и отменой на каждую. */
export function RailWaits({ list, open, onClose, children }: { list: readonly Wait[]; open: boolean; onClose: () => void; children: ReactNode }) {
  const { place } = useApp();
  const root = useRef<HTMLDivElement>(null);
  /** Фокус внутри. Кнопка, исчезнувшая вместе с работой, о потере фокуса не сообщает. */
  const held = useRef(false);
  const kinds = list.map((w) => w.kind).join();
  useDismiss(open, root, onClose);
  // Следующая работа не должна открыть карточку сама.
  useEffect(onClose, [list.length === 0]); // eslint-disable-line react-hooks/exhaustive-deps
  // На другом экране старая карточка ни к чему. Фокус из неё отпускаем: новый экран поставит его на свой заголовок.
  useEffect(() => {
    const on = document.activeElement;
    if (on instanceof HTMLElement && on.closest('.pr-rail-card')) on.blur();
    onClose();
  }, [place]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Кнопка сейчас исчезнет: фокус — на соседнюю отмену, а без неё — на открытый экран в полосе. */
  const pass = (from: Element | null): void => {
    const all = [...root.current!.querySelectorAll<HTMLElement>('.pr-rail-card button')];
    const i = from ? all.indexOf(from as HTMLElement) : -1;
    const rail = root.current!.closest('nav')!;
    (all[i + 1] ?? all[i - 1] ?? rail.querySelector<HTMLElement>('[aria-current]') ?? rail.querySelector<HTMLElement>('button'))?.focus();
  };
  // Работа кончилась сама, а фокус стоял на её отмене.
  useEffect(() => {
    if (held.current && document.activeElement === document.body) pass(null);
    held.current = root.current!.contains(document.activeElement);
  }, [kinds]);
  const cancel = (kind: WaitKind, button: Element): void => { pass(button); cancelWait(kind); };
  const onBlur = (e: FocusEvent): void => {
    if (root.current!.contains(e.relatedTarget)) return;
    held.current = false;
    // Щелчок по тексту карточки фокус снимает, но никуда не уводит.
    if (e.relatedTarget) onClose();
  };
  return (
    <div className="pr-rail-waits" ref={root} onFocus={() => { held.current = true; }} onBlur={onBlur}>
      <span className="pr-hidden" role="status">{list.map((w) => T.waits[w.kind]).join('. ')}</span>
      {list.length > 0 && children}
      {list.length > 0 && open && (
        <ul className="pr-rail-card" aria-label={T.rail.waits}>
          {list.map((w) => <li key={w.kind}><span>{T.waits[w.kind]}</span><Button size="sm" aria-label={`${T.cancel}: ${T.waits[w.kind]}`} onClick={(e) => cancel(w.kind, e.currentTarget)}>{T.cancel}</Button></li>)}
        </ul>
      )}
    </div>
  );
}
