// What to read in an open pull request, in what order, and what is still unread (specs/011-expanded-view). Pure:
// it counts what the reviewer marked viewed and never says a pull request is fine.

import { matchGlob } from '../../core/risk/glob.ts';
import { TEST_FILE_RULE } from '../../core/risk/builtin-rules.ts';
import type { ChangedFile, RiskReport } from '../../contracts/http.ts';
import { arrangeFiles } from './file-order.ts';

/** `must` is Critical, `should` is Elevated, `rest` is Normal and Low, `unknown` has no class yet. */
export type ReadingId = 'must' | 'should' | 'unknown' | 'rest';
export type ReadingGroup = { id: ReadingId; files: ChangedFile[]; viewed: number; lines: number };

const idOf = { critical: 'must', elevated: 'should', normal: 'rest', low: 'rest' } as const;

/** The non-empty groups in reading order. An unclassified file is never put with the rest. */
export function readingGroups(files: readonly ChangedFile[], report: RiskReport | null, viewed: ReadonlySet<string>): ReadingGroup[] {
  const classes = new Map(report?.files.map((f) => [f.path, f.effectiveClass]));
  const ordered = arrangeFiles(files, (f) => classes.get(f.path), { order: 'risk', classes: [], text: '' });
  const groupOf = (f: ChangedFile): ReadingId => {
    const c = classes.get(f.path);
    return c === undefined ? 'unknown' : idOf[c];
  };
  return (['must', 'should', 'unknown', 'rest'] as const).flatMap((id) => {
    const own = ordered.filter((f) => groupOf(f) === id);
    return own.length === 0 ? [] : [{ id, files: own, viewed: own.filter((f) => viewed.has(f.path)).length, lines: own.reduce((n, f) => n + f.linesAdded + f.linesRemoved, 0) }];
  });
}

/** The next unread file: later in the order first, then from the top; nothing below Elevated while a flagged file is unread. */
export function nextUnread(groups: readonly ReadingGroup[], viewed: ReadonlySet<string>, current: string | null): ChangedFile | undefined {
  const pick = (files: readonly ChangedFile[]): ChangedFile | undefined => {
    const at = files.findIndex((f) => f.path === current);
    return [...files.slice(at + 1), ...files.slice(0, at + 1)].find((f) => f.path !== current && !viewed.has(f.path));
  };
  return pick(groups.filter((g) => g.id !== 'rest').flatMap((g) => g.files)) ?? pick(groups.flatMap((g) => g.files));
}

const base = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const folders = (path: string): string[] => path.toLowerCase().split('/').slice(0, -1);
export const isTestFile = (path: string): boolean => TEST_FILE_RULE.paths.some((p) => matchGlob(p, path));
/** The name a file and its test share: no folder, extension, or test marker. */
const stem = (path: string): string =>
  base(path)
    .replace(/\.[^.]+$/, '')
    .replace(/^test_|[._-](test|spec)$|(?<=[a-z0-9])Tests?$/, '')
    .toLowerCase();
/** Names many folders have, which say nothing on their own. */
const COMMON = new Set(['index', 'main', 'mod', 'lib', 'init', '__init__', 'types', 'utils', 'util', 'helpers', 'page', 'route', 'routes']);

/** Changed test files with this file's name, the nearest folder first. A common name must share its folder's name too. */
export function matchingTests(path: string, files: readonly ChangedFile[]): ChangedFile[] {
  if (isTestFile(path)) return [];
  const name = stem(path);
  const own = folders(path);
  const shared = (f: ChangedFile): number => folders(f.path).filter((d) => own.includes(d)).length;
  const parent = own.at(-1);
  return files
    .filter((f) => isTestFile(f.path) && stem(f.path) === name && (!COMMON.has(name) || (parent !== undefined && folders(f.path).includes(parent))))
    .sort((a, b) => shared(b) - shared(a) || a.path.localeCompare(b.path));
}

const assessing = (report: RiskReport): boolean => report.ai.state === 'pending' || report.ai.state === 'running';

