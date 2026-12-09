// Phase 3c: the sovereign://image/ page end to end, in a gated run with the tiny fixture model
// (real page, real worker, ONNX Runtime WebGPU; no real weights, no network). Checks:
//   - Generate draws an image with the "AI-generated image" caption and "Powered by Stability AI",
//     the progress lines; Save only through the label bar (3e, image-ui.test.js);
//   - Stop: within 2 s, both when the worker stops between steps and when it has to be ended;
//   - the image model is unloaded (worker ended) after the idle time, not before;
//   - the chat model is asked to unload first, and a chat answer in progress makes it wait (D9);
//   - the pre-load memory check refuses with a plain message when the (fake) free memory is too low;
//   - B1: a changed file stops loading until "Check files"; a corrupted file is deleted;
//   - C3: only the image page is cross-origin isolated; its CSP allows no http(s).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { makeImageFixtureProfile, delay, waitFor, openImagePage } = require('../fixtures/image-fixture-profile');

const IDLE_MS = 4000;
// Online so a normal web tab can load from a local test server for the C3 check. Nothing here
// should reach the network either way; image-offline.test.js checks that.
const fixture = makeImageFixtureProfile('image-page', { networkMode: 'online', env: { SOVEREIGN_TEST_IMAGE_IDLE_MS: String(IDLE_MS) } });
const { app, session, webContents } = require('electron');

const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
const GiB = 1024 ** 3;
const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>web tab</title>'); });

