// Phase 3c: dedicated worker for local image generation (decision C2). ONNX Runtime Web with the
// WebGPU execution provider; its runtime files come from the app (sovereign://image/generated/ort/),
// never a CDN, and the weights come from sovereign://image-model/ (local files, C7). The prompt
// stays in this worker and its page; it is never sent to the main process. Each generation
// carries one single-use token per model file, which the main process gave the page (C7).
import * as ort from '../generated/ort/ort.webgpu.min.mjs';
import { createPipeline, StoppedError } from './pipeline.mjs';
import { SafetyCheckError } from './safety-check.mjs';
// Phase 3d (E11, Sandeep's change): the same prompt filter as the page, run again here right before
// generating, so a prompt that reaches this worker without the page's check is still refused. The
// prompt and the decision stay in this worker and its page; the main process never sees either.
import '../sensitive-guard.js';
import '../image-safety-names.js';
import '../image-safety.js';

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
// Gated tests only: report the safety score with the result ({"reportScore":true}), for the live
// false-block measurement. Never recorded anywhere else.
const reportScore = engine => engine?.reportScore === true;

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
  // E11: refuse before anything else (no model file is read, no progress is sent). The reply carries
  // only the category, never the prompt or what matched.
  let verdict;
  try {
    verdict = self.SovereignImageSafety.check(message.prompt);
  } catch {
    self.postMessage({ type: 'blocked', id: message.id, reason: 'check-failed' });
    return;
  }
  if (verdict.blocked) {
    self.postMessage({ type: 'blocked', id: message.id, reason: 'prompt', category: verdict.category });
    return;
  }
  busy = true;
  stopRequested = false;
  modelTokens = message.tokens && typeof message.tokens === 'object' ? { ...message.tokens } : {};
  const shouldStop = () => stopRequested;
  const score = result => (reportScore(message.engine) && Number.isFinite(result?.score) ? { safetyScore: result.score } : {});
  try {
    if (!self.navigator.gpu) throw new Error('WebGPU is not available, so images cannot be generated on this device.');
    const pipeline = pipelineFor(message.engine?.weights);
    const result = await pipeline.generate({ prompt: message.prompt, steps: message.steps, seed: message.seed, shouldStop, stepDelayMs: testStepDelay(message.engine) });
    // No previews: pixels leave this worker only here, after the image passed the safety check.
    if (result.blocked) self.postMessage({ type: 'blocked', id: message.id, reason: 'output', timings: result.timings, ...score(result) });
    else self.postMessage({ type: 'image', id: message.id, rgba: result.rgba, width: result.width, height: result.height, timings: result.timings, ...score(result) }, [result.rgba.buffer]);
  } catch (error) {
    if (error instanceof StoppedError) self.postMessage({ type: 'stopped', id: message.id });
    else if (error instanceof SafetyCheckError) self.postMessage({ type: 'blocked', id: message.id, reason: 'check-failed' });
    else self.postMessage({ type: 'error', id: message.id, message: String(error?.message || error).slice(0, 300) });
  } finally {
    busy = false;
    modelTokens = {};
  }
};
