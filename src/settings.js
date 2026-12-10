const themeMode = document.querySelector('#theme-mode');
const endpointInput = document.querySelector('#settings-endpoint');
const saveEndpointButton = document.querySelector('#save-settings-endpoint');
const modelName = document.querySelector('#settings-model-name');
const modelSize = document.querySelector('#settings-model-size');
const modelStatus = document.querySelector('#settings-model-status');
const modelSelect = document.querySelector('#settings-model-select');
const modelDetails = document.querySelector('#settings-model-details');
const autoModel = document.querySelector('#settings-auto-model');
const saveChats = document.querySelector('#settings-save-chats');
const legacyDeleteNotice = document.querySelector('#legacy-delete-notice');
const LEGACY_DELETE_PENDING_TEXT = ' Chats saved by an older version could not be removed yet; Sovereign will try again the next time it starts.';
const startModelButton = document.querySelector('#settings-start-model');
const cancelModelButton = document.querySelector('#settings-cancel-model');
const restoreSession = document.querySelector('#settings-restore-session');
const downloadsDir = document.querySelector('#settings-downloads-dir');
const askDownloads = document.querySelector('#settings-ask-downloads');
const chooseDownloadFolderButton = document.querySelector('#choose-download-folder');
const resetDownloadFolderButton = document.querySelector('#reset-download-folder');
const settingsStatus = document.querySelector('#settings-status');
const networkOffline = document.querySelector('#settings-network-offline');
const networkOnline = document.querySelector('#settings-network-online');
const allowlistElement = document.querySelector('#settings-allowlist');
const allowInput = document.querySelector('#settings-allow-input');
const allowAddButton = document.querySelector('#settings-allow-add');

function setStatus(message, isError = false) {
  settingsStatus.textContent = message || '';
  settingsStatus.classList.toggle('error', Boolean(isError));
}

async function loadSettings() {
  const state = await window.sovereign.settings.get();
  endpointInput.value = state.search.endpoint;
  document.querySelector('#knowledge-enabled').checked = Boolean(state.knowledge?.enabled);
  document.querySelector('#knowledge-endpoint').value = state.knowledge?.endpoint || 'http://127.0.0.1:8090';
  document.querySelector('#knowledge-guide').href = state.knowledgeGuide;
  themeMode.value = window.SovereignTheme.get();
  renderModelOptions(state);
  modelName.textContent = state.model.name;
  modelSize.textContent = state.model.approximateDownloadSize;
  renderAiSettings(state.ai, state.modelSetup);
  restoreSession.checked = Boolean(state.startup?.continueWhereLeftOff);
  renderDownloadSettings(state.downloads);
}

function renderModelOptions(state = {}) {
  const models = Array.isArray(state.models) ? state.models : [state.model].filter(Boolean);
  modelSelect.replaceChildren();
  for (const model of models) {
    const option = document.createElement('option');
    option.value = model.id;
    option.textContent = model.name;
    modelSelect.append(option);
  }
  modelSelect.value = state.model?.id || state.ai?.selectedModelId || '';
  renderSelectedModelDetails(models.find(model => model.id === modelSelect.value) || state.model);
}

function renderSelectedModelDetails(model = {}) {
  const attribution = document.querySelector('#text-model-attribution');
  attribution.hidden = !model.attribution; attribution.textContent = model.attribution || '';
  const parts = [
    model.status,
    model.approximateDownloadSize,
    Number.isFinite(model.vramRequiredMB) ? `WebLLM listed VRAM: ${Math.round(model.vramRequiredMB)} MB` : '',
    model.license ? `License: ${model.license}` : ''
  ].filter(Boolean);
  modelDetails.textContent = parts.join(' · ') || 'Selecting a larger model does not download it until setup starts.';
}

function setupText(state = {}) {
  if (state.model?.optionalVerified) return state.text;
  if (state.status === 'downloading') {
    const percent = Number(state.progress?.progress);
    const suffix = Number.isFinite(percent) ? ` (${Math.round(percent * 100)}%)` : '';
    return `${state.text || 'Downloading model'}${suffix}`;
  }
  if (state.status === 'ready') {
    return state.loaded ? 'Loaded in memory.' : 'Downloaded, not loaded in memory.';
  }
  if (state.status === 'checking') {
    return 'Checking local cache...';
  }
  if (state.status === 'error') {
    return `Setup failed: ${state.error || state.text || 'Unknown error'}`;
  }
  if (state.status === 'canceled') {
    return 'Setup canceled.';
  }
  return state.cached ? 'Downloaded, not loaded in memory.' : 'Not downloaded.';
}

