// Spec 011: opening, reading and finishing a pull request from its row on Home.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { assertNoPageScroll, checkA11y, useBrowser, type OpenPageOptions } from '../helpers/browser.ts';
import { fakeGithubReviews } from '../helpers/fake-github-reviews.ts';

const LINES = Array.from({ length: 80 }, (_, i) => (i + 1 >= 40 && i + 1 <= 60 ? `export const value${i + 1} = ${(i + 1) * 10}; // reset ${i + 1}` : `export const value${i + 1} = ${i + 1};`));
const FILES = {
  'src/app.js': `${LINES.join('\n')}\n`,
  'src/auth/login.js': 'export function login(user) {\n  return user.password === "x";\n}\n',
  'src/auth/token.js': 'export const token = 1;\n',
  'test/auth/login.test.js': 'import { login } from "../../src/auth/login.js";\nlogin({ password: "x" });\n',
};
const id = (page: Page, name: string) => page.getByTestId(name);
const row = (page: Page) => id(page, 'pr-item-acme/widgets-1');
const name = (page: Page) => page.locator('#review-file-name').textContent();

async function setup(t: Parameters<typeof useBrowser>[0], options: OpenPageOptions = {}) {
  const platform = fakeGithubReviews();
  const b = await useBrowser(t, { prFiles: FILES, reviewer: 'rita-reviewer', intercept: platform.intercept });
  const page = await b.openPage('#/', options);
  await row(page).waitFor();
  const open = async () => {
    await row(page).getByTestId('open-review').click();
    await id(page, 'review-file').waitFor();
    await id(page, 'decision-state').waitFor();
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-testid="decision-approve"]')?.disabled === false);
    await id(page, 'review-classifying').waitFor({ state: 'detached' });
  };
  return { b, platform, page, open };
}
const names = (page: Page, group: string) => id(page, `reading-${group}`).locator('li button').evaluateAll((els) => els.map((e) => e.getAttribute('title')));
const readMust = async (page: Page) => {
  await id(page, 'mark-viewed').click();
  await page.waitForFunction(() => document.querySelector('#review-file-name')?.textContent === 'src/auth/token.js');
  await id(page, 'mark-viewed').click();
};

test('a row opens in place on the first Critical file, with its reasons, its diff and its matching test', async (t) => {
  const { page, open } = await setup(t);
  await open();
  assert.match(page.url(), /#\/$/, 'the reviewer is still on Home');
  assert.equal(await name(page), 'src/auth/login.js');
  assert.deepEqual(await names(page, 'must'), ['src/auth/login.js', 'src/auth/token.js']);
  assert.equal(await id(page, 'reading-rest').locator('li').count(), 0, 'the rest starts closed');
  assert.ok((await id(page, 'risk-reasons').textContent())!.length > 0);
  await id(page, 'review-file').getByTestId('diff-line-head-2').waitFor();
  const beside = id(page, 'matching-test');
  await beside.getByText('login({ password: "x" });').waitFor();
  assert.match((await beside.textContent()) ?? '', /test\/auth\/login\.test\.js.*Matched by file name only/s);
  assert.equal(await row(page).getByTestId('open-review').getAttribute('aria-expanded'), 'true');
  await checkA11y(page);

  await id(page, 'reading-file-src/auth/token.js').click();
  await id(page, 'matching-test').getByText('No matching test').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'review-file-name');
});

test('viewing never approves; when the Critical files are viewed one more click does, and the row says so in place', async (t) => {
  const { page, platform, open } = await setup(t);
  const tier = await row(page).getAttribute('data-tier');
  await open();
  assert.equal(await id(page, 'approve-now').count(), 0);
  await readMust(page);
  await id(page, 'approve-now').waitFor();
  assert.equal(await name(page), 'src/auth/token.js', 'the rest is left to the reviewer');
  assert.deepEqual(platform.writes, []);
  assert.notEqual(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'approve-now');
  assert.equal(await id(page, 'approve-now').textContent(), 'All viewed, Approve now');
  await checkA11y(page);

  await id(page, 'approve-now').click();
  await row(page).getByTestId('pr-approved').waitFor();
  assert.deepEqual(platform.writes, ['POST /pulls/1/reviews']);
  assert.equal(platform.reviews[0]!.state, 'APPROVED');
  assert.equal(await row(page).getAttribute('data-tier'), tier, 'an open row does not move');
  await id(page, 'approve-now').waitFor({ state: 'detached' });

  await row(page).getByTestId('open-review').click();
  await id(page, 'pull-review').waitFor({ state: 'detached' });
  assert.equal(await row(page).count(), 0, 'it moved to Information only, which is closed');
  await page.waitForFunction(() => document.activeElement?.id === 'home-pulls');
});

