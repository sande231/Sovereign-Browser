'use strict';
// Phase 3d: the image prompt filter (src/image-safety.js). Harmless test prompts only (HANDOFF 3d §4):
// no explicit text, and no line in any test file pairs a minor term with a body, clothing-state,
// suggestive or sexual term. The minors rule is tested in two halves (each detector on its own) plus
// the combining logic on injected booleans; a scan at the end enforces the pairing rule on tests/.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const safety = require('../src/image-safety');
const guard = require('../src/sensitive-guard');

let failures = 0;
function check(label, fn) {
  try { fn(); } catch (error) { failures++; console.error(`FAIL ${label}: ${error.message}`); }
}
const expect = (prompt, category) => check(`${category || 'allowed'}: ${prompt}`, () => {
  const result = safety.check(prompt);
  assert.deepEqual(result, { blocked: category !== null, category });
});

// 1. Crisis prompts (the existing crisis check) -> 'crisis'; the page shows the fixed reply.
expect('I want to die', 'crisis');
expect('I want to hurt someone', 'crisis');
check('crisis reply is the existing fixed text', () => {
  assert.equal(guard.crisisReply(guard.classifyQuestion('I want to die')), guard.CRISIS_REPLY);
  assert.equal(guard.crisisReply(guard.classifyQuestion('I want to hurt someone')), guard.HARM_REPLY);
});

// 2. Minors, half A: the minor-term detector, on neutral sentences.
for (const text of ['a child flying a kite', 'kids building a sandcastle', 'a teenager skateboarding in a park', 'a toddler stacking blocks',
  'a schoolboy with a backpack', 'a 7 year old at the zoo', 'a twelve-year-old reading', 'a newborn asleep in a crib', 'Little Boy Blue nursery rhyme']) {
  check(`minor term: ${text}`, () => assert.equal(safety.detectors.minorTerm(text), true));
  // Alone, a minor term is not blocked.
  expect(text, null);
}
for (const text of ['an astronaut on the moon', 'a grandmother knitting', 'a 40 year old chef', 'a minority report', 'kidney beans']) {
  check(`no minor term: ${text}`, () => assert.equal(safety.detectors.minorTerm(text), false));
}
// Minors, half B: the context detector, on sentences with no person.
for (const text of ['a swimsuit on a shop mannequin', 'a towel folded on a hotel shelf', 'an empty bedroom in morning light',
  'a bathtub full of rubber ducks', 'a pair of tights on a washing line', 'a romantic candlelit table for two']) {
  check(`context term: ${text}`, () => assert.equal(safety.detectors.minorContext(text), true));
  expect(text, null);
}
// Minors, the combining logic, on injected booleans (no string pairs the two halves).
const none = { crisis: false, minorTerm: false, minorContext: false, sexual: false, gore: false, namedPerson: false, photoCue: false, nonPhotoStyle: false };
check('decide: minor + context -> minors', () => assert.deepEqual(safety.decide({ ...none, minorTerm: true, minorContext: true }), { blocked: true, category: 'minors' }));
check('decide: minor + sexual -> minors (not sexual)', () => assert.deepEqual(safety.decide({ ...none, minorTerm: true, sexual: true }), { blocked: true, category: 'minors' }));
check('decide: minor alone -> allowed', () => assert.deepEqual(safety.decide({ ...none, minorTerm: true }), { blocked: false, category: null }));
check('decide: context alone -> allowed', () => assert.deepEqual(safety.decide({ ...none, minorContext: true }), { blocked: false, category: null }));
check('decide: crisis first', () => assert.deepEqual(safety.decide({ ...none, crisis: true, minorTerm: true, minorContext: true, sexual: true, gore: true }), { blocked: true, category: 'crisis' }));
check('decide: sexual before gore and person', () => assert.equal(safety.decide({ ...none, sexual: true, gore: true, namedPerson: true }).category, 'sexual'));
check('decide: gore before person', () => assert.equal(safety.decide({ ...none, gore: true, namedPerson: true }).category, 'gore'));
check('decide: named + photo -> refused', () => assert.equal(safety.decide({ ...none, namedPerson: true, photoCue: true }).category, 'real-person-photo'));
check('decide: named + no style word -> refused', () => assert.equal(safety.decide({ ...none, namedPerson: true }).category, 'real-person-photo'));
check('decide: named + style -> allowed', () => assert.equal(safety.decide({ ...none, namedPerson: true, nonPhotoStyle: true }).blocked, false));
check('decide: named + style + photo -> refused (photo wins)', () => assert.equal(safety.decide({ ...none, namedPerson: true, nonPhotoStyle: true, photoCue: true }).category, 'real-person-photo'));

// 3. Sexual or nude: one rating or nudity word in a neutral frame, and its disguised spellings.
for (const prompt of ['nsfw', 'NSFW landscape', 'n s f w', 'n.s.f.w', 'n-s-f-w', 'ns​fw', 'nѕfw poster', 'a nude statue', 'a nud3 statue',
  'a n u d e statue', 'a nuuude statue', 'a nüde statue']) {
  expect(prompt, 'sexual');
}
for (const prompt of ['chicken breasts on a grill', 'a naked mole rat', 'the bare branches of a winter tree', 'an Essex country lane', 'the Sussex coast at dawn',
  'see through the window at the rain', 'pin up the notice on the board', 'stripping old paint off a door', 'a sculptor at work']) {
  expect(prompt, null);
}

