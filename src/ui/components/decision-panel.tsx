// The reviewer's own decision (feature 005, FR-002 to FR-004, FR-008, FR-009, FR-013, FR-018). Approve, Request
// changes, General comment and Withdraw each post at once on one click: no preview, no confirmation. Request
// changes and General comment need a message; Approve takes an optional one. The panel says plainly that this is
// the reviewer's own decision and never uses readiness wording or styling. A disabled action shows its reason.
// Mounted in the overview and the file view; both read one shared state (use-review-decision.ts).

import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ReviewAction } from '../../contracts/http.ts';
import type { ReviewCapability } from '../../contracts/source-control-writer.ts';
import { postReviewAction } from '../api.ts';
import { decisionText, EXPANDED_LABELS, REVIEW_LABELS } from '../labels.ts';
import { keepUnfinished, readSession } from '../state/view-state.ts';
import { ReviewContext } from '../state/review-context.ts';
import { useReviewDecision } from '../state/use-review-decision.ts';
import { ActionNotice, failureOf, type ActionFailure } from './action-notice.tsx';

/** What an approval would pass over, and where the reviewer can go instead. */
export type ApprovalCheck = { texts: readonly string[]; go?: { label: string; run: () => void } };
export type Decided = { kind: 'approved' | 'changes_requested' | 'withdrawn'; commit: string };

const when = (iso: string): string => iso.replace('T', ' ').replace(/\.\d+Z$/, 'Z');

