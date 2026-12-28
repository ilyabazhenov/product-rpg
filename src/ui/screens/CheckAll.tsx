import { useCallback, useEffect, useRef, useState } from 'react';
import type { BatchView, Effort } from '../../contract/state.ts';
import { kitOf } from '../../core/checks.ts';
import { mayRead } from '../../core/consent.ts';
import { needs } from '../../core/quest.ts';
import { messageOf, useApp, useHero, useLook } from '../app.ts';
import { jobOf, lastBy, modelName, plural, usualCheck } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Check, Consent, Head } from '../parts/common.tsx';
import { Back } from '../parts/HeroFrame.tsx';
import { effortProblem, firstEffort, RunnerPicker, vendorOf } from '../parts/RunnerPicker.tsx';
import { WaitLine } from '../parts/Waits.tsx';
import { Works } from '../parts/Works.tsx';
import { T } from '../texts.ts';

const B = T.batch;

/** Проверить разом всё, что сделано. Что войдёт, решают сценарии: окно файлов не видит. */
export function CheckAll({ id }: { id: string }) {
  const { state, go, ask } = useApp();
  const hero = useHero(id)!;
  const [view, setView] = useState<BatchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [other, setOther] = useState<Effort | null>(null);
  const [agreed, setAgreed] = useState(false);
  const starting = state.waits.some((w) => w.kind === 'start');
  useLook(true);
  const last = useRef(0);
  const read = useCallback(async (): Promise<void> => {
    const n = last.current += 1;
    try { const v = await window.prpg.call('batchOf', id, picked); if (n === last.current) { setView(v); setError(null); } } catch (e) { if (n === last.current) setError(messageOf(e)); }
  }, [id, picked]);
  // Код меняют и при открытом экране: место то же, а «код не менялся» уже неправда.
  const seen = JSON.stringify(hero.tasks.map((q) => [q.id, q.state, q.works.map((w) => w.path)]));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let gone = false;
    // Следующий вопрос — после ответа: у большого проекта он дольше восьми секунд, и прежний отбрасывался бы всегда.
    const again = async (): Promise<void> => { await read(); if (!gone) timer = setTimeout(() => void again(), 8_000); };
    void again();
    return () => { gone = true; if (timer) clearTimeout(timer); last.current += 1; };
  }, [read, seen]);
  // Пока снимали код, могли уйти с экрана: обратно не тянем.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  const titled = <X extends { quest: string }>(list: readonly X[]) => list.flatMap((x) => { const q = hero.tasks.find((t) => t.id === x.quest); return q ? [{ ...x, q }] : []; });
  const ready = titled((view?.ready ?? []).map((quest) => ({ quest })));
  const apart = titled(view?.apart ?? []);
  const chosen = ready.filter((x) => !off.has(x.quest));
  const asks = ready.some(({ q }) => needs(kitOf(hero.type), q).judge);
  const by = asks ? other ?? lastBy(hero) ?? state.settings.last : null;
  const known = by === null || mayRead(hero, by.runner);
  const usual = by && usualCheck(state.heroes, by);
  const job = jobOf(state.jobs, id);
  const why = job && job.kind !== 'recheck' ? T.quest.busy : chosen.length === 0 ? B.needOne : !asks ? null : by === null ? T.assess.needModel : effortProblem(state, by) ?? (!known && !agreed ? T.assess.needConsent : null);
  const start = async (): Promise<void> => {
    if (await ask('checkAll', id, chosen.map((x) => x.quest), view!.place!, by, agreed || known) && here.current) go({ at: 'hero', id, tab: 'quests' });
  };
  // Выбор виден сразу, а список под ним ещё от прежнего места: пока не пришёл новый, проверять нечего. Место пропало — остаёмся на том, что назвали сценарии.
  const place = view?.places.some((w) => w.path === picked) ? picked : view?.place ?? null;
  const moving = view !== null && place !== view.place;
  const reasons = [...new Set(apart.map((x) => x.why))];
  return (
    <main className="pr-form">
      <Back />
      <div><h2 className="pr-title">{B.title}</h2>{ready.length > 0 && <p className="pr-muted">{view!.places.length === 1 && `${T.quest.seenIn(view!.places[0]!.label)}. `}{B.once}</p>}</div>
      {error !== null && <div className="pr-notice is-bad" role="alert"><Icon name="alert" /><p>{error}</p><Button size="sm" onClick={() => void read()}>{T.add.retry}</Button></div>}
      {!view && error === null && <p className="pr-spinning" role="status"><span className="hx-spin" />{B.looking}</p>}
      {view && view.places.length > 1 && <section><Head title={T.quest.where} /><Works works={view.places} value={place} onPick={setPicked} /></section>}
      {moving && ready.length === 0 && <p className="pr-spinning" role="status"><span className="hx-spin" />{B.looking}</p>}
      {view && !moving && ready.length === 0 && <div className="pr-notice" role="status"><Icon name="info" /><p><b>{B.nothing}</b> {reasons.length === 1 && `${B.apart[reasons[0]!]}. `}{B.nothingText}</p></div>}
      {ready.length > 0 && (
        <section>
          <Head title={B.will} hint={by ? `${T.quest.who} ${modelName(by, state.runners)}${usual ? `, ${B.usual(usual)}` : ''}` : undefined} />
          {ready.map(({ quest, q }) => <Check key={quest} checked={!off.has(quest)} disabled={starting} onChange={(on) => setOff((was) => { const now = new Set(was); if (on) now.delete(quest); else now.add(quest); return now; })}>{q.plan.title}</Check>)}
        </section>
      )}
      {ready.length > 0 && (other ?? (asks && by === null)) && <div className="pr-sub"><RunnerPicker value={other ?? firstEffort(state)} onChange={(e) => { if (e.runner !== other?.runner) setAgreed(false); setOther(e); }} /></div>}
      {ready.length > 0 && by && !known && <Consent hero={hero} vendor={vendorOf(state, by.runner)} checked={agreed} onChange={setAgreed} />}
      {apart.length > 0 && <section><Head title={B.rest} /><ul className="pr-apart">{apart.map(({ quest, q, why: x }) => <li key={quest} className="pr-check"><span /><b>{q.plan.title}</b><p>{B.apart[x]}</p></li>)}</ul></section>}
      {ready.length > 0 && (
        <div className="pr-foot">
          <Button variant="primary" disabled={why !== null || starting || moving} onClick={() => void start()}>{B.start(plural(chosen.length, ...T.armory.taskForms))}</Button>
          {starting ? <WaitLine kind="start">{B.taking}</WaitLine> : moving ? <p className="pr-spinning" role="status"><span className="hx-spin" />{B.looking}</p> : <>{asks && (other ? <Button variant="ghost" onClick={() => { setOther(null); setAgreed(false); }}>{T.cancel}</Button> : <Button variant="ghost" onClick={() => setOther(by ?? firstEffort(state))}>{T.quest.other}</Button>)}<small>{why ?? (asks ? B.cost(chosen.length) : B.free)}</small></>}
        </div>
      )}
    </main>
  );
}
