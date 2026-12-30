// Spec 010: the quick approvals lane on Home, over a queue of 120 pull requests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import type { PullFacts, PullSummary, SessionSummary } from '../../src/contracts/http.ts';
import { assertNoPageScroll, checkA11y, PINNED_NOW, useBrowser } from '../helpers/browser.ts';

const byId = (page: Page, id: string) => page.locator(`[data-testid="${id}"]`);
const row = (page: Page, n: number) => byId(page, `pr-item-acme/widgets-${n}`);
const HEAD = 'a'.repeat(40);

const pull = (number: number, extra: Partial<PullSummary> = {}): PullSummary => ({
  repository: 'acme/widgets', number, title: `Change ${number}`, author: 'dana', sourceBranch: `feature/${number}`, targetBranch: 'main',
  updatedAt: new Date(Date.parse(PINNED_NOW) - number * 60_000).toISOString(), headCommit: HEAD, labels: [], ...extra,
});
const fact = (number: number, extra: Partial<PullFacts> = {}): PullFacts => ({
  number, headCommit: HEAD, risk: 'low', files: 1, linesAdded: 4, linesRemoved: 2, rules: [{ id: 'R-LOCKFILE', files: 1 }], unmatched: 0,
  signals: { checks: 'passed', threads: 'none', changesRequested: false }, ...extra,
});
const UNMATCHED: Partial<PullFacts> = { risk: 'normal', rules: [], unmatched: 2, files: 2 };

