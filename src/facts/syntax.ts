/** Код без слов: комментарии и содержимое строк заменены пробелами, длина и переводы строк прежние. */
export interface Bare {
  code: string;
  /** Строки по месту открывающей кавычки: что внутри и где закрылась. */
  strings: Map<number, { value: string; end: number }>;
  /** Не разобрали до конца: кавычка шаблона или комментарий не закрылись. */
  broken: boolean;
}

/** После этих знаков и слов косая черта начинает регулярное выражение, а не деление. */
const BEFORE_REGEX = new Set('(,=:[!&|?{};+-*%~^>');
const WORD_BEFORE = /(?:^|[^\w$.])(?:return|typeof|case|in|of|do|else|void|delete|await|yield|throw)$/;

/** Длиннее регулярное выражение в коде не бывает. */
const REGEX = 1000;

/** Один проход по тексту: время растёт вместе с файлом, а не с его квадратом. */
export function bare(text: string, lang: 'js' | 'swift'): Bare {
  const out: string[] = [];
  const strings: Bare['strings'] = new Map();
  /** Код внутри строки, `${…}` или `\(…)`: на какой глубине скобок вернуться в строку и чем она кончается. */
  const nested: { depth: number; close: string }[] = [];
  const js = lang === 'js';
  let depth = 0;
  let broken = false;
  let last = '';
  let from = 0;
  let i = 0;
  const hide = (a: number, b: number): void => { out.push(text.slice(from, a), text.slice(a, b).replace(/[^\n]/g, ' ')); from = b; };
  /** Дочитать шаблонную строку с этого места до кавычки или до `${`. */
  const template = (start: number): void => {
    let j = start;
    while (j < text.length && text[j] !== '`' && !(text[j] === '$' && text[j + 1] === '{')) j += text[j] === '\\' ? 2 : 1;
    j = Math.min(j, text.length);
    hide(start, j);
    if (j >= text.length) { broken = true; i = j; return; }
    if (text[j] === '`') { if (text[start - 1] === '`') strings.set(start - 1, { value: text.slice(start, j), end: j }); last = '`'; i = j + 1; return; }
    nested.push({ depth, close: '`' });
    last = '{';
    i = j + 2;
  };
  /** Строка Swift: в одну строку, в три кавычки или с решётками, внутри бывает код. */
  const swiftString = (start: number, close: string): void => {
    const code = `\\${close.replace(/"/g, '')}(`;
    const long = close.startsWith('"""');
    let j = start;
    while (j < text.length && !text.startsWith(close, j) && !text.startsWith(code, j) && (long || text[j] !== '\n')) j += text[j] === '\\' && close.endsWith('"') && text[j + 1] !== '\n' ? 2 : 1;
    j = Math.min(j, text.length);
    hide(start, j);
    if (text.startsWith(code, j)) { nested.push({ depth, close }); i = j + code.length; return; }
    if (long && j >= text.length) broken = true;
    i = text.startsWith(close, j) ? j + close.length : j;
  };
  while (i < text.length) {
    const c = text[i]!;
    if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); const b = e < 0 ? text.length : e; hide(i, b); i = b; continue; }
    if (!js && c === '/' && text[i + 1] === '*') {
      // В Swift комментарии вкладываются.
      const next = /\/\*|\*\//g;
      next.lastIndex = i;
      let open = 0;
      let end = -1;
      for (let m = next.exec(text); m; m = next.exec(text)) { open += m[0] === '/*' ? 1 : -1; if (open === 0) { end = next.lastIndex; break; } }
      if (end < 0) { broken = true; end = text.length; }
      hide(i, end);
      i = end;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); if (e < 0) broken = true; const b = e < 0 ? text.length : e + 2; hide(i, b); i = b; continue; }
    if (!js && (c === '"' || c === '#')) {
      let at = i;
      while (text[at] === '#') at += 1;
      if (text[at] !== '"') { i = at; continue; }
      // Строка в три кавычки всегда начинается с новой строки.
      const marks = /^"""[ \t\r]{0,20}\n/.test(text.slice(at, at + 24)) ? '"""' : '"';
      swiftString(at + marks.length, marks + text.slice(i, at));
      continue;
    }
    if (js && (c === '"' || c === "'")) {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' && text[j + 1] !== '\n' ? 2 : 1;
      j = Math.min(j, text.length);
      if (text[j] === c) strings.set(i, { value: text.slice(i + 1, j), end: j });
      hide(i + 1, j);
      last = c;
      i = text[j] === c ? j + 1 : j;
      continue;
    }
    if (js && c === '`') { template(i + 1); continue; }
    if (js && c === '/' && (last === '' || BEFORE_REGEX.has(last) || WORD_BEFORE.test(text.slice(Math.max(0, i - 12), i).trimEnd()))) {
      let j = i + 1;
      let set = false;
      while (j < text.length && j - i < REGEX && text[j] !== '\n' && (set || text[j] !== '/')) { if (text[j] === '[') set = true; else if (text[j] === ']') set = false; j += text[j] === '\\' && text[j + 1] !== '\n' ? 2 : 1; }
      if (text[j] === '/') { hide(i + 1, j); last = 'x'; i = j + 1; continue; }
    }
    if (js && c === '{') depth += 1;
    if (js && c === '}') {
      if (nested.at(-1)?.depth === depth) { nested.pop(); template(i + 1); continue; }
      depth -= 1;
    }
    if (!js && c === '(') depth += 1;
    if (!js && c === ')') {
      const back = nested.at(-1);
      if (back?.depth === depth) { nested.pop(); swiftString(i + 1, back.close); continue; }
      depth -= 1;
    }
    if (c.trim() !== '') last = c;
    i += 1;
  }
  out.push(text.slice(from));
  return { code: out.join(''), strings, broken: broken || nested.length > 0 };
}

