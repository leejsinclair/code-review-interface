// Spec 009: Home's priority tiers, over a queue of 120 pull requests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import type { PullFacts, PullSummary } from '../../src/contracts/http.ts';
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

async function openQueue(t: Parameters<typeof useBrowser>[0], options: { width?: number; colorScheme?: 'light' | 'dark'; pulls?: PullSummary[]; facts?: PullFacts[] } = {}): Promise<Page> {
  const b = await useBrowser(t);
  const page = await b.openPage('#/setup', options);
  await page.route('**/api/pulls*', (route) => route.fulfill({ json: [{ repository: 'acme/widgets', status: 'loaded', pulls: options.pulls ?? queue() }] }));
  if (options.facts !== undefined) await page.route('**/api/pulls/facts*', (route) => route.fulfill({ json: options.facts }));
  await page.evaluate(() => (location.hash = '#/'));
  await byId(page, 'triage').waitFor();
  if (options.facts !== undefined) await byId(page, 'quick-reading').waitFor({ state: 'detached' });
  return page;
}
const rows = (page: Page, tier: string) => byId(page, `triage-tier-${tier}`).locator('li').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-testid')!.split('-').at(-1))));
const textOf = async (page: Page, n: number, id: string) => ((await byId(page, `pr-item-acme/widgets-${n}`).locator(`[data-testid="${id}"]`).innerText()) ?? '').replace(/\s*\n\s*/g, ' | ');

