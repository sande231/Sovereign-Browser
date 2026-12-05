// Phase 3c (C1): `npm run dev:image` and SOVEREIGN_DEV_IMAGE_MODEL_DIR go through the test-switch
// gate and are refused otherwise. Each case starts a real app process (like test-switch-gate):
//   - plain npm start (`electron .`) with both switches and a throwaway profile: both reported as
//     ignored, image generation stays off;
//   - dev-image.js without the explicit switch, without a profile, with a profile outside the
//     temp folder, with a temp-folder link to a folder outside it: refused (exit 1);
//   - main.js in a gated run with the switch but a non-throwaway profile: generation stays off;
//   - the model folder: an extra file, a missing file, a wrong file (same size, other bytes):
//     refused and nothing left in the profile; the exact pinned files: checked by SHA-256, starts.
// Packaged builds: the same testHook() returns '' when packaged (tests/test-hooks.test.js); a
// packaged app can't be built in this suite.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app } = require('electron');

const appRoot = path.resolve(__dirname, '../..');
const devImage = path.join(__dirname, 'dev-image.js');

// Child mode: load main.js in a gated run and report whether image generation came on.
if (process.env.SOVEREIGN_DEV_GATE_CHILD === 'main') {
  require('../../src/main');
  app.whenReady().then(async () => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    console.log(`CHILD-RESULT ${JSON.stringify({ openImagePage: typeof global.__sovereignOpenImagePage })}`);
    app.exit(0);
  });
  return;
}

const { buildFixtureModelFiles } = require('../fixtures/image-fixture-models');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const tmpDirs = [];
const tmp = tag => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), `sovereign-devgate-${tag}-`)); tmpDirs.push(dir); return dir; };
function profileDir(parent = null, tag = 'profile') {
  const dir = parent ? fs.mkdtempSync(path.join(parent, `sov-devgate-${tag}-`)) : tmp(tag);
  if (parent) tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify({ ai: { autoDownloadModel: false, setupNoticeSeen: true }, startup: { continueWhereLeftOff: false }, session: { windows: [] } }));
  return dir;
}

