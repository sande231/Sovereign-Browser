'use strict';
// Phase 3c (C7): one-time tokens for sovereign://image-model/. Random, single-use, bound to one
// file, short-lived, revoked by the next prepare. Pure module, fake clock.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createImageModelTokens, ENGINE_FILES, TOKEN_PATTERN, TTL_MS } = require('../src/image-model-token');
const { IMAGE_MODEL, IMAGE_SAFETY_MODEL, SAFETY_ROUTE_PREFIX } = require('../src/image-model-manifest');

let clock = 1_000_000;
const now = () => clock;
const VOCAB = 'tokenizer/vocab.json';
const UNET = 'unet/model.onnx';

(async () => {
  // Short-lived by default (one minute), and only for the files the engine reads.
  assert.equal(TTL_MS, 60 * 1000);
  // Phase 3d: the classifier's engine file is served under safety/ from its own pinned manifest.
  const manifestPaths = new Set([...IMAGE_MODEL.files.map(file => file.path), `${SAFETY_ROUTE_PREFIX}${IMAGE_SAFETY_MODEL.engineFile}`]);
  assert(IMAGE_SAFETY_MODEL.files.some(file => file.path === IMAGE_SAFETY_MODEL.engineFile));
  for (const file of ENGINE_FILES) assert(manifestPaths.has(file), `${file} is a pinned manifest file`);
  const { MODEL_FILES } = await import(pathToFileURL(path.join(__dirname, '../src/image/pipeline.mjs')).href);
  assert.deepEqual([...ENGINE_FILES].sort(), Object.values(MODEL_FILES).sort(), 'tokens cover exactly the files the pipeline reads');
  assert(!ENGINE_FILES.includes('verified.json') && !ENGINE_FILES.includes('SHA256SUMS'));

  // Random: 128 bits from crypto.randomBytes, hex, distinct per file and per prepare.
  let asked = [];
  const spy = createImageModelTokens({ now, randomBytes: size => { asked.push(size); return require('node:crypto').randomBytes(size); } });
  const first = spy.issue();
  assert.deepEqual(Object.keys(first).sort(), [...ENGINE_FILES].sort());
  assert.deepEqual(asked, ENGINE_FILES.map(() => 16));
  for (const token of Object.values(first)) assert.match(token, TOKEN_PATTERN);
  const seen = new Set(Object.values(first));
  assert.equal(seen.size, ENGINE_FILES.length);
  for (let i = 0; i < 200; i++) for (const token of Object.values(spy.issue())) { assert(!seen.has(token), 'never repeats'); seen.add(token); }

  // A repeat from the random source is skipped, never issued twice.
  let n = 0;
  const repeating = createImageModelTokens({ now, randomBytes: () => Buffer.alloc(16, n++ < 2 ? 7 : n) });
  const distinct = repeating.issue([VOCAB, UNET]);
  assert.notEqual(distinct[VOCAB], distinct[UNET]);

  // Single-use: the first request with the right path succeeds; any second use fails.
  const tokens = createImageModelTokens({ now });
  let issued = tokens.issue();
  assert.equal(tokens.liveCount(), ENGINE_FILES.length);
  assert.equal(tokens.redeem(issued[VOCAB], VOCAB), true);
  assert.equal(tokens.redeem(issued[VOCAB], VOCAB), false, 'replay refused');
  assert.equal(tokens.liveCount(), ENGINE_FILES.length - 1);

  // Bound to one file: a token for another path is refused AND used up (no probing).
  assert.equal(tokens.redeem(issued[UNET], VOCAB), false);
  assert.equal(tokens.redeem(issued[UNET], UNET), false, 'a wrong-path attempt burns the token');
  for (const bad of ['verified.json', 'unet/model.onnx.part', '../unet/model.onnx', 'unet/../unet/model.onnx', '', undefined]) {
    issued = tokens.issue();
    assert.equal(tokens.redeem(issued[UNET], bad), false, `path ${bad}`);
  }

  // Malformed tokens never match (and don't throw).
  issued = tokens.issue();
  for (const bad of [undefined, null, 42, '', 'x', issued[UNET].toUpperCase(), `${issued[UNET]}0`, issued[UNET].slice(1), { toString: () => issued[UNET] }]) {
    assert.equal(tokens.redeem(bad, UNET), false, `token ${String(bad)}`);
  }
  assert.equal(tokens.redeem(issued[UNET], UNET), true, 'malformed attempts do not burn the real token');

  // Short-lived: valid until the TTL, refused from the TTL on.
  issued = tokens.issue();
  clock += TTL_MS - 1;
  assert.equal(tokens.redeem(issued[VOCAB], VOCAB), true);
  clock += 1;
  assert.equal(tokens.redeem(issued[UNET], UNET), false, 'expired');
  assert.equal(tokens.liveCount(), 0, 'expired tokens are pruned');

  // A new prepare revokes every earlier token; revokeAll (tab closed or navigated) revokes all.
  const older = tokens.issue();
  const newer = tokens.issue();
  assert.equal(tokens.redeem(older[UNET], UNET), false);
  assert.equal(tokens.redeem(newer[UNET], UNET), true);
  tokens.revokeAll();
  assert.equal(tokens.redeem(newer[VOCAB], VOCAB), false);
  assert.equal(tokens.liveCount(), 0);

  // Nothing is valid before the first prepare.
  const fresh = createImageModelTokens({ now });
  assert.equal(fresh.redeem('0'.repeat(32), UNET), false);

  console.log('image-model-token tests passed');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
