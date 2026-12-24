import type { Effort, Hero, Trial } from '../contract/state.ts';
import { kitFor, kitOf, withModel } from '../core/checks.ts';
import { unasked } from '../core/levels.ts';
import { NOTES, type Compared } from '../core/cause.ts';
import { ofProgram } from '../core/change.ts';
import { originalOf } from '../core/files.ts';
import { same, stillThere, untouched } from '../core/refute.ts';
import type { Answer, Flaw, Stat } from '../core/types.ts';
import { ownerOnly } from '../core/usage.ts';
import { LEAK_CHECKS, LIBRARY_CHECKS, LOOK, MODEL_CHECKS, NEED_RULES } from '../facts/index.ts';
import { isLibraryFile } from '../facts/packages.ts';
import { hideSecrets } from '../facts/secrets.ts';
import { AT_ONCE } from '../runners/types.ts';
import { changedFiles, dirtyFiles, showFile } from '../sources/repo.ts';
import { apply } from './apply.ts';
import { askChecks, factAnswer, isFinal, merge, meter, pool, type AskContext } from './assess.ts';
import { allow, keepChoice, message, progress, runnerOf, startJob, stepped, turned, type Ctx, type Running } from './context.ts';
import { refreshCopies } from './download.ts';
import { gather, paperLines, type Material } from './material.ts';
import { askParts, gated } from './parts.ts';
import { recheck, reopened } from './recheck.ts';
import { refute } from './refute.ts';
import { recount } from './usage.ts';

/** Последние запуски. Проверок от агентов бывает двадцать в сутки: считаем их отдельно, чтобы они не вытеснили оценки. */
export function recentRuns(runs: Hero['runs']): Hero['runs'] {
  const keep = new Set([...runs.filter((r) => r.agent).slice(-60), ...runs.filter((r) => !r.agent).slice(-60)]);
  return runs.filter((r) => keep.has(r));
}

/** Коммиты, по которым дан прежний ответ программы; null — неизвестны. */
function baseOf(h: Hero, stat: Stat, a: Answer | undefined): Record<string, string> | null {
  if (!a) return null;
  if (a.base !== undefined) return a.base;
  if (a.uncommitted) return null;
  // Старый ответ: коммит помнит только характеристика, а её обновляла одна оценка. Ответ задания и испытания дан по другому коду.
  const at = Date.parse(a.at);
  const later = h.runs.some((r) => r.reason !== 'assess' && at >= Date.parse(r.at) && at <= Date.parse(r.at) + r.ms + 5_000);
  return later ? null : h.assessedHeads[stat] ?? null;
}

const HASH = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** Файлы, которыми снимок отличается от этих коммитов; null — узнать нельзя. */
async function changedSince(c: Pick<Ctx, 'git'>, base: Record<string, string> | null, m: Material): Promise<string[] | null> {
  if (!base || Object.keys(base).length !== m.parts.length) return null;
  const out: string[] = [];
  for (const p of m.parts) {
    const from = base[p.source.id];
    // Значение из файла героя уходит в команду git.
    if (!p.repo || !p.head || typeof from !== 'string' || !HASH.test(from)) return null;
    const list = from === p.head ? [] : await changedFiles(c.git, p.repo, from, p.head);
    if (!list) return null;
    for (const f of [...list, ...(p.dirty ? await dirtyFiles(c.git, p.repo.dir) : [])]) out.push(p.sub ? `${p.sub}/${f}` : f);
  }
  return out;
}

/** Файл в том коде, по которому дан прежний ответ; null — его там не было или прочитать нельзя. */
async function linesBefore(c: Pick<Ctx, 'git' | 'dataDir' | 'github'>, base: Record<string, string>, m: Material, name: string): Promise<readonly string[] | null> {
  const p = m.parts.find((x) => !x.sub || name.startsWith(`${x.sub}/`));
  if (!p?.repo) return null;
  const [at, file] = [{ ...p.repo, ref: base[p.source.id]! }, p.sub ? name.slice(p.sub.length + 1) : name];
  return originalOf(file) !== file ? paperLines(c, at, originalOf(file)) : (await showFile(c.git, at, file))?.split('\n') ?? null;
}

