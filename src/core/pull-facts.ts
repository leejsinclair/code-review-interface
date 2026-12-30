// Facts about every open pull request that the platform's list does not carry (specs/010-quick-approvals): the path
// rules run over its diff, then its checks, open threads, change requests and who has started. Reads only.
// Nothing here rejects: a failure is a stated gap (V.4).
//
// The classification is kept per head commit and ruleset; the signals change without a commit, so they expire.

import type { PullFacts, RiskReport, SessionSummary, ToRead } from '../contracts/http.ts';
import { AdapterError } from '../contracts/shared.ts';
import type { PullRequestInfo, RepoRef, ReviewSignals, SourceControlProvider } from '../contracts/source-control.ts';
import { parseUnifiedDiff } from '../repo/unified-diff.ts';
import { excludedReason, type Limits } from './limits.ts';
import { sameCommit } from './commits.ts';
import { findRepeats } from './repeats.ts';
import { changedSince } from './since.ts';
import { readAs } from './risk/read-as.ts';
import { DEFAULT_RULE_ID } from './risk/builtin-rules.ts';
import { classifyFiles, type ClassifyFile } from './risk/classify.ts';
import { maxClass, type RiskClass } from './risk/classes.ts';
import type { Ruleset } from './risk/ruleset.ts';

const AT_ONCE = 6;
const SIGNALS_TTL_MS = 5 * 60_000;

type Classified = Omit<PullFacts, 'number' | 'signals'>;

/** The change as the reviewer last had it, to count what is new. */
export type Seen = { headCommit: string; files: () => Parameters<typeof changedSince>[0] };

export interface PullFactsReader {
  /** One pull request; `fresh` reads its signals again. */
  read(sc: SourceControlProvider, repo: RepoRef, pr: PullRequestInfo, limits: Limits, options?: { fresh?: boolean; seen?: Seen }): Promise<PullFacts>;
  /** Several, a few at a time. Entries for pull requests no longer listed are dropped. */
  readAll(sc: SourceControlProvider, repo: RepoRef, prs: readonly PullRequestInfo[], limits: Limits, seenOf?: (number: number) => Seen | undefined): Promise<PullFacts[]>;
}

const why = (error: unknown): string =>
  error instanceof AdapterError ? (error.code === 'truncated' ? 'the list of files is too long' : `the platform did not serve them (${error.code})`) : 'they could not be read';

/** The Critical and Elevated files, counted. */
function count(files: Iterable<{ riskClass: RiskClass; lines: number }>): ToRead {
  const out: ToRead = { must: { files: 0, lines: 0 }, should: { files: 0, lines: 0 } };
  for (const f of files) {
    const group = f.riskClass === 'critical' ? out.must : f.riskClass === 'elevated' ? out.should : null;
    if (group === null) continue;
    group.files += 1;
    group.lines += f.lines;
  }
  return out;
}

/** The same for an open review, from its classes in force: rules, AI and overrides. */
export function summariseReport(report: RiskReport | null, files: readonly { path: string; status: string; patch: string | null; additions: number; deletions: number }[]): Pick<SessionSummary, 'highestRisk' | 'toRead'> {
  if (report === null) return {};
  const lines = new Map(files.map((f) => [f.path, f.additions + f.deletions]));
  const repeats = findRepeats(files);
  const highestRisk = (['critical', 'elevated', 'normal', 'low'] as const).find((c) => report.counts[c] > 0);
  return { toRead: count(report.files.map((f) => ({ riskClass: readAs(f.effectiveClass, repeats.get(f.path)), lines: lines.get(f.path) ?? 0 }))), ...(highestRisk === undefined ? {} : { highestRisk }) };
}

function summarise(files: readonly ClassifyFile[], ruleset: Ruleset): Pick<PullFacts, 'files' | 'linesAdded' | 'linesRemoved' | 'rules' | 'unmatched'> & { risk: RiskClass; toRead: ToRead } {
  const rules = new Map<string, number>();
  let risk: RiskClass = 'low';
  let unmatched = 0;
  const lines = new Map(files.map((f) => [f.path, f.additions + f.deletions]));
  const repeats = findRepeats(files);
  const classed: { riskClass: RiskClass; lines: number }[] = [];
  for (const c of classifyFiles(files, ruleset)) {
    risk = maxClass(risk, c.ruleClass);
    classed.push({ riskClass: readAs(c.ruleClass, repeats.get(c.path)), lines: lines.get(c.path) ?? 0 });
    const applied = new Set(c.reasons.filter((r) => r.applied).map((r) => r.ruleId));
    if (applied.has(DEFAULT_RULE_ID)) unmatched += 1;
    for (const id of applied) if (id !== DEFAULT_RULE_ID) rules.set(id, (rules.get(id) ?? 0) + 1);
  }
  return {
    risk,
    toRead: count(classed),
    unmatched,
    files: files.length,
    linesAdded: files.reduce((n, f) => n + f.additions, 0),
    linesRemoved: files.reduce((n, f) => n + f.deletions, 0),
    rules: [...rules].map(([id, count]) => ({ id, files: count })).sort((a, b) => b.files - a.files || a.id.localeCompare(b.id)),
  };
}

