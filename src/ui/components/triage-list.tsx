// Home's priority tiers (specs/009-priority-tiers): Urgent and Important show their first rows with the rest one
// click away; Information only starts closed. Every row states the rules that placed it.

import { useEffect, useRef } from 'preact/hooks';
import { CircleCheck, ExternalLink, GitCommitHorizontal } from 'lucide-preact';
import type { PullSummary } from '../../contracts/http.ts';
import { ACTION_LABELS, ICON_LABELS, PR_FLAG_LABELS, QUICK_LABELS, REVIEW_LABELS, TRIAGE_LABELS } from '../labels.ts';
import { pullKey } from '../state/review-queue.ts';
import { quietText, type TierId, type Triage, type TriageRow } from '../state/triage.ts';
import { ActionNotice, type ActionFailure } from './action-notice.tsx';
import { RiskBadge } from './risk-badge.tsx';

/** Rows shown before "Show more". */
const FIRST_ROWS: Record<TierId, number> = { urgent: 10, quick: 5, important: 5, info: 0 };

/** The quick approvals lane's own state (specs/010-quick-approvals). Keys are `pullKey`. */
export type QuickLane = {
  platformName: string;
  reading: boolean;
  /** Repositories whose facts could not be read. */
  failed: readonly string[];
  /** Rows with a request in flight. */
  busy: ReadonlySet<string>;
  failures: ReadonlyMap<string, ActionFailure>;
  /** Rows approved here and not cleared. */
  kept: ReadonlySet<string>;
  onApprove: (pr: PullSummary) => void;
  onWithdraw: (pr: PullSummary) => void;
  onClear: () => void;
};

