// Phase 3c (C1): image generation is off unless a gated test run turns it on. Here the test-switch
// gate is open (this is a suite in tests/electron/) and a verified fixture model is on disk, but
// SOVEREIGN_TEST_IMAGE_GENERATION is not set, as in normal use. Then:
//   - sovereign://image/ is "not found" (address bar, default session, the image partition);
//   - the sovereign://image-model/ route doesn't exist;
//   - the image-engine IPC channels aren't registered, and no page gets the imageEngine API;
//   - the main process offers no way to open the page.
// Under npm start the switch itself is ignored (test-switch-gate.test.js, test-hooks.test.js).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeImageFixtureProfile, delay, waitFor } = require('../fixtures/image-fixture-profile');

const fixture = makeImageFixtureProfile('image-gate', { networkMode: 'offline', generation: false });
assert.equal(process.env.SOVEREIGN_TEST_IMAGE_GENERATION, undefined);
const { app, ipcMain, net, session, webContents } = require('electron');
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());

async function main() {
  require('../../src/main');
  assert.equal((await fixture.verify()).ok, true);
  await app.whenReady();
  const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');

  assert.equal(global.__sovereignOpenImagePage, undefined, 'no way to open the image page');
  // The channels aren't registered: registering them here succeeds (it throws for a channel that has a handler).
  for (const channel of ['image-engine:prepare', 'image-engine:check-files']) {
    ipcMain.handle(channel, () => 'test');
    ipcMain.removeHandler(channel);
  }
  assert.throws(() => ipcMain.handle('image-model:get-state', () => null), /second handler/, 'control: a registered channel throws');

  // The routes answer "not found" in the default session; the image partition has no handler.
  for (const url of ['sovereign://image/', 'sovereign://image/image.js', 'sovereign://image/image/image-worker.mjs', `sovereign://image-model/${'0'.repeat(32)}/unet/model.onnx`]) {
    assert.equal((await net.fetch(url)).status, 404, url);
  }
  const imageSession = session.fromPartition('sovereign-image', { cache: false });
  const fromPartition = await imageSession.fetch('sovereign://image/').then(r => r.status, () => 'refused');
  assert.notEqual(fromPartition, 200, 'image partition serves nothing');

  // Typing the address: refused like any other non-web address; no image page is created.
  await toolbar.executeJavaScript('window.__errors = []; window.sovereign.onError(m => window.__errors.push(m)); true', true);
  await toolbar.executeJavaScript('window.sovereign.navigate("sovereign://image/")', true);
  await waitFor(() => toolbar.executeJavaScript('window.__errors.length > 0'), 'address refused');
  assert.deepEqual(await toolbar.executeJavaScript('window.__errors'), ['Sovereign only opens http and https websites.']);
  await delay(500);
  assert(!live().some(w => w.getURL().startsWith('sovereign://image')), 'no image page');
  for (const contents of live()) {
    assert.equal(await contents.executeJavaScript('self.crossOriginIsolated').catch(() => false), false, `${contents.getURL()} not isolated`);
  }
  for (const contents of live()) {
    const has = await contents.executeJavaScript('typeof window.sovereign?.imageEngine').catch(() => 'undefined');
    assert.equal(has, 'undefined', `${contents.getURL()} has no image engine API`);
  }

  // The switch is read only through the test-switch gate (never process.env directly).
  const source = fs.readFileSync(path.join(__dirname, '../../src/main.js'), 'utf8');
  assert.match(source, /const IMAGE_SWITCH_ON = hook\('SOVEREIGN_TEST_IMAGE_GENERATION'\) === '1';/);
  assert.match(source, /const IMAGE_GENERATION_ENABLED = IMAGE_SWITCH_ON && isThrowawayProfile\(process\.env\.SOVEREIGN_USER_DATA_DIR\);/);
  assert(!source.includes('process.env.SOVEREIGN_TEST_IMAGE'), 'image switches only via hook()');

  console.log('image-gate tests passed');
  fixture.cleanup();
  app.exit(0);
}

main().catch(error => {
  console.error(error);
  fixture.cleanup();
  app.exit(1);
});
