'use strict';
// Pinned optional text model downloader; adapted from the image downloader.
// No Electron imports: main.js passes in the fetch (Offline-gated safeFetch), the free-space
// check and the callbacks, so all of this runs in plain Node tests.
const crypto = require('node:crypto');
const { checkedPath, verifiedBytes, verifyRelease } = require('./text-model-files');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {
  totalBytes, requiredFreeBytes, fileUrl, isSafeRelativePath, sumsMatchManifest,
  PAUSE_BELOW_FREE_BYTES, SUMS_FILE
} = require('./image-model-manifest');
const { validateManifest, fileUrl: textFileUrl, WASM_PATH } = require('./text-model-manifest');
const { TEXT, text } = require('./text-model-strings');

const RECORD_FILE = 'verified.json';
const IDLE_TIMEOUT_MS = 60000;
const FILE_TIMEOUT_MS = 6 * 60 * 60 * 1000;
const DISK_CHECK_EVERY_BYTES = 64 * 1024 * 1024;
const REQUEST_TEXT = TEXT.sent;

class TextModelError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

function modelRoot(rootDir, manifest) { return path.join(rootDir, manifest.modelId); }
function modelDir(rootDir, manifest) { return path.join(modelRoot(rootDir, manifest), manifest.revision); }

function filePathFor(dir, relative) { return checkedPath(dir, relative); }

function stripQuery(url) {
  try { const parsed = new URL(url); parsed.search = ''; parsed.hash = ''; parsed.username = ''; parsed.password = ''; return parsed.href; } catch { return ''; }
}

// Receipt rows (B2): requests are model-download rows without query strings; SHA-256 results
// are local-check rows (no network).
function requestRow({ url, redirectFrom = '', resumeFrom = 0, runtime = false }) {
  return {
    category: 'model-download', method: 'GET', url: stripQuery(url),
    purpose: runtime ? TEXT.runtimePurpose : TEXT.purpose, whatWasSent: REQUEST_TEXT, redirectFrom, resumeFrom
  };
}

function checkRow({ path: relative, bytes, ok }) {
  return {
    category: 'local-check', method: 'CHECK', url: '',
    whatWasSent: ok
      ? text('checkPassed', { file: relative, bytes })
      : text('checkFailed', { file: relative })
  };
}

async function readRecord(dir, manifest) {
  try {
    const record = JSON.parse(await fsp.readFile(checkedPath(dir, RECORD_FILE), 'utf8'));
    if (record?.revision !== manifest.revision || record?.modelId !== manifest.modelId || typeof record.files !== 'object') return null;
    return record;
  } catch { return null; }
}

async function writeRecord(dir, record) {
  const target = checkedPath(dir, RECORD_FILE);
  const temp = checkedPath(dir, RECORD_FILE + '.tmp');
  await fsp.writeFile(temp, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  await fsp.rename(temp, target);
}

async function statOrNull(file) { try { return await fsp.stat(file); } catch { return null; } }

// A file counts as verified only if its record matches the manifest hash and the file on disk
// still has the recorded size and modified time (B1). 3c checks this before loading; if it
// fails, "Check files" (verifyModel) re-hashes.
function recordMatches(entry, file, stat) {
  return Boolean(entry && stat && entry.sha256 === file.sha256 && entry.bytes === file.bytes &&
    stat.size === file.bytes && Math.abs(stat.mtimeMs - entry.mtimeMs) < 1);
}

async function inspect({ rootDir, manifest }) {
  const dir = modelDir(rootDir, manifest);
  const record = await readRecord(dir, manifest);
  const files = [];
  let doneBytes = 0, partBytes = 0;
  for (const file of manifest.files) {
    const target = filePathFor(dir, file.path);
    const [finalStat, partStat] = await Promise.all([statOrNull(target), statOrNull(`${target}.part`)]);
    const verified = recordMatches(record?.files?.[file.path], file, finalStat);
    const part = !verified && partStat ? Math.min(partStat.size, file.bytes) : 0;
    if (verified) doneBytes += file.bytes; else partBytes += part;
    files.push({ path: file.path, bytes: file.bytes, verified, partBytes: part });
  }
  const total = totalBytes(manifest);
  const complete = files.every(file => file.verified) && record?.complete === true;
  const anyOnDisk = Boolean(await statOrNull(modelRoot(rootDir, manifest)));
  return { dir, complete, total, doneBytes, partBytes, remainingBytes: total - doneBytes - partBytes, files, anyOnDisk };
}

// Removes folders for any revision other than the pinned one (left by an older app version).
async function removeOtherRevisions({ rootDir, manifest }) {
  const root = modelRoot(rootDir, manifest);
  let names = [];
  try { names = await fsp.readdir(root); } catch { return []; }
  const removed = [];
  for (const name of names) {
    if (name === manifest.revision) continue;
    await fsp.rm(path.join(root, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

async function deleteModel({ rootDir, manifest }) {
  await fsp.rm(modelRoot(rootDir, manifest), { recursive: true, force: true });
}

async function hashExisting(file, hash, signal) {
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file);
    const abort = () => stream.destroy(signal.reason || new TextModelError('canceled', 'Canceled.'));
    signal?.addEventListener('abort', abort, { once: true });
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('close', () => { signal?.removeEventListener('abort', abort); resolve(); });
  });
  if (signal?.aborted) throw signal.reason || new TextModelError('canceled', 'Canceled.');
}

function parseContentRange(value) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(value || '').trim());
  return match ? { start: Number(match[1]), end: Number(match[2]), total: Number(match[3]) } : null;
}

