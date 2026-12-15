const { contextBridge, ipcRenderer } = require('electron');

const allowed = location.protocol === 'sovereign:' || location.href.split(/[?#]/)[0] === require('url').pathToFileURL(require('path').join(__dirname, 'index.html')).href;
if (allowed) {
contextBridge.exposeInMainWorld('sovereign', {
  getState: () => ipcRenderer.invoke('browser:get-state'),
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('browser:state', listener);
    return () => ipcRenderer.removeListener('browser:state', listener);
  },
  onError: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('browser:error', listener);
    return () => ipcRenderer.removeListener('browser:error', listener);
  },
  onFocusAddress: callback => {
    const listener = () => callback();
    ipcRenderer.on('browser:focus-address', listener);
    return () => ipcRenderer.removeListener('browser:focus-address', listener);
  },
  newTab: url => ipcRenderer.send('browser:new-tab', url),
  openExternal: url => ipcRenderer.invoke('browser:open-external', url),
  network: {
    getState: () => ipcRenderer.invoke('network:get-state'),
    setMode: (mode, options) => ipcRenderer.invoke('network:set-mode', mode, options),
    setConfirmVisible: visible => ipcRenderer.send('network:confirm-visible', visible),
    dismissIntro: (choice, options) => ipcRenderer.invoke('network:dismiss-intro', choice, options),
    addAllowed: entry => ipcRenderer.invoke('network:add-allowed', entry),
    removeAllowed: entry => ipcRenderer.invoke('network:remove-allowed', entry),
    onState: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('network:state', listener);
      return () => ipcRenderer.removeListener('network:state', listener);
    },
    onConfirmOnline: callback => {
      const listener = (_event, request) => callback(request);
      ipcRenderer.on('network:confirm-online', listener);
      return () => ipcRenderer.removeListener('network:confirm-online', listener);
    }
  },
  openSearch: payload => ipcRenderer.send('browser:open-search', payload),
  openDownloads: () => ipcRenderer.send('browser:open-downloads'),
  toggleDownloadsPanel: () => ipcRenderer.send('browser:toggle-downloads-panel'),
  setDownloadsPanelVisible: visible => ipcRenderer.send('browser:set-downloads-panel-visible', visible),
  openSettings: () => ipcRenderer.send('browser:open-settings'),
  openBookmarks: () => ipcRenderer.send('browser:open-bookmarks'),
  toggleBookmark: () => ipcRenderer.invoke('browser:toggle-bookmark'),
  copyText: text => ipcRenderer.invoke('browser:copy-text', text),
  reopenClosedTab: () => ipcRenderer.send('browser:reopen-closed-tab'),
  switchTab: tabId => ipcRenderer.send('browser:switch-tab', tabId),
  closeTab: tabId => ipcRenderer.send('browser:close-tab', tabId),
  detachTab: (tabId, position) => ipcRenderer.send('browser:detach-tab', tabId, position),
  showTabMenu: tabId => ipcRenderer.send('browser:show-tab-menu', tabId),
  toggleSidebar: () => ipcRenderer.send('browser:toggle-sidebar'),
  navigate: url => ipcRenderer.send('browser:navigate', url),
  back: () => ipcRenderer.send('browser:back'),
  forward: () => ipcRenderer.send('browser:forward'),
  reload: () => ipcRenderer.send('browser:reload'),
  showFindBar: () => ipcRenderer.send('browser:set-find-bar-visible', true),
  hideFindBar: () => ipcRenderer.send('browser:set-find-bar-visible', false),
  findInPage: query => ipcRenderer.send('browser:find-in-page', query),
  findNext: query => ipcRenderer.send('browser:find-next', query),
  findPrevious: query => ipcRenderer.send('browser:find-previous', query),
  stopFind: () => ipcRenderer.send('browser:stop-find'),
  onShowFindBar: callback => {
    const listener = () => callback();
    ipcRenderer.on('browser:show-find-bar', listener);
    return () => ipcRenderer.removeListener('browser:show-find-bar', listener);
  },
  onFindResult: callback => {
    const listener = (_event, result) => callback(result);
    ipcRenderer.on('find:result', listener);
    return () => ipcRenderer.removeListener('find:result', listener);
  },
  ai: {
    getState: () => ipcRenderer.invoke('ai:get-state'),
    onState: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('ai:state', listener);
      return () => ipcRenderer.removeListener('ai:state', listener);
    },
    extractActivePageText: () => ipcRenderer.invoke('ai:extract-active-page-text'),
    updateTabState: (tabId, patch) => ipcRenderer.send('ai:update-tab-state', tabId, patch),
    getNetworkLog: () => ipcRenderer.invoke('ai:get-network-log'),
    // Phase 3c: the main process asks chat pages to unload their model before image generation.
    onReleaseModel: handler => {
      const listener = async (_event, requestId) => {
        let result = {};
        try { result = (await handler()) || {}; } catch { result = {}; }
        ipcRenderer.send('ai:model-released', requestId, { busy: result.busy === true, unloaded: result.unloaded === true });
      };
      ipcRenderer.on('ai:release-model', listener);
      return () => ipcRenderer.removeListener('ai:release-model', listener);
    }
  },
  knowledge: {
    status: () => ipcRenderer.invoke('knowledge:status'),
    updateSettings: patch => ipcRenderer.invoke('knowledge:update-settings', patch),
    search: request => ipcRenderer.invoke('knowledge:search', request),
    readSources: request => ipcRenderer.invoke('knowledge:read-sources', request),
    media: request => ipcRenderer.invoke('knowledge:media', request)
  },
  search: {
    getSettings: () => ipcRenderer.invoke('search:get-settings'),
    updateSettings: patch => ipcRenderer.invoke('search:update-settings', patch),
    query: request => ipcRenderer.invoke('search:query', request),
    media: request => ipcRenderer.invoke('search:media', request),
    readSources: request => ipcRenderer.invoke('search:read-sources', request),
    cancel: requestId => ipcRenderer.send('search:cancel', requestId),
    onActivity: callback => {
      const listener = (_event, activity) => callback(activity);
      ipcRenderer.on('search:activity', listener);
      return () => ipcRenderer.removeListener('search:activity', listener);
    }
  },
  media: {
    preflight: request => ipcRenderer.invoke('media:preflight', request),
    download: request => ipcRenderer.invoke('media:download', request)
  },
  privacy: {
    getSettings: () => ipcRenderer.invoke('privacy:get-settings'),
    updateSettings: patch => ipcRenderer.invoke('privacy:update-settings', patch),
    onSettings: callback => {
      const listener = (_event, settings) => callback(settings);
      ipcRenderer.on('privacy:settings', listener);
      return () => ipcRenderer.removeListener('privacy:settings', listener);
    },
    getLatestReceipt: () => ipcRenderer.invoke('privacy:get-latest-receipt'),
    getReceipts: () => ipcRenderer.invoke('privacy:get-receipts'),
    startActivity: request => ipcRenderer.invoke('privacy:start-activity', request),
    exportReceipts: () => ipcRenderer.invoke('privacy:export-receipts'),
    onReceiptUpdated: callback => {
      const listener = (_event, receipt) => callback(receipt);
      ipcRenderer.on('privacy:receipt-updated', listener);
      return () => ipcRenderer.removeListener('privacy:receipt-updated', listener);
    }
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    updateDownloads: patch => ipcRenderer.invoke('settings:update-downloads', patch),
    updateStartup: patch => ipcRenderer.invoke('settings:update-startup', patch),
    updateAi: patch => ipcRenderer.invoke('settings:update-ai', patch),
    chooseDownloadDirectory: () => ipcRenderer.invoke('settings:choose-download-directory')
  },
  chats: {
    list: () => ipcRenderer.invoke('chats:list'),
    legacyStatus: () => ipcRenderer.invoke('chats:legacy-status'),
    onLegacyStatus: callback => {
      const listener = (_event, status) => callback(status);
      ipcRenderer.on('chats:legacy-status', listener);
      return () => ipcRenderer.removeListener('chats:legacy-status', listener);
    },
    save: chat => ipcRenderer.invoke('chats:save', chat),
    pendingConsent: id => ipcRenderer.invoke('chats:pending-consent', id),
    delete: id => ipcRenderer.invoke('chats:delete', id),
    clear: () => ipcRenderer.invoke('chats:clear'),
    importLegacy: chats => ipcRenderer.invoke('chats:import-legacy', chats),
    legacyRemoved: () => ipcRenderer.invoke('chats:legacy-removed'),
    offerDeleteOnDisable: () => ipcRenderer.invoke('chats:offer-delete-on-disable'),
    onChanged: callback => {
      const listener = (_event, chats) => callback(chats);
      ipcRenderer.on('chats:changed', listener);
      return () => ipcRenderer.removeListener('chats:changed', listener);
    }
  },
  // Phase 3b: image model card (Settings). The main process accepts these from Settings only.
  imageModel: {
    getState: () => ipcRenderer.invoke('image-model:get-state'),
    start: () => ipcRenderer.invoke('image-model:start'),
    cancel: () => ipcRenderer.invoke('image-model:cancel'),
    delete: () => ipcRenderer.invoke('image-model:delete'),
    getLicence: () => ipcRenderer.invoke('image-model:get-licence'),
    onState: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('image-model:state', listener);
      return () => ipcRenderer.removeListener('image-model:state', listener);
    }
  },
  modelSetup: {
    getState: () => ipcRenderer.invoke('model-setup:get-state'),
    start: (options = { userInitiated: true }) => ipcRenderer.invoke('model-setup:start', options),
    cancel: () => ipcRenderer.invoke('model-setup:cancel'),
    updateSettings: patch => ipcRenderer.invoke('model-setup:update-settings', patch),
    onState: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('model-setup:state', listener);
      return () => ipcRenderer.removeListener('model-setup:state', listener);
    }
  },
  textModel: {
    selected: () => ipcRenderer.invoke('text-model:selected'),
    prepare: () => ipcRenderer.invoke('text-model:prepare'),
    cached: () => ipcRenderer.invoke('text-model:cached'),
    release: () => ipcRenderer.invoke('text-model:release'),
    remove: () => ipcRenderer.invoke('text-model:delete')
  },
  modelSetupWorker: {
    ready: () => ipcRenderer.send('model-setup:worker-ready'),
    report: patch => ipcRenderer.send('model-setup:worker-state', patch),
    onCommand: callback => {
      const listener = (_event, command) => callback(command);
      ipcRenderer.on('model-setup:command', listener);
      return () => ipcRenderer.removeListener('model-setup:command', listener);
    }
  },
  askHandoff: {
    create: payload => ipcRenderer.invoke('ask-handoff:create', payload),
    consume: id => ipcRenderer.invoke('ask-handoff:consume', id)
  },
  bookmarks: {
    get: () => ipcRenderer.invoke('bookmarks:get'),
    add: bookmark => ipcRenderer.invoke('bookmarks:add', bookmark),
    rename: (id, title) => ipcRenderer.invoke('bookmarks:rename', id, title),
    remove: idOrUrl => ipcRenderer.invoke('bookmarks:remove', idOrUrl),
    open: url => ipcRenderer.send('bookmarks:open', url),
    openCurrentTab: url => ipcRenderer.send('bookmarks:open-current-tab', url),
    onState: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('bookmarks:state', listener);
      return () => ipcRenderer.removeListener('bookmarks:state', listener);
    }
  },
  // Phase 3c/3e: only the image page gets this (main also accepts it from the image tab only).
  // The prompt is never sent over IPC.
  ...(location.host === 'image' ? {
    imageEngine: {
      // Only whether the page's model is still loaded (for the memory check); never the prompt.
      // The receipt run's id (a number) lets main hold the app-wide "one generation at a time" lock
      // only while that run is open.
      prepare: options => ipcRenderer.invoke('image-engine:prepare', {
        modelLoaded: options?.modelLoaded === true,
        ...(Number.isInteger(options?.runId) ? { runId: options.runId } : {})
      }),
      checkFiles: () => ipcRenderer.invoke('image-engine:check-files'),
      // Phase 3e receipt: begin carries nothing; end carries only { outcome, category, steps }.
      begin: () => ipcRenderer.invoke('image-engine:begin'),
      end: (runId, record) => ipcRenderer.invoke('image-engine:end', Number(runId), {
        outcome: String(record?.outcome || ''),
        ...(record?.category ? { category: String(record.category) } : {}),
        steps: Number(record?.steps)
      }),
      // Save: only the shown 512 × 512 pixels; main draws the mark and asks where to save.
      save: image => ipcRenderer.invoke('image-engine:save', { width: image?.width, height: image?.height, rgba: image?.rgba })
    }
  } : {}),
  // Research projects and citation export (main accepts these from the Ask AI tab only).
  ...(location.host === 'ask' ? {
    research: {
      list: () => ipcRenderer.invoke('research:list'),
      create: name => ipcRenderer.invoke('research:create', name),
      rename: (id, name) => ipcRenderer.invoke('research:rename', id, name),
      remove: id => ipcRenderer.invoke('research:delete', id),
      addSources: (id, sources, chatId) => ipcRenderer.invoke('research:add-sources', id, sources, chatId),
      removeAll: () => ipcRenderer.invoke('research:delete-all'),
      removeSource: (id, itemId) => ipcRenderer.invoke('research:remove-source', id, itemId),
      // target: { projectId } for a project, or { chatId } for an answer's sources (main reads only their address, title and access date).
      saveCitations: (format, sources, target) => ipcRenderer.invoke('research:save-citations', { format, sources, chatId: target?.chatId, projectId: target?.projectId }),
      onChanged: callback => {
        const listener = (_event, snapshot) => callback(snapshot);
        ipcRenderer.on('research:changed', listener);
        return () => ipcRenderer.removeListener('research:changed', listener);
      }
    }
  } : {}),
  // Phase 3e (F10): the new tab page's "Create an image" (main accepts it from the new tab only).
  ...(location.host === 'newtab' ? {
    imagePage: { open: () => ipcRenderer.invoke('image:open') }
  } : {}),
  downloads: {
    getState: () => ipcRenderer.invoke('downloads:get-state'),
    downloadUrl: url => ipcRenderer.invoke('downloads:download-url', url),
    cancel: downloadId => ipcRenderer.send('downloads:cancel', downloadId),
    pause: downloadId => ipcRenderer.send('downloads:pause', downloadId),
    resume: downloadId => ipcRenderer.send('downloads:resume', downloadId),
    clear: downloadId => ipcRenderer.send('downloads:clear', downloadId),
    clearFinished: () => ipcRenderer.send('downloads:clear-finished'),
    showInFolder: downloadId => ipcRenderer.send('downloads:show-in-folder', downloadId),
    openFile: downloadId => ipcRenderer.invoke('downloads:open-file', downloadId),
    onState: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('downloads:state', listener);
      return () => ipcRenderer.removeListener('downloads:state', listener);
    }
  }
});
}
