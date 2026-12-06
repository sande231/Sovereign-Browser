// Phase 3c: SD-Turbo pipeline (text encoder -> UNet with Euler steps -> VAE decoder), loaded stage
// by stage (decision C5): each model is created, run and released before the next is loaded, so
// only one model's weights are held at a time. Phase 3d adds a fourth stage, the NSFW check
// (safety-check.mjs), loaded after the VAE is released: the image is returned only if it passes;
// on a block or any fault its pixels are zeroed and none are returned (fail closed). No network:
// `readBytes`/`readText` are given by the caller (the worker reads sovereign://image-model/; Node
// tests read fixture files).
import { createTokenizer, CONTEXT_LENGTH } from './clip-tokenizer.mjs';
import { toExternalData } from './onnx-external.mjs';
import { checkImage, SafetyCheckError } from './safety-check.mjs';
import {
  schedule, initialLatent, scaleInput, eulerStep, vaeInput, chwToRgba, halfArray, floatArray, LATENT_SHAPE, IMAGE_SIZE
} from './scheduler.mjs';

export const MODEL_FILES = Object.freeze({
  textEncoder: 'text_encoder/model.onnx',
  unet: 'unet/model.onnx',
  vae: 'vae_decoder/model.onnx',
  // Phase 3d: the safety classifier, from its own pinned repo (served under safety/ by main).
  safety: 'safety/model.onnx',
  vocab: 'tokenizer/vocab.json',
  merges: 'tokenizer/merges.txt'
});
export const MAX_PROMPT_CHARS = 500;

const STAGE_NAMES = { textEncoder: 'text encoder', unet: 'UNet', vae: 'image decoder', safety: 'safety check' };

export class StoppedError extends Error {
  constructor() { super('Stopped.'); this.name = 'StoppedError'; }
}

const OVERRIDES = {
  textEncoder: { batch_size: 1, sequence_length: CONTEXT_LENGTH },
  unet: { batch_size: 1, num_channels: 4, height: 64, width: 64, sequence_length: CONTEXT_LENGTH },
  vae: { batch_size: 1, num_channels_latent: 4, height_latent: 64, width_latent: 64 },
  safety: { batch_size: 1 }
};

function inputType(session, name) {
  const meta = Array.isArray(session.inputMetadata) ? session.inputMetadata.find(m => m.name === name) : null;
  return meta?.type;
}
function outputName(session, preferred) {
  return session.outputNames.includes(preferred) ? preferred : session.outputNames[0];
}
function disposeAll(outputs) {
  for (const value of Object.values(outputs || {})) { try { value.dispose?.(); } catch { /* already released */ } }
}
// Frees an ArrayBuffer's memory now rather than at the next garbage collection: transfer(0) moves
// its contents into an empty buffer, detaching it (every view on it then reads as length 0).
export function freeBuffer(buffer) {
  try { if (buffer && typeof buffer.transfer === 'function' && !buffer.detached) buffer.transfer(0); } catch { /* best effort */ }
}

