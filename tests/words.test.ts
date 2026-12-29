import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** Файлы, где русские слова не для человека: запросы к модели, сведения для неё и слова, по которым читаем чужой текст. */
const MODEL = 'запросы к модели и сведения для неё всегда русские: смена языка не должна менять оценку';
const FILES: Record<string, string> = {
  'app/prompts.ts': MODEL, 'app/confirm.ts': MODEL, 'app/recheck.ts': MODEL, 'app/focus.ts': MODEL, 'app/study.ts': MODEL, 'core/form.ts': MODEL,
  'runners/api.ts': MODEL, 'runners/apiTools.ts': MODEL, 'runners/mend.ts': MODEL,
  'facts/prepared.ts': MODEL, 'facts/builds.ts': MODEL, 'facts/docs.ts': MODEL, 'facts/models.ts': MODEL, 'facts/danger.ts': 'виды опасных мест — код: человеку их называет словарь сценариев',
  'core/names.ts': 'сам словарь имён, на двух языках', 'core/marks.ts': 'фразы программы на всех языках: по ним узнаём её ответы',
};
/** Отдельные строки в файлах, где остальное для человека. */
const LINES: Record<string, Record<string, string[]>> = {
  [MODEL]: {
    'app/api.ts': ['Слово для проверки: ', 'Это короткая проверка подключения.', 'В рабочей папке лежит файл note.txt. Прочитай его и верни слово для проверки в поле word.'],
    'app/assess.ts': ['Ответа не было', 'Ответ был не по форме'],
    'app/refute.ts': ['изменённый файл', 'Ответа не было', 'Нет ответа о местах ', ': открой их и верни номера в seen, а нарушения — во flaws', 'Ответ был не по форме'],
    'app/changes.ts': ['Файл ', ' (новый)', ' (удалён)'],
    'app/material.ts': ['коммит ', ' от ', 'рабочая папка, вместе с незакоммиченным'],
    'core/checks.ts': ['Продукт не обращается к модели'],
    'core/refute.ts': ['-е — ', 'Просмотр не закончен: ', 'Исключения не приняты', 'Исключение не принято', 'нет цитаты', 'Не сказано, исправлены ли места задания: ', '. Прежней строки там нет. ', 'Не сказано о прежних исключениях: ', '. Каждое назови снова или покажи исправление в fixed', 'Не хватает way, cost или story у исключений: ', '. Повтори каждое в flaws вместе с ними', 'В places нет ни одного файла из снимка'],
  },
  'код: по нему узнаём запись, а человеку показываем слово из словаря': {
    'app/accept.ts': ['Ваш ответ'], 'app/fight.ts': ['Испытание', 'Атаку оспорили'], 'app/tasks.ts': ['К6:'], 'app/usage.ts': ['Теперь для себя', 'Теперь для своих', 'Теперь для всех'],
    'app/context.ts': ['Ответ не по форме', 'В ответе чужой номер оценки', 'В ответе незнакомый номер проверки', 'В ответе нет ни одного номера из списка'],
    'contract/api.ts': ['Остановлено'], 'runners/claude.ts': ['Остановлено'], 'runners/codex.ts': ['Остановлено'], 'facts/shipped.ts': ['Остановлено', 'Файл обрывается'],
    'core/cause.ts': ['Оценка', 'Испытание', 'Задание', 'Пересчёт', 'Важность находок', 'С ваших слов', 'Новый подсчёт', 'Новые условия', 'Сменили, что прокачивать'], 'core/path.ts': ['Начало'],
    'facts/look.ts': [': файл слишком большой или не читается'], 'facts/packages.ts': ['C и C++', 'файлы зависимостей'], 'facts/secrets.ts': [' скрыт]', '$1[скрыто]'], 'facts/vulns.ts': ['Время вышло'],
    'platform/git.ts': ['git не найден'], 'sources/repo.ts': ['не файл'],
  },
  'наше начало первой строки: узнаём его в чатах на любом языке': { 'core/quest.ts': ['Задание ProductRPG', 'Ответ ProductRPG'] },
  'журнал читает разработчик': {
    'main/index.ts': ['программа', 'окно', 'работа', 'сбоев не было', 'закрылось само: ', ', код '], 'main/host.ts': ['процесс закрылся сам, код '],
    'main/updater.ts': ['Обновлятор не ответил'], 'main/updates.ts': ['номер версии'], 'platform/trust.ts': ['поток закрылся без ответа'],
    'store/spend.ts': ['формат', 'не файл или слишком большой', 'не герой', 'файл героя', 'архив', 'строка архива', 'папка'],
  },
  'сбой списка проверок виден только тестам': { 'core/checks.ts': ['Нет общей проверки '] },
  'здесь же стоит и английский вариант': { 'engine/index.ts': ['Ключ не сохранился'] },
  'обрезаем русскую дату от системы': { 'ui/format.ts': [' г.'] },
};

const RUSSIAN = /[а-яё]/i;
/** Номер проверки: буква в нём русская при любом языке. */
const NUMBER = /^[А-Я]\d{1,2}$/;
/** Строки с русскими буквами. Выражения для поиска и журнал не считаем: первые читают чужой текст, второй всегда русский. */
function russian(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(join('src', file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const walk = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && n.expression.getText() === 'console.error') return;
    if ((ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) && RUSSIAN.test(n.text) && !NUMBER.test(n.text)) out.push(n.text);
    ts.forEachChild(n, walk);
  };
  walk(source);
  return out;
}

const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/(^|\/)words\/|^ui\/texts\//.test(f));
const allowed = (f: string): string[] => Object.values(LINES).flatMap((m) => m[f] ?? []);

describe('слова для человека лежат в словарях', () => {
  it('русская строка мимо словаря не проходит; у исключения записана причина', () => {
    const missed = files.filter((f) => !(f in FILES)).flatMap((f) => russian(f).filter((t) => !allowed(f).some((a) => t === a || (a.length > 12 && t.startsWith(a)))).map((t) => `${f}: ${t.slice(0, 80)}`));
    expect(missed).toEqual([]);
  });

  it('лишних исключений нет', () => {
    const stale = [...Object.keys(FILES).filter((f) => !files.includes(f) || russian(f).length === 0),
      ...Object.values(LINES).flatMap((m) => Object.entries(m).flatMap(([f, l]) => { const has = files.includes(f) ? russian(f) : []; return l.filter((a) => !has.some((t) => t.startsWith(a))).map((a) => `${f}: ${a}`); }))];
    expect(stale).toEqual([]);
  });
});
