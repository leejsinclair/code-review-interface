// Spec 012: putting a pull request aside, lowering it, handing it over, undoing, and the keys that do it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import type { PullFacts, PullSummary } from '../../src/contracts/http.ts';
import { assertNoPageScroll, checkA11y, PINNED_NOW, useBrowser } from '../helpers/browser.ts';
import { fakeGithubReviews } from '../helpers/fake-github-reviews.ts';

const HEAD = 'a'.repeat(40);
const pull = (number: number, hoursQuiet: number, extra: Partial<PullSummary> = {}): PullSummary => ({
  repository: 'acme/widgets', number, title: `Change ${number}`, author: 'dana', sourceBranch: `feature/${number}`, targetBranch: 'main',
  updatedAt: new Date(Date.parse(PINNED_NOW) - hoursQuiet * 3_600_000).toISOString(), headCommit: HEAD, labels: [], ...extra,
});
const quick = (number: number): PullFacts => ({
  number, headCommit: HEAD, risk: 'low', files: 1, linesAdded: 9, linesRemoved: 1, rules: [{ id: 'R-LOCKFILE', files: 1 }], unmatched: 0,
  toRead: { must: { files: 0, lines: 0 }, should: { files: 0, lines: 0 } }, signals: { checks: 'passed', threads: 'none', changesRequested: false },
});
const PULLS = [pull(1, 2, { targetBranch: 'release/2' }), pull(2, 3), pull(3, 2), pull(4, 3), pull(5, 2), pull(6, 3, { draft: true })];
const at = (page: Page, n: number) => page.getByTestId(`pr-item-acme/widgets-${n}`);
const tier = async (page: Page, n: number): Promise<string | null> => ((await at(page, n).count()) === 0 ? 'hidden' : at(page, n).getAttribute('data-tier'));
const focused = (page: Page, n: number) => page.waitForFunction((key) => document.activeElement?.closest('[data-row]')?.getAttribute('data-row') === key, `acme/widgets#${n}`);
const toast = (page: Page, text: RegExp) => page.getByTestId('toast').filter({ hasText: text }).waitFor();

/** 1 is Urgent, 2 and 3 are quick approvals, 4 and 5 are Important, 6 is a draft. */
async function openQueue(t: Parameters<typeof useBrowser>[0], options: { width?: number; colorScheme?: 'light' | 'dark' } = {}) {
  const b = await useBrowser(t);
  let pulls = PULLS;
  const page = await b.openPage('#/setup', options);
  await page.route('**/api/pulls*', (route) => route.fulfill({ json: [{ repository: 'acme/widgets', status: 'loaded', pulls }] }));
  await page.route('**/api/pulls/facts*', (route) => route.fulfill({ json: [quick(2), quick(3)] }));
  const home = async (): Promise<void> => {
    await page.evaluate(() => (location.hash = '#/setup'));
    await page.waitForSelector('[data-testid="setup-base-folder"]');
    await page.evaluate(() => (location.hash = '#/'));
    await page.getByTestId('triage').waitFor();
    await page.getByTestId('triage-tier-quick').getByTestId('quick-approve').first().waitFor();
  };
  await home();
  return { page, home, push: (n: number) => (pulls = pulls.map((p) => (p.number === n ? { ...p, headCommit: 'b'.repeat(40) } : p))) };
}

