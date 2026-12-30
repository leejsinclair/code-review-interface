// An open row on Home (specs/011-expanded-view): the files that matter first, each with its reasons, its diff and
// its matching test, and the reviewer's own actions. It is a review session like the full review's, so both show
// one state. Viewing a file never decides anything.

import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { sameCommit } from '../../core/commits.ts';
import type { SessionDetail, SnapshotDetail } from '../../contracts/http.ts';
import { createSession, getSnapshot, refreshSession } from '../api.ts';
import { ACTION_LABELS, EXPANDED_LABELS } from '../labels.ts';
import { allFlaggedViewed, approvalGaps, base, inScope, levelOf, lineDraftKey, linesOf, MANY_FILES, nextUnread, onFiles, plural, readingGroups, readLineDraft, sinceLines, SITTING_LINES, startScope, unfinishedComments, type LineDraft, type ScopeId } from '../state/reading.ts';
import { ReviewContext } from '../state/review-context.ts';
import { buildRoute } from '../state/routes.ts';
import type { TriageRow } from '../state/triage.ts';
import { useFileView } from '../state/use-file-view.ts';
import { useLiveSession } from '../state/use-live-session.ts';
import { useQuestions } from '../state/use-questions.ts';
import { useReviewComments } from '../state/use-review-comments.ts';
import { useReviewDecision } from '../state/use-review-decision.ts';
import { useRisk } from '../state/use-risk.ts';
import { keepInReview, keepUnfinished, readSession, watchComments } from '../state/view-state.ts';
import { PullNotes } from './ai-notes.tsx';
import { AsyncRegion } from './async-region.tsx';
import { LiveBanner } from './live-banner.tsx';
import { ReviewActions, type ApprovalCheck, type Decided, type KeyMap, type WriteStart } from './review-actions.tsx';
import { OldDraft, ReviewFile } from './review-file.tsx';
import { ReviewNav } from './review-nav.tsx';
import { SummariesProvider } from './summaries.tsx';

type Shared = {
  row: TriageRow;
  platformName: string;
  /** The session is open, or its commit or classes changed: the list reads it again. `head` is given when it was just read from the platform. */
  onChanged: (sessionId: string, head?: string) => void;
  onDecided: (decided: Decided) => void;
  onAsked: (mode: 'split' | 'hand', text: string) => void;
  /** The open review's own keys, for the list's one key handler. */
  keys: KeyMap;
  /** Opens this panel once the review is there. */
  start?: WriteStart | undefined;
  /** Buttons that put the row elsewhere in the list. */
  actions?: ComponentChildren;
  refresh?: ComponentChildren;
};
const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : 'The review could not be opened.');

