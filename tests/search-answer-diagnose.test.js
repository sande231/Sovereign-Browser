// Phase 2.5a probe: diagnoseSearchAnswer mirrors finalizeSearchAnswerWithMeta and leaks no text.
const assert = require('node:assert/strict');
const utils = require('../src/search-utils.js');

const question = 'Why is the sky blue?';
const passageOne = 'Sunlight is scattered by gas molecules in the atmosphere. Blue light is scattered more than red light because it travels as shorter waves.';
const passageTwo = 'Rayleigh scattering spreads shorter blue wavelengths across the whole sky, so the daytime sky looks blue to people on the ground.';
const results = [
  { id: 1, title: 'Atmosphere and light', url: 'https://one.example.test/sky', snippet: passageOne, evidenceMode: 'page', selectedPassages: [passageOne] },
  { id: 2, title: 'Rayleigh scattering explained', url: 'https://two.example.test/rayleigh', snippet: passageTwo, evidenceMode: 'page', selectedPassages: [passageTwo] }
];

const good1 = 'Blue light is scattered more than red light by gas molecules in the atmosphere [1].';
const good2 = 'Rayleigh scattering spreads the shorter blue wavelengths across the whole daytime sky [2].';
const fixtures = {
  F1: { text: '', reason: 'model-output-empty' },
  F2: { text: `${good1} The evidence is insufficient to explain the colour of sunsets [1].`, reason: 'model-output-insufficient' },
  F3: { text: 'Cats are small mammals that like to sleep for many hours each day [1].', reason: 'model-output-had-no-supported-citations' },
  F4: { text: `${good1} ${good2} Scientists agree on this point completely [7].`, reason: 'model-output-had-invalid-citations' },
  F5: { text: `Based on the evidence provided, ${good1.charAt(0).toLowerCase()}${good1.slice(1)} ${good2}`, reason: 'model-output-contained-process-text' },
  F6: { text: good1, reason: 'model-output-too-thin-for-causal-question' },
  pass: { text: `${good1} ${good2}`, reason: 'model-output-passed-checks' }
};

for (const [name, fixture] of Object.entries(fixtures)) {
  const final = utils.finalizeSearchAnswerWithMeta(fixture.text, results, question);
  const probe = utils.diagnoseSearchAnswer(fixture.text, results, question);
  assert.equal(final.reason, fixture.reason, `${name}: finalize reason`);
  assert.equal(probe.reason, final.reason, `${name}: probe mirrors finalize`);
  assert.equal(probe.outcome, final.outcome, `${name}: probe outcome`);

  // No question, answer, passage, title or URL text in the probe output.
  const json = JSON.stringify(probe);
  const forbidden = [question, fixture.text, passageOne, passageTwo, results[0].title, results[1].title, results[0].url, results[1].url,
    'Blue light', 'Rayleigh', 'Cats', 'sunsets', 'example.test'].filter(Boolean);
  for (const text of forbidden) assert(!json.includes(text), `${name}: probe output leaks "${text.slice(0, 30)}"`);
}

// Rule codes and counts behind each reason.
const f2 = utils.diagnoseSearchAnswer(fixtures.F2.text, results, question);
assert.equal(f2.containsInsufficient, true);
assert.equal(f2.sentences.filter(item => item.mentionsInsufficient).length, 1);
const f3 = utils.diagnoseSearchAnswer(fixtures.F3.text, results, question);
assert.equal(f3.distinctCount, 0);
assert.equal(f3.removedUnsupported, 1);
assert.deepEqual(f3.sentences[0].supported, []);
const f4 = utils.diagnoseSearchAnswer(fixtures.F4.text, results, question);
assert.equal(f4.invalidCitations, 1);
assert.deepEqual(f4.citationNumbers, [1, 2, 7]);
const f5 = utils.diagnoseSearchAnswer(fixtures.F5.text, results, question);
assert.equal(f5.hasMetaText, true);
const f6 = utils.diagnoseSearchAnswer(fixtures.F6.text, results, question);
assert.equal(f6.causal, true);
assert.equal(f6.distinctCount, 1);
assert.equal(f6.sentences[0].statesCause, false); // no cause word ("because", "due", …) in this sentence
const causeSentence = 'Blue light reaches us from every direction because gas molecules in the atmosphere scatter it [1].';
assert.equal(utils.diagnoseSearchAnswer(causeSentence, results, question).sentences[0].statesCause, true);
const short = utils.diagnoseSearchAnswer('It is blue [1].', results, question);
assert.equal(short.sentences[0].incomplete, 'too-short');
const cut = utils.diagnoseSearchAnswer(`${good1} The scattering of light in the`, results, question);
assert.equal(cut.endsWithSentenceEnd, false);
assert.equal(cut.sentences[1].incomplete, 'trailing-connector');
assert.equal(utils.diagnoseSearchAnswer(fixtures.pass.text, results, question).hasPageEvidence, true);

// 2.5a prompt: short answers, every sentence ends with a source number from the allowed range.
const prompt = utils.buildSourceAnswerPrompt(question, results);
assert(prompt.includes('Answer in 2 to 4 short sentences, then stop.'));
assert(prompt.includes('End every sentence with the number of the source that supports it, in square brackets, for example [1]. Use only the numbers 1 to 2.'));
assert(prompt.includes('Do not describe the sources, the evidence or how you wrote the answer.'));
assert(prompt.includes('-source-pages-2.5a'));
assert(!/Use only the numbers/.test(utils.buildSourceAnswerPrompt(question, [])), 'no range when there are no sources');

console.log('search-answer-diagnose tests passed (F1–F6, pass case, 2.5a prompt)');