/** Every Critical and Elevated file is viewed (or every file, when none is), and no class is still to come. */
export function allFlaggedViewed(groups: readonly ReadingGroup[], report: RiskReport | null): boolean {
  if (report === null || groups.length === 0 || groups.some((g) => g.id === 'unknown')) return false;
  const flagged = groups.filter((g) => g.id !== 'rest');
  const left = (gs: readonly ReadingGroup[]): boolean => gs.some((g) => g.viewed < g.files.length);
  return flagged.length === 0 ? !left(groups) : !left(flagged) && (!assessing(report) || !left(groups));
}

/** Where unfinished text on a diff line is kept (view-state.ts `unfinished`): a line means nothing without its commit. */
export type LineDraft = { side: 'head' | 'base'; line: number; commit: string; path: string };
export const lineDraftKey = (d: LineDraft): string => `line:${d.side}:${d.line}:${d.commit}:${d.path}`;
export function readLineDraft(key: string): LineDraft | null {
  const m = /^line:(head|base):(\d+):([^:]*):(.+)$/s.exec(key);
  return m === null ? null : { side: m[1] as LineDraft['side'], line: Number(m[2]), commit: m[3]!, path: m[4]! };
}
export const replyDraftKey = (threadId: string): string => `reply:${threadId}`;
export const editDraftKey = (commentId: string): string => `edit:${commentId}`;

/** The file of each unfinished comment: line comments, and replies to and edits of the comments that still exist. */
export function unfinishedPaths(keys: readonly string[], comments: readonly { id: string; threadId: string; anchor?: { path: string } | null | undefined }[]): { path: string }[] {
  return keys.flatMap((key) => {
    const line = readLineDraft(key);
    if (line !== null) return [{ path: line.path }];
    const about = comments.find((c) => (key === replyDraftKey(c.threadId) || key === editDraftKey(c.id)) && c.anchor != null);
    return about?.anchor == null ? [] : [{ path: about.anchor.path }];
  });
}

export type Gaps = { texts: string[]; first?: string };
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const names = (files: readonly { path: string }[]): string => `${files.slice(0, 3).map((f) => base(f.path)).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`;

/** What an approval now would pass over, and the file to go to first; null when there is nothing to say. */
export function approvalGaps(groups: readonly ReadingGroup[], report: RiskReport | null, viewed: ReadonlySet<string>, drafts: readonly { path: string }[]): Gaps | null {
  const texts: string[] = [];
  const unread = (id: ReadingId): ChangedFile[] => groups.find((g) => g.id === id)?.files.filter((f) => !viewed.has(f.path)) ?? [];
  const must = unread('must');
  const unknown = unread('unknown');
  const should = groups.find((g) => g.id === 'should');
  const noneRead = groups.every((g) => (g.id !== 'must' && g.id !== 'should') || g.viewed === 0);
  let first: string | undefined = must[0]?.path;
  if (must.length > 0) texts.push(`${plural(must.length, 'Critical file')} not viewed: ${names(must)}.`);
  if (must.length === 0 && should !== undefined && noneRead) {
    texts.push(`You have viewed none of its ${plural(should.files.length, 'Elevated file')}.`);
    first ??= should.files[0]?.path;
  }
  if (report === null || unknown.length > 0) {
    texts.push(report === null ? 'Its files are not classified, so nothing here says which ones matter.' : `${plural(unknown.length, 'file')} not classified yet: ${names(unknown)}.`);
    first ??= unknown[0]?.path;
  } else if (assessing(report) && groups.some((g) => g.viewed < g.files.length)) {
    texts.push('The AI is still assessing the files, so more of them may turn out to be Critical or Elevated.');
  }
  if (drafts.length > 0) {
    texts.push(`${plural(drafts.length, 'unfinished comment')} will not be posted, on ${names([...new Map(drafts.map((d) => [d.path, d])).values()])}.`);
    first ??= drafts[0]?.path;
  }
  return texts.length === 0 ? null : { texts, ...(first === undefined ? {} : { first }) };
}
