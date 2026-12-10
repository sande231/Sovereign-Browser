const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { fixture } = require('./fixtures/text-model');
const { makeTempDir } = require('./fixtures/temp-dirs');
const { createTextModelService } = require('../src/text-model-service');
const { TEXT } = require('../src/text-model-strings');
async function main() {
  const rootDir = await fs.realpath(makeTempDir('sovereign-text-service-'));
  const { manifest, payloads } = fixture(); const states = [], rows = [];
  let offline = true, requests = 0, slow = false;
  const service = createTextModelService({ manifest, rootDir, isOffline: () => offline, freeBytes: async () => 1e10,
    onState: s => states.push(s), receipt: () => row => rows.push(row),
    fetchFile: async (url, options) => {
      options.beforeHop({ url }); options.onHop({ url, index: 0 }); requests++;
      if (slow) { offline = true; service.cancel(TEXT.pausedOffline); options.signal.throwIfAborted(); }
      const bytes = payloads[url.split('/').pop()];
      return new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
    } });
  await service.start(); assert.equal(requests, 0); assert.equal(rows[0].category, 'blocked');
  offline = false; slow = true;
  await service.start(); assert.equal(states.at(-1).text, TEXT.pausedOffline); assert.equal(requests, 1);
  offline = false; slow = false; await service.start(); assert.equal(states.at(-1).cached, true);
  const before = requests; offline = true;
  const record = await service.prepare(4); assert(record.model.startsWith('sovereign:'));
  assert(rows.some(r => r.category === 'local-check'));
  assert.equal(requests, before);
  service.revoke(4);
  assert.equal((await service.serve(new Request(new URL('tokenizer.json', record.model)))).status, 403);
  await service.remove(); assert.equal(states.at(-1).cached, false);
  assert.equal(await service.check(), false);
  await fs.rm(rootDir, { recursive: true, force: true });
  console.log('text model service cancellation and Offline lifecycle tests passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
