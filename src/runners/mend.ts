/** Модели портят JSON одинаково: кавычка, черта или перенос из кода внутри строки, лишняя запятая или скобка в конце. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const parse = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };

const CONTROL: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };
const ESCAPE = /\\(?:["\\/bfnrt]|u[\da-fA-F]{4})/y;
const KEY_NEXT = /\s*:/y;
const FIELD_NEXT = /\s*,\s*"([^"\\\n]{1,40})"\s*:/y;
const VALUE_LAST = /\s*(?:,\s*)?\}\s*(?:[,{}\]]|$|```)/y;
const ITEM_NEXT = /\s*(?:,\s*["{[\d\-tfn]|(?:,\s*)?\]\s*(?:[,}\]]|$))/y;
const SPARE_COMMA = /,\s*[}\]]/y;
const TAIL = /^[\s}\]]*(?:```\s*)?$/;
const at = (r: RegExp, s: string, i: number): RegExpExecArray | null => { r.lastIndex = i; return r.exec(s); };

/** Что пришлось чинить во всём ответе. `escapes` — верные с виду `\n`, `\b`, `\\`: рядом с починкой они могли быть и просто текстом кода. */
interface Doubt { fixed: number; escapes: number }
interface Level { list: boolean; /** Ждём имя поля, а не значение. */ key: boolean; seen: Set<string> }

/** Кавычка перед этим местом закрывает строку; иначе она из текста. Чужое имя поля — тоже текст: так выглядит цитата из JSON. */
function closes(s: string, i: number, { list, key }: Level, names: ReadonlySet<string>): boolean {
  if (list) return at(ITEM_NEXT, s, i) !== null;
  if (key) return at(KEY_NEXT, s, i) !== null;
  const next = at(FIELD_NEXT, s, i);
  return next ? names.has(next[1]!) : at(VALUE_LAST, s, i) !== null;
}

/** Строка с позиции за открывающей кавычкой. null — оборвана или понять её можно по-разному. */
function stringAt(s: string, from: number, level: Level, names: ReadonlySet<string>, doubt: Doubt): { text: string; end: number } | null {
  let text = '';
  let quotes = 0;
  let escaped = 0;
  let early = false;
  let raw = false;
  /** Где в тексте стоят `\/`: в JSON это просто косая черта, а в регулярке, записанной как есть, — две буквы. */
  const slashes: number[] = [];
  for (let i = from; i < s.length; i += 1) {
    const x = s[i]!;
    if (x === '"') {
      if (!closes(s, i + 1, level, names)) { quotes += 1; text += '\\"'; continue; }
      doubt.fixed += quotes;
      // Кавычки в тексте ходят парами: без пары строка закрылась посреди него. В списке от этого зависит число ответов.
      // Черта перед настоящей закрывающей кавычкой затянула бы в строку соседние поля.
      if (raw) for (const n of slashes.reverse()) text = `${text.slice(0, n)}\\${text.slice(n)}`;
      else doubt.escapes += slashes.length;
      return quotes % 2 || (level.list && (quotes + escaped) % 2) || (quotes && early) ? null : { text, end: i };
    }
    if (x === '\\') {
      const e = at(ESCAPE, s, i)?.[0];
      // Рядом с неверной чертой строка записана как есть, и `\/` в ней — тоже текст.
      if (!e) { doubt.fixed += 1; raw = true; }
      else if (e === '\\/') slashes.push(text.length);
      else if (e === '\\"') { escaped += 1; early ||= closes(s, i + 2, level, names); }
      else doubt.escapes += 1;
      text += e ?? '\\\\';
      i += e ? e.length - 1 : 0;
      continue;
    }
    text += x < ' ' ? CONTROL[x] ?? `\\u${x.charCodeAt(0).toString(16).padStart(4, '0')}` : x;
  }
  return null;
}

