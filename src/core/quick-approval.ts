// Whether a pull request is a candidate for the quick approvals lane (specs/010-quick-approvals). Pure, and shared:
// Home places the row with it, and the server asks it again on the click. A gap is a reason to stay out (V.1).

import type { PullFacts, RiskClass } from '../contracts/http.ts';

/** A platform may cut a very long diff short without saying so. */
export const QUICK_MAX_FILES = 100;

export type QuickVerdict = {
  eligible: boolean;
  /** What keeps it out, each a full sentence. */
  blocks: string[];
  /** Some file matched no rule: it must be opened before it is approved. */
  mustOpen: boolean;
};

/** `risk` is the class in force: a session's when it is at this commit, else the list's. */
export function quickVerdict(facts: PullFacts, risk: RiskClass | undefined): QuickVerdict {
  const blocks: string[] = [];
  if (facts.unclassified !== undefined) blocks.push(`Its files could not be classified: ${facts.unclassified}.`);
  if (risk === 'critical' || risk === 'elevated') blocks.push(`It changes a file classed ${risk === 'critical' ? 'Critical' : 'Elevated'}.`);
  if (blocks.length > 0) return { eligible: false, blocks, mustOpen: false };
  if (facts.files > QUICK_MAX_FILES) blocks.push(`It changes ${facts.files} files.`);

  if (facts.rulesIncomplete === true) blocks.push('Your rule file has an entry that could not be used, so a rule may be missing.');

  const s = facts.signals;
  if (s === undefined) blocks.push('Its checks were not read.');
  else {
    if (s.checks === null) blocks.push('Its checks could not be read.');
    else if (s.checks === 'failed') blocks.push('A check failed.');
    else if (s.checks === 'running') blocks.push('Its checks have not finished.');
    else if (s.checks === 'none') blocks.push('It has no checks.');
    if (s.threads === null) blocks.push('Its open threads could not be read.');
    else if (s.threads === 'open') blocks.push('It has an open thread.');
    else if (s.threads === 'unclear') blocks.push('It has review comments, and the platform does not say whether they are resolved.');
    if (s.changesRequested === null) blocks.push('Whether someone requested changes could not be read.');
    else if (s.changesRequested) blocks.push('A reviewer requested changes.');
  }
  return { eligible: blocks.length === 0, blocks, mustOpen: facts.unmatched > 0 };
}
