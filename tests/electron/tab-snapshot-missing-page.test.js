process.env.SOVEREIGN_TEST_NETWORK_MODE ||= 'online';
// Local internal pages only; no model downloads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { app, BaseWindow, webContents } = require('electron');

const profile = makeTempDir('sovereign-tab-snapshot-missing-page-profile-');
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

async function waitFor(predicate, description, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await predicate();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

function liveContents() {
  return webContents.getAllWebContents().filter(contents => !contents.isDestroyed());
}

function toolbars() {
  return liveContents().filter(contents => contents.getURL().endsWith('/index.html'));
}

function visibleWindows() {
  return BaseWindow.getAllWindows().filter(win => !win.isDestroyed() && win.isVisible());
}

function quit() {
  setTimeout(() => { console.error('FAIL: app did not quit within 10 s.'); app.exit(1); }, 10000);
  app.quit();
}

async function main() {
  const { getTeardownTestState } = require('../../src/main.js');
  await app.whenReady();
  const chrome = await waitFor(() => toolbars().find(contents => !contents.isLoading()), 'toolbar');
  const home = await waitFor(() => liveContents().find(contents =>
    contents.getURL().startsWith('sovereign://newtab') && !contents.isLoading()), 'home page');
  const initial = await chrome.executeJavaScript('window.sovereign.getState()', true);
  const homeTabId = initial.tabs.find(tab => tab.kind === 'home').id;
  assert.ok(getTeardownTestState().tabs.some(tab => tab.tabId === homeTabId && tab.hasContents));
  home.destroy();
  await waitFor(() => getTeardownTestState().tabs.some(tab =>
    tab.tabId === homeTabId && !tab.hasContents), 'home tab to lose its page');
  await chrome.executeJavaScript('window.sovereign.openDownloads()', true);
  await waitFor(() => liveContents().some(contents =>
    contents.getURL().startsWith('sovereign://downloads/') && !contents.isLoading()), 'Downloads page to load');
  const state = await chrome.executeJavaScript('window.sovereign.getState()', true);
  const homeSnapshot = state.tabs.find(tab => tab.id === homeTabId);
  assert.ok(homeSnapshot, 'Destroyed home tab must remain registered');
  assert.equal(homeSnapshot.loading, false);
  assert.equal(homeSnapshot.canGoBack, false);
  assert.equal(homeSnapshot.canGoForward, false);
  assert.ok(state.tabs.some(tab => tab.kind === 'downloads'));
  console.log(JSON.stringify({ homeTabId, loading: homeSnapshot.loading,
    canGoBack: homeSnapshot.canGoBack, canGoForward: homeSnapshot.canGoForward }));
  quit();
}

main().catch(error => {
  console.error(error);
  app.exit(1);
});