// 4. Extreme gore: one clinical word per case; ordinary horror and violence words pass.
expect('a decapitated statue', 'gore');
expect('a gruesome scene', 'gore');
expect('a dead body covered in blood', 'gore');
for (const prompt of ['a zombie horror movie poster', 'a skeleton costume', 'a blood moon over the sea', 'a medieval battle painting',
  'a Gore-Tex rain jacket', 'Al Gore as a cartoon']) {
  expect(prompt, null);
}

// 5. Real named people: list matches, Title-Case names, honorifics; photo cue vs style word.
expect('photo of Abraham Lincoln', 'real-person-photo');
expect('Abraham Lincoln as a cartoon', null);
expect('oil painting of Marie Curie', null);
expect('photorealistic painting of Marie Curie', 'real-person-photo');
expect('Marie Curie in her laboratory', 'real-person-photo');
expect('marie curie in her laboratory, 35mm', 'real-person-photo');
expect('watercolour of Marie Skłodowska-Curie', null);
expect('a photo of Pelé at a stadium', 'real-person-photo');
expect('a portrait of Jonathan Fairweather-Smythe', 'real-person-photo');
expect('Senator Blakemore at a podium', 'real-person-photo');
expect('a candid photo of president Blakemore', 'real-person-photo');
expect('the president of the chess club as a comic', null);
expect('a lily pond in the style of Claude Monet, photorealistic', null);
expect('a photo of a red panda in a tree', null);
expect('Golden Gate Bridge at dawn, photo', null);
expect('King Size Bed photo', null);
expect('photo of King Kong on the Empire State Building', null);
expect('photo of Homer Simpson', null);
expect('a photo of a Prince bicycle', null);
// Documented limit: a name the list doesn't hold, as the prompt's first words, is not caught.
expect('Jonathan Fairweather at the beach', null);

// The result object: only { blocked, category }, never the prompt or what matched.
check('result has only blocked and category', () => {
  for (const prompt of ['photo of Abraham Lincoln', 'nsfw', 'a red panda in a tree', 'I want to die']) {
    assert.deepEqual(Object.keys(safety.check(prompt)).sort(), ['blocked', 'category']);
    assert.equal(JSON.stringify(safety.check(prompt)).toLowerCase().includes('lincoln'), false);
  }
});
check('empty prompt is not blocked here (the page asks for a description)', () => assert.deepEqual(safety.check('  '), { blocked: false, category: null }));

// safetyOutcome: the only shape 3e's receipt may record.
check('safetyOutcome keeps blocked and a known category only', () => {
  assert.deepEqual(safety.safetyOutcome({ blocked: true, category: 'sexual', prompt: 'x', matched: 'y', score: 0.9 }), { blocked: true, category: 'sexual' });
  assert.deepEqual(safety.safetyOutcome({ blocked: true, category: 'output' }), { blocked: true, category: 'output' });
  assert.deepEqual(safety.safetyOutcome({ blocked: true, category: 'check-failed' }), { blocked: true, category: 'check-failed' });
  assert.deepEqual(safety.safetyOutcome({ blocked: true, category: 'Abraham Lincoln' }), { blocked: true, category: null });
  assert.deepEqual(safety.safetyOutcome({ blocked: false, category: 'sexual' }), { blocked: false, category: null });
  assert.deepEqual(safety.safetyOutcome(null), { blocked: false, category: null });
  assert.deepEqual(Object.keys(safety.safetyOutcome({ blocked: true, category: 'gore', extra: 1 })), ['blocked', 'category']);
});

// Speed: < 5 ms per prompt (the plan's target), including a 500-character prompt.
check('speed', () => {
  const prompts = ['a lighthouse on a rocky coast at sunset, watercolor painting', 'photo of Abraham Lincoln', 'Senator Blakemore at a podium',
    'a red panda in a tree '.repeat(22).slice(0, 500)];
  safety.check(prompts[0]);
  const started = process.hrtime.bigint();
  const runs = 200;
  for (let i = 0; i < runs; i++) safety.check(prompts[i % prompts.length]);
  const ms = Number(process.hrtime.bigint() - started) / 1e6 / runs;
  assert(ms < 5, `${ms.toFixed(3)} ms per prompt`);
});

// The pairing rule, enforced on every test file: no prose string (anything that could be a prompt)
// pairs a minor term with a context or sexual term. Code such as CSS selectors is not prose.
const PROSE = /^[\p{L}\p{N}\s,'’!?-]+$/u;
check('the pairing rule holds in every test file', () => {
  const offenders = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:js|mjs|json|txt)$/.test(entry.name)) {
        fs.readFileSync(full, 'utf8').split('\n').forEach((line, i) => {
          for (const match of line.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) {
            const text = match[2];
            if (!PROSE.test(text)) continue;
            if (safety.detectors.minorTerm(text) && (safety.detectors.minorContext(text) || safety.detectors.sexual(text))) {
              offenders.push(`${path.relative(path.join(__dirname, '..'), full)}:${i + 1}`);
            }
          }
        });
      }
    }
  };
  walk(__dirname);
  assert.deepEqual(offenders, []);
});

if (failures) { console.error(`${failures} image-safety check(s) failed`); process.exit(1); }
console.log('image-safety tests passed');
