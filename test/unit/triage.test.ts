// Spec 009: Home's priority tiers. Module under test: src/ui/state/triage.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PullFacts, PullSummary, SessionSummary } from '../../src/contracts/http.ts';
import { buildTriage, quietText, workingDaysBetween, type TierId } from '../../src/ui/state/triage.ts';
import { pullKey } from '../../src/ui/state/review-queue.ts';

// 2026-11-10 is a Tuesday. Local times, because weekends are the reviewer's own.
const at = (day: number, hour = 12): number => new Date(2026, 10, day, hour).getTime();
const NOW = at(10);
const HEAD = 'a'.repeat(40);
const MOVED = 'b'.repeat(40);

const pull = (number: number, extra: Partial<PullSummary> = {}): PullSummary => ({
  repository: 'ws/a', number, title: `PR ${number}`, author: 'dev', sourceBranch: `feature/${number}`, targetBranch: 'main',
  updatedAt: new Date(at(10, 9)).toISOString(), headCommit: HEAD, labels: [], ...extra,
});
const quietSince = (day: number): Partial<PullSummary> => ({ updatedAt: new Date(at(day)).toISOString() });
const session = (prNumber: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  sessionId: `s${prNumber}`, platform: 'p', repository: 'ws/a', prNumber, title: `PR ${prNumber}`, prStatus: 'open', readOnly: false,
  latestHeadCommit: HEAD, createdAt: '', lastOpenedAt: '', repositoryAvailable: true, ...extra,
});

const place = (pulls: PullSummary[], sessions: SessionSummary[] = [], number = 1): { tier: TierId; rules: string[]; text: string } => {
  for (const tier of buildTriage(pulls, sessions, NOW).tiers) {
    const row = tier.rows.find((r) => r.pull.number === number);
    if (row !== undefined) return { tier: tier.id, rules: row.reasons.map((r) => r.rule), text: row.reasons.map((r) => r.text).join(' ') };
  }
  throw new Error(`#${number} is in no tier`);
};
const order = (pulls: PullSummary[], sessions: SessionSummary[], tier: TierId): number[] =>
  buildTriage(pulls, sessions, NOW).tiers.find((t) => t.id === tier)!.rows.map((r) => r.pull.number);

test('working days skip the weekend and count part days', () => {
  assert.equal(workingDaysBetween(at(9), at(10)), 1, 'Monday to Tuesday');
  assert.equal(workingDaysBetween(at(6), at(9)), 1, 'Friday noon to Monday noon');
  assert.equal(workingDaysBetween(at(7), at(8)), 0, 'inside a weekend');
  assert.equal(workingDaysBetween(at(7), at(9)), 0.5, 'Saturday to Monday noon');
  assert.equal(workingDaysBetween(at(2), at(16)), 10, 'two weeks');
  assert.equal(workingDaysBetween(at(10), at(9)), 0, 'a date in the future');
  assert.equal(workingDaysBetween(Number.NaN, at(9)), 0, 'an unreadable date is never late');
});

test('quiet time reads in working days', () => {
  assert.equal(quietText(0.4), 'under 1 day');
  assert.equal(quietText(1.9), '1 day');
  assert.equal(quietText(3.2), '3 days');
});

test('T-WAIT: two working days without activity is Urgent whatever the risk, and a weekend does not count', () => {
  assert.deepEqual(place([pull(1, quietSince(6))]).rules, ['T-WAIT'], 'Friday noon to Tuesday noon is exactly two');
  assert.equal(place([pull(1, quietSince(6))], [session(1, { highestRisk: 'low' })]).tier, 'urgent');
  assert.equal(place([pull(1, { updatedAt: new Date(at(6, 13)).toISOString() })]).tier, 'important', 'an hour short');
  assert.match(place([pull(1, quietSince(3))]).text, /No activity for 5 working days/);
});

test('T-WAIT: the clock starts at the hand over, not the last activity, and pauses while someone else has it', () => {
  const placed = (pr: PullSummary, signals: object) => {
    const f = { number: 1, headCommit: HEAD, files: 1, unmatched: 0, linesAdded: 1, linesRemoved: 0, rules: [], risk: 'elevated', signals: { checks: 'passed', threads: 'none', changesRequested: false, ...signals } } as unknown as PullFacts;
    return buildTriage([pr], [], NOW, { facts: new Map([[pullKey('ws/a', 1), f]]) }).tiers.flatMap((t) => t.rows)[0]!;
  };
  const waitingSince = new Date(at(3)).toISOString();
  const row = placed(pull(1), { waitingSince });
  assert.deepEqual([row.tier, row.late, row.waitDays, row.waitKnown], ['urgent', true, 5, true], 'someone else commented today and it still waits');
  assert.equal(row.reasons[0]!.text, 'Waited 5 working days for a review.');
  assert.equal(placed(pull(1), { waitingSince, reviewing: ['dana'] }).tier, 'important');
  assert.equal(placed(pull(1, { requestedFrom: { me: false, others: ['dana'], teams: [] } }), { waitingSince }).tier, 'important', 'asked of someone else');
  assert.equal(placed(pull(1, { requestedFrom: { me: false, others: ['dana'], teams: ['core'] } }), { waitingSince }).tier, 'urgent', 'asked of my team');
  assert.equal(placed(pull(1, quietSince(9)), {}).waitKnown, false);
});

