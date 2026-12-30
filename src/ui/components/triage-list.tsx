// Home's priority tiers (specs/009-priority-tiers), laid out as in the tested mockup: a header with the columns, one
// line per pull request, and one main button on each. Urgent and Important show their first rows with the rest one
// click away; Information only is a quiet line that starts closed. Every row states the rules that placed it.

import type { ComponentChild } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { ArrowRightLeft, ChevronDown, ChevronUp, Clock, ExternalLink } from 'lucide-preact';
import type { PullSummary, ToRead } from '../../contracts/http.ts';
import { EXPANDED_LABELS, MOVE_LABELS, PR_FLAG_LABELS, QUICK_LABELS, REVIEW_LABELS, TRIAGE_LABELS, TRIAGE_OWN_APPROVAL } from '../labels.ts';
import { pullKey } from '../state/review-queue.ts';
import { waitText, type TierId, type Triage, type TriageRow } from '../state/triage.ts';
import { ActionNotice, type ActionFailure } from './action-notice.tsx';
import { SnoozePanel, type SnoozeChoice } from './queue-moves.tsx';

/** Rows shown before "Show more". */
const FIRST_ROWS: Record<TierId, number> = { urgent: 10, quick: 5, important: 5, info: 0 };
/** About what one person can read well in one go: the bar on each row is measured against it. */
export const READ_LIMIT = 400;

const num = (n: number): string => n.toLocaleString('en');
const count = (n: number, one: string): string => `${num(n)} ${one}${n === 1 ? '' : 's'}`;
export const readLines = (r: ToRead): number => r.must.lines + r.should.lines;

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
  /** Lets these finished rows go. */
  onClear: (done: readonly PullSummary[]) => void;
};

/** Approve, or the reviewer's own approval once posted. Focus moves to that text, never to another control (FR-006). */
function QuickDecision(props: { row: TriageRow; lane: QuickLane; done: boolean }) {
  const { row, lane, done } = props;
  const pr = row.pull;
  const said = useRef<HTMLSpanElement>(null);
  const was = useRef(done);
  useEffect(() => {
    if (done && !was.current) said.current?.focus();
    was.current = done;
  }, [done]);
  if (done) {
    return (
      <span ref={said} tabIndex={-1} class="triage-done" data-testid="pr-approved">
        {PR_FLAG_LABELS.approved}
      </span>
    );
  }
  return (
    <button
      type="button"
      class="triage-cta"
      data-strong="true"
      data-tone={row.tier === 'urgent' ? 'urgent' : undefined}
      data-testid="quick-approve"
      aria-label={QUICK_LABELS.approveOn(pr.number, pr.title, lane.platformName)}
      disabled={lane.busy.has(pullKey(pr.repository, pr.number))}
      onClick={() => lane.onApprove(pr)}
    >
      {REVIEW_LABELS.approve}
    </button>
  );
}

type RowProps = {
  platformLabel: string;
  /** The open row's `pullKey`. */
  open: string | null;
  onToggle: (row: TriageRow) => void;
  /** What an open row shows. */
  expanded: (row: TriageRow) => ComponentChild;
  /** The reviewer's own moves (specs/012-queue-actions). */
  moves: {
    /** The row whose snooze choices show. */
    snoozing: string | null;
    onSnooze: (row: TriageRow) => void;
    onPick: (row: TriageRow, choice: SnoozeChoice) => void;
    onHand: (row: TriageRow) => void;
    /** Back to where the rules put it. */
    onBack: (row: TriageRow) => void;
    onRaise: (row: TriageRow) => void;
  };
  /** How a repository is named in the list. */
  repositoryName: (repository: string) => string;
};
/** The id of a row's title button, so focus can come back to it. */
export const toggleId = (pr: PullSummary): string => `open-${pr.repository}-${pr.number}`;

/** "3 must, 3 should" over "199 of 1,183 lines". Counts what the rules class high, never what is safe to skip. */
function needOf(row: TriageRow): { text: string; lines: string; read: number | null } {
  const { toRead, size, since } = row;
  if (since !== undefined) return { text: count(since.files, 'changed file'), lines: `${count(since.lines, 'line')} since you looked`, read: since.lines };
  const total = size === undefined ? '' : count(size.lines, 'line');
  if (toRead === undefined) return { text: TRIAGE_LABELS.notClassified, lines: size === undefined ? '' : `${count(size.files, 'file')}, ${total}`, read: null };
  const parts = [toRead.must.files > 0 ? `${toRead.must.files} must` : '', toRead.should.files > 0 ? `${toRead.should.files} should` : ''].filter((p) => p !== '');
  if (parts.length === 0) return { text: row.unmatched === true ? TRIAGE_LABELS.noRule : TRIAGE_LABELS.nothingFlagged, lines: total, read: 0 };
  const read = readLines(toRead);
  return { text: parts.join(', '), lines: size === undefined ? count(read, 'line') : `${num(read)} of ${total}`, read };
}

