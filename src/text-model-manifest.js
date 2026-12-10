'use strict';
const { isSafeRelativePath } = require('./image-model-manifest');
const { TEXT, text } = require('./text-model-strings');
const MODEL_ID = 'Llama-3.2-1B-Instruct-Sovereign-Cite-q4f16_1-MLC';
// Release owner supplies reviewed HF commit and hashes. Null means hidden everywhere.
const TEXT_MODEL = null;
const WASM_PATH = 'Llama-3.2-1B-Instruct-q4f16_1_cs1k-webgpu.wasm';
function validateManifest(m) {
  const fail = () => { throw new Error('Invalid pinned text model manifest'); };
  if (!m || m.modelId !== MODEL_ID || !/^[a-f0-9]{40}$/.test(m.revision)) fail();
  if (!/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(m.repo || '')) fail();
  if (m.baseUrl !== `https://huggingface.co/${m.repo}/resolve/${m.revision}/`) fail();
  if (!Array.isArray(m.files) || !m.files.length) fail();
  if (!Array.isArray(m.redirectHosts) || m.redirectHosts.some(h => !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(h))) fail();
  const paths = new Set(); let total = 0;
  for (const f of m.files) {
    if (!isSafeRelativePath(f.path) || paths.has(f.path) || !Number.isSafeInteger(f.bytes) || f.bytes <= 0 || !/^[a-f0-9]{64}$/.test(f.sha256)) fail();
    // Bound individual response allocation; released MLC shards must fit this limit.
    if (f.bytes > 128 * 1024 * 1024) fail();
    paths.add(f.path); total += f.bytes;
    if (!Number.isSafeInteger(total)) fail();
    if (f.url) {
      const u = new URL(f.url);
      if (f.path !== WASM_PATH || u.protocol !== 'https:' || u.username || u.password || u.search || u.hash ||
          u.hostname !== 'raw.githubusercontent.com' || !/^\/mlc-ai\/binary-mlc-llm-libs\/[a-f0-9]{40}\/web-llm-models\/v0_2_84\/base\//.test(u.pathname) || !u.pathname.endsWith('/' + WASM_PATH)) fail();
    }
  }
  for (const required of ['mlc-chat-config.json', 'tensor-cache.json', 'tokenizer.json', WASM_PATH, 'LICENSE', 'NOTICE.txt', 'README.md']) if (!paths.has(required)) fail();
  if (!m.files.some(f => /^params_shard_\d+\.bin$/.test(f.path))) fail();
  return m;
}
function totalBytes(m) { return m.files.reduce((n, f) => n + f.bytes, 0); }
function fileUrl(m, relative) { const f = m.files.find(f => f.path === relative); if (!f) throw new Error('Unknown model file'); return f.url || new URL(relative, m.baseUrl).href; }
function registration(m) {
  if (!m) return null;
  validateManifest(m);
  return { id: MODEL_ID, name: TEXT.name, status: TEXT.status, approximateDownloadSize: text('size', { size: Math.ceil(totalBytes(m) / 1e6) }), vramRequiredMB: 879.04, attribution: TEXT.attribution, optionalVerified: true, labels: TEXT };
}
function runtimeRecord(m, base) {
  validateManifest(m);
  const sri = name => 'sha256-' + Buffer.from(m.files.find(f => f.path === name).sha256, 'hex').toString('base64');
  return { model_id: MODEL_ID, model: base, model_lib: new URL(WASM_PATH, base).href, vram_required_MB: 879.04,
    overrides: { context_window_size: 4096 }, integrity: { config: sri('mlc-chat-config.json'), model_lib: sri(WASM_PATH),
      tokenizer: Object.fromEntries(m.files.filter(f => /^tokenizer(?:[_.]).*/.test(f.path)).map(f => [f.path, sri(f.path)])), onFailure: 'error' } };
}
module.exports = { TEXT_MODEL, MODEL_ID, WASM_PATH, validateManifest, totalBytes, fileUrl, registration, runtimeRecord, isSafeRelativePath };
