// Phase 3c R2: loading the weights as in-memory external data gives pixel-identical images to
// loading the embedded weights. Real image page, real worker, ONNX Runtime WebGPU, with the tiny
// fixture model (tests/fixtures/image-fixture-models.js; same names, shapes and dtypes as SD-Turbo).
// Also: the pinned-file check (B1) and verified.json are untouched by R2. Offline; no network.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { app, webContents } = require('electron');
const { openImagePage } = require('../fixtures/image-fixture-profile');

process.env.SOVEREIGN_TEST_NETWORK_MODE = 'offline';
process.env.SOVEREIGN_TEST_IMAGE_ENGINE_KNOBS = '1';
const profile = makeTempDir('sovereign-image-pixels-');
fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({
  ai: { autoDownloadModel: false, setupNoticeSeen: true }, startup: { continueWhereLeftOff: false }, session: { windows: [] }
}));
process.env.SOVEREIGN_USER_DATA_DIR = profile;

const imageModelDownload = require('../../src/image-model-download');
const { buildFixtureModelFiles, buildSafetyFixtureFiles } = require('../fixtures/image-fixture-models');
const REV = 'fedcba9876543210fedcba9876543210fedcba98';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const content = buildFixtureModelFiles();
content.SHA256SUMS = Buffer.from(Object.entries(content).map(([p, b]) => `${sha(b)}  ${p}`).join('\n') + '\n');
const manifest = {
  repo: 'test/image-pixels', revision: REV, modelId: 'fixture-image-pixels', name: 'Fixture image pixels',
  baseUrl: `https://hf.test/test/image-pixels/resolve/${REV}/`,
  files: Object.entries(content).map(([p, b]) => ({ path: p, bytes: b.length, sha256: sha(b) }))
};
const manifestFile = path.join(profile, 'fixture-manifest.json');
fs.writeFileSync(manifestFile, JSON.stringify(manifest));
process.env.SOVEREIGN_TEST_IMAGE_MANIFEST = manifestFile;
const rootDir = path.join(profile, 'image-models');
const modelDir = imageModelDownload.modelDir(rootDir, manifest);
for (const [p, b] of Object.entries(content)) {
  const target = path.join(modelDir, ...p.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, b);
}
// Phase 3d: the fixture safety classifier that passes every image, in its own pinned folder.
const SAFETY_REV = '0fedcba9876543210fedcba9876543210fedcba9';
const safetyContent = buildSafetyFixtureFiles('normal');
const safetyManifest = {
  repo: 'test/image-pixels-safety', revision: SAFETY_REV, modelId: 'fixture-image-pixels-safety', name: 'Fixture image pixels safety', engineFile: 'model.onnx',
  baseUrl: `https://hf.test/test/image-pixels-safety/resolve/${SAFETY_REV}/`,
  files: Object.entries(safetyContent).map(([p, b]) => ({ path: p, bytes: b.length, sha256: sha(b) }))
};
fs.writeFileSync(path.join(profile, 'fixture-safety-manifest.json'), JSON.stringify(safetyManifest));
process.env.SOVEREIGN_TEST_SAFETY_MANIFEST = path.join(profile, 'fixture-safety-manifest.json');
const safetyDir = imageModelDownload.modelDir(rootDir, safetyManifest);
fs.mkdirSync(safetyDir, { recursive: true });
for (const [p, b] of Object.entries(safetyContent)) fs.writeFileSync(path.join(safetyDir, p), b);

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
async function waitFor(fn, label, ms = 60000) {
  const started = Date.now();
  while (Date.now() - started < ms) { const value = await fn().catch(() => null); if (value) return value; await delay(100); }
  throw new Error(`Timed out waiting for ${label}`);
}

async function main() {
  require('../../src/main');
  const verified = await imageModelDownload.verifyModel({ rootDir, manifest });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.equal((await imageModelDownload.verifyModel({ rootDir, manifest: safetyManifest })).ok, true);
  const recordFile = path.join(modelDir, 'verified.json');
  const recordBefore = fs.readFileSync(recordFile, 'utf8');
  const filesBefore = Object.fromEntries(Object.keys(content).map(p => [p, sha(fs.readFileSync(path.join(modelDir, ...p.split('/'))))]));
  await app.whenReady();
  await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  openImagePage();
  const page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
  await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'image page ready');
  const pg = code => page.executeJavaScript(code, true);

  // Generates one image and returns its RGBA pixels (Buffer).
  async function generate({ engine, prompt, steps, seed }) {
    await pg(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify(engine))};
      document.querySelector('#image-prompt').value = ${JSON.stringify(prompt)};
      document.querySelector('#image-steps').value = '${steps}'; document.querySelector('#image-seed').value = '${seed}';
      document.querySelector('#image-generate').click(); true`);
    await waitFor(() => pg('document.body.dataset.imageState === "running"'), 'started', 10000);
    await waitFor(() => pg('document.body.dataset.imageState === "idle"'), 'done', 120000);
    const progress = await pg('document.querySelector("#image-progress").textContent');
    assert.equal(progress, 'Done', `${JSON.stringify(engine)} ${steps} steps: ${progress}`);
    const base64 = await pg(`(() => { const c = document.querySelector('#image-canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = '';
      for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
      return c.width + 'x' + c.height + ':' + btoa(s); })()`);
    const [size, data] = base64.split(':');
    assert.equal(size, '512x512');
    return Buffer.from(data, 'base64');
  }

  const cases = [
    { prompt: 'a red lighthouse', steps: 1, seed: 42 },
    { prompt: 'a red lighthouse', steps: 4, seed: 42 },
    { prompt: 'blue boats at dawn', steps: 2, seed: 7 }
  ];
  const images = [];
  for (const c of cases) {
    const embedded = await generate({ ...c, engine: { weights: 'embedded' } });
    const external = await generate({ ...c, engine: {} });
    assert.equal(embedded.length, 512 * 512 * 4);
    const distinct = new Set();
    for (let i = 0; i < embedded.length; i += 4) distinct.add(embedded.readUInt32LE(i));
    assert(distinct.size > 1000, `fixture image is not flat (${distinct.size} colours)`);
    assert(embedded.equals(external), `R2 pixels differ from embedded weights for ${JSON.stringify(c)}`);
    images.push(embedded);
    console.log(JSON.stringify({ ...c, sha256: sha(embedded), identical: true }));
  }
  // Not vacuous: different steps, seeds and prompts give different images.
  assert(!images[0].equals(images[1]) && !images[0].equals(images[2]));

  // R2 changes only how files are loaded into memory: the pinned files and B1 record are untouched.
  assert.equal(fs.readFileSync(recordFile, 'utf8'), recordBefore, 'verified.json unchanged');
  for (const [p, hash] of Object.entries(filesBefore)) assert.equal(sha(fs.readFileSync(path.join(modelDir, ...p.split('/')))), hash, p);
  assert.equal((await pg('window.sovereign.imageEngine.prepare()')).status, 'ready', 'B1 check still passes');

  console.log('image-pixels tests passed');
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(0);
}

main().catch(error => {
  console.error(error);
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(1);
});
