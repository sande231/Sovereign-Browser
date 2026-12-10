// Real application registration/Settings/IPC checks; no download or WebGPU load.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, webContents } = require('electron');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { fixture } = require('../fixtures/text-model');
const { MODEL_ID } = require('../../src/text-model-manifest');
const { TEXT } = require('../../src/text-model-strings');
const profile = fs.realpathSync(makeTempDir('sovereign-text-ui-'));
const { manifest } = fixture();
const manifestFile = path.join(profile, 'manifest.json'); fs.writeFileSync(manifestFile, JSON.stringify(manifest));
process.env.SOVEREIGN_USER_DATA_DIR = profile;
process.env.SOVEREIGN_TEST_TEXT_MANIFEST = manifestFile;
process.env.SOVEREIGN_TEST_NETWORK_MODE = 'offline';
fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({ ai: { autoDownloadModel: false, setupNoticeSeen: true }, startup: { continueWhereLeftOff: false }, session: { windows: [] } }));
async function waitFor(fn) {
  for (let i = 0; i < 200; i++) { const value = await fn(); if (value) return value; await new Promise(r => setTimeout(r, 100)); }
  throw new Error('UI fixture timed out');
}
async function main() {
  require('../../src/main'); await app.whenReady();
  const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
  const chrome = await waitFor(() => live().find(w => w.getURL().endsWith('/index.html')));
  await waitFor(() => chrome.executeJavaScript('Boolean(window.sovereign)'));
  await chrome.executeJavaScript('window.sovereign.openSettings()');
  const settings = await waitFor(() => live().find(w => w.getURL().startsWith('sovereign://settings/')));
  const st = js => settings.executeJavaScript(js, true);
  await waitFor(() => st('Boolean(window.sovereign)'));
  let snapshot = await st('window.sovereign.modelSetup.getState()');
  assert.equal(snapshot.model.id, 'Llama-3.2-1B-Instruct-q4f16_1-MLC');
  assert(snapshot.models.some(m => m.id === MODEL_ID));
  await st(`window.sovereign.settings.updateAi({selectedModelId:${JSON.stringify(MODEL_ID)}})`);
  snapshot = await st('window.sovereign.modelSetup.getState()');
  assert.equal(snapshot.model.id, MODEL_ID); assert.equal(snapshot.settings.autoDownloadModel, false);
  assert.equal(snapshot.model.name, TEXT.name); assert.equal(snapshot.model.attribution, TEXT.attribution);
  await st('window.sovereign.textModel.cached()');
  snapshot = await st('window.sovereign.modelSetup.start()');
  assert.equal(snapshot.cached, false); assert(snapshot.text.includes('Offline mode is on'));
  const receipt = (await st('window.sovereign.privacy.getReceipts()')).find(r => r.type === 'text-model-setup');
  assert(receipt.entries.every(e => e.category === 'blocked'));
  assert.equal((await st('window.sovereign.textModel.prepare()')).error, TEXT.loadFailed, 'Settings cannot obtain a file capability');
  assert.equal((await st('window.sovereign.modelSetup.getState()')).model.id, MODEL_ID, 'selection kept after refusal');
  console.log('TEXT_MODEL_UI_PASS'); app.exit(0);
}
const watchdog = setTimeout(() => { console.error('text model UI timeout'); app.exit(1); }, 60000);
main().catch(error => { clearTimeout(watchdog); console.error(error); app.exit(1); });