/** Было ли найденное исключение уже в прежнем коде: правка рядом с давней дырой её не создала. */
async function wasThere(c: Pick<Ctx, 'git' | 'dataDir' | 'github'>, base: Record<string, string>, m: Material, f: Flaw): Promise<boolean> {
  const lines = await linesBefore(c, base, m, f.file);
  return lines !== null && stillThere(lines, f) !== null;
}

/** Изменившиеся файлы без тех, где правка прошла мимо: всё, что прежний и новый ответ оттуда цитируют, стоит как стояло. Иначе строка в CLAUDE.md объясняла бы любой ответ, который на него ссылается. */
async function related(before: (file: string) => Promise<readonly string[] | null>, m: Material, changed: readonly string[], was: Answer, now: Answer): Promise<string[]> {
  // У защиты, снявшей опасность, цитату не храним: любая правка её файла — по делу.
  const cites = [was, now].flatMap((a): { file?: string; line?: number; quote?: string; status?: string }[] => [...a.evidence, ...(a.probe?.flaws ?? []), ...(a.probe?.flaws ?? []).flatMap((f) => (f.recheck?.file ? [{ file: f.recheck.file }] : []))]).filter((e) => e.file !== undefined);
  const keep = await Promise.all(changed.map(async (f) => {
    const own = cites.filter((e) => e.file === f || originalOf(e.file!) === f);
    // Цитата, которой в файле нет, ни о какой правке не говорит.
    const same = await Promise.all(own.filter((e) => !('status' in e) || e.status !== 'failed').map(async (e) => {
      if (!e.quote) return false;
      const [then, today] = await Promise.all([before(e.file!), m.reader.lines(e.file!)]);
      return then !== null && today !== null && untouched(then, today, { quote: e.quote, ...(e.line ? { line: e.line } : {}) });
    }));
    return own.length === 0 || same.includes(false);
  }));
  return changed.filter((_, i) => keep[i]);
}

/** Сравнение с прежним кодом для каждой проверки: ответы одной характеристики бывают даны по разным коммитам. */
async function compare(c: Pick<Ctx, 'git'>, h: Hero, stat: Stat, ids: readonly string[], m: Material): Promise<Map<string, Compared & { base: Record<string, string> | null }>> {
  const known = new Map<string, Promise<string[] | null>>();
  return new Map(await Promise.all(ids.map(async (id) => {
    const base = baseOf(h, stat, ofProgram(h.answers[id]));
    const key = JSON.stringify(base);
    if (!known.has(key)) known.set(key, changedSince(c, base, m));
    const changed = await known.get(key)!;
    return [id, { base, changed, old: true, ...(changed && (LIBRARY_CHECKS as readonly string[]).includes(id) ? { near: changed.some(isLibraryFile) } : {}) }] as const;
  })));
}

/** По каким коммитам даны новые ответы. */
export const headsOf = (m: Material): Record<string, string> | null => (m.parts.every((p) => p.repo && p.head && !p.dirty) ? m.heads : null);

