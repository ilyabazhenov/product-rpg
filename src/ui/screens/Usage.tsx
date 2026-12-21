import { useEffect, useRef, useState } from 'react';
import type { HeroView } from '../../contract/state.ts';
import { EMPTY_USAGE, USAGE_TEXT, usageErrors, type Usage as Data } from '../../core/usage.ts';
import { useApp } from '../app.ts';
import { calendar, isoDay, plural } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Field, TextInput } from '../kit/Field.tsx';
import { Check } from '../parts/common.tsx';
import { T } from '../texts.ts';

const U = T.usage;
type Num = 'weeks' | 'active' | 'paid' | 'started' | 'returned';
type Form = { [K in keyof Data]: Data[K] extends boolean ? boolean : string };
const NUMS: readonly Num[] = ['weeks', 'active', 'paid', 'started', 'returned'];

const toForm = (u: Data): Form => ({ ...u, ...(Object.fromEntries(NUMS.map((k) => [k, u[k] === null ? '' : String(u[k])])) as Record<Num, string>), at: u.at ?? isoDay(Date.now()), due: u.due ?? '' });
/** Пусто — «не знаю». Не число — NaN: о нём скажет проверка формы. */
const num = (s: string): number | null => (s.trim() === '' ? null : /^\d+$/.test(s.replace(/\s/g, '')) ? Number(s.replace(/\s/g, '')) : NaN);
/** Спрятанные поля не сохраняем: они отвечали бы за человека, который их не видит. */
function toData(f: Form): Data {
  const them = (s: string): number | null => (f.own ? null : num(s));
  const n = { weeks: f.own ? num(f.weeks) : null, active: them(f.active), paid: f.free ? null : them(f.paid), started: them(f.started), returned: them(f.returned) };
  const any = Object.values(n).some((x) => x !== null);
  return { own: f.own, free: !f.own && f.free, ...n, at: any && f.at ? f.at : null, from: any ? f.from.trim() : '', goal: f.goal.trim(), due: f.due || null, result: f.result.trim() };
}

function line(u: Data): string {
  const n = [
    u.own ? U.own : null, u.weeks === null ? null : U.weeksOf(u.weeks), u.active === null ? null : U.people(plural(u.active, 'человек', 'человека', 'человек')), u.paid === null ? null : U.payments(plural(u.paid, 'оплата', 'оплаты', 'оплат')),
    u.free ? U.free : null, u.goal ? `${U.goal.toLowerCase()} — ${u.goal}` : null,
  ].filter((x): x is string => x !== null);
  const text = n.length > 0 ? n.join(', ') : U.little;
  return `${text[0]!.toUpperCase()}${text.slice(1)}. ${u.at ? U.saidAt(calendar(u.at)) : U.said}`;
}

/** Чего в коде нет: сколько людей пользуются, возвращаются и платят. Свёрнуто — одна строка. */
export function Usage({ hero, open, onOpen }: { hero: HeroView; /** 0 — свёрнута; каждое новое нажатие «Изменить» увеличивает число и возвращает к форме. */ open: number; onOpen: (v: boolean) => void }) {
  const box = useRef<HTMLElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    box.current?.querySelector<HTMLElement>(open ? 'input' : 'button')?.focus();
    box.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  const fresh = hero.level.stats.use.level === null;
  return (
    <section ref={box} className={`pr-known ${open ? '' : 'is-closed'}`} aria-label={U.title}>
      {open ? <Edit hero={hero} onDone={() => onOpen(false)} /> : (
        <><div><h3>{U.title}</h3><p className="pr-muted">{hero.usage ? line(hero.usage) : U.invite}{hero.usage && fresh ? ` ${U.waits}` : ''}</p></div><Button size="sm" onClick={() => onOpen(true)}>{hero.usage ? U.edit : U.fill}</Button></>
      )}
    </section>
  );
}

function Edit({ hero, onDone }: { hero: HeroView; onDone: () => void }) {
  const { ask } = useApp();
  const [f, setF] = useState<Form>(() => toForm(hero.usage ?? EMPTY_USAGE));
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const set = (p: Partial<Form>): void => setF((x) => ({ ...x, ...p }));
  const data = toData(f);
  const errors = usageErrors(data, Date.now());
  const input = (k: Num | 'at' | 'due' | 'from' | 'goal' | 'result', label: string, hint?: string) => (
    <Field label={label} {...(hint ? { hint } : {})} {...(tried && errors[k] ? { error: errors[k] } : {})}>
      {({ id, describedBy, invalid }) => <TextInput id={id} aria-describedby={describedBy} invalid={invalid} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} {...(k === 'at' || k === 'due' ? { type: 'date' } : k === 'from' || k === 'goal' || k === 'result' ? { maxLength: USAGE_TEXT } : { inputMode: 'numeric' as const, maxLength: 13 })} />}
    </Field>
  );
  const save = async (): Promise<void> => {
    setTried(true);
    if (Object.keys(errors).length > 0) { requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    if (await ask('saveUsage', hero.id, data)) onDone();
  };
  const late = f.result !== '' || (f.due !== '' && f.due < isoDay(Date.now()));
  return (
    <form ref={form} noValidate onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone(); } }}>
      <h3>{U.title}</h3>
      <p className="pr-muted">{U.about}</p>
      <Check checked={f.own} onChange={(own) => set({ own })} hint={U.ownHint}>{U.ownLabel}</Check>
      {f.own ? input('weeks', U.weeks, U.weeksHint) : (
        <>
          <div className="pr-known-grid">{input('active', U.active, U.activeHint)}{!f.free && input('paid', U.paid, U.paidHint)}</div>
          <div className="pr-known-grid">{input('started', U.started)}{input('returned', U.returned)}</div>
          <Check checked={f.free} onChange={(free) => set({ free })}>{U.freeLabel}</Check>
        </>
      )}
      <div className="pr-known-grid">{input('at', U.at)}{input('from', U.from, U.fromHint)}</div>
      <div className="pr-known-grid">{input('goal', U.goal, U.goalHint)}{input('due', U.due)}</div>
      {late && input('result', U.result)}
      <div className="pr-row"><Button size="sm" variant="primary" type="submit">{T.save}</Button><Button size="sm" variant="ghost" onClick={onDone}>{T.cancel}</Button></div>
    </form>
  );
}
