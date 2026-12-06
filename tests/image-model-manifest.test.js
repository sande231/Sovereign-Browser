'use strict';
// Phase 3b: the pinned image model manifest.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const m = require('../src/image-model-manifest');

const { IMAGE_MODEL } = m;
// D3 pin (Sandeep, 2026-11-29).
assert.equal(IMAGE_MODEL.repo, 'Sandy231/sd-turbo-onnx-webgpu-fp16');
assert.equal(IMAGE_MODEL.revision, 'fdf2b8faed5ac1e1ca80ea08309c11427cd645ca');
assert.equal(IMAGE_MODEL.baseUrl, 'https://huggingface.co/Sandy231/sd-turbo-onnx-webgpu-fp16/resolve/fdf2b8faed5ac1e1ca80ea08309c11427cd645ca/');
assert.doesNotThrow(() => m.validateManifest(IMAGE_MODEL));

// Phase 3d (E1): the safety classifier pin (verify-hf.py, 2026-12-05). Never the old all-zero placeholder.
const { IMAGE_SAFETY_MODEL } = m;
assert.equal(IMAGE_SAFETY_MODEL.repo, 'Sandy231/nsfw-image-detection-onnx-fp16');
assert.equal(IMAGE_SAFETY_MODEL.revision, '3fe379e0be2800d48a534d459d0963726c449f00');
assert.equal(IMAGE_SAFETY_MODEL.baseUrl, 'https://huggingface.co/Sandy231/nsfw-image-detection-onnx-fp16/resolve/3fe379e0be2800d48a534d459d0963726c449f00/');
assert.doesNotThrow(() => m.validateManifest(IMAGE_SAFETY_MODEL));
assert.deepEqual(IMAGE_SAFETY_MODEL.files.map(file => file.path).sort(),
  ['LICENSE', 'NOTICE.txt', 'README.md', 'SHA256SUMS', 'config.json', 'model.onnx', 'preprocessor_config.json']);
assert.equal(m.totalBytes(IMAGE_SAFETY_MODEL), 171854609);
assert(IMAGE_SAFETY_MODEL.files.some(file => file.path === IMAGE_SAFETY_MODEL.engineFile));

// 16 files: the 15 in SHA256SUMS plus SHA256SUMS itself; 2,515,836,593 bytes.
assert.equal(IMAGE_MODEL.files.length, 16);
assert.equal(m.totalBytes(), 2515836593);
const byPath = Object.fromEntries(IMAGE_MODEL.files.map(file => [file.path, file]));
assert.deepEqual(byPath['unet/model.onnx'], { path: 'unet/model.onnx', bytes: 1733823332, sha256: '42414ff7d8eeaeb302686405aaf9806b8015055c3d569fd0e133093eed257ddb' });
assert.deepEqual(byPath['text_encoder/model.onnx'], { path: 'text_encoder/model.onnx', bytes: 681265617, sha256: '7880e1995a97511ebefeb36706601be7e79906eec2fecec38c20e193e4edd4a6' });
assert.deepEqual(byPath['vae_decoder/model.onnx'], { path: 'vae_decoder/model.onnx', bytes: 99138996, sha256: 'b0c03b84a8fb59a58d9e683e6f617bbd8e9c0ea9be894f32f452451173e834a9' });
assert.equal(byPath.SHA256SUMS.sha256, '2e4d81ac851903d52f396eb726f99a06b8d3ed48fa0036f45276764ea2d23903');
// Small files first; licence and notice before any weights.
assert.equal(IMAGE_MODEL.files[0].path, 'SHA256SUMS');
const order = IMAGE_MODEL.files.map(file => file.path);
assert(order.indexOf('LICENSE.md') < order.indexOf('vae_decoder/model.onnx'));
assert(order.indexOf('NOTICE.txt') < order.indexOf('vae_decoder/model.onnx'));
assert.equal(order.at(-1), 'unet/model.onnx');

