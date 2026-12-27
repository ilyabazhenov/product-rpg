import { isLang, setLang } from '../lang/index.ts';

/** Язык окна стоит в его адресе. Этот файл загружается самым первым: словарь выбирает язык при загрузке. */
const asked = new URLSearchParams(window.location.search).get('lang');
if (isLang(asked)) { setLang(asked); document.documentElement.lang = asked; }
