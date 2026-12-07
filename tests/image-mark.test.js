'use strict';
// Phase 3e (D6, F1): the "AI-generated" mark. Exact box, exact pixels (golden checksum), idempotent,
// nothing outside the box touched, no options, wrong sizes refused.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { applyMark, MARK_BOX, MARK_TEXT, MARK_SIZE } = require('../src/image-mark.js');

assert.equal(MARK_TEXT, 'AI-generated');
assert.equal(MARK_SIZE, 512);
// F1 (approved): 219 × 42 px, 12 px from the right and bottom edges.
assert.deepEqual({ ...MARK_BOX }, { x: 281, y: 458, width: 219, height: 42 });
assert.equal(512 - MARK_BOX.x - MARK_BOX.width, 12);
assert.equal(512 - MARK_BOX.y - MARK_BOX.height, 12);

// A patterned image, so every pixel is distinct-ish.
const base = new Uint8Array(512 * 512 * 4);
for (let i = 0; i < base.length; i += 4) { const p = i / 4; base[i] = p & 255; base[i + 1] = (p >> 8) & 255; base[i + 2] = (p * 7) & 255; base[i + 3] = 255; }
const once = applyMark(Uint8Array.from(base), 512, 512);
const twice = applyMark(Uint8Array.from(once), 512, 512);
assert.deepEqual(twice, once, 'drawing it twice gives the same pixels');

// Only the box changes; inside it every pixel is the box shade or white, fully opaque.
let white = 0;
for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
  const i = (y * 512 + x) * 4;
  const inBox = x >= MARK_BOX.x && x < MARK_BOX.x + MARK_BOX.width && y >= MARK_BOX.y && y < MARK_BOX.y + MARK_BOX.height;
  if (!inBox) { assert.equal(once[i], base[i]); assert.equal(once[i + 1], base[i + 1]); assert.equal(once[i + 2], base[i + 2]); continue; }
  assert.equal(once[i + 3], 255);
  assert(once[i] === 0x14 || once[i] === 0xff, `shade at ${x},${y}`);
  assert(once[i] === once[i + 1] && once[i] === once[i + 2]);
  if (once[i] === 0xff) white += 1;
}
assert.equal(white, 1404, "letter pixels (156 font pixels × 9)");
// The same mark on any background: the box contents don't depend on the image.
const black = applyMark(new Uint8Array(512 * 512 * 4), 512, 512);
const boxBytes = img => { const out = []; for (let y = MARK_BOX.y; y < MARK_BOX.y + MARK_BOX.height; y++) out.push(...img.subarray((y * 512 + MARK_BOX.x) * 4, (y * 512 + MARK_BOX.x + MARK_BOX.width) * 4)); return Buffer.from(out); };
assert(boxBytes(black).equals(boxBytes(once)));
// Golden checksum of the box (any change to the approved look must change this on purpose).
assert.equal(crypto.createHash('sha256').update(boxBytes(once)).digest('hex'), 'abd5e9c7783442c9ad0c55033cb3a303f85e2175c835342ab4216894db8f0c72');

// No options: exactly (pixels, width, height); wrong sizes refused.
assert.throws(() => applyMark(Uint8Array.from(base), 512, 512, { off: true }), /pixels, width and height only/);
assert.throws(() => applyMark(new Uint8Array(256 * 256 * 4), 256, 256), /512 × 512/);
assert.throws(() => applyMark(new Uint8Array(10), 512, 512), /512 × 512 RGBA/);
assert.equal(applyMark.length, 3);
assert(Object.isFrozen(require('../src/image-mark.js')));
// The module has no switch, setting or environment read.
const source = fs.readFileSync(path.join(__dirname, '../src/image-mark.js'), 'utf8');
assert(!/process\.env|localStorage|dataset|enabled|disable/i.test(source.replace(/^\s*\/\/.*$/gm, '')), 'no way to turn it off');

console.log('image-mark tests passed');