test('a snoozed row leaves the list, can be undone, outlives leaving Home, and comes back with a new commit', async (t) => {
  const { page, home, push } = await openQueue(t);
  await at(page, 1).hover();
  await at(page, 1).getByTestId('row-snooze').click();
  await checkA11y(page);
  await at(page, 1).getByTestId('snooze-panel').getByText('tomorrow, 9:00').click();
  await toast(page, /Snoozed #1 until tomorrow, 9:00/);
  assert.equal(await tier(page, 1), 'hidden');
  assert.match((await page.getByTestId('triage-tier-info').textContent()) ?? '', /1 snoozed/);
  await page.getByTestId('toast-action').click();
  await focused(page, 1);
  assert.equal(await tier(page, 1), 'urgent');

  await page.keyboard.press('s');
  await page.keyboard.press('3');
  await toast(page, /until the next commit/);
  await home();
  await page.keyboard.press('i');
  await at(page, 1).waitFor();
  assert.match((await at(page, 1).textContent()) ?? '', /Until the next commit\..*End snooze, back to Urgent/);
  await checkA11y(page);
  push(1);
  await home();
  await page.waitForFunction(() => document.querySelector('[data-testid="pr-item-acme/widgets-1"]')?.getAttribute('data-tier') === 'urgent');
});

test('a row can be lowered, and put back from where it went', async (t) => {
  const { page } = await openQueue(t);
  await at(page, 1).locator('.triage-main').focus();
  await page.keyboard.press('l');
  await toast(page, /Moved #1 to Important/);
  assert.equal(await tier(page, 1), 'important');
  assert.match((await at(page, 1).getByTestId('triage-why').textContent()) ?? '', /You moved this down from Urgent\..*release\/2/);
  await at(page, 1).locator('.triage-main').focus();
  await page.keyboard.press('l');
  await toast(page, /Moved #1 to Information only/);
  await page.getByTestId('triage-more-info').click();
  await at(page, 1).getByText('Back to Urgent').click();
  await toast(page, /#1 is back in Urgent/);
  assert.equal(await tier(page, 1), 'urgent');

  await at(page, 6).getByTestId('row-raise').click();
  await toast(page, /Moved #6 to Important/);
  assert.equal(await tier(page, 6), 'important');
  await page.keyboard.press('z');
  await page.waitForFunction(() => document.querySelector('[data-testid="pr-item-acme/widgets-6"]')?.getAttribute('data-tier') === 'info');

  await at(page, 2).locator('.triage-main').focus();
  await page.keyboard.press('l');
  await toast(page, /Moved #2 to Important/);
  assert.equal(await at(page, 2).getByTestId('quick-approve').count(), 0, 'one that needs a closer look has to be opened');
});

test('J and K go down and up, stop after the last quick approval, and never while typing', async (t) => {
  const { page } = await openQueue(t);
  await page.keyboard.press('j');
  await focused(page, 1);
  await page.keyboard.press('j');
  const first = await page.evaluate(() => document.activeElement?.closest('[data-row]')?.getAttribute('data-tier'));
  assert.equal(first, 'quick');
  await page.keyboard.press('a');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset['testid']), 'quick-approve', 'A goes to the button, it does not press it');
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await page.getByText('That was the last quick approval.').waitFor();
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset['testid']), 'quick-end');
  await checkA11y(page);
  await page.keyboard.press('j');
  assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-row]')?.getAttribute('data-tier')), 'important');
  await page.keyboard.press('/');
  await page.keyboard.type('jls?');
  assert.equal(await page.getByTestId('dashboard-filter').inputValue(), 'jls?');
  assert.equal(await page.getByTestId('toast').isVisible(), false);
  await page.getByTestId('dashboard-filter').fill('');
  await page.getByTestId('shortcuts-button').click();
  assert.match((await page.getByTestId('shortcuts').textContent()) ?? '', /J KMove between pull requests.*ZUndo/);
  await checkA11y(page);
});

test('the moves fit a narrow window and read in dark mode', async (t) => {
  const { page } = await openQueue(t, { width: 600, colorScheme: 'dark' });
  await page.getByTestId('shortcuts-button').click();
  await at(page, 1).locator('.triage-main').focus();
  await page.keyboard.press('l');
  await toast(page, /Moved #1/);
  await at(page, 1).locator('.triage-main').focus();
  await page.keyboard.press('s');
  await at(page, 1).getByTestId('snooze-panel').waitFor();
  await assertNoPageScroll(page);
  await checkA11y(page);
});

test('keys work in an open row: a hand over is a comment that names someone, and the row stays until they start', async (t) => {
  const platform = fakeGithubReviews();
  const b = await useBrowser(t, { prFiles: { 'src/auth/login.js': 'export const a = 1;\n', 'src/auth/token.js': 'export const t = 1;\n' }, reviewer: 'rita-reviewer', intercept: platform.intercept });
  const page = await b.openPage('#/');
  await at(page, 1).waitFor();
  const was = await tier(page, 1);
  await at(page, 1).locator('.triage-main').focus();
  await page.keyboard.press('h');
  const text = page.getByTestId('write-text');
  await text.waitFor();
  assert.match(await text.inputValue(), /^@name could you take this review\?/);
  assert.equal(await page.getByTestId('write-send').isDisabled(), true, 'nobody is named yet');
  await page.keyboard.type('kim');
  assert.match(await text.inputValue(), /^@kim could you/, 'the placeholder was selected');
  assert.deepEqual(platform.writes, []);
  await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-testid="write-send"]')?.disabled === false);
  await page.getByTestId('write-send').click();
  await page.getByTestId('handed-over').getByText('You asked kim to take this review.').waitFor();
  assert.equal(platform.writes.length, 1);
  assert.equal(await tier(page, 1), was);
  assert.match((await at(page, 1).getByTestId('triage-asked').innerText()), /Asked kim\s+Not accepted yet/);
  await checkA11y(page);
  await page.getByTestId('take-back').click();
  await page.getByTestId('handed-over').waitFor({ state: 'detached' });

  await focused(page, 1);
  await page.keyboard.press('v');
  await page.waitForFunction(() => document.querySelector('#review-file-name')?.textContent === 'src/auth/token.js');
  await page.keyboard.press('v');
  await page.getByTestId('approve-now').waitFor();
  await page.keyboard.press('v');
  assert.equal(platform.writes.length, 1, 'V never approves');
  await page.keyboard.press('a');
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.dataset['testid'] === 'decision-approve');
  await page.keyboard.press('r');
  assert.equal(await page.getByTestId('write-panel').getAttribute('data-mode'), 'changes');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('pull-review').waitFor({ state: 'detached' });
  await focused(page, 1);
  await page.keyboard.press('a');
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.dataset['testid'] === 'decision-approve');
});
