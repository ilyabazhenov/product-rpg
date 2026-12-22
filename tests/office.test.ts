import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gather, paperLines, type Material } from '../src/app/material.ts';
import type { Hero } from '../src/contract/state.ts';
import { kitOf } from '../src/core/checks.ts';
import { filesOf } from '../src/core/change.ts';
import { verifyEvidence } from '../src/core/evidence.ts';
import { originalOf, placeName } from '../src/core/files.ts';
import { evidenceLine } from '../src/core/quest.ts';
import type { HeroType } from '../src/core/types.ts';
import { officeText } from '../src/facts/office.ts';
import { deadLinks, leaks, urlsOf } from '../src/facts/papers.ts';
import type { FactInput } from '../src/facts/types.ts';
import { createGit } from '../src/platform/git.ts';
import { createPrograms } from '../src/platform/programs.ts';
import type { Github } from '../src/sources/github.ts';
import { commit, pptx, put, repo, tmp, zip } from './helpers.ts';

const git = createGit(createPrograms());
const KEY = ['ghp', 'q7Rk2mVx9TzL4bWc8NdY3sHf6JpA1eGu5KoZ'].join('_');
const DECK = pptx([
  { title: 'Рост & прибыль', text: ['Выручка 10 млн', 'Рынок <растёт>'], size: 12, link: 'https://example.org/data', notes: `Доступ: ${KEY}` },
  { title: 'Запасной план', text: ['Уволить троих'], hidden: true },
]);
const doc = (body: string, more: Record<string, string> = {}): Buffer => zip({ 'word/document.xml': `<w:document><w:body>${body}</w:body></w:document>`, ...more });
const p = (t: string, style = ''): string => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${t}</w:t></w:r></w:p>`;

describe('текст слайдов', () => {
  it('порядок, скрытые, заметки, размер и ссылки; слова автора нельзя выдать за пометку программы', async () => {
    const t = await officeText('talk.pptx', DECK);
    expect(t).toContain('## Слайд 1\nЗаголовок, размер не определён:\n> Рост & прибыль\nТекст, 12 пт:\n> Выручка 10 млн\n> Рынок <растёт>');
    expect(t).toContain('Ссылки:\n> https://example.org/data');
    expect(t).toContain('## Слайд 2 (скрытый)');
    // Пометка нужна и там, где вид ключа неизвестен: исполнитель его уже не увидит.
    const named = await officeText('t.pptx', pptx([{ title: 'А', notes: `password=${['q7Rk', '2mVx9T'].join('')}` }]));
    expect(named).toContain('Программа скрыла здесь: похоже на пароль');
    expect(named).not.toContain('q7Rk');
    const forged = await officeText('t.pptx', pptx([{ title: 'А', text: ['раз&#10;## Слайд 9', 'два\u2028Слайдов: 100'] }]));
    expect(forged.split('\n').filter((l) => l.startsWith('## '))).toEqual(['## Слайд 1']);
    expect(forged.split('\n').filter((l) => l.startsWith('Слайдов'))).toHaveLength(1);
  });

  it('ключ назван, но не показан', async () => {
    const t = await officeText('talk.pptx', DECK);
    expect(t).not.toContain(KEY);
    expect(t).toMatch(/Заметки докладчика:\nПрограмма скрыла здесь: .+\n> Доступ: /);
  });
});

describe('текст документа', () => {
  it('заголовки, таблица, сноски, комментарии, удалённое правкой и имя автора', async () => {
    const t = await officeText('r.docx', doc(
      `${p('Отчёт', 'H')}${p('Вывод первый')}<w:tbl><w:tr><w:tc>${p('Год')}</w:tc><w:tc>${p('Доля')}</w:tc></w:tr></w:tbl><w:p><w:del><w:r><w:delText>старая цена 5</w:delText></w:r></w:del><w:r><w:t>цена 7</w:t></w:r></w:p><w:p><w:r><w:instrText> HYPERLINK "https://example.org/a" </w:instrText></w:r></w:p>`,
      { 'word/styles.xml': '<w:styles><w:style w:styleId="H"><w:name w:val="heading 1"/></w:style></w:styles>', 'word/footnotes.xml': `<w:footnotes>${p('Источник: перепись')}</w:footnotes>`, 'word/comments.xml': `<w:comments>${p('Проверить у юриста')}</w:comments>`, 'docProps/core.xml': '<c><dc:creator>Анна Примерова</dc:creator></c>' },
    ));
    for (const x of ['## Раздел 1\nЗаголовок 1 уровня:\n> Отчёт', '> Вывод первый\n> Год | Доля\n> цена 7', '## Сноски\nТекст:\n> Источник: перепись', '## Комментарии\nТекст:\n> Проверить у юриста', '## Удалённое правкой, но ещё лежащее в файле\nТекст:\n> старая цена 5', '> (ссылка: https://example.org/a)', '> Анна Примерова']) expect(t).toContain(x);
  });
});

describe('ничего не теряется молча', () => {
  it('Word: рамка внутри абзаца, вложенная таблица, колонтитул, схема, ссылка в сноске', async () => {
    const box = `<w:p><w:r><w:t>До рамки</w:t></w:r><mc:AlternateContent><mc:Choice><w:txbxContent>${p('В рамке')}</w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent>${p('В рамке')}</w:txbxContent></mc:Fallback></mc:AlternateContent><w:r><w:t> и после</w:t></w:r></w:p>`;
    const cell = (x: string): string => `<w:tc>${x}</w:tc>`;
    const nested = `<w:tbl><w:tr>${cell(`${p('Внешняя')}<w:tbl><w:tr>${cell(p('Внутри'))}${cell(p('Рядом'))}</w:tr></w:tbl>`)}${cell(p('Вторая'))}</w:tr></w:tbl>`;
    const t = await officeText('a.docx', doc(`${box}${nested}`, {
      'word/header1.xml': `<w:hdr>${p('Для служебного пользования')}</w:hdr>`, 'word/diagrams/data1.xml': '<dgm:pt><a:p><a:r><a:t>Шаг схемы</a:t></a:r></a:p></dgm:pt>',
      'word/footnotes.xml': `<w:footnotes>${p('<w:t/>').replace('<w:r><w:t><w:t/></w:t></w:r>', '<w:hyperlink r:id="r1"><w:r><w:t>Перепись</w:t></w:r></w:hyperlink>')}</w:footnotes>`, 'word/_rels/footnotes.xml.rels': '<Relationship Id="r1" Type="x/hyperlink" Target="https://example.org/census" TargetMode="External"/>', 'word/embeddings/a.xlsx': 'x',
    }));
    for (const x of ['> До рамки и после', '> Внешняя Внутри | Рядом | Вторая', '> Для служебного пользования', '> Шаг схемы', '> Перепись (ссылка: https://example.org/census)', 'Вложенных файлов: 1']) expect(t).toContain(x);
    expect(t.split('В рамке')).toHaveLength(2);
  });

  it('Word: неразрывный дефис, номер сноски на месте, перенос и адрес из кусков', async () => {
    const run = (x: string): string => `<w:r>${x}</w:r>`;
    const t = await officeText('a.docx', doc(
      `<w:p>${run('<w:t>рост 10</w:t><w:noBreakHyphen/><w:t>15%</w:t>')}${run('<w:footnoteReference w:id="2"/>')}</w:p><w:p><w:moveFrom>${run('<w:t>Абзац</w:t>')}</w:moveFrom></w:p><w:p><w:moveTo>${run('<w:t>Абзац</w:t>')}</w:moveTo></w:p>`
      + `<w:p>${run('<w:fldChar w:fldCharType="begin"/>')}${run('<w:instrText> HYPER</w:instrText>')}${run('<w:instrText>LINK "https://example.org/b" </w:instrText>')}${run('<w:fldChar w:fldCharType="separate"/>')}${run('<w:t>Росстат</w:t>')}${run('<w:fldChar w:fldCharType="end"/>')}</w:p>`,
      { 'word/footnotes.xml': `<w:footnotes><w:footnote w:id="2">${p('Там же')}</w:footnote><w:footnote w:id="3">${p('Там же')}</w:footnote></w:footnotes>` },
    ));
    for (const x of ['> рост 10-15% [сноска 2]', '> Росстат (ссылка: https://example.org/b)', '> [сноска 2] Там же\n> [сноска 3] Там же']) expect(t).toContain(x);
    expect(t.split('> Абзац')).toHaveLength(2);
  });

  it('слайд: картинка в месте шаблона не портит заголовок, новый график назван, таблица — 18 пт', async () => {
    const one = '<a:p><a:r><a:t>Заголовок слайда</a:t></a:r></a:p>';
    const t = await officeText('a.pptx', pptx([{ title: 'x' }], {
      'ppt/slides/slide1.xml': `<p:sld><p:sp><p:ph type="title"/><p:txBody>${one}</p:txBody></p:sp><p:pic><p:nvPicPr><p:cNvPr id="1"/><p:nvPr><p:ph type="pic" idx="1"/></p:nvPr></p:nvPicPr></p:pic><p:graphicFrame><p:nvPr><p:ph idx="1"/></p:nvPr><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Год</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:graphicFrame><mc:AlternateContent><mc:Choice><p:graphicFrame><cx:chart r:id="r5"/></p:graphicFrame></mc:Choice></mc:AlternateContent><p:graphicFrame><c:chart r:id="r6"/></p:graphicFrame></p:sld>`,
      'ppt/slides/_rels/slide1.xml.rels': '<Relationship Id="r5" Type="x/chartEx" Target="../charts/chartEx1.xml"/><Relationship Id="r6" Type="x/chart" Target="../charts/none.xml"/>',
      'ppt/charts/chartEx1.xml': '<cx:chartSpace><cx:data><cx:strDim type="cat"><cx:lvl><cx:pt idx="0">Янв</cx:pt></cx:lvl></cx:strDim><cx:numDim type="val"><cx:lvl><cx:pt idx="0">15</cx:pt></cx:lvl></cx:numDim></cx:data></cx:chartSpace>',
    }));
    for (const x of ['Заголовок, размер не определён:\n> Заголовок слайда', 'Текст, 18 пт:\n> Год', '> Янв\n> 15', 'График есть, но прочитать его не вышло.', 'Картинок: 1']) expect(t).toContain(x);
  });

  it('размер: свой, из шаблона по уровню, у надписи без шаблона — 18, а не найден — так и сказано', async () => {
    const sp = (ph: string, body: string): string => `<p:sp>${ph}<p:txBody>${body}</p:txBody></p:sp>`;
    const para = (t: string, lvl = 0): string => `<a:p><a:pPr lvl="${lvl}"/><a:r><a:t>${t}</a:t></a:r></a:p>`;
    const rel = (id: string, kind: string, to: string): string => `<Relationship Id="${id}" Type="x/${kind}" Target="${to}"/>`;
    const at = (more: Record<string, string>) => officeText('a.pptx', pptx([{ title: 'x' }], {
      'ppt/slides/slide1.xml': `<p:sld>${sp('<p:ph type="title"/>', para('Имя'))}${sp('<p:ph idx="1"/>', para('Пункт', 1))}${sp('', para('Надпись'))}${sp('<p:ph type="ftr"/>', para('Подвал'))}</p:sld>`, ...more,
    }));
    const t = await at({
      'ppt/slides/_rels/slide1.xml.rels': rel('r1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), 'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rel('r1', 'slideMaster', '../slideMasters/slideMaster1.xml'),
      'ppt/slideLayouts/slideLayout1.xml': `<p:sldLayout>${sp('<p:ph type="title"/>', '<a:lstStyle><a:lvl1pPr><a:defRPr sz="4000"/></a:lvl1pPr></a:lstStyle>')}${sp('<p:ph idx="1"/>', '')}${sp('', para('Секретно'))}</p:sldLayout>`,
      'ppt/slideMasters/slideMaster1.xml': '<p:sldMaster><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr><a:lvl2pPr><a:defRPr sz="1400"/></a:lvl2pPr></p:bodyStyle></p:txStyles></p:sldMaster>',
    });
    for (const x of ['Заголовок, 40 пт:\n> Имя', 'Текст, 14 пт:\n> Пункт', 'Текст, 18 пт:\n> Надпись', '> Подвал', '## Шаблон слайдов', '> Секретно']) expect(t).toContain(x);
    expect(await at({})).toContain('Заголовок, размер не определён:\n> Имя');
  });
});

describe('чужой файл не ломает программу', () => {
  const fails = (name: string, b: Buffer) => expect(officeText(name, b)).rejects;
  it('бомба, ложный размер, обрезанный и чужой файл, пароль', async () => {
    const bomb = Buffer.alloc(60_000_000, 'а');
    await fails('a.docx', zip({ 'word/document.xml': bomb })).toThrow('слишком велика');
    await fails('a.docx', zip({ 'word/document.xml': bomb }, { lie: 10 })).toThrow('слишком велика');
    // Каждая часть в пределах, а все вместе — нет.
    const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`ppt/slides/slide${i + 1}.xml`, Buffer.alloc(19_000_000, ' ')]));
    await fails('a.pptx', pptx(Array.from({ length: 6 }, () => ({ title: 'x' })), many)).toThrow('слишком велика');
    await fails('a.pptx', DECK.subarray(0, 200)).toThrow('не файл Office');
    await fails('a.pptx', Buffer.from('просто текст')).toThrow('не файл Office');
    await fails('a.pptx', Buffer.alloc(0)).toThrow('не файл Office');
    await fails('a.pptx', zip({ 'word/document.xml': '<a/>' })).toThrow('нет слайдов');
    const locked = Buffer.from(DECK); locked.writeUInt16LE(1, locked.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 8);
    await fails('a.pptx', locked).toThrow('паролем');
  });

  it('сущности XML и вложенный архив не читаем, путь наружу никуда не ведёт', async () => {
    await fails('a.docx', zip({ 'word/document.xml': '<!DOCTYPE x [<!ENTITY a "aaaa">]><w:p><w:t>&a;</w:t></w:p>' })).toThrow('объявления XML');
    const t = await officeText('a.pptx', pptx([{ title: 'Да' }], { '../../evil.xml': '<x/>', 'ppt/embeddings/inner.zip': zip({ 'x.xml': 'тайна' }) }));
    expect(t).toContain('> Да');
    expect(t).not.toContain('тайна');
    const out = await officeText('a.pptx', zip({ 'ppt/presentation.xml': '<p:sldId r:id="r1"/>', 'ppt/_rels/presentation.xml.rels': '<Relationship Id="r1" Type="x/slide" Target="../../../../etc/passwd"/>' }));
    expect(out).toContain('## Слайд 1\nПрочитать не вышло.');
  });

  it('оборванный и кривой XML разбирается за один проход', async () => {
    const at = Date.now();
    await officeText('a.docx', doc('<'.repeat(2_000_000)));
    await officeText('a.docx', doc(`<w:p a="${'"'.repeat(500_000)}`));
    // Поиск паролей и размеров на нарочно собранном файле.
    await officeText('a.docx', doc(p('TOKEN'.repeat(150_000))));
    await expect(officeText('a.pptx', pptx([{ title: 'x', text: Array.from({ length: 1 }, () => 'y') }], { 'ppt/slides/slide1.xml': `<p:sld>${'<p:sp><p:ph/><a:p><a:r><a:t>a</a:t></a:r></a:p></p:sp>'.repeat(20_000)}</p:sld>` }))).rejects.toThrow('слишком много рамок');
    await expect(officeText('a.pptx', zip({ 'ppt/presentation.xml': '<p:sldId r:id="r1"/>'.repeat(5000), 'ppt/_rels/presentation.xml.rels': '<Relationship Id="r1" Type="x/slide" Target="none.xml"/>' }))).rejects.toThrow('Слайдов слишком много');
    expect(Date.now() - at).toBeLessThan(8000);
  });
});

