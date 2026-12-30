// Spec 010 over HTTP, through the composed app: the facts read after the list, and one click that approves.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { startWorkbench } from '../helpers/fake-ai-cli.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const LOCK_DIFF = 'diff --git a/package-lock.json b/package-lock.json\n--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1 +1 @@\n-  "version": "1.0.0"\n+  "version": "1.0.1"\n';

/** Pull request 2 (by someone else) with its diff and signals under the test's control. */
async function bench(t: { after(fn: () => unknown): void }, start: { diff?: string } = {}) {
  const state = { diff: start.diff ?? LOCK_DIFF, conclusion: 'success', comments: [] as Json[], head: '' };
  const writes: { path: string; body: Json }[] = [];
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  const b = await startWorkbench(t, {
    composed: true,
    async intercept(url, init) {
      const { host, pathname } = new URL(url);
      if (host !== 'api.github.com' || !pathname.startsWith('/repos/acme/widgets/')) return undefined;
      const path = pathname.slice('/repos/acme/widgets'.length);
      if ((init?.method ?? 'GET') !== 'GET') {
        writes.push({ path, body: JSON.parse(String(init?.body)) as Json });
        return json({ id: 7, user: { login: 'alice-dev' }, state: 'APPROVED', body: '', submitted_at: '2026-11-08T00:00:00Z', commit_id: 'x' });
      }
      if (path === '/pulls/2' && (new Headers(init?.headers).get('accept') ?? '').includes('diff')) return new Response(state.diff);
      if (/^\/commits\/[^/]+\/check-runs$/.test(path)) return json({ total_count: 1, check_runs: [{ status: 'completed', conclusion: state.conclusion }] });
      if (/^\/commits\/[^/]+\/status$/.test(path)) return json({ state: 'pending', total_count: 0 });
      if (path === '/pulls/2/comments') return json(state.comments);
      if (path === '/pulls/2/reviews') return json([]);
      return undefined;
    },
  });
  const listed = ((await b.client.get('/api/pulls?repository=acme%2Fwidgets')).json as Json).pulls.find((p: Json) => p.number === 2) as Json;
  const body = (extra: Json = {}): Json => ({ repository: 'acme/widgets', prNumber: 2, expectedHead: listed.headCommit, requestId: randomUUID(), ...extra });
  const sessions = async (): Promise<Json[]> => (await b.client.get('/api/sessions')).json as Json[];
  const facts = async (): Promise<Json> => ((await b.client.get('/api/pulls/facts?repository=acme%2Fwidgets')).json as Json[]).find((f) => f.number === 2)!;
  return { b, state, writes, listed, body, sessions, facts, approve: (extra: Json = {}) => b.client.post('/api/pulls/approve', body(extra)) };
}

test('the facts name the rules that matched and the signals, for every listed pull request', async (t) => {
  const { b, facts } = await bench(t);
  const f = await facts();
  assert.equal(f.risk, 'low');
  assert.deepEqual(f.rules, [{ id: 'R-LOCKFILE', files: 1 }]);
  assert.deepEqual(f.signals, { checks: 'passed', threads: 'none', changesRequested: false });
  assert.equal((await b.client.get('/api/pulls/facts')).status, 400);
  assert.equal((await b.client.get('/api/pulls/facts?repository=acme%2Fnope')).status, 404);
});

test('one click posts one approval of the listed commit, recorded on a session that has started no AI work', async (t) => {
  const { b, approve, writes, listed, sessions, facts } = await bench(t);
  await facts();
  const requestId = randomUUID();
  const first = await approve({ requestId });
  assert.equal(first.status, 200, first.text);
  assert.equal((first.json as Json).record.headSha, listed.headCommit);
  assert.deepEqual(writes.map((w) => [w.path, w.body.event, w.body.commit_id]), [['/pulls/2/reviews', 'APPROVE', listed.headCommit]]);
  assert.equal((await approve({ requestId })).status, 200);
  assert.equal(writes.length, 1, 'a repeated request posts once');

  const [session] = await sessions();
  assert.equal(session!.sessionId, (first.json as Json).sessionId);
  assert.deepEqual(b.store.listWriteRecords(session!.sessionId).map((r) => [r.action, r.state, r.headSha]), [['approve', 'pending', listed.headCommit], ['approve', 'posted', listed.headCommit]]);
  assert.equal(b.store.listSummaryRuns(b.store.readLatestSnapshot(session!.sessionId)!.id).length, 0);
  const cached = ((await b.client.get('/api/pulls?cached=1')).json as Json[])[0]!.pulls.find((p: Json) => p.number === 2);
  assert.equal(cached.approvedByMe, true);
});

