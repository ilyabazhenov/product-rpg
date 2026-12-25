import type { HeroView } from '../../contract/state.ts';
import { kitOf } from '../../core/checks.ts';
import type { FocusRow } from '../../core/focus.ts';
import type { QuestPlan } from '../../core/quest.ts';
import type { Flaw } from '../../core/types.ts';
import { useApp, useShow } from '../app.ts';
import { jobOf, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { gains, reasonOf, shelfOf, type Offer, type Rows } from '../lines.ts';
import { T } from '../texts.ts';
import { Gain, Head } from './common.tsx';
import { Trifles } from './Findings.tsx';

const F = T.focus;

/** Задание строкой. `quiet` — без знака тревоги: браться за него отдельно не нужно. */
export function QuestRow({ plan, text, tags, onOpen, quiet = false }: { plan: QuestPlan; text: string; tags: string[]; onOpen: () => void; quiet?: boolean }) {
  const g = quiet ? '' : gains(plan);
  const bad = !quiet && shelfOf(plan) === 'critical';
  return (
    <li><button type="button" onClick={onOpen}>
      <span className={`pr-mark ${bad ? 'is-bad' : ''}`}><Icon name={bad ? 'alert' : 'todo'} label={bad ? (plan.wound ? T.hero.wound : T.stat.ranks.critical) : undefined} /></span>
      <span className="pr-answer-main"><b>{plan.title}</b><span>{text}</span>{tags.length > 0 && <span className="pr-notes">{tags.map((t) => <em key={t} className="pr-tag">{t}</em>)}</span>}</span>{g && <Gain>{g}</Gain>}<Icon name="chevronRight" className="pr-chevron" />
    </button></li>
  );
}

/** Строки отобранного. Задания на место нет — строка ведёт на саму проверку. */
function List({ hero, rows, quiet = false }: { hero: HeroView; rows: readonly (FocusRow & Partial<Offer>)[]; quiet?: boolean }) {
  const { go } = useApp();
  const show = useShow();
  const open = ({ plan, link }: FocusRow) => (): void => {
    const check = plan.checks[0]!;
    if (link) go({ at: 'hero', id: hero.id, stat: kitOf(hero.type).get(check)!.stat, check }); else void show(hero, 'showQuest', plan.key);
  };
  const text = (r: FocusRow): string => (r.marks.includes('blank') ? F.blank : `${r.size > 1 ? `${plural(r.size, ...F.places)}. ` : ''}${reasonOf(r.plan)}`);
  return <ul className="pr-quests">{rows.map((r) => <QuestRow key={r.plan.key} plan={r.plan} text={text(r)} quiet={quiet || r.marks.includes('blank')} tags={[...r.marks.map((m) => F.marks[m]), ...(r.draft ? [T.hero.draft] : [])]} onOpen={open(r)} />)}</ul>;
}

/** Предложение выбрать: сам список программа не перетасовывает. */
function Choose({ hero, title, text, act }: { hero: HeroView; title: string; text: string; act: string }) {
  const { state, ask } = useApp();
  const c = hero.choice;
  const can = c !== null && !jobOf(state.jobs, hero.id);
  const done = hero.focus?.by === 'model';
  return (
    <div className="pr-notice">{done ? <span className="pr-mark is-ok"><Icon name="check" /></span> : <Icon name="info" />}
      <p><b>{title}</b>{text && ` ${text}`}{can && ` ${F.asks(plural(c.asks, ...T.hero.askForms))}`}{can && c.note && ` ${F.failed(c.note.replace(/\.$/, ''))}`}</p>
      {can && <Button size="sm" onClick={() => void ask('pickFocus', hero.id)}>{act}</Button>}</div>
  );
}
/** Ждёт ли героя первый выбор: он же узнаёт важность старых находок, и отдельно о ней не спрашиваем. */
export const unpicked = (hero: HeroView): boolean => hero.focus?.by === 'rules' && hero.choice !== null;

/** Что исправить первым и что критично сверх того. `own` — ступень самого героя: на чужой счёт отобранного был бы не о том, что видно. */
export function FocusList({ hero, rows, own, after }: { hero: HeroView; rows: Rows; own: boolean; /** Критичного нет, а первой версии ещё не было: сначала выпуск. */ after: boolean }) {
  const { state } = useApp();
  const f = hero.focus;
  if (!f) return null;
  const busy = jobOf(state.jobs, hero.id) !== undefined;
  const done = own && f.by === 'model' && f.left === 0;
  const hint = f.left === f.picked ? F.picked(f.picked, f.of, f.by === 'model') : F.left(f.left, f.picked);
  return (
    <>
      {own && !busy && unpicked(hero) && <Choose hero={hero} title={F.never} text={F.neverText(plural(hero.choice!.of, ...F.spots))} act={F.pick} />}
      {done && <Choose hero={hero} title={f.picked === 0 ? F.calm : F.done} text={rows.aside.length > 0 && rows.critical.length === 0 ? F.doneText : ''} act={F.next} />}
      {rows.top.length > 0 && <section><Head title={after ? F.after : F.title} hint={own ? hint : undefined} /><List hero={hero} rows={rows.top} /></section>}
      {rows.critical.length > 0 && <section><Head title={F.critical} hint={F.criticalHint} /><List hero={hero} rows={rows.critical} /></section>}
    </>
  );
}

/** Всё, за что отдельно браться не стоит: остальные места и мелочи. */
export function Aside({ hero, rows, small }: { hero: HeroView; rows: readonly FocusRow[]; small: readonly Flaw[] }) {
  if (rows.length === 0) return <Trifles hero={hero} list={small} />;
  return (
    <details className="pr-fold pr-later">
      <summary>{F.aside(rows.reduce((n, r) => n + Math.max(1, r.size), 0))}</summary>
      <p className="pr-muted">{F.asideText}</p>
      <List hero={hero} rows={rows} quiet />
      <Trifles hero={hero} list={small} />
    </details>
  );
}
