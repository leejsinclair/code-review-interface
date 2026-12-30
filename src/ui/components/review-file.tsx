// One file of an open row on Home (specs/011-expanded-view): why it has its class, a way to correct that class, the
// diff with comments on its lines, and the matching test beside a Critical file. All code is text.

import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ChangedFile, DiffLine, FileDiff, ReviewDecisionState, SnapshotDetail } from '../../contracts/http.ts';
import { getFileDiff } from '../api.ts';
import { EXPANDED_LABELS, REVIEW_LABELS, RISK_LABELS } from '../labels.ts';
import { lineDraftKey, matchingTests, readLineDraft, type LineDraft } from '../state/reading.ts';
import { ReviewContext } from '../state/review-context.ts';
import { riskMarks, type RiskMark } from '../state/risk-links.ts';
import { lineNumber, move, type Cursor, type Direction } from '../state/selection.ts';
import { commentsOf, threadsOf, type CommentThreadView, type ReviewCommentsHook } from '../state/use-review-comments.ts';
import type { RiskState } from '../state/use-risk.ts';
import { keepUnfinished, readSession } from '../state/view-state.ts';
import { AsyncRegion } from './async-region.tsx';
import { CommentBox } from './comment-box.tsx';
import { CommentThread } from './comment-thread.tsx';
import { DiffRowWithThreads } from './diff-rows.tsx';
import { OverrideDialog, OverrideState } from './override-dialog.tsx';
import { RiskBadge } from './risk-badge.tsx';
import { RiskReasons } from './risk-reasons.tsx';
import { FileExplanation } from './summaries.tsx';

const KEYS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
const same = (a: LineDraft, b: LineDraft): boolean => lineDraftKey(a) === lineDraftKey(b);

