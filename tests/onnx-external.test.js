'use strict';
// Phase 3c R2: the in-memory external-data rewrite (src/image/onnx-external.mjs) on the fixture
// models. Weights >= 1 KB point back into the SAME buffer (no copy), small tensors stay inline,
// nothing else in the model changes, and bad input is refused.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { buildFixtureModelFiles, tensor, model, node, valueInfo, FLOAT, FLOAT16 } = require('./fixtures/image-fixture-models');

function varint(bytes, pos) { let r = 0, s = 1; for (;;) { const b = bytes[pos++]; r += (b & 127) * s; s *= 128; if (b < 128) return [r, pos]; } }
function fields(bytes, start, end, fn) {
  let p = start;
  while (p < end) {
    let k; [k, p] = varint(bytes, p);
    const f = Math.floor(k / 8), w = k % 8;
    if (w === 0) { let v; [v, p] = varint(bytes, p); fn(f, w, v, p); }
    else if (w === 2) { let l; [l, p] = varint(bytes, p); fn(f, w, p, p + l); p += l; }
    else if (w === 5) { fn(f, w, p, p + 4); p += 4; } else if (w === 1) { fn(f, w, p, p + 8); p += 8; }
    else throw new Error('wire');
  }
}
const text = (bytes, a, b) => Buffer.from(bytes.subarray(a, b)).toString('utf8');
// Returns { name: { raw: Buffer|null, location, external: {key: value} } } and the non-initializer graph fields.
function initializers(bytes) {
  let graph; fields(bytes, 0, bytes.length, (f, w, a, b) => { if (f === 7) graph = [a, b]; });
  const out = {}, other = [];
  fields(bytes, graph[0], graph[1], (f, w, a, b) => {
    if (f !== 5) { other.push(Buffer.from(bytes.subarray(a, b)).toString('hex')); return; }
    const t = { raw: null, location: 0, external: {} };
    let name = '';
    fields(bytes, a, b, (tf, tw, ta, tb) => {
      if (tf === 8) name = text(bytes, ta, tb);
      if (tf === 9) t.raw = Buffer.from(bytes.subarray(ta, tb));
      if (tf === 14) t.location = ta;
      if (tf === 13) { let k = '', v = ''; fields(bytes, ta, tb, (ef, ew, ea, eb) => { if (ef === 1) k = text(bytes, ea, eb); else v = text(bytes, ea, eb); }); t.external[k] = v; }
    });
    out[name] = t;
  });
  return { tensors: out, other };
}

(async () => {
  const { toExternalData, EXTERNAL_DATA_NAME, MIN_EXTERNAL_BYTES } = await import(pathToFileURL(path.join(__dirname, '../src/image/onnx-external.mjs')).href);
  assert.equal(MIN_EXTERNAL_BYTES, 1024);
  const files = buildFixtureModelFiles();
  const expectMoved = {
    'text_encoder/model.onnx': ['embedding'],
    'unet/model.onnx': ['conv_w', 'bias_map'],
    'vae_decoder/model.onnx': ['dec_w']
  };
  for (const [file, moved] of Object.entries(expectMoved)) {
    const bytes = new Uint8Array(files[file]);
    const before = initializers(bytes);
    const result = toExternalData(bytes);
    assert.equal(result.externalData.length, 1);
    assert.equal(result.externalData[0].path, EXTERNAL_DATA_NAME);
    assert.equal(result.externalData[0].data, bytes, `${file}: external data is the caller's buffer, not a copy`);
    assert.equal(result.moved, moved.length, file);
    const after = initializers(result.model);
    assert.deepEqual(Object.keys(after.tensors).sort(), Object.keys(before.tensors).sort(), `${file}: same initializers`);
    assert.deepEqual(after.other.sort(), before.other.sort(), `${file}: nodes, inputs and outputs unchanged`);
    let movedBytes = 0;
    for (const [name, t] of Object.entries(after.tensors)) {
      const original = before.tensors[name].raw;
      if (moved.includes(name)) {
        assert.equal(t.raw, null, `${name}: raw_data removed`);
        assert.equal(t.location, 1, `${name}: data_location EXTERNAL`);
        assert.equal(t.external.location, EXTERNAL_DATA_NAME);
        const offset = Number(t.external.offset), length = Number(t.external.length);
        assert.deepEqual(Buffer.from(bytes.subarray(offset, offset + length)), original, `${name}: points at its own weights`);
        movedBytes += length;
      } else {
        assert(original.length < MIN_EXTERNAL_BYTES, `${name} is small`);
        assert.deepEqual(t.raw, original, `${name}: stays inline`);
        assert.equal(t.location, 0);
      }
    }
    assert.equal(result.movedBytes, movedBytes);
    assert(result.model.length < bytes.length - movedBytes + 4096, `${file}: header only`);
  }

  // An explicit data_location DEFAULT (as some exporters write) is replaced, not duplicated.
  const withDefault = Buffer.concat([tensor('w', FLOAT, [512], Array(512).fill(0.5)), Buffer.from([14 * 8, 0])]);
  const m = model('g', {
    initializers: [withDefault],
    nodes: [node('Identity', ['w'], ['y'])],
    inputs: [], outputs: [valueInfo('y', FLOAT, [512])]
  });
  const rewritten = initializers(toExternalData(m).model).tensors.w;
  assert.equal(rewritten.location, 1);
  assert.equal(rewritten.raw, null);

  // Already-external tensors are left alone.
  const twice = toExternalData(toExternalData(new Uint8Array(files['unet/model.onnx'])).model);
  assert.equal(twice.moved, 0);

  // A custom threshold moves small tensors too; fp16 weights are handled like fp32.
  const all = toExternalData(new Uint8Array(files['unet/model.onnx']), { minBytes: 1 });
  assert.equal(all.moved, 4);
  assert.equal(FLOAT16, 10);

  // Bad input is refused, never half-converted.
  assert.throws(() => toExternalData(Buffer.from('not a model').toString()), /Uint8Array/);
  assert.throws(() => toExternalData(new Uint8Array(files['unet/model.onnx']).subarray(0, 1000)), /Truncated|graph/);
  assert.throws(() => toExternalData(new Uint8Array([8, 8])), /no graph/);

  console.log('onnx-external tests passed');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
