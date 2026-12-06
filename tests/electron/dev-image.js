// Phase 3c: dev launcher for Sandeep's manual checks (`npm run dev:image`). Not a test suite; never
// used by npm start. Everything goes through the test-switch gate (src/test-hooks.js), the same one
// main.js uses: honoured only unpackaged and only because this file is in tests/electron/.
// Refuses to start (exit 1) unless ALL of these hold:
//   - the gate is open (unpackaged, started from tests/electron/);
//   - SOVEREIGN_TEST_IMAGE_GENERATION=1 is set explicitly (this launcher never sets it);
//   - SOVEREIGN_USER_DATA_DIR is a throwaway folder inside the system temp folder.
// Optional SOVEREIGN_DEV_IMAGE_MODEL_DIR (also through the gate): a folder holding exactly the
// pinned manifest's files. Any extra or missing file is refused before anything is copied; the
// files are then APFS-cloned into the profile and must pass the same SHA-256 check against the
// pinned manifest as downloaded files (verifyModel); if any fails, the model folder is removed and
// the launcher refuses. No download, no network.
// Phase 3d: optional SOVEREIGN_DEV_SAFETY_MODEL_DIR (also through the gate): the safety classifier's
// files, under the same rules against its pinned manifest (or SOVEREIGN_TEST_SAFETY_MANIFEST).
// Remove before 3d lifts the image-generation gate (HANDOFF).
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { app } = require('electron');
const { testHook, isThrowawayProfile } = require('../../src/test-hooks');

const APP_ROOT = path.resolve(__dirname, '..', '..');
const gate = name => testHook(name, { isPackaged: app.isPackaged, appPath: app.getAppPath(), appRoot: APP_ROOT });
function refuse(reason) {
  console.error(`[dev:image] refused: ${reason}`);
  app.exit(1);
}

// Every regular file under `dir`, as manifest-style relative paths. Links and odd entries count as extra.
function listFiles(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(dir, rel));
    else out.push(entry.isFile() ? rel : `${rel} (not a regular file)`);
  }
  return out;
}

// Synchronous up to loading main.js, which must happen before Electron is ready (it registers the
// sovereign: scheme). Returns false if refused.
function prepareSync() {
  if (gate('SOVEREIGN_TEST_IMAGE_GENERATION') !== '1') {
    refuse('set SOVEREIGN_TEST_IMAGE_GENERATION=1 explicitly; it works only unpackaged, started from tests/electron/.');
    return null;
  }
  const profile = process.env.SOVEREIGN_USER_DATA_DIR || '';
  if (!isThrowawayProfile(profile)) {
    refuse('SOVEREIGN_USER_DATA_DIR must be an existing throwaway folder inside the system temp folder (e.g. /tmp/sov-3c-manual).');
    return null;
  }
  const imageModelDownload = require('../../src/image-model-download');
  const { IMAGE_MODEL, IMAGE_SAFETY_MODEL, validateManifest } = require('../../src/image-model-manifest');
  const manifestFrom = (name, pinned) => {
    const fixture = gate(name);
    return fixture ? validateManifest(JSON.parse(fs.readFileSync(fixture, 'utf8')), { allowTestHost: true }) : pinned;
  };
  const rootDir = path.join(profile, 'image-models');
  const sets = [
    { label: 'model', manifest: manifestFrom('SOVEREIGN_TEST_IMAGE_MANIFEST', IMAGE_MODEL), source: gate('SOVEREIGN_DEV_IMAGE_MODEL_DIR') },
    { label: 'safety model', manifest: manifestFrom('SOVEREIGN_TEST_SAFETY_MANIFEST', IMAGE_SAFETY_MODEL), source: gate('SOVEREIGN_DEV_SAFETY_MODEL_DIR') }
  ].filter(set => set.source);
  // Every folder is checked before anything is copied.
  for (const { label, manifest, source } of sets) {
    if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) { refuse(`${label} folder not found: ${source}`); return null; }
    const pinned = new Set(manifest.files.map(file => file.path));
    const present = listFiles(source);
    const extra = present.filter(file => !pinned.has(file));
    const missing = [...pinned].filter(file => !present.includes(file));
    if (extra.length || missing.length) {
      refuse(`the ${label} folder must hold exactly the ${pinned.size} pinned files (extra: ${JSON.stringify(extra)}; missing: ${JSON.stringify(missing)}). Nothing was copied.`);
      return null;
    }
  }
  for (const { manifest, source } of sets) {
    const dir = imageModelDownload.modelDir(rootDir, manifest);
    for (const file of manifest.files) {
      const target = imageModelDownload.filePathFor(dir, file.path);
      fs.rmSync(target, { force: true });
      fs.mkdirSync(path.dirname(target), { recursive: true });
      execFileSync('cp', ['-c', path.join(source, ...file.path.split('/')), target]);
    }
  }
  return { imageModelDownload, rootDir, sets };
}

async function start(ready) {
  for (const { label, manifest } of ready.sets) {
    // The same SHA-256 check against the pinned manifest as downloaded files ("Check files").
    const result = await ready.imageModelDownload.verifyModel({ rootDir: ready.rootDir, manifest });
    if (!result.ok) {
      for (const set of ready.sets) fs.rmSync(ready.imageModelDownload.modelDir(ready.rootDir, set.manifest), { recursive: true, force: true });
      refuse(`${label} files failed the SHA-256 check against the pinned manifest: ${JSON.stringify(result)}. The copied files were removed.`);
      return;
    }
    console.log(`[dev:image] ${label} files checked: all ${manifest.files.length} match the pinned SHA-256`);
  }
  await app.whenReady();
  // Opens the image page once the first window exists.
  const started = Date.now();
  while (Date.now() - started < 20000) {
    if (global.__sovereignOpenImagePage?.() != null) { console.log('[dev:image] image page opened'); return; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  console.error('[dev:image] could not open the image page');
}

const ready = prepareSync();
if (ready) {
  require('../../src/main');
  start(ready).catch(error => {
    console.error('[dev:image]', error);
    app.exit(1);
  });
}
