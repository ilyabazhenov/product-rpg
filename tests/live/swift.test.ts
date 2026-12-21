import { expect, it } from 'vitest';
import { createPrograms } from '../../src/platform/programs.ts';
import { Battle, coverage, runTests, summarize, type Arena } from '../../src/trial/battle.ts';
import { guessTests } from '../../src/trial/setup.ts';
import { join } from 'node:path';
import { g, repo, tmp } from '../helpers.ts';

it('бой на настоящем swift test', async () => {
  const files = {
    'Package.swift': '// swift-tools-version:5.9\nimport PackageDescription\nlet package = Package(name: "Sum", targets: [.target(name: "Sum"), .testTarget(name: "SumTests", dependencies: ["Sum"])])\n',
    '.gitignore': '.build\n',
    'Sources/Sum/Sum.swift': 'public func sum(_ a: Int, _ b: Int) -> Int { a + b }\npublic func quiet(_ a: Int) -> Int { a * 2 }\n',
    'Tests/SumTests/SumTests.swift': 'import XCTest\n@testable import Sum\nfinal class SumTests: XCTestCase {\n  func testSum() { XCTAssertEqual(sum(2, 3), 5) }\n  func testQuiet() { _ = quiet(1) }\n}\n',
  };
  const d = repo(files);
  const setup = await guessTests(d, Object.keys(files));
  expect(setup.command).toContain('swift test');
  const a: Arena = { dir: d, env: await createPrograms().env(), command: setup.command!, setup };
  const clean = summarize([await runTests(a), await runTests(a)]);
  expect(clean).toMatchObject({ total: 2, broken: [], flaky: [], refused: null });
  const b = new Battle(a, clean);
  const idea = (before: string, after: string) => ({ title: 't', file: 'Sources/Sum/Sum.swift', before, after, hidden: false });
  expect(await b.attack(idea('a + b', 'a - b'))).toMatchObject({ outcome: 'blocked' });
  expect(await b.attack(idea('a * 2', 'a * 3'))).toMatchObject({ outcome: 'missed' });
  expect(await b.attack(idea('a * 2', 'a * nope'))).toMatchObject({ outcome: 'invalid' });
  const c = await coverage(a, 1000, join(tmp(), 'cov'));
  expect(c?.share).toBeGreaterThan(90);
  expect(g(d, 'status', '--porcelain')).toBe('');
}, 400_000);