test('spec 012: where the reviewer puts a pull request is kept here and nothing is sent to the platform', async (t) => {
  const { b, writes, listed } = await bench(t);
  const post = (mark: unknown, extra: Json = {}) => b.client.post('/api/pulls/mark', { repository: 'acme/widgets', prNumber: 2, mark, ...extra });
  const marks = async (): Promise<Json[]> => (await b.client.get('/api/pulls/marks')).json as Json[];
  const mark = { headCommit: listed.headCommit, place: 'snoozed', until: '2026-11-11T09:00:00.000Z', asked: { for: 'split', who: 'dana' } };
  assert.equal((await post(mark)).status, 200);
  assert.deepEqual(await marks(), [{ repository: 'acme/widgets', number: 2, ...mark }]);
  for (const bad of [{}, { headCommit: 'x' }, { headCommit: 'x', place: 'approved' }, { headCommit: 'x', place: 'info', until: mark.until }, { headCommit: 'x', place: 'snoozed', until: 'soon' }, { headCommit: 'x', asked: { for: 'hand', who: '' } }]) {
    assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await marks()).length, 1);
  assert.equal((await post(null)).status, 200);
  assert.deepEqual(await marks(), []);
  assert.deepEqual(writes, []);
});

test('what changed since the list loaded refuses the click: nothing is posted and no session starts', async (t) => {
  const { approve, state, writes, sessions, facts } = await bench(t);
  await facts();
  const refused = async (says: RegExp, extra: Json = {}): Promise<void> => {
    const res = await approve(extra);
    assert.equal(res.status, 409, res.text);
    assert.match((res.json as Json).error.message, says);
  };
  state.conclusion = 'failure';
  await refused(/A check failed\. Nothing was posted/);
  state.conclusion = 'success';
  state.comments = [{ id: 1 }];
  await refused(/review comments/);
  state.comments = [];
  await refused(/new commits/, { expectedHead: '0'.repeat(40) });
  assert.equal(writes.length, 0);
  assert.deepEqual(await sessions(), []);
});

test('a file no rule matched is approved only once a review of that commit was opened', async (t) => {
  const { b, approve, writes } = await bench(t, { diff: LOCK_DIFF.replaceAll('package-lock.json', 'src/widget.js') });
  const before = await approve();
  assert.equal(before.status, 409);
  assert.match((before.json as Json).error.message, /Open it before approving/);
  assert.equal(writes.length, 0);
  await b.startSession(2);
  const after = await approve();
  assert.equal(after.status, 200, after.text);
  assert.equal(writes.length, 1);
});

test('a risky change, an unknown repository, a foreign origin and an unknown field are refused', async (t) => {
  const { b, approve, body, writes } = await bench(t, { diff: LOCK_DIFF.replaceAll('package-lock.json', 'src/auth/login.js') });
  assert.match(((await approve()).json as Json).error.message, /classed Critical/);
  assert.equal((await approve({ repository: 'acme/nope' })).status, 404);
  assert.equal((await approve({ also: [1, 3] })).status, 400);
  assert.equal((await b.client.post('/api/pulls/approve', body(), { origin: 'http://evil.example' })).status, 403);
  assert.equal(writes.length, 0);
});

test('a sign-in without write access is refused by name, starts nothing, and works once write access is given', async (t) => {
  const { b, approve, writes, sessions, listed } = await bench(t);
  assert.equal((await b.client.put('/api/signins/github', { secret: 'read-token' })).status, 200);
  const refused = await approve();
  assert.equal(refused.status, 403, refused.text);
  assert.equal((refused.json as Json).error.code, 'write_access_required');
  assert.equal((refused.json as Json).error.platform, 'github');
  assert.match((refused.json as Json).error.message, /write access.*Nothing was posted/);
  assert.equal(writes.length, 0);
  assert.deepEqual(await sessions(), []);

  // The same refusal on an open session leaves no record of a write.
  const { sessionId } = await b.startSession(2);
  const action = { action: { kind: 'approve' }, expectedHead: listed.headCommit, requestId: randomUUID() };
  const onSession = await b.client.post(`/api/sessions/${sessionId}/review-actions`, action);
  assert.equal((onSession.json as Json).error.code, 'write_access_required');
  assert.deepEqual(b.store.listWriteRecords(sessionId), []);

  assert.equal((await b.client.put('/api/signins/github', { secret: 'write-token', scope: 'write' })).status, 200);
  assert.equal((await approve()).status, 200);
  assert.equal(writes.length, 1);
});
