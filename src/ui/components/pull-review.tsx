// An open row on Home (specs/011-expanded-view): the files that matter first, each with its reasons, its diff and
// its matching test, and the reviewer's own actions. It is a review session like the full review's, so both show
// one state. Viewing a file never decides anything.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PullSummary, SessionDetail, SnapshotDetail } from '../../contracts/http.ts';
import { createSession, getSnapshot, refreshSession } from '../api.ts';
import { ACTION_LABELS, EXPANDED_LABELS } from '../labels.ts';
import { allFlaggedViewed, approvalGaps, lineDraftKey, nextUnread, readingGroups, readLineDraft, unfinishedPaths, type LineDraft, type ReadingId } from '../state/reading.ts';
import { ReviewContext } from '../state/review-context.ts';
import { buildRoute } from '../state/routes.ts';
import { useFileView } from '../state/use-file-view.ts';
import { useLiveSession } from '../state/use-live-session.ts';
import { useReviewComments } from '../state/use-review-comments.ts';
import { useReviewDecision } from '../state/use-review-decision.ts';
import { useRisk } from '../state/use-risk.ts';
import { keepUnfinished, readSession } from '../state/view-state.ts';
import { AsyncRegion } from './async-region.tsx';
import { DecisionPanel, type ApprovalCheck, type Decided } from './decision-panel.tsx';
import { LiveBanner } from './live-banner.tsx';
import { OldDraft, ReviewFile } from './review-file.tsx';
import { SummariesProvider } from './summaries.tsx';

