// Phase 3c: one real image generation run with the real model, in a gated test run. Measures the
// memory gate (C4, limit set by Sandeep 2026-12-04): peak total physical footprint of all Electron
// processes (macOS `footprint`, includes GPU memory), in GiB, sampled every 250 ms, ≤ 7 GiB; and
// during every generation no swap growth and memory pressure never red. Plus the idle baselines
// and macOS's free-memory figure before each Generate (for the pre-load check). Checks 0 network.
// Exits 1 if any memory condition or the network check fails.
// Skipped (exit 0) unless SOVEREIGN_IMAGE_LIVE_MODEL_DIR points at the 16 pinned model files.
// Optional: SOVEREIGN_IMAGE_LIVE_BASE_PROFILE (a profile with the chat model cached, cloned),
// SOVEREIGN_IMAGE_LIVE_OUT (report and PNGs; default ~/sov-plans/3c/live/<time>),
// SOVEREIGN_IMAGE_LIVE_STEPS (default "1,4"), SOVEREIGN_IMAGE_LIVE_RUNS (default 3),
// SOVEREIGN_TEST_NETWORK_MODE (default offline). Images are never written into the repo.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');

const MODEL_SRC = process.env.SOVEREIGN_IMAGE_LIVE_MODEL_DIR || '';
const BASE = process.env.SOVEREIGN_IMAGE_LIVE_BASE_PROFILE || '';
const STEPS = String(process.env.SOVEREIGN_IMAGE_LIVE_STEPS || '1,4').split(',').map(Number).filter(n => n >= 1 && n <= 4);
const RUNS = Number(process.env.SOVEREIGN_IMAGE_LIVE_RUNS || 3);
const PROMPT = 'a lighthouse on a rocky coast at sunset, watercolor painting';
// Set by Sandeep (2026-12-04). If a measurement exceeds it: stop and propose the int8 UNet.
// Never raise this limit without Sandeep's explicit decision.
const LIMIT_GIB = 7;
// Engine test knobs as JSON (see src/image.js): {"weights":"embedded"} to load the embedded
// weights instead of R2.
const ENGINE = JSON.parse(process.env.SOVEREIGN_IMAGE_LIVE_ENGINE || '{}');
const MANIFEST_FILE = process.env.SOVEREIGN_IMAGE_LIVE_MANIFEST || '';
if (MANIFEST_FILE) process.env.SOVEREIGN_TEST_IMAGE_MANIFEST = MANIFEST_FILE;
const { app, session, webContents } = require('electron');

if (!MODEL_SRC || !fs.existsSync(path.join(MODEL_SRC, 'unet', 'model.onnx'))) {
  console.log('SKIP image-live: set SOVEREIGN_IMAGE_LIVE_MODEL_DIR to a folder with the pinned model files.');
  app.exit(0);
  return;
}
const REPO = path.resolve(__dirname, '..', '..');
const OUT = path.resolve(process.env.SOVEREIGN_IMAGE_LIVE_OUT || path.join(os.homedir(), 'sov-plans', '3c', 'live', new Date().toISOString().replace(/[:.]/g, '-')));
assert(!OUT.startsWith(REPO + path.sep), 'live output must be outside the repo');
fs.mkdirSync(OUT, { recursive: true });

process.env.SOVEREIGN_TEST_NETWORK_MODE ||= 'offline';
process.env.SOVEREIGN_TEST_IMAGE_GENERATION = '1';
process.env.SOVEREIGN_TEST_IMAGE_IDLE_MS = '20000';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sovereign-image-live-'));
if (BASE) execFileSync('cp', ['-c', '-R', `${BASE}/.`, profile]);
let prefs = {};
try { prefs = JSON.parse(fs.readFileSync(path.join(profile, 'preferences.json'), 'utf8')); } catch { prefs = {}; }
prefs.ai = { ...(prefs.ai || {}), autoDownloadModel: false, setupNoticeSeen: true };
prefs.startup = { continueWhereLeftOff: false };
prefs.session = { windows: [] };
fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify(prefs));
process.env.SOVEREIGN_USER_DATA_DIR = profile;

