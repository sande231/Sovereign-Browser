const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeTempDir } = require('./fixtures/temp-dirs');
const { createResearchStore, FILE_NAME, MAX_ITEMS, MAX_NAME, MAX_PROJECTS } = require('../src/research-store.js');

const tempDir = () => makeTempDir('sovereign-research-store-');
const allBytes = directory => fs.readdirSync(directory).map(name => fs.readFileSync(path.join(directory, name), 'utf8')).join('\n');
const code = expected => error => error.code === expected;
function counterIds() {
  let next = 0;
  return () => `id-${++next}`;
}
const source = (marker, extra = {}) => ({
  title: `Source ${marker}`,
  url: `https://example.org/${marker}`,
  snippet: `snippet text ${marker}-SNIPPET`,
  evidenceText: `page text ${marker}-PAGE`,
  text: `full page ${marker}-FULL`,
  ...extra
});

// Create, rename, add, remove a source, delete: and deleting removes the data from disk.
{
  const dir = tempDir();
  const store = createResearchStore({ directory: dir, newId: counterIds() });
  assert.deepEqual(store.list(), []);
  assert.equal(fs.existsSync(store.file), false, 'no file until a project exists');
  assert.equal(path.basename(store.file), FILE_NAME);

  const project = store.create('  Climate\n review  ');
  assert.equal(project.name, 'Climate review', 'name trimmed to one line');
  assert.equal(fs.statSync(store.file).mode & 0o777, 0o600, 'file is readable by the user only');
  const second = store.create('MARKER-SECOND');
  assert.deepEqual(store.list().map(item => item.id), [second.id, project.id], 'newest first');

  assert.equal(store.rename(project.id, 'MARKER-RENAMED').name, 'MARKER-RENAMED');
  assert.equal(store.list()[0].id, project.id, 'a changed project moves to the top');
  assert.doesNotMatch(allBytes(dir), /Climate review/, 'old name is gone from disk');

  const added = store.addSources(project.id, [
    source('ALPHA', { accessedAt: '2026-12-11T12:00:00.000Z' }),
    source('BRAVO'),
    { title: 'notes.pdf', fileName: 'notes.pdf', evidenceMode: 'file' },
    source('ALPHA', { title: 'Duplicate' })
  ]);
  assert.equal(added, 2, 'two web sources added; the file and the duplicate are skipped');
  const items = store.list()[0].items;
  assert.deepEqual(items.map(item => item.title), ['Source ALPHA', 'Source BRAVO']);
  assert.equal(items[0].accessedAt, '2026-12-11T12:00:00.000Z', 'access date = when the source was shown');
  assert.equal(items[1].accessedAt, '', 'without one, no access date is invented');
  assert.ok(items[1].addedAt, 'the time it was added is kept separately');
  assert.deepEqual(Object.keys(items[0]).sort(), ['accessedAt', 'addedAt', 'id', 'origin', 'siteName', 'title', 'url']);
  const bytes = allBytes(dir);
  assert.doesNotMatch(bytes, /SNIPPET|PAGE|FULL|notes\.pdf/, 'no snippet, page text or file name on disk');
  assert.match(bytes, /Source ALPHA/);

  store.removeSource(project.id, items[0].id);
  assert.deepEqual(store.list()[0].items.map(item => item.title), ['Source BRAVO']);
  assert.doesNotMatch(allBytes(dir), /Source ALPHA/, 'a removed source is gone from disk');

  store.remove(project.id);
  assert.deepEqual(store.list().map(item => item.id), [second.id]);
  assert.doesNotMatch(allBytes(dir), /MARKER-RENAMED|Source BRAVO/, 'a deleted project and its sources are gone from disk');
  store.remove(second.id);
  assert.deepEqual(fs.readdirSync(dir), [], 'deleting the last project removes the file; no temp file left');
  assert.deepEqual(store.status(), { count: 0, unreadable: false, hasData: false });
}

