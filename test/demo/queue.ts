// The rest of the README demo's queue: enough pull requests to fill every tier of Home, one of them very large, and
// the two extra repositories they need. The ones scenarios.ts keeps are those a screenshot opens in the full review.

import type { DemoMergeRequest, DemoProject } from './scenarios.ts';

const text = (...lines: string[]): string => `${lines.join('\n')}\n`;
type Queued = Omit<DemoMergeRequest, 'iid'> & { purpose: string };
/** Numbers them after the ones the project already has. */
const numbered = (after: number, list: readonly Queued[]): DemoMergeRequest[] => list.map((m, i) => ({ ...m, iid: after + i + 1 }));

// ------------------------------------------------------------------------------------------- storefront

const AREAS = ['account', 'blog', 'cart', 'catalog', 'gifts', 'help', 'orders', 'search', 'stores', 'wishlist'];
const PARTS = ['banner', 'card', 'dialog', 'empty', 'filters', 'footer', 'form', 'header', 'intro', 'item', 'layout', 'links', 'list', 'menu', 'notice', 'page', 'panel', 'picker', 'preview', 'row', 'sidebar', 'sort', 'summary', 'table', 'tabs', 'teaser', 'toolbar', 'tooltip', 'topics', 'view'];
const pascal = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** One small view, before and after the component library. */
const view = (area: string, part: string, next: boolean): string =>
  text(
    next ? "import { Button, Stack } from '@acme/components';" : "import { OldButton } from '../../old/button.tsx';",
    "import { useText } from '../../text.ts';",
    '',
    `export function ${pascal(area)}${pascal(part)}() {`,
    `  const t = useText('${area}.${part}');`,
    '  return (',
    next ? '    <Stack gap="m">' : '    <div class="stack">',
    '      <h2>{t.title}</h2>',
    next ? '      <Button kind="plain">{t.action}</Button>' : '      <OldButton plain>{t.action}</OldButton>',
    next ? '    </Stack>' : '    </div>',
    '  );',
    '}',
  );
const views = (next: boolean): Record<string, string> => Object.fromEntries(AREAS.flatMap((a) => PARTS.map((p) => [`src/views/${a}/${p}.tsx`, view(a, p, next)])));

/** Written out by hand in the change: two Critical files that are more than one sitting together. */
const METHODS = ['card', 'paypal', 'klarna', 'ideal', 'sepa', 'bancontact', 'giropay', 'applepay', 'googlepay', 'voucher', 'invoice', 'giftcard'];
const methodFields = (m: string): string[] => [
  `      <Stack gap="s" when={cart.method === '${m}'}>`,
  `        <h3>{t.${m}.title}</h3>`,
  `        <p>{t.${m}.explains}</p>`,
  `        <Field name="${m}-holder" label={t.${m}.holder} required />`,
  `        <Field name="${m}-reference" label={t.${m}.reference} required />`,
  '        <Field',
  `          name="${m}-country"`,
  `          label={t.${m}.country}`,
  '          value={cart.address.country}',
  '        />',
  `        <Checkbox name="${m}-remember" label={t.${m}.remember} />`,
  `        <a href="/help/payments/${m}">{t.help}</a>`,
  '      </Stack>',
];
const PROVIDERS = ['google', 'apple', 'microsoft', 'facebook', 'github', 'gitlab', 'slack', 'okta', 'auth0', 'amazon', 'linkedin', 'yahoo', 'twitch', 'discord', 'steam', 'spotify', 'dropbox', 'zoom', 'salesforce', 'adobe', 'line', 'kakao', 'naver', 'bitbucket'];
const providerButton = (p: string): string[] => [
  '      <ProviderButton',
  `        provider="${p}"`,
  `        label={t.with('${p}')}`,
  `        href={\`/auth/${p}/start?next=\${encodeURIComponent(next)}\`}`,
  `        onError={(e) => report('sign-in', '${p}', e)}`,
  '      />',
];