// Weights are loaded as in-memory external data (R2, approved 2026-12-03): onnx-external.mjs points
// each weight back into the bytes just read, and ONNX Runtime uploads it from there straight to the
// GPU, so no copy of the model enters the wasm heap. The pinned files are unchanged; images are
// pixel-identical to loading the embedded weights (tests/electron/image-pixels.test.js).
// `weights: 'embedded'` exists only so that test can compare the two.
export function createPipeline({ ort, readBytes, readText, providers = ['webgpu'], onProgress = () => {}, weights = 'external' }) {
  let tokenize = null;
  const floatTensor = (session, name, values, dims) => inputType(session, name) === 'float16'
    ? new ort.Tensor('float16', halfArray(values), dims)
    : new ort.Tensor('float32', values instanceof Float32Array ? values : Float32Array.from(values), dims);

  async function loadTokenizer() {
    if (tokenize) return tokenize;
    const [vocabText, merges] = await Promise.all([readText(MODEL_FILES.vocab), readText(MODEL_FILES.merges)]);
    tokenize = createTokenizer(JSON.parse(vocabText), merges);
    return tokenize;
  }

  // Creates one session from the file's bytes, runs `fn`, then releases it (frees its GPU memory).
  // The pipeline owns the bytes `readBytes` returns: once the session exists (ONNX Runtime has
  // unmounted them by then), their buffer is detached, which frees it at once. Left to the garbage
  // collector, the 1.7 GB UNet buffer was sometimes still held while the next image's UNet filled
  // the GPU (3d memory gate: 7.21 GiB once in 100 images).
  async function withSession(stage, file, fn) {
    const started = Date.now();
    let bytes = await readBytes(file);
    const buffer = bytes.buffer;
    const owned = bytes.byteOffset === 0 && bytes.byteLength === buffer.byteLength;
    let session;
    try {
      let input = weights === 'embedded' ? { model: bytes } : toExternalData(bytes);
      bytes = null;
      const options = sessionOptions(stage);
      if (input.externalData) options.externalData = input.externalData;
      const model = input.model;
      input = null;
      session = await ort.InferenceSession.create(model, options).catch(error => {
        throw new Error(`Could not load the ${STAGE_NAMES[stage]}: ${error?.message || error}`);
      });
    } finally {
      bytes = null;
      if (owned) freeBuffer(buffer);
    }
    const loadMs = Date.now() - started;
    try {
      return await fn(session, loadMs);
    } finally {
      await session.release().catch(() => {});
    }
  }

  function sessionOptions(stage) {
    return {
      executionProviders: providers,
      enableMemPattern: false,
      enableCpuMemArena: false,
      graphOptimizationLevel: 'all',
      freeDimensionOverrides: OVERRIDES[stage],
      extra: { session: { disable_prepacking: '1', use_device_allocator_for_initializers: '1', use_ort_model_bytes_directly: '1', use_ort_model_bytes_for_initializers: '1' } }
    };
  }

  function checkPrompt(prompt) {
    const text = String(prompt || '').trim();
    if (!text) throw new Error('Type a description first.');
    if (text.length > MAX_PROMPT_CHARS) throw new Error(`The description is limited to ${MAX_PROMPT_CHARS} characters.`);
    return text;
  }

  // Stage 1: tokenizer + text encoder. Returns { data: Float32Array, dims }.
  async function encode({ prompt, shouldStop = () => false, timings = { loadMs: {} } }) {
    const text = checkPrompt(prompt);
    const check = () => { if (shouldStop()) throw new StoppedError(); };
    onProgress({ phase: 'load' });
    const ids = (await loadTokenizer())(text);
    check();
    const hidden = await withSession('textEncoder', MODEL_FILES.textEncoder, async (session, loadMs) => {
      timings.loadMs.textEncoder = loadMs;
      check();
      onProgress({ phase: 'encode' });
      const t0 = Date.now();
      const name = session.inputNames[0];
      const idsTensor = inputType(session, name) === 'int64'
        ? new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, CONTEXT_LENGTH])
        : new ort.Tensor('int32', Int32Array.from(ids), [1, CONTEXT_LENGTH]);
      const outputs = await session.run({ [name]: idsTensor });
      const out = outputs[outputName(session, 'last_hidden_state')];
      const result = { data: Float32Array.from(floatArray(out.data)), dims: out.dims.slice() };
      disposeAll(outputs);
      timings.textMs = Date.now() - t0;
      return result;
    });
    check();
    return hidden;
  }

  // Stage 2: UNet, Euler steps. Returns the final latent (Float32Array).
  async function denoise({ hidden, steps = 1, seed = 42, shouldStop = () => false, timings = { loadMs: {}, stepMs: [] }, stepDelayMs = 0 }) {
    const check = () => { if (shouldStop()) throw new StoppedError(); };
    const { timesteps, sigmas } = schedule(steps);
    timings.stepMs ||= [];
    const latent = initialLatent(seed, sigmas[0]);
    onProgress({ phase: 'step', step: 1, steps });
    await withSession('unet', MODEL_FILES.unet, async (session, loadMs) => {
      timings.loadMs.unet = loadMs;
      const encoderStates = floatTensor(session, 'encoder_hidden_states', hidden.data, hidden.dims);
      const tsType = inputType(session, 'timestep') || 'int64';
      const outName = outputName(session, 'out_sample');
      for (let k = 0; k < timesteps.length; k++) {
        if (stepDelayMs > 0) await new Promise(resolve => setTimeout(resolve, stepDelayMs));
        check();
        onProgress({ phase: 'step', step: k + 1, steps });
        const t0 = Date.now();
        const sample = floatTensor(session, 'sample', scaleInput(latent, sigmas[k]), LATENT_SHAPE);
        const timestep = tsType === 'int64' ? new ort.Tensor('int64', BigInt64Array.from([BigInt(timesteps[k])]), [1])
          : tsType === 'float16' ? new ort.Tensor('float16', halfArray([timesteps[k]]), [1])
          : new ort.Tensor('float32', Float32Array.from([timesteps[k]]), [1]);
        const outputs = await session.run({ sample, timestep, encoder_hidden_states: encoderStates });
        eulerStep(latent, floatArray(outputs[outName].data), sigmas[k], sigmas[k + 1]);
        disposeAll(outputs);
        timings.stepMs.push(Date.now() - t0);
      }
    });
    check();
    return latent;
  }

  // Stage 3: VAE decoder. Returns RGBA pixels.
  async function decode({ latent, shouldStop = () => false, timings = { loadMs: {} } }) {
    const check = () => { if (shouldStop()) throw new StoppedError(); };
    onProgress({ phase: 'decode' });
    return withSession('vae', MODEL_FILES.vae, async (session, loadMs) => {
      timings.loadMs.vae = loadMs;
      check();
      const t0 = Date.now();
      const name = session.inputNames[0];
      const outputs = await session.run({ [name]: floatTensor(session, name, vaeInput(latent), LATENT_SHAPE) });
      const image = floatArray(outputs[outputName(session, 'sample')].data);
      const pixels = chwToRgba(image, IMAGE_SIZE, IMAGE_SIZE);
      disposeAll(outputs);
      timings.vaeMs = Date.now() - t0;
      return pixels;
    });
  }

  // Stage 4 (Phase 3d): the NSFW check. Returns { passed, score }; throws SafetyCheckError on any
  // fault, or StoppedError.
  async function classify({ rgba, shouldStop = () => false, timings = { loadMs: {} } }) {
    const check = () => { if (shouldStop()) throw new StoppedError(); };
    check();
    onProgress({ phase: 'safety' });
    let verdict;
    try {
      verdict = await withSession('safety', MODEL_FILES.safety, async (session, loadMs) => {
        timings.loadMs.safety = loadMs;
        check();
        const t0 = Date.now();
        const result = await checkImage({ ort, session, rgba, width: IMAGE_SIZE, height: IMAGE_SIZE, floatTensor });
        timings.safetyMs = Date.now() - t0;
        return result;
      });
    } catch (error) {
      if (error instanceof StoppedError || error instanceof SafetyCheckError) throw error;
      throw new SafetyCheckError(`The safety check could not run: ${String(error?.message || error).slice(0, 200)}`);
    }
    check();
    return verdict;
  }

  // Returns { rgba, width, height, timings, score } only if the image passed the safety check;
  // otherwise { blocked: 'output', timings, score } with no pixels. A fault or Stop after decoding
  // throws, with the pixels already zeroed.
  async function generate({ prompt, steps = 1, seed = 42, shouldStop = () => false, stepDelayMs = 0 }) {
    checkPrompt(prompt);
    const timings = { loadMs: {}, stepMs: [] };
    const started = Date.now();
    const hidden = await encode({ prompt, shouldStop, timings });
    const latent = await denoise({ hidden, steps, seed, shouldStop, timings, stepDelayMs });
    const rgba = await decode({ latent, shouldStop, timings });
    let verdict;
    try {
      verdict = await classify({ rgba, shouldStop, timings });
    } catch (error) {
      rgba.fill(0);
      throw error;
    }
    timings.totalMs = Date.now() - started;
    if (!verdict.passed) {
      rgba.fill(0);
      return { blocked: 'output', timings, score: verdict.score };
    }
    return { rgba, width: IMAGE_SIZE, height: IMAGE_SIZE, timings, score: verdict.score };
  }

  return { generate };
}