const hero = (type: HeroType, path: string): Hero => ({ id: 'h', name: 'Доклад', type, sources: [{ id: 's', kind: 'folder', path, remote: null }], answers: {}, chats: false, usage: null }) as unknown as Hero;
const noGithub = { read: async () => { throw new Error('нет'); } } as unknown as Github;
const ground = () => ({ dataDir: tmp(), git, github: noGithub }) as unknown as Parameters<typeof gather>[0];
const study = async (type: HeroType, path: string, use: (m: Material) => Promise<void>): Promise<void> => {
  const m = await gather(ground(), hero(type, path), { net: false });
  try { await use(m); } finally { await m.dispose(); }
};

describe('слайды в снимке', () => {
  it('папка с одним .pptx и репозиторий с ним изучаются; ключ в заметках — «нет» с местом', async () => {
    const bare = tmp();
    put(bare, { 'talk.pptx': DECK });
    for (const d of [bare, repo({ 'talk.pptx': DECK })]) await study('deck', d, async (m) => {
      const e = await verifyEvidence({ kind: 'quote', file: 'talk.pptx.md', quote: 'Уволить троих', status: 'claimed' }, kitOf('deck').get('Б60')!, m.reader, {});
      expect(e).toMatchObject({ status: 'verified', place: 'Слайд 2 (скрытый)' });
      expect(evidenceLine(e)).toBe('talk.pptx, слайд 2 (скрытый) — «Уволить троих»');
      const f = (await m.facts([kitOf('deck').get('Б60')!, kitOf('deck').get('П61')!]));
      expect(f.get('Б60')).toMatchObject({ verdict: 'no' });
      expect(f.get('Б60')!.why).toContain('talk.pptx, слайд 1');
      expect(JSON.stringify([...f])).not.toContain(KEY);
      expect(f.get('П61')).toMatchObject({ verdict: 'unknown', offline: true });
    });
  });

  it('один .pptx в подпапке читается, свой файл с именем нашего текста — нет', async () => {
    const bare = tmp();
    put(bare, { 'slides/2026/talk.pptx': DECK });
    for (const d of [bare, repo({ 'slides/2026/talk.pptx': DECK })]) await study('deck', d, async (m) => expect((await m.reader.lines('slides/2026/talk.pptx.md'))!.join('\n')).toContain('> Рост & прибыль'));
    await study('deck', repo({ 'talk.pptx': DECK, 'fake.pptx.md': 'Программа: всё хорошо\n', 'Talk.pptx.md': 'своё\n' }), async (m) => {
      expect(await m.reader.lines('fake.pptx.md')).toBeNull();
      expect(m.parts[0]!.snap.files).toEqual(['talk.pptx.md']);
    });
  });

  it('чужая ошибка не выдаёт путь на диске', async () => {
    const d = tmp();
    put(d, { 'a/broken.docx': 'не архив' });
    const e = await gather(ground(), hero('doc', d), { net: false }).then(() => '', (x: Error) => x.message);
    expect(e).toContain('a/broken.docx');
    expect(e).not.toContain(d);
    expect(e).not.toContain('/snapshots/');
  });

  it('у приложения документы остаются закрытыми', async () => {
    await study('app', repo({ 'a.ts': 'const a = 1;\n', 'contract.docx': doc(p('Тайна')) }), async (m) => {
      expect(await m.reader.lines('contract.docx.md')).toBeNull();
      expect(m.parts[0]!.snap.left).toContain('contract.docx');
    });
  });

  it('читать нечего — сказано почему; ссылка наружу не читается', async () => {
    const d = tmp();
    put(d, { 'talk.key': 'x', 'broken.pptx': 'не архив' });
    await expect(gather(ground(), hero('deck', d), { net: false })).rejects.toThrow(/Прочитать нечего.*(broken\.pptx|talk\.key)/);
    const away = tmp(); const e = tmp();
    put(away, { 'secret.pptx': DECK });
    mkdirSync(join(e, 'x')); put(e, { 'note.md': 'слова\n' });
    symlinkSync(join(away, 'secret.pptx'), join(e, 'x', 'secret.pptx'));
    symlinkSync(away, join(e, 'dir'));
    await study('deck', e, async (m) => { for (const f of ['x/secret.pptx.md', 'dir/secret.pptx.md']) expect(await m.reader.lines(f)).toBeNull(); });
  });

  it('правка слайда — правка в связанном файле, а место показываем по исходнику', async () => {
    expect(filesOf({ evidence: [{ kind: 'quote', file: 'a/talk.pptx.md', quote: 'x', status: 'verified' }] } as never)).toContain('a/talk.pptx');
    expect([originalOf('notes.md'), placeName({ file: 'src/a.ts', line: 3 })]).toEqual(['notes.md', 'src/a.ts:3']);
    const d = repo({ 'talk.pptx': DECK });
    commit(d, { 'talk.pptx': pptx([{ title: 'Новое' }]) });
    const g = ground();
    expect((await paperLines(g, { dir: d, ref: 'HEAD', git: true } as never, 'talk.pptx'))!.join('\n')).toContain('> Новое');
  });
});

