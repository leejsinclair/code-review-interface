// `npm run screenshots` (008 US3; FR-009 to FR-012): captures every README Features view from the real workbench
// against the seeded GitLab demo (`npm run gitlab:demo` first).
//
// The workbench runs through the test harness: temp app data, the fake keyring, and the fake `claude` CLI with fixed
// demo text per view (FR-010). The root token only mints a short-lived token for demo-reviewer, revoked at the end.
// The clones live in <os tmpdir>/prwb-demo/, and their git credential in a temp HOME, so nothing of the user's is
// read or changed. A view that does not reach its ready state keeps its previous image and fails the command (FR-012).

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from 'playwright';
import { workingDaysBetween } from '../../src/ui/state/triage.ts';
import { useBrowser } from '../helpers/browser.ts';
import type { LiveWorkbench, WorkbenchOptions } from '../helpers/fake-ai-cli.ts';
import { createAfterHooks, type AfterHooks } from './after-hooks.ts';
import { COLOR_SCHEME, DEMO_GROUP, FOLLOW_UP, VIEWPORT, demoUsers, projects, views, type DemoView } from './scenarios.ts';
import { demoTarget } from './seed.ts';

const run = promisify(execFile);
const READY_MS = 15_000;
const OUT = new URL('../../docs/screenshots/', import.meta.url).pathname;

/** Waits for `view.ready`, writes `<file>.tmp`, and renames it over `file` only on success (R10). */
export async function captureTo(file: string, view: DemoView, page: Page): Promise<{ ok: true } | { ok: false; reason: string }> {
  const tmp = `${file}.tmp`;
  try {
    const ready = page.locator(view.ready).first();
    await ready.waitFor({ state: 'visible', timeout: READY_MS });
    // Best effort: let other panels finish loading, so a rerun shows the same settled page.
    await page.waitForFunction(() => !/Loading|assessment in progress|Reading the files/.test(document.body.innerText), undefined, { timeout: READY_MS }).catch(() => undefined);
    // Scroll only when the view's subject starts below the fold, so a top-of-page view keeps its header.
    await ready.evaluate((el) => {
      if (el.getBoundingClientRect().top > window.innerHeight - 100) el.scrollIntoView({ block: 'start' });
    });
    if (view.clip === undefined) await page.screenshot({ path: tmp, type: 'png' });
    else await page.locator(view.clip).first().screenshot({ path: tmp, type: 'png' });
    await rename(tmp, file);
    return { ok: true };
  } catch (error) {
    await rm(tmp, { force: true });
    return { ok: false, reason: `${view.ready} not ready: ${((error as Error).message.split('\n')[0] ?? '').trim()}` };
  }
}

/** The run's workbench setup: HOME points at the clones' credential home until `hooks` run (FR-009). */
export function workbenchOptions(hooks: AfterHooks, input: { home: string; live: LiveWorkbench }): WorkbenchOptions {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'HOME');
  const previous = process.env.HOME;
  hooks.after(() => {
    if (had) process.env.HOME = previous;
    else delete process.env.HOME;
  });
  process.env.HOME = input.home;
  return { fake: { scenario: 'structured' }, live: input.live };
}

/** Clones every demo project into `base`, with the reviewer's credential in `home` as their own git would hold it. */
async function cloneDemo(baseUrl: string, token: string, base: string, home: string): Promise<void> {
  const host = new URL(baseUrl);
  await writeFile(join(home, '.gitconfig'), '[credential]\n\thelper = store\n[gc]\n\tauto = 0\n');
  await writeFile(join(home, '.git-credentials'), `${host.protocol}//oauth2:${token}@${host.host}\n`, { mode: 0o600 });
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  for (const p of projects) {
    await run('git', ['clone', '--quiet', `${baseUrl.replace(/\/+$/, '')}/${DEMO_GROUP}/${p.path}.git`, join(base, p.path)], { env }).catch((error: Error) => {
      throw new Error(`cloning ${p.path} failed (run \`npm run gitlab:demo\` first): ${error.message.split(token).join('[redacted]')}`);
    });
  }
}

const HOUR = 3_600_000;

/**
 * GitLab dates a merge request's last activity itself, so every one here is as fresh as the seed. This answers with the
 * time `quietDays` working days before `now` instead, for the demo's own merge requests only.
 */