// Downloads one file into <path>.part, hashing as it writes; renames only after the SHA-256
// matches. A mismatch deletes the partial file. Cancel, Offline and stalls keep it for resume.
async function downloadFile(ctx, file) {
  const { dir, manifest, fetchFile, freeBytes, signal, onProgress, onRow, record } = ctx;
  const target = filePathFor(dir, file.path);
  const part = checkedPath(dir, file.path + '.part');
  await fsp.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  // A complete file whose record no longer matches (e.g. its modified time changed) is re-hashed
  // in place; only a file that fails the check is downloaded again.
  if ((await statOrNull(target))?.size === file.bytes) {
    onProgress({ phase: 'checking-file', path: file.path, fileBytes: file.bytes });
    const existing = crypto.createHash('sha256');
    await hashExisting(target, existing, signal);
    if (existing.digest('hex') === file.sha256) {
      const stat = await fsp.stat(target);
      record.files[file.path] = { bytes: stat.size, sha256: file.sha256, mtimeMs: stat.mtimeMs, checkedAt: new Date().toISOString() };
      await writeRecord(dir, record);
      onRow(checkRow({ path: file.path, bytes: file.bytes, ok: true }));
      return;
    }
    onRow(checkRow({ path: file.path, bytes: file.bytes, ok: false }));
  }
  await fsp.rm(target, { force: true });

  let start = (await statOrNull(part))?.size || 0;
  if (start > file.bytes) { await fsp.rm(part, { force: true }); start = 0; }
  let hash = crypto.createHash('sha256');
  if (start > 0) {
    onProgress({ phase: 'checking-part', path: file.path, fileBytes: start });
    await hashExisting(part, hash, signal);
  }

  if (start < file.bytes) {
    const local = new AbortController();
    const abortLocal = () => local.abort(signal.reason);
    if (signal.aborted) throw signal.reason || new TextModelError('canceled', 'Canceled.');
    signal.addEventListener('abort', abortLocal, { once: true });
    let idleTimer;
    const touch = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => local.abort(new TextModelError('stalled', TEXT.stalled)), ctx.idleMs);
    };
    let handle;
    try {
      touch();
      const resumeFrom = start;
      const response = await fetchFile(textFileUrl(manifest, file.path), {
        // Uncompressed bytes, so size and SHA-256 can be checked; compressed replies are refused below.
        headers: { 'accept-encoding': 'identity', ...(start > 0 ? { range: `bytes=${start}-` } : {}) },
        signal: local.signal,
        timeoutMs: FILE_TIMEOUT_MS,
        beforeHop: hop => {
          if (ctx.isOffline()) throw new TextModelError('offline', TEXT.pausedOffline);
          const u = new URL(hop.url), source = new URL(textFileUrl(manifest, file.path));
          if (u.protocol !== 'https:' || u.username || u.password || (u.hostname !== source.hostname && !manifest.redirectHosts.includes(u.hostname))) throw new TextModelError('redirect', text('redirect', { host: u.hostname }));
        },
        onHop: hop => {
          if (ctx.isOffline()) throw new TextModelError('offline', TEXT.pausedOffline);
          const host = new URL(hop.url).hostname;
          const source = new URL(textFileUrl(manifest, file.path));
          if (new URL(hop.url).protocol !== 'https:' || (host !== source.hostname && !manifest.redirectHosts.includes(host))) throw new TextModelError('redirect', text('redirect', { host }));
          onRow(requestRow({ url: hop.url, redirectFrom: hop.index ? hop.fromHost : '', resumeFrom, runtime: file.path === WASM_PATH }));
        }
      });
      const encoding = String(response.headers.get('content-encoding') || '').toLowerCase();
      if (encoding && encoding !== 'identity') throw new TextModelError('bad-response', text('incomplete', { file: file.path }), { path: file.path });
      if (start > 0 && response.status === 206) {
        const range = parseContentRange(response.headers.get('content-range'));
        if (!range || range.start !== start || range.end !== file.bytes - 1 || range.total !== file.bytes) {
          await response.body?.cancel().catch(() => {});
          await fsp.rm(part, { force: true });
          throw new TextModelError('bad-response', text('incomplete', { file: file.path }), { path: file.path });
        }
      } else if (response.status === 200) {
        if (start > 0) { start = 0; hash = crypto.createHash('sha256'); }
      } else {
        await response.body?.cancel().catch(() => {});
        throw new TextModelError('http', text('http', { status: response.status, file: file.path }));
      }
      const length = Number(response.headers.get('content-length'));
      if (!Number.isSafeInteger(length) || length !== file.bytes - start) {
        await response.body?.cancel().catch(() => {});
        throw new TextModelError('bad-response', text('incomplete', { file: file.path }), { path: file.path });
      }
      handle = await fsp.open(part, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | (start > 0 ? fs.constants.O_APPEND : fs.constants.O_TRUNC), 0o600);
      let written = start, sinceCheck = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        touch();
        const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        if (written + chunk.length > file.bytes) {
          await reader.cancel().catch(() => {});
          await handle.close(); handle = null;
          await fsp.rm(part, { force: true });
          throw new TextModelError('bad-response', text('incomplete', { file: file.path }), { path: file.path });
        }
        for (let offset = 0; offset < chunk.length;) offset += (await handle.write(chunk, offset, chunk.length - offset)).bytesWritten;
        hash.update(chunk);
        written += chunk.length;
        sinceCheck += chunk.length;
        onProgress({ phase: 'downloading', path: file.path, fileBytes: written });
        if (sinceCheck >= DISK_CHECK_EVERY_BYTES) {
          sinceCheck = 0;
          if (!(Number(await freeBytes()) >= PAUSE_BELOW_FREE_BYTES)) {
            await reader.cancel().catch(() => {});
            throw new TextModelError('disk-low', TEXT.diskLow);
          }
        }
      }
      await handle.sync();
      await handle.close(); handle = null;
      if (written !== file.bytes) throw new TextModelError('incomplete', text('incomplete', { file: file.path }));
    } catch (error) {
      if (local.signal.aborted) throw local.signal.reason || error;
      throw error;
    } finally {
      clearTimeout(idleTimer);
      signal.removeEventListener('abort', abortLocal);
      if (handle) await handle.close().catch(() => {});
    }
  }

  const digest = hash.digest('hex');
  if (digest !== file.sha256) {
    await fsp.rm(part, { force: true });
    onRow(checkRow({ path: file.path, bytes: file.bytes, ok: false }));
    throw new TextModelError('hash-mismatch', text('hash', { file: file.path }), { path: file.path });
  }
  await fsp.rename(part, target);
  const stat = await fsp.stat(target);
  record.files[file.path] = { bytes: stat.size, sha256: digest, mtimeMs: stat.mtimeMs, checkedAt: new Date().toISOString() };
  await writeRecord(dir, record);
  onRow(checkRow({ path: file.path, bytes: file.bytes, ok: true }));
}

