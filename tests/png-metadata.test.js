'use strict';
// Phase 3e (D7, F4, F5): the saved PNG. Exact chunk list and order, "AI-generated image" metadata,
// the IPTC marker, no time chunk, valid CRCs, pixels round-trip, and no way to pass a prompt in.
const assert = require('node:assert/strict');
const { encodePng, readPngChunks, decodeOwnPng, COMMENT, SOFTWARE, DIGITAL_SOURCE_TYPE } = require('../src/png-write.js');
const { applyMark } = require('../src/image-mark.js');

const CANARY = 'canary-prompt-zx81-lighthouse';
const rgba = new Uint8Array(512 * 512 * 4);
for (let i = 0; i < rgba.length; i += 4) { rgba[i] = (i >> 2) & 255; rgba[i + 1] = (i >> 10) & 255; rgba[i + 2] = 99; rgba[i + 3] = 255; }
applyMark(rgba, 512, 512);
const png = encodePng(rgba, 512, 512);

const chunks = readPngChunks(png);
assert.deepEqual(chunks.map(c => c.type), ['IHDR', 'tEXt', 'tEXt', 'iTXt', 'IDAT', 'IEND']);
const ihdr = chunks[0].data;
assert.deepEqual([ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), ihdr[8], ihdr[9], ihdr[10], ihdr[11], ihdr[12]], [512, 512, 8, 6, 0, 0, 0]);
assert.equal(chunks[1].data.toString('latin1'), `Software\0${SOFTWARE}`);
assert.equal(SOFTWARE, 'Sovereign (local SD-Turbo)');
assert.equal(chunks[2].data.toString('latin1'), `Comment\0${COMMENT}`);
assert.equal(COMMENT, 'AI-generated image');
const xmp = chunks[3].data.toString('utf8');
assert(xmp.startsWith('XML:com.adobe.xmp\0\0\0\0\0'), 'iTXt keyword, uncompressed, no language');
assert.equal(DIGITAL_SOURCE_TYPE, 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia');
assert(xmp.includes(`<Iptc4xmpExt:DigitalSourceType>${DIGITAL_SOURCE_TYPE}</Iptc4xmpExt:DigitalSourceType>`));
assert(xmp.includes('>AI-generated image</rdf:li>'));
assert(!chunks.some(c => c.type === 'tIME'), 'no time chunk');

// Nothing else in the text: no date, user, host, path or version.
const text = Buffer.concat(chunks.filter(c => c.type !== 'IDAT').map(c => c.data)).toString('latin1');
for (const word of [require('node:os').userInfo().username, require('node:os').hostname(), '/Users/', 'seed', 'prompt', 'steps', '2026', require('../package.json').version]) {
  assert(!text.includes(word), `metadata has no "${word}"`);
}
// Pixels round-trip exactly.
const decoded = decodeOwnPng(png);
assert.equal(decoded.width, 512);
assert(Buffer.from(decoded.rgba).equals(Buffer.from(rgba)));

// The encoder takes only pixels and size: a prompt can't be passed, and never appears.
assert.throws(() => encodePng(rgba, 512, 512, { prompt: CANARY }), /pixels, width and height only/);
assert(!png.includes(Buffer.from(CANARY)));
assert.throws(() => encodePng(new Uint8Array(10), 512, 512), /does not match/);
assert.throws(() => readPngChunks(Buffer.from('nope')), /Not a PNG/);
const broken = Buffer.from(png); broken[40] ^= 1;
assert.throws(() => readPngChunks(broken), /Bad CRC/);
assert.equal(encodePng.length, 3);

console.log('png-metadata tests passed');
