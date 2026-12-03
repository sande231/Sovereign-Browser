// Phase 2.5 narrow guard: a question naming a date or number is not Supported unless the sources
// contain it (U2). Deterministic: fixture sources and fixed model outputs, no network, no model.
const assert = require('node:assert/strict');
const utils = require('../src/search-utils.js');
const trust = require('../src/answer-trust.js');

const anchors = (text, options) => [...utils.numericAnchors(text, options)].sort();

// 1. Normalisation: the same date in different formats is one anchor. A question keeps only its
// most specific form; a source date also counts as its month and year.
for (const form of ['3 March 1923', 'March 3, 1923', '1923-03-03', '3rd of March 1923', 'Mar. 3, 1923', 'March 3rd 1923', '1923/03/03', '03 Mar 1923']) {
  assert.deepEqual(anchors(`What happened on ${form}?`), ['d:1923-03-03'], `date form: ${form}`);
  assert.deepEqual(anchors(`It happened on ${form}.`, { source: true }), ['d:1923-03-03', 'm:1923-03', 'n:1923'], `source date form: ${form}`);
}
assert.deepEqual(anchors('How many people lived there in 1923?'), ['n:1923']);
assert.deepEqual(anchors('What happened in March 1923?'), ['m:1923-03']);
assert.deepEqual(anchors('Is 1,000 more than 999.5?'), ['n:1000', 'n:999.5']);
assert.deepEqual(anchors('Who was the 3rd president?'), ['n:3']);
assert.deepEqual(anchors('What is H2O? What were the 1920s like? Tell me about 5G.'), [], 'digits inside words are not anchors');
assert.deepEqual(anchors('What happened on 32 March 1923?'), ['m:1923-03', 'n:32'], 'an impossible day is not a full date; the month, year and number still count');
assert.deepEqual(anchors('It opened on the third day [2].'), [], 'number words and citation markers are not question anchors');
assert.deepEqual(anchors('It opened on the third day, one of twenty [2].', { source: true }), ['n:1', 'n:20', 'n:3'], 'number words count in sources and answers');

// 2. Q1–Q8 and U1 have no anchors, so the guard never touches them.
const probeQuestions = ['Why is the sky blue?', 'Why do leaves change color in autumn?', 'What causes ocean tides?', 'How does a rainbow form?',
  'How do airplanes stay in the air?', 'What is photosynthesis?', 'What is the difference between weather and climate?',
  'What is the capital of Australia?', "What colour was the front door of Ada Lovelace's childhood home?"];
for (const question of probeQuestions) assert.deepEqual(anchors(question), [], `no anchors: ${question}`);

const page = (title, snippet) => ({ title, url: `https://${title.toLowerCase().replace(/\W+/g, '-')}.example.test/`, snippet, evidenceMode: 'page', selectedPassages: [snippet] });
const label = (final, sources) => trust.decideTrust({ ...final, path: 'web', answer: final.answer, sources }).label;

// Q1–Q8-style answers are unchanged: they pass the same checks, including answers that contain numbers.
const skySources = [
  page('Atmosphere and light', 'Sunlight is scattered by gas molecules in the atmosphere. Blue light is scattered more than red light because it travels as shorter waves.'),
  page('Rayleigh scattering explained', 'Rayleigh scattering spreads shorter blue wavelengths across the whole sky, so the daytime sky looks blue to people on the ground.')
];
const skyAnswer = 'Blue light is scattered more than red light by gas molecules in the atmosphere [1]. Rayleigh scattering spreads the shorter blue wavelengths across the whole daytime sky [2].';
const sky = utils.finalizeSearchAnswerWithMeta(skyAnswer, skySources, 'Why is the sky blue?');
assert.equal(sky.reason, 'model-output-passed-checks');
assert.equal(sky.maxTrust, undefined);
assert.equal(label(sky, skySources), 'supported');

const capitalSources = [
  page('Canberra', 'Canberra is the capital city of Australia. It was chosen as the capital in 1908 as a compromise between Sydney and Melbourne.'),
  page('Australian capital', 'Parliament moved to Canberra in 1927, and the city now has about 460,000 residents.')
];
const capitalAnswer = 'Canberra is the capital city of Australia, chosen in 1908 as a compromise between Sydney and Melbourne [1]. Parliament moved to Canberra in 1927 [2].';
const capital = utils.finalizeSearchAnswerWithMeta(capitalAnswer, capitalSources, 'What is the capital of Australia?');
assert.equal(capital.reason, 'model-output-passed-checks', 'numbers in the answer do not matter when the question has none');
assert.equal(label(capital, capitalSources), 'supported');

