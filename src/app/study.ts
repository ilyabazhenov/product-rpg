import type { Effort, Hero, Trial } from '../contract/state.ts';
import { checkById, checksOf, withModel } from '../core/checks.ts';
import { ofProgram } from '../core/change.ts';
import { stillThere } from '../core/refute.ts';
import type { Answer, Flaw, Stat } from '../core/types.ts';
import { ownerOnly } from '../core/usage.ts';
import { MODEL_CHECKS, NEED_RULES } from '../facts/index.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { AT_ONCE } from '../runners/types.ts';
import { changedFiles, dirtyFiles } from '../sources/repo.ts';
import { apply } from './apply.ts';
import { askChecks, factAnswer, isFinal, merge, meter, pool, type AskContext } from './assess.ts';
import { allow, message, progress, runnerOf, startJob, stepped, type Ctx, type Running } from './context.ts';
import { refreshCopies } from './download.ts';
import { gather, type Material } from './material.ts';
import { refute } from './refute.ts';
import { recount } from './usage.ts';

/** Файлы, изменившиеся с прошлой оценки характеристики; null — узнать нельзя. */
export async function changedSince(c: Pick<Ctx, 'git'>, h: Hero, stat: Stat, m: Material): Promise<string[] | null> {
  const was = h.assessedHeads[stat];
  if (!was) return null;
  const out: string[] = [];
  for (const p of m.parts) {
    const from = was[p.source.id];
    if (!p.repo || !p.head || !from) return null;
    const list = from === p.head ? [] : await changedFiles(c.git, p.repo, from, p.head);
    if (!list) return null;
    for (const f of [...list, ...(p.dirty ? await dirtyFiles(c.git, p.repo.dir) : [])]) out.push(p.sub ? `${p.sub}/${f}` : f);
  }
  return out;
}

/** Что приложение узнало испытанием: исполнителю, чтобы он не гадал о тестах. */
export function trialNotes(h: Hero, now?: Trial): Record<string, string> {
  const t = now ?? h.trials.at(-1);
  if (!t || t.refused) return {};
  const lines = [
    `# Последний запуск тестов приложением ProductRPG, ${t.at.slice(0, 10)}`, '', `Команда: ${t.command}`, `Тестов: ${t.tests}, один прогон ${Math.round(t.oneRunMs / 1000)} с`,
    `Всегда падают: ${t.broken.join(', ') || 'нет'}`, `Падают через раз: ${t.flaky.join(', ') || 'нет'}`,
    `Покрытие строк: ${t.coverage === null ? 'не измерено' : `${t.coverage.toFixed(1)}%`}`,
  ];
  return { 'tests.md': lines.join('\n') };
}

/** Прежние находки по нынешним путям: добавили или убрали источник — у файлов появилась или пропала папка части. */
async function located(a: Answer | undefined, m: Material): Promise<Flaw[]> {
  return Promise.all((a?.probe?.flaws ?? a?.known ?? []).map(async (f) => {
    if (await m.reader.lines(f.file)) return f;
    const rest = f.file.split('/').slice(1).join('/');
    for (const file of [...m.parts.map((p) => `${p.sub}/${f.file}`), rest, ...m.parts.map((p) => `${p.sub}/${rest}`)]) {
      const lines = await m.reader.lines(file);
      if (lines && stillThere(lines, f)) return { ...f, file };
    }
    return f;
  }));
}

/** Проверки исполнителя, на которые сначала пробует ответить расчёт. */
const FIRST: readonly string[] = [...NEED_RULES, ...MODEL_CHECKS];

/** Ответы на проверки: что можно, считает программа, остальное читает исполнитель. «Да» пробует опровергнуть новый запуск, спорное идёт на второе мнение. */
export async function answer(c: Pick<Ctx, 'git'>, h: Hero, stat: Stat, ids: readonly string[], x: AskContext | null, m: Material, quest = false): Promise<{ answers: Answer[]; summary: string; unreleased: boolean | null; asked: boolean }> {
  // Единственный фильтр: на что отвечает форма владельца, исполнитель не узнаёт ни вопросом, ни числом.
  const checks = ids.filter((id) => !ownerOnly(id, h.usage)).map((id) => checkById(id)!).map((k) => (m.models.length > 0 ? withModel(k) : k));
  const facts = await m.facts(checks.filter((k) => k.by === 'program' || FIRST.includes(k.id)).map((k) => k.id));
  const own = checks.flatMap((k) => { const f = facts.get(k.id); return f ? [factAnswer(k.id, f)] : []; });
  const ask = checks.filter((k) => !facts.get(k.id));
  if (ask.length === 0) return { answers: await merge(h.answers, own, null, async () => []), summary: '', unreleased: null, asked: false };
  if (!x) throw new Error('Расчёт на это ответить не смог, а исполнителю читать продукт ещё не разрешали. Изучите характеристику заново');
  const r = await askChecks(x, stat, ask);
  const prior = new Map(await Promise.all(ask.map(async (k) => [k.id, await located(ofProgram(h.answers[k.id]), m)] as const)));
  const tried = await refute(x, r.answers, { named: r.named, prior: (id) => prior.get(id) ?? [], must: quest });
  const answers = await merge(h.answers, [...own, ...tried], await changedSince(c, h, stat, m), async (doubt) => {
    (x.onNote ?? x.onStep)?.('второе мнение');
    try {
      return (await askChecks(x, stat, ask.filter((k) => doubt.includes(k.id)))).answers;
    } catch (e) {
      // Сбой второго мнения не отменяет остальных ответов: спорные останутся прежними. Задание без него не решить.
      if (x.signal.aborted || (quest && isFinal(e))) throw e;
      return [];
    }
  });
  // Три разных ответа дают «неизвестно»: находку при этом не забываем.
  const kept = answers.map((a) => (a.verdict === 'unknown' && !a.probe?.flaws.length && prior.get(a.id)?.length ? { ...a, known: prior.get(a.id)! } : a));
  return { answers: kept, summary: r.summary, unreleased: r.unreleased, asked: true };
}