// Every URL uses the pinned commit, never a branch.
for (const file of IMAGE_MODEL.files) {
  const url = m.fileUrl(IMAGE_MODEL, file.path);
  assert(url.startsWith(`https://huggingface.co/Sandy231/sd-turbo-onnx-webgpu-fp16/resolve/${IMAGE_MODEL.revision}/`), url);
  assert(!/\/resolve\/main\//.test(url));
}

// The bundled licence and notice (shown in-app, B3) are the pinned files.
for (const name of ['LICENSE.md', 'NOTICE.txt']) {
  const bytes = fs.readFileSync(path.join(__dirname, '../src/licenses/sd-turbo', name));
  assert.equal(bytes.length, byPath[name].bytes, name);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), byPath[name].sha256, name);
}

// SHA256SUMS cross-check.
const sums = IMAGE_MODEL.files.filter(file => file.path !== 'SHA256SUMS').map(file => `${file.sha256}  ${file.path}`).join('\n') + '\n';
assert.equal(m.sumsMatchManifest(sums, IMAGE_MODEL), true);
assert.equal(m.sumsMatchManifest(sums.replace('42414ff7', '00000000'), IMAGE_MODEL), false);
assert.equal(m.sumsMatchManifest(sums + `${'a'.repeat(64)}  extra.bin\n`, IMAGE_MODEL), false);
assert.equal(m.sumsMatchManifest(sums.split('\n').slice(1).join('\n'), IMAGE_MODEL), false);
assert.throws(() => m.parseSha256Sums('not a sums line'), /cannot read/);

// Path safety.
for (const bad of ['../x', '/etc/passwd', 'a/../b', 'a//b', '', '.', 'a/./b', 'a\\b', 'C:/x', '.hidden', 'a/.']) assert.equal(m.isSafeRelativePath(bad), false, bad);
for (const good of ['unet/model.onnx', 'SHA256SUMS', 'tokenizer/vocab.json']) assert.equal(m.isSafeRelativePath(good), true, good);
assert.throws(() => m.fileUrl(IMAGE_MODEL, '../x'), /Unsafe/);

// Production manifests must be https huggingface.co at the pinned revision.
const bad = patch => ({ ...IMAGE_MODEL, ...patch });
assert.throws(() => m.validateManifest(bad({ revision: 'main' })), /40-character/);
assert.throws(() => m.validateManifest(bad({ baseUrl: 'https://huggingface.co/Sandy231/sd-turbo-onnx-webgpu-fp16/resolve/main/' })), /pinned revision/);
assert.throws(() => m.validateManifest(bad({ baseUrl: `http://huggingface.co/x/resolve/${IMAGE_MODEL.revision}/` })), /huggingface\.co/);
assert.throws(() => m.validateManifest(bad({ baseUrl: `https://evil.example/x/resolve/${IMAGE_MODEL.revision}/` })), /huggingface\.co/);
assert.doesNotThrow(() => m.validateManifest(bad({ baseUrl: `http://hf.test:1/x/resolve/${IMAGE_MODEL.revision}/` }), { allowTestHost: true }));
assert.throws(() => m.validateManifest(bad({ files: [...IMAGE_MODEL.files, IMAGE_MODEL.files[0]] })), /duplicate/);
assert.throws(() => m.validateManifest(bad({ files: [{ path: '../x', bytes: 1, sha256: 'a'.repeat(64) }] })), /unsafe/);
assert.throws(() => m.validateManifest(bad({ files: [{ path: 'x', bytes: 0, sha256: 'a'.repeat(64) }] })), /size/);
assert.throws(() => m.validateManifest(bad({ files: [{ path: 'x', bytes: 1, sha256: 'xyz' }] })), /SHA-256/);

// Disk rule (B6): still-to-download + 1.5 GB to start; pause below 1 GB.
assert.equal(m.requiredFreeBytes(m.totalBytes()), 2515836593 + 1.5e9);
assert(m.requiredFreeBytes(m.totalBytes()) > 4.0e9 && m.requiredFreeBytes(m.totalBytes()) < 4.1e9);
assert.equal(m.requiredFreeBytes(1e9), 2.5e9);
assert.equal(m.requiredFreeBytes(-5), 1.5e9);
assert.equal(m.PAUSE_BELOW_FREE_BYTES, 1e9);

console.log('image-model-manifest tests passed');
