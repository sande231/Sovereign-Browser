// Main's record of the sources it returned to each Ask AI tab (src/research-provenance.js; Codex
// reviews 1 and 2). Plain Node, no Electron.
const assert = require('node:assert/strict');
const {
  MAX_SERVED_SOURCES_PER_TAB, MAX_VERSIONS_PER_SOURCE, chatIdOf, createServedSources, requestedSources,
  savedChatSources, resolveSources, researchSourcesForChat
} = require('../src/research-provenance');

const T0 = new Date('2026-12-15T10:00:00.000Z');
const web = n => ({ title: `Source ${n}`, url: `https://example.org/${n}`, snippet: `SNIPPET ${n}` });
const want = (n, extra = {}) => ({ url: `https://example.org/${n}`, title: `Source ${n}`, ...extra });
const clock = start => {
  let time = start.getTime();
  const now = () => new Date(time);
  now.advance = ms => { time += ms; };
  return now;
};

// The limits chosen for real tabs.
assert.equal(MAX_SERVED_SOURCES_PER_TAB, 2000);
assert.equal(MAX_VERSIONS_PER_SOURCE, 4);

// --- Chat IDs: up to 100 characters; a longer one is refused, not shortened. ---
assert.equal(chatIdOf('c'.repeat(100)), 'c'.repeat(100));
assert.equal(chatIdOf('c'.repeat(101)), '', 'a 101-character ID is refused');
assert.equal(chatIdOf(''), '');
assert.equal(chatIdOf(7), '');
{
  const served = createServedSources({ now: () => T0 });
  const id100 = 'c'.repeat(100);
  served.note(1, id100, [web(1)], 'web');
  assert.equal(served.note(1, `${id100}x`, [web(2)], 'web'), 0, 'nothing recorded for a long ID');
  assert.deepEqual(served.versions(1, `${id100}x`, 'https://example.org/1'), [], "a long ID does not see the 100-character chat's sources");
  assert.equal(served.size(1), 1);
}

// --- Recording: main's own fields only, per tab and per chat. ---
{
  const served = createServedSources({ now: () => T0 });
  assert.equal(served.note(7, 'chat-a', [web(1), { url: 'notaurl', title: 'x' }, null], 'web'), 1, 'only citable items are recorded');
  assert.deepEqual(served.get(7, 'chat-a', 'https://example.org/1', { title: 'Source 1' }),
    { title: 'Source 1', url: 'https://example.org/1', origin: 'web', accessedAt: T0.toISOString(), siteName: 'example.org' },
    'citation fields only: no snippet, access date = when main returned it');
  assert.equal(served.get(7, 'chat-b', 'https://example.org/1', { title: 'Source 1' }), null, 'another chat in the same tab does not see it');
  assert.equal(served.get(8, 'chat-a', 'https://example.org/1', { title: 'Source 1' }), null, 'another tab does not see it');
  assert.equal(served.note(7, '', [web(2)], 'web'), 0, 'no chat, nothing recorded');
  assert.equal(served.note('7', 'chat-a', [web(2)], 'web'), 0, 'tab id must be a number');

  // A read page without a title keeps the search result's title (as the page shows it).
  served.note(7, 'chat-a', [{ url: 'https://example.org/1', title: '' }], 'web');
  assert.equal(served.versions(7, 'chat-a', 'https://example.org/1').length, 1, 'the same copy again is not stored twice');

  // Local knowledge: book fields kept; a local source with no title and no book is not citable.
  served.note(7, 'chat-a', [
    { title: 'Photosynthesis', url: 'http://127.0.0.1:8080/content/wiki_2024-01/A/P', bookTitle: 'Wikipedia', bookDate: '2024-01', origin: 'web' },
    { title: '', url: 'http://127.0.0.1:8080/content/wiki/A/Untitled', bookTitle: '' }
  ], 'local');
  assert.deepEqual(served.get(7, 'chat-a', 'http://127.0.0.1:8080/content/wiki_2024-01/A/P', { title: 'Photosynthesis' }),
    { title: 'Photosynthesis', url: 'http://127.0.0.1:8080/content/wiki_2024-01/A/P', origin: 'local', accessedAt: T0.toISOString(), bookTitle: 'Wikipedia', bookDate: '2024-01' },
    'origin comes from the handler that served it, not the item');
  assert.deepEqual(served.versions(7, 'chat-a', 'http://127.0.0.1:8080/content/wiki/A/Untitled'), []);

  served.forget(7);
  assert.equal(served.size(7), 0, 'closing the tab clears its record');
}

