/**
 * Во что обошлись оценки моделью по API: расход по видам разговоров и цена. Читает записи о запусках, никуда не ходит.
 * В выводе есть имена героев: в открытое обращение его не вставляйте.
 * Запуск: npx vite-node scripts/spend.ts [сколько последних запусков] [цена входа из кэша] [входа мимо кэша] [ответа]
 * Цены — в долларах за миллион токенов; по умолчанию deepseek-flash вне часов пик из `src/core/prices.ts`, в пик вдвое дороже.
 */
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Hero, KindSpent, RunRecord } from '../src/contract/state.ts';
import { priceAt } from '../src/core/prices.ts';

const price = priceAt('deepseek', 'deepseek-flash', Date.now())!;
const [last = 3, hit = price.cached ?? price.input, miss = price.input, out = price.output] = process.argv.slice(2).map(Number);
const dir = join(homedir(), 'Library/Application Support/ProductRPG/heroes');
const usd = (u: Pick<KindSpent, 'input' | 'output' | 'cached'>): number => ((u.cached ?? 0) * hit + (u.input - (u.cached ?? 0)) * miss + u.output * out) / 1e6;
const share = (a: number | null, b: number): string => (a === null ? '?' : `${b === 0 ? 0 : Math.round((a / b) * 100)}%`);

const heroes = await Promise.all((await readdir(dir)).filter((f) => f.endsWith('.json')).map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8')) as Hero));
const runs = heroes.flatMap((h) => h.runs.map((r): RunRecord & { hero: string } => ({ ...r, hero: h.name }))).filter((r) => r.kinds && r.by?.runner.startsWith('api-')).sort((a, b) => a.at.localeCompare(b.at)).slice(-last);
if (runs.length === 0) console.log('Запусков по API с расходом по видам ещё нет');
for (const r of runs) {
  const all = usd({ input: r.input, output: r.output, cached: r.cached ?? null });
  console.log(`\n${r.hero}, ${r.by!.model}, ${r.reason}, ${r.at.slice(0, 16)}: $${all.toFixed(3)}, ${Math.round(r.ms / 1000)} с${typeof r.cached === 'number' ? '' : ', о кэше сервис не сказал — цена завышена'}`);
  console.table(Object.fromEntries(Object.entries(r.kinds!).map(([k, u]) => [k, {
    разговоров: u.asks, ходов: u.turns ?? '?', цена: `$${usd(u).toFixed(3)}`, доля: share(usd(u), all), 'из кэша': share(u.cached, u.input),
    'первый ход из кэша': u.first ? share(u.first.cached, u.first.input) : '?', 'просили список': u.listed ?? '?', секунд: Math.round(u.ms / 1000), 'самый долгий': u.longest === undefined ? '?' : Math.round(u.longest / 1000),
  }])));
  // Записи до 22 декабря 2026 этого не знают, а первые знают только часть.
  const looks = Object.entries(r.kinds!).flatMap(([k, { looks: l }]) => (l ? [[k, {
    поисков: l.searches, 'с соседями': l.around, 'по именам': l.named ?? '?', чтений: l.reads, мест: l.places,
    'тыс. знаков из поиска': l.found === undefined ? '?' : Math.round(l.found / 1000), 'из чтения': l.text === undefined ? '?' : Math.round(l.text / 1000), 'прочитано повторно': l.lines === undefined ? '?' : share(l.again ?? 0, l.lines),
  }] as const] : []));
  if (looks.length > 0) console.table(Object.fromEntries(looks));
}
