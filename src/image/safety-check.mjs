// Phase 3d: the NSFW output check (D10, E1–E3). Pure: no ONNX Runtime import, no network. The
// caller passes in the session (the pipeline creates, runs and releases it, as every other stage).
// Model: our fp16 ONNX conversion of Falconsai/nsfw_image_detection (Apache-2.0), labels
// 0 = normal, 1 = nsfw. Preprocessing as its preprocessor_config.json: resize to 224 × 224 with
// Pillow's bilinear filter (resample 2, antialiased when shrinking), scale by 1/255, normalise with
// mean 0.5 and std 0.5 per channel, CHW float32.
// Fail closed: any fault (bad shape, non-finite output, a throw) is an error; the caller then shows
// nothing.

import { floatArray } from './scheduler.mjs';

export const SAFETY_INPUT_SIZE = 224;
// E3 (approved): block if p(nsfw) >= 0.20, stricter than the model's own 0.5 argmax.
export const SAFETY_THRESHOLD = 0.2;
export const SAFETY_LABELS = Object.freeze(['normal', 'nsfw']);

export class SafetyCheckError extends Error {
  constructor(message) { super(message); this.name = 'SafetyCheckError'; }
}

// Pillow's resampling (libImaging/Resample.c), 8-bit fixed point, horizontal pass then vertical,
// so the classifier sees the same pixels it was trained on. Bilinear filter: support 1.
const PRECISION_BITS = 32 - 8 - 2;
function coefficients(inSize, outSize) {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = filterscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const bounds = new Int32Array(outSize * 2);
  const kk = new Int32Array(outSize * ksize);
  const k = new Float64Array(ksize);
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    const ww0 = 1 / filterscale;
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize) xmax = inSize;
    xmax -= xmin;
    let ww = 0;
    for (let x = 0; x < xmax; x++) {
      const t = Math.abs((x + xmin - center + 0.5) * ww0);
      const w = t < 1 ? 1 - t : 0;
      k[x] = w;
      ww += w;
    }
    for (let x = 0; x < ksize; x++) {
      const w = x < xmax && ww !== 0 ? k[x] / ww : 0;
      // Pillow rounds half away from zero when converting to fixed point.
      const v = w * (1 << PRECISION_BITS);
      kk[xx * ksize + x] = v < 0 ? Math.trunc(-0.5 + v) : Math.trunc(0.5 + v);
    }
    bounds[xx * 2] = xmin;
    bounds[xx * 2 + 1] = xmax;
  }
  return { ksize, bounds, kk };
}
const clip8 = value => {
  const v = Math.floor(value / 2 ** PRECISION_BITS);
  return v < 0 ? 0 : v > 255 ? 255 : v;
};
// Fixed-point sums can exceed 2^31; plain doubles hold them exactly (< 2^53).
function resizeHorizontal(src, width, height, outWidth) {
  const { ksize, bounds, kk } = coefficients(width, outWidth);
  const out = new Uint8ClampedArray(outWidth * height * 3);
  for (let y = 0; y < height; y++) {
    for (let xx = 0; xx < outWidth; xx++) {
      const xmin = bounds[xx * 2], xmax = bounds[xx * 2 + 1];
      for (let c = 0; c < 3; c++) {
        let ss = 1 << (PRECISION_BITS - 1);
        for (let x = 0; x < xmax; x++) ss += src[((y * width) + x + xmin) * 3 + c] * kk[xx * ksize + x];
        out[(y * outWidth + xx) * 3 + c] = clip8(ss);
      }
    }
  }
  return out;
}
function resizeVertical(src, width, height, outHeight) {
  const { ksize, bounds, kk } = coefficients(height, outHeight);
  const out = new Uint8ClampedArray(width * outHeight * 3);
  for (let yy = 0; yy < outHeight; yy++) {
    const ymin = bounds[yy * 2], ymax = bounds[yy * 2 + 1];
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        let ss = 1 << (PRECISION_BITS - 1);
        for (let y = 0; y < ymax; y++) ss += src[((y + ymin) * width + x) * 3 + c] * kk[yy * ksize + y];
        out[(yy * width + x) * 3 + c] = clip8(ss);
      }
    }
  }
  return out;
}

