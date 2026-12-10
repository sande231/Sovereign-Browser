process.env.SOVEREIGN_TEST_NETWORK_MODE ||= 'online';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { app, webContents } = require('electron');

const profile = makeTempDir('sovereign-find-cleanup-profile-');
fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({
  ai: {
    autoDownloadModel: false,
    setupNoticeSeen: true,
    setupCanceled: false,
    saveChatsOnDevice: false
  },
  search: {},
  downloads: {},
  bookmarks: [],
  startup: { continueWhereLeftOff: false },
  session: { windows: [] }
}, null, 2));
process.env.SOVEREIGN_USER_DATA_DIR = profile;

process.on('uncaughtException', error => {
  console.error('Uncaught exception in the main process:', error);
  app.exit(1);
});

async function waitFor(predicate, timeoutMs = 12000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for condition.');
}

async function main() {
  const server = http.createServer((_request, response) => {
    response.end('<!doctype html><title>Find fixture</title><p>Local needle for Find cleanup.</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const { getTeardownTestState } = require('../../src/main.js');
  await app.whenReady();
  const chrome = await waitFor(() => webContents.getAllWebContents().find(contents =>
    !contents.isDestroyed() && contents.getURL().includes('index.html')));
  await chrome.executeJavaScript(`window.sovereign.newTab(${JSON.stringify(url)})`, true);
  const page = await waitFor(() => webContents.getAllWebContents().find(contents =>
    !contents.isDestroyed() && contents.getURL() === url && !contents.isLoading()));
  const tabId = await chrome.executeJavaScript(
    `window.sovereign.getState().then(state => state.tabs.find(tab => tab.url === ${JSON.stringify(url)}).id)`, true);
  const contentsId = page.id;
  assert.ok(getTeardownTestState().tabs.some(tab => tab.tabId === tabId && tab.hasContents));
  await chrome.executeJavaScript('window.sovereign.findInPage("needle")', true);
  await waitFor(() => getTeardownTestState().findStateIds.includes(contentsId));
  await chrome.executeJavaScript('window.sovereign.openDownloads()', true);
  await waitFor(() => webContents.getAllWebContents().some(contents =>
    !contents.isDestroyed() && contents.getURL().includes('sovereign://downloads/') && !contents.isLoading()));
  assert.ok(getTeardownTestState().findStateIds.includes(contentsId));
  page.destroy();
  await waitFor(() => getTeardownTestState().tabs.some(tab => tab.tabId === tabId && !tab.hasContents));
  assert.ok(!getTeardownTestState().findStateIds.includes(contentsId),
    'Destroyed page must not retain Find state');
  await new Promise(resolve => server.close(resolve));
  console.log(JSON.stringify({ tabId, contentsId, findStateCleared: true }));
  setTimeout(() => { console.error('FAIL: app did not quit within 10 s.'); app.exit(1); }, 10000);
  app.quit();
}

main().catch(error => {
  console.error(error);
  app.exit(1);
});