export function stagedActivity(inner: typeof fetch, now: number): typeof fetch {
  const quiet = new Map<string, number>(projects.flatMap((p) => p.mergeRequests.map((m) => [`${DEMO_GROUP}/${p.path}:${m.sourceBranch}`, m.quietDays ?? 0] as const)));
  const at = (days: number): string => {
    let time = now - HOUR;
    while (workingDaysBetween(time, now) < days) time -= HOUR;
    return new Date(time).toISOString();
  };
  const dated = (raw: unknown): unknown => {
    if (Array.isArray(raw)) return raw.map(dated);
    if (raw === null || typeof raw !== 'object' || !('source_branch' in raw)) return raw;
    const mr = raw as { source_branch: string; references?: { full?: string } };
    const days = quiet.get(`${(mr.references?.full ?? '').split('!')[0]}:${mr.source_branch}`);
    return days === undefined ? raw : { ...mr, created_at: at(days), updated_at: at(days) };
  };
  /** The notes too: a push or a reply starts the waiting clock, and the seed made them all just now. */
  const notes = (url: string, raw: unknown): unknown => {
    const [, project, iid] = /\/projects\/([^/]+)\/merge_requests\/(\d+)\/discussions/.exec(url) ?? [];
    const found = projects.find((p) => `${DEMO_GROUP}/${p.path}` === decodeURIComponent(project ?? ''))?.mergeRequests.find((m) => String(m.iid) === iid);
    if (found === undefined || !Array.isArray(raw)) return raw;
    return raw.map((d: { notes?: object[] }) => ({ ...d, notes: (d.notes ?? []).map((n) => ({ ...n, created_at: at(found.quietDays ?? 0) })) }));
  };
  return async (input, init) => {
    const response = await inner(input, init);
    const url = String(input instanceof Request ? input.url : input);
    if (!response.ok) return response;
    if (/\/discussions(\?|$)/.test(url)) return new Response(JSON.stringify(notes(url, await response.json())), { status: response.status, headers: response.headers });
    if (!/\/merge_requests(\/\d+)?(\?|$)/.test(url)) return response;
    return new Response(JSON.stringify(dated(await response.json())), { status: response.status, headers: response.headers });
  };
}