function askedText(row: TriageRow): { text: string; sub: string } {
  const { asked, handed } = row;
  if (handed !== undefined) return { text: MOVE_LABELS.askedFor(handed.who), sub: handed.for === 'hand' ? MOVE_LABELS.notAccepted : MOVE_LABELS.toSplit };
  const names = asked.names.join(', ');
  if (asked.who === 'you') return { text: TRIAGE_LABELS.asked.you, sub: '' };
  if (asked.who === 'team') return { text: names, sub: TRIAGE_LABELS.asked.team };
  if (asked.who === 'other') return asked.reviewing === true ? { text: `${names} reviewing`, sub: TRIAGE_LABELS.asked.started } : { text: names, sub: '' };
  return { text: asked.who === 'nobody' ? TRIAGE_LABELS.asked.nobody : TRIAGE_LABELS.asked.unknown, sub: '' };
}

/** The lines to read against READ_LIMIT. An SVG, because the page allows no inline style (X.4). */
function ReadBar(props: { read: number | null }) {
  const { read } = props;
  const label = read === null ? 'Lines to read not known yet' : `${count(read, 'line')} to read, against a ${READ_LIMIT}-line review`;
  const share = read === null || read === 0 ? 0 : Math.min(72, Math.max(2, Math.round((read / READ_LIMIT) * 72)));
  return (
    <svg class="read-bar" role="img" aria-label={label} width="72" height="6" viewBox="0 0 72 6" focusable="false">
      <title>{label}</title>
      <rect class="read-bar-track" width="72" height="6" rx="3" />
      {share > 0 && <rect class="read-bar-fill" width={share} height="6" rx={share < 6 ? share / 2 : 3} />}
    </svg>
  );
}

function Toggle(props: { row: TriageRow; open: boolean; onToggle: (row: TriageRow) => void }) {
  const { row, open } = props;
  const action = open ? EXPANDED_LABELS.close : EXPANDED_LABELS.open;
  const strong = row.tier === 'quick' ? 'true' : undefined;
  return (
    <button type="button" class="triage-cta" data-strong={strong} data-tone={!open && row.tier === 'urgent' && row.asked.who !== 'other' ? 'urgent' : undefined} data-testid="open-review" aria-expanded={open} aria-label={`${action}, #${row.pull.number} ${row.pull.title}`} onClick={() => props.onToggle(row)}>
      {action}
      {open ? <ChevronUp size={14} aria-hidden="true" focusable="false" /> : <ChevronDown size={14} aria-hidden="true" focusable="false" />}
    </button>
  );
}

function Why(props: { row: TriageRow }) {
  return (
    <span class="triage-why" data-testid="triage-why">
      {props.row.reasons.map((r) => (
        <span key={r.rule} title={r.rule} data-rule={r.rule}>{`${r.text} `}</span>
      ))}
    </span>
  );
}

function OnPlatform(props: { pr: PullSummary; label: string }) {
  const { pr, label } = props;
  if (pr.webUrl === undefined) return null;
  return (
    <a class="icon-button triage-hover" href={pr.webUrl} target="_blank" rel="noopener noreferrer" aria-label={`${label}, #${pr.number}`} title={label} data-testid="pr-open-on-platform">
      <ExternalLink size={16} aria-hidden="true" focusable="false" />
    </a>
  );
}

