// Home's priority tiers (specs/009-priority-tiers) and the quick approvals lane (specs/010-quick-approvals). Urgency says when to look; the risk class says how hard.
// Pure rules over facts about the pull requests, each reported with the row it placed (constitution IV.1).
// The waiting clock is about the pull request: working days since its author last handed it over. It names no one,
// orders only the reviewer's own list, and is worked out on each read and never kept (VII.1).

import { sameCommit } from '../../core/commits.ts';
import { quickVerdict } from '../../core/quick-approval.ts';
import { SENSITIVE_RULES } from '../../core/risk/builtin-rules.ts';
import type { PullFacts, PullSummary, QueueMark, RiskClass, SessionSummary, ToRead } from '../../contracts/http.ts';
import { quickReason, TRIAGE_LABELS, TRIAGE_OWN_APPROVAL } from '../labels.ts';
import { isStale, STALE_DAYS } from './pull-buckets.ts';
import { pullKey } from './review-queue.ts';

/** `quick` is a lane between two tiers, not a tier: candidates for reduced review. */
export type TierId = 'urgent' | 'quick' | 'important' | 'info';
export type TriageRule = 'T-RELEASE' | 'T-SECURITY' | 'T-STACKED' | 'T-REPLY' | 'T-WAIT' | 'T-NEW' | 'T-RISK' | 'T-SPEC' | 'T-UNKNOWN' | 'T-QUICK' | 'T-NOT-QUICK' | 'T-OTHERS' | 'T-SNOOZED' | 'T-MANUAL' | typeof TRIAGE_OWN_APPROVAL.rule;
export type TriageReason = { rule: TriageRule; text: string };

export type TriageRow = {
  pull: PullSummary;
  tier: TierId;
  reasons: TriageReason[];
  /** Working days it has waited for a review, or since the last activity when `waitKnown` is false. */
  waitDays: number;
  waitKnown: boolean;
  /** Urgent only because it has waited too long; listed after the ones blocking something. */
  late: boolean;
  newCommits: boolean;
  risk?: RiskClass;
  /** It meets the quick approval rules, in the lane or late in Urgent, so the row itself can offer Approve. */
  quick?: boolean;
  /** `quick`, but some file matched no rule and this commit was not opened yet: it has to be opened first. */
  mustOpen?: boolean;
  /** What is classed Critical and Elevated. Absent when it is not classified. */
  toRead?: ToRead;
  /** What changed since the reviewer last looked, when commits followed. */
  since?: { files: number; lines: number };
  /** All its files and changed lines, when the list could read them. */
  size?: { files: number; lines: number };
  /** Some file matched no rule. */
  unmatched?: boolean;
  /** Open pull requests that target its branch. */
  builtOn: number[];
  asked: Asked;
  /** Set when the reviewer put it here (specs/012-queue-actions), with the tier the rules would give it. */
  put?: { how: 'snoozed' | 'down' | 'up'; from: TierId };
  /** Whom the reviewer asked to take it or to split it. It stays theirs until that person starts. */
  handed?: NonNullable<QueueMark['asked']>;
};

/** Whom a pull request is with: the reviewer, a team, someone else, nobody, or not known. */
export type Asked = { who: 'you' | 'team' | 'other' | 'nobody' | 'unknown'; names: string[]; reviewing?: true };
export type WhoFilter = 'all' | 'you' | 'team' | 'other';

/** A row as it was when it was opened, and its slot in its tier. */
export type HeldRow = { row: TriageRow; index: number };

export type TriageExtras = {
  /** By `pullKey`; a pull request without an entry has not been read yet. */
  facts?: ReadonlyMap<string, PullFacts>;
  /** Keys the reviewer approved here and has not cleared: they keep their place. */
  kept?: ReadonlySet<string>;
  /** The row that is open: it keeps the tier, reasons and place it had, while its class and flags stay current (spec 011, FR-002). */
  held?: HeldRow | null;
  /** By `pullKey`: where the reviewer put them. */
  marks?: ReadonlyMap<string, QueueMark>;
};

export type Triage = {
  tiers: { id: TierId; rows: TriageRow[] }[];
  /** True when the platform reported no labels for some pull request, so T-SECURITY could not run on it. */
  labelsMissing: boolean;
};

/** Working days waiting before a pull request becomes Urgent. */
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

