// The files of an open row on Home in reading order, by level (specs/011-expanded-view). Files that carry the same
// edit are one line, and a very large pull request gets a search box.

import { useState } from 'preact/hooks';
import type { ChangedFile, RiskReport } from '../../contracts/http.ts';
import { EXPANDED_LABELS } from '../labels.ts';
import { base, linesOf, matchingTests, pauseBefore, plural, sinceLines, whyOf, type ReadingGroup, type ReadingId, type ScopeId } from '../state/reading.ts';

const FIND_FROM = 25;
const FOUND_MAX = 30;
const SET_SHOWN = 12;
const LAST: Record<ScopeId, readonly ReadingId[]> = { new: ['new'], must: ['must'], flagged: ['must', 'should', 'unknown'], all: ['must', 'should', 'unknown', 'could', 'skim'] };
const num = (n: number): string => n.toLocaleString('en');

type Item = { file: ChangedFile; level: ReadingId };

export function ReviewNav(props: {
  groups: readonly ReadingGroup[];
  scope: ScopeId;
  scoped: readonly ChangedFile[];
  files: readonly ChangedFile[];
  report: RiskReport | null;
  viewed: ReadonlySet<string>;
  picked: string | null;
  onPick: (path: string) => void;
  onViewed: (paths: readonly string[], on: boolean) => void;
}) {
  const { groups, scope, viewed, picked } = props;
  const [opened, setOpened] = useState<Partial<Record<ReadingId, boolean>>>({});
  const [sets, setSets] = useState<ReadonlySet<string>>(new Set());
  const [find, setFind] = useState('');
  const all = groups.flatMap((g) => g.files);
  const place = new Map(all.map((f, i) => [f.path, i + 1]));
  const risk = new Map(props.report?.files.map((f) => [f.path, f]));
  const repeated = new Map<string, number>();
  for (const f of all) repeated.set(base(f.path), (repeated.get(base(f.path)) ?? 0) + 1);
  /** Two files called index.ts are told apart by their folder. */
  const name = (path: string): string => (repeated.get(base(path)) === 1 ? base(path) : path.split('/').slice(-2).join('/'));
  const stop = scope === 'new' ? undefined : pauseBefore(props.scoped);
  const stat = (f: ChangedFile): string => {
    if (scope !== 'new' || f.since === undefined) return `+${num(f.linesAdded)} −${num(f.linesRemoved)}`;
    const added = f.since.lines.filter((l) => l.side === 'head').length;
    return `+${num(added)} −${num(sinceLines(f) - added)}`;
  };
  const current = (f: ChangedFile) => (f.path === picked ? ('true' as const) : undefined);

  const item = ({ file: f, level }: Item) => {
    const test = level === 'must' ? matchingTests(f.path, props.files)[0] : undefined;
    const r = risk.get(f.path);
    return (
      <li key={f.path}>
        {f.path === stop && <p class="reading-pause" data-testid="reading-pause">{EXPANDED_LABELS.pause}</p>}
        <button type="button" class="reading-file" data-testid={`reading-file-${f.path}`} title={f.path} aria-current={current(f)} onClick={() => props.onPick(f.path)}>
          <span class="reading-mark">{viewed.has(f.path) ? <span role="img" aria-label="Viewed">✓</span> : place.get(f.path)}</span>
          <span class="reading-name">{name(f.path)}</span>
          <span class="reading-stat">{stat(f)}</span>
          <span class="reading-why">{f.repeats?.differs === true && r?.override?.applies !== true ? 'Differs from the files with the same edit' : whyOf(r)}</span>
          {level === 'must' && <span class="reading-test" data-missing={test === undefined ? 'true' : undefined}>{test === undefined ? EXPANDED_LABELS.noTest : `Test: ${name(test.path)}`}</span>}
        </button>
      </li>
    );
  };
  const setOf = (key: string, label: string, files: readonly ChangedFile[]) => {
    const isOpen = sets.has(key);
    const left = files.filter((f) => !viewed.has(f.path)).length;
    const paths = files.map((f) => f.path);
    return (
      <li key={key}>
        <button
          type="button"
          class="reading-set"
          data-testid="reading-set"
          aria-expanded={isOpen}
          onClick={() => {
            setSets((s) => new Set(isOpen ? [...s].filter((k) => k !== key) : [...s, key]));
            if (!isOpen) props.onPick(paths[0]!);
          }}
        >
          <strong>{label}</strong>
          <span class="muted">{`${plural(files.length, 'file')}, ${plural(linesOf(files), 'line')}${left === 0 ? ', all viewed' : ''}`}</span>
        </button>
        {isOpen && (
          <div class="reading-set-files">
            <button type="button" class="text-button" data-testid="reading-set-viewed" onClick={() => props.onViewed(paths, left > 0)}>
              {left > 0 ? `Mark all ${files.length} as viewed` : 'Mark all as not viewed'}
            </button>
            <ul class="list">
              {files.slice(0, SET_SHOWN).map((f) => (
                <li key={f.path}>
                  <button type="button" class="reading-same" title={f.path} aria-current={current(f)} onClick={() => props.onPick(f.path)}>
                    <span class="reading-name">{name(f.path)}</span>
                    <span class="reading-stat">{stat(f)}</span>
                    <span class="reading-mark">{viewed.has(f.path) && <span role="img" aria-label="Viewed">✓</span>}</span>
                  </button>
                </li>
              ))}
            </ul>
            {files.length > SET_SHOWN && <p class="muted">{`${files.length - SET_SHOWN} more. Use the search box to find one.`}</p>}
          </div>
        )}
      </li>
    );
  };

  const needle = find.trim().toLowerCase();
  const levelOf = new Map(groups.flatMap((g) => g.files.map((f) => [f.path, g.id] as const)));
  const parts: { id: ReadingId; files: readonly ChangedFile[]; lines: number }[] = [
    ...(scope === 'new' ? [{ id: 'new' as const, files: props.scoped, lines: props.scoped.reduce((n, f) => n + sinceLines(f), 0) }] : []),
    ...groups.map((g) => ({ id: g.id, files: scope === 'new' ? g.files.filter((f) => f.since === undefined) : g.files })).filter((g) => g.files.length > 0).map((g) => ({ ...g, lines: linesOf(g.files) })),
  ];
  const hits = needle === '' ? [] : all.filter((f) => f.path.toLowerCase().includes(needle));
  return (
    <nav aria-label="Files in reading order" data-testid="reading-order">
      {all.length > FIND_FROM && (
        <div class="reading-find">
          <input type="search" data-testid="reading-find" aria-label={EXPANDED_LABELS.find(all.length)} placeholder={EXPANDED_LABELS.find(all.length)} value={find} onInput={(e) => setFind((e.currentTarget as HTMLInputElement).value)} />
        </div>
      )}
      {needle !== '' ? (
        <section data-testid="reading-found">
          <p class="reading-group">
            <strong>{EXPANDED_LABELS.found}</strong>
            <span class="muted">{plural(hits.length, 'file')}</span>
            <span class="muted">{hits.length > FOUND_MAX ? `First ${FOUND_MAX}` : ''}</span>
          </p>
          <ul class="list">{hits.slice(0, FOUND_MAX).map((file) => item({ file, level: levelOf.get(file.path) ?? 'unknown' }))}</ul>
        </section>
      ) : (
        parts.map((g) => {
          const isOpen = opened[g.id] ?? (LAST[scope].includes(g.id) || g.files.some((f) => f.path === picked));
          const inSet = (f: ChangedFile): boolean => f.repeats !== undefined && f.repeats.differs !== true;
          const same = new Map<number, ChangedFile[]>();
          for (const f of g.files) if (inSet(f)) same.set(f.repeats!.set, [...(same.get(f.repeats!.set) ?? []), f]);
          const single = (f: ChangedFile): boolean => !inSet(f) || same.get(f.repeats!.set)!.length === 1;
          return (
            <section key={g.id} data-testid={`reading-${g.id}`}>
              <button type="button" class="reading-group" aria-expanded={isOpen} onClick={() => setOpened((o) => ({ ...o, [g.id]: !isOpen }))}>
                <strong>{EXPANDED_LABELS.level[g.id]}</strong>
                <span class="muted">{`${plural(g.files.length, 'file')}, ${plural(g.lines, 'line')}`}</span>
                <span class="muted">{isOpen ? 'Hide' : 'Show'}</span>
              </button>
              {isOpen && (
                <ul class="list">
                  {g.files.filter(single).map((file) => item({ file, level: g.id === 'new' ? (levelOf.get(file.path) ?? 'unknown') : g.id }))}
                  {[...same].filter(([, files]) => files.length > 1).map(([set, files]) => setOf(`${g.id}:${set}`, files.every((f) => f.status === 'renamed' && linesOf([f]) === 0) ? `Renamed only, ${files.length} files` : `Same edit in ${files.length} files`, files))}
                </ul>
              )}
            </section>
          );
        })
      )}
    </nav>
  );
}
