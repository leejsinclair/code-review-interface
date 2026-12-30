// Sign-in screen (`#/signin`, FR-040): one form per configured platform, for reading. Write access is asked for
// where a review action first needs it (components/action-notice.tsx).

import { useEffect, useState } from 'preact/hooks';
import type { SignIn } from '../../contracts/http.ts';
import type { AdapterDescriptor } from '../../contracts/shared.ts';
import { getPlatforms, listSignIns } from '../api.ts';
import { SignInForm } from '../components/signin-form.tsx';
import { SIGNIN_LABELS } from '../labels.ts';
import { parseRoute, safeReturn } from '../state/routes.ts';

/** Where to go after a successful sign-in: the page that sent the reviewer here, or Home. */
function returnTarget(): string {
  const route = parseRoute(location.hash);
  return safeReturn(route.name === 'signin' ? route.return : undefined);
}

export function SignInScreen() {
  const [descriptors, setDescriptors] = useState<AdapterDescriptor[]>([]);
  const [signins, setSignins] = useState<SignIn[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getPlatforms(), listSignIns()])
      .then(([platforms, list]) => {
        const configured = new Set(list.map((s) => s.platform));
        setDescriptors(platforms.descriptors.filter((d) => configured.has(d.id)));
        setSignins(list);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load the sign-ins.'));
  }, []);

  const done = (updated: SignIn): void => {
    setSignins((list) => list.map((s) => (s.platform === updated.platform ? updated : s)));
    if (updated.state === 'signed-in') location.hash = returnTarget();
  };

  return (
    <section class="stack" data-testid="signin">
      <h1 class="page-header">Sign in</h1>
      <p>{SIGNIN_LABELS.why}</p>
      {error !== null && <p class="error">{error}</p>}
      {descriptors.map((d) => (
        <SignInForm key={d.id} descriptor={d} current={signins.find((s) => s.platform === d.id)} onDone={done} />
      ))}
      <a class="button" href={returnTarget()}>
        Continue
      </a>
    </section>
  );
}