// --- Finding 4: the same address served again keeps each version; the page's title and date pick one. ---
{
  const now = clock(T0);
  const served = createServedSources({ now });
  const url = 'https://example.org/1';
  served.note(1, 'c', [web(1)], 'web');
  now.advance(60 * 1000);
  served.note(1, 'c', [{ url, title: 'Source 1' }], 'web');
  assert.equal(served.versions(1, 'c', url).length, 1, 'search then read of the same copy within the hour: one version');
  now.advance(2 * 60 * 60 * 1000);
  served.note(1, 'c', [{ url, title: 'Changed title' }], 'web');
  now.advance(2 * 60 * 60 * 1000);
  served.note(1, 'c', [{ url, title: 'Source 1' }], 'web');
  const [first, , third] = served.versions(1, 'c', url);
  assert.equal(served.versions(1, 'c', url).length, 3);
  const find = { max: 10, served: u => served.versions(1, 'c', u), saved: () => new Map() };
  const older = resolveSources([want(1, { accessedAt: T0.toISOString() })], find);
  assert.deepEqual([older[0].title, older[0].accessedAt], ['Source 1', first.accessedAt], 'an older answer gets its own title and date');
  const later = resolveSources([want(1, { accessedAt: third.accessedAt })], find);
  assert.equal(later[0].accessedAt, third.accessedAt, 'a later answer with the same title gets the later date');
  assert.equal(resolveSources([{ url, title: 'Changed title', accessedAt: T0.toISOString() }], find)[0].title, 'Changed title', 'the changed title is its own version');
  assert.equal(resolveSources([want(1)], find)[0].accessedAt, third.accessedAt, 'no date from the page: the newest with that title');
  assert.equal(resolveSources([{ url, title: 'MARKER-CRAFTED' }], find), null, 'a title main never returned for that address is refused');
  assert.equal(resolveSources([{ url, title: 'MARKER-CRAFTED' }, want(1)], find), null, 'and refuses the whole request');

  // At most four versions per address: the oldest goes.
  for (let n = 0; n < 3; n++) {
    now.advance(1000);
    served.note(1, 'c', [{ url, title: `Version ${n}` }], 'web');
  }
  assert.equal(served.versions(1, 'c', url).length, MAX_VERSIONS_PER_SOURCE);
  assert.equal(served.versions(1, 'c', url).some(version => version.accessedAt === first.accessedAt), false, 'oldest version dropped');
  assert.equal(served.size(1), MAX_VERSIONS_PER_SOURCE, 'the total counts versions');
}

// --- The limit: the oldest copies drop out, and asking for one fails cleanly (nothing partial). ---
{
  const now = clock(T0);
  const served = createServedSources({ maxPerTab: 3, now });
  served.note(1, 'c', [web(1), web(2), web(3)], 'web');
  now.advance(2 * 60 * 60 * 1000);
  served.note(1, 'c', [web(1)], 'web'); // served again after the hour: a newer copy
  served.note(1, 'c', [web(4)], 'web'); // over the limit: the oldest copies (1 then 2) drop out
  assert.equal(served.size(1), 3);
  assert.deepEqual(served.versions(1, 'c', 'https://example.org/2'), [], 'oldest dropped out');
  assert.equal(served.versions(1, 'c', 'https://example.org/1').length, 1, 'served again, so its newer copy is kept');
  const find = { max: 1000, served: url => served.versions(1, 'c', url), saved: () => new Map() };
  assert.equal(resolveSources([want(2)], find), null, 'a dropped source is refused');
  assert.equal(resolveSources([want(1), want(2)], find), null, 'one dropped source refuses the whole request');
  assert.deepEqual(resolveSources([want(1), want(4)], find).map(entry => entry.title), ['Source 1', 'Source 4']);
}

// --- What a request can name: address, title, access date. ---
assert.deepEqual(requestedSources([want(1, { accessedAt: 'x', bookTitle: 'X', origin: 'local' }), want(2), { ...want(1), title: 'Other' }], 10),
  [{ url: 'https://example.org/1', title: 'Source 1', accessedAt: 'x' }, { url: 'https://example.org/2', title: 'Source 2', accessedAt: '' }],
  'only url, title and accessedAt are read; an address once');
assert.deepEqual(requestedSources([{ url: 'https://example.org/1', title: '  Spaced   title ' }], 10)[0].title, 'Spaced title', 'cleaned as the page cleans it');
assert.equal(requestedSources([{ url: 'https://example.org/1', title: 'https://example.org/1' }], 10)[0].title, '', 'a title that is the address counts as none');
assert.equal(requestedSources(['https://example.org/1'], 10), null, 'an address alone (no title) is refused');
assert.equal(requestedSources([{ url: 'https://example.org/1' }], 10), null, 'no title is refused');
assert.equal(requestedSources([], 10), null, 'empty');
assert.equal(requestedSources([want(1), want(2)], 1), null, 'too many');
assert.equal(requestedSources(want(1), 10), null, 'not a list');
assert.equal(requestedSources([{ title: 'notes.pdf', fileName: 'notes.pdf', evidenceMode: 'file' }], 10), null, 'an uploaded file has no address');
assert.equal(requestedSources([{ url: 'javascript:alert(1)', title: 'x' }], 10), null, 'not a web address');
assert.equal(requestedSources([{ url: 'https://user:pw@example.org/', title: 'x' }], 10), null, 'credentials refused');