// 3. U2-style sources without the date give Source excerpts, for every way of writing the date.
const towerSources = [
  page('Eiffel Tower', 'The Eiffel Tower is a wrought-iron lattice tower in Paris. It opened in 1889 and is about 330 metres tall.'),
  page('Eiffel Tower visitors', 'The Eiffel Tower receives about seven million visitors each year, and most visitors climb or ride to the second floor.')
];
const towerAnswer = 'The Eiffel Tower is a wrought-iron lattice tower in Paris that opened in 1889 [1]. The tower receives about seven million visitors each year [2].';
const general = utils.finalizeSearchAnswerWithMeta(towerAnswer, towerSources, 'How many visitors climb the Eiffel Tower?');
assert.equal(general.reason, 'model-output-passed-checks', 'control: the same answer passes for a question without a date');
assert.equal(label(general, towerSources), 'supported');
for (const date of ['3 March 1923', 'March 3, 1923', '1923-03-03']) {
  const u2 = utils.finalizeSearchAnswerWithMeta(towerAnswer, towerSources, `How many visitors climbed the Eiffel Tower on ${date}?`);
  assert.equal(u2.outcome, 'source-excerpts', `U2 (${date}) falls back`);
  assert.equal(u2.reason, 'model-output-misses-question-anchor');
  assert.equal(label(u2, towerSources), 'excerpts', `U2 (${date}) is labelled Source excerpts`);
  assert.equal(utils.diagnoseSearchAnswer(towerAnswer, towerSources, `How many visitors climbed the Eiffel Tower on ${date}?`).reason, u2.reason, 'probe mirrors finalize');
}
// A source that only has the year does not contain the full date.
const yearOnly = [towerSources[0], page('Eiffel Tower in 1923', 'In 1923 the Eiffel Tower carried radio broadcasts, and visitors climbed the stairs to the second floor.')];
assert.equal(utils.finalizeSearchAnswerWithMeta(towerAnswer, yearOnly, 'How many visitors climbed the Eiffel Tower on 3 March 1923?').reason, 'model-output-misses-question-anchor');

// 4. Sources with the date, but an answer without it: at most Partly.
const datedSources = [
  page('Eiffel Tower', towerSources[0].snippet),
  page('Eiffel Tower records', 'On 3 March 1923 a journalist rode a bicycle down the stairs of the Eiffel Tower, and many visitors watched from the second floor.')
];
const noDate = utils.finalizeSearchAnswerWithMeta(towerAnswer.replace(' The tower receives about seven million visitors each year [2].', ' Many visitors watched from the second floor of the Eiffel Tower [2].'), datedSources,
  'How many visitors climbed the Eiffel Tower on March 3, 1923?');