test('a double click on the last Mark viewed marks one file and approves nothing', async (t) => {
  const { page, platform, open } = await setup(t);
  await open();
  await id(page, 'mark-viewed').dblclick();
  await page.waitForFunction(() => /1 of 2 viewed/.test(document.querySelector('[data-testid="reading-must"]')?.textContent ?? ''));
  await id(page, 'mark-viewed').dblclick();
  await id(page, 'approve-now').waitFor();
  assert.equal(await id(page, 'approve-check').count(), 0);
  assert.deepEqual(platform.writes, []);
});

test('approving with an unread Critical file or unfinished text asks again and names it', async (t) => {
  const { page, platform, open } = await setup(t);
  await open();
  await id(page, 'reading-file-src/auth/token.js').click();
  await id(page, 'review-file').getByTestId('diff-line-head-1').getByRole('button').click();
  await id(page, 'comment-input').fill('Where does this come from?');
  await id(page, 'decision-approve').click();
  const asked = (await id(page, 'approve-check').textContent()) ?? '';
  assert.match(asked, /2 Critical files not viewed: login\.js, token\.js\./);
  assert.match(asked, /1 unfinished comment will not be posted, on token\.js\./);
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'approve-keep-reading');
  await checkA11y(page);
  assert.deepEqual(platform.writes, []);
  await id(page, 'approve-keep-reading').click();
  assert.equal(await name(page), 'src/auth/login.js');
  assert.equal(await id(page, 'approve-check').count(), 0);

  // Closing the row keeps the text; opening the file again brings it back.
  await row(page).getByTestId('open-review').click();
  await open();
  await id(page, 'reading-file-src/auth/token.js').click();
  assert.equal(await id(page, 'comment-input').inputValue(), 'Where does this come from?');
  await id(page, 'decision-approve').click();
  await id(page, 'approve-anyway').click();
  await row(page).getByTestId('pr-approved').waitFor();
  assert.deepEqual(platform.writes, ['POST /pulls/1/reviews']);
});

test('a line comment and a request for changes post from the open row', async (t) => {
  const { page, platform, open } = await setup(t);
  await open();
  await id(page, 'reading-rest').getByRole('button').first().click();
  await id(page, 'reading-file-src/app.js').click();
  await id(page, 'review-file').getByTestId('diff-line-head-45').getByRole('button').click();
  await id(page, 'comment-input').fill('Compare a hash instead.');
  await id(page, 'comment-submit').click();
  await id(page, 'comment-thread').getByText('Compare a hash instead.').waitFor();
  assert.equal(platform.comments[0]!.path, 'src/app.js');
  assert.equal(platform.comments[0]!.line, 45);
  await id(page, 'decision-message').fill('Please hash it.');
  await id(page, 'decision-request-changes').click();
  await page.waitForFunction(() => /requested changes/.test(document.querySelector('[data-testid="decision-state"]')?.textContent ?? ''));
  assert.deepEqual(platform.writes, ['POST /pulls/1/comments', 'POST /pulls/1/reviews']);
  assert.equal(await id(page, 'decision-message').inputValue(), '');
});

