// One platform's sign-in form, built from the fields its adapter describes, so no platform is named here. The
// secret input is a password field whose value is cleared after every attempt and never shown back. The Sign-in
// screen uses it to read. A refused review action uses it with `write`, in place, so typed text and the reviewer's
// place are kept: write access is asked for only when a write is first used (constitution X.11).

import { useState } from 'preact/hooks';
import type { SignIn } from '../../contracts/http.ts';
import type { AdapterDescriptor } from '../../contracts/shared.ts';
import { ApiError, signIn } from '../api.ts';
import { SIGNIN_LABELS } from '../labels.ts';

export function SignInForm(props: { descriptor: AdapterDescriptor; current?: SignIn | undefined; write?: boolean; onDone: (s: SignIn) => void }) {
  const { descriptor, current, write } = props;
  const [account, setAccount] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const fields = descriptor.signInFields.some((f) => f.name === 'account') ? { account: account.trim(), secret } : { secret };
    try {
      props.onDone(await signIn(descriptor.id, write === true ? { ...fields, scope: 'write' } : fields));
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'The sign-in was not accepted.');
    } finally {
      setSecret('');
      setBusy(false);
    }
  };

  return (
    <form class={write === true ? 'stack' : 'panel stack'} data-testid={write === true ? 'write-access-form' : `signin-form-${descriptor.id}`} onSubmit={submit}>
      {write === true ? (
        <p>{SIGNIN_LABELS.writeNeeds(descriptor.displayName, descriptor.writeAccess)}</p>
      ) : (
        <>
          <h2>{descriptor.displayName}</h2>
          <p>{SIGNIN_LABELS.readNeeds(descriptor.displayName)}</p>
          <p class="muted" data-state={current?.state ?? 'signed-out'}>
            {SIGNIN_LABELS.state[current?.state ?? 'signed-out']}
            {current?.account !== undefined ? ` (${current.account})` : ''}
          </p>
        </>
      )}
      {descriptor.signInFields.map((f) => (
        <label key={f.name}>
          {f.label}
          {f.secret ? (
            <input type="password" autocomplete="off" value={secret} onInput={(e) => setSecret((e.currentTarget as HTMLInputElement).value)} required />
          ) : (
            <input type="text" value={account} onInput={(e) => setAccount((e.currentTarget as HTMLInputElement).value)} required />
          )}
        </label>
      ))}
      {error !== null && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <button class="button" type="submit" disabled={busy}>
        {write === true ? SIGNIN_LABELS.allowWrite : SIGNIN_LABELS.signIn}
      </button>
    </form>
  );
}