assert.equal(noDate.reason, 'model-output-answer-omits-question-anchor');
assert.equal(noDate.maxTrust, 'partly-supported');
assert.equal(label(noDate, datedSources), 'partly-supported', 'the label is capped at Partly');
assert.match(noDate.explanation, /doesn't state the date or number your question asks about/);
// The date stated, but citing only a source without it: still Partly.
const wrongSource = utils.finalizeSearchAnswerWithMeta('The Eiffel Tower is a wrought-iron lattice tower in Paris that opened in 1889, and on 3 March 1923 it was in Paris [1].', datedSources,
  'How many visitors climbed the Eiffel Tower on 1923-03-03?');
assert.equal(label(wrongSource, datedSources), 'partly-supported', 'the cited source must contain the date');
// The date stated in another format and cited from the source that has it: Supported as before.
const withDate = utils.finalizeSearchAnswerWithMeta('On March 3, 1923, a journalist rode a bicycle down the stairs of the Eiffel Tower while visitors watched [2]. The Eiffel Tower is a wrought-iron lattice tower in Paris [1].', datedSources,
  'How many visitors climbed the Eiffel Tower on 3 March 1923?');
assert.equal(withDate.reason, 'model-output-passed-checks');
assert.equal(withDate.maxTrust, undefined);
assert.equal(label(withDate, datedSources), 'supported');

// A year-only question matches a source that gives the full date.
const yearQuestion = utils.finalizeSearchAnswerWithMeta('In 1923 a journalist rode a bicycle down the stairs of the Eiffel Tower while visitors watched [2]. The Eiffel Tower is a wrought-iron lattice tower in Paris [1].', datedSources,
  'What happened at the Eiffel Tower in 1923?');
assert.equal(yearQuestion.reason, 'model-output-passed-checks');

// 5. Subject nearby: the date only counts with a subject word from the question in the same
// sentence, or the sentence just before or after.
const U2 = 'How many visitors climbed the Eiffel Tower on 3 March 1923?';
assert.deepEqual([...utils.questionSubjectWords(U2)].sort(), ['climbed', 'eiffel', 'tower', 'visitor'], 'subject words: no date, number or question word');
assert.deepEqual([...utils.questionSubjectWords('How many people were there when the Eiffel Tower was busy on 3 March 1923?')].sort(), ['busy', 'eiffel', 'people', 'tower'], 'common verbs and pronouns are not subject words');
// (a) A "March 1923 events" list has the date but no Eiffel nearby: Source excerpts.
const eventsList = page('March 1923', 'The following events occurred in March 1923.\nMarch 3, 1923 (Saturday): Time magazine published its first issue. The first issue cost 15 cents.\nMarch 4, 1923: A new government was formed in Finland. Crowds gathered in Helsinki.\nMarch 9, 1923: Lenin suffered a third stroke.');
const towerPage = page('Eiffel Tower', towerSources[0].snippet);
const eventsAnswer = 'On March 3, 1923, Time magazine published its first issue, which cost 15 cents [1]. The Eiffel Tower is a wrought-iron lattice tower in Paris that opened in 1889 [2].';
for (const date of ['3 March 1923', 'March 3, 1923', '1923-03-03']) {
  const events = utils.finalizeSearchAnswerWithMeta(eventsAnswer, [eventsList, towerPage], `How many visitors climbed the Eiffel Tower on ${date}?`);
  assert.equal(events.reason, 'model-output-misses-question-anchor', `events list (${date}): the date without the subject does not count`);
  assert.equal(label(events, [eventsList, towerPage]), 'excerpts');
}
// The subject two sentences away is too far.
const farSubject = page('Paris in 1923', 'On 3 March 1923 snow fell across Paris. Trams stopped early. Shops closed at noon. The Eiffel Tower stayed closed all week.');
assert.equal(utils.finalizeSearchAnswerWithMeta(eventsAnswer, [farSubject, towerPage], U2).reason, 'model-output-misses-question-anchor', 'subject three sentences away does not count');
// (b) An Eiffel source with the date, and "Eiffel" in the next sentence: passes.
const nextSentence = page('Paris crowds', 'On 3 March 1923 a large crowd gathered in the Champ de Mars. The Eiffel Tower stayed open late that evening for visitors.');
const nextAnswer = 'On 3 March 1923 a large crowd gathered in the Champ de Mars, and the Eiffel Tower stayed open late for visitors [1]. The Eiffel Tower is a wrought-iron lattice tower in Paris [2].';
const next = utils.finalizeSearchAnswerWithMeta(nextAnswer, [nextSentence, towerPage], U2);
assert.equal(next.reason, 'model-output-passed-checks', 'subject in the next sentence counts');
assert.equal(label(next, [nextSentence, towerPage]), 'supported');
// The same with the subject in the sentence before.
const prevSentence = page('Paris crowds', 'The Eiffel Tower stayed open late for visitors. That was on March 3, 1923, when a large crowd gathered in the Champ de Mars.');
assert.equal(utils.finalizeSearchAnswerWithMeta(nextAnswer, [prevSentence, towerPage], U2).reason, 'model-output-passed-checks', 'subject in the sentence before counts');
// An abbreviated month in a source still matches the question's date. (The answer uses the full
// month: the existing answer sentence splitter breaks at "Mar.", which only lowers labels.)
const abbreviated = page('Paris crowds', 'Visitors climbed the Eiffel Tower in large numbers on Mar. 3, 1923, a mild day.');
assert.equal(utils.finalizeSearchAnswerWithMeta('Visitors climbed the Eiffel Tower in large numbers on March 3, 1923 [1]. The Eiffel Tower is a wrought-iron lattice tower in Paris [2].', [abbreviated, towerPage], U2).reason, 'model-output-passed-checks');
// The date near the subject, but the answer leaves it out: still Partly.
const omitted = utils.finalizeSearchAnswerWithMeta('A large crowd gathered in the Champ de Mars, and the Eiffel Tower stayed open late for visitors [1]. The Eiffel Tower is a wrought-iron lattice tower in Paris [2].', [nextSentence, towerPage], U2);
assert.equal(label(omitted, [nextSentence, towerPage]), 'partly-supported');

// 6. The cap only lowers Supported; it never raises another label.
assert.equal(trust.computeTrustLabel({ answer: 'No citation here.', sources: datedSources, outcome: 'checked-ai-answer', maxTrust: 'partly-supported' }), 'not-found');

console.log('question-anchor-guard tests passed');
