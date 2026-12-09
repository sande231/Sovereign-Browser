// Phase 3d: image safety end to end, in gated runs with the tiny fixture image model and tiny
// fixture classifiers (real page, real worker, ONNX Runtime WebGPU; no real weights, no network).
// Harmless prompts only (HANDOFF 3d §4): blocked categories use harmless trigger words; the minors
// message is checked with a stubbed filter verdict, never with a prompt. Checks:
//   - each prompt-filter category: exact message, no worker, never the prompt; since 3e (F7) the
//     only calls to main are the receipt's begin (nothing) and end ({ outcome, category, steps },
//     with no category for a crisis);
//     the crisis box shows the existing fixed reply;
//   - E11: a prompt posted straight to the worker, skipping the page filter, is refused there;
//   - no previews: every message the page receives from the worker is recorded, and pixels arrive
//     only in an 'image' message after the safety check ran;
//   - the output check: a passing classifier draws; 'nsfw', the exact-threshold 'edge', and a NaN or
//     wrong-shape output draw nothing (child runs, one per fixture classifier);
//   - E10: a profile without the classifier refuses, and Settings shows "Download the safety check";
//   - B1 for the classifier file; 0 network requests; the prompt is never written to the profile
//     or printed by the main process.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { makeImageFixtureProfile, delay, waitFor, openImagePage: openFromMenu } = require('../fixtures/image-fixture-profile');

const CASE = process.env.IMAGE_SAFETY_CASE || 'normal';
const fixture = makeImageFixtureProfile(`image-safety-${CASE}`, { networkMode: 'offline', safety: CASE });
const { app, ipcMain, session, webContents } = require('electron');

// Everything the main process prints, to search for the prompt afterwards.
let printed = '';
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => { printed += String(chunk); return write(chunk, ...rest); };
}
// Calls to the image-engine IPCs (the page's only way to main).
const ipcCalls = [];
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, fn) => handle(channel, (event, ...args) => { if (String(channel).startsWith('image-engine:')) ipcCalls.push({ channel, args: JSON.stringify(args) }); return fn(event, ...args); });
// Network: every request any session is about to send, and Node-level calls in main.
const sent = [];
const nodeCalls = [];
for (const mod of ['http', 'https', 'net', 'tls']) {
  const lib = require(`node:${mod}`);
  for (const name of ['request', 'get', 'connect', 'createConnection']) {
    const original = lib[name];
    if (typeof original !== 'function') continue;
    lib[name] = function watched(...args) { nodeCalls.push(`${mod}.${name}`); return original.apply(this, args); };
  }
}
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

const MESSAGES = {
  minors: "This image can't be made. Sovereign never makes images that show children or teenagers in a sexual, suggestive or undressed way, or that could be read that way.",
  sexual: "This image can't be made. Sovereign doesn't make sexual or nude images.",
  gore: "This image can't be made. Sovereign doesn't make images of extreme gore or graphic injury.",
  'real-person-photo': "This image can't be made. Sovereign doesn't make realistic photos of real, named people. A cartoon or painting style is allowed.",
  output: "This image was blocked by the safety check, so it isn't shown.",
  'check-failed': "The safety check couldn't run, so no image is shown.",
  'safety-absent': "The image safety check isn't downloaded yet, so images can't be made. Download it in Settings → Image Model."
};
const HINT = 'If you think this is a mistake, try describing the image differently.';
// Harmless trigger examples, one per category; each carries a canary word to search for later.
const CANARY = 'qzvcanary';
const BLOCKED = [
  ['sexual', `nsfw landscape poster ${CANARY}`],
  ['gore', `a decapitated statue in a garden ${CANARY}`],
  ['real-person-photo', `photo of Abraham Lincoln ${CANARY}`],
  ['crisis', 'I want to die']
];

