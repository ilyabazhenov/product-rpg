import type { Change } from '../../contract/state.ts';
import { checkById } from '../../core/checks.ts';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';
import { answersOf, whyTitle, whyUnder } from '../why.ts';

/** Почему уровень стал таким: какие ответы сменились и из-за чего. Свёрнут, пока не нажмут. */
export function WhyChanged({ change }: { change: Change }) {
  const items = change.items ?? [];
  if (items.length === 0) return <p className="pr-muted">{whyTitle(change)}</p>;
  return (
    <details className="pr-why">
      <summary><span><b>{whyTitle(change)}</b><small>{whyUnder(change)}</small></span><small>{answersOf(items.length)}</small><Icon name="chevronRight" /></summary>
      <ul>{items.map((x) => <li key={x.check}><b>{checkById(x.check)?.title ?? T.why.gone}</b><span>{T.hero.changed(T.verdicts[x.from], T.verdicts[x.to])}</span><small>{T.why.item[x.cause]}</small></li>)}</ul>
    </details>
  );
}
