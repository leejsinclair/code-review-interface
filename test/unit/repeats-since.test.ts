// Spec 011: the same edit in many files, and what a pull request changed since an earlier commit of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findRepeats } from '../../src/core/repeats.ts';
import { readAs } from '../../src/core/risk/read-as.ts';
import { changedSince } from '../../src/core/since.ts';

const patch = (removed: string[], added: string[], at = 1): string => [`@@ -${at},${removed.length} +${at},${added.length} @@`, ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join('\n');
const file = (path: string, p: string | null, status = 'modified') => ({ path, status, patch: p, additions: p?.split('\n').filter((l) => l.startsWith('+')).length ?? 0, deletions: p?.split('\n').filter((l) => l.startsWith('-')).length ?? 0 });
const swap = (depth: string) => patch([`import { Button } from "${depth}old/button";`], ['import { Button } from "@ui/button";']);

test('files with exactly the same edit are one set, whatever the depth of the import they drop', () => {
  const files = [...Array.from({ length: 6 }, (_, i) => file(`src/${i}.tsx`, swap(i % 2 === 0 ? '../' : '../../'))), file('src/other.ts', patch(['a'], ['b']))];
  const found = findRepeats(files);
  assert.deepEqual([...found.keys()], files.slice(0, 6).map((f) => f.path));
  assert.deepEqual(found.get('src/0.tsx'), { set: 0, files: 6 });
  assert.equal(findRepeats(files.slice(0, 4)).size, 0, 'a few files are just listed');
});

test('a file with the edit and something more is named, and read with the Elevated ones', () => {
  const same = Array.from({ length: 5 }, (_, i) => file(`src/${i}.tsx`, swap('../')));
  const odd = file('src/odd.tsx', patch(['import { Button } from "../old/button";', 'disabled={busy}'], ['import { Button } from "@ui/button";']));
  const changed = file('src/typo.tsx', patch(['import { Button } from "../old/button";'], ['import { Button } from "@ui/buttons";']));
  const found = findRepeats([...same, odd, changed]);
  assert.deepEqual(found.get('src/odd.tsx'), { set: 0, files: 5, differs: true });
  assert.equal(found.has('src/typo.tsx'), false);
  assert.equal(readAs('normal', found.get('src/odd.tsx')), 'elevated');
  assert.equal(readAs('critical', found.get('src/odd.tsx')), 'critical');
  assert.equal(readAs('normal', found.get('src/0.tsx')), 'normal');
});

test('pure renames are a set of their own; a file with no patch is in none', () => {
  const found = findRepeats([...Array.from({ length: 5 }, (_, i) => file(`new/${i}.ts`, null, 'renamed')), ...Array.from({ length: 5 }, (_, i) => file(`bin/${i}.png`, null))]);
  assert.deepEqual([...found.keys()], ['new/0.ts', 'new/1.ts', 'new/2.ts', 'new/3.ts', 'new/4.ts']);
});

test('only the lines that are new to the change count, wherever they moved to', () => {
  const before = [file('a.ts', patch(['x'], ['one', 'two'])), file('b.ts', patch([], ['same'])), file('gone.ts', patch([], ['g']))];
  const after = [file('a.ts', patch(['x'], ['one', 'three'], 40)), file('b.ts', patch([], ['same'], 9)), file('c.ts', patch([], ['new']))];
  const { files, gone } = changedSince(before, after);
  assert.deepEqual(files.get('a.ts'), { lines: [{ side: 'head', line: 41 }], dropped: 1 });
  assert.equal(files.has('b.ts'), false);
  assert.deepEqual(files.get('c.ts'), { lines: [{ side: 'head', line: 1 }], dropped: 0, isNew: true });
  assert.deepEqual(gone, ['gone.ts']);
});

test('without the lines, only different counts say that a file changed', () => {
  const big = { path: 'big.json', status: 'modified', patch: null, additions: 900, deletions: 3 };
  assert.equal(changedSince([big], [big]).files.size, 0);
  assert.deepEqual(changedSince([big], [{ ...big, additions: 901 }]).files.get('big.json'), { lines: [], dropped: 0 });
});