/** Approve, or the reviewer's own approval once posted. Focus moves to that text, never to another control (FR-006). */
function QuickDecision(props: { row: TriageRow; lane: QuickLane }) {
  const { row, lane } = props;
  const pr = row.pull;
  const key = pullKey(pr.repository, pr.number);
  const done = lane.kept.has(key);
  const said = useRef<HTMLSpanElement>(null);
  const was = useRef(done);
  useEffect(() => {
    if (done && !was.current) said.current?.focus();
    was.current = done;
  }, [done]);
  if (done) {
    return (
      <span ref={said} tabIndex={-1} class="badge" data-kind="approved" data-testid="pr-approved">
        <CircleCheck size={14} aria-hidden="true" focusable="false" />
        {PR_FLAG_LABELS.approved}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid="quick-approve"
      aria-label={QUICK_LABELS.approveOn(pr.number, pr.title, lane.platformName)}
      disabled={row.mustOpen === true || lane.busy.has(key)}
      onClick={() => lane.onApprove(pr)}
    >
      {REVIEW_LABELS.approve}
    </button>
  );
}

type RowProps = { starting: string | null; platformLabel: string; onStart: (pr: PullSummary) => void };

function Row(props: RowProps & { row: TriageRow; lane: QuickLane }) {
  const { row, starting, lane } = props;
  const quick = row.tier === 'quick';
  const pr = row.pull;
  const key = `${pr.repository}-${pr.number}`;
  const resume = pr.sessionId !== undefined;
  const action = resume ? ACTION_LABELS.resumeReview : ACTION_LABELS.startReview;
  return (
    <li class="triage-row" data-testid={`pr-item-${key}`} data-tier={row.tier} aria-busy={starting === key ? 'true' : undefined}>
      <span>
        {row.risk !== undefined ? (
          <RiskBadge riskClass={row.risk} />
        ) : (
          <span class="muted triage-unclassified" title={ICON_LABELS.notClassified}>
            {TRIAGE_LABELS.notClassified}
          </span>
        )}
      </span>
      <div class="triage-main">
        <div class="triage-title">
          <span class="muted">{`${pr.repository} #${pr.number} `}</span>
          <strong>{pr.title}</strong>
        </div>
        <div class="triage-why" data-testid="triage-why">
          {row.reasons.map((r) => (
            <span key={r.rule} title={r.rule} data-rule={r.rule}>{`${r.text} `}</span>
          ))}
          {row.mustOpen === true && <strong data-testid="quick-must-open">{QUICK_LABELS.mustOpen}</strong>}
        </div>
        <div class="muted triage-meta">{`${pr.author} · ${pr.sourceBranch} → ${pr.targetBranch}`}</div>
        {quick && <ActionNotice failure={lane.failures.get(pullKey(pr.repository, pr.number)) ?? null} testId="quick-error" />}
      </div>
      <span class="triage-flags">
        {row.newCommits && (
          <span class="badge" data-kind="new-commits">
            <GitCommitHorizontal size={14} aria-hidden="true" focusable="false" />
            {PR_FLAG_LABELS.newCommits}
          </span>
        )}
        {pr.approvedByMe === true && !quick && (
          <span class="badge" data-kind="approved" data-testid="pr-approved">
            <CircleCheck size={14} aria-hidden="true" focusable="false" />
            {PR_FLAG_LABELS.approved}
          </span>
        )}
      </span>
      <time class="muted triage-quiet" dateTime={pr.updatedAt} title={`${TRIAGE_LABELS.quietTitle}. Last activity ${new Date(pr.updatedAt).toLocaleString()}`}>
        {`Quiet ${quietText(row.quietDays)}`}
      </time>
      <span class="triage-actions">
        {quick && lane.kept.has(pullKey(pr.repository, pr.number)) && (
          <button type="button" data-testid="quick-withdraw" aria-label={QUICK_LABELS.withdrawOn(pr.number, lane.platformName)} disabled={lane.busy.has(pullKey(pr.repository, pr.number))} onClick={() => lane.onWithdraw(pr)}>
            {REVIEW_LABELS.withdraw}
          </button>
        )}
        {pr.webUrl !== undefined && (
          <a class="icon-button" href={pr.webUrl} target="_blank" rel="noopener noreferrer" aria-label={`${props.platformLabel}, #${pr.number}`} title={props.platformLabel} data-testid="pr-open-on-platform">
            <ExternalLink size={16} aria-hidden="true" focusable="false" />
          </a>
        )}
        <button type="button" data-testid={resume ? 'resume-review' : 'start-review'} aria-label={`${action}, #${pr.number} ${pr.title}`} disabled={starting !== null} onClick={() => props.onStart(pr)}>
          {action}
        </button>
        {quick && <QuickDecision row={row} lane={lane} />}
      </span>
    </li>
  );
}

export function TriageList(
  props: RowProps & {
    triage: Triage;
    lane: QuickLane;
    /** Keeps the rows a filter matches; every match is shown. */
    filter: ((pr: PullSummary) => boolean) | null;
    expanded: readonly string[];
    onExpandedChange: (next: string[]) => void;
  },
) {
  const { filter, expanded, lane } = props;
  const tiers = props.triage.tiers.map((t) => ({ id: t.id, rows: filter === null ? t.rows : t.rows.filter((r) => filter(r.pull)) }));
  /** A row approved here still shows, but it is no longer work. */
  const left = (rows: readonly TriageRow[]): number => rows.filter((r) => !(r.tier === 'quick' && lane.kept.has(pullKey(r.pull.repository, r.pull.number)))).length;
  return (
    <div class="stack" data-testid="triage">
      <p class="queue-summary" data-testid="triage-summary">
        {tiers.map((t, i) => (
          <span key={t.id} data-testid={`triage-count-${t.id}`}>
            {i > 0 && <span class="muted" aria-hidden="true">{' · '}</span>}
            <strong>{left(t.rows)}</strong>
            {` ${TRIAGE_LABELS.summary[t.id]}`}
          </span>
        ))}
      </p>
      {props.triage.labelsMissing && (
        <p class="muted" data-testid="triage-labels-missing">{TRIAGE_LABELS.labelsMissing}</p>
      )}
      {tiers.map((t) => {
        const open = expanded.includes(t.id);
        const shown = open || filter !== null ? t.rows : t.rows.slice(0, FIRST_ROWS[t.id]);
        const more = t.rows.length - FIRST_ROWS[t.id];
        const lateFrom = shown.findIndex((r) => r.late);
        const rows = (list: readonly TriageRow[]) => (
          <ul class="list" data-testid="pr-list">
            {list.map((row) => (
              <Row key={`${row.pull.repository}-${row.pull.number}`} row={row} lane={lane} starting={props.starting} platformLabel={props.platformLabel} onStart={props.onStart} />
            ))}
          </ul>
        );
        return (
          <section key={t.id} class="triage-tier" data-tier={t.id} data-testid={`triage-tier-${t.id}`} aria-labelledby={`triage-${t.id}`}>
            <h3 id={`triage-${t.id}`}>
              {TRIAGE_LABELS.tier[t.id]} <span class="muted">{`(${left(t.rows)})`}</span>
            </h3>
            {t.id === 'quick' && t.rows.length > 0 && <p class="muted">{QUICK_LABELS.note(lane.platformName)}</p>}
            {t.id === 'quick' && lane.reading && <p class="muted" role="status" data-testid="quick-reading">{QUICK_LABELS.reading}</p>}
            {t.id === 'quick' && lane.failed.length > 0 && <p class="muted" data-testid="quick-failed">{QUICK_LABELS.failed(lane.failed)}</p>}
            {t.rows.length === 0 && !(t.id === 'quick' && lane.reading) && <p class="muted">{TRIAGE_LABELS.empty[t.id]}</p>}
            {lateFrom === -1 ? (
              shown.length > 0 && rows(shown)
            ) : (
              <>
                {lateFrom > 0 && rows(shown.slice(0, lateFrom))}
                <h4 data-testid="triage-late">{TRIAGE_LABELS.late}</h4>
                {rows(shown.slice(lateFrom))}
              </>
            )}
            {t.id === 'quick' && lane.kept.size > 0 && (
              <button type="button" data-testid="quick-clear" onClick={lane.onClear}>
                {QUICK_LABELS.clear}
              </button>
            )}
            {more > 0 && filter === null && (
              <button
                type="button"
                data-testid={`triage-more-${t.id}`}
                aria-expanded={open}
                onClick={() => props.onExpandedChange(open ? expanded.filter((x) => x !== t.id) : [...expanded, t.id])}
              >
                {open ? (FIRST_ROWS[t.id] === 0 ? 'Hide' : `Show the first ${FIRST_ROWS[t.id]} only`) : FIRST_ROWS[t.id] === 0 ? `Show ${more}` : `Show ${more} more`}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
