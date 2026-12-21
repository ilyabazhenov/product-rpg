import type { Effort, Hero, Trial } from '../contract/state.ts';
import { checkById, checksOf } from '../core/checks.ts';
import type { Answer, Stat } from '../core/types.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { AT_ONCE } from '../runners/types.ts';
import { changedFiles, dirtyFiles } from '../sources/repo.ts';
import { apply } from './apply.ts';
import { addSpent, askChecks, factAnswer, isFinal, merge, pool, type AskContext, type Spent } from './assess.ts';
import { allow, message, progress, runnerOf, startJob, type Ctx, type Running } from './context.ts';
import { refreshCopies } from './download.ts';
import { gather, type Material } from './material.ts';

/** Файлы, изменившиеся с прошлой оценки характеристики; null — узнать нельзя. */
export async function changedSince(c: Ctx, h: Hero, stat: Stat, m: Material): Promise<string[] | null> {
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

/** Ответы на проверки: что можно, считает программа, остальное читает исполнитель. Спорное идёт на второе мнение. */
export async function answer(c: Ctx, h: Hero, stat: Stat, ids: readonly string[], x: AskContext | null, m: Material, quest = false): Promise<{ answers: Answer[]; summary: string; unreleased: boolean | null; spent: Spent; asked: boolean }> {
  const checks = ids.map((id) => checkById(id)!);
  const facts = await m.facts(checks.filter((k) => k.by === 'program').map((k) => k.id));
  const own = checks.flatMap((k) => { const f = facts.get(k.id); return f ? [factAnswer(k.id, f)] : []; });
  const ask = checks.filter((k) => !facts.get(k.id));
  if (ask.length === 0) return { answers: await merge(h.answers, own, null, async () => []), summary: '', unreleased: null, spent: { input: 0, output: 0, usd: null }, asked: false };
  if (!x) throw new Error('Расчёт на это ответить не смог, а исполнителю читать продукт ещё не разрешали. Изучите характеристику заново');
  const r = await askChecks(x, stat, ask);
  let spent = r.spent;
  const answers = await merge(h.answers, [...own, ...r.answers], await changedSince(c, h, stat, m), async (doubt) => {
    x.onStep?.('второе мнение');
    try {
      const s = await askChecks(x, stat, doubt.map((id) => checkById(id)!));
      spent = addSpent(spent, s.spent);
      return s.answers;
    } catch (e) {
      // Сбой второго мнения не отменяет остальных ответов: спорные останутся прежними. Задание без него не решить.
      if (x.signal.aborted || (quest && isFinal(e))) throw e;
      return [];
    }
  });
  return { answers, summary: r.summary, unreleased: r.unreleased, spent, asked: true };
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
  let spent: Spent = { input: 0, output: 0, usd: null };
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
      const x: AskContext = { runner: runnerOf(c, by.runner), by, material, signal: r.stop.signal, onStep: (step) => progress(c, r, stat, { step }) };
      try {
        const a = await answer(c, h, stat, ids, x, material);
        spent = addSpent(spent, a.spent);
        if (stat === 'rel' && a.unreleased !== null) h.unreleased = a.unreleased;
        apply(h, a.answers, { scene: false, note: 'Оценка', title: '' });
        if (a.summary) h.summaries[stat] = hideSecrets(a.summary);
        h.assessedHeads[stat] = material.heads;
        h.assessedAt = new Date().toISOString();
        h.left = { ...h.left!, stats: h.left!.stats.filter((s) => s !== stat) };
        done.push(stat);
        progress(c, r, stat, { state: 'done', step: null });
        await c.save(h);
      } catch (e) {
        progress(c, r, stat, { state: 'failed', step: null, note: message(e) });
        throw e;
      }
    });
    const why = error?.message ?? r.view.stats.find((s) => s.state === 'failed')?.note ?? 'Оценка не закончена';
    h.left = left.length > 0 ? { stats: left, by, why: r.stop.signal.aborted ? 'Вы остановили оценку' : why, until: error?.until ?? null } : null;
  } catch (e) {
    h.left = { ...h.left!, why: r.stop.signal.aborted ? 'Вы остановили оценку' : message(e) };
  } finally {
    await m?.dispose();
    if (done.length > 0) h.runs.push({ id: r.view.id, reason: 'assess', at: new Date(started).toISOString(), ms: Date.now() - started, by, stats: done, ...spent });
    h.runs = h.runs.slice(-60);
    await c.save(h);
  }
}
