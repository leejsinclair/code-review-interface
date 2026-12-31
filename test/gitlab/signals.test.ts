// specs/009 and 010 against the local GitLab: what Home reads for one merge request (`reviewSignals`,
// `myDecisions`, and the list's draft, label, fork and reviewer fields). The waiting clock and the draft
// marker depend on GitLab's own system note wording, which recorded fixtures cannot confirm.
//
// The adapter reads with the run's reviewer token. The reviewer's reply and approval, which the adapter under
// test does not make here, are posted on plain `fetch` with the reviewer's write token; the root token is the
// merge request author.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adapterDeps, createSourceControl } from '../../src/adapters/registry.ts';
import type { PullRequestInfo, RepoRef, ReviewSignals } from '../../src/contracts/source-control.ts';
import { loggedFetch } from '../helpers/logged-fetch.ts';
import { GitlabAdmin, GitlabSeeder, until } from '../seeder/gitlab-seeder.ts';
import { GITLAB_TOKEN, GITLAB_URL, gitlabGate } from './env.ts';

const gate = await gitlabGate();

test('GitLab review signals and own decisions', { ...gate, timeout: 600_000 }, async (t) => {
  const seeder = new GitlabSeeder({ baseUrl: GITLAB_URL, token: GITLAB_TOKEN });
  const admin = new GitlabAdmin({ baseUrl: GITLAB_URL, token: GITLAB_TOKEN });
  const run = await seeder.begin('signals');
  t.after(() => seeder.cleanup(), { timeout: 300_000 });

  const project = await seeder.createRepository('review');
  const fork = await seeder.forkRepository(project);
  await seeder.pushCommit(project, 'feature', [{ kind: 'add', path: 'a.txt', content: 'one\ntwo\n' }]);
  const pull = await seeder.openPullRequest(project, { source: 'feature', target: 'main', title: 'Signals' });
  await seeder.pushCommit(fork, 'patch', [{ kind: 'add', path: 'b.txt', content: 'fork\n' }]);
  const forkPull = await seeder.openPullRequest(project, { source: 'patch', target: 'main', title: 'From a fork', sourceRepo: fork });
  const writeToken = await seeder.createReviewerWriteToken();

  const logged = loggedFetch();
  const repo: RepoRef = { platform: 'gitlab', id: project.id };
  const sc = createSourceControl(
    'gitlab',
    adapterDeps('gitlab', logged.fetch, (request) => {
      const headers = new Headers(request.headers);
      headers.set('authorization', `Bearer ${run.reviewer.token}`);
      return new Request(request, { headers });
    }),
    { repository: repo, baseUrl: GITLAB_URL },
  );

  const mr = `/projects/${project.platformId}/merge_requests/${pull.number}`;
  let head = pull.headCommit;

  /** GitLab updates a merge request in background jobs, so each expectation is polled for. */
  const signals = (what: string, ready: (s: ReviewSignals) => boolean): Promise<ReviewSignals> =>
    until(async () => {
      const s = await sc.reviewSignals!(repo, pull.number, head);
      return ready(s) ? s : undefined;
    }, what);
  const listed = (what: string, number: number, ready: (p: PullRequestInfo) => boolean): Promise<PullRequestInfo> =>
    until(async () => (await sc.listOpenPullRequests(repo)).find((p) => p.number === number && ready(p)), what);
  const asReviewer = async (path: string, body?: object): Promise<void> => {
    const response = await fetch(`${GITLAB_URL}/api/v4${mr}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${writeToken}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal(response.status, 201, `POST ${path}`);
  };
  const after = (later: string | undefined, earlier: string | undefined): boolean =>
    later !== undefined && earlier !== undefined && Date.parse(later) > Date.parse(earlier);

  let openedAt: string | undefined;
  await t.test('a new merge request: no checks, no threads, waiting since it was opened', async () => {
    const s = await signals('the first read', (x) => x.checks === 'none');
    assert.equal(s.threads, 'none');
    assert.equal(s.changesRequested, false);
    assert.ok(s.waitingSince !== undefined);
    openedAt = s.waitingSince;
  });

  await t.test('a fork merge request is marked, one from the same project is not', async () => {
    assert.equal((await listed('the fork in the list', forkPull.number, () => true)).fromFork, true);
    assert.equal((await listed('the own branch in the list', pull.number, () => true)).fromFork, false);
  });

  await t.test('a pipeline reads as running, failed, then passed', async () => {
    for (const [state, checks] of [['running', 'running'], ['failed', 'failed'], ['success', 'passed']] as const) {
      await admin.call('POST', `/projects/${project.platformId}/statuses/${head}`, { state, name: 'ci', ref: 'feature' });
      await signals(`checks ${checks}`, (x) => x.checks === checks);
    }
  });

  let requestedAt: string | undefined;
  await t.test('a review request restarts the waiting clock; the label and reviewer are listed', async () => {
    const me = await admin.findUser(run.reviewer.username);
    await admin.call('PUT', mr, { reviewer_ids: [me!.id], labels: 'security' });
    requestedAt = (await signals('the request', (x) => after(x.waitingSince, openedAt))).waitingSince;
    const row = await listed('the label', pull.number, (p) => (p.labels ?? []).includes('security'));
    assert.deepEqual(row.reviewers, [run.reviewer.username]);
  });

  await t.test('my reply stops the clock; an answer to it restarts it and is reported', async () => {
    const thread = await admin.openDiffDiscussion(project.platformId, pull.number, { path: 'a.txt', line: 1, body: 'Why?' });
    await signals('the open thread', (x) => x.threads === 'open');
    await asReviewer(`/discussions/${thread.id}/notes`, { body: 'Mine' });
    const replied = await signals('the clock to stop', (x) => x.waitingSince === undefined);
    assert.notEqual(replied.repliedToMe, true);
    await admin.call('POST', `${mr}/discussions/${thread.id}/notes`, { body: 'Answer' });
    await signals('the answer', (x) => x.repliedToMe === true && after(x.waitingSince, requestedAt));
  });

  await t.test('a push restarts the clock, and the old pipeline does not pass the new head', async () => {
    const before = (await signals('the clock', (x) => x.waitingSince !== undefined)).waitingSince;
    head = await seeder.pushCommit(project, 'feature', [{ kind: 'add', path: 'c.txt', content: 'more\n' }]);
    const s = await signals('the push', (x) => x.checks !== null && after(x.waitingSince, before));
    // `running` while GitLab still lists the previous pipeline, `none` once it does not.
    assert.notEqual(s.checks, 'passed');
  });

  await t.test('draft is listed, and marking it ready restarts the clock', async () => {
    await admin.call('PUT', mr, { title: 'Draft: Signals' });
    await listed('the draft', pull.number, (p) => p.draft === true);
    const before = (await signals('the clock', (x) => x.waitingSince !== undefined)).waitingSince;
    await admin.call('PUT', mr, { title: 'Signals' });
    await listed('ready', pull.number, (p) => p.draft === false);
    await signals('the clock to restart', (x) => after(x.waitingSince, before));
  });

  await t.test('only my own approval is reported as my decision', async () => {
    const numbers = [pull.number, forkPull.number];
    // Another user's approval must not be taken for mine.
    await admin.call('POST', `/projects/${project.platformId}/merge_requests/${forkPull.number}/approve`);
    const { username } = await admin.call('GET', '/user');
    await until(() => admin.approvedBy(project.platformId, forkPull.number, username), "the other user's approval");
    assert.deepEqual([...(await sc.myDecisions!(repo, numbers))], []);
    await asReviewer('/approve');
    const decisions = await until(async () => {
      const found = await sc.myDecisions!(repo, numbers);
      return found.size > 0 ? found : undefined;
    }, 'the approval');
    assert.deepEqual([...decisions], [[pull.number, { kind: 'approved' }]]);
  });

  await t.test('every adapter request was a GET to GitLab', () => {
    assert.ok(logged.requests.length > 0);
    for (const r of logged.requests) assert.deepEqual([r.method, r.host], ['GET', new URL(GITLAB_URL).host]);
  });
});
