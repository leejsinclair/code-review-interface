// Where a file stands in the reading order, shared with the browser. Pure, and free of Node modules.

import type { ChangedFile, RiskClass } from '../../contracts/http.ts';

/** A file that differs from its set is read with the Elevated ones: its place in the reading order, not its class. */
export const readAs = (riskClass: RiskClass, repeat: ChangedFile['repeats']): RiskClass =>
  repeat?.differs === true && (riskClass === 'normal' || riskClass === 'low') ? 'elevated' : riskClass;