test('120 pull requests sort into tiers: blockers, then the late ones oldest first, each row saying why', async (t) => {
  const page = await openQueue(t);
  assert.equal(await page.locator('h1').textContent(), '14 need you now');
  assert.equal(await byId(page, 'triage-summary').textContent(), '0 quick approvals, 66 to plan for, 40 for information');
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
  assert.match((await byId(page, 'triage-tier-important').textContent()) ?? '', /Nothing important matches/);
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

const fact = (number: number, extra: Partial<PullFacts> = {}): PullFacts => ({
  number, headCommit: 'a'.repeat(40), risk: 'low', files: 1, linesAdded: 1000, linesRemoved: 204, rules: [{ id: 'R-LOCKFILE', files: 1 }], unmatched: 0,
  toRead: { must: { files: 0, lines: 0 }, should: { files: 0, lines: 0 } }, signals: { checks: 'passed', threads: 'none', changesRequested: false }, ...extra,
});
const me = { me: true, others: [], teams: [] };
const team = { me: false, others: [], teams: ['Payments'] };
const CRITICAL: Partial<PullFacts> = { risk: 'critical', files: 10, rules: [{ id: 'R-FINANCE', files: 3 }], toRead: { must: { files: 3, lines: 120 }, should: { files: 3, lines: 79 } } };

test('each row says what there is to read, whom it is with and how long it has been quiet; the tier adds it up', async (t) => {
  const page = await openQueue(t, {
    pulls: [
      pull(1, 5, { targetBranch: 'release/3.8', requestedFrom: me }), pull(2, 3, { labels: ['security'], requestedFrom: { me: true, others: ['dana'], teams: [] } }),
      pull(3, 1, { requestedFrom: team }), pull(4, 0.5, { requestedFrom: me }), pull(5, 2, { requestedFrom: { me: false, others: [], teams: [] } }),
    ],
    facts: [fact(1, CRITICAL), fact(2, { ...CRITICAL, signals: { checks: 'passed', threads: 'none', changesRequested: false, reviewing: ['Dana'] } }), fact(3), fact(4, { risk: 'normal', rules: [], unmatched: 1 })],
  });
  assert.equal(await textOf(page, 1, 'triage-need'), '3 must, 3 should | 199 of 1,204 lines');
  assert.equal(await byId(page, 'pr-item-acme/widgets-1').getByRole('img').getAttribute('aria-label'), '199 lines to read, against a 400-line review');
  assert.equal(await textOf(page, 1, 'triage-asked'), 'You');
  assert.match((await byId(page, 'pr-item-acme/widgets-1').innerText()), /5 hours/);
  assert.equal(await textOf(page, 2, 'triage-asked'), 'Dana reviewing | Has started', 'someone who started comes before "You"');
  assert.deepEqual([await textOf(page, 3, 'triage-need'), await textOf(page, 3, 'triage-asked')], ['Nothing flagged | 1,204 lines', 'Payments | Nobody has started']);
  assert.equal(await textOf(page, 4, 'triage-need'), 'No rule matched | 1,204 lines');
  assert.deepEqual([await textOf(page, 5, 'triage-need'), await textOf(page, 5, 'triage-asked')], ['Not classified', 'Nobody']);
  assert.equal(await byId(page, 'triage-hint-urgent').textContent(), '6 must and 6 should files, 398 lines');
  assert.equal(await byId(page, 'triage-hint-important').textContent(), '1 not classified');
  assert.equal(await page.locator('h1').textContent(), '1 needs you now', 'one that someone else has started does not');
  await checkA11y(page);
});

test('the list narrows to whom a review is requested from, without opening the tiers further; the choice is kept', async (t) => {
  const pulls = [...Array.from({ length: 9 }, (_, i) => pull(i + 1, 3, { requestedFrom: me })), pull(20, 3, { requestedFrom: team })];
  const page = await openQueue(t, { pulls });
  assert.equal(await byId(page, 'who-all').textContent(), 'Anyone 10');
  await byId(page, 'who-you').click();
  assert.equal(await byId(page, 'who-you').getAttribute('aria-pressed'), 'true');
  assert.equal(await byId(page, 'triage-more-important').textContent(), 'Show 4 more');
  await byId(page, 'who-team').click();
  assert.deepEqual(await rows(page, 'important'), [20]);
  await page.reload();
  await byId(page, 'triage').waitFor();
  assert.equal(await byId(page, 'who-team').getAttribute('aria-pressed'), 'true');
  await byId(page, 'dashboard-filter-clear').click();
  assert.equal(await byId(page, 'who-all').getAttribute('aria-pressed'), 'true');
});

test('a platform that does not say who was asked offers no such choice', async (t) => {
  const page = await openQueue(t, { pulls: [pull(1, 3)] });
  assert.equal(await byId(page, 'who-all').count(), 0);
  assert.equal(await textOf(page, 1, 'triage-asked'), 'Not reported');
});

test('the repositories say how much is left and what holds the others up; "/" goes to the filter', async (t) => {
  const page = await openQueue(t, { pulls: [pull(1, 24 * 10), pull(2, 1, { targetBranch: 'feature/1' }), pull(3, 1, { targetBranch: 'feature/1' }), pull(4, 1, { draft: true })] });
  assert.equal(await byId(page, 'hold-up').textContent(), 'widgets is stuck behind #1. 2 more pull requests are built on it.');
  assert.equal(await byId(page, 'repository-acme/widgets').innerText().then((x) => x.replace(/\s+/g, ' ')), 'widgets 3 of 4 to review');
  await page.keyboard.press('/');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'dashboard-filter');
  await page.keyboard.type('a/b');
  assert.equal(await byId(page, 'dashboard-filter').inputValue(), 'a/b');
});

test('a late row with nothing flagged can be approved where it is, and keeps its place in Urgent', async (t) => {
  const page = await openQueue(t, { pulls: [pull(1, 24 * 8), pull(2, 24 * 7), pull(3, 24 * 6)], facts: [fact(1), fact(2), fact(3, { risk: 'normal', rules: [], unmatched: 1 })] });
  await page.route('**/api/pulls/approve', (route) => route.fulfill({ json: { sessionId: 's1', record: { id: 'r', postedAt: PINNED_NOW, headSha: 'a'.repeat(40) } } }));
  assert.equal(await byId(page, 'pr-item-acme/widgets-3').locator('[data-testid="quick-approve"]').count(), 0, 'no rule matched it, so it has to be opened');
  await byId(page, 'pr-item-acme/widgets-1').locator('[data-testid="quick-approve"]').click();
  await byId(page, 'pr-item-acme/widgets-1').locator('[data-testid="pr-approved"]').waitFor();
  assert.deepEqual(await rows(page, 'urgent'), [1, 2, 3]);
  assert.equal(await page.locator('h1').textContent(), '2 need you now');
  await byId(page, 'triage-clear-urgent').click();
  assert.deepEqual(await rows(page, 'urgent'), [2, 3]);
  assert.match(await byId(page, 'triage-tier-info').innerText(), /1 approved by you/);
});
