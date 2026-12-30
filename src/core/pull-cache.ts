// The last good pull request list for each repository, kept in memory so Home can show it at once while a
// fresh list loads behind it. Metadata only: it never holds a credential (X.7). It is not persisted, so a
// restart starts empty. A cached entry never carries a session id, since sessions are read live.

import type { PullGroup, PullSummary } from '../contracts/http.ts';
import type { ListedDecision } from '../contracts/source-control.ts';

export type CachedPulls = { repository: string; pulls: PullSummary[]; fetchedAt: string };

export interface PullCache {
  get(repository: string): CachedPulls | null;
  /** Remember a loaded group; any other group is ignored, so a failure keeps the last good list. */
  put(group: PullGroup): void;
  /** Replace the reviewer's own decision on one cached pull request, when it is cached; null clears it. */
  setDecision(repository: string, number: number, decision: ListedDecision | null): void;
  /** Drop one pull request that is no longer open. */
  remove(repository: string, number: number): void;
  clear(): void;
}

/** A list row's decision fields; none when the reviewer has not decided. */
export function decisionFields(decision: ListedDecision | undefined): Pick<PullSummary, 'approvedByMe' | 'changesRequestedByMe' | 'decisionCommit'> {
  if (decision === undefined) return {};
  return {
    ...(decision.kind === 'approved' ? { approvedByMe: true } : { changesRequestedByMe: true }),
    ...(decision.commit === undefined ? {} : { decisionCommit: decision.commit }),
  };
}

export function createPullCache(now: () => Date = () => new Date()): PullCache {
  const entries = new Map<string, CachedPulls>();
  const key = (repository: string): string => repository.toLowerCase();
  const strip = ({ sessionId: _sessionId, ...rest }: PullSummary): PullSummary => rest;
  return {
    get: (repository) => entries.get(key(repository)) ?? null,
    put(group) {
      if (group.status !== 'loaded') return;
      entries.set(key(group.repository), { repository: group.repository, pulls: group.pulls.map(strip), fetchedAt: now().toISOString() });
    },
    setDecision(repository, number, decision) {
      const entry = entries.get(key(repository));
      if (entry === undefined) return;
      entry.pulls = entry.pulls.map((pr) => {
        if (pr.number !== number) return pr;
        const { approvedByMe: _approved, changesRequestedByMe: _changes, decisionCommit: _commit, ...rest } = pr;
        return { ...rest, ...decisionFields(decision ?? undefined) };
      });
    },
    remove(repository, number) {
      const entry = entries.get(key(repository));
      if (entry === undefined) return;
      entry.pulls = entry.pulls.filter((pr) => pr.number !== number);
    },
    clear: () => entries.clear(),
  };
}

/** Keep the cache true after a review action: the decision, tied to the commit it was made on, replaces the one on the row. */
export function applyDecision(cache: PullCache | undefined, repository: string, number: number, kind: string, commit: string): void {
  if (kind === 'approve') cache?.setDecision(repository, number, { kind: 'approved', commit });
  else if (kind === 'request_changes') cache?.setDecision(repository, number, { kind: 'changes_requested', commit });
  else if (kind === 'withdraw_decision') cache?.setDecision(repository, number, null);
}
