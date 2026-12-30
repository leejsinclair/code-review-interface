// GitHub source-control adapter over REST v3 (research R16, contracts/provider-contracts.md).
// Every call is a GET through the read-only layer, except one fixed query for resolved threads (VIII.3); the credential reaches a request only
// through `authorize` (R6). A PR head, including a fork's, is fetched from the base repository's
// `refs/pull/<n>/head` (R10).

import { decisionsAcross } from '../my-decisions.ts';
import { answered, readSignals, waitingFrom, worstCheck } from '../signals.ts';
import { AdapterError, type AdapterDeps, type AdapterDescriptor, type SignInCheck } from '../../contracts/shared.ts';
import type {
  ChangedFileInfo,
  ChangedFileStatus,
  CommitInfo,
  CurrentUser,
  HeadLocation,
  PullRequestInfo,
  RepoRef,
  SourceControlProvider,
} from '../../contracts/source-control.ts';
import type { Anchor, Comment, ReviewCapability, ReviewDecision } from '../../contracts/source-control-writer.ts';

export const GITHUB_ID = 'github';
const API = 'https://api.github.com';
const JSON_TYPE = 'application/vnd.github+json';
const DIFF_TYPE = 'application/vnd.github.diff';
/** Pages followed before the rest is reported as a gap (`truncated`). */
const PAGE_CAP = 10;

export const GITHUB_DESCRIPTOR: AdapterDescriptor = {
  id: GITHUB_ID,
  displayName: 'GitHub',
  signInFields: [{ name: 'secret', label: 'Personal access token', secret: true }],
  writeAccess: 'a fine-grained token with read and write access to pull requests, or a classic token with the repo scope',
};

type Json = Record<string, unknown>;

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const obj = (value: unknown): Json => (value !== null && typeof value === 'object' ? (value as Json) : {});
const iso = (value: unknown): string => {
  const time = Date.parse(str(value));
  return Number.isNaN(time) ? str(value) : new Date(time).toISOString();
};

/** Sends one authorised GET through the read-only fetch. */
export async function authorisedGet(deps: AdapterDeps, url: string, accept: string): Promise<Response> {
  const request = deps.authorize(new Request(url, { headers: { accept } }));
  const headers: Record<string, string> = {};
  request.headers.forEach((value, name) => {
    headers[name] = value;
  });
  return deps.fetch(url, { headers });
}

