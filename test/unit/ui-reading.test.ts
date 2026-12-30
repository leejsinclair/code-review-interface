// Spec 011: what an open pull request asks to be read, and what an approval would pass over.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChangedFile, DiffLine, RiskClass, RiskFile, RiskReport } from '../../src/contracts/http.ts';
import { allFlaggedViewed, approvalGaps, inScope, lineDraftKey, matchingTests, nextUnread, pauseBefore, readingGroups, readLineDraft, replyDraftKey, editDraftKey, startScope, trimHunks, unfinishedComments, whyOf, writeKey } from '../../src/ui/state/reading.ts';

const file = (path: string): ChangedFile => ({ path, status: 'modified', linesAdded: 3, linesRemoved: 1, binary: false });
const report = (classes: Record<string, RiskClass>, ai: RiskReport['ai']['state'] = 'completed'): RiskReport =>
  ({ ai: { state: ai, ignoredCount: 0 }, files: Object.entries(classes).map(([path, effectiveClass]) => ({ path, effectiveClass })) }) as unknown as RiskReport;
const CLASSES = { 'a.ts': 'low', 'b.ts': 'elevated', 'c.ts': 'critical', 'd.ts': 'critical', 'e.ts': 'normal' } as const;
const FILES = Object.keys(CLASSES).map(file);
const on = (...paths: string[]): ReadonlySet<string> => new Set(paths);
const at = (viewed: ReadonlySet<string>, r: RiskReport | null = report(CLASSES)) => ({ groups: readingGroups(FILES, r, viewed), r, viewed });

test('files are read by level, the biggest first; one without a class is never with the lower ones', () => {
  assert.deepEqual(at(on('c.ts')).groups.map((g) => [g.id, g.files.map((f) => f.path), g.viewed, g.lines]), [['must', ['c.ts', 'd.ts'], 1, 8], ['should', ['b.ts'], 0, 4], ['could', ['a.ts', 'e.ts'], 0, 8]]);
  assert.deepEqual(readingGroups([...FILES, file('new.ts')], report(CLASSES), on()).map((g) => g.id), ['must', 'should', 'unknown', 'could']);
  assert.deepEqual(readingGroups(FILES, null, on()).map((g) => g.id), ['unknown']);
  const big = { ...file('z.ts'), linesAdded: 90 };
  assert.deepEqual(readingGroups([file('c.ts'), big], report({ 'c.ts': 'critical', 'z.ts': 'critical' }), on())[0]!.files.map((f) => f.path), ['z.ts', 'c.ts']);
});

test('mechanical files and ones lowered to Low are skimmed; one that differs from its set is read with Should, unless the reviewer moved it', () => {
  const r = report({ 'lock': 'low', 'odd.ts': 'normal', 'moved.ts': 'low', 'sure.ts': 'normal' });
  Object.assign(r.files[0]!, { mechanicalKind: 'lockfile' });
  Object.assign(r.files[2]!, { override: { applies: true } });
  Object.assign(r.files[3]!, { override: { applies: true } });
  const differs = { repeats: { set: 0, files: 9, differs: true as const } };
  assert.deepEqual(readingGroups([file('lock'), { ...file('odd.ts'), ...differs }, file('moved.ts'), { ...file('sure.ts'), ...differs }], r, on()).map((g) => [g.id, g.files.map((f) => f.path)]), [['should', ['odd.ts']], ['could', ['sure.ts']], ['skim', ['lock', 'moved.ts']]]);
});

test('reading starts on what changed since the last look, else what is flagged, else everything', () => {
  const changed = { ...file('e.ts'), since: { lines: [{ side: 'head' as const, line: 1 }], dropped: 0 } };
  const { groups } = at(on());
  assert.equal(startScope(groups), 'flagged');
  assert.deepEqual(inScope(groups, 'must').map((f) => f.path), ['c.ts', 'd.ts']);
  assert.deepEqual(inScope(groups, 'flagged').map((f) => f.path), ['c.ts', 'd.ts', 'b.ts']);
  const again = readingGroups([file('c.ts'), changed], report(CLASSES), on());
  assert.equal(startScope(again), 'new');
  assert.deepEqual(inScope(again, 'new').map((f) => f.path), ['e.ts']);
  assert.equal(startScope(readingGroups([file('e.ts')], report(CLASSES), on())), 'all');
});

