// Citation export (src/citation-format.js): APA 7, BibTeX and RIS from the metadata a shown
// source already has. Dates are calendar days in the user's time zone; pin it for the test.
process.env.TZ = 'UTC';
const assert = require('node:assert/strict');
const { FORMATS, citableSources, formatCitations, normalizeSource, bibtexText, bibtexUrl } = require('../src/citation-format.js');

const ACCESSED = '2026-12-11T12:00:00.000Z';
const web = {
  id: 1,
  title: 'Photosynthesis basics',
  url: 'https://www.example.org/biology/photosynthesis',
  snippet: 'MARKER-SNIPPET must never be cited',
  evidenceText: 'MARKER-EVIDENCE',
  evidenceMode: 'page'
};
const special = {
  title: 'Costs & {braces} 50% $5 #1 snake_case ^up ~tilde back\\slash',
  url: 'https://example.com/a_b?q={x}&p=1%202#frag'
};
const unicode = { title: 'Müller – Ωmega: café “quotes”', url: 'https://bücher.example/straße' };
const urlOnly = { title: 'https://example.net/only', url: 'https://example.net/only' };
const local = {
  title: 'Photosynthesis',
  url: 'http://127.0.0.1:8080/content/wikipedia_en_all_2024-01/A/Photosynthesis',
  origin: 'local',
  book: 'wikipedia_en_all',
  bookTitle: 'Wikipedia',
  bookDate: '2024-01'
};
const file = { title: 'notes.pdf', fileName: 'notes.pdf', evidenceMode: 'file', reference: 'page 2' };

// Formats offered.
assert.deepEqual(Object.keys(FORMATS), ['apa', 'bibtex', 'ris']);
assert.deepEqual(Object.values(FORMATS).map(format => format.extension), ['txt', 'bib', 'ris']);

// Normalizing: only the fields a citation may use; no snippet or page text.
{
  const entry = normalizeSource(web, ACCESSED);
  assert.deepEqual(entry, {
    title: 'Photosynthesis basics',
    url: 'https://www.example.org/biology/photosynthesis',
    origin: 'web',
    accessedAt: ACCESSED,
    siteName: 'example.org'
  });
  assert.equal(normalizeSource(file, ACCESSED), null, 'an uploaded file has no web address to cite');
  assert.equal(normalizeSource({ title: 'x', url: 'javascript:alert(1)' }), null);
  assert.equal(normalizeSource({ title: 'x', url: 'ftp://example.org/x' }), null);
  assert.equal(normalizeSource({ title: 'x', url: 'https://user:pw@example.org/' }), null, 'no credentials in a citation');
  assert.equal(normalizeSource(null), null);
  assert.equal(normalizeSource([web]), null);
  assert.equal(normalizeSource(urlOnly, ACCESSED).title, '', 'a title that is just the address counts as missing');
  assert.equal(normalizeSource({ ...web, accessedAt: 'not a date' }, '').accessedAt, '', 'an invalid date is dropped, not invented');
  assert.equal(normalizeSource({ ...web, title: 'Line one\nline\ttwo\u0007' }).title, 'Line one line two');
  const localEntry = normalizeSource(local, ACCESSED);
  assert.equal(localEntry.origin, 'local');
  assert.equal(localEntry.bookTitle, 'Wikipedia');
  assert.equal(localEntry.bookDate, '2024-01');
  assert.equal(localEntry.siteName, undefined, 'no site name invented from 127.0.0.1');
  assert.equal(normalizeSource({ ...local, bookDate: 'January 2024' }).bookDate, undefined, 'an unexpected book date is left out');
  const list = citableSources([web, file, web, urlOnly], ACCESSED);
  assert.deepEqual(list.map(entry => entry.url), [web.url, urlOnly.url], 'files skipped, duplicates removed, order kept');
}

