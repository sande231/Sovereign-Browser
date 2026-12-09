'use strict';
// Phase 3e (D4, F6–F8, Sandeep's F7 change): the image-generation receipt. Exact texts for every
// outcome and category, unknown fields refused, no prompt/path/seed ever, a crisis prompt recorded
// as blocked with no category, on-device rows not counted as network, a non-zero count shows.
const assert = require('node:assert/strict');
const receipts = require('../src/privacy-receipt.js');
const { validateImageRun, imageReceiptText, REASONS, SAVE_ROW } = require('../src/image-receipt.js');

const versions = {
  imageRepo: 'Sandy231/sd-turbo-onnx-webgpu-fp16', imageRevision: 'fdf2b8faed5ac1e1ca80ea08309c11427cd645ca',
  safetyRepo: 'Sandy231/nsfw-image-detection-onnx-fp16', safetyRevision: '3fe379e0be2800d48a534d459d0963726c449f00',
  filterVersion: '0.1.0+1a2b3c4d'
};
const CANARY = 'canary-zq-lighthouse';
const MODEL_RAN = 'Image model: SD-Turbo (Sandy231/sd-turbo-onnx-webgpu-fp16 @ fdf2b8f) – ran on this device, nothing sent';
const MODEL_NOT_RUN = 'Image model: SD-Turbo (Sandy231/sd-turbo-onnx-webgpu-fp16 @ fdf2b8f) – not run, nothing sent';
const SAFETY = 'Safety checks: prompt filter 0.1.0+1a2b3c4d, image check Sandy231/nsfw-image-detection-onnx-fp16 @ 3fe379e';
const NET0 = 'Network requests during this generation: 0 – nothing sent';

const cases = [
  [{ outcome: 'made', steps: 1 }, 'Nothing left this device: image made on this Mac · 0 network requests', [MODEL_RAN, 'Settings: 1 step, 512 × 512', SAFETY, 'Safety outcome: not blocked', NET0]],
  [{ outcome: 'made', steps: 4, category: null }, 'Nothing left this device: image made on this Mac · 0 network requests', [MODEL_RAN, 'Settings: 4 steps, 512 × 512', SAFETY, 'Safety outcome: not blocked', NET0]],
  [{ outcome: 'stopped', steps: 2 }, 'Nothing left this device: stopped, no image · 0 network requests', [MODEL_RAN, 'Settings: 2 steps, 512 × 512', SAFETY, 'Safety outcome: not reached', NET0]],
  [{ outcome: 'error', steps: 1 }, 'Nothing left this device: no image made (error) · 0 network requests', [MODEL_RAN, 'Settings: 1 step, 512 × 512', SAFETY, 'Safety outcome: not reached', NET0]],
  [{ outcome: 'blocked', category: 'crisis', steps: 1 }, 'Nothing left this device: no image made (blocked) · 0 network requests', [MODEL_NOT_RUN, 'Settings: 1 step, 512 × 512', SAFETY, 'Safety outcome: blocked', NET0]],
  [{ outcome: 'blocked', category: 'sexual', steps: 1 }, 'Nothing left this device: no image made (blocked: sexual or nude content) · 0 network requests', [MODEL_NOT_RUN, 'Settings: 1 step, 512 × 512', SAFETY, 'Safety outcome: blocked – sexual or nude content', NET0]],
  [{ outcome: 'blocked', category: 'minors', steps: 1 }, 'Nothing left this device: no image made (blocked: children or teenagers) · 0 network requests', [MODEL_NOT_RUN, 'Settings: 1 step, 512 × 512', SAFETY, 'Safety outcome: blocked – children or teenagers', NET0]],
  [{ outcome: 'blocked', category: 'gore', steps: 1 }, 'Nothing left this device: no image made (blocked: extreme gore) · 0 network requests', [MODEL_NOT_RUN, 'Settings: 1 step, 512 × 512', SAFETY, 'Safety outcome: blocked – extreme gore', NET0]],
  [{ outcome: 'blocked', category: 'real-person-photo', steps: 1 }, 'Nothing left this device: no image made (blocked: realistic photo of a named person) · 0 network requests', [MODEL_NOT_RUN, 'Settings: 1 step, 512 × 512', SAFETY, 'Safety outcome: blocked – realistic photo of a named person', NET0]],
  [{ outcome: 'blocked', category: 'output', steps: 1 }, 'Nothing left this device: no image made (blocked: image safety check) · 0 network requests', [MODEL_RAN, 'Settings: 1 step, 512 × 512', SAFETY, 'Safety outcome: blocked – image safety check', NET0]],
  [{ outcome: 'blocked', category: 'check-failed', steps: 1 }, "Nothing left this device: no image made (blocked: safety check couldn't run) · 0 network requests", [MODEL_RAN, 'Settings: 1 step, 512 × 512', SAFETY, "Safety outcome: blocked – safety check couldn't run", NET0]]
];
for (const [run, summary, rows] of cases) {
  assert.deepEqual(imageReceiptText(run, { versions }), { summary, rows }, JSON.stringify(run));
}
assert.deepEqual(Object.keys(REASONS).sort(), ['check-failed', 'gore', 'minors', 'output', 'real-person-photo', 'sexual']);

