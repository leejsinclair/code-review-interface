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
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-testid="decision-approve"]')?.disabled === false);
    await id(page, 'review-classifying').waitFor({ state: 'detached' });
  };
  return { b, platform, page, open };
}
const names = (page: Page, group: string) => id(page, `reading-${group}`).locator('li button').evaluateAll((els) => els.map((e) => e.getAttribute('title')));
const viewedOf = (page: Page, n: number, of: number) => page.waitForFunction((t) => document.querySelector('[data-testid="review-progress"]')?.textContent === t, `Viewed ${n} of ${of}`);
const readMust = async (page: Page) => {
  await id(page, 'mark-viewed').click();
  await page.waitForFunction(() => document.querySelector('#review-file-name')?.textContent === 'src/auth/token.js');
  await id(page, 'mark-viewed').click();
};
const closed = (page: Page) => id(page, 'pull-review').waitFor({ state: 'detached' });

test('a row opens in place on the first Critical file, with its reasons, its diff and its matching test', async (t) => {
  const { page, open } = await setup(t);
  await open();
  assert.match(page.url(), /#\/$/, 'the reviewer is still on Home');
  assert.equal(await name(page), 'src/auth/login.js');
  assert.deepEqual(await names(page, 'must'), ['src/auth/login.js', 'src/auth/token.js']);
  assert.equal(await id(page, 'reading-could').locator('li').count(), 0, 'what is not flagged starts closed');
  assert.match((await id(page, 'review-file-why').textContent()) ?? '', /^Must, Critical\. R-AUTH /);
  assert.equal(await id(page, 'review-place').textContent(), '1 of 2');
  assert.match((await id(page, 'reading-must').textContent()) ?? '', /Must2 files.*Test: login\.test\.js.*No matching test/s);
  await id(page, 'review-file').getByTestId('diff-line-head-2').waitFor();
  const beside = id(page, 'matching-test');
  await beside.getByText('login({ password: "x" });').waitFor();
  assert.match((await beside.textContent()) ?? '', /Matching test: login\.test\.js.*matched by file name/s);
  assert.equal(await row(page).getByTestId('open-review').getAttribute('aria-expanded'), 'true');
  await checkA11y(page);

  await id(page, 'reading-file-src/auth/token.js').click();
  await id(page, 'matching-test').getByText('No matching test').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'review-file-name');
  await id(page, 'previous-file').click();
  assert.equal(await name(page), 'src/auth/login.js');
  await id(page, 'scope-all').click();
  await viewedOf(page, 0, 4);
});

test('viewing never approves; when the Critical files are viewed one more click does, and the row closes and says so in place', async (t) => {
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
  await closed(page);
  assert.deepEqual(platform.writes, ['POST /pulls/1/reviews']);
  assert.equal(platform.reviews[0]!.state, 'APPROVED');
  assert.equal(await row(page).getAttribute('data-tier'), tier, 'the row does not move');
});

test('a double click on the last Mark viewed marks one file and approves nothing', async (t) => {
  const { page, platform, open } = await setup(t);
  await open();
  await id(page, 'mark-viewed').dblclick();
  await viewedOf(page, 1, 2);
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
  assert.match(asked, /Approve #1 with 2 must files not viewed\?Not viewed: auth\/login\.js, auth\/token\.js\./);
  assert.match(asked, /1 unfinished comment will not be sent, on token\.js\./);
  assert.match((await id(page, 'review-left').textContent()) ?? '', /1 unfinished comment kept, on token\.js\. 2 must files not viewed yet\./);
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
  await id(page, 'reading-could').getByRole('button').first().click();
  await id(page, 'reading-file-src/app.js').click();
  await id(page, 'review-file').getByTestId('diff-line-head-45').getByRole('button').click();
  await id(page, 'comment-input').fill('Compare a hash instead.');
  await id(page, 'comment-submit').click();
  await id(page, 'comment-thread').getByText('Compare a hash instead.').waitFor();
  assert.equal(platform.comments[0]!.path, 'src/app.js');
  assert.equal(platform.comments[0]!.line, 45);
  assert.equal(await id(page, 'write-panel').count(), 0);
  await id(page, 'decision-request-changes').click();
  assert.equal(await id(page, 'write-send').isDisabled(), true, 'a request for changes says what to change');
  await id(page, 'write-text').fill('Please hash it.');
  await checkA11y(page);
  await id(page, 'write-send').click();
  await closed(page);
  assert.deepEqual(platform.writes, ['POST /pulls/1/comments', 'POST /pulls/1/reviews']);
  assert.equal(platform.reviews[0]!.state, 'CHANGES_REQUESTED');
});

test('comments added to the review wait, and go with the decision by the one click that says so', async (t) => {
  const { page, platform, open } = await setup(t);
  await open();
  const comment = async (line: number, text: string) => {
    await id(page, 'review-file').getByTestId(`diff-line-head-${line}`).getByRole('button').click();
    await id(page, 'comment-input').fill(text);
    await id(page, 'comment-add').click();
  };
  const app = async () => {
    await id(page, 'reading-could').getByRole('button').first().click();
    await id(page, 'reading-file-src/app.js').click();
  };
  await app();
  await comment(45, 'Hash it.');
  await comment(46, 'Constant time, please.');
  assert.equal(await id(page, 'queued-comment').count(), 2);
  assert.deepEqual(platform.writes, []);
  await checkA11y(page);
  await id(page, 'queued-comment').first().getByTestId('queued-delete').click();
  assert.match((await id(page, 'decision-approve').textContent()) ?? '', /and send 1 comment/);

  // It is still there when the row is opened again.
  await row(page).getByTestId('open-review').click();
  await open();
  await app();
  assert.match((await id(page, 'queued-comment').textContent()) ?? '', /not sent yet.*Constant time/s);
  await id(page, 'reading-file-src/auth/login.js').click();
  await readMust(page);
  assert.equal(await id(page, 'approve-now').textContent(), 'All viewed, Approve now and send 1 comment');
  await id(page, 'approve-now').click();
  await row(page).getByTestId('pr-approved').waitFor();
  assert.deepEqual(platform.writes, ['POST /pulls/1/comments', 'POST /pulls/1/reviews']);
  assert.equal(platform.comments[0]!.line, 46);
});

test('a wrong Must is moved there with a reason: the file changes group and the full review agrees', async (t) => {
  const { page, open } = await setup(t);
  await open();
  await id(page, 'reading-file-src/auth/token.js').click();
  await id(page, 'change-level').click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'level-reason');
  await id(page, 'level-note').getByText(/Recorded as/).waitFor();
  await checkA11y(page);
  await id(page, 'level-could').click();
  await id(page, 'level-error').waitFor();
  await id(page, 'level-reason').fill('Only a constant.');
  await id(page, 'level-could').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-must"] li').length === 1);
  assert.deepEqual(await names(page, 'must'), ['src/auth/login.js']);
  assert.equal(await name(page), 'src/auth/login.js', 'reading goes on with what is left');
  await id(page, 'reading-could').getByRole('button').first().click();
  assert.ok((await names(page, 'could')).includes('src/auth/token.js'));
  await id(page, 'open-full-review').click();
  await id(page, 'overview').waitFor();
  assert.match((await id(page, 'overview').textContent()) ?? '', /Overrides in effect: 1/);
});

