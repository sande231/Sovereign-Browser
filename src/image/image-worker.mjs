// Phase 3c: dedicated worker for local image generation (decision C2). ONNX Runtime Web with the
// WebGPU execution provider; its runtime files come from the app (sovereign://image/generated/ort/),
// never a CDN, and the weights come from sovereign://image-model/ (local files, C7). The prompt
// stays in this worker and its page; it is never sent to the main process. Each generation
// carries one single-use token per model file, which the main process gave the page (C7).
import * as ort from '../generated/ort/ort.webgpu.min.mjs';
import { createPipeline, StoppedError } from './pipeline.mjs';

const MODEL_BASE = 'sovereign://image-model/';
ort.env.wasm.wasmPaths = new URL('../generated/ort/', import.meta.url).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? 4 : 1;
ort.env.logLevel = 'error';

let modelTokens = {};
async function readModel(path) {
  const token = Object.prototype.hasOwnProperty.call(modelTokens, path) ? String(modelTokens[path]) : '';
  delete modelTokens[path];
  const response = await fetch(`${MODEL_BASE}${token}/${path}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not read the image model file ${path} (${response.status}).`);
  return response;
}

// Reads a model file into one buffer of its exact size (the route sends Content-Length), so no
// second, chunked copy is held while it arrives.
async function readModelBytes(path) {
  const response = await readModel(path);
  const length = Number(response.headers.get('content-length'));
  if (!Number.isSafeInteger(length) || length <= 0 || !response.body) return new Uint8Array(await response.arrayBuffer());
  const bytes = new Uint8Array(length);
  let at = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > length) { reader.cancel().catch(() => {}); throw new Error(`The image model file ${path} is larger than expected.`); }
    bytes.set(value, at);
    at += value.length;
  }
  if (at !== length) throw new Error(`The image model file ${path} is shorter than expected.`);
  return bytes;
}

// Gated tests only (see src/image.js): a pause before each UNet step, so Stop can be tested with
// the tiny fixture model. At most 10 s.
const testStepDelay = engine => Math.min(Math.max(Number(engine?.stepDelayMs) || 0, 0), 10000);

let stopRequested = false;
let busy = false;
const pipelines = new Map();
function pipelineFor(weights) {
  const key = weights === 'embedded' ? 'embedded' : 'external';
  if (!pipelines.has(key)) {
    pipelines.set(key, createPipeline({
      ort,
      readBytes: readModelBytes,
      readText: async path => (await readModel(path)).text(),
      providers: ['webgpu'],
      weights: key,
      onProgress: progress => self.postMessage({ type: 'progress', ...progress })
    }));
  }
  return pipelines.get(key);
}

self.onmessage = async event => {
  const message = event.data || {};
  if (message.type === 'stop') { stopRequested = true; return; }
  if (message.type === 'info') {
    self.postMessage({ type: 'info', webgpu: Boolean(self.navigator.gpu), crossOriginIsolated: self.crossOriginIsolated, threads: ort.env.wasm.numThreads, ort: ort.env.versions?.web || '' });
    return;
  }
  if (message.type !== 'generate' || busy) return;
  busy = true;
  stopRequested = false;
  modelTokens = message.tokens && typeof message.tokens === 'object' ? { ...message.tokens } : {};
  const shouldStop = () => stopRequested;
  try {
    if (!self.navigator.gpu) throw new Error('WebGPU is not available, so images cannot be generated on this device.');
    const pipeline = pipelineFor(message.engine?.weights);
    const result = await pipeline.generate({ prompt: message.prompt, steps: message.steps, seed: message.seed, shouldStop, stepDelayMs: testStepDelay(message.engine) });
    self.postMessage({ type: 'image', id: message.id, rgba: result.rgba, width: result.width, height: result.height, timings: result.timings }, [result.rgba.buffer]);
  } catch (error) {
    if (error instanceof StoppedError) self.postMessage({ type: 'stopped', id: message.id });
    else self.postMessage({ type: 'error', id: message.id, message: String(error?.message || error).slice(0, 300) });
  } finally {
    busy = false;
    modelTokens = {};
  }
};
