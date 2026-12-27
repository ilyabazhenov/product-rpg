import { useEffect, useRef, useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { placeName } from '../../core/files.ts';
import { isPending, objectionTo } from '../../core/accepted.ts';
import type { Answer, Flaw } from '../../core/types.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Proofs } from './Proofs.tsx';
import { byRank, proofOf, rankTag, rankWhy } from '../proofs.ts';
import { Findings } from './Findings.tsx';
import { T } from '../texts.ts';

/** Сколько исключений видно сразу, если ниже на экране есть чем заняться. */
const FEW = 3;

function Row({ hero, flaw, waiting, answer, first, lead }: { hero: HeroView; flaw: Flaw; waiting: boolean; answer: Answer | undefined; first: boolean; lead: boolean }) {
  const [open, setOpen] = useState(first && lead);
  const box = useRef<HTMLLIElement>(null);
  // Первую решили — раскрываем следующую. Задание ушло в работу — сворачиваем, но начатую причину не выбрасываем.
  useEffect(() => { if (first && lead) setOpen(true); }, [first, lead]);
  useEffect(() => { if (!first && !box.current?.querySelector('form')) setOpen(false); }, [first]);
  const said = answer && objectionTo(hero, answer, flaw);
  const rank = rankTag(flaw);
  // Что случилось с человеком. Почему важность такая, сказано у самой проверки.
  const [story] = rankWhy(flaw);
  return (
    <li ref={box} className={open ? 'is-open' : ''}>
      <button type="button" className="pr-flaw" aria-expanded={open} onClick={() => setOpen(!open)}>
        {waiting && <span className="pr-mark"><Icon name="todo" /></span>}
        <span className="pr-flaw-main"><span className={open ? undefined : 'pr-answer-why'}>{!waiting && <><em className={`pr-tag ${rank.bad ? 'is-bad' : ''}`}>{rank.word}</em> </>}{flaw.what}</span>{!open && <code>{placeName(flaw)}</code>}{!open && said && isPending(said) && <span className="pr-notes"><em className="pr-tag">{T.stat.objected}</em></span>}</span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} className="pr-chevron" />
      </button>
      {open && (answer ? <>{story && <p className="pr-flaw-story">{story}</p>}<Findings hero={hero} answer={answer} list={[flaw]} bare /></> : <Proofs hero={hero} own={false} list={[{ ...proofOf(flaw), note: '' }]} />)}
    </li>
  );
}

/** Найденные исключения по одному: что не так и где. `waiting` — их сейчас перепроверяют, поэтому знак нейтральный. С `answer` о каждом можно решить: принять или исправить. `first` — первое сразу раскрыто: то, где агент ждёт ответа, иначе самое важное. */
export function Flaws({ hero, list, waiting = false, answer, first = false }: { hero: HeroView; list: readonly Flaw[]; waiting?: boolean; answer?: Answer; first?: boolean }) {
  const [all, setAll] = useState(false);
  const long = !waiting && list.length > FEW + 1;
  const asks = (f: Flaw): boolean => { const o = answer && objectionTo(hero, answer, f); return o !== undefined && isPending(o); };
  const sorted = byRank(list).sort((a, b) => Number(asks(b)) - Number(asks(a)));
  const shown = long && !all ? sorted.slice(0, FEW) : sorted;
  return (
    <>
      <ul className="pr-flaws">{shown.map((f, i) => <Row key={`${f.file}:${f.line}:${f.what}`} hero={hero} flaw={f} waiting={waiting} answer={answer} first={first} lead={i === 0} />)}</ul>
      {long && <Button variant="ghost" size="sm" className="pr-flaws-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? T.stat.hide : T.quest.allFlaws(list.length)}</Button>}
    </>
  );
}
