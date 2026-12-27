/** Ответ сервиса своими словами: после совета, а пустой не показываем. */
const heard = (said: string): string => (said ? `. Сервис ответил: ${said}` : '');

/** Только то, что читает человек. Инструкции и замечания модели — в самих исполнителях: они одни на всех языках. */
export const ru = {
  step: 'ищет по коду',
  late: 'Исполнитель не ответил вовремя. Повторите или выберите модель побыстрее',
  unfit: 'Исполнитель ответил не по форме. Повторите или выберите другую модель',
  failure: {
    limit: (program: string) => `Лимит ${program} исчерпан`,
    login: (program: string) => `В ${program} не выполнен вход. Запустите ${program} в терминале, войдите и повторите`,
    old: (program: string) => `Эта версия ${program} не знает нужного запрета. Обновите её`,
    failed: (program: string, said: string) => `${program} прервал работу. Повторите, а если не поможет, запустите ${program} в терминале: там видно, что ему мешает${said ? `. Он ответил: ${said}` : ''}`,
  },
  claude: {
    install: 'Установите Claude Code и войдите в него командой claude в терминале', dead: 'Программа claude найдена, но не запускается', login: 'Откройте терминал, запустите claude и войдите командой /login', missing: 'Claude Code не найден',
    old: (version: string, lock: string) => `Claude Code ${version} не знает нужного запрета (${lock}). Обновите его: claude update`, help: 'справка',
  },
  codex: {
    install: 'Установите Codex и войдите в него командой codex login', dead: 'Программа codex найдена, но не запускается', login: 'Откройте терминал и выполните codex login', missing: 'Codex не найден',
    old: (version: string, lock: string) => `Codex ${version} не знает нужного запрета (${lock}). Обновите его`, unfinished: 'ход не завершён',
  },
  api: {
    badUrl: (name: string) => `Адрес ${name} испорчен. Удалите подключение и добавьте снова`, noKey: (name: string) => `Ключ ${name} не прочитался. Введите его снова в настройках`,
    locked: 'Mac ждёт разрешения на доступ к ключу. Введите пароль от Mac и нажмите «Всегда разрешать»', silent: (name: string) => `${name} не отвечает`,
    tooBig: (model: string) => `Проект не помещается в память модели ${model}. Выберите модель с большим окном`, noAnswer: 'Модель читала проект, но ответа так и не сдала. Повторите или выберите другую модель',
    unfit: (why: string) => `Исполнитель ответил не по форме. Повторите или выберите другую модель. Что не так: ${why}`,
    /** Чем плох ответ. `tool` — имя инструмента, которым его сдают, `bad` — замечания модели по полям. */
    cutText: (tool: string) => `Ответ оборвался на середине. Пиши короче и сдай его вызовом ${tool}.`, noCall: (tool: string, bad: readonly string[]) => `Ответ нужен одним вызовом инструмента ${tool}${bad.length > 0 ? `. Исправь: ${bad.join('; ')}` : ''}.`,
    cut: 'ответ оборвался на середине, пиши короче', broken: 'в ответе испорчен JSON', fields: (bad: readonly string[]) => bad.join('; '),
  },
  service: {
    noMoney: (name: string) => `На счёте ${name} закончились деньги`, badKey: (name: string) => `${name} не принял ключ`, limit: (name: string) => `Лимит ${name} исчерпан`,
    moved: (name: string) => `${name} переадресует на другой адрес. Укажите точный адрес сервиса`,
    failed: (name: string, status: number, said: string) => `${name} не справился с запросом (${status}). Подождите несколько минут и повторите или выберите другую модель${heard(said)}`,
    effort: (model: string) => `Модель ${model} не принимает это усилие. Выберите «Как у модели»`, notChat: (model: string) => `Модель ${model} не для разговора. Выберите другую`,
    noTools: (model: string, said: string) => `Модель ${model} не умеет читать файлы через инструменты. Выберите другую${said ? `: ${said}` : ''}`,
    noModel: (name: string, model: string) => `У ${name} нет модели ${model}`, denied: (name: string, model: string, said: string) => `${name} не пускает. Проверьте, что ключу доступна модель ${model}${heard(said)}`,
    notOpenAi: (url: string) => `По адресу ${url} нет сервиса, совместимого с OpenAI`,
    refused: (name: string, status: number, said: string) => `${name} отклонил запрос (${status}). Проверьте модель и адрес в «Настройки → Исполнители» или выберите другого исполнителя${heard(said)}`,
    lost: (name: string) => `Нет связи с ${name}. Проверьте интернет и повторите`, noModels: (name: string) => `Нет связи с ${name}. Проверьте интернет и адрес сервиса`,
    busy: (name: string) => `${name} перегружен и прервал ответ. Подождите несколько минут и повторите`, filtered: (name: string) => `${name} остановил ответ: сработал его фильтр содержимого. Выберите другую модель`,
    down: (name: string, status: number) => `${name} сейчас не отвечает (${status}). Подождите несколько минут и повторите`,
  },
};