// --- Crafted fields never reach the result. ---
{
  const served = createServedSources({ now: () => T0 });
  served.note(1, 'c', [web(1)], 'web');
  const entries = resolveSources([want(1, { bookTitle: 'PRIVATE QUESTION', origin: 'local', accessedAt: '1999-01-01T00:00:00.000Z' })],
    { max: 10, served: url => served.versions(1, 'c', url), saved: () => new Map() });
  assert.deepEqual(entries.map(entry => [entry.title, entry.origin, entry.accessedAt]), [['Source 1', 'web', T0.toISOString()]]);
  assert.doesNotMatch(JSON.stringify(entries), /PRIVATE QUESTION|1999/);
}

// --- Finding 2: a saved chat's sources are main's own copy (researchSources), never the page's. ---
{
  const chat = { id: 'saved', messages: [
    { role: 'user', content: 'MARKER-QUESTION', researchSources: [{ ...web(9), accessedAt: T0.toISOString() }] },
    { role: 'assistant', content: 'Answer', sources: [web(5)], researchSources: [
      { title: 'Source 5', url: 'https://example.org/5', origin: 'web', accessedAt: '2026-12-01T09:00:00.000Z' },
      { title: 'notes.pdf', fileName: 'notes.pdf', evidenceMode: 'file', url: 'https://example.org/file' },
      'not an entry'
    ] },
    { role: 'assistant', content: 'Later', sources: [web(6)], researchSources: [
      { title: 'Later title', url: 'https://example.org/5', origin: 'web', accessedAt: '2026-12-02T09:00:00.000Z' }
    ] },
    { role: 'assistant', content: 'Page only', sources: [web(7)] }
  ] };
  const saved = savedChatSources(chat);
  assert.deepEqual([...saved.keys()], ['https://example.org/5'], "assistant researchSources only: not a user message's, not an uploaded file, not the page's sources");
  assert.deepEqual(saved.get('https://example.org/5').map(entry => entry.title), ['Source 5', 'Later title'], 'both versions kept');
  assert.equal(savedChatSources(undefined).size, 0);

  let savedReads = 0;
  const served = createServedSources({ now: () => T0 });
  served.note(1, 'saved', [web(8)], 'web');
  const find = { max: 10, served: url => served.versions(1, 'saved', url), saved: () => { savedReads++; return saved; } };
  assert.deepEqual(resolveSources([want(8)], find).map(entry => entry.title), ['Source 8']);
  assert.equal(savedReads, 0, 'the saved file is not read when main served everything');
  assert.deepEqual(resolveSources([want(8), want(5, { accessedAt: '2026-12-01T10:00:00.000Z' })], find).map(entry => [entry.title, entry.accessedAt]),
    [['Source 8', T0.toISOString()], ['Source 5', '2026-12-01T09:00:00.000Z']], 'served and saved together, with the saved date');
  assert.equal(resolveSources([want(7)], find), null, "a source only in the page's saved fields is refused");
  assert.equal(resolveSources([want(9)], find), null, "a user message's researchSources are not answer sources");
}

// --- Finding 2: what chats:save writes. ---
{
  const served = createServedSources({ now: () => T0 });
  served.note(1, 'chat', [web(1), web(2)], 'web');
  const forged = { title: 'MARKER-FORGED', url: 'https://example.org/3', origin: 'web', accessedAt: T0.toISOString() };
  const chat = { id: 'chat', title: 'T', messages: [
    { role: 'user', content: 'Question', researchSources: [forged] },
    { role: 'assistant', content: 'Answer', retrievedAt: T0.toISOString(), sources: [web(1), { ...web(2), title: 'MARKER-CRAFTED' }, web(3)], researchSources: [forged] }
  ] };
  const previous = { id: 'chat', messages: [{ role: 'assistant', content: 'Old', researchSources: [{ title: 'Source 3', url: 'https://example.org/3', origin: 'web', accessedAt: '2026-12-01T09:00:00.000Z' }] }] };
  const written = researchSourcesForChat(chat, { blocked: false, served: url => served.versions(1, 'chat', url), previous });
  assert.equal('researchSources' in written.messages[0], false, "a user message never gets researchSources; the page's is removed");
  assert.deepEqual(written.messages[1].researchSources.map(entry => [entry.title, entry.accessedAt]),
    [['Source 1', T0.toISOString()], ['Source 3', '2026-12-01T09:00:00.000Z']],
    "main's copy only: a crafted title gets none, an earlier saved copy is kept, the forged entry is gone");
  assert.doesNotMatch(JSON.stringify(written), /MARKER-FORGED/);
  assert.equal(chat.messages[1].researchSources[0], forged, "the page's object is not changed");

  const blocked = researchSourcesForChat(chat, { blocked: true, served: url => served.versions(1, 'chat', url), previous });
  assert.equal(blocked.messages.some(message => 'researchSources' in message), false, 'a crisis conversation gets none, and loses earlier copies');
  assert.equal(researchSourcesForChat(null, { blocked: false, served: () => [], previous: null }), null);
}

console.log('research-provenance tests passed');
