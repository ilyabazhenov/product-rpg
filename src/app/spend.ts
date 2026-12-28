import type { Effort, OwnPrice, RunRecord, Spending, SpendRun } from '../contract/state.ts';
import { isPrice, OWN_PRICES, priceIn, serviceOf, type Price } from '../core/prices.ts';
import { costOf, isoDay, isPaid, type Pays } from '../core/spend.ts';
import { isApi } from '../core/types.ts';
import { isOwn } from '../platform/http.ts';
import { pastRuns } from '../store/spend.ts';
import type { Ctx } from './context.ts';
import { W } from './words/index.ts';

type Known = Pick<Ctx, 'settings' | 'runnerViews'>;
/** Подключение остаётся в настройках и удалённым: по нему узнаём адрес для прошлых запусков. */
const linkOf = (c: Pick<Known, 'settings'>, runner: string) => c.settings.apis.find((a) => a.id === runner);
const hostOf = (url: string): string | null => { try { return new URL(url).host; } catch { return null; } };
const paysByLink = (l: { key: boolean; url: string } | undefined): Pays => (l && !l.key && isOwn(l.url) ? 'own' : 'key');

/** Чем платим за эту работу. Не знаем — поля нет: гадать потом честнее, чем записать догадку. */
export function paysOf(c: Known, by: Effort | null): Pick<RunRecord, 'pays'> {
  if (!by) return {};
  if (isApi(by.runner)) { const l = linkOf(c, by.runner); return l ? { pays: paysByLink(l) } : {}; }
  const pays = c.runnerViews.find((v) => v.id === by.runner)?.pays;
  return pays ? { pays } : {};
}

function spendOf(c: Known, hero: SpendRun['hero'], r: RunRecord): SpendRun {
  const at = Date.parse(r.at);
  const runner = r.by?.runner ?? null;
  const link = runner && isApi(runner) ? linkOf(c, runner) : undefined;
  const host = link ? hostOf(link.url) : null;
  // Прежние записи не знают, чем платили: Claude Code и Codex в них — подписка, даже если вход с тех пор сменили.
  const pays = r.pays ?? (runner && isApi(runner) ? paysByLink(link) : 'subscription');
  const model = r.by?.model ?? '?';
  const price = c.settings.prices.find((p) => p.host === host && p.model === model);
  const cost = costOf({ ...r, at }, {
    pays, service: runner === 'claude' ? 'anthropic' : runner === 'codex' ? 'openai' : host ? serviceOf(host) : null,
    // Точное имя вернее выбранного: у «opus» завтра может быть другая цена. А сервис по API вправе звать ту же модель по-своему.
    models: r.model ? (runner && isApi(runner) ? [r.model, model] : [r.model]) : [model], ...(runner === 'claude' ? { writes: true } : {}), own: price ?? null,
  });
  // Сервис сам назвал сумму целиком — своя цена ничего бы не изменила.
  const open = host !== null && pays === 'key' && (r.usd === null || r.unpriced !== undefined);
  return { id: r.id, hero, at: r.at, day: isoDay(at), pays, runner, model, input: r.input, output: r.output, cached: r.cached ?? null, ...cost, ...(open ? { host, ...(price ? { price: priceIn(price) } : {}), ...(r.input > 0 && (typeof r.cached !== 'number' || r.uncounted) ? { blind: true as const } : {}) } : {}) };
}

/** Расход всех героев: и тех, кого удалили, и того, что ушло в архив. Идущая работа войдёт, когда закончится. */
export async function spending(c: Known & Pick<Ctx, 'heroes' | 'jobs' | 'dataDir'>): Promise<Spending> {
  // Сначала память, потом диск: запись, которую как раз переносят в архив, иначе выпала бы из обоих. Повтор уберём.
  const now = [...c.heroes.values()].map((h) => ({ id: h.id, name: h.name, runs: h.runs.filter((r) => !c.jobs.has(r.id)) }));
  const going = new Set(c.jobs.keys());
  const past = await pastRuns(c.dataDir, new Set(now.map((h) => h.id)));
  const heroes = new Map<string, SpendRun['hero']>();
  for (const p of past) if (p.name !== null || p.removed) heroes.set(p.id, { id: p.id, name: p.name, ...(p.removed ? { removed: true } : {}) });
  for (const h of now) heroes.set(h.id, { id: h.id, name: h.name });
  const seen = new Set<string>();
  const runs = [...now, ...past].flatMap((p) => p.runs.filter((r) => { const key = `${p.id}\n${r.id}`; return isPaid(r) && !going.has(r.id) && !seen.has(key) && Boolean(seen.add(key)); })
    .map((r) => spendOf(c, heroes.get(p.id) ?? { id: p.id, name: null }, r)));
  return { runs: runs.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), missing: [...new Set(past.filter((p) => p.torn).map((p) => p.id))].map((id) => heroes.get(id)?.name ?? null) };
}

/** Своя цена модели. Не записалось — не действует. */
export async function setPrice(c: Pick<Ctx, 'settings' | 'store' | 'changed'>, host: string, model: string, price: Price | null): Promise<void> {
  if (typeof host !== 'string' || !c.settings.apis.some((a) => hostOf(a.url) === host)) throw new Error(W.spend.host);
  if (typeof model !== 'string' || model === '' || model.length > 200) throw new Error(W.spend.model);
  if (price !== null && !isPrice(price)) throw new Error(W.spend.price);
  const rest = c.settings.prices.filter((p) => p.host !== host || p.model !== model);
  if (price && rest.length >= OWN_PRICES) throw new Error(W.spend.many(OWN_PRICES));
  const prices: OwnPrice[] = price ? [...rest, { host, model, ...priceIn(price) }] : rest;
  await c.store.changeSettings(c.settings, { prices });
  c.changed();
}
