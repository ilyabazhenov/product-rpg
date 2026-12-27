import { useEffect, useRef, useState } from 'react';
import type { Effort, HeroView, TaskView, Work } from '../../contract/state.ts';
import { ofProgram } from '../../core/change.ts';
import { kitFor, kitOf, titleOf } from '../../core/checks.ts';
import { mayRead } from '../../core/consent.ts';
import { placeName } from '../../core/files.ts';
import { isBlind } from '../../core/held.ts';
import { levelAfter } from '../../core/levels.ts';
import { unmarked } from '../../core/marks.ts';
import { STAT_NAMES } from '../../core/names.ts';
import { agentMay, needs, plain } from '../../core/quest.ts';
import type { Stat } from '../../core/types.ts';
import { useApp, useAutosave, useHero, useLook, useShow } from '../app.ts';
import { back } from '../places.ts';
import { jobOf, modelName, plural, tilde, time } from '../format.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { askedOf, hasFolder, isDraft, isStale, isTold, rowsOf } from '../lines.ts';
import { CheckCard } from '../parts/CheckCard.tsx';
import { Consent, CopyButton, Head, Proof } from '../parts/common.tsx';
import { Trifles } from '../parts/Findings.tsx';
import { Flaws } from '../parts/Flaws.tsx';
import { Acts, Back, useWide } from '../parts/HeroFrame.tsx';
import { effortProblem, firstEffort, RunnerPicker, vendorOf } from '../parts/RunnerPicker.tsx';
import { flawsOf, foundText, goalFlaws, restOf, uncommittedText } from '../proofs.ts';
import { T } from '../texts.ts';
import { Next } from './HeroCard.tsx';
import { Dispute } from './StatPanel.tsx';

const Q = T.quest;
/** «Безопасность 7 → 9 и без ранения, если засчитаем». */
function Gain({ stat, from, to, healed }: { stat: Stat; from: number | null; to: number; healed: boolean }) {
  const grows = from !== to;
  return <p className="pr-quest-gain">{STAT_NAMES[stat]}{grows && <> <b>{from ?? '?'} → {to}</b></>}{Q.gain(grows, healed)}</p>;
}

function Works({ works, value, onPick, how }: { works: Work[]; value: string | null; onPick: (p: string) => void; /** Кто делает и что будет дальше. */ how: string }) {
  if (works.length === 0) return <div className="pr-muted"><p>{how}</p><p>{Q.noWork}</p></div>;
  return (
    <div className="pr-runners" role="radiogroup" aria-label={Q.where}>
      {works.map((w) => <label key={w.path} className={`pr-runner ${w.path === value ? 'is-on' : ''}`}><input type="radio" name="work" checked={w.path === value} onChange={() => onPick(w.path)} /><span className="pr-runner-main"><b>{w.label}</b><small title={tilde(w.path)}>{tilde(w.path)}</small></span><span className="pr-runner-state">{w.committed ? Q.committed : Q.dirty}</span></label>)}
    </div>
  );
}

/** Что именно перепроверяют. Ответы здесь прежние, поэтому красного нет: исправлено ли, ещё не знаем. */
function Checking({ hero, quest: q }: { hero: HeroView; quest: TaskView }) {
  const found = q.attackId ? 0 : q.plan.checks.reduce((n, c) => n + (hero.answers[c]?.verdict === 'yes' ? 0 : goalFlaws(hero.answers[c], q.goals).flaws.length), 0);
  const row = (key: string, title: string, why: string | undefined, ok = false) => <li key={key}><span className={`pr-mark ${ok ? 'is-ok' : ''}`}><Icon name={ok ? 'check' : 'todo'} label={ok ? T.verdicts.yes : Q.waits} /></span><span className="pr-answer-main"><b>{title}</b><span>{why}</span></span></li>;
  return (
    <section>
      <Head title={Q.what} hint={q.attackId ? undefined : Q.before(found ? plural(found, ...Q.flaws) : null)} />
      {q.attackId ? <ul className="pr-fixes">{row(q.attackId, Q.missed, q.plan.why)}</ul> : q.plan.checks.map((c) => {
        const a = hero.answers[c];
        const { flaws, listed } = goalFlaws(a, q.goals);
        if (flaws.length === 0 || a?.verdict === 'yes') return <ul key={c} className="pr-fixes">{row(c, titleOf(c)!, a?.why, a?.verdict === 'yes')}</ul>;
        return <div key={c}>{(q.plan.checks.length > 1 || !listed) && <div className="pr-checking-name"><b>{titleOf(c)!}</b>{!listed && <p className="pr-muted">{a!.why}</p>}</div>}<Flaws hero={hero} list={flaws} waiting /></div>;
      })}
    </section>
  );
}

