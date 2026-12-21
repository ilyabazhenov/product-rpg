import { describe, expect, it } from 'vitest';
import { isOwnPage, resolvePath } from '../src/main/scheme.ts';
import { day, duration, fullModel, plural } from '../src/ui/format.ts';
import { knight } from '../src/ui/figure/knight.ts';
import { outfit } from '../src/ui/figure/outfits.ts';
import { BEASTS, STATS } from '../src/core/types.ts';

describe('адреса окна', () => {
  it('свои файлы открываются, наружу не выйти', () => {
    expect(resolvePath('/app/ui', 'app://productrpg/index.html')).toBe('/app/ui/index.html');
    expect(resolvePath('/app/ui', 'app://productrpg/assets/a.js')).toBe('/app/ui/assets/a.js');
    // Разбор адреса сам убирает «..»: путь остаётся внутри папки окна.
    expect(resolvePath('/app/ui', 'app://productrpg/%2e%2e/secret.js')).toBe('/app/ui/secret.js');
    for (const u of ['app://productrpg/..%2fsecret.js', 'app://other/index.html', 'file:///etc/passwd', 'app://productrpg/a.sh', 'app://productrpg/%00.js', 'app://productrpg//a.js']) expect([u, resolvePath('/app/ui', u)]).toEqual([u, null]);
  });
  it('запросы принимаем только от своей страницы', () => {
    expect(isOwnPage('app://productrpg/index.html')).toBe(true);
    for (const u of ['https://productrpg/index.html', 'app://productrpg.evil/index.html', 'app://productrpg/other.html', '']) expect(isOwnPage(u)).toBe(false);
  });
});

describe('слова и числа', () => {
  it('склонения', () => expect([1, 2, 5, 11, 21, 112].map((n) => plural(n, 'файл', 'файла', 'файлов'))).toEqual(['1 файл', '2 файла', '5 файлов', '11 файлов', '21 файл', '112 файлов']));
  it('даты', () => {
    const now = new Date(2026, 11, 20, 0, 30).getTime();
    expect(day(new Date(2026, 11, 20, 0, 5).toISOString(), now)).toBe('сегодня');
    expect(day(new Date(2026, 11, 19, 23, 50).toISOString(), now)).toBe('вчера');
    expect(day(new Date(2025, 2, 3).toISOString(), now)).toBe('3 марта 2025');
  });
  it('время и модели', () => {
    expect([duration(5_000), duration(125_000), duration(3_700_000)]).toEqual(['5 с', '2 мин 5 с', '1 ч 1 мин']);
    expect(['claude-opus-5-5', 'claude-haiku-4-5-20251001', 'gpt-5.5', 'свой'].map(fullModel)).toEqual(['Opus 5.5', 'Haiku 4.5', 'gpt-5.5', 'свой']);
  });
});

describe('рисунки', () => {
  it('у каждого зверя на месте все вещи, трещины и вид без оценки', () => {
    const levels = Object.fromEntries(STATS.map((s) => [s, 8]));
    for (const beast of BEASTS) {
      const svg = knight({ beast, hue: 'blue', levels, wounds: ['sec', 'arm'], mode: 'ok', id: 'x' });
      for (const s of STATS) expect([beast, s, svg.includes(`data-part="${s}"`)]).toEqual([beast, s, true]);
      expect(svg).toContain('data-crack');
      expect(knight({ beast, hue: 'blue', levels: {}, wounds: [], mode: 'fog', id: 'x' })).not.toContain('data-crack');
      expect(outfit('bot', beast, 'blue', 'x')).not.toMatch(/undefined|NaN/);
      expect(svg).not.toMatch(/undefined|NaN/);
    }
  });
});