type Shared = {
  platformName: string;
  /** The session is open, or its commit or classes changed: the list reads it again. `head` is given when it was just read from the platform. */
  onChanged: (sessionId: string, head?: string) => void;
  onDecided: (decided: Decided) => void;
};
const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : 'The review could not be opened.');
const base = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Starts or resumes the session, then shows it. */
export function PullReview(props: Shared & { pull: PullSummary }) {
  const { pull } = props;
  const [sessionId, setSessionId] = useState<string | null>(pull.sessionId ?? null);
  const created = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (sessionId !== null) return undefined;
    let live = true;
    setError(null);
    createSession(pull.repository, pull.number).then(
      (d) => {
        if (!live) return;
        created.current = true;
        setSessionId(d.sessionId);
      },
      (e: unknown) => live && setError(reasonOf(e)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  if (error !== null) return <AsyncRegion region="pull-review" label="the review" state="failed" reason={error} retry={() => setAttempt((n) => n + 1)} />;
  if (sessionId === null) return <AsyncRegion region="pull-review" label="the review" state="loading" />;
  return <OpenSession {...props} sessionId={sessionId} created={created.current} />;
}

function OpenSession(props: Shared & { sessionId: string; created: boolean }) {
  const { sessionId } = props;
  const { detail, setDetail, gone, error, fail, live, reconnect, value } = useLiveSession(sessionId);
  const [busy, setBusy] = useState(false);
  const latest = detail?.snapshots.at(-1);
  // Once open, and again after new commits are loaded. A snapshot kept from an earlier visit can be older than the
  // list, so only one taken while the row is open says what the head is.
  const fresh = useRef(props.created);
  useEffect(() => {
    if (latest === undefined) return;
    props.onChanged(sessionId, fresh.current ? latest.headCommit : undefined);
    fresh.current = true;
  }, [latest?.snapshotId]);

  if (gone) return <p class="notice" data-testid="session-unavailable">This session is no longer available; it may have been deleted. Close the row and open it again.</p>;
  if (detail === null) return <AsyncRegion region="pull-review" label="the review" {...(error === null ? { state: 'loading' as const } : { state: 'failed' as const, reason: error, retry: reconnect })} />;
  const refresh = (): void => {
    setBusy(true);
    refreshSession(sessionId).then(setDetail).catch(fail).finally(() => setBusy(false));
  };
  return (
    <ReviewContext.Provider value={value}>
      <div class="stack pull-review" data-testid="pull-review">
        <LiveBanner state={live} onReconnect={reconnect} />
        <p class="row pull-review-head">
          <a href={buildRoute({ name: 'overview', sessionId })} data-testid="open-full-review">{EXPANDED_LABELS.fullReview}</a>
          {latest !== undefined && <span class="muted">{`Head ${latest.headCommit.slice(0, 7)}`}</span>}
          {!detail.readOnly && detail.repositoryAvailable && (
            <button type="button" data-testid="refresh-button" disabled={busy} onClick={refresh}>{detail.headMoved ? ACTION_LABELS.newCommitsRefresh : 'Refresh'}</button>
          )}
        </p>
        {error !== null && <p class="error" role="alert">{error}</p>}
        {detail.readOnly && <p class="notice">{`This pull request is ${detail.prStatus}.`}</p>}
        {!detail.repositoryAvailable && detail.repositoryReason !== undefined && <p class="muted">{detail.repositoryReason}</p>}
        {latest !== undefined && <OpenSnapshot key={latest.snapshotId} {...props} detail={detail} snapshotId={latest.snapshotId} />}
      </div>
    </ReviewContext.Provider>
  );
}

function OpenSnapshot(props: Shared & { sessionId: string; detail: SessionDetail; snapshotId: string }) {
  const { sessionId, snapshotId } = props;
  const [snapshot, setSnapshot] = useState<SnapshotDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    getSnapshot(sessionId, snapshotId).then(
      (s) => live && setSnapshot(s),
      (e: unknown) => live && setError(reasonOf(e)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  if (error !== null) return <AsyncRegion region="pull-review" label="the changed files" state="failed" reason={error} retry={() => setAttempt((n) => n + 1)} />;
  if (snapshot === null) return <AsyncRegion region="pull-review" label="the changed files" state="loading" />;
  return <Reading {...props} snapshot={snapshot} />;
}

function Reading(props: Shared & { sessionId: string; detail: SessionDetail; snapshot: SnapshotDetail }) {
  const { sessionId, snapshot, platformName } = props;
  const head = snapshot.headCommit;
  const risk = useRisk(sessionId, snapshot.snapshotId);
  const { viewed, toggleViewed } = useFileView(sessionId, head);
  useEffect(() => {
    if (risk.report !== null) props.onChanged(sessionId);
  }, [risk.report?.revision]);
  const comments = useReviewComments(sessionId);
  const decision = useReviewDecision(sessionId).state;
  const [picked, setPicked] = useState<string | null>(null);
  /** Unfinished comments on files these commits no longer change: no file here can show them. */
  const [stranded, setStranded] = useState<readonly LineDraft[]>(() => Object.keys(readSession(sessionId).unfinished).flatMap((k) => readLineDraft(k) ?? []).filter((d) => !snapshot.files.some((f) => f.path === d.path)));
  const [opened, setOpened] = useState<Partial<Record<ReadingId, boolean>>>({});
  const approve = useRef<(() => void) | null>(null);
  const moved = useRef(false);
  const shown = useRef<string | null>(null);

  const groups = readingGroups(snapshot.files, risk.report, viewed);
  const settled = risk.report !== null || risk.error !== null;
  // The first file is chosen once the classes are in, then only the reviewer (or Next) changes it.
  const first = nextUnread(groups, viewed, null) ?? groups[0]?.files[0];
  useEffect(() => {
    if (picked === null && settled && first !== undefined) setPicked(first.path);
    if (picked === null) shown.current = first?.path ?? null;
  }, [settled]);
  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    // On the same file nothing may scroll: another button would slide under the pointer that just clicked.
    document.getElementById('review-file-name')?.focus({ preventScroll: shown.current === picked });
    shown.current = picked;
  }, [picked, viewed.size]);

  const current = snapshot.files.find((f) => f.path === picked);
  const next = picked === null ? undefined : nextUnread(groups, viewed, picked);
  // Marking the last flagged file viewed stays on it: the rest is the reviewer's choice.
  const inRest = (path: string | undefined): boolean => groups.some((g) => g.id === 'rest' && g.files.some((f) => f.path === path));
  const follow = next !== undefined && (!inRest(next.path) || inRest(picked ?? undefined));
  const goTo = (path: string): void => {
    moved.current = true;
    setPicked(path);
    if (path === picked) document.getElementById('review-file-name')?.focus();
  };
  const markViewed = (): void => {
    if (picked === null) return;
    moved.current = true;
    toggleViewed(picked);
    if (follow && !viewed.has(picked)) setPicked(next.path);
  };
  const check = (): ApprovalCheck | null => {
    const gaps = approvalGaps(groups, risk.report, viewed, unfinishedPaths(Object.keys(readSession(sessionId).unfinished), comments.comments));
    if (gaps === null) return null;
    const { first: path } = gaps;
    return { texts: gaps.texts, ...(path === undefined || !snapshot.files.some((f) => f.path === path) ? {} : { go: { label: EXPANDED_LABELS.goTo(base(path)), run: () => goTo(path) } }) };
  };
  const done = decision?.decision?.kind === 'approved' && !decision.decision.stale;
  const offer = allFlaggedViewed(groups, risk.report) && !done && decision?.capability.approve.allowed === true;
  const isViewed = picked !== null && viewed.has(picked);
  const elsewhere = comments.comments.filter((c) => c.anchor === null || c.anchor === undefined || !snapshot.files.some((f) => f.path === c.anchor?.path)).length;

  if (snapshot.files.length === 0) return <p class="muted">This pull request changes no files.</p>;
  if (!settled) return <AsyncRegion region="pull-review" label="the risk classes" state="loading" />;
  return (
    <SummariesProvider sessionId={sessionId} detail={props.detail}>
      {risk.report === null && (
        <p class="muted" data-testid="review-unclassified">
          {`The risk classes could not be loaded: ${risk.error}`} <button type="button" onClick={risk.retry}>Retry</button>
        </p>
      )}
      {(risk.report?.ai.state === 'pending' || risk.report?.ai.state === 'running') && <p class="muted" role="status" data-testid="review-classifying">{EXPANDED_LABELS.classifying}</p>}
      <div class="reading">
        <nav aria-label="Files in reading order" data-testid="reading-order">
          {groups.map((g) => {
            const isOpen = opened[g.id] ?? (g.id !== 'rest' || groups.length === 1 || g.files.some((f) => f.path === picked));
            return (
              <section key={g.id} data-testid={`reading-${g.id}`}>
                <button type="button" class="reading-group" aria-expanded={isOpen} onClick={() => setOpened((o) => ({ ...o, [g.id]: !isOpen }))}>
                  <strong>{EXPANDED_LABELS.group[g.id]}</strong>
                  <span class="muted">{`${g.viewed} of ${g.files.length} viewed, ${g.lines.toLocaleString('en')} ${g.lines === 1 ? 'line' : 'lines'}`}</span>
                </button>
                {isOpen && (
                  <ul class="list">
                    {g.files.map((f) => (
                      <li key={f.path}>
                        <button type="button" data-testid={`reading-file-${f.path}`} title={f.path} aria-current={f.path === picked ? 'true' : undefined} onClick={() => goTo(f.path)}>
                          <span class="reading-name">{base(f.path)}</span>
                          <span class="muted">{`+${f.linesAdded} −${f.linesRemoved}${viewed.has(f.path) ? ' · Viewed' : ''}`}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </nav>
        <div class="reading-main">
          {current !== undefined && (
            <ReviewFile
              key={current.path}
              sessionId={sessionId}
              snapshot={snapshot}
              file={current}
              risk={risk}
              comments={comments}
              decision={decision}
            />
          )}
          <div class="row reading-actions">
            <button type="button" class={offer ? undefined : 'button primary'} data-testid="mark-viewed" onClick={(e) => e.detail <= 1 && markViewed()}>
              {isViewed ? EXPANDED_LABELS.unview : !follow ? EXPANDED_LABELS.viewed : EXPANDED_LABELS.viewedNext}
            </button>
            {isViewed && next !== undefined && (
              <button type="button" data-testid="next-unread" onClick={() => goTo(next.path)}>
                {EXPANDED_LABELS.nextUnread}
              </button>
            )}
            {next !== undefined && <span class="muted">{`Next: ${base(next.path)}`}</span>}
          </div>
          {/* The second half of a double click counts for nothing on either button. */}
          {offer && (
            <div class="row reading-approve">
              <button type="button" class="button primary" data-testid="approve-now" onClick={(e) => e.detail <= 1 && approve.current?.()}>
                {EXPANDED_LABELS.allViewed}
              </button>
              <span class="muted">{EXPANDED_LABELS.approveNote(head, platformName)}</span>
            </div>
          )}
        </div>
      </div>
      {comments.error !== null && <p class="error" role="alert">{comments.error}</p>}
      {stranded.map((d) => (
        <OldDraft
          key={lineDraftKey(d)}
          sessionId={sessionId}
          draft={d}
          note={EXPANDED_LABELS.draftFileGone(d.path)}
          onDiscard={() => {
            keepUnfinished(sessionId, lineDraftKey(d), '');
            setStranded((s) => s.filter((x) => x !== d));
          }}
        />
      ))}
      {elsewhere > 0 && <p class="muted" data-testid="other-comments">{EXPANDED_LABELS.otherComments(elsewhere)}</p>}
      <DecisionPanel
        sessionId={sessionId}
        expectedHead={head}
        check={check}
        approveRef={approve}
        onCommented={() => void comments.reload()}
        onDecided={props.onDecided}
      />
    </SummariesProvider>
  );
}