/** Тот же текст, но с исправленными строками; null — догадываться пришлось бы о смысле. */
function repaired(s: string, names: ReadonlySet<string>): string | null {
  const start = /^\s*(?:```(?:json)?\s*)?(?=\{)/i.exec(s);
  if (!start) return null;
  const stack: Level[] = [];
  const doubt: Doubt = { fixed: 0, escapes: 0 };
  let out = '';
  for (let i = start[0].length; i < s.length; i += 1) {
    const c = s[i]!;
    const top = stack.at(-1);
    if (c === '"') {
      const got = top && stringAt(s, i + 1, top, names, doubt);
      if (!got) return null;
      if (!top.list && top.key) {
        // Незнакомое или второе такое же поле — значит, строка выше закрылась не там.
        if (!names.has(got.text) || top.seen.has(got.text)) return null;
        top.seen.add(got.text);
      }
      out += `"${got.text}"`;
      i = got.end;
    } else if (c === '{' || c === '[') {
      stack.push({ list: c === '[', key: c === '{', seen: new Set() });
      out += c;
    } else if (c === '}' || c === ']') {
      if (!top || top.list !== (c === ']')) return null;
      stack.pop();
      out += c;
      if (stack.length > 0) continue;
      return (doubt.fixed && doubt.escapes) || !TAIL.test(s.slice(i + 1)) ? null : out;
    } else {
      if (top && !top.list && (c === ':' || c === ',')) top.key = c === ',';
      if (c !== ',' || !at(SPARE_COMMA, s, i)) out += c;
    }
  }
  return null;
}

/** Все имена полей, которые бывают в ответе по этой форме. */
export function namesIn(schema: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) for (const x of schema) namesIn(x, into);
  else if (isObj(schema)) {
    if (isObj(schema.properties)) for (const k of Object.keys(schema.properties)) into.add(k);
    for (const v of Object.values(schema)) namesIn(v, into);
  }
  return into;
}

/** Объект из ответа модели, даже если строки в нём записаны с ошибкой. undefined — не разобрать: не уверены — переспрашиваем. */
export function objectIn(text: string, names: ReadonlySet<string>): Obj | undefined {
  const v = parse(text);
  if (isObj(v)) return v;
  // Бывает и объект, записанный строкой.
  const again = typeof v === 'string' ? parse(v) : undefined;
  if (isObj(again)) return again;
  const fixed = repaired(typeof v === 'string' ? v : text, names);
  const got = fixed === null ? undefined : parse(fixed);
  return isObj(got) ? got : undefined;
}

/** Чем именно испорчен ответ — для журнала: сам ответ туда нельзя, в нём куски чужого кода. */
export function brokenKind(text: string): string {
  try { JSON.parse(text); return 'не объект'; } catch (e) {
    const said = e instanceof Error ? e.message : '';
    return /escape/i.test(said) ? 'обратная черта в строке' : /control char/i.test(said) ? 'перенос в строке' : /unterminated|end of JSON/i.test(said) ? 'оборван'
      : /after (property value|array element)/i.test(said) ? 'кавычка в строке' : 'другое';
  }
}

/** Половина знака из двух частей: срез мог пройти посреди эмодзи, а такой запрос сервис не примет. */
const HALF = /\p{Surrogate}/gu;

/** Где сломалось — для модели: своего испорченного ответа она в истории не увидит. */
export function whereBroken(text: string): string {
  let said = 'нужен объект';
  try { JSON.parse(text); } catch (e) { said = e instanceof Error ? e.message.slice(0, 200) : said; }
  const n = Number(/position (\d+)/.exec(said)?.[1] ?? NaN);
  const near = Number.isFinite(n) ? `. Место ошибки отмечено ⟂: ${text.slice(Math.max(0, n - 80), n)}⟂${text.slice(n, n + 40)}` : '';
  return `это не JSON: ${`${said}${near}`.replace(HALF, '')}\nВнутри строк пиши \\" вместо кавычки, \\\\ вместо обратной черты и \\n вместо переноса. Цитаты бери короче`;
}