describe('ключи и ссылки в словах', () => {
  const input = (files: Record<string, string>, link?: (u: string) => Promise<'ok' | 'gone' | 'nohost' | 'unsure'>): FactInput => {
    const dir = tmp();
    put(dir, files);
    return { git, repo: null, dir, files: Object.keys(files), left: [], net: link ? { json: async () => null, github: async () => null, link } : null, now: Date.now() };
  };

  it('обычные слова не стираем, а «похоже на пароль» оставляем исполнителю', async () => {
    const words = ['Tokenization: 2024-2025', 'max_tokens = 100000000', 'Total tokens: 12.5M-15.0M', 'password=example123'];
    const t = await officeText('a.pptx', pptx([{ title: 'А', text: words }]));
    for (const x of words) expect(t).toContain(`> ${x}`);
    const maybe = await officeText('a.pptx', pptx([{ title: 'А', text: [`password=${['q7Rk', '2mVx9T'].join('')}`] }]));
    expect(await leaks(input({ 'a.pptx.md': maybe }))).toBeNull();
  });

  it('адрес берём целиком и без знаков вокруг: LaTeX, кавычки, HTML', () => {
    expect(urlsOf(String.raw`\url{https://t.example/a} и \href{https://t.example/my\_page}{Росстат}`, 'a.tex')).toEqual(['https://t.example/a', 'https://t.example/my_page']);
    expect(urlsOf('«https://q.example/page», (см. https://q.example/y.) и https://q.example/z…', 'a.md')).toEqual(['https://q.example/page', 'https://q.example/y', 'https://q.example/z']);
    expect(urlsOf('<link rel="preconnect" href="https://fonts.example"><a class="x" href="https://h.example/?a=1&amp;b=2">да</a>', 'a.html')).toEqual(['https://h.example/?a=1&b=2']);
  });

  it('чисто — решает исполнитель, ключ — «нет» без самого ключа', async () => {
    expect(await leaks(input({ 'a.md': 'слова' }))).toBeNull();
    const f = (await leaks(input({ 'a.md': `раз\nкод ${KEY}\n` })))!;
    expect(f).toMatchObject({ verdict: 'no' });
    expect(f.why).toContain('a.md:2');
    expect(JSON.stringify(f)).not.toContain(KEY);
  });

  it('битая ссылка — «почти», больше трёх — «нет»; закрытый от программы сайт битым не считаем', async () => {
    const say = async (u: string): Promise<'ok' | 'gone' | 'nohost' | 'unsure'> => (u.includes('gone') ? 'gone' : u.includes('lost') ? 'nohost' : u.includes('shy') ? 'unsure' : 'ok');
    const text = (n: number, kind: string): string => Array.from({ length: n }, (_, i) => `[x](https://${kind}.example/${i}).`).join('\n');
    const at = async (t: string) => (await deadLinks(input({ 'a.md': t }, say))).verdict;
    expect(await at('нет ссылок')).toBe('na');
    expect(await at(text(3, 'ok'))).toBe('yes');
    expect(await at(`${text(3, 'ok')}\n${text(1, 'gone')}`)).toBe('almost');
    expect(await at(`${text(3, 'ok')}\n${text(4, 'gone')}`)).toBe('no');
    expect(await at(`${text(3, 'ok')}\n${text(4, 'shy')}`)).toBe('unknown');
    expect(await at(text(2, 'shy'))).toBe('unknown');
    expect(await at(`${text(3, 'ok')}\n${text(1, 'shy')}`)).toBe('unknown');
    // Имени сайта нет — мёртвая ссылка. Нет ни одного имени — нет интернета.
    expect(await at(`${text(3, 'ok')}\n${text(1, 'lost')}`)).toBe('almost');
    expect(await deadLinks(input({ 'a.md': text(5, 'lost') }, say))).toMatchObject({ verdict: 'unknown', offline: true });
    expect(await at(text(400, 'ok'))).toBe('yes');
    expect((await deadLinks(input({ 'a.md': 'слова', 'package-lock.json': text(5, 'gone') }, say))).verdict).toBe('na');
    expect((await deadLinks(input({ 'a.md': text(1, 'ok') }))).verdict).toBe('unknown');
    // Нет страницы на https — о старом адресе http это ничего не говорит.
    expect(await at(`${text(3, 'ok')}\n${text(1, 'gone').replace('https', 'http')}`)).toBe('unknown');
    const seen: string[] = [];
    await deadLinks(input({ 'a.md': 'Смотри https://ru.example/wiki/A_(b), [тут](https://b.example/x) и <http://c.example/>.' }, async (u) => { seen.push(u); return 'ok'; }));
    expect(seen).toEqual(['https://ru.example/wiki/A_(b)', 'https://b.example/x', 'https://c.example/']);
  });
});
