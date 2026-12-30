// One file of an open row on Home (specs/011-expanded-view): why it has its class, a way to correct that class, the
// diff with comments on its lines, and the matching test beside a Critical file. All code is text.

import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ChangedFile, DiffLine, FileDiff, ReviewDecisionState, SnapshotDetail } from '../../contracts/http.ts';
import { getFileDiff } from '../api.ts';
import { EXPANDED_LABELS, REVIEW_LABELS, RISK_LABELS } from '../labels.ts';
import { base, lineDraftKey, matchingTests, plural, readLineDraft, trimHunks, whyOf, type LevelId, type LineDraft } from '../state/reading.ts';
import { ReviewContext } from '../state/review-context.ts';
import { riskMarks, type RiskMark } from '../state/risk-links.ts';
import { lineNumber } from '../state/selection.ts';
import type { QuestionsState } from '../state/use-questions.ts';
import { commentsOf, threadsOf, type CommentThreadView, type ReviewCommentsHook } from '../state/use-review-comments.ts';
import type { RiskState } from '../state/use-risk.ts';
import { keepInReview, keepUnfinished, readSession } from '../state/view-state.ts';
import { FileNotes } from './ai-notes.tsx';
import { AsyncRegion } from './async-region.tsx';
import { CommentBox } from './comment-box.tsx';
import { CommentThread } from './comment-thread.tsx';
import { LevelPanel } from './level-panel.tsx';
import { OverrideState } from './override-dialog.tsx';
import { lineAction, type KeyMap } from './review-actions.tsx';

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

const lineKey = (side: LineDraft['side'], line: number): string => `${side}:${line}`;
/** The side and number a row is picked and commented by: a removed line has only an old number. */
const spotOf = (r: DiffLine): { side: LineDraft['side']; line: number } | null =>
  r.type === 'remove' ? (r.oldLine === undefined ? null : { side: 'base', line: r.oldLine }) : r.newLine === undefined ? null : { side: 'head', line: r.newLine };
const SIGN = { add: '+', remove: '−', context: ' ' } as const;
const KIND = { add: 'added', remove: 'removed', context: 'unchanged' } as const;
const kindOf = (type: string): keyof typeof SIGN => (type === 'add' || type === 'remove' ? type : 'context');