test('new commits: nothing posts on the old one, only what changed is asked for again, and an old draft waits to be moved', async (t) => {
  const { b, page, platform, open } = await setup(t);
  await open();
  const line = (n: number) => id(page, 'review-file').getByTestId(`diff-line-head-${n}`).getByRole('button');
  await line(2).click();
  await id(page, 'comment-input').fill('Hash this.');
  await readMust(page);
  await b.bench.pushHead({ 'src/auth/login.js': 'export function login(user) {\n  return user.password === "y";\n}\n' });
  await id(page, 'approve-now').click();
  await id(page, 'approve-anyway').click();
  await id(page, 'review-out-of-date').waitFor();
  assert.deepEqual(platform.writes, []);
  await id(page, 'refresh-button').click();
  await id(page, 'review-since').waitFor();
  await viewedOf(page, 0, 1);
  assert.match((await id(page, 'review-since').textContent()) ?? '', /You looked at this earlier today, at [0-9a-f]{7}\. It has new commits since then\./);
  assert.equal(await id(page, 'scope-new').textContent(), 'Changed since you looked 1 file, 2 lines');
  assert.equal(await name(page), 'src/auth/login.js');
  await id(page, 'only-since').waitFor();
  await id(page, 'since-dropped').getByText(/^1 line that was/).waitFor();
  assert.match((await id(page, 'review-left').textContent()) ?? '', /1 must file not viewed yet/, 'the unchanged one stays viewed');
  assert.equal(await id(page, 'approve-now').count(), 0);
  await checkA11y(page);

  const old = id(page, 'old-draft');
  assert.match((await old.textContent()) ?? '', /written on new line 2 of [0-9a-f]{7}.*Hash this\./);
  assert.equal(await id(page, 'comment-box').count(), 0, 'it is not ready to post on the new line 2');
  await id(page, 'old-draft-move').click();
  await line(2).click();
  assert.equal(await id(page, 'comment-input').inputValue(), 'Hash this.');
  assert.equal(await old.count(), 0);
  await id(page, 'comment-cancel').click();

  // The list learns the new head, so an approval of it leaves the row finished.
  await id(page, 'decision-approve').click();
  await id(page, 'approve-anyway').click();
  await row(page).getByTestId('pr-approved').waitFor();
  await closed(page);
  assert.equal(await row(page).locator('[data-kind="new-commits"]').count(), 0);
});

test('an unfinished reply is kept, and Approve names it', async (t) => {
  const { page, platform, open } = await setup(t);
  await open();
  const show = async () => {
    await id(page, 'reading-could').getByRole('button').first().click();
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
  assert.match((await id(page, 'approve-check').textContent()) ?? '', /1 unfinished comment will not be sent, on app\.js\./);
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
  await page.waitForFunction(() => document.activeElement?.closest('.review-line')?.getAttribute('data-testid') === 'diff-line-head-2');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'comment-input');
});

test('a pull request with commits since the last look opens on them, and the list says how much is new', async (t) => {
  const { b, page, open } = await setup(t);
  await open();
  await readMust(page);
  await row(page).getByTestId('open-review').click();
  await b.bench.pushHead({ 'src/auth/login.js': 'export const login = () => true;\n' });
  await page.reload();
  await row(page).waitFor();
  await open();
  await id(page, 'review-since').waitFor();
  assert.equal(await id(page, 'scope-new').getAttribute('aria-pressed'), 'true');
  await viewedOf(page, 0, 1);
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