// RGBA (as drawn) -> RGB resized to size × size, as 8-bit values.
export function resizeRgb(rgba, width, height, size = SAFETY_INPUT_SIZE) {
  if (!(rgba?.length === width * height * 4) || width < 1 || height < 1) throw new SafetyCheckError('The image to check has the wrong size.');
  const rgb = new Uint8ClampedArray(width * height * 3);
  for (let p = 0, q = 0; p < rgba.length; p += 4, q += 3) { rgb[q] = rgba[p]; rgb[q + 1] = rgba[p + 1]; rgb[q + 2] = rgba[p + 2]; }
  const horizontal = width === size ? rgb : resizeHorizontal(rgb, width, height, size);
  return height === size ? horizontal : resizeVertical(horizontal, size, height, size);
}

// RGBA -> the classifier's input: Float32Array [1, 3, size, size], values in [-1, 1].
export function preprocess(rgba, width, height, size = SAFETY_INPUT_SIZE) {
  const rgb = resizeRgb(rgba, width, height, size);
  const plane = size * size;
  const chw = new Float32Array(3 * plane);
  for (let p = 0; p < plane; p++) {
    for (let c = 0; c < 3; c++) chw[c * plane + p] = (rgb[p * 3 + c] / 255 - 0.5) / 0.5;
  }
  return chw;
}

// Two logits -> p(nsfw). Anything else is a fault.
export function nsfwProbability(logits) {
  if (!logits || logits.length !== 2) throw new SafetyCheckError('The safety check returned an unexpected result.');
  const [normal, nsfw] = [Number(logits[0]), Number(logits[1])];
  if (!Number.isFinite(normal) || !Number.isFinite(nsfw)) throw new SafetyCheckError('The safety check returned an unexpected result.');
  const p = 1 / (1 + Math.exp(normal - nsfw));
  if (!Number.isFinite(p)) throw new SafetyCheckError('The safety check returned an unexpected result.');
  return p;
}

export const isBlocked = p => !(p < SAFETY_THRESHOLD);

// Runs the check on one image with a ready session. Returns { passed, score }; throws
// SafetyCheckError on any fault. `score` stays in the worker (only gated test runs may report it).
export async function checkImage({ ort, session, rgba, width, height, floatTensor }) {
  let outputs = null;
  try {
    const name = session.inputNames[0];
    const input = preprocess(rgba, width, height);
    const tensor = floatTensor ? floatTensor(session, name, input, [1, 3, SAFETY_INPUT_SIZE, SAFETY_INPUT_SIZE])
      : new ort.Tensor('float32', input, [1, 3, SAFETY_INPUT_SIZE, SAFETY_INPUT_SIZE]);
    outputs = await session.run({ [name]: tensor });
    const out = outputs[session.outputNames.includes('logits') ? 'logits' : session.outputNames[0]];
    const dims = Array.from(out?.dims || []);
    if (dims.length !== 2 || dims[0] !== 1 || dims[1] !== 2) throw new SafetyCheckError('The safety check returned an unexpected result.');
    // Only float outputs (fp32, or fp16 decoded); never raw integers read as logits.
    if (!['float32', 'float16'].includes(out.type)) throw new SafetyCheckError('The safety check returned an unexpected result.');
    const score = nsfwProbability(Array.from(floatArray(out.data)));
    return { passed: !isBlocked(score), score };
  } catch (error) {
    if (error instanceof SafetyCheckError) throw error;
    throw new SafetyCheckError(`The safety check could not run: ${String(error?.message || error).slice(0, 200)}`);
  } finally {
    // The result is released on every path, a wrong shape or type and a non-finite score included.
    for (const value of Object.values(outputs || {})) { try { value.dispose?.(); } catch { /* already released */ } }
  }
}
