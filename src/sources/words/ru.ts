export const ru = {
  github: {
    offline: 'GitHub не отвечает. Проверьте интернет и повторите', odd: 'GitHub ответил не тем',
    forbidden: (path: string) => `Этот запрос к GitHub не разрешён: ${path}`,
    noGit: 'Нет программы git. Выполните в терминале: xcode-select --install',
    noGh: 'Нет программы gh. Установите её: brew install gh, затем gh auth login',
    noLogin: 'В gh не выполнен вход. Выполните в терминале: gh auth login',
    sso: (repo: string | undefined) => `Организация требует отдельного входа. Откройте ${repo ? `«${repo}»` : 'репозиторий'} в браузере и подтвердите доступ для GitHub CLI`,
    limit: 'Исчерпан лимит запросов GitHub. Он вернётся в течение часа',
    noAccess: (repo: string | undefined) => `Нет доступа к ${repo ? `«${repo}»` : 'репозиторию'}`,
    gone: (repo: string | undefined) => `${repo ? `Репозиторий «${repo}»` : 'Репозиторий'} удалён, или к нему нет доступа`,
    failed: (repo: string | undefined, said: string | null) => `Не удалось получить ${repo ? `«${repo}»` : 'данные'} с GitHub. Повторите через несколько минут. Ответ: ${said ?? 'непонятный'}`,
    stopped: 'Запрос к GitHub остановлен', loadStopped: 'Загрузка остановлена',
    badName: 'Неверное имя репозитория', notLink: 'Это не ссылка на репозиторий GitHub', notFound: (repo: string) => `Репозиторий «${repo}» не найден`,
    empty: 'Репозиторий пуст: изучать пока нечего', taken: (path: string) => `Папка ${path} уже есть. Выберите другое место`,
  },
  repo: {
    noCommits: 'В проекте ещё нет коммитов', noCopy: 'Не удалось сделать копию проекта', noFolder: 'Папки проекта больше нет',
    inner: 'Источник — папка внутри репозитория. Укажите его корень', noDiff: 'Не удалось сравнить код с прежним',
  },
};
