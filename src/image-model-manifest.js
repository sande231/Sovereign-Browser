'use strict';
// Phase 3b: the pinned image model. Every file is fetched from one Hugging Face commit and must
// match the byte size and SHA-256 below. Pure module (no Electron), tested in Node.

const REPO = 'Sandy231/sd-turbo-onnx-webgpu-fp16';
const REVISION = 'fdf2b8faed5ac1e1ca80ea08309c11427cd645ca';

// Small files first, so the licence and notice are on disk before the large weights.
const FILES = Object.freeze([
  { path: 'SHA256SUMS', bytes: 1308, sha256: '2e4d81ac851903d52f396eb726f99a06b8d3ed48fa0036f45276764ea2d23903' },
  { path: 'LICENSE.md', bytes: 11852, sha256: 'd6f6b1a4dce5c852bd6d7d9482d002baf0ccdb71e662250b73be9eec8764ee8d' },
  { path: 'NOTICE.txt', bytes: 1506, sha256: 'd79044ffe50301e826f77fbc77a6fd3d1829d1a91847c33ec2f2f53d7f8c26af' },
  { path: 'README.md', bytes: 3663, sha256: '866b4a2802b3941f24879b53f784558111788b0c03a23528df8ece3c983dddac' },
  { path: 'model_index.json', bytes: 616, sha256: '679fe7c2a03a419a046f4330bb2e32570d96e7a6da51b7df147d4a87bc7f775c' },
  { path: 'scheduler/scheduler_config.json', bytes: 553, sha256: '5599066c725fc2747a201fa3165ad7c8c3de3be629ce325451752e8f94c0d1ae' },
  { path: 'text_encoder/config.json', bytes: 618, sha256: '9f6935d3d41bf8ce49b1d7ed912b29e770649d1aa3f3972215284f9397cd97d2' },
  { path: 'tokenizer/merges.txt', bytes: 524619, sha256: '9fd691f7c8039210e0fced15865466c65820d09b63988b0174bfe25de299051a' },
  { path: 'tokenizer/special_tokens_map.json', bytes: 574, sha256: 'c2d0fb8b86ad86b1f46134d4a5f93fd1e688c932a78efc8d149087c33a53ad06' },
  { path: 'tokenizer/tokenizer_config.json', bytes: 855, sha256: '516314ccab66918d7cb647480ac27abd3520d14e1e5825aac99f50c851c16071' },
  { path: 'tokenizer/vocab.json', bytes: 1059962, sha256: 'e089ad92ba36837a0d31433e555c8f45fe601ab5c221d4f607ded32d9f7a4349' },
  { path: 'unet/config.json', bytes: 1867, sha256: 'ca09d494527ebe13343006e22b4468d45bf12aa34e76cf03639b6dbba1fb5c6d' },
  { path: 'vae_decoder/config.json', bytes: 655, sha256: '699a58ef7ecf3bffa201a507a3eaa3eed7efabab457ac547bf82df798b52a9be' },
  { path: 'vae_decoder/model.onnx', bytes: 99138996, sha256: 'b0c03b84a8fb59a58d9e683e6f617bbd8e9c0ea9be894f32f452451173e834a9' },
  { path: 'text_encoder/model.onnx', bytes: 681265617, sha256: '7880e1995a97511ebefeb36706601be7e79906eec2fecec38c20e193e4edd4a6' },
  { path: 'unet/model.onnx', bytes: 1733823332, sha256: '42414ff7d8eeaeb302686405aaf9806b8015055c3d569fd0e133093eed257ddb' }
].map(Object.freeze));

const IMAGE_MODEL = Object.freeze({
  repo: REPO,
  revision: REVISION,
  modelId: 'sd-turbo-onnx-webgpu-fp16',
  name: 'SD-Turbo (ONNX, fp16)',
  baseUrl: `https://huggingface.co/${REPO}/resolve/${REVISION}/`,
  files: FILES
});