// APA 7, web page, no author, no date.
{
  const text = formatCitations(citableSources([web, urlOnly, local], ACCESSED), 'apa');
  assert.equal(text, [
    'example.net. (n.d.). Retrieved December 11, 2026, from https://example.net/only',
    'Photosynthesis basics. (n.d.). example.org. Retrieved December 11, 2026, from https://www.example.org/biology/photosynthesis',
    'Photosynthesis. (n.d.). Wikipedia. Offline copy dated 2024-01.'
  ].join('\n') + '\n');
  assert.doesNotMatch(text, /127\.0\.0\.1/, 'the local-knowledge address is not cited');
  assert.doesNotMatch(text, /MARKER/, 'no snippet or page text');
  const undated = formatCitations([{ ...web, accessedAt: '' }], 'apa');
  assert.equal(undated, 'Photosynthesis basics. (n.d.). example.org. https://www.example.org/biology/photosynthesis\n', 'no access date: no "Retrieved" phrase');
  assert.equal(formatCitations([{ title: 'Why?', url: 'https://example.org/q', accessedAt: ACCESSED }], 'apa'),
    'Why? (n.d.). example.org. Retrieved December 11, 2026, from https://example.org/q\n', 'no extra period after a question mark');
  assert.equal(formatCitations([{ ...local, bookTitle: '', book: '', bookDate: '' }], 'apa'), 'Photosynthesis. (n.d.). Offline copy.\n');
  assert.match(formatCitations([unicode], 'apa'), /^Müller – Ωmega: café “quotes”\. \(n\.d\.\)\. xn--bcher-kva\.example\./, 'non-ASCII title kept as is');
}