export function startAssess(c: Ctx, h: Hero, stats: readonly Stat[], by: Effort, agreed: boolean): void {
  if (h.type !== 'app') throw new Error('Проверок для этого типа пока нет');
  const list = stats.filter((s) => s !== 'tst');
  if (list.length === 0) throw new Error('Выберите хотя бы одну характеристику');
  if (h.sources.length === 0) throw new Error('У героя нет ни одного источника');
  allow(c, h, by, agreed);
  startJob(c, 'assess', h.id, by, list, (r) => run(c, h, list, by, r));
}

async function run(c: Ctx, h: Hero, stats: readonly Stat[], by: Effort, r: Running): Promise<void> {
  const started = Date.now();
  // Записано до начала: если приложение закроют, останется «Продолжить».
  h.left = { stats: [...stats], by, why: 'Приложение закрыли', until: null };
  c.settings.last = by;
  await Promise.all([c.save(h), c.store.saveSettings(c.settings)]);
  let m: Material | null = null;
  const spent = meter();
  const done: Stat[] = [];
  try {
    r.view.note = 'Готовлю снимок проекта';
    c.changed();
    const old = await refreshCopies(c, h, r);
    m = await gather(c, h, { net: c.settings.net, notes: trialNotes(h), signal: r.stop.signal });
    r.view.note = old;
    const material = m;
    const { left, error } = await pool(stats, runnerOf(c, by.runner).atOnce ?? AT_ONCE, async (stat) => {
      if (r.stop.signal.aborted) throw new Error('Остановлено');
      progress(c, r, stat, { state: 'running', step: 'читает проект' });
      const ids = checksOf(stat).filter((k) => k.by !== 'trial').map((k) => k.id);
      const x: AskContext = { runner: spent.of(runnerOf(c, by.runner)), by, material, signal: r.stop.signal, onStep: (step) => stepped(c, r, stat, step), onNote: (step) => progress(c, r, stat, { step }) };
      try {
        const a = await answer(c, h, stat, ids, x, material);
        if (stat === 'rel' && a.unreleased !== null) h.unreleased = a.unreleased;
        apply(h, a.answers, { scene: false, note: 'Оценка', title: '' });
        // Узнали, что версия не выходила, или форму сохранили посреди оценки.
        recount(h);
        if (a.summary) h.summaries[stat] = hideSecrets(a.summary); else if (!a.asked) delete h.summaries[stat];
        h.assessedHeads[stat] = material.heads;
        h.assessedAt = new Date().toISOString();
        h.left = { ...h.left!, stats: h.left!.stats.filter((s) => s !== stat) };
        done.push(stat);
        progress(c, r, stat, { state: 'done', step: null });
        await c.save(h);
      } catch (e) {
        // Остановка — не сбой: недочитанное снова ждёт.
        progress(c, r, stat, r.stop.signal.aborted ? { state: 'waiting', step: null } : { state: 'failed', step: null, note: message(e) });
        throw e;
      }
    });
    const why = error?.message ?? r.view.stats.find((s) => s.state === 'failed')?.note ?? 'Оценка не закончена';
    h.left = left.length > 0 ? { stats: left, by, why: r.stop.signal.aborted ? 'Вы остановили оценку' : why, until: error?.until ?? null } : null;
  } catch (e) {
    h.left = { ...h.left!, why: r.stop.signal.aborted ? 'Вы остановили оценку' : message(e) };
  } finally {
    await m?.dispose();
    if (done.length > 0 || spent.any()) h.runs.push({ id: r.view.id, reason: 'assess', at: new Date(started).toISOString(), ms: Date.now() - started, by, stats: done, asked: stats.length, ...spent.total() });
    h.runs = h.runs.slice(-60);
    await c.save(h);
  }
}
