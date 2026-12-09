// Phase 3b: image model download from Settings. Click-only, Offline refused, receipted per
// request, SHA-256 verified, Cancel/Offline keep a partial file that Resume continues, Delete.
// Phase 3d (E10): one click downloads the safety classifier (its own pinned repo, first) and the
// image model, under one receipt; Delete removes both; a profile with only the image model gets a
// "Download the safety check" step that fetches only the classifier.
process.env.SOVEREIGN_TEST_NETWORK_MODE = 'online';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { makeTempDir } = require('../fixtures/temp-dirs');
const zlib = require('node:zlib');
const { app, webContents } = require('electron');

const profile = makeTempDir('sovereign-image-model-');
fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({
  ai: { autoDownloadModel: false, setupNoticeSeen: true }, startup: { continueWhereLeftOff: false }, session: { windows: [] }
}));
process.env.SOVEREIGN_USER_DATA_DIR = profile;
process.env.SOVEREIGN_TEST_DNS = JSON.stringify(Object.fromEntries(['hf.test', 'cdn.hf.test'].map(host => [host, { address: '93.184.216.34', connect: '127.0.0.1' }])));

const REV = 'abcdef0123456789abcdef0123456789abcdef01';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const content = {
  'LICENSE.md': Buffer.from('Fixture licence\n'),
  'small.txt': Buffer.from('small fixture file\n'),
  'big/model.bin': crypto.randomBytes(2 * 1024 * 1024)
};
content.SHA256SUMS = Buffer.from(Object.entries(content).map(([p, b]) => `${sha(b)}  ${p}`).join('\n') + '\n');
const order = ['SHA256SUMS', 'LICENSE.md', 'small.txt', 'big/model.bin'];
// The safety classifier's fixture repo (Phase 3d).
const SAFETY_REV = '0123456789abcdef0123456789abcdef01234567';
const safetyContent = { LICENSE: Buffer.from('Fixture Apache licence\n'), 'model.onnx': crypto.randomBytes(64 * 1024) };
safetyContent.SHA256SUMS = Buffer.from(Object.entries(safetyContent).map(([p, b]) => `${sha(b)}  ${p}`).join('\n') + '\n');
const safetyOrder = ['SHA256SUMS', 'LICENSE', 'model.onnx'];

const requests = [];
const server = { corrupt: false, slow: false, compressed: 0 };
const httpServer = http.createServer((req, res) => {
  const port = httpServer.address().port;
  requests.push({ host: req.headers.host, url: req.url, headers: { ...req.headers } });
  const prefix = `/test/model/resolve/${REV}/`;
  let relative = '';
  const safetyPrefix = `/test/safety/resolve/${SAFETY_REV}/`;
  if (req.url.startsWith(safetyPrefix)) {
    const body = safetyContent[decodeURIComponent(req.url.slice(safetyPrefix.length))];
    if (!body) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': body.length });
    return res.end(body);
  }
  if (req.url.startsWith(prefix)) relative = decodeURIComponent(req.url.slice(prefix.length));
  if (relative === 'big/model.bin') { res.writeHead(302, { location: `http://cdn.hf.test:${port}/blob/model.bin?sig=SECRET&xip=hint` }); return res.end(); }
  if (req.url.startsWith('/blob/model.bin')) relative = 'big/model.bin';
  if (!content[relative]) { res.writeHead(404); return res.end(); }
  let body = content[relative];
  if (server.corrupt && relative === 'small.txt') body = Buffer.alloc(body.length, 120);
  const range = /^bytes=(\d+)-$/.exec(req.headers.range || '');
  const headers = { 'content-type': 'application/octet-stream' };
  let status = 200;
  if (range) {
    const start = Number(range[1]);
    headers['content-range'] = `bytes ${start}-${body.length - 1}/${body.length}`;
    body = body.subarray(start);
    status = 206;
  }
  // Like Hugging Face: compress whenever the client accepts it (the downloader must ask for identity).
  const accepted = String(req.headers['accept-encoding'] || '');
  if (/\b(br|gzip)\b/.test(accepted)) {
    const br = /\bbr\b/.test(accepted);
    body = br ? zlib.brotliCompressSync(body) : zlib.gzipSync(body);
    headers['content-encoding'] = br ? 'br' : 'gzip';
    server.compressed++;
  }
  headers['content-length'] = body.length;
  res.writeHead(status, headers);
  if (!server.slow || relative !== 'big/model.bin') return res.end(body);
  let sent = 0;
  const timer = setInterval(() => {
    if (res.destroyed) return clearInterval(timer);
    const chunk = body.subarray(sent, sent + 32 * 1024);
    sent += chunk.length;
    res.write(chunk);
    if (sent >= body.length) { clearInterval(timer); res.end(); }
  }, 40);
  res.on('close', () => clearInterval(timer));
});

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(fn, label, ms = 30000) {
  const started = Date.now();
  while (Date.now() - started < ms) { const value = await fn().catch(() => null); if (value) return value; await delay(100); }
  throw new Error(`Timed out waiting for ${label}`);
}
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());

