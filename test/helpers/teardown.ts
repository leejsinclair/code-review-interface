// Ordered cleanup for tests. `t.after` hooks run in the order they were registered, and one that throws
// skips the rest. A harness creates its folder first and its server last, so plain hooks remove the folder
// while the server still writes to it (ENOTEMPTY), then leave the server running and the test file hanging.
//
// `onTeardown` runs a test's cleanups last-registered first, awaits each one, and runs them all even when
// one fails; the failures are then reported. Use it instead of `t.after` wherever a helper that uses it is used.

export interface AfterHook {
  after(fn: () => unknown): void;
}

const stacks = new WeakMap<AfterHook, Array<() => unknown>>();

export function onTeardown(t: AfterHook, cleanup: () => unknown): void {
  const existing = stacks.get(t);
  if (existing !== undefined) {
    existing.push(cleanup);
    return;
  }
  const stack = [cleanup];
  stacks.set(t, stack);
  t.after(async () => {
    const errors: unknown[] = [];
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      try {
        await next();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'several cleanups failed');
  });
}