const paymentForm = (next: boolean): string =>
  text(
    next ? "import { Button, Form, Field } from '@acme/components';" : "import { OldButton } from '../old/button.tsx';",
    "import { pay } from './pay.ts';",
    "import type { Cart } from '../cart/types.ts';",
    '',
    'export function PaymentForm({ cart }: { cart: Cart }) {',
    next ? '  const submit = async (form: { amount: number }) => {' : '  const submit = async () => {',
    next ? '    await pay({ amount: form.amount });' : '    await pay({ amount: cart.total });',
    '  };',
    '  return (',
    next ? '    <Form onSubmit={submit}>' : '    <form onSubmit={submit}>',
    ...(next ? ['      <Field name="amount" type="hidden" value={cart.total} />', ...METHODS.flatMap(methodFields), '      <Button kind="primary">Pay now</Button>'] : ['      <OldButton>Pay now</OldButton>']),
    next ? '    </Form>' : '    </form>',
    '  );',
    '}',
  );
const paymentTest = (next: boolean): string =>
  text(
    "import { expect, it, vi } from 'vitest';",
    "import { submitForm } from '../forms.ts';",
    '',
    "it('sends the amount', async () => {",
    '  const pay = vi.fn();',
    "  await submitForm('payment', { total: 4200 }, { pay });",
    next ? '  expect(pay).toHaveBeenCalledWith({ amount: 4200 });' : '  expect(pay).toHaveBeenCalledWith({ amount: cart.total });',
    '});',
  );
const signIn = (next: boolean): string =>
  text(
    next ? "import { Button, Field, Form } from '@acme/components';" : "import { OldButton } from '../old/button.tsx';",
    "import { startSession } from './start.ts';",
    '',
    'export function SignIn({ next }: { next: string }) {',
    '  return (',
    next ? '    <Form onSubmit={(f) => startSession(f, next)}>' : '    <form onSubmit={(e) => startSession(new FormData(e.currentTarget), next)}>',
    next ? '      <Field name="email" type="email" required />' : '      <input name="email" type="email" required />',
    ...(next ? PROVIDERS.flatMap(providerButton) : []),
    next ? '      <Button kind="primary">Sign in</Button>' : '      <OldButton>Sign in</OldButton>',
    next ? '    </Form>' : '    </form>',
    '  );',
    '}',
  );

const TEXTS = (cart: string): string => text('export const texts = {', `  'cart.empty': '${cart}',`, "  'cart.checkout': 'Check out',", '};');
const GUARD = (next: boolean): string =>
  text("import { userForToken } from './session.ts';", '', '/** Refuses a request without a live session. */', 'export async function requireShopper(token: string) {', '  const session = await userForToken(token);', next ? '  if (session === null || session.expiresAt <= Date.now()) throw new Error("signed out");' : '  if (session === null) throw new Error("signed out");', '  return session.userId;', '}');

export const storefrontBase: Record<string, string> = {
  ...views(false),
  'src/checkout/payment-form.tsx': paymentForm(false),
  'test/checkout/payment-form.test.tsx': paymentTest(false),
  'src/auth/sign-in.tsx': signIn(false),
  'src/auth/guard.ts': GUARD(false),
  'src/text/en.ts': TEXTS('Your cart is emtpy'),
  'docs/getting-started.md': text('# Getting started', '', 'Run `npm start` and open the shop.'),
};

