// Phase 2.5c: in-tab Offline notice. No network while Offline, receipt unchanged, Go Online confirmed.
process.env.SOVEREIGN_TEST_NETWORK_MODE = 'offline';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { app, webContents } = require('electron');

const profile = makeTempDir('sovereign-offline-notice-');
fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({
  ai: { autoDownloadModel: false, setupNoticeSeen: true },
  startup: { continueWhereLeftOff: false }, session: { windows: [] }
}));
process.env.SOVEREIGN_USER_DATA_DIR = profile;
app.commandLine.appendSwitch('host-resolver-rules', 'MAP notice.test 127.0.0.1, MAP site.test 127.0.0.1');

const requests = [];
const server = http.createServer((req, res) => {
  requests.push(`${req.headers.host} ${req.url}`);
  const goOnline = req.url.startsWith('/try-go-online');
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><title>${goOnline ? 'Ordinary site' : 'Loaded page'}</title><p>ok</p>${goOnline ? "<script>setTimeout(() => { location.href = 'sovereign://offline/go-online'; }, 50);</script>" : ''}`);
});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(fn, label, ms = 20000) {
  const started = Date.now();
  while (Date.now() - started < ms) { const value = await fn().catch(() => null); if (value) return value; await delay(100); }
  throw new Error(`Timed out waiting for ${label}`);
}
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  require('../../src/main');
  await app.whenReady();
  const chrome = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => chrome.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');
  const ui = code => chrome.executeJavaScript(code, true);
  assert.equal((await ui('window.sovereign.network.getState()')).offline, true, 'starts Offline');
  const receiptRows = async needle => (await ui('window.sovereign.privacy.getReceipts()'))
    .flatMap(receipt => receipt.entries || []).filter(entry => String(entry.url || '').includes(needle));
  const confirmBar = () => ui("({ hidden: document.querySelector('#network-confirm').hidden, text: document.querySelector('#network-confirm-message').textContent })");

  // (a) A blocked page shows the local notice in the tab; the tab keeps the original address.
  const blocked = `http://notice.test:${port}/blocked?q=<b>bold</b>&x="quote"`;
  await ui(`window.sovereign.newTab(${JSON.stringify(blocked)})`);
  const tabContents = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://offline/')), 'notice page');
  await waitFor(() => tabContents.executeJavaScript("document.readyState === 'complete' && Boolean(document.querySelector('#go-online'))"), 'notice loaded');
  const notice = await tabContents.executeJavaScript(`({
    message: document.querySelector('#offline-message').textContent,
    address: document.querySelector('#offline-address').textContent,
    boldElements: document.querySelectorAll('#offline-address b, #offline-message b').length,
    button: document.querySelector('#go-online')?.textContent,
    sovereignApi: typeof window.sovereign
  })`);
  assert.match(notice.message, /Offline mode is on, so this site can't load/);
  assert.match(notice.address, /notice\.test/);
  assert.equal(notice.boldElements, 0, 'the address is shown as text, never as HTML');
  assert.equal(notice.button, 'Go Online');
  assert.equal(notice.sovereignApi, 'undefined', 'the notice page has no preload API');
  const state = await ui('window.sovereign.getState()');
  const tab = state.tabs.find(item => item.id === state.activeTabId);
  assert.match(tab.url, /^http:\/\/notice\.test:\d+\/blocked/, 'the address bar keeps the blocked address');
  assert.equal(tab.title, 'Offline');
  assert.match((await ui("document.querySelector('#status').textContent")), /Offline mode is on/, 'the status message is unchanged');

  // (b) No request reached the network; (c) the receipt holds exactly the one blocked row, as before.
  await delay(500);
  assert.deepEqual(requests, [], 'no request while Offline');
  const rows = await receiptRows('notice.test');
  assert.equal(rows.length, 1, `one receipt row for the blocked address: ${JSON.stringify(rows)}`);
  assert.match(rows[0].whatWasSent, /blocked/i);

  // Cancel: the confirmation appears, nothing switches.
  await tabContents.executeJavaScript("document.querySelector('#go-online').click()");
  const asked = await waitFor(async () => { const bar = await confirmBar(); return bar.hidden ? null : bar; }, 'confirmation bar');
  assert.match(asked.text, /^Switch to Online\? This tab will load notice\.test:\d+ from the internet\.$/);
  assert.equal((await ui('window.sovereign.network.getState()')).offline, true, 'still Offline before Continue');
  await ui("document.querySelector('#network-confirm-cancel').click()");
  await delay(300);
  assert.equal((await confirmBar()).hidden, true);
  assert.equal((await ui('window.sovereign.network.getState()')).offline, true, 'Cancel keeps Offline');
  assert.deepEqual(requests, [], 'still no request after Cancel');

  // (d) Continue: Online, and the tab loads the page it was blocked from (one request).
  await tabContents.executeJavaScript("document.querySelector('#go-online').click()");
  await waitFor(async () => !(await confirmBar()).hidden, 'confirmation bar again');
  await ui("document.querySelector('#network-confirm-continue').click()");
  await waitFor(async () => (await ui('window.sovereign.network.getState()')).offline === false, 'Online');
  await waitFor(async () => /\/blocked/.test(tabContents.getURL()) && tabContents.getTitle() === 'Loaded page', 'original page loaded');
  assert.equal(requests.filter(line => line.includes('/blocked')).length, 1, 'one request after going Online');

  // (e) An ordinary website navigating to the Go Online URL does nothing (Online).
  const before = requests.length;
  await ui(`window.sovereign.newTab('http://site.test:${port}/try-go-online')`);
  const site = await waitFor(async () => live().find(w => w.getURL().includes('/try-go-online')), 'ordinary site');
  await waitFor(async () => site.getTitle() === 'Ordinary site', 'ordinary site loaded');
  await delay(800);
  assert.match(site.getURL(), /^http:\/\/site\.test:\d+\/try-go-online/, 'the site stays where it is');
  assert.equal((await confirmBar()).hidden, true, 'no confirmation from a website');
  assert.equal((await ui('window.sovereign.network.getState()')).offline, false, 'mode unchanged');
  assert.equal(requests.length, before + 1, 'only the site itself was requested');

  // (e2) Back Offline: a website can't trigger it either, and a blocked page shows the notice again.
  await ui("window.sovereign.network.setMode('offline', { confirmed: true })");
  await waitFor(async () => (await ui('window.sovereign.network.getState()')).offline === true, 'Offline again');
  await delay(500);
  assert.equal((await confirmBar()).hidden, true, 'no confirmation after going Offline');

  // (f) Tabs reloaded by the switch to Offline keep today's behaviour: blocked, no notice page.
  await delay(1000);
  assert.equal(live().some(w => w.getURL().startsWith('sovereign://offline/')), false, 'no notice in tabs reloaded by the switch to Offline');
  assert.match(site.getURL(), /site\.test/, 'the reloaded site tab is not turned into a notice');

  // (g) A navigation the user starts in that tab while Offline does show the notice.
  const requestsBefore = requests.length;
  await ui(`window.sovereign.navigate('http://notice.test:${port}/again')`);
  await waitFor(async () => site.getURL().startsWith('sovereign://offline/'), 'notice after a user navigation while Offline');
  const again = await ui('window.sovereign.getState()');
  assert.match(again.tabs.find(item => item.id === again.activeTabId).url, /notice\.test:\d+\/again/, 'address bar keeps the new blocked address');
  assert.equal(requests.length, requestsBefore, 'no request for the blocked navigation');

  // (h) Switching Online with the toolbar button leaves notice tabs as they are; their Go Online
  // then loads the page directly (no confirmation, already Online).
  await ui("window.sovereign.network.setMode('online')");
  await waitFor(async () => (await ui('window.sovereign.network.getState()')).offline === false, 'Online by toolbar');
  await delay(1000);
  assert(site.getURL().startsWith('sovereign://offline/'), 'the notice tab did not reload by itself');
  assert.equal(requests.length, requestsBefore, 'no request until the user asks');
  await site.executeJavaScript("document.querySelector('#go-online').click()");
  await waitFor(async () => /\/again$/.test(site.getURL()), 'page loads after Go Online while Online');
  assert.equal((await confirmBar()).hidden, true, 'no confirmation when already Online');
  assert.equal(requests.filter(line => line.includes('/again')).length, 1, 'one request for the page');

  // (i) Back between two notices shows the right address, and Go Online still works there.
  await ui("window.sovereign.network.setMode('offline', { confirmed: true })");
  await waitFor(async () => (await ui('window.sovereign.network.getState()')).offline === true, 'Offline for history check');
  const activeUrl = async () => { const s = await ui('window.sovereign.getState()'); return s.tabs.find(item => item.id === s.activeTabId).url; };
  await ui(`window.sovereign.navigate('http://notice.test:${port}/one')`);
  await waitFor(async () => /\/one$/.test(await activeUrl()) && site.getURL().startsWith('sovereign://offline/'), 'notice for /one');
  await ui(`window.sovereign.navigate('http://notice.test:${port}/two')`);
  await waitFor(async () => /\/two$/.test(await activeUrl()) && site.getURL().includes('two'), 'notice for /two');
  (site.navigationHistory || site).goBack();
  await waitFor(async () => /\/one$/.test(await activeUrl()), 'Back shows /one in the address bar');
  await site.executeJavaScript("document.querySelector('#go-online').click()");
  const back = await waitFor(async () => { const bar = await confirmBar(); return bar.hidden ? null : bar; }, 'confirmation from the earlier notice');
  assert.match(back.text, /notice\.test:\d+/);
  await ui("document.querySelector('#network-confirm-cancel').click()");

  console.log(JSON.stringify({ ok: true, requests: requests.length, receiptRows: rows.length }));
  server.close();
  app.exit(0);
}
main().catch(error => { console.error(error); server.close(); app.exit(1); });
