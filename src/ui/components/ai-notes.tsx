// AI claims laid out for an open row on Home (specs/011-expanded-view): each with its Evidence or Inference label
// and its references, and one ready question about the file. All of it is text.

import { useContext, useState } from 'preact/hooks';
import type { Claim, Question, Ref } from '../../contracts/http.ts';
import { askQuestion } from '../api.ts';
import { CLAIM_LABELS, EXPANDED_LABELS } from '../labels.ts';
import { base } from '../state/reading.ts';
import { ReviewContext } from '../state/review-context.ts';
import type { QuestionsState } from '../state/use-questions.ts';
import { Badge } from './badge.tsx';
import { AnswerWarning, refHref } from './claims.tsx';
import { useSummary } from './summaries.tsx';

const refText = (ref: Ref): string => (ref.kind === 'code' ? `${base(ref.path)}:${ref.startLine}` : ref.kind === 'issue' ? ref.key : 'PR description');

export function Notes(props: { sessionId: string; snapshotId: string; claims: readonly Claim[] }) {
  return (
    <ul class="notes">
      {props.claims.map((c, i) => (
        <li key={i} data-testid="claim" data-label={c.label}>
          <span class="muted">{CLAIM_LABELS[c.label]}</span>
          <span>
            {c.text}
            {c.refs.map((ref, n) => (
              <span key={n}>
                {' '}
                <a data-testid="claim-ref" href={refHref(props.sessionId, props.snapshotId, ref)}>{refText(ref)}</a>
                {!ref.resolved && <>{' '}<Badge kind="unresolved" reason={ref.unresolvedReason ?? 'not checked'} /></>}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What the pull request does, from its summary. */
export function PullNotes(props: { sessionId: string; snapshotId: string }) {
  const summary = useSummary();
  if (summary === null || summary.prSummary.length === 0) return <p class="muted" data-testid="pull-notes">{EXPANDED_LABELS.noSummary}</p>;
  return (
    <div data-testid="pull-notes">
      <Notes sessionId={props.sessionId} snapshotId={summary.snapshotId} claims={summary.prSummary} />
      {summary.snapshotId !== props.snapshotId && <p class="muted">{EXPANDED_LABELS.olderNotes(summary.headCommit)}</p>}
    </div>
  );
}

const isOpen = (q: Question): boolean => q.state === 'queued' || q.state === 'in_progress';

export function FileNotes(props: { sessionId: string; snapshotId: string; path: string; questions: QuestionsState; canAsk: boolean }) {
  const { sessionId, snapshotId, path, questions } = props;
  const ctx = useContext(ReviewContext);
  const summary = useSummary();
  const claims = summary?.files.find((f) => f.path === path)?.claims ?? [];
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = questions.questions?.filter((q) => q.text === EXPANDED_LABELS.whatBreaks && q.scope.type === 'file' && q.scope.path === path && q.isLatestSnapshot).at(-1);
  const toggle = (): void => {
    setShown(!shown);
    if (shown || (asked !== undefined && asked.state !== 'failed')) return;
    setError(null);
    askQuestion(sessionId, { scope: { type: 'file', path }, category: 'whatif', text: EXPANDED_LABELS.whatBreaks }).then(questions.reload, (e: unknown) => {
      setError(e instanceof Error ? e.message : 'The question could not be asked.');
      ctx.announce('The question could not be asked.');
    });
  };
  return (
    <section class="file-notes-inline" aria-labelledby="file-notes-heading" data-testid="file-notes">
      <h5 id="file-notes-heading">{EXPANDED_LABELS.notes}</h5>
      {claims.length === 0 || summary === null ? <p class="muted">{EXPANDED_LABELS.noNotes}</p> : <Notes sessionId={sessionId} snapshotId={summary.snapshotId} claims={claims} />}
      {claims.length > 0 && summary !== null && summary.snapshotId !== snapshotId && <p class="muted">{EXPANDED_LABELS.olderNotes(summary.headCommit)}</p>}
      {(props.canAsk || asked !== undefined) && (
        <button type="button" class="text-button" data-testid="what-breaks" aria-expanded={shown} onClick={toggle}>
          {EXPANDED_LABELS.whatBreaks}
        </button>
      )}
      {shown && (
        <div data-testid="what-breaks-answer">
          {error !== null && <p class="error" role="alert">{error}</p>}
          {error === null && (asked === undefined || isOpen(asked)) && <p class="muted" role="status">{EXPANDED_LABELS.asking}</p>}
          {asked !== undefined && !isOpen(asked) && (
            <>
              {asked.state === 'failed' && <p class="error">{`Failed: ${asked.answer?.failureReason ?? 'the provider failed'}`}</p>}
              <AnswerWarning warning={asked.answer?.warning} />
              <Notes sessionId={sessionId} snapshotId={asked.snapshotId} claims={asked.answer?.claims ?? []} />
              {asked.answer?.unsupportedAssumptions.map((text) => <p key={text} class="muted">{`Not supported by the code: ${text}`}</p>)}
              {asked.state !== 'failed' && (asked.answer?.claims ?? []).length === 0 && <p class="muted">The answer had no findings.</p>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
