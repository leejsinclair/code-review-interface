// The result of a refused review action (feature 005, FR-016, FR-019). A refusal shows the platform's own reason
// in a `role="alert"` region so a screen reader announces it, and the caller keeps the typed text. A head that
// moved shows the out-of-date notice instead: nothing was posted. Every string is text.

import { useEffect, useState } from 'preact/hooks';
import type { AdapterDescriptor, PlatformId } from '../../contracts/shared.ts';
import { ApiError, getPlatforms } from '../api.ts';
import { REVIEW_LABELS, SIGNIN_LABELS } from '../labels.ts';
import { SignInForm } from './signin-form.tsx';

export type ActionFailure = { kind: 'out-of-date' } | { kind: 'write-access'; message: string; platform: PlatformId } | { kind: 'error'; message: string; platformMessage?: string };

export function failureOf(error: unknown): ActionFailure {
  if (error instanceof ApiError) {
    if (error.code === 'conflict' && error.platformMessage === undefined && /new commits|out of date/i.test(error.message)) return { kind: 'out-of-date' };
    if (error.code === 'write_access_required' && error.platform !== undefined) return { kind: 'write-access', message: error.message, platform: error.platform };
    return { kind: 'error', message: error.message, ...(error.platformMessage === undefined ? {} : { platformMessage: error.platformMessage }) };
  }
  return { kind: 'error', message: error instanceof Error ? error.message : 'The action could not be completed.' };
}

/** The refusal, then the token form in place: nothing typed is lost, and the reviewer repeats the action themselves. */
function WriteAccessNotice(props: { message: string; platform: PlatformId; testId: string }) {
  const [descriptor, setDescriptor] = useState<AdapterDescriptor | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    getPlatforms().then(
      (p) => setDescriptor(p.descriptors.find((d) => d.id === props.platform) ?? null),
      () => undefined,
    );
  }, [props.platform]);
  if (done) {
    return (
      <p class="action-notice" role="status" data-testid="write-access-done">
        {SIGNIN_LABELS.writeDone}
      </p>
    );
  }
  return (
    <div class="action-notice">
      <p role="alert" data-testid={props.testId}>
        {props.message}
      </p>
      {descriptor !== null && <SignInForm descriptor={descriptor} write onDone={() => setDone(true)} />}
    </div>
  );
}

export function ActionNotice(props: { failure: ActionFailure | null; testId?: string }) {
  const { failure } = props;
  if (failure === null) return null;
  if (failure.kind === 'out-of-date') {
    return (
      <p class="action-notice" role="alert" data-testid="review-out-of-date">
        {REVIEW_LABELS.outOfDate}
      </p>
    );
  }
  if (failure.kind === 'write-access') return <WriteAccessNotice message={failure.message} platform={failure.platform} testId={props.testId ?? 'comment-error'} />;
  return (
    <p class="action-notice error" role="alert" data-testid={props.testId ?? 'comment-error'}>
      {failure.message}
      {failure.platformMessage !== undefined && failure.platformMessage !== failure.message ? ` The platform said: ${failure.platformMessage}` : ''}
    </p>
  );
}
