import { plural } from '../types.ts';

const files = (n: number): string => plural(n, 'файл', 'файла', 'файлов');

/** Виды секретов. Русские имена стоят и в метке «[… скрыт]», одной на все языки. */
const kinds = {
  openai: 'ключ OpenAI или Anthropic', github: 'токен GitHub', aws: 'ключ AWS', google: 'ключ Google', slack: 'токен Slack', supabase: 'ключ Supabase', stripe: 'ключ Stripe', telegram: 'токен Telegram',
  key: 'закрытый ключ', link: 'пароль в строке подключения', service: 'ключ Supabase service_role', env: 'пароль в файле .env',
};

export const ru = {
  more: (n: number) => ` и ещё ${n}`,
  noHistory: 'У проекта нет истории git',
  failed: (why: string) => `Не удалось посчитать: ${why}`, error: 'ошибка',
  agents: {
    none: 'Файла правил для агента нет',
    size: (n: number) => `В каждый чат грузится ${plural(n, 'строка', 'строки', 'строк')} правил, предел 200`, sizeHow: 'непустых строк в правилах',
    empty: 'В правилах нет путей и команд', real: (n: number) => `Все пути и команды в правилах настоящие: сверено ${n}`, realHow: 'сверка путей и команд', realOf: (n: number) => `${n} из ${n}`,
    stale: (n: number, list: string) => `В правилах ${plural(n, 'устаревший путь или команда', 'устаревших пути или команды', 'устаревших путей и команд')}: ${list}`,
    apart: (main: string, others: readonly string[]) => `Правила лежат в ${main}, а ${others.join(', ')} его не подключает: нужна строка @${main} или символическая ссылка`,
    wired: (main: string) => `Агент получает правила сам: ${main}`, wiredHow: 'файлы правил в корне',
    noSettings: 'Настроек агента в git нет, значит, и лишнего они не дают',
    key: (file: string, kind: string) => `В ${file} лежит ${kind}`, keyHow: (file: string) => `поиск ключей в ${file}`, keyLine: (n: number, kind: string) => `строка ${n}: ${kind}`,
    any: (file: string, what: string) => `${file} разрешает любые команды без вопроса: ${what}`, open: (file: string, line: string) => `${file} снимает ограничения: ${line}`,
    clean: (n: number) => `Ключей и разрешения на любые команды нет: просмотрено ${files(n)}`,
  },
  code: {
    unread: 'Не удалось прочитать историю', few: 'Исправлений в истории меньше пяти', fixes: (n: number) => `исправлений ${n}`,
    tested: (all: number, good: number) => `Из последних ${all} исправлений тесты менялись в ${good}`, withTest: 'с тестом', noTest: 'без теста',
  },
  deps: {
    none: 'Сторонних зависимостей нет', offline: 'Нет связи: сверить версии не с чем',
    open: (list: string) => `Версии не закреплены в ${list}`, unsure: (list: string) => `Не видно, закреплены ли все библиотеки: ${list}`, noLock: 'Не видно, чем закреплены версии',
    pinned: (list: string) => `Версии закреплены: ${list}`, pinnedHow: 'файлы блокировки в git',
    part: (list: string) => `Сверяем только npm и Swift, остальные реестры не спрашиваем: ${list}`,
    unread: (list: string) => `Не удалось прочитать версии: ${list}`, nobody: 'Пользователю не едет ни одной сторонней библиотеки', direct: 'прямые зависимости',
    fresh: (n: number) => `Все прямые библиотеки отстают не больше чем на одну большую версию: сверено ${n}`, how: 'сверка с реестром',
    old: (list: string) => `Отстают больше чем на одну большую версию: ${list}`, oldOne: (name: string, version: string, latest: string) => `${name} ${version} при нынешней ${latest}`,
  },
  locks: {
    unread: 'не удалось прочитать', noLock: 'нет файла блокировки, точных версий не узнать', format: 'этот формат не читаем', noVersion: 'библиотека без версии или не с GitHub',
    closed: 'не из открытого реестра', closedTail: ', их не сверяли', odd: 'строк не разобрать', elsewhere: 'версия задана не здесь', loose: 'версии не закреплены',
    count: (n: number) => `библиотек ${n}`,
    pods: 'библиотек CocoaPods в базе уязвимостей нет', conan: 'библиотек Conan в базе уязвимостей нет', vcpkg: 'библиотек vcpkg в базе уязвимостей нет',
    goLow: 'версия Go в go.mod — нижняя граница, чем собирают, не видно', goNone: 'версия Go не названа', goOld: 'до Go 1.17 вложенных библиотек в файле нет',
    registry: 'не видно, из какого реестра библиотеки, их не сверяли', noNested: 'вложенных библиотек в файле нет', nested: 'не видно, перечислены ли вложенные библиотеки', extras: 'версии необязательных наборов не закреплены',
  },
  packages: { files: 'файлы зависимостей', c: 'C и C++', noVersion: 'версию не разобрать', noManifest: 'файла зависимостей нет' },
  vulns: {
    closed: 'закрытый репозиторий, его не сверяли', noGithub: (name: string) => `GitHub не ответил о ${name}`,
    silent: (n: number) => `нет ответа о ${plural(n, 'пакете', 'пакетах', 'пакетах')}`, lost: (n: number) => `не прочитано записей: ${n}`,
    remove: 'вредоносный, удалить', noFix: 'исправления нет', fixed: (version: string, all: boolean) => `исправлено в ${version}${all ? '' : ', но не всё'}`, how: 'сверка версий с osv.dev',
    low: 'точной версии нет, в package.json только нижняя граница', unread: 'не удалось прочитать версии',
    checked: (n: number, by: string) => `сверено ${plural(n, 'пакет', 'пакета', 'пакетов')}${by ? `: ${by}` : ''}`,
    aside: (list: string) => ` Не смотрели: ${list}.`,
    tools: (n: number, closed: number) => ` Среди средств разработки вредоносных пакетов не известно: сверено ${n}${closed > 0 ? `, адрес не указан или это другой реестр, не сверено ${closed}` : ''}.`,
    toolsBlind: (list: string) => ` Средства разработки не сверены, нет файла блокировки: ${list}.`, toolsOnly: 'только средства разработки',
    gap: (from: string, why: string) => `${from} — ${why}`, missing: (list: string) => `Не проверено: ${list}.`,
    evil: (mark: string, names: string) => `${mark}: ${names}. Удалите эту версию и смените ключи и пароли, которые были на компьютере, где его ставили.`,
    also: (names: string) => ` Ещё критические или высокие уязвимости в ${names}.`, bad: (names: string) => `Критические или высокие уязвимости в ${names}`,
    unclear: 'По файлу блокировки не видно, едет ли это пользователю',
    unrated: (names: string, v4: boolean) => `Опасность не указана${v4 ? ' (есть только оценка CVSS 4, её не считаем)' : ''}: ${names}.`,
    partly: (missing: string) => `База уязвимостей ответила не полностью. ${missing}`, read: (checked: string) => `Среди прочитанного опасных уязвимостей не известно: ${checked}. `,
    zero: (n: number, tools: number) => `пакетов ${n}, критических и высоких 0${tools > 0 ? `; средств разработки ${tools}, вредоносных 0` : ''}`,
    clean: (checked: string) => `В том, что едет пользователю, опасных уязвимостей не известно: ${checked}`,
  },
  platforms: {
    seen: (version: string, from: string, alive: string) => `в проекте ${version} (${from}); поддерживаются ${alive}`,
    newer: (name: string) => `${name} новее списка поддерживаемых`, noBranch: (name: string) => `${name}: такой ветки в списке нет`,
    /** `until` — день вида 2026-12-20; пусто — срок не назван. */
    alive: (name: string, until: string) => `${name} поддерживается${until ? ` до ${until.split('-').reverse().join('.')}` : ''}`,
    dead: (name: string) => `${name} снят с поддержки`, odd: (title: string, from: string) => `${title}: версию в ${from} не разобрать`,
  },
  portable: {
    clean: (n: number) => `В коде и настройках нет путей с чужого компьютера: просмотрено ${files(n)}`, where: 'код и настройки сборки: /Users/…, /home/…, C:\\Users\\…',
    bad: (n: number, where: readonly string[]) => `На другом компьютере не сработает: ${plural(n, 'путь', 'пути', 'путей')} с компьютера автора, например в ${where.join(' и ')}`,
  },
  secrets: {
    kinds,
    unread: 'Не удалось прочитать всю историю', where: 'вся история git, все ветки',
    doubt: (list: string) => `В истории git есть пароль или ключ, но настоящий он или заглушка, по виду не решить. Посмотрите сами: ${list}`,
    calm: (n: number) => `Похожие на ключи строки есть только в тестах и примерах: ${n}`, clean: 'Во всей истории не нашлось ни ключей известных видов, ни паролей в строках подключения и файлах .env',
    bad: (n: number, list: string) => `В истории git ${plural(n, 'похожее на настоящий секрет место', 'похожих на настоящие секреты места', 'похожих на настоящие секреты мест')}: ${list}`,
    at: (kind: string, file: string) => `${kind} в ${file}`,
  },
  shipped: {
    bad: (n: number, list: string) => `В готовой сборке ${plural(n, 'место, похожее', 'места, похожих', 'мест, похожих')} на ключ владельца: ${list}. Его достанет любой, кто скачает программу`, how: 'поиск ключей в готовой сборке',
    unread: (mark: string, name: string) => `Но ${mark}: ${name}`, none: 'Готовой сборки рядом с проектом нет, её не смотрели', clean: (name: string) => `В готовой сборке их тоже нет: ${name}`,
  },
  models: { none: 'Продукт не обращается к модели', how: 'поиск библиотек, адресов и запуска моделей', read: (n: number) => `прочитано: ${files(n)}, найдено: 0` },
  look: {
    none: 'Своих экранов не нашли', where: 'стили, страницы и код экранов',
    missed: (n: number, list: string) => `Не прочитали ${files(n)}: ${list}`, failed: (missed: string) => `Оформление посчитать не вышло. ${missed}`,
    sizes: (n: number) => `всего ${plural(n, 'размер', 'размера', 'размеров')} шрифта`, often: (n: number, percent: number) => `размеров шрифта ${n}, восемь частых стоят в ${percent}% мест`,
    shared: 'все цвета взяты из общего набора', aside: (percent: number, own: number) => `мимо общего набора ${percent}% цветов, разных среди них ${own}`,
    list: (list: string) => `размеры: ${list}`, odd: (n: number, file: string) => `редких размеров ${n} — ${file}`, raw: (n: number, file: string) => `цветов числом ${n} — ${file}`,
    yes: 'Оформление держится на одном наборе', almost: 'Общий набор есть, но от него часто отступают', no: 'Общего набора нет или его обходят', how: 'размеры шрифта и цвета в стилях', even: 'отступлений нет',
  },
};
