import { useId } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { kitFor } from '../../core/checks.ts';
import { STAT_NAMES } from '../../core/names.ts';
import { gate } from '../../core/levels.ts';
import type { Check } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { gateLine, gateText } from '../gate.ts';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';
import { MARK } from './common.tsx';

const TONES = { early: { icon: 'alert', tone: 'bad' }, unknown: MARK.unknown, ok: MARK.yes, none: { icon: 'info', tone: '' } } as const;

/** Можно ли пользоваться или отдавать: ответ о выбранной ступени и что мешает. О других ступенях говорят настройки. */
export function Ready({ hero, open, onOpen }: { hero: HeroView; open: boolean; onOpen: (v: boolean) => void }) {
  const { go } = useApp();
  const id = useId();
  const { tone, title, text, groups } = gateText(hero, gate(kitFor(hero), hero.answers));
  const mark = TONES[tone];
  const more = groups.length > 0;
  const row = (c: Check) => {
    const line = gateLine(hero, c);
    // Не спрашивали — раскрывать нечего: открываем характеристику сверху, там кнопка проверки.
    return (
      <li key={c.id}><button type="button" onClick={() => go({ at: 'hero', id: hero.id, stat: c.stat, ...(hero.answers[c.id] ? { check: c.id } : {}) })}>
        <span className="pr-gate-line"><b>{line.title}</b>{line.tag && <> <em className="pr-tag">{line.tag}</em></>}<span>{line.text}</span></span><small>{STAT_NAMES[c.stat]}</small><Icon name="chevronRight" className="pr-chevron" />
      </button></li>
    );
  };
  return (
    <section className="pr-gate">
      <div className="pr-gate-head">
        <span className={`pr-mark is-${mark.tone}`}><Icon name={mark.icon} /></span>
        {/* Кнопка внутри заголовка, а не наоборот: иначе программа чтения экрана заголовка не видит. Нажимается вся шапка. */}
        <div><h2>{more ? <button type="button" aria-expanded={open} aria-controls={open ? `${id}-list` : undefined} aria-describedby={`${id}-text`} onClick={() => onOpen(!open)}>{title}</button> : title}</h2><p id={`${id}-text`}>{text}</p></div>
        {more && <Icon name={open ? 'chevronUp' : 'chevronDown'} className="pr-chevron" />}
      </div>
      {more && open && <div className="pr-gate-list" id={`${id}-list`}>{groups.map((g) => <div key={g.name}><h3 id={`${id}-${g.name}`}>{T.ready.groups[g.name]}</h3><ul aria-labelledby={`${id}-${g.name}`}>{g.rows.map(row)}</ul></div>)}</div>}
    </section>
  );
}