// Runs one app process until `done(output)` or it exits; returns { output, code }.
async function run(args, env, { done = () => false, ms = 30000 } = {}) {
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  for (const name of Object.keys(childEnv)) if (name.startsWith('SOVEREIGN_')) delete childEnv[name];
  Object.assign(childEnv, env);
  let output = '', exited = false, code = null;
  const child = spawn(process.execPath, args, { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  child.on('close', value => { exited = true; code = value; });
  const started = Date.now();
  while (!exited && !done(output) && Date.now() - started < ms) await delay(50);
  if (!exited) {
    child.kill('SIGTERM');
    const t = Date.now();
    while (!exited && Date.now() - t < 3000) await delay(50);
    if (!exited) { child.kill('SIGKILL'); while (!exited) await delay(50); }
  }
  return { output, code };
}
// `mainLoaded`: the SHA-256 check runs after main.js is loaded (it must be loaded before Electron
// is ready), so only "no image page" applies there; every other refusal happens before main.js.
const refused = (result, pattern, label, { mainLoaded = false } = {}) => {
  assert.equal(result.code, 1, `${label}: exit 1\n${result.output}`);
  assert.match(result.output, /\[dev:image\] refused: /, label);
  assert.match(result.output, pattern, label);
  assert.doesNotMatch(result.output, mainLoaded ? /image page opened/ : /Image generation is on|image page opened/, label);
};

// Fixture model: a manifest and a source folder holding exactly its files.
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const content = buildFixtureModelFiles();
const REV = 'abcabcabcabcabcabcabcabcabcabcabcabcabca';
const manifest = {
  repo: 'test/dev-gate', revision: REV, modelId: 'fixture-dev-gate', name: 'Fixture dev gate',
  baseUrl: `https://hf.test/test/dev-gate/resolve/${REV}/`,
  files: Object.entries(content).map(([p, b]) => ({ path: p, bytes: b.length, sha256: sha(b) }))
};
function sourceFolder(change = () => {}) {
  const dir = tmp('source');
  for (const [p, b] of Object.entries(content)) {
    fs.mkdirSync(path.dirname(path.join(dir, ...p.split('/'))), { recursive: true });
    fs.writeFileSync(path.join(dir, ...p.split('/')), b);
  }
  change(dir);
  return dir;
}

async function main() {
  const manifestFile = path.join(tmp('manifest'), 'manifest.json');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const good = sourceFolder();
  const on = { SOVEREIGN_TEST_IMAGE_GENERATION: '1', SOVEREIGN_TEST_NETWORK_MODE: 'offline' };

  // 1. Plain npm start: both switches ignored and reported; generation off.
  let result = await run([appRoot], { ...on, SOVEREIGN_DEV_IMAGE_MODEL_DIR: good, SOVEREIGN_USER_DATA_DIR: profileDir() },
    { done: out => /ignored/i.test(out) && /SOVEREIGN_DEV_IMAGE_MODEL_DIR/.test(out), ms: 20000 });
  await delay(0);
  assert.match(result.output, /ignored[\s\S]*SOVEREIGN_TEST_IMAGE_GENERATION/i);
  assert.match(result.output, /SOVEREIGN_DEV_IMAGE_MODEL_DIR/);
  assert.doesNotMatch(result.output, /Image generation is on/);

  // 2. dev-image.js refusals: no explicit switch; no profile; a profile outside the temp folder;
  // a temp-folder link that points outside it.
  result = await run([devImage], { SOVEREIGN_USER_DATA_DIR: profileDir() });
  refused(result, /set SOVEREIGN_TEST_IMAGE_GENERATION=1 explicitly/, 'no switch');
  result = await run([devImage], { SOVEREIGN_TEST_IMAGE_GENERATION: '0', SOVEREIGN_USER_DATA_DIR: profileDir() });
  refused(result, /set SOVEREIGN_TEST_IMAGE_GENERATION=1 explicitly/, 'switch not 1');
  result = await run([devImage], { ...on });
  refused(result, /must be an existing throwaway folder/, 'no profile');
  const outside = profileDir(os.homedir(), 'outside');
  result = await run([devImage], { ...on, SOVEREIGN_USER_DATA_DIR: outside });
  refused(result, /must be an existing throwaway folder/, 'profile outside the temp folder');
  const link = path.join(tmp('link'), 'profile');
  fs.symlinkSync(outside, link);
  result = await run([devImage], { ...on, SOVEREIGN_USER_DATA_DIR: link });
  refused(result, /must be an existing throwaway folder/, 'temp link to outside');
  result = await run([devImage], { ...on, SOVEREIGN_USER_DATA_DIR: os.tmpdir() });
  refused(result, /must be an existing throwaway folder/, 'the temp folder itself');
  assert.deepEqual(fs.readdirSync(outside).sort(), ['preferences.json'], 'nothing written to the outside profile');

  // 3. main.js itself, in a gated run with the switch on but a non-throwaway profile: off.
  result = await run([__filename], { ...on, SOVEREIGN_DEV_GATE_CHILD: 'main', SOVEREIGN_USER_DATA_DIR: outside }, { done: out => /CHILD-RESULT/.test(out) });
  assert.match(result.output, /Image generation stays off: the profile is not a throwaway folder/);
  assert.match(result.output, /CHILD-RESULT \{"openImagePage":"undefined"\}/);
  // Control: the same child with a throwaway profile turns it on.
  result = await run([__filename], { ...on, SOVEREIGN_DEV_GATE_CHILD: 'main', SOVEREIGN_USER_DATA_DIR: profileDir() }, { done: out => /CHILD-RESULT/.test(out) });
  assert.match(result.output, /Image generation is on/);
  assert.match(result.output, /CHILD-RESULT \{"openImagePage":"function"\}/);

  // 4. The model folder must hold exactly the pinned files, each passing the SHA-256 check.
  const withModel = (source, profile) => run([devImage], { ...on, SOVEREIGN_TEST_IMAGE_MANIFEST: manifestFile, SOVEREIGN_DEV_IMAGE_MODEL_DIR: source, SOVEREIGN_USER_DATA_DIR: profile },
    { done: out => /image page opened/.test(out), ms: 40000 });
  const modelsIn = profile => path.join(profile, 'image-models');
  const cases = [
    ['extra file', sourceFolder(dir => fs.writeFileSync(path.join(dir, 'unet', 'extra.onnx'), 'x')), /extra: \["unet\/extra\.onnx"\]/],
    ['hidden extra file', sourceFolder(dir => fs.writeFileSync(path.join(dir, '.DS_Store'), 'x')), /extra: \["\.DS_Store"\]/],
    ['missing file', sourceFolder(dir => fs.rmSync(path.join(dir, 'tokenizer', 'merges.txt'))), /missing: \["tokenizer\/merges\.txt"\]/],
    ['linked file', sourceFolder(dir => { fs.rmSync(path.join(dir, 'unet', 'model.onnx')); fs.symlinkSync(path.join(good, 'unet', 'model.onnx'), path.join(dir, 'unet', 'model.onnx')); }), /not a regular file/]
  ];
  for (const [label, source, pattern] of cases) {
    const profile = profileDir();
    result = await withModel(source, profile);
    refused(result, pattern, label);
    assert.match(result.output, /Nothing was copied/, label);
    assert.equal(fs.existsSync(modelsIn(profile)), false, `${label}: nothing copied`);
  }
  // A wrong file of the right size (other bytes): fails the SHA-256 check; copies removed.
  const wrong = sourceFolder(dir => {
    const file = path.join(dir, 'unet', 'model.onnx');
    const bytes = fs.readFileSync(file);
    bytes[bytes.length - 5] ^= 0xff;
    fs.writeFileSync(file, bytes);
  });
  let profile = profileDir();
  result = await withModel(wrong, profile);
  refused(result, /failed the SHA-256 check against the pinned manifest[\s\S]*unet\/model\.onnx/, 'wrong bytes', { mainLoaded: true });
  assert.match(result.output, /The copied files were removed/);
  assert.deepEqual(fs.existsSync(modelsIn(profile)) ? fs.readdirSync(path.join(modelsIn(profile), manifest.modelId)) : [], [], 'no model left');
  // The exact pinned files: checked, recorded, and the image page opens.
  profile = profileDir();
  result = await withModel(good, profile);
  assert.match(result.output, new RegExp(`model files checked: all ${manifest.files.length} match the pinned SHA-256`), result.output);
  assert.match(result.output, /Image generation is on/);
  assert.match(result.output, /\[dev:image\] image page opened/);
  const record = JSON.parse(fs.readFileSync(path.join(modelsIn(profile), manifest.modelId, REV, 'verified.json'), 'utf8'));
  assert.equal(record.complete, true);
  assert.deepEqual(Object.keys(record.files).sort(), manifest.files.map(f => f.path).sort());

  console.log(JSON.stringify({ ok: true, cases: 17 }));
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  app.exit(0);
}

main().catch(error => {
  console.error(error);
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  app.exit(1);
});
