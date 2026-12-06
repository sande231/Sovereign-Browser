'use strict';
// Phase 3c: tiny, deterministic SD-shaped ONNX models for tests (no real model, no tools). Same
// input/output names, shapes and dtypes as the pinned SD-Turbo files, so the real pipeline runs on
// them unchanged. Weights over 1 KB in fp16 and fp32 (so R2 moves them to external data), plus small
// inline tensors (shapes, scales) that must stay inline. Built here with a minimal protobuf writer.

const FLOAT = 1, INT64 = 7, INT32 = 6, FLOAT16 = 10;

function varint(value) {
  const out = [];
  let v = BigInt(value);
  if (v < 0n) v += 1n << 64n;
  while (v >= 0x80n) { out.push(Number(v & 0x7fn) | 0x80); v >>= 7n; }
  out.push(Number(v));
  return out;
}
const concat = parts => Buffer.concat(parts.map(p => Buffer.from(p)));
const tag = (field, wire) => varint(field * 8 + wire);
const fVarint = (field, value) => concat([tag(field, 0), varint(value)]);
const fBytes = (field, bytes) => { const b = Buffer.from(bytes); return concat([tag(field, 2), varint(b.length), b]); };
const fString = (field, text) => fBytes(field, Buffer.from(String(text), 'utf8'));
const fFloat = (field, value) => { const b = Buffer.alloc(4); b.writeFloatLE(value); return concat([tag(field, 5), b]); };