function Row(props: RowProps & { row: TriageRow; lane: QuickLane }) {
  const { row, lane } = props;
  const pr = row.pull;
  const key = pullKey(pr.repository, pr.number);
  const open = props.open === key;
  const done = lane.kept.has(key);
  // An open row is decided in the open view, which knows what was read. One no rule matched has to be opened.
  const direct = !open && (done || (row.quick === true && row.mustOpen !== true));
  const snoozing = props.moves.snoozing === key;
  const need = needOf(row);
  const asked = askedText(row);
  return (
    <li class="triage-item" data-testid={`pr-item-${pr.repository}-${pr.number}`} data-row={key} data-tier={row.tier} data-open={open ? 'true' : undefined}>
      <div class="triage-row">
        <button type="button" id={toggleId(pr)} class="triage-main" aria-expanded={open} onClick={() => props.onToggle(row)}>
          <span class="triage-title">
            <span class="triage-ref" title={pr.repository}>{`${props.repositoryName(pr.repository)} #${pr.number} `}</span>
            {pr.title}
          </span>
          <Why row={row} />
        </button>
        <div class="triage-facts">
          <span class="triage-need" data-testid="triage-need">
            <strong>{need.text}</strong>
            <span>{need.lines}</span>
          </span>
          <span class="triage-bar">
            <ReadBar read={need.read} />
          </span>
          <span class="triage-asked" data-testid="triage-asked" data-who={row.asked.who}>
            <span>{asked.text}</span>
            {asked.sub !== '' && <span class="triage-sub">{asked.sub}</span>}
          </span>
          <time class="triage-quiet" dateTime={pr.updatedAt} data-known={row.waitKnown ? 'true' : 'false'} title={`${row.waitKnown ? TRIAGE_LABELS.waitTitle : TRIAGE_LABELS.quietTitle} Last activity ${new Date(pr.updatedAt).toLocaleString()}`}>
            {waitText(row.waitDays)}
          </time>
          <span class="triage-author" title={pr.author}>{pr.author}</span>
          <span class="triage-actions">
            <OnPlatform pr={pr} label={props.platformLabel} />
            {!open && !done && (
              <>
                <button type="button" class="icon-button triage-hover" data-testid="row-snooze" aria-expanded={snoozing} aria-label={`${MOVE_LABELS.snooze} #${pr.number}`} title={`${MOVE_LABELS.snooze} (S)`} onClick={() => props.moves.onSnooze(row)}>
                  <Clock size={16} aria-hidden="true" focusable="false" />
                </button>
                <button type="button" class="icon-button triage-hover" data-testid="row-hand" aria-label={`${MOVE_LABELS.hand} #${pr.number}`} title={`${MOVE_LABELS.hand} (H)`} onClick={() => props.moves.onHand(row)}>
                  <ArrowRightLeft size={16} aria-hidden="true" focusable="false" />
                </button>
              </>
            )}
            {done && !open && (
              <button type="button" class="text-button" data-testid="quick-withdraw" aria-label={QUICK_LABELS.withdrawOn(pr.number, lane.platformName)} disabled={lane.busy.has(key)} onClick={() => lane.onWithdraw(pr)}>
                {REVIEW_LABELS.withdraw}
              </button>
            )}
            {direct ? <QuickDecision row={row} lane={lane} done={done} /> : <Toggle row={row} open={open} onToggle={props.onToggle} />}
          </span>
        </div>
      </div>
      {snoozing && <SnoozePanel number={pr.number} onPick={(c) => props.moves.onPick(row, c)} />}
      {!open && <ActionNotice failure={lane.failures.get(key) ?? null} testId="quick-error" />}
      {open && <div class="triage-open">{props.expanded(row)}</div>}
    </li>
  );
}

/** What a tier adds up to: "4 must and 14 should files, 965 lines, 1 not classified". */
function volume(rows: readonly TriageRow[]): string {
  const sum = { must: 0, should: 0, lines: 0, unknown: 0 };
  for (const { toRead } of rows) {
    if (toRead === undefined) sum.unknown += 1;
    else {
      sum.must += toRead.must.files;
      sum.should += toRead.should.files;
      sum.lines += readLines(toRead);
    }
  }
  const parts = sum.must + sum.should > 0 ? [`${num(sum.must)} must and ${num(sum.should)} should files`, count(sum.lines, 'line')] : [];
  return [...parts, ...(sum.unknown > 0 ? [`${num(sum.unknown)} not classified`] : [])].join(', ');
}

