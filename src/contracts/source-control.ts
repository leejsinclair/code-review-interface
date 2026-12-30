// Neutral source-control contract (contracts/provider-contracts.md, "SourceControlProvider").
// Core code depends only on this interface; each platform's adapter under src/adapters/
// implements it (constitution VIII.1, VIII.2, VO-036). No method writes to the platform (FR-027); writes live in SourceControlWriter (feature 005).

import type { PlatformId, SignInCheck } from './shared.ts';
import type { Comment, ReviewCapability, ReviewDecision } from './source-control-writer.ts';

/** A repository on a source-control platform. `id` is the platform's path form, e.g. "owner/repo" or "workspace/repo". */
export type RepoRef = { platform: PlatformId; id: string };

export type PrState = 'open' | 'closed' | 'merged';

export type PullRequestInfo = {
  number: number;
  title: string;
  description: string;
  author: string;
  /** The author's account handle on the platform; `''` when the platform reports none. */
  authorHandle: string;
  sourceBranch: string;
  targetBranch: string;
  /**
   * The head commit id. On a list row it may be abbreviated, so two commit ids are compared by prefix,
   * never by strict equality (FR-019).
   */
  headCommit: string;
  state: PrState;
  /** ISO 8601. */
  updatedAt: string;
  /** Absent when the platform does not report it. */
  draft?: boolean;
  /** Label names. Absent when the platform reports none for pull requests; `[]` when this one has none. */
  labels?: string[];
  /** True when the source branch lives in another repository; its name then says nothing about this one's branches. */
  fromFork?: boolean;
  /** Handles of the people asked to review. Absent when the platform's list does not report them. */
  reviewers?: string[];
  /** Teams asked to review, on a platform that can ask one. */
  reviewerTeams?: string[];
};

/** The reviewer's own current decision, as read for a list. `commit` only when the platform records it. */
export type ListedDecision = { kind: ReviewDecision['kind']; commit?: string };

/**
 * What the platform says about a pull request beyond its files (specs/010-quick-approvals). Facts, never a verdict.
 * Each is null when it could not be read.
 */
export type ReviewSignals = {
  /** Every check on the head commit together; `none` when none ran. */
  checks: 'passed' | 'failed' | 'running' | 'none' | null;
  /**
   * When the author last handed it over: the latest of opening it, asking for a review, pushing and replying. Absent when
   * it could not be read, or when the signed-in reviewer has spoken since. About the pull request, never kept (VII.1).
   */
  waitingSince?: string;
  /** `unclear`: there are review comments and the platform does not say whether they are resolved. */
  threads: 'none' | 'open' | 'unclear' | null;
  /** Any reviewer's current decision asks for changes. */
  changesRequested: boolean | null;
  /** Handles of reviewers the platform says have started and not finished. Absent when there are none or it cannot tell. */
  reviewing?: string[];
  /** A thread the signed-in reviewer wrote in, not known to be resolved, ends with someone else's words. */
  repliedToMe?: true;
};

/** Who the signed-in reviewer is on the platform (feature 004, FR-020). Audit data only (constitution VII.2). */
export type CurrentUser = { handle: string; displayName: string };

export type CommitInfo = { sha: string; message: string; author: string; authoredAt: string };

export type ChangedFileStatus = 'added' | 'modified' | 'deleted' | 'renamed' | 'copied';

export type ChangedFileInfo = {
  path: string;
  previousPath?: string;
  status: ChangedFileStatus;
  linesAdded: number;
  linesRemoved: number;
  binary: boolean;
};

/**
 * Where a commit can be fetched from (R10): one remote URL per scheme (ssh, https) and the ref to fetch.
 * The workspace manager picks the URL whose scheme matches the reviewer's clone.
 */
export type HeadLocation = { remoteUrls: string[]; ref: string };

export interface SourceControlProvider {
  readonly id: PlatformId;
  /** Read-only call that confirms the stored credential works. */
  verifySignIn(): Promise<SignInCheck>;
  /**
   * The signed-in reviewer: a stable handle and a display name (the handle when the platform has no name).
   * One read-only GET, never cached. Rejects with an AdapterError `unauthorized` or `unavailable`. Used to
   * record who lowered a Critical class (feature 004) and reused by feature 008.
   */
  currentUser(): Promise<CurrentUser>;
  /** Normalised host/path forms matched against the clone's remotes. */
  cloneLocations(repo: RepoRef): string[];
  /**
   * The platform repository id for a remote already passed through `normaliseRemote` (`host/path`, no
   * scheme, user, port or `.git`, case-folded), or null when the remote is not on this platform (for a
   * self-hosted platform: not on its configured base address host). Pure, no network call. The inverse
   * of `cloneLocations` (feature 003 contracts 6.1).
   */
  repositoryForRemote(normalisedRemote: string): string | null;
  /** The pull request's page on the platform, for a person to open in a browser. Pure, no network call. */
  pullRequestUrl(repo: RepoRef, number: number): string;
  /** FR-001. */
  listOpenPullRequests(repo: RepoRef): Promise<PullRequestInfo[]>;
  /**
   * The signed-in reviewer's current decision on each of these open PRs; one with no decision, or whose
   * decision was withdrawn or dismissed, is left out. Read-only.
   * A check that fails for some pull requests is logged, and the pull requests whose check succeeded are
   * still reported (partial result). When the check fails for every pull request it rejects with an
   * AdapterError of code `unavailable`, so the caller can report the check as unavailable (FR-013).
   */
  myDecisions(repo: RepoRef, numbers: readonly number[]): Promise<Map<number, ListedDecision>>;
  /** FR-002, FR-052. A deleted PR rejects with AdapterError code `not_found`. */
  getPullRequest(repo: RepoRef, number: number): Promise<PullRequestInfo>;
  listCommits(repo: RepoRef, number: number): Promise<CommitInfo[]>;
  listChangedFiles(repo: RepoRef, number: number): Promise<ChangedFileInfo[]>;
  /** Used only when the head is not fetched locally (FR-038). */
  getUnifiedDiff(repo: RepoRef, number: number): Promise<string>;
  headLocation(repo: RepoRef, pr: PullRequestInfo): Promise<HeadLocation>;
  targetLocation(repo: RepoRef, pr: PullRequestInfo): Promise<HeadLocation>;
  /** Feature 005: the PR's comments, with thread id, anchor and outdated flag. Read-only. */
  listComments(repo: RepoRef, number: number): Promise<Comment[]>;
  /** Feature 005: the signed-in reviewer's own current decision on the PR, or null. Not readiness. Read-only. */
  myDecision(repo: RepoRef, number: number): Promise<ReviewDecision | null>;
  /** Feature 010: checks on `headCommit`, open threads and change requests. Read-only; a part that fails is null, never a rejection. */
  reviewSignals(repo: RepoRef, number: number, headCommit: string): Promise<ReviewSignals>;
  /** Feature 005: per-action eligibility with a reason, computed server-side. Read-only. */
  reviewCapability(repo: RepoRef, number: number): Promise<ReviewCapability>;
}
