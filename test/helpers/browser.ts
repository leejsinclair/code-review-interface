// Browser test helper (T002): starts the workbench through the fake-AI-CLI harness (recorded fetch,
// fake `claude`), builds the UI bundle once, launches Chromium and hands out signed-in pages.
//
//   const b = await useBrowser(t);
//   const page = await b.openPage('#/', { width: 1440, colorScheme: 'dark' });
//   await checkA11y(page);
//   await assertNoPageScroll(page);

import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { onTeardown } from './teardown.ts';
import { startWorkbench, type Workbench, type WorkbenchOptions } from './fake-ai-cli.ts';
import { SESSION_COOKIE } from './server.ts';

const run = promisify(execFile);
type AfterHook = Parameters<typeof startWorkbench>[0];

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] as const;

export type OpenPageOptions = { width?: number; height?: number; colorScheme?: 'light' | 'dark'; reducedMotion?: 'reduce' | 'no-preference'; now?: string };

/** The page's clock is pinned so age-based dashboard grouping (stale, older) does not drift as the fixtures age. */
export const PINNED_NOW = '2026-11-10T12:00:00Z';

export interface BrowserHarness {
  bench: Workbench;
  browser: Browser;
  /** A new page in its own signed-in context, already at `hash` (e.g. `#/`). */
  openPage(hash?: string, options?: OpenPageOptions): Promise<Page>;
}

let built: Promise<string> | undefined;
/**
 * Builds the UI once per process, so the page runs the current source, into a folder of its own: test files
 * run in parallel, and a shared `dist/ui` would be rewritten by one while another's pages load from it.
 */
function buildUi(): Promise<string> {
  built ??= (async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'prwb-ui-'));
    process.once('exit', () => rmSync(outDir, { recursive: true, force: true }));
    await run('npm', ['run', 'build:ui', '--', `--outdir=${outDir}`], { cwd: fileURLToPath(new URL('../../', import.meta.url)) });
    return outDir;
  })();
  return built;
}

export async function useBrowser(t: AfterHook, options: WorkbenchOptions = {}): Promise<BrowserHarness> {
  const uiDir = await buildUi();
  const bench = await startWorkbench(t, { ...options, uiDir });
  // Registered last, so the pages close before the server shuts down and removes its data.
  const browser = await chromium.launch();
  onTeardown(t, () => browser.close());

  const openPage = async (hash = '#/', opts: OpenPageOptions = {}): Promise<Page> => {
    const { client } = bench;
    assert.ok(client.cookie !== undefined, 'the test client is signed in');
    const context = await browser.newContext({
      viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 },
      colorScheme: opts.colorScheme ?? 'light',
      reducedMotion: opts.reducedMotion ?? 'no-preference',
    });
    await context.clock.setFixedTime(new Date(opts.now ?? PINNED_NOW));
    await context.addCookies([{ name: SESSION_COOKIE, value: client.cookie, url: client.origin }]);
    const page = await context.newPage();
    await page.goto(`${client.origin}/${hash}`);
    await page.waitForSelector('main, [data-testid="signin-required"], body');
    return page;
  };
  return { bench, browser, openPage };
}

/** Fails with the rule ids and targets when axe finds a violation. */
export async function checkA11y(page: Page, extraRules: readonly string[] = []): Promise<void> {
  const builder = new AxeBuilder({ page }).withTags([...AXE_TAGS]);
  if (extraRules.length > 0) builder.withRules([...extraRules]);
  const { violations } = await builder.analyze();
  assert.deepEqual(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
    [],
    'axe found no violations',
  );
}

/** The page must not scroll sideways. */
export async function assertNoPageScroll(page: Page): Promise<void> {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  assert.ok(scrollWidth <= innerWidth, `page scrolls sideways: scrollWidth ${scrollWidth} > ${innerWidth}`);
}
