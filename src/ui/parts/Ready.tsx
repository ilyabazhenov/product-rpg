import type { HeroView } from '../../contract/state.ts';
import { kitFor, needed } from '../../core/checks.ts';
import { STAGE_NAMES } from '../../core/names.ts';
import { useApp } from '../app.ts';
import { plural } from '../format.ts';
import { Icon } from '../kit/Icon.tsx';
import { T } from '../texts.ts';
import { Head } from './common.tsx';

const R = T.ready;

/** Готовность для себя, для своих и для всех. Строка открывает задания своей ступени, а ступень выше выбранной — настройки. */
export function Ready({ hero }: { hero: HeroView }) {
  const { go } = useApp();
  return (
    <section>
      <Head title={R.title} hint={T.hero.level} />
      <ul className="pr-stats pr-ready">
        {hero.ready.map((r) => {
          // Выше выбранной ступени заданий нет: туда ведёт её смена.
          const above = !needed({ from: r.stage }, hero.stage);
          const more = above ? kitFor({ type: hero.type, stage: r.stage }).checks.filter((c) => !needed(c, hero.stage)) : [];
          const blank = above && more.every((c) => !hero.answers[c.id]);
          const on = r.level === null || blank ? 0 : Math.floor(r.level / 10);
          return (
            <li key={r.stage}><button type="button" onClick={() => go(above ? { at: 'tune', id: hero.id } : { at: 'hero', id: hero.id, tab: 'quests', stage: r.stage })}>
              <b>{STAGE_NAMES[r.stage]}{!blank && r.wounds.length > 0 && <Icon name="alert" size={14} label={T.hero.wound} />}</b><strong>{blank ? '–' : r.level ?? '–'}</strong>
              <span className="pr-bar" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < on ? 'is-on' : ''} />)}</span>
              <Icon name="chevronRight" /><span>{r.stage === hero.stage && `${R.yours} `}{blank ? R.ahead(plural(more.length, ...R.checks)) : r.open === 0 ? R.done(r.total) : R.open(r.open, r.total)}</span>
            </button></li>
          );
        })}
      </ul>
    </section>
  );
}
