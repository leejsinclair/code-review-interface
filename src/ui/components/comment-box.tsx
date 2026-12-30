// One comment box (feature 005, FR-001, FR-019; contracts/ui.md). "Post comment" posts at once with a fresh
// request id: no preview, no confirmation, no draft. It is disabled for empty text and while a post runs, so a
// double click posts once. On any refusal the text stays in the box and the reason is announced. Cancel closes
// the box and posts nothing. Used for line and range comments, replies, edits and the general comment.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ReviewAction, ReviewActionResult } from '../../contracts/http.ts';
import { postReviewAction } from '../api.ts';
import { EXPANDED_LABELS, REVIEW_LABELS } from '../labels.ts';
import { keepUnfinished, readSession } from '../state/view-state.ts';
import { ActionNotice, failureOf, type ActionFailure } from './action-notice.tsx';

export function CommentBox(props: {
  sessionId: string;
  /** The head commit the reviewer is viewing; the server refuses the post if it has moved. */
  expectedHead: string;
  /** The action for the typed text. */
  build: (text: string) => ReviewAction;
  initialText?: string;
  submitLabel?: string;
  inputLabel?: string;
  /** Keeps the text in this tab under this key until it is posted or cancelled (spec 011, FR-009). */
  draftKey?: string;
  /** Leaves the cursor where it is; for a box that opens by itself. */
  quiet?: boolean;
  /** Offers to keep the text in the review instead of posting it now (spec 011). */
  onAdd?: (text: string) => void;
  onPosted: (result: ReviewActionResult) => void;
  onCancel: () => void;
}) {
  const { sessionId, expectedHead, build, onPosted, draftKey } = props;
  const [text, setTextState] = useState(() => (draftKey === undefined ? undefined : readSession(sessionId).unfinished[draftKey]) ?? props.initialText ?? '');
  const setText = (value: string): void => {
    setTextState(value);
    if (draftKey !== undefined) keepUnfinished(sessionId, draftKey, value);
  };
  const forget = (): void => {
    if (draftKey !== undefined) keepUnfinished(sessionId, draftKey, '');
  };
  const onCancel = (): void => {
    forget();
    props.onCancel();
  };
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const running = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  // Opening the box puts the cursor in it, so a keyboard reviewer can type at once. A layout
  // effect, so no keystroke lands between the box showing and the cursor moving.
  useLayoutEffect(() => {
    if (props.quiet !== true) input.current?.focus();
  }, []);

  const submit = async (): Promise<void> => {
    if (running.current || text.trim() === '') return;
    running.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const result = await postReviewAction(sessionId, { action: build(text), expectedHead, requestId: crypto.randomUUID() });
      forget();
      onPosted(result);
    } catch (error) {
      setFailure(failureOf(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <div class="comment-box" data-testid="comment-box">
      <label>
        {props.inputLabel ?? 'Comment'}
        <textarea
          ref={input}
          data-testid="comment-input"
          value={text}
          onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
          }}
        />
      </label>
      <ActionNotice failure={failure} />
      <div class="comment-actions">
        {props.onAdd !== undefined && (
          <button
            type="button"
            class="button primary"
            data-testid="comment-add"
            disabled={busy || text.trim() === ''}
            onClick={() => {
              forget();
              props.onAdd?.(text);
            }}
          >
            {EXPANDED_LABELS.addToReview}
          </button>
        )}
        <button type="button" class="button" data-testid="comment-submit" disabled={busy || text.trim() === ''} onClick={() => void submit()}>
          {props.submitLabel ?? REVIEW_LABELS.postComment}
        </button>
        <button type="button" data-testid="comment-cancel" onClick={onCancel}>
          {REVIEW_LABELS.cancel}
        </button>
      </div>
    </div>
  );
}
