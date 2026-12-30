// Spec 009: what each adapter reads from a list row for the priority tiers. A platform that does not report an
// attribute leaves it out, so Home can say so instead of assuming none (constitution V.1).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBitbucketCloudSourceControl } from '../../src/adapters/bitbucket/source-control.ts';
import { createGithubSourceControl } from '../../src/adapters/github/source-control.ts';
import { createGitlabSourceControl } from '../../src/adapters/gitlab/source-control.ts';
import type { PullRequestInfo } from '../../src/contracts/source-control.ts';

const deps = (body: unknown) => ({ authorize: (r: Request) => r, fetch: async () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }) }) as never;
const repo = (platform: string) => ({ platform, id: 'acme/widgets' }) as never;
const facts = (prs: PullRequestInfo[]) => prs.map(({ draft, labels, fromFork }) => ({ draft, labels, fromFork }));

test('GitHub: draft, label names and fork; a deleted fork is still a fork', async () => {
  const base = { ref: 'main', repo: { full_name: 'acme/widgets' } };
  const sc = createGithubSourceControl(deps([
    { number: 1, state: 'open', draft: true, labels: [{ name: 'security' }], head: { ref: 'a', repo: { full_name: 'Acme/Widgets' } }, base },
    { number: 2, state: 'open', draft: false, labels: [], head: { ref: 'main', repo: null }, base },
  ]));
  assert.deepEqual(facts(await sc.listOpenPullRequests(repo('github'))), [
    { draft: true, labels: ['security'], fromFork: false },
    { draft: false, labels: [], fromFork: true },
  ]);
});

test('GitLab: draft, label names and fork', async () => {
  const sc = createGitlabSourceControl(deps([
    { iid: 1, state: 'opened', draft: true, labels: ['type::security'], source_project_id: 4, target_project_id: 4 },
    { iid: 2, state: 'opened', draft: false, labels: [], source_project_id: 9, target_project_id: 4 },
  ]), { baseUrl: 'http://gitlab.test' } as never);
  assert.deepEqual(facts(await sc.listOpenPullRequests(repo('gitlab'))), [
    { draft: true, labels: ['type::security'], fromFork: false },
    { draft: false, labels: [], fromFork: true },
  ]);
});

test('Bitbucket: labels are left out, and draft too when the row has none', async () => {
  const side = (full_name: string) => ({ branch: { name: 'b' }, repository: { full_name }, commit: { hash: 'abc1234' } });
  const sc = createBitbucketCloudSourceControl(deps({ values: [
    { id: 1, state: 'OPEN', draft: true, source: side('acme/widgets'), destination: side('acme/widgets') },
    { id: 2, state: 'OPEN', source: side('contrib/widgets'), destination: side('acme/widgets') },
  ] }));
  assert.deepEqual(facts(await sc.listOpenPullRequests(repo('bitbucket-cloud'))), [
    { draft: true, labels: undefined, fromFork: false },
    { draft: undefined, labels: undefined, fromFork: true },
  ]);
});

test('who was asked to review: people and teams where the list names them, left out where it does not', async () => {
  const asked = (prs: PullRequestInfo[]) => prs.map(({ reviewers, reviewerTeams }) => ({ reviewers, reviewerTeams }));
  const github = createGithubSourceControl(deps([{ number: 1, state: 'open', requested_reviewers: [{ login: 'lee' }], requested_teams: [{ name: 'Payments' }], head: { ref: 'a' }, base: { ref: 'main' } }]));
  assert.deepEqual(asked(await github.listOpenPullRequests(repo('github'))), [{ reviewers: ['lee'], reviewerTeams: ['Payments'] }]);
  const gitlab = createGitlabSourceControl(deps([{ iid: 1, state: 'opened', reviewers: [{ username: 'dana' }], source_project_id: 4, target_project_id: 4 }]), { baseUrl: 'http://gitlab.test' } as never);
  assert.deepEqual(asked(await gitlab.listOpenPullRequests(repo('gitlab'))), [{ reviewers: ['dana'], reviewerTeams: undefined }]);
  const side = { branch: { name: 'b' }, repository: { full_name: 'acme/widgets' }, commit: { hash: 'abc1234' } };
  const bitbucket = createBitbucketCloudSourceControl(deps({ values: [{ id: 1, state: 'OPEN', source: side, destination: side }] }));
  assert.deepEqual(asked(await bitbucket.listOpenPullRequests(repo('bitbucket-cloud'))), [{ reviewers: undefined, reviewerTeams: undefined }]);
});