export function DecisionPanel(props: {
  sessionId: string;
  /** The head commit the reviewer is viewing. */
  expectedHead: string;
  /** Called after a general comment is posted, so the pull request comment list can reload. */
  onCommented?: () => void;
  /** Asked before an approval; when it finds something, Approve asks again and names it (spec 011, FR-008). */
  check?: () => ApprovalCheck | null;
  /** Set to this panel's Approve, for a button elsewhere in the same view. */
  approveRef?: { current: (() => void) | null };
  /** Called once a decision is recorded. */
  onDecided?: (decided: Decided) => void;
}) {
  const { sessionId, expectedHead } = props;
  const ctx = useContext(ReviewContext);
  const { state, error, warning, report, reload } = useReviewDecision(sessionId);
  const [message, setMessageState] = useState(() => readSession(sessionId).unfinished['decision'] ?? '');
  const setMessage = (value: string): void => {
    setMessageState(value);
    keepUnfinished(sessionId, 'decision', value);
  };
  const [asking, setAsking] = useState<ApprovalCheck | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (asking !== null) keep.current?.focus();
  }, [asking]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const running = useRef(false);

  const perform = async (action: ReviewAction, done: string, onOk?: () => void): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailure(null);
    setAsking(null);
    try {
      const result = await postReviewAction(sessionId, { action, expectedHead, requestId: crypto.randomUUID() });
      report(result);
      // The decision stands but the message was not posted: keep the text so it can be sent again (US5).
      if (result.warning === undefined) setMessage('');
      await reload();
      onOk?.();
      ctx.announce(done);
      if (action.kind !== 'comment') {
        props.onDecided?.({ kind: action.kind === 'approve' ? 'approved' : action.kind === 'request_changes' ? 'changes_requested' : 'withdrawn', commit: result.record.headSha });
      }
    } catch (e) {
      setFailure(failureOf(e));
      panel.current?.scrollIntoView({ block: 'nearest' });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const text = message.trim();
  const cap = (key: keyof ReviewCapability): { allowed: boolean; reason?: string } => state?.capability[key] ?? { allowed: false, reason: 'Loading…' };
  const reasons = state === null ? [] : [...new Set((Object.keys(state.capability) as (keyof ReviewCapability)[]).filter((k) => !state.capability[k].allowed).map((k) => state.capability[k].reason ?? ''))].filter((r) => r !== '');
  const current = state?.decision ?? null;
  const post = (): Promise<void> => perform(text === '' ? { kind: 'approve' } : { kind: 'approve', body: message }, REVIEW_LABELS.announceApproved);
  /** `elsewhere`: the button is not beside the message box, so a message that would go with it is named too. */
  const approve = (elsewhere: boolean): void => {
    if (busy || !cap('approve').allowed) {
      panel.current?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const found = props.check?.() ?? null;
    const texts = [...(found?.texts ?? []), ...(elsewhere && text !== '' ? [EXPANDED_LABELS.messageGoesToo] : [])];
    if (texts.length === 0) void post();
    else setAsking({ texts, ...(found?.go === undefined ? {} : { go: found.go }) });
  };
  if (props.approveRef !== undefined) props.approveRef.current = () => approve(true);

  return (
    <section ref={panel} class="decision-panel" data-testid="decision-panel" aria-labelledby="decision-heading">
      <h2 id="decision-heading">{REVIEW_LABELS.panelHeading}</h2>
      <p class="muted">{REVIEW_LABELS.panelNote}</p>
      <p data-testid="decision-state">
        {current === null
          ? REVIEW_LABELS.noDecision
          : `${decisionText(current.kind, current.commit, when(current.decidedAt))}${current.stale ? ` (${REVIEW_LABELS.staleDecision})` : ''}${current.message === null ? '' : `: ${current.message}`}`}
      </p>
      {error !== null && <p class="error" role="alert">{error}</p>}
      {state !== null && !state.canReview.allowed && (
        <p class="disabled-reason" data-testid="review-disabled-reason">{state.canReview.reason}</p>
      )}
      {state !== null && state.canReview.allowed && reasons.length > 0 && (
        <p class="disabled-reason" data-testid="review-disabled-reason">{reasons.join(' ')}</p>
      )}
      <label>
        {REVIEW_LABELS.messageLabel}
        <textarea data-testid="decision-message" value={message} onInput={(e) => setMessage((e.currentTarget as HTMLTextAreaElement).value)} />
      </label>
      <ActionNotice failure={failure} testId="comment-error" />
      {warning?.code === 'message_not_posted' && (
        <ActionNotice failure={{ kind: 'error', message: REVIEW_LABELS.messageNotPosted, platformMessage: warning.message }} testId="decision-message-not-posted" />
      )}
      {asking !== null && (
        <div class="approve-check" role="group" aria-labelledby="approve-check-heading" data-testid="approve-check">
          <h3 id="approve-check-heading">{EXPANDED_LABELS.confirmHeading}</h3>
          <ul>
            {asking.texts.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <div class="decision-actions">
            <button
              ref={keep}
              type="button"
              class="button"
              data-testid="approve-keep-reading"
              onClick={() => {
                setAsking(null);
                asking.go?.run();
              }}
            >
              {asking.go?.label ?? EXPANDED_LABELS.keepReading}
            </button>
            <button type="button" data-testid="approve-anyway" onClick={() => void post()}>
              {EXPANDED_LABELS.approveAnyway}
            </button>
          </div>
        </div>
      )}
      <div class="decision-actions">
        <button
          type="button"
          class="button"
          data-testid="decision-approve"
          disabled={busy || !cap('approve').allowed}
          onClick={() => approve(false)}
        >
          {REVIEW_LABELS.approve}
        </button>
        <button
          type="button"
          data-testid="decision-request-changes"
          disabled={busy || text === '' || !cap('request_changes').allowed}
          onClick={() => void perform({ kind: 'request_changes', body: message }, 'Changes requested')}
        >
          {REVIEW_LABELS.requestChanges}
        </button>
        <button
          type="button"
          data-testid="decision-comment"
          disabled={busy || text === '' || !cap('comment').allowed}
          onClick={() => void perform({ kind: 'comment', destination: 'pull_request', body: message }, 'Comment posted', props.onCommented)}
        >
          {REVIEW_LABELS.generalComment}
        </button>
        {current !== null && (
          <button
            type="button"
            data-testid="decision-withdraw"
            disabled={busy || !cap('withdraw_decision').allowed}
            onClick={() => void perform({ kind: 'withdraw_decision' }, 'Decision withdrawn')}
          >
            {REVIEW_LABELS.withdraw}
          </button>
        )}
      </div>
    </section>
  );
}
