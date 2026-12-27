import { isLang, setLang } from '../lang/index.ts';

/** Язык сценариев приходит от главного процесса. Этот файл загружается самым первым: словари и константы остальных выбирают язык при загрузке. */
const asked = process.argv[5];
if (isLang(asked)) setLang(asked);