type Loaded = { diff: FileDiff | null; error: string | null; retry: () => void };
function useDiff(sessionId: string, snapshotId: string, file: ChangedFile | undefined): Loaded {
  const [state, setState] = useState<{ diff: FileDiff | null; error: string | null }>({ diff: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const path = file?.skipped === undefined ? file?.path : undefined;
  useEffect(() => {
    setState({ diff: null, error: null });
    if (path === undefined) return undefined;
    let live = true;
    getFileDiff(sessionId, snapshotId, path).then(
      (diff) => live && setState({ diff, error: null }),
      (e: unknown) => live && setState({ diff: null, error: e instanceof Error ? e.message : 'Could not load the diff.' }),
    );
    return () => {
      live = false;
    };
  }, [sessionId, snapshotId, path, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** Why no lines are shown, or null when there are some. */
function notShown(file: ChangedFile, diff: FileDiff | null): string | null {
  if (file.skipped !== undefined) return `This file is not shown: ${file.skipped}.`;
  if (diff === null) return null;
  if (diff.binary) return 'Binary file: no diff is shown.';
  return diff.hunks.length === 0 ? `No textual change: the file is ${diff.status === 'renamed' ? 'only renamed' : 'unchanged in content'}.` : null;
}

export function ReviewFile(props: { sessionId: string; snapshot: SnapshotDetail; file: ChangedFile; risk: RiskState; comments: ReviewCommentsHook; decision: ReviewDecisionState | null }) {
  const { sessionId, snapshot, file, risk, comments, decision } = props;
  const { path } = file;
  const head = snapshot.headCommit;
  const ctx = useContext(ReviewContext);
  const { diff, error, retry } = useDiff(sessionId, snapshot.snapshotId, file);
  const riskFile = risk.report?.files.find((f) => f.path === path);
  const marks = useMemo(() => (riskFile === undefined ? new Map<string, RiskMark>() : riskMarks(riskFile)), [riskFile]);
  // Boxes left unfinished on this file open again with their text.
  const kept = useRef(Object.keys(readSession(sessionId).unfinished).flatMap((k) => readLineDraft(k) ?? []).filter((d) => d.path === path));
  const [boxes, setBoxes] = useState<readonly LineDraft[]>(kept.current.filter((d) => d.commit === head));
  // Text written on a line of another commit is never put on this one's line by itself: the reviewer moves it.
  const [old, setOld] = useState<readonly LineDraft[]>(kept.current.filter((d) => d.commit !== head));
  const [moving, setMoving] = useState<LineDraft | null>(null);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const focusCursor = useRef(false);
  const lines = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // A layout effect: one left over from an earlier render would put the focus on the line just left.
  useLayoutEffect(() => {
    if (!focusCursor.current) return;
    focusCursor.current = false;
    lines.current?.querySelector<HTMLElement>('[data-cursor="true"]')?.focus();
  }, [cursor]);

  const rows = diff?.hunks.flatMap((h) => h.lines) ?? [];
  const firstLine = rows.find((r) => lineNumber(r, 'head') !== undefined);
  const firstOld = rows.find((r) => lineNumber(r, 'base') !== undefined);
  const at: Cursor | null = cursor ?? (firstLine !== undefined ? { side: 'head', line: firstLine.newLine! } : firstOld !== undefined ? { side: 'base', line: firstOld.oldLine! } : null);
  const canComment = decision?.capability.line_comment.allowed === true;
  const closeBox = (d: LineDraft): void => setBoxes((b) => b.filter((x) => !same(x, d)));
  const dropOld = (d: LineDraft): void => {
    keepUnfinished(sessionId, lineDraftKey(d), '');
    setOld((o) => o.filter((x) => !same(x, d)));
    setMoving(null);
  };
  const pick = (side: LineDraft['side'], line: number): void => {
    setCursor({ side, line });
    if (!canComment) {
      ctx.announce(decision?.capability.line_comment.reason ?? 'Commenting is not available.');
      return;
    }
    const d = { side, line, commit: head, path };
    if (moving !== null) {
      const { unfinished } = readSession(sessionId);
      if (unfinished[lineDraftKey(d)] !== undefined || boxes.some((x) => same(x, d))) {
        ctx.announce('That line already has an unfinished comment. Pick another.');
        return;
      }
      keepUnfinished(sessionId, lineDraftKey(d), unfinished[lineDraftKey(moving)] ?? '');
      dropOld(moving);
    }
    setBoxes((b) => (b.some((x) => same(x, d)) ? b : [...b, d]));
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    const direction = KEYS[e.key];
    if (direction === undefined || at === null || !(e.target instanceof HTMLElement) || e.target.dataset['cursor'] !== 'true') return;
    e.preventDefault();
    focusCursor.current = true;
    setCursor(move(rows, at, direction));
  };

  const threadsAt = new Map<string, CommentThreadView[]>();
  for (const thread of threadsOf(comments.comments, decision?.capability ?? null)) {
    const a = commentsOf(thread)[0]?.anchor;
    if (a === null || a === undefined || a.path !== path) continue;
    const key = `${a.side}:${a.endLine}`;
    threadsAt.set(key, [...(threadsAt.get(key) ?? []), thread]);
  }
  const shows = (side: LineDraft['side'], line: number): boolean => rows.some((r) => lineNumber(r, side) === line);
  const lostThreads = diff === null ? [] : [...threadsAt].filter(([key]) => !shows(key.startsWith('head') ? 'head' : 'base', Number(key.split(':')[1]))).flatMap(([, list]) => list);

  const box = (d: LineDraft) => (
    <CommentBox
      key={lineDraftKey(d)}
      sessionId={sessionId}
      expectedHead={head}
      inputLabel={EXPANDED_LABELS.commentOn(d.line, d.side)}
      draftKey={lineDraftKey(d)}
      quiet={kept.current.some((k) => same(k, d))}
      build={(body) => ({ kind: 'comment', destination: 'line', body, anchor: { path, side: d.side, startLine: d.line, endLine: d.line, commit: head } })}
      onPosted={() => {
        closeBox(d);
        void comments.reload();
        ctx.announce('Comment posted');
      }}
      onCancel={() => closeBox(d)}
    />
  );
  const boxesAfter = (line: DiffLine) =>
    boxes
      .filter((d) => lineNumber(line, d.side) === d.line)
      .map((d) => (
        <tr class="comment-row" key={lineDraftKey(d)}>
          <td colSpan={5}>{box(d)}</td>
        </tr>
      ));
  const thread = (t: CommentThreadView) => (
    <CommentThread
      key={t.threadId}
      sessionId={sessionId}
      expectedHead={head}
      thread={t}
      keepDrafts
      {...(decision?.capability.reply.allowed === false ? { disabledReason: decision.capability.reply.reason ?? REVIEW_LABELS.outOfDate } : {})}
      onChanged={() => void comments.reload()}
    />
  );

  const isMust = riskFile?.effectiveClass === 'critical';
  const why = notShown(file, diff);
  const focusOverride = (): void => document.getElementById('override-class-button')?.focus();
  return (
    <article class="stack review-file" data-testid="review-file" aria-labelledby="review-file-name">
      <header class="stack">
        <h4 class="mono" id="review-file-name" tabIndex={-1}>{file.previousPath === undefined ? path : `${file.previousPath} → ${path}`}</h4>
        <div class="row">
          {riskFile !== undefined && <RiskBadge riskClass={riskFile.effectiveClass} />}
          <span class="muted">{`${file.status}, +${file.linesAdded} −${file.linesRemoved}`}</span>
          {riskFile !== undefined && risk.report?.canOverride.allowed === true && (
            <button
              type="button"
              class="link-button"
              id="override-class-button"
              data-testid="override-class-button"
              onClick={() => {
                dialog.current?.showModal();
                setTimeout(() => document.getElementById('override-class-select')?.focus(), 0);
              }}
            >
              Override class
            </button>
          )}
          {risk.report?.canOverride.allowed === false && <span class="muted" data-testid="override-unavailable">{risk.report.canOverride.reason}</span>}
        </div>
        {riskFile !== undefined && (
          <>
            <RiskReasons file={riskFile} />
            <OverrideState file={riskFile} />
            <OverrideDialog
              key={`${path}:${riskFile.effectiveClass}`}
              dialogRef={dialog}
              sessionId={sessionId}
              snapshotId={snapshot.snapshotId}
              file={riskFile}
              onClosed={focusOverride}
              onSaved={async (record) => {
                await risk.reload();
                ctx.announce(`Class changed from ${RISK_LABELS.class[riskFile.effectiveClass]} to ${RISK_LABELS.class[record.class]}`);
                setTimeout(focusOverride, 0);
              }}
            />
          </>
        )}
        <details>
          <summary>AI notes</summary>
          <FileExplanation sessionId={sessionId} path={path} />
        </details>
      </header>
      {lostThreads.length > 0 && <div data-testid="comments-off-diff">{lostThreads.map(thread)}</div>}
      {old.map((d) => (
        <OldDraft key={lineDraftKey(d)} sessionId={sessionId} draft={d} onDiscard={() => dropOld(d)}>
          {canComment && rows.length > 0 && (
            <button type="button" data-testid="old-draft-move" aria-pressed={moving !== null && same(moving, d)} onClick={() => setMoving(moving !== null && same(moving, d) ? null : d)}>
              {EXPANDED_LABELS.moveDraft}
            </button>
          )}
          {moving !== null && same(moving, d) && <span role="status">{EXPANDED_LABELS.movingDraft}</span>}
        </OldDraft>
      ))}
      <div class="review-panes" data-test={isMust ? 'true' : undefined}>
        {why !== null ? (
          <p class="muted" data-testid={`skipped-file-${path}`}>{why}</p>
        ) : (
          <AsyncRegion region="review-diff" label="the diff" {...(error !== null ? { state: 'failed' as const, reason: error, retry } : diff === null ? { state: 'loading' as const } : { state: 'loaded' as const })}>
            <div class="review-lines" ref={lines} onKeyDown={onKeyDown}>
              {decision !== null && <p class="muted">{canComment ? 'Pick a line number to comment on that line.' : decision.capability.line_comment.reason}</p>}
              {diff?.hunks.map((hunk, h) => (
                <div key={h} class="diff-hunk">
                  <table class="diff mono">
                    <caption class="muted diff-hunk-header">{`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`}</caption>
                    <tbody>
                      {hunk.lines.map((line, i) => (
                        <DiffRowWithThreads key={i} line={line} marks={marks} selection={null} cursor={at} onPick={pick} threads={threadsAt} render={thread} after={boxesAfter} />
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </AsyncRegion>
        )}
        {isMust && <MatchingTest sessionId={sessionId} snapshotId={snapshot.snapshotId} tests={matchingTests(path, snapshot.files)} />}
      </div>
    </article>
  );
}

/** Unfinished text written on another commit: shown as it was, to move or discard, never ready to post. */
export function OldDraft(props: { sessionId: string; draft: LineDraft; note?: string; onDiscard: () => void; children?: ComponentChildren }) {
  const { draft } = props;
  return (
    <div class="comment-box" data-testid="old-draft">
      <p class="muted">{`${props.note === undefined ? '' : `${props.note} `}${EXPANDED_LABELS.oldDraft(draft.line, draft.side, draft.commit)}`}</p>
      <p class="comment-body">{readSession(props.sessionId).unfinished[lineDraftKey(draft)] ?? ''}</p>
      <div class="comment-actions">
        {props.children}
        <button type="button" data-testid="old-draft-discard" onClick={props.onDiscard}>
          {EXPANDED_LABELS.discardDraft}
        </button>
      </div>
    </div>
  );
}

/** The change to the test with this file's name, to read beside it; or a plain statement that there is none. */
function MatchingTest(props: { sessionId: string; snapshotId: string; tests: readonly ChangedFile[] }) {
  const [test, ...others] = props.tests;
  const { diff, error, retry } = useDiff(props.sessionId, props.snapshotId, test);
  if (test === undefined) {
    return (
      <section class="stack matching-test" data-testid="matching-test" aria-label={EXPANDED_LABELS.noTest}>
        <h5>{EXPANDED_LABELS.noTest}</h5>
        <p class="muted">{EXPANDED_LABELS.noTestNote}</p>
      </section>
    );
  }
  const why = notShown(test, diff);
  return (
    <section class="stack matching-test" data-testid="matching-test" aria-labelledby="matching-test-heading">
      <h5 id="matching-test-heading">{`${EXPANDED_LABELS.matchingTest}: ${test.path}`}</h5>
      <p class="muted">
        {`${test.status}, +${test.linesAdded} −${test.linesRemoved}. ${EXPANDED_LABELS.matchedByName}`}
        {others.length > 0 && ` Also: ${others.map((t) => t.path).join(', ')}.`}
      </p>
      {why !== null ? (
        <p class="muted">{why}</p>
      ) : (
        <AsyncRegion region="matching-test" label="the test's diff" {...(error !== null ? { state: 'failed' as const, reason: error, retry } : diff === null ? { state: 'loading' as const } : { state: 'loaded' as const })}>
          <div class="diff-hunk" tabIndex={0} role="region" aria-label={`Changes to ${test.path}`}>
            <table class="diff mono">
              <tbody>
                {diff?.hunks.flatMap((h) => h.lines).map((line, i) => (
                  <tr key={i} class="diff-line" data-type={line.type}>
                    <td class="line-no">{line.oldLine ?? ''}</td>
                    <td class="line-no">{line.newLine ?? ''}</td>
                    <td class="mark">{line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' '}</td>
                    <td />
                    <td class="text">{line.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </AsyncRegion>
      )}
    </section>
  );
}
