// The README demo as data (008, data-model.md, contracts/screenshots.md §2-§4): the GitLab group, users, projects,
// issue, merge requests and notes that seed.ts creates, and the views screenshots.ts captures with their fixed AI text.
// Nothing here talks to GitLab.

import type { FakeConfig } from '../helpers/fake-ai-cli.ts';
import { billingBase, billingMore, moreProjects, storefrontBase, storefrontMore } from './queue.ts';

export const DEMO_PARENT = 'prwb-demo';
export const DEMO_GROUP = `${DEMO_PARENT}/acme`;
export const DEMO_USER_PREFIX = 'demo';
export const VIEWPORT = { width: 1440, height: 900 };
export const COLOR_SCHEME = 'light';

export type Role = 'reviewer' | 'author' | 'priya' | 'tom';
export type DemoUser = { role: Role; username: string; name: string; email: string };

export function demoUsers(prefix: string = DEMO_USER_PREFIX): DemoUser[] {
  return (['reviewer', 'author', 'priya', 'tom'] as const).map((role) => ({
    role,
    username: `${prefix}-${role}`,
    name: `Demo ${role[0]?.toUpperCase()}${role.slice(1)}`,
    email: `${prefix}-${role}@prwb.invalid`,
  }));
}

export type ScenarioId = 'critical-risk' | 'reduced-review' | 'spec-linked' | 'issue-linked' | 'discussion' | 'approved' | 'quick-approval' | 'second-repo';
export type DemoNote = { by: Role; body: string; path?: string; line?: number; replyTo?: number };
export type DemoMergeRequest = {
  /** The iid GitLab gives it when the project's merge requests are created in this order. */
  iid: number;
  sourceBranch: string;
  title: string;
  description: string;
  files: Record<string, string>;
  notes?: DemoNote[];
  approvedBy?: Role;
  /** The pipeline result, set as a commit status. */
  checks?: 'success' | 'failed';
  /** Who opened it; `author` when left out. */
  author?: Role;
  /** The branch it merges into; `main` when left out. One that is no other merge request's branch is made from main. */
  target?: string;
  labels?: string[];
  /** Whom the author asked to review it; the reviewer when left out. GitLab's free tier takes one. */
  reviewer?: Role | 'nobody';
  /** Working days since its last activity in the screenshots. GitLab cannot backdate one, so screenshots.ts does. */
  quietDays?: number;
  /** What it shows, when no scenario names it. */
  purpose?: string;
  scenario?: ScenarioId;
};
export type DemoIssue = { title: string; description: string };
export type DemoProject = { path: string; description: string; baseFiles: Record<string, string>; issues: DemoIssue[]; mergeRequests: DemoMergeRequest[] };
export type DemoScenario = { id: ScenarioId; project: string; sourceBranch: string; purpose: string };

const text = (...lines: string[]): string => `${lines.join('\n')}\n`;
/** The 1-based line of `file` holding `needle`, so citations follow the content. */
function lineOf(file: string, needle: string): number {
  const i = file.split('\n').findIndex((l) => l.includes(needle));
  if (i === -1) throw new Error(`demo text has no line with ${needle}`);
  return i + 1;
}

/** The export's columns, one block each: enough to read that the bar on its row shows it. */
const COLUMNS = text(
  "import type { Invoice } from './types.ts';",
  '',
  'export type Column = { header: string; value: (invoice: Invoice) => string };',
  '',
  'export const columns: readonly Column[] = [',
  ...['number', 'issuedOn', 'dueOn', 'paidOn', 'customerId', 'customerName', 'vatNumber', 'street', 'postcode', 'city', 'country', 'currency', 'netCents', 'taxRate', 'taxCents', 'grossCents', 'discountCents', 'creditCents', 'paymentMethod', 'paymentReference', 'orderId', 'notes'].flatMap((name) => ['  {', `    header: '${name}',`, `    value: (invoice) => String(invoice.${name} ?? ''),`, '  },']),
  '];',
);