/** The `rel="next"` URL of a Link header, if any. */
function nextLink(response: Response): string | null {
  const link = response.headers.get('link');
  if (link === null) return null;
  for (const part of link.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

function repoPath(repo: RepoRef): string {
  const [owner, name, ...rest] = repo.id.split('/');
  if (!owner || !name || rest.length > 0) throw new Error(`repository id must be owner/repo: ${repo.id}`);
  return `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

function toPullRequest(raw: Json): PullRequestInfo {
  const state = str(raw.state);
  return {
    number: Number(raw.number),
    title: str(raw.title),
    description: str(raw.body),
    author: str(obj(raw.user).login),
    authorHandle: str(obj(raw.user).login),
    sourceBranch: str(obj(raw.head).ref),
    targetBranch: str(obj(raw.base).ref),
    headCommit: str(obj(raw.head).sha).toLowerCase(),
    state: state === 'open' ? 'open' : raw.merged === true || raw.merged_at ? 'merged' : 'closed',
    updatedAt: iso(raw.updated_at),
    draft: raw.draft === true,
    labels: Array.isArray(raw.labels) ? raw.labels.map((l) => str(obj(l).name)) : [],
    ...(Array.isArray(raw.requested_reviewers) ? { reviewers: raw.requested_reviewers.map((r) => str(obj(r).login)) } : {}),
    ...(Array.isArray(raw.requested_teams) ? { reviewerTeams: raw.requested_teams.map((t) => str(obj(t).name)) } : {}),
    // A deleted fork leaves `head.repo` null.
    fromFork: str(obj(obj(raw.head).repo).full_name).toLowerCase() !== str(obj(obj(raw.base).repo).full_name).toLowerCase(),
  };
}

const LISTED_KIND: Record<string, ReviewDecision['kind']> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested' };

const STATUS: Record<string, ChangedFileStatus> = {
  added: 'added',
  removed: 'deleted',
  modified: 'modified',
  changed: 'modified',
  unchanged: 'modified',
  renamed: 'renamed',
  copied: 'copied',
};

function toChangedFile(raw: Json): ChangedFileInfo {
  const additions = Number(raw.additions ?? 0);
  const deletions = Number(raw.deletions ?? 0);
  const status = STATUS[str(raw.status)] ?? 'modified';
  const file: ChangedFileInfo = {
    path: str(raw.filename),
    status,
    linesAdded: additions,
    linesRemoved: deletions,
    // GitHub omits `patch` for binary files; a pure rename has no patch either but is not binary.
    binary: raw.patch === undefined && additions === 0 && deletions === 0 && status !== 'renamed' && status !== 'copied',
  };
  if (typeof raw.previous_filename === 'string') file.previousPath = raw.previous_filename;
  return file;
}

function locations(repo: RepoRef, ref: string): HeadLocation {
  const id = repo.id.toLowerCase();
  return { remoteUrls: [`https://github.com/${id}.git`, `git@github.com:${id}.git`], ref };
}

function toComment(raw: Json): Comment {
  const user = obj(raw.user);
  const created = iso(raw.created_at);
  const updated = iso(raw.updated_at);
  const id = String(raw.id);
  const startsThread = raw.in_reply_to_id === undefined || raw.in_reply_to_id === null;
  const line = raw.line ?? raw.original_line;
  let anchor: Anchor | null = null;
  if (typeof raw.path === 'string' && typeof line === 'number') {
    const start = raw.start_line ?? raw.original_start_line;
    anchor = {
      path: raw.path,
      side: str(raw.side) === 'LEFT' ? 'base' : 'head',
      startLine: typeof start === 'number' ? start : line,
      endLine: line,
      commit: str(raw.commit_id) || str(raw.original_commit_id),
    };
  }
  return {
    id,
    threadId: startsThread ? id : String(raw.in_reply_to_id),
    startsThread,
    author: { id: String(user.id ?? str(user.login)), name: str(user.login), handle: str(user.login) },
    body: str(raw.body),
    createdAt: created,
    editedAt: updated !== created && updated !== '' ? updated : null,
    anchor,
    outdated: anchor !== null && raw.line === null,
    postedByTool: false,
  };
}

const STATUS_CHECK: Record<string, 'passed' | 'failed' | 'running'> = { success: 'passed', pending: 'running' };
const RUN_CHECK: Record<string, 'passed' | 'ignored'> = { success: 'passed', neutral: 'ignored', skipped: 'ignored' };

/** REST has no resolved flag on a review comment. Read only: one `query`, sent as it stands (VIII.3). */
const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) { pageInfo { hasNextPage } nodes { isResolved comments(first: 100) { nodes { author { login } } } } }
    }
  }
}`;

const ALLOWED: ReviewCapability[keyof ReviewCapability] = { allowed: true };

export function createGithubSourceControl(deps: AdapterDeps): SourceControlProvider {
  const getJson = async (url: string): Promise<unknown> => (await authorisedGet(deps, url, JSON_TYPE)).json();

  const getPages = async (url: string): Promise<Json[]> => {
    const items: Json[] = [];
    let next: string | null = url;
    for (let page = 0; next !== null; page += 1) {
      if (page === PAGE_CAP) throw new AdapterError('truncated', GITHUB_ID, `${GITHUB_ID}: more than ${PAGE_CAP} pages`);
      const response = await authorisedGet(deps, next, JSON_TYPE);
      const body = await response.json();
      if (Array.isArray(body)) items.push(...(body as Json[]));
      next = nextLink(response);
    }
    return items;
  };

  /** One GET of the signed-in user (no cache): the one place this adapter reads `/user`. */
  const readUser = async (): Promise<CurrentUser> => {
    const user = obj(await getJson(`${API}/user`));
    const handle = str(user.login);
    const name = str(user.name);
    return { handle, displayName: name === '' ? handle : name };
  };

  let me: Promise<string> | undefined;
  const myLogin = (): Promise<string> => (me ??= readUser().then((u) => u.handle.toLowerCase()).catch((error: unknown) => {
    me = undefined; // a failed lookup is not remembered
    throw error;
  }));

  return {
    id: GITHUB_ID,

    async verifySignIn(): Promise<SignInCheck> {
      try {
        return { ok: true, account: (await readUser()).handle };
      } catch (error) {
        if (error instanceof AdapterError) return { ok: false, reason: `the token was not accepted (${error.code})` };
        throw error;
      }
    },

    currentUser: readUser,

    // `ssh.github.com` is GitHub's SSH-over-443 host (the port is dropped before this is asked).
    cloneLocations: (repo) => [`github.com/${repo.id.toLowerCase()}`, `ssh.github.com/${repo.id.toLowerCase()}`],

    repositoryForRemote(remote) {
      const match = /^(?:ssh\.)?github\.com\/([^/]+\/[^/]+)$/.exec(remote);
      return match === null ? null : (match[1] ?? null);
    },

    pullRequestUrl: (repo, number) => `https://github.com/${repoPath(repo)}/pull/${number}`,

    async listOpenPullRequests(repo) {
      const raw = await getPages(`${API}/repos/${repoPath(repo)}/pulls?state=open&per_page=100`);
      return raw.map(toPullRequest);
    },

    async myDecisions(repo, numbers) {
      const login = await myLogin();
      return decisionsAcross(GITHUB_ID, numbers, async (number) => {
        const reviews = await getPages(`${API}/repos/${repoPath(repo)}/pulls/${number}/reviews?per_page=100`);
        // Reviews arrive oldest first; comments do not change the verdict, so only my last real one counts.
        const mine = reviews.filter((r) => str(obj(r.user).login).toLowerCase() === login && str(r.state) !== 'COMMENTED' && str(r.state) !== 'PENDING');
        const last = mine.at(-1);
        const kind = LISTED_KIND[str(last?.state)];
        if (last === undefined || kind === undefined) return null;
        const commit = str(last.commit_id).toLowerCase();
        return commit === '' ? { kind } : { kind, commit };
      });
    },

    async listComments(repo, number) {
      const base = `${API}/repos/${repoPath(repo)}`;
      const [review, issue] = await Promise.all([
        getPages(`${base}/pulls/${number}/comments?per_page=100`),
        getPages(`${base}/issues/${number}/comments?per_page=100`),
      ]);
      return [...review, ...issue].map(toComment);
    },

    async myDecision(repo, number): Promise<ReviewDecision | null> {
      const login = await myLogin();
      const reviews = await getPages(`${API}/repos/${repoPath(repo)}/pulls/${number}/reviews?per_page=100`);
      const mine = reviews.filter(
        (r) => str(obj(r.user).login).toLowerCase() === login && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(str(r.state)),
      );
      const last = mine.at(-1);
      if (last === undefined || str(last.state) === 'DISMISSED') return null;
      const message = str(last.body);
      return {
        kind: str(last.state) === 'APPROVED' ? 'approved' : 'changes_requested',
        message: message === '' ? null : message,
        commit: str(last.commit_id).toLowerCase(),
        decidedAt: iso(last.submitted_at),
        stale: false, // core compares `commit` with the current head
        platformId: String(last.id),
      };
    },

    async reviewSignals(repo, number, headCommit) {
      const base = `${API}/repos/${repoPath(repo)}`;
      const commit = `${base}/commits/${encodeURIComponent(headCommit)}`;
      let read: Promise<Json[]> | undefined;
      const comments = (): Promise<Json[]> => (read ??= getPages(`${base}/pulls/${number}/comments?per_page=100`));
      /** The authors of each unresolved thread, oldest first; null when only REST answers, which cannot tell. */
      let asked: Promise<{ open: string[][]; all: boolean } | null> | undefined;
      const unresolved = () =>
        (asked ??= (async () => {
          if (deps.query === undefined) return null;
          const url = `${API}/graphql`;
          const headers: Record<string, string> = {};
          deps.authorize(new Request(url)).headers.forEach((value, name) => (headers[name] = value));
          const [owner, name] = repo.id.split('/') as [string, string];
          const data = await deps.query(url, THREADS_QUERY, { owner, name, number }, { headers }).catch(() => null);
          const found = obj(obj(obj(obj(data).repository).pullRequest).reviewThreads);
          if (!Array.isArray(found.nodes)) return null;
          const open = (found.nodes as Json[]).filter((t) => t.isResolved !== true);
          return { all: obj(found.pageInfo).hasNextPage !== true, open: open.map((t) => ((obj(t.comments).nodes as Json[] | undefined) ?? []).map((c) => str(obj(c.author).login))) };
        })());
      return readSignals({
        async checks() {
          const runs = async (): Promise<Json[]> => {
            const items: Json[] = [];
            for (let page = 1; page <= PAGE_CAP; page += 1) {
              const body = obj(await getJson(`${commit}/check-runs?per_page=100${page === 1 ? '' : `&page=${page}`}`));
              const found = Array.isArray(body.check_runs) ? (body.check_runs as Json[]) : [];
              items.push(...found);
              if (found.length === 0 || items.length >= Number(body.total_count)) return items;
            }
            throw new AdapterError('truncated', GITHUB_ID);
          };
          const [combined, checkRuns] = await Promise.all([getJson(`${commit}/status?per_page=100`).then(obj), runs()]);
          return worstCheck([
            // With no statuses at all the combined state still says `pending`.
            ...(Number(combined.total_count) > 0 ? [STATUS_CHECK[str(combined.state)] ?? ('failed' as const)] : []),
            ...checkRuns.map((r) => (r.status !== 'completed' ? ('running' as const) : (RUN_CHECK[str(r.conclusion)] ?? ('failed' as const)))),
          ]);
        },
        async threads() {
          if ((await comments()).length === 0) return 'none';
          const known = await unresolved();
          return known === null ? 'unclear' : known.open.length > 0 ? 'open' : known.all ? 'none' : 'unclear';
        },
        async waitingSince() {
          const pull = obj(await getJson(`${base}/pulls/${number}`));
          const timeline = await getPages(`${base}/issues/${number}/timeline?per_page=100`);
          const author = str(obj(pull.user).login);
          return waitingFrom(
            [
              { at: pull.created_at, by: author, starts: true },
              // A push has no event of its own, so its commits' dates stand in for it.
              ...timeline.map((e) => ({
                at: e.event === 'committed' ? obj(e.committer).date : e.event === 'reviewed' ? e.submitted_at : e.created_at,
                by: ['commented', 'reviewed'].includes(str(e.event)) ? str(obj(e.user ?? e.actor).login) : '',
                starts: ['committed', 'head_ref_force_pushed', 'review_requested', 'ready_for_review'].includes(str(e.event)),
              })),
              ...(await comments()).map((c) => ({ at: c.created_at, by: str(obj(c.user).login) })),
            ],
            author,
            await myLogin(),
          );
        },
        async repliedToMe() {
          if ((await comments()).length === 0) return false;
          const known = await unresolved();
          if (known !== null) return answered(known.open, await myLogin());
          const threads = new Map<string, string[]>();
          for (const c of await comments()) {
            const id = String(c.in_reply_to_id ?? c.id);
            threads.set(id, [...(threads.get(id) ?? []), str(obj(c.user).login)]);
          }
          return threads.size > 0 && answered(threads.values(), await myLogin());
        },
        async changesRequested() {
          const latest = new Map<string, string>();
          for (const r of await getPages(`${base}/pulls/${number}/reviews?per_page=100`)) {
            if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(str(r.state))) latest.set(str(obj(r.user).login).toLowerCase(), str(r.state));
          }
          return [...latest.values()].includes('CHANGES_REQUESTED');
        },
      });
    },

    async reviewCapability() {
      // GitHub offers every action; a refusal (forbidden) is the fallback if a token lacks the scope.
      // No merge, close or other action exists here by design.
      return {
        comment: ALLOWED,
        line_comment: ALLOWED,
        reply: ALLOWED,
        edit_comment: ALLOWED,
        delete_comment: ALLOWED,
        approve: ALLOWED,
        request_changes: ALLOWED,
        withdraw_decision: ALLOWED,
      };
    },

    async getPullRequest(repo, number) {
      return toPullRequest(obj(await getJson(`${API}/repos/${repoPath(repo)}/pulls/${number}`)));
    },

    async listCommits(repo, number): Promise<CommitInfo[]> {
      const raw = await getPages(`${API}/repos/${repoPath(repo)}/pulls/${number}/commits?per_page=100`);
      return raw.map((c) => {
        const commit = obj(c.commit);
        const author = obj(commit.author);
        return { sha: str(c.sha).toLowerCase(), message: str(commit.message), author: str(author.name), authoredAt: iso(author.date) };
      });
    },

    async listChangedFiles(repo, number) {
      const raw = await getPages(`${API}/repos/${repoPath(repo)}/pulls/${number}/files?per_page=100`);
      return raw.map(toChangedFile);
    },

    async getUnifiedDiff(repo, number) {
      return (await authorisedGet(deps, `${API}/repos/${repoPath(repo)}/pulls/${number}`, DIFF_TYPE)).text();
    },

    async headLocation(repo, pr) {
      return locations(repo, `refs/pull/${pr.number}/head`);
    },

    async targetLocation(repo, pr) {
      return locations(repo, `refs/heads/${pr.targetBranch}`);
    },
  };
}
