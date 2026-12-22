import { useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { kitOf } from '../../core/checks.ts';
import { useApp, useShow } from '../app.ts';
import { Button } from '../kit/Button.tsx';
import { inWork } from '../../core/quest.ts';
import { Gain, Head, Proof } from '../parts/common.tsx';
import { Figure, hueOf, lookOf } from '../parts/Figure.tsx';
import { T } from '../texts.ts';

const L = T.lessons;
const DEALT = 3;

export function Lessons({ hero }: { hero: HeroView }) {
  const { state } = useApp();
  const show = useShow();
  const [all, setAll] = useState(false);
  if (hero.lessons.length === 0) return <Proof mood="unknown" quiet><h3>{L.title}</h3><p>{hero.noLessons}</p></Proof>;
  return (
    <>
      <div><Head title={L.title} /><p className="pr-muted">{L.text}</p></div>
      <ul className="pr-lessons">
        {(all ? hero.lessons : hero.lessons.slice(0, DEALT)).map((l) => {
          const teacher = state.heroes.find((h) => h.id === l.teacher);
          const mine = hero.tasks.some((q) => inWork(q) && q.lesson?.teacher === l.teacher && q.lesson.check === l.check);
          return (
            <li key={l.key}>
              {teacher && <span className="pr-lesson-pic" style={hueOf(teacher.hue)}><Figure look={lookOf(teacher)} crop="-26 -34 290 190" /></span>}
              <div><small>{L.by(l.teacherName)} · {kitOf(hero.type).names[l.stat]}</small><h3>{l.title}</h3><p>{L.proof}: {l.why}</p>
                <div className="pr-row">{(l.gain > 0 || l.wound) && <Gain>{l.wound ? L.heal : `${kitOf(hero.type).names[l.stat]} ${L.gain(l.gain)}`}</Gain>}<Button size="sm" onClick={() => void show(hero, 'showLesson', l.key)}>{L.learn}</Button>{mine && <em className="pr-tag">{T.hero.working}</em>}</div></div>
            </li>
          );
        })}
      </ul>
      {!all && hero.lessons.length > DEALT && <Button variant="ghost" size="sm" onClick={() => setAll(true)}>{L.all(hero.lessons.length)}</Button>}
    </>
  );
}