const storefrontQueue: Queued[] = [
  {
    sourceBranch: 'component-library',
    title: 'Move storefront to the new component library',
    description: 'Replaces the old button, form and stack. Checkout and sign-in are rewritten by hand; a script changed the rest.',
    files: { ...views(true), 'src/checkout/payment-form.tsx': paymentForm(true), 'test/checkout/payment-form.test.tsx': paymentTest(true), 'src/auth/sign-in.tsx': signIn(true) },
    author: 'tom',
    quietDays: 1,
    purpose: 'a very large change: 303 files, two of them Critical',
  },
  {
    sourceBranch: 'reject-expired-tokens',
    title: 'Reject expired session tokens',
    description: 'An expired token is accepted today.',
    files: { 'src/auth/guard.ts': GUARD(true), 'test/auth/guard.test.ts': text("import { it } from 'vitest';", '', "it.todo('refuses an expired session');") },
    labels: ['security'],
    author: 'tom',
    checks: 'success',
    purpose: 'labelled security, so Urgent',
  },
  {
    sourceBranch: 'fix-empty-cart-typo',
    title: 'Fix typo in the empty cart message',
    description: 'One line of text.',
    files: { 'src/text/en.ts': TEXTS('Your cart is empty') },
    author: 'priya',
    checks: 'success',
    purpose: 'no rule matched its file, so it has to be opened before a quick approval',
  },
  {
    sourceBranch: 'gift-messages',
    title: 'Draft: Add gift messages',
    description: 'Still working out the length limit.',
    files: { 'src/gifts/message.ts': text('export const MAX_LENGTH = 200;') },
    author: 'priya',
    purpose: 'a draft, so Information only',
  },
];

// ------------------------------------------------------------------------------------------- billing-api

const CHARGE = (next: boolean): string =>
  text(
    "import { gateway } from './gateway.ts';",
    '',
    'export type Charge = { orderId: string; cents: number; attempt: number };',
    '',
    '/** Charges an order. A retry must never charge it twice. */',
    'export async function charge(c: Charge): Promise<string> {',
    next ? '  const key = c.orderId;' : '  const key = `${c.orderId}-${c.attempt}`;',
    '  const result = await gateway.charge({ cents: c.cents, idempotencyKey: key });',
    ...(next ? ["  if (result.status === 'duplicate') return result.originalId;"] : []),
    '  return result.id;',
    '}',
  );
const CHARGE_TEST = (next: boolean): string =>
  text("import { expect, it } from 'vitest';", "import { charge } from '../../src/payments/charge.ts';", '', "it('charges an order', async () => {", "  expect(await charge({ orderId: 'o1', cents: 500, attempt: 1 })).toBe('ch_1');", '});', ...(next ? ['', "it('does not charge a retry again', async () => {", "  await charge({ orderId: 'o2', cents: 500, attempt: 1 });", "  expect(await charge({ orderId: 'o2', cents: 500, attempt: 2 })).toBe('ch_2');", '});'] : []));
const REFUND = (round: string): string => text('/** What a partial refund pays back, in cents. */', 'export function refundCents(cents: number, share: number): number {', `  return Math.${round}(cents * share);`, '}');

export const billingBase: Record<string, string> = {
  'src/payments/charge.ts': CHARGE(false),
  'test/payments/charge.test.ts': CHARGE_TEST(false),
  'src/refunds/amount.ts': REFUND('floor'),
};

const billingQueue: Queued[] = [
  {
    sourceBranch: 'fix-double-charge',
    target: 'release/3.8',
    title: 'Fix double charge on retried payments',
    description: 'The idempotency key changed with every attempt, so a retry charged again.',
    files: { 'src/payments/charge.ts': CHARGE(true), 'test/payments/charge.test.ts': CHARGE_TEST(true) },
    author: 'priya',
    checks: 'success',
    purpose: 'targets a release branch, so Urgent',
  },
  {
    sourceBranch: 'round-refunds',
    title: 'Round refunds like charges',
    description: 'Refunds rounded down while charges round to the nearest cent.',
    files: { 'src/refunds/amount.ts': REFUND('round') },
    author: 'priya',
    quietDays: 3,
    checks: 'success',
    purpose: 'waiting three working days for a review, so Urgent',
  },
  {
    sourceBranch: 'test-empty-statements',
    title: 'Add a test for empty statements',
    description: 'Test only.',
    files: { 'test/statements/empty.test.ts': text("import { expect, it } from 'vitest';", "import { statement } from '../../src/statements.ts';", '', "it('is empty without orders', () => {", '  expect(statement([]).lines).toEqual([]);', '});') },
    author: 'tom',
    checks: 'success',
    purpose: 'tests only: a quick approval',
  },
];

