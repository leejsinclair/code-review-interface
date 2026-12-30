// Spec 011: what an open pull request asks to be read, and what an approval would pass over.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChangedFile, RiskClass, RiskReport } from '../../src/contracts/http.ts';
import { allFlaggedViewed, approvalGaps, lineDraftKey, matchingTests, nextUnread, readingGroups, readLineDraft, replyDraftKey, editDraftKey, unfinishedPaths } from '../../src/ui/state/reading.ts';

const file = (path: string): ChangedFile => ({ path, status: 'modified', linesAdded: 3, linesRemoved: 1, binary: false });
const report = (classes: Record<string, RiskClass>, ai: RiskReport['ai']['state'] = 'completed'): RiskReport =>
  ({ ai: { state: ai, ignoredCount: 0 }, files: Object.entries(classes).map(([path, effectiveClass]) => ({ path, effectiveClass })) }) as unknown as RiskReport;
const CLASSES = { 'a.ts': 'low', 'b.ts': 'elevated', 'c.ts': 'critical', 'd.ts': 'critical', 'e.ts': 'normal' } as const;
const FILES = Object.keys(CLASSES).map(file);
const on = (...paths: string[]): ReadonlySet<string> => new Set(paths);
const at = (viewed: ReadonlySet<string>, r: RiskReport | null = report(CLASSES)) => ({ groups: readingGroups(FILES, r, viewed), r, viewed });

test('files are read Critical, Elevated, then the rest; one without a class is never with the rest', () => {
  assert.deepEqual(at(on('c.ts')).groups.map((g) => [g.id, g.files.map((f) => f.path), g.viewed, g.lines]), [['must', ['c.ts', 'd.ts'], 1, 8], ['should', ['b.ts'], 0, 4], ['rest', ['e.ts', 'a.ts'], 0, 8]]);
  assert.deepEqual(readingGroups([...FILES, file('new.ts')], report(CLASSES), on()).map((g) => g.id), ['must', 'should', 'unknown', 'rest']);
  assert.deepEqual(readingGroups(FILES, null, on()).map((g) => g.id), ['unknown']);
});

test('next goes on through the flagged files, back to a skipped one, and only then to the rest', () => {
  const next = (current: string | null, ...viewed: string[]) => nextUnread(at(on(...viewed)).groups, on(...viewed), current)?.path;
  assert.equal(next(null), 'c.ts');
  assert.equal(next('d.ts', 'd.ts'), 'b.ts');
  assert.equal(next('b.ts', 'b.ts', 'd.ts'), 'c.ts');
  assert.equal(next('b.ts', 'b.ts', 'c.ts', 'd.ts'), 'e.ts');
  assert.equal(next('a.ts', 'a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'), undefined);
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
  const gaps = (viewed: ReadonlySet<string>, r: RiskReport | null = report(CLASSES), drafts: string[] = []) => approvalGaps(at(viewed, r).groups, r, viewed, drafts.map((k) => readLineDraft(k)!));
  assert.deepEqual(gaps(on()), { texts: ['2 Critical files not viewed: c.ts, d.ts.'], first: 'c.ts' });
  assert.deepEqual(gaps(on('c.ts')), { texts: ['1 Critical file not viewed: d.ts.'], first: 'd.ts' });
  assert.equal(gaps(on('c.ts', 'd.ts')), null, 'an Elevated file may be left when the Critical ones were read');
  const elevated = report({ ...CLASSES, 'c.ts': 'elevated', 'd.ts': 'normal' });
  assert.deepEqual(gaps(on('a.ts'), elevated), { texts: ['You have viewed none of its 2 Elevated files.'], first: 'b.ts' });
  assert.equal(gaps(on('b.ts'), elevated), null);
  assert.match(gaps(on(), null)!.texts[0]!, /not classified/);
  assert.match(gaps(on('b.ts', 'c.ts', 'd.ts'), report(CLASSES, 'pending'))!.texts[0]!, /still assessing/);
  assert.deepEqual(gaps(on('c.ts', 'd.ts'), report(CLASSES), [lineDraftKey({ side: 'head', line: 4, commit: 'abc', path: 'src/x:1.ts' })]), { texts: ['1 unfinished comment will not be posted, on x:1.ts.'], first: 'src/x:1.ts' });
});

test('unfinished comments are found by file: lines, replies and edits, but not on a comment that is gone', () => {
  const line = { side: 'base', line: 7, commit: 'a'.repeat(40), path: 'src/a:b.ts' } as const;
  assert.deepEqual(readLineDraft(lineDraftKey(line)), line);
  const comments = [{ id: 'c1', threadId: 't1', anchor: { path: 'x.ts' } }, { id: 'c2', threadId: 't2', anchor: null }];
  assert.deepEqual(unfinishedPaths(['decision', lineDraftKey(line), replyDraftKey('t1'), editDraftKey('c1'), replyDraftKey('t2'), editDraftKey('gone')], comments), [{ path: 'src/a:b.ts' }, { path: 'x.ts' }, { path: 'x.ts' }]);
});