// Validation and errors carry a code (the page shows the matching text).
{
  const dir = tempDir();
  const store = createResearchStore({ directory: dir });
  assert.throws(() => store.create(''), code('name-required'));
  assert.throws(() => store.create(' \n\t '), code('name-required'));
  assert.throws(() => store.create(42), code('name-required'));
  assert.throws(() => store.create('x'.repeat(MAX_NAME + 1)), error => error.code === 'name-too-long' && error.max === MAX_NAME);
  assert.equal(store.create('x'.repeat(MAX_NAME)).name.length, MAX_NAME);
  const id = store.list()[0].id;
  assert.throws(() => store.rename(id, ''), code('name-required'));
  assert.throws(() => store.rename('missing', 'Name'), code('project-missing'));
  assert.throws(() => store.remove('missing'), code('project-missing'));
  assert.throws(() => store.addSources('missing', [source('A')]), code('project-missing'));
  assert.equal(store.addSources(id, 'not a list'), 0);
  assert.equal(store.addSources(id, [null, 7, [], { url: 'javascript:alert(1)' }, { url: 'file:///etc/passwd' }]), 0, 'invalid sources are skipped');
  assert.equal(store.list()[0].items.length, 0);
}

// Limits: projects, items per project (all or nothing), sizes.
{
  const dir = tempDir();
  const store = createResearchStore({ directory: dir });
  for (let index = 0; index < MAX_PROJECTS; index += 1) store.create(`P${index}`);
  assert.throws(() => store.create('One too many'), error => error.code === 'too-many-projects' && error.max === MAX_PROJECTS);
  assert.equal(store.list().length, MAX_PROJECTS);

  const id = store.list()[0].id;
  const many = Array.from({ length: MAX_ITEMS }, (_, index) => source(`item-${index}`));
  assert.equal(store.addSources(id, many), MAX_ITEMS);
  assert.throws(() => store.addSources(id, [source('overflow')]), error => error.code === 'project-full' && error.max === MAX_ITEMS);
  assert.equal(store.list().find(item => item.id === id).items.length, MAX_ITEMS, 'a batch past the limit adds nothing');
  assert.equal(store.addSources(id, [source('item-3')]), 0, 'a duplicate does not count against the limit');

  const long = store.list()[1].id;
  store.addSources(long, [source('long', { title: 'T'.repeat(5000), url: `https://example.org/${'a'.repeat(5000)}` })]);
  const kept = store.list().find(item => item.id === long).items;
  assert.equal(kept.length, 0, 'an address over the length limit is not stored');
  store.addSources(long, [source('long-title', { title: 'T'.repeat(5000) })]);
  assert.equal(store.list().find(item => item.id === long).items[0].title.length, 500, 'long titles are cut');
}

// Corrupt or tampered files: read as empty (or skip bad entries) and are reported; a stale temp
// file from a crash is removed on open.
{
  const dir = tempDir();
  const file = path.join(dir, FILE_NAME);
  fs.writeFileSync(file, '[{"id":"x","name":"MARKER-TRUNCATED');
  fs.writeFileSync(`${file}.tmp`, 'crash leftover MARKER-TEMP');
  const store = createResearchStore({ directory: dir });
  assert.equal(fs.existsSync(`${file}.tmp`), false, 'stale temp file removed on open');
  assert.deepEqual(store.list(), [], 'a corrupt file reads as empty instead of throwing');
  assert.deepEqual(store.status(), { count: 0, unreadable: true, hasData: true });
  const project = store.create('Fresh');
  assert.deepEqual(store.status(), { count: 1, unreadable: false, hasData: true }, 'creating a project replaces the unreadable file');
  assert.doesNotMatch(allBytes(dir), /MARKER-TRUNCATED/);
  store.remove(project.id);
  assert.equal(fs.existsSync(file), false);

  fs.writeFileSync(file, '{"not":"a list"}');
  assert.deepEqual(store.status(), { count: 0, unreadable: true, hasData: true });

  fs.writeFileSync(file, JSON.stringify([
    { id: 'good', name: 'Good', createdAt: '2026-12-01T00:00:00.000Z', items: [
      { id: 'i1', title: 'Kept', url: 'https://example.org/kept', accessedAt: '2026-12-01T00:00:00.000Z', snippet: 'MARKER-EXTRA' },
      { id: 'i2', title: 'Bad url', url: 'javascript:alert(1)' },
      { title: 'No id', url: 'https://example.org/no-id' },
      { id: 'i3', title: 'Duplicate', url: 'https://example.org/kept' }
    ], extra: 'MARKER-EXTRA-FIELD' },
    { id: '', name: 'No id' },
    { id: 'noname', name: '' },
    'junk'
  ]));
  const reread = createResearchStore({ directory: dir });
  assert.deepEqual(reread.status(), { count: 1, unreadable: true, hasData: true }, 'bad entries are skipped and reported');
  const good = reread.list()[0];
  assert.deepEqual(good.items.map(item => item.id), ['i1'], 'bad items are dropped');
  assert.equal(good.items[0].snippet, undefined, 'unknown fields are not kept');
  assert.equal(good.extra, undefined);
  assert.equal(good.updatedAt, good.createdAt);
}