export function ReviewFile(props: {
  sessionId: string;
  snapshot: SnapshotDetail;
  file: ChangedFile;
  level: LevelId;
  risk: RiskState;
  comments: ReviewCommentsHook;
  decision: ReviewDecisionState | null;
  questions: QuestionsState;
  canAsk: boolean;
  /** Show only what changed since the reviewer last looked. */
  sinceOnly: boolean;
  /** "2 of 6". */
  place: string;
  onStep: (by: 1 | -1) => void;
  keys: KeyMap;
  onMoved: (from: LevelId, to: LevelId) => void;
  /** The buttons and note at the bottom left. */
  children: (comment: ComponentChildren) => ComponentChildren;
}) {
  const { sessionId, snapshot, file, level, risk, comments, decision, keys } = props;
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
  const [cursor, setCursor] = useState<number | null>(null);
  const [leveling, setLeveling] = useState(false);
  const focusCursor = useRef(false);
  const lines = useRef<HTMLDivElement>(null);
  const levelButton = useRef<HTMLButtonElement>(null);
  // A layout effect: one left over from an earlier render would put the focus on the line just left.
  useLayoutEffect(() => {
    if (!focusCursor.current) return;
    focusCursor.current = false;
    lines.current?.querySelector<HTMLElement>('[data-cursor="true"]')?.focus();
  }, [cursor]);

  const queued = Object.entries(readSession(sessionId).review).flatMap(([key, text]) => {
    const d = readLineDraft(key);
    return d === null || d.path !== path ? [] : [{ key, text, d }];
  });
  const threadsAt = new Map<string, CommentThreadView[]>();
  for (const thread of threadsOf(comments.comments, decision?.capability ?? null)) {
    const a = commentsOf(thread)[0]?.anchor;
    if (a === null || a === undefined || a.path !== path) continue;
    const key = lineKey(a.side, a.endLine);
    threadsAt.set(key, [...(threadsAt.get(key) ?? []), thread]);
  }
  const has = (r: DiffLine, side: LineDraft['side'], line: number): boolean => lineNumber(r, side) === line || (side === 'base' && r.oldLine === line);
  const threadsOn = (r: DiffLine): CommentThreadView[] => [...(r.newLine === undefined ? [] : (threadsAt.get(lineKey('head', r.newLine)) ?? [])), ...(r.oldLine === undefined ? [] : (threadsAt.get(lineKey('base', r.oldLine)) ?? []))];

  const fresh = props.sinceOnly && file.since !== undefined && file.since.isNew !== true ? new Set(file.since.lines.map((l) => lineKey(l.side, l.line))) : null;
  const written = (r: DiffLine): boolean => threadsOn(r).length > 0 || boxes.some((d) => has(r, d.side, d.line)) || queued.some((q) => has(r, q.d.side, q.d.line));
  const hunks = diff === null ? [] : fresh === null ? diff.hunks : trimHunks(diff.hunks, (r) => {
    const spot = spotOf(r);
    return (r.type !== 'context' && spot !== null && fresh.has(lineKey(spot.side, spot.line))) || written(r);
  });
  const rows = hunks.flatMap((h) => h.lines);
  const pickable = rows.flatMap((r) => spotOf(r) ?? []);
  const at = cursor !== null && cursor < pickable.length ? cursor : 0;
  const canComment = decision?.capability.line_comment.allowed === true;
  const all = diff?.hunks.flatMap((h) => h.lines) ?? [];
  const lostThreads = diff === null ? [] : [...threadsAt].filter(([key]) => !all.some((r) => has(r, key.startsWith('head') ? 'head' : 'base', Number(key.split(':')[1])))).flatMap(([, list]) => list);

  const closeBox = (d: LineDraft): void => setBoxes((b) => b.filter((x) => !same(x, d)));
  const dropOld = (d: LineDraft): void => {
    keepUnfinished(sessionId, lineDraftKey(d), '');
    setOld((o) => o.filter((x) => !same(x, d)));
    setMoving(null);
  };
  const pick = (index: number): void => {
    const spot = pickable[index];
    if (spot === undefined) return;
    setCursor(index);
    if (!canComment) {
      ctx.announce(decision?.capability.line_comment.reason ?? 'Commenting is not available.');
      return;
    }
    const d = { ...spot, commit: head, path };
    if (moving !== null) {
      const { unfinished } = readSession(sessionId);
      if (unfinished[lineDraftKey(d)] !== undefined || boxes.some((x) => same(x, d))) {
        ctx.announce('That line already has an unfinished comment. Pick another.');
        return;
      }
      keepUnfinished(sessionId, lineDraftKey(d), unfinished[lineDraftKey(moving)] ?? '');
      dropOld(moving);
    }
    if (boxes.some((x) => same(x, d))) lines.current?.querySelector<HTMLElement>(`[data-line="${lineKey(d.side, d.line)}"] ~ .review-note textarea`)?.focus();
    else setBoxes((b) => [...b, d]);
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !(e.target instanceof HTMLElement) || e.target.dataset['cursor'] !== 'true') return;
    e.preventDefault();
    focusCursor.current = true;
    setCursor(Math.min(pickable.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1))));
  };
  /** The line in use, else the first one a rule or the AI marked, else the first change. */
  const commentHere = (): void => {
    const marked = pickable.findIndex((s) => marks.has(lineKey(s.side, s.line)));
    const changed = rows.filter((r) => spotOf(r) !== null).findIndex((r) => r.type !== 'context');
    pick(cursor !== null ? at : marked >= 0 ? marked : Math.max(0, changed));
  };
  const canMove = riskFile !== undefined && risk.report?.canOverride.allowed === true;
  Object.assign(keys.current, {
    c: rows.length > 0 && canComment ? commentHere : undefined,
    o: canMove ? () => setLeveling((v) => !v) : undefined,
    n: () => props.onStep(1),
    p: () => props.onStep(-1),
  });

  const box = (d: LineDraft) => (
    <CommentBox
      key={lineDraftKey(d)}
      sessionId={sessionId}
      expectedHead={head}
      inputLabel={EXPANDED_LABELS.commentOn(d.line, d.side)}
      submitLabel={EXPANDED_LABELS.postNow}
      draftKey={lineDraftKey(d)}
      quiet={kept.current.some((k) => same(k, d))}
      build={(body) => lineAction(d, body)}
      onAdd={(text) => {
        const key = lineDraftKey(d);
        const waiting = readSession(sessionId).review[key];
        keepInReview(sessionId, key, waiting === undefined ? text : `${waiting}\n\n${text}`);
        closeBox(d);
        ctx.announce('Added to your review. It is sent with your decision.');
      }}
      onPosted={() => {
        closeBox(d);
        void comments.reload();
        ctx.announce('Comment posted');
      }}
      onCancel={() => closeBox(d)}
    />
  );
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
  let index = -1;
  const row = (r: DiffLine, i: number) => {
    const spot = spotOf(r);
    if (spot !== null) index += 1;
    const mine = index;
    const kind = kindOf(r.type);
    const mark = spot === null ? undefined : marks.get(lineKey(spot.side, spot.line));
    const isCursor = spot !== null && mine === at;
    return (
      <div key={i} class="review-line-group">
        <div class="review-line" data-type={r.type} data-marked={mark === undefined ? undefined : 'true'} {...(spot === null ? {} : { 'data-testid': `diff-line-${spot.side}-${spot.line}`, 'data-line': lineKey(spot.side, spot.line) })}>
          {spot === null ? (
            <span class="review-line-no" />
          ) : (
            <button type="button" class="review-line-no" title="Comment on this line" tabIndex={isCursor ? 0 : -1} data-cursor={isCursor ? 'true' : undefined} aria-label={`Comment on ${spot.side === 'head' ? 'new' : 'old'} line ${spot.line}, ${KIND[kind]}`} onClick={() => pick(mine)}>
              <span class="review-line-n">{spot.line}</span>
              <span class="review-line-plus" aria-hidden="true">+</span>
            </button>
          )}
          <span class="review-line-text">
            {`${SIGN[kind]} ${r.text}`}
            {mark !== undefined && <span class="review-line-tag" title={mark.label}>{mark.label.split(':')[0]}</span>}
          </span>
        </div>
        {threadsOn(r).map((t) => <div class="review-note" key={t.threadId}>{thread(t)}</div>)}
        {queued.filter((q) => has(r, q.d.side, q.d.line)).map((q) => (
          <div class="review-note review-queued" key={q.key} data-testid="queued-comment">
            <p class="review-queued-head">
              <span>{EXPANDED_LABELS.inReview}</span>
              <button
                type="button"
                class="text-button"
                data-testid="queued-delete"
                onClick={() => {
                  keepInReview(sessionId, q.key, null);
                          }}
              >
                {EXPANDED_LABELS.removeFromReview}
              </button>
            </p>
            <p class="comment-body">{q.text}</p>
          </div>
        ))}
        {boxes.filter((d) => has(r, d.side, d.line)).map((d) => <div class="review-note" key={lineDraftKey(d)}>{box(d)}</div>)}
      </div>
    );
  };

  const isMust = level === 'must';
  const why = notShown(file, diff);
  const applied = riskFile?.override?.applies === true;
  const closeLevel = (): void => {
    setLeveling(false);
    setTimeout(() => levelButton.current?.focus(), 0);
  };
  return (
    <article class="review-file" data-testid="review-file" aria-labelledby="review-file-name">
      <header class="review-file-head">
        <div class="review-file-title">
          <h4 class="mono" id="review-file-name" tabIndex={-1}>{file.previousPath === undefined ? path : `${file.previousPath} → ${path}`}</h4>
          <span class="muted" data-testid="review-file-why">
            {`${EXPANDED_LABELS.level[level]}${riskFile === undefined ? '' : `, ${RISK_LABELS.class[riskFile.effectiveClass]}`}${!applied && file.repeats?.differs === true && level === 'should' && riskFile?.effectiveClass !== 'elevated' ? `, ${EXPANDED_LABELS.differs}` : ''}. ${whyOf(riskFile)}`}
          </span>
        </div>
        {canMove && (
          <button ref={levelButton} type="button" class="button" data-testid="change-level" aria-expanded={leveling} onClick={() => (leveling ? closeLevel() : setLeveling(true))}>
            {isMust ? EXPANDED_LABELS.notMust : EXPANDED_LABELS.changeLevel} <kbd aria-hidden="true">O</kbd>
          </button>
        )}
        <span class="muted" data-testid="review-place">{props.place}</span>
        <button type="button" class="button" data-testid="previous-file" onClick={() => props.onStep(-1)}>
          {EXPANDED_LABELS.previous} <kbd aria-hidden="true">P</kbd>
        </button>
        <button type="button" class="button" data-testid="next-file" onClick={() => props.onStep(1)}>
          {EXPANDED_LABELS.next} <kbd aria-hidden="true">N</kbd>
        </button>
      </header>
      {leveling && riskFile !== undefined && (
        <LevelPanel
          sessionId={sessionId}
          snapshotId={snapshot.snapshotId}
          file={riskFile}
          level={level}
          onClose={closeLevel}
          onSaved={async (_record, to) => {
            setLeveling(false);
            await risk.reload();
            ctx.announce(`Moved ${base(path)} from ${EXPANDED_LABELS.level[level]} to ${EXPANDED_LABELS.level[to]}`);
            props.onMoved(level, to);
          }}
        />
      )}
      {(riskFile?.override !== undefined || risk.report?.canOverride.allowed === false) && (
        <div class="review-file-note">
          {riskFile?.override !== undefined && <OverrideState file={riskFile} />}
          {risk.report?.canOverride.allowed === false && <p class="muted" data-testid="override-unavailable">{risk.report.canOverride.reason}</p>}
        </div>
      )}
      <FileNotes sessionId={sessionId} snapshotId={snapshot.snapshotId} path={path} questions={props.questions} canAsk={props.canAsk} />
      {lostThreads.length > 0 && <div class="review-file-note" data-testid="comments-off-diff">{lostThreads.map(thread)}</div>}
      {old.length > 0 && (
        <div class="review-file-note">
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
        </div>
      )}
      <div class="review-panes" data-test={isMust ? 'true' : undefined}>
        <div class="review-code">
          {fresh !== null && <p class="muted" data-testid="only-since">{EXPANDED_LABELS.onlySince}</p>}
          {fresh !== null && (file.since?.dropped ?? 0) > 0 && <p class="muted" data-testid="since-dropped">{`${plural(file.since!.dropped, 'line')} that ${file.since!.dropped === 1 ? 'was' : 'were'} in this change before ${file.since!.dropped === 1 ? 'is' : 'are'} not in it any more.`}</p>}
          {why !== null ? (
            <p class="muted" data-testid={`skipped-file-${path}`}>{why}</p>
          ) : (
            <AsyncRegion region="review-diff" label="the diff" {...(error !== null ? { state: 'failed' as const, reason: error, retry } : diff === null ? { state: 'loading' as const } : { state: 'loaded' as const })}>
              {decision !== null && !canComment && <p class="muted">{decision.capability.line_comment.reason}</p>}
              <div class="review-lines mono" ref={lines} role="group" aria-label={`Changes to ${path}`} onKeyDown={onKeyDown}>
                {hunks.map((hunk, h) => (
                  <div key={h}>
                    <div class="review-hunk muted">{fresh === null ? `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@` : `@@ ${spotOf(hunk.lines[0]!)?.side === 'base' ? 'old line' : 'line'} ${spotOf(hunk.lines[0]!)?.line ?? ''} @@`}</div>
                    {hunk.lines.map(row)}
                  </div>
                ))}
              </div>
            </AsyncRegion>
          )}
        </div>
        {isMust && <MatchingTest sessionId={sessionId} snapshotId={snapshot.snapshotId} tests={matchingTests(path, snapshot.files)} />}
      </div>
      <footer class="review-file-foot">
        {props.children(
          rows.length > 0 && canComment && (
            <button type="button" class="button" data-testid="comment-file" onClick={commentHere}>
              {EXPANDED_LABELS.commentFile} <kbd aria-hidden="true">C</kbd>
            </button>
          ),
        )}
      </footer>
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
      <section class="matching-test" data-testid="matching-test" aria-label={EXPANDED_LABELS.noTest}>
        <h5>{EXPANDED_LABELS.noTest}</h5>
        <p class="muted">{EXPANDED_LABELS.noTestNote}</p>
      </section>
    );
  }
  const why = notShown(test, diff);
  return (
    <section class="matching-test" data-testid="matching-test" aria-labelledby="matching-test-heading">
      <h5 id="matching-test-heading" title={test.path}>{`${EXPANDED_LABELS.matchingTest}: ${base(test.path)}`}</h5>
      <p class="muted">
        {`+${test.linesAdded} −${test.linesRemoved}, ${EXPANDED_LABELS.matchedByName}`}
        {others.length > 0 && ` Also: ${others.map((t) => t.path).join(', ')}.`}
      </p>
      {why !== null ? (
        <p class="muted">{why}</p>
      ) : (
        <AsyncRegion region="matching-test" label="the test's diff" {...(error !== null ? { state: 'failed' as const, reason: error, retry } : diff === null ? { state: 'loading' as const } : { state: 'loaded' as const })}>
          <div class="review-lines mono" tabIndex={0} role="region" aria-label={`Changes to ${test.path}`}>
            {diff?.hunks.map((h, n) => (
              <div key={n}>
                <div class="review-hunk muted">{`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`}</div>
                {h.lines.map((line, i) => (
                  <div key={i} class="review-line" data-type={line.type}>
                    <span class="review-line-text">{`${SIGN[kindOf(line.type)]} ${line.text}`}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </AsyncRegion>
      )}
    </section>
  );
}
