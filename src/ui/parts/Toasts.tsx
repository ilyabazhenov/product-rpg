import { useEffect, useState } from 'react';
import type { ToastSpec } from '../app.ts';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';

const HOLD = 6_000;
/** С кнопкой держим дольше: её ещё надо успеть нажать. */
const HOLD_ACTION = 15_000;

export type Shown = ToastSpec & { id: number };

function Toast({ t, onClose }: { t: Shown; onClose: () => void }) {
  const [held, setHeld] = useState(false);
  // Пока на плашку смотрят или стоят на ней фокусом, она не исчезает.
  useEffect(() => { if (held) return; const x = setTimeout(onClose, t.action ? HOLD_ACTION : HOLD); return () => clearTimeout(x); }, [held]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`hx-toast hx-toast--${t.tone}`} onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <Icon name={t.tone === 'danger' ? 'alert' : t.tone === 'success' ? 'check' : 'info'} className="hx-toast-icon" /><span className="hx-toast-text">{t.text}</span>
      {t.action && <button type="button" className="hx-toast-action" onClick={() => { t.action!.run(); onClose(); }}>{t.action.label}</button>}
      <button type="button" className="hx-toast-close" aria-label={T.close} onClick={onClose}><Icon name="x" size={14} /></button>
    </div>
  );
}

export const Toasts = ({ list, onClose }: { list: readonly Shown[]; onClose: (id: number) => void }) => (
  <div className="hx-toasts" role="region" aria-live="polite">{list.map((t) => <Toast key={t.id} t={t} onClose={() => onClose(t.id)} />)}</div>
);
