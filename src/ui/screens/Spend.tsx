import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { SpendRun } from '../../contract/state.ts';
import { priceAt, PRICES_AT, serviceOf, type Price } from '../../core/prices.ts';
import { groupBy, totalOf } from '../../core/spend.ts';
import { decimal } from '../../lang/index.ts';
import { messageOf, useApp } from '../app.ts';
import { dated, modelName, tokensText } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Head } from '../parts/common.tsx';
import { dayName, lastDays, priceNumber, purseOf, runsText, sumText, tickText, ticksOf, whyText, withoutText, type Counted, type Day, type Metric, type Purse } from '../spend.ts';
import { T } from '../texts.ts';

const S = T.spend;
const P = S.price;

function Seg<V extends string>({ label, value, options, onPick }: { label: string; value: V; options: Readonly<Record<V, string>>; onPick: (v: V) => void }) {
  return <div className="hx-seg" role="group" aria-label={label}>{(Object.keys(options) as V[]).map((v) => <button key={v} type="button" aria-pressed={v === value} className={v === value ? 'is-on' : ''} onClick={() => onPick(v)}>{options[v]}</button>)}</div>;
}

const lineOf = (d: Day): string => [sumText(d.total, d.runs), runsText(d.total.runs), d.total.tokens > 0 ? tokensText(d.total.tokens) : ''].filter(Boolean).join(', ');

/** Тридцать столбиков, один ряд. В фокус попадает один, дальше ходят стрелками. */
function Chart({ days, metric, onPick }: { days: readonly Day[]; metric: Metric; onPick: (day: string) => void }) {
  const valueOf = (d: Day): number => (metric === 'usd' ? d.total.usd ?? 0 : d.total.tokens);
  const ticks = ticksOf(Math.max(...days.map(valueOf)));
  const top = ticks.at(-1)!;
  const [at, setAt] = useState(days.length - 1);
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent): void => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: days.length - 1 }[e.key];
    if (to === undefined || !days[to]) return;
    e.preventDefault();
    setAt(to);
    ref.current?.querySelectorAll('button')[to]?.focus();
  };
  return (
    <div className="pr-spend-chart">
      <div className="pr-spend-plot" ref={ref} role="group" aria-label={S.chart} onKeyDown={move}>
        {ticks.map((t) => <span key={t} className="pr-spend-tick" aria-hidden="true" style={{ bottom: `${(t / top) * 100}%` }}><i>{tickText(t, metric)}</i></span>)}
        {days.map((d, i) => {
          const v = valueOf(d);
          const text = d.runs.length > 0 ? lineOf(d) : S.none;
          // Подсказка у края графика прижата к нему, иначе её срезало бы.
          return (
            <button key={d.day} type="button" tabIndex={i === at ? 0 : -1} aria-label={`${dayName(d.day)}: ${text}`} aria-disabled={d.runs.length === 0} data-tip={`${dayName(d.day)}\n${text}`} data-tip-side="top" data-tip-align={i < 10 ? 'start' : i > 19 ? 'end' : undefined}
              onFocus={() => setAt(i)} onClick={() => { if (d.runs.length > 0) onPick(d.day); }}>
              {v > 0 ? <b style={{ height: `${(v / top) * 100}%` }} /> : d.runs.length > 0 && d.total.usd === null && <b className="is-unknown" />}
            </button>
          );
        })}
      </div>
      <div className="pr-spend-axis" aria-hidden="true"><span>{dayName(days[0]!.day)}</span><span>{dayName(days[15]!.day)}</span><span>{dayName(days.at(-1)!.day)}</span></div>
    </div>
  );
}