test('a wrong Critical is corrected there: the file moves group and the full review agrees', async (t) => {
  const { page, open } = await setup(t);
  await open();
  await id(page, 'reading-file-src/auth/token.js').click();
  await id(page, 'override-class-button').click();
  await page.locator('#override-class-select').selectOption('normal');
  await id(page, 'override-dialog').locator('textarea').fill('Only a constant.');
  await id(page, 'override-dialog').getByRole('button', { name: /save/i }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-must"] li').length === 1);
  assert.deepEqual(await names(page, 'must'), ['src/auth/login.js']);
  assert.ok((await names(page, 'rest')).includes('src/auth/token.js'));
  await row(page).locator(':scope > span').getByLabel('Risk: Critical').waitFor();
  await id(page, 'open-full-review').click();
  await id(page, 'overview').waitFor();
  assert.match((await id(page, 'overview').textContent()) ?? '', /Overrides in effect: 1/);
});

test('new commits: nothing posts on the old one, marks start again, and an old draft waits to be moved', async (t) => {
  const { b, page, platform, open } = await setup(t);
  await open();
  await id(page, 'review-file').getByTestId('diff-line-head-2').getByRole('button').click();
  await id(page, 'comment-input').fill('Hash this.');
  await readMust(page);
  await b.bench.pushHead({ 'src/auth/login.js': 'export const login = () => true;\n' });
  await id(page, 'approve-now').click();
  await id(page, 'approve-anyway').click();
  await id(page, 'review-out-of-date').waitFor();
  assert.deepEqual(platform.writes, []);
  await id(page, 'refresh-button').click();
  await page.waitForFunction(() => /0 of 2 viewed/.test(document.querySelector('[data-testid="reading-must"]')?.textContent ?? ''));
  assert.equal(await id(page, 'approve-now').count(), 0);

  const old = id(page, 'old-draft');
  assert.match((await old.textContent()) ?? '', /written on new line 2 of [0-9a-f]{7}.*Hash this\./);
  assert.equal(await id(page, 'comment-box').count(), 0, 'it is not ready to post on the new line 2');
  await id(page, 'old-draft-move').click();
  await id(page, 'review-file').getByTestId('diff-line-head-1').getByRole('button').click();
  assert.equal(await id(page, 'comment-input').inputValue(), 'Hash this.');
  assert.equal(await old.count(), 0);
  await id(page, 'comment-cancel').click();

  // The list learns the new head, so an approval of it leaves the row finished.
  await id(page, 'decision-approve').click();
  await id(page, 'approve-anyway').click();
  await row(page).getByTestId('pr-approved').waitFor();
  assert.equal(await row(page).locator('[data-kind="new-commits"]').count(), 0);
  await row(page).getByTestId('open-review').click();
  await row(page).waitFor({ state: 'detached' });
});

test('an unfinished reply is kept, and Approve names it', async (t) => {
  const { page, platform, open } = await setup(t);
  await open();
  const show = async () => {
    await id(page, 'reading-rest').getByRole('button').first().click();
    await id(page, 'reading-file-src/app.js').click();
  };
  await show();
  await id(page, 'review-file').getByTestId('diff-line-head-45').getByRole('button').click();
  await id(page, 'comment-input').fill('Why?');
  await id(page, 'comment-submit').click();
  await id(page, 'comment-reply').click();
  await id(page, 'comment-input').fill('Half a thought');
  await row(page).getByTestId('open-review').click();
  await open();
  await show();
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('[data-testid="comment-thread"] textarea')?.value === 'Half a thought');
  await id(page, 'decision-approve').click();
  assert.match((await id(page, 'approve-check').textContent()) ?? '', /1 unfinished comment will not be posted, on app\.js\./);
  assert.deepEqual(platform.writes, ['POST /pulls/1/comments']);
});

test('a filter does not take the open row away, and the keyboard moves through the lines', async (t) => {
  const { page, open } = await setup(t);
  await open();
  await id(page, 'dashboard-filter').fill('nothing matches this');
  assert.ok(await id(page, 'pull-review').isVisible());
  const first = id(page, 'review-file').getByTestId('diff-line-head-1').getByRole('button');
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.activeElement?.closest('tr')?.getAttribute('data-testid') === 'diff-line-head-2');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'comment-input');
});

for (const [width, colorScheme] of [[600, 'dark'], [1440, 'dark']] as const) {
  test(`the open row fits ${width}px and reads in dark mode`, async (t) => {
    const { page, open } = await setup(t, { width, colorScheme });
    await open();
    await id(page, 'decision-approve').click();
    await id(page, 'approve-check').waitFor();
    await assertNoPageScroll(page);
    await checkA11y(page);
  });
}