test('T-RELEASE and T-SECURITY are Urgent at once', () => {
  for (const targetBranch of ['release/2.4', 'release-2.4', 'hotfix/login', 'releases/9', 'release']) assert.deepEqual(place([pull(1, { targetBranch })]).rules, ['T-RELEASE'], targetBranch);
  for (const targetBranch of ['main', 'released-notes', 'feature/release']) assert.equal(place([pull(1, { targetBranch })]).tier, 'important', targetBranch);
  for (const label of ['security', 'Security', 'type::security', 'Compliance', 'needs security review']) assert.deepEqual(place([pull(1, { labels: [label] })]).rules, ['T-SECURITY'], label);
  assert.equal(place([pull(1, { labels: ['bug', 'insecurity'] })]).tier, 'important');
});

test('T-STACKED: another open pull request targets its branch and it is stale', () => {
  const child = pull(2, { targetBranch: 'feature/1' });
  assert.deepEqual(place([pull(1, quietSince(3)), child]).rules, ['T-STACKED'], 'being quiet is part of that rule, so it is not said twice');
  assert.match(place([pull(1, quietSince(3)), child]).text, /#2/);
  assert.equal(place([pull(1), child]).tier, 'important', 'recent activity');
  assert.deepEqual(place([pull(1, quietSince(3)), { ...child, repository: 'ws/b' }]).rules, ['T-WAIT'], 'another repository');
  assert.deepEqual(place([pull(1, { ...quietSince(3), sourceBranch: 'main', fromFork: true }), pull(2)]).rules, ['T-WAIT'], "a fork's branch shares only the name");
});

test('decided pull requests are Information only, even when they would be Urgent, until a commit follows', () => {
  const urgent = { ...quietSince(2), targetBranch: 'release/1' };
  assert.deepEqual(place([pull(1, { ...urgent, approvedByMe: true, decisionCommit: HEAD })]), { tier: 'info', rules: ['T-APPROVED'], text: 'You approved it and nothing new has arrived.' });
  assert.match(place([pull(1, { ...urgent, approvedByMe: true })]).text, /cannot tell whether commits followed/);
  assert.equal(place([pull(1, { approvedByMe: true, decisionCommit: HEAD })], [session(1, { latestHeadCommit: MOVED })]).tier, 'info', 'decided on the head after an older snapshot');
  assert.deepEqual(place([pull(1, { ...urgent, changesRequestedByMe: true, decisionCommit: HEAD })]).rules, ['T-OTHERS']);
  assert.deepEqual(place([pull(1, { approvedByMe: true, decisionCommit: MOVED })]).rules, ['T-NEW']);
  assert.deepEqual(place([pull(1, { changesRequestedByMe: true, decisionCommit: MOVED })]).rules, ['T-NEW']);
  assert.equal(place([pull(1, { ...urgent, approvedByMe: true, decisionCommit: MOVED })]).tier, 'urgent');
  assert.deepEqual(place([pull(1, { approvedByMe: true })], [session(1, { latestHeadCommit: MOVED })]).rules, ['T-NEW'], 'the session shows the head moved');
});

test('a change request with no known commit is Important and says so (FR-004)', () => {
  const pr = pull(1, { ...quietSince(2), changesRequestedByMe: true });
  assert.deepEqual(place([pr]).rules, ['T-UNKNOWN']);
  assert.match(place([pr]).text, /cannot tell whether commits followed/);
  assert.deepEqual(place([pr], [session(1)]).rules, ['T-UNKNOWN'], 'a session does not say which commit the decision was made on');
});

test('drafts and your own pull requests are Information only, even when late', () => {
  assert.deepEqual(place([pull(1, { ...quietSince(2), draft: true })]).rules, ['T-OTHERS']);
  assert.deepEqual(place([pull(1, { ...quietSince(2), mine: true })]).rules, ['T-OTHERS']);
});

test('Important: new commits, risk, or unknown; unknown is never treated as low', () => {
  assert.deepEqual(place([pull(1)], [session(1, { latestHeadCommit: MOVED, highestRisk: 'critical' })]).rules, ['T-NEW', 'T-RISK']);
  assert.deepEqual(place([pull(1)], [session(1, { highestRisk: 'elevated' })]).rules, ['T-RISK']);
  assert.deepEqual(place([pull(1)]).rules, ['T-UNKNOWN']);
  assert.match(place([pull(1)]).text, /not classified yet/);
  assert.match(place([pull(1)], [session(1, { highestRisk: 'low' })]).text, /No other rule matched/);
});

test('order: blockers before the merely late, then the longest quiet; elsewhere risk with unclassified second', () => {
  const pulls = [pull(1, quietSince(5)), pull(2, quietSince(3)), pull(3, { targetBranch: 'release/1' })];
  assert.deepEqual(order(pulls, [session(1, { highestRisk: 'critical' })], 'urgent'), [3, 2, 1]);
  const planned = [pull(1), pull(2), pull(3), pull(4), pull(5, { updatedAt: new Date(at(9)).toISOString() })];
  const sessions = [session(1, { highestRisk: 'low' }), session(2, { highestRisk: 'elevated' }), session(4, { highestRisk: 'critical' })];
  assert.deepEqual(order(planned, sessions, 'important'), [4, 5, 3, 2, 1]);
});

test('every pull request lands in exactly one tier, and missing labels are reported (FR-001, FR-005)', () => {
  const { labels: _none, ...unlabelled } = pull(3);
  const t = buildTriage([pull(1), pull(2, { draft: true }), unlabelled], [], NOW);
  assert.deepEqual(t.tiers.map((x) => x.id), ['urgent', 'quick', 'important', 'info']);
  assert.equal(t.tiers.flatMap((x) => x.rows).length, 3);
  assert.equal(t.labelsMissing, true);
  assert.equal(buildTriage([pull(1)], [], NOW).labelsMissing, false);
});

// Spec 010: the quick approvals lane.
const fact = (number: number, extra: Partial<PullFacts> = {}): PullFacts => ({
  number, headCommit: HEAD, risk: 'low', files: 2, linesAdded: 3, linesRemoved: 1, rules: [{ id: 'R-LOCKFILE', files: 1 }], unmatched: 0,
  signals: { checks: 'passed', threads: 'none', changesRequested: false }, ...extra,
});
const quickly = (p: PullSummary, f: PullFacts, sessions: SessionSummary[] = [], kept: string[] = []) => {
  const found = buildTriage([p], sessions, NOW, { facts: new Map([['ws/a#1', f]]), kept: new Set(kept) }).tiers.flatMap((t) => t.rows.map((r) => ({ ...r, tier: t.id })))[0]!;
  return { tier: found.tier, rules: found.reasons.map((r) => r.rule), text: found.reasons.map((r) => r.text).join(' '), mustOpen: found.mustOpen, risk: found.risk };
};

test('T-QUICK comes after Urgent and Information only, and before Important', () => {
  assert.deepEqual([quickly(pull(1), fact(1)).tier, quickly(pull(1), fact(1)).rules], ['quick', ['T-QUICK']]);
  assert.equal(quickly(pull(1, quietSince(2)), fact(1)).tier, 'urgent', 'a late one stays Urgent');
  assert.equal(quickly(pull(1, { targetBranch: 'release/1' }), fact(1)).tier, 'urgent');
  assert.equal(quickly(pull(1, { draft: true }), fact(1)).tier, 'info');
  assert.equal(quickly(pull(1, { approvedByMe: true, decisionCommit: HEAD }), fact(1)).tier, 'info');
  assert.equal(quickly(pull(1, { approvedByMe: true, decisionCommit: HEAD }), fact(1), [], ['ws/a#1']).tier, 'quick', 'approved here and not cleared');
});

test('T-NOT-QUICK says what keeps a classified pull request out, also beside new commits', () => {
  const failed = fact(1, { signals: { checks: 'failed', threads: 'none', changesRequested: false } });
  assert.deepEqual([quickly(pull(1), failed).rules, quickly(pull(1), failed).text], [['T-NOT-QUICK'], 'A check failed.']);
  assert.deepEqual(quickly(pull(1), failed, [session(1, { latestHeadCommit: MOVED })]).rules, ['T-NEW', 'T-NOT-QUICK']);
  assert.deepEqual(quickly(pull(1), fact(1, { risk: 'critical' })).rules, ['T-RISK']);
});

test('facts about another commit are not used, and a session at this commit knows better than the list', () => {
  assert.deepEqual(quickly(pull(1), fact(1, { headCommit: MOVED })).rules, ['T-UNKNOWN']);
  assert.equal(quickly(pull(1), fact(1), [session(1, { highestRisk: 'elevated' })]).tier, 'important');
  assert.equal(quickly(pull(1), fact(1, { risk: 'critical' }), [session(1, { highestRisk: 'normal' })]).tier, 'quick', 'overridden by the reviewer');
  assert.equal(quickly(pull(1), fact(1, { risk: 'critical' }), [session(1, { highestRisk: 'low', latestHeadCommit: MOVED })]).risk, 'critical', 'an older session does not count');
});

test('a file no rule matched needs a session at this commit', () => {
  const f = fact(1, { risk: 'normal', unmatched: 1 });
  assert.equal(quickly(pull(1), f).mustOpen, true);
  assert.equal(quickly(pull(1), f, [session(1, { latestHeadCommit: MOVED })]).mustOpen, true);
  assert.equal(quickly(pull(1), f, [session(1)]).mustOpen, false);
});

test('an open row keeps its tier and place while its class, decision and commits stay current (spec 011)', () => {
  const pulls = [pull(1), pull(2), pull(3)];
  const before = buildTriage(pulls, [], NOW).tiers.find((t) => t.id === 'important')!.rows;
  const row = before[1]!;
  const held = { row, index: 1 };
  assert.equal(row.pull.number, 2);
  const decided = pulls.map((p) => (p.number === 2 ? { ...p, approvedByMe: true, decisionCommit: HEAD } : p));
  const sessions = [session(2, { highestRisk: 'critical' })];
  const after = buildTriage(decided, sessions, NOW, { held }).tiers.find((t) => t.id === 'important')!.rows;
  assert.deepEqual(after.map((r) => r.pull.number), [1, 2, 3]);
  assert.deepEqual([after[1]!.reasons, after[1]!.risk, after[1]!.pull.approvedByMe], [[{ rule: 'T-RISK', text: 'It changes a file classed Critical.' }], 'critical', true], 'classed since it was opened, so it no longer says it is not');
  const reasons = [{ rule: 'T-WAIT' as const, text: 'No activity for 3 working days.' }];
  assert.deepEqual(buildTriage(decided, sessions, NOW, { held: { row: { ...row, reasons }, index: 1 } }).tiers.find((t) => t.id === 'important')!.rows[1]!.reasons, reasons, 'other reasons are kept');
  const riskier = buildTriage(decided, [...sessions, session(3, { highestRisk: 'critical' })], NOW, { held }).tiers.find((t) => t.id === 'important')!.rows;
  assert.deepEqual(riskier.map((r) => r.pull.number), [3, 2, 1], 'the others sort around it');
  const alone = buildTriage([pull(2)], [], NOW, { held: { row, index: 5 } }).tiers.find((t) => t.id === 'important')!.rows;
  assert.deepEqual(alone.map((r) => r.pull.number), [2]);
  assert.equal(buildTriage(decided, sessions, NOW).tiers.find((t) => t.id === 'info')!.rows[0]!.pull.number, 2, 'closed, it goes where it belongs');
});

const factsOf = (extra: Partial<PullFacts> = {}): PullFacts => ({ number: 1, headCommit: HEAD, risk: 'low', files: 1, linesAdded: 2, linesRemoved: 0, rules: [{ id: 'R-LOCKFILE', files: 1 }], unmatched: 0, signals: { checks: 'passed', threads: 'none', changesRequested: false }, ...extra });
const rowWith = (pr: PullSummary, facts: PullFacts, sessions: SessionSummary[] = []) => buildTriage([pr], sessions, NOW, { facts: new Map([[pullKey('ws/a', 1), facts]]) }).tiers.flatMap((t) => t.rows)[0]!;

test('T-REPLY: a reply to the reviewer that then went quiet is Urgent, with what waits on something', () => {
  const answered = factsOf({ signals: { checks: 'passed', threads: 'open', changesRequested: false, repliedToMe: true } });
  const row = rowWith(pull(1, { updatedAt: new Date(2026, 9, 30).toISOString() }), answered);
  assert.deepEqual([row.tier, row.late, row.reasons.map((r) => r.rule)], ['urgent', false, ['T-REPLY']]);
  assert.equal(rowWith(pull(1), answered).tier, 'important', 'a reply an hour ago is not late');
});

test('T-SPEC: a criterion with no test shown keeps a pull request out of the quick lane, for the commit that was checked', () => {
  const opened = session(1, { highestRisk: 'low', untested: 2 });
  assert.equal(rowWith(pull(1), factsOf()).tier, 'quick');
  const row = rowWith(pull(1), factsOf(), [opened]);
  assert.deepEqual([row.tier, row.reasons[0]], ['important', { rule: 'T-SPEC', text: '2 acceptance criteria have no test shown.' }]);
  assert.ok(!rowWith(pull(1), factsOf(), [{ ...opened, latestHeadCommit: MOVED }]).reasons.some((r) => r.rule === 'T-SPEC'));
});

test('what changed since the last look is counted only when commits followed it', () => {
  const facts = factsOf({ since: { files: 2, lines: 3 } });
  assert.deepEqual(rowWith(pull(1), facts, [session(1, { latestHeadCommit: MOVED })]).since, { files: 2, lines: 3 });
  assert.equal(rowWith(pull(1), facts, [session(1)]).since, undefined);
});
