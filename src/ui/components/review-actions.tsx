// The reviewer's own actions under an open row on Home (specs/011-expanded-view). Every button that writes names the
// action and where it goes (constitution II.4). Comments added to the review are sent by the click that says so, each
// as its own recorded comment, and the decision last: if the platform refuses one, the decision is not posted.

import type { ComponentChildren } from 'preact';
import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ReviewAction } from '../../contracts/http.ts';
import type { ReviewCapability } from '../../contracts/source-control-writer.ts';
import { postReviewAction } from '../api.ts';
import { decisionText, EXPANDED_LABELS, MOVE_LABELS, REVIEW_LABELS } from '../labels.ts';
import { readLineDraft, writeKey, type LineDraft, type WriteMode } from '../state/reading.ts';
import { ReviewContext } from '../state/review-context.ts';
import { useReviewDecision } from '../state/use-review-decision.ts';
import { keepInReview, keepUnfinished, readSession } from '../state/view-state.ts';
import { ActionNotice, failureOf, type ActionFailure } from './action-notice.tsx';

/** What an approval would pass over, and where the reviewer can go instead. */
export type ApprovalCheck = { title: string; texts: readonly string[]; go?: { label: string; run: () => void } };
export type Decided = { kind: 'approved' | 'changes_requested' | 'withdrawn'; commit: string; sessionId?: string };
export type KeyMap = { current: Record<string, (() => void) | undefined> };
/** A text panel to open, or the Approve button to go to. Neither writes anything. */
export type WriteStart = { mode: WriteMode; text?: string } | { mode: 'approve' };
const when = (iso: string): string => iso.replace('T', ' ').replace(/\.\d+Z$/, 'Z');

/** The placeholder of a hand over, still there. */
const UNNAMED = /^@name\b/;

export const lineAction = (d: LineDraft, body: string): ReviewAction => ({ kind: 'comment', destination: 'line', body, anchor: { path: d.path, side: d.side, startLine: d.line, endLine: d.line, commit: d.commit } });

