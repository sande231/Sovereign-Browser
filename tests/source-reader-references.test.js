// Phase 2.5b: reference lists and inline reference markers never reach excerpts.
const assert = require('node:assert/strict');
const { extractReadableText, selectRelevantPassages } = require('../src/source-reader.js');

const article = `<!doctype html><html><head><title>Solar eclipse</title></head><body><div id="content">
<h1>Solar eclipse</h1>
<p>A solar eclipse occurs when the Moon passes between Earth and the Sun, blocking some or all of the Sun's light.<sup id="cite_ref-1" class="reference"><a href="#cite_note-1">[1]</a></sup> The Moon's shadow then falls on part of Earth's surface.<sup class="reference"><a href="#cite_note-2">[2]</a></sup></p>
<p>Total eclipses are rare at any one place because the path of totality is narrow.<sup class="reference">[12]</sup></p>
<h2>References</h2>
<div class="reflist columns references-column-width">
<div class="mw-references-wrap mw-references-columns"><ol class="references">
<li id="cite_note-1"><span class="mw-cite-backlink"><a href="#cite_ref-1">^</a></span> <span class="reference-text">Farber, Madeline (2017-08-11). "What a solar eclipse is". Time. Archived from the original on 2017-08-12. Retrieved 12 August 2017.</span></li>
<li id="cite_note-2"><span class="mw-cite-backlink">↑</span> <span class="reference-text">Espenak, F. Five Millennium Canon. ISBN 978-0-00-000000-0.</span></li>
</ol></div></div>
<ul><li>^ Smith, J. (2019). A stray reference line outside the list.</li>
<li>Retrieved 3 March 2020.</li>
<li>doi:10.1000/example</li></ul>
</div></body></html>`;

const { text } = extractReadableText(article);
for (const kept of ['A solar eclipse occurs when the Moon passes between Earth and the Sun', "The Moon's shadow then falls on part of Earth's surface", 'Total eclipses are rare at any one place']) {
  assert(text.includes(kept), `kept article text: ${kept}`);
}
for (const gone of ['Farber, Madeline', 'Archived from the original', 'Retrieved 12 August 2017', 'Retrieved 3 March 2020', 'ISBN', 'doi:10.1000', 'Espenak', 'stray reference line', '[1]', '[2]', '[12]', '^', '↑']) {
  assert(!text.includes(gone), `removed: ${gone}`);
}

const passages = selectRelevantPassages('What is a solar eclipse?', text);
assert(passages.length > 0, 'passages selected');
for (const passage of passages) {
  assert(!/Farber|Archived from the original|Retrieved \d|ISBN|\[\d+\]/.test(passage), 'no reference text in passages');
}

// Negative cases: ordinary prose that merely looks similar is kept.
const prose = `<html><body><p>Retrieved data shows that eclipses repeat in cycles of about eighteen years.</p>
<p>The archive was opened to the public in 2001 and holds many eclipse photographs.</p>
<p>Researchers referenced older tables, but the reference books on the shelf were not used.</p>
<div class="reference-guide">Reference guide: eclipses are safest to watch through certified filters.</div></body></html>`;
const proseText = extractReadableText(prose).text;
for (const kept of ['Retrieved data shows that eclipses repeat', 'The archive was opened to the public', 'the reference books on the shelf', 'Reference guide: eclipses are safest']) {
  assert(proseText.includes(kept), `kept ordinary prose: ${kept}`);
}

// Review fixes: every marker goes, even in long articles; an unclosed tag never swallows the page.
const many = Array.from({ length: 120 }, (_, i) => `Fact number ${i} about eclipses is recorded here.<sup class="reference">[${i + 1}]</sup>`).join(' ');
const manyText = extractReadableText(`<html><body><p>${many}</p></body></html>`).text;
assert(!/\[\d+\]/.test(manyText), 'all 120 inline markers removed');
assert(manyText.includes('Fact number 119 about eclipses is recorded here.'), 'text after the markers kept');
const unclosed = extractReadableText('<html><body><p>Before the marker.<span class="reference">[1] After the unclosed marker the article continues normally.</p></body></html>').text;
assert(unclosed.includes('Before the marker.'), 'text before an unclosed tag kept');
assert(unclosed.includes('the article continues normally'), 'an unclosed reference tag does not remove the rest of the page');

console.log('source-reader reference tests passed');
