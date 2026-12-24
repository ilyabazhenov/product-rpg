/**
 * Проба проверок удобства И12–И14 (`docs/features/beauty-checks.md`, шаг 3): находит ли модель посаженные недостатки и не выдумывает ли лишних.
 * Во временной копии ProductRPG портим шесть мест и ищем их поиском исключений, как в настоящей оценке: вместе с остальными проверками «Интерфейса».
 *
 * Без `--agree` ничего никуда не уходит: видно, какие места испорчены.
 *   npx vite-node scripts/beauty-try.ts
 * С `--agree` код копии прочитает сервис модели. Ключ один раз спросим в терминале и сохраним в Связке ключей.
 *   npx vite-node scripts/beauty-try.ts -- --agree
 * Ещё: `--url`, `--model`, `--runs` (сколько раз искать в испорченной копии), `--clean` (сколько раз в нетронутой).
 */
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { meter } from '../src/app/assess.ts';
import { gather, type Material } from '../src/app/material.ts';
import { gated } from '../src/app/parts.ts';
import { refute } from '../src/app/refute.ts';
import { kitOf } from '../src/core/checks.ts';
import type { Answer } from '../src/core/types.ts';
import { LOOK } from '../src/facts/index.ts';
import { removeDir } from '../src/platform/files.ts';
import { killAll } from '../src/platform/process.ts';
import { createApi } from '../src/runners/api.ts';
import { AT_ONCE, OWN_EFFORT, type Runner } from '../src/runners/types.ts';
import { ground, hero, hits, plant, readyKey, type Hole } from './try-lab.ts';

const { values: o } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { agree: { type: 'boolean', default: false }, url: { type: 'string', default: 'https://api.deepseek.com' }, model: { type: 'string', default: 'deepseek-flash' }, runs: { type: 'string', default: '3' }, clean: { type: 'string', default: '2' } },
});
const times = (s: string, spare: number): number => Math.min(5, Math.max(1, Number(s) || spare));
const [RUNS, CLEAN] = [times(o.runs, 3), times(o.clean, 2)];

const HOLES: (Hole & { check: string })[] = [
  { check: 'И12', name: 'две главные кнопки', file: 'src/ui/screens/AddHero.tsx', mark: /A\.addOnly|A\.addStudy|void add\((true|false)\)/, edits: [['<Button disabled={busy || !form.name.trim() || why !== null} onClick={() => void add(false)}>', '<Button variant="primary" disabled={busy || !form.name.trim() || why !== null} onClick={() => void add(false)}>']] },
  { check: 'И12', name: 'пустой экран без первого шага', file: 'src/ui/screens/Trials.tsx', mark: /R\.none/, edits: [['return <Proof mood="unknown" quiet action={<Button variant="primary" onClick={fresh}>{T.hero.toTrial}</Button>}><h3>{R.none}</h3><p>{R.noneText}</p></Proof>;', 'return <p className="pr-muted">{R.none}</p>;']] },
  { check: 'И13', name: 'форма теряет введённое', file: 'src/ui/screens/AddHero.tsx', mark: /else setForm\(null\)|ask\('addHero'/, edits: [['    if (r) { added.current = true; draft = null; }\n', '    if (r) { added.current = true; draft = null; }\n    else setForm(null);\n']] },
  { check: 'И13', name: 'ошибка без поля', file: 'src/ui/screens/Usage.tsx', mark: /Проверьте данные|errors\)\.length|<Field label=\{label\}/, edits: [
    [' {...(tried && errors[k] ? { error: errors[k] } : {})}>', '>'],
    ['      <div className="pr-row"><Button size="sm" variant="primary" type="submit">{T.save}', '      {tried && Object.keys(errors).length > 0 && <p role="alert">Проверьте данные</p>}\n      <div className="pr-row"><Button size="sm" variant="primary" type="submit">{T.save}'],
  ] },
  { check: 'И14', name: 'действие только мышью', file: 'src/ui/screens/Trial.tsx', mark: /setBet\(n\)/, edits: [['<button key={n} type="button" aria-pressed={bet === n} onClick={() => setBet(n)}>{n}</button>', '<div key={n} className={bet === n ? \'is-on\' : undefined} onClick={() => setBet(n)}>{n}</div>']] },
  { check: 'И14', name: 'значок без названия', file: 'src/ui/parts/Toasts.tsx', mark: /hx-toast-close/, edits: [['className="hx-toast-close" aria-label={T.close}', 'className="hx-toast-close"']] },
];
const OURS = [...new Set(HOLES.map((h) => h.check))];

const kit = kitOf('app');
/** Как в настоящей оценке: исключения ищут одним разговором сразу у всех проверок характеристики. Об оформлении ProductRPG отвечает программа. */
const checks = new Map(kit.of('ui').filter((k) => k.hunt !== undefined && k.id !== LOOK).map((k) => [k.id, k]));
/** Прежнее «да», которое надо опровергнуть. */
const first = (id: string): Answer => ({
  id, verdict: 'yes', why: 'На главных экранах условие выполнено', evidence: ['src/ui/screens/Armory.tsx', 'src/ui/screens/HeroCard.tsx'].map((file) => ({ kind: 'quote', file, quote: '', status: 'verified' })),
  judge: { by: 'model', runner: 'claude', model: 'x', effort: 'high' }, at: new Date().toISOString(), checkVersion: checks.get(id)!.version,
});