export function ReviewActions(props: {
  sessionId: string;
  expectedHead: string;
  platformName: string;
  fullReview: string;
  /** Comments waiting in the review. */
  queued: number;
  /** Asked before an approval; when it finds something, Approve asks again and names it (FR-008). */
  check: () => ApprovalCheck | null;
  /** Set to Approve, for the button beside the files. */
  approveRef: { current: (() => void) | null };
  /** Set to open a text panel from elsewhere in the row. */
  writeRef: { current: ((start: WriteStart) => void) | null };
  keys: KeyMap;
  onCommented: () => void;
  onDecided: (decided: Decided) => void;
  /** The author or someone else was asked, as a comment. */
  onAsked: (mode: 'split' | 'hand', text: string) => void;
  /** Buttons that put the row elsewhere in the list. */
  children?: ComponentChildren;
  /** What is still unread or unsent. */
  note: string;
}) {
  const { sessionId, expectedHead, platformName, queued } = props;
  const ctx = useContext(ReviewContext);
  const { state, error, warning, report, reload } = useReviewDecision(sessionId);
  const [writing, setWriting] = useState<WriteMode | null>(null);
  const [text, setText] = useState('');
  const [asking, setAsking] = useState<ApprovalCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [partly, setPartly] = useState<string | null>(null);
  const running = useRef(false);
  const keep = useRef<HTMLButtonElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  /** What the panel opened with: left as it was, it is not the reviewer's unfinished text. */
  const offered = useRef('');
  useLayoutEffect(() => keep.current?.focus(), [asking]);
  useLayoutEffect(() => {
    const box = area.current;
    if (box === null) return;
    box.focus();
    // The name is the one word the reviewer has to replace.
    if (writing === 'hand' && UNNAMED.test(box.value)) box.setSelectionRange(1, 5);
  }, [writing]);
  /** Asked for before the button could be used: it takes focus as soon as it can. */
  const toApprove = useRef(false);
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    if (!toApprove.current || button.current === null || button.current.disabled) return;
    toApprove.current = false;
    button.current.focus();
  });

  const cap = (key: keyof ReviewCapability): { allowed: boolean; reason?: string } => state?.capability[key] ?? { allowed: false, reason: 'Loading…' };
  const reasons = state === null ? [] : [...new Set((Object.keys(state.capability) as (keyof ReviewCapability)[]).filter((k) => !state.capability[k].allowed).map((k) => state.capability[k].reason ?? ''))].filter((r) => r !== '');
  const current = state?.decision ?? null;
  const standing = current?.kind === 'approved' && !current.stale;

  const send = (action: ReviewAction) => postReviewAction(sessionId, { action, expectedHead, requestId: crypto.randomUUID() });
  /** One click: the comments of the review one after another when it is a decision, then the action itself. */
  const perform = async (action: ReviewAction, done: string, onOk?: () => void): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailure(null);
    setPartly(null);
    setAsking(null);
    let sent = 0;
    const waiting = action.kind === 'approve' || action.kind === 'request_changes' ? Object.entries(readSession(sessionId).review).flatMap(([key, body]) => {
      const d = readLineDraft(key);
      return d === null || d.commit !== expectedHead ? [] : [{ key, body, d }];
    }) : [];
    try {
      for (const w of waiting) {
        await send(lineAction(w.d, w.body));
        keepInReview(sessionId, w.key, null);
        sent += 1;
      }
      const result = await send(action);
      report(result);
      await reload();
      if (sent > 0 || action.kind === 'comment') props.onCommented();
      // The decision stands but its message was not posted: the text stays, to be sent again.
      if (result.warning === undefined) onOk?.();
      ctx.announce(done);
      if (action.kind !== 'comment') props.onDecided({ kind: action.kind === 'approve' ? 'approved' : action.kind === 'request_changes' ? 'changes_requested' : 'withdrawn', commit: result.record.headSha, sessionId });
    } catch (e) {
      setFailure(failureOf(e));
      if (sent < waiting.length) setPartly(EXPANDED_LABELS.notSent(sent, waiting.length));
      if (sent > 0) props.onCommented();
      bar.current?.scrollIntoView({ block: 'nearest' });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const approve = (): void => {
    if (busy || !cap('approve').allowed) return;
    const found = props.check();
    if (found === null) void perform({ kind: 'approve' }, REVIEW_LABELS.announceApproved);
    else {
      setWriting(null);
      setAsking(found);
    }
  };
  const open = (start: WriteStart): void => {
    if (start.mode === 'approve') {
      toApprove.current = true;
      redraw((n) => n + 1);
      return;
    }
    offered.current = start.text ?? '';
    setText(readSession(sessionId).unfinished[writeKey(start.mode)] ?? offered.current);
    setAsking(null);
    setWriting(start.mode);
    if (writing === start.mode) area.current?.focus();
  };
  const type = (value: string): void => {
    setText(value);
    if (writing !== null) keepUnfinished(sessionId, writeKey(writing), value === offered.current ? '' : value);
  };
  const needsText = !(writing === 'changes' && queued > 0);
  const unnamed = writing === 'hand' && (UNNAMED.test(text) || !/@[\w.-]+/.test(text));
  const refused = !cap(writing === 'changes' ? 'request_changes' : 'comment').allowed;
  const submit = (): void => {
    const mode = writing;
    if (mode === null) return;
    const finish = (): void => {
      keepUnfinished(sessionId, writeKey(mode), '');
      setWriting(null);
      setText('');
      if (mode === 'split' || mode === 'hand') props.onAsked(mode, text.trim());
    };
    if (mode === 'changes') void perform({ kind: 'request_changes', body: text.trim() === '' ? EXPANDED_LABELS.seeComments : text }, 'Changes requested', finish);
    else void perform({ kind: 'comment', destination: 'pull_request', body: text }, 'Comment posted', finish);
  };
  props.approveRef.current = approve;
  props.writeRef.current = open;
  Object.assign(props.keys.current, {
    a: () => button.current?.focus(),
    r: () => cap('request_changes').allowed && open({ mode: 'changes' }),
    m: () => cap('comment').allowed && open({ mode: 'comment' }),
    f: () => (location.hash = props.fullReview),
  });

  return (
    <div class="review-actions" ref={bar} data-testid="review-actions">
      {error !== null && <p class="error" role="alert">{error}</p>}
      {partly !== null && <p class="error" role="alert" data-testid="partly-sent">{partly}</p>}
      <ActionNotice failure={failure} testId="comment-error" />
      {warning?.code === 'message_not_posted' && <ActionNotice failure={{ kind: 'error', message: REVIEW_LABELS.messageNotPosted, platformMessage: warning.message }} testId="decision-message-not-posted" />}
      {writing !== null && (
        <div class="write-panel" data-testid="write-panel" data-mode={writing} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setWriting(null))}>
          <label for="write-text">{EXPANDED_LABELS.write[writing]}</label>
          {writing === 'changes' && <p class="muted">{queued > 0 ? EXPANDED_LABELS.changesWith(queued, EXPANDED_LABELS.seeComments) : EXPANDED_LABELS.changesAlone}</p>}
          {unnamed && <p class="muted">{MOVE_LABELS.handHint}</p>}
          <textarea ref={area} id="write-text" rows={2} data-testid="write-text" value={text} onInput={(e) => type((e.currentTarget as HTMLTextAreaElement).value)} />
          <div class="row">
            <button type="button" class="button primary" data-testid="write-send" disabled={busy || refused || unnamed || (needsText && text.trim() === '')} onClick={submit}>
              {writing === 'changes' ? EXPANDED_LABELS.sendChanges(platformName) : EXPANDED_LABELS.sendComment(platformName)}
            </button>
            <button type="button" class="button" data-testid="write-cancel" onClick={() => setWriting(null)}>{REVIEW_LABELS.cancel}</button>
          </div>
        </div>
      )}
      {asking !== null && (
        <div class="approve-check" role="group" aria-labelledby="approve-check-heading" data-testid="approve-check">
          <h5 id="approve-check-heading">{asking.title}</h5>
          {asking.texts.map((t) => <p key={t}>{t}</p>)}
          <div class="row">
            <button
              ref={keep}
              type="button"
              class="button primary"
              data-testid="approve-keep-reading"
              onClick={() => {
                setAsking(null);
                if (asking.go === undefined) button.current?.focus();
                else asking.go.run();
              }}
            >
              {asking.go?.label ?? EXPANDED_LABELS.keepReading}
            </button>
            <button type="button" class="button" data-testid="approve-anyway" onClick={() => void perform({ kind: 'approve' }, REVIEW_LABELS.announceApproved)}>
              {EXPANDED_LABELS.approveAnyway}
            </button>
          </div>
        </div>
      )}
      <div class="review-buttons">
        {current !== null && (
          <>
            <span data-testid="decision-state">{`${decisionText(current.kind, current.commit, when(current.decidedAt))}${current.stale ? ` (${REVIEW_LABELS.staleDecision})` : ''}`}</span>
            <button type="button" class="button" data-testid="decision-withdraw" disabled={busy || !cap('withdraw_decision').allowed} onClick={() => void perform({ kind: 'withdraw_decision' }, 'Decision withdrawn')}>
              {REVIEW_LABELS.withdraw}
            </button>
          </>
        )}
        {!standing && (
          <>
            <button ref={button} type="button" class="button" data-strong="true" data-testid="decision-approve" disabled={busy || !cap('approve').allowed} onClick={approve}>
              {EXPANDED_LABELS.approve(platformName, expectedHead, queued)} <kbd aria-hidden="true">A</kbd>
            </button>
            <button type="button" class="button" data-bold="true" data-testid="decision-request-changes" disabled={busy || !cap('request_changes').allowed} onClick={() => open({ mode: 'changes' })}>
              {EXPANDED_LABELS.requestChanges} <kbd aria-hidden="true">R</kbd>
            </button>
          </>
        )}
        <button type="button" class="button" data-testid="decision-comment" disabled={busy || !cap('comment').allowed} onClick={() => open({ mode: 'comment' })}>
          {EXPANDED_LABELS.commentPull} <kbd aria-hidden="true">M</kbd>
        </button>
        <a class="button" href={props.fullReview} data-testid="open-full-review">
          {EXPANDED_LABELS.fullReview} <kbd aria-hidden="true">F</kbd>
        </a>
        {props.children !== undefined && <span class="review-divider" />}
        {props.children}
      </div>
      {props.note !== '' && <p class="muted" data-testid="review-left">{props.note}</p>}
      {state !== null && !state.canReview.allowed ? (
        <p class="disabled-reason" data-testid="review-disabled-reason">{state.canReview.reason}</p>
      ) : (
        reasons.length > 0 && <p class="disabled-reason" data-testid="review-disabled-reason">{reasons.join(' ')}</p>
      )}
    </div>
  );
}
