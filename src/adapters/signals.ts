// Shared by every adapter's `reviewSignals` (specs/010-quick-approvals): a part that fails is null, so one refused
// endpoint is a stated gap and not a failed list; and many checks become one state, the worst first.
import type { ReviewSignals } from '../contracts/source-control.ts';

export async function readSignals(
  parts: { [K in 'checks' | 'threads' | 'changesRequested']: () => Promise<ReviewSignals[K]> } & { reviewing?: () => Promise<string[]>; repliedToMe?: () => Promise<boolean>; waitingSince?: () => Promise<string | undefined> },
): Promise<ReviewSignals> {
  const orNull = <T>(read: () => Promise<T>): Promise<T | null> => read().catch(() => null);
  const [checks, threads, changesRequested, reviewing, replied, since] = await Promise.all([
    orNull(parts.checks), orNull(parts.threads), orNull(parts.changesRequested), orNull(parts.reviewing ?? (async () => [])), orNull(parts.repliedToMe ?? (async () => false)), orNull(parts.waitingSince ?? (async () => undefined)),
  ]);
  return { checks, threads, changesRequested, ...(reviewing === null || reviewing.length === 0 ? {} : { reviewing }), ...(replied === true ? { repliedToMe: true } : {}), ...(since == null ? {} : { waitingSince: since }) };
}

/** Something that happened on a pull request. `starts`: it hands the pull request over, whoever did it. */
export type HandOver = { at: unknown; by: string; starts?: boolean };
/** The latest time the author (or a request for review) handed it over; undefined when `me` has answered since. */
export function waitingFrom(events: readonly HandOver[], author: string, me: string): string | undefined {
  const same = (a: string, b: string): boolean => a !== '' && a.toLowerCase() === b.toLowerCase();
  const timed = events.map((e) => ({ ...e, time: Date.parse(String(e.at)) })).filter((e) => !Number.isNaN(e.time));
  const start = Math.max(...timed.filter((e) => e.starts === true || same(e.by, author)).map((e) => e.time));
  if (!Number.isFinite(start) || (!same(me, author) && timed.some((e) => same(e.by, me) && e.starts !== true && e.time > start))) return undefined;
  return new Date(start).toISOString();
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
