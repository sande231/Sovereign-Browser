// Phase 3c: EulerDiscrete scheduler (scaled_linear betas, trailing timesteps, epsilon), seeded
// noise, float16 conversion and latent/image helpers. Pure, so it runs in the worker and in Node.
export const TRAIN_STEPS = 1000;
export const VAE_SCALE = 0.18215;
export const LATENT_SHAPE = [1, 4, 64, 64];
export const IMAGE_SIZE = 512;
export const MIN_STEPS = 1;
export const MAX_STEPS = 4;

export function schedule(steps) {
  if (!Number.isInteger(steps) || steps < MIN_STEPS || steps > MAX_STEPS) throw new Error(`Steps must be ${MIN_STEPS}–${MAX_STEPS}.`);
  const b0 = Math.sqrt(0.00085), b1 = Math.sqrt(0.012);
  const alphasCumprod = [];
  let prod = 1;
  for (let i = 0; i < TRAIN_STEPS; i++) {
    const beta = Math.pow(b0 + (b1 - b0) * i / (TRAIN_STEPS - 1), 2);
    prod *= 1 - beta;
    alphasCumprod.push(prod);
  }
  const timesteps = [];
  for (let i = 0; i < steps; i++) timesteps.push(Math.round(TRAIN_STEPS - i * TRAIN_STEPS / steps) - 1);
  const sigmas = timesteps.map(t => Math.sqrt((1 - alphasCumprod[t]) / alphasCumprod[t]));
  return { timesteps, sigmas: [...sigmas, 0] };
}

// Deterministic standard-normal noise (mulberry32 + Box–Muller).
export function randn(count, seed) {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 2) {
    const u = Math.max(rand(), 1e-12), v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    out[i] = r * Math.cos(2 * Math.PI * v);
    if (i + 1 < count) out[i + 1] = r * Math.sin(2 * Math.PI * v);
  }
  return out;
}

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function toHalf(value) {
  f32[0] = value;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  const exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x7fffff;
  if (((x >>> 23) & 0xff) === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >> (1 - exp);
    return sign | ((mant + 0x1000) >> 13);
  }
  if (exp >= 31) return sign | 0x7c00;
  return (sign | (exp << 10)) + ((mant + 0x1000) >> 13);
}
export function fromHalf(h) {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}
export function halfArray(values) {
  const out = new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = toHalf(values[i]);
  return out;
}
export function floatArray(data) {
  if (data instanceof Float32Array) return data;
  const out = new Float32Array(data.length);
  if (data instanceof Uint16Array) for (let i = 0; i < data.length; i++) out[i] = fromHalf(data[i]);
  else for (let i = 0; i < data.length; i++) out[i] = Number(data[i]);
  return out;
}

// Initial latent: seeded noise scaled by the first sigma.
export function initialLatent(seed, sigma0) {
  const latent = randn(LATENT_SHAPE.reduce((a, b) => a * b, 1), seed);
  for (let i = 0; i < latent.length; i++) latent[i] *= sigma0;
  return latent;
}
// Model input for step k: latent / sqrt(sigma^2 + 1).
export function scaleInput(latent, sigma) {
  const scale = 1 / Math.sqrt(sigma * sigma + 1);
  const out = new Float32Array(latent.length);
  for (let i = 0; i < latent.length; i++) out[i] = latent[i] * scale;
  return out;
}
// Euler step (epsilon prediction): x += (sigma_next - sigma) * eps.
export function eulerStep(latent, eps, sigma, sigmaNext) {
  const dt = sigmaNext - sigma;
  for (let i = 0; i < latent.length; i++) latent[i] += dt * eps[i];
  return latent;
}
export function vaeInput(latent) {
  const out = new Float32Array(latent.length);
  for (let i = 0; i < latent.length; i++) out[i] = latent[i] / VAE_SCALE;
  return out;
}
// VAE output (CHW, -1..1) to RGBA bytes.
export function chwToRgba(chw, width = IMAGE_SIZE, height = IMAGE_SIZE) {
  const plane = width * height;
  if (chw.length < 3 * plane) throw new Error('Decoded image has the wrong size.');
  const rgba = new Uint8ClampedArray(plane * 4);
  for (let p = 0; p < plane; p++) {
    for (let c = 0; c < 3; c++) {
      const v = chw[c * plane + p];
      rgba[p * 4 + c] = Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round((v / 2 + 0.5) * 255))) : 0;
    }
    rgba[p * 4 + 3] = 255;
  }
  return rgba;
}