/** Что приложение узнало испытанием: исполнителю, чтобы он не гадал о тестах. */
export function trialNotes(h: Hero, now?: Trial): Record<string, string> {
  const t = now ?? h.trials.at(-1);
  if (!t || t.refused) return {};
  const lines = [
    `# Последний запуск тестов приложением ProductRPG, ${t.at.slice(0, 10)}`, '', `Команда: ${t.command}`, `Тестов: ${t.tests}, один прогон ${Math.round(t.oneRunMs / 1000)} с`,
    `Всегда падают: ${t.broken.join(', ') || 'нет'}`, `Падают через раз: ${t.flaky.join(', ') || 'нет'}`,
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
const FIRST: readonly string[] = [...NEED_RULES, ...MODEL_CHECKS, ...LEAK_CHECKS, LOOK];

export interface Studied { answers: Answer[]; summary: string; unreleased: boolean | null; asked: boolean; /** Чем код отличается от того, по которому даны прежние ответы. */ seen: Map<string, Compared> }

/** Ответы на проверки: что можно, считает программа, остальное читает исполнитель. «Да» пробует опровергнуть новый запуск, спорное идёт на второе мнение. */
export async function answer(c: Pick<Ctx, 'git' | 'dataDir' | 'github'>, h: Hero, stat: Stat, ids: readonly string[], x: AskContext | null, m: Material, quest = false): Promise<Studied> {
  // Единственный фильтр: на что отвечает форма владельца, исполнитель не узнаёт ни вопросом, ни числом.
  const kit = kitOf(h.type);
  const named = { id: stat, name: kit.names[stat] };
  const checks = ids.filter((id) => !ownerOnly(id, h.usage)).map((id) => kit.get(id)!).map((k) => (m.models.length > 0 ? withModel(k) : k));
  const facts = await m.facts(checks.filter((k) => k.by === 'program' || FIRST.includes(k.id)));
  const own = checks.flatMap((k) => { const f = facts.get(k.id); return f ? [factAnswer(k, f)] : []; });
  const ask = checks.filter((k) => !facts.get(k.id));
  const seen = await compare(c, h, stat, checks.map((k) => k.id), m);
  const heads = headsOf(m);
  const stamped = (list: readonly Answer[]): Answer[] => list.map((a) => ({ ...a, base: heads }));
  if (ask.length === 0) return { answers: stamped(own), summary: '', unreleased: null, asked: false, seen };
  if (!x) throw new Error('Расчёт на это ответить не смог, а исполнителю читать продукт ещё не разрешали. Изучите характеристику заново');
  const prior = new Map(await Promise.all(ask.map(async (k) => [k.id, (await located(ofProgram(h.answers[k.id]), m)).map((f) => reopened(f, seen.get(k.id)?.changed))] as const)));
  const r = await askParts(x, named, ask);
  const hunt = { checks: new Map(ask.map((k) => [k.id, k])), named: r.named, prior: (id: string) => prior.get(id) ?? [], must: quest };
  const tried = await recheck(x, await refute(x, r.answers, { ...hunt, map: () => m.dangers() }), { ...hunt, first: r.answers });
  // Один файл цитируют много раз, а текст слайдов из истории достаётся долго: читаем его однажды.
  const past = new Map<string, ReturnType<typeof linesBefore>>();
  const before = (base: Record<string, string>) => (file: string): ReturnType<typeof linesBefore> => {
    const key = JSON.stringify([base, file]);
    if (!past.has(key)) past.set(key, linesBefore(c, base, m, file));
    return past.get(key)!;
  };
  // Задание сделали ради этого ответа: там правка файла — уже причина, и спорить с ней второму мнению незачем.
  const near = new Map(quest ? [] : await Promise.all(tried.map(async (a) => {
    const [was, s] = [ofProgram(h.answers[a.id]), seen.get(a.id)];
    const moved = was?.judge.by === 'model' && was.verdict !== a.verdict && s?.base && s.changed ? await related(before(s.base), m, s.changed, was, a) : s?.changed;
    return [a.id, moved ?? null] as const;
  })));
  const answers = await merge(h.answers, [...own, ...tried], (id) => near.get(id) ?? seen.get(id)?.changed ?? null, async (doubt) => {
    x.onMode?.('second');
    try {
      return (await askChecks(x, named, ask.filter((k) => doubt.includes(k.id)), 'second')).answers;
    } catch (e) {
      // Сбой второго мнения не отменяет остальных ответов: спорные останутся прежними. Задание без него не решить.
      if (x.signal.aborted || (quest && isFinal(e))) throw e;
      return [];
    }
  });
  // Три разных ответа дают «неизвестно»: находку при этом не забываем.
  const kept = answers.map((a) => (a.verdict === 'unknown' && !a.probe?.flaws.length && prior.get(a.id)?.length ? { ...a, known: prior.get(a.id)! } : a));
  for (const a of kept) {
    const s = seen.get(a.id);
    // Известное раньше не в счёт: ответ понизило то, чего прежний ответ не знал, и прежде всего опасное.
    const fresh = a.probe?.flaws.filter((f) => !prior.get(a.id)?.some((x) => same(x, f))) ?? [];
    const flaws = fresh.some((f) => f.harm) ? fresh.filter((f) => f.harm) : fresh;
    if (s?.base && s.changed && flaws.length > 0) s.old = (await Promise.all(flaws.map(async (f) => !s.changed!.includes(originalOf(f.file)) || wasThere(c, s.base!, m, f)))).some(Boolean);
    const rest = near.get(a.id);
    if (s?.changed && rest && rest.length < s.changed.length) Object.assign(s, { changed: rest, aside: true });
  }
  return { answers: stamped(kept), summary: r.summary, unreleased: r.unreleased, asked: true, seen };
}

export function startAssess(c: Ctx, h: Hero, stats: readonly Stat[], by: Effort, agreed: boolean, missing = false): void {
  const kit = kitFor(h);
  const open = new Set(unasked(kit, h.answers).map((k) => k.stat));
  const list = kit.assessed.filter((s) => stats.includes(s) && (!missing || open.has(s)));
  if (list.length === 0) throw new Error(missing ? 'Ответы есть на все проверки' : 'Выберите хотя бы одну характеристику');
  if (h.sources.length === 0) throw new Error('У героя нет ни одного источника');
  allow(c, h, by, agreed);
  startJob(c, 'assess', h.id, by, list, (r) => run(c, h, list, by, r, missing));
}

async function run(c: Ctx, h: Hero, stats: readonly Stat[], by: Effort, r: Running, missing: boolean): Promise<void> {
  const only = missing ? { missing: true as const } : {};
  const started = Date.now();
  // Записано до начала: если приложение закроют, останется «Продолжить».
  h.left = { stats: [...stats], by, why: 'Приложение закрыли', until: null, ...only };
  c.settings.last = by;
  await Promise.all([c.save(h), keepChoice(c)]);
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
    const width = runnerOf(c, by.runner).atOnce ?? AT_ONCE;
    const runner = gated(spent.of(runnerOf(c, by.runner)), width);
    const { left, error } = await pool(stats, width, async (stat) => {
      if (r.stop.signal.aborted) throw new Error('Остановлено');
      progress(c, r, stat, { state: 'running', step: 'читает проект' });
      const ids = kitFor(h).of(stat).filter((k) => k.by !== 'trial' && (!missing || !h.answers[k.id])).map((k) => k.id);
      const x: AskContext = { runner, by, material, signal: r.stop.signal, onStep: (what, why) => stepped(c, r, stat, what, why), onMode: (mode) => progress(c, r, stat, turned(mode)) };
      try {
        const a = await answer(c, h, stat, ids, x, material);
        if (stat === 'rel' && a.unreleased !== null) h.unreleased = a.unreleased;
        apply(h, a.answers, { scene: false, note: NOTES.assess, title: '', seen: a.seen, run: r.view.id });
        // Узнали, что версия не выходила, или форму сохранили посреди оценки.
        recount(h, Date.now(), true, r.view.id);
        // Часть проверок о характеристике целиком не скажет: прежние слова, коммиты и день оценки остаются.
        const whole = !missing || h.assessedHeads[stat] === undefined;
        if (a.summary && (whole || !h.summaries[stat])) h.summaries[stat] = hideSecrets(a.summary); else if (!a.asked && whole) delete h.summaries[stat];
        if (whole) h.assessedHeads[stat] = material.heads;
        if (!missing || h.assessedAt === null) h.assessedAt = new Date().toISOString();
        h.left = { ...h.left!, stats: h.left!.stats.filter((s) => s !== stat) };
        done.push(stat);
        progress(c, r, stat, { state: 'done' });
        await c.save(h);
      } catch (e) {
        // Остановка — не сбой: недочитанное снова ждёт.
        progress(c, r, stat, r.stop.signal.aborted ? { state: 'waiting' } : { state: 'failed', note: message(e) });
        throw e;
      }
    });
    const why = error?.message ?? r.view.stats.find((s) => s.state === 'failed')?.note ?? 'Оценка не закончена';
    h.left = left.length > 0 ? { stats: left, by, why: r.stop.signal.aborted ? 'Вы остановили оценку' : why, until: error?.until ?? null, ...only } : null;
  } catch (e) {
    h.left = { ...h.left!, why: r.stop.signal.aborted ? 'Вы остановили оценку' : message(e) };
  } finally {
    await m?.dispose();
    if (done.length > 0 || spent.any()) h.runs.push({ id: r.view.id, reason: 'assess', at: new Date(started).toISOString(), ms: Date.now() - started, by, stats: done, asked: stats.length, ...only, ...spent.total(), ...spent.kinds() });
    h.runs = recentRuns(h.runs);
    await c.save(h);
  }
}
