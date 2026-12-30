// Spec 010: what each adapter reports about checks, open threads and change requests. GETs only; a part that fails is
// null and the others are still reported.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBitbucketCloudSourceControl } from '../../src/adapters/bitbucket/source-control.ts';
import { createGithubSourceControl } from '../../src/adapters/github/source-control.ts';
import { createGitlabSourceControl } from '../../src/adapters/gitlab/source-control.ts';
import { createReadOnlyQuery, ReadOnlyViolationError } from '../../src/adapters/read-only-http.ts';
import { waitingFrom } from '../../src/adapters/signals.ts';
import { AdapterError } from '../../src/contracts/shared.ts';

const HEAD = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
/** Answers by the end of the path; a path with no answer fails. */
const deps = (answers: Record<string, unknown>) => ({
  authorize: (r: Request) => r,
  fetch: async (url: string) => {
    const path = new URL(url).pathname;
    const hit = Object.entries(answers).find(([end]) => path.endsWith(end));
    if (hit === undefined) throw new AdapterError('unauthorized', 'test');
    return new Response(JSON.stringify(hit[1]), { headers: { 'content-type': 'application/json' } });
  },
}) as never;
const repo = (platform: string) => ({ platform, id: 'acme/widgets' });

const github = (over: Record<string, unknown> = {}) =>
  createGithubSourceControl(deps({
    '/status': { state: 'pending', total_count: 0 }, '/check-runs': { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'success' }] },
    '/pulls/1/comments': [], '/pulls/1/reviews': [], ...over,
  })).reviewSignals(repo('github'), 1, HEAD);
const runs = (...list: [string, string | null][]) => ({ '/check-runs': { total_count: list.length, check_runs: list.map(([status, conclusion]) => ({ status, conclusion })) } });

test('GitHub: check runs and commit statuses together; no status at all is not "pending"', async () => {
  assert.deepEqual(await github(), { checks: 'passed', threads: 'none', changesRequested: false });
  assert.equal((await github(runs(['completed', 'success'], ['completed', 'skipped']))).checks, 'passed');
  assert.equal((await github(runs(['completed', 'success'], ['in_progress', null]))).checks, 'running');
  assert.equal((await github(runs(['in_progress', null], ['completed', 'timed_out']))).checks, 'failed');
  assert.equal((await github(runs(['completed', 'skipped']))).checks, 'none', 'a skipped check proves nothing');
  assert.equal((await github({ ...runs(), '/status': { state: 'failure', total_count: 2 } })).checks, 'failed');
  assert.equal((await github({ '/status': { state: 'pending', total_count: 1 } })).checks, 'running');
});

test('GitHub: review comments are unclear, and only a reviewer\'s latest review counts', async () => {
  assert.equal((await github({ '/pulls/1/comments': [{ id: 1 }] })).threads, 'unclear');
  const review = (login: string, state: string) => ({ user: { login }, state });
  assert.equal((await github({ '/pulls/1/reviews': [review('dana', 'CHANGES_REQUESTED'), review('dana', 'COMMENTED')] })).changesRequested, true);
  assert.equal((await github({ '/pulls/1/reviews': [review('dana', 'CHANGES_REQUESTED'), review('Dana', 'APPROVED')] })).changesRequested, false);
});

test('a part the token may not read is null and the rest is reported', async () => {
  const sc = createGithubSourceControl(deps({ '/status': { state: 'success', total_count: 1 }, '/pulls/1/comments': [], '/pulls/1/reviews': [] }));
  assert.deepEqual(await sc.reviewSignals(repo('github'), 1, HEAD), { checks: null, threads: 'none', changesRequested: false });
});

