// Phase 3c: the 0-network test. Image generation sends nothing, in Offline mode and in Online mode,
// and when the mode is switched while an image is being made. Gated run, tiny fixture model (the
// real page, worker, route and ONNX Runtime WebGPU path). Watched during each generation:
//   - every request any session is about to send (webRequest, on every session incl. the image tab's);
//   - Node-level http/https/net/tls calls in the main process;
//   - the Privacy Receipts (an Offline-blocked attempt would be recorded there too); since 3e each
//     run adds one image receipt, whose measured count must be 0.
// sovereign: requests (the app's own pages and the model route) are local and not counted.
const assert = require('node:assert/strict');
const { makeImageFixtureProfile, delay, waitFor, openImagePage } = require('../fixtures/image-fixture-profile');

const fixture = makeImageFixtureProfile('image-offline', { networkMode: 'offline' });
const { app, session, webContents } = require('electron');

const nodeCalls = [];
for (const mod of ['http', 'https', 'net', 'tls']) {
  const lib = require(`node:${mod}`);
  for (const name of ['request', 'get', 'connect', 'createConnection']) {
    const original = lib[name];
    if (typeof original !== 'function') continue;
    lib[name] = function watched(...args) { nodeCalls.push(`${mod}.${name}`); return original.apply(this, args); };
  }
}
const sent = [];
const watched = new WeakSet();
function watchSession(ses) {
  if (watched.has(ses)) return;
  watched.add(ses);
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    if (!/^(sovereign|devtools|data|blob|chrome|chrome-extension|file):/i.test(details.url)) sent.push(details.url.slice(0, 160));
    callback({});
  });
}
app.on('session-created', watchSession);
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());

async function main() {
  require('../../src/main');
  assert.equal((await fixture.verify()).ok, true);
  await app.whenReady();
  watchSession(session.defaultSession);
  const privacyReceipts = require('../../src/privacy-receipt');
  const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');
  const ui = code => toolbar.executeJavaScript(code, true);
  const setMode = async mode => {
    await ui(`window.sovereign.network.setMode('${mode}', { confirmed: true })`);
    await waitFor(async () => (await ui('window.sovereign.network.getState()')).mode === mode, `mode ${mode}`);
  };

  openImagePage();
  const page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
  await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'image page ready');
  watchSession(page.session);
  assert.equal(page.session, session.fromPartition('sovereign-image', { cache: false }));
  const pg = code => page.executeJavaScript(code, true);
  await delay(1000);

  const results = [];
  // Receipts keep their mode (3e), so old receipts must be byte-for-byte unchanged, flag included.
  const withoutOfflineFlag = receipt => receipt;
  // Runs one generation and checks nothing left the app while it ran. `during` runs mid-generation.
  async function generate(label, { steps = 2, seed = 42, stepDelayMs = 0, during } = {}) {
    const receiptsBefore = JSON.stringify(privacyReceipts.getReceipts());
    const sentBefore = sent.length, nodeBefore = nodeCalls.length;
    await pg(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify(stepDelayMs ? { stepDelayMs } : {}))};
      document.querySelector('#image-prompt').value = 'a lighthouse at sunset, watercolour';
      document.querySelector('#image-steps').value = '${steps}'; document.querySelector('#image-seed').value = '${seed}';
      document.querySelector('#image-generate').click(); true`);
    if (during) {
      await waitFor(() => pg('document.querySelector("#image-progress").textContent.startsWith("Step 1 of")'), `${label}: first step`, 30000, 20);
      await during();
    }
    await waitFor(() => pg('document.body.dataset.imageState === "idle"'), `${label}: done`, 60000, 20);
    await delay(500);
    const progress = await pg('document.querySelector("#image-progress").textContent');
    assert.equal(progress, 'Done', `${label}: ${progress}`);
    const image = await pg(`(() => { const c = document.querySelector('#image-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0; for (let i = 0; i < d.length; i++) h = (h * 31 + d[i]) >>> 0; return h; })()`);
    // Phase 3e: each run adds exactly one image receipt, which must say 0 network requests (its
    // count is measured); every other receipt is unchanged.
    const now = privacyReceipts.getReceipts();
    const added = now[0];
    const outcome = { label, mode: (await ui('window.sovereign.network.getState()')).mode, sent: sent.slice(sentBefore), nodeCalls: nodeCalls.slice(nodeBefore),
      receiptsUnchanged: JSON.stringify(now.slice(1).map(withoutOfflineFlag)) === JSON.stringify(JSON.parse(receiptsBefore).slice(0, now.length - 1).map(withoutOfflineFlag)) && added?.type === 'image-generation' &&
        added.summary === 'Nothing left this device: image made on this Mac · 0 network requests', image };
    console.log(JSON.stringify(outcome));
    assert.deepEqual(outcome.sent, [], `${label}: requests sent`);
    assert.deepEqual(outcome.nodeCalls, [], `${label}: Node-level network calls`);
    assert.equal(outcome.receiptsUnchanged, true, `${label}: Privacy Receipts unchanged`);
    results.push(outcome);
    return outcome;
  }

  // Offline, then Online: 0 requests either way.
  assert.equal((await ui('window.sovereign.network.getState()')).mode, 'offline');
  await generate('offline');
  await setMode('online');
  await generate('online');
  // Switched while the image is being made: it completes, still 0 requests.
  await generate('online→offline mid-run', { steps: 3, stepDelayMs: 600, during: () => setMode('offline') });
  assert.equal(results.at(-1).mode, 'offline');
  await generate('offline→online mid-run', { steps: 3, stepDelayMs: 600, during: () => setMode('online') });
  assert.equal(results.at(-1).mode, 'online');
  // Same prompt and seed give the same image in every mode.
  assert.equal(results[0].image, results[1].image, 'Offline and Online images identical (2 steps)');
  assert.equal(results[2].image, results[3].image, 'mid-run toggles give identical images (3 steps)');
  // Not vacuous: the watchers do see a real request (Online, a normal web tab to an unused local port).
  const sentBefore = sent.length;
  await ui('window.sovereign.newTab("http://127.0.0.1:9/")');
  await waitFor(async () => sent.slice(sentBefore).some(url => url.startsWith('http://127.0.0.1:9/')), 'control request seen', 10000);

  console.log('image-offline tests passed');
  fixture.cleanup();
  app.exit(0);
}

main().catch(error => {
  console.error(error);
  fixture.cleanup();
  app.exit(1);
});
