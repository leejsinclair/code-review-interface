// Shared by every adapter's `reviewSignals` (specs/010-quick-approvals): a part that fails is null, so one refused
// endpoint is a stated gap and not a failed list; and many checks become one state, the worst first.
import type { ReviewSignals } from '../contracts/source-control.ts';

export async function readSignals(
  parts: { [K in 'checks' | 'threads' | 'changesRequested']: () => Promise<ReviewSignals[K]> } & { reviewing?: () => Promise<string[]>; repliedToMe?: () => Promise<boolean> },
): Promise<ReviewSignals> {
  const orNull = <T>(read: () => Promise<T>): Promise<T | null> => read().catch(() => null);
  const [checks, threads, changesRequested, reviewing, replied] = await Promise.all([
    orNull(parts.checks), orNull(parts.threads), orNull(parts.changesRequested), orNull(parts.reviewing ?? (async () => [])), orNull(parts.repliedToMe ?? (async () => false)),
  ]);
  return { checks, threads, changesRequested, ...(reviewing === null || reviewing.length === 0 ? {} : { reviewing }), ...(replied === true ? { repliedToMe: true } : {}) };
}

/** Whether any thread (each a list of authors, oldest first) has a word of mine and ends with someone else's. */
export const answered = (threads: Iterable<readonly string[]>, me: string): boolean => {
  const mine = me.toLowerCase();
  return mine !== '' && [...threads].some((authors) => authors.some((a) => a.toLowerCase() === mine) && authors.at(-1)?.toLowerCase() !== mine);
};

/** `ignored` is a check that neither passed nor failed (skipped, neutral); on its own it proves nothing. */
export function worstCheck(states: readonly ('passed' | 'failed' | 'running' | 'ignored')[]): NonNullable<ReviewSignals['checks']> {
  for (const s of ['failed', 'running', 'passed'] as const) if (states.includes(s)) return s;
  return 'none';
}
