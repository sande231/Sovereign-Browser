// Phase 3c (C7): the sovereign://image-model/ route and its one-time tokens, end to end in a gated
// run with tiny fixture model files (no real model, no network). Checks:
//   - only the image page has the image engine API; other pages can't get a token;
//   - each token opens exactly one file, exactly once (replay, wrong path, query, non-GET refused);
//   - a new prepare revokes the earlier tokens; so do reload and closing the image tab;
//   - the route lives only in the image tab's own session: Ask, Settings, a normal web tab and the
//     main process's default session can't reach it even with a valid token (and the token is
//     still unused afterwards, so their requests never got to the route).
//   - Phase 3d: the classifier's file (safety/model.onnx) comes from its own pinned folder, and its
//     token opens nothing else there (not its licence or SHA256SUMS).
// Expiry is checked with a fake clock in tests/image-model-token.test.js.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, net, session, webContents } = require('electron');
const { openImagePage } = require('../fixtures/image-fixture-profile');

// Online only so a normal web tab can load a page from a local test server (127.0.0.1).
process.env.SOVEREIGN_TEST_NETWORK_MODE = 'online';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sovereign-image-route-'));
fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({
  ai: { autoDownloadModel: false, setupNoticeSeen: true }, startup: { continueWhereLeftOff: false }, session: { windows: [] }
}));
process.env.SOVEREIGN_USER_DATA_DIR = profile;

const { ENGINE_FILES, TOKEN_PATTERN } = require('../../src/image-model-token');
const imageModelDownload = require('../../src/image-model-download');
const REV = '0123456789abcdef0123456789abcdef01234567';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const allFiles = Object.fromEntries(ENGINE_FILES.map(file => [file, Buffer.from(`fixture ${file} ${crypto.randomBytes(8).toString('hex')}\n`)]));
const content = Object.fromEntries(Object.entries(allFiles).filter(([file]) => !file.startsWith('safety/')));
content['verified-looking.json'] = Buffer.from('{}\n');
content.SHA256SUMS = Buffer.from(Object.entries(content).map(([p, b]) => `${sha(b)}  ${p}`).join('\n') + '\n');
const manifest = {
  repo: 'test/image-route', revision: REV, modelId: 'fixture-image-route', name: 'Fixture image route',
  baseUrl: `https://hf.test/test/image-route/resolve/${REV}/`,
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
// The safety classifier (Phase 3d): its own pinned manifest and folder.
const SAFETY_REV = '76543210fedcba9876543210fedcba9876543210';
const safetyContent = { 'model.onnx': allFiles['safety/model.onnx'], LICENSE: Buffer.from('fixture licence\n') };
safetyContent.SHA256SUMS = Buffer.from(Object.entries(safetyContent).map(([p, b]) => `${sha(b)}  ${p}`).join('\n') + '\n');
const safetyManifest = {
  repo: 'test/image-route-safety', revision: SAFETY_REV, modelId: 'fixture-image-route-safety', name: 'Fixture route safety', engineFile: 'model.onnx',
  baseUrl: `https://hf.test/test/image-route-safety/resolve/${SAFETY_REV}/`,
  files: Object.entries(safetyContent).map(([p, b]) => ({ path: p, bytes: b.length, sha256: sha(b) }))
};
const safetyManifestFile = path.join(profile, 'fixture-safety-manifest.json');
fs.writeFileSync(safetyManifestFile, JSON.stringify(safetyManifest));
process.env.SOVEREIGN_TEST_SAFETY_MANIFEST = safetyManifestFile;
const safetyDir = imageModelDownload.modelDir(rootDir, safetyManifest);
for (const [p, b] of Object.entries(safetyContent)) {
  fs.mkdirSync(safetyDir, { recursive: true });
  fs.writeFileSync(path.join(safetyDir, p), b);
}

// Another revision of the same model on disk (e.g. left from an older pin): never served.
const OTHER_REV = '89abcdef0123456789abcdef0123456789abcdef';
const otherDir = imageModelDownload.modelDir(rootDir, { ...manifest, revision: OTHER_REV });
for (const file of ENGINE_FILES) {
  fs.mkdirSync(path.dirname(path.join(otherDir, ...file.split('/'))), { recursive: true });
  fs.writeFileSync(path.join(otherDir, ...file.split('/')), `other revision ${file}\n`);
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
async function waitFor(fn, label, ms = 30000) {
  const started = Date.now();
  while (Date.now() - started < ms) { const value = await fn().catch(() => null); if (value) return value; await delay(100); }
  throw new Error(`Timed out waiting for ${label}`);
}
const url = (token, file) => `sovereign://image-model/${token}/${file}`;
// Status from the route itself, through the image tab's session (no CORS): 200 with the body, or
// the refusal code.
const IMAGE_PARTITION = 'sovereign-image';
async function status(target, init) {
  const response = await session.fromPartition(IMAGE_PARTITION, { cache: false }).fetch(target, init);
  return { status: response.status, body: response.ok ? Buffer.from(await response.arrayBuffer()) : null };
}

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><title>web tab</title><p>web tab</p>');
});