function renderAiSettings(ai = {}, setup = {}) {
  autoModel.checked = !setup.model?.optionalVerified && ai.autoDownloadModel !== false;
  autoModel.disabled = Boolean(setup.model?.optionalVerified);
  const labels = setup.model?.labels;
  startModelButton.textContent = labels ? labels[window.SovereignTextModelState.mainAction(setup)] : 'Start setup';
  cancelModelButton.textContent = labels?.cancel || 'Cancel setup';
  for (const [id, key] of [['text-model-check', 'checkAction'], ['text-model-remove', 'removeAction']]) {
    const button = document.getElementById(id); button.hidden = !labels; button.textContent = labels?.[key] || ''; button.disabled = setup.status === 'downloading';
  }
  saveChats.checked = Boolean(ai.saveChatsOnDevice);
  modelStatus.textContent = setupText(setup);
  startModelButton.disabled = setup.status === 'checking' || setup.status === 'ready' || (!labels && setup.status === 'downloading');
  cancelModelButton.disabled = setup.status !== 'downloading';
}

function renderDownloadSettings(downloads) {
  askDownloads.checked = Boolean(downloads.askWhereToSave);
  downloadsDir.textContent = downloads.defaultDirectory;
}

themeMode.addEventListener('change', () => {
  window.SovereignTheme.set(themeMode.value);
});

