// W1: probe the real image worker and page in Online mode. No app instrumentation.
// Run this same test in an OUTSIDE-REPO scratch copy with relaxed IMAGE_PAGE_CSP
// and SOVEREIGN_W1_CONTROL=1. Control exit 1 with RECEIPT_GAP is evidence, not a pass.
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { makeImageFixtureProfile, delay, waitFor, openImagePage } = require('../fixtures/image-fixture-profile');
const fixture = makeImageFixtureProfile('image-worker-net', { networkMode: 'online' });
const { app, webContents } = require('electron');
const control = process.env.SOVEREIGN_W1_CONTROL === '1';
const servers = new Set();
let page;
const results = [];

async function localServer() {
  const sockets = new Set(), requests = [];
  let connections = 0;
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Connection': 'close', 'Content-Type': 'text/javascript' });
    res.end(req.url === '/w-import' ? 'export const probe = true;' : 'W1 local probe');
  });
  server.on('connection', socket => {
    connections++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  server.on('clientError', (_error, socket) => socket.destroy()); // Includes TLS on this HTTP listener.
  server.on('upgrade', (req, socket) => {
    requests.push(req.url);
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const item = {
    port: server.address().port,
    snapshot: () => ({ connections, requests: [...requests] }),
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(resolve));
      servers.delete(item);
    }
  };
  servers.add(item);
  return item;
}

// Serialized and evaluated inside the target, including the actual dedicated worker.
async function probe(url) {
  const violations = [];
  const onViolation = e => violations.push({ blockedURI: e.blockedURI, directive: e.effectiveDirective });
  self.addEventListener('securitypolicyviolation', onViolation);
  let result;
  try {
    if (url.endsWith('/w-import')) {
      await import(url);
      result = { rejected: false };
    } else if (url.startsWith('ws:')) {
      result = await new Promise(resolve => {
        const ws = new WebSocket(url);
        const timer = setTimeout(() => { ws.close(); resolve({ timeout: true }); }, 2000);
        ws.onopen = () => { clearTimeout(timer); ws.close(); resolve({ rejected: false }); };
        ws.onerror = () => { clearTimeout(timer); resolve({ rejected: true }); };
      });
    } else {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      result = { rejected: false, status: response.status };
      await response.arrayBuffer();
    }
  } catch (error) {
    result = { rejected: true, error: String(error), timeout: error.name === 'TimeoutError' };
  }
  await new Promise(resolve => setTimeout(resolve, 100));
  self.removeEventListener('securitypolicyviolation', onViolation);
  return { ...result, violations };
}

async function main() {
  require('../../src/main');
  assert.equal((await fixture.verify()).ok, true);
  await app.whenReady();
  const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
  const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar ready');
  assert.equal((await toolbar.executeJavaScript('window.sovereign.network.getState()')).mode, 'online');
  openImagePage();
  page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
  const pg = code => page.executeJavaScript(code, true);
  await waitFor(() => pg('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'page ready');
  page.debugger.attach('1.3');
  let workerSession;
  const cdpEvents = [];
  page.debugger.on('message', (_event, method, params, sessionId) => {
    if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'worker' && params.targetInfo.url.endsWith('/image/image-worker.mjs')) {
      workerSession = params.sessionId;
    }
    if (method === 'Log.entryAdded' || method === 'Network.loadingFailed' || method === 'Audits.issueAdded') {
      cdpEvents.push({ method, params, sessionId });
    }
  });
  await page.debugger.sendCommand('Log.enable');
  await page.debugger.sendCommand('Network.enable');
  await page.debugger.sendCommand('Audits.enable');
  await page.debugger.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const receipts = require('../../src/privacy-receipt');
  for (const target of ['worker', 'page']) {
    for (const kind of ['http', 'https', 'ws', ...(target === 'worker' ? ['import'] : []), 'tokenless', 'other-page']) {
      const server = await localServer();
      const url = kind === 'tokenless' ? 'sovereign://image-model/unet/model.onnx'
        : kind === 'other-page' ? 'sovereign://settings/'
          : `${kind === 'import' ? 'http' : kind}://127.0.0.1:${server.port}/w-${kind}`;
      const previous = receipts.getReceipts()[0]?.id;
      await pg(`document.body.dataset.imageEngine = JSON.stringify({stepDelayMs: 1500});
        document.querySelector('#image-prompt').value = 'a lighthouse at sunset, watercolour';
        document.querySelector('#image-steps').value = '4';
        document.querySelector('#image-seed').value = '42';
        document.querySelector('#image-generate').click(); true`);
      await waitFor(() => pg('document.querySelector("#image-progress").textContent.startsWith("Step 1 of")'), 'generation open', 60000, 20);
      await waitFor(async () => workerSession, 'real image worker');
      if (target === 'worker') {
        await page.debugger.sendCommand('Network.enable', {}, workerSession);
        await page.debugger.sendCommand('Log.enable', {}, workerSession);
      }
      const start = cdpEvents.length;
      const evaluated = await page.debugger.sendCommand('Runtime.evaluate', {
        expression: `(${probe.toString()})(${JSON.stringify(url)})`, awaitPromise: true, returnByValue: true
      }, target === 'worker' ? workerSession : undefined);
      assert.equal(evaluated.exceptionDetails, undefined, JSON.stringify(evaluated.exceptionDetails));
      const outcome = evaluated.result.value;
      assert.ok(outcome, 'probe returned evidence');
      assert.notEqual(await pg('document.body.dataset.imageState'), 'idle', 'probe stayed inside generation');
      await waitFor(() => pg('document.body.dataset.imageState === "idle"'), 'generation done', 60000);
      assert.equal(await pg('document.querySelector("#image-progress").textContent'), 'Done');
      const receipt = receipts.getReceipts()[0];
      assert.equal(receipt.type, 'image-generation');
      assert.notEqual(receipt.id, previous, 'new generation receipt');
      const row = receipt.entries.find(e => e.whatWasSent.startsWith('Network requests during this generation:'));
      const count = Number(row?.whatWasSent.match(/generation: (\d+)/)?.[1]);
      assert.ok(Number.isInteger(count), 'receipt contains numeric count');
      const events = cdpEvents.slice(start);
      const csp = outcome.violations.some(v => ['connect-src', 'script-src', 'script-src-elem'].includes(v.directive)) || events.some(e =>
        e.params.blockedReason === 'csp' || (e.params.entry?.source === 'security' && e.params.entry.text.includes(url) && /Content Security Policy/i.test(e.params.entry.text)));
      const seen = server.snapshot();
      const network = ['http', 'https', 'ws', 'import'].includes(kind);
      const blocked = outcome.rejected && !outcome.timeout && csp && seen.connections === 0;
      const counted = seen.connections > 0 && count >= 1;
      const passed = network ? (control ? counted : blocked || counted)
        : (outcome.rejected && !outcome.timeout) || [403, 404].includes(outcome.status);
      const result = { target, kind, url, outcome, csp, server: seen, receiptCount: count, blocked, counted, passed };
      results.push(result);
      console.log('W1_PROBE ' + JSON.stringify(result));
      await server.close();
    }
  }
  const gaps = results.filter(r => ['http', 'https', 'ws', 'import'].includes(r.kind) && r.server.connections > 0 && !r.counted);
  console.log('W1_RESULT ' + JSON.stringify({ control, gaps: gaps.map(r => `${r.target}/${r.kind}`), passed: results.every(r => r.passed) }));
  if (control) assert.ok(results.filter(r => ['http', 'https', 'ws', 'import'].includes(r.kind)).every(r => r.server.connections > 0), 'control must reach server for every network probe');
  assert.equal(gaps.length, 0, 'RECEIPT_GAP: server saw an uncounted image request');
  assert.ok(results.every(r => r.passed), 'every probe blocked or counted; local routes refused');
}

async function finish(code) {
  for (const server of [...servers]) await server.close();
  if (page && !page.isDestroyed() && page.debugger.isAttached()) page.debugger.detach();
  fixture.cleanup();
  app.exit(code);
}
const watchdog = setTimeout(() => { console.error('W1 watchdog timeout'); finish(1); }, 240000);
main().then(() => { clearTimeout(watchdog); return finish(0); }).catch(error => {
  clearTimeout(watchdog);
  console.error(error);
  finish(1);
});
