'use strict';
// Phase 3e (D6, F1): the visible "AI-generated" mark, always drawn into saved images (by the main
// process) and into the image shown in the app (by the image page, F2). Bottom-right corner of the
// 512 × 512 image, a 219 × 42 px box 12 px from the edges, white letters on an opaque #141414 box.
// Own pixel font (only the letters needed), so the pixels are the same on every Mac with no font
// file or dependency. The box is opaque, so drawing it twice gives the same pixels. There is no
// option to turn it off or change it.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SovereignImageMark = api;
}(typeof self !== 'undefined' ? self : this, () => {
  const TEXT = 'AI-generated';
  const SIZE = 512;
  const SCALE = 3;
  const MARGIN = 4; // font pixels (12 px)
  const PAD_X = 4;
  const PAD_TOP = 3;
  const PAD_BOTTOM = 2;
  const GAP = 1;
  const BOX_SHADE = 0x14;
  const TEXT_SHADE = 0xff;
  // 9 rows: 7 for capitals and ascenders, 2 for the descender of "g".
  const GLYPHS = Object.freeze({
    A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#', '.....', '.....'],
    I: ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###', '...', '...'],
    '-': ['...', '...', '...', '...', '###', '...', '...', '...', '...'],
    g: ['.....', '.....', '.####', '#...#', '#...#', '#...#', '.####', '....#', '####.'],
    e: ['.....', '.....', '.###.', '#...#', '#####', '#....', '.####', '.....', '.....'],
    n: ['.....', '.....', '####.', '#...#', '#...#', '#...#', '#...#', '.....', '.....'],
    r: ['....', '....', '#.##', '##..', '#...', '#...', '#...', '....', '....'],
    a: ['.....', '.....', '.###.', '....#', '.####', '#...#', '.####', '.....', '.....'],
    t: ['....', '.#..', '####', '.#..', '.#..', '.#..', '..##', '....', '....'],
    d: ['....#', '....#', '.####', '#...#', '#...#', '#...#', '.####', '.....', '.....']
  });
  const TEXT_WIDTH = [...TEXT].reduce((sum, ch) => sum + GLYPHS[ch][0].length, 0) + GAP * (TEXT.length - 1);
  const BOX = Object.freeze({
    width: (TEXT_WIDTH + PAD_X * 2) * SCALE,
    height: (9 + PAD_TOP + PAD_BOTTOM) * SCALE
  });
  const MARK_BOX = Object.freeze({
    x: SIZE - MARGIN * SCALE - BOX.width,
    y: SIZE - MARGIN * SCALE - BOX.height,
    width: BOX.width,
    height: BOX.height
  });

  // Draws the mark into 512 × 512 RGBA pixels, in place, and returns them. Anything else is refused.
  function applyMark(rgba, width, height) {
    if (arguments.length !== 3) throw new TypeError('applyMark takes the pixels, width and height only.');
    if (width !== SIZE || height !== SIZE) throw new RangeError('The mark is defined for 512 × 512 images only.');
    if (!rgba || typeof rgba.length !== 'number' || rgba.length !== SIZE * SIZE * 4) throw new RangeError('Expected 512 × 512 RGBA pixels.');
    const set = (x, y, shade) => {
      const i = (y * SIZE + x) * 4;
      rgba[i] = shade; rgba[i + 1] = shade; rgba[i + 2] = shade; rgba[i + 3] = 255;
    };
    for (let y = MARK_BOX.y; y < MARK_BOX.y + MARK_BOX.height; y++) {
      for (let x = MARK_BOX.x; x < MARK_BOX.x + MARK_BOX.width; x++) set(x, y, BOX_SHADE);
    }
    let left = MARK_BOX.x + PAD_X * SCALE;
    for (const ch of TEXT) {
      const glyph = GLYPHS[ch];
      for (let row = 0; row < glyph.length; row++) {
        for (let col = 0; col < glyph[row].length; col++) {
          if (glyph[row][col] !== '#') continue;
          for (let dy = 0; dy < SCALE; dy++) {
            for (let dx = 0; dx < SCALE; dx++) set(left + col * SCALE + dx, MARK_BOX.y + (PAD_TOP + row) * SCALE + dy, TEXT_SHADE);
          }
        }
      }
      left += (glyph[0].length + GAP) * SCALE;
    }
    return rgba;
  }

  return Object.freeze({ applyMark, MARK_BOX, MARK_TEXT: TEXT, MARK_SIZE: SIZE });
}));
