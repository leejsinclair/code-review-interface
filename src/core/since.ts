// What a pull request changed since an earlier commit of it, found by comparing the two diffs file by file
// (specs/011-expanded-view). Pure. Only the pull request's own changes count: a merge from the target branch adds none.

import type { ChangedFile } from '../contracts/http.ts';
import { changedLines } from './risk/patch.ts';

type Input = { path: string; status: string; patch: string | null; additions: number; deletions: number };
export type FileSince = NonNullable<ChangedFile['since']>;

/** By path, the files whose change is not what it was. A file no longer changed at all is under `gone`. */
export function changedSince(before: readonly Input[], after: readonly Input[]): { files: Map<string, FileSince>; gone: string[] } {
  const old = new Map(before.map((f) => [f.path, f]));
  const files = new Map<string, FileSince>();
  for (const f of after) {
    const was = old.get(f.path);
    const lines = changedLines(f.patch);
    if (was === undefined) {
      files.set(f.path, { lines: lines.map(({ side, line }) => ({ side, line })), dropped: 0, isNew: true });
      continue;
    }
    if (f.patch === null || was.patch === null) {
      // The lines were not kept, so only the counts can say that something moved.
      if (f.status !== was.status || f.additions !== was.additions || f.deletions !== was.deletions) files.set(f.path, { lines: [], dropped: 0 });
      continue;
    }
    const left = new Map<string, number>();
    const key = (l: { side: string; text: string }): string => `${l.side}:${l.text}`;
    for (const l of changedLines(was.patch)) left.set(key(l), (left.get(key(l)) ?? 0) + 1);
    const fresh = lines.filter((l) => {
      const n = left.get(key(l)) ?? 0;
      if (n > 0) left.set(key(l), n - 1);
      return n === 0;
    });
    const dropped = [...left.values()].reduce((n, x) => n + x, 0);
    if (fresh.length > 0 || dropped > 0 || f.status !== was.status) files.set(f.path, { lines: fresh.map(({ side, line }) => ({ side, line })), dropped });
  }
  const now = new Set(after.map((f) => f.path));
  return { files, gone: before.filter((f) => !now.has(f.path)).map((f) => f.path) };
}
