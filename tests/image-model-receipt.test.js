'use strict';
// Phase 3b: image model download receipt rows (B2).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const receipts = require('../src/privacy-receipt');
const { requestRow, checkRow, REQUEST_TEXT } = require('../src/image-model-download');

const receipt = receipts.createReceipt({ type: 'image-model-setup', label: 'Image model download', query: '' });
const base = 'https://huggingface.co/Sandy231/sd-turbo-onnx-webgpu-fp16/resolve/fdf2b8faed5ac1e1ca80ea08309c11427cd645ca/unet/model.onnx';
receipts.addEntry(receipt.id, requestRow({ url: base }));
receipts.addEntry(receipt.id, requestRow({ url: 'https://us.aws.cdn.hf.co/xet-bridge-us/abc/def?X-Xet-Cas-Uid=public&xip=SECRETHINT&sig=1', redirectFrom: 'huggingface.co' }));
receipts.addEntry(receipt.id, requestRow({ url: base, resumeFrom: 1234 }));
receipts.addEntry(receipt.id, checkRow({ path: 'unet/model.onnx', bytes: 1733823332, ok: true }));
receipts.addEntry(receipt.id, checkRow({ path: 'vae_decoder/model.onnx', bytes: 99138996, ok: false }));

const saved = receipts.getReceipts().find(item => item.id === receipt.id);
assert.equal(saved.type, 'image-model-setup');
assert.equal(saved.label, 'Image model download');
assert.equal(saved.query, '', 'no prompt or query is stored');
const json = JSON.stringify(saved);
assert.equal(json.includes('SECRETHINT'), false, 'signed CDN query strings are not stored');
assert.equal(json.includes('sig='), false);

const [first, redirect, resumed, passed, failed] = saved.entries;
assert.equal(first.category, 'model-download');
assert.equal(first.host, 'huggingface.co');
assert.equal(first.whatWasSent, REQUEST_TEXT);
assert.equal(REQUEST_TEXT, 'model file request – no prompt, image or page content sent');
assert.equal(redirect.host, 'us.aws.cdn.hf.co');
assert.equal(redirect.url, 'https://us.aws.cdn.hf.co/xet-bridge-us/abc/def');
assert.match(redirect.whatWasSent, / \(redirect from huggingface\.co\)$/);
assert.match(resumed.whatWasSent, / \(resume from byte 1234\)$/);
assert.equal(passed.category, 'local-check');
assert.equal(passed.host, 'this device');
assert.equal(passed.url, '');
assert.equal(passed.whatWasSent, 'SHA-256 check passed: unet/model.onnx (1733823332 bytes) – local, nothing sent');
assert.match(failed.whatWasSent, /^SHA-256 check failed: vae_decoder\/model\.onnx – file deleted/);

// Summary: hosts from network rows only; local checks counted separately; cloud check unaffected.
assert.match(saved.summary, /Model files requested from huggingface\.co, us\.aws\.cdn\.hf\.co/);
assert.match(saved.summary, /2 files checked on this device \(no network\)/);
assert.equal(saved.cloudAi.ok, true);

// Offline receipts never count local checks as external requests.
receipts.setOffline(true);
const offline = receipts.createReceipt({ type: 'image-model-setup', label: 'Image model download', query: '' });
receipts.addEntry(offline.id, checkRow({ path: 'a', bytes: 1, ok: true }));
assert.match(receipts.getReceipts().find(item => item.id === offline.id).summary, /^Offline: 0 external requests/);
receipts.setOffline(false);

// Both receipt tables label local-check rows the same way (Sandeep, 2026-12-03).
for (const file of ['src/ask.js', 'src/search.js']) {
  assert.match(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), /entry\.category === 'local-check' \? 'Checked on this device \(no network\)'/, file);
}

console.log('image-model-receipt tests passed');
