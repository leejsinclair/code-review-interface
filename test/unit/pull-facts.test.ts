// Spec 010: the path rules, checks, threads and change requests of a listed pull request, and what keeps it out of
// the quick approvals lane. A gap always keeps it out (constitution V.1).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PullFacts, RiskReport } from '../../src/contracts/http.ts';
import { AdapterError } from '../../src/contracts/shared.ts';
import type { PullRequestInfo, ReviewSignals, SourceControlProvider } from '../../src/contracts/source-control.ts';
import { DEFAULT_LIMITS } from '../../src/core/limits.ts';
import { createPullFacts, summariseReport } from '../../src/core/pull-facts.ts';
import { quickVerdict } from '../../src/core/quick-approval.ts';
import { rulesetFromText } from '../../src/core/risk/ruleset.ts';

const repo = { platform: 'code', id: 'acme/widgets' };
const GREEN: ReviewSignals = { checks: 'passed', threads: 'none', changesRequested: false };
const pr = (number: number, extra: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  number, title: '', description: '', author: '', authorHandle: '', sourceBranch: 's', targetBranch: 'main', headCommit: 'a'.repeat(40), state: 'open', updatedAt: '', ...extra,
});
const change = (path: string, before = 'const a = 1;', after = 'const a = 2;'): string => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-${before}\n+${after}\n`;

function platform(diff: string | Error, options: { files?: { path: string }[] | Error; signals?: ReviewSignals } = {}) {
  const calls: string[] = [];
  const sc = {
    async getUnifiedDiff(_r: unknown, n: number) { calls.push(`diff ${n}`); if (diff instanceof Error) throw diff; return diff; },
    async listChangedFiles(_r: unknown, n: number) {
      calls.push(`files ${n}`);
      if (options.files instanceof Error) throw options.files;
      return (options.files ?? []).map((f) => ({ status: 'modified', linesAdded: 1, linesRemoved: 1, binary: false, ...f }));
    },
    async reviewSignals(_r: unknown, n: number) { calls.push(`signals ${n}`); return options.signals ?? GREEN; },
  } as unknown as SourceControlProvider;
  return { sc, calls };
}
const reader = (now?: () => number, ruleFile: string | null = null) => createPullFacts({ ruleset: () => rulesetFromText(ruleFile), ...(now === undefined ? {} : { now }) });

test('a lockfile-only change is Low, every file matched, and a quick approval', async () => {
  const { sc } = platform(change('package-lock.json'));
  const f = await reader().read(sc, repo, pr(1), DEFAULT_LIMITS);
  assert.deepEqual([f.risk, f.files, f.linesAdded, f.linesRemoved, f.unmatched, f.rules], ['low', 1, 1, 1, 0, [{ id: 'R-LOCKFILE', files: 1 }]]);
  assert.deepEqual(quickVerdict(f, f.risk), { eligible: true, blocks: [], mustOpen: false });
});

test('a file no rule matched must be opened first', async () => {
  const { sc } = platform(change('package-lock.json') + change('src/widget.js'));
  const f = await reader().read(sc, repo, pr(1), DEFAULT_LIMITS);
  assert.equal(f.unmatched, 1);
  assert.deepEqual(quickVerdict(f, f.risk), { eligible: true, blocks: [], mustOpen: true });
});

test('a risky change is never a candidate; what to read first is counted, and its checks are read too', async () => {
  const { sc, calls } = platform(change('src/auth/session.js'));
  const f = await reader().read(sc, repo, pr(1), DEFAULT_LIMITS);
  assert.equal(f.risk, 'critical');
  assert.deepEqual(f.toRead, { must: { files: 1, lines: 2 }, should: { files: 0, lines: 0 } });
  assert.deepEqual(calls, ['diff 1', 'signals 1']);
  assert.equal(quickVerdict(f, f.risk).eligible, false);
});

test('without the diff the paths can show a risk but never clear one', async () => {
  const refused = new AdapterError('unavailable', 'code');
  const risky = await reader().read(platform(refused, { files: [{ path: 'src/auth/session.js' }] }).sc, repo, pr(1), DEFAULT_LIMITS);
  assert.equal(risky.risk, 'critical');
  assert.equal(risky.toRead, undefined, 'a count that may be too low is not given');
  const plain = await reader().read(platform(refused, { files: [{ path: 'package-lock.json' }] }).sc, repo, pr(1), DEFAULT_LIMITS);
  assert.equal(plain.risk, undefined);
  assert.match(plain.unclassified ?? '', /only their names/);
  for (const files of [[], new AdapterError('truncated', 'code')]) {
    const none = await reader().read(platform(refused, { files }).sc, repo, pr(1), DEFAULT_LIMITS);
    assert.equal(none.risk, undefined);
    assert.equal(quickVerdict(none, undefined).eligible, false);
  }
});

test('a classification is kept per commit; signals expire, and a fresh read asks again', async () => {
  let at = 0;
  const { sc, calls } = platform(change('package-lock.json'));
  const facts = reader(() => at);
  const read = (p = pr(1), fresh = false) => facts.read(sc, repo, p, DEFAULT_LIMITS, { fresh });
  await read();
  await read();
  assert.deepEqual(calls.splice(0), ['diff 1', 'signals 1']);
  at = 5 * 60_000;
  await read();
  await read(pr(1), true);
  assert.deepEqual(calls.splice(0), ['signals 1', 'signals 1']);
  await read(pr(1, { headCommit: 'b'.repeat(40) }));
  assert.deepEqual(calls.splice(0), ['diff 1', 'signals 1']);
});

test('a failed classification is not kept', async () => {
  const { sc, calls } = platform(new AdapterError('unavailable', 'code'), { files: new AdapterError('unavailable', 'code') });
  const facts = reader();
  await facts.read(sc, repo, pr(1), DEFAULT_LIMITS);
  await facts.read(sc, repo, pr(1), DEFAULT_LIMITS);
  assert.equal(calls.filter((c) => c.startsWith('diff')).length, 2);
});

test('readAll keeps the order and never has more than six pull requests in flight', async () => {
  let live = 0;
  let peak = 0;
  const { sc } = platform('');
  sc.getUnifiedDiff = async () => {
    peak = Math.max(peak, (live += 1));
    await new Promise((r) => setTimeout(r, 1));
    live -= 1;
    return change('package-lock.json');
  };
  const all = await reader().readAll(sc, repo, Array.from({ length: 120 }, (_, i) => pr(i + 1)), DEFAULT_LIMITS);
  assert.deepEqual(all.map((f) => f.number), Array.from({ length: 120 }, (_, i) => i + 1));
  assert.equal(peak, 6);
});

test('a rule file entry that could not be used keeps every pull request out', async () => {
  const f = await reader(undefined, '{"version":1,"entries":[{"add":"nope"}]}').read(platform(change('package-lock.json')).sc, repo, pr(1), DEFAULT_LIMITS);
  assert.match(quickVerdict(f, f.risk).blocks.join(), /rule file/);
});

test('each gap or bad signal alone keeps it out and says so', () => {
  const base: PullFacts = { number: 1, headCommit: 'a', risk: 'low', files: 1, linesAdded: 1, linesRemoved: 0, rules: [], unmatched: 0, signals: GREEN };
  const with_ = (s: Partial<ReviewSignals>): PullFacts => ({ ...base, signals: { ...GREEN, ...s } });
  const { signals: _none, ...unread } = base;
  const cases: [PullFacts, RegExp][] = [
    [with_({ checks: 'failed' }), /check failed/], [with_({ checks: 'running' }), /not finished/], [with_({ checks: 'none' }), /no checks/], [with_({ checks: null }), /checks could not/],
    [with_({ threads: 'open' }), /open thread/], [with_({ threads: 'unclear' }), /does not say/], [with_({ threads: null }), /threads could not/],
    [with_({ changesRequested: true }), /requested changes/], [with_({ changesRequested: null }), /could not be read/],
    [unread, /not read/], [{ ...base, files: 101 }, /101 files/],
  ];
  assert.equal(quickVerdict(base, 'low').eligible, true);
  for (const [facts, says] of cases) {
    const v = quickVerdict(facts, 'low');
    assert.equal(v.eligible, false, String(says));
    assert.equal(v.blocks.length, 1);
    assert.match(v.blocks[0]!, says);
  }
  assert.equal(quickVerdict(base, 'elevated').eligible, false, 'a class raised in the session wins');
});

test('an open review counts its files by the class in force, not by the rules alone', () => {
  const file = (path: string, ruleClass: string, effectiveClass: string) => ({ path, ruleClass, assessedClass: ruleClass, effectiveClass });
  const report = { counts: { critical: 1, elevated: 1, normal: 0, low: 1 }, files: [file('a', 'normal', 'critical'), file('b', 'elevated', 'elevated'), file('c', 'critical', 'low')] } as unknown as RiskReport;
  const line = (path: string, additions: number, deletions: number) => ({ path, status: 'modified', patch: null, additions, deletions });
  const lines = [line('a', 3, 1), line('b', 5, 0), line('c', 90, 0)];
  assert.deepEqual(summariseReport(report, lines), { highestRisk: 'critical', toRead: { must: { files: 1, lines: 4 }, should: { files: 1, lines: 5 } } });
  assert.deepEqual(summariseReport(null, lines), {});
});

test('what is new since the reviewer had it is counted, and read again when they catch up', async () => {
  const { sc, calls } = platform(change('src/a.js') + change('src/b.js'));
  const r = reader();
  const before = [{ path: 'src/a.js', status: 'modified', patch: '@@ -1 +1 @@\n-const a = 1;\n+const a = 9;', additions: 1, deletions: 1 }];
  const seen = { headCommit: 'b'.repeat(40), files: () => before };
  assert.deepEqual((await r.read(sc, repo, pr(1), DEFAULT_LIMITS, { seen })).since, { files: 2, lines: 4 });
  assert.equal((await r.read(sc, repo, pr(1), DEFAULT_LIMITS, { seen: { ...seen, headCommit: 'a'.repeat(40) } })).since, undefined);
  assert.equal(calls.filter((c) => c === 'diff 1').length, 2);
});
