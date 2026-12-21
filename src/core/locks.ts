/**
 * Файлы с точными версиями библиотек. Их берём в снимок и большими: без них версий не узнать.
 * Список общий: снимок делает один слой, а читает другой.
 */
const LOCK = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|Package\.resolved|Cartfile\.resolved|uv\.lock|poetry\.lock|Pipfile\.lock|requirements[\w.-]*\.txt|Cargo\.lock|Gemfile\.lock|gems\.locked|composer\.lock|gradle\.lockfile|packages\.lock\.json|pubspec\.lock|mix\.lock)$/;
export const isLockFile = (f: string): boolean => LOCK.test(f);
export const LOCK_LIMIT = 30_000_000;