const shown = (n: number | undefined): string => (n === undefined ? '' : decimal(String(n)));
/** Своя цена модели. Начинаем с той, по которой считаем сейчас. */
function PriceForm({ host, model, now, blind, onClose }: { host: string; model: string; now: Price | undefined; blind: boolean; onClose: () => void }) {
  const service = serviceOf(host);
  const start = now ?? (service && priceAt(service, model, Date.now())) ?? undefined;
  const [text, setText] = useState({ input: shown(start?.input), cached: shown(start?.cached), output: shown(start?.output) });
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { ref.current?.querySelector('input')?.focus({ preventScroll: true }); ref.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const same = text.cached.trim() === '';
  const [input, cached, output] = [priceNumber(text.input), same ? null : priceNumber(text.cached), priceNumber(text.output)];
  const wrong = { input: input === null, cached: !same && cached === null, output: output === null };
  const save = async (price: Price | null): Promise<void> => {
    setBusy(true); setError(null);
    try { await window.prpg.call('setPrice', host, model, price); onClose(); } catch (e) { setError(messageOf(e)); setBusy(false); }
  };
  const send = (): void => {
    setTried(true);
    if (wrong.input || wrong.cached || wrong.output) return;
    void save({ input: input!, ...(cached === null ? {} : { cached }), output: output! });
  };
  return (
    <form ref={ref} className="pr-spend-form" aria-label={P.title(model)} onSubmit={(e) => { e.preventDefault(); send(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <b>{P.title(model)}</b>
      <div className="pr-spend-fields">
        {(['input', 'cached', 'output'] as const).map((k) => (
          <Field key={k} label={P[k]} {...(tried && wrong[k] ? { error: P.bad } : {})}>
            {({ id, describedBy, invalid }) => <TextInput id={id} aria-describedby={describedBy} invalid={invalid} inputMode="decimal" maxLength={12} placeholder={k === 'cached' ? P.same : undefined} value={text[k]} onChange={(e) => setText({ ...text, [k]: e.target.value })} />}
          </Field>
        ))}
      </div>
      <small>{blind && cached !== null && cached !== input ? P.blind : P.all}</small>
      {error !== null && <p className="pr-api-error" role="alert"><Icon name="alert" size={16} /><span>{error}</span></p>}
      <div className="pr-row"><Button type="submit" size="sm" variant="primary" disabled={busy}>{P.save}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>{T.cancel}</Button>{now && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(null)}>{P.drop}</Button>}</div>
    </form>
  );
}

const priceKey = (r: SpendRun): string => `${r.host}\n${r.model}`;
function DayRow({ day, runs, blind, metric, open, onOpen }: { day: string; runs: readonly SpendRun[]; /** Узлы и модели, у которых сервис хоть раз промолчал о кэше: цена действует на все дни. */ blind: ReadonlySet<string>; metric: Metric; open: boolean; onOpen: () => void }) {
  const { state } = useApp();
  const [editing, setEditing] = useState<string | null>(null);
  const total = totalOf(runs);
  const money = sumText(total, runs);
  const tokens = total.tokens > 0 ? tokensText(total.tokens) : '';
  const sub = [[runsText(total.runs), metric === 'usd' ? tokens : money].filter(Boolean).join(', '), metric === 'usd' ? whyText(runs) : ''].filter(Boolean).join('. ');
  const rows = groupBy(runs, (r) => `${r.hero.id}\n${r.runner}\n${r.model}`);
  const priced = groupBy(runs.filter((r) => r.host), priceKey);
  return (
    <li id={`spend-${day}`} className={open ? 'is-open' : ''}>
      <button type="button" aria-expanded={open} onClick={onOpen}>
        <span className="pr-spend-main"><b>{dayName(day)}</b><small>{sub}</small></span>
        <span className={`pr-spend-sum ${metric === 'usd' && total.usd === null ? 'is-none' : ''}`}>{metric === 'usd' ? money : tokensText(total.tokens, false)}</span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} className="pr-chevron" />
      </button>
      {open && (
        <div className="pr-spend-more">
          <table>
            <tbody>
              {rows.map(([key, list]) => {
                const t = totalOf(list);
                const { hero, runner, model } = list[0]!;
                const name = `${hero.name ?? S.nameless}${hero.removed ? ` (${S.removed})` : ''}`;
                const cells = [t.tokens > 0 ? tokensText(t.tokens, false) : '–', sumText(t, list)];
                return <tr key={key}><td>{[name, runsText(t.runs), runner ? modelName({ runner, model, effort: '' }, state.runners) : null].filter(Boolean).join(', ')}</td>{(metric === 'usd' ? cells : cells.reverse()).map((c, i) => <td key={i}>{c}</td>)}</tr>;
              })}
            </tbody>
          </table>
          {priced.map(([key, list]) => {
            const { host, model, price } = list[0]!;
            const known = price !== undefined || list.some((r) => r.usd !== null);
            return editing === key ? <PriceForm key={key} host={host!} model={model} now={price} blind={blind.has(key)} onClose={() => setEditing(null)} />
              : <div key={key} className="pr-row"><Button size="sm" onClick={() => setEditing(key)}>{known ? P.change(model) : P.set(model)}</Button></div>;
          })}
        </div>
      )}
    </li>
  );
}

function Missing({ names, again }: { names: readonly (string | null)[]; again: () => void }) {
  if (names.length === 0) return null;
  const few = names.slice(0, 3).map((n) => (n === null ? S.nameless : T.quote(n)));
  return <div className="pr-notice is-bad" role="status"><Icon name="alert" /><p>{S.missing(few.join(', '), names.length - few.length)}</p><Button size="sm" onClick={again}>{S.again}</Button></div>;
}

/** Расход по дням: сколько токенов и сколько это примерно стоит. */
export function Spend({ spent }: { spent: Counted }) {
  const { value, error, again } = spent;
  const [picked, setPicked] = useState<Purse | null>(null);
  const [metric, setMetric] = useState<Metric>('usd');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [jump, setJump] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(-1);
  // Кнопка исчезла — фокус переходит на первый из открытых дней.
  useEffect(() => { if (more >= 0) listRef.current?.querySelectorAll<HTMLElement>(':scope > li > button')[more]?.focus({ preventScroll: true }); }, [more]);
  // День выбрали на графике: показываем его в списке.
  useEffect(() => { if (jump) { document.getElementById(`spend-${jump}`)?.scrollIntoView({ block: 'center' }); setJump(null); } }, [jump]);
  if (error !== null) return <section><Head title={S.title} /><div className="pr-notice is-bad" role="alert"><Icon name="alert" /><p><b>{S.failed}.</b> {error}</p><Button size="sm" onClick={again}>{S.again}</Button></div></section>;
  if (!value) return <section><Head title={S.title} /><p className="pr-spinning" role="status"><span className="hx-spin" />{S.counting}</p></section>;
  const bad = <Missing names={value.missing} again={again} />;
  if (value.runs.length === 0) return <section><Head title={S.title} />{bad}<p className="pr-muted">{S.empty}</p></section>;

  const blind = new Set(value.runs.filter((r) => r.blind).map(priceKey));
  const both = new Set(value.runs.map(purseOf)).size > 1;
  // Открываем там, где был последний расход: записи идут от новых к старым.
  const purse = both && picked ? picked : purseOf(value.runs[0]!);
  const mine = value.runs.filter((r) => purseOf(r) === purse);
  const days = lastDays(mine);
  const recent = days.flatMap((d) => d.runs);
  const total = totalOf(recent);
  const busy = days.filter((d) => (d.total.usd ?? 0) > 0).length;
  const list = groupBy(mine, (r) => r.day);
  const old = list.filter(([d]) => d < days[0]!.day);
  const seen = all ? list : list.slice(0, list.length - old.length);
  const counted = recent.filter((r) => r.cached !== null);
  const input = counted.reduce((n, r) => n + r.input, 0);
  const part = input > 0 ? Math.round((counted.reduce((n, r) => n + Math.min(r.cached!, r.input), 0) / input) * 100) : 0;
  const money = sumText(total, recent);
  const by = total.usd !== null && total.usd > 0 && money !== S.partly && purse === 'subscription' ? S.byPrices : '';
  const without = total.unknown > 0 && total.usd !== null ? withoutText(total.unknown) : '';
  const average = total.usd !== null && busy > 1 ? sumText({ usd: total.usd / busy, low: total.low }, recent) : S.partly;
  const day = dated(`${PRICES_AT}T12:00`);
  return (
    <>
      <section>
        <Head title={S.title} hint={S.period} />
        {bad}
        <div className="pr-spend-tools">
          {both && <Seg label={S.purse} value={purse} options={S.purses} onPick={(p) => { setPicked(p); setOpen(null); setAll(false); setMore(-1); }} />}
          <Seg label={S.metric} value={metric} options={S.metrics} onPick={setMetric} />
        </div>
      </section>
      {recent.length === 0 ? <p className="pr-muted">{S.quiet}</p> : (
        <>
          <div className="pr-spend-total">
            {metric === 'usd'
              ? <><p><strong>{money}</strong> {[by, without].filter(Boolean).join(', ')}</p><p>{[total.tokens > 0 ? tokensText(total.tokens) : '', runsText(total.runs)].filter(Boolean).join(', ')}.{average !== S.partly && ` ${S.average(average)}`}</p></>
              : <><p><strong>{tokensText(total.tokens)}</strong></p><p>{part > 0 && `${S.cached(part)} `}{[runsText(total.runs), [money, by].filter(Boolean).join(' '), without].filter(Boolean).join(', ')}.</p></>}
          </div>
          <Chart key={purse} days={days} metric={metric} onPick={(d) => { setOpen(d); setJump(d); }} />
        </>
      )}
      <section>
        <Head title={S.days} />
        {seen.length > 0 && <ul className="pr-spend-days" ref={listRef}>{seen.map(([d, runs]) => <DayRow key={`${purse}-${d}`} day={d} runs={runs} blind={blind} metric={metric} open={open === d} onOpen={() => setOpen(open === d ? null : d)} />)}</ul>}
        {!all && old.length > 0 && <Button className="pr-spend-earlier" variant="ghost" size="sm" onClick={() => { setAll(true); setMore(list.length - old.length); }}>{S.earlier}</Button>}
      </section>
      <p className="pr-spend-note">{purse === 'subscription' ? S.noteSubscription(day) : S.noteKey(day)} {S.noteStopped}</p>
    </>
  );
}