saveEndpointButton.addEventListener('click', async () => {
  saveEndpointButton.disabled = true;
  try {
    const settings = await window.sovereign.search.updateSettings({ endpoint: endpointInput.value });
    endpointInput.value = settings.endpoint;
    setStatus(settings.removedOfflineAllowlistEntry
      ? `SearXNG endpoint saved. ${settings.removedOfflineAllowlistEntry} was removed from the Offline allowlist because SearXNG forwards searches to the internet.`
      : 'SearXNG endpoint saved.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    saveEndpointButton.disabled = false;
  }
});

restoreSession.addEventListener('change', async () => {
  restoreSession.disabled = true;
  try {
    await window.sovereign.settings.updateStartup({
      continueWhereLeftOff: restoreSession.checked
    });
    setStatus('Startup setting saved.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    restoreSession.disabled = false;
  }
});

autoModel.addEventListener('change', async () => {
  autoModel.disabled = true;
  try {
    const ai = await window.sovereign.settings.updateAi({
      autoDownloadModel: autoModel.checked
    });
    const setup = await window.sovereign.modelSetup.getState();
    renderAiSettings(ai, setup);
    setStatus('AI setup setting saved.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    autoModel.disabled = false;
  }
});

saveChats.addEventListener('change', async () => {
  saveChats.disabled = true;
  try {
    const ai = await window.sovereign.settings.updateAi({
      saveChatsOnDevice: saveChats.checked
    });
    const setup = await window.sovereign.modelSetup.getState();
    renderAiSettings(ai, setup);
    let message = 'Chat history setting saved.';
    if (!ai.saveChatsOnDevice) {
      // Saving is off: offer to delete chats already on disk (Delete / Keep).
      const result = await window.sovereign.chats.offerDeleteOnDisable();
      if (result.cleared) {
        const what = result.deleted > 0
          ? `${result.deleted} saved ${result.deleted === 1 ? 'chat' : 'chats'} deleted`
          : result.unreadable ? 'Unreadable saved chat history deleted' : 'Saved chat history deleted';
        message = `Chat saving turned off. ${what} from Sovereign's storage. Chromium may keep fragments in its internal files until it cleans them up.`;
        if (result.legacyPending) {
          message += LEGACY_DELETE_PENDING_TEXT;
        }
      } else if (result.kept) {
        message = 'Chat saving turned off. Saved chats were kept; delete them from Ask AI with Clear history.';
      }
    }
    setStatus(message);
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    saveChats.disabled = false;
  }
});

modelSelect.addEventListener('change', async () => {
  modelSelect.disabled = true;
  try {
    const ai = await window.sovereign.settings.updateAi({
      selectedModelId: modelSelect.value
    });
    const state = await window.sovereign.settings.get();
    renderModelOptions(state);
    modelName.textContent = state.model.name;
    modelSize.textContent = state.model.approximateDownloadSize;
    renderAiSettings(ai, state.modelSetup);
    setStatus('AI model selection saved. Run setup to check or download this model.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    modelSelect.disabled = false;
  }
});

startModelButton.addEventListener('click', async () => {
  startModelButton.disabled = true;
  try {
    const before = await window.sovereign.modelSetup.getState();
    const setup = before.model?.optionalVerified && before.status === 'downloading'
      ? await window.sovereign.modelSetup.cancel() : await window.sovereign.modelSetup.start();
    renderAiSettings(setup.settings, setup);
    setStatus(setup.model?.optionalVerified ? setup.text : 'AI model setup started.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    const setup = await window.sovereign.modelSetup.getState().catch(() => null);
    if (setup) {
      renderAiSettings(setup.settings, setup);
    }
  }
});

cancelModelButton.addEventListener('click', async () => {
  cancelModelButton.disabled = true;
  try {
    const setup = await window.sovereign.modelSetup.cancel();
    renderAiSettings(setup.settings, setup);
    setStatus(setup.model?.optionalVerified ? setup.text : 'AI model setup canceled.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    const setup = await window.sovereign.modelSetup.getState().catch(() => null);
    if (setup) {
      renderAiSettings(setup.settings, setup);
    }
  }
});

askDownloads.addEventListener('change', async () => {
  askDownloads.disabled = true;
  try {
    const downloads = await window.sovereign.settings.updateDownloads({
      askWhereToSave: askDownloads.checked
    });
    renderDownloadSettings(downloads);
    setStatus('Download setting saved.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    askDownloads.disabled = false;
  }
});

chooseDownloadFolderButton.addEventListener('click', async () => {
  chooseDownloadFolderButton.disabled = true;
  try {
    const downloads = await window.sovereign.settings.chooseDownloadDirectory();
    renderDownloadSettings(downloads);
    setStatus('Download folder saved.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    chooseDownloadFolderButton.disabled = false;
  }
});

resetDownloadFolderButton.addEventListener('click', async () => {
  resetDownloadFolderButton.disabled = true;
  try {
    const downloads = await window.sovereign.settings.updateDownloads({ defaultDirectory: '' });
    renderDownloadSettings(downloads);
    setStatus('Download folder reset to the Mac Downloads folder.');
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    resetDownloadFolderButton.disabled = false;
  }
});

function renderNetworkSettings(network = {}) {
  if (network.offline) networkConfirm.hidden = true;
  networkOffline.checked = Boolean(network.offline);
  networkOnline.checked = !network.offline;
  const knowledgeEntry = (network.namedAllowlist || []).find(item => item.id === 'kiwix');
  document.querySelector('#knowledge-allowlist').hidden = !knowledgeEntry;
  if (knowledgeEntry) {
    document.querySelector('#knowledge-allowlist strong').textContent = 'Kiwix local knowledge – ' + knowledgeEntry.hostPort;
  }
  allowlistElement.replaceChildren();
  const entries = Array.isArray(network.offlineAllowlist) ? network.offlineAllowlist : [];
  if (entries.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'settings-help';
    empty.textContent = network.namedAllowlist?.length ? 'No user entries.' : 'None. In Offline mode no local address is allowed.';
    allowlistElement.append(empty);
  }
  for (const entry of entries) {
    const item = document.createElement('li');
    const label = document.createElement('code');
    label.textContent = entry;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary-action compact-action';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove ${entry}`);
    remove.addEventListener('click', async () => {
      try {
        const result = await window.sovereign.network.removeAllowed(entry);
        renderNetworkSettings(result.state);
        setStatus(`${entry} removed from the Offline allowlist.`);
      } catch (error) {
        setStatus(error.message, true);
      }
    });
    item.append(label, remove);
    allowlistElement.append(item);
  }
  allowAddButton.disabled = entries.length >= (network.maxAllowlist || 20);
}

const networkConfirm = document.querySelector('#network-confirm');
async function chooseSettingsNetworkMode(mode, options) {
  try {
    const result = await window.sovereign.network.setMode(mode, options);
    renderNetworkSettings(result.state || result);
    networkConfirm.hidden = !result.needsConfirm;
    if (result.needsConfirm) {
      document.querySelector('#network-confirm-message').textContent = result.message;
      document.querySelector('#network-confirm-cancel').focus();
    } else {
      setStatus(mode === 'offline' ? 'Offline mode is on.' : 'Online mode is on.');
    }
  } catch (error) {
    setStatus(error.message, true);
  }
}
document.querySelector('#network-confirm-continue').addEventListener('click', () => chooseSettingsNetworkMode('offline', { confirmed: true }));
document.querySelector('#network-confirm-cancel').addEventListener('click', () => {
  networkConfirm.hidden = true;
  networkOnline.focus();
});
for (const radio of [networkOffline, networkOnline]) {
  radio.addEventListener('change', async () => {
    if (!radio.checked) return;
    await chooseSettingsNetworkMode(radio.value);
  });
}

async function addAllowedAddress() {
  allowAddButton.disabled = true;
  try {
    const result = await window.sovereign.network.addAllowed(allowInput.value);
    renderNetworkSettings(result.state);
    if (result.ok) {
      allowInput.value = '';
      setStatus(`${result.entry} is allowed in Offline mode.`);
    } else {
      setStatus(result.error, true);
    }
  } catch (error) {
    setStatus(error.message, true);
    allowAddButton.disabled = false;
  }
}

allowAddButton.addEventListener('click', addAllowedAddress);
allowInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    addAllowedAddress();
  }
});

window.sovereign.network.onState(renderNetworkSettings);
window.sovereign.network.getState().then(renderNetworkSettings).catch(() => {});

loadSettings().catch(error => {
  setStatus(`Could not load settings: ${error.message}`, true);
});

window.sovereign.modelSetup.onState(state => {
  renderAiSettings(state.settings, state);
});

function renderLegacyStatus(snapshot) {
  legacyDeleteNotice.textContent = LEGACY_DELETE_PENDING_TEXT.trim();
  legacyDeleteNotice.hidden = !snapshot?.legacyPending;
}

async function loadLegacyStatus() {
  try {
    renderLegacyStatus(await window.sovereign.chats.legacyStatus());
  } catch {
    // Leave the notice hidden if the initial status cannot be read.
  }
}

window.sovereign.chats.onLegacyStatus(renderLegacyStatus);
loadLegacyStatus();

function renderSensitiveSettings(settings) {
  document.querySelector('#sensitive-strict').checked = settings.sensitiveTopics !== 'standard';
  document.querySelector('#sensitive-standard').checked = settings.sensitiveTopics === 'standard';
}
window.sovereign.privacy.getSettings().then(renderSensitiveSettings);
window.sovereign.privacy.onSettings(renderSensitiveSettings);
for (const radio of document.querySelectorAll('input[name="sensitive-topics"]')) radio.addEventListener('change', async () => {
  if (radio.checked) renderSensitiveSettings(await window.sovereign.privacy.updateSettings({ sensitiveTopics: radio.value }));
});

async function saveKnowledgeSettings() {
  try {
    const settings = await window.sovereign.knowledge.updateSettings({ enabled: document.querySelector('#knowledge-enabled').checked, endpoint: document.querySelector('#knowledge-endpoint').value });
    document.querySelector('#knowledge-endpoint').value = settings.endpoint;
    document.querySelector('#knowledge-status').textContent = 'Saved.';
  } catch (error) { document.querySelector('#knowledge-status').textContent = error.message; }
}
document.querySelector('#knowledge-save').addEventListener('click', saveKnowledgeSettings);
document.querySelector('#knowledge-enabled').addEventListener('change', saveKnowledgeSettings);
document.querySelector('#knowledge-check').addEventListener('click', async () => {
  const status = await window.sovereign.knowledge.status();
  document.querySelector('#knowledge-status').textContent = status.reachable ? 'Local knowledge is reachable.' : "Local knowledge isn't running. Set it up in Settings.";
  const list = document.querySelector('#knowledge-books'); list.replaceChildren();
  for (const book of status.books || []) { const item = document.createElement('li'); item.textContent = `${book.title} — full-text index: ${book.fullTextIndex ? 'yes' : 'no'}`; list.append(item); }
});
document.querySelector('#knowledge-guide').addEventListener('click', event => { event.preventDefault(); window.sovereign.newTab(event.currentTarget.href); });

// Phase 3b: image model card. Download starts only from the button; licence and notice are the
// files bundled with the app; the Acceptable Use Policy address is text, not a link.
const imageModelSummary = document.querySelector('#image-model-summary');
const imageModelStatus = document.querySelector('#image-model-status');
const imageModelDownload = document.querySelector('#image-model-download');
const imageModelCancel = document.querySelector('#image-model-cancel');
const imageModelDelete = document.querySelector('#image-model-delete');
const imageModelDownloadHelp = document.querySelector('#image-model-download-help');
const IMAGE_MODEL_HELP = 'Downloads only when you click Accept licence and download. Each request is listed in the Privacy Receipt. Not available while Offline.';
const IMAGE_MODEL_HELP_SAFETY = 'Downloads the safety check (172 MB), which is needed before images can be made, only when you click Download the safety check. Each request is listed in the Privacy Receipt. Not available while Offline.';
const gb = bytes => `${(Number(bytes) / 1e9).toFixed(bytes >= 10e9 ? 0 : bytes >= 1e9 ? 1 : 2)} GB`;

function renderImageModel(state = {}) {
  const imageBytes = Number(state.imageBytes ?? state.totalBytes ?? 0);
  const parts = [`Image model: ${state.name || 'SD-Turbo (ONNX, fp16)'}, ${(imageBytes / 1e9).toFixed(2)} GB.`];
  if (Number.isFinite(state.freeBytes)) parts.push(`Free on this Mac: ${gb(state.freeBytes)}.`);
  if (state.status !== 'ready' && Number.isFinite(state.requiredBytes)) parts.push(`Needs: ${gb(state.requiredBytes)}.`);
  imageModelSummary.textContent = parts.join(' ');
  // Phase 3d (E10): installs that already have the image model get a separate safety-check step;
  // images can't be made until it is downloaded and verified.
  const safetyMissing = state.status === 'safety-missing';
  const fallback = state.status === 'ready' ? `Ready: ${state.fileCount} files verified (SHA-256).`
    : safetyMissing ? "The image safety check isn't downloaded yet, so images can't be made."
    : state.status === 'partial' ? `Paused: ${gb(state.downloadedBytes)} of ${gb(state.totalBytes)} downloaded.` : '';
  imageModelStatus.textContent = state.message || fallback;
  imageModelStatus.classList.toggle('error', Boolean(state.error));
  const running = state.status === 'downloading';
  imageModelDownload.hidden = running || state.status === 'ready';
  imageModelDownload.textContent = safetyMissing ? 'Download the safety check'
    : state.status === 'partial' ? 'Resume download' : 'Accept licence and download';
  // The help line names the same button (Sandeep, 2026-12-05).
  imageModelDownloadHelp.textContent = safetyMissing ? IMAGE_MODEL_HELP_SAFETY : IMAGE_MODEL_HELP;
  imageModelCancel.hidden = !running;
  imageModelDelete.hidden = running || !state.onDisk;
}

async function imageModelAction(action) {
  try { renderImageModel(await window.sovereign.imageModel[action]()); }
  catch (error) { imageModelStatus.textContent = error.message; imageModelStatus.classList.add('error'); }
}

imageModelDownload.addEventListener('click', () => imageModelAction('start'));
imageModelCancel.addEventListener('click', () => imageModelAction('cancel'));
imageModelDelete.addEventListener('click', () => imageModelAction('delete'));
window.sovereign.imageModel.onState(renderImageModel);
window.sovereign.imageModel.getState().then(renderImageModel).catch(() => {});

let imageModelTexts = null;
for (const [buttonId, targetId, key, showLabel, hideLabel] of [
  ['#image-model-show-licence', '#image-model-licence', 'licence', 'Show licence', 'Hide licence'],
  ['#image-model-show-notice', '#image-model-notice', 'notice', 'Show notice', 'Hide notice']
]) {
  const button = document.querySelector(buttonId);
  const target = document.querySelector(targetId);
  button.addEventListener('click', async () => {
    if (!target.hidden) { target.hidden = true; button.textContent = showLabel; button.setAttribute('aria-expanded', 'false'); return; }
    try {
      imageModelTexts ||= await window.sovereign.imageModel.getLicence();
      target.textContent = imageModelTexts[key];
      target.hidden = false;
      button.textContent = hideLabel;
      button.setAttribute('aria-expanded', 'true');
    } catch (error) { setStatus(error.message, true); }
  });
}

const imageModelAup = document.querySelector('#image-model-aup');
imageModelAup.addEventListener('focus', () => imageModelAup.select());
document.querySelector('#image-model-copy-aup').addEventListener('click', async () => {
  try { await window.sovereign.copyText(imageModelAup.value); setStatus('Acceptable Use Policy address copied.'); }
  catch { imageModelAup.select(); }
});

for (const [id, action] of [['text-model-check', 'cached'], ['text-model-remove', 'remove']]) {
  document.getElementById(id).addEventListener('click', async () => {
    try { await window.sovereign.textModel[action](); } catch (error) { setStatus(error.message, true); }
  });
}
