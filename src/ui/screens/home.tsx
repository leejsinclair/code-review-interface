// Home screen (`#/`, FR-039, FR-052 to FR-055, spec 009): the dashboard. The open pull requests of every
// repository found under the base folder come first, in priority tiers or grouped by issue, then your review sessions. Each
// repository loads and fails on its own; filters work over the loaded rows only, and the filter and
// scroll position come back when the reviewer returns here.

import { createPortal } from 'preact/compat';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { PullFacts, PullGroup, PullSummary, QueueMark, SessionSummary, Workspace } from '../../contracts/http.ts';
import { approvePull, createSession, getConfig, getPlatforms, getWorkspace, listCachedPullGroups, listPullFacts, listPullGroups, listQueueMarks, listSessions, postReviewAction, setQueueMark } from '../api.ts';
import { CircleCheck, Clock, ExternalLink, Play, Search, StepForward } from 'lucide-preact';
import { failureOf, type ActionFailure } from '../components/action-notice.tsx';
import { AsyncRegion } from '../components/async-region.tsx';
import { IconButton } from '../components/icon-button.tsx';
import { SessionQueue } from '../components/session-queue.tsx';
import { PullReview } from '../components/pull-review.tsx';
import { toggleId, TriageList } from '../components/triage-list.tsx';
import { RowNotices, ShortcutList, Toast, type SnoozeChoice, type ToastState } from '../components/queue-moves.tsx';
import type { Decided, WriteStart } from '../components/review-actions.tsx';
import { sameCommit } from '../../core/commits.ts';
import { ACTION_LABELS, DASHBOARD_LABELS, MOVE_LABELS, PR_FLAG_LABELS, REVIEW_LABELS, QUEUE_SUMMARY_LABELS, TRIAGE_LABELS, homeEmptyState, openOnPlatform } from '../labels.ts';
import { groupId, groupPullsByIssue } from '../state/issue-groups.ts';
import { ageDays, isStale, STALE_DAYS } from '../state/pull-buckets.ts';
import { buildQueue, pullKey } from '../state/review-queue.ts';
import { buildTriage, holdUp, snoozeChoices, type HeldRow, type TriageRow, type WhoFilter } from '../state/triage.ts';
import { readDashboard, writeDashboard } from '../state/view-state.ts';

const open = (sessionId: string): void => {
  location.hash = `#/sessions/${encodeURIComponent(sessionId)}`;
};

const lastPart = (repository: string): string => repository.slice(repository.lastIndexOf('/') + 1);
const reasonOf = (e: unknown, fallback: string): string => (e instanceof Error ? e.message : fallback);

/** Newest first, then repository, then number, so the order is stable (FR-052). */
export function mergePulls(groups: readonly PullGroup[]): PullSummary[] {
  return groups
    .filter((g) => g.status === 'loaded')
    .flatMap((g) => g.pulls)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0) || (a.repository < b.repository ? -1 : a.repository > b.repository ? 1 : 0) || a.number - b.number);
}

const matches = (pr: PullSummary, text: string): boolean =>
  [pr.repository, `#${pr.number}`, String(pr.number), pr.title, pr.author, pr.sourceBranch, pr.targetBranch].some((v) => v.toLowerCase().includes(text));

/** One pull request row, shared by the current, approved and older lists. */
function PullRow(props: { pr: PullSummary; now: number; starting: string | null; platformLabel: string; onStart: (pr: PullSummary) => void }) {
  const { pr, now, starting } = props;
  const key = `${pr.repository}-${pr.number}`;
  const days = ageDays(pr, now);
  const resume = pr.sessionId !== undefined;
  return (
    <li data-testid={`pr-item-${key}`} aria-busy={starting === key ? 'true' : undefined}>
      <span class="muted">{`${pr.repository} `}</span>
      <strong>{`#${pr.number} ${pr.title}`}</strong>
      <span class="muted">{` ${pr.author} · ${pr.sourceBranch} → ${pr.targetBranch} · `}</span>
      <time dateTime={pr.updatedAt}>{new Date(pr.updatedAt).toLocaleString()}</time>
      <span class="pr-flags">
        {pr.approvedByMe === true && (
          <span class="badge" data-kind="approved" data-testid="pr-approved">
            <CircleCheck size={14} aria-hidden="true" focusable="false" />
            {PR_FLAG_LABELS.approved}
          </span>
        )}
        {isStale(pr, now) && (
          <span class="badge" data-kind="stale" data-testid="pr-stale" title={`No activity for ${days} days (stale after ${STALE_DAYS})`}>
            <Clock size={14} aria-hidden="true" focusable="false" />
            {PR_FLAG_LABELS.stale}
          </span>
        )}
      </span>{' '}
      {pr.webUrl !== undefined && (
        <a class="icon-button" href={pr.webUrl} target="_blank" rel="noopener noreferrer" aria-label={props.platformLabel} title={props.platformLabel} data-testid="pr-open-on-platform">
          <ExternalLink size={16} aria-hidden="true" focusable="false" />
        </a>
      )}{' '}
      <IconButton
        icon={resume ? StepForward : Play}
        label={resume ? ACTION_LABELS.resumeReview : ACTION_LABELS.startReview}
        data-testid={resume ? 'resume-review' : 'start-review'}
        {...(resume ? { class: 'in-progress' } : {})}
        disabled={starting !== null}
        onClick={() => props.onStart(pr)}
      />
    </li>
  );
}

type Loaded<T> = { state: 'loading' } | { state: 'failed'; reason: string } | { state: 'loaded'; value: T };

