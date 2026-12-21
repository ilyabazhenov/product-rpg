/** Узел XML без атрибутов отдельно: нам нужны имена, текст и несколько атрибутов в .NET. */
export interface Tag { name: string; attrs: Record<string, string>; text: string; kids: Tag[] }

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s: string): string => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, n: string) => ENTITY[n]!);

/**
 * Проход по тегам. Своих сущностей и внешних ссылок не раскрывает: файл чужой.
 * null — теги не сошлись.
 */
export function xml(text: string | null): Tag | null {
  if (text === null) return null;
  const root: Tag = { name: '', attrs: Object.create(null) as Record<string, string>, text: '', kids: [] };
  const stack = [root];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('<', at);
    const top = stack.at(-1)!;
    if (open < 0) break;
    top.text += plain(text.slice(at, open));
    const skip = ([['<!--', '-->'], ['<![CDATA[', ']]>'], ['<?', '?>'], ['<!', '>']] as const).find(([a]) => text.startsWith(a, open));
    if (skip) {
      const end = text.indexOf(skip[1], open + skip[0].length);
      if (end < 0) return null;
      if (skip[0] === '<![CDATA[') top.text += text.slice(open + 9, end);
      at = end + skip[1].length;
      continue;
    }
    const close = text.indexOf('>', open);
    if (close < 0) return null;
    const body = text.slice(open + 1, close);
    at = close + 1;
    if (body.startsWith('/')) { if (stack.length < 2 || stack.pop()!.name !== body.slice(1).trim()) return null; continue; }
    const name = /^[^\s/]+/.exec(body)?.[0] ?? '';
    const tag: Tag = { name, attrs: Object.create(null) as Record<string, string>, text: '', kids: [] };
    for (const m of body.slice(name.length, 4000).matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) tag.attrs[m[1]!] = plain(m[2] ?? m[3] ?? '');
    top.kids.push(tag);
    if (!body.endsWith('/')) stack.push(tag);
  }
  return stack.length === 1 ? root : null;
}

export const kid = (t: Tag | undefined, ...path: string[]): Tag | undefined => path.reduce<Tag | undefined>((a, n) => a?.kids.find((k) => k.name === n), t);
export const kids = (t: Tag | undefined, name: string): Tag[] => t?.kids.filter((k) => k.name === name) ?? [];
export const value = (t: Tag | undefined, ...path: string[]): string => kid(t, ...path)?.text.trim() ?? '';
export function every(t: Tag | undefined, name: string): Tag[] {
  const out: Tag[] = [];
  const left = t ? [t] : [];
  while (left.length > 0) { const n = left.pop()!; if (n.name === name) out.push(n); left.push(...n.kids); }
  return out;
}
