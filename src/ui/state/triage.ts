// Home's priority tiers (specs/009-priority-tiers) and the quick approvals lane (specs/010-quick-approvals). Urgency says when to look; the risk class says how hard.
// Pure rules over facts about the pull requests, each reported with the row it placed (constitution IV.1).
// The clock measures how long a pull request has had no activity, never how long a person took (VII.1).

import { sameCommit } from '../../core/commits.ts';
import { quickVerdict } from '../../core/quick-approval.ts';
import type { PullFacts, PullSummary, RiskClass, SessionSummary } from '../../contracts/http.ts';
import { quickReason, TRIAGE_OWN_APPROVAL } from '../labels.ts';
import { isStale, STALE_DAYS } from './pull-buckets.ts';
import { pullKey } from './review-queue.ts';

/** `quick` is a lane between two tiers, not a tier: candidates for reduced review. */
export type TierId = 'urgent' | 'quick' | 'important' | 'info';
export type TriageRule = 'T-RELEASE' | 'T-SECURITY' | 'T-STACKED' | 'T-WAIT' | 'T-NEW' | 'T-RISK' | 'T-UNKNOWN' | 'T-QUICK' | 'T-NOT-QUICK' | 'T-OTHERS' | typeof TRIAGE_OWN_APPROVAL.rule;
export type TriageReason = { rule: TriageRule; text: string };

export type TriageRow = {
  pull: PullSummary;
  tier: TierId;
  reasons: TriageReason[];
  /** Working days since the last activity. */
  quietDays: number;
  /** Urgent only because it has been quiet too long; listed after the ones blocking something. */
  late: boolean;
  newCommits: boolean;
  risk?: RiskClass;
  /** In the lane, and some file matched no rule and this commit was not opened yet: Approve stays off. */
  mustOpen?: boolean;
};

/** A row as it was when it was opened, and its slot in its tier. */
export type HeldRow = { row: TriageRow; index: number };

export type TriageExtras = {
  /** By `pullKey`; a pull request without an entry has not been read yet. */
  facts?: ReadonlyMap<string, PullFacts>;
  /** Keys the reviewer approved in the lane and has not cleared: they keep their place. */
  kept?: ReadonlySet<string>;
  /** The row that is open: it keeps the tier, reasons and place it had, while its class and flags stay current (spec 011, FR-002). */
  held?: HeldRow | null;
};

export type Triage = {
  tiers: { id: TierId; rows: TriageRow[] }[];
  /** True when the platform reported no labels for some pull request, so T-SECURITY could not run on it. */
  labelsMissing: boolean;
};

/** Working days without activity before a pull request becomes Urgent. */
export const WAIT_LIMIT_DAYS = 2;

const DAY = 24 * 60 * 60 * 1000;
const RELEASE_BRANCH = /^(releases?|hotfix(es)?)([/_.-]|$)/i;
const SECURITY_LABEL = /\b(security|compliance)\b/i;
/** Not classified sits above Elevated: unknown is never treated as low risk. */
const RISK_ORDER: Record<RiskClass | 'unknown', number> = { critical: 0, unknown: 1, elevated: 2, normal: 3, low: 4 };

/** Days between two times with Saturdays and Sundays (local time) left out; 0 when `from` is later or unreadable. */
export function workingDaysBetween(from: number, to: number): number {
  let total = 0;
  for (let start = from; start < to; ) {
    const day = new Date(start);
    const midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
    const end = Math.min(midnight, to);
    if (day.getDay() !== 0 && day.getDay() !== 6) total += end - start;
    start = end;
  }
  return total / DAY;
}

/** "under 1 day", "1 day", "3 days". */
export const quietText = (days: number): string => {
  const whole = Math.floor(days);
  return whole === 0 ? 'under 1 day' : whole === 1 ? '1 day' : `${whole} days`;
};

