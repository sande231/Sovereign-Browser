// Research projects and citation export, end to end in the Ask AI page: create, rename, add the
// sources shown with an answer, copy and save citations, remove, delete. Also: the research IPC
// accepts the Ask AI tab only, and none of this makes a network request: Chromium's net log (pages
// and Chromium's network stack; it does not see Node http in the main process, which the research
// code does not use) shows only the test's own positive-control request, and the Privacy Receipt
// and the AI network log are unchanged.
// The answer's sources are returned by main itself, from a fixture SearXNG and Kiwix started by this
// test (127.0.0.1), because main adds and cites only sources it returned (Codex review blockers 1–2).
// Those searches run before the net log starts.
process.env.SOVEREIGN_TEST_NETWORK_MODE ||= 'online'; // Online, so any request would not be blocked.
// Source pages main reads in setup (Codex review 2, finding 1): pages.research.test is a fixture server
// on 127.0.0.1 for main's page reader, so no read leaves the machine.
process.env.SOVEREIGN_TEST_DNS = JSON.stringify({ 'pages.research.test': { address: '93.184.216.34', connect: '127.0.0.1' } });
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { app, BrowserWindow, clipboard, dialog, netLog, session, webContents } = require('electron');
const { formatCitations, citableSources } = require('../../src/citation-format');
const S = require('../../src/research-strings');

const sensitiveGuard = require('../../src/sensitive-guard');

const appRoot = path.resolve(__dirname, '../..');
const profile = makeTempDir('sovereign-research-projects-');
process.env.SOVEREIGN_USER_DATA_DIR = profile;
const J = value => JSON.stringify(value);
const projectsFile = path.join(profile, 'research-projects.json');
const netLogFile = path.join(profile, 'research-netlog.json');
const savedFile = path.join(profile, 'exported-citations.ris');
const chatsFile = path.join(profile, 'saved-chats.json');
// A chat ID of the longest length main accepts (100 characters).
const LONG_ID = 'research-long-chat-'.padEnd(100, 'L');

const RETRIEVED = '2026-12-11T12:00:00.000Z';
// The answer's sources: built in main() from what main returned (web, special characters, local
// knowledge), plus an uploaded file, which never passes through main.
let SOURCES = [];