// BibTeX.
{
  const text = formatCitations(citableSources([web, local, urlOnly], ACCESSED), 'bibtex');
  assert.equal(text, [
    '@misc{example_photosynthesis,',
    '  title = {{Photosynthesis basics}},',
    '  howpublished = {example.org},',
    '  url = {https://www.example.org/biology/photosynthesis},',
    '  urldate = {2026-12-11}',
    '}',
    '',
    '@misc{wikipedia_photosynthesis,',
    '  title = {{Photosynthesis}},',
    '  howpublished = {Wikipedia},',
    '  note = {Offline copy dated 2024-01. Accessed 2026-12-11}',
    '}',
    '',
    '@misc{example,',
    '  howpublished = {example.net},',
    '  url = {https://example.net/only},',
    '  urldate = {2026-12-11}',
    '}'
  ].join('\n') + '\n');
  assert.equal(bibtexText('a\\b{c}d%e&f$g#h_i^j~k'), 'a\\textbackslash{}b\\{c\\}d\\%e\\&f\\$g\\#h\\_i\\^{}j\\~{}k');
  const escaped = formatCitations([{ ...special, accessedAt: ACCESSED }], 'bibtex');
  assert.match(escaped, /title = \{\{Costs \\& \\\{braces\\\} 50\\% \\\$5 \\#1 snake\\_case \\\^\{\}up \\~\{\}tilde back\\textbackslash\{\}slash\}\}/);
  assert.match(escaped, /url = \{https:\/\/example\.com\/a_b\?q=%7Bx%7D&p=1%202#frag\}/, 'URL braces encoded, other characters kept');
  assert.equal(bibtexUrl('https://e.org/{a}\\b c'), 'https://e.org/%7Ba%7D%5Cb%20c');
  // Every brace in every field is balanced, so the entry cannot break the .bib file.
  for (const entry of escaped.split('\n\n')) {
    let depth = 0;
    for (let index = 0; index < entry.length; index += 1) {
      if (entry[index] === '\\') { index += 1; continue; }
      if (entry[index] === '{') depth += 1;
      if (entry[index] === '}') depth -= 1;
      assert.ok(depth >= 0, 'never closes more braces than it opened');
    }
    assert.equal(depth, 0, 'braces balanced');
  }
  const twice = formatCitations([web, { ...web, url: 'https://example.org/biology/photosynthesis-2' }], 'bibtex');
  assert.deepEqual([...twice.matchAll(/@misc\{([^,]+),/g)].map(match => match[1]), ['example_photosynthesis', 'example_photosynthesis_2'], 'keys are unique');
  const nonAscii = formatCitations([{ ...unicode, accessedAt: ACCESSED }], 'bibtex');
  assert.match(nonAscii, /^@misc\{bcher_muller,/, 'key is ASCII');
  assert.match(nonAscii, /title = \{\{Müller – Ωmega: café “quotes”\}\}/, 'UTF-8 text kept');
  const undated = formatCitations([{ ...web, accessedAt: '' }], 'bibtex');
  assert.doesNotMatch(undated, /urldate|note/, 'no access date: no urldate or note');
  assert.equal(text.match(/2026-12-11/g).length, 3, 'the access date appears once per entry');
  assert.doesNotMatch(formatCitations([{ ...local, accessedAt: '' }], 'bibtex'), /Accessed/, 'local source without an access date: none invented');
}

// RIS.
{
  const text = formatCitations(citableSources([web, local], ACCESSED), 'ris');
  assert.equal(text, [
    'TY  - ELEC',
    'TI  - Photosynthesis basics',
    'T2  - example.org',
    'UR  - https://www.example.org/biology/photosynthesis',
    'Y2  - 2026/12/11/',
    'ER  - ',
    '',
    'TY  - ELEC',
    'TI  - Photosynthesis',
    'T2  - Wikipedia',
    'Y2  - 2026/12/11/',
    'N1  - Offline copy dated 2024-01.',
    'ER  - '
  ].join('\r\n') + '\r\n');
  const injected = formatCitations([{ title: 'Title\r\nER  - \r\nTY  - JOUR', url: 'https://example.org/x', accessedAt: ACCESSED }], 'ris');
  assert.equal(injected.match(/^ER  - $/gm).length, 1, 'a title cannot end the record early');
  assert.equal(injected.match(/^TY  - /gm).length, 1, 'a title cannot start a new record');
  for (const line of injected.split('\r\n').filter(Boolean)) {
    assert.match(line, /^[A-Z][A-Z0-9]  - /, 'every line is TAG  - value');
  }
  assert.doesNotMatch(formatCitations([urlOnly], 'ris'), /TI  -/, 'missing title is omitted');
  assert.match(formatCitations([unicode], 'ris'), /TI  - Müller – Ωmega: café “quotes”\r\n/);
}

// Nothing citable, unknown format.
assert.equal(formatCitations([file], 'apa'), '');
assert.equal(formatCitations([], 'bibtex'), '');
assert.throws(() => formatCitations([web], 'mla'), /Unknown citation format/);

console.log('citation-format tests passed');

// Codex review findings 2 and 3 (2026-12-14): an uploaded file is never citable, even with a web
// address; an offline-library source never leads with (or shows) its local address.
{
  const file = { title: 'MARKER-FILE-private.pdf', fileName: 'MARKER-FILE-private.pdf', evidenceMode: 'file', url: 'https://example.org/file' };
  assert.equal(normalizeSource(file), null, 'a file-marked source with a web address is dropped');
  assert.equal(normalizeSource({ ...file, evidenceMode: 'page' }), null, 'a non-empty file name alone marks a file');
  assert.equal(normalizeSource({ origin: 'file', title: 'x', url: 'https://example.org/x' }), null, 'origin "file" is dropped');
  assert.equal(normalizeSource({ title: 'Web page', url: 'https://example.org/page', fileName: '' })?.title, 'Web page', 'an empty fileName field does not drop a web source');
  assert.equal(formatCitations([file], 'ris'), '', 'nothing to cite from a file');

  const loopback = 'http://127.0.0.1:8080/content/book/A/topic';
  assert.equal(normalizeSource({ origin: 'local', url: loopback, title: '', bookTitle: '' }), null, 'local with no title and no book: not citable');
  assert.equal(normalizeSource({ origin: 'local', url: loopback, title: loopback }), null, 'local whose title is its address: not citable');
  for (const format of ['apa', 'bibtex', 'ris']) {
    assert.equal(formatCitations([{ origin: 'local', url: loopback, title: '', bookTitle: '' }], format), '', `${format}: an uncitable local source gives nothing`);
  }
  const bookOnly = formatCitations([{ origin: 'local', url: loopback, title: '', bookTitle: 'Wikipedia (English)', bookDate: '2024-01' }], 'apa');
  assert.match(bookOnly, /^Wikipedia \(English\)\. \(n\.d\.\)\. Offline copy/, 'local with a book only: the book leads');
  const restored = formatCitations([{ origin: 'local', url: loopback, title: loopback, bookTitle: 'Wikipedia (English)' }], 'apa');
  assert.match(restored, /^Wikipedia \(English\)\./, 'title equal to the address is cleared; the book leads');
  for (const text of [bookOnly, restored]) assert.doesNotMatch(text, /127\.0\.0\.1/, 'no local address in APA');
}
