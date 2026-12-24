import { useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { placeName } from '../../core/files.ts';
import type { Flaw } from '../../core/types.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Proofs } from './Proofs.tsx';
import { harmText } from '../proofs.ts';
import { T } from '../texts.ts';

/** Сколько исключений видно сразу, если ниже на экране есть чем заняться. */
const FEW = 3;

function Row({ hero, flaw, waiting }: { hero: HeroView; flaw: Flaw; waiting: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" className="pr-flaw" aria-expanded={open} onClick={() => setOpen(!open)}>
        {waiting && <span className="pr-mark"><Icon name="todo" /></span>}
        <span className="pr-flaw-main"><span className={open ? undefined : 'pr-answer-why'}>{flaw.what}</span>{!open && <code>{placeName(flaw)}</code>}</span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} className="pr-chevron" />
      </button>
      {open && <Proofs hero={hero} own={false} list={[{ kind: 'quote', file: flaw.file, ...(flaw.line ? { line: flaw.line } : {}), quote: flaw.quote, ...(flaw.place ? { place: flaw.place } : {}), status: 'verified', harm: harmText(flaw) }]} />}
    </li>
  );
}

/** Найденные исключения по одному: что не так и где. `waiting` — их сейчас перепроверяют, поэтому знак нейтральный. */
export function Flaws({ hero, list, waiting = false }: { hero: HeroView; list: readonly Flaw[]; waiting?: boolean }) {
  const [all, setAll] = useState(false);
  const long = !waiting && list.length > FEW + 1;
  const shown = long && !all ? list.slice(0, FEW) : list;
  return (
    <>
      <ul className="pr-flaws">{shown.map((f) => <Row key={`${f.file}:${f.line}:${f.what}`} hero={hero} flaw={f} waiting={waiting} />)}</ul>
      {long && <Button variant="ghost" size="sm" className="pr-flaws-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? T.stat.hide : T.quest.allFlaws(list.length)}</Button>}
    </>
  );
}
