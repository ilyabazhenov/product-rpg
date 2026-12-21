export interface Parsed {
  /** Имена упавших тестов. */
  failed: string[];
  total: number | null;
  /** Программа не собралась или тесты не запустились: причина. */
  broken: string | null;
}

const uniq = (a: string[]): string[] => [...new Set(a.map((s) => s.trim()).filter(Boolean))];
const all = (t: string, re: RegExp): string[] => [...t.matchAll(re)].map((m) => m[1]!);
const sum = (a: string[]): number => a.reduce((n, s) => n + Number(s), 0);
/** Время рядом с именем теста меняется от запуска к запуску. */
const timeless = (s: string): string => s.replace(/\s*[([]?\d+([.,]\d+)?\s*(ms|s|seconds?)[)\]]?\.?\s*$/i, '').replace(/\s+\(\d+ tests?.*\)$/, '');

/** Упавшие в mocha перечислены после итога, имя разбито по строкам. */
const mocha = (t: string): string[] => {
  const from = t.search(/^\s*\d+ failing$/m);
  return from < 0 ? [] : all(t.slice(from), /^ {2}\d+\) ([\s\S]{1,400}?):\n/gm).map((s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join(' › '));
};

/** Разбор вывода тестов: имена упавших и их число. Понимает vitest, jest, mocha, ava, bun, node --test, swift test, pytest, go test, cargo test. */
export function parseTests(raw: string): Parsed {
  const t = raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const swift = all(t, /^Test Case '-\[(\S+ \S+)\]' failed/gm).concat(all(t, /error: -\[(\S+ \S+)\]/g), all(t, /^(?:✘|􀢄)\s+Test (?!run with)(?:case passing .* to )?"?(.+?)"?(?: with .*)? (?:failed|recorded an issue)/gm));
  const failed = uniq([
    ...swift,
    ...all(t, /^\s*FAIL\s+(.*)$/gm),
    ...all(t, /^\s*●\s+(.+ › .+)$/gm),
    ...all(t, /^\s*not ok \d+ - (.*)$/gm).filter((n) => !/#\s*(SKIP|TODO)/i.test(n)),
    ...all(t, /^\s*✖\s+(.+)$/gm).filter((n) => !/^failing tests/i.test(n)),
    ...all(t, /^FAILED (\S+::\S+)/gm),
    ...all(t, /^\s*--- FAIL: (\S+)/gm),
    ...all(t, /^test (\S+) \.\.\. FAILED/gm),
    ...all(t, /^\(fail\) (.+)$/gm),
    ...all(t, /^\s*✘ \[fail\]: (.+)$/gm),
    ...mocha(t),
  ].map(timeless));

  const n = [
    sum(all(t, /^\s*Tests\s+.*\((\d+)\)\s*$/gm)),
    sum(all(t, /^Tests:\s+.*?(\d+) total/gm)),
    sum(all(t, /^(?:#|ℹ) tests (\d+)/gm)),
    sum(all(t, /^(?:✔|✘|􁁛|􀢄)?\s*Test run with (\d+) tests?/gm)),
    sum(all(t, /^test result: \w+\. (\d+) passed/gm)) + sum(all(t, /^test result: .*?; (\d+) failed/gm)),
    sum(all(t, /^=+.*?(\d+) passed.* in [\d.:]+/gm)) + sum(all(t, /^=+.*?(\d+) failed.* in [\d.:]+/gm)),
    // mocha: «12 passing (30ms)», ava: «3 tests passed», bun: « 5 pass».
    sum(all(t, /^\s*(\d+) passing\b/gm)) + sum(all(t, /^\s*(\d+) failing$/gm)),
    sum(all(t, /^\s*(\d+) tests? (?:passed|failed)$/gm)),
    /^Ran \d+ tests? across/m.test(t) ? sum(all(t, /^\s*(\d+) (?:pass|fail)$/gm)) : 0,
  ].reduce((a, b) => a + b, 0);
  // XCTest печатает итог вложенных наборов: считаем сами прогоны.
  const xc = new Set(all(t, /^Test Case '-\[(\S+ \S+)\]' (?:passed|failed)/gm)).size;
  const go = all(t, /^\s*--- (PASS|FAIL): /gm).length;

  const swiftBuild = /^(.*\.swift:\d+:\d+: error: (?!-\[).*)$/m.exec(t)?.[1];
  const broken = (swiftBuild && xc === 0 ? swiftBuild : undefined)
    ?? /^\s*((?:SyntaxError|Error: Transform failed|Error: Parse failure|IndentationError|RollupError|PARSE_ERROR).*)$/m.exec(t)?.[1]
    ?? /^(.*(?:\[build failed\]|\[setup failed\]|error: could not compile|error: fatalError|error: link command failed|error TS\d+:).*)$/m.exec(t)?.[1]
    ?? /^(.*(?:command not found|Missing script: "test"|Cannot find package|npm error enoent).*)$/m.exec(t)?.[1];
  return { failed, total: n + xc + go || null, broken: broken?.trim().slice(0, 300) ?? null };
}
