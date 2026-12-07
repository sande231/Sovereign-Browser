// Phase 3e (F10, F12, F13): image generation is on in the normal app (no image switch exists any
// more). This suite runs like normal use: no engine-knob switch. Checks:
//   - with no models on disk, File → New Image Tab, the new tab page's "Create an image" and the
//     typed address each open an empty "Create image" page, which says the model isn't downloaded,
//     starts no worker and makes no receipt;
//   - once the models are on disk and verified, the same page generates;
//   - engine knobs set on the page are ignored without the gated knob switch;
//   - only the image page is cross-origin isolated;
//   - the gate, the throwaway-profile rule and the dev launcher are gone from the code.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeImageFixtureProfile, delay, waitFor, openImagePage } = require('../fixtures/image-fixture-profile');

const fixture = makeImageFixtureProfile('image-gate', { networkMode: 'offline', knobs: false, models: false });
assert.equal(process.env.SOVEREIGN_TEST_IMAGE_ENGINE_KNOBS, undefined);
const { app, Menu, webContents } = require('electron');
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
const imagePages = () => live().filter(w => w.getURL().startsWith('sovereign://image/'));

async function main() {
  require('../../src/main');
  await app.whenReady();
  const privacyReceipts = require('../../src/privacy-receipt');
  const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');

  const closeActive = () => Menu.getApplicationMenu().items.find(i => i.label === 'File').submenu.items.find(i => i.label === 'Close Tab').click();
  async function expectEmptyImagePage(label) {
    const page = await waitFor(async () => imagePages()[0], `${label}: image page`);
    await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), `${label}: ready`);
    assert.equal(await page.executeJavaScript('document.title'), 'Create image', label);
    assert.equal(await page.executeJavaScript('document.querySelector("h1").textContent'), 'Create image', label);
    assert.equal(await page.executeJavaScript('document.querySelector("#image-prompt").value'), '', `${label}: empty`);
    assert.equal(new URL(page.getURL()).search, '', `${label}: nothing in the address`);
    return page;
  }

  // 1. File → New Image Tab.
  const item = Menu.getApplicationMenu().getMenuItemById('new-image-tab');
  assert.equal(item.label, 'New Image Tab');
  assert(!item.accelerator, 'no keyboard shortcut');
  openImagePage();
  let page = await expectEmptyImagePage('menu');
  // No models: a plain message, no worker, no receipt.
  const receiptsBefore = privacyReceipts.getReceipts().length;
  await page.executeJavaScript(`document.querySelector('#image-prompt').value = 'a red lighthouse'; document.querySelector('#image-generate').click(); true`);
  await waitFor(() => page.executeJavaScript('document.body.dataset.imageState === "idle" && document.querySelector("#image-progress").textContent !== "Checking model files…"'), 'not downloaded');
  assert.equal(await page.executeJavaScript('document.querySelector("#image-progress").textContent'), "The image model isn't downloaded. Download it in Settings → Image Model.");
  assert.equal(await page.executeJavaScript('document.body.dataset.imageWorker ?? null'), null, 'no worker started');
  assert.equal(privacyReceipts.getReceipts().filter(r => r.type === 'image-generation').length, 0, 'not ready: no receipt');
  assert(privacyReceipts.getReceipts().length >= receiptsBefore);
  closeActive();
  await waitFor(async () => imagePages().length === 0, 'closed');

  // 2. The new tab page's "Create an image".
  await toolbar.executeJavaScript('window.sovereign.newTab(); true', true).catch(() => null);
  const home = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://newtab/')), 'new tab page');
  await waitFor(() => home.executeJavaScript('Boolean(document.querySelector("#home-create-image"))'), 'new tab ready');
  assert.equal(await home.executeJavaScript('document.querySelector("#home-create-image").textContent'), 'Create an image');
  assert.equal(await home.executeJavaScript('document.querySelector("#home-create-image").hidden'), false);
  await home.executeJavaScript(`document.querySelector('#home-query').value = 'canary-gate-text'; document.querySelector('#home-create-image').click(); true`);
  page = await expectEmptyImagePage('new tab');
  closeActive();
  await waitFor(async () => imagePages().length === 0, 'closed');

  // 3. Typing the address.
  await toolbar.executeJavaScript('window.sovereign.navigate("sovereign://image/")', true);
  page = await expectEmptyImagePage('address');
  // Only the new tab page may ask main to open it; the image page has no such API.
  assert.equal(await page.executeJavaScript('typeof window.sovereign.imagePage'), 'undefined');

  // 4. Models downloaded and verified: the same page generates (no knobs: stepDelayMs is ignored).
  fixture.install();
  assert.equal((await fixture.verify()).ok, true);
  await page.executeJavaScript(`document.body.dataset.imageEngine = JSON.stringify({ stepDelayMs: 8000 });
    document.querySelector('#image-prompt').value = 'a red lighthouse'; document.querySelector('#image-steps').value = '2';
    document.querySelector('#image-generate').click(); true`);
  const started = Date.now();
  await waitFor(() => page.executeJavaScript('document.body.dataset.imageState === "idle" && document.querySelector("#image-progress").textContent === "Done"'), 'generated', 60000, 50);
  assert(Date.now() - started < 8000, `knob ignored (took ${Date.now() - started} ms)`);
  assert.equal(await page.executeJavaScript('document.querySelector("#image-result").hidden'), false);
  assert.equal(privacyReceipts.getReceipts().filter(r => r.type === 'image-generation').length, 1, 'one receipt for the one run');

  // 5. Only the image page is cross-origin isolated.
  for (const contents of live()) {
    const isolated = await contents.executeJavaScript('self.crossOriginIsolated').catch(() => false);
    assert.equal(isolated, contents.getURL().startsWith('sovereign://image/'), contents.getURL());
  }

  // 6. The gate, the throwaway-profile rule and the dev launcher are gone.
  const source = fs.readFileSync(path.join(__dirname, '../../src/main.js'), 'utf8');
  for (const gone of ['IMAGE_GENERATION_ENABLED', 'IMAGE_SWITCH_ON', 'isThrowawayProfile', 'SOVEREIGN_TEST_IMAGE_GENERATION', 'SOVEREIGN_DEV_', '__sovereignOpenImagePage']) {
    assert(!source.includes(gone), `main.js has no ${gone}`);
  }
  assert.match(source, /const IMAGE_ENGINE_KNOBS_ALLOWED = hook\('SOVEREIGN_TEST_IMAGE_ENGINE_KNOBS'\) === '1';/);
  assert(!fs.existsSync(path.join(__dirname, 'dev-image.js')));
  assert(!/dev:image/.test(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')));
  await delay(100);

  console.log('image-gate tests passed');
  fixture.cleanup();
  app.exit(0);
}

main().catch(error => {
  console.error(error);
  fixture.cleanup();
  app.exit(1);
});