// ------------------------------------------------------------------------------------------- storefront

const TOTAL_BASE = text(
  "import type { CartLine } from './types.ts';",
  '',
  '/** The cart total in cents, before tax. */',
  'export function cartTotal(lines: readonly CartLine[]): number {',
  '  let cents = 0;',
  '  for (const line of lines) {',
  '    cents += line.unitCents * line.quantity;',
  '  }',
  '  return cents;',
  '}',
  '',
  '/** Takes a percentage off a total in cents. */',
  'export function applyPercent(totalCents: number, percent: number): number {',
  '  return Math.floor(totalCents * (1 - percent / 100));',
  '}',
);

const TOTAL_ITEM_COUNT = TOTAL_BASE + text(
  '',
  '/** How many items the cart holds, for the badge in the header. */',
  'export function itemCount(lines: readonly CartLine[]): number {',
  '  return lines.reduce((n, line) => n + line.quantity, 0);',
  '}',
);

const TOTAL_ROUNDING = TOTAL_BASE.replace('Math.floor(totalCents', 'Math.round(totalCents');

const SESSION = text(
  "import { randomBytes, timingSafeEqual } from 'node:crypto';",
  "import type { Db } from '../db.ts';",
  '',
  'const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;',
  '',
  '/** Creates a session for a signed-in shopper and returns its token. */',
  'export async function createSession(db: Db, userId: string): Promise<string> {',
  "  const token = randomBytes(32).toString('base64url');",
  "  await db.insert('sessions', { token, userId, expiresAt: Date.now() + SESSION_TTL_MS });",
  '  return token;',
  '}',
  '',
  '/** The shopper a session token belongs to, or null when it is unknown or expired. */',
  'export async function userForToken(db: Db, token: string): Promise<string | null> {',
  "  const row = await db.findOne('sessions', { token });",
  '  if (row === null || row.expiresAt < Date.now()) return null;',
  '  return timingSafeEqual(Buffer.from(row.token), Buffer.from(token)) ? row.userId : null;',
  '}',
);

const SESSION_TEST = text(
  "import assert from 'node:assert/strict';",
  "import { test } from 'node:test';",
  "import { createSession, userForToken } from '../../src/auth/session.ts';",
  "import { memoryDb } from '../memory-db.ts';",
  '',
  "test('a new token finds its shopper', async () => {",
  '  const db = memoryDb();',
  "  const token = await createSession(db, 'u1');",
  "  assert.equal(await userForToken(db, token), 'u1');",
  '});',
  '',
  "test('an unknown token finds nobody', async () => {",
  "  assert.equal(await userForToken(memoryDb(), 'x'), null);",
  '});',
);

const MIGRATION = text(
  'CREATE TABLE sessions (',
  '  token      TEXT PRIMARY KEY,',
  '  user_id    TEXT NOT NULL REFERENCES users(id),',
  '  expires_at BIGINT NOT NULL',
  ');',
  '',
  'CREATE INDEX sessions_user_id ON sessions (user_id);',
);

const SESSION_TYPES = text(
  '// Code generated by schema-gen from db/migrations. DO NOT EDIT.',
  '',
  'export interface SessionRow {',
  '  token: string;',
  '  user_id: string;',
  '  expires_at: number;',
  '}',
);