/** Someone who has started comes first: the list says so to spare a second review. */
function askedOf(pr: PullSummary, facts: PullFacts | undefined): Asked {
  const asked = pr.requestedFrom;
  const started = facts?.signals?.reviewing ?? [];
  const others = asked === undefined ? started : started.filter((s) => asked.others.some((o) => o.toLowerCase() === s.toLowerCase()));
  if (others.length > 0) return { who: 'other', names: others, reviewing: true };
  if (asked === undefined) return { who: 'unknown', names: [] };
  if (asked.me) return { who: 'you', names: [] };
  if (asked.teams.length > 0) return { who: 'team', names: asked.teams };
  return asked.others.length > 0 ? { who: 'other', names: asked.others } : { who: 'nobody', names: [] };
}

function placeRow(pr: PullSummary, session: SessionSummary | undefined, stackedOn: readonly PullSummary[], now: number, listed: PullFacts | undefined, kept: boolean): TriageRow {
  if (kept) {
    // Placed as if not decided, so approving a row never moves the ones under it.
    const { approvedByMe: _a, changesRequestedByMe: _c, decisionCommit: _d, ...undecided } = pr;
    return { ...placeRow(undecided, session, stackedOn, now, listed, false), pull: pr };
  }
  const head = pr.headCommit ?? '';
  const moved = (seen: string | undefined): boolean => head !== '' && seen !== undefined && seen !== '' && !sameCommit(head, seen);
  // The reviewer's decision is their latest look when its commit is known; an older snapshot does not undo it.
  const newCommits = moved(pr.decisionCommit ?? session?.latestHeadCommit);
  const facts = listed !== undefined && sameCommit(listed.headCommit, head) ? listed : undefined;
  // The last activity is never earlier than the hand over, so without the clock nothing is called late too soon.
  const since = facts?.signals?.waitingSince;
  const waitDays = workingDaysBetween(Date.parse(since ?? pr.updatedAt), now);
  const asked = askedOf(pr, facts);
  const opened = session !== undefined && sameCommit(session.latestHeadCommit, head);
  // A session knows more than the list (the AI's view, overrides), as long as it is about this commit.
  const risk = (opened ? session.highestRisk : undefined) ?? facts?.risk ?? session?.highestRisk;
  const toRead = (opened ? session.toRead : undefined) ?? facts?.toRead;
  const row = (tier: TierId, reasons: TriageReason[]): TriageRow => ({
    pull: pr,
    tier,
    reasons,
    waitDays,
    waitKnown: since !== undefined,
    newCommits,
    late: tier === 'urgent' && !reasons.some((r) => BLOCKERS.has(r.rule)),
    builtOn: stackedOn.map((p) => p.number),
    asked,
    ...(toRead === undefined ? {} : { toRead }),
    ...(newCommits && facts?.since !== undefined ? { since: facts.since } : {}),
    ...(facts === undefined || facts.files === 0 ? {} : { size: { files: facts.files, lines: facts.linesAdded + facts.linesRemoved } }),
    ...(facts !== undefined && facts.unmatched > 0 ? { unmatched: true } : {}),
    ...(risk === undefined ? {} : { risk }),
  });

  const verdict = facts === undefined ? undefined : quickVerdict(facts, risk);
  const quick = facts !== undefined && verdict?.eligible === true ? { reason: { rule: 'T-QUICK' as const, text: quickReason(facts) }, flags: { quick: true, mustOpen: facts.unmatched > 0 && !opened } } : null;

  if (pr.mine === true) return row('info', [{ rule: 'T-OTHERS', text: 'You opened it, so someone else reviews it.' }]);
  if (pr.draft === true) return row('info', [{ rule: 'T-OTHERS', text: 'It is a draft.' }]);
  if (pr.approvedByMe === true && !newCommits) return row('info', [{ rule: TRIAGE_OWN_APPROVAL.rule, text: pr.decisionCommit === undefined ? TRIAGE_OWN_APPROVAL.commitUnknown : TRIAGE_OWN_APPROVAL.text }]);
  if (pr.changesRequestedByMe === true && !newCommits) {
    // A session says what was looked at, not which commit the decision was made on.
    return pr.decisionCommit !== undefined
      ? row('info', [{ rule: 'T-OTHERS', text: 'You requested changes and no commit has followed.' }])
      : row('important', [{ rule: 'T-UNKNOWN', text: 'You requested changes. The platform cannot tell whether commits followed.' }]);
  }

  const missing = opened ? (session.untested ?? 0) : 0;
  const untested: TriageReason | undefined = missing === 0 ? undefined : { rule: 'T-SPEC', text: `${missing === 1 ? 'An acceptance criterion has' : `${missing} acceptance criteria have`} no test shown.` };
  const urgent: TriageReason[] = [];
  if (RELEASE_BRANCH.test(pr.targetBranch)) urgent.push({ rule: 'T-RELEASE', text: `It targets ${pr.targetBranch}.` });
  const label = pr.labels?.find((l) => SECURITY_LABEL.test(l));
  if (label !== undefined) urgent.push({ rule: 'T-SECURITY', text: `It is labelled ${label}.` });
  const stale = isStale(pr, now);
  if (facts?.signals?.repliedToMe === true && stale) urgent.push({ rule: 'T-REPLY', text: `Your thread has a reply, and it has been quiet for more than ${STALE_DAYS} days.` });
  if (stackedOn.length > 0 && stale) {
    urgent.push({ rule: 'T-STACKED', text: `${stackedOn.map((p) => `#${p.number}`).join(', ')} ${stackedOn.length === 1 ? 'builds' : 'build'} on it, and it has been quiet for more than ${STALE_DAYS} days.` });
  } else if (urgent.every((r) => r.rule !== 'T-REPLY') && asked.who !== 'other' && waitDays >= WAIT_LIMIT_DAYS) {
    // It pauses while someone else has the review.
    urgent.push({ rule: 'T-WAIT', text: since === undefined ? `No activity for ${Math.floor(waitDays)} working days.` : `Waited ${Math.floor(waitDays)} working days for a review.` });
  }
  if (urgent.length > 0) {
    // What makes it urgent comes first, then what the reviewer would want to know before opening it.
    if (newCommits) urgent.push({ rule: 'T-NEW', text: 'New commits arrived since you last looked.' });
    const late = urgent.every((r) => !BLOCKERS.has(r.rule));
    if (untested !== undefined) urgent.push(untested);
    if (late && (risk === 'critical' || risk === 'elevated')) urgent.push(riskReason(risk, facts));
    return late && quick !== null ? { ...row('urgent', [...urgent, quick.reason]), ...quick.flags } : row('urgent', urgent);
  }

  if (quick !== null && untested === undefined) return { ...row('quick', [quick.reason]), ...quick.flags };

  const important: TriageReason[] = [];
  if (newCommits) important.push({ rule: 'T-NEW', text: 'New commits arrived since you last looked.' });
  if (risk === 'critical' || risk === 'elevated') important.push(riskReason(risk, facts));
  else if (verdict?.eligible === false) important.push({ rule: 'T-NOT-QUICK', text: verdict.blocks.join(' ') });
  if (untested !== undefined) important.push(untested);
  if (important.length === 0) important.push(risk === undefined ? { rule: 'T-UNKNOWN', text: UNCLASSIFIED } : riskReason(risk));
  return row('important', important);
}

/** The reviewer's own placing on top of the rules'. New commits end it, and so does the reviewer's decision. */
function applyMark(row: TriageRow, mark: QueueMark | undefined, now: number): TriageRow {
  if (mark === undefined || row.pull.approvedByMe === true) return row;
  const started = row.asked.reviewing === true && mark.asked !== undefined && row.asked.names.some((n) => n.toLowerCase() === mark.asked!.who.toLowerCase());
  const base: TriageRow = mark.asked === undefined || started ? row : { ...row, handed: mark.asked };
  const { place, until } = mark;
  if (place === undefined || !sameCommit(mark.headCommit, row.pull.headCommit ?? '')) return base;
  const { quick: _q, mustOpen: _m, ...rest } = base;
  const from = row.tier;
  if (place === 'snoozed') {
    if (from === 'info' || (until !== undefined && Date.parse(until) <= now)) return base;
    const text = until === undefined ? 'Until the next commit.' : `Until ${untilText(until, now)}, or new commits.`;
    return { ...rest, tier: 'info', late: false, put: { how: 'snoozed', from }, reasons: [{ rule: 'T-SNOOZED', text }] };
  }
  if (from === place || (from === 'info' && place === 'info')) return base;
  const text = from === 'info' ? 'You moved this up.' : from === 'quick' && place === 'important' ? 'You asked for a closer look.' : `You moved this down from ${TRIAGE_LABELS.tier[from]}.`;
  return { ...rest, tier: place, late: false, put: { how: from === 'info' ? 'up' : 'down', from }, reasons: [{ rule: 'T-MANUAL', text }, ...row.reasons] };
}

/** "13:00", "tomorrow, 9:00" or "Fri 2 Jan, 9:00", by the reviewer's own clock. */
export function untilText(iso: string, now: number): string {
  const at = new Date(iso);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  const day = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(at) - day(new Date(now))) / DAY);
  return days <= 0 ? time : days === 1 ? `tomorrow, ${time}` : `${at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;
}

/** When a snooze can end. "Without `until`": only new commits end it. */
export function snoozeChoices(now: number): { label: string; until?: string }[] {
  const at = (day: number, hour: number): string => {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, hour).toISOString();
  };
  const hour = new Date(now).getHours();
  return [
    ...(hour < 12 ? [{ label: 'this afternoon, 13:00', until: at(0, 13) }] : hour < 16 ? [{ label: 'later today, 17:00', until: at(0, 17) }] : []),
    { label: 'tomorrow, 9:00', until: at(1, 9) },
    { label: 'the next commit' },
  ];
}

/** Rules that say something is held up. A row that has only waited is listed after these. */
const BLOCKERS: ReadonlySet<TriageRule> = new Set(['T-RELEASE', 'T-SECURITY', 'T-STACKED', 'T-REPLY'] as const);
const UNCLASSIFIED = 'Its files are not classified yet.';
/** Names what it touches when a built-in rule says so, else the class alone. */
function riskReason(risk: RiskClass, facts?: PullFacts): TriageReason {
  if (risk !== 'critical' && risk !== 'elevated') return { rule: 'T-UNKNOWN', text: 'No other rule matched.' };
  const touched = SENSITIVE_RULES.filter((r) => facts?.rules.some((f) => f.id === r.id)).map((r) => r.label.toLowerCase());
  if (touched.length === 0) return { rule: 'T-RISK', text: `It changes a file classed ${risk === 'critical' ? 'Critical' : 'Elevated'}.` };
  return { rule: 'T-RISK', text: `Touches ${touched.length === 1 ? touched[0]! : `${touched.slice(0, -1).join(', ')} and ${touched.at(-1)!}`}.` };
}

const compare = (a: TriageRow, b: TriageRow): number => {
  if (a.late !== b.late) return a.late ? 1 : -1;
  const risk = RISK_ORDER[a.risk ?? 'unknown'] - RISK_ORDER[b.risk ?? 'unknown'];
  const waited = b.waitDays - a.waitDays;
  return (a.late ? waited || risk : risk || waited) || a.pull.repository.localeCompare(b.pull.repository) || a.pull.number - b.pull.number;
};

/** "20 min", "3 hours", "4 days": weekends left out. */
export const waitText = (days: number): string => {
  if (days >= 1) return quietText(days);
  const minutes = Math.floor(days * 24 * 60);
  const hours = Math.floor(minutes / 60);
  return hours >= 1 ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : `${minutes} min`;
};

/** The pull request that holds up the most others, for the line above the repositories. */
export function holdUp(rows: readonly TriageRow[]): TriageRow | undefined {
  return rows.filter((r) => r.tier !== 'info' && r.builtOn.length > 0).sort((a, b) => b.builtOn.length - a.builtOn.length || b.waitDays - a.waitDays)[0];
}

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
    const byRule = placeRow(pr, bySession.get(key), stackedOn, now, extras.facts?.get(key), extras.kept?.has(key) === true);
    const placed = applyMark(byRule, extras.marks?.get(key), now);
    if (held == null || heldKey !== key) return [placed];
    const { risk: _risk, toRead: _toRead, since: _since, handed: _handed, ...rest } = held.row;
    // Opening it classifies it, so that one reason stops being true while the row is open.
    const { risk } = placed;
    const reasons = risk === undefined ? rest.reasons : rest.reasons.map((r) => (r.text === UNCLASSIFIED ? riskReason(risk) : r));
    open = { ...rest, reasons, pull: pr, newCommits: placed.newCommits, asked: placed.asked, ...(placed.handed === undefined ? {} : { handed: placed.handed }), ...(placed.toRead === undefined ? {} : { toRead: placed.toRead }), ...(placed.since === undefined ? {} : { since: placed.since }), ...(placed.risk === undefined ? {} : { risk: placed.risk }), ...(placed.quick === undefined ? {} : { quick: placed.quick }), mustOpen: placed.mustOpen === true };
    return [];
  });
  /** Puts the open row back in its slot, on its own side of the "waited" heading, however the others were sorted. */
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
