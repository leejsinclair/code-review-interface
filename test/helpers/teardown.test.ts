import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onTeardown } from './teardown.ts';

/** A stand-in for the test context that runs its hooks as node:test does: in order. */
function context() {
  const hooks: Array<() => unknown> = [];
  return {
    after: (fn: () => unknown) => void hooks.push(fn),
    async end() {
      for (const hook of hooks) await hook();
    },
  };
}

test('cleanups run last-registered first, each awaited before the next', async () => {
  const t = context();
  const ran: string[] = [];
  onTeardown(t, () => ran.push('folder'));
  onTeardown(t, async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    ran.push('server');
  });
  await t.end();
  assert.deepEqual(ran, ['server', 'folder']);
});

test('a failing cleanup does not skip the others, and is still reported', async () => {
  const t = context();
  const ran: string[] = [];
  onTeardown(t, () => ran.push('folder'));
  onTeardown(t, () => {
    throw new Error('server would not close');
  });
  await assert.rejects(t.end(), /server would not close/);
  assert.deepEqual(ran, ['folder']);
});
