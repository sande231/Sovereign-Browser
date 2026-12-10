const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { MODEL_ID: CANDIDATE_ID, runtimeRecord } = require('../src/text-model-manifest');
const { canceledLoad, isCanceled } = require('../src/text-model-state');
const { TEXT, text } = require('../src/text-model-strings');
const { fixture } = require('./fixtures/text-model');
const source = fs.readFileSync(require.resolve('../src/ai/ai-engine-entry.js'), 'utf8').replace(/^import[\s\S]*?;\n/gm, '');
function harness() {
  const calls = [], clean = [];
  let fail = false, prepared = 0, release = 0, reloadHook = null, selection = CANDIDATE_ID;
  const { manifest } = fixture();
  class MLCEngine {
    constructor(config) { this.config = config; this.loadedModelIdToPipeline = new Map(); }
    setInitProgressCallback() {}
    async unload() { this.loadedModelIdToPipeline.clear(); }
    async reload(id) { calls.push({ id, config: this.config }); if (reloadHook) await reloadHook(); this.loadedModelIdToPipeline.set(id, {}); }
  }
  const window = { sovereign: { textModel: {
    cached: async () => !fail,
    release: async () => { release++; },
    selected: async () => selection,
    prepare: async () => { prepared++; return fail ? { error: TEXT.corrupt } : { record: { ...runtimeRecord(manifest, `sovereign://text-model/load${prepared}/resolve/${manifest.revision}/`), activeBases: [] } }; }
  } } };
  vm.runInNewContext(source, { window, navigator: { gpu: {} }, MLCEngine, CANDIDATE_ID, TEXT, text, URL, canceledLoad, isCanceled,
    prebuiltAppConfig: { model_list: [{ model_id: 'base', model: 'https://base.example/' }] }, hasModelInCache: async () => true,
    clearTextModelCache: async options => clean.push(options) });
  return { api: window.SovereignAIEngine, calls, clean, setFail: v => { fail = v; }, setReloadHook: f => { reloadHook = f; }, select: id => { selection = id; }, prepared: () => prepared, released: () => release };
}
async function main() {
  const h = harness(); h.setFail(true);
  await assert.rejects(h.api.loadModel(null, CANDIDATE_ID), /failed its check/);
  assert.equal(h.calls.length, 0, 'unverified files must never reach reload');
  h.setFail(false);
  await h.api.loadModel(null, CANDIDATE_ID);
  const first = h.calls[0].config.appConfig.model_list.find(r => r.model_id === CANDIDATE_ID);
  assert(first.model.startsWith('sovereign://text-model/'));
  assert.equal(first.integrity.onFailure, 'error'); assert(first.integrity.model_lib); assert(first.integrity.tokenizer['tokenizer.json']);
  await h.api.unload(); await h.api.loadModel(null, CANDIDATE_ID);
  const second = h.calls[1].config.appConfig.model_list.find(r => r.model_id === CANDIDATE_ID);
  assert.notEqual(first.model, second.model);
  assert(h.clean.some(c => c.base === first.model));
  await h.api.unload(); h.setFail(true);
  await assert.rejects(h.api.loadModel(null, CANDIDATE_ID)); assert.equal(h.calls.length, 2, 'cached reload re-verifies');
  h.setFail(false); h.setReloadHook(() => h.api.unload());
  assert.equal((await h.api.loadModel(null, CANDIDATE_ID)).canceled, true, 'cancelled load returns without an error');
  const base = harness(); await base.api.loadModel();
  assert.equal(base.calls[0].id, 'Llama-3.2-1B-Instruct-q4f16_1-MLC');
  assert.equal(base.prepared(), 0, 'default unchanged and no candidate preparation');
  await base.api.unload(); assert.equal(base.released(), 0, 'base unload must not call candidate IPC');
  await base.api.loadModel(); assert.equal(base.calls.length, 2);
  console.log('text model runtime gate tests passed (mock engine; no WebGPU claim)');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
