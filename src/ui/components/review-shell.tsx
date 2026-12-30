// Review shell (FR-015, FR-016, FR-022, FR-030, FR-032, FR-055, FR-057; R4, R5): wraps every session page. It
// loads the session once, calls `POST /open` once, owns the one live-update stream and shares it, shows the
// review header, navigation and context strip, and keeps scroll per route. Keyed by session id by the app.

import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { refreshSession } from '../api.ts';
import { ACTION_LABELS, REVIEW_NAV_LABELS } from '../labels.ts';
import { ReviewContext } from '../state/review-context.ts';
import { parseRoute, routeKey, type Route } from '../state/routes.ts';
import { useLiveSession } from '../state/use-live-session.ts';
import { readSession, writeSession } from '../state/view-state.ts';
import { Badge } from './badge.tsx';
import { ContextVersion } from './claims.tsx';
import { LiveBanner } from './live-banner.tsx';
import { SessionActions } from './session-actions.tsx';

const overviewHref = (id: string): string => `#/sessions/${encodeURIComponent(id)}`;

/** Restores a saved scroll offset, retrying while the page is still growing. */
function restoreScroll(y: number): void {
  let tries = 0;
  const step = (): void => {
    window.scrollTo(0, y);
    if (Math.abs(window.scrollY - y) > 2 && tries++ < 20) setTimeout(step, 50);
  };
  requestAnimationFrame(step);
}

export function ReviewShell(props: { sessionId: string; children?: ComponentChildren }) {
  const { sessionId } = props;
  const { detail, setDetail, gone, error, fail, questions, live, reconnect, value } = useLiveSession(sessionId);
  const [hash, setHash] = useState(location.hash);
  const [busy, setBusy] = useState(false);
  const prevHash = useRef(location.hash);

  useEffect(() => {
    const onHash = (): void => {
      const prev = parseRoute(prevHash.current);
      writeSession(sessionId, { scroll: { [routeKey(prev)]: Math.round(window.scrollY) } });
      prevHash.current = location.hash;
      setHash(location.hash);
    };
    addEventListener('hashchange', onHash);
    return () => {
      removeEventListener('hashchange', onHash);
    };
  }, [sessionId]);

  const route: Route = parseRoute(hash);
  useEffect(() => {
    const y = readSession(sessionId).scroll[routeKey(route)];
    if (y !== undefined && y > 0) restoreScroll(y);
    else window.scrollTo(0, 0);
  }, [hash, sessionId, detail === null]);

  if (gone) {
    return (
      <p data-testid="session-unavailable" class="notice">
        This session is no longer available; it may have been deleted or closed elsewhere. <a href="#/">Back to the dashboard</a>
      </p>
    );
  }
  if (detail === null) return <p class="muted">{error ?? 'Opening the session…'}</p>;

  const askBlock = detail.readOnly
    ? `This pull request is ${detail.prStatus}, so it cannot be refreshed or asked new questions.`
    : !detail.repositoryAvailable
      ? (detail.repositoryReason ?? 'The repository is no longer found under the base folder.')
      : null;
  const running = questions.some((q) => q.state === 'queued' || q.state === 'in_progress');
  const latest = detail.snapshots[detail.snapshots.length - 1];
  const here = route.name === 'overview' ? 'overview' : route.name === 'diff' || route.name === 'code' ? 'files' : route.name === 'ask' ? 'questions' : route.name === 'description' || route.name === 'issue' ? 'sources' : '';
  const base = overviewHref(sessionId);
  const tab = (id: 'overview' | 'files' | 'questions' | 'sources', href: string, extra: Record<string, string> = {}) => (
    <a key={id} href={href} aria-current={here === id ? 'page' : undefined} {...extra}>
      {REVIEW_NAV_LABELS[id]}
    </a>
  );
  const refresh = (): void => {
    if (askBlock !== null || busy) return;
    setBusy(true);
    refreshSession(sessionId)
      .then(setDetail)
      .catch(fail)
      .finally(() => setBusy(false));
  };

  return (
    <ReviewContext.Provider value={value}>
      <LiveBanner state={live} onReconnect={reconnect} />
      <a class="back-link" data-testid="back-to-dashboard" href="#/">
        ‹ Back to dashboard
      </a>
      <header class="review-header" data-testid="review-header">
        <p class="meta">{detail.repository}</p>
        <p class="pr-title">
          <strong>{`#${detail.prNumber} ${detail.title}`}</strong>
        </p>
        <p class="meta">{`${detail.author} · ${detail.sourceBranch} → ${detail.targetBranch}`}</p>
        <span data-testid="session-status" data-status={detail.prStatus}>
          <Badge kind="pr-status" status={detail.prStatus} />
        </span>
        {latest !== undefined && <span class="meta">{`Head ${latest.headCommit.slice(0, 7)} · snapshot ${latest.takenAt}`}</span>}
        <ContextVersion value={latest?.diffFingerprint ?? ''} />
        <button type="button" data-testid="refresh-button" aria-disabled={askBlock !== null || busy ? 'true' : undefined} onClick={refresh}>
          {detail.headMoved ? ACTION_LABELS.newCommitsRefresh : 'Refresh'}
        </button>
        {detail.readOnly && (
          <p class="notice" data-testid="read-only-notice">
            {`This PR is ${detail.prStatus}; the session is read-only.`}
            {detail.statusNote !== undefined ? ` Note: ${detail.statusNote}.` : ''}
          </p>
        )}
        {askBlock !== null && !detail.readOnly && (
          <p class="muted" data-testid="repository-unavailable">
            {askBlock}
          </p>
        )}
        {askBlock !== null && detail.readOnly && <p class="muted">{askBlock}</p>}
        <SessionActions sessionId={sessionId} />
      </header>
      <nav aria-label="Review" data-testid="review-nav" class="review-nav">
        {tab('overview', base)}
        {tab('files', `${base}/diff`)}
        <a
          href={`${base}/ask`}
          data-testid="review-nav-questions"
          data-count={String(questions.length)}
          data-running={running ? 'true' : 'false'}
          aria-current={here === 'questions' ? 'page' : undefined}
        >
          {`${REVIEW_NAV_LABELS.questions} (${questions.length})${running ? ' · running' : ''}`}
        </a>
        {tab('sources', `${base}/description`)}
        {here !== 'questions' && <AskAboutPr blocked={askBlock !== null} />}
      </nav>
      <p class="context-strip" data-testid="context-strip">
        {detail.completeness.map((row) => (
          <a
            key={row.source}
            href={base}
            onClick={(e) => {
              e.preventDefault();
              const target = () => document.getElementById(`completeness-${row.source}`)?.scrollIntoView({ block: 'center' });
              if (route.name === 'overview') target();
              else {
                location.hash = base;
                setTimeout(target, 400);
              }
            }}
          >
            {`${row.source === 'pr' ? 'PR' : row.source === 'repository' ? 'Repository' : 'Issue'}: ${row.status}`}
          </a>
        ))}
      </p>
      {props.children}
    </ReviewContext.Provider>
  );
}

/** Opens the Questions page scoped to the whole pull request. */
function AskAboutPr(props: { blocked: boolean }) {
  const ctx = useContext(ReviewContext);
  return (
    <button
      type="button"
      id="ask-about-pr"
      class="ask-about-pr"
      data-testid="ask-about-pr"
      aria-disabled={props.blocked ? 'true' : undefined}
      onClick={() => !props.blocked && ctx.openAsk({ type: 'pr' }, 'ask-about-pr')}
    >
      {ACTION_LABELS.askAboutPr}
    </button>
  );
}