export function createPullFacts(deps: { ruleset: () => Ruleset; now?: () => number }): PullFactsReader {
  const now = deps.now ?? Date.now;
  const classes = new Map<string, { version: string; value: Promise<Classified> }>();
  const signals = new Map<string, { version: string; at: number; value: Promise<ReviewSignals> }>();
  const keyOf = (repo: RepoRef, number: number): string => JSON.stringify([repo.platform, repo.id.toLowerCase(), number]);

  const classify = async (sc: SourceControlProvider, repo: RepoRef, pr: PullRequestInfo, limits: Limits, ruleset: Ruleset, seen: Seen | undefined): Promise<Classified> => {
    const base = { headCommit: pr.headCommit, ...(ruleset.notice.length === 0 ? {} : { rulesIncomplete: true as const }) };
    try {
      const files = parseUnifiedDiff(await sc.getUnifiedDiff(repo, pr.number)).map((f): ClassifyFile => {
        const sized = { ...f, sizeBytes: null };
        return { ...sized, patch: f.binary ? null : f.patch, excludedReason: excludedReason(sized, limits) };
      });
      if (files.length > 0) {
        const fresh = seen === undefined ? undefined : [...changedSince(seen.files(), files).files.values()];
        return { ...base, ...summarise(files, ruleset), ...(fresh === undefined ? {} : { since: { files: fresh.length, lines: fresh.reduce((n, f) => n + f.lines.length + f.dropped, 0) } }) };
      }
    } catch {
      // Some platforms refuse a very long diff; the file list below still names the paths.
    }
    try {
      const listed = (await sc.listChangedFiles(repo, pr.number)).map((f): ClassifyFile => ({
        path: f.path, oldPath: f.previousPath ?? null, status: f.status, additions: f.linesAdded, deletions: f.linesRemoved,
        binary: f.binary, sizeBytes: null, patch: null, excludedReason: null,
      }));
      const { risk, toRead: _toRead, ...rest } = summarise(listed, ruleset);
      // Without the lines the paths can only show that a rule applies, never that none does.
      const known = risk === 'critical' || risk === 'elevated';
      return { ...base, ...rest, ...(known ? { risk } : {}), unclassified: listed.length === 0 ? 'the platform listed no files' : 'only their names could be read, not the changed lines' };
    } catch (error) {
      return { ...base, files: 0, linesAdded: 0, linesRemoved: 0, rules: [], unmatched: 0, unclassified: why(error) };
    }
  };

  const read: PullFactsReader['read'] = async (sc, repo, pr, limits, options = {}) => {
    const key = keyOf(repo, pr.number);
    const ruleset = deps.ruleset();
    const seen = options.seen !== undefined && !sameCommit(options.seen.headCommit, pr.headCommit) ? options.seen : undefined;
    const version = JSON.stringify([pr.headCommit, seen?.headCommit ?? '', pr.targetBranch, ruleset.version, ruleset.notice.length]);
    let entry = classes.get(key);
    if (entry?.version !== version) {
      entry = { version, value: classify(sc, repo, pr, limits, ruleset, seen) };
      classes.set(key, entry);
    }
    const classified = await entry.value;
    // A gap is read again next time.
    if (classified.unclassified !== undefined && classes.get(key) === entry) classes.delete(key);

    const out: PullFacts = { number: pr.number, ...classified };
    if (classified.unclassified !== undefined || pr.draft === true) return out;
    let known = signals.get(key);
    if (options.fresh === true || known === undefined || known.version !== version || now() - known.at >= SIGNALS_TTL_MS) {
      known = { version, at: now(), value: sc.reviewSignals(repo, pr.number, pr.headCommit).catch(() => ({ checks: null, threads: null, changesRequested: null })) };
      signals.set(key, known);
    }
    out.signals = await known.value;
    return out;
  };

  return {
    read,
    async readAll(sc, repo, prs, limits, seenOf) {
      const listed = new Set(prs.map((p) => keyOf(repo, p.number)));
      const prefix = keyOf(repo, 0).replace(/0\]$/, '');
      for (const map of [classes, signals]) for (const key of map.keys()) if (key.startsWith(prefix) && !listed.has(key)) map.delete(key);
      const out = new Array<PullFacts>(prs.length);
      let next = 0;
      const worker = async (): Promise<void> => {
        for (let i = next++; i < prs.length; i = next++) {
          const seen = seenOf?.(prs[i]!.number);
          out[i] = await read(sc, repo, prs[i]!, limits, seen === undefined ? {} : { seen });
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, prs.length) }, worker));
      return out;
    },
  };
}