async function main() {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const webUrl = `http://127.0.0.1:${server.address().port}/`;
  require('../../src/main');
  const verified = await imageModelDownload.verifyModel({ rootDir, manifest });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.equal((await imageModelDownload.verifyModel({ rootDir, manifest: safetyManifest })).ok, true);
  await app.whenReady();
  const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');

  // A normal web tab (default session, no preload).
  await toolbar.executeJavaScript(`window.sovereign.navigate(${JSON.stringify(webUrl)})`, true);
  const web = await waitFor(async () => live().find(w => w.getURL() === webUrl), 'web tab');
  await waitFor(async () => !web.isLoading() && await web.executeJavaScript('document.title === "web tab"'), 'web tab loaded');
  assert.equal(await web.executeJavaScript('typeof window.sovereign'), 'undefined');

  // Other pages never get the image engine API.
  assert.equal(await toolbar.executeJavaScript('typeof window.sovereign.imageEngine'), 'undefined');
  await toolbar.executeJavaScript('window.sovereign.navigate("sovereign://ask/")', true);
  const ask = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://ask/') && !w.getURL().includes('sidebar')), 'ask tab');
  await waitFor(() => ask.executeJavaScript('Boolean(window.sovereign)'), 'ask api');
  assert.equal(await ask.executeJavaScript('typeof window.sovereign.imageEngine'), 'undefined');
  await toolbar.executeJavaScript('window.sovereign.openSettings()', true);
  const settings = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://settings/')), 'settings tab');
  await waitFor(() => settings.executeJavaScript('Boolean(window.sovereign)'), 'settings api');
  assert.equal(await settings.executeJavaScript('typeof window.sovereign.imageEngine'), 'undefined');

  // Before any prepare, no token works, even one in the right format.
  openImagePage();
  let page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
  await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine)'), 'image api');
  assert.equal((await status(url('0'.repeat(32), ENGINE_FILES[0]))).status, 403);

  // The image page gets one random token per engine file.
  const prepare = () => page.executeJavaScript('window.sovereign.imageEngine.prepare()');
  let prepared = await prepare();
  assert.equal(prepared.status, 'ready', JSON.stringify(prepared));
  assert.equal(prepared.token, undefined, 'no shared token any more');
  assert.deepEqual(Object.keys(prepared.tokens).sort(), [...ENGINE_FILES].sort());
  for (const token of Object.values(prepared.tokens)) assert.match(token, TOKEN_PATTERN);
  assert.equal(new Set(Object.values(prepared.tokens)).size, ENGINE_FILES.length);

  // The image tab runs in its own session; every other page is in the default session.
  assert.equal(page.session, session.fromPartition(IMAGE_PARTITION, { cache: false }));
  for (const other of [toolbar, ask, settings, web]) assert.notEqual(other.session, page.session);
  assert.equal(ask.session, session.defaultSession);

  // Other pages can't reach the route even with a valid token, and the token stays unused.
  const merges = 'tokenizer/merges.txt';
  const valid = url(prepared.tokens[merges], merges);
  const tryRead = `fetch(${JSON.stringify(valid)}, { cache: 'no-store' }).then(r => r.ok ? 'read:' + r.status : 'status:' + r.status, e => 'refused:' + e.name)`;
  for (const [label, contents] of [['Ask', ask], ['Settings', settings], ['web tab', web], ['toolbar', toolbar]]) {
    const outcome = await contents.executeJavaScript(tryRead);
    assert(!outcome.startsWith('read:'), `${label} must not read the route: ${outcome}`);
  }
  assert.equal((await net.fetch(valid)).status, 404, 'default session has no image-model route');
  assert.equal((await net.fetch('sovereign://image/')).status, 404, 'default session has no image page');
  assert.equal((await net.fetch('sovereign://image/image/image-worker.mjs')).status, 404);
  const afterOthers = await status(valid);
  assert.equal(afterOthers.status, 200, 'token unused: no other page reached the route');
  assert.deepEqual(afterOthers.body, content[merges]);
  // And the image session serves nothing but the image page and the route.
  for (const other of ['sovereign://ask/', 'sovereign://settings/', 'sovereign://newtab/']) assert.equal((await status(other)).status, 404, other);
  prepared = await prepare();

  // The image page itself can read a file once (CORS allows only sovereign://image).
  const vocab = 'tokenizer/vocab.json';
  const firstRead = await page.executeJavaScript(`fetch(${JSON.stringify(url(prepared.tokens[vocab], vocab))}).then(r => r.text())`);
  assert.equal(firstRead, content[vocab].toString());
  // Single-use: the same URL again is refused.
  assert.equal((await status(url(prepared.tokens[vocab], vocab))).status, 403);
  const again = await page.executeJavaScript(`fetch(${JSON.stringify(url(prepared.tokens[vocab], vocab))}).then(r => r.status, e => 'refused:' + e.name)`);
  assert(again === 403 || String(again).startsWith('refused:'), `page replay: ${again}`);

  // Each other file opens once with its own token, and its content is the pinned file.
  for (const file of ENGINE_FILES.filter(f => f !== vocab)) {
    const first = await status(url(prepared.tokens[file], file));
    assert.equal(first.status, 200, file);
    assert.deepEqual(first.body, allFiles[file]);
    assert.equal((await status(url(prepared.tokens[file], file))).status, 403, `${file} replay`);
  }

  // Bound to one file: another file, a non-engine manifest file, verified.json, traversal: refused,
  // and the attempt burns the token.
  const unet = 'unet/model.onnx';
  for (const wrong of ['text_encoder/model.onnx', 'SHA256SUMS', 'verified-looking.json', 'verified.json', 'unet/model.onnx.part', 'unet%2Fmodel.onnx%00']) {
    prepared = await prepare();
    assert.equal((await status(url(prepared.tokens[unet], wrong))).status, 403, wrong);
    assert.equal((await status(url(prepared.tokens[unet], unet))).status, 403, `${wrong}: token burnt`);
  }
  // The classifier's token opens only its engine file, never its other pinned files.
  const safetyFile = 'safety/model.onnx';
  for (const wrong of ['safety/LICENSE', 'safety/SHA256SUMS', 'safety/verified.json', 'safety/', 'safety/../unet/model.onnx']) {
    prepared = await prepare();
    assert.equal((await status(url(prepared.tokens[safetyFile], wrong))).status, 403, wrong);
  }
  // Dot segments are resolved by the URL parser before the route sees them, so traversal can't
  // step outside the token's file either. A fresh token for each, so no refusal is just a burnt token.
  for (const escape of ['../verified.json', '../../verified.json', '%2e%2e/%2e%2e/verified.json', `../${REV}/verified.json`,
    `../${OTHER_REV}/${unet}`, `%2e%2e/${OTHER_REV}/${unet}`, `..%2F${OTHER_REV}%2F${unet.replace('/', '%2F')}`, `../../${OTHER_REV}/${unet}`]) {
    prepared = await prepare();
    assert.equal((await status(url(prepared.tokens[unet], escape))).status, 403, escape);
  }
  // A query string or a non-GET request is refused and burns the token too.
  prepared = await prepare();
  assert.equal((await status(`${url(prepared.tokens[unet], unet)}?x=1`)).status, 403);
  assert.equal((await status(url(prepared.tokens[unet], unet))).status, 403);
  assert.equal((await status(url(prepared.tokens[vocab], vocab), { method: 'POST', body: 'x' })).status, 403);
  assert.equal((await status(url(prepared.tokens[vocab], vocab))).status, 403);

  // A new prepare revokes all earlier tokens.
  const older = await prepare();
  const newer = await prepare();
  assert.equal((await status(url(older.tokens[unet], unet))).status, 403, 'older token revoked');
  assert.equal((await status(url(newer.tokens[unet], unet))).status, 200);

  // Reloading the image page revokes its tokens.
  prepared = await prepare();
  page.reload();
  await waitFor(async () => !page.isLoading() && await page.executeJavaScript('document.body?.dataset.imageState === "idle"'), 'image page reloaded');
  assert.equal((await status(url(prepared.tokens[unet], unet))).status, 403, 'revoked on reload');

  // Closing the image tab revokes its tokens; a reopened tab doesn't bring them back.
  prepared = await prepare();
  // The image tab is the active tab: close it as a user does (File → Close Tab).
  require('electron').Menu.getApplicationMenu().items.find(item => item.label === 'File').submenu.items.find(item => item.label === 'Close Tab').click();
  await waitFor(async () => !live().some(w => w.getURL().startsWith('sovereign://image/')), 'image tab closed');
  assert.equal((await status(url(prepared.tokens[unet], unet))).status, 403, 'no image tab');
  openImagePage();
  page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page again');
  await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine)'), 'image api again');
  assert.equal((await status(url(prepared.tokens[unet], unet))).status, 403, 'revoked on close');

  console.log('image-route tests passed');
  server.close();
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(0);
}

main().catch(error => {
  console.error(error);
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(1);
});
