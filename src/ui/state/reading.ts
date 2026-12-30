// What to read in an open pull request, in what order, and what is still unread (specs/011-expanded-view). Pure:
// it counts what the reviewer marked viewed and never says a pull request is fine.

import { matchGlob } from '../../core/risk/glob.ts';
import { TEST_FILE_RULE } from '../../core/risk/builtin-rules.ts';
import type { ChangedFile, DiffLine, FileDiff, RiskClass, RiskFile, RiskReport } from '../../contracts/http.ts';
import { readAs } from '../../core/risk/read-as.ts';

/** `must` is Critical, `should` is Elevated, `could` is Normal, `skim` is mechanical or lowered to Low, `unknown` has no class yet. */
type DiffHunkView = FileDiff['hunks'][number];
export type LevelId = 'must' | 'should' | 'unknown' | 'could' | 'skim';
export type ReadingId = 'new' | LevelId;
export type ReadingGroup = { id: LevelId; files: ChangedFile[]; viewed: number; lines: number };
/** What Previous, Next and Mark viewed go through. `new` is what changed since the reviewer last looked. */
export type ScopeId = 'new' | 'must' | 'flagged' | 'all';

/** Lines past which one sitting is too long, and files past which a pull request is worth splitting. */
export const SITTING_LINES = 400;
export const MANY_FILES = 300;

const LEVELS: readonly LevelId[] = ['must', 'should', 'unknown', 'could', 'skim'];
const idOf = (f: ChangedFile, risk: RiskFile | undefined): LevelId => {
  if (risk === undefined) return 'unknown';
  if (risk.override?.applies === true) return ({ critical: 'must', elevated: 'should', normal: 'could', low: 'skim' } as const)[risk.effectiveClass];
  const c = readAs(risk.effectiveClass, f.repeats);
  if (c === 'critical') return 'must';
  if (c === 'elevated') return 'should';
  return risk.mechanicalKind === undefined ? 'could' : 'skim';
};
/** The level of one file, as the groups place it. */
export const levelOf = (groups: readonly ReadingGroup[], path: string): LevelId => groups.find((g) => g.files.some((f) => f.path === path))?.id ?? 'unknown';

/** Why a file has its class, in one line: the strongest rule with its id, and whether the AI raised it. */
export function whyOf(risk: RiskFile | undefined): string {
  if (risk === undefined) return 'Not classified yet';
  const applied = [...risk.reasons].filter((r) => r.applied);
  const rule = applied.find((r) => r.origin === 'rule');
  const ai = risk.effectiveOrigin === 'ai' ? applied.find((r) => r.origin === 'ai') : undefined;
  const label = (text: string): string => text.split(': ')[0]!.replace(/\.$/, '');
  if (rule !== undefined) return `${rule.ruleId ?? ''} ${label(rule.text)}${ai === undefined ? '' : ', raised by AI'}`.trim();
  return ai === undefined ? 'No rule matched' : `${ai.text.replace(/\.$/, '')}, raised by AI`;
}

/** The hunks cut down to the lines `keep` names, with two lines around each. */
export function trimHunks(hunks: readonly DiffHunkView[], keep: (line: DiffLine) => boolean): DiffHunkView[] {
  return hunks.flatMap((h) => {
    const wanted = h.lines.map(keep);
    const near = h.lines.map((_, i) => wanted.slice(Math.max(0, i - 2), i + 3).some(Boolean));
    const out: DiffHunkView[] = [];
    h.lines.forEach((line, i) => {
      if (near[i] !== true) return;
      if (near[i - 1] !== true) out.push({ ...h, lines: [] });
      out.at(-1)!.lines.push(line);
    });
    return out;
  });
}

/** The class a level stands for, to move a file there. */
export const LEVEL_CLASS: Readonly<Record<Exclude<LevelId, 'unknown'>, RiskClass>> = { must: 'critical', should: 'elevated', could: 'normal', skim: 'low' };

export const linesOf = (files: readonly ChangedFile[]): number => files.reduce((n, f) => n + f.linesAdded + f.linesRemoved, 0);

/** The non-empty levels in reading order: files with marked lines first, then the biggest. An unclassified file is never put with the lower ones. */
export function readingGroups(files: readonly ChangedFile[], report: RiskReport | null, viewed: ReadonlySet<string>): ReadingGroup[] {
  const risk = new Map(report?.files.map((f) => [f.path, f]));
  const marked = (f: ChangedFile): number => (risk.get(f.path)?.reasons?.some((r) => r.applied && r.class !== 'low' && r.lines.length > 0) === true ? 1 : 0);
  const ordered = [...files].sort((a, b) => marked(b) - marked(a) || linesOf([b]) - linesOf([a]) || (a.path < b.path ? -1 : 1));
  return LEVELS.flatMap((id) => {
    const own = ordered.filter((f) => idOf(f, risk.get(f.path)) === id);
    return own.length === 0 ? [] : [{ id, files: own, viewed: own.filter((f) => viewed.has(f.path)).length, lines: linesOf(own) }];
  });
}