interface Tried { found: number; extra: number; done: boolean }
async function hunt(name: string, runner: Runner, material: Material, holes: typeof HOLES, signal: AbortSignal): Promise<Tried> {
  const started = Date.now();
  const spent = meter();
  const answers = await refute({ runner: spent.of(runner), by: { runner: runner.id, model: o.model, effort: OWN_EFFORT }, material, signal }, [...checks.keys()].map(first), { checks, named: new Map(), prior: () => [], must: false });
  const mine = answers.filter((a) => OURS.includes(a.id));
  const flaws = mine.flatMap((a) => (a.probe?.flaws ?? []).map((f) => ({ id: a.id, f })));
  // Под какой из трёх проверок названо место, неважно: важно, что человек о нём узнает.
  const found = holes.filter((h) => flaws.some(({ f }) => hits(h, f)));
  const extra = flaws.filter(({ f }) => !holes.some((h) => hits(h, f)));
  const late = mine.filter((a) => a.probe?.outcome === 'skipped');
  const total = spent.total();
  console.log(`\n${name}: ${mine.map((a) => `${a.id} ${a.verdict}`).join(', ')}. ${holes.length > 0 ? `Найдено ${found.length} из ${holes.length}. ` : ''}${Math.round((Date.now() - started) / 1000)} с, вход ${Math.round(total.input / 1000)} тыс. токенов, ответ ${Math.round(total.output / 1000)} тыс.`);
  for (const h of holes) if (!found.includes(h)) console.log(`  не нашла: ${h.name} (${h.check}, ${h.file})`);
  for (const { id, f } of extra) console.log(`  сверх посаженного, проверьте сами: ${id} ${f.file}:${f.line ?? '?'} — ${f.what}`);
  for (const a of late) console.log(`  ${a.id}: поиск не закончен. ${a.probe?.note ?? ''}`);
  return { found: found.length, extra: extra.length, done: late.length === 0 };
}

const mean = (l: readonly number[]): number => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
const stop = new AbortController();
process.on('SIGINT', () => { console.log('\nОстанавливаю и убираю копию'); stop.abort(); });
const temp = await mkdtemp(join(tmpdir(), 'prpg-beauty-try-'));
const materials: Material[] = [];
try {
  const take = async (name: string, holes: typeof HOLES): Promise<Material> => {
    const to = join(temp, name);
    await mkdir(to);
    await plant(to, holes);
    const m = await gather(ground(join(temp, `${name}-data`)), hero(to), { net: false, signal: stop.signal });
    materials.push(m);
    return m;
  };
  const spoiled = await take('product', HOLES);
  const clean = await take('clean', []);
  console.log('Копии готовы: испорченная и нетронутая. Посаженные недостатки:');
  for (const h of HOLES) console.log(`  ${h.check} ${h.name}: ${h.file}`);
  if (!o.agree) console.log(`\nЭто был показ: наружу ничего не ушло. С --agree код копий прочитает ${new URL(o.url).host}, модель ${o.model}.`);
  else {
    const key = await readyKey(o.url, o.model, stop.signal);
    const api = createApi({ id: 'api-try0', name: new URL(o.url).host, url: o.url, model: o.model, needsKey: true, key: async () => key });
    const runner = gated(api, api.atOnce ?? AT_ONCE);
    console.log('Ищу. Первые итоги появятся через несколько минут; Ctrl+C останавливает и убирает копии.');
    const [bad, good] = await Promise.all([
      Promise.all(Array.from({ length: RUNS }, (_, i) => hunt(`Испорченная, ${i + 1}`, runner, spoiled, HOLES, stop.signal))),
      Promise.all(Array.from({ length: CLEAN }, (_, i) => hunt(`Нетронутая, ${i + 1}`, runner, clean, [], stop.signal))),
    ]);
    const all = [...bad, ...good];
    const done = bad.filter((r) => r.done);
    const enough = done.length === RUNS;
    const rules: [string, boolean | null][] = [
      [`в среднем найдено не меньше пяти из шести: ${mean(done.map((r) => r.found)).toFixed(1)}`, enough ? mean(done.map((r) => r.found)) >= 5 : null],
      [`в нетронутой копии не больше одного лишнего за запуск: ${good.map((r) => r.extra).join(', ')}. Настоящие среди них вычтите сами`, good.every((r) => r.done) ? good.every((r) => r.extra <= 1) : null],
      [`все поиски закончены: ${all.filter((r) => r.done).length} из ${all.length}`, all.every((r) => r.done)],
    ];
    console.log('\nУсловия:');
    for (const [text, ok] of rules) console.log(`  ${ok === null ? '?' : ok ? 'да ' : 'нет'} ${text}`);
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  killAll();
  for (const m of materials) await m.dispose();
  await removeDir(temp);
}
