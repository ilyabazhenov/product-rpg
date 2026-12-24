import { describe, expect, it } from 'vitest';
import { jsonIn } from '../src/runners/apiTools.ts';
import { ANSWER_SCHEMA } from '../src/core/form.ts';
import { brokenKind, namesIn, objectIn as read, whereBroken } from '../src/runners/mend.ts';
import { createApi } from '../src/runners/api.ts';
import { fakeApi, results, type Say } from './fakeApi.ts';
import { tmp } from './helpers.ts';

const names = new Set([...namesIn(ANSWER_SCHEMA), 'a', 'b']);
const objectIn = (s: string) => read(s, names);
const quote = (raw: string): string => `{"answers":[{"id":"П1","why":"Есть","evidence":[{"file":"a.ts","quote":"${raw}","line":3}]}],"run":"r"}`;
const said = (raw: string): unknown => (objectIn(quote(raw)) as { answers: { evidence: { quote: string }[] }[] } | undefined)?.answers[0]!.evidence[0]!.quote;

describe('испорченный JSON от модели', () => {
  it('верный не трогает', () => {
    for (const v of [{}, { a: 'x\n"y"\\d', b: [1, null, true, { c: '}' }] }, { a: '", "b": "' }]) expect(objectIn(JSON.stringify(v, null, 2))).toEqual(v);
  });
  it('код внутри строки остаётся кодом', () => {
    for (const code of ['const a = "b";', 'f("a", "b")', '["a", "b"]', '{"a"}', 'if (x) { y("z") }', '/\\d+\\s*\\.ts$/', 'C:\\Users\\x', 'первая\n\tвторая', '""', 'x\u0001y', '"strict": true, "x": "y", "coverage": "100%"']) {
      expect(said(code), code).toBe(code);
    }
  });
  it('регулярка с косой чертой, записанная как есть: `\\/` рядом с неверной чертой — тоже текст', () => {
    for (const code of ['/^\\/\\d/', 'https?:\\/\\/[\\w.-]+', '\\d+\\/', '\\.get\\("\\/api"\\)']) expect(said(code), code).toBe(code);
    // Черта в одной строке ничего не говорит о другой.
    expect(objectIn('{"why":"/\\d+/","quote":"a\\/b"}')).toBeUndefined();
  });
  it('вид поломки называет без куска ответа', () => {
    expect([quote('/\\d/'), quote('a "b" c'), quote('a\nb'), '{"a":"обор', '1', '{"a":[1}'].map(brokenKind)).toEqual(['обратная черта в строке', 'кавычка в строке', 'перенос в строке', 'оборван', 'не объект', 'кавычка в строке']);
  });
  it('верные экранирования рядом с ошибкой не удваивает', () => {
    expect(said('a \\"b\\" и "c"')).toBe('a "b" и "c"');
  });
  it('лишнее по краям и объект строкой', () => {
    for (const s of ['{"a":["x",],}', '```json\n{"a":["x"]}\n```', '{"a":["x"]}}', '{"a":["x"]}\n]}', JSON.stringify('{"a":["x"]}')]) expect(objectIn(s), s).toEqual({ a: ['x'] });
    expect(jsonIn('Вот: {"a":"путь \\d"} готово', names)).toEqual({ a: 'путь \\d' });
  });
  it('о смысле не догадывается', () => {
    for (const s of ['', 'нет', '[]', '1', '{"a":"обор', '{"a":["x"', '{"a":"x"} {"a":"y"}', '{"a":[1}', '{"a":"x" "b":1}']) expect(objectIn(s), s).toBeUndefined();
    for (const code of ['a "b', '"x": "1", "file": "b"', '/\\bfoo\\d+\\b/', '/^\\/"api"/', 'C:\\', 's.split("\\n")', 'new RegExp("\\bfoo\\b")', 'log("x\\n");', '`// a\\n${b["c"]}`']) expect(objectIn(quote(code)), code).toBeUndefined();
    // Сомнение в одной строке — сомнение во всём ответе: иначе опасное исключение потерялось бы молча.
    expect(objectIn('{"why":"/\\d+/","quote":"/\\bfoo\\b/"}')).toBeUndefined();
    expect(objectIn('{"exceptions":["{\\"id\\": \\"Р50\\", \\"stat\\": \\"rel", "from\\": 1"],"why":"a "b" c"}')).toBeUndefined();
    // Одно исключение не превращаем в несколько: от их числа зависит ответ.
    for (const x of ['нет подписи у t("a", "b", "c", "d")', 'кнопки "Да", "Нет" без подписи']) expect(objectIn(`{"exceptions":["${x}"]}`), x).toBeUndefined();
    expect(objectIn('{"id":"П1","why":"путь C:\\","exceptions":[],"evidence":[{"file":"a"}]}')).toBeUndefined();
  });
  it('длинный хвост не подвешивает', () => {
    const started = Date.now();
    for (const s of [`{"a":"x"${' '.repeat(300_000)}`, `{"a":["x"${'\n'.repeat(300_000)}`, `{"a":["\n",${'[1,],'.repeat(40_000)}]}`, `{"a":"${'"'.repeat(300_000)}`]) objectIn(s);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
  it('место ошибки называет', () => {
    expect(whereBroken('{"a":"x" "b":1}')).toMatch(/это не JSON: .*⟂: \{"a":"x" ⟂"b":1\}/);
    expect(whereBroken('1')).toContain('нужен объект');
    expect(whereBroken(`{"a":"x" ${'😀'.repeat(60)}`)).not.toMatch(/\p{Surrogate}/u);
  });
});

describe('модель по API присылает испорченный JSON', () => {
  const schema = { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'string' } } };
  const run = async (say: (n: number) => Say) => {
    const s = await fakeApi(say);
    const api = createApi({ id: 'api-test1', name: 'Сервис', url: s.url, model: 'fake', needsKey: true, key: async () => 'secret-key-1', pauses: [1] });
    try { return { reply: await api.ask({ dir: tmp(), system: 'с', prompt: 'в', schema, model: 'fake', effort: 'default', timeoutMs: 20_000 }).catch((e: unknown) => e), chats: s.chats() }; } finally { await s.close(); }
  };
  const send = (args: string): Say => ({ calls: [{ name: 'answer', args }] });

  it('понятное принимает с первого раза', async () => {
    const r = await run(() => send('{"ok": "const a = "b"; /\\d/"}'));
    expect(r.reply).toMatchObject({ json: { ok: 'const a = "b"; /\\d/' } });
    expect(r.chats).toHaveLength(1);
  });
  it('починенное, но не по форме, модель видит в истории', async () => {
    const r = await run((n) => send(n === 1 ? '{"ok": {"ok": "a "b" c"}}' : '{"ok":"да"}'));
    expect(r.reply).toMatchObject({ json: { ok: 'да' } });
    expect(r.chats[1]!.body!.messages[2]).toMatchObject({ tool_calls: [{ function: { arguments: JSON.stringify({ ok: { ok: 'a "b" c' } }) } }] });
  });
  it('непонятное возвращает с местом ошибки, человеку кусков ответа не показывает', async () => {
    const r = await run(() => send('{"ok":"СЕКРЕТ" "b":1}'));
    expect(results(r.chats[1]!)[0]).toContain('СЕКРЕТ" ⟂"b"');
    expect(r.reply).toMatchObject({ kind: 'format', message: 'Исполнитель ответил не по форме. Повторите или выберите другую модель. Что не так: в ответе испорчен JSON' });
  });
});