// Downloads every file not yet verified. Refuses before any request when Offline or short of disk.
async function downloadModel({ rootDir, manifest, fetchFile, freeBytes, isOffline, signal, onProgress = () => {}, onRow = () => {}, idleMs = IDLE_TIMEOUT_MS }) {
  validateManifest(manifest);
  if (isOffline()) throw new TextModelError('offline', TEXT.pausedOffline);
  await verifyModel({ rootDir, manifest, signal });
  const state = await inspect({ rootDir, manifest });
  if (state.complete) { await verifyRelease(state.dir, manifest, signal); return state; }
  // GATE-E-approved.md §9: remaining bytes + 1.5 GB + one full secondary cache copy.
  const need = requiredFreeBytes(state.total - state.doneBytes - state.partBytes) + state.total;
  const free = Number(await freeBytes());
  if (!(free >= need)) throw new TextModelError('disk', text('disk', { need: (need / 1e9).toFixed(1), free: (free / 1e9).toFixed(1) }), { need, free });

  const dir = state.dir;
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const record = (await readRecord(dir, manifest)) || { modelId: manifest.modelId, repo: manifest.repo, revision: manifest.revision, files: {} };
  record.complete = false;
  await writeRecord(dir, record);
  const verified = new Set(state.files.filter(file => file.verified).map(file => file.path));
  let doneBytes = state.doneBytes;
  const ctx = {
    dir, manifest, fetchFile, freeBytes, signal, onRow, record, idleMs, isOffline,
    onProgress: progress => onProgress({ ...progress, doneBytes, totalBytes: state.total })
  };
  for (const file of manifest.files) {
    if (verified.has(file.path)) continue;
    if (isOffline()) throw new TextModelError('offline', TEXT.pausedOffline);
    await downloadFile(ctx, file);
    doneBytes += file.bytes;
    onProgress({ phase: 'verified', path: file.path, doneBytes, totalBytes: state.total });
    if (file.path === SUMS_FILE) {
      const text = await fsp.readFile(filePathFor(dir, SUMS_FILE), 'utf8');
      if (!sumsMatchManifest(text, manifest)) throw new TextModelError('sums', TEXT.sums);
    }
  }
  await verifyRelease(dir, manifest, signal);
  record.complete = true;
  await writeRecord(dir, record);
  return inspect({ rootDir, manifest });
}

