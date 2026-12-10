const assert = require('node:assert/strict');
const fs = require('node:fs');
const { safeFetch } = require('../src/safe-fetch');
const { TEXT } = require('../src/text-model-strings');
const { shouldDelete } = require('../src/ai/text-model-cache');
const receipts = require('../src/privacy-receipt');
const { requestRow, checkRow } = require('../src/text-model-download');
async function main() {
  let dns = 0, transport = 0;
  await assert.rejects(safeFetch('https://unapproved.example/file', { beforeHop: () => { throw new Error('refused'); }, resolve: async () => { dns++; }, transport: async () => { transport++; } }), /refused/);
  assert.equal(dns, 0); assert.equal(transport, 0);
  const mainSource = fs.readFileSync(require.resolve('../src/main'), 'utf8');
  assert(mainSource.includes('if (activeTextManifest) AI_MODELS.push(textManifest.registration(activeTextManifest))'));
  const base = 'sovereign://text-model/one/resolve/rev/';
  const other = 'sovereign://text-model/two/resolve/rev/';
  assert(shouldDelete(base + 'shard.bin', { base }));
  assert(!shouldDelete(other + 'shard.bin', { base }));
  assert(!shouldDelete('https://huggingface.co/base-model', { base }));
  assert(!shouldDelete(other + 'shard.bin', { activeBases: [other] }));
  assert(shouldDelete(base + 'shard.bin', { activeBases: [other] }));
  const r = receipts.createReceipt({ type: 'text-model-setup', label: TEXT.purpose });
  // Planning inventory: 22 shards + 8 auxiliary files, each with one CDN redirect.
  // Real inventory is unknown; rerun this bound with the release manifest before activation.
  for (let i = 0; i < 30; i++) {
    receipts.addEntry(r.id, requestRow({ url: `https://huggingface.co/model/${i}` }));
    receipts.addEntry(r.id, requestRow({ url: `https://cdn.example/file${i}?secret=hidden`, redirectFrom: 'huggingface.co' }));
    receipts.addEntry(r.id, checkRow({ path: `file${i}`, bytes: 12, ok: true }));
  }
  const result = receipts.getReceipts().find(x => x.id === r.id);
  assert.equal(result.entries.length, 90); assert.equal(result.droppedEntries, 0);
  assert(!JSON.stringify(result).includes('secret'));
  assert.equal(result.entries[0].purpose, TEXT.purpose);
  assert.equal(result.entries[0].whatWasSent, TEXT.sent);
  assert.equal(requestRow({ url: 'https://x.example/runtime', runtime: true }).purpose, TEXT.runtimePurpose);
  assert.equal(TEXT.credit, 'Built with Llama.');
  assert.equal(TEXT.name, 'Llama 3.2 1B Instruct Sovereign-Cite q4f16_1');
  assert(fs.readFileSync(require.resolve('../README.md'), 'utf8').includes('\n\nBuilt with Llama.\n\n'));
  console.log('text model transport, cache-key and receipt budget tests passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
