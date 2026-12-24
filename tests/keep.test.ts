import { describe, expect, it } from 'vitest';
import { kitOf } from '../src/core/checks.ts';
import { NO_SECOND, SPLIT } from '../src/core/change.ts';
import { NO_CHATS, NO_FORM, UNPROVEN, type EvidenceReader } from '../src/core/evidence.ts';
import { fateOf, finished, firstOf, holds, stands, struck, type Now, type Seen } from '../src/core/keep.ts';
import type { Answer, Check, Evidence, Probe } from '../src/core/types.ts';

const kit = kitOf('app');
const get = (id: string): Check => kit.get(id)!;
const plain = kit.checks.find((k) => k.by === 'model' && !k.hunt && !k.release && !k.after && !k.chats)!;
const wound = get('Б3');
const hunted = kit.checks.find((k) => k.by === 'model' && k.hunt && !k.wound)!;
const quote: Evidence = { kind: 'quote', status: 'verified', file: 'src/a.ts', line: 1, quote: 'const a = 1;' };
const probe = (more: Partial<Probe> = {}): Probe => ({ was: 'yes', outcome: 'clean', places: [], flaws: [], ...more });
const a = (k: Check, more: Partial<Answer> = {}): Answer => ({ id: k.id, verdict: 'yes', why: 'Есть', evidence: [quote], judge: { by: 'model', runner: 'claude', model: 'claude-opus-5-5', effort: 'high' }, at: '2026-12-01T10:00:00.000Z', checkVersion: k.version, ...(k.hunt ? { probe: probe() } : {}), ...more });
const now: Now = { by: { runner: 'claude', model: 'opus', effort: 'high' }, chats: false };
const ok = (x: Answer, k: Check, n: Partial<Now> = {}, model = 'opus'): boolean => stands(x, k, model, { ...now, ...n });
const seen = (more: Partial<Seen> = {}): Seen => ({ changed: ['src/b.ts'], holds: true, touched: false, base: false, own: true, ...more });

describe('годится ли прежний ответ', () => {
  it('тот же исполнитель, модель, усилие и условия проверки', () => {
    expect(ok(a(plain), plain)).toBe(true);
    expect(stands(undefined, plain, 'opus', now)).toBe(false);
    expect(ok(a(plain, { checkVersion: plain.version + 1 }), plain)).toBe(false);
    expect(ok(a(plain), plain, {}, 'sonnet')).toBe(false);
    expect(ok(a(plain), plain, { by: { ...now.by, effort: 'max' } })).toBe(false);
    expect(ok(a(plain), plain, { by: { ...now.by, runner: 'codex' } })).toBe(false);
    expect(ok(a(plain, { judge: { by: 'program' } }), plain)).toBe(false);
  });
  it('«неизвестно» по нашей вине спрашиваем снова, а по вине продукта оставляем', () => {
    const bad = (more: Partial<Answer>): boolean => ok(a(plain, { verdict: 'unknown', evidence: [], ...more }), plain);
    expect(bad({ why: `${UNPROVEN}: строки нет` })).toBe(false);
    expect(bad({ why: NO_FORM })).toBe(false);
    expect(bad({ why: 'Не видно', second: SPLIT })).toBe(false);
    expect(bad({ why: 'В коде этого не видно' })).toBe(true);
  });
  it('второе мнение сорвалось — спор не решён, спрашиваем снова', () => {
    expect(ok(a(plain, { second: NO_SECOND }), plain)).toBe(false);
  });
  it('чаты разрешили — то, что без них было неизвестно, спрашиваем снова', () => {
    const k = kit.checks.find((x) => x.chats)!;
    const x = a(k, { verdict: 'unknown', why: NO_CHATS, evidence: [] });
    delete x.probe;
    expect(ok(x, k)).toBe(true);
    expect(ok(x, k, { chats: true })).toBe(false);
  });
  it('вышел новый выпуск — проверку о выпуске спрашиваем снова', () => {
    const k = kit.checks.find((x) => x.release)!;
    const x = a(k, { tag: 'v1.0' });
    expect(ok(x, k, { releasedAt: '2026-11-30T00:00:00Z', tag: 'v1.0' })).toBe(true);
    expect(ok(x, k, { tag: 'v1.1' })).toBe(false);
    expect(ok(a(k), k)).toBe(false);
    expect(ok(x, k, { releasedAt: '2026-12-02T00:00:00Z' })).toBe(false);
    expect(ok(a(plain), plain, { releasedAt: '2026-12-02T00:00:00Z' })).toBe(true);
  });
  it('поиск исключений не закончен — ответ не годится', () => {
    for (const p of [{ outcome: 'skipped' as const }, { note: 'не успела' }, { cut: 20 }, { map: { total: 9, left: 2, missed: [] } }]) {
      expect(finished(probe(p)), JSON.stringify(p)).toBe(false);
      expect(ok(a(hunted, { probe: probe(p) }), hunted), JSON.stringify(p)).toBe(false);
    }
    const none = a(hunted);
    delete none.probe;
    expect(ok(none, hunted)).toBe(false);
    expect(ok({ ...none, verdict: 'no' }, hunted)).toBe(true);
  });
});