/** Starts or resumes the session, then shows it. */
export function PullReview(props: Shared) {
  const { pull } = props.row;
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

  const refresh = (): void => {
    setBusy(true);
    refreshSession(sessionId).then(setDetail).catch(fail).finally(() => setBusy(false));
  };
  // The list knows of newer commits than this session has: opening the row reads them, so it starts on what changed.
  const listed = props.row.pull.headCommit;
  const [catchUp, setCatchUp] = useState(!props.created);
  useEffect(() => {
    if (!catchUp || detail === null || latest === undefined) return;
    if ((detail.headMoved || (listed !== undefined && !sameCommit(listed, latest.headCommit))) && !detail.readOnly && detail.repositoryAvailable) {
      setBusy(true);
      refreshSession(sessionId).then(setDetail).catch(fail).finally(() => {
        setBusy(false);
        setCatchUp(false);
      });
    } else setCatchUp(false);
  }, [detail === null]);

  if (gone) return <p class="notice" data-testid="session-unavailable">This session is no longer available; it may have been deleted. Close the row and open it again.</p>;
  if (detail === null) return <AsyncRegion region="pull-review" label="the review" {...(error === null ? { state: 'loading' as const } : { state: 'failed' as const, reason: error, retry: reconnect })} />;
  if (catchUp) return <AsyncRegion region="pull-review" label="the latest commits" state="loading" />;
  const reload = !detail.readOnly && detail.repositoryAvailable && (
    <button type="button" class={detail.headMoved ? 'button' : 'text-button'} data-testid="refresh-button" disabled={busy} onClick={refresh}>{detail.headMoved ? ACTION_LABELS.newCommitsRefresh : 'Refresh'}</button>
  );
  return (
    <ReviewContext.Provider value={value}>
      <div class="stack pull-review" data-testid="pull-review">
        <LiveBanner state={live} onReconnect={reconnect} />
        {error !== null && <p class="error" role="alert">{error}</p>}
        {detail.readOnly && <p class="notice">{`This pull request is ${detail.prStatus}.`}</p>}
        {!detail.repositoryAvailable && detail.repositoryReason !== undefined && <p class="muted">{detail.repositoryReason}</p>}
        {latest !== undefined && <OpenSnapshot key={latest.snapshotId} {...props} detail={detail} snapshotId={latest.snapshotId} refresh={reload} />}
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
  const { sessionId, snapshot, platformName, row, keys } = props;
  const { pull } = row;
  const head = snapshot.headCommit;
  const { since } = snapshot;
  const risk = useRisk(sessionId, snapshot.snapshotId);
  const unchanged = new Set(snapshot.files.filter((f) => f.since === undefined).map((f) => f.path));
  const { viewed, toggleViewed, setViewed } = useFileView(sessionId, head, since === undefined ? undefined : { head: since.headCommit, same: (path) => unchanged.has(path) });
  useEffect(() => {
    if (risk.report !== null) props.onChanged(sessionId);
  }, [risk.report?.revision]);
  const comments = useReviewComments(sessionId);
  const decision = useReviewDecision(sessionId).state;
  const questions = useQuestions(sessionId);
  const [picked, setPicked] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ScopeId | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => watchComments(() => redraw((n) => n + 1)), []);
  /** Unfinished comments on files these commits no longer change: no file here can show them. */
  const [stranded, setStranded] = useState<readonly LineDraft[]>(() => {
    // A comment written on another commit cannot be sent with this one: it goes back to being unfinished.
    for (const [key, text] of Object.entries(readSession(sessionId).review)) {
      if (readLineDraft(key)?.commit === head) continue;
      keepInReview(sessionId, key, null);
      keepUnfinished(sessionId, key, text);
    }
    return Object.keys(readSession(sessionId).unfinished).flatMap((k) => readLineDraft(k) ?? []).filter((d) => !snapshot.files.some((f) => f.path === d.path));
  });
  const approve = useRef<(() => void) | null>(null);
  const write = useRef<((start: WriteStart) => void) | null>(null);
  const moved = useRef(false);
  const shown = useRef<string | null>(null);

  const groups = readingGroups(snapshot.files, risk.report, viewed);
  const settled = risk.report !== null || risk.error !== null;
  const scope = chosen ?? startScope(groups);
  const scoped = inScope(groups, scope);
  // The first file is chosen once the classes are in, then only the reviewer (or Mark viewed) changes it.
  const first = nextUnread(scoped, viewed, null) ?? scoped[0] ?? groups[0]?.files[0];
  useEffect(() => {
    if (picked === null && settled && first !== undefined) {
      setPicked(first.path);
      setChosen(scope);
      shown.current = first.path;
    }
  }, [settled]);
  useEffect(() => {
    if (settled && props.start !== undefined) write.current?.(props.start);
  }, [settled, props.start]);
  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    // On the same file nothing may scroll: another button would slide under the pointer that just clicked.
    document.getElementById('review-file-name')?.focus({ preventScroll: shown.current === picked });
    shown.current = picked;
  }, [picked, viewed.size]);

  const current = snapshot.files.find((f) => f.path === picked);
  const at = scoped.findIndex((f) => f.path === picked);
  const next = nextUnread(scoped, viewed, picked);
  const goTo = (path: string): void => {
    moved.current = true;
    setPicked(path);
    if (path === picked) document.getElementById('review-file-name')?.focus();
  };
  const step = (by: 1 | -1): void => {
    const to = at < 0 ? scoped[0] : scoped[at + by];
    if (to !== undefined) goTo(to.path);
  };
  const choose = (to: ScopeId): void => {
    const files = inScope(groups, to);
    setChosen(to);
    const start = nextUnread(files, viewed, null) ?? files[0];
    if (start !== undefined && !files.some((f) => f.path === picked)) setPicked(start.path);
  };
  const isViewed = picked !== null && viewed.has(picked);
  const seen = scoped.filter((f) => viewed.has(f.path)).length;
  const scopeRead = scoped.length > 0 && seen === scoped.length;
  /** What is flagged and still unread once the scope itself is done. */
  const rest = inScope(groups, 'flagged').filter((f) => !viewed.has(f.path));
  const markViewed = (): void => {
    if (picked === null) return;
    moved.current = true;
    if (!isViewed) toggleViewed(picked);
    if (next !== undefined) setPicked(next.path);
  };
  const goOn = (): void => {
    setChosen('flagged');
    goTo(rest[0]!.path);
  };

  const saved = readSession(sessionId);
  const loose = unfinishedComments(Object.keys(saved.unfinished), comments.comments);
  const queued = Object.keys(saved.review).length;
  const check = (): ApprovalCheck | null => {
    const gaps = approvalGaps(pull.number, groups, risk.report, viewed, unfinishedComments(Object.keys(readSession(sessionId).unfinished), comments.comments));
    if (gaps === null) return null;
    const { first: path } = gaps;
    return { title: gaps.title, texts: gaps.texts, ...(path === undefined || !snapshot.files.some((f) => f.path === path) ? {} : { go: { label: EXPANDED_LABELS.goTo(base(path)), run: () => goTo(path) } }) };
  };
  const done = decision?.decision?.kind === 'approved' && !decision.decision.stale;
  const offer = scopeRead && rest.length === 0 && allFlaggedViewed(groups, risk.report) && !done && decision?.capability.approve.allowed === true;
  keys.current['v'] = scopeRead ? undefined : markViewed;
  keys.current['d'] = () => {
    const must = inScope(groups, 'must');
    const start = nextUnread(must, viewed, null) ?? must[0] ?? first;
    if (start === undefined) return;
    if (!scoped.some((f) => f.path === start.path)) setChosen('all');
    goTo(start.path);
  };

  const elsewhere = comments.comments.filter((c) => c.anchor === null || c.anchor === undefined || !snapshot.files.some((f) => f.path === c.anchor?.path)).length;
  const must = groups.find((g) => g.id === 'must');
  const mustLeft = must === undefined ? 0 : must.files.length - must.viewed;
  const tooLong = (must?.lines ?? 0) > SITTING_LINES;
  const split = (): void =>
    write.current?.({
      mode: 'split',
      text: `@${pull.author} ${tooLong ? `the files that must be reviewed are ${must!.lines.toLocaleString('en')} changed lines on their own` : `this changes ${snapshot.files.length.toLocaleString('en')} files`}. Could this be split so each part can be read in one go?`,
    });
  const count = (id: ScopeId): string => {
    const files = inScope(groups, id);
    return `${plural(files.length, 'file')}, ${plural(id === 'new' ? files.reduce((n, f) => n + sinceLines(f), 0) : linesOf(files), 'line')}`;
  };

  if (snapshot.files.length === 0) return <p class="muted">This pull request changes no files.</p>;
  if (!settled) return <AsyncRegion region="pull-review" label="the risk classes" state="loading" />;
  return (
    <SummariesProvider sessionId={sessionId} detail={props.detail}>
      <div class="review-top">
        <PullNotes sessionId={sessionId} snapshotId={snapshot.snapshotId} />
        <ul class="review-rules" data-testid="review-rules">
          {row.reasons.map((r) => (
            <li key={r.rule}>
              <span class="mono">{r.rule}</span> {r.text}
            </li>
          ))}
        </ul>
      </div>
      {since !== undefined && (
        <p class="review-since" data-testid="review-since">
          <strong>{`You looked at this ${agoText(since.takenAt)}, at ${since.headCommit.slice(0, 7)}.`}</strong>
          {` ${since.commits === null ? 'It has new commits since then.' : `${plural(since.commits, 'commit')} since then.`}`}
          {since.gone.length > 0 && ` No longer changed: ${since.gone.map(base).join(', ')}.`}
        </p>
      )}
      {risk.report === null && (
        <p class="muted" data-testid="review-unclassified">
          {`The risk classes could not be loaded: ${risk.error}`} <button type="button" onClick={risk.retry}>Retry</button>
        </p>
      )}
      {(risk.report?.ai.state === 'pending' || risk.report?.ai.state === 'running') && <p class="muted" role="status" data-testid="review-classifying">{EXPANDED_LABELS.classifying}</p>}
      <div class="review-scopes">
        <div class="segments" role="group" aria-label="Files to step through">
          {(['new', 'must', 'flagged', 'all'] as const).filter((id) => id !== 'new' || since !== undefined).map((id) => (
            <button key={id} type="button" data-testid={`scope-${id}`} aria-pressed={scope === id} disabled={inScope(groups, id).length === 0} onClick={() => choose(id)}>
              <strong>{EXPANDED_LABELS.scope[id]}</strong>
              {` ${count(id)}`}
            </button>
          ))}
        </div>
        <span data-testid="review-progress">{`Viewed ${seen} of ${scoped.length}`}</span>
        <span class="spacer" />
        {(tooLong || snapshot.files.length > MANY_FILES) && (
          <>
            <span data-testid="review-over">{tooLong ? EXPANDED_LABELS.overLines : EXPANDED_LABELS.overFiles(snapshot.files.length)}</span>
            {decision?.capability.comment.allowed === true && <button type="button" class="button" data-testid="ask-split" onClick={split}>{EXPANDED_LABELS.askSplit}</button>}
          </>
        )}
        {props.refresh}
      </div>
      <div class="reading">
        <ReviewNav groups={groups} scope={scope} scoped={scoped} files={snapshot.files} report={risk.report} viewed={viewed} picked={picked} onPick={goTo} onViewed={setViewed} />
        {current !== undefined && (
          <ReviewFile
            key={`${current.path}:${scope === 'new'}`}
            sessionId={sessionId}
            snapshot={snapshot}
            file={current}
            level={levelOf(groups, current.path)}
            risk={risk}
            comments={comments}
            decision={decision}
            questions={questions}
            canAsk={!props.detail.readOnly}
            sinceOnly={scope === 'new'}
            place={at < 0 ? EXPANDED_LABELS.outside : `${at + 1} of ${scoped.length}`}
            onStep={step}
            keys={keys}
            onMoved={(_from, to) => {
              // Moved out of what is being read: go on with what is.
              const stays = scope === 'all' || scope === 'new' || to === 'must' || (scope === 'flagged' && to === 'should');
              const onward = nextUnread(scoped, viewed, picked) ?? scoped.find((f) => f.path !== picked);
              if (!stays && onward !== undefined) goTo(onward.path);
              else setTimeout(() => document.getElementById('review-file-name')?.focus(), 0);
            }}
          >
            {(comment) => (
              <>
                {/* The second half of a double click counts for nothing on any of these. */}
                {!scopeRead && (
                  <button type="button" class="button primary" data-testid="mark-viewed" onClick={(e) => e.detail <= 1 && markViewed()}>
                    {next === undefined ? EXPANDED_LABELS.viewed : EXPANDED_LABELS.viewedNext} <kbd aria-hidden="true">V</kbd>
                  </button>
                )}
                {scopeRead && rest.length > 0 && (
                  <button type="button" class="button primary" data-testid="go-on" onClick={(e) => e.detail <= 1 && goOn()}>
                    {EXPANDED_LABELS.goOn(rest.length, EXPANDED_LABELS.level[levelOf(groups, rest[0]!.path)].toLowerCase())}
                  </button>
                )}
                {offer && (
                  <button type="button" class="button primary" data-testid="approve-now" onClick={(e) => e.detail <= 1 && approve.current?.()}>
                    {EXPANDED_LABELS.allViewed(queued)}
                  </button>
                )}
                {scopeRead && rest.length === 0 && !offer && <strong>{EXPANDED_LABELS.allRead}</strong>}
                {comment}
                {isViewed && (
                  <button type="button" class="text-button" data-testid="unview" onClick={() => picked !== null && toggleViewed(picked)}>
                    {EXPANDED_LABELS.unview}
                  </button>
                )}
                {!scopeRead && <span class="muted" data-testid="up-next">{next === undefined ? EXPANDED_LABELS.lastOne : `Next: ${base(next.path)}, ${EXPANDED_LABELS.level[levelOf(groups, next.path)].toLowerCase()}`}</span>}
              </>
            )}
          </ReviewFile>
        )}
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
      <ReviewActions
        sessionId={sessionId}
        expectedHead={head}
        platformName={platformName}
        fullReview={buildRoute({ name: 'overview', sessionId })}
        queued={queued}
        check={check}
        approveRef={approve}
        writeRef={write}
        keys={keys}
        onCommented={() => void comments.reload()}
        onDecided={props.onDecided}
        onAsked={props.onAsked}
        note={done ? '' : [
          loose.length > 0 ? `${plural(loose.length, 'unfinished comment')} kept${onFiles(loose)}.` : '',
          queued > 0 ? `${plural(queued, 'comment')} in your review, not sent yet.` : '',
          mustLeft > 0 ? `${plural(mustLeft, 'must file')} not viewed yet.` : '',
        ].filter((t) => t !== '').join(' ')}
      >
        {props.actions}
      </ReviewActions>
    </SummariesProvider>
  );
}

/** "today", "yesterday" or "3 days ago", by the reviewer's own calendar. */
function agoText(iso: string): string {
  const day = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(Date.now()) - day(Date.parse(iso))) / 86_400_000);
  return days <= 0 ? 'earlier today' : days === 1 ? 'yesterday' : `${days} days ago`;
}