// ------------------------------------------------------------------------------------------- the two extra repositories

const CLIENT = (version: 4 | 5): string =>
  version === 4
    ? text("import { connect } from 'queue-client';", '', 'export const queue = connect({ url: process.env.QUEUE_URL, retries: 3 });')
    : text("import { createClient } from 'queue-client';", '', 'export const queue = createClient({', '  url: process.env.QUEUE_URL,', '  retry: { attempts: 3, backoff: "exponential" },', '});');
const STATE = (name: string): string => text('terraform {', '  backend "s3" {', '    bucket = "acme-state"', `    key    = "${name}.tfstate"`, '  }', '}');

const checkoutWorker: DemoProject = {
  path: 'checkout-worker',
  description: 'Demo worker for the PR Review Workbench screenshots.',
  baseFiles: { 'README.md': text('# Checkout worker', '', 'Finishes orders in the background.'), 'src/queue/client.ts': CLIENT(4), Dockerfile: text('FROM node:24', 'COPY . .', 'CMD ["node", "src/main.ts"]') },
  issues: [],
  mergeRequests: numbered(0, [
    { sourceBranch: 'queue-client-v5', title: 'Upgrade queue client to v5', description: 'v4 is out of support.', files: { 'src/queue/client.ts': CLIENT(5), Dockerfile: text('FROM node:26', 'COPY . .', 'CMD ["node", "src/main.ts"]') }, author: 'tom', quietDays: 6, purpose: 'two others are built on it and it has gone quiet, so Urgent' },
    { sourceBranch: 'batch-order-events', target: 'queue-client-v5', title: 'Send order events in batches', description: 'Needs the v5 client.', files: { 'src/queue/batch.ts': text("import { queue } from './client.ts';", '', 'export const sendAll = (events: object[]) => queue.sendBatch(events);') }, author: 'tom', reviewer: 'nobody', purpose: 'built on the queue client upgrade' },
    { sourceBranch: 'dead-letter-alerts', target: 'queue-client-v5', title: 'Alert on failed messages', description: 'Needs the v5 client.', files: { 'src/queue/failed.ts': text("import { queue } from './client.ts';", '', "queue.on('failed', (m) => console.error('failed message', m.id));") }, author: 'priya', reviewer: 'author', purpose: 'also built on the queue client upgrade' },
  ]),
};

const platformInfra: DemoProject = {
  path: 'platform-infra',
  description: 'Demo infrastructure for the PR Review Workbench screenshots.',
  baseFiles: { 'README.md': text('# Platform', '', 'Where everything runs.'), 'state/main.tf': STATE('all'), 'package-lock.json': text('{', '  "name": "platform",', '  "version": "2.0.0",', '  "lockfileVersion": 3', '}') },
  issues: [],
  mergeRequests: numbered(0, [
    { sourceBranch: 'split-state', title: 'Split staging and production state', description: 'One mistake in staging can break production today.', files: { 'state/main.tf': STATE('production'), 'state/staging.tf': STATE('staging') }, author: 'priya', quietDays: 4, checks: 'success', purpose: 'infrastructure, waiting four working days for a review, so Urgent' },
    { sourceBranch: 'refresh-lockfile', title: 'Bump the platform lockfile', description: 'Lockfile only.', files: { 'package-lock.json': text('{', '  "name": "platform",', '  "version": "2.0.1",', '  "lockfileVersion": 3', '}') }, author: 'tom', checks: 'success', purpose: 'lockfile only: a quick approval' },
  ]),
};

export const storefrontMore = (after: number): DemoMergeRequest[] => numbered(after, storefrontQueue);
export const billingMore = (after: number): DemoMergeRequest[] => numbered(after, billingQueue);
export const moreProjects: readonly DemoProject[] = [checkoutWorker, platformInfra];