// Phase 3c "Check files": re-hashes every pinned file on this device (no network). Matching files
// are re-recorded with their current size and modified time; a file that fails is deleted.
async function verifyModel({ rootDir, manifest, signal, onProgress = () => {} }) {
  const dir = modelDir(rootDir, manifest);
  const record = (await readRecord(dir, manifest)) || { modelId: manifest.modelId, repo: manifest.repo, revision: manifest.revision, files: {} };
  record.complete = false;
  const failed = [], missing = [];
  let checkedBytes = 0;
  const total = totalBytes(manifest);
  for (const file of manifest.files) {
    const target = filePathFor(dir, file.path);
    const stat = await statOrNull(target);
    onProgress({ path: file.path, checkedBytes, totalBytes: total });
    if (!stat) { missing.push(file.path); delete record.files[file.path]; continue; }
    try { await verifiedBytes(dir, file); }
    catch { delete record.files[file.path]; failed.push(file.path); continue; }
    const after = await fsp.stat(target);
    record.files[file.path] = { bytes: after.size, sha256: file.sha256, mtimeMs: after.mtimeMs, checkedAt: new Date().toISOString() };
    checkedBytes += file.bytes;
  }
  record.complete = failed.length === 0 && missing.length === 0;
  if (await statOrNull(dir)) await writeRecord(dir, record);
  return { ok: record.complete, failed, missing };
}

module.exports = {
  TextModelError, modelDir, modelRoot, inspect, downloadModel, deleteModel, removeOtherRevisions, verifyModel, filePathFor,
  requestRow, checkRow, stripQuery, parseContentRange, RECORD_FILE, REQUEST_TEXT
};