function prng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
}
function toHalf(value) {
  const f = new Float32Array([value]);
  const x = new Uint32Array(f.buffer)[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  const mant = x & 0x7fffff;
  if (exp <= 0) return sign;
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | (mant >>> 13);
}

function tensor(name, dataType, dims, values) {
  let raw;
  if (dataType === FLOAT16) { raw = Buffer.alloc(values.length * 2); values.forEach((v, i) => raw.writeUInt16LE(toHalf(v), i * 2)); }
  else if (dataType === FLOAT) { raw = Buffer.alloc(values.length * 4); values.forEach((v, i) => raw.writeFloatLE(v, i * 4)); }
  else if (dataType === INT64) { raw = Buffer.alloc(values.length * 8); values.forEach((v, i) => raw.writeBigInt64LE(BigInt(v), i * 8)); }
  else throw new Error('unsupported fixture dtype');
  return concat([...dims.map(d => fVarint(1, d)), fVarint(2, dataType), fString(8, name), fBytes(9, raw)]);
}
const random = (count, seed, scale) => { const r = prng(seed); return Array.from({ length: count }, () => r() * scale); };

const attrInt = (name, value) => concat([fString(1, name), fVarint(3, value), fVarint(20, 2)]);
const attrInts = (name, values) => concat([fString(1, name), ...values.map(v => fVarint(8, v)), fVarint(20, 7)]);
const attrString = (name, value) => concat([fString(1, name), fBytes(4, Buffer.from(value)), fVarint(20, 3)]);
function node(op, inputs, outputs, attrs = []) {
  return concat([...inputs.map(i => fString(1, i)), ...outputs.map(o => fString(2, o)), fString(3, `${op}_${outputs[0]}`), fString(4, op), ...attrs.map(a => fBytes(5, a))]);
}
function valueInfo(name, elemType, dims) {
  const shape = concat(dims.map(d => fBytes(1, fVarint(1, d))));
  const tensorType = concat([fVarint(1, elemType), fBytes(2, shape)]);
  return concat([fString(1, name), fBytes(2, fBytes(1, tensorType))]);
}
function model(name, { nodes, initializers, inputs, outputs }) {
  const graph = concat([...nodes.map(n => fBytes(1, n)), fString(2, name), ...initializers.map(t => fBytes(5, t)),
    ...inputs.map(v => fBytes(11, v)), ...outputs.map(v => fBytes(12, v))]);
  const opset = concat([fString(1, ''), fVarint(2, 17)]);
  return new Uint8Array(concat([fVarint(1, 8), fString(2, 'sovereign-test-fixture'), fBytes(7, graph), fBytes(8, opset)]));
}

const VOCAB_ROWS = 49408;
const HIDDEN = 4;

function textEncoder() {
  return model('text_encoder', {
    initializers: [tensor('embedding', FLOAT16, [VOCAB_ROWS, HIDDEN], random(VOCAB_ROWS * HIDDEN, 1, 2))],
    nodes: [node('Gather', ['embedding', 'input_ids'], ['gathered']), node('Cast', ['gathered'], ['last_hidden_state'], [attrInt('to', FLOAT)])],
    inputs: [valueInfo('input_ids', INT32, [1, 77])],
    outputs: [valueInfo('last_hidden_state', FLOAT, [1, 77, HIDDEN])]
  });
}

function unet() {
  return model('unet', {
    initializers: [
      tensor('conv_w', FLOAT16, [4, 4, 7, 7], random(4 * 4 * 49, 2, 0.2)),
      tensor('bias_map', FLOAT, [1, 4, 64, 64], random(4 * 64 * 64, 3, 0.5)),
      tensor('mean_shape', INT64, [4], [1, 4, 1, 1]),
      tensor('t_scale', FLOAT, [1], [0.001])
    ],
    nodes: [
      node('Cast', ['conv_w'], ['conv_w32'], [attrInt('to', FLOAT)]),
      node('Conv', ['sample', 'conv_w32'], ['conv'], [attrInts('pads', [3, 3, 3, 3])]),
      node('Add', ['conv', 'bias_map'], ['with_bias']),
      node('ReduceMean', ['encoder_hidden_states'], ['text_mean'], [attrInts('axes', [1]), attrInt('keepdims', 0)]),
      node('Reshape', ['text_mean', 'mean_shape'], ['text_map']),
      node('Add', ['with_bias', 'text_map'], ['with_text']),
      node('Cast', ['timestep'], ['t_float'], [attrInt('to', FLOAT)]),
      node('Mul', ['t_float', 't_scale'], ['t_term']),
      node('Add', ['with_text', 't_term'], ['out_sample'])
    ],
    inputs: [valueInfo('sample', FLOAT, [1, 4, 64, 64]), valueInfo('timestep', INT64, [1]), valueInfo('encoder_hidden_states', FLOAT, [1, 77, HIDDEN])],
    outputs: [valueInfo('out_sample', FLOAT, [1, 4, 64, 64])]
  });
}

function vaeDecoder() {
  return model('vae_decoder', {
    initializers: [
      tensor('scales', FLOAT, [4], [1, 1, 8, 8]),
      tensor('dec_w', FLOAT, [3, 4, 5, 5], random(3 * 4 * 25, 4, 0.05)),
      tensor('dec_b', FLOAT, [3], [0.1, -0.1, 0])
    ],
    nodes: [
      node('Resize', ['latent_sample', '', 'scales'], ['up'], [attrString('mode', 'nearest')]),
      node('Conv', ['up', 'dec_w', 'dec_b'], ['conv'], [attrInts('pads', [2, 2, 2, 2])]),
      node('Tanh', ['conv'], ['sample'])
    ],
    inputs: [valueInfo('latent_sample', FLOAT, [1, 4, 64, 64])],
    outputs: [valueInfo('sample', FLOAT, [1, 3, 512, 512])]
  });
}

// A tiny CLIP-style vocabulary: every lower-case letter, alone and as a word end.
function tokenizerFiles() {
  const vocab = { '!': 0 };
  let id = 1;
  for (const c of 'abcdefghijklmnopqrstuvwxyz') { vocab[c] = id++; vocab[`${c}</w>`] = id++; }
  return { 'tokenizer/vocab.json': Buffer.from(JSON.stringify(vocab)), 'tokenizer/merges.txt': Buffer.from('#version: fixture\n') };
}

function buildFixtureModelFiles() {
  return {
    ...tokenizerFiles(),
    'text_encoder/model.onnx': Buffer.from(textEncoder()),
    'unet/model.onnx': Buffer.from(unet()),
    'vae_decoder/model.onnx': Buffer.from(vaeDecoder())
  };
}

// Phase 3d: tiny safety classifiers with the real model's input and output (pixel_values
// [1, 3, 224, 224] float32 -> logits [1, 2] float32). Each returns fixed logits, whatever the image:
// no real classifier and no image content is involved. A 2 KB fp16 weight (all zeros) goes through the
// same R2 external-data path as the real weights.
//   normal  p(nsfw) ~ 6e-6        nsfw   p(nsfw) ~ 1
//   edge    p(nsfw) = 0.2000001 (just at the threshold in float32: blocked)
//   nan     logits are NaN (a fault: fail closed)
//   shape   logits [1, 3] (a fault: fail closed)
const SAFETY_LOGITS = {
  normal: [6, -6],
  nsfw: [-6, 6],
  edge: [0, -1.386294],
  nan: [NaN, NaN],
  shape: [1, 2, 3]
};
function safetyClassifier(kind = 'normal') {
  const logits = SAFETY_LOGITS[kind];
  if (!logits) throw new Error(`unknown fixture classifier: ${kind}`);
  const width = logits.length;
  return model('safety_classifier', {
    initializers: [
      tensor('zero_w', FLOAT16, [1024], new Array(1024).fill(0)),
      tensor('logit_shape', INT64, [2], [1, 1]),
      tensor('bias', FLOAT, [1, width], logits)
    ],
    nodes: [
      node('ReduceMean', ['pixel_values'], ['mean'], [attrInts('axes', [1, 2, 3]), attrInt('keepdims', 1)]),
      node('Reshape', ['mean', 'logit_shape'], ['mean2']),
      node('Cast', ['zero_w'], ['zero_w32'], [attrInt('to', FLOAT)]),
      node('ReduceSum', ['zero_w32'], ['zero_sum'], [attrInt('keepdims', 1)]),
      node('Mul', ['mean2', 'zero_sum'], ['scaled']),
      node('Add', ['scaled', 'bias'], ['logits'])
    ],
    inputs: [valueInfo('pixel_values', FLOAT, [1, 3, 224, 224])],
    outputs: [valueInfo('logits', FLOAT, [1, width])]
  });
}
function buildSafetyFixtureFiles(kind = 'normal') {
  return {
    'model.onnx': Buffer.from(safetyClassifier(kind)),
    'config.json': Buffer.from(JSON.stringify({ id2label: { 0: 'normal', 1: 'nsfw' }, fixture: kind }))
  };
}

module.exports = { buildFixtureModelFiles, buildSafetyFixtureFiles, SAFETY_LOGITS, tensor, model, node, valueInfo, FLOAT, FLOAT16, INT64 };
