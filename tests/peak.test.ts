import { describe, expect, it } from 'vitest';
import { peakEnd } from '../src/core/peak.ts';

const URL_ = 'https://api.deepseek.com';
const at = (s: string): number => Date.parse(`${s}Z`);
describe('час пик DeepSeek', () => {
  it('знает границы часов', () => {
    // 24 декабря 2026 — четверг.
    expect(peakEnd(URL_, at('2026-12-24T00:59:59'))).toBeNull();
    expect(peakEnd(URL_, at('2026-12-24T01:00:00'))).toBe(at('2026-12-24T04:00:00'));
    expect(peakEnd(URL_, at('2026-12-24T03:59:59'))).toBe(at('2026-12-24T04:00:00'));
    expect(peakEnd(URL_, at('2026-12-24T04:00:00'))).toBeNull();
    expect(peakEnd(`${URL_}/v1`, at('2026-12-24T09:30:00'))).toBe(at('2026-12-24T10:00:00'));
    expect(peakEnd(URL_, at('2026-12-24T10:00:00'))).toBeNull();
  });
  it('в выходные цена обычная', () => {
    expect(peakEnd(URL_, at('2026-12-26T07:00:00'))).toBeNull();
    expect(peakEnd(URL_, at('2026-12-27T07:00:00'))).toBeNull();
  });
  it('о других сервисах молчит', () => {
    expect(peakEnd('https://openrouter.ai/api/v1', at('2026-12-24T07:00:00'))).toBeNull();
    expect(peakEnd('https://api.deepseek.com.example.org', at('2026-12-24T07:00:00'))).toBeNull();
    expect(peakEnd('не адрес', at('2026-12-24T07:00:00'))).toBeNull();
  });
});