const LOCK = (version: string): string =>
  `${JSON.stringify(
    {
      name: 'storefront',
      version: '1.4.0',
      lockfileVersion: 3,
      requires: true,
      packages: {
        '': { name: 'storefront', version: '1.4.0', dependencies: { zod: `^${version}` } },
        'node_modules/zod': { version, resolved: `https://registry.npmjs.org/zod/-/zod-${version}.tgz`, license: 'MIT' },
      },
    },
    null,
    2,
  )}\n`;

const API_TYPES = text(
  '// Code generated by openapi-gen from api/openapi.yaml. DO NOT EDIT.',
  '',
  'export interface Product {',
  '  id: string;',
  '  title: string;',
  '  unitCents: number;',
  '}',
);

const DISCOUNT_SPEC = text(
  '# Feature Specification: Discount codes',
  '',
  '**Feature Branch**: `014-discount-codes`',
  '',
  '## User story',
  '',
  'A shopper enters a discount code in the cart and sees the reduced total before checking out.',
  '',
  '## Acceptance criteria',
  '',
  '- **AC-1**: A valid code takes its percentage off the cart total.',
  '- **AC-2**: An expired code is refused with the message "This code has expired".',
  '- **AC-3**: A shopper can use each code only once.',
);

const DISCOUNT_EVIDENCE = text(
  '# TDD Evidence: Discount codes',
  '',
  '| Criterion | Test | Red | Green |',
  '|-----------|------|-----|-------|',
  '| AC-1 | test/cart/discounts.test.ts: a valid code takes its percentage off the total | yes | yes |',
  '| AC-2 | test/cart/discounts.test.ts: an expired code is refused | yes | yes |',
);

const DISCOUNTS = text(
  "import { applyPercent } from './total.ts';",
  '',
  'export type DiscountCode = { code: string; percent: number; expiresAt: string };',
  '',
  'export class ExpiredCodeError extends Error {',
  '  constructor() {',
  "    super('This code has expired');",
  '  }',
  '}',
  '',
  '/** The cart total after `code`, refusing an expired code. */',
  'export function redeem(totalCents: number, code: DiscountCode, now: Date): number {',
  '  if (new Date(code.expiresAt) <= now) throw new ExpiredCodeError();',
  '  return applyPercent(totalCents, code.percent);',
  '}',
);

const DISCOUNTS_TEST = text(
  "import assert from 'node:assert/strict';",
  "import { test } from 'node:test';",
  "import { ExpiredCodeError, redeem } from '../../src/cart/discounts.ts';",
  '',
  "const spring = { code: 'SPRING10', percent: 10, expiresAt: '2027-01-01T00:00:00Z' };",
  '',
  "test('a valid code takes its percentage off the total', () => {",
  "  assert.equal(redeem(10_000, spring, new Date('2026-12-01T00:00:00Z')), 9_000);",
  '});',
  '',
  "test('an expired code is refused', () => {",
  "  assert.throws(() => redeem(10_000, spring, new Date('2027-02-01T00:00:00Z')), ExpiredCodeError);",
  '});',
);

const README_BASE = text(
  '# Storefront',
  '',
  '[![build](https://img.shields.io/badge/build-passing-brightgreen)](#)',
  '[![coverage](https://img.shields.io/badge/coverage-81%25-yellow)](#)',
  '[![chat](https://img.shields.io/badge/chat-old%20room-lightgrey)](#)',
  '',
  'The shop front used to show PR Review Workbench.',
);

const README_TIDY = text(
  '# Storefront',
  '',
  '[![build](https://img.shields.io/badge/build-passing-brightgreen)](#)',
  '[![coverage](https://img.shields.io/badge/coverage-81%25-yellow)](#)',
  '',
  'The shop front used to show PR Review Workbench.',
);

const ROUNDING_NOTE = 'Math.round sends a half-cent up, which is what #1 asks for.';

const storefront: DemoProject = {
  path: 'storefront',
  description: 'Demo shop front for the PR Review Workbench screenshots.',
  baseFiles: {
    'README.md': README_BASE,
    'package.json': `${JSON.stringify({ name: 'storefront', version: '1.4.0', type: 'module', dependencies: { zod: '^3.23.8' } }, null, 2)}\n`,
    'package-lock.json': LOCK('3.23.8'),
    'src/cart/types.ts': text('export type CartLine = { sku: string; unitCents: number; quantity: number };'),
    'src/cart/total.ts': TOTAL_BASE,
    ...storefrontBase,
  },
  issues: [
    {
      title: 'Cart total rounds half-cents down',
      description: 'A 15% discount on 1,003 cents shows 852 cents. It should be 853: half a cent rounds up.',
    },
  ],
  mergeRequests: [
    {
      iid: 1,
      sourceBranch: 'add-session-tokens',
      title: 'Add session tokens and sessions table',
      description: 'Shoppers stay signed in for 30 days. Adds the sessions table, its generated row type, and an item count for the header badge.',
      files: { 'src/auth/session.ts': SESSION, 'test/auth/session.test.ts': SESSION_TEST, 'db/migrations/0007_create_sessions.sql': MIGRATION, 'src/cart/total.ts': TOTAL_ITEM_COUNT, 'src/generated/session-types.ts': SESSION_TYPES },
      scenario: 'critical-risk',
    },
    {
      iid: 2,
      sourceBranch: 'update-dependencies',
      title: 'Update dependencies',
      description: 'Bumps zod and regenerates the API types.',
      files: { 'package-lock.json': LOCK('3.24.1'), 'src/generated/api-types.ts': API_TYPES },
      scenario: 'reduced-review',
    },
    {
      iid: 3,
      sourceBranch: '014-discount-codes',
      title: 'Add discount codes',
      description: 'Shoppers can enter a discount code in the cart.',
      files: {
        'specs/014-discount-codes/discount-codes.spec.md': DISCOUNT_SPEC,
        'specs/014-discount-codes/tests/tdd-evidence.md': DISCOUNT_EVIDENCE,
        'src/cart/discounts.ts': DISCOUNTS,
        'test/cart/discounts.test.ts': DISCOUNTS_TEST,
      },
      scenario: 'spec-linked',
    },
    {
      iid: 4,
      sourceBranch: 'fix-cart-rounding',
      title: 'Fix cart total rounding',
      description: 'Closes #1',
      files: { 'src/cart/total.ts': TOTAL_ROUNDING },
      notes: [
        { by: 'author', body: ROUNDING_NOTE, path: 'src/cart/total.ts', line: lineOf(TOTAL_ROUNDING, 'Math.round') },
        { by: 'reviewer', body: 'Agreed. Could we add a test for a total that lands exactly on half a cent?', replyTo: 0 },
      ],
      scenario: 'discussion',
    },
    {
      iid: 5,
      sourceBranch: 'tidy-readme-badges',
      title: 'Tidy README badges',
      description: 'Drops the badge for the chat room we no longer use.',
      files: { 'README.md': README_TIDY },
      approvedBy: 'reviewer',
      scenario: 'approved',
    },
    {
      iid: 6,
      sourceBranch: 'refresh-zod-lockfile',
      title: 'Refresh the zod lockfile entry',
      description: 'Lockfile only.',
      files: { 'package-lock.json': LOCK('3.23.9') },
      checks: 'success',
      scenario: 'quick-approval',
    },
    ...storefrontMore(6),
  ],
};

// ------------------------------------------------------------------------------------------- billing-api

const billingApi: DemoProject = {
  path: 'billing-api',
  description: 'Demo billing service for the PR Review Workbench screenshots.',
  baseFiles: { 'README.md': text('# Billing API', '', 'Invoices for the demo storefront.'), ...billingBase },
  issues: [],
  mergeRequests: [
    {
      iid: 1,
      sourceBranch: 'add-invoice-export',
      reviewer: 'tom',
      title: 'Add invoice export',
      description: 'Exports a month of invoices as CSV.',
      files: {
        'src/invoices/csv.ts': text('export function toCsv(rows: readonly string[][]): string {', "  return rows.map((r) => r.map((c) => JSON.stringify(c)).join(',')).join('\\n');", '}'),
        'src/invoices/columns.ts': COLUMNS,
        'src/invoices/export.ts': text(
          "import { toCsv } from './csv.ts';",
          '',
          'export type Invoice = { number: string; issuedOn: string; totalCents: number };',
          '',
          '/** One month of invoices as CSV, oldest first. */',
          'export function exportMonth(invoices: readonly Invoice[]): string {',
          '  const rows = [...invoices].sort((a, b) => a.issuedOn.localeCompare(b.issuedOn));',
          "  return toCsv([['number', 'issued on', 'total'], ...rows.map((i) => [i.number, i.issuedOn, String(i.totalCents)])]);",
          '}',
        ),
      },
      scenario: 'second-repo',
    },
    ...billingMore(1),
  ],
};

export const projects: readonly DemoProject[] = [storefront, billingApi, ...moreProjects];

/** A commit pushed to !3 while the screenshots run, after its review was opened, so Home has one with new commits. */
export const FOLLOW_UP = {
  project: 'storefront',
  mergeRequest: 3,
  message: 'Refuse a code the shopper already used',
  files: { 'src/cart/used-codes.ts': text('/** Whether this shopper already used the code. */', 'export const alreadyUsed = (used: ReadonlySet<string>, code: string): boolean => used.has(code);') },
};

export const scenarios: readonly DemoScenario[] = [
  { id: 'critical-risk', project: 'storefront', sourceBranch: 'add-session-tokens', purpose: 'Critical files (authentication and a migration) next to an ordinary change and a generated file' },
  { id: 'reduced-review', project: 'storefront', sourceBranch: 'update-dependencies', purpose: 'only a lockfile and a generated file: a candidate for reduced review' },
  { id: 'spec-linked', project: 'storefront', sourceBranch: '014-discount-codes', purpose: 'a feature spec with acceptance criteria and TDD evidence, found by branch name' },
  { id: 'issue-linked', project: 'storefront', sourceBranch: 'fix-cart-rounding', purpose: 'closes issue #1' },
  { id: 'discussion', project: 'storefront', sourceBranch: 'fix-cart-rounding', purpose: 'a line comment with a reply' },
  { id: 'approved', project: 'storefront', sourceBranch: 'tidy-readme-badges', purpose: 'already approved by the reviewer' },
  { id: 'quick-approval', project: 'storefront', sourceBranch: 'refresh-zod-lockfile', purpose: 'a lockfile-only change with a passing pipeline: in the Quick approvals lane' },
  { id: 'second-repo', project: 'billing-api', sourceBranch: 'add-invoice-export', purpose: 'a second repository in the review queue' },
];

// ------------------------------------------------------------------------------------------- views

const code = (path: string, file: string, from: string, to: string = from) => ({ kind: 'code', path, side: 'head', startLine: lineOf(file, from), endLine: lineOf(file, to) });
const claim = (claimText: string, label: 'evidence' | 'inference', refs: unknown[] = []) => ({ text: claimText, label, refs });

/** !1's AI text: the summary, and the answer to the question the ask view puts. */
const SESSION_AI: FakeConfig = {
  scenario: 'structured',
  summary: {
    prSummary: [
      claim('Shoppers now stay signed in: a random 32-byte token is stored in a new sessions table and expires after 30 days.', 'evidence', [code('src/auth/session.ts', SESSION, 'randomBytes(32)', 'db.insert')]),
      claim('The header badge gets an item count, computed from the cart lines.', 'evidence', [code('src/cart/total.ts', TOTAL_ITEM_COUNT, 'export function itemCount', 'lines.reduce')]),
    ],
    files: [
      { path: 'src/auth/session.ts', claims: [claim('Creates and looks up session tokens.', 'evidence', [code('src/auth/session.ts', SESSION, 'export async function createSession', 'export async function userForToken')])] },
      { path: 'db/migrations/0007_create_sessions.sql', claims: [claim('Adds the sessions table, keyed by token and indexed by user.', 'evidence', [code('db/migrations/0007_create_sessions.sql', MIGRATION, 'CREATE TABLE sessions', 'CREATE INDEX')])] },
    ],
    functionalImpact: [claim('Shoppers are no longer signed out when they close the browser.', 'inference')],
    technicalImpact: [
      claim('A new table and index need the migration to run before deploy.', 'evidence', [code('db/migrations/0007_create_sessions.sql', MIGRATION, 'CREATE TABLE sessions')]),
      claim('Expired sessions are never deleted, so the table only grows.', 'inference'),
    ],
  },
  answer: {
    claims: [
      claim('The token is looked up by value in the database first, so the constant-time compare after it protects nothing: the lookup itself is not constant time.', 'evidence', [code('src/auth/session.ts', SESSION, "db.findOne('sessions'"), code('src/auth/session.ts', SESSION, 'timingSafeEqual(Buffer')]),
      claim('Storing a hash of the token, and looking that up, would keep a leaked table from being usable.', 'inference'),
    ],
    unsupportedAssumptions: ['That the database index on token is a B-tree, whose lookups leak timing.'],
    suggestedFollowUps: ['Are expired sessions ever removed?'],
  },
};

const DISCOUNT_AI: FakeConfig = {
  scenario: 'structured',
  alignment: {
    summaries: {
      specification: { text: 'Shoppers apply a percentage discount code in the cart; expired codes are refused and each code is single use.', citations: [code('src/cart/discounts.ts', DISCOUNTS, 'export function redeem')].map(asCitation) },
      tddEvidence: { text: 'Two tests, for a valid code and an expired code, each seen failing and then passing.', citations: [code('test/cart/discounts.test.ts', DISCOUNTS_TEST, "test('a valid code", "test('an expired code")].map(asCitation) },
    },
    rows: [
      { criterionId: 'AC-1', criterion: 'A valid code takes its percentage off the cart total.', state: 'Implementation and test identified', test: 'test-shown', testMismatch: false, reason: { text: 'redeem applies the percentage, and the first test checks 10% off 10,000 cents.', citations: [code('src/cart/discounts.ts', DISCOUNTS, 'return applyPercent'), code('test/cart/discounts.test.ts', DISCOUNTS_TEST, 'assert.equal(redeem')].map(asCitation) } },
      { criterionId: 'AC-2', criterion: 'An expired code is refused with the message "This code has expired".', state: 'Implementation and test identified', test: 'test-shown', testMismatch: false, reason: { text: 'redeem throws ExpiredCodeError, whose message is the required text; the second test expects it.', citations: [code('src/cart/discounts.ts', DISCOUNTS, 'if (new Date(code.expiresAt)'), code('test/cart/discounts.test.ts', DISCOUNTS_TEST, 'assert.throws')].map(asCitation) } },
      { criterionId: 'AC-3', criterion: 'A shopper can use each code only once.', state: 'Not found', test: 'no-test-shown', testMismatch: false, reason: { text: 'Nothing records that a code was used, and no test covers a second use.', citations: [code('src/cart/discounts.ts', DISCOUNTS, 'export function redeem', 'return applyPercent')].map(asCitation) } },
    ],
    verdict: {
      outcome: 'incomplete',
      statement: { text: 'Testing looks incomplete: AC-3 has neither code nor a test.', citations: [code('src/cart/discounts.ts', DISCOUNTS, 'export function redeem')].map(asCitation) },
      uncovered: ['AC-3'],
      mismatched: [],
    },
    deviations: {
      implementedNotRequested: [],
      requestedNotImplemented: [{ text: 'Single use per shopper (AC-3).', citations: [code('src/cart/discounts.ts', DISCOUNTS, 'export function redeem')].map(asCitation) }],
    },
  },
};

/** An alignment citation is `{ type: 'code', ... }` where a claim ref is `{ kind: 'code', ... }`. */
function asCitation(ref: ReturnType<typeof code>) {
  const { kind, ...rest } = ref;
  return { type: kind, ...rest };
}

const QUIET: FakeConfig = { scenario: 'structured' };
const sessionRoute = (sessionId: string): string => `#/sessions/${sessionId}`;