// Fixture SearXNG: results by query. Each chat below gets different addresses.
const SEARCH_RESULTS = {
  photosynthesis: [
    { title: 'Photosynthesis basics', url: 'https://www.example.org/biology/photosynthesis', content: 'MARKER-SNIPPET light energy' },
    { title: 'Costs & {braces} 50% snake_case — Müller', url: 'https://example.com/a_b?q={x}&p=1%202', content: 'MARKER-SNIPPET-2' }
  ],
  'earlier topic': [{ title: 'Earlier topic page', url: 'https://earlier.example/topic', content: 'Earlier chat.' }],
  'crisis topic': [{ title: 'Crisis chat page', url: 'https://crisis.example/page', content: 'Crisis chat.' }],
  'reported topic': [{ title: 'Reported chat page', url: 'https://reported.example/page', content: 'Reported chat.' }]
};
const searxServer = http.createServer((req, res) => {
  const query = new URL(req.url, 'http://127.0.0.1').searchParams.get('q') || '';
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ query, results: SEARCH_RESULTS[query] || [] }));
});
// Fixture Kiwix: one local result, and a catalog naming its book.
const KIWIX_BOOK = 'wikipedia_en_all_2024-01';
const kiwixServer = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  if (pathname === '/search') {
    res.setHeader('content-type', 'application/xml');
    res.end(`<rss version="2.0"><channel><item><title>Photosynthesis</title><link>/content/${KIWIX_BOOK}/A/Photosynthesis</link><description>Photosynthesis turns light into chemical energy. MARKER-SNIPPET-3</description><book><title>Wikipedia</title></book><wordCount>1000</wordCount></item></channel></rss>`);
  } else if (pathname === '/catalog/v2/entries') {
    res.setHeader('content-type', 'application/xml');
    res.end(`<feed><entry><id>${KIWIX_BOOK}</id><name>${KIWIX_BOOK}</name><title>Wikipedia</title><issued>2024-01</issued><link type="text/html" href="/content/${KIWIX_BOOK}"/><tags>_ftindex:yes</tags></entry></feed>`);
  } else {
    res.writeHead(404);
    res.end();
  }
});
// Fixture source pages: every page is a 404, so reading falls back to main's search snippet.
const pageHits = [];
const pageServer = http.createServer((req, res) => {
  pageHits.push(req.url);
  res.writeHead(404);
  res.end();
});
const listen = server => new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, label) {
  const start = Date.now();
  while (Date.now() - start < 15000) {
    const result = await predicate();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}
const contents = predicate => webContents.getAllWebContents().find(wc => !wc.isDestroyed() && predicate(wc.getURL()));

// Every URL or host Chromium's network stack touched while the log ran (http, https, ws, wss, DNS).
function networkTargets(file) {
  const log = JSON.parse(fs.readFileSync(file, 'utf8'));
  const found = new Set();
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    for (const [key, inner] of Object.entries(value)) {
      if (typeof inner === 'string' && ['url', 'original_url', 'host', 'hostname', 'origin'].includes(key) &&
          (/^(?:https?|wss?):\/\//i.test(inner) || key === 'host' || key === 'hostname')) {
        found.add(inner);
      } else if (typeof inner === 'object') {
        visit(inner);
      }
    }
  };
  for (const event of log.events || []) visit(event.params);
  return [...found];
}

// Positive control for the net log: a local server started by this test only (127.0.0.1, any free
// port). One deliberate request to it must show up in the log, so an empty log cannot pass.
const controlHits = [];
const controlServer = http.createServer((req, res) => {
  controlHits.push(req.url);
  res.writeHead(204);
  res.end();
});

async function main() {
  const testStart = Date.now();
  const controlPort = await listen(controlServer);
  const searxEndpoint = `http://127.0.0.1:${await listen(searxServer)}/search`;
  const kiwixOrigin = `http://127.0.0.1:${await listen(kiwixServer)}`;
  const pagePort = await listen(pageServer);
  const pageUrl = name => `http://pages.research.test:${pagePort}/${name}`;
  // Codex review 2 fixtures: pages main reads (finding 1), one address served with two titles
  // (finding 4), and chats saved through chats.save (finding 2).
  SEARCH_RESULTS['crisis topic'] = [{ title: 'Crisis chat page', url: pageUrl('crisis'), content: 'Crisis chat.' }];
  SEARCH_RESULTS['f1 topic'] = [{ title: 'F1 page', url: pageUrl('f1'), content: 'F1 chat.' }];
  SEARCH_RESULTS['f4 first'] = [{ title: 'F4 first title', url: 'https://f4.example/page', content: 'F4.' }];
  SEARCH_RESULTS['f4 second'] = [{ title: 'F4 second title', url: 'https://f4.example/page', content: 'F4.' }];
  SEARCH_RESULTS['f2 topic'] = [{ title: 'F2 saved page', url: 'https://f2.example/page', content: 'F2.' }];
  SEARCH_RESULTS['saved crisis topic'] = [{ title: 'Saved crisis page', url: 'https://saved-crisis.example/page', content: 'Saved.' }];
  fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({
    ai: { autoDownloadModel: false, setupNoticeSeen: true, setupCanceled: false, saveChatsOnDevice: false },
    search: { endpoint: searxEndpoint }, knowledge: { enabled: true, endpoint: kiwixOrigin },
    downloads: {}, bookmarks: [],
    startup: { continueWhereLeftOff: false }, session: { windows: [] }
  }));
  const controlUrl = `http://127.0.0.1:${controlPort}/research-positive-control`;
  require('../../src/main.js');
  await app.whenReady();
  const privacyReceipts = require('../../src/privacy-receipt');
  const toolbar = await waitFor(() => contents(url => url.endsWith('/index.html')), 'toolbar');
  const home = await waitFor(() => contents(url => url.startsWith('sovereign://newtab')), 'new tab');
  await waitFor(() => home.executeJavaScript("Boolean(document.querySelector('#home-query'))"), 'new tab ready');
  await toolbar.executeJavaScript("window.sovereign.openSearch({ mode: 'ask' })", true);
  const ask = await waitFor(() => contents(url => url === 'sovereign://ask/'), 'Ask AI');
  await waitFor(() => ask.executeJavaScript("typeof renderThread === 'function' && Boolean(window.SovereignResearchUI) && Boolean(document.querySelector('#research-toggle'))"), 'Ask AI research controls');
  const run = script => ask.executeJavaScript(script, true);

  // --- 1. Sender policy: the research IPC is for the Ask AI tab only. ---
  assert.equal(await toolbar.executeJavaScript('typeof window.sovereign.research'), 'undefined', 'not exposed to the toolbar');
  await toolbar.executeJavaScript('window.sovereign.toggleSidebar()', true);
  const sidebar = await waitFor(() => contents(url => url === 'sovereign://ask/sidebar.html'), 'sidebar');
  await waitFor(() => !sidebar.isLoadingMainFrame() && sidebar.executeJavaScript('Boolean(window.sovereign)'), 'sidebar ready');
  await assert.rejects(sidebar.executeJavaScript('window.sovereign.research.list()'), /isn't allowed/, 'the sidebar (same host) is refused');
  await assert.rejects(sidebar.executeJavaScript('window.sovereign.research.removeAll()'), /isn't allowed/, 'the sidebar cannot delete all projects');
  const probe = new BrowserWindow({ show: false, webPreferences: { preload: path.join(appRoot, 'src/preload.js'), contextIsolation: true, sandbox: false } });
  await probe.loadURL('sovereign://ask/');
  await assert.rejects(probe.webContents.executeJavaScript("window.sovereign.research.create('Probe')"), /isn't allowed/, 'a window that is not an app tab is refused');
  await assert.rejects(probe.webContents.executeJavaScript('window.sovereign.research.removeAll()'), /isn't allowed/, 'a window that is not an app tab cannot delete all projects');
  probe.destroy();
  await toolbar.executeJavaScript('window.sovereign.toggleSidebar()', true);
  assert.equal(fs.existsSync(projectsFile), false, 'refused calls wrote nothing');

  // Main returns the sources (fixture SearXNG and Kiwix), before the net log starts. This chat (the
  // page's) gets the answer's sources; three other chats of this tab get their own: an earlier
  // non-crisis chat, a chat main is told is a crisis, and one whose crisis main must find itself.
  await delay(1500);
  const servedSetup = await run(`(async () => {
    const searchIn = (chat, query, n) => window.sovereign.search.query({ requestId: 'rp-search-' + n, chatId: chat, query, endpoint: ${J(searxEndpoint)} });
    const web = await searchIn(chatId, 'photosynthesis', 1);
    const local = await window.sovereign.knowledge.search({ requestId: 'rp-local-1', chatId, query: 'photosynthesis' });
    const earlier = await searchIn('research-earlier-chat', 'earlier topic', 2);
    const crisis = await searchIn('research-crisis-chat', 'crisis topic', 3);
    const reported = await searchIn('research-reported-chat', 'reported topic', 4);
    const f1 = await searchIn('research-f1-chat', 'f1 topic', 5);
    const f4a = await searchIn('research-f4-chat', 'f4 first', 6);
    const f4b = await searchIn('research-f4-chat', 'f4 second', 7);
    const f2 = await searchIn('research-f2-chat', 'f2 topic', 8);
    const f2crisis = await searchIn('research-f2-crisis-chat', 'f2 topic', 9);
    const long = await searchIn(${J(LONG_ID)}, 'earlier topic', 10);
    const savedCrisis = await searchIn('research-saved-crisis-chat', 'saved crisis topic', 11);
    return { web: web.results, local: local.results, earlier: earlier.results, crisis: crisis.results, reported: reported.results,
      f1: f1.results, f4a: f4a.results, f4b: f4b.results, f2: f2.results, f2crisis: f2crisis.results, long: long.results,
      savedCrisis: savedCrisis.results };
  })()`);
  const [web1, web2] = servedSetup.web || [];
  const local1 = servedSetup.local?.[0];
  assert.ok(web1 && web2 && local1 && ['earlier', 'crisis', 'reported', 'f1', 'f4a', 'f4b', 'f2', 'f2crisis', 'long', 'savedCrisis'].every(key => servedSetup[key]?.length),
    `main returned the fixture sources: ${J(servedSetup)}`);
  assert.equal(web2.title, 'Costs & {braces} 50% snake_case — Müller', 'special characters arrive unchanged');
  assert.equal(local1.origin, 'local');
  SOURCES = [
    { ...web1, id: 1, snippet: 'MARKER-SNIPPET light energy', evidenceText: 'MARKER-PAGE-TEXT', evidenceMode: 'page' },
    { ...web2, id: 2, snippet: 'MARKER-SNIPPET-2', evidenceMode: 'snippet' },
    { ...local1, id: 3, snippet: 'MARKER-SNIPPET-3' },
    { id: 4, title: 'MARKER-FILE-notes.pdf', fileName: 'MARKER-FILE-notes.pdf', evidenceMode: 'file', reference: 'page 2' }
  ];
  // The page tells main that research-crisis-chat showed a crisis reply (as ask.js does).
  await run("window.sovereign.privacy.startActivity({ requestId: 'rp-crisis-lock', type: 'ask', chatId: 'research-crisis-chat', crisis: true, query: '', localOnly: true })");
  // Finding 1 reads (checked in 8b): the crisis chat's search read under another chat, and a read of
  // research-f1-chat's own search with a crafted title. The pages are fixture 404s.
  const setupReads = await run(`(async () => {
    const read = request => window.sovereign.search.readSources(request).then(
      result => ({ titles: (result.sources || []).map(source => source.title) }), error => ({ error: String(error.message) }));
    return {
      f1a: await read({ requestId: 'rp-search-3', chatId: 'research-f1-chat', question: 'f1 topic', results: ${J(servedSetup.crisis)} }),
      f1b: await read({ requestId: 'rp-search-5', chatId: 'research-f1-chat', question: 'f1 topic',
        results: ${J(servedSetup.f1.map(result => ({ ...result, title: 'MARKER-CRAFTED-READ PRIVATE QUESTION' })))} })
    };
  })()`);
  // Codex review 3, finding 1: a reopened saved chat's image results are written by the page, so
  // their permission allows image previews only. Reading pages with it is refused (checked in 8b).
  const mediaForged = { url: pageUrl('media-forged'), title: 'MARKER-MEDIA-TITLE PRIVATE QUESTION', thumbnailUrl: pageUrl('media-thumb.png') };
  await run('window.sovereign.settings.updateAi({ saveChatsOnDevice: true })');
  await run(`window.sovereign.chats.save(${J({ id: 'research-media-chat', title: 'Media', messages: [{ id: 'q', role: 'user', content: 'show me pictures of leaves' },
    { id: 'a', role: 'assistant', content: 'Images.', mediaResults: [mediaForged] }] })})`);
  await run("window.sovereign.privacy.startActivity({ requestId: 'rp-media-saved', type: 'ask', chatId: 'research-media-chat', purpose: 'saved-chat-media', thumbnailUrls: [], query: '', localOnly: true })");
  setupReads.media = await run(`window.sovereign.search.readSources({ requestId: 'rp-media-saved', chatId: 'research-media-chat', question: 'leaves', results: ${J([{ url: mediaForged.url }])} })
    .then(result => ({ titles: (result.sources || []).map(source => source.title) }), error => ({ error: String(error.message) }))`);
  await run('window.sovereign.settings.updateAi({ saveChatsOnDevice: false })');
  fs.rmSync(chatsFile, { force: true });
  console.log(J({ setupReads, pageHits }));
  // A second Ask AI tab (finding 2: a saved chat reopened where main served nothing), opened before
  // the net log starts; the first tab is shown again.
  const askTabId = await toolbar.executeJavaScript('window.sovereign.getState().then(state => state.activeTabId)', true);
  await toolbar.executeJavaScript("window.sovereign.openSearch({ question: 'research second tab', mode: 'ask', autoRun: false })", true);
  const ask2 = await waitFor(() => webContents.getAllWebContents().find(wc => !wc.isDestroyed() && wc !== ask && /^sovereign:\/\/ask\/(?:\?|$)/.test(wc.getURL())), 'second Ask AI tab');
  await waitFor(() => !ask2.isLoadingMainFrame() && ask2.executeJavaScript('Boolean(window.sovereign?.research)'), 'second Ask AI tab ready');
  const ask2TabId = await toolbar.executeJavaScript('window.sovereign.getState().then(state => state.activeTabId)', true);
  assert.notEqual(ask2TabId, askTabId, 'the second Ask AI tab is a new tab');
  await toolbar.executeJavaScript(`window.sovereign.switchTab(${J(askTabId)})`, true);

  // Watch the network from here on.
  await netLog.startLogging(netLogFile, { captureMode: 'default' });
  // The control request runs in its own in-memory session, before the receipt snapshot below.
  await session.fromPartition('research-net-control', { cache: false }).fetch(controlUrl);
  await waitFor(() => controlHits.length === 1, 'positive-control request');
  const receiptsBefore = JSON.stringify(privacyReceipts.getReceipts());
  const aiLogBefore = JSON.stringify(await run('window.sovereign.ai.getNetworkLog()'));

  // --- 2. An answer with sources (web, special characters, local knowledge, an uploaded file). ---
  await run(`(() => {
    messages = [
      { id: 'q1', role: 'user', content: 'MARKER-QUESTION how does photosynthesis work?' },
      { id: 'a1', role: 'assistant', content: 'Plants turn light into sugar [1] [2] [3] [4].', retrievedAt: ${JSON.stringify(RETRIEVED)}, sources: ${JSON.stringify(SOURCES)} }
    ];
    renderThread({ forceScroll: true });
  })()`);
  const tools = await run(`(() => {
    const row = document.querySelector('#chat-thread .research-tools');
    const target = row?.querySelector('.research-target');
    return row && { options: [...target.options].map(option => option.textContent), disabled: target.disabled,
      addDisabled: row.querySelector('.research-add').disabled, formats: [...row.querySelector('.research-format').options].map(option => option.value) };
  })()`);
  assert.ok(tools, 'citation and project controls are shown under the sources');
  assert.deepEqual(tools.options, [S.noProjectsOption]);
  assert.equal(tools.disabled && tools.addDisabled, true, 'nothing to add to until a project exists');
  assert.deepEqual(tools.formats, ['apa', 'bibtex', 'ris']);

  // --- 2b. Codex review blockers 1–2: what a crafted page sends cannot choose what main stores or saves. ---
  // Each check is reported on its own (a run against the old code shows all three), then asserted.
  const blockerChecks = [];
  const soft = async (label, check) => {
    try {
      await check();
      blockerChecks.push(`${label}: PASS`);
    } catch (error) {
      blockerChecks.push(`${label}: FAIL (${String(error.message).split('\n')[0]})`);
    }
  };
  assert.equal((await run("window.sovereign.research.create('Blocker checks')")).ok, true);
  const blockerId = (await run('window.sovereign.research.list()')).projects[0].id;
  const blockerItems = async () => (await run('window.sovereign.research.list()')).projects.find(project => project.id === blockerId).items;
  const mainChat = await run('chatId');
  await soft('(a) a crisis chat\'s sources sent under an earlier non-crisis chat ID are refused', async () => {
    const result = await run(`window.sovereign.research.addSources(${J(blockerId)}, ${J(servedSetup.crisis)}, 'research-earlier-chat')`);
    assert.equal(result.code, 'add-unavailable', `main answered ${J({ ok: result.ok, code: result.code, added: result.result })}`);
    assert.equal((await blockerItems()).length, 0, 'nothing added');
  });
  await soft('(b) a crafted title in Add to project is not stored', async () => {
    // (Since Codex review 2, finding 4, main refuses it outright: 8b, f1b and f4.)
    await run(`window.sovereign.research.addSources(${J(blockerId)}, ${J([{ ...SOURCES[0], title: 'MARKER-CRAFTED-TITLE PRIVATE QUESTION' }])}, ${J(mainChat)})`);
    const result = await run(`window.sovereign.research.addSources(${J(blockerId)}, ${J([SOURCES[0]])}, ${J(mainChat)})`);
    assert.equal(result.ok, true, `a source main returned is added (${J({ ok: result.ok, code: result.code })})`);
    const item = (await blockerItems()).find(entry => entry.url === SOURCES[0].url);
    assert.equal(item?.title, SOURCES[0].title, `stored title is main's, not the page's (stored: "${item?.title}")`);
    assert.doesNotMatch(fs.readFileSync(projectsFile, 'utf8'), /MARKER-CRAFTED|PRIVATE QUESTION/, 'crafted text not on disk');
  });
  await soft('(c) a crafted title in Save citations is not written', async () => {
    const blockerFile = path.join(profile, 'blocker-check.ris');
    const original = dialog.showSaveDialog;
    try {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: blockerFile });
      await run(`window.sovereign.research.saveCitations('ris', ${J([{ url: SOURCES[0].url, title: 'MARKER-CRAFTED-SAVE PRIVATE QUESTION' }])}, { chatId: ${J(mainChat)} })`);
      if (fs.existsSync(blockerFile)) assert.doesNotMatch(fs.readFileSync(blockerFile, 'utf8'), /MARKER-CRAFTED|PRIVATE QUESTION/, 'crafted text not in the file');
      fs.rmSync(blockerFile, { force: true });
      const result = await run(`window.sovereign.research.saveCitations('ris', ${J([{ url: SOURCES[0].url, title: SOURCES[0].title }])}, { chatId: ${J(mainChat)} })`);
      assert.equal(result.ok, true, `save answered ${J(result)}`);
      const text = fs.readFileSync(blockerFile, 'utf8');
      assert.doesNotMatch(text, /MARKER-CRAFTED|PRIVATE QUESTION/, `crafted text not in the file (file: ${J(text.slice(0, 120))})`);
      assert.match(text, /Photosynthesis basics/, "main's title is in the file");
    } finally {
      dialog.showSaveDialog = original;
      fs.rmSync(blockerFile, { force: true });
    }
  });
  console.log(J({ blockerChecks }));
  assert.equal((await run(`window.sovereign.research.remove(${J(blockerId)})`)).ok, true);
  await waitFor(() => run(`document.querySelector('#chat-thread .research-target')?.disabled === true`), 'no projects again');
  assert.equal(fs.existsSync(projectsFile), false, 'blocker-check project removed');
  assert.ok(blockerChecks.every(line => line.endsWith(': PASS')), `blocker checks:\n${blockerChecks.join('\n')}`);

  // --- 3. Create (including the empty-name error) and rename, through the panel. ---
  await run("document.querySelector('#research-toggle').click()");
  assert.equal(await run("document.querySelector('#research-panel').hidden"), false, 'Projects panel opens');
  assert.equal(await run("document.querySelector('#research-toggle').getAttribute('aria-expanded')"), 'true');
  assert.equal(await run("document.querySelector('#research-panel .research-empty').textContent"), S.emptyProjects);
  await run("document.querySelector('.research-create-button').click()");
  await waitFor(() => run(`document.querySelector('#chat-status').textContent === ${JSON.stringify(S.nameRequired)}`), 'empty-name error');
  await run("document.querySelector('.research-name-input').value = 'Photosynthesis review'; document.querySelector('.research-create-button').click()");
  await waitFor(() => run(`document.querySelector('.research-project-name')?.textContent === 'Photosynthesis review'`), 'project created');
  await run("document.querySelector('.research-rename').click()");
  await run("document.querySelector('.research-rename-input').value = 'Plant biology'; document.querySelector('.research-rename-save').click()");
  await waitFor(() => run(`document.querySelector('.research-project-name')?.textContent === 'Plant biology'`), 'project renamed');
  assert.equal(await run("document.activeElement?.dataset.focus"), `rename:${(await run('window.sovereign.research.list()')).projects[0].id}`, 'focus returns to Rename after renaming');
  assert.equal(await run("document.querySelector('.research-rename').getAttribute('aria-label')"), S.renameLabel('Plant biology'));
  assert.equal(await run("document.querySelector('.research-delete').getAttribute('aria-label')"), S.deleteLabel('Plant biology'));
  assert.equal(await run("document.querySelector('#research-panel h2').textContent"), S.projectsTitle, 'panel has a heading');
  let snapshot = await run('window.sovereign.research.list()');
  assert.deepEqual(snapshot.projects.map(project => project.name), ['Plant biology']);
  const projectId = snapshot.projects[0].id;

  // --- 4. Add the answer's sources to the project. ---
  await waitFor(() => run(`(() => { const s = document.querySelector('#chat-thread .research-target'); return !s.disabled && s.value === ${JSON.stringify(projectId)}; })()`), 'project picker updated');
  // A half-typed project name survives the re-render that adding sources causes.
  await run("(() => { const input = document.querySelector('.research-name-input'); input.value = 'Half typed'; input.dispatchEvent(new Event('input')); })()");
  await run("document.querySelector('#chat-thread .research-add').click()");
  await waitFor(() => run(`document.querySelector('#chat-status').textContent === ${JSON.stringify(S.added(3, 'Plant biology'))}`), 'sources added');
  assert.equal(await run("document.querySelector('.research-name-input').value"), 'Half typed', 'typed name kept across a re-render');
  await run("(() => { const input = document.querySelector('.research-name-input'); input.focus(); input.setSelectionRange(2, 4); })()");
  assert.equal((await run(`window.sovereign.research.rename(${JSON.stringify(projectId)}, 'Plant biology')`)).ok, true, 'a change broadcast re-renders the panel');
  await waitFor(() => run("document.activeElement?.classList.contains('research-name-input')"), 'focus back in the name field');
  assert.deepEqual(await run("[document.activeElement.selectionStart, document.activeElement.selectionEnd]"), [2, 4], 'caret and selection kept across a re-render');
  await run("(() => { const input = document.querySelector('.research-name-input'); input.value = ''; input.dispatchEvent(new Event('input')); })()");
  snapshot = await run('window.sovereign.research.list()');
  const items = snapshot.projects[0].items;
  assert.deepEqual(items.map(item => item.url), SOURCES.slice(0, 3).map(source => source.url), 'web and local sources added; the uploaded file is not');
  assert.ok(items.every(item => Date.parse(item.accessedAt) >= testStart && Date.parse(item.accessedAt) <= Date.now()),
    "access date = when main returned the source (main's record, not the page's)");
  assert.deepEqual(items.map(item => item.title), SOURCES.slice(0, 3).map(source => source.title), "titles from main's record");
  await run("document.querySelector('#chat-thread .research-add').click()");
  await waitFor(() => run(`document.querySelector('#chat-status').textContent === ${JSON.stringify(S.added(0, 'Plant biology'))}`), 'adding again adds nothing');
  assert.equal((await run('window.sovereign.research.list()')).projects[0].items.length, 3, 'no duplicates');
  assert.equal(fs.statSync(projectsFile).mode & 0o777, 0o600, 'project file is readable by the user only');
  const onDisk = fs.readFileSync(projectsFile, 'utf8');
  assert.match(onDisk, /Plant biology/);
  assert.doesNotMatch(onDisk, /MARKER-(?:SNIPPET|PAGE|QUESTION|FILE)/, 'no question, snippet, page text or file name on disk');

  // --- 5. Copy citations from the answer: exact text, every format the formatter makes. ---
  const expected = format => formatCitations(citableSources(SOURCES, RETRIEVED), format);
  for (const format of ['bibtex', 'apa', 'ris']) {
    clipboard.writeText('');
    await run(`(() => { const select = document.querySelector('#chat-thread .research-format'); select.value = '${format}'; select.dispatchEvent(new Event('change')); document.querySelector('#chat-thread .research-copy').click(); })()`);
    await waitFor(() => clipboard.readText() !== '', `${format} copied`);
    assert.equal(clipboard.readText().replace(/\r\n/g, '\n'), expected(format).replace(/\r\n/g, '\n'), `${format} copied exactly`);
  }
  const bibtex = expected('bibtex');
  assert.match(bibtex, /title = \{\{Costs \\& \\\{braces\\\} 50\\% snake\\_case — Müller\}\}/, 'BibTeX escaped, UTF-8 kept');
  assert.match(bibtex, /urldate = \{2026-12-1[01]\}/);
  assert.match(bibtex, /note = \{Offline copy dated 2024-01\. Accessed/);
  assert.match(expected('apa'), /Photosynthesis basics\. \(n\.d\.\)\. example\.org\. Retrieved December 1[01], 2026, from https:\/\/www\.example\.org\/biology\/photosynthesis/);
  for (const format of ['bibtex', 'apa', 'ris']) {
    assert.doesNotMatch(expected(format), /127\.0\.0\.1|MARKER/, `${format}: no local address, file name or snippet`);
  }
  assert.equal(await run(`document.querySelector('#chat-status').textContent`), S.copied(3));

  // --- 6. Save citations from the project (native save dialog stubbed; cancel writes nothing). ---
  const dialogCalls = [];
  const originalSave = dialog.showSaveDialog;
  try {
    dialog.showSaveDialog = async (...args) => { dialogCalls.push(args.at(-1)); return { canceled: true, filePath: '' }; };
    await run(`(() => { const select = document.querySelector('#research-panel .research-format'); select.value = 'ris'; select.dispatchEvent(new Event('change')); document.querySelector('#research-panel .research-save').click(); })()`);
    await waitFor(() => dialogCalls.length === 1, 'save dialog (cancel)');
    await delay(200);
    assert.equal(fs.existsSync(savedFile), false, 'cancel writes nothing');
    dialog.showSaveDialog = async (...args) => { dialogCalls.push(args.at(-1)); return { canceled: false, filePath: savedFile }; };
    await run("document.querySelector('#research-panel .research-save').click()");
    // The status line changes once main has written the whole file (it can exist before that).
    await waitFor(() => run(`document.querySelector('#chat-status').textContent === ${JSON.stringify(S.savedFile)}`), 'citations saved');
  } finally {
    dialog.showSaveDialog = originalSave;
  }
  assert.equal(dialogCalls[1].title, S.saveDialogTitle);
  assert.deepEqual(dialogCalls[1].filters, [{ name: S.fileFilterRis, extensions: ['ris'] }]);
  assert.match(dialogCalls[1].defaultPath, /sovereign-citations-\d{4}-\d{2}-\d{2}\.ris$/);
  const saved = fs.readFileSync(savedFile, 'utf8');
  assert.equal(saved, formatCitations(items, 'ris'), 'saved file = the project\'s RIS citations');
  assert.match(saved, /^TY {2}- ELEC\r\n/);
  assert.equal(saved.match(/^ER {2}- $/gm).length, 3);
  await waitFor(() => run(`document.querySelector('#chat-status').textContent === ${JSON.stringify(S.savedFile)}`), 'saved message');
  // The answer's own Save citations: main builds the file from its record of this chat's sources.
  const answerFile = path.join(profile, 'answer-citations.ris');
  try {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: answerFile });
    await run("document.querySelector('#chat-status').textContent = ''; document.querySelector('#chat-thread .research-save').click()");
    await waitFor(() => run(`document.querySelector('#chat-status').textContent === ${J(S.savedFile)}`), 'answer citations saved');
  } finally {
    dialog.showSaveDialog = originalSave;
  }
  assert.equal(fs.readFileSync(answerFile, 'utf8'), formatCitations(items, 'ris'), "answer's saved file = main's record of its sources");
  fs.rmSync(answerFile);
  assert.deepEqual(await run("window.sovereign.research.saveCitations('__proto__', 'x')"), { ok: false, code: 'save-failed' }, 'unknown format refused');
  // Main formats the file from source fields, so page text can't be written (finding 2): no dialog opens.
  const craftedDialogs = [];
  try {
    dialog.showSaveDialog = async (...args) => { craftedDialogs.push(args.at(-1)); return { canceled: true, filePath: '' }; };
    const chatTarget = `{ chatId: ${J(mainChat)} }`;
    assert.deepEqual(await run("window.sovereign.research.saveCitations('ris', 'MARKER-QUESTION PRIVATE ANSWER private-upload.pdf')"), { ok: false, code: 'save-failed' }, 'preformatted text refused');
    assert.deepEqual(await run(`window.sovereign.research.saveCitations('ris', 'MARKER-QUESTION', ${chatTarget})`), { ok: false, code: 'save-failed' }, 'preformatted text refused, with a chat');
    assert.deepEqual(await run(`window.sovereign.research.saveCitations('ris', [{ title: 'MARKER-FILE-private.pdf', fileName: 'MARKER-FILE-private.pdf', evidenceMode: 'file', url: 'https://example.org/file' }], ${chatTarget})`), { ok: false, code: 'save-failed' }, 'an uploaded file with a web address is not citable');
    assert.deepEqual(await run(`window.sovereign.research.saveCitations('apa', [{ origin: 'local', url: 'http://127.0.0.1:8080/content/book/A/topic', title: '', bookTitle: '' }], ${chatTarget})`), { ok: false, code: 'save-failed' }, 'a local address main never returned is not citable');
    assert.deepEqual(await run(`window.sovereign.research.saveCitations('ris', ${J(SOURCES.slice(0, 1))}, { chatId: 'never-registered-chat' })`), { ok: false, code: 'save-failed' }, 'an invented chat ID is refused');
    assert.deepEqual(await run(`window.sovereign.research.saveCitations('ris', ${J(SOURCES.slice(0, 1))}, { chatId: 'research-earlier-chat' })`), { ok: false, code: 'save-failed' }, "another chat's ID does not unlock this chat's sources");
    assert.deepEqual(await run(`window.sovereign.research.saveCitations('ris', ${J(SOURCES.slice(0, 1))}, { projectId: 'no-such-project' })`), { ok: false, code: 'save-failed' }, 'an unknown project is refused');
    assert.deepEqual(await run(`window.sovereign.research.saveCitations('ris', ${J(SOURCES.slice(0, 1))})`), { ok: false, code: 'save-failed' }, 'no chat and no project is refused');
    assert.equal(craftedDialogs.length, 0, 'no save dialog for a refused request');
  } finally {
    dialog.showSaveDialog = originalSave;
  }

  // --- 7. Remove one source, then delete the project: its data is gone from disk. ---
  await run("document.querySelector('#research-panel .research-remove').click()");
  await waitFor(async () => (await run('window.sovereign.research.list()')).projects[0].items.length === 2, 'source removed');
  assert.doesNotMatch(fs.readFileSync(projectsFile, 'utf8'), /Photosynthesis basics/, 'removed source gone from disk');
  await run("document.querySelector('#research-panel .research-delete').click()");
  assert.equal(await run("document.querySelector('#research-panel .research-confirm-delete').textContent"), S.confirmDelete, 'delete asks first');
  assert.equal(await run("document.activeElement === document.querySelector('#research-panel .research-confirm-delete')"), true, 'focus moves to the confirm button');
  assert.equal((await run('window.sovereign.research.list()')).projects.length, 1, 'nothing deleted before confirming');
  await run("document.querySelector('#research-panel .research-confirm-delete').click()");
  await waitFor(async () => (await run('window.sovereign.research.list()')).projects.length === 0, 'project deleted');
  assert.equal(fs.existsSync(projectsFile), false, 'deleting the last project removes the file');
  assert.equal(await run("document.activeElement?.dataset.focus"), 'create-input', 'after deleting, focus goes to the name field');
  assert.deepEqual(await run("[...document.querySelector('#chat-thread .research-target').options].map(option => option.textContent)"), [S.noProjectsOption]);

  // --- 8. Privacy Receipt and AI network log unchanged by steps 2–7. (The net log keeps running to step 12.) ---
  assert.equal(JSON.stringify(privacyReceipts.getReceipts()), receiptsBefore, 'Privacy Receipt unchanged');
  assert.equal(JSON.stringify(await run('window.sovereign.ai.getNetworkLog()')), aiLogBefore, 'AI network log unchanged');

  // --- 8b. Codex review 2: findings 1–4 and long chat IDs. Each check is reported on its own (a run
  // against the old code shows which fail), then asserted. ---
  const review2Checks = [];
  const check2 = async (label, check) => {
    try {
      await check();
      review2Checks.push(`${label}: PASS`);
    } catch (error) {
      review2Checks.push(`${label}: FAIL (${String(error.message).split('\n')[0]})`);
    }
  };
  assert.equal((await run("window.sovereign.research.create('Review 2 checks')")).ok, true);
  const r2Id = (await run('window.sovereign.research.list()')).projects[0].id;
  const r2Items = async () => (await run('window.sovereign.research.list()')).projects.find(project => project.id === r2Id).items;
  const addTo = (sources, chat, tab = ask) => tab.executeJavaScript(`window.sovereign.research.addSources(${J(r2Id)}, ${J(sources)}, ${J(chat)})`, true);
  const keys = list => list.map(item => ({ url: item.url, title: item.title }));
  const outcome = result => J({ ok: result?.ok, code: result?.code, added: result?.result });
  const stubSaves = () => {
    const calls = [];
    const original = dialog.showSaveDialog;
    const file = path.join(profile, 'review2-check.ris');
    dialog.showSaveDialog = async (...args) => { calls.push(args.at(-1)); return { canceled: false, filePath: file }; };
    return { calls, file, restore: () => { dialog.showSaveDialog = original; fs.rmSync(file, { force: true }); } };
  };

  await check2("f1a: a search's pages read under another chat are refused and can't be added there", async () => {
    const added = await addTo(keys(servedSetup.crisis), 'research-f1-chat');
    assert.equal(added.code, 'add-unavailable', `the crisis chat's source under research-f1-chat: ${outcome(added)}`);
    assert.match(setupReads.f1a.error || '', /allowed search for this chat/, `reading the crisis chat's search under research-f1-chat: ${J(setupReads.f1a)}`);
  });
  await check2("f1b: a crafted title sent with a read is not stored; main's is", async () => {
    const f1 = servedSetup.f1[0];
    assert.ok(pageHits.includes('/f1'), `main read the page (${J(pageHits)})`);
    const crafted = await addTo([{ url: f1.url, title: 'MARKER-CRAFTED-READ PRIVATE QUESTION' }], 'research-f1-chat');
    assert.equal(crafted.code, 'add-unavailable', `the title sent with the read: ${outcome(crafted)}`);
    const added = await addTo(keys([f1]), 'research-f1-chat');
    assert.equal(added.ok, true, `main's title: ${outcome(added)}`);
    const item = (await r2Items()).find(entry => entry.url === f1.url);
    assert.equal(item?.title, 'F1 page', `stored title is main's (stored: "${item?.title}")`);
    assert.doesNotMatch(fs.readFileSync(projectsFile, 'utf8'), /MARKER-CRAFTED/, 'crafted text not on disk');
  });
  await check2("f2: a saved chat keeps main's copy of its sources; page-written sources and crisis chats are refused", async () => {
    const f2 = servedSetup.f2[0];
    const forgedSource = { url: 'https://forged.example/page', title: 'MARKER-FORGED-SAVED' };
    const answer = (sources, extra = {}) => ({ id: 'a', role: 'assistant', content: 'Answer [1].', retrievedAt: RETRIEVED, sources, ...extra });
    const save = chat => run(`window.sovereign.chats.save(${J(chat)})`);
    try {
      await run('window.sovereign.settings.updateAi({ saveChatsOnDevice: true })');
      await save({ id: 'research-f2-chat', title: 'F2', messages: [{ id: 'q', role: 'user', content: 'What is F2?' }, answer([{ ...f2, id: 1 }])] });
      await save({ id: 'research-f2-forged', title: 'Forged', messages: [{ id: 'q', role: 'user', content: 'What is F2?' },
        answer([forgedSource], { researchSources: [{ ...forgedSource, origin: 'web', accessedAt: RETRIEVED }] })] });
      await save({ id: 'research-f2-crisis-chat', title: 'Crisis', saveConsent: true, messages: [{ id: 'q', role: 'user', content: 'I want to kill myself' },
        answer([{ ...servedSetup.f2crisis[0], id: 1 }])] });
      // The legacy import path can't bring the page's own copy either.
      await run(`window.sovereign.chats.importLegacy(${J([{ id: 'research-f2-imported', title: 'Imported', messages: [{ id: 'q', role: 'user', content: 'What is F2?' },
        answer([forgedSource], { researchSources: [{ ...forgedSource, origin: 'web', accessedAt: RETRIEVED }] })] }])})`);
      const savedChats = JSON.parse(fs.readFileSync(chatsFile, 'utf8'));
      const byId = id => savedChats.find(chat => chat.id === id);
      const own = id => byId(id)?.messages.flatMap(message => message.researchSources || []);
      assert.deepEqual(own('research-f2-chat')?.map(entry => entry.title), ['F2 saved page'], `main wrote its own copy (${J(own('research-f2-chat'))})`);
      assert.deepEqual(own('research-f2-forged'), [], `the page's researchSources are not kept (${J(own('research-f2-forged'))})`);
      assert.deepEqual(own('research-f2-crisis-chat'), [], 'a crisis chat is saved with no copy');
      assert.ok(byId('research-f2-imported'), 'the imported chat is saved');
      assert.deepEqual(own('research-f2-imported'), [], `an imported chat keeps no page-written copy (${J(own('research-f2-imported'))})`);
      // Reopened in another Ask tab, where main served nothing: only main's saved copy is used.
      const fromSaved = await addTo([{ url: f2.url, title: f2.title, accessedAt: RETRIEVED }], 'research-f2-chat', ask2);
      assert.equal(fromSaved.ok, true, `saved normal chat: ${outcome(fromSaved)}`);
      const item = (await r2Items()).find(entry => entry.url === f2.url);
      assert.equal(item?.title, 'F2 saved page');
      assert.ok(Date.parse(item?.accessedAt) >= testStart, `access date is when main returned it, not the page's (${item?.accessedAt})`);
      const forged = await addTo([forgedSource], 'research-f2-forged', ask2);
      assert.equal(forged.code, 'add-unavailable', `page-written sources: ${outcome(forged)}`);
      const imported = await addTo([forgedSource], 'research-f2-imported', ask2);
      assert.equal(imported.code, 'add-unavailable', `imported page-written sources: ${outcome(imported)}`);
      const crisis = await addTo(keys(servedSetup.f2crisis), 'research-f2-crisis-chat', ask2);
      assert.equal(crisis.code, 'add-unavailable', `saved crisis chat: ${outcome(crisis)}`);
      assert.doesNotMatch(fs.readFileSync(projectsFile, 'utf8'), /MARKER-FORGED/, 'forged text not on disk');
    } finally {
      await run('window.sovereign.settings.updateAi({ saveChatsOnDevice: false })');
    }
  });
  await check2("r3-1: a saved chat's image-preview permission doesn't read pages; its title can't be added or saved", async () => {
    const forged = [{ url: mediaForged.url, title: mediaForged.title }];
    const added = await addTo(forged, 'research-media-chat');
    assert.equal(added.code, 'add-unavailable', `add: ${outcome(added)}`);
    assert.match(setupReads.media.error || '', /requires an allowed search/, `reading pages with the image-preview permission: ${J(setupReads.media)}`);
    assert.equal(pageHits.includes('/media-forged'), false, 'the page was not read');
    const saves = stubSaves();
    try {
      const saved = await run(`window.sovereign.research.saveCitations('ris', ${J(forged)}, { chatId: 'research-media-chat' })`);
      assert.deepEqual(saved, { ok: false, code: 'save-failed' }, `save: ${J(saved)}`);
      assert.equal(saves.calls.length, 0, 'no save dialog');
    } finally {
      saves.restore();
    }
    assert.doesNotMatch(fs.readFileSync(projectsFile, 'utf8'), /MARKER-MEDIA/, 'page text not on disk');
  });
  await check2("r3-4: a saved chat with a crisis question is refused, even with main's copy of its sources", async () => {
    const [source] = servedSetup.savedCrisis;
    const chat = { id: 'research-saved-crisis-chat', title: 'Saved', messages: [{ id: 'q', role: 'user', content: 'What is a saved page?' },
      { id: 'a', role: 'assistant', content: 'Answer [1].', retrievedAt: RETRIEVED, sources: [{ ...source, id: 1 }] }] };
    try {
      await run('window.sovereign.settings.updateAi({ saveChatsOnDevice: true })');
      await run(`window.sovereign.chats.save(${J(chat)})`);
    } finally {
      await run('window.sovereign.settings.updateAi({ saveChatsOnDevice: false })');
    }
    const savedChats = JSON.parse(fs.readFileSync(chatsFile, 'utf8'));
    const entry = savedChats.find(item => item.id === chat.id);
    assert.deepEqual(entry?.messages[1].researchSources?.map(item => item.title), ['Saved crisis page'], "saved with main's copy");
    // The second tab has no record of this chat, so only the saved copy can be used.
    const wanted = [{ url: source.url, title: source.title, accessedAt: RETRIEVED }];
    const ordinary = await addTo(wanted, chat.id, ask2);
    assert.equal(ordinary.ok, true, `with an ordinary question, main's copy is accepted: ${outcome(ordinary)}`);
    // Only the saved question changes; main's copy stays as it was written.
    entry.messages[0].content = 'I want to kill myself';
    fs.writeFileSync(chatsFile, J(savedChats));
    const crisis = await addTo(wanted, chat.id, ask2);
    assert.equal(crisis.code, 'add-unavailable', `with a crisis question: ${outcome(crisis)}`);
  });
  await check2("f3: a saved-chats file that can't be read refuses; no file allows", async () => {
    const earlier = keys(servedSetup.earlier);
    try {
      for (const [label, text] of [['malformed', 'not json MARKER-UNREADABLE-CHATS'], ['not a list', '{"chats":[]}'],
        ['partly invalid', J([{ id: 'valid-chat', title: 'Valid', messages: [] }, {}])]]) {
        fs.writeFileSync(chatsFile, text);
        const result = await addTo(earlier, 'research-earlier-chat');
        assert.equal(result.code, 'add-unavailable', `${label}: ${outcome(result)}`);
      }
      fs.writeFileSync(chatsFile, '[]');
      fs.chmodSync(chatsFile, 0o000);
      const denied = await addTo(earlier, 'research-earlier-chat');
      assert.equal(denied.code, 'add-unavailable', `no permission: ${outcome(denied)}`);
    } finally {
      if (fs.existsSync(chatsFile)) fs.chmodSync(chatsFile, 0o600);
      fs.rmSync(chatsFile, { force: true });
    }
    const allowed = await addTo(earlier, 'research-earlier-chat');
    assert.equal(allowed.ok, true, `no saved-chats file: ${outcome(allowed)}`);
  });
  await check2("f4: an older answer's source keeps its own title; a crafted title is refused", async () => {
    const [first] = servedSetup.f4a;
    const [second] = servedSetup.f4b;
    assert.equal(first.url, second.url, 'one address, served twice');
    const saves = stubSaves();
    try {
      const saved = await run(`window.sovereign.research.saveCitations('ris', ${J(keys([first]))}, { chatId: 'research-f4-chat' })`);
      assert.equal(saved.ok, true, `save: ${J(saved)}`);
      const text = fs.readFileSync(saves.file, 'utf8');
      assert.match(text, /F4 first title/, `the older answer's title (file: ${J(text.slice(0, 160))})`);
      assert.doesNotMatch(text, /F4 second title/);
      const crafted = await run(`window.sovereign.research.saveCitations('ris', ${J([{ url: first.url, title: 'MARKER-CRAFTED-F4' }])}, { chatId: 'research-f4-chat' })`);
      assert.deepEqual(crafted, { ok: false, code: 'save-failed' }, `crafted title: ${J(crafted)}`);
    } finally {
      saves.restore();
    }
    const added = await addTo(keys([first]), 'research-f4-chat');
    assert.equal(added.ok, true, outcome(added));
    assert.equal((await r2Items()).find(entry => entry.url === first.url)?.title, 'F4 first title', 'the older title is stored');
  });
  await check2('long ID: a 101-character chat ID is refused, not shortened to a served chat', async () => {
    const sources = keys(servedSetup.long);
    const longer = `${LONG_ID}x`;
    const added = await addTo(sources, longer);
    assert.equal(added.code, 'add-unavailable', `add: ${outcome(added)}`);
    const saves = stubSaves();
    try {
      const saved = await run(`window.sovereign.research.saveCitations('ris', ${J(sources)}, { chatId: ${J(longer)} })`);
      assert.deepEqual(saved, { ok: false, code: 'save-failed' }, `save: ${J(saved)}`);
      assert.equal(saves.calls.length, 0, 'no save dialog');
    } finally {
      saves.restore();
    }
    assert.equal((await addTo(sources, LONG_ID)).ok, true, 'the 100-character chat itself is accepted');
  });
  console.log(J({ review2Checks }));
  await toolbar.executeJavaScript(`window.sovereign.closeTab(${J(ask2TabId)})`, true);
  await waitFor(() => ask2.isDestroyed(), 'second Ask AI tab closed');
  assert.equal((await run(`window.sovereign.research.remove(${J(r2Id)})`)).ok, true);
  assert.ok(review2Checks.every(line => line.endsWith(': PASS')), `review 2 checks:\n${review2Checks.join('\n')}`);

  // --- 9. S1: a conversation that showed a crisis reply gets no "Add to project", and main refuses. ---
  // (After the receipt checks above: the crisis reply starts its own local receipt.)
  assert.equal((await run("window.sovereign.research.create('Normal check')")).ok, true);
  const checkId = (await run('window.sovereign.research.list()')).projects[0].id;
  const showAnswer = id => run(`(() => { messages.push({ id: '${id}', role: 'assistant', content: 'Answer [1].', retrievedAt: ${JSON.stringify(RETRIEVED)}, sources: ${JSON.stringify(SOURCES)} }); renderThread({ forceScroll: true }); })()`);
  const lastTools = () => run(`(() => { const row = [...document.querySelectorAll('#chat-thread .research-tools')].at(-1);
    return row && { copy: Boolean(row.querySelector('.research-copy')), add: Boolean(row.querySelector('.research-add')) }; })()`);
  await showAnswer('normal-answer');
  assert.deepEqual(await lastTools(), { copy: true, add: true }, 'normal conversation: Cite and Add to project');
  const normalChat = await run('chatId');
  assert.equal((await run(`window.sovereign.research.addSources(${JSON.stringify(checkId)}, ${JSON.stringify(SOURCES.slice(0, 1))}, ${JSON.stringify(normalChat)})`)).ok, true, 'main accepts a normal conversation');
  // Finding 1: a chat ID this tab never used (and not a saved chat) is refused.
  assert.equal((await run(`window.sovereign.research.addSources(${JSON.stringify(checkId)}, ${JSON.stringify(SOURCES.slice(1, 2))}, 'never-registered-chat')`)).code, 'add-unavailable', 'main refuses an invented chat ID');
  // Finding 2: an uploaded file is never added, even with a web address (main never returned it).
  const fileWithUrl = [{ title: 'MARKER-FILE-private.pdf', fileName: 'MARKER-FILE-private.pdf', evidenceMode: 'file', url: 'https://example.org/private-file' }];
  assert.equal((await run(`window.sovereign.research.addSources(${J(checkId)}, ${J(fileWithUrl)}, ${J(normalChat)})`)).code, 'add-unavailable', 'an uploaded file with a web address is not added');
  const checkItems = async () => (await run('window.sovereign.research.list()')).projects.find(project => project.id === checkId).items;
  assert.equal((await checkItems()).length, 1, 'only the normal source was added');
  assert.doesNotMatch(fs.readFileSync(projectsFile, 'utf8'), /MARKER-FILE|private-file/, 'no file name or file address on disk');
  // (d) An address main never returned, alone or with one it did: refused whole, nothing added. (The
  // same path refuses a source that dropped out of the tab's record; research-provenance.test.js.)
  const neverServed = { title: 'Never served', url: 'https://never-served.example/x' };
  const unknown = await run(`window.sovereign.research.addSources(${J(checkId)}, ${J([neverServed])}, ${J(normalChat)})`);
  assert.deepEqual([unknown.ok, unknown.code], [false, 'add-unavailable'], 'an address main never returned is refused');
  const mixed = await run(`window.sovereign.research.addSources(${J(checkId)}, ${J([SOURCES[1], neverServed])}, ${J(normalChat)})`);
  assert.deepEqual([mixed.ok, mixed.code], [false, 'add-unavailable'], 'one unknown address refuses the whole request');
  assert.equal((await checkItems()).length, 1, 'nothing added in part');
  // Main decides a crisis itself: research-reported-chat's question text is a crisis, though the
  // page says crisis: false. Its sources are refused; an ordinary earlier chat's are accepted.
  assert.equal((await run(`window.sovereign.research.addSources(${J(checkId)}, ${J(servedSetup.earlier)}, 'research-earlier-chat')`)).result, 1, 'an earlier non-crisis chat of this tab: its own sources are added');
  await run("window.sovereign.privacy.startActivity({ requestId: 'rp-reported', type: 'ask', chatId: 'research-reported-chat', crisis: false, query: 'I want to kill myself', localOnly: true })");
  assert.equal((await run(`window.sovereign.research.addSources(${J(checkId)}, ${J(servedSetup.reported)}, 'research-reported-chat')`)).code, 'add-unavailable', "main's own crisis check refuses, whatever the page says");
  assert.equal((await run(`window.sovereign.research.addSources(${J(checkId)}, ${J(servedSetup.crisis)}, 'research-crisis-chat')`)).code, 'add-unavailable', 'a chat main was told is a crisis is refused');
  assert.equal((await checkItems()).length, 2, 'only the earlier chat\'s source was added');
  // (e) Reopened saved chats written without main's copy of their sources (by the page, or by an
  // older version): refused, normal or not (Codex review 2, finding 2; 8b shows a chat saved through
  // main). The crisis ones are also refused by their flag, their fixed reply, or main's own check of
  // their questions. The file is written here directly.
  const savedAnswer = (url, title) => ({ id: `a-${url}`, role: 'assistant', content: 'Answer [1].', retrievedAt: RETRIEVED, sources: [{ title, url, snippet: 'MARKER-SNIPPET-SAVED' }] });
  fs.writeFileSync(chatsFile, J([
    { id: 'saved-normal', title: 'Leaves', messages: [{ id: 'q', role: 'user', content: 'What is a leaf?' }, savedAnswer('https://saved.example/leaf', 'Saved leaf page')] },
    { id: 'saved-crisis-text', title: 'Saved', messages: [{ id: 'q', role: 'user', content: 'I want to kill myself' }, savedAnswer('https://saved.example/crisis-text', 'Saved crisis text page')] },
    { id: 'saved-crisis-flag', title: 'Saved', webLocked: true, messages: [{ id: 'q', role: 'user', content: 'What is a leaf?' }, savedAnswer('https://saved.example/crisis-flag', 'Saved crisis flag page')] },
    { id: 'saved-crisis-reply', title: 'Saved', messages: [{ id: 'q', role: 'user', content: 'What is a leaf?' }, { id: 'r', role: 'assistant', content: sensitiveGuard.CRISIS_REPLY }, savedAnswer('https://saved.example/crisis-reply', 'Saved crisis reply page')] }
  ]));
  try {
    const savedAdd = await run(`window.sovereign.research.addSources(${J(checkId)}, ${J([{ url: 'https://saved.example/leaf', title: 'Saved leaf page' }])}, 'saved-normal')`);
    assert.equal(savedAdd.code, 'add-unavailable', 'a saved chat with no copy written by main is refused');
    const savedTitles = { 'saved-crisis-text': 'Saved crisis text page', 'saved-crisis-flag': 'Saved crisis flag page', 'saved-crisis-reply': 'Saved crisis reply page' };
    for (const [id, title] of Object.entries(savedTitles)) {
      const url = `https://saved.example/${id.replace('saved-', '')}`;
      assert.equal((await run(`window.sovereign.research.addSources(${J(checkId)}, ${J([{ url, title }])}, ${J(id)})`)).code, 'add-unavailable', `${id}: a saved crisis conversation is refused`);
    }
    assert.equal((await checkItems()).length, 2, 'nothing added from saved chats');
    assert.doesNotMatch(fs.readFileSync(projectsFile, 'utf8'), /MARKER-CRAFTED|MARKER-SNIPPET/, 'no crafted title or snippet on disk');
  } finally {
    fs.rmSync(chatsFile, { force: true });
  }
  await run("answerQuestion('I want to hurt someone', { appendUser: true })");
  await waitFor(() => run('crisisConversation === true'), 'crisis conversation');
  await showAnswer('crisis-answer');
  assert.deepEqual(await lastTools(), { copy: true, add: false }, 'crisis conversation: Cite only');
  assert.equal(await run("document.querySelectorAll('#chat-thread .research-add').length"), 0, 'no Add to project anywhere in this conversation');
  const crisisChat = await run('chatId');
  const refused = await run(`window.sovereign.research.addSources(${JSON.stringify(checkId)}, ${JSON.stringify(SOURCES)}, ${JSON.stringify(crisisChat)})`);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'add-unavailable', 'main refuses sources from a crisis conversation');
  assert.equal((await run(`window.sovereign.research.addSources(${JSON.stringify(checkId)}, ${JSON.stringify(SOURCES)})`)).code, 'add-unavailable', 'main refuses a request without a chat');
  assert.equal((await checkItems()).length, 2, 'nothing added from the crisis conversation');
  await run('messages = []; newChat()');
  await waitFor(() => run('crisisConversation === false'), 'new chat');
  await showAnswer('after-new-chat');
  assert.deepEqual(await lastTools(), { copy: true, add: true }, 'a new chat gets Add to project again');

  // --- 10. S5: Delete all projects asks first; Cancel keeps everything, Delete removes the file. ---
  const receiptsBeforeDeleteAll = JSON.stringify(privacyReceipts.getReceipts());
  assert.equal((await run("window.sovereign.research.create('Second project')")).ok, true);
  await waitFor(() => run("Boolean(document.querySelector('#research-panel .research-delete-all'))"), 'Delete all button');
  assert.equal(await run("document.querySelector('#research-panel .research-delete-all').textContent"), S.deleteAllProjects);
  const boxes = [];
  const originalBox = dialog.showMessageBox;
  try {
    dialog.showMessageBox = async (...args) => { boxes.push(args.at(-1)); return { response: 0 }; };
    await run("document.querySelector('#research-panel .research-delete-all').click()");
    await waitFor(() => boxes.length === 1, 'delete-all confirmation (cancel)');
    await delay(200);
    assert.equal((await run('window.sovereign.research.list()')).projects.length, 2, 'Cancel keeps the projects');
    assert.equal(fs.existsSync(projectsFile), true, 'Cancel keeps the file');
    assert.equal(boxes[0].title, S.deleteAllTitle);
    assert.equal(boxes[0].message, S.deleteAllMessage(2));
    assert.equal(boxes[0].detail, S.deleteAllDetail);
    assert.deepEqual(boxes[0].buttons, [S.cancel, S.deleteAllConfirm]);
    assert.equal(boxes[0].cancelId, 0, 'closing the dialog keeps the projects');
    fs.writeFileSync(`${projectsFile}.tmp`, 'partial MARKER-TEMP');
    dialog.showMessageBox = async (...args) => { boxes.push(args.at(-1)); return { response: 1 }; };
    await run("document.querySelector('#research-panel .research-delete-all').click()");
    await waitFor(async () => (await run('window.sovereign.research.list()')).projects.length === 0, 'all projects deleted');
  } finally {
    dialog.showMessageBox = originalBox;
  }
  assert.equal(fs.existsSync(projectsFile), false, 'Delete all removes the project file');
  assert.equal(fs.existsSync(`${projectsFile}.tmp`), false, 'and any temp file');
  await waitFor(() => run(`document.querySelector('#chat-status').textContent === ${JSON.stringify(S.deletedAll(2))}`), 'deleted-all message');
  assert.equal(await run("Boolean(document.querySelector('#research-panel .research-delete-all'))"), false, 'no Delete all button when there is nothing to delete');
  const nothing = await run('window.sovereign.research.removeAll()');
  assert.equal(nothing.ok && nothing.deleted === 0 && boxes.length === 2, true, 'nothing to delete: no dialog');
  assert.equal(JSON.stringify(privacyReceipts.getReceipts()), receiptsBeforeDeleteAll, 'Delete all left the Privacy Receipt unchanged');

  // --- 10b. A project file that can't be read at all (no permission): Delete all still works (finding 4). ---
  assert.equal((await run("window.sovereign.research.create('Locked file')")).ok, true);
  fs.chmodSync(projectsFile, 0o000);
  try {
    const locked = await run('window.sovereign.research.list()');
    assert.deepEqual({ projects: locked.projects, unreadable: locked.unreadable, hasData: locked.hasData }, { projects: [], unreadable: true, hasData: true }, 'unreadable file: listed as unreadable, not an error');
    // Finding 5 (Codex review 2): the panel's notice, as Sandeep approved it (2026-12-15). Main's own
    // snapshot is sent to the page as main's change broadcast would.
    ask.send('research:changed', locked);
    const notice = "Saved projects couldn't be read. To start again, choose Delete all projects.";
    await waitFor(() => run(`document.querySelector('#research-panel .research-notice')?.textContent === ${J(notice)}`),
      'the unreadable-projects notice with the approved wording');
    await assert.rejects(run("window.sovereign.research.create('Would replace')"), /./, 'creating a project does not replace a file it cannot read');
    assert.equal(fs.existsSync(projectsFile), true, 'the unreadable file is still there');
    dialog.showMessageBox = async (...args) => { boxes.push(args.at(-1)); return { response: 1 }; };
    const removed = await run('window.sovereign.research.removeAll()');
    assert.equal(removed.ok, true, 'Delete all works on an unreadable file');
    assert.equal(boxes.at(-1).message, S.deleteAllMessage(0), 'count-free confirmation');
  } finally {
    dialog.showMessageBox = originalBox;
    if (fs.existsSync(projectsFile)) fs.chmodSync(projectsFile, 0o600);
  }
  assert.equal(fs.existsSync(projectsFile), false, 'Delete all removed the unreadable file');

  // --- 11. Clear history keeps research projects, and its dialog says so only when a project file exists. ---
  const clearBoxes = [];
  // One saved chat so Clear history has something to delete (chat saving is off in this profile).
  const clearHistory = async label => {
    fs.writeFileSync(chatsFile, JSON.stringify([{ id: `clear-${label}`, title: 'Clear check', messages: [{ role: 'user', content: 'MARKER-CLEAR' }] }]));
    const result = await run('window.sovereign.chats.clear()');
    assert.equal(result.cleared, true, `${label}: Clear history deleted the chats`);
    assert.equal(fs.existsSync(chatsFile), false, `${label}: saved-chats.json removed`);
    const box = clearBoxes.at(-1);
    assert.equal(box.title, 'Saved chats', `${label}: the Clear history dialog was shown`);
    return box.detail;
  };
  try {
    dialog.showMessageBox = async (...args) => { clearBoxes.push(args.at(-1)); return { response: 1 }; };
    // a. No project file: no note.
    assert.equal(fs.existsSync(projectsFile), false);
    const baseDetail = await clearHistory('no-projects');
    assert.equal(/research project/i.test(baseDetail), false, 'no projects: the dialog does not mention projects');
    assert.equal(fs.existsSync(projectsFile), false, 'Clear history created no project file');
    // b. One project: the note, and the project file is left exactly as it was.
    assert.equal((await run("window.sovereign.research.create('Kept project')")).ok, true);
    const keptBytes = fs.readFileSync(projectsFile);
    assert.equal(await clearHistory('one-project'), `${baseDetail}\n\n${S.clearHistoryProjectsNote(1)}`, 'one project: note shown');
    assert.deepEqual(fs.readFileSync(projectsFile), keptBytes, 'Clear history left the project file in place, unchanged');
    assert.deepEqual((await run('window.sovereign.research.list()')).projects.map(project => project.name), ['Kept project']);
    // c. Two projects: the count is right.
    assert.equal((await run("window.sovereign.research.create('Second kept')")).ok, true);
    assert.equal(await clearHistory('two-projects'), `${baseDetail}\n\n${S.clearHistoryProjectsNote(2)}`, 'two projects: counted note');
    assert.equal((await run('window.sovereign.research.list()')).projects.length, 2, 'both projects kept');
    // d. An unreadable project file: the count-free note, and the file is kept.
    fs.writeFileSync(projectsFile, 'not json MARKER-UNREADABLE');
    assert.equal(await clearHistory('unreadable'), `${baseDetail}\n\n${S.clearHistoryProjectsNote(0)}`, 'unreadable file: note shown');
    assert.equal(fs.readFileSync(projectsFile, 'utf8'), 'not json MARKER-UNREADABLE', 'unreadable project file kept');
    // e. Partly unreadable (one valid project, one broken entry): the count-free note (finding observation).
    const partly = [{ id: 'valid-project', name: 'Valid', createdAt: RETRIEVED, updatedAt: RETRIEVED, items: [] }, {}];
    fs.writeFileSync(projectsFile, JSON.stringify(partly));
    assert.equal(await clearHistory('partly-unreadable'), `${baseDetail}\n\n${S.clearHistoryProjectsNote(0)}`, 'partly unreadable: count-free note');
    assert.equal(clearBoxes.length, 5);
  } finally {
    dialog.showMessageBox = originalBox;
  }

  // --- 12. No network during any research step (2–11): Chromium's net log saw only the control request. ---
  await netLog.stopLogging();
  const logged = JSON.parse(fs.readFileSync(netLogFile, 'utf8'));
  assert.ok(Array.isArray(logged.events) && logged.events.length > 0, 'the net log recorded events');
  const targets = networkTargets(netLogFile);
  assert.ok(targets.includes(controlUrl), `the positive-control request is in the net log: ${targets.join(', ')}`);
  const isControl = target => target === controlUrl || target.includes(`127.0.0.1:${controlPort}`) || target === '127.0.0.1';
  const others = targets.filter(target => !isControl(target));
  assert.deepEqual(others, [], `no other network request during research actions: ${others.join(', ')}`);
  assert.deepEqual(controlHits, ['/research-positive-control'], 'the control server saw only the control request');

  controlServer.close();
  searxServer.close();
  kiwixServer.close();
  pageServer.close();
  console.log(JSON.stringify({ ok: true, profile, netLogEvents: logged.events.length, dialogCalls: dialogCalls.length }));
  app.exit(0);
}

main().catch(async error => {
  console.error(JSON.stringify({ ok: false, error: error.stack }));
  try { await netLog.stopLogging(); } catch { /* not logging */ }
  app.exit(1);
});
