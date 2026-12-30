// Spec 012: where the reviewer puts a pull request in their own list. Module under test: src/ui/state/triage.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PullFacts, PullSummary, QueueMark } from '../../src/contracts/http.ts';
import { buildTriage, snoozeChoices, untilText, type TriageRow } from '../../src/ui/state/triage.ts';
import { pullKey } from '../../src/ui/state/review-queue.ts';

const at = (day: number, hour = 12): number => new Date(2026, 10, day, hour).getTime(); // the 10th is a Tuesday
const NOW = at(10);
const HEAD = 'a'.repeat(40);
const MOVED = 'b'.repeat(40);
const pull = (extra: Partial<PullSummary> = {}): PullSummary => ({
  repository: 'ws/a', number: 1, title: 'PR', author: 'dev', sourceBranch: 'feature/1', targetBranch: 'main', updatedAt: new Date(at(10, 9)).toISOString(), headCommit: HEAD, labels: [], ...extra,
});
const placed = (pr: PullSummary, mark: QueueMark, now = NOW, facts?: PullFacts): TriageRow => {
  const key = pullKey(pr.repository, pr.number);
  return buildTriage([pr], [], now, { marks: new Map([[key, mark]]), ...(facts === undefined ? {} : { facts: new Map([[key, facts]]) }) }).tiers.flatMap((t) => t.rows)[0]!;
};
const URGENT = { targetBranch: 'release/2' };

test('T-SNOOZED: out of the way until its time, and any new commit brings it back', () => {
  const mark: QueueMark = { headCommit: HEAD, place: 'snoozed', until: new Date(at(11, 9)).toISOString() };
  const row = placed(pull(URGENT), mark);
  assert.equal(row.tier, 'info');
  assert.deepEqual(row.put, { how: 'snoozed', from: 'urgent' });
  assert.deepEqual(row.reasons, [{ rule: 'T-SNOOZED', text: 'Until tomorrow, 9:00, or new commits.' }]);
  assert.equal(placed(pull(URGENT), mark, at(11, 9)).tier, 'urgent', 'the time has come');
  assert.equal(placed(pull({ ...URGENT, headCommit: MOVED }), mark).tier, 'urgent', 'a new commit');
  assert.equal(placed(pull(URGENT), { headCommit: HEAD, place: 'snoozed' }, at(30)).tier, 'info', 'until the next commit has no time');
});

test('T-MANUAL: lowering keeps the reasons of the rules, says where it came from, and ends with new commits', () => {
  const row = placed(pull(URGENT), { headCommit: HEAD, place: 'important' });
  assert.equal(row.tier, 'important');
  assert.deepEqual(row.reasons.map((r) => r.rule), ['T-MANUAL', 'T-RELEASE']);
  assert.match(row.reasons[0]!.text, /down from Urgent/);
  assert.deepEqual(placed(pull(), { headCommit: HEAD, place: 'info' }).put, { how: 'down', from: 'important' });
  assert.equal(placed(pull({ ...URGENT, headCommit: MOVED }), { headCommit: HEAD, place: 'info' }).tier, 'urgent');
  const up = placed(pull({ draft: true }), { headCommit: HEAD, place: 'important' });
  assert.deepEqual([up.tier, up.put?.how, up.reasons[0]!.text], ['important', 'up', 'You moved this up.']);
});

test('a quick approval sent for a closer look has to be opened before it can be approved', () => {
  const facts: PullFacts = { number: 1, headCommit: HEAD, files: 1, unmatched: 0, linesAdded: 1, linesRemoved: 0, risk: 'low', rules: [{ id: 'R-DOCS', files: 1 }], checks: { state: 'passed', url: null }, signals: { openThreads: 0, changesRequested: false } } as unknown as PullFacts;
  const row = placed(pull(), { headCommit: HEAD, place: 'important' }, NOW, facts);
  assert.equal(row.tier, 'important');
  assert.equal(row.quick, undefined);
});

test('the reviewer’s own approval wins over an older mark', () => {
  const row = placed(pull({ ...URGENT, approvedByMe: true, decisionCommit: HEAD }), { headCommit: HEAD, place: 'important' });
  assert.deepEqual([row.tier, row.put], ['info', undefined]);
});

test('asking someone leaves it in its tier until that person starts', () => {
  const mark: QueueMark = { headCommit: HEAD, asked: { for: 'hand', who: 'Kim' } };
  const row = placed(pull(URGENT), mark);
  assert.deepEqual([row.tier, row.handed], ['urgent', { for: 'hand', who: 'Kim' }]);
  assert.equal(placed(pull({ ...URGENT, headCommit: MOVED }), mark).handed?.who, 'Kim', 'a commit does not answer the question');
  const facts = { number: 1, headCommit: HEAD, files: 1, unmatched: 0, linesAdded: 1, linesRemoved: 0, rules: [], signals: { reviewing: ['kim'] } } as unknown as PullFacts;
  assert.equal(placed(pull(URGENT), mark, NOW, facts).handed, undefined, 'they started');
});

test('snooze times are ahead of now, and are said by the reviewer’s own clock', () => {
  assert.deepEqual(snoozeChoices(at(10, 9)).map((c) => c.label), ['this afternoon, 13:00', 'tomorrow, 9:00', 'the next commit']);
  assert.deepEqual(snoozeChoices(at(10, 14)).map((c) => c.label), ['later today, 17:00', 'tomorrow, 9:00', 'the next commit']);
  assert.deepEqual(snoozeChoices(at(10, 20)).map((c) => c.label), ['tomorrow, 9:00', 'the next commit']);
  for (const hour of [0, 9, 12, 15, 16, 23]) for (const c of snoozeChoices(at(10, hour))) assert.ok(c.until === undefined || Date.parse(c.until) > at(10, hour));
  assert.equal(untilText(new Date(at(13, 9)).toISOString(), NOW), 'Fri 13 Nov, 9:00');
});