export function HomeScreen() {
  const saved = useRef(readDashboard());
  const [sessions, setSessions] = useState<Loaded<SessionSummary[]>>({ state: 'loading' });
  const [workspace, setWorkspace] = useState<Loaded<Workspace>>({ state: 'loading' });
  const [groups, setGroups] = useState<PullGroup[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [retrying, setRetrying] = useState<string[]>([]);
  const [text, setText] = useState(saved.current.text);
  const [hideApproved, setHideApproved] = useState(saved.current.hideApproved);
  const [repository, setRepository] = useState<string | null>(saved.current.repository);
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<string[]>(saved.current.collapsedGroups);
  const [projectKeys, setProjectKeys] = useState<string[]>([]);
  const [collapsedLanes, setCollapsedLanes] = useState<string[]>(saved.current.collapsedLanes);
  const [arrange, setArrange] = useState(saved.current.arrange);
  const [expandedTiers, setExpandedTiers] = useState<string[]>(saved.current.expandedTiers);
  const [who, setWho] = useState<WhoFilter>(saved.current.who);
  const [sessionsOpen, setSessionsOpen] = useState(saved.current.sessionsOpen);
  /** When the list on screen was read. */
  const [readAt, setReadAt] = useState<number | null>(null);
  const [platformNames, setPlatformNames] = useState<Record<string, string>>({});
  /** By repository: absent while not asked for yet, null when they could not be read. */
  const [facts, setFacts] = useState<Record<string, PullFacts[] | null>>({});
  const [readingFacts, setReadingFacts] = useState(false);
  const [quickBusy, setQuickBusy] = useState<ReadonlySet<string>>(new Set());
  const [quickFailures, setQuickFailures] = useState<ReadonlyMap<string, ActionFailure>>(new Map());
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  /** The open row, as it was placed when it was opened. */
  const [held, setHeld] = useState<HeldRow | null>(null);
  const factsRun = useRef(0);
  const filterBox = useRef<HTMLInputElement>(null);
  /** What the open review does for a key. */
  const reviewKeys = useRef<Record<string, (() => void) | undefined>>({});
  const [now, setNow] = useState(Date.now());
  /** Where the reviewer put pull requests, by `pullKey` (spec 012). */
  const [marks, setMarks] = useState<ReadonlyMap<string, QueueMark>>(new Map());
  const [snoozing, setSnoozing] = useState<string | null>(null);
  /** What the open row starts with, when a key or a row button asked for it. */
  const [startWith, setStartWith] = useState<WriteStart | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const restored = useRef(false);

  const loadSessions = (): void => {
    setSessions({ state: 'loading' });
    reloadSessions();
  };
  /** Re-reads the sessions in place (no loading state), so the list does not flash. */
  const reloadSessions = (): void => {
    listSessions().then(
      (value) => setSessions({ state: 'loaded', value }),
      (e: unknown) => setSessions({ state: 'failed', reason: reasonOf(e, 'The session list did not load.') }),
    );
  };

  /** One repository at a time, behind the list, so Home is usable at once and the platform is not flooded. */
  const loadFacts = async (repositories: readonly string[]): Promise<void> => {
    const run = ++factsRun.current;
    setReadingFacts(true);
    for (const repo of repositories) {
      const found = await listPullFacts(repo).catch(() => null);
      if (run !== factsRun.current) return;
      setFacts((current) => ({ ...current, [repo]: found }));
    }
    setReadingFacts(false);
  };

  const loadAll = (): (() => void) => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setWorkspace({ state: 'loading' });
    setGroups(null);
    setRefreshing(false);
    setRefreshFailed(false);
    let fresh = false;
    let showingCached = false;
    let scanned = false;
    const tick = (): void => {
      getWorkspace().then(
        (value) => {
          if (cancelled) return;
          setWorkspace({ state: 'loaded', value });
          if (value.discovery.state === 'scanning') {
            scanned = true;
            timer = setTimeout(tick, 1000);
            return;
          }
          // Sessions read while discovery ran were marked read only; read them again now the clones are known.
          if (scanned) reloadSessions();
          // Show the last known list at once while the fresh one loads behind it.
          const cachedShown = listCachedPullGroups().then(
            (cached) => {
              if (cancelled || fresh || cached.length === 0) return;
              showingCached = true;
              setGroups(cached);
              setRefreshing(true);
            },
            () => undefined,
          );
          listPullGroups().then(
            (found) => {
              if (cancelled) return;
              fresh = true;
              setGroups(found);
              setReadAt(Date.now());
              setRefreshing(false);
              void loadFacts(found.filter((g) => g.status === 'loaded' && g.pulls.length > 0).map((g) => g.repository));
            },
            async (e: unknown) => {
              // The cached answer may still be on its way; settle it first so its rows are kept, not dropped.
              await cachedShown;
              if (cancelled) return;
              fresh = true;
              setRefreshing(false);
              if (showingCached) setRefreshFailed(true);
              else setWorkspace({ state: 'failed', reason: reasonOf(e, 'The open pull requests did not load.') });
            },
          );
        },
        (e: unknown) => !cancelled && setWorkspace({ state: 'failed', reason: reasonOf(e, 'The base folder could not be read.') }),
      );
    };
    tick();
    return () => {
      cancelled = true;
      factsRun.current += 1;
      if (timer !== undefined) clearTimeout(timer);
    };
  };

  useEffect(() => {
    loadSessions();
    // The configured issue tracker projects narrow which keys count; if they cannot be read, any key counts.
    getConfig().then(
      (config) => setProjectKeys(config?.issueTracker.projectKeys ?? []),
      () => undefined,
    );
    listQueueMarks().then(
      (list) => setMarks(new Map(list.map(({ repository: repo, number, ...mark }) => [pullKey(repo, number), mark]))),
      () => setToast({ text: MOVE_LABELS.notRead }),
    );
    // Display names (e.g. "Acme Git") for the external links; without them the platform id is shown.
    getPlatforms().then(
      (p) => setPlatformNames(Object.fromEntries(p.descriptors.map((d) => [d.id, d.displayName]))),
      () => undefined,
    );
    return loadAll();
  }, []);

  // A stored repository that is no longer matched resets to "all" (data-model 4.2).
  useEffect(() => {
    if (groups !== null && repository !== null && !groups.some((g) => g.repository === repository)) {
      setRepository(null);
      writeDashboard({ repository: null });
    }
  }, [groups]);

  // Restore the scroll position once the rows have rendered (FR-055); remember it as the reviewer scrolls.
  useEffect(() => {
    if (groups !== null && !restored.current) {
      restored.current = true;
      if (saved.current.scroll > 0) window.scrollTo(0, saved.current.scroll);
    }
  }, [groups]);
  /** The one key handler, set on every draw so that it always sees the list as it is. */
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    const handle = (e: KeyboardEvent): void => onKey.current(e);
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, []);
  // A snooze ends by itself while Home is open.
  useEffect(() => {
    const next = Math.min(...[...marks.values()].flatMap((m) => (m.until === undefined || Date.parse(m.until) <= now ? [] : [Date.parse(m.until)])));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(next - Date.now(), 2 ** 31 - 1) + 50);
    return () => clearTimeout(timer);
  }, [marks, now]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The last position seen while Home was showing: leaving the page shrinks it, so it is never read at unmount.
    let last = saved.current.scroll;
    const onScroll = (): void => {
      last = Math.round(window.scrollY);
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => writeDashboard({ scroll: last }), 100);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer !== undefined) clearTimeout(timer);
      writeDashboard({ scroll: last });
    };
  }, []);

  const retryGroup = (repo: string): void => {
    setRetrying((r) => [...r, repo]);
    listPullGroup(repo)
      .then((group) => {
        setGroups((current) => (current ?? []).map((g) => (g.repository === repo ? group : g)));
        // Restarts any read still running, so the repositories it had left are asked for again too.
        void loadFacts([...(groups ?? []).filter((g) => g.status === 'loaded' && g.pulls.length > 0 && facts[g.repository] === undefined).map((g) => g.repository), repo]);
      })
      .catch((e: unknown) =>
        setGroups((current) => (current ?? []).map((g) => (g.repository === repo ? { ...g, status: 'failed', reason: reasonOf(e, 'Could not load.') } : g))),
      )
      .finally(() => setRetrying((r) => r.filter((x) => x !== repo)));
  };

  const start = async (pr: PullSummary): Promise<void> => {
    if (pr.sessionId !== undefined) {
      open(pr.sessionId);
      return;
    }
    const key = `${pr.repository}-${pr.number}`;
    setStarting(key);
    setError(null);
    try {
      open((await createSession(pr.repository, pr.number)).sessionId);
    } catch (e) {
      setError(reasonOf(e, 'The session could not be started.'));
    } finally {
      setStarting(null);
    }
  };

  const changePull = (pr: PullSummary, change: (p: PullSummary) => PullSummary): void =>
    setGroups((current) => (current ?? []).map((g) => (g.repository === pr.repository ? { ...g, pulls: g.pulls.map((p) => (p.number === pr.number ? change(p) : p)) } : g)));
  /** Puts the reviewer's recorded decision on the row. `keep`: it stays where it was until cleared. */
  const applyDecision = (pr: PullSummary, change: Partial<PullSummary>, keep: boolean): void => {
    const key = pullKey(pr.repository, pr.number);
    changePull(pr, ({ approvedByMe: _approved, changesRequestedByMe: _changes, decisionCommit: _commit, ...rest }) => ({ ...rest, ...change }));
    setKept((s) => {
      const next = new Set(s);
      if (keep) next.add(key);
      else next.delete(key);
      return next;
    });
    // Decided: what was put aside is done with.
    if (marks.has(key)) void putMark(pr, null);
    reloadSessions();
  };
  const onSessionChanged = (pr: PullSummary, sessionId: string, head: string | undefined): void => {
    changePull(pr, (p) => ({ ...p, sessionId, ...(head === undefined || sameCommit(p.headCommit ?? '', head) ? {} : { headCommit: head }) }));
    reloadSessions();
  };
  /** The server takes a decision only on the current head, so its commit is news to a list read before a push. */
  const onDecided = (row: TriageRow, decided: Decided): void => {
    applyDecision(
      row.pull,
      decided.kind === 'withdrawn' ? {} : { ...(decided.kind === 'approved' ? { approvedByMe: true } : { changesRequestedByMe: true }), decisionCommit: decided.commit, ...(sameCommit(row.pull.headCommit ?? '', decided.commit) ? {} : { headCommit: decided.commit }) },
      row.tier !== 'info' && decided.kind === 'approved',
    );
    // Finished here: the row closes, stays where it is and says so.
    if (decided.kind !== 'withdrawn' && row.tier !== 'info') close(row.pull);
    const n = row.pull.number;
    if (decided.kind === 'withdrawn') setToast({ text: MOVE_LABELS.toast.withdrew(n, pullPlatformName) });
    else if (decided.kind === 'changes_requested') setToast({ text: MOVE_LABELS.toast.changes(n, pullPlatformName) });
    else sayApproval({ ...row.pull, ...(decided.sessionId === undefined ? {} : { sessionId: decided.sessionId }), decisionCommit: decided.commit });
  };
  const sayApproval = (pr: PullSummary): void =>
    setToast({ text: MOVE_LABELS.toast.decided(pr.number, pullPlatformName, pr.decisionCommit ?? ''), action: { label: REVIEW_LABELS.withdraw, run: () => void withdraw(pr) } });

  /** Keeps where the reviewer put it; true when it was kept. The list moves at once and moves back if it was not. */
  const putMark = async (pr: PullSummary, mark: QueueMark | null): Promise<boolean> => {
    const key = pullKey(pr.repository, pr.number);
    const set = (value: QueueMark | null | undefined): void =>
      setMarks((m) => {
        const next = new Map(m);
        if (value == null) next.delete(key);
        else next.set(key, value);
        return next;
      });
    const before = marks.get(key);
    set(mark);
    try {
      await setQueueMark({ repository: pr.repository, prNumber: pr.number, mark });
      return true;
    } catch {
      set(before);
      setToast({ text: MOVE_LABELS.notSaved });
      return false;
    }
  };
  /** Puts a row somewhere else, closes it, says so, and offers the way back. */
  const move = (row: TriageRow, place: Pick<QueueMark, 'place' | 'until'> | null, text: string): void => {
    const { pull } = row;
    const key = pullKey(pull.repository, pull.number);
    const before = marks.get(key) ?? null;
    const asked = before?.asked === undefined ? {} : { asked: before.asked };
    const mark: QueueMark | null = place === null && before?.asked === undefined ? null : { headCommit: pull.headCommit ?? '', ...place, ...asked };
    // The next row takes the focus, as this one leaves the list the reviewer is working through.
    const stops = rowStops();
    const at = stops.findIndex((s) => s.dataset['row'] === key);
    const after = (stops[at + 1] ?? stops[at - 1])?.dataset['row'];
    setSnoozing(null);
    setHeld(null);
    setStartWith(null);
    void putMark(pull, mark).then((ok) => {
      if (!ok) return;
      setToast({
        text,
        action: {
          label: MOVE_LABELS.undo,
          run: () => {
            setToast(null);
            void putMark(pull, before);
            focusRow(pull);
          },
        },
      });
    });
    setTimeout(() => focusStop(after), 0);
  };
  const pick = (row: TriageRow, choice: SnoozeChoice): void =>
    move(row, { place: 'snoozed', ...(choice.until === undefined ? {} : { until: choice.until }) }, MOVE_LABELS.toast.snoozed(row.pull.number, choice.label));
  const back = (row: TriageRow): void => {
    if (row.put !== undefined) move(row, null, MOVE_LABELS.toast.back(row.pull.number, row.put.from));
  };
  const raise = (row: TriageRow): void => move(row, { place: 'important' }, MOVE_LABELS.toast.moved(row.pull.number, 'important'));
  const lower = (row: TriageRow): void => {
    if (row.tier === 'info') return;
    if (row.put?.how === 'up') return back(row);
    const to = row.tier === 'important' ? 'info' : 'important';
    move(row, { place: to }, MOVE_LABELS.toast.moved(row.pull.number, to));
  };
  /** Opens the row, if it is not, with one of its text panels or on its Approve button. */
  const openWith = (row: TriageRow, start: WriteStart): void => {
    setSnoozing(null);
    if (openKey !== pullKey(row.pull.repository, row.pull.number)) toggleRow(row);
    setStartWith(start);
  };
  const handOver = (row: TriageRow): void =>
    openWith(row, { mode: 'hand', text: MOVE_LABELS.handText(row.reasons.filter((r) => r.rule !== 'T-MANUAL').map((r) => r.text).join(' ')).trim() });
  /** The comment is posted: the row stays, and says whom it waits for. */
  const onAsked = (row: TriageRow, mode: 'split' | 'hand', text: string): void => {
    const who = /@([\w.-]*\w)/.exec(text)?.[1] ?? row.pull.author;
    const before = marks.get(pullKey(row.pull.repository, row.pull.number));
    const kept = before !== undefined && sameCommit(before.headCommit, row.pull.headCommit ?? '') ? before : { headCommit: row.pull.headCommit ?? '' };
    void putMark(row.pull, { ...kept, asked: { for: mode, who } }).then((ok) => ok && setToast({ text: MOVE_LABELS.toast.asked(row.pull.number, who, mode === 'split') }));
  };
  const takeBack = (row: TriageRow): void => {
    const { asked: _asked, ...rest } = marks.get(pullKey(row.pull.repository, row.pull.number)) ?? { headCommit: '' };
    void putMark(row.pull, rest.place === undefined ? null : rest).then((ok) => ok && setToast({ text: MOVE_LABELS.toast.tookBack(row.pull.number) }));
    focusRow(row.pull);
  };

  const openKey = held === null ? null : pullKey(held.row.pull.repository, held.row.pull.number);
  const toggleRow = (row: TriageRow): void => {
    setStartWith(null);
    setSnoozing(null);
    if (openKey === pullKey(row.pull.repository, row.pull.number)) return close(row.pull);
    setHeld({ row, index: triage.tiers.find((t) => t.id === row.tier)?.rows.indexOf(row) ?? 0 });
    focusRow(row.pull);
  };
  /** Closing lets the row move; focus follows it, or goes to the list when it is out of sight. */
  function close(pull: PullSummary): void {
    setHeld(null);
    setStartWith(null);
    focusRow(pull);
  }
  function focusRow(pull: PullSummary): void {
    setTimeout(() => {
      const button = document.getElementById(toggleId(pull)) ?? document.getElementById('home-pulls');
      button?.focus();
      button?.scrollIntoView({ block: 'nearest' });
    }, 0);
  };

  /** One deliberate click, one write (II.4). The row keeps its place; its own fields say what the reviewer decided. */
  const decide = async (pr: PullSummary, work: () => Promise<Partial<PullSummary>>, keep: boolean): Promise<void> => {
    const key = pullKey(pr.repository, pr.number);
    const without = (set: ReadonlySet<string>): Set<string> => new Set([...set].filter((k) => k !== key));
    setQuickBusy((s) => new Set(s).add(key));
    setQuickFailures((m) => new Map([...m].filter(([k]) => k !== key)));
    try {
      const change = await work();
      applyDecision(pr, change, keep);
      if (keep) sayApproval({ ...pr, ...change });
      else setToast({ text: MOVE_LABELS.toast.withdrew(pr.number, pullPlatformName) });
    } catch (e) {
      setQuickFailures((m) => new Map(m).set(key, failureOf(e)));
    } finally {
      setQuickBusy(without);
    }
  };
  const approve = (pr: PullSummary): Promise<void> =>
    decide(pr, async () => {
      const done = await approvePull({ repository: pr.repository, prNumber: pr.number, expectedHead: pr.headCommit ?? '', requestId: crypto.randomUUID() });
      return { approvedByMe: true, decisionCommit: done.record.headSha, sessionId: done.sessionId };
    }, true);
  const withdraw = (pr: PullSummary): Promise<void> =>
    decide(pr, async () => {
      // An approval made here always has a session and the commit it was made on.
      await postReviewAction(pr.sessionId ?? '', { action: { kind: 'withdraw_decision' }, expectedHead: pr.decisionCommit ?? '', requestId: crypto.randomUUID() });
      return {};
    }, false);

  const setTextFilter = (value: string): void => {
    setText(value);
    writeDashboard({ text: value });
  };
  const setWhoFilter = (value: WhoFilter): void => {
    setWho(value);
    writeDashboard({ who: value });
  };
  const setRepositoryFilter = (next: string | null): void => {
    setRepository(next);
    writeDashboard({ repository: next });
  };
  const setHideApprovedFilter = (value: boolean): void => {
    setHideApproved(value);
    writeDashboard({ hideApproved: value });
  };
  const clearFilters = (): void => {
    setText('');
    setRepository(null);
    setWho('all');
    writeDashboard({ text: '', repository: null, who: 'all' });
  };

  const baseFolder = workspace.state === 'loaded' ? workspace.value.baseFolder : '';
  const all = groups === null ? [] : mergePulls(groups);
  const failedGroups = (groups ?? []).filter((g) => g.status === 'failed');
  const skipped = workspace.state === 'loaded' ? workspace.value.skipped.length : 0;
  // Merged or closed pull requests are finished: they drop off the list.
  const sessionList = sessions.state === 'loaded' ? sessions.value.filter((s) => s.prStatus === 'open') : [];
  const factsByKey = new Map(Object.entries(facts).flatMap(([repo, list]) => (list ?? []).map((f) => [pullKey(repo, f.number), f] as const)));
  // Two platforms can both have an acme/widgets #1, and sessions of the one used before are kept.
  const platformSessions = workspace.state === 'loaded' ? sessionList.filter((s) => s.platform === workspace.value.platform) : [];
  const triage = buildTriage(all, platformSessions, now, { facts: factsByKey, kept, held, marks });
  const placed = triage.tiers.flatMap((t) => t.rows);
  const isDone = (r: TriageRow): boolean => kept.has(pullKey(r.pull.repository, r.pull.number));
  /** Review work: not for information, and not finished here. */
  const work = placed.filter((r) => r.tier !== 'info' && !isDone(r));
  const needle = text.trim().toLowerCase();
  const inView = (pr: PullSummary): boolean => (repository === null || pr.repository === repository) && (needle === '' || matches(pr, needle));
  const askedOf = new Map(placed.map((r) => [r.pull, r.asked.who]));
  // A platform that does not say who was asked leaves nothing to choose between.
  const whoKnown = all.some((pr) => pr.requestedFrom !== undefined);
  const whoNow = whoKnown ? who : 'all';
  const wanted = (pr: PullSummary): boolean => inView(pr) && (whoNow === 'all' || askedOf.get(pr) === whoNow);
  const matched = all.filter(wanted);
  const byPriority = arrange === 'priority';
  const rows = hideApproved && !byPriority ? matched.filter((pr) => pr.approvedByMe !== true) : matched;
  const approvedHidden = matched.length - rows.length;
  const issueGroups = byPriority ? [] : groupPullsByIssue(rows, projectKeys);
  const counted = placed.filter((r) => wanted(r.pull) && !isDone(r));
  const inTier = (id: TriageRow['tier']): TriageRow[] => counted.filter((r) => r.tier === id);
  /** One that someone else has started is urgent, but it does not need this reviewer. */
  const needYou = inTier('urgent').filter((r) => r.asked.reviewing !== true).length;
  const names = new Map<string, number>();
  for (const g of groups ?? []) names.set(lastPart(g.repository), (names.get(lastPart(g.repository)) ?? 0) + 1);
  const repositoryName = (repo: string): string => (names.get(lastPart(repo)) === 1 ? lastPart(repo) : repo);
  const strip = (groups ?? []).filter((g) => g.status === 'loaded').map((g) => ({ id: g.repository, total: g.pulls.length, todo: work.filter((r) => r.pull.repository === g.repository).length })).sort((a, b) => b.todo - a.todo || a.id.localeCompare(b.id));
  const stuck = holdUp(work);
  const platformName = (platform: string): string => platformNames[platform] ?? platform;
  const pullPlatformName = workspace.state === 'loaded' ? platformName(workspace.value.platform) : 'the platform';
  const pullPlatformLabel = openOnPlatform(pullPlatformName);
  const queue = buildQueue(sessionList, all, now);
  // A failed or unlisted session is never behind a closed line.
  const showSessions = sessionsOpen || !byPriority || sessions.state === 'failed' || all.length === 0;
  const loaded = groups !== null && groups.length > 0;
  const toggleInfo = (): void => {
    const next = expandedTiers.includes('info') ? expandedTiers.filter((t) => t !== 'info') : [...expandedTiers, 'info'];
    setExpandedTiers(next);
    writeDashboard({ expandedTiers: next });
  };

  onKey.current = (e) => {
    const target = e.target instanceof HTMLElement ? e.target : document.body;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || target.matches('input, textarea, select, [contenteditable="true"]')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const act = (run: () => void): void => {
      e.preventDefault();
      run();
    };
    if (k === '/') return act(() => filterBox.current?.focus());
    if (k === '?') return act(() => setShowKeys(!showKeys));
    if (!byPriority) return;
    const inside = target.closest<HTMLElement>('[data-row]')?.dataset['row'];
    const key = inside ?? (target === document.body ? openKey : null);
    if (k === 'Escape') {
      if (key === null) return;
      if (snoozing !== null) return act(() => (setSnoozing(null), focusStop(snoozing)));
      return openKey === key && held !== null ? act(() => close(held.row.pull)) : undefined;
    }
    // Arrows move only from a row's title, so the page still scrolls from everywhere else.
    const down = k === 'j' || (k === 'ArrowDown' && target.matches('.triage-main, .triage-end'));
    if (down || k === 'k' || (k === 'ArrowUp' && target.matches('.triage-main, .triage-end'))) {
      const stops = rowStops(down);
      const at = target.matches('.triage-end') ? stops.indexOf(target) : stops.findIndex((s) => s.dataset['row'] === key);
      if (at >= 0) return act(() => focusStop(stops[at + (down ? 1 : -1)]));
      // From the line after the quick approvals, K goes back to the last of them.
      if (target.matches('.triage-end')) return act(() => focusStop(rowStops().filter((s) => target.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_PRECEDING).at(-1)));
      return act(() => focusStop(stops[0]));
    }
    if (k === 'z') return toast?.action?.label === MOVE_LABELS.undo ? act(toast.action.run) : undefined;
    if (k === 'i') return act(toggleInfo);
    const row = key === null ? undefined : placed.find((r) => pullKey(r.pull.repository, r.pull.number) === key);
    if (row === undefined) return;
    const isOpen = openKey === key;
    if (snoozing === key && /^[1-3]$/.test(k)) {
      const choice = snoozeChoices(Date.now())[Number(k) - 1];
      return choice === undefined ? undefined : act(() => pick(row, choice));
    }
    if (k === 'f') return act(() => void start(row.pull));
    if (isDone(row) || (row.pull.approvedByMe === true && !row.newCommits)) return;
    if (k === 'u') return row.put === undefined ? undefined : act(() => back(row));
    if (k === 'd') return act(() => (isOpen ? reviewKeys.current['d']?.() : toggleRow(row)));
    if (k === 'r') return act(() => openWith(row, { mode: 'changes' }));
    if (k === 'm') return act(() => openWith(row, { mode: 'comment' }));
    if (k === 'a') {
      const direct = isOpen ? null : document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key!)}"] [data-testid="quick-approve"]`);
      return act(() => (direct === null ? openWith(row, { mode: 'approve' }) : direct.focus()));
    }
    if (isOpen && ['c', 'o', 'n', 'p', 'v'].includes(k)) return act(() => reviewKeys.current[k]?.());
    if (row.tier === 'info') return;
    if (k === 's') return act(() => setSnoozing(snoozing === key ? null : key));
    if (k === 'h') return act(() => handOver(row));
    if (k === 'l') return act(() => lower(row));
  };

  return (
    <div class="home">
      <HeaderSlot>
        <label class="header-filter">
          <Search size={14} aria-hidden="true" focusable="false" />
          <input ref={filterBox} type="search" data-testid="dashboard-filter" aria-label="Filter pull requests" placeholder="Filter by title, repository, author" value={text} maxLength={200} onInput={(e) => setTextFilter((e.currentTarget as HTMLInputElement).value)} />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <span class="spacer" />
        {workspace.state === 'loaded' && (
          <span class="muted" title={baseFolder} data-testid="home-status">
            {`${pullPlatformName}, ${(groups ?? []).length} ${(groups ?? []).length === 1 ? 'repository' : 'repositories'}`}
            {skipped > 0 && (
              <>
                {', '}
                <a href="#/setup" data-testid="skipped-repositories">{`${skipped} ${skipped === 1 ? 'folder' : 'folders'} skipped`}</a>
              </>
            )}
            {refreshing ? (
              <span role="status" data-testid="pulls-refreshing">{`. ${DASHBOARD_LABELS.refreshing}`}</span>
            ) : (
              readAt !== null && <ReadAgo at={readAt} />
            )}
          </span>
        )}
        <button type="button" class="shortcuts-button" data-testid="shortcuts-button" aria-expanded={showKeys} aria-controls="shortcuts" onClick={() => setShowKeys(!showKeys)}>
          {MOVE_LABELS.shortcuts}
        </button>
      </HeaderSlot>
      {showKeys && <ShortcutList />}

      <div class="home-headline">
        <h1 id="home-pulls" tabIndex={-1}>{all.length === 0 ? DASHBOARD_LABELS.openPullRequests : TRIAGE_LABELS.headline(needYou)}</h1>
        {all.length > 0 && <span class="home-subline" data-testid="triage-summary">{TRIAGE_LABELS.subline(inTier('quick').length, inTier('important').length, inTier('info').length)}</span>}
        {all.length > 0 && (repository !== null || needle !== '' || whoNow !== 'all') && (
          <button type="button" class="text-button" data-testid="dashboard-filter-clear" onClick={clearFilters}>
            Clear filter
          </button>
        )}
        <span class="spacer" />
        {loaded && !byPriority && (
          <label class="home-option">
            <input type="checkbox" data-testid="dashboard-hide-approved" checked={hideApproved} onChange={(e) => setHideApprovedFilter((e.currentTarget as HTMLInputElement).checked)} />{' '}
            {DASHBOARD_LABELS.hideApproved}
          </label>
        )}
        {approvedHidden > 0 && (
          <span class="muted" data-testid="dashboard-approved-hidden">{`${approvedHidden} hidden`}</span>
        )}
        {loaded && (
          <label class="home-option">
            {TRIAGE_LABELS.arrange}{' '}
            <select
              data-testid="dashboard-arrange"
              value={arrange}
              onChange={(e) => {
                const next = (e.currentTarget as HTMLSelectElement).value === 'issue' ? 'issue' : 'priority';
                setArrange(next);
                writeDashboard({ arrange: next });
              }}
            >
              <option value="priority">{TRIAGE_LABELS.byPriority}</option>
              <option value="issue">{TRIAGE_LABELS.byIssue}</option>
            </select>
          </label>
        )}
      </div>

      {all.length > 0 && (
        <div class="home-filters">
          {whoKnown && (
            <div class="home-filter">
              <span class="home-caption" id="home-who">{TRIAGE_LABELS.columns.asked}</span>
              <div class="segments" role="group" aria-labelledby="home-who">
                {(['all', 'you', 'team', 'other'] as const).filter((w) => w !== 'team' || all.some((pr) => (pr.requestedFrom?.teams.length ?? 0) > 0)).map((w) => (
                  <button key={w} type="button" data-testid={`who-${w}`} aria-pressed={whoNow === w} onClick={() => setWhoFilter(w)}>
                    <strong>{TRIAGE_LABELS.who[w]}</strong>
                    {` ${work.filter((r) => w === 'all' || r.asked.who === w).length}`}
                  </button>
                ))}
              </div>
            </div>
          )}
          <section class="home-filter home-repositories" aria-label={TRIAGE_LABELS.repositories}>
            <span class="home-caption" data-testid="hold-up">
              {stuck === undefined ? TRIAGE_LABELS.repositories : TRIAGE_LABELS.holdUp(repositoryName(stuck.pull.repository), stuck.pull.number, stuck.builtOn.length)}
            </span>
            <div class="repository-strip">
              {strip.map((r) => (
                <button key={r.id} type="button" data-testid={`repository-${r.id}`} aria-pressed={repository === r.id} aria-label={`${r.id}, ${r.todo} of ${r.total} to review. Filter the list.`} title={r.id} onClick={() => setRepositoryFilter(repository === r.id ? null : r.id)}>
                  <strong>{repositoryName(r.id)}</strong>
                  <span>{`${r.todo} of ${r.total} to review`}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      <div class="home-list">
        {refreshFailed && (
          <p class="muted" data-testid="pulls-refresh-failed">{DASHBOARD_LABELS.refreshFailed}</p>
        )}
        {error !== null && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        {workspace.state === 'failed' && (
          <AsyncRegion region="workspace" label="the base folder" state="failed" reason={workspace.reason} retry={() => void loadAll()} />
        )}
        {workspace.state !== 'failed' && groups === null && (
          <AsyncRegion region="pulls" label={DASHBOARD_LABELS.openPullRequests.toLowerCase()} state="loading" />
        )}
        {groups !== null && groups.length === 0 && (
          <p data-testid="dashboard-no-repositories">
            {`No repositories were found under ${baseFolder} on the chosen platform. `}
            <a href="#/setup">Check the base folder in Setup</a>
          </p>
        )}
        {failedGroups.map((g) => (
          <div key={g.repository} data-testid={`pr-group-failed-${g.repository}`}>
            <h3 class="muted">{g.repository}</h3>
            <AsyncRegion
              region="pulls"
              retrySuffix={g.repository}
              label={`pull requests of ${g.repository}`}
              {...(retrying.includes(g.repository)
                ? { state: 'loading' as const }
                : { state: 'failed' as const, reason: g.reason ?? 'unknown', retry: () => retryGroup(g.repository) })}
            />
          </div>
        ))}
        {groups !== null && groups.length > 0 && all.length === 0 && failedGroups.length < groups.length && (
          <p data-testid="dashboard-empty">{homeEmptyState(baseFolder)}</p>
        )}
        {all.length > 0 && rows.length === 0 && (
          <p data-testid="dashboard-filter-empty">
            No pull requests match the filter.
          </p>
        )}
        {(groups ?? []).filter((g) => g.approvalsNote !== undefined).map((g) => (
          <p key={g.repository} class="muted" data-testid={`approvals-note-${g.repository}`}>{`${g.repository}: ${g.approvalsNote}`}</p>
        ))}
        {byPriority && (rows.length > 0 || held !== null) && (
          <TriageList
            triage={triage}
            lane={{
              platformName: pullPlatformName,
              reading: readingFacts,
              failed: Object.entries(facts).filter(([, list]) => list === null).map(([repo]) => repo),
              busy: quickBusy,
              failures: quickFailures,
              kept,
              onApprove: (p) => void approve(p),
              onWithdraw: (p) => void withdraw(p),
              onClear: (done) => setKept((s) => new Set([...s].filter((k) => !done.some((p) => pullKey(p.repository, p.number) === k)))),
            }}
            filter={repository === null && needle === '' && whoNow === 'all' ? null : wanted}
            showAll={repository !== null || needle !== ''}
            repositoryName={repositoryName}
            tiersOpen={expandedTiers}
            onTiersOpenChange={(next) => {
              setExpandedTiers(next);
              writeDashboard({ expandedTiers: next });
            }}
            platformLabel={pullPlatformLabel}
            open={openKey}
            onToggle={toggleRow}
            moves={{
              snoozing,
              onSnooze: (row) => setSnoozing(snoozing === pullKey(row.pull.repository, row.pull.number) ? null : pullKey(row.pull.repository, row.pull.number)),
              onPick: pick,
              onHand: handOver,
              onBack: back,
              onRaise: raise,
            }}
            expanded={(row) => (
              <>
                <RowNotices row={row} onTakeBack={() => takeBack(row)} />
                <PullReview
                  row={row}
                  keys={reviewKeys}
                  {...(startWith === null ? {} : { start: startWith })}
                  onAsked={(mode, said) => onAsked(row, mode, said)}
                  platformName={pullPlatformName}
                  onChanged={(id, head) => onSessionChanged(row.pull, id, head)}
                  onDecided={(d) => onDecided(row, d)}
                  actions={row.tier !== 'info' && row.pull.approvedByMe !== true && (
                    <>
                      <button type="button" class="button" data-testid="open-hand" onClick={() => handOver(row)}>{MOVE_LABELS.hand} <kbd aria-hidden="true">H</kbd></button>
                      <button type="button" class="button" data-testid="open-snooze" onClick={() => setSnoozing(snoozing === openKey ? null : openKey)}>{MOVE_LABELS.snooze} <kbd aria-hidden="true">S</kbd></button>
                      <button type="button" class="button" data-testid="open-lower" onClick={() => lower(row)}>{MOVE_LABELS.lower[row.tier]} <kbd aria-hidden="true">L</kbd></button>
                      {row.put?.how === 'down' && <button type="button" class="button" data-testid="open-back" onClick={() => back(row)}>{MOVE_LABELS.back(row.put.from)} <kbd aria-hidden="true">U</kbd></button>}
                    </>
                  )}
                />
              </>
            )}
          />
        )}
        {!byPriority && issueGroups.map((g) => {
          const id = groupId(g);
          const isOpen = !collapsed.includes(id);
          return (
            <details
              key={id}
              class="pr-group"
              data-testid={`pr-group-${id}`}
              open={isOpen}
              onToggle={(e) => {
                const nowOpen = (e.currentTarget as HTMLDetailsElement).open;
                if (nowOpen === isOpen) return;
                const next = nowOpen ? collapsed.filter((c) => c !== id) : [...collapsed, id];
                setCollapsed(next);
                writeDashboard({ collapsedGroups: next });
              }}
            >
              <summary>{`${g.key ?? DASHBOARD_LABELS.noIssueKey} (${g.pulls.length})`}</summary>
              <ul class="list" data-testid="pr-list">
                {g.pulls.map((pr) => (
                  <PullRow key={`${pr.repository}-${pr.number}`} pr={pr} now={now} starting={starting} platformLabel={pullPlatformLabel} onStart={(p) => void start(p)} />
                ))}
              </ul>
            </details>
          );
        })}
      </div>

      <section class="triage-info" aria-labelledby="home-sessions">
        <div class="triage-info-head">
          <h2 id="home-sessions">{sessions.state === 'loaded' ? `${DASHBOARD_LABELS.yourReviewSessions} (${sessionList.length})` : DASHBOARD_LABELS.yourReviewSessions}</h2>
          <span class="triage-digest">{queue.lanes.filter((l) => l.rows.length > 0).map((l) => `${l.rows.length} ${QUEUE_SUMMARY_LABELS[l.id]}`).join(', ')}</span>
          {byPriority && all.length > 0 && sessions.state !== 'failed' && (
            <button
              type="button"
              class="text-button"
              data-testid="sessions-toggle"
              aria-expanded={sessionsOpen}
              aria-label={`${sessionsOpen ? 'Hide' : 'Show'} ${DASHBOARD_LABELS.yourReviewSessions}`}
              onClick={() => {
                setSessionsOpen(!sessionsOpen);
                writeDashboard({ sessionsOpen: !sessionsOpen });
              }}
            >
              {sessionsOpen ? 'Hide' : 'Show'}
            </button>
          )}
        </div>
        {showSessions && (
        <AsyncRegion
          region="sessions"
          label="your review sessions"
          {...(sessions.state === 'failed'
            ? { state: 'failed' as const, reason: sessions.reason, retry: loadSessions }
            : sessions.state === 'loading'
              ? { state: 'loading' as const }
              : sessionList.length === 0
                ? { state: 'empty' as const, explanation: 'You have not started a review yet.', nextStep: 'Pick a pull request above.' }
                : { state: 'loaded' as const })}
        >
          <SessionQueue
            sessions={sessionList}
            pulls={all}
            now={now}
            platformName={platformName}
            collapsed={collapsedLanes}
            onCollapsedChange={(next) => {
              setCollapsedLanes(next);
              writeDashboard({ collapsedLanes: next });
            }}
          />
        </AsyncRegion>
        )}
      </section>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}

/** Every row's title in the order shown; going down, also the line that ends the quick approvals. */
const rowStops = (withEnd = false): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>(`.triage [data-row]${withEnd ? ', .triage-end' : ''}`)];
/** Moves the focus to a row, given as its element or its key. */
function focusStop(stop: HTMLElement | string | undefined): void {
  const at = typeof stop === 'string' ? document.querySelector<HTMLElement>(`[data-row="${CSS.escape(stop)}"]`) : stop;
  const button = at?.matches('.triage-end') === true ? at : at?.querySelector<HTMLElement>('[id^="open-"]');
  button?.focus();
  button?.scrollIntoView({ block: 'nearest' });
}

/** Puts Home's filter and status in the app header, which is drawn first. */
function HeaderSlot(props: { children: ComponentChildren }) {
  const slot = document.getElementById('header-slot');
  return slot === null ? <div class="header-slot">{props.children}</div> : createPortal(<>{props.children}</>, slot);
}

/** ", updated 2 min ago", kept current while Home is open. */
function ReadAgo(props: { at: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = Math.floor((Date.now() - props.at) / 60_000);
  return <>{minutes < 1 ? ', updated just now' : `, updated ${minutes} min ago`}</>;
}

const listPullGroup = (repo: string): Promise<PullGroup> => listPullGroups(repo);