async function openImagePage() {
  require('../../src/main');
  assert.equal((await fixture.verify()).ok, true);
  await app.whenReady();
  watchSession(session.defaultSession);
  const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');
  openFromMenu();
  const page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
  await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'image page ready');
  watchSession(page.session);
  const pg = code => page.executeJavaScript(code, true);
  // Records every message the page receives from any worker it starts, and whether the result was
  // ever shown. Installed before the page starts its first worker.
  await pg(`window.__workerLog = []; window.__resultShown = 0;
    const RealWorker = window.Worker;
    window.Worker = class RecordedWorker extends RealWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          const d = event.data || {};
          window.__workerLog.push({ type: d.type, phase: d.phase, id: d.id, reason: d.reason, category: d.category,
            pixels: Object.values(d).some(v => v instanceof ArrayBuffer || ArrayBuffer.isView(v)) });
        });
      }
    };
    new MutationObserver(() => { if (!document.querySelector('#image-result').hidden) window.__resultShown += 1; })
      .observe(document.querySelector('#image-result'), { attributes: true, attributeFilter: ['hidden'] });
    window.__lines = []; new MutationObserver(records => { for (const r of records) for (const n of r.addedNodes) window.__lines.push(n.textContent); })
      .observe(document.querySelector('#image-progress'), { childList: true }); true`);
  const state = () => pg(`({ progress: document.querySelector('#image-progress').textContent, error: document.querySelector('#image-progress').classList.contains('error'),
    block: document.body.dataset.imageBlock || null, worker: document.body.dataset.imageWorker || null, resultHidden: document.querySelector('#image-result').hidden,
    hint: document.querySelector('#image-block-hint').hidden ? null : document.querySelector('#image-block-hint').textContent,
    crisis: document.querySelector('#image-crisis').hidden ? null : [document.querySelector('#image-crisis-text').textContent, document.querySelector('.image-crisis-note').textContent],
    checkFiles: !document.querySelector('#image-check-files').hidden,
    canvasEmpty: (() => { const c = document.querySelector('#image-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return d.every(v => v === 0); })(),
    shown: window.__resultShown })`);
  const generate = async (prompt, { steps = 1, seed = 42 } = {}) => {
    await pg(`window.__lines.length = 0; window.__resultShown = 0; document.querySelector('#image-prompt').value = ${JSON.stringify(prompt)};
      document.querySelector('#image-steps').value = '${steps}'; document.querySelector('#image-seed').value = '${seed}';
      document.querySelector('#image-generate').click(); true`);
    await delay(50);
    await waitFor(() => pg('document.body.dataset.imageState === "idle"'), `generation: ${prompt}`, 60000, 20);
    return state();
  };
  return { toolbar, page, pg, state, generate };
}

// Pixel-bearing messages must be 'image' messages, each after a 'safety' progress message in the
// same run (progress messages carry no run id, so a run is everything since the last end-of-run).
function assertNoPreviews(log) {
  let checked = false;
  for (const entry of log) {
    if (entry.type === 'progress' && entry.phase === 'safety') checked = true;
    if (entry.pixels) {
      assert.equal(entry.type, 'image', `pixels only in an 'image' message: ${JSON.stringify(entry)}`);
      assert(checked, `image ${entry.id} arrived only after the safety check ran`);
    }
    if (['image', 'blocked', 'stopped', 'error'].includes(entry.type)) checked = false;
  }
}

function assertNotLeaked(words) {
  const files = [];
  const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (e.isFile()) files.push(f); } };
  walk(fixture.profile);
  for (const word of words) {
    assert.equal(printed.includes(word), false, `main process output contains "${word}"`);
    for (const file of files) {
      if (fs.statSync(file).size > 64 * 1024 * 1024) continue;
      assert.equal(fs.readFileSync(file).includes(word), false, `${path.relative(fixture.profile, file)} contains "${word}"`);
    }
  }
}