test('next goes on through the scope and then back to a skipped file; a pause is offered at 400 lines', () => {
  const files = inScope(at(on()).groups, 'flagged');
  const next = (current: string | null, ...viewed: string[]) => nextUnread(files, on(...viewed), current)?.path;
  assert.equal(next(null), 'c.ts');
  assert.equal(next('d.ts', 'd.ts'), 'b.ts');
  assert.equal(next('b.ts', 'b.ts', 'd.ts'), 'c.ts');
  assert.equal(next('b.ts', 'b.ts', 'c.ts', 'd.ts'), undefined);
  const sized = (path: string, linesAdded: number) => ({ ...file(path), linesAdded, linesRemoved: 0 });
  assert.equal(pauseBefore([sized('a', 300), sized('b', 100), sized('c', 1)]), 'c');
  assert.equal(pauseBefore([sized('a', 900)]), undefined, 'the first file is always read');
});

test('a file says why in one line, with the rule id or that the AI raised it', () => {
  const why = (reasons: object[], effectiveOrigin = 'rule') => whyOf({ reasons, effectiveOrigin } as unknown as RiskFile);
  const rule = { origin: 'rule', ruleId: 'R-FINANCE', applied: true, text: 'Financial calculation: matched on the path.' };
  assert.equal(why([rule]), 'R-FINANCE Financial calculation');
  assert.equal(why([rule, { origin: 'ai', applied: true, text: 'Rounds twice.' }], 'ai'), 'R-FINANCE Financial calculation, raised by AI');
  assert.equal(why([{ origin: 'default', applied: true, text: 'x' }, { origin: 'ai', applied: true, text: 'Rounds twice.' }], 'ai'), 'Rounds twice, raised by AI');
  assert.equal(why([{ origin: 'default', applied: true, text: 'x' }], 'default'), 'No rule matched');
});

test('a diff is cut to the lines asked for with two around each', () => {
  const lines = Array.from({ length: 20 }, (_, i): DiffLine => ({ type: 'context', text: `${i + 1}`, oldLine: i + 1, newLine: i + 1 }));
  const cut = trimHunks([{ oldStart: 1, oldLines: 20, newStart: 1, newLines: 20, lines }], (l) => l.newLine === 3 || l.newLine === 15);
  assert.deepEqual(cut.map((h) => h.lines.map((l) => l.newLine)), [[1, 2, 3, 4, 5], [13, 14, 15, 16, 17]]);
});

test('a test matches on its file name in each language, the nearest folder first', () => {
  const match = (path: string, ...tests: string[]) => matchingTests(path, tests.map(file)).map((f) => f.path);
  assert.deepEqual(match('src/auth/login.ts', 'test/other/login.test.ts', 'test/auth/login.test.ts', 'test/auth/logout.test.ts'), ['test/auth/login.test.ts', 'test/other/login.test.ts']);
  assert.deepEqual(match('pkg/store.go', 'pkg/store_test.go'), ['pkg/store_test.go']);
  assert.deepEqual(match('app/billing.py', 'tests/test_billing.py'), ['tests/test_billing.py']);
  assert.deepEqual(match('src/Invoice.java', 'src/test/InvoiceTest.java'), ['src/test/InvoiceTest.java']);
  assert.deepEqual(match('src/Contest.java', 'src/test/ConTest.java'), []);
  assert.deepEqual(match('src/login.ts', 'src/ui/login.tsx'), [], 'a file of the same name that is not a test');
  assert.deepEqual(match('src/auth/index.ts', 'test/billing/index.test.ts'), [], 'a common name alone says nothing');
  assert.deepEqual(match('src/auth/index.ts', 'test/auth/index.test.ts'), ['test/auth/index.test.ts']);
  assert.deepEqual(match('test/auth/login.test.ts', 'test/ui/login.test.ts'), [], 'a test needs no test');
});

