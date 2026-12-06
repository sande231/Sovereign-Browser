'use strict';
// Phase 3c: a throwaway profile with the tiny fixture image model (image-fixture-models.js) laid out
// as a downloaded model, plus a matching fixture manifest. Must be called before src/main is
// required, because it sets the gated test switches main reads at load. No real weights, no network.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildFixtureModelFiles, buildSafetyFixtureFiles } = require('./image-fixture-models');

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

// Phase 3d: `safety` picks the fixture classifier ('normal', 'nsfw', 'edge', 'nan', 'shape'), or
// 'none' to leave the safety model off disk (a profile from before 3d).
function makeImageFixtureProfile(name, { networkMode = 'offline', generation = true, env = {}, safety = 'normal' } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `sovereign-${name}-`));
  fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({
    ai: { autoDownloadModel: false, setupNoticeSeen: true }, startup: { continueWhereLeftOff: false }, session: { windows: [] }
  }));
  process.env.SOVEREIGN_USER_DATA_DIR = profile;
  process.env.SOVEREIGN_TEST_NETWORK_MODE = networkMode;
  if (generation) process.env.SOVEREIGN_TEST_IMAGE_GENERATION = '1';
  else delete process.env.SOVEREIGN_TEST_IMAGE_GENERATION;
  Object.assign(process.env, env);

  const revision = crypto.createHash('sha1').update(name).digest('hex');
  const content = buildFixtureModelFiles();
  content.SHA256SUMS = Buffer.from(Object.entries(content).map(([p, b]) => `${sha(b)}  ${p}`).join('\n') + '\n');
  const manifest = {
    repo: `test/${name}`, revision, modelId: `fixture-${name}`, name: `Fixture ${name}`,
    baseUrl: `https://hf.test/test/${name}/resolve/${revision}/`,
    files: Object.entries(content).map(([p, b]) => ({ path: p, bytes: b.length, sha256: sha(b) }))
  };
  const manifestFile = path.join(profile, 'fixture-manifest.json');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  process.env.SOVEREIGN_TEST_IMAGE_MANIFEST = manifestFile;

  // The safety classifier's own fixture repo and manifest (Phase 3d).
  const safetyRevision = crypto.createHash('sha1').update(`${name}-safety`).digest('hex');
  const safetyContent = buildSafetyFixtureFiles(safety === 'none' ? 'normal' : safety);
  safetyContent.SHA256SUMS = Buffer.from(Object.entries(safetyContent).map(([p, b]) => `${sha(b)}  ${p}`).join('\n') + '\n');
  const safetyManifest = {
    repo: `test/${name}-safety`, revision: safetyRevision, modelId: `fixture-${name}-safety`, name: `Fixture ${name} safety`,
    baseUrl: `https://hf.test/test/${name}-safety/resolve/${safetyRevision}/`, engineFile: 'model.onnx',
    files: Object.entries(safetyContent).map(([p, b]) => ({ path: p, bytes: b.length, sha256: sha(b) }))
  };
  const safetyManifestFile = path.join(profile, 'fixture-safety-manifest.json');
  fs.writeFileSync(safetyManifestFile, JSON.stringify(safetyManifest));
  process.env.SOVEREIGN_TEST_SAFETY_MANIFEST = safetyManifestFile;

  const imageModelDownload = require('../../src/image-model-download');
  const rootDir = path.join(profile, 'image-models');
  const modelDir = imageModelDownload.modelDir(rootDir, manifest);
  const safetyDir = imageModelDownload.modelDir(rootDir, safetyManifest);
  const fileFor = p => path.join(modelDir, ...p.split('/'));
  const safetyFileFor = p => path.join(safetyDir, ...p.split('/'));
  const write = (target, bytes) => { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes); };
  for (const [p, b] of Object.entries(content)) write(fileFor(p), b);
  if (safety !== 'none') for (const [p, b] of Object.entries(safetyContent)) write(safetyFileFor(p), b);
  return {
    profile, manifest, rootDir, modelDir, content, fileFor, sha,
    safetyManifest, safetyDir, safetyContent, safetyFileFor,
    // The 3b download records each file after its SHA-256 check; the same local check here, for the
    // image model and (unless 'none') the safety classifier.
    verify: async () => {
      const image = await imageModelDownload.verifyModel({ rootDir, manifest });
      const safetyResult = safety === 'none' ? { ok: true, failed: [], missing: [] } : await imageModelDownload.verifyModel({ rootDir, manifest: safetyManifest });
      return { ok: image.ok && safetyResult.ok, failed: [...image.failed, ...safetyResult.failed], missing: [...image.missing, ...safetyResult.missing] };
    },
    cleanup: () => fs.rmSync(profile, { recursive: true, force: true })
  };
}

// Small helpers shared by the image suites.
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(fn, label, ms = 30000, every = 100) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < ms) {
    const value = await fn().catch(error => { last = error; return null; });
    if (value) return value;
    await delay(every);
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${last.message}` : ''}`);
}

module.exports = { makeImageFixtureProfile, delay, waitFor };
