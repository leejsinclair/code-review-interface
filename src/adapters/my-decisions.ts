// The reviewer's own decisions over several pull requests (spec 007, FR-013, FR-014, VO-030; spec 009). Each
// adapter supplies the per-pull-request check; this runs them four at a time, keeps the successes, logs each
// failure, and reports `unavailable` only when every check failed.
import { AdapterError, type PlatformId } from '../contracts/shared.ts';
import type { ListedDecision } from '../contracts/source-control.ts';
import { mapLimited } from './concurrent.ts';

const LIMIT = 4;

export async function decisionsAcross(
  platform: PlatformId,
  numbers: readonly number[],
  one: (number: number) => Promise<ListedDecision | null>,
): Promise<Map<number, ListedDecision>> {
  let failures = 0;
  const outcomes = await mapLimited(numbers, LIMIT, async (number) => {
    try {
      return { number, decision: await one(number) };
    } catch (err) {
      const code = err instanceof AdapterError ? err.code : 'unknown';
      console.warn(`my-decisions: ${platform} pull request ${number} check failed (${code})`);
      failures += 1;
      return { number, decision: null };
    }
  });
  if (numbers.length > 0 && failures === numbers.length) throw new AdapterError('unavailable', platform);
  return new Map(outcomes.flatMap((o) => (o.decision === null ? [] : [[o.number, o.decision] as const])));
}