describe('судьба ответа', () => {
  it('код тот же — оставляем, сравнить не с чем или доказательства нет — спрашиваем', () => {
    expect(fateOf(a(plain), plain, seen({ changed: [] }))).toBe('keep');
    expect(fateOf(a(plain), plain, seen({ changed: null }))).toBe('ask');
    expect(fateOf(a(plain), plain, seen({ changed: [], holds: false }))).toBe('ask');
  });
  it('обязательную проверку после правки своего кода ищем заново без разбора', () => {
    expect(fateOf(a(wound), wound, seen())).toBe('hunt');
    expect(fateOf(a(wound), wound, seen({ own: false }))).toBe('sift');
    expect(fateOf(a(hunted), hunted, seen())).toBe('sift');
    expect(fateOf(a(plain), plain, seen())).toBe('sift');
  });
  it('задетый ответ: сужаем поиск, только если первый ответ был «да» и цел', () => {
    expect(fateOf(a(hunted), hunted, seen({ touched: true }))).toBe('hunt');
    expect(fateOf(a(hunted), hunted, seen({ touched: true, base: true }))).toBe('ask');
    expect(fateOf(a(plain), plain, seen({ touched: true }))).toBe('ask');
    expect(struck(a(hunted, { verdict: 'almost', probe: probe({ was: 'almost' }) }), { base: false })).toBe('ask');
  });
  it('первый ответ берём из памяти поиска, а у чистого «да» он и есть ответ', () => {
    const kept = { why: 'Было да', evidence: [quote], named: 0 };
    expect(firstOf(a(hunted, { verdict: 'almost', why: 'Нашли дыру', probe: probe({ outcome: 'found', first: kept }) }))).toMatchObject({ verdict: 'yes', why: 'Было да' });
    expect(firstOf(a(hunted))).toMatchObject({ verdict: 'yes', why: 'Есть' });
    expect(firstOf(a(hunted, { verdict: 'almost', probe: probe({ outcome: 'found' }) }))).toBeNull();
    expect(firstOf(a(plain))).toBeNull();
  });
});

describe('доказательства на месте', () => {
  const reader = (files: Record<string, string>): EvidenceReader => ({ lines: async (f: string) => files[f]?.split('\n') ?? null }) as unknown as EvidenceReader;
  const check = (x: Answer, files: Record<string, string>): Promise<boolean> => holds(x, plain, reader(files), { now: Date.parse('2026-12-02') } as never);
  it('строка на месте или переехала — цело, пропала — нет', async () => {
    expect(await check(a(plain), { 'src/a.ts': 'const a = 1;' })).toBe(true);
    expect(await check(a(plain), { 'src/a.ts': '// новое\nconst a = 1;' })).toBe(true);
    expect(await check(a(plain), { 'src/a.ts': 'const b = 1;' })).toBe(false);
    expect(await check(a(plain), {})).toBe(false);
  });
  it('у ответа без доказательств проверять нечего, если это «неизвестно»', async () => {
    expect(await check(a(plain, { verdict: 'unknown', evidence: [] }), {})).toBe(true);
    expect(await check(a(plain, { evidence: [] }), {})).toBe(false);
    expect(await check(a(plain, { verdict: 'no', evidence: [{ kind: 'url', status: 'verified', url: 'https://example.com' }] }), {})).toBe(true);
  });
});
