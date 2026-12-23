import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dangers, type Danger } from '../src/facts/danger.ts';

const look = async (files: Record<string, string>): Promise<Danger[]> => {
  const dir = mkdtempSync(join(tmpdir(), 'prpg-danger-'));
  for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), t); }
  return dangers({ dir, files: Object.keys(files) });
};
const kinds = async (file: string, text: string): Promise<string[]> => (await look({ [file]: text })).map((d) => d.kind);
const [RUN, SQL, HTML, DROP, WRITE] = ['запуск команды', 'запрос к базе', 'вставка разметки или кода', 'удаление файла', 'запись файла'];

describe('карта опасных мест', () => {
  it.each([
    ['src/a.ts', 'const c = spawn(file, [...args]);', RUN], ['src/a.ts', "cp.exec('ls ' + dir);", RUN], ['src/a.ts', 'spawn(\n  file,\n  args,\n);', RUN],
    ['src/a.ts', "tryRun('/bin/sh', ['-c', `ls ${dir}`]);", RUN], ['src/a.ts', 'await fs.rm(path, { recursive: true });', DROP], ['src/a.ts', 'await writeFile(join(dir, name), text);', WRITE],
    ['src/a.ts', 'db.prepare(`SELECT * FROM t WHERE id = ${id}`)', SQL], ['src/a.ts', "db.query('SELECT * FROM t WHERE id = ' + id)", SQL], ['src/a.ts', 'db.exec(`\n  UPDATE t\n  SET a = 1\n  WHERE id = ${id}\n`);', SQL],
    ['src/a.tsx', '<div dangerouslySetInnerHTML={{ __html: x }} />', HTML], ['src/a.ts', 'el.innerHTML = text;', HTML], ['src/a.ts', 'eval(code);', HTML],
    ['App/A.swift', 'let p = Process()', RUN], ['App/A.swift', 'try fm.removeItem(at: url)', DROP], ['App/A.swift', 'try data.write(to: url)', WRITE],
    ['App/A.swift', 'db.run("SELECT * FROM t WHERE id = \\(id)")', SQL], ['App/A.swift', 'web.loadHTMLString(body, baseURL: nil)', HTML],
    ['app/a.py', 'subprocess.run(cmd, shell=True)', RUN], ['app/a.py', 'shutil.rmtree(path)', DROP], ['app/a.py', "open(name, 'wb').write(x)", WRITE],
    ['app/a.py', 'cur.execute(f"SELECT * FROM t WHERE id = {i}")', SQL], ['app/a.py', 'mark_safe(text)', HTML],
    ['src/a.ts', 'await execAsync(cmd);', RUN], ['src/a.ts', 'pty.spawn(shell, []);', RUN], ['src/a.ts', '#run(c) { exec(c); }', RUN], ['src/a.ts', "db.query('SELECT * FROM t WHERE id = ' +\n  id)", SQL],
    ['app/a.py', "open(os.path.join(d, n), 'w')", WRITE], ['app/a.py', 'Path(p).write_text(t)', WRITE], ['app/a.py', 'q = f"""\n  SELECT *\n  FROM t WHERE id = {i}\n"""', SQL],
    ['App/A.swift', 'try Process.run(url, arguments: a)', RUN], ['App/A.swift', 'try s.write(toFile: p, atomically: true, encoding: .utf8)', WRITE],
    ['a.rb', 'system("ls #{dir}")', RUN], ['a.rb', 'db.execute("SELECT * FROM t WHERE id = #{id}")', SQL], ['a.php', '$db->query("SELECT * FROM t WHERE id = $id");', SQL], ['a.go', 'db.Query(fmt.Sprintf("SELECT * FROM t WHERE id = %s", id))', SQL],
    ['main.go', 'exec.Command("sh", "-c", s)', RUN], ['views/a.ejs', '<p><%- text %></p>', HTML], ['views/a.twig', '{{ text|raw }}', HTML],
  ])('%s: %s', async (file, text, want) => { expect(await kinds(file, text)).toEqual([want]); });

  it.each([
    ['src/a.ts', 'const m = /a/.exec(text);'], ['src/a.ts', "spawn('ls');"], ['src/a.ts', "rm('/tmp/x')"], ['src/a.ts', '// eval(code)'], ['app/a.py', '# eval(code)'], ['app/a.py', 'q = """\n  SELECT * FROM t WHERE id = ?\n"""'], ['src/a.ts', 'async function rename(a: string): Promise<void> {'],
    ['src/a.ts', 'db.prepare(`SELECT * FROM t WHERE id = ?`)'], ['src/a.ts', 'db.prepare(`\n  SELECT *\n  FROM t\n`);\nconst a = `${b}`;'], ['src/a.ts', 'if (el.innerHTML === x) return;'],
    ['tests/a.test.ts', 'eval(code);'], ['dist/a.js', 'eval(code);'], ['README.md', 'eval(code);'], ['views/a.ejs', '<p><%= text %></p>'], ['app/a.py', "open(name, 'r')"],
  ])('не место — %s: %s', async (file, text) => { expect(await kinds(file, text)).toEqual([]); });

  it('место — файл и вид: строк показываем двенадцать, а считаем все; сначала опасное', async () => {
    const got = await look({ 'src/b.ts': 'await rm(p);\n'.repeat(20), 'src/c.ts': 'await writeFile(a, b);\nspawn(x);\n' });
    expect(got.map((d) => [d.file, d.kind, d.total, d.rows.length])).toEqual([['src/c.ts', RUN, 1, 1], ['src/b.ts', DROP, 20, 12], ['src/c.ts', WRITE, 1, 1]]);
    expect(got[0]!.rows[0]).toEqual({ line: 2, text: 'spawn(x);' });
  });
  it('ключ скрыт, даже если обрезка пришлась бы на его середину', async () => {
    const key = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`; // leak-ok
    const [d] = await look({ 'src/a.ts': `spawn(x, { env: { NOTE: '${'я'.repeat(108)}', T: '${key}' } });` });
    expect(d!.rows[0]!.text).not.toContain('ghp_');
    expect(d!.rows[0]!.text.length).toBeLessThanOrEqual(160);
  });
  it('длинный мусор не вешает поиск', async () => {
    const at = Date.now();
    await look({ 'src/a.ts': ['select '.repeat(60_000), '`select'.repeat(60_000), "open(','".repeat(60_000), 'f"'.repeat(100_000)].join('\n') });
    expect(Date.now() - at).toBeLessThan(3000);
  });
});
