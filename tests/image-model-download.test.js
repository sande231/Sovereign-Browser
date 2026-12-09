'use strict';
// Phase 3b: download, verify, resume and delete, against an in-memory fake server.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { makeTempDir } = require('./fixtures/temp-dirs');
const d = require('../src/image-model-download');

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const REV = '0123456789abcdef0123456789abcdef01234567';
const files = {
  'LICENSE.md': Buffer.from('licence text\n'),
  'sub/big.bin': crypto.randomBytes(300000)
};
const manifest = {
  repo: 'test/model', revision: REV, modelId: 'fixture-model',
  baseUrl: `https://hf.test/test/model/resolve/${REV}/`,
  files: Object.entries(files).map(([p, b]) => ({ path: p, bytes: b.length, sha256: sha(b) }))
};

// Fake transport: serves files, records requests, can corrupt, redirect, ignore ranges, stall.
function fakeServer(options = {}) {
  const log = [];
  const fetchFile = async (url, { headers = {}, signal, onHop }) => {
    if (signal?.aborted) throw signal.reason;
    const relative = decodeURIComponent(new URL(url).pathname.split(`/resolve/${REV}/`)[1]);
    log.push({ url, headers: { ...headers } });
    onHop({ url, index: 0, fromHost: '' });
    if (options.redirect) onHop({ url: `https://cdn.hf.test/blob/${relative}?sig=SECRET&xip=abc`, index: 1, fromHost: 'hf.test' });
    let body = Buffer.from(files[relative]);
    if (options.corrupt === relative) body = Buffer.from(body).fill(0);
    if (options.oversize === relative) body = Buffer.concat([body, Buffer.from('extra')]);
    const range = /^bytes=(\d+)-$/.exec(headers.range || '');
    let status = 200;
    const responseHeaders = new Headers();
    if (range && !options.ignoreRange) {
      const start = Number(range[1]);
      status = 206;
      responseHeaders.set('content-range', options.badRange ? `bytes 0-${body.length - 1}/${body.length}` : `bytes ${start}-${body.length - 1}/${body.length}`);
      body = body.subarray(start);
    }
    if (options.encoding) responseHeaders.set('content-encoding', options.encoding);
    responseHeaders.set('content-length', String(options.oversize === relative ? body.length - 5 : body.length));
    const cut = options.cutAfter?.[relative];
    let sent = 0;
    const stream = new ReadableStream({
      async pull(controller) {
        if (signal?.aborted) return controller.error(signal.reason);
        if (options.stall === relative && sent >= 1000) { await new Promise(r => setTimeout(r, 200)); if (signal?.aborted) return controller.error(signal.reason); return; }
        if (cut !== undefined && sent >= cut) return controller.close();
        if (sent >= body.length) return controller.close();
        const size = Math.min(1000, body.length - sent, cut !== undefined ? cut - sent : Infinity);
        controller.enqueue(new Uint8Array(body.subarray(sent, sent + size)));
        sent += size;
        if (options.abortAt && options.abortAt.path === relative && sent >= options.abortAt.bytes) options.abortAt.controller.abort(new d.ImageModelError('canceled', 'Canceled.'));
      }
    });
    return new Response(stream, { status, headers: responseHeaders });
  };
  return { fetchFile, log };
}

const tmp = () => makeTempDir('sovereign-image-model-dl-');
const run = (rootDir, server, extra = {}) => {
  const rows = [];
  const promise = d.downloadModel({
    rootDir, manifest, fetchFile: server.fetchFile, freeBytes: async () => extra.free ?? 1e12,
    isOffline: () => Boolean(extra.offline), signal: extra.signal || new AbortController().signal,
    onRow: row => rows.push(row), idleMs: extra.idleMs || 5000
  });
  return { promise, rows };
};
const finalPath = (root, rel) => path.join(d.modelDir(root, manifest), ...rel.split('/'));

