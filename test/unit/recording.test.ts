// What a recording keeps (T065, SC-009): no secret and no real name, in the body, the URL, the headers or the file name.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { remoteMatcher } from '../../src/adapters/registry.ts';
import { recordingFetch } from '../helpers/recorded-fetch.ts';

const temp = (t: { after(fn: () => void): void }): string => {
  const dir = mkdtempSync(join(tmpdir(), 'prwb-recording-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

async function record(t: { after(fn: () => void): void }, url: string, response: Response, aliases: Record<string, string>, secrets: string[] = []) {
  const dir = temp(t);
  const given = await recordingFetch(async () => response, { dir, secrets, aliases })(url, { method: 'GET' });
  const [name] = readdirSync(dir) as [string];
  return { name, given, entry: JSON.parse(readFileSync(join(dir, name), 'utf8')) as { request: { url: string }; response: { headers: Record<string, string>; body: unknown } } };
}
const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', ...headers } });

test('a workspace with a slash is replaced where a URL has it percent-encoded, and in the file name', async (t) => {
  const url = 'https://git.test/api/v4/projects/private-group%2Fteam/merge_requests';
  const { name, entry } = await record(t, url, json({ web: 'https://git.test/private-group/team/-/1' }, { link: `<${url}?page=2>; rel="next"` }), { 'private-group/team': 'test-workspace' });
  assert.equal(entry.request.url, 'https://git.test/api/v4/projects/test-workspace/merge_requests');
  assert.match(entry.response.headers['link'] ?? '', /projects\/test-workspace\//);
  assert.deepEqual(entry.response.body, { web: 'https://git.test/test-workspace/-/1' });
  assert.doesNotMatch(name, /private|team/);
});

test('names are replaced in values, never in field names or in true and false', async (t) => {
  const { entry } = await record(t, 'https://git.test/x', json({ user: { login: 'user' }, ok: true, note: 'true story by user' }), { user: 'alice-dev', true: 'bob-dev' });
  assert.deepEqual(entry.response.body, { user: { login: 'alice-dev' }, ok: true, note: 'bob-dev story by alice-dev' });
});

test('a placeholder already put in is not replaced again', async (t) => {
  const { entry } = await record(t, 'https://git.test/x', json({ people: ['lee-reviewer', 'lee-author'], in: 'dev' }), { 'lee-reviewer': 'alice-dev', 'lee-author': 'bob-dev', dev: 'test-workspace' });
  assert.deepEqual(entry.response.body, { people: ['alice-dev', 'bob-dev'], in: 'test-workspace' });
});

test('a secret is redacted everywhere, also as a field name', async (t) => {
  const { entry } = await record(t, 'https://git.test/x?token=s3cr3t%2F1', json({ 's3cr3t/1': 'has s3cr3t/1' }), {}, ['s3cr3t/1']);
  assert.doesNotMatch(JSON.stringify(entry), /s3cr3t/);
});

test('a deletion that succeeds without a body is passed on as one', async (t) => {
  const { given } = await record(t, 'https://git.test/x', new Response(null, { status: 204 }), {});
  assert.equal(given.status, 204);
});

test('the recorder knows the tokens in .env before the app loads them', async (t) => {
  const dir = temp(t);
  writeFileSync(join(dir, '.env'), 'GITLAB_TOKEN=from-the-file\n');
  const { GITHUB_TOKEN: _a, GH_TOKEN: _b, GITLAB_TOKEN: _c, BITBUCKET_API_TOKEN: _d, BB_TOKEN_PR: _e, JIRA_API_TOKEN: _f, PRWB_RECORD_SECRETS: _g, ...env } = process.env;
  const { stderr } = await promisify(execFile)(process.execPath, ['--import', new URL('../record/capture.ts', import.meta.url).href, '-e', ''], {
    cwd: dir,
    env: { ...env, PRWB_RECORD_FIXTURES: join(dir, 'out'), PRWB_RECORD_ALIAS_REVIEWER: 'r', PRWB_RECORD_ALIAS_AUTHOR: 'a', PRWB_RECORD_ALIAS_WORKSPACE: 'w' },
  });
  assert.match(stderr, /1 secret\(s\) and 3 name\(s\)/);
  assert.doesNotMatch(stderr, /from-the-file/);
});

test('a clone whose SSH host differs from the web address is matched to its repository', () => {
  const network = async (): Promise<Response> => assert.fail('matching a remote reads nothing');
  const workspace = { platform: 'gitlab', baseUrl: 'https://git.test' };
  assert.equal(remoteMatcher({ ...workspace, sshHost: 'ssh.git.test' }, network)('ssh.git.test/acme/widgets'), 'acme/widgets');
  assert.equal(remoteMatcher(workspace, network)('ssh.git.test/acme/widgets'), null);
});
