// Spec 010: what each adapter reports about checks, open threads and change requests. GETs only; a part that fails is
// null and the others are still reported.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBitbucketCloudSourceControl } from '../../src/adapters/bitbucket/source-control.ts';
import { createGithubSourceControl } from '../../src/adapters/github/source-control.ts';
import { createGitlabSourceControl } from '../../src/adapters/gitlab/source-control.ts';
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