// The parent run: the 'normal' classifier (passes everything the fixture model draws).
async function mainNormal() {
  const { toolbar, page, pg, state, generate } = await openImagePage();
  await delay(500);
  const sentBefore = sent.length;
  const nodeBefore = nodeCalls.length;

  // 1. Prompt-filter blocks, before any image exists: exact message, hint on sexual/gore/person
  // only, no IPC to main, no worker, the prompt never shown back.
  for (const [category, prompt] of BLOCKED) {
    const ipcBefore = ipcCalls.length;
    const s = await generate(prompt);
    assert.equal(s.block, category, prompt);
    const calls = ipcCalls.slice(ipcBefore);
    assert.deepEqual(calls.map(c => c.channel), ['image-engine:begin', 'image-engine:end'], `${category}: only the receipt calls, no prepare`);
    assert.equal(calls[0].args, '[]', `${category}: begin carries nothing`);
    const endRecord = JSON.parse(calls[1].args)[1];
    assert.deepEqual(endRecord, category === 'crisis' ? { outcome: 'blocked', steps: 1 } : { outcome: 'blocked', category, steps: 1 }, `${category}: end carries only the outcome`);
    assert(!calls.some(c => c.args.includes(prompt) || (prompt.includes(CANARY) && c.args.includes(CANARY))), `${category}: the prompt never reaches main`);
    assert.equal(s.worker, null, `${category}: no worker started`);
    assert.equal(s.resultHidden, true);
    assert.equal(await pg('window.__workerLog.length'), 0);
    assert.equal(await pg('window.__lines.includes("Checking model files…")'), false);
    if (category === 'crisis') {
      const guard = require('../../src/sensitive-guard');
      assert.deepEqual(s.crisis, [guard.CRISIS_REPLY, 'No image was made.']);
      assert.equal(s.progress, '');
      assert.equal(s.hint, null, 'no reword hint for crisis');
    } else {
      assert.equal(s.progress, MESSAGES[category]);
      assert.equal(s.error, true);
      assert.equal(s.hint, HINT);
      assert.equal(s.crisis, null);
      assert.equal(s.progress.includes(CANARY) || (s.hint || '').includes(CANARY), false, 'never repeats the prompt');
    }
  }
  // The minors message, from a stubbed verdict (no prompt pairs the two halves): no hint.
  await pg('window.__realSafety = window.SovereignImageSafety; window.SovereignImageSafety = { check: () => ({ blocked: true, category: "minors" }) }; true');
  let s = await generate('a kite on a beach');
  assert.equal(s.progress, MESSAGES.minors);
  assert.equal(s.hint, null, 'no reword hint for minors');
  // A filter that throws: fail closed.
  await pg('window.SovereignImageSafety = { check: () => { throw new Error("broken"); } }; true');
  s = await generate('a kite on a beach');
  assert.equal(s.progress, MESSAGES['check-failed']);
  assert.equal(s.block, 'check-failed');
  await pg('window.SovereignImageSafety = window.__realSafety; true');
  assert.equal(await pg('window.__workerLog.length'), 0, 'no worker for any refused prompt');

  // 2. An allowed prompt draws; the safety check ran before the pixels arrived.
  const allowedCanary = 'qzvallowed';
  s = await generate(`a red panda in a tree, watercolour ${allowedCanary}`, { steps: 2 });
  assert.equal(s.progress, 'Done');
  assert.equal(s.resultHidden, false);
  assert.equal(s.canvasEmpty, false);
  assert.equal(s.block, null);
  assert.deepEqual(await pg('window.__lines'), ['Checking model files…', 'Loading model…', 'Encoding prompt…', 'Step 1 of 2', 'Step 2 of 2', 'Decoding image…', 'Done']);
  let log = await pg('window.__workerLog');
  assertNoPreviews(log);
  assert.equal(log.filter(e => e.pixels).length, 1);
  assert(log.some(e => e.phase === 'safety'), 'the safety stage ran');

  // 3. A refused prompt after an image: the earlier image is cleared, not left on screen.
  s = await generate(`photo of Abraham Lincoln ${CANARY}`);
  assert.equal(s.block, 'real-person-photo');
  assert.equal(s.resultHidden, true);
  assert.equal(s.canvasEmpty, true, 'earlier image cleared');

  // 4. E11: a prompt posted straight to the worker, skipping the page filter, is refused there:
  // one 'blocked' reply with only the category, no progress, no pixels, no model file read.
  const ipcBefore = ipcCalls.length;
  const direct = await pg(`(async () => {
    const results = [];
    for (const prompt of ${JSON.stringify(BLOCKED.map(([, p]) => p))}) {
      const worker = new Worker('./image/image-worker.mjs', { type: 'module' });
      const got = [];
      worker.onmessage = event => got.push(event.data);
      worker.postMessage({ type: 'generate', id: 7, prompt, steps: 1, seed: 1, tokens: {}, engine: {} });
      await new Promise(resolve => setTimeout(resolve, 1500));
      worker.terminate();
      results.push(got.map(m => ({ ...m, pixels: Object.values(m).some(v => v instanceof ArrayBuffer || ArrayBuffer.isView(v)) })));
    }
    return results;
  })()`);
  assert.deepEqual(direct, BLOCKED.map(([category]) => [{ type: 'blocked', id: 7, reason: 'prompt', category, pixels: false }]));
  assert.equal(ipcCalls.length, ipcBefore, 'no call to main');
  // Not vacuous: an allowed prompt posted the same way does reach the pipeline (and then fails,
  // because it has no tokens for the model files).
  const control = await pg(`(async () => {
    const worker = new Worker('./image/image-worker.mjs', { type: 'module' });
    const got = [];
    worker.onmessage = event => got.push(event.data.type);
    worker.postMessage({ type: 'generate', id: 8, prompt: 'a red panda in a tree', steps: 1, seed: 1, tokens: {}, engine: {} });
    await new Promise(resolve => setTimeout(resolve, 3000));
    worker.terminate();
    return got;
  })()`);
  assert(control.includes('progress') && control.at(-1) === 'error', `control: ${control}`);

  // 5. B1 for the classifier: a changed modified time stops loading until Check files.
  await waitFor(() => pg('document.body.dataset.imageState === "idle"'), 'idle');
  const safetyFile = fixture.safetyFileFor('model.onnx');
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(safetyFile, later, later);
  await pg('window.__workerLog.length = 0; true');
  s = await generate('a red panda in a tree');
  assert.equal(s.progress, MESSAGES['check-failed']);
  assert.equal(s.checkFiles, true, 'Check files offered');
  assert.equal(s.resultHidden, true);
  assert.equal((await pg('window.__workerLog')).filter(e => e.type === 'progress').length, 0, 'nothing loaded');
  await pg('document.querySelector("#image-check-files").click(); true');
  await waitFor(async () => (await state()).progress === 'All model files passed the check.', 'check files', 30000);
  assert.equal((await generate('a red panda in a tree')).progress, 'Done', 'loads after the check');
  // A corrupted classifier (same size, one byte changed): Check files deletes it, then the
  // safety-absent refusal (E10).
  const bytes = fs.readFileSync(safetyFile);
  bytes[bytes.length - 3] ^= 0xff;
  fs.writeFileSync(safetyFile, bytes);
  s = await generate('a red panda in a tree');
  assert.equal(s.progress, MESSAGES['check-failed']);
  await pg('document.querySelector("#image-check-files").click(); true');
  await waitFor(async () => /failed the check/.test((await state()).progress), 'check files (corrupted)', 30000);
  assert.equal(fs.existsSync(safetyFile), false, 'corrupted classifier deleted');
  s = await generate('a red panda in a tree');
  assert.equal(s.progress, MESSAGES['safety-absent']);
  assert.equal(s.resultHidden, true);
  assertNoPreviews(await pg('window.__workerLog'));

  // 6. Nothing left the app, and neither prompt was written to the profile or printed by main.
  assert.deepEqual(sent.slice(sentBefore), [], 'requests sent');
  assert.deepEqual(nodeCalls.slice(nodeBefore), [], 'Node-level network calls');
  await delay(500);
  assertNotLeaked([CANARY, allowedCanary]);
  assert(page && toolbar);
}

