import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { launchOptions } from '../helpers/browser-runtime.mjs';

const root = resolve(import.meta.dirname, '../..');
const fixture = mkdtempSync('/tmp/codex-workspace-ui-');
const codexHome=join(fixture,'.codex');mkdirSync(codexHome);
const port = await new Promise((resolvePort, reject) => { const probe = createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolvePort(port)); }); });
const base = `http://127.0.0.1:${port}`;
const server = Bun.spawn(['bun', 'run', 'src/server/index.ts'], { cwd: root, env: { ...process.env,  CODEX_WEBUI_APP_SERVER_MODE: 'isolated', CODEX_WEBUI_FIXTURE_SIDEBAR: '1', HOST: '127.0.0.1', PORT: String(port), HOME:fixture, CODEX_HOME: codexHome, CODEX_WEBUI_CWD: fixture, CODEX_WEBUI_REVIEW_ROOT: fixture, CODEX_WEBUI_FIXTURE_PROJECT_HISTORY: join(fixture, 'demo-project'), CODEX_WEBUI_ENABLE_TERMINAL: 'false', CODEX_WEBUI_ENABLE_REVIEW_WRITE: 'false', PATH: `${join(root, 'tests/fixtures')}${delimiter}${process.env.PATH}` }, stdout: 'ignore', stderr: 'inherit' });
let browser;
const errors = [];
try {
  mkdirSync(join(fixture, 'demo-project', 'nested-folder'), { recursive: true });
  writeFileSync(join(fixture, 'demo-project', 'README.md'), '# Fixture project');
  for(let i=0;i<100;i++){if(await fetch(base).catch(()=>null))break;await Bun.sleep(50)}
  browser = await chromium.launch(launchOptions());
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  await context.addInitScript(() => { if (window === window.top && !localStorage.getItem('codex-webui-locale')) localStorage.setItem('codex-webui-locale', 'en'); });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.url().startsWith(base) && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => globalThis.__codexWebuiDebug?.state.threads.length === 3);
  const action = name => page.getByRole('menuitem', {name, exact:true}).click();
  const project = page.locator('.workspace-project > summary').first();
  const cwd = await project.getAttribute('title');
  await project.locator('.project-group-options').click();
  const input = page.locator('#renameInput');
  await action('Rename project');
  await input.fill('Discard');
  await page.locator('#renameCancel').click();
  assert.equal(await project.getAttribute('title'), cwd);
  await project.locator('.project-group-options').click();
  await action('Rename project');
  await input.fill('Example');
  await input.press('Enter');
  await page.locator('.project-label').filter({hasText:'Example'}).first().waitFor();
  assert.equal(await project.locator('.project-label').textContent(), 'Example');
  await project.locator('.project-group-options').click();
  await action('New chat in project');
  await page.waitForFunction(path => globalThis.__codexWebuiDebug.state.workspaceContext?.cwd === path, cwd);
  const options = page.locator('[data-section=recents] [data-id=thread-B] .thread-options');
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  assert.equal(await page.locator('[data-section=recents] [data-id=thread-B] .thread-open').textContent(), '侧栏验收');
  assert.equal(await options.getAttribute('aria-expanded'), 'false');
  await options.tap();
  assert.equal(await options.getAttribute('aria-expanded'), 'true');
  await action('Copy thread ID');
  assert.equal(await options.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'thread-B');
  for (const name of ['Pin chat','Unpin chat']) {
    await options.click();
    await action(name);
  }
  await options.click();
  await action('Rename');
  await input.fill('New name');
  await page.locator('#renameDialog [value=save]').tap();
  await page.locator('[data-section=recents] .thread-open').filter({hasText:'New name'}).waitFor();
  await options.click();
  await action('Archive');
  await options.waitFor({state:'detached'});
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => globalThis.__codexWebuiDebug?.state.threads.length === 2);
  assert.equal(await options.count(), 0);
  assert.equal(await project.locator('.project-label').textContent(), 'Example');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close(); server.kill('SIGTERM'); await server.exited; rmSync(fixture, { recursive: true, force: true });
}