export function QuestScreen({ id, quest }: { id: string; quest: string }) {
  const { state, place: here, go, ask, toast } = useApp();
  const hero = useHero(id)!;
  const show = useShow();
  const q = hero.tasks.find((x) => x.id === quest) ?? null;
  const busy = jobOf(state.jobs, id);
  /** Проверка именно этого задания. Другая работа героя читать и править его не мешает. */
  const job = busy?.quest === quest ? busy : undefined;
  const [text, setText] = useState(q?.text ?? '');
  const [work, setWork] = useState<string | null>(null);
  const [other, setOther] = useState<Effort | null>(null);
  const [agreed, setAgreed] = useState(false);
  const starting = state.waits.some((w) => w.kind === 'start');
  const [arguing, setArguing] = useState<string | null>(null);
  const main = useRef<HTMLElement>(null);
  const wide = useWide();
  /** Задание убираем: сохранять набранное уже некуда. */
  const leaving = useRef(false);
  // Кнопка проверки внизу, а ход и итог — вверху: без этого их не видно.
  useEffect(() => { if (q?.state === 'checking' || q?.state === 'failed' || q?.state === 'done') main.current?.scrollTo({ top: 0 }); }, [q?.state]);
  const sent = q?.state === 'sent' || q?.state === 'failed';
  useEffect(() => setArguing(null), [q?.state]);
  // Любое обновление текст не захлопывает: заново решаем, только когда задание перешло дальше. А раскрываем сразу, как в тексте появилось то, чего на экране нет.
  const told = q !== null && isTold(hero, q);
  const [unfolded, setUnfolded] = useState(!told);
  useEffect(() => setUnfolded(!told), [q?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!told) setUnfolded(true); }, [told]);
  /** Каким задание пришло в прошлый раз. Набрали что-то ещё, пока оно начиналось, — набранное не затираем, оно сохранится само. */
  const came = useRef(q?.text ?? '');
  useEffect(() => {
    const [was, now] = [came.current, q?.text ?? ''];
    came.current = now;
    setText((t) => (t === was ? now : t));
  }, [q?.text]);
  const mayEdit = q !== null && q.state !== 'checking' && q.state !== 'done';
  const keep = useAutosave(text, mayEdit ? q.text : text, (v) => (leaving.current ? undefined : ask('editQuest', id, quest, v)));
  // Пока задание в работе, следим за папкой: изменения должны появиться сами.
  useLook(sent);
  if (!q) return null;
  const draft = isDraft(q);
  // Взятое задание могло остаться от ступени выше: проверку ищем среди всех, а уровень оно тогда не двигает.
  const kit = kitOf(hero.type);
  const mine = kitFor(hero);
  const stat = kit.get(q.plan.checks[0]!)!.stat;
  const next = q.attackId || !q.plan.checks.some((c) => mine.get(c)) ? null : levelAfter(mine, stat, hero.answers, q.plan.checks);
  const { level: now, wounds } = hero.level.stats[stat];
  const left = wounds.filter((w) => !q.plan.checks.includes(w));
  // «7 → 7» ничего не обещает. Закроется последняя рана — вещь на герое станет целой и при том же уровне.
  // Исправят только часть мест — ответ останется прежним, и роста не обещаем.
  const part = q.plan.checks.some((c) => goalFlaws(hero.answers[c], q.goals).apart > 0);
  const healed = wounds.length > 0 && left.length === 0;
  const to = q.state !== 'done' && !part && (next !== now || healed) ? next : null;
  /** Исправлять нечего, не хватает ответа владельца. */
  const asked = askedOf(hero, q);
  const folder = hasFolder(hero);
  const blind = q.state === 'failed' ? q.plan.checks.filter((c) => isBlind(hero.answers[c])) : [];
  /** Ответ ждёт новой проверки: чаты разрешили после прошлой, или прежняя версия не спросила о местах задания. */
  const again = blind.length === 0 ? null : hero.chats === true ? (folder ? Q.chatsNew : null) : blind.some((c) => q.places?.[c]?.length && !q.left?.[c]) ? Q.placesNew : null;
  // Что дало задание: шаг пути, записанный этой проверкой.
  const step = q.state === 'done' ? hero.path.findLast((s) => (q.run ? s.run === q.run : q.saidAt ? s.at === q.saidAt : s.title === q.plan.title && s.at >= (q.openedAt ?? ''))) : undefined;
  const got = [step && step.from !== null && step.to !== null && step.from !== step.to ? Q.level(step.from, step.to) : '', q.plan.wound && !hero.level.stats[stat].wounds.some((c) => q.plan.checks.includes(c)) ? Q.healed : ''].filter(Boolean).join(' ');
  const checking = job !== undefined;
  const [dropName, dropTip] = draft ? [Q.undraft, Q.undraftTip] : [Q.drop, Q.dropTip];
  const minor = q.attackId ? [] : q.plan.checks.flatMap((c) => (hero.answers[c]?.verdict === 'yes' ? [] : hero.answers[c]?.probe?.minor ?? []));
  // Места задания исправлены, а проверка нашла другие. Их число берём из нынешних ответов: с тех пор могли закрыть и их.
  const more = q.state === 'done' && q.others ? q.plan.checks.flatMap((c) => flawsOf(hero.answers[c]).flaws) : [];
  const places = more.length > 0 ? Object.values(q.places ?? {}).flat() : [];
  const nextTask = hero.tasks.find((t) => t.id !== q.id && t.state !== 'done' && plain(t) && t.plan.checks.some((c) => q.plan.checks.includes(c)));
  // Зовём только к отобранному и критичному: попутные места той же проверки ждут.
  const offer = rowsOf(hero).offers.find(({ plan: p }) => p.checks.some((c) => q.plan.checks.includes(c)))?.plan;
  const reason = q.reason && !q.attackId ? restOf(q.reason, q.plan.checks.flatMap((c) => [hero.answers[c]?.why ?? '', ofProgram(hero.answers[c])?.why ?? ''])) : q.reason;
  const repo = hero.sources.find((s) => s.kind === 'repo');
  const { works } = q;
  const others = rowsOf(hero).working.filter((x) => x.id !== q.id).length;
  // Где чьи изменения, знает только человек: проверка не того места стоит денег.
  const pick = others > 0 && works.length > 1;
  const place = works.find((w) => w.path === work)?.path ?? (pick ? null : works[0]?.path ?? null);
  const judge = other ?? hero.runs.filter((r) => r.by && r.reason !== 'trial' && r.stats.length > 0).at(-1)?.by ?? null;
  const { judge: asks, tests: byTests } = needs(kit, q);
  /** Агент сдаст работу сам: человеку возвращаться к кнопке проверки не нужно. */
  const byAgent = q.agent !== undefined && !byTests && state.settings.agentsSubmit && agentMay(q);
  const by = asks ? other ?? judge ?? state.settings.last : null;
  const known = by === null || mayRead(hero, by.runner);
  const why = busy ? Q.busy : pick && place === null ? Q.pick : !asks ? null : by === null ? T.assess.needModel : effortProblem(state, by) ?? (!known && !agreed ? T.assess.needConsent : null);
  const save = async (): Promise<boolean> => text === q.text || (await ask('editQuest', id, quest, text)) !== undefined;
  const start = async (): Promise<void> => {
    if (!(await save())) return;
    const r = await ask('startQuest', id, quest);
    if (!r) return;
    const ok = await window.prpg.openChat(r.value).catch(() => false);
    // Копируем то, что ушло бы в чат: в поле могли стереть метку, по которой чат не попадает в доказательства.
    const gone = new URL(r.value).searchParams.get('q') ?? text;
    toast(ok ? { text: Q.opened, tone: 'success' } : { text: Q.noClaude, tone: 'danger', action: { label: T.copy, run: () => { window.prpg.copy(gone).catch(() => toast({ text: T.copyFailed, tone: 'danger' })); } } });
  };
  const check = async (): Promise<void> => {
    if (!(await save())) return;
    if (await ask('checkQuest', id, quest, place, by, agreed || known)) { setOther(null); setAgreed(false); }
  };
  const copied = async (): Promise<string | null> => ((await save()) ? (await ask('copyQuest', id, quest))?.value ?? null : null);
  const drop = async (): Promise<void> => {
    if (!(await save())) return;
    leaving.current = true;
    if (!(await ask('dropQuest', id, quest))) { leaving.current = false; return; }
    toast({ text: (draft ? Q.undrafted : Q.dropped)(q.plan.title), key: quest, tone: 'info', action: { label: T.undo, run: () => void ask('bringBackQuest', id, quest).then((x) => { if (x) go({ at: 'quest', id, quest }); }) } });
    go(back(here));
  };
  const download = async (): Promise<void> => { const parent = await window.prpg.pickFolder(); if (parent && repo && await ask('download', id, repo.id, parent)) go({ at: 'hero', id }); };

  return (
    <main className="pr-form" ref={main}>
      {(sent || draft) && <Acts><Button variant="ghost" size="sm" tipAlign="end" onClick={() => void drop()} {...(wide ? { tip: dropTip } : { icon: draft ? 'undo' : 'trash', label: dropName, tip: `${dropName}. ${dropTip}` })}>{wide && dropName}</Button></Acts>}
      <Back />
      {(q.state !== 'done' || more.length > 0) && (
        <div><h2 className="pr-title">{q.plan.title}{q.plan.wound && !(to !== null && healed) && <> <em className="pr-tag is-bad">{T.hero.wound}</em></>}</h2>
          {to !== null && <Gain stat={stat} from={now} to={to} healed={healed} />}
          {q.agent && <p className="pr-muted">{(q.agent.sent ? Q.agentSent : Q.agentTook)(q.agent.name)}</p>}</div>
      )}
      {job ? <CheckCard job={job} /> : more.length > 0 ? (
        <div className="pr-notice" role="status"><span className="pr-mark is-ok"><Icon name="check" /></span><p><b>{Q.accepted(plural(places.length, ...Q.places))}</b> {Q.rest(plural(more.length, ...Q.places), more.length > 1, more.some((f) => f.harm), nextTask !== undefined || offer !== undefined)}{q.reason && ` ${q.reason}`}</p>
          {(nextTask || offer) && <Button onClick={() => { if (nextTask) go({ at: 'quest', id, quest: nextTask.id }); else void show(hero, 'showQuest', offer!.key); }}>{Q.openNext}</Button>}</div>
      ) : q.state === 'done' ? (
        /* Закрыто без проверки: остались одни мелочи, и «засчитано» было бы неправдой. */
        <Proof mood="proven" quiet={!q.run && !q.byUser && q.reason !== null} action={<Button onClick={() => go({ at: 'hero', id })}>{Q.toHero}</Button>}>
          <h3>{q.plan.title}</h3><p>{q.byUser ? [Q.byYou, got].filter(Boolean).join(' ') : q.reason ?? (q.attackId ? T.hero.defended : got || Q.doneText)}</p>{q.judgeChanged && !q.byUser && <p className="pr-muted">{Q.judge}</p>}{q.agent?.sent && !q.byUser && <p className="pr-muted">{Q.agentSent(q.agent.name)}</p>}
        </Proof>
      ) : asked ? (
        <Proof mood="unknown" quiet action={arguing !== asked && !busy && <><Button variant="primary" onClick={() => setArguing(asked)}>{Q.answer}</Button>{folder && <Button tip={Q.chatsTip} onClick={() => void ask('updateHero', id, { chats: true })}>{Q.allowChats}</Button>}</>}><h3>{Q.asked}</h3><p>{T.hero.needChats(folder)}</p>{reason && <p>{reason}</p>}</Proof>
      ) : q.state === 'failed' ? (
        <Proof mood={q.plan.wound ? 'wound' : 'unknown'} quiet={!q.plan.wound}><h3>{Q.failed}</h3>{again && <p>{again}</p>}{reason && <p>{reason}</p>}{q.judgeChanged && <p className="pr-muted">{Q.judge}</p>}</Proof>
      ) : q.queued ? (
        <div className="pr-notice" role="status"><Icon name="clock" /><p><b>{q.queued === 1 ? Q.nextUp : Q.queued(q.queued)}.</b> {Q.waitingText(time(q.agent?.sentAt ?? ''))}</p><Button size="sm" tip={Q.unqueueTip} tipAlign="end" onClick={() => void ask('unqueueQuest', id, quest)}>{Q.unqueue}</Button></div>
      ) : q.reason ? <div className="pr-notice is-bad"><Icon name="alert" /><p>{q.reason}</p></div> : null}

      {checking ? <Checking hero={hero} quest={q} /> : more.length > 0 ? <section>
        <ul className="pr-fixes">{places.map((f, i) => <li key={i}><span className="pr-mark is-ok"><Icon name="check" label={Q.fixed} /></span><span className="pr-answer-main"><b>{f.what}</b><span><code>{placeName(f)}</code></span></span></li>)}</ul>
      </section> : <section>
        {q.attackId ? <ul className="pr-fixes"><li><span className={`pr-mark is-${q.state === 'done' ? 'ok' : 'bad'}`}><Icon name={q.state === 'done' ? 'check' : 'alert'} /></span><span className="pr-answer-main"><b>{q.state === 'done' ? Q.caught : Q.missed}</b><span>{q.plan.why}</span></span></li></ul> : q.plan.checks.map((c) => {
          const a = hero.answers[c];
          const ok = a?.verdict === 'yes';
          const { flaws, listed, apart } = q.state === 'done' || ok ? { flaws: [], listed: false, apart: 0 } : goalFlaws(a, q.goals);
          /* Не проверено — не то же, что опасно. */
          const open = a?.verdict === 'unknown';
          // Проверка не засчитала работу: с её ответом можно не согласиться прямо здесь.
          const argue = q.state === 'failed' && !busy && a !== undefined && !ok && a.verdict !== 'na' && a.judge.by !== 'owner';
          const disagree = argue && arguing !== c && c !== asked && <Button variant="ghost" size="sm" onClick={() => setArguing(c)}>{T.stat.dispute}</Button>;
          const dispute = argue && arguing === c && <Dispute hero={hero} check={kit.get(c)!} answer={a} onDone={() => setArguing(null)} hint={T.stat.disputeQuestHint} said={c === asked ? T.stat.agreeChecked : ''} />;
          const fresh = a ? uncommittedText(a) : null;
          // Взятое в работу и сданное человек уже читал: ближе должны быть «Проверить работу» и ход.
          const list = flaws.length > 0 && <Flaws hero={hero} list={flaws} answer={a!} first={q.state === 'open' || q.state === 'failed'} />;
          // Проверка одна, и её ответ — перечень мест: её название повторило бы заголовок.
          if (listed && q.plan.checks.length === 1) return (
            <div key={c} className="pr-finds">
              {(flaws.length > 1 || disagree) && <div className="pr-head"><h3>{Q.fix(flaws.length)}</h3>{disagree}</div>}
              {dispute}{list}
              {(apart > 0 || fresh) && <small>{[apart > 0 && Q.apart(apart), fresh && `${fresh[0]!.toUpperCase()}${fresh.slice(1)}.`].filter(Boolean).join(' ')}</small>}
            </div>
          );
          return <ul key={c} className="pr-fixes"><li><span className={`pr-mark is-${ok ? 'ok' : open ? 'open' : 'bad'}`}><Icon name={ok ? 'check' : open ? 'question' : 'alert'} label={T.verdicts[a?.verdict ?? 'unknown']} /></span><span className="pr-answer-main"><b>{titleOf(c)!}</b><span>{listed ? `${foundText({ flaws })}${apart > 0 ? `. ${Q.apart(apart)}` : ''}` : isBlind(a) && (asked || again) ? unmarked('blind', a!.why) : a?.why}</span>{fresh && <span className="pr-notes"><em className="pr-tag">{fresh}</em></span>}{dispute}</span>{disagree}{list && <div className="pr-fix-flaws">{list}</div>}</li></ul>;
        })}
        {q.attackId && q.state !== 'done' && <p className="pr-muted">{Q.same}</p>}
      </section>}

      {q.state === 'done' && !job && more.length === 0 && <Next hero={hero} />}

      {sent && !job && (
        <section>
          <Head title={works.length ? Q.seen : Q.sent} hint={by && !other ? `${Q.who} ${modelName(by, state.runners)}` : undefined} />
          <div className="pr-stack">
            {others > 0 && works.length > 0 && <p className="pr-muted">{Q.others(plural(others, ...T.armory.taskForms), others === 1, pick)}</p>}
            <Works works={works} value={place} onPick={setWork} how={!q.agent ? Q.sentText : byAgent ? Q.agentWill : Q.agentCant} />
            {busy && <p className="pr-muted">{Q.busyLook}</p>}
            {(other ?? (asks && by === null)) && <div className="pr-sub"><RunnerPicker value={other ?? firstEffort(state)} onChange={(e) => { if (e.runner !== other?.runner) setAgreed(false); setOther(e); }} /></div>}
            {by && !known && <Consent hero={hero} vendor={vendorOf(state, by.runner)} checked={agreed} onChange={setAgreed} />}
            <div className="pr-row"><Button variant={works.length && !asked ? 'primary' : 'secondary'} disabled={why !== null} onClick={() => void check()}>{works.length ? Q.check : Q.checkAnyway}</Button>{asks && (other ? <Button variant="ghost" onClick={() => { setOther(null); setAgreed(false); }}>{T.cancel}</Button> : <Button variant="ghost" onClick={() => setOther(judge ?? firstEffort(state))}>{Q.other}</Button>)}{why && <small>{why}</small>}</div>
          </div>
        </section>
      )}

      {mayEdit && !job && (
        <section className="pr-folds">
          <Trifles hero={hero} list={minor} />
          <details className="pr-hunt pr-fold" open={unfolded} onToggle={(e) => setUnfolded(e.currentTarget.open)}>
          <summary>{Q.text}<small>{q.edited || text !== q.text ? Q.textEdited : isStale(hero, q) ? Q.textStale : Q.textHint}</small></summary>
          <textarea className="hx-input pr-quest-text" aria-label={Q.text} maxLength={4900} value={text} onChange={(e) => setText(e.target.value)} onBlur={keep} />
          </details>
        </section>
      )}
      {mayEdit && !job && (
        <div className="pr-foot">
          {folder ? <Button variant={sent && works.length ? 'secondary' : 'primary'} disabled={starting} onClick={() => void start()}>{sent ? Q.again : Q.start}</Button> : <Button variant="primary" icon="download" onClick={() => void download()}>{Q.download}</Button>}
          <CopyButton get={copied} label={Q.copy} />{!(folder && byAgent) && <small>{folder ? Q.note : Q.noFolder}</small>}
        </div>
      )}
    </main>
  );
}
