// Spec 009: Home's priority tiers, over a queue of 120 pull requests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import type { PullSummary } from '../../src/contracts/http.ts';
import { assertNoPageScroll, checkA11y, PINNED_NOW, useBrowser } from '../helpers/browser.ts';

const byId = (page: Page, id: string) => page.locator(`[data-testid="${id}"]`);
const HOUR = 3_600_000;

/** PINNED_NOW is a Tuesday noon: 72 hours back is a Saturday, so those rows have been quiet for 1.5 working days. */
const pull = (number: number, hoursQuiet: number, extra: Partial<PullSummary> = {}): PullSummary => ({
  repository: 'acme/widgets', number, title: `Change ${number}`, author: 'dana', sourceBranch: `feature/${number}`, targetBranch: 'main',
  updatedAt: new Date(Date.parse(PINNED_NOW) - hoursQuiet * HOUR).toISOString(), headCommit: 'a'.repeat(40), labels: [], ...extra,
});

function queue(): PullSummary[] {
  const pulls: PullSummary[] = [];
  for (let n = 1; n <= 120; n += 1) {
    if (n <= 2) pulls.push(pull(n, 1, { targetBranch: 'release/2.4' }));
    else if (n <= 14) pulls.push(pull(n, 24 * 7 + n));
    else if (n <= 80) pulls.push(pull(n, 72));
    else if (n <= 100) pulls.push(pull(n, 400, { approvedByMe: true }));
    else pulls.push(pull(n, 400, { draft: true }));
  }
  return pulls;
}

async function openQueue(t: Parameters<typeof useBrowser>[0], options: { width?: number; colorScheme?: 'light' | 'dark'; pulls?: PullSummary[] } = {}): Promise<Page> {
  const b = await useBrowser(t);
  const page = await b.openPage('#/setup', options);
  await page.route('**/api/pulls*', (route) => route.fulfill({ json: [{ repository: 'acme/widgets', status: 'loaded', pulls: options.pulls ?? queue() }] }));
  await page.evaluate(() => (location.hash = '#/'));
  await byId(page, 'triage').waitFor();
  return page;
}
const rows = (page: Page, tier: string) => byId(page, `triage-tier-${tier}`).locator('li').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-testid')!.split('-').at(-1))));

test('120 pull requests sort into tiers: blockers, then the late ones oldest first, each row saying why', async (t) => {
  const page = await openQueue(t);
  assert.equal(((await byId(page, 'triage-summary').textContent()) ?? '').trim(), '14 need you now · 0 quick to approve · 66 to plan for · 40 for information');
  assert.deepEqual(await rows(page, 'urgent'), [1, 2, 14, 13, 12, 11, 10, 9, 8, 7]);
  assert.equal(await byId(page, 'triage-late').count(), 1);
  assert.match((await byId(page, 'pr-item-acme/widgets-1').locator('[data-testid="triage-why"]').textContent()) ?? '', /targets release\/2\.4/);
  assert.match((await byId(page, 'pr-item-acme/widgets-14').locator('[data-testid="triage-why"]').textContent()) ?? '', /No activity for 5 working days/);
  assert.equal((await rows(page, 'important')).length, 5);
  assert.deepEqual(await rows(page, 'info'), [], 'Information only starts closed');
  await checkA11y(page);
});

test('a tier opens to all its rows and stays open after leaving Home', async (t) => {
  const page = await openQueue(t);
  assert.equal(await byId(page, 'triage-more-urgent').textContent(), 'Show 4 more');
  await byId(page, 'triage-more-urgent').click();
  assert.equal((await rows(page, 'urgent')).length, 14);
  await byId(page, 'triage-more-info').click();
  assert.equal((await rows(page, 'info')).length, 40);
  await page.evaluate(() => (location.hash = '#/setup'));
  await page.waitForSelector('[data-testid="setup-base-folder"]');
  await page.evaluate(() => (location.hash = '#/'));
  await byId(page, 'triage').waitFor();
  assert.equal((await rows(page, 'urgent')).length, 14);
  await byId(page, 'triage-more-urgent').click();
  assert.equal((await rows(page, 'urgent')).length, 10);
});

test('a filter shows every match in every tier, and still sees what is stacked on a match', async (t) => {
  const pulls = [pull(1, 24 * 8, { title: 'Base change' }), pull(2, 1, { targetBranch: 'feature/1' }), pull(3, 400, { title: 'Base docs', draft: true })];
  const page = await openQueue(t, { pulls });
  await byId(page, 'dashboard-filter').fill('base');
  assert.deepEqual(await rows(page, 'urgent'), [1]);
  assert.match((await byId(page, 'pr-item-acme/widgets-1').textContent()) ?? '', /#2 builds on it/);
  assert.deepEqual(await rows(page, 'info'), [3], 'a match in a closed tier shows');
  assert.match((await byId(page, 'triage-tier-important').textContent()) ?? '', /Nothing is waiting/);
});

test('a platform without labels says the security rule cannot run', async (t) => {
  const { labels: _none, ...bare } = pull(1, 1);
  const page = await openQueue(t, { pulls: [bare] });
  assert.equal(await byId(page, 'triage-labels-missing').count(), 1);
});

test('the tiers fit a narrow window and read in dark mode', async (t) => {
  const page = await openQueue(t, { width: 600, colorScheme: 'dark' });
  await assertNoPageScroll(page);
  await checkA11y(page);
});
