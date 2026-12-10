// Fixture-only transport, verified route and real Chromium IndexedDB/WebLLM cache probe.
// Run only in the approved heavy-lock slot. No GPU inference or real model download.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { app, BrowserWindow, protocol, session } = require('electron');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { fixture } = require('../fixtures/text-model');
const { createTextModelService } = require('../../src/text-model-service');
const { safeFetch } = require('../../src/safe-fetch');
const { modelDir } = require('../../src/text-model-download');
const receipts = require('../../src/privacy-receipt');
const { TEXT } = require('../../src/text-model-strings');
const { buildSync } = require('esbuild');
const profile = require('node:fs').realpathSync(makeTempDir('sovereign-text-electron-'));
app.setPath('userData', profile);
protocol.registerSchemesAsPrivileged([{ scheme: 'sovereign', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
let win, server, offline = false, requests = 0, external = 0, state;
const { manifest, payloads } = fixture();
async function main() {
  server = http.createServer((req, res) => {
    requests++;
    const name = req.url.split('/').pop().split('?')[0];
    if (name === 'params_shard_0.bin') { res.writeHead(302, { location: 'https://cdn.example.com/shard?signature=SECRET' }); res.end(); return; }
    const bytes = payloads[name === 'shard' ? 'params_shard_0.bin' : name];
    res.writeHead(bytes ? 200 : 404, { 'content-length': bytes?.length || 0 }); res.end(bytes);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  // Only the injected test transport maps pinned public URLs to the tiny local HTTP server.
  const transport = ({ url, headers, signal }) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: new URL(url).pathname + new URL(url).search, headers, signal }, body => resolve({ status: body.statusCode, headers: body.headers, body }));
    req.on('error', reject); req.end();
  });
  const service = createTextModelService({ manifest, rootDir: profile, freeBytes: async () => 1e10, isOffline: () => offline,
    fetchFile: async (url, opts) => (await safeFetch(url, { ...opts, transport, resolve: async () => [{ address: '93.184.216.34', family: 4 }] })).response,
    receipt: () => { const r = receipts.createReceipt({ type: 'text-model-setup', label: TEXT.purpose }); return row => receipts.addEntry(r.id, row); }, onState: value => { state = value; } });
  offline = true; await service.start(); assert.equal(requests, 0);
  assert.equal(receipts.getReceipts()[0].entries[0].category, 'blocked');
  offline = false; await service.start(); assert.equal(state.cached, true);
  const download = receipts.getReceipts()[0];
  assert.equal(download.entries.filter(e => e.category === 'model-download').length, requests);
  assert.equal(download.droppedEntries, 0); assert(download.entries.length < 120);
  assert(!JSON.stringify(download).includes('SECRET'));
  offline = true; const before = requests; assert(await service.check());
  await app.whenReady();
  const ses = session.fromPartition('text-model-fixture');
  ses.webRequest.onBeforeRequest((details, callback) => { if (/^https?:/.test(details.url)) { external++; callback({ cancel: true }); } else callback({}); });
  ses.protocol.handle('sovereign', request => new URL(request.url).hostname === 'fixture' ? new Response('<!doctype html><title>Text model fixture</title>', { headers: { 'Content-Type': 'text/html' } }) : service.serve(request));
  win = new BrowserWindow({ show: false, webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL('sovereign://fixture/');
  const built = buildSync({ stdin: { contents: "import {hasModelInCache} from '@mlc-ai/web-llm'; import {clearTextModelCache} from './src/ai/text-model-cache.js'; window.probe = {hasModelInCache, clearTextModelCache};", resolveDir: path.resolve(__dirname, '../..') }, bundle: true, write: false, platform: 'browser', format: 'iife' });
  await win.webContents.executeJavaScript(built.outputFiles[0].text);
  const evaluate = expression => win.webContents.executeJavaScript(expression);
  const a = await service.prepare(1);
  await evaluate(`window.recordA = ${JSON.stringify(a)}; window.configA = {cacheBackend:'indexeddb',model_list:[recordA]};`);
  assert.equal(await evaluate('probe.hasModelInCache(recordA.model_id, configA)'), false);
  // Populate the exact schema used by the locked runtime, then ask WebLLM itself.
  await evaluate(`(async () => {
    const open = indexedDB.open('webllm/model', 1);
    const db = await new Promise((resolve,reject) => { open.onsuccess=()=>resolve(open.result); open.onerror=()=>reject(open.error); });
    for (const file of ['tensor-cache.json','params_shard_0.bin']) {
      const url = new URL(file,recordA.model).href;
      const response = await fetch(url); if (!response.ok) throw Error('route refused');
      const data = file.endsWith('.json') ? await response.json() : await response.arrayBuffer();
      await new Promise((resolve,reject) => { const tx=db.transaction('urls','readwrite'); tx.objectStore('urls').put({url,data}); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error); });
    }
    db.close();
  })()`);
  assert.equal(await evaluate('probe.hasModelInCache(recordA.model_id, configA)'), true);
  const b = await service.prepare(1); assert.notEqual(a.model, b.model);
  await evaluate(`window.recordB = ${JSON.stringify(b)}; window.configB={cacheBackend:'indexeddb',model_list:[recordB]};`);
  assert.equal(await evaluate('probe.hasModelInCache(recordB.model_id, configB)'), false, 'old cache cannot satisfy new load');
  await evaluate('probe.clearTextModelCache({activeBases:[recordB.model]})');
  assert.equal(await evaluate('probe.hasModelInCache(recordA.model_id, configA)'), false);
  assert.equal((await service.serve(new Request(new URL('tokenizer.json', a.model)))).status, 403);
  const shard = path.join(modelDir(profile, manifest), 'params_shard_0.bin');
  await fs.writeFile(shard, Buffer.alloc(12));
  assert.equal((await service.serve(new Request(new URL('params_shard_0.bin', b.model)))).status, 409);
  await assert.rejects(service.prepare(2));
  assert.equal(requests, before, 'Offline checks and routes sent no HTTP'); assert.equal(external, 0);
  console.log('TEXT_MODEL_FIXTURE_PASS');
}
async function finish(code) {
  win?.destroy();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  app.exit(code);
}
const watchdog = setTimeout(() => { console.error('text model fixture timeout'); finish(1); }, 90000);
main().then(() => { clearTimeout(watchdog); return finish(0); }).catch(error => { clearTimeout(watchdog); console.error(error); finish(1); });
