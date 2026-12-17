import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { launchOptions } from '../helpers/browser-runtime.mjs';
import { isolatedWorkspace } from '../helpers/isolated-workspace.mjs';

const fixture = await isolatedWorkspace({ CODEX_WEBUI_FIXTURE_MODEL_SYNC: 'true' });
let browser;
try {
  browser = await chromium.launch(launchOptions());
  const openThread = (page, id) => page.evaluate(id => globalThis.__codexWebuiDebug.openThread(id), id);
  const expectModel = (page, model, effort) => page.waitForFunction(
    ({ model, effort }) => globalThis.__codexWebuiDebug.state.selectedModel === model &&
      document.querySelector('#effortSelect').value === effort,
    { model, effort },
  );

  const observer = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const editor = await browser.newPage();
  for (const page of [observer, editor]) {
    await page.goto(fixture.base);
    await page.waitForFunction(() => globalThis.__codexWebuiDebug?.state.models.length >= 2);
    assert(await openThread(page, 'thread-A'));
    await expectModel(page, 'gpt-second-fixture', 'low');
  }

  assert(await openThread(observer, 'thread-B'));
  await expectModel(observer, 'gpt-test-fixture', 'high');
  assert(await openThread(observer, 'thread-A'));
  await expectModel(observer, 'gpt-second-fixture', 'low');

  await editor.locator('#modelButton').click();
  await editor.locator('#modelSubmenuButton').click();
  await editor.locator('.model-option').filter({ hasText: 'Test fixture' }).click();
  await expectModel(editor, 'gpt-test-fixture', 'medium');
  await expectModel(observer, 'gpt-second-fixture', 'low');
  await editor.locator('#prompt').fill('Switch this fixture conversation to the selected model.');
  await editor.locator('#sendButton').click();
  await expectModel(observer, 'gpt-test-fixture', 'medium');
  assert.equal((await fixture.executions()).at(-1).params.model, 'gpt-test-fixture');

  await openThread(observer, 'resume-target');
  await expectModel(observer, 'gpt-test-fixture', 'medium');
  await observer.locator('#prompt').fill('Use the model returned by resume.');
  await observer.locator('#sendButton').click();
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await fixture.executions()).at(-1)?.params.threadId === 'resume-target') break;
    await Bun.sleep(50);
  }
  assert.equal((await fixture.executions()).at(-1)?.params.threadId, 'resume-target');
  assert.equal((await fixture.executions()).at(-1).params.effort, 'low');

  await openThread(observer, 'thread-B');
  await expectModel(observer, 'gpt-test-fixture', 'high');
  await observer.locator('#modelButton').click();
  await observer.locator('#effortSlider').evaluate(slider => {
    slider.value = slider.max;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await observer.evaluate(() => globalThis.__codexWebuiDebug.syncThreadModel({ id: 'thread-B', model: 'gpt-test-fixture' }));
  await expectModel(observer, 'gpt-test-fixture', 'high');
  await observer.locator('#modelButton').click();

  await observer.evaluate(() => globalThis.__codexWebuiDebug.startNewTask());
  await expectModel(observer, 'gpt-test-fixture', 'medium');
  console.log('PASS: resume request model, missing effort metadata, thread open, and cross-client sync');
} finally {
  await browser?.close();
  await fixture.close();
}
