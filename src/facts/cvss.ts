const W: Record<string, Record<string, number>> = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }, AC: { L: 0.77, H: 0.44 }, UI: { N: 0.85, R: 0.62 }, C: { H: 0.56, L: 0.22, N: 0 }, I: { H: 0.56, L: 0.22, N: 0 }, A: { H: 0.56, L: 0.22, N: 0 },
};
const PR: Record<string, Record<string, number>> = { U: { N: 0.85, L: 0.62, H: 0.27 }, C: { N: 0.85, L: 0.68, H: 0.5 } };
/** Округление вверх до десятых из стандарта 3.1: без ошибок дробных чисел. */
const up = (n: number): number => { const i = Math.round(n * 100_000); return i % 10_000 === 0 ? i / 100_000 : (Math.floor(i / 10_000) + 1) / 10; };

/** Базовая оценка CVSS 3.0 и 3.1 по строке вида «CVSS:3.1/AV:N/…». null — строка не такая. */
export function cvss3(vector: string): number | null {
  if (!/^CVSS:3\.[01]\//.test(vector)) return null;
  const v = new Map(vector.split('/').slice(1).map((p) => p.split(':') as [string, string]));
  const w = (k: string): number => W[k]![v.get(k) ?? ''] ?? NaN;
  const scope = v.get('S') ?? '';
  const pr = PR[scope]?.[v.get('PR') ?? ''] ?? NaN;
  const iss = 1 - (1 - w('C')) * (1 - w('I')) * (1 - w('A'));
  const impact = scope === 'C' ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  const ease = 8.22 * w('AV') * w('AC') * pr * w('UI');
  if (Number.isNaN(impact + ease)) return null;
  return impact <= 0 ? 0 : up(Math.min((scope === 'C' ? 1.08 : 1) * (impact + ease), 10));
}

export type Severity = 'critical' | 'high' | 'low';
/** Всё, что ниже высокой, для нас одно и то же: не ранит. */
export const levelOf = (score: number): Severity => (score >= 9 ? 'critical' : score >= 7 ? 'high' : 'low');
