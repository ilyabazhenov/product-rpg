import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app.ts';
import { batchDone } from '../lines.ts';
import { T } from '../texts.ts';

/** Итог общей проверки, где бы человек ни был в программе. Ждёт, пока он вернётся в окно: проверка идёт минутами, и без него сообщение пропало бы. */
export function BatchEnd() {
  const { state, place, toast, go } = useApp();
  const [here, setHere] = useState(document.hasFocus());
  useEffect(() => {
    const on = (): void => setHere(true);
    const off = (): void => setHere(false);
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    return () => { window.removeEventListener('focus', on); window.removeEventListener('blur', off); };
  }, []);
  const said = useRef(new Set<string>());
  useEffect(() => {
    for (const h of state.heroes) {
      const b = h.batch;
      if (!b || b.live || b.left.length > 0) { said.current.delete(h.id); continue; }
      if (!here || said.current.has(h.id)) continue;
      said.current.add(h.id);
      const text = batchDone(b);
      const there = place.at === 'hero' && place.id === h.id && place.tab === 'quests';
      toast({ text: state.heroes.length > 1 ? `${h.name}. ${text}` : text, key: `batch-${h.id}`, tone: b.refused + b.failed > 0 ? 'info' : 'success', ...(there ? {} : { action: { label: T.armory.toQuests, run: () => go({ at: 'hero', id: h.id, tab: 'quests' }) } }) });
      window.prpg.call('forgetBatch', h.id).catch(() => undefined);
    }
  }, [state.heroes, here, place, toast, go]);
  return null;
}