test('all viewed needs every flagged file, every class, and no assessment that could still flag an unread one', () => {
  const all = (viewed: ReadonlySet<string>, r?: RiskReport | null) => allFlaggedViewed(at(viewed, r).groups, r === undefined ? report(CLASSES) : r);
  assert.equal(all(on('c.ts', 'd.ts')), false);
  assert.equal(all(on('b.ts', 'c.ts', 'd.ts')), true);
  assert.equal(all(on('b.ts', 'c.ts', 'd.ts'), report(CLASSES, 'running')), false);
  assert.equal(all(on(...Object.keys(CLASSES)), report(CLASSES, 'running')), true);
  assert.equal(all(on(...Object.keys(CLASSES)), null), false);
  const calm = report({ 'a.ts': 'low', 'e.ts': 'normal' });
  const calmFiles = [file('a.ts'), file('e.ts')];
  assert.equal(allFlaggedViewed(readingGroups(calmFiles, calm, on('a.ts')), calm), false, 'with nothing flagged, every file');
  assert.equal(allFlaggedViewed(readingGroups(calmFiles, calm, on('a.ts', 'e.ts')), calm), true);
});

test('approving names what was not read, and where to go first', () => {
  const gaps = (viewed: ReadonlySet<string>, r: RiskReport | null = report(CLASSES), drafts: { path?: string }[] = []) => approvalGaps(7, at(viewed, r).groups, r, viewed, drafts);
  assert.deepEqual(gaps(on()), { title: 'Approve #7 with 2 must files not viewed?', texts: ['Not viewed: c.ts, d.ts.'], first: 'c.ts' });
  assert.deepEqual(gaps(on('c.ts')), { title: 'Approve #7 with 1 must file not viewed?', texts: ['Not viewed: d.ts.'], first: 'd.ts' });
  assert.equal(gaps(on('c.ts', 'd.ts')), null, 'a should file may be left when the must files were read');
  const elevated = report({ ...CLASSES, 'c.ts': 'elevated', 'd.ts': 'normal' });
  assert.deepEqual(gaps(on('a.ts'), elevated), { title: 'Approve #7 with 2 should files not viewed?', texts: ['Not viewed: b.ts, c.ts.'], first: 'b.ts' });
  assert.equal(gaps(on('b.ts'), elevated), null);
  assert.match(gaps(on(), null)!.title, /before its files are classified/);
  assert.match(gaps(on('b.ts', 'c.ts', 'd.ts'), report(CLASSES, 'pending'))!.texts[0]!, /still assessing/);
  assert.deepEqual(gaps(on('c.ts', 'd.ts'), report(CLASSES), [{ path: 'src/x:1.ts' }, {}]), { title: 'Approve #7 with an unfinished comment?', texts: ['2 unfinished comments will not be sent, on x:1.ts.'], first: 'src/x:1.ts' });
  const calm = report({ 'a.ts': 'normal' });
  Object.assign(calm.files[0]!, { reasons: [{ origin: 'default', applied: true, lines: [] }] });
  const one = (viewed: ReadonlySet<string>) => approvalGaps(7, readingGroups([file('a.ts')], calm, viewed), calm, viewed, []);
  assert.match(one(on())!.texts[0]!, /No rule matched a\.ts/);
  assert.equal(one(on('a.ts')), null);
});

test('unfinished comments are found by file: lines, replies and edits, but not on a comment that is gone', () => {
  const line = { side: 'base', line: 7, commit: 'a'.repeat(40), path: 'src/a:b.ts' } as const;
  assert.deepEqual(readLineDraft(lineDraftKey(line)), line);
  const comments = [{ id: 'c1', threadId: 't1', anchor: { path: 'x.ts' } }, { id: 'c2', threadId: 't2', anchor: null }];
  assert.deepEqual(unfinishedComments(['decision', writeKey('changes'), lineDraftKey(line), replyDraftKey('t1'), editDraftKey('c1'), replyDraftKey('t2'), editDraftKey('gone')], comments), [{}, { path: 'src/a:b.ts' }, { path: 'x.ts' }, { path: 'x.ts' }]);
});