export type DemoView = {
  name: string;
  file: string;
  project: string;
  mergeRequest?: number;
  route: (sessionId: string) => string;
  actions?: readonly ({ fill: string; text: string } | { click: string })[];
  ready: string;
  /** A taller window than VIEWPORT, for a view that is mostly below the fold. */
  height?: number;
  /** Captures this element instead of the window. */
  clip?: string;
  /** Clicked in order after the capture, to leave the demo as it was. */
  undo?: readonly string[];
  ai: FakeConfig;
  alt: string;
};

export const ASK_QUESTION = 'Is the session token compared in constant time?';

/** !1's row on Home, found by title because GitLab may have numbered it differently. */
const SESSION_ROW = '[data-testid^="pr-item-"]:has-text("Add session tokens and sessions table")';

const LARGE_ROW = '[data-testid^="pr-item-"]:has-text("Move storefront to the new component library")';
const LOCKFILE_ROW = '[data-testid^="pr-item-"]:has-text("Refresh the zod lockfile entry")';
const DISCOUNT_ROW = '[data-testid^="pr-item-"]:has-text("iscount codes")';
const INFRA_ROW = '[data-testid^="pr-item-"]:has-text("Split staging and production state")';
const QUEUE_ROW = '[data-testid^="pr-item-"]:has-text("Upgrade queue client to v5")';
const CHARGE_ROW = '[data-testid^="pr-item-"]:has-text("Fix double charge on retried payments")';