test('GitLab: the head pipeline, unresolved discussions and the reviewers list', async () => {
  const read = (pipeline: unknown, over: Record<string, unknown> = {}) =>
    createGitlabSourceControl(deps({
      '/merge_requests/1': { sha: HEAD, head_pipeline: pipeline }, '/discussions': [{ notes: [{ resolvable: false }] }, { notes: [{ resolvable: true, resolved: true }] }], '/reviewers': [{ state: 'unreviewed' }], ...over,
    }), { baseUrl: 'http://gitlab.test' } as never).reviewSignals(repo('gitlab'), 1, HEAD);
  assert.deepEqual(await read({ sha: HEAD, status: 'success' }), { checks: 'passed', threads: 'none', changesRequested: false });
  assert.equal((await read({ sha: OLD, status: 'success' })).checks, 'running', 'the pipeline of an earlier push does not count');
  assert.equal((await read({ sha: OLD, ref: 'refs/merge-requests/1/merge', status: 'success' })).checks, 'passed');
  assert.equal((await read({ sha: HEAD, status: 'manual' })).checks, 'running');
  assert.equal((await read({ sha: HEAD, status: 'failed' })).checks, 'failed');
  assert.equal((await read(null)).checks, 'none');
  assert.equal((await read(undefined)).checks, null);
  assert.equal((await read(null, { '/merge_requests/1': { sha: OLD, head_pipeline: { sha: OLD, status: 'success' } } })).checks, null, 'the head moved');
  assert.equal((await read(null, { '/discussions': [{ notes: [{ resolvable: true, resolved: false }] }] })).threads, 'open');
  assert.equal((await read(null, { '/reviewers': [{ state: 'requested_changes' }] })).changesRequested, true);
});

test('Bitbucket: build statuses, inline comments not resolved, open tasks and participants', async () => {
  const read = (over: Record<string, unknown> = {}) =>
    createBitbucketCloudSourceControl(deps({ '/pullrequests/1': { task_count: 0, participants: [] }, '/statuses': { values: [{ state: 'SUCCESSFUL' }] }, '/comments': { values: [] }, ...over })).reviewSignals(repo('bitbucket-cloud'), 1, HEAD);
  assert.deepEqual(await read(), { checks: 'passed', threads: 'none', changesRequested: false });
  assert.equal((await read({ '/statuses': { values: [{ state: 'SUCCESSFUL' }, { state: 'STOPPED' }] } })).checks, 'failed');
  assert.equal((await read({ '/statuses': { values: [{ state: 'INPROGRESS' }] } })).checks, 'running');
  assert.equal((await read({ '/statuses': { values: [] } })).checks, 'none');
  const inline = { inline: { path: 'a.js' } };
  assert.equal((await read({ '/comments': { values: [inline] } })).threads, 'open');
  assert.equal((await read({ '/comments': { values: [{ ...inline, resolution: { type: 'comment_resolution' } }, { ...inline, deleted: true }, {}] } })).threads, 'none');
  assert.equal((await read({ '/pullrequests/1': { task_count: 1, participants: [{ state: 'changes_requested' }] } })).threads, 'open');
  assert.equal((await read({ '/pullrequests/1': { participants: [{ state: 'changes_requested' }] } })).changesRequested, true);
});