// A failed write (for example a full disk) leaves no temp file with project data behind.
{
  const dir = tempDir();
  const store = createResearchStore({ directory: dir });
  const project = store.create('Before');
  const original = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
  try {
    assert.throws(() => store.rename(project.id, 'MARKER-FAILED-WRITE'), /no space/);
  } finally {
    fs.renameSync = original;
  }
  assert.deepEqual(fs.readdirSync(dir), [FILE_NAME], 'temp file removed after the failed write');
  assert.doesNotMatch(allBytes(dir), /MARKER-FAILED-WRITE/);
  assert.equal(store.list()[0].name, 'Before', 'the saved file is unchanged');
  fs.writeFileSync(`${store.file}.tmp`, 'leftover');
  fs.unlinkSync(store.file);
  assert.equal(store.status().hasData, true, 'a temp file on disk counts as data');
}

// Delete all: removes the file and any temp file, readable or not.
{
  const dir = tempDir();
  const store = createResearchStore({ directory: dir });
  assert.equal(store.deleteAll(), 0, 'nothing to delete is fine');
  const a = store.create('MARKER-ALL-A');
  store.create('MARKER-ALL-B');
  store.addSources(a.id, [source('all')]);
  fs.writeFileSync(`${store.file}.tmp`, 'partial MARKER-ALL-TEMP');
  assert.equal(store.deleteAll(), 2);
  assert.deepEqual(fs.readdirSync(dir), [], 'file and temp file removed');
  assert.deepEqual(store.list(), []);
  assert.deepEqual(store.status(), { count: 0, unreadable: false, hasData: false });
  fs.writeFileSync(store.file, '[{"id":"x","name":"MARKER-UNREADABLE');
  assert.equal(store.status().hasData, true);
  assert.equal(store.deleteAll(), 0, 'an unreadable file counts no projects');
  assert.deepEqual(fs.readdirSync(dir), [], 'an unreadable file is removed too');
}

// A new store instance reads what an earlier one wrote (survives a restart).
{
  const dir = tempDir();
  const first = createResearchStore({ directory: dir });
  const project = first.create('Kept');
  first.addSources(project.id, [source('restart')]);
  const second = createResearchStore({ directory: dir });
  assert.equal(second.list()[0].items[0].url, 'https://example.org/restart');
}

console.log('research-store tests passed');

// Codex review finding 4 (2026-12-14): a project file that exists but can't be read at all (no
// permission) shows as unreadable in status(), so Delete all stays reachable; list() and writes still
// throw, so nothing replaces the file unseen.
if (process.platform !== 'win32' && process.getuid?.() !== 0) {
  const dir = tempDir();
  const store = createResearchStore({ directory: dir, newId: counterIds() });
  store.create('Locked');
  fs.chmodSync(store.file, 0o000);
  try {
    assert.deepEqual(store.status(), { count: 0, unreadable: true, hasData: true }, 'no-permission file: unreadable, has data');
    assert.throws(() => store.list(), error => error.code === 'EACCES', 'list() still reports the read error');
    assert.throws(() => store.create('Would replace'), error => error.code === 'EACCES', 'create() does not replace an unreadable file');
    assert.equal(fs.existsSync(store.file), true);
    store.deleteAll();
    assert.equal(fs.existsSync(store.file), false, 'deleteAll() removes the unreadable file');
  } finally {
    if (fs.existsSync(store.file)) fs.chmodSync(store.file, 0o600);
  }
}
