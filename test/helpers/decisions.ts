import type { ListedDecision } from '../../src/contracts/source-control.ts';

/** The pull requests a `myDecisions` answer reports as approved. */
export const approvedIn = (decisions: ReadonlyMap<number, ListedDecision>): number[] => [...decisions].filter(([, d]) => d.kind === 'approved').map(([n]) => n);