// Phase 3d (E1, E10): the safety classifier, from its own pinned repo: our fp16 ONNX conversion of
// Falconsai/nsfw_image_detection @ 96cb0d0342c7afb80cab76ecc58b265fa44da256 (Apache-2.0). Downloaded by
// the same click as the image model, first (it is small), with the same checks.
// Pinned to the commit verify-hf.py reported on 2026-12-05 (all 7 files matched the local upload folder).
const SAFETY_REPO = 'Sandy231/nsfw-image-detection-onnx-fp16';
const SAFETY_REVISION = '3fe379e0be2800d48a534d459d0963726c449f00';
const SAFETY_FILES = Object.freeze([
  { path: 'SHA256SUMS', bytes: 473, sha256: '1624bb6ff9b7ddd534418416b9a2d228b3152d53493690b2b69a0b22942f9bc2' },
  { path: 'LICENSE', bytes: 11358, sha256: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30' },
  { path: 'NOTICE.txt', bytes: 1248, sha256: 'd32f55568143cb39cd86ceeb20596392d20d0a76cf9a6944281f717d064b1bd1' },
  { path: 'README.md', bytes: 1607, sha256: '6ebdf02abf9f0256449a525391caee1a252721056dba0581b05ac55714c4aded' },
  { path: 'config.json', bytes: 724, sha256: 'cd8c0a19566f199b5c64da402f1d6a9daf80d094fe6536befb060a2cc59449c2' },
  { path: 'preprocessor_config.json', bytes: 325, sha256: 'a34861a24e781942424ad790b82bc99348404a2e64ea882de88c40905851698d' },
  { path: 'model.onnx', bytes: 171838874, sha256: '40f8be238b9d32cd12702d17aae417b5f8f4452dba15c44d6d99ceec3f71f32c' }
].map(Object.freeze));

const IMAGE_SAFETY_MODEL = Object.freeze({
  repo: SAFETY_REPO,
  revision: SAFETY_REVISION,
  modelId: 'nsfw-image-detection-onnx-fp16',
  name: 'Falconsai NSFW image detection (ONNX, fp16)',
  baseUrl: `https://huggingface.co/${SAFETY_REPO}/resolve/${SAFETY_REVISION}/`,
  // The one file the image engine reads, and the route path it is served under (safety/model.onnx).
  engineFile: 'model.onnx',
  files: SAFETY_FILES
});
const SAFETY_ROUTE_PREFIX = 'safety/';

// Disk rule (Sandeep, 2026-12-03, B6): bytes still to download + 1.5 GB to start; pause below 1 GB.
const START_HEADROOM_BYTES = 1.5e9;
const PAUSE_BELOW_FREE_BYTES = 1e9;
const SUMS_FILE = 'SHA256SUMS';

const SAFE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;

function isSafeRelativePath(value) {
  const text = String(value || '');
  return SAFE_PATH.test(text) && !text.split('/').some(part => part === '.' || part === '..');
}

function totalBytes(manifest = IMAGE_MODEL) {
  return manifest.files.reduce((sum, file) => sum + file.bytes, 0);
}

function requiredFreeBytes(remainingBytes) {
  return Math.max(0, Number(remainingBytes) || 0) + START_HEADROOM_BYTES;
}

function fileUrl(manifest, filePath) {
  if (!isSafeRelativePath(filePath)) throw new Error(`Unsafe model file path: ${filePath}`);
  return new URL(filePath.split('/').map(encodeURIComponent).join('/'), manifest.baseUrl).href;
}

// Production manifests must be https Hugging Face URLs pinned to a commit; the test switch
// (gated) may use an http fixture host.
function validateManifest(manifest, { allowTestHost = false } = {}) {
  const fail = message => { throw new Error(`Invalid image model manifest: ${message}`); };
  if (!manifest || typeof manifest !== 'object') fail('not an object');
  if (!/^[0-9a-f]{40}$/.test(String(manifest.revision || ''))) fail('revision must be a 40-character commit');
  if (!/^[A-Za-z0-9_.-]+$/.test(String(manifest.modelId || ''))) fail('bad modelId');
  let base;
  try { base = new URL(manifest.baseUrl); } catch { fail('bad baseUrl'); }
  if (!base.pathname.endsWith(`/resolve/${manifest.revision}/`)) fail('baseUrl must resolve the pinned revision');
  if (!allowTestHost && (base.protocol !== 'https:' || base.host !== 'huggingface.co')) fail('baseUrl must be https://huggingface.co');
  if (base.search || base.hash || base.username || base.password) fail('baseUrl must be plain');
  if (!Array.isArray(manifest.files) || !manifest.files.length) fail('no files');
  const seen = new Set();
  for (const file of manifest.files) {
    if (!isSafeRelativePath(file?.path)) fail(`unsafe path ${file?.path}`);
    if (seen.has(file.path)) fail(`duplicate path ${file.path}`);
    seen.add(file.path);
    if (!Number.isSafeInteger(file.bytes) || file.bytes <= 0) fail(`bad size for ${file.path}`);
    if (!/^[0-9a-f]{64}$/.test(String(file.sha256 || ''))) fail(`bad SHA-256 for ${file.path}`);
  }
  return manifest;
}

function parseSha256Sums(text) {
  const map = new Map();
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    const match = /^([0-9a-f]{64}) [ *]?(.+)$/.exec(line.trim());
    if (!match) throw new Error('SHA256SUMS has a line it cannot read.');
    map.set(match[2], match[1]);
  }
  return map;
}

// The downloaded SHA256SUMS must list exactly the other pinned files with the same hashes.
function sumsMatchManifest(text, manifest) {
  const sums = parseSha256Sums(text);
  const expected = manifest.files.filter(file => file.path !== SUMS_FILE);
  return sums.size === expected.length && expected.every(file => sums.get(file.path) === file.sha256);
}

module.exports = {
  IMAGE_MODEL, IMAGE_SAFETY_MODEL, SAFETY_ROUTE_PREFIX, START_HEADROOM_BYTES, PAUSE_BELOW_FREE_BYTES, SUMS_FILE,
  isSafeRelativePath, totalBytes, requiredFreeBytes, fileUrl, validateManifest,
  parseSha256Sums, sumsMatchManifest
};