/** Information only, in groups that say what each is waiting for. */
function InfoTier(props: RowProps & { lane: QuickLane;  rows: readonly TriageRow[]; shown: readonly TriageRow[]; expandedTier: boolean; canToggle: boolean; onExpand: () => void }) {
  const mine = (r: TriageRow): boolean => r.reasons.some((x) => x.rule === TRIAGE_OWN_APPROVAL.rule);
  const groups = [
    { id: 'snoozed', name: TRIAGE_LABELS.info.snoozed, short: TRIAGE_LABELS.info.snoozedShort, has: (r: TriageRow) => r.put?.how === 'snoozed' },
    { id: 'mine', name: TRIAGE_LABELS.info.mine, short: TRIAGE_LABELS.info.mineShort, has: mine },
    { id: 'others', name: TRIAGE_LABELS.info.others, short: TRIAGE_LABELS.info.othersShort, has: (r: TriageRow) => r.put === undefined && !mine(r) },
    { id: 'moved', name: TRIAGE_LABELS.info.moved, short: TRIAGE_LABELS.info.movedShort, has: (r: TriageRow) => r.put?.how === 'down' },
  ];
  const digest = groups.map((g) => ({ n: props.rows.filter(g.has).length, short: g.short })).filter((g) => g.n > 0).map((g) => `${g.n} ${g.short}`).join(', ');
  return (
    <section class="triage-info" data-testid="triage-tier-info" aria-labelledby="triage-info">
      <div class="triage-info-head">
        <h2 id="triage-info">{`${TRIAGE_LABELS.tier.info} (${props.rows.length})`}</h2>
        <span class="triage-digest">{digest === '' ? TRIAGE_LABELS.empty.info : digest}</span>
        {props.canToggle && props.rows.length > 0 && (
          <button type="button" class="text-button" data-testid="triage-more-info" aria-expanded={props.expandedTier} aria-label={`${props.expandedTier ? 'Hide' : 'Show'} ${TRIAGE_LABELS.tier.info}`} onClick={props.onExpand}>
            {props.expandedTier ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
      {groups.map((g) => ({ ...g, rows: props.shown.filter(g.has) })).filter((g) => g.rows.length > 0).map((g) => (
        <div key={g.id}>
          <h3>{g.name}</h3>
          <ul class="list" data-testid="pr-list">
            {g.rows.map((row) => {
              const pr = row.pull;
              const open = props.open === pullKey(pr.repository, pr.number);
              return (
                <li key={`${pr.repository}-${pr.number}`} class="triage-item" data-testid={`pr-item-${pr.repository}-${pr.number}`} data-row={pullKey(pr.repository, pr.number)} data-tier="info" data-open={open ? 'true' : undefined}>
                  <div class="triage-info-row">
                    <span class="triage-info-title">
                      <span title={pr.repository}>{`${props.repositoryName(pr.repository)} #${pr.number} `}</span>
                      <span class="triage-info-name">{pr.title}</span>
                    </span>
                    <Why row={row} />
                    <OnPlatform pr={pr} label={props.platformLabel} />
                    {row.put !== undefined ? (
                      <button type="button" class="text-button" data-testid="row-back" aria-label={`${row.put.how === 'snoozed' ? MOVE_LABELS.endSnooze(row.put.from) : MOVE_LABELS.back(row.put.from)}, #${pr.number}`} onClick={() => props.moves.onBack(row)}>
                        {row.put.how === 'snoozed' ? MOVE_LABELS.endSnooze(row.put.from) : MOVE_LABELS.back(row.put.from)}
                      </button>
                    ) : !mine(row) ? (
                      <button type="button" class="text-button" data-testid="row-raise" aria-label={`${MOVE_LABELS.raise}, #${pr.number}`} onClick={() => props.moves.onRaise(row)}>
                        {MOVE_LABELS.raise}
                      </button>
                    ) : pr.sessionId !== undefined && pr.decisionCommit !== undefined && (
                      <button type="button" class="text-button" data-testid="quick-withdraw" aria-label={QUICK_LABELS.withdrawOn(pr.number, props.lane.platformName)} disabled={props.lane.busy.has(pullKey(pr.repository, pr.number))} onClick={() => props.lane.onWithdraw(pr)}>
                        {REVIEW_LABELS.withdraw}
                      </button>
                    )}
                    <button type="button" id={toggleId(pr)} class="text-button" data-testid="open-review" aria-expanded={open} aria-label={`${open ? EXPANDED_LABELS.close : EXPANDED_LABELS.open}, #${pr.number} ${pr.title}`} onClick={() => props.onToggle(row)}>
                      {open ? EXPANDED_LABELS.close : EXPANDED_LABELS.open}
                    </button>
                  </div>
                  {!open && <ActionNotice failure={props.lane.failures.get(pullKey(pr.repository, pr.number)) ?? null} testId="quick-error" />}
                  {open && <div class="triage-open">{props.expanded(row)}</div>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

export function TriageList(
  props: RowProps & {
    triage: Triage;
    lane: QuickLane;
    /** Keeps the rows a filter matches. */
    filter: ((pr: PullSummary) => boolean) | null;
    /** Every match is shown, past the first rows and in a closed tier. */
    showAll: boolean;
    tiersOpen: readonly string[];
    onTiersOpenChange: (next: string[]) => void;
  },
) {
  const { filter, showAll, tiersOpen, lane } = props;
  const isOpen = (r: TriageRow): boolean => props.open === pullKey(r.pull.repository, r.pull.number);
  const isDone = (r: TriageRow): boolean => lane.kept.has(pullKey(r.pull.repository, r.pull.number));
  const tiers = props.triage.tiers.map((t) => ({ id: t.id, rows: filter === null ? t.rows : t.rows.filter((r) => filter(r.pull) || isOpen(r)) }));
  const flip = (id: TierId): void => props.onTiersOpenChange(tiersOpen.includes(id) ? tiersOpen.filter((x) => x !== id) : [...tiersOpen, id]);
  return (
    <div class="triage" data-testid="triage">
      {props.triage.labelsMissing && (
        <p class="muted" data-testid="triage-labels-missing">{TRIAGE_LABELS.labelsMissing}</p>
      )}
      {tiers.map((t) => {
        const open = tiersOpen.includes(t.id);
        const shown = open || showAll ? t.rows : t.rows.filter((r, i) => i < FIRST_ROWS[t.id] || isOpen(r));
        if (t.id === 'info') return <InfoTier key={t.id} {...props} rows={t.rows} shown={shown} expandedTier={open} canToggle={!showAll} onExpand={() => flip('info')} />;
        const more = t.rows.length - FIRST_ROWS[t.id];
        const done = t.rows.filter(isDone).length;
        // Two fixed places, so an open row is never rebuilt because rows of the other kind came or went.
        const onTime = shown.filter((r) => !r.late);
        const late = shown.filter((r) => r.late);
        const rows = (list: readonly TriageRow[]) => (
          <ul class="list" data-testid="pr-list">
            {list.map((row) => (
              <Row key={`${row.pull.repository}-${row.pull.number}`} row={row} lane={lane} platformLabel={props.platformLabel} open={props.open} onToggle={props.onToggle} moves={props.moves} expanded={props.expanded} repositoryName={props.repositoryName} />
            ))}
          </ul>
        );
        const reading = t.id === 'quick' && lane.reading;
        return (
          <section key={t.id} class="triage-tier" data-tier={t.id} data-testid={`triage-tier-${t.id}`} aria-labelledby={`triage-${t.id}`}>
            <div class="triage-head">
              <h2 id={`triage-${t.id}`}>{TRIAGE_LABELS.tier[t.id]}</h2>
              <span class="triage-hint" data-testid={`triage-hint-${t.id}`}>{t.id === 'quick' ? QUICK_LABELS.note : volume(t.rows.filter((r) => !isDone(r)))}</span>
              <span class="triage-columns" aria-hidden="true">
                <span class="triage-need">{TRIAGE_LABELS.columns.need}</span>
                <span class="triage-bar">{TRIAGE_LABELS.columns.bar}</span>
                <span class="triage-asked">{TRIAGE_LABELS.columns.asked}</span>
                <span class="triage-quiet">{TRIAGE_LABELS.columns.waiting}</span>
                <span class="triage-author">{TRIAGE_LABELS.columns.author}</span>
                <span class="triage-actions" />
              </span>
            </div>
            {reading && <p class="muted" role="status" data-testid="quick-reading">{QUICK_LABELS.reading}</p>}
            {t.id === 'quick' && lane.failed.length > 0 && <p class="muted" data-testid="quick-failed">{QUICK_LABELS.failed(lane.failed)}</p>}
            {t.rows.length === 0 && !reading && <p class="muted">{filter === null ? TRIAGE_LABELS.empty[t.id] : TRIAGE_LABELS.noMatch[t.id]}</p>}
            {onTime.length > 0 && rows(onTime)}
            {t.id === 'quick' && t.rows.length > 0 && <p class="triage-end" tabIndex={-1} data-testid="quick-end">{MOVE_LABELS.quickEnd}</p>}
            {late.length > 0 && (
              <div class="triage-late">
                <h3 data-testid="triage-late">{TRIAGE_LABELS.late}</h3>
                <span class="muted">{TRIAGE_LABELS.weekends}</span>
              </div>
            )}
            {late.length > 0 && rows(late)}
            {done > 0 && (
              <button type="button" class="triage-more" data-testid={`triage-clear-${t.id}`} onClick={() => lane.onClear(t.rows.filter(isDone).map((r) => r.pull))}>
                {QUICK_LABELS.clear(done)}
              </button>
            )}
            {more > 0 && !showAll && (
              <button type="button" class="triage-more" data-testid={`triage-more-${t.id}`} aria-expanded={open} onClick={() => flip(t.id)}>
                {open ? `Show the first ${FIRST_ROWS[t.id]} only` : `Show ${more} more`}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
