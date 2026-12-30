// FR-038: a refused request sends the reviewer to sign-in, and back to the page they were on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listSignIns } from '../../src/ui/api.ts';

test('a second refused request keeps the page to return to', async (t) => {
  const location = { hash: '#/sessions/s1' };
  const had = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: location, configurable: true });
  t.after(() => {
    if (had === undefined) delete (globalThis as { location?: unknown }).location;
    else Object.defineProperty(globalThis, 'location', had);
  });
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { code: 'signin_required', message: 'Sign in again.', platform: 'github' } }, { status: 409 }));

  await Promise.allSettled([listSignIns(), listSignIns()]);
  assert.equal(location.hash, `#/signin?return=${encodeURIComponent('#/sessions/s1')}`);
});