test('a reply after my own words in an open thread is reported, on every platform', async () => {
  const gitlab = (discussions: unknown, reviewers: unknown = []) =>
    createGitlabSourceControl(deps({ '/merge_requests/1': { sha: HEAD, head_pipeline: null }, '/user': { username: 'lee' }, '/discussions': discussions, '/reviewers': reviewers }), { baseUrl: 'http://gitlab.test' } as never).reviewSignals(repo('gitlab'), 1, HEAD);
  const note = (username: string, over: object = {}) => ({ author: { username }, resolvable: true, resolved: false, ...over });
  assert.equal((await gitlab([{ notes: [note('Lee'), note('ines')] }])).repliedToMe, true);
  assert.equal((await gitlab([{ notes: [note('lee'), note('ines'), note('lee')] }])).repliedToMe, undefined, 'I spoke last');
  assert.equal((await gitlab([{ notes: [note('ines'), note('tom')] }])).repliedToMe, undefined, 'not my thread');
  assert.equal((await gitlab([{ notes: [note('lee', { resolved: true }), note('ines')] }])).repliedToMe, undefined, 'resolved');
  assert.equal((await gitlab([{ notes: [note('lee'), note('ines', { system: true })] }])).repliedToMe, undefined, 'a system note is not a reply');
  assert.deepEqual((await gitlab([], [{ user: { username: 'dana' }, state: 'review_started' }, { user: { username: 'tom' }, state: 'unreviewed' }])).reviewing, ['dana']);

  const comment = (id: number, login: string, in_reply_to_id?: number) => ({ id, user: { login }, ...(in_reply_to_id === undefined ? {} : { in_reply_to_id }) });
  const mine = { '/user': { login: 'Lee' } };
  assert.equal((await github({ ...mine, '/pulls/1/comments': [comment(1, 'lee'), comment(2, 'ines', 1)] })).repliedToMe, true);
  assert.equal((await github({ ...mine, '/pulls/1/comments': [comment(1, 'lee'), comment(2, 'ines')] })).repliedToMe, undefined);

  const bb = (values: unknown[]) =>
    createBitbucketCloudSourceControl(deps({ '/user': { account_id: 'me' }, '/pullrequests/1': { task_count: 0, participants: [] }, '/statuses': { values: [] }, '/comments': { values } })).reviewSignals(repo('bitbucket-cloud'), 1, HEAD);
  const on = { inline: { path: 'a.js' } };
  assert.equal((await bb([{ id: 1, user: { account_id: 'me' }, ...on }, { id: 2, user: { account_id: 'x' }, parent: { id: 1 }, ...on }])).repliedToMe, true);
  assert.equal((await bb([{ id: 1, user: { account_id: 'me' }, ...on, resolution: {} }, { id: 2, user: { account_id: 'x' }, parent: { id: 1 }, ...on }])).repliedToMe, undefined);
});

test('GitHub: one fixed query says which threads are resolved; without its answer they stay unclear', async () => {
  const asked: unknown[] = [];
  const read = (threads: unknown, comments: unknown[] = [{ id: 1 }]) =>
    createGithubSourceControl({
      ...(deps({ '/status': { total_count: 0 }, '/check-runs': { total_count: 0, check_runs: [] }, '/pulls/1/comments': comments, '/pulls/1/reviews': [], '/user': { login: 'lee' } }) as object),
      query: async (url: string, document: string, variables: unknown) => {
        asked.push([url, /^query\b/.test(document), variables]);
        if (threads === null) throw new AdapterError('unauthorized', 'test');
        return { repository: { pullRequest: { reviewThreads: threads } } };
      },
    } as never).reviewSignals(repo('github'), 1, HEAD);
  const thread = (isResolved: boolean, ...logins: string[]) => ({ isResolved, comments: { nodes: logins.map((login) => ({ author: { login } })) } });
  const page = (nodes: unknown[], hasNextPage = false) => ({ pageInfo: { hasNextPage }, nodes });
  assert.equal((await read(page([thread(true, 'lee', 'ines')]))).threads, 'none');
  assert.deepEqual(asked, [['https://api.github.com/graphql', true, { owner: 'acme', name: 'widgets', number: 1 }]], 'asked once');
  assert.equal((await read(page([thread(true, 'lee', 'ines')]))).repliedToMe, undefined, 'a reply in a resolved thread is done with');
  const open = await read(page([thread(false, 'lee', 'ines'), thread(true)]));
  assert.deepEqual([open.threads, open.repliedToMe], ['open', true]);
  assert.equal((await read(page([thread(true)], true))).threads, 'unclear', 'more threads than were read');
  assert.equal((await read(null)).threads, 'unclear');
  asked.length = 0;
  assert.equal((await read(page([]), [])).threads, 'none');
  assert.deepEqual(asked, [], 'nothing to ask about');
});

