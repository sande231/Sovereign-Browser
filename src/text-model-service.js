'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const D = require('./text-model-download');
const { verifyRelease } = require('./text-model-files');
const { createTextModelRoute } = require('./text-model-route');
const { totalBytes } = require('./text-model-manifest');
const { mainAction, isCanceled } = require('./text-model-state');
const { TEXT, text } = require('./text-model-strings');
function createTextModelService({ manifest, rootDir, fetchFile, freeBytes, isOffline, receipt, onState }) {
  const route = createTextModelRoute({ manifest, dir: D.modelDir(rootDir, manifest) });
  let job = null, tail = Promise.resolve();
  const serial = work => { const result = tail.then(work); tail = result.catch(() => {}); return result; };
  let lastState = { status: 'idle', cached: false, errorCode: '' };
  const state = (status, message, cached = false, errorCode = '') => {
    lastState = { status, errorCode, text: status === 'error' ? text('error', { reason: message }) : message, cached, loaded: false, canCancel: status === 'downloading', canRetry: status !== 'downloading' };
    onState({ ...lastState, action: mainAction(lastState) });
  };
  async function check() {
    if (job) return false;
    return serial(async () => {
      try { await verifyRelease(D.modelDir(rootDir, manifest), manifest); state('ready', TEXT.ready, true); return true; }
      catch (e) {
        if (isCanceled(e)) return false;
        if (e.code === 'missing' && lastState.errorCode) onState({ ...lastState, action: mainAction(lastState) });
        else if (e.code === 'missing') state('idle', TEXT.absent);
        else state('error', TEXT.corrupt, false, 'corrupt');
        return false;
      }
    });
  }
  function cancel(reason = TEXT.paused) {
    if (job) { job.abort(new Error(reason)); state('canceled', reason, false, 'paused'); }
    route.revoke();
  }
  async function start() {
    if (job) return;
    const log = receipt();
    if (isOffline()) {
      log({ category: 'blocked', method: 'GET', url: manifest.baseUrl, whatWasSent: 'blocked (offline mode) – nothing sent', purpose: TEXT.purpose });
      state('idle', text('offline', { size: Math.ceil(totalBytes(manifest) / 1e6) })); return;
    }
    job = new AbortController(); const controller = job;
    await serial(async () => {
      state('downloading', text('downloading', { done: 0, total: Math.ceil(totalBytes(manifest) / 1e6) }));
      try {
        await D.downloadModel({ rootDir, manifest, fetchFile, freeBytes, isOffline, signal: controller.signal, onRow: log,
          onProgress: progress => !controller.signal.aborted && state('downloading', progress.phase.startsWith('checking') ? TEXT.verifying : text('downloading', { done: ((progress.doneBytes + (progress.fileBytes || 0)) / 1e6).toFixed(1), total: (progress.totalBytes / 1e6).toFixed(1) })) });
        controller.signal.throwIfAborted();
        state('ready', TEXT.ready, true);
      } catch (e) {
        const approvedCodes = ['hash-mismatch', 'sums', 'http', 'redirect', 'stalled', 'incomplete', 'disk', 'disk-low', 'offline', 'bad-response'];
        const message = controller.signal.aborted ? controller.signal.reason.message : approvedCodes.includes(e.code) ? e.message : TEXT.loadFailed;
        if (!controller.signal.aborted) state('error', message, false, e.code === 'hash-mismatch' ? 'hash' : e.code === 'offline' ? 'offline-pause' : approvedCodes.includes(e.code) ? e.code : 'load-failed');
      } finally { if (job === controller) job = null; }
    });
  }
  async function prepare(owner) {
    if (job) throw new Error(TEXT.loadFailed);
    const generation = route.reserve(owner);
    return serial(async () => {
      try { return await route.prepare(owner, receipt({ checking: true }), generation); }
      catch (e) {
        if (isCanceled(e)) throw e; // Revocation is not corruption; keep verified state intact.
        if (e.code === 'missing') {
          const message = isOffline() ? text('offline', { size: Math.ceil(totalBytes(manifest) / 1e6) }) : TEXT.absent;
          state('idle', message);
          throw Object.assign(new Error(message), { code: 'missing' });
        }
        state('error', TEXT.corrupt, false, 'corrupt');
        throw Object.assign(new Error(TEXT.corrupt), { code: 'corrupt' });
      }
    });
  }
  async function remove() {
    cancel();
    return serial(async () => { await fs.rm(path.join(rootDir, manifest.modelId), { recursive: true, force: true }); state('idle', TEXT.absent); });
  }
  return { check, start, cancel, prepare, remove, serve: route.serve, revoke: route.revoke };
}
module.exports = { createTextModelService };