/** Pushes FOLLOW_UP from the reviewer's clone; `hooks` puts the branch back as the seed left it. */
async function pushFollowUp(hooks: AfterHooks, clone: string, home: string): Promise<void> {
  const branch = projects.find((p) => p.path === FOLLOW_UP.project)?.mergeRequests.find((m) => m.iid === FOLLOW_UP.mergeRequest)?.sourceBranch as string;
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const work = join(home, 'follow-up');
  const git = async (...args: string[]): Promise<string> => (await run('git', ['-C', work, ...args], { env })).stdout.trim();
  const origin = (await run('git', ['-C', clone, 'remote', 'get-url', 'origin'], { env })).stdout.trim();
  await run('git', ['clone', '--quiet', '--branch', branch, origin, work], { env });
  const before = await git('rev-parse', 'HEAD');
  for (const [path, content] of Object.entries(FOLLOW_UP.files)) {
    await mkdir(dirname(join(work, path)), { recursive: true });
    await writeFile(join(work, path), content);
  }
  await git('add', '--all');
  await git('-c', 'user.name=Demo Author', '-c', 'user.email=demo-author@prwb.invalid', 'commit', '--quiet', '-m', FOLLOW_UP.message);
  hooks.after(() => git('push', '--quiet', '--force', 'origin', `${before}:refs/heads/${branch}`));
  await git('push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
}

async function main(): Promise<boolean> {
  const { admin } = await demoTarget();
  const reviewer = demoUsers().find((u) => u.role === 'reviewer');
  const user = reviewer === undefined ? undefined : await admin.findUser(reviewer.username);
  if (user === undefined) throw new Error('the demo is not seeded: run `npm run gitlab:demo` first');

  const hooks = createAfterHooks();
  try {
    const pat = await admin.call('POST', `/users/${user.id}/personal_access_tokens`, {
      name: 'prwb-demo-screenshots',
      scopes: ['api'],
      expires_at: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    });
    hooks.after(() => admin.call('DELETE', `/personal_access_tokens/${pat.id}`));

    const base = join(tmpdir(), 'prwb-demo');
    await rm(base, { recursive: true, force: true });
    await mkdir(base);
    hooks.after(() => rm(base, { recursive: true, force: true }));
    const home = await mkdtemp(join(tmpdir(), 'prwb-demo-home-'));
    hooks.after(() => rm(home, { recursive: true, force: true }));
    await cloneDemo(admin.baseUrl, pat.token, base, home);

    // The merge requests' iids, and the oldest one's creation plus an hour as the page clock (R9): a later merge request
    // added to an existing demo then does not make the others look quiet, and so Urgent.
    const iids = new Map<string, number>();
    let oldest = Infinity;
    for (const p of projects) {
      const found = await admin.findProject(`${DEMO_GROUP}/${p.path}`);
      for (const m of p.mergeRequests) {
        const mr = found === null ? undefined : await admin.findMergeRequest(found.id, m.sourceBranch);
        if (mr === undefined) throw new Error(`${p.path}:${m.sourceBranch} is missing: run \`npm run gitlab:demo\` first`);
        iids.set(`${p.path}!${m.iid}`, mr.iid);
        oldest = Math.min(oldest, Date.parse(mr.created_at));
      }
    }
    const now = new Date(oldest + HOUR).toISOString();

    const credential = { secret: pat.token as string, scheme: 'bearer' as const, scope: 'write' as const };
    const b = await useBrowser(
      hooks,
      workbenchOptions(hooks, {
        home,
        live: {
          repository: { platform: 'gitlab', id: `${DEMO_GROUP}/storefront`, baseUrl: admin.baseUrl },
          issueTracker: { platform: 'gitlab-issues', site: admin.baseUrl },
          credentials: { gitlab: credential, 'gitlab-issues': credential },
          clonePath: join(base, 'storefront'),
          fetch: stagedActivity(fetch, Date.parse(now)),
        },
      }),
    );

    await mkdir(OUT, { recursive: true });
    const failed: string[] = [];
    let followed = false;
    // Home is captured last, so it shows the sessions the other views opened.
    for (const view of [...views].sort((x, y) => Number(x.mergeRequest === undefined) - Number(y.mergeRequest === undefined))) {
      if (view.mergeRequest === undefined && !followed) {
        followed = true;
        await pushFollowUp(hooks, join(base, FOLLOW_UP.project), home);
      }
      await b.bench.fake?.configure(view.ai);
      let sessionId = '';
      if (view.mergeRequest !== undefined) {
        const iid = iids.get(`${view.project}!${view.mergeRequest}`) as number;
        sessionId = (await b.bench.startSession(iid, `${DEMO_GROUP}/${view.project}`))['sessionId'] as string;
      }
      const page = await b.openPage(view.route(sessionId), { ...VIEWPORT, ...(view.height === undefined ? {} : { height: view.height }), colorScheme: COLOR_SCHEME, now });
      try {
        // Home's rows move while their files are being read, so nothing is clicked before that.
        if (view.route('') === '#/') {
          await page.locator('[data-testid="quick-approve"]').first().waitFor({ timeout: READY_MS });
          await page.locator('[data-testid="quick-reading"]').waitFor({ state: 'detached', timeout: READY_MS });
        }
        for (const action of view.actions ?? []) {
          if ('fill' in action) await page.locator(action.fill).fill(action.text);
          else await page.locator(action.click).click();
        }
        const result = await captureTo(join(OUT, view.file), view, page);
        if (result.ok) console.log(`docs/screenshots/${view.file}`);
        else failed.push(`${view.name}: ${result.reason}`);
        for (const selector of view.undo ?? []) {
          const control = page.locator(selector).first();
          await control.click({ timeout: READY_MS });
          await control.waitFor({ state: 'detached', timeout: READY_MS });
        }
      } finally {
        await page.context().close();
      }
    }
    for (const f of failed) console.error(f);
    return failed.length === 0;
  } finally {
    await hooks.run();
  }
}

// Not import.meta.main: Node 24.2 reports false for a .ts entry file.
if (process.argv[1] === import.meta.filename) {
  try {
    if (!(await main())) process.exitCode = 1;
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