async function main() {
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  const port = httpServer.address().port;
  const manifestFile = path.join(profile, 'fixture-manifest.json');
  fs.writeFileSync(manifestFile, JSON.stringify({
    repo: 'test/model', revision: REV, modelId: 'fixture-image-model', name: 'Fixture model',
    baseUrl: `http://hf.test:${port}/test/model/resolve/${REV}/`,
    files: order.map(p => ({ path: p, bytes: content[p].length, sha256: sha(content[p]) }))
  }));
  process.env.SOVEREIGN_TEST_IMAGE_MANIFEST = manifestFile;
  const safetyManifestFile = path.join(profile, 'fixture-safety-manifest.json');
  fs.writeFileSync(safetyManifestFile, JSON.stringify({
    repo: 'test/safety', revision: SAFETY_REV, modelId: 'fixture-safety-model', name: 'Fixture safety model', engineFile: 'model.onnx',
    baseUrl: `http://hf.test:${port}/test/safety/resolve/${SAFETY_REV}/`,
    files: safetyOrder.map(p => ({ path: p, bytes: safetyContent[p].length, sha256: sha(safetyContent[p]) }))
  }));
  process.env.SOVEREIGN_TEST_SAFETY_MANIFEST = safetyManifestFile;
  const safetyDir = path.join(profile, 'image-models', 'fixture-safety-model', SAFETY_REV);
  process.env.SOVEREIGN_TEST_FREE_BYTES = String(100e9);
  const modelDir = path.join(profile, 'image-models', 'fixture-image-model', REV);

  require('../../src/main');
  await app.whenReady();
  const chrome = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => chrome.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');
  const ui = code => chrome.executeJavaScript(code, true);
  await ui('window.sovereign.openSettings()');
  const settings = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://settings')), 'settings');
  await waitFor(() => settings.executeJavaScript("Boolean(document.querySelector('#image-model-download')) && Boolean(window.sovereign?.imageModel)"), 'settings card');
  const st = code => settings.executeJavaScript(code, true);
  const state = () => st('window.sovereign.imageModel.getState()');
  const click = id => st(`document.querySelector('${id}').click()`);
  const card = () => st(`({ text: document.querySelector('#image-model-section').innerText, status: document.querySelector('#image-model-status').textContent,
    download: document.querySelector('#image-model-download').hidden ? '' : document.querySelector('#image-model-download').textContent,
    cancel: !document.querySelector('#image-model-cancel').hidden, del: !document.querySelector('#image-model-delete').hidden,
    links: document.querySelectorAll('#image-model-section a').length, aup: document.querySelector('#image-model-aup').value,
    help: document.querySelector('#image-model-download-help').textContent })`);
  const imageReceipts = async () => (await ui('window.sovereign.privacy.getReceipts()')).filter(r => r.type === 'image-model-setup');
  const setMode = mode => ui(`window.sovereign.network.setMode('${mode}', { confirmed: true })`);
  // Requests the state in a tight loop (4 at a time) while a stop happens. Every snapshot that is no
  // longer downloading must already carry the stop message, never the old "Downloading…" text.
  async function watchStop(trigger, expected) {
    const seen = [];
    const triggered = trigger();
    const until = Date.now() + 8000;
    while (Date.now() < until) {
      const batch = await Promise.all([state(), state(), state(), state()]);
      seen.push(...batch.map(s => ({ status: s.status, message: s.message })));
      if (batch.some(s => s.status !== 'downloading' && expected.test(s.message))) break;
    }
    await triggered;
    const stopped = seen.filter(s => s.status !== 'downloading');
    assert(stopped.length > 0, `the stop was seen: ${JSON.stringify(seen.slice(-3))}`);
    for (const s of stopped) assert.doesNotMatch(s.message, /^Downloading/, `stale message after stop: ${JSON.stringify(s)}`);
    assert.match(stopped[0].message, expected);
    return seen.length;
  }

  // (a) Opening Settings sends nothing; the card shows the licence terms with no external links.
  await delay(1500);
  assert.deepEqual(requests, [], 'no request before the click');
  let view = await card();
  assert.match(view.text, /Powered by Stability AI\./);
  assert.match(view.text, /Used under the Stability AI Community License for research and non-commercial purposes\./);
  assert.match(view.text, /Safety check: Falconsai NSFW image detection, Apache-2\.0, 172 MB\./);
  assert.equal(view.download, 'Accept licence and download');
  assert.equal(view.help, 'Downloads only when you click Accept licence and download. Each request is listed in the Privacy Receipt. Not available while Offline.');
  assert.equal(view.links, 0, 'no clickable links on the card');
  assert.equal(view.aup, 'https://stability.ai/use-policy');
  assert.equal((await state()).status, 'absent');
  await click('#image-model-show-licence');
  await waitFor(async () => /Stability AI Community License/i.test(await st("document.querySelector('#image-model-licence').textContent")) && !(await st("document.querySelector('#image-model-licence').hidden")), 'bundled licence shown');
  await click('#image-model-show-notice');
  await waitFor(async () => /This Stability AI Model is licensed under the Stability AI Community License/.test(await st("document.querySelector('#image-model-notice').textContent")), 'bundled notice shown');
  assert.deepEqual(requests, [], 'showing the licence sends nothing');

  // (b) Offline: refused before any request; no receipt.
  await setMode('offline');
  await waitFor(async () => (await ui('window.sovereign.network.getState()')).offline, 'Offline');
  await click('#image-model-download');
  await waitFor(async () => /Image model download paused: Offline mode is on\./.test((await card()).status), 'offline message');
  await delay(500);
  assert.deepEqual(requests, [], 'nothing sent while Offline');
  assert.equal((await imageReceipts()).length, 0);
  await setMode('online');
  await waitFor(async () => !(await ui('window.sovereign.network.getState()')).offline, 'Online');

  // (g) Not enough disk: refused before any request.
  process.env.SOVEREIGN_TEST_FREE_BYTES = '1000';
  await click('#image-model-download');
  await waitFor(async () => /Not enough disk space: needs 1\.5 GB free/.test((await card()).status), 'disk message');
  assert.deepEqual(requests, []);
  process.env.SOVEREIGN_TEST_FREE_BYTES = String(100e9);

  // (d) A corrupted file is rejected and deleted.
  server.corrupt = true;
  await click('#image-model-download');
  await waitFor(async () => /failed its SHA-256 check and was deleted: small\.txt/.test((await card()).status), 'hash failure');
  assert.equal(fs.existsSync(path.join(modelDir, 'small.txt')), false);
  assert.equal(fs.existsSync(path.join(modelDir, 'small.txt.part')), false);
  assert((await imageReceipts()).some(r => r.entries.some(e => e.category === 'local-check' && /check failed: small\.txt/.test(e.whatWasSent))));
  server.corrupt = false;

  // (e) Cancel keeps the partial file; Resume asks for a Range; the model ends Ready.
  // Two starts at once (a double click) start one download: one receipt, one request per file.
  server.slow = true;
  const receiptsBeforeDouble = (await imageReceipts()).length;
  const requestsBeforeDouble = requests.length;
  await Promise.all([st('window.sovereign.imageModel.start()'), st('window.sovereign.imageModel.start()')]);
  await waitFor(async () => { const s = await state(); return s.currentFile === 'big/model.bin' && s.downloadedBytes > 300000; }, 'big file downloading');
  assert.equal((await card()).cancel, true);
  assert.equal((await imageReceipts()).length, receiptsBeforeDouble + 1, 'one receipt for a double start');
  const doubled = requests.slice(requestsBeforeDouble).map(r => r.url);
  assert.equal(doubled.length, new Set(doubled).size, `no file requested twice: ${JSON.stringify(doubled)}`);
  await watchStop(() => click('#image-model-cancel'), /^Paused\. Click Resume download to continue\.$/);
  await waitFor(async () => (await state()).status === 'partial', 'paused');
  const partSize = fs.statSync(path.join(modelDir, 'big', 'model.bin.part')).size;
  assert(partSize > 0 && partSize < content['big/model.bin'].length, String(partSize));
  view = await card();
  assert.equal(view.download, 'Resume download');
  assert.match(view.status, /Paused/);
  server.slow = false;
  const before = requests.length;
  await click('#image-model-download');
  await waitFor(async () => (await state()).status === 'ready', 'ready after resume');
  const resumed = requests.slice(before).find(r => r.url.startsWith('/blob/model.bin'));
  assert(resumed && /^bytes=\d+-$/.test(resumed.headers.range || ''), 'resume uses a Range request');
  assert(Number(/bytes=(\d+)-/.exec(resumed.headers.range)[1]) >= partSize);
  for (const [relative, bytes] of Object.entries(content)) assert.deepEqual(fs.readFileSync(path.join(modelDir, ...relative.split('/'))), bytes, relative);
  for (const [relative, bytes] of Object.entries(safetyContent)) assert.deepEqual(fs.readFileSync(path.join(safetyDir, relative)), bytes, `safety ${relative}`);
  view = await card();
  assert.match(view.status, /Ready: 7 files verified \(SHA-256\)\./);
  assert.equal(view.download, '');
  assert.equal(view.del, true);

  // B1: each verified file's size and modified time are recorded.
  const record = JSON.parse(fs.readFileSync(path.join(modelDir, 'verified.json'), 'utf8'));
  assert.equal(record.complete, true);
  assert.equal(record.revision, REV);
  for (const relative of order) {
    const stat = fs.statSync(path.join(modelDir, ...relative.split('/')));
    assert.equal(record.files[relative].bytes, stat.size, relative);
    assert.equal(record.files[relative].mtimeMs, stat.mtimeMs, relative);
    assert.equal(record.files[relative].sha256, sha(content[relative]), relative);
  }

  // (c) Receipt rows: one per request, the redirect hop without its query, resume note, local checks.
  const receiptsNow = await imageReceipts();
  const entries = receiptsNow.flatMap(r => r.entries);
  assert(receiptsNow.every(r => r.label === 'Image model and safety check download' && r.query === ''));
  assert(entries.some(e => e.category === 'model-download' && e.host === `hf.test:${port}` && e.whatWasSent === 'model file request – no prompt, image or page content sent'));
  assert(entries.some(e => e.category === 'model-download' && e.host === `cdn.hf.test:${port}` && e.url === `http://cdn.hf.test:${port}/blob/model.bin` && / \(redirect from hf\.test:\d+\)/.test(e.whatWasSent)));
  assert(entries.some(e => / \(resume from byte \d+\)/.test(e.whatWasSent)));
  assert(entries.filter(e => e.category === 'local-check' && /SHA-256 check passed/.test(e.whatWasSent)).length >= 4);
  assert(entries.filter(e => e.category === 'local-check').every(e => e.host === 'this device' && e.url === ''));
  assert.equal(JSON.stringify(receiptsNow).includes('SECRET'), false, 'signed query not stored');
  assert(receiptsNow.every(r => r.cloudAi.ok));
  for (const request of requests) assert.equal(Object.keys(request.headers).some(h => /^(cookie|authorization)$/i.test(h)), false);
  for (const request of requests) assert.equal(request.headers['accept-encoding'], 'identity', `uncompressed request: ${request.url}`);
  assert.equal(server.compressed, 0, 'no compressed reply was needed');
  // Every request was a model file at a pinned revision or its redirect target; the classifier
  // came first, once.
  for (const request of requests) {
    assert(request.url.startsWith(`/test/model/resolve/${REV}/`) || request.url.startsWith(`/test/safety/resolve/${SAFETY_REV}/`) || request.url.startsWith('/blob/model.bin'), request.url);
  }
  assert.equal(requests[0].url, `/test/safety/resolve/${SAFETY_REV}/SHA256SUMS`, 'the classifier is downloaded first');
  assert.equal(requests.filter(r => r.url.startsWith('/test/safety/')).length, safetyOrder.length, 'each classifier file requested once');

  // (h) Delete removes everything.
  await click('#image-model-delete');
  await waitFor(async () => (await state()).status === 'absent', 'deleted');
  assert.equal(fs.existsSync(path.join(profile, 'image-models', 'fixture-image-model')), false);
  assert.equal(fs.existsSync(path.join(profile, 'image-models', 'fixture-safety-model')), false, 'classifier deleted too');

  // (f) Switching Offline mid-download stops it and keeps the partial file; nothing more is sent.
  server.slow = true;
  await click('#image-model-download');
  await waitFor(async () => { const s = await state(); return s.currentFile === 'big/model.bin' && s.downloadedBytes > 300000; }, 'big file downloading again');
  await watchStop(() => setMode('offline'), /^Image model download paused: Offline mode is on\.$/);
  await waitFor(async () => (await state()).status === 'partial', 'paused by Offline');
  assert.match((await card()).status, /Image model download paused: Offline mode is on\./);
  const afterOffline = requests.length;
  await delay(1500);
  assert.equal(requests.length, afterOffline, 'no request after going Offline');
  assert(fs.existsSync(path.join(modelDir, 'big', 'model.bin.part')));
  server.slow = false;
  await setMode('online');
  await click('#image-model-download');
  await waitFor(async () => (await state()).status === 'ready', 'ready after Offline resume');

  // (i) E10: a profile from before 3d (image model only). Images refuse (image-safety.test.js);
  // Settings shows a separate step that downloads only the classifier.
  fs.rmSync(path.join(profile, 'image-models', 'fixture-safety-model'), { recursive: true, force: true });
  assert.equal((await state()).status, 'safety-missing');
  view = await card();
  assert.equal(view.status, "The image safety check isn't downloaded yet, so images can't be made.");
  assert.equal(view.download, 'Download the safety check');
  // The help line names the same button (Sandeep, 2026-12-05).
  assert.equal(view.help, 'Downloads the safety check (172 MB), which is needed before images can be made, only when you click Download the safety check. Each request is listed in the Privacy Receipt. Not available while Offline.');
  const beforeSafety = requests.length;
  const receiptsBeforeSafety = (await imageReceipts()).length;
  await click('#image-model-download');
  await waitFor(async () => (await state()).status === 'ready', 'ready after the safety step');
  const safetyRequests = requests.slice(beforeSafety).map(r => r.url);
  assert.deepEqual(safetyRequests, safetyOrder.map(p => `/test/safety/resolve/${SAFETY_REV}/${p}`), 'only the classifier files were requested');
  assert.equal((await imageReceipts()).length, receiptsBeforeSafety + 1);
  assert.equal((await imageReceipts()).at(-1).label, 'Image model and safety check download');
  assert.match((await card()).status, /Ready: 7 files verified \(SHA-256\)\./);
  assert.match((await card()).help, /^Downloads only when you click Accept licence and download\./, 'help line back to the usual text');

  console.log(JSON.stringify({ ok: true, requests: requests.length, receipts: (await imageReceipts()).length }));
  httpServer.close();
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(0);
}
main().catch(error => { console.error(error); httpServer.close(); app.exit(1); });
