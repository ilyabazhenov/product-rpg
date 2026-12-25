import type { HeroView } from '../../contract/state.ts';
import { kitFor } from '../../core/checks.ts';
import { STAT_NAMES } from '../../core/names.ts';
import { gate } from '../../core/levels.ts';
import type { Check, Verdict } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { gateText } from '../gate.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';
import { MARK, WOUND_MARK } from './common.tsx';

const R = T.ready;
const TONES = { early: { icon: 'alert', tone: 'bad' }, unknown: MARK.unknown, ok: MARK.yes, none: { icon: 'info', tone: '' } } as const;

/** Можно ли пользоваться или отдавать: ответ о выбранной ступени и что мешает. О других ступенях говорят настройки. */
export function Ready({ hero, open, onOpen }: { hero: HeroView; open: boolean; onOpen: (v: boolean) => void }) {
  const { go } = useApp();
  const kit = kitFor(hero);
  const g = gate(kit, hero.answers);
  const { tone, title, text } = gateText(hero, g);
  const mark = TONES[tone];
  const row = (c: Check, v: Verdict) => {
    const hurt = g.wounds.includes(c);
    const m = hurt ? WOUND_MARK : MARK[v];
    return (
      <li key={c.id}><button type="button" onClick={() => go({ at: 'hero', id: hero.id, stat: c.stat })}>
        <span className={`pr-mark is-${m.tone}`}><Icon name={m.icon} label={hurt ? T.hero.wound : T.verdicts[v]} /></span>
        <b>{v === 'unknown' ? c.title : c.todo}</b>{v === 'unknown' && <em className="pr-tag">{R.noAnswer}</em>}<small>{STAT_NAMES[c.stat]}</small><Icon name="chevronRight" className="pr-chevron" />
      </button></li>
    );
  };
  const blocked = tone === 'early' || tone === 'unknown';
  return (
    <section className="pr-gate">
      <div className="pr-gate-head">
        <span className={`pr-mark is-${mark.tone}`}><Icon name={mark.icon} /></span>
        <div><h2>{title}</h2><p>{text}</p></div>
        {blocked && <Button size="sm" aria-expanded={open} onClick={() => onOpen(!open)}>{open ? T.stat.hide : R.why}</Button>}
      </div>
      {blocked && open && <ul>{g.no.map((c) => row(c, 'no'))}{g.almost.map((c) => row(c, 'almost'))}{g.unknown.map((c) => row(c, 'unknown'))}</ul>}
    </section>
  );
}
