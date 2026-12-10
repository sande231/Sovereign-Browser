const crypto = require('node:crypto');
const { MODEL_ID, WASM_PATH } = require('../../src/text-model-manifest');
function fixture() {
  const payloads = {
    'params_shard_0.bin': Buffer.from('tiny weights'),
    'mlc-chat-config.json': Buffer.from(JSON.stringify({ tokenizer_files: ['tokenizer.json'] })),
    'tensor-cache.json': Buffer.from(JSON.stringify({ records: [{ dataPath: 'params_shard_0.bin', nbytes: 12 }] })),
    'tokenizer.json': Buffer.from('{}'), [WASM_PATH]: Buffer.from('tiny wasm'),
    'LICENSE': Buffer.from('fixture'), 'NOTICE.txt': Buffer.from('fixture'), 'README.md': Buffer.from('fixture')
  };
  const revision = 'a'.repeat(40);
  return { payloads, manifest: { modelId: MODEL_ID, repo: 'fixture/model', revision, baseUrl: `https://huggingface.co/fixture/model/resolve/${revision}/`, redirectHosts: ['cdn.example.com'],
    files: Object.entries(payloads).map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') })) } };
}
module.exports = { fixture };