async function main() {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const webUrl = `http://127.0.0.1:${server.address().port}/`;
  require('../../src/main');
  assert.equal((await fixture.verify()).ok, true);
  await app.whenReady();
  const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');
  const ui = code => toolbar.executeJavaScript(code, true);

  // An Ask tab with a stand-in chat engine, to see the unload request (D9) without a real model.
  await ui('window.sovereign.navigate("sovereign://ask/")');
  const ask = await waitFor(async () => live().find(w => /^sovereign:\/\/ask\/(\?|$)/.test(w.getURL())), 'ask tab');
  await waitFor(() => ask.executeJavaScript('Boolean(window.SovereignAIEngine) && typeof engineLoaded === "boolean"'), 'ask ready');
  await ask.executeJavaScript('window.__unloads = 0; window.SovereignAIEngine.unload = async () => { window.__unloads += 1; }; engineLoaded = true; true');

  openImagePage();
  const page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
  await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'image page ready');
  const pg = code => page.executeJavaScript(code, true);
  const text = selector => pg(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
  const progress = () => text('#image-progress');

  // Static page: footer, labels, no Save or download anywhere, caption hidden until an image exists.
  assert.equal(await text('.image-footer'), 'Powered by Stability AI.');
  assert.equal(await pg('document.querySelector("#image-result").hidden'), true);
  // Phase 3e: the only way out is the one Save button in the label bar (disabled with no image).
  assert.deepEqual(await pg('[...document.querySelectorAll("button, a")].filter(e => /save|download|copy/i.test(e.textContent + (e.getAttribute("aria-label") || ""))).map(e => [e.id, e.textContent, e.disabled])'), [['image-save', 'Save image…', true]]);
  assert.equal(await pg('document.querySelectorAll("a[download], a[href]").length'), 0);
  assert.equal(await pg('document.querySelector("#image-prompt").maxLength'), 500);

  // Records every progress line the page shows.
  await pg(`window.__lines = []; new MutationObserver(records => { for (const r of records) for (const n of r.addedNodes) window.__lines.push(n.textContent); })
    .observe(document.querySelector('#image-progress'), { childList: true }); true`);
  const start = async ({ prompt = 'a red lighthouse', steps = 1, seed = 42, engine = {} } = {}) => {
    await pg(`window.__lines.length = 0; document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify(engine))};
      document.querySelector('#image-prompt').value = ${JSON.stringify(prompt)};
      document.querySelector('#image-steps').value = '${steps}'; document.querySelector('#image-seed').value = '${seed}';
      document.querySelector('#image-generate').click(); true`);
  };
  const idle = (label, ms = 60000) => waitFor(() => pg('document.body.dataset.imageState === "idle"'), label, ms, 20);
  const generate = async options => { await start(options); await idle('generation'); return progress(); };

  // 1. Generate: image, caption, progress lines; the chat model was asked to unload first.
  assert.equal(await generate({ steps: 2 }), 'Done');
  assert.deepEqual(await pg('window.__lines'), ['Checking model files…', 'Loading model…', 'Encoding prompt…', 'Step 1 of 2', 'Step 2 of 2', 'Decoding image…', 'Done']);
  assert.equal(await pg('document.querySelector("#image-result").hidden'), false);
  assert.equal(await text('#image-result figcaption strong'), 'AI-generated image');
  assert.equal(await text('#image-result figcaption span'), 'SD-Turbo, generated on this Mac');
  const colours = await pg(`(() => { const c = document.querySelector('#image-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return [c.width, c.height, s.size]; })()`);
  assert.deepEqual(colours.slice(0, 2), [512, 512]);
  assert(colours[2] > 1000, `image drawn (${colours[2]} colours)`);
  assert.equal(await ask.executeJavaScript('window.__unloads'), 1, 'chat model unloaded before the image model loaded');
  assert.equal(await ask.executeJavaScript('engineLoaded'), false);
  assert.equal(await pg('document.body.dataset.imageWorker'), 'loaded');

  // 2. A chat answer still being written: the image page waits, nothing loads.
  await ask.executeJavaScript('engineLoaded = true; running = true; true');
  assert.equal(await generate(), 'A chat answer is still being written. Try again when it has finished.');
  assert.equal(await ask.executeJavaScript('window.__unloads'), 1);
  await ask.executeJavaScript('running = false; engineLoaded = false; true');

  // 3. Idle unload: the worker is ended after the idle time, not before (2 minutes by default).
  assert.equal(await generate(), 'Done');
  const finishedAt = Date.now();
  await delay(IDLE_MS - 1500);
  assert.equal(await pg('document.body.dataset.imageWorker'), 'loaded', 'still loaded before the idle time');
  await waitFor(() => pg('document.body.dataset.imageWorker === "unloaded"'), 'idle unload', IDLE_MS + 5000, 50);
  const idleAfter = Date.now() - finishedAt;
  assert(idleAfter >= IDLE_MS - 200 && idleAfter <= IDLE_MS + 2000, `unloaded after ${idleAfter} ms`);
  assert.match(fs.readFileSync(path.join(__dirname, '../../src/main.js'), 'utf8'), /: 2 \* 60 \* 1000;/, 'default idle unload is 2 minutes');
  // The canvas and caption stay after the unload; the next Generate starts a new worker.
  assert.equal(await pg('document.querySelector("#image-result").hidden'), false);
  assert.equal(await generate(), 'Done');

  // 4. Stop between steps: stopped within 2 s, the worker stays loaded.
  await start({ steps: 4, engine: { stepDelayMs: 1200 } });
  await waitFor(() => pg('document.querySelector("#image-progress").textContent.startsWith("Step 1 of 4")'), 'first step', 30000, 20);
  await delay(200);
  assert.equal(await text('#image-generate'), 'Stop');
  let stopAt = Date.now();
  await pg('document.querySelector("#image-generate").click(); true');
  await idle('stopped', 5000);
  let stopMs = Date.now() - stopAt;
  assert.equal(await progress(), 'Stopped.');
  assert(stopMs <= 2000, `stopped in ${stopMs} ms`);
  assert.equal(await pg('document.body.dataset.imageWorker'), 'loaded');
  assert.equal(await text('#image-generate'), 'Generate');

  // 5. Stop while a step is still busy: the worker is ended at 2 s.
  await start({ steps: 2, engine: { stepDelayMs: 8000 } });
  await waitFor(() => pg('document.querySelector("#image-progress").textContent.startsWith("Step 1 of 2")'), 'first step', 30000, 20);
  await delay(200);
  stopAt = Date.now();
  await pg('document.querySelector("#image-generate").click(); true');
  await idle('ended', 5000);
  stopMs = Date.now() - stopAt;
  assert.equal(await progress(), 'Stopped.');
  assert(stopMs >= 1900 && stopMs <= 2600, `ended after ${stopMs} ms`);
  assert.equal(await pg('document.body.dataset.imageWorker'), 'unloaded');
  assert.equal(await generate(), 'Done', 'works again after a forced stop');

  // 5b. Stop while main is still preparing (here: a slow chat-model unload): ends at once, and no
  // generation starts afterwards.
  await waitFor(() => pg('document.body.dataset.imageWorker === "unloaded"'), 'idle unload before 5b', IDLE_MS + 5000, 50);
  await pg('document.querySelector("#image-result").hidden = true; true');
  await ask.executeJavaScript('window.SovereignAIEngine.unload = () => new Promise(r => setTimeout(r, 1500)); engineLoaded = true; true');
  await start();
  await delay(300);
  assert.equal(await progress(), 'Checking model files…');
  stopAt = Date.now();
  await pg('document.querySelector("#image-generate").click(); true');
  await idle('stopped while preparing', 2000);
  assert(Date.now() - stopAt < 500, 'stopped at once');
  assert.equal(await progress(), 'Stopped.');
  await delay(2500);
  assert.equal(await progress(), 'Stopped.', 'nothing started after the prepare answer');
  assert.equal(await pg('document.body.dataset.imageWorker'), 'unloaded', 'no worker started');
  assert.equal(await pg('document.querySelector("#image-result").hidden'), true, 'no image');
  await ask.executeJavaScript('window.SovereignAIEngine.unload = async () => { window.__unloads += 1; }; true');

  // 6. Pre-load memory check (fake free memory): too little → plain message, nothing loaded.
  await pg('document.querySelector("#image-result").hidden = true; true');
  await waitFor(() => pg('document.body.dataset.imageWorker === "unloaded"'), 'idle unload before memory check', IDLE_MS + 5000, 50);
  await ask.executeJavaScript('engineLoaded = true; true');
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(Math.round(2.45 * GiB));
  assert.equal(await generate(), "There isn't enough free memory to make an image right now: about 2.4 GiB is free and it needs about 5.0 GiB. Close some apps or browser tabs, then try again.");
  assert.deepEqual(await pg('window.__lines'), ['Checking model files…', "There isn't enough free memory to make an image right now: about 2.4 GiB is free and it needs about 5.0 GiB. Close some apps or browser tabs, then try again."]);
  assert.equal(await pg('document.querySelector("#image-progress").classList.contains("error")'), true);
  assert.equal(await pg('document.body.dataset.imageWorker'), 'unloaded', 'no worker started');
  assert.equal(await pg('document.querySelector("#image-result").hidden'), true, 'no image');
  assert.equal(await pg('document.querySelector("#image-check-files").hidden'), true);
  assert.equal(await ask.executeJavaScript('engineLoaded'), true, 'chat model left loaded when refused');
  // Model not loaded: 5 GiB. Just under and exactly at the threshold.
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(4 * GiB);
  assert.equal(await generate(), "There isn't enough free memory to make an image right now: about 4.0 GiB is free and it needs about 5.0 GiB. Close some apps or browser tabs, then try again.");
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(5 * GiB - 1);
  assert.match(await generate(), /^There isn't enough free memory.*needs about 5\.0 GiB/);
  assert.equal(await pg('document.body.dataset.imageWorker'), 'unloaded');
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(5 * GiB);
  assert.equal(await generate(), 'Done');
  assert.equal(await ask.executeJavaScript('engineLoaded'), false);
  // Model already loaded (worker alive): 3.5 GiB. 4 GiB is now enough.
  assert.equal(await pg('document.body.dataset.imageWorker'), 'loaded');
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(4 * GiB);
  assert.equal(await generate(), 'Done', 'loaded: 4 GiB is enough');
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(3.5 * GiB - 1);
  assert.equal(await generate(), "There isn't enough free memory to make an image right now: about 3.4 GiB is free and it needs about 3.5 GiB. Close some apps or browser tabs, then try again.");
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(Math.round(3.25 * GiB));
  assert.equal(await generate(), "There isn't enough free memory to make an image right now: about 3.2 GiB is free and it needs about 3.5 GiB. Close some apps or browser tabs, then try again.");
  assert.equal(await pg('document.body.dataset.imageWorker'), 'loaded', 'a refusal leaves the loaded model alone');
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(3.5 * GiB);
  assert.equal(await generate(), 'Done', 'loaded: exactly 3.5 GiB');
  // Once the idle unload has ended the worker, 4 GiB is refused again.
  await waitFor(() => pg('document.body.dataset.imageWorker === "unloaded"'), 'idle unload in memory check', IDLE_MS + 5000, 50);
  process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY = String(4 * GiB);
  assert.match(await generate(), /needs about 5\.0 GiB/);
  // The real reading (kern.memorystatus_level) on this Mac.
  delete process.env.SOVEREIGN_TEST_AVAILABLE_MEMORY;
  assert.equal(await generate(), 'Done');

  // 7. C3: only the image page is cross-origin isolated; its CSP allows no http(s) connection.
  // New tabs, so the image tab itself is never navigated away.
  await ui(`window.sovereign.newTab(${JSON.stringify(webUrl)})`);
  const web = await waitFor(async () => live().find(w => w.getURL() === webUrl && !w.isLoading()), 'web tab');
  await ui('window.sovereign.newTab("sovereign://search/")');
  await ui('window.sovereign.newTab()');
  await ui('window.sovereign.openSettings()');
  await waitFor(async () => live().some(w => w.getURL().startsWith('sovereign://settings/')) && live().some(w => w.getURL().startsWith('sovereign://search/')) &&
    live().some(w => w.getURL().startsWith('sovereign://newtab/')), 'other pages');
  await delay(500);
  assert.equal(await pg('self.crossOriginIsolated'), true, 'image page isolated');
  assert.equal(JSON.parse(await pg('document.body.dataset.imageWorkerInfo')).crossOriginIsolated, true, 'image worker isolated');
  const others = live().filter(w => w !== page && w.getType() !== 'remote' && !w.getURL().startsWith('devtools:') && w.getURL());
  const seen = new Set();
  for (const contents of others) {
    const url = contents.getURL();
    assert.equal(await contents.executeJavaScript('self.crossOriginIsolated'), false, `${url} must not be isolated`);
    seen.add(url.startsWith('file:') ? 'toolbar' : url === webUrl ? 'web' : new URL(url).host + new URL(url).pathname.replace(/\/$/, ''));
  }
  for (const name of ['toolbar', 'web', 'ask', 'settings', 'search', 'newtab']) assert(seen.has(name), `checked ${name}: ${[...seen]}`);
  assert(web);
  const imageSession = session.fromPartition('sovereign-image', { cache: false });
  const response = await imageSession.fetch('sovereign://image/');
  const csp = response.headers.get('content-security-policy');
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp');
  assert.match(csp, /default-src 'none'/);
  assert(!/https?:|\*/.test(csp), `no http(s) or wildcard in the CSP: ${csp}`);
  const connect = /connect-src ([^;]+)/.exec(csp)[1].trim().split(/\s+/);
  assert.deepEqual(connect, ["'self'", 'sovereign://image-model']);
  const askResponse = await session.defaultSession.fetch('sovereign://ask/');
  assert.equal(askResponse.headers.get('cross-origin-embedder-policy'), null, 'no COEP on other pages');
  // The ORT runtime is the app's own copy; the worker never names a CDN.
  for (const file of ['src/image/image-worker.mjs', 'src/image/pipeline.mjs', 'src/image.js']) {
    assert(!/https?:\/\//.test(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8').replace(/\/\/.*$/gm, '')), `${file}: no http(s) URL`);
  }

  // 8. B1: a file whose modified time changed is not loaded until "Check files" re-hashes it.
  await waitFor(() => pg('document.body.dataset.imageWorker === "unloaded"'), 'idle unload before B1', IDLE_MS + 5000, 50);
  const vocab = fixture.fileFor('tokenizer/vocab.json');
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(vocab, later, later);
  assert.equal(await generate(), 'The image model files changed since they were checked.');
  assert.equal(await pg('document.querySelector("#image-check-files").hidden'), false);
  assert.equal(await pg('document.body.dataset.imageWorker'), 'unloaded', 'nothing loaded');
  await pg('document.querySelector("#image-check-files").click(); true');
  await waitFor(async () => (await progress()) === 'All model files passed the check.', 'check files', 30000);
  assert.equal(await pg('document.querySelector("#image-check-files").hidden'), true);
  assert.equal(await generate(), 'Done', 'loads after the check');

  // A corrupted file (same size, one byte changed): refused, and Check files deletes it.
  const unet = fixture.fileFor('unet/model.onnx');
  const bytes = fs.readFileSync(unet);
  bytes[bytes.length - 3] ^= 0xff;
  fs.writeFileSync(unet, bytes);
  assert.equal(await generate(), 'The image model files changed since they were checked.');
  await pg('document.querySelector("#image-check-files").click(); true');
  await waitFor(async () => /failed the check/.test(await progress()), 'check files (corrupted)', 30000);
  assert.equal(await progress(), "1 file failed the check and was deleted. The image model isn't fully downloaded. Download it in Settings → Image Model.");
  assert.equal(fs.existsSync(unet), false, 'corrupted file deleted');
  assert.equal(await generate(), "The image model isn't fully downloaded. Download it in Settings → Image Model.");
  assert.equal(await pg('document.querySelector("#image-check-files").hidden'), true);

  console.log('image-page tests passed');
  server.close();
  fixture.cleanup();
  app.exit(0);
}

main().catch(error => {
  console.error(error);
  fixture.cleanup();
  app.exit(1);
});
