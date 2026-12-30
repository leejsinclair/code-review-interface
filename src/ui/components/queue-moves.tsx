// The reviewer's own moves on Home (specs/012-queue-actions): when a snooze ends, what a row was put aside for, the
// line that says what just happened with its way back, and the list of keys. Nothing here writes to the platform.

import { useLayoutEffect, useRef } from 'preact/hooks';
import { X } from 'lucide-preact';
import { MOVE_LABELS, SHORTCUTS } from '../labels.ts';
import { snoozeChoices, type TriageRow } from '../state/triage.ts';

export type SnoozeChoice = ReturnType<typeof snoozeChoices>[number];

export function SnoozePanel(props: { number: number; onPick: (choice: SnoozeChoice) => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    first.current?.focus({ preventScroll: true });
    first.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <div class="snooze-panel" role="group" aria-label={`${MOVE_LABELS.snoozeUntil}, #${props.number}`} data-testid="snooze-panel">
      <strong>{MOVE_LABELS.snoozeUntil}</strong>
      {snoozeChoices(Date.now()).map((c, i) => (
        <button key={c.label} ref={i === 0 ? first : undefined} type="button" data-testid={`snooze-${i + 1}`} onClick={() => props.onPick(c)}>
          {c.label} <kbd aria-hidden="true">{i + 1}</kbd>
        </button>
      ))}
    </div>
  );
}

/** Whom the reviewer asked, or who has already started, above the open review. */
export function RowNotices(props: { row: TriageRow; onTakeBack: () => void }) {
  const { handed, asked } = props.row;
  return (
    <>
      {asked.reviewing === true && <p class="row-notice" data-testid="already-reviewing">{MOVE_LABELS.reviewing(asked.names.join(', '))}</p>}
      {handed !== undefined && (
        <p class="row-notice" data-testid="handed-over">
          {handed.for === 'hand' ? MOVE_LABELS.askedHand(handed.who) : MOVE_LABELS.askedSplit(handed.who)}
          <button type="button" class="text-button" data-testid="take-back" onClick={props.onTakeBack}>{MOVE_LABELS.takeBack}</button>
        </p>
      )}
    </>
  );
}

export type ToastState = { text: string; action?: { label: string; run: () => void } };

export function Toast(props: { toast: ToastState | null; onClose: () => void }) {
  const { toast } = props;
  // The region is always there, so a screen reader hears what is put in it.
  return (
    <div class="toast" role="status" data-testid="toast" hidden={toast === null}>
      {toast !== null && (
        <>
          <span>{toast.text}</span>
          {toast.action !== undefined && <button type="button" class="text-button" data-testid="toast-action" onClick={toast.action.run}>{toast.action.label}</button>}
          <button type="button" class="toast-close" aria-label="Close" title="Close" data-testid="toast-close" onClick={props.onClose}>
            <X size={16} aria-hidden="true" focusable="false" />
          </button>
        </>
      )}
    </div>
  );
}

export function ShortcutList() {
  return (
    <ul class="shortcuts" id="shortcuts" aria-label={MOVE_LABELS.shortcuts} data-testid="shortcuts">
      {SHORTCUTS.map(([key, does]) => (
        <li key={key}><kbd>{key}</kbd>{does}</li>
      ))}
    </ul>
  );
}
