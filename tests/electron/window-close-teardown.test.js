process.env.SOVEREIGN_TEST_NETWORK_MODE ||= 'online'; // Offline mode is tested in offline-mode.test.js.
// Closing a window whose tab has already lost its webContents must not throw in the main process
// (an uncaught exception there shows a modal error dialog that keeps the app alive), and the app
// must still quit cleanly. Local only: internal pages, no network.
const fs = require('node:fs');
const path = require('node:path');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { app, BaseWindow, webContents } = require('electron');

const profile = makeTempDir('sovereign-window-close-profile-');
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

// Recorded instead of Electron's default handling (which would show a modal dialog and hang).
const uncaught = [];
process.on('uncaughtException', error => {
  uncaught.push(error);
  console.error('Uncaught exception in the main process:', error);
  app.exit(1);
});

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 12000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) {
      return value;
    }
    await delay(100);
  }
  throw new Error('Timed out waiting for condition.');
}

function liveContents() {
  return webContents.getAllWebContents().filter(contents => !contents.isDestroyed());
}

function contentsByUrl(part) {
  return liveContents().find(contents => contents.getURL().includes(part));
}

async function main() {
  const { getTeardownTestState } = require('../../src/main.js');
  await app.whenReady();

  const chrome = await waitFor(() => contentsByUrl('index.html'));
  const home = await waitFor(() => contentsByUrl('sovereign://newtab'));
  const homeTabId = await chrome.executeJavaScript(
    'window.sovereign.getState().then(state => state.tabs.find(tab => tab.kind === "home").id)', true);
  if (!getTeardownTestState().tabs.some(tab => tab.tabId === homeTabId && tab.hasContents)) {
    throw new Error('Expected the home tab to have contents before destruction.');
  }
  await chrome.executeJavaScript('window.sovereign.openDownloads()', true);
  await waitFor(() => {
    const downloads = contentsByUrl('sovereign://downloads/');
    return downloads && !downloads.isLoading();
  });

  // Destroy the (now inactive) home tab's webContents directly; the tab itself stays in the window.
  const homeId = home.id;
  await new Promise(resolve => {
    home.once('destroyed', resolve);
    home.destroy();
  });
  // Observe the native view dropping its destroyed page, rather than guessing a delay.
  await waitFor(() => getTeardownTestState().tabs.some(tab =>
    tab.tabId === homeTabId && !tab.hasContents));

  const windows = BaseWindow.getAllWindows().filter(win => !win.isDestroyed() && win.isVisible());
  if (windows.length !== 1) {
    throw new Error(`Expected one browser window, found ${windows.length}.`);
  }

  // From here the window must close and the app must quit within 10 s.
  setTimeout(() => {
    console.error('FAIL: the app did not quit within 10 s of closing the window.');
    app.exit(1);
  }, 10000);

  let closed = false;
  windows[0].once('closed', () => {
    closed = true;
  });
  windows[0].close();
  await waitFor(() => closed || uncaught.length > 0, 10000);
  if (uncaught.length > 0) {
    throw new Error(`Closing the window threw in the main process: ${uncaught[0]?.message || uncaught[0]}`);
  }

  console.log(JSON.stringify({
    profile,
    destroyedTabWebContentsId: homeId,
    windowClosed: closed,
    uncaughtExceptions: uncaught.length
  }, null, 2));

  app.once('quit', () => {
    if (uncaught.length > 0) {
      console.error('FAIL: uncaught exception during quit.');
      app.exit(1);
    }
  });
  app.quit();
}

main().catch(error => {
  console.error(error);
  app.exit(1);
});
