// Phase 3c (R2, adopted 2026-12-03): turn an ONNX model whose weights are embedded (TensorProto.raw_data)
// into a small model header plus "external data" that points back into the SAME bytes, in memory.
// No file is written and the pinned files are unchanged. ONNX Runtime Web then uploads each weight
// from this JS buffer straight to its WebGPU buffer, instead of copying the whole model into the
// wasm heap and parsing a second copy of every weight there.
// Pure (no I/O); only the protobuf fields needed for this are read.

export const EXTERNAL_DATA_NAME = 'weights.bin';
// Like ONNX's own convert_model_to_external_data (size_threshold=1024): small tensors (shapes, axes)
// stay inline, because shape inference must read them while the model is parsed.
export const MIN_EXTERNAL_BYTES = 1024;

const MODEL_GRAPH = 7; // ModelProto.graph
const GRAPH_INITIALIZER = 5; // GraphProto.initializer (repeated TensorProto)
const TENSOR_RAW_DATA = 9;
const TENSOR_EXTERNAL_DATA = 13;
const TENSOR_DATA_LOCATION = 14;
const LEN = 2;

function readVarint(bytes, pos) {
  let value = 0;
  let scale = 1;
  for (let i = 0; i < 10; i++) {
    if (pos >= bytes.length) throw new Error('Truncated model file.');
    const byte = bytes[pos++];
    value += (byte & 0x7f) * scale;
    if (byte < 0x80) return [value, pos];
    scale *= 128;
  }
  throw new Error('Bad varint in model file.');
}

// Calls fn(field, wire, start, end, fieldStart) for each field in bytes[start, end).
// For LEN fields start/end bound the payload; fieldStart is where the tag begins.
function eachField(bytes, start, end, fn) {
  let pos = start;
  while (pos < end) {
    const fieldStart = pos;
    let key;
    [key, pos] = readVarint(bytes, pos);
    const field = Math.floor(key / 8);
    const wire = key % 8;
    if (wire === 0) { let v; [v, pos] = readVarint(bytes, pos); fn(field, wire, v, pos, fieldStart); }
    else if (wire === LEN) {
      let length;
      [length, pos] = readVarint(bytes, pos);
      if (pos + length > end) throw new Error('Truncated model file.');
      fn(field, wire, pos, pos + length, fieldStart);
      pos += length;
    } else if (wire === 1) { pos += 8; fn(field, wire, pos - 8, pos, fieldStart); }
    else if (wire === 5) { pos += 4; fn(field, wire, pos - 4, pos, fieldStart); }
    else throw new Error(`Unsupported protobuf wire type ${wire}.`);
    if (pos > end) throw new Error('Truncated model file.');
  }
}

function varintBytes(value) {
  const out = [];
  let v = value;
  while (v >= 0x80) { out.push((v % 128) | 0x80); v = Math.floor(v / 128); }
  out.push(v);
  return out;
}

// A growable list of byte chunks (views into the original buffer, or small new arrays).
class Parts {
  constructor() { this.list = []; this.length = 0; }
  push(chunk) { this.list.push(chunk); this.length += chunk.length; }
  bytes(values) { this.push(Uint8Array.from(values)); }
  lenField(field, parts) { this.bytes([...varintBytes(field * 8 + LEN), ...varintBytes(parts.length)]); for (const c of parts.list) this.push(c); }
  join() { const out = new Uint8Array(this.length); let at = 0; for (const c of this.list) { out.set(c, at); at += c.length; } return out; }
}

const utf8 = new TextEncoder();
function entry(key, value) {
  const k = utf8.encode(key);
  const v = utf8.encode(String(value));
  const p = new Parts();
  p.bytes([...varintBytes(1 * 8 + LEN), ...varintBytes(k.length)]); p.push(k);
  p.bytes([...varintBytes(2 * 8 + LEN), ...varintBytes(v.length)]); p.push(v);
  return p;
}

// Returns { model, externalData, moved } where model is a new (small) Uint8Array and
// externalData = [{ path, data: bytes }] reuses the caller's buffer without copying it.
export function toExternalData(bytes, { name = EXTERNAL_DATA_NAME, minBytes = MIN_EXTERNAL_BYTES } = {}) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('Model bytes must be a Uint8Array.');
  const model = new Parts();
  let graphRange = null;
  eachField(bytes, 0, bytes.length, (field, wire, start, end, fieldStart) => {
    if (field === MODEL_GRAPH && wire === LEN && !graphRange) graphRange = [start, end];
    else model.push(bytes.subarray(fieldStart, end));
  });
  if (!graphRange) throw new Error('The model file has no graph.');

  let moved = 0;
  let movedBytes = 0;
  const graph = new Parts();
  eachField(bytes, graphRange[0], graphRange[1], (field, wire, start, end, fieldStart) => {
    if (field !== GRAPH_INITIALIZER || wire !== LEN) { graph.push(bytes.subarray(fieldStart, end)); return; }
    let raw = null;
    let alreadyExternal = false;
    const tensor = new Parts();
    eachField(bytes, start, end, (tf, tw, ts, te, tfs) => {
      if (tf === TENSOR_RAW_DATA && tw === LEN && !raw) raw = [ts, te];
      else if (tf === TENSOR_DATA_LOCATION && tw === 0 && ts === 0) { /* explicit DEFAULT: replaced below */ }
      else { if (tf === TENSOR_EXTERNAL_DATA || tf === TENSOR_DATA_LOCATION) alreadyExternal = true; tensor.push(bytes.subarray(tfs, te)); }
    });
    if (!raw || alreadyExternal || raw[1] - raw[0] < minBytes) { graph.push(bytes.subarray(fieldStart, end)); return; }
    tensor.lenField(TENSOR_EXTERNAL_DATA, entry('location', name));
    tensor.lenField(TENSOR_EXTERNAL_DATA, entry('offset', raw[0]));
    tensor.lenField(TENSOR_EXTERNAL_DATA, entry('length', raw[1] - raw[0]));
    tensor.bytes([...varintBytes(TENSOR_DATA_LOCATION * 8 + 0), 1]);
    graph.lenField(GRAPH_INITIALIZER, tensor);
    moved += 1;
    movedBytes += raw[1] - raw[0];
  });
  model.lenField(MODEL_GRAPH, graph);
  return { model: model.join(), externalData: [{ path: name, data: bytes }], moved, movedBytes };
}