test('the query layer sends a query and refuses anything that could change something', async () => {
  const sent: RequestInit[] = [];
  let status = 200;
  let body: unknown = { data: { ok: 1 } };
  const query = createReadOnlyQuery({ platform: 'p', fetch: async (_url, init) => (sent.push(init!), new Response(JSON.stringify(body), { status })) });
  assert.deepEqual(await query('https://x.test/q', 'query($n: Int!) { a(n: $n) }', { n: 1 }, { headers: { authorization: 'k' } }), { ok: 1 });
  assert.deepEqual([sent[0]!.method, sent[0]!.redirect, sent[0]!.body], ['POST', 'manual', '{"query":"query($n: Int!) { a(n: $n) }","variables":{"n":1}}']);
  for (const bad of ['mutation { a }', ' { a }', 'query A { a } mutation B { b }', 'query A { a } query B { b }', 'subscription { a }']) await assert.rejects(query('https://x.test/q', bad, {}), ReadOnlyViolationError, bad);
  assert.equal(sent.length, 1);
  body = { data: null, errors: [{ message: 'no' }] };
  await assert.rejects(query('https://x.test/q', 'query { a }', {}), AdapterError);
  status = 302;
  await assert.rejects(query('https://x.test/q', 'query { a }', {}), AdapterError, 'a redirect is not followed');
});

test('waiting starts when the author last handed it over, and stops counting once the reviewer has answered', () => {
  const day = (n: number): string => `2026-11-0${n}T10:00:00.000Z`;
  const opened = { at: day(1), by: 'ines', starts: true };
  assert.equal(waitingFrom([opened, { at: day(2), by: 'tom' }], 'ines', 'lee'), day(1), 'someone else speaking changes nothing');
  assert.equal(waitingFrom([opened, { at: day(3), by: 'Ines' }], 'ines', 'lee'), day(3), 'the author replied');
  assert.equal(waitingFrom([opened, { at: day(4), by: '', starts: true }, { at: day(2), by: 'lee' }], 'ines', 'lee'), day(4), 'a push after my comment');
  assert.equal(waitingFrom([opened, { at: day(5), by: 'lee' }], 'ines', 'lee'), undefined, 'the author has to act now');
  assert.equal(waitingFrom([{ at: 'nonsense', by: 'ines' }], 'ines', 'lee'), undefined);
});

test('each platform says when a pull request was handed over', async () => {
  const [t1, t2, t3] = ['2026-11-01T10:00:00.000Z', '2026-11-02T10:00:00.000Z', '2026-11-03T10:00:00.000Z'];
  const gh = await github({ '/user': { login: 'lee' }, '/pulls/1': { user: { login: 'ines' }, created_at: t1 }, '/issues/1/timeline': [{ event: 'review_requested', created_at: t2 }, { event: 'commented', user: { login: 'tom' }, created_at: t3 }] });
  assert.equal(gh.waitingSince, t2);
  const gl = createGitlabSourceControl(deps({
    '/merge_requests/1': { sha: HEAD, head_pipeline: null, created_at: t1, author: { username: 'ines' } }, '/user': { username: 'lee' }, '/reviewers': [],
    '/discussions': [{ notes: [{ system: true, body: 'added 2 commits\n\n* a', created_at: t3, author: { username: 'ines' } }] }, { notes: [{ body: 'hm', created_at: t2, author: { username: 'lee' } }] }],
  }), { baseUrl: 'http://gitlab.test' } as never).reviewSignals(repo('gitlab'), 1, HEAD);
  assert.equal((await gl).waitingSince, t3);
  const update = (date: string, hash: string, extra: object = {}) => ({ update: { date, source: { commit: { hash } }, ...extra } });
  const bb = createBitbucketCloudSourceControl(deps({
    '/user': { account_id: 'me' }, '/pullrequests/1': { task_count: 0, participants: [], created_on: t1, author: { account_id: 'x' } }, '/statuses': { values: [] }, '/comments': { values: [] },
    '/activity': { values: [update(t3, 'b'), update(t2, 'b'), update(t1, 'a')] },
  })).reviewSignals(repo('bitbucket-cloud'), 1, HEAD);
  assert.equal((await bb).waitingSince, t2, 'an edit of the title is not a push');
});
