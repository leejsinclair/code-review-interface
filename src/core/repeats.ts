// The same small edit made in many files, found by comparing changed lines exactly (specs/011-expanded-view). Pure.
// A file that carries the repeated edit and something more is the one a reader would skim past, so it is named.

import type { ChangedFile } from '../contracts/http.ts';
import { changedLines } from './risk/patch.ts';

type Input = { path: string; status: string; patch: string | null };
/** `set` is the same for every file with the edit. `differs`: it has that edit and other changes too. */
export type Repeat = NonNullable<ChangedFile['repeats']>;

/** Fewer files than this are simply listed. */
export const SET_MIN = 5;
/** More changed lines than this beside the repeated ones make it a change of its own, which the rules judge. */
const EXTRA_MAX = 10;

/** A removed relative import differs only by the folder it is in. An added line has to match exactly. */
const signature = (f: Input): string[] =>
  changedLines(f.patch).map((l) => (l.side === 'head' ? `+${l.text}` : `-${l.text.replace(/(['"])(?:\.\.?\/)+/g, '$1./')}`));

export function findRepeats(files: readonly Input[]): Map<string, Repeat> {
  const lines = new Map(files.map((f) => [f.path, signature(f)]));
  const sets = new Map<string, { id: number; paths: string[]; edit: string[] }>();
  for (const f of files) {
    const edit = lines.get(f.path)!;
    if (edit.length === 0 && f.status !== 'renamed') continue;
    const key = edit.length === 0 ? 'renamed' : edit.join('\n');
    const set = sets.get(key) ?? { id: sets.size, paths: [], edit };
    set.paths.push(f.path);
    sets.set(key, set);
  }
  const big = [...sets.values()].filter((s) => s.paths.length >= SET_MIN).sort((a, b) => b.paths.length - a.paths.length);
  const out = new Map<string, Repeat>();
  for (const s of big) for (const path of s.paths) out.set(path, { set: s.id, files: s.paths.length });
  for (const f of files) {
    if (out.has(f.path)) continue;
    const own = lines.get(f.path)!;
    const set = big.find((s) => s.edit.length > 0 && own.length - s.edit.length <= EXTRA_MAX && holds(own, s.edit));
    if (set !== undefined) out.set(f.path, { set: set.id, files: set.paths.length, differs: true });
  }
  return out;
}

/** Whether every line of `edit` is in `own`, as often as it is in `edit`. */
function holds(own: readonly string[], edit: readonly string[]): boolean {
  const left = new Map<string, number>();
  for (const l of own) left.set(l, (left.get(l) ?? 0) + 1);
  return edit.every((l) => {
    const n = left.get(l) ?? 0;
    left.set(l, n - 1);
    return n > 0;
  });
}
