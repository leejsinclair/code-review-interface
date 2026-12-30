// One line of a diff, shared by the Files view and Home's expanded view: line numbers that can be picked, the
// change mark, the risk mark and the code as text, followed by the comment threads that end on the line.

import type { ComponentChild } from 'preact';
import { Flag } from 'lucide-preact';
import type { DiffLine, Side } from '../../contracts/http.ts';
import type { RiskMark } from '../state/risk-links.ts';
import { isSelected, lineNumber, type Cursor, type Selection } from '../state/selection.ts';
import type { CommentThreadView } from '../state/use-review-comments.ts';

function DiffRow(props: { line: DiffLine; marks: ReadonlyMap<string, RiskMark>; selection: Selection | null; cursor: Cursor | null; onPick: (side: Side, n: number) => void }) {
  const { line, marks, selection, cursor, onPick } = props;
  const headN = lineNumber(line, 'head');
  const baseN = lineNumber(line, 'base');
  const side: Side | null = baseN !== undefined ? 'base' : headN !== undefined ? 'head' : null;
  const n = side === 'base' ? baseN : headN;
  const selected = (headN !== undefined && isSelected(selection, 'head', headN)) || (baseN !== undefined && isSelected(selection, 'base', baseN));
  const riskMark = (headN === undefined ? undefined : marks.get(`head:${headN}`)) ?? (baseN === undefined ? undefined : marks.get(`base:${baseN}`));
  const mark = line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' ';
  const kind = line.type === 'add' ? 'added' : line.type === 'remove' ? 'removed' : 'unchanged';
  const btn = (s: Side, num: number) => (
    <button
      type="button"
      tabIndex={cursor?.side === s && cursor.line === num ? 0 : -1}
      data-cursor={cursor?.side === s && cursor.line === num ? 'true' : undefined}
      aria-label={`${s === 'head' ? 'New' : 'Old'} line ${num}, ${kind}`}
      onClick={() => onPick(s, num)}
    >
      {num}
    </button>
  );
  return (
    <tr
      class="diff-line"
      data-type={line.type}
      aria-selected={side === null ? undefined : selected ? 'true' : 'false'}
      {...(side === null || n === undefined ? {} : { 'data-testid': `diff-line-${side}-${n}` })}
    >
      <td class="line-no">{baseN !== undefined ? btn('base', baseN) : (line.oldLine ?? '')}</td>
      <td class="line-no">{headN !== undefined ? btn('head', headN) : (line.newLine ?? '')}</td>
      <td class="mark" aria-hidden="true">{mark}</td>
      <td class="risk-mark" data-testid={side === null || n === undefined ? undefined : `risk-mark-${side}-${n}`}>
        {riskMark !== undefined && (
          <span role="img" aria-label={`Risk mark: ${riskMark.label}`} title={riskMark.label}>
            <Flag size={14} aria-hidden="true" focusable="false" />
          </span>
        )}
      </td>
      <td class="text">{line.text}</td>
    </tr>
  );
}

/** A diff row followed by the comment threads that end on it (one row per thread, spanning the table), then `after`, which returns rows of its own. */
export function DiffRowWithThreads(props: Parameters<typeof DiffRow>[0] & { threads: ReadonlyMap<string, CommentThreadView[]>; render: (thread: CommentThreadView) => ComponentChild; after?: (line: DiffLine) => ComponentChild }) {
  const { threads, render, after, ...row } = props;
  const keys = [row.line.newLine === undefined ? null : `head:${row.line.newLine}`, row.line.type === 'remove' && row.line.oldLine !== undefined ? `base:${row.line.oldLine}` : null];
  const here = keys.flatMap((k) => (k === null ? [] : (threads.get(k) ?? [])));
  return (
    <>
      <DiffRow {...row} />
      {here.map((thread) => (
        <tr class="comment-row" key={thread.threadId}>
          <td colSpan={5}>{render(thread)}</td>
        </tr>
      ))}
      {after?.(row.line)}
    </>
  );
}