export const views: readonly DemoView[] = [
  { name: 'review-queue', file: 'review-queue.png', project: '', route: () => '#/', height: 1480, ready: '[data-testid="quick-approve"]', ai: QUIET, alt: 'Home screen with 17 open merge requests from four repositories in priority tiers. Urgent has a security fix, a release fix and an upgrade that others are built on, then the ones that have waited two working days for a review. Quick approvals and Important follow, each row with its reason' },
  {
    name: 'review-in-list',
    file: 'review-in-list.png',
    project: '',
    route: () => '#/',
    actions: [{ click: `${SESSION_ROW} [data-testid="open-review"]` }, { click: `${SESSION_ROW} [data-testid="reading-file-src/auth/session.ts"]` }],
    ready: `${SESSION_ROW}:has([data-testid="matching-test"] .review-lines) [data-testid="decision-approve"]:enabled`,
    clip: SESSION_ROW,
    ai: SESSION_AI,
    alt: 'A merge request open in its row on Home: its Critical files listed first, the session token diff with the matching test beside it, and the review decision below',
  },
  {
    name: 'very-large',
    file: 'very-large.png',
    project: '',
    route: () => '#/',
    actions: [{ click: `${LARGE_ROW} [data-testid="open-review"]` }, { click: `${LARGE_ROW} [data-testid="reading-file-src/checkout/payment-form.tsx"]` }, { click: `${LARGE_ROW} [data-testid="reading-could"] [aria-expanded="false"]` }],
    ready: `${LARGE_ROW}:has([data-testid="matching-test"] .review-lines) [data-testid="decision-approve"]:enabled`,
    clip: LARGE_ROW,
    ai: QUIET,
    alt: 'A merge request of 303 files open in its row: two Critical files to read first, the payment form beside its changed test, and 300 others listed as one set with the same edit',
  },
  {
    name: 'approve-check',
    file: 'approve-check.png',
    project: '',
    route: () => '#/',
    actions: [{ click: `${CHARGE_ROW} [data-testid="open-review"]` }, { click: `${CHARGE_ROW} [data-testid="decision-approve"]` }],
    ready: `${CHARGE_ROW} [data-testid="approve-check"]`,
    clip: CHARGE_ROW,
    ai: QUIET,
    alt: 'Approve pressed on an urgent payment fix with its Critical file unread: the workbench names the file and offers to keep reading or approve anyway',
  },
  {
    name: 're-review',
    file: 're-review.png',
    project: '',
    route: () => '#/',
    actions: [{ click: '[data-testid="triage-more-important"]' }, { click: `${DISCOUNT_ROW} [data-testid="open-review"]` }],
    ready: `${DISCOUNT_ROW}:has([data-testid="review-since"]) [data-testid="decision-approve"]:enabled`,
    clip: DISCOUNT_ROW,
    ai: DISCOUNT_AI,
    alt: 'A merge request with new commits open in its row: it says which commit was looked at last, and starts on the one file that changed since',
  },
  {
    name: 'quick-approvals',
    file: 'quick-approvals.png',
    project: '',
    route: () => '#/',
    actions: [{ click: `${LOCKFILE_ROW} [data-testid="quick-approve"]` }],
    ready: `${LOCKFILE_ROW} [data-testid="quick-withdraw"]`,
    clip: '[data-testid="triage-tier-quick"]',
    undo: [`${LOCKFILE_ROW} [data-testid="quick-withdraw"]`],
    ai: QUIET,
    alt: 'Quick approvals lane after approving a lockfile change, with a Withdraw button on its row and a line to clear what is done',
  },
  {
    name: 'queue-actions',
    file: 'queue-actions.png',
    project: '',
    route: () => '#/',
    height: 1700,
    actions: [
      { click: `${INFRA_ROW} [data-testid="row-snooze"]` },
      { click: '[data-testid="snooze-panel"] [data-testid="snooze-2"], [data-testid="snooze-panel"] [data-testid="snooze-1"]:text("tomorrow")' },
      { click: '[data-testid="triage-more-info"]' },
      { click: '[data-testid="shortcuts-button"]' },
      { click: `${QUEUE_ROW} [data-testid="row-snooze"]` },
    ],
    ready: '[data-testid="snooze-panel"]',
    ai: QUIET,
    alt: 'Home with the list of shortcuts open: an infrastructure change snoozed under Information only with a way back, the choices for snoozing another, and Undo at the bottom',
  },
  { name: 'overview-summary', file: 'overview-summary.png', project: 'storefront', mergeRequest: 1, route: sessionRoute, ready: '[data-testid="pr-summary"] [data-testid="claim"]', ai: SESSION_AI, alt: 'Overview of a merge request with its AI summary, each claim labelled Evidence or Inference' },
  { name: 'review-focus', file: 'review-focus.png', project: 'storefront', mergeRequest: 1, route: sessionRoute, ready: '[data-testid="risk-list-critical"]', ai: SESSION_AI, alt: 'Review focus listing an authentication file and a migration as Critical, with a generated file as a reduced-review candidate' },
  { name: 'diff-risk', file: 'diff-risk.png', project: 'storefront', mergeRequest: 1, route: (id) => `#/sessions/${id}/diff?path=src%2Fauth%2Fsession.ts`, ready: '[data-testid="file-risk"]', ai: SESSION_AI, alt: 'Diff of the session token file with its Critical risk class and the rule that set it' },
  {
    name: 'ask-question',
    file: 'ask-question.png',
    project: 'storefront',
    mergeRequest: 1,
    route: (id) => `#/sessions/${id}/ask`,
    actions: [{ fill: '[data-testid="question-input"]', text: ASK_QUESTION }, { click: '[data-testid="ask-button"]' }],
    ready: '[data-testid="claim"]',
    ai: SESSION_AI,
    alt: 'A question about the session token answered with Evidence claims that cite the changed lines',
  },
  { name: 'spec-alignment', file: 'spec-alignment.png', project: 'storefront', mergeRequest: 3, route: sessionRoute, ready: '[data-testid="spec-verdict"]', ai: DISCOUNT_AI, alt: 'Specification panel with one row per acceptance criterion and a verdict that testing looks incomplete' },
  { name: 'comments', file: 'comments.png', project: 'storefront', mergeRequest: 4, route: (id) => `#/sessions/${id}/diff?path=src%2Fcart%2Ftotal.ts`, ready: '[data-testid="comment-thread"]', ai: QUIET, alt: 'A line comment on the cart rounding change with a reply, shown in the diff' },
  { name: 'review-decision', file: 'review-decision.png', project: 'storefront', mergeRequest: 5, route: sessionRoute, ready: '[data-testid="decision-state"]:has-text("You approved")', ai: QUIET, alt: 'Review decision panel showing the approval, with Request changes unavailable on GitLab' },
];