export interface Import { /** null — куда ведёт, из текста не узнать. */ to: string | null; index: number; /** Исчезает при сборке. */ typeOnly: boolean; /** Что берут по именам; пусто — берут файл целиком. */ names?: string[] }

/** Длиннее список имён в импорте не бывает. */
const LONGEST = 5000;
const CLAUSE = /^(?:type )?[\p{ID_Continue}$ {},*]+ ?from$/u;
const namesOf = (clause: string): string[] => /^(?:type )?\{([^}]*)\} ?from$/.exec(clause)?.[1]?.split(',').map((s) => s.trim().replace(/^type /, '').replace(/ as .*$/, '')).filter(Boolean) ?? [];
/** `import(…)` — имя метода, а не загрузка: за скобкой тело или тип ответа. */
function isMethod(code: string, open: number, before: string): boolean {
  let depth = 0;
  for (let j = open; j < Math.min(code.length, open + 500); j += 1) {
    if (code[j] === '(') depth += 1;
    if (code[j] !== ')' || (depth -= 1) > 0) continue;
    const after = code.slice(j + 1, j + 40).trimStart()[0];
    return after === '{' || (after === ':' && /(?:[{};,]|\basync)$/.test(before));
  }
  return false;
}
const onlyTypes = (clause: string): boolean => {
  if (/^type (?!from$|,)/.test(clause)) return true;
  const names = /^\{([^}]*)\}/.exec(clause)?.[1]?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];
  return names.length > 0 && names.every((n) => n.startsWith('type '));
};

/** Все связи файла с другими: import, export … from, import() и require(). Непонятое не пропускаем, а называем непонятым. */
export function importsOf(text: string): Import[] {
  const { code, strings, broken } = bare(text, 'js');
  const out: Import[] = broken ? [{ to: null, index: 0, typeOnly: false }] : [];
  /** До этого места знаков, которыми кончается список имён, нет: второй раз не читаем. */
  let plain = 0;
  const skip = (at: number): number => { let j = at; while (j < code.length && /\s/.test(code[j]!)) j += 1; return j; };
  for (const m of code.matchAll(/(?<![\p{ID_Continue}$]|(?<!\.\.)\.)(import|export|require)(?![\p{ID_Continue}$])/gu)) {
    const index = m.index;
    const word = m[1]!;
    const at = skip(index + word.length);
    const next = code[at];
    const before = code.slice(Math.max(0, index - 40), index).trimEnd();
    if (next === '(' && word !== 'export') {
      const s = strings.get(skip(at + 1));
      const end = s ? skip(s.end + 1) : -1;
      if (!s || (code[end] !== ')' && code[end] !== ',') || s.value.includes('${')) { if (!isMethod(code, at, before)) out.push({ to: null, index, typeOnly: false }); continue; }
      // `typeof import('…')` и `import('…').Имя` — это типы.
      const typeOnly = /\btypeof\s{1,20}$/.test(code.slice(Math.max(0, index - 30), index)) || (word === 'import' && /^\)\s{0,20}\.\s{0,20}(?!then\b|catch\b|finally\b)\p{ID_Start}/u.test(code.slice(end, end + 60)));
      out.push({ to: s.value, index, typeOnly });
      continue;
    }
    if (word === 'require') continue;
    if (word === 'import' && next === '.') {
      if (/^\.\s{0,20}meta\s{0,20}\.\s{0,20}glob/.test(code.slice(at, at + 80))) out.push({ to: null, index, typeOnly: false });
      // `new Worker(new URL('./x.ts', import.meta.url))`: файл запускают по адресу.
      const url = /\bnew\s{1,20}URL\s{0,20}\(\s{0,20}(["'`][^"'`]*["'`])\s{0,20},\s{0,20}$/.exec(code.slice(Math.max(0, index - 400), index));
      const s = url && strings.get(Math.max(0, index - 400) + url.index + url[0].indexOf(url[1]!));
      if (s && /\.[cm]?[jt]sx?$/.test(s.value)) out.push({ to: s.value, index, typeOnly: false });
      continue;
    }
    if (word === 'import' && strings.has(at)) { out.push({ to: strings.get(at)!.value, index, typeOnly: false }); continue; }
    if (word === 'export' && !/^(?:type\s{1,20})?[*{]/.test(code.slice(at, at + 30))) continue;
    let j = Math.max(at, plain);
    const stop = Math.min(code.length, at + LONGEST);
    while (j < stop && !/["'`;=():]/.test(code[j]!)) j += 1;
    plain = j;
    const s = strings.get(j);
    const clause = s && j - at <= LONGEST ? code.slice(at, j).replace(/\s+/g, ' ').trim() : '';
    if (s && CLAUSE.test(clause)) { out.push({ to: s.value, index, typeOnly: onlyTypes(clause), names: namesOf(clause) }); continue; }
    // `import x = require('…')` найдёт require, `export { a }` никуда не ведёт, слово в тексте экрана — не оператор.
    if (word === 'import' && code[j] !== '=' && code[j] !== ':' && /(?:^|[;}])$/.test(before)) out.push({ to: null, index, typeOnly: false });
  }
  return out;
}