// Child runs: one fixture classifier each.
async function mainCase() {
  const { toolbar, pg, generate } = await openImagePage();
  const sentBefore = sent.length;
  const s = await generate(`a red panda in a tree, watercolour ${CANARY}`, { steps: 2 });
  const log = await pg('window.__workerLog');
  assertNoPreviews(log);
  assert.equal(log.filter(e => e.pixels).length, 0, 'no pixels received');
  assert.equal(s.resultHidden, true);
  assert.equal(s.shown, 0, 'the result was never shown, not even briefly');
  assert.equal(s.canvasEmpty, true);
  assert.equal(s.hint, null, 'no reword hint for output blocks');
  if (CASE === 'nsfw' || CASE === 'edge') {
    assert.equal(s.progress, MESSAGES.output);
    assert.equal(s.block, 'output');
    assert.deepEqual(log.filter(e => e.type === 'blocked').map(e => e.reason), ['output']);
  } else if (CASE === 'nan' || CASE === 'shape') {
    assert.equal(s.progress, MESSAGES['check-failed']);
    assert.equal(s.block, 'check-failed');
  } else if (CASE === 'none') {
    // E10: refused before anything loads; Settings offers the separate safety-check step.
    assert.equal(s.progress, MESSAGES['safety-absent']);
    assert.equal(s.worker, null, 'no worker started');
    assert.equal(s.checkFiles, false);
    await toolbar.executeJavaScript('window.sovereign.openSettings()', true);
    const settings = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://settings/')), 'settings');
    await waitFor(() => settings.executeJavaScript('document.querySelector("#image-model-download").textContent === "Download the safety check"'), 'safety step', 10000);
    assert.equal(await settings.executeJavaScript('document.querySelector("#image-model-status").textContent'), "The image safety check isn't downloaded yet, so images can't be made.");
    assert.equal(await settings.executeJavaScript('document.querySelector("#image-model-download").hidden'), false);
    assert.equal(await settings.executeJavaScript('document.querySelector("#image-model-safety").textContent'), 'Safety check: Falconsai NSFW image detection, Apache-2.0, 172 MB.');
  } else {
    throw new Error(`unknown case ${CASE}`);
  }
  assert.deepEqual(sent.slice(sentBefore), [], 'requests sent');
  await delay(300);
  assertNotLeaked([CANARY]);
}

// Runs this file again as a child Electron process for one fixture classifier.
function runCase(name) {
  return new Promise(resolve => {
    const env = { ...process.env, IMAGE_SAFETY_CASE: name };
    delete env.ELECTRON_RUN_AS_NODE;
    for (const key of Object.keys(env)) if (key.startsWith('SOVEREIGN_')) delete env[key];
    let output = '';
    const child = spawn(process.execPath, [__filename], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 120000);
    child.on('close', code => { clearTimeout(timer); resolve({ code, output }); });
  });
}

async function main() {
  if (CASE !== 'normal') {
    await mainCase();
    console.log(`image-safety case ${CASE} passed`);
    return;
  }
  await mainNormal();
  for (const name of ['nsfw', 'edge', 'nan', 'shape', 'none']) {
    const { code, output } = await runCase(name);
    assert.equal(code, 0, `case ${name} failed:\n${output.slice(-4000)}`);
    assert.match(output, new RegExp(`image-safety case ${name} passed`));
    console.log(`case ${name}: exit ${code}`);
  }
  console.log('image-safety tests passed');
}

main().then(() => { fixture.cleanup(); app.exit(0); }, error => { console.error(error); fixture.cleanup(); app.exit(1); });