type Setup = { pulls?: PullSummary[]; facts?: PullFacts[] | null; sessions?: Partial<SessionSummary>[]; width?: number; colorScheme?: 'light' | 'dark'; refuse?: string };
async function openQueue(t: Parameters<typeof useBrowser>[0], s: Setup = {}) {
  const b = await useBrowser(t);
  const page = await b.openPage('#/setup', s);
  const pulls = s.pulls ?? Array.from({ length: 120 }, (_, i) => pull(i + 1));
  const facts = s.facts === undefined ? pulls.map((p) => fact(p.number, p.number <= 8 ? {} : p.number === 9 ? UNMATCHED : p.number <= 20 ? { risk: 'elevated' } : { signals: { checks: 'failed', threads: 'none', changesRequested: false } })) : s.facts;
  const posts: { url: string; body: Record<string, unknown> }[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/pulls*', (route) => route.fulfill({ json: [{ repository: 'acme/widgets', status: 'loaded', pulls }] }));
  await page.route('**/api/sessions', (route) => route.fulfill({ json: s.sessions ?? [] }));
  await page.route('**/api/pulls/facts*', async (route) => {
    await held;
    await (facts === null ? route.fulfill({ status: 502, json: { error: { code: 'platform_error', message: 'down' } } }) : route.fulfill({ json: facts }));
  });
  await page.route('**/api/pulls/approve', async (route) => {
    posts.push({ url: 'approve', body: route.request().postDataJSON() as Record<string, unknown> });
    await (s.refuse === undefined
      ? route.fulfill({ json: { sessionId: 's1', record: { id: 'r', postedAt: PINNED_NOW, headSha: HEAD } } })
      : route.fulfill({ status: 409, json: { error: { code: 'conflict', message: s.refuse } } }));
  });
  await page.route('**/api/sessions/*/review-actions', async (route) => {
    posts.push({ url: new URL(route.request().url()).pathname, body: route.request().postDataJSON() as Record<string, unknown> });
    await route.fulfill({ json: { decision: null, record: { id: 'r', postedAt: PINNED_NOW, headSha: HEAD } } });
  });
  await page.evaluate(() => (location.hash = '#/'));
  await byId(page, 'triage').waitFor();
  return { page, posts, release };
}
const lane = (page: Page) => byId(page, 'triage-tier-quick').locator('li').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-testid')!.split('-').at(-1))));
const settled = async (page: Page) => byId(page, 'quick-reading').waitFor({ state: 'detached' });

test('the list shows at once; the lane fills behind it with five rows, each saying why', async (t) => {
  const { page, release } = await openQueue(t);
  await byId(page, 'quick-reading').waitFor();
  assert.deepEqual(await lane(page), []);
  assert.equal(await byId(page, 'triage-count-important').textContent(), ' · 120 to plan for');
  release();
  await settled(page);
  assert.deepEqual(await lane(page), [9, 8, 7, 6, 5], 'Normal before Low, then longest quiet');
  assert.equal(await byId(page, 'triage-more-quick').textContent(), 'Show 4 more');
  assert.match((await row(page, 8).textContent()) ?? '', /1 file, \+4 −2: lockfile \(1\)\. Checks passed, no open threads\./);
  assert.match((await byId(page, 'triage-tier-important').textContent()) ?? '', /classed Elevated/);
  await byId(page, 'triage-more-important').click();
  assert.match((await row(page, 40).textContent()) ?? '', /A check failed\./);
  assert.equal(await page.getByRole('button', { name: /all/i }).count(), 0, 'nothing approves more than one');
  await checkA11y(page);
});

test('one click approves one row, which keeps its place; Withdraw takes it back; clearing removes it', async (t) => {
  const { page, posts, release } = await openQueue(t);
  release();
  await settled(page);
  await page.getByRole('button', { name: /^Approve #8 Change 8 on / }).click();
  await row(page, 8).locator('[data-testid="pr-approved"]').waitFor();
  assert.equal(posts.length, 1);
  const { requestId, ...sent } = posts[0]!.body;
  assert.equal(typeof requestId, 'string');
  assert.deepEqual(sent, { repository: 'acme/widgets', prNumber: 8, expectedHead: HEAD });
  assert.deepEqual(await lane(page), [9, 8, 7, 6, 5]);
  assert.equal(await byId(page, 'triage-count-quick').textContent(), ' · 8 quick to approve', 'a finished row is no longer counted');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'pr-approved', 'focus is not on another approve button');
  await page.keyboard.press('Enter');
  assert.equal(posts.length, 1);
  await checkA11y(page);

  await row(page, 8).locator('[data-testid="quick-withdraw"]').click();
  await row(page, 8).locator('[data-testid="quick-approve"]').waitFor();
  assert.equal(posts[1]!.url, '/api/sessions/s1/review-actions');
  assert.deepEqual(posts[1]!.body['action'], { kind: 'withdraw_decision' });

  await row(page, 8).locator('[data-testid="quick-approve"]').click();
  await byId(page, 'quick-clear').click();
  assert.deepEqual(await lane(page), [9, 7, 6, 5, 4]);
  assert.equal(await byId(page, 'triage-count-info').textContent(), ' · 1 for information');
  assert.equal(await byId(page, 'quick-clear').count(), 0);
});

test('a row with unmatched files cannot be approved until this commit was opened', async (t) => {
  const setup = { pulls: [pull(1), pull(2), pull(3)], facts: [1, 2, 3].map((n) => fact(n, UNMATCHED)) };
  const session = (prNumber: number, latestHeadCommit: string): Partial<SessionSummary> => ({ sessionId: `s${prNumber}`, repository: 'acme/widgets', prNumber, prStatus: 'open', latestHeadCommit, title: '', repositoryAvailable: true, highestRisk: 'normal', createdAt: PINNED_NOW, platform: 'github' });
  const { page, release } = await openQueue(t, { ...setup, sessions: [session(2, HEAD), session(3, 'b'.repeat(40))] });
  release();
  await settled(page);
  const enabled = async (n: number) => row(page, n).locator('[data-testid="quick-approve"]').isEnabled();
  assert.deepEqual([await enabled(1), await enabled(2), await enabled(3)], [false, true, false]);
  assert.match((await row(page, 1).textContent()) ?? '', /No rule matched 2 files\..*Open it first, then approve\./);
  assert.equal(await row(page, 2).locator('[data-testid="quick-must-open"]').count(), 0);
});

test('a session of the same number on another platform says nothing about this one', async (t) => {
  const other: Partial<SessionSummary> = { sessionId: 's1', repository: 'acme/widgets', prNumber: 1, prStatus: 'open', latestHeadCommit: HEAD, title: '', repositoryAvailable: true, highestRisk: 'critical', createdAt: PINNED_NOW, platform: 'gitlab' };
  const { page, release } = await openQueue(t, { pulls: [pull(1)], facts: [fact(1, UNMATCHED)], sessions: [other] });
  release();
  await settled(page);
  assert.deepEqual(await lane(page), [1]);
  assert.equal(await row(page, 1).locator('[data-testid="quick-approve"]').isEnabled(), false);
});

test('a refused click stays on the row with the reason', async (t) => {
  const { page, release } = await openQueue(t, { refuse: 'Not a quick approval any more. A check failed. Nothing was posted.' });
  release();
  await settled(page);
  await row(page, 8).locator('[data-testid="quick-approve"]').click();
  assert.match((await row(page, 8).locator('[data-testid="quick-error"]').textContent()) ?? '', /A check failed\. Nothing was posted/);
  assert.equal(await byId(page, 'pr-approved').count(), 0);
});

test('when the facts cannot be read Home says so and everything stays to be reviewed', async (t) => {
  const { page, release } = await openQueue(t, { facts: null });
  release();
  await byId(page, 'quick-failed').waitFor();
  assert.deepEqual(await lane(page), []);
  assert.equal(await byId(page, 'triage-count-important').textContent(), ' · 120 to plan for');
});

test('the lane fits a narrow window and reads in dark mode', async (t) => {
  const { page, release } = await openQueue(t, { width: 600, colorScheme: 'dark' });
  release();
  await settled(page);
  await row(page, 8).locator('[data-testid="quick-approve"]').click();
  await row(page, 8).locator('[data-testid="pr-approved"]').waitFor();
  await assertNoPageScroll(page);
  await checkA11y(page);
});

test('without write access the row asks for it in place, and Approve works afterwards', async (t) => {
  const { page, release } = await openQueue(t);
  release();
  await settled(page);
  let allowed = false;
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/pulls/approve', (route) =>
    allowed ? route.fallback() : route.fulfill({ status: 403, json: { error: { code: 'write_access_required', platform: 'github', message: 'This needs a sign-in with write access. Nothing was posted.' } } }));
  await page.route('**/api/signins/github', (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    allowed = true;
    return route.fulfill({ json: { platform: 'github', state: 'signed-in', account: 'me' } });
  });
  await row(page, 8).locator('[data-testid="quick-approve"]').click();
  assert.match((await row(page, 8).locator('[data-testid="quick-error"]').textContent()) ?? '', /write access/);
  const form = row(page, 8).locator('[data-testid="write-access-form"]');
  await form.waitFor();
  await checkA11y(page);
  await form.locator('input[type="password"]').fill('a-token');
  await form.getByRole('button', { name: 'Allow write access' }).click();
  await row(page, 8).locator('[data-testid="write-access-done"]').waitFor();
  assert.deepEqual(sent, [{ secret: 'a-token', scope: 'write' }]);
  assert.match(page.url(), /#\/$/, 'the reviewer stays on Home');
  await row(page, 8).locator('[data-testid="quick-approve"]').click();
  await row(page, 8).locator('[data-testid="pr-approved"]').waitFor();
});
