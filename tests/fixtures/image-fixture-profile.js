'use strict';
// Phase 3c: a throwaway profile with the tiny fixture image model (image-fixture-models.js) laid out
// as a downloaded model, plus a matching fixture manifest. Must be called before src/main is
// required, because it sets the gated test switches main reads at load. No real weights, no network.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildFixtureModelFiles } = require('./image-fixture-models');

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function makeImageFixtureProfile(name, { networkMode = 'offline', generation = true, env = {} } = {}) {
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

  const imageModelDownload = require('../../src/image-model-download');
  const rootDir = path.join(profile, 'image-models');
  const modelDir = imageModelDownload.modelDir(rootDir, manifest);
  const fileFor = p => path.join(modelDir, ...p.split('/'));
  for (const [p, b] of Object.entries(content)) {
    fs.mkdirSync(path.dirname(fileFor(p)), { recursive: true });
    fs.writeFileSync(fileFor(p), b);
  }
  return {
    profile, manifest, rootDir, modelDir, content, fileFor, sha,
    // The 3b download records each file after its SHA-256 check; the same local check here.
    verify: () => imageModelDownload.verifyModel({ rootDir, manifest }),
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