function placeRow(pr: PullSummary, session: SessionSummary | undefined, stackedOn: readonly PullSummary[], now: number, listed: PullFacts | undefined, kept: boolean): TriageRow {
  const head = pr.headCommit ?? '';
  const moved = (seen: string | undefined): boolean => head !== '' && seen !== undefined && seen !== '' && !sameCommit(head, seen);
  // The reviewer's decision is their latest look when its commit is known; an older snapshot does not undo it.
  const newCommits = moved(pr.decisionCommit ?? session?.latestHeadCommit);
  const quietDays = workingDaysBetween(Date.parse(pr.updatedAt), now);
  const facts = listed !== undefined && sameCommit(listed.headCommit, head) ? listed : undefined;
  const opened = session !== undefined && sameCommit(session.latestHeadCommit, head);
  // A session knows more than the list (the AI's view, overrides), as long as it is about this commit.
  const risk = (opened ? session.highestRisk : undefined) ?? facts?.risk ?? session?.highestRisk;
  const row = (tier: TierId, reasons: TriageReason[]): TriageRow => ({
    pull: pr,
    tier,
    reasons,
    quietDays,
    newCommits,
    late: tier === 'urgent' && reasons.every((r) => r.rule === 'T-WAIT'),
    ...(risk === undefined ? {} : { risk }),
  });

  const verdict = facts === undefined ? undefined : quickVerdict(facts, risk);
  const quick = (f: PullFacts): TriageRow => ({ ...row('quick', [{ rule: 'T-QUICK', text: quickReason(f) }]), mustOpen: f.unmatched > 0 && !opened });
  if (kept && facts !== undefined) return quick(facts);

  if (pr.mine === true) return row('info', [{ rule: 'T-OTHERS', text: 'You opened it, so someone else reviews it.' }]);
  if (pr.draft === true) return row('info', [{ rule: 'T-OTHERS', text: 'It is a draft.' }]);
  if (pr.approvedByMe === true && !newCommits) return row('info', [{ rule: TRIAGE_OWN_APPROVAL.rule, text: pr.decisionCommit === undefined ? TRIAGE_OWN_APPROVAL.commitUnknown : TRIAGE_OWN_APPROVAL.text }]);
  if (pr.changesRequestedByMe === true && !newCommits) {
    // A session says what was looked at, not which commit the decision was made on.
    return pr.decisionCommit !== undefined
      ? row('info', [{ rule: 'T-OTHERS', text: 'You requested changes and no commit has followed.' }])
      : row('important', [{ rule: 'T-UNKNOWN', text: 'You requested changes. The platform cannot tell whether commits followed.' }]);
  }

  const urgent: TriageReason[] = [];
  if (RELEASE_BRANCH.test(pr.targetBranch)) urgent.push({ rule: 'T-RELEASE', text: `It targets ${pr.targetBranch}.` });
  const label = pr.labels?.find((l) => SECURITY_LABEL.test(l));
  if (label !== undefined) urgent.push({ rule: 'T-SECURITY', text: `It is labelled ${label}.` });
  if (stackedOn.length > 0 && isStale(pr, now)) {
    urgent.push({ rule: 'T-STACKED', text: `${stackedOn.map((p) => `#${p.number}`).join(', ')} ${stackedOn.length === 1 ? 'builds' : 'build'} on it, and it has been quiet for more than ${STALE_DAYS} days.` });
  }
  if (quietDays >= WAIT_LIMIT_DAYS) urgent.push({ rule: 'T-WAIT', text: `No activity for ${Math.floor(quietDays)} working days.` });
  if (urgent.length > 0) return row('urgent', urgent);

  if (facts !== undefined && verdict?.eligible === true) return quick(facts);

  const important: TriageReason[] = [];
  if (newCommits) important.push({ rule: 'T-NEW', text: 'New commits arrived since you last looked.' });
  if (risk === 'critical' || risk === 'elevated') important.push(riskReason(risk));
  else if (verdict !== undefined) important.push({ rule: 'T-NOT-QUICK', text: verdict.blocks.join(' ') });
  if (important.length === 0) important.push(risk === undefined ? { rule: 'T-UNKNOWN', text: UNCLASSIFIED } : riskReason(risk));
  return row('important', important);
}

const UNCLASSIFIED = 'Its files are not classified yet.';
const riskReason = (risk: RiskClass): TriageReason =>
  risk === 'critical' || risk === 'elevated' ? { rule: 'T-RISK', text: `It changes a file classed ${risk === 'critical' ? 'Critical' : 'Elevated'}.` } : { rule: 'T-UNKNOWN', text: 'No other rule matched.' };

const compare = (a: TriageRow, b: TriageRow): number => {
  if (a.late !== b.late) return a.late ? 1 : -1;
  const risk = RISK_ORDER[a.risk ?? 'unknown'] - RISK_ORDER[b.risk ?? 'unknown'];
  const quiet = b.quietDays - a.quietDays;
  return (a.late ? quiet || risk : risk || quiet) || a.pull.repository.localeCompare(b.pull.repository) || a.pull.number - b.pull.number;
};

/** `pulls` is every loaded open pull request: a filter is applied afterwards, so a stacked change is still seen. */
export function buildTriage(pulls: readonly PullSummary[], sessions: readonly SessionSummary[], now: number, extras: TriageExtras = {}): Triage {
  const bySession = new Map(sessions.map((s) => [pullKey(s.repository, s.prNumber), s]));
  const byTarget = new Map<string, PullSummary[]>();
  const branchKey = (repository: string, branch: string): string => JSON.stringify([repository.toLowerCase(), branch]);
  for (const p of pulls) {
    const key = branchKey(p.repository, p.targetBranch);
    byTarget.set(key, [...(byTarget.get(key) ?? []), p]);
  }
  const { held } = extras;
  const heldKey = held == null ? null : pullKey(held.row.pull.repository, held.row.pull.number);
  let open: TriageRow | undefined;
  const rows = pulls.flatMap((pr) => {
    const stackedOn = pr.fromFork === true ? [] : (byTarget.get(branchKey(pr.repository, pr.sourceBranch)) ?? []).filter((p) => p.number !== pr.number);
    const key = pullKey(pr.repository, pr.number);
    const placed = placeRow(pr, bySession.get(key), stackedOn, now, extras.facts?.get(key), extras.kept?.has(key) === true);
    if (held == null || heldKey !== key) return [placed];
    const { risk: _risk, ...rest } = held.row;
    // Opening it classifies it, so that one reason stops being true while the row is open.
    const { risk } = placed;
    const reasons = risk === undefined ? rest.reasons : rest.reasons.map((r) => (r.text === UNCLASSIFIED ? riskReason(risk) : r));
    open = { ...rest, reasons, pull: pr, newCommits: placed.newCommits, ...(placed.risk === undefined ? {} : { risk: placed.risk }) };
    return [];
  });
  /** Puts the open row back in its slot, on its own side of the "quiet" heading, however the others were sorted. */
  const withOpen = (id: TierId, sorted: TriageRow[]): TriageRow[] => {
    if (open === undefined || held == null || open.tier !== id) return sorted;
    const onTime = sorted.filter((r) => !r.late).length;
    const at = open.late ? Math.max(held.index, onTime) : Math.min(held.index, onTime);
    return [...sorted.slice(0, at), open, ...sorted.slice(at)];
  };
  return {
    tiers: (['urgent', 'quick', 'important', 'info'] as const).map((id) => ({ id, rows: withOpen(id, rows.filter((r) => r.tier === id).sort(compare)) })),
    labelsMissing: pulls.some((p) => p.labels === undefined),
  };
}
