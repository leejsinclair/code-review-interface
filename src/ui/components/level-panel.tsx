// Moving one file to another reading level, in place (specs/011-expanded-view). It records the same override as the
// full review's dialog: a reason is required, and lowering a file calculated Critical names who will be recorded
// (FR-020), read from the platform and never typed here.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { OverrideRecord, RiskFile, RiskReviewer } from '../../contracts/http.ts';
import { getReviewer, postOverride } from '../api.ts';
import { EXPANDED_LABELS } from '../labels.ts';
import { LEVEL_CLASS, type LevelId } from '../state/reading.ts';
import { REASON_MAX } from './override-dialog.tsx';

const TO = ['must', 'should', 'could', 'skim'] as const;

export function LevelPanel(props: { sessionId: string; snapshotId: string; file: RiskFile; level: LevelId; onSaved: (record: OverrideRecord, to: LevelId) => void | Promise<void>; onClose: () => void }) {
  const { sessionId, snapshotId, file, level } = props;
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewer, setReviewer] = useState<RiskReviewer | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const names = file.assessedClass === 'critical';
  useLayoutEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (!names) return undefined;
    let live = true;
    getReviewer(sessionId).then(
      (r) => live && setReviewer(r),
      (e: unknown) => live && setReviewer({ ok: false, reason: e instanceof Error ? e.message : 'The platform account could not be read.', fix: 'Try again' }),
    );
    return () => {
      live = false;
    };
  }, [names, sessionId]);

  const move = async (to: (typeof TO)[number]): Promise<void> => {
    if (reason.trim() === '') {
      setError('Say why first: the reason is recorded with the change.');
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await props.onSaved(await postOverride(sessionId, { snapshotId, path: file.path, class: LEVEL_CLASS[to], reason }), to);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
      setBusy(false);
    }
  };
  return (
    <div class="level-panel" role="group" aria-label={EXPANDED_LABELS.changeLevel} data-testid="level-panel" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), props.onClose())}>
      <label>
        <strong>{EXPANDED_LABELS.levelWhy}</strong> <span class="muted">{EXPANDED_LABELS.levelKept}</span>
        <input ref={input} type="text" data-testid="level-reason" required maxLength={REASON_MAX} value={reason} onInput={(e) => setReason((e.currentTarget as HTMLInputElement).value)} />
      </label>
      {error !== null && <p class="error" role="alert" data-testid="level-error">{error}</p>}
      <div class="row">
        {TO.filter((to) => to !== level).map((to) => (
          <button key={to} type="button" class="button" data-testid={`level-${to}`} disabled={busy || (names && to !== 'must' && reviewer?.ok !== true)} onClick={() => void move(to)}>
            {`Move to ${EXPANDED_LABELS.level[to]}`}
          </button>
        ))}
        <button type="button" class="text-button" data-testid="level-cancel" onClick={props.onClose}>Cancel</button>
      </div>
      <p class="muted" data-testid="level-note">
        {EXPANDED_LABELS.levelNote}
        {names && (reviewer === null ? ' Reading your platform account…' : reviewer.ok ? ` Recorded as ${reviewer.displayName} (${reviewer.handle}).` : ` ${reviewer.reason} ${reviewer.fix}. Lowering this file names you, so it cannot be done now.`)}
      </p>
    </div>
  );
}