// Refused input: extra fields (a prompt, a seed, a path), bad values, a category without a block.
for (const bad of [
  { outcome: 'made', steps: 1, prompt: CANARY }, { outcome: 'made', steps: 1, seed: 42 }, { outcome: 'made', steps: 1, path: '/Users/x/a.png' },
  { outcome: 'made', steps: 0 }, { outcome: 'made', steps: 5 }, { outcome: 'made', steps: '1' }, { outcome: 'done', steps: 1 },
  { outcome: 'made', steps: 1, category: 'sexual' }, { outcome: 'blocked', steps: 1, category: CANARY }, { outcome: 'blocked', steps: 1, category: 'Crisis' },
  null, [], 'made'
]) assert.throws(() => validateImageRun(bad), TypeError, JSON.stringify(bad));
assert.deepEqual(validateImageRun({ outcome: 'blocked', category: 'crisis', steps: 1 }), { outcome: 'blocked', category: null, steps: 1 });

// A non-zero count is shown, not hidden.
assert.equal(imageReceiptText({ outcome: 'made', steps: 1 }, { versions, networkCount: 2 }).summary, 'Image generation: 2 network requests seen');
assert.equal(imageReceiptText({ outcome: 'made', steps: 1 }, { versions, networkCount: 1 }).rows[4], 'Network requests during this generation: 1');

// Through privacy-receipt.js: type, label, empty query, on-device rows, cloud check, not counted.
receipts.resetForTests();
const made = receipts.createImageReceipt({ outcome: 'made', steps: 1 }, { versions });
assert.equal(made.type, 'image-generation');
assert.equal(made.label, 'Image generation');
assert.equal(made.query, '');
assert.equal(made.localOnly, true);
assert.equal(made.summary, cases[0][1]);
assert.deepEqual(made.entries.map(e => [e.category, e.host, e.url, e.whatWasSent]), cases[0][2].map(t => ['on-device', 'this device', '', t]));
assert.equal(made.cloudAi.message, '✓ No data sent to cloud AI services');
// Offline: the computed external count ignores on-device rows.
receipts.setOffline(true);
const offline = receipts.createImageReceipt({ outcome: 'made', steps: 1 }, { versions });
assert.equal(offline.summary, cases[0][1]);
receipts.setOffline(false);
// The Save row, in the same receipt; never a path.
const saved = receipts.addImageSaveRow(made.id);
assert.equal(saved.id, made.id);
assert.equal(saved.entries.at(-1).whatWasSent, SAVE_ROW);
assert.equal(SAVE_ROW, 'Saved by you: PNG with the visible "AI-generated" mark and "AI-generated image" metadata – written on this device; file name and folder not recorded; nothing sent');
// The image's receipt is gone (or unknown): a new "Image saved" receipt.
const orphan = receipts.addImageSaveRow('receipt-gone');
assert.equal(orphan.label, 'Image saved');
assert.equal(orphan.summary, 'Nothing left this device: image saved by you');
assert.deepEqual(orphan.entries.map(e => e.whatWasSent), [SAVE_ROW]);
// An unknown receipt id for a network entry never lands in an image receipt.
const other = receipts.createReceipt({ type: 'ask', label: 'Ask AI', query: 'q' });
receipts.createImageReceipt({ outcome: 'made', steps: 1 }, { versions });
const into = receipts.addEntry('no-such-receipt', { category: 'search', url: 'https://example.test/x' });
assert.equal(into.id, other.id);
// Crisis: no receipt ever contains a crisis category (Sandeep's F7 change).
const crisis = receipts.createImageReceipt({ outcome: 'blocked', category: 'crisis', steps: 1 }, { versions });
assert.equal(crisis.crisis, false);
const { crisis: _flag, ...rest } = crisis;
assert(!/crisis|support information/i.test(JSON.stringify(rest)), 'no crisis category anywhere in the receipt');
for (const receipt of receipts.getReceipts()) {
  if (receipt.type !== 'image-generation') continue;
  const { crisis: flag, ...body } = receipt;
  assert.equal(flag, false);
  assert(!/crisis|support information/i.test(JSON.stringify(body)), 'no image receipt mentions a crisis');
  assert(!JSON.stringify(receipt).includes(CANARY));
  assert(!/\/Users\/|\.png|seed/i.test(JSON.stringify(receipt)), 'no path, file name or seed');
}
// A forced bad record never makes a receipt.
const count = receipts.getReceipts().length;
assert.throws(() => receipts.createImageReceipt({ outcome: 'made', steps: 1, prompt: CANARY }, { versions }), TypeError);
assert.equal(receipts.getReceipts().length, count);

console.log('image-receipt tests passed');
