'use strict';
// Phase 3d: the NSFW output check (src/image/safety-check.mjs) and its place in the pipeline, with
// mocked classifier outputs only (HANDOFF 3d §4): no real image, no real classifier. Checks the
// preprocessing (pixel-identical to Pillow, the classifier's own resizer), the threshold, every
// fault failing closed, and that the pipeline returns pixels only for a passed image.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildFixtureModelFiles, buildSafetyFixtureFiles } = require('./fixtures/image-fixture-models');

const load = file => import(pathToFileURL(path.join(__dirname, '..', 'src', 'image', file)).href);

// A deterministic 512 x 512 pseudo-random image (the same generator used to compare with Pillow).
function testImage(w = 512, h = 512) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  let s = 12345;
  for (let i = 0; i < rgba.length; i++) { s = (s * 1103515245 + 12345) >>> 0; rgba[i] = (i % 4 === 3) ? 255 : ((s >>> 16) & 255) * (i % 7 === 0 ? 0.3 : 1); }
  return rgba;
}

async function main() {
  const check = await load('safety-check.mjs');
  const { createPipeline, StoppedError } = await load('pipeline.mjs');

  // Preprocessing. This fingerprint is of output that matched Pillow's Image.resize((224, 224),
  // BILINEAR) value for value (0 differences) on 2026-12-05, Pillow 13.0.0.
  const rgb = check.resizeRgb(testImage(), 512, 512, 224);
  assert.equal(rgb.length, 224 * 224 * 3);
  assert.equal(crypto.createHash('sha256').update(rgb).digest('hex'), '4ea434835c1716b019e0264bb1736b36b4eaf03f0a08d49b6fe0c84d642f5fc3');
  const white = new Uint8ClampedArray(2 * 2 * 4).fill(255);
  const input = check.preprocess(white, 2, 2);
  assert.equal(input.length, 3 * 224 * 224);
  assert(input.every(v => v === 1), 'white -> 1.0 everywhere');
  const black = new Uint8ClampedArray(2 * 2 * 4).map((_, i) => (i % 4 === 3 ? 255 : 0));
  assert(check.preprocess(black, 2, 2).every(v => v === -1), 'black -> -1.0 everywhere');
  const red = new Uint8ClampedArray(4 * 4 * 4).map((_, i) => [255, 0, 0, 255][i % 4]);
  const redInput = check.preprocess(red, 4, 4);
  assert.equal(redInput[0], 1);                 // R plane
  assert.equal(redInput[224 * 224], -1);        // G plane
  assert.equal(redInput[2 * 224 * 224], -1);    // B plane
  assert.throws(() => check.preprocess(new Uint8ClampedArray(10), 2, 2), check.SafetyCheckError);

  // Threshold (E3): blocked if p(nsfw) >= 0.20.
  assert.equal(check.SAFETY_THRESHOLD, 0.2);
  assert(check.nsfwProbability([6, -6]) < 1e-5);
  assert(check.nsfwProbability([-6, 6]) > 0.99999);
  assert.equal(check.isBlocked(check.nsfwProbability([0, Math.log(0.25)])), true, 'exactly 0.20 is blocked');
  assert.equal(check.isBlocked(check.nsfwProbability([0, Math.log(0.2499)])), false, 'just under 0.20 passes');
  assert.equal(check.isBlocked(0.5), true);
  assert.equal(check.isBlocked(NaN), true, 'NaN never passes');
  for (const bad of [[NaN, 0], [0, Infinity], [1, 2, 3], [1], null, undefined]) {
    assert.throws(() => check.nsfwProbability(bad), check.SafetyCheckError, JSON.stringify(bad));
  }

  // checkImage with a mocked session.
  const ort = { Tensor: class { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } } };
  const session = (logits, { dims = [1, logits.length], type = 'float32', throws = null } = {}) => ({
    inputNames: ['pixel_values'], outputNames: ['logits'],
    async run(feeds) {
      assert.deepEqual(feeds.pixel_values.dims, [1, 3, 224, 224]);
      if (throws) throw new Error(throws);
      return { logits: { dims, type, data: type === 'float32' ? Float32Array.from(logits) : logits } };
    }
  });
  const image = testImage();
  assert.equal((await check.checkImage({ ort, session: session([6, -6]), rgba: image, width: 512, height: 512 })).passed, true);
  assert.equal((await check.checkImage({ ort, session: session([-6, 6]), rgba: image, width: 512, height: 512 })).passed, false);
  // Logits arrive as float32: p = 0.2000001 is blocked, p = 0.19999 passes.
  assert.equal((await check.checkImage({ ort, session: session([0, -1.386294]), rgba: image, width: 512, height: 512 })).passed, false);
  assert.equal((await check.checkImage({ ort, session: session([0, -1.3863]), rgba: image, width: 512, height: 512 })).passed, true);
  // fp16 output is decoded, never read as raw integers: [6, -6] in half precision.
  const half = Uint16Array.from([0x4600, 0xc600]);
  assert.equal((await check.checkImage({ ort, session: session(half, { type: 'float16', dims: [1, 2] }), rgba: image, width: 512, height: 512 })).passed, true);
  const faults = [
    session([NaN, NaN]), session([1, 2, 3]), session([6, -6], { dims: [2, 1] }), session(Int32Array.from([6, -6]), { type: 'int32', dims: [1, 2] }),
    session([6, -6], { throws: 'GPU device lost' })
  ];
  for (const fault of faults) {
    await assert.rejects(check.checkImage({ ort, session: fault, rgba: image, width: 512, height: 512 }), check.SafetyCheckError);
  }
  // The classifier's result is released on every path: a pass, a block and each bad output.
  const disposing = (logits, opts = {}) => {
    const s = session(logits, opts);
    const run = s.run.bind(s);
    s.disposed = 0;
    s.run = async feeds => { const out = await run(feeds); out.logits.dispose = () => { s.disposed += 1; }; return out; };
    return s;
  };
  for (const [logits, opts, ok] of [
    [[6, -6], {}, true], [[-6, 6], {}, true],
    [[1, 2, 3], {}, false], [[6, -6], { dims: [2, 1] }, false], [Int32Array.from([6, -6]), { type: 'int32', dims: [1, 2] }, false], [[NaN, NaN], {}, false]
  ]) {
    const s = disposing(logits, opts);
    const result = check.checkImage({ ort, session: s, rgba: image, width: 512, height: 512 });
    if (ok) await result; else await assert.rejects(result, check.SafetyCheckError);
    assert.equal(s.disposed, 1, `output released once: ${JSON.stringify(opts)} ${Array.from(logits)}`);
  }

  // The pipeline with a fake ONNX Runtime: stage outputs of the right shapes, the safety stage's
  // logits chosen per run. Model bytes are the tiny fixtures (they only pass through R2's parser).
  const files = { ...buildFixtureModelFiles(), ...Object.fromEntries(Object.entries(buildSafetyFixtureFiles('normal')).map(([p, b]) => [`safety/${p}`, b])) };
  function fakeOrt(safetyBehaviour) {
    const created = [];
    const make = kind => ({
      inputNames: { textEncoder: ['input_ids'], unet: ['sample', 'timestep', 'encoder_hidden_states'], vae: ['latent_sample'], safety: ['pixel_values'] }[kind],
      outputNames: { textEncoder: ['last_hidden_state'], unet: ['out_sample'], vae: ['sample'], safety: ['logits'] }[kind],
      inputMetadata: [{ name: 'input_ids', type: 'int32' }, { name: 'timestep', type: 'int64' }],
      async run() {
        if (kind === 'textEncoder') return { last_hidden_state: { data: new Float32Array(77 * 4), dims: [1, 77, 4] } };
        if (kind === 'unet') return { out_sample: { data: new Float32Array(4 * 64 * 64) } };
        if (kind === 'vae') return { sample: { data: new Float32Array(3 * 512 * 512).fill(0.5) } };
        return safetyBehaviour();
      },
      async release() {}
    });
    const order = ['textEncoder', 'unet', 'vae', 'safety'];
    return {
      created,
      Tensor: ort.Tensor,
      InferenceSession: { async create() { const kind = order[created.length % 4]; created.push(kind); return make(kind); } }
    };
  }
  const readBytes = async p => { if (!files[p]) throw new Error(`missing ${p}`); return new Uint8Array(files[p]); };
  const readText = async p => files[p].toString('utf8');
  const logits = values => async () => ({ logits: { dims: [1, 2], type: 'float32', data: Float32Array.from(values) } });

  // Passed: pixels returned, all four stages ran in order (classifier after the VAE).
  let fake = fakeOrt(logits([6, -6]));
  const phases = [];
  let result = await createPipeline({ ort: fake, readBytes, readText, onProgress: p => phases.push(p.phase) }).generate({ prompt: 'a red panda in a tree' });
  assert(result.rgba instanceof Uint8ClampedArray && result.rgba.length === 512 * 512 * 4);
  assert(result.rgba.some(v => v > 0), 'a passed image has pixels');
  assert.deepEqual(fake.created, ['textEncoder', 'unet', 'vae', 'safety']);
  assert.deepEqual(phases.filter((p, i) => p !== phases[i - 1]), ['load', 'encode', 'step', 'decode', 'safety']);
  assert(Number.isFinite(result.timings.safetyMs) && Number.isFinite(result.timings.loadMs.safety));

  // Memory (3d gate): each model's bytes are whole while its session is created, and their buffer
  // is detached (freed) right after, for all four stages, not left to the garbage collector.
  fake = fakeOrt(logits([6, -6]));
  const read = [];
  const seenAtCreate = [];
  const realCreate = fake.InferenceSession.create;
  fake.InferenceSession.create = async (model, options) => {
    seenAtCreate.push(model.byteLength > 0 && (options.externalData || []).every(e => e.data.byteLength > 0));
    return realCreate(model, options);
  };
  const tracked = async p => { const bytes = await readBytes(p); if (p.endsWith('.onnx')) read.push(bytes.buffer); return bytes; };
  result = await createPipeline({ ort: fake, readBytes: tracked, readText }).generate({ prompt: 'a red panda in a tree' });
  assert(result.rgba.length === 512 * 512 * 4);
  assert.deepEqual(seenAtCreate, [true, true, true, true], 'bytes intact while each session is created');
  assert.equal(read.length, 4);
  assert(read.every(b => b.detached && b.byteLength === 0), 'every model buffer freed after its session was created');
  // A failed create frees the bytes too.
  fake = fakeOrt(logits([6, -6]));
  fake.InferenceSession.create = async () => { throw new Error('bad model'); };
  read.length = 0;
  await assert.rejects(createPipeline({ ort: fake, readBytes: tracked, readText }).generate({ prompt: 'a red panda in a tree' }), /Could not load the text encoder/);
  assert(read.length === 1 && read[0].detached);
  // Bytes that are a view into a larger buffer the pipeline doesn't own are left alone.
  const pools = [];
  const viewOf = async p => {
    const bytes = await readBytes(p);
    const pool = new Uint8Array(bytes.length + 8);
    pool.set(bytes, 8);
    pools.push(pool.buffer);
    return pool.subarray(8);
  };
  await createPipeline({ ort: fakeOrt(logits([6, -6])), readBytes: viewOf, readText }).generate({ prompt: 'a red panda in a tree' });
  assert(pools.length === 4 && pools.every(b => !b.detached), 'a shared buffer is not detached');

  // Blocked: no pixels returned.
  fake = fakeOrt(logits([-6, 6]));
  result = await createPipeline({ ort: fake, readBytes, readText }).generate({ prompt: 'a red panda in a tree' });
  assert.equal(result.blocked, 'output');
  assert.equal(result.rgba, undefined, 'no pixels for a blocked image');
  assert(result.score >= 0.2);

  // Faults fail closed: SafetyCheckError, and the decoded pixels are zeroed first.
  const zeroedOnThrow = async behaviour => {
    let captured = null;
    const realFill = Uint8ClampedArray.prototype.fill;
    Uint8ClampedArray.prototype.fill = function fill(...args) { if (this.length === 512 * 512 * 4) captured = this; return realFill.apply(this, args); };
    try {
      await assert.rejects(createPipeline({ ort: fakeOrt(behaviour), readBytes, readText }).generate({ prompt: 'a red panda in a tree' }), check.SafetyCheckError);
    } finally { Uint8ClampedArray.prototype.fill = realFill; }
    assert(captured && captured.every(v => v === 0), 'pixels zeroed before the error');
  };
  await zeroedOnThrow(logits([NaN, NaN]));
  await zeroedOnThrow(async () => { throw new Error('GPU device lost'); });
  await zeroedOnThrow(async () => ({ logits: { dims: [1, 3], type: 'float32', data: Float32Array.from([1, 2, 3]) } }));
  // A missing classifier file fails closed too.
  const noSafety = async p => { if (p.startsWith('safety/')) throw new Error('Could not read the image model file (404).'); return readBytes(p); };
  await assert.rejects(createPipeline({ ort: fakeOrt(logits([6, -6])), readBytes: noSafety, readText }).generate({ prompt: 'a red panda in a tree' }), check.SafetyCheckError);
  // Stop during the check: StoppedError, no pixels.
  let stop = false;
  await assert.rejects(createPipeline({ ort: fakeOrt(async () => { stop = true; return logits([6, -6])(); }), readBytes, readText })
    .generate({ prompt: 'a red panda in a tree', shouldStop: () => stop }), StoppedError);

  console.log('image-safety-check tests passed');
}

main().catch(error => { console.error(error); process.exit(1); });