const isFlagged = (id: LevelId): boolean => id !== 'could' && id !== 'skim';
export function inScope(groups: readonly ReadingGroup[], scope: ScopeId): ChangedFile[] {
  const files = groups.filter((g) => scope === 'all' || scope === 'new' || (scope === 'must' ? g.id === 'must' : isFlagged(g.id))).flatMap((g) => g.files);
  return scope === 'new' ? files.filter((f) => f.since !== undefined) : files;
}
export const startScope = (groups: readonly ReadingGroup[]): ScopeId => (inScope(groups, 'new').length > 0 ? 'new' : inScope(groups, 'flagged').length > 0 ? 'flagged' : 'all');
export const sinceLines = (f: ChangedFile): number => (f.since?.lines.length ?? 0) + (f.since?.dropped ?? 0);

/** The next unread file of the scope: later in the order first, then from the top. */
export function nextUnread(files: readonly ChangedFile[], viewed: ReadonlySet<string>, current: string | null): ChangedFile | undefined {
  const at = files.findIndex((f) => f.path === current);
  return [...files.slice(at + 1), ...files.slice(0, at + 1)].find((f) => f.path !== current && !viewed.has(f.path));
}

/** The first file that takes the reading past one sitting; undefined when it all fits. */
export function pauseBefore(files: readonly ChangedFile[]): string | undefined {
  let sum = 0;
  for (const [i, f] of files.entries()) {
    sum += linesOf([f]);
    if (i > 0 && sum > SITTING_LINES) return f.path;
  }
  return undefined;
}

export const base = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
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
  const flagged = groups.filter((g) => isFlagged(g.id));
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

/** Where unfinished text of the panels under the files is kept. */
export type WriteMode = 'changes' | 'comment' | 'split' | 'hand';
export const writeKey = (mode: WriteMode): string => `write:${mode}`;

/** Each unfinished comment, with its file: line comments, replies to and edits of comments that still exist, and text about the whole pull request. */
export function unfinishedComments(keys: readonly string[], comments: readonly { id: string; threadId: string; anchor?: { path: string } | null | undefined }[]): { path?: string }[] {
  return keys.flatMap((key) => {
    if (key.startsWith('write:')) return [{}];
    const line = readLineDraft(key);
    if (line !== null) return [{ path: line.path }];
    const about = comments.find((c) => (key === replyDraftKey(c.threadId) || key === editDraftKey(c.id)) && c.anchor != null);
    return about?.anchor == null ? [] : [{ path: about.anchor.path }];
  });
}

export type Gaps = { title: string; texts: string[]; first?: string };
export const plural = (n: number, one: string): string => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`;
const short = (path: string): string => path.split('/').slice(-2).join('/');
const names = (files: readonly { path: string }[]): string => `${files.slice(0, 6).map((f) => short(f.path)).join(', ')}${files.length > 6 ? ` and ${files.length - 6} more` : ''}`;
export const onFiles = (drafts: readonly { path?: string }[]): string => {
  const paths = [...new Set(drafts.flatMap((d) => (d.path === undefined ? [] : [base(d.path)])))];
  return paths.length === 0 ? '' : `, on ${paths.join(', ')}`;
};

/** What an approval now would pass over, and the file to go to first; null when there is nothing to say. */
export function approvalGaps(number: number, groups: readonly ReadingGroup[], report: RiskReport | null, viewed: ReadonlySet<string>, drafts: readonly { path?: string }[]): Gaps | null {
  const texts: string[] = [];
  const unread = (id: LevelId): ChangedFile[] => groups.find((g) => g.id === id)?.files.filter((f) => !viewed.has(f.path)) ?? [];
  const must = unread('must');
  const should = unread('should');
  const unknown = unread('unknown');
  const noneRead = groups.every((g) => !isFlagged(g.id) || g.viewed === 0);
  const left = must.length > 0 ? must : noneRead ? should : [];
  let title = left.length === 0 ? '' : `Approve #${number} with ${left.length} ${must.length > 0 ? 'must' : 'should'} ${left.length === 1 ? 'file' : 'files'} not viewed?`;
  let first: string | undefined = left[0]?.path;
  if (left.length > 0) texts.push(`Not viewed: ${names(left)}.`);
  if (report === null || unknown.length > 0) {
    title ||= `Approve #${number} before its files are classified?`;
    texts.push(report === null ? 'Its files are not classified, so nothing here says which ones matter.' : `${plural(unknown.length, 'file')} not classified yet: ${names(unknown)}.`);
    first ??= unknown[0]?.path;
  } else if (assessing(report) && groups.some((g) => g.viewed < g.files.length)) {
    title ||= `Approve #${number} before its files are classified?`;
    texts.push('The AI is still assessing the files, so more of them may turn out to be Critical or Elevated.');
  } else if (!groups.some((g) => isFlagged(g.id))) {
    const unmatched = new Set(report.files.filter((f) => f.reasons?.some((r) => r.origin === 'default') === true && !viewed.has(f.path)).map((f) => f.path));
    const un = groups.flatMap((g) => g.files).filter((f) => unmatched.has(f.path));
    if (un.length > 0) {
      title ||= `Approve #${number} before viewing it?`;
      texts.push(`No rule matched ${names(un)}, so nothing has checked what the change does.`);
      first ??= un[0]?.path;
    }
  }
  if (drafts.length > 0) {
    title ||= `Approve #${number} with an unfinished comment?`;
    texts.push(`${plural(drafts.length, 'unfinished comment')} will not be sent${onFiles(drafts)}.`);
    first ??= drafts.find((d) => d.path !== undefined)?.path;
  }
  return texts.length === 0 ? null : { title, texts, ...(first === undefined ? {} : { first }) };
}
