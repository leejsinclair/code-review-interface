// Home's priority tiers (specs/009-priority-tiers). Urgency says when to look; the risk class says how hard.
// Pure rules over facts about the pull requests, each reported with the row it placed (constitution IV.1).
// The clock measures how long a pull request has had no activity, never how long a person took (VII.1).

import type { PullSummary, RiskClass, SessionSummary } from '../../contracts/http.ts';
import { TRIAGE_OWN_APPROVAL } from '../labels.ts';
import { isStale, STALE_DAYS } from './pull-buckets.ts';
import { pullKey, sameCommit } from './review-queue.ts';

export type TierId = 'urgent' | 'important' | 'info';
export type TriageRule = 'T-RELEASE' | 'T-SECURITY' | 'T-STACKED' | 'T-WAIT' | 'T-NEW' | 'T-RISK' | 'T-UNKNOWN' | 'T-OTHERS' | typeof TRIAGE_OWN_APPROVAL.rule;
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

function placeRow(pr: PullSummary, session: SessionSummary | undefined, stackedOn: readonly PullSummary[], now: number): TriageRow {
  const head = pr.headCommit ?? '';
  const moved = (seen: string | undefined): boolean => head !== '' && seen !== undefined && seen !== '' && !sameCommit(head, seen);
  const newCommits = moved(pr.decisionCommit) || moved(session?.latestHeadCommit);
  const quietDays = workingDaysBetween(Date.parse(pr.updatedAt), now);
  const risk = session?.highestRisk;
  const row = (tier: TierId, reasons: TriageReason[]): TriageRow => ({
    pull: pr,
    tier,
    reasons,
    quietDays,
    newCommits,
    late: tier === 'urgent' && reasons.every((r) => r.rule === 'T-WAIT'),
    ...(risk === undefined ? {} : { risk }),
  });

  if (pr.mine === true) return row('info', [{ rule: 'T-OTHERS', text: 'You opened it, so someone else reviews it.' }]);
  if (pr.draft === true) return row('info', [{ rule: 'T-OTHERS', text: 'It is a draft.' }]);
  if (pr.approvedByMe === true && !newCommits) return row('info', [TRIAGE_OWN_APPROVAL]);
  if (pr.changesRequestedByMe === true && !newCommits) {
    return pr.decisionCommit !== undefined || session !== undefined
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

  const important: TriageReason[] = [];
  if (newCommits) important.push({ rule: 'T-NEW', text: 'New commits arrived since you last looked.' });
  if (risk === 'critical' || risk === 'elevated') important.push({ rule: 'T-RISK', text: `It changes a file classed ${risk === 'critical' ? 'Critical' : 'Elevated'}.` });
  if (important.length === 0) important.push({ rule: 'T-UNKNOWN', text: risk === undefined ? 'Its files are not classified yet.' : 'No other rule matched.' });
  return row('important', important);
}

const compare = (a: TriageRow, b: TriageRow): number => {
  if (a.late !== b.late) return a.late ? 1 : -1;
  const risk = RISK_ORDER[a.risk ?? 'unknown'] - RISK_ORDER[b.risk ?? 'unknown'];
  const quiet = b.quietDays - a.quietDays;
  return (a.late ? quiet || risk : risk || quiet) || a.pull.repository.localeCompare(b.pull.repository) || a.pull.number - b.pull.number;
};

/** `pulls` is every loaded open pull request: a filter is applied afterwards, so a stacked change is still seen. */
export function buildTriage(pulls: readonly PullSummary[], sessions: readonly SessionSummary[], now: number): Triage {
  const bySession = new Map(sessions.map((s) => [pullKey(s.repository, s.prNumber), s]));
  const byTarget = new Map<string, PullSummary[]>();
  const branchKey = (repository: string, branch: string): string => JSON.stringify([repository.toLowerCase(), branch]);
  for (const p of pulls) {
    const key = branchKey(p.repository, p.targetBranch);
    byTarget.set(key, [...(byTarget.get(key) ?? []), p]);
  }
  const rows = pulls.map((pr) => {
    const stackedOn = pr.fromFork === true ? [] : (byTarget.get(branchKey(pr.repository, pr.sourceBranch)) ?? []).filter((p) => p.number !== pr.number);
    return placeRow(pr, bySession.get(pullKey(pr.repository, pr.number)), stackedOn, now);
  });
  return {
    tiers: (['urgent', 'important', 'info'] as const).map((id) => ({ id, rows: rows.filter((r) => r.tier === id).sort(compare) })),
    labelsMissing: pulls.some((p) => p.labels === undefined),
  };
}
