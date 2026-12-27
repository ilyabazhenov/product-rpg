import { useEffect, useState } from 'react';
import { Button } from '../kit/Button.tsx';
import { T } from '../texts.ts';
import { Proof } from './common.tsx';

/** Дольше этого запуск не длится: говорим об этом и предлагаем открыть заново. */
const LATE_MS = 5_000;

/** Пока открываются данные. Обычно это десятые доли секунды, поэтому появляется не сразу (`.pr-opening`): иначе мелькало бы при каждом запуске. */
export function Opening({ onAgain }: { onAgain: () => void }) {
  const [round, setRound] = useState(0);
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), LATE_MS); return () => clearTimeout(t); }, [round]);
  return (
    <div className="pr-opening">
      <Proof mood="checking" quiet action={late && <Button size="sm" onClick={() => { setLate(false); setRound(round + 1); onAgain(); }}>{T.reload}</Button>}>
        <p className="pr-proof-line">{T.loading}</p>
        <p className="pr-spinning" role="status"><span className="hx-spin" />{late ? T.loadingLate : T.loadingWhat}</p>
      </Proof>
    </div>
  );
}
