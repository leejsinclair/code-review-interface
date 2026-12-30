// Shared by every adapter's `reviewSignals` (specs/010-quick-approvals): a part that fails is null, so one refused
// endpoint is a stated gap and not a failed list; and many checks become one state, the worst first.
import type { ReviewSignals } from '../contracts/source-control.ts';

export async function readSignals(parts: { [K in keyof ReviewSignals]: () => Promise<ReviewSignals[K]> }): Promise<ReviewSignals> {
  const orNull = <T>(read: () => Promise<T>): Promise<T | null> => read().catch(() => null);
  const [checks, threads, changesRequested] = await Promise.all([orNull(parts.checks), orNull(parts.threads), orNull(parts.changesRequested)]);
  return { checks, threads, changesRequested };
}

/** `ignored` is a check that neither passed nor failed (skipped, neutral); on its own it proves nothing. */
export function worstCheck(states: readonly ('passed' | 'failed' | 'running' | 'ignored')[]): NonNullable<ReviewSignals['checks']> {
  for (const s of ['failed', 'running', 'passed'] as const) if (states.includes(s)) return s;
  return 'none';
}