async function main() {
  // Offline: refused before any request.
  {
    const root = tmp(); const server = fakeServer();
    await assert.rejects(run(root, server, { offline: true }).promise, error => error.code === 'offline' && /Offline mode is on/.test(error.message));
    assert.equal(server.log.length, 0);
  }
  // Not enough disk: refused before any request.
  {
    const root = tmp(); const server = fakeServer();
    await assert.rejects(run(root, server, { free: 1000 }).promise, error => error.code === 'disk' && /Not enough disk space/.test(error.message));
    assert.equal(server.log.length, 0);
  }
  // Happy path with a redirect: rows without query strings, local-check rows, record with size and mtime.
  {
    const root = tmp(); const server = fakeServer({ redirect: true });
    const { promise, rows } = run(root, server);
    const state = await promise;
    assert.equal(state.complete, true);
    for (const [rel, bytes] of Object.entries(files)) assert.deepEqual(fs.readFileSync(finalPath(root, rel)), bytes);
    assert.equal(JSON.stringify(rows).includes('SECRET'), false, 'no signed query in rows');
    assert.equal(JSON.stringify(rows).includes('xip'), false);
    assert(rows.some(r => r.category === 'model-download' && r.url === 'https://cdn.hf.test/blob/sub/big.bin' && /redirect from hf\.test/.test(r.whatWasSent)));
    assert(rows.some(r => r.category === 'model-download' && r.whatWasSent === d.REQUEST_TEXT));
    assert.equal(rows.filter(r => r.category === 'local-check' && /SHA-256 check passed/.test(r.whatWasSent)).length, 2);
    const record = JSON.parse(fs.readFileSync(path.join(d.modelDir(root, manifest), d.RECORD_FILE), 'utf8'));
    assert.equal(record.complete, true);
    const stat = fs.statSync(finalPath(root, 'sub/big.bin'));
    assert.equal(record.files['sub/big.bin'].bytes, stat.size);
    assert.equal(record.files['sub/big.bin'].mtimeMs, stat.mtimeMs);
    for (const entry of server.log) assert.equal(Object.keys(entry.headers).some(h => /cookie|authorization/i.test(h)), false);
    for (const entry of server.log) assert.equal(entry.headers['accept-encoding'], 'identity', 'model files are requested uncompressed');
    // A second run sends nothing.
    const again = run(root, server); await again.promise;
    assert.equal(server.log.length, 2);
    // A changed modified time makes the file unverified again (B1).
    fs.utimesSync(finalPath(root, 'sub/big.bin'), new Date(), new Date(Date.now() - 86400000));
    assert.equal((await d.inspect({ rootDir: root, manifest })).complete, false);
    // The next run re-hashes it in place: no request, verified again, new mtime recorded.
    const rehash = run(root, server);
    assert.equal((await rehash.promise).complete, true);
    assert.equal(server.log.length, 2, 'no download for a file that still matches');
    assert(rehash.rows.some(r => r.category === 'local-check' && /passed: sub\/big\.bin/.test(r.whatWasSent)));
    // A complete-sized file with wrong bytes is downloaded again.
    fs.writeFileSync(finalPath(root, 'sub/big.bin'), Buffer.alloc(files['sub/big.bin'].length));
    const redo = run(root, server);
    assert.equal((await redo.promise).complete, true);
    assert(redo.rows.some(r => r.category === 'local-check' && /check failed: sub\/big\.bin – file deleted/.test(r.whatWasSent)), 'a failed in-place check is receipted');
    assert.equal(server.log.length, 3);
    assert.deepEqual(fs.readFileSync(finalPath(root, 'sub/big.bin')), files['sub/big.bin']);
  }
  // A free-space value that is not a number fails closed.
  {
    const root = tmp(); const server = fakeServer();
    await assert.rejects(run(root, server, { free: NaN }).promise, error => error.code === 'disk');
    assert.equal(server.log.length, 0);
  }
  // Hash mismatch: the partial file is deleted and the download stops.
  {
    const root = tmp(); const server = fakeServer({ corrupt: 'sub/big.bin' });
    const { promise, rows } = run(root, server);
    await assert.rejects(promise, error => error.code === 'hash-mismatch' && /failed its SHA-256 check and was deleted: sub\/big\.bin/.test(error.message));
    assert.equal(fs.existsSync(finalPath(root, 'sub/big.bin')), false);
    assert.equal(fs.existsSync(finalPath(root, 'sub/big.bin') + '.part'), false);
    assert(rows.some(r => r.category === 'local-check' && /check failed: sub\/big\.bin/.test(r.whatWasSent)));
    assert.equal((await d.inspect({ rootDir: root, manifest })).complete, false);
  }
  // More bytes than expected: aborted and deleted.
  {
    const root = tmp(); const server = fakeServer({ oversize: 'sub/big.bin' });
    await assert.rejects(run(root, server).promise, /larger than expected/);
    assert.equal(fs.existsSync(finalPath(root, 'sub/big.bin') + '.part'), false);
  }
  // Compressed responses are refused.
  {
    const root = tmp(); const server = fakeServer({ encoding: 'gzip' });
    await assert.rejects(run(root, server).promise, /compressed/);
  }
  // Cancel keeps the partial file; Resume asks for a Range and verifies the whole file.
  {
    const root = tmp(); const controller = new AbortController();
    const server = fakeServer({ abortAt: { path: 'sub/big.bin', bytes: 120000, controller } });
    await assert.rejects(run(root, server, { signal: controller.signal }).promise, error => error.code === 'canceled');
    const part = finalPath(root, 'sub/big.bin') + '.part';
    const partSize = fs.statSync(part).size;
    assert(partSize >= 120000 && partSize < files['sub/big.bin'].length, String(partSize));
    const inspected = await d.inspect({ rootDir: root, manifest });
    assert.equal(inspected.partBytes, partSize);
    const resume = fakeServer();
    const { promise, rows } = run(root, resume);
    assert.equal((await promise).complete, true);
    assert.equal(resume.log.length, 1, 'only the unfinished file is requested');
    assert.equal(resume.log[0].headers.range, `bytes=${partSize}-`);
    assert(rows.some(r => r.whatWasSent.includes(`(resume from byte ${partSize})`)));
    assert.deepEqual(fs.readFileSync(finalPath(root, 'sub/big.bin')), files['sub/big.bin']);
  }
  // A server that ignores Range (200): the file restarts from zero and still verifies.
  {
    const root = tmp(); const controller = new AbortController();
    await assert.rejects(run(root, fakeServer({ abortAt: { path: 'sub/big.bin', bytes: 50000, controller } }), { signal: controller.signal }).promise);
    const server = fakeServer({ ignoreRange: true });
    assert.equal((await run(root, server).promise).complete, true);
    assert.deepEqual(fs.readFileSync(finalPath(root, 'sub/big.bin')), files['sub/big.bin']);
  }
  // A wrong Content-Range: the partial file is deleted, so Retry starts from zero.
  {
    const root = tmp(); const controller = new AbortController();
    await assert.rejects(run(root, fakeServer({ abortAt: { path: 'sub/big.bin', bytes: 50000, controller } }), { signal: controller.signal }).promise);
    await assert.rejects(run(root, fakeServer({ badRange: true })).promise, /wrong part/);
    assert.equal(fs.existsSync(finalPath(root, 'sub/big.bin') + '.part'), false);
    assert.equal((await run(root, fakeServer()).promise).complete, true);
  }
  // A body that ends early keeps the partial file for Resume.
  {
    const root = tmp();
    await assert.rejects(run(root, fakeServer({ cutAfter: { 'sub/big.bin': 70000 } })).promise, error => error.code === 'incomplete');
    assert.equal(fs.statSync(finalPath(root, 'sub/big.bin') + '.part').size, 70000);
  }
  // Idle watchdog: no bytes for idleMs → stalled, partial file kept.
  {
    const root = tmp();
    await assert.rejects(run(root, fakeServer({ stall: 'sub/big.bin' }), { idleMs: 300 }).promise, error => error.code === 'stalled');
    assert(fs.existsSync(finalPath(root, 'sub/big.bin') + '.part'));
  }
  // Other revisions are removed; Delete removes everything.
  {
    const root = tmp();
    await run(root, fakeServer()).promise;
    const old = path.join(d.modelRoot(root, manifest), 'f'.repeat(40));
    fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'x.part'), 'x');
    assert.deepEqual(await d.removeOtherRevisions({ rootDir: root, manifest }), ['f'.repeat(40)]);
    assert.equal(fs.existsSync(old), false);
    assert.equal((await d.inspect({ rootDir: root, manifest })).complete, true);
    await d.deleteModel({ rootDir: root, manifest });
    assert.equal(fs.existsSync(d.modelRoot(root, manifest)), false);
    assert.equal((await d.inspect({ rootDir: root, manifest })).anyOnDisk, false);
  }
  // Row helpers.
  assert.equal(d.stripQuery('https://cdn.hf.test/a?sig=1#x'), 'https://cdn.hf.test/a');
  assert.deepEqual(d.parseContentRange('bytes 5-9/10'), { start: 5, end: 9, total: 10 });
  assert.equal(d.parseContentRange('bytes */10'), null);
  assert.equal(d.checkRow({ path: 'a', bytes: 3, ok: true }).category, 'local-check');
  console.log('image-model-download tests passed');
}
main().catch(error => { console.error(error); process.exit(1); });
