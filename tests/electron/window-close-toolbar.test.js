process.env.SOVEREIGN_TEST_NETWORK_MODE ||= 'online';
// Local internal pages only; no model downloads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { app, BaseWindow, webContents } = require('electron');

const profile = makeTempDir('sovereign-window-close-toolbar-profile-');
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
  require('../../src/main.js');
  await app.whenReady();
  const chrome = await waitFor(() => toolbars().find(contents => !contents.isLoading()), 'toolbar');
  await waitFor(() => liveContents().some(contents =>
    contents.getURL().startsWith('sovereign://newtab') && !contents.isLoading()), 'home page');
  assert.equal(visibleWindows().length, 1);
  assert.equal(toolbars().length, 1);
  const originalWindowId = visibleWindows()[0].id;
  await chrome.executeJavaScript('window.sovereign.newTab()', true);
  const state = await waitFor(async () => {
    const snapshot = await chrome.executeJavaScript('window.sovereign.getState()', true);
    return snapshot.tabs.length === 2 && snapshot.tabs.every(tab => !tab.loading) && snapshot;
  }, 'second tab to load');
  await chrome.executeJavaScript(
    `window.sovereign.detachTab(${state.activeTabId}, { screenX: 520, screenY: 160 })`, true);
  await waitFor(() => visibleWindows().length === 2 && toolbars().length === 2 &&
    toolbars().every(contents => !contents.isLoading()), 'two windows and loaded toolbars');
  const detached = visibleWindows().find(win => win.id !== originalWindowId);
  assert.ok(detached, 'Detached window must have a new id');
  const detachedWindowId = detached.id;
  detached.close();
  await waitFor(() => toolbars().length === 1, 'one live toolbar after closing the detached window');
  assert.equal(visibleWindows().length, 1);
  assert.equal(visibleWindows()[0].id, originalWindowId);
  const remaining = await chrome.executeJavaScript('window.sovereign.getState()', true);
  assert.equal(remaining.tabs.length, 1);
  console.log(JSON.stringify({ originalWindowId, detachedWindowId, liveToolbars: toolbars().length,
    remainingWindowResponded: true }));
  quit();
}

main().catch(error => {
  console.error(error);
  app.exit(1);
});