// Network observers: Node-level sockets in the main process (with the caller's stack and the
// target, to trace each one), and every request a session sends.
const nodeRequests = [];
const describeTarget = args => {
  const first = args[0];
  if (typeof first === 'string') return first.slice(0, 120);
  if (first && typeof first === 'object') return JSON.stringify({ host: first.host || first.hostname, port: first.port, path: first.path, socketPath: first.socketPath }).slice(0, 200);
  return String(first);
};
const record = (call, args) => nodeRequests.push({ call, target: describeTarget(args), stack: String(new Error().stack).split('\n').slice(2, 14).map(line => line.trim()) });
for (const mod of ['http', 'https']) {
  const lib = require(`node:${mod}`);
  for (const name of ['request', 'get']) {
    const original = lib[name];
    lib[name] = function patched(...args) { record(`${mod}.${name}`, args); return original.apply(this, args); };
  }
}
for (const mod of ['net', 'tls']) {
  const lib = require(`node:${mod}`);
  for (const name of ['connect', 'createConnection']) {
    const original = lib[name];
    if (typeof original !== 'function') continue;
    lib[name] = function patched(...args) { record(`${mod}.${name}`, args); return original.apply(this, args); };
  }
}
const sentRequests = [];
const watchSession = ses => ses.webRequest.onSendHeaders(details => {
  if (!/^(sovereign|devtools|data|blob|chrome|chrome-extension|file):/i.test(details.url)) sentRequests.push(details.url.slice(0, 120));
});
app.on('session-created', watchSession);

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(fn, label, ms = 60000, every = 200) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < ms) { const value = await fn().catch(error => { last = error; return null; }); if (value) return value; await delay(every); }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${last.message}` : ''} [${live().map(w => w.getURL()).join(' ')}]`);
}
const isAskTab = url => url === 'sovereign://ask/' || url.startsWith('sovereign://ask/?');
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
const GiB = 1024 ** 3;

// --- memory sampler (C4) ---
const samples = [];
let phase = 'start';
let sampling = true;
function footprintBytes(pids) {
  return new Promise(resolve => execFile('/usr/bin/footprint', ['--noCategories', '-f', 'bytes', ...pids.flatMap(pid => ['-p', String(pid)])], { timeout: 5000 }, (_error, stdout) => {
    const values = [...String(stdout || '').matchAll(/\[(\d+)\]:.*?Footprint:\s*(\d+)\s*B/g)].map(m => ({ pid: Number(m[1]), bytes: Number(m[2]) }));
    resolve(values);
  }));
}
function systemFreePct() {
  return new Promise(resolve => execFile('/usr/bin/memory_pressure', ['-Q'], { timeout: 4000 }, (_e, out) => resolve(Number((/free percentage:\s*(\d+)/.exec(String(out || '')) || [])[1]))));
}
// macOS memory pressure (what Activity Monitor shows as a colour): 1 green, 2 yellow, 4 red.
const PRESSURE_COLOUR = { 1: 'green', 2: 'yellow', 4: 'red' };
function pressureLevel() {
  return new Promise(resolve => execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeout: 4000 }, (_e, out) => resolve(Number(String(out || '').trim()))));
}
const worstColour = levels => { const worst = Math.max(0, ...levels.filter(Number.isFinite)); return PRESSURE_COLOUR[worst] || (worst ? `level ${worst}` : 'unknown'); };
const swapUsedMB = () => { const m = /used = ([\d.]+)M/.exec(swapUsage()); return m ? Number(m[1]) : NaN; };
const swapUsage = () => { try { return execFileSync('/usr/sbin/sysctl', ['-n', 'vm.swapusage']).toString().trim(); } catch { return ''; } };
async function samplerLoop() {
  let lastSys = 0, sys = NaN, level = NaN;
  while (sampling) {
    const started = Date.now();
    const metrics = app.getAppMetrics();
    const types = Object.fromEntries(metrics.map(m => [m.pid, m.type]));
    const values = await footprintBytes(metrics.map(m => m.pid));
    if (Date.now() - lastSys > 1000) { lastSys = Date.now(); [sys, level] = await Promise.all([systemFreePct(), pressureLevel()]); }
    const total = values.reduce((sum, v) => sum + v.bytes, 0);
    const byType = {};
    for (const v of values) byType[types[v.pid]] = (byType[types[v.pid]] || 0) + v.bytes;
    if (values.length) samples.push({ t: Date.now(), phase, total, byType, sysFree: sys, pressure: level });
    await delay(Math.max(0, 250 - (Date.now() - started)));
  }
}
const inWindow = (from, to) => samples.filter(s => s.t >= from && s.t <= to);
const peakOf = list => list.reduce((best, s) => (s.total > (best?.total || 0) ? s : best), null);
const median = values => { const v = [...values].sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : NaN; };
const gib = bytes => Number((bytes / GiB).toFixed(2));
async function baseline(label, ms = 6000) {
  phase = label;
  const from = Date.now();
  await delay(ms);
  const list = inWindow(from, Date.now());
  return { label, medianGiB: gib(median(list.map(s => s.total))), peakGiB: gib(peakOf(list)?.total || 0), samples: list.length, sysFreePct: median(list.map(s => s.sysFree).filter(Number.isFinite)), pressure: worstColour(list.map(s => s.pressure)) };
}

async function main() {
  // Model files: APFS clones of the source (no extra disk), then the local SHA-256 check.
  const imageModelDownload = require('../../src/image-model-download');
  // Optional SOVEREIGN_IMAGE_LIVE_MANIFEST: another manifest (e.g. the kept int8 scratch UNet,
  // outside the repo) via the 3b test hook. Default: the pinned manifest.
  const IMAGE_MODEL = MANIFEST_FILE ? JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8')) : require('../../src/image-model-manifest').IMAGE_MODEL;
  const rootDir = path.join(profile, 'image-models');
  const modelDir = imageModelDownload.modelDir(rootDir, IMAGE_MODEL);
  for (const file of IMAGE_MODEL.files) {
    const target = path.join(modelDir, ...file.path.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    execFileSync('cp', ['-c', path.join(MODEL_SRC, ...file.path.split('/')), target]);
  }
  // main.js must be loaded before the app is ready (it registers the sovereign: scheme).
  require('../../src/main');
  const verified = await imageModelDownload.verifyModel({ rootDir, manifest: IMAGE_MODEL });
  assert.equal(verified.ok, true, `model files verified: ${JSON.stringify(verified)}`);

  const report = { startedAt: new Date().toISOString(), electron: process.versions.electron, chrome: process.versions.chrome, limitGiB: LIMIT_GIB,
    networkMode: process.env.SOVEREIGN_TEST_NETWORK_MODE, engine: ENGINE, manifest: MANIFEST_FILE || 'pinned', modelId: IMAGE_MODEL.modelId, prompt: PROMPT, steps: STEPS, runsPerStep: RUNS, swapBefore: swapUsage(), baselines: [], runs: [] };
  const save = () => fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ ...report, series: samples.filter((_, i) => i % 2 === 0).map(s => ({ t: s.t, phase: s.phase, gib: gib(s.total), tab: gib(s.byType.Tab || 0), gpu: gib(s.byType.GPU || 0), sysFree: s.sysFree, pressure: s.pressure })) }, null, 2));

  await app.whenReady();
  watchSession(session.defaultSession);
  const privacyReceipts = require('../../src/privacy-receipt');
  samplerLoop();
  const chrome = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => chrome.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');
  const ui = code => chrome.executeJavaScript(code, true);
  await delay(4000);
  report.baselines.push(await baseline('idle-app'));

  // Chat model loaded (if the cloned profile has it cached), to measure the unload (D9).
  let chatLoaded = false;
  if (BASE) {
    await ui('window.sovereign.navigate("sovereign://ask/")');
    const ask = await waitFor(async () => live().find(w => isAskTab(w.getURL())), 'ask tab');
    await waitFor(() => ask.executeJavaScript('typeof loadModel === "function" && Boolean(window.SovereignAIEngine)'), 'ask ready');
    const cached = await ask.executeJavaScript('window.SovereignAIEngine.isModelCached()').catch(() => false);
    if (cached) {
      await ask.executeJavaScript('loadModel()');
      chatLoaded = await waitFor(() => ask.executeJavaScript('engineLoaded === true'), 'chat model loaded', 180000, 500);
      report.baselines.push(await baseline('idle-chat-loaded'));
    }
  }
  report.chatModelLoadedBeforeImage = Boolean(chatLoaded);

  const receiptsBefore = JSON.stringify(privacyReceipts.getReceipts());
  global.__sovereignOpenImagePage();
  const page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
  await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'image page ready');
  report.pageIsolated = await page.executeJavaScript('self.crossOriginIsolated');
  await page.executeJavaScript(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify(ENGINE))}; true`);
  report.baselines.push(await baseline('idle-image-page-open'));

  const pg = code => page.executeJavaScript(code, true);
  async function generate(steps, seed, label) {
    const swapBeforeMB = swapUsedMB();
    const freeBefore = await systemFreePct();
    await pg(`document.querySelector('#image-prompt').value = ${JSON.stringify(PROMPT)};
      document.querySelector('#image-steps').value = '${steps}'; document.querySelector('#image-seed').value = '${seed}';
      document.querySelector('#image-generate').click(); true`);
    phase = label;
    const from = Date.now();
    await waitFor(() => pg('document.body.dataset.imageState === "running"'), `${label} started`, 10000, 20);
    await waitFor(() => pg('document.body.dataset.imageState === "idle"'), `${label} done`, 180000, 100);
    const to = Date.now();
    report.workerInfo = JSON.parse(await pg('document.body.dataset.imageWorkerInfo || "{}"'));
    const progress = await pg('document.querySelector("#image-progress").textContent');
    assert.equal(progress, 'Done', `${label}: ${progress}`);
    const timings = JSON.parse(await pg('document.body.dataset.imageTimings || "{}"'));
    const png = await pg('document.querySelector("#image-canvas").toDataURL("image/png")');
    fs.writeFileSync(path.join(OUT, `${label}-seed${seed}.png`), Buffer.from(png.split(',')[1], 'base64'));
    await delay(600);
    const peak = peakOf(inWindow(from, Date.now()));
    const windowSamples = inWindow(from, Date.now());
    const sysFree = windowSamples.map(s => s.sysFree).filter(Number.isFinite);
    const run = { label, steps, seed, wallMs: to - from, timings, peakGiB: gib(peak?.total || 0), peakByTypeGiB: Object.fromEntries(Object.entries(peak?.byType || {}).map(([k, v]) => [k, gib(v)])),
      sysFreeBeforePct: freeBefore, minSysFreePct: Math.min(...sysFree), availableBeforeGiB: gib(os.totalmem() * freeBefore / 100), freeDropGiB: gib(os.totalmem() * (freeBefore - Math.min(...sysFree)) / 100),
      pressure: worstColour(windowSamples.map(s => s.pressure)), swapBeforeMB, swapAfterMB: swapUsedMB() };
    run.swapGrewMB = Number((run.swapAfterMB - run.swapBeforeMB).toFixed(2));
    report.runs.push(run);
    save();
    console.log(JSON.stringify(run));
    return run;
  }

  for (const steps of STEPS) {
    await generate(steps, 42, `warmup-${steps}`);
    for (let r = 1; r <= RUNS; r++) await generate(steps, 42 + r, `run-${steps}-${r}`);
  }
  if (chatLoaded) {
    const ask = live().find(w => isAskTab(w.getURL()));
    report.chatUnloadedDuringImage = (await ask.executeJavaScript('engineLoaded')) === false;
  }
  report.baselines.push(await baseline('idle-after-images'));
  await waitFor(() => pg('document.body.dataset.imageWorker === "unloaded"'), 'idle unload', 60000, 500);
  report.baselines.push(await baseline('idle-after-unload'));

  sampling = false;
  report.swapAfter = swapUsage();
  report.network = { nodeRequests: nodeRequests.length, nodeRequestTrace: nodeRequests, sentRequests, receiptsUnchanged: JSON.stringify(privacyReceipts.getReceipts()) === receiptsBefore };
  report.peakGiB = Math.max(...report.runs.map(r => r.peakGiB));
  report.peakByStepGiB = Object.fromEntries(STEPS.map(s => [s, Math.max(...report.runs.filter(r => r.steps === s).map(r => r.peakGiB))]));
  report.conditions = {
    peakWithinLimit: report.peakGiB <= LIMIT_GIB,
    noSwapGrowth: report.runs.every(r => Number.isFinite(r.swapGrewMB) && r.swapGrewMB <= 0),
    pressureNeverRed: report.runs.every(r => !['red', 'unknown'].includes(r.pressure) && !String(r.pressure).startsWith('level'))
  };
  report.pass = Object.values(report.conditions).every(Boolean);
  report.finishedAt = new Date().toISOString();
  save();
  console.log(JSON.stringify({ engine: ENGINE, peakGiB: report.peakGiB, peakByStepGiB: report.peakByStepGiB, baselines: report.baselines, conditions: report.conditions, pass: report.pass, network: { ...report.network, nodeRequestTrace: undefined }, out: OUT }));
  console.log('nodeRequestTrace', JSON.stringify(nodeRequests, null, 1));
  assert.equal(sentRequests.length, 0, `requests sent: ${sentRequests.join(', ')}`);
  assert.equal(report.network.receiptsUnchanged, true, 'receipts unchanged');
  assert.equal(report.pageIsolated, true, 'image page is cross-origin isolated');
  assert.equal(report.pass, true, `memory gate FAILED: ${JSON.stringify(report.conditions)}. Stop and propose the int8 UNet; never raise the ${LIMIT_GIB} GiB limit without Sandeep.`);
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(0);
}
main().catch(error => {
  console.error(error);
  sampling = false;
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(1);
});
