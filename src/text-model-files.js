'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { isSafeRelativePath, validateManifest } = require('./text-model-manifest');
const { TEXT } = require('./text-model-strings');
function checkedPath(dir, relative) {
  if (!isSafeRelativePath(relative)) throw new Error(TEXT.corrupt);
  const target = path.resolve(dir, relative);
  if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error(TEXT.corrupt);
  // Reject links in all existing components, including .part and verification records.
  let at = path.parse(target).root;
  for (const part of target.slice(at.length).split(path.sep)) {
    at = path.join(at, part);
    try { const stat = fs.lstatSync(at); if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink !== 1)) throw new Error(TEXT.corrupt); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return target;
}
async function verifiedBytes(dir, file) {
  const target = checkedPath(dir, file.path);
  let handle;
  try {
    handle = await fsp.open(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const before = await handle.stat();
    if (!before.isFile() || before.size !== file.bytes || before.nlink !== 1) throw new Error(TEXT.corrupt);
    const bytes = Buffer.alloc(file.bytes);
    let offset = 0;
    while (offset < bytes.length) {
      const n = (await handle.read(bytes, offset, bytes.length - offset, offset)).bytesRead;
      if (!n) throw new Error(TEXT.corrupt);
      offset += n;
    }
    const after = await handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || crypto.createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(TEXT.corrupt);
    return bytes;
  } catch (e) {
    if (e.code !== 'ENOENT') await fsp.unlink(target).catch(() => {});
    throw Object.assign(new Error(TEXT.corrupt), { code: e.code === 'ENOENT' ? 'missing' : 'hash-mismatch' });
  } finally { await handle?.close(); }
}
function validateReferences(manifest, contents) {
  const expected = new Map(manifest.files.map(f => [f.path, f]));
  const index = JSON.parse(contents.get('tensor-cache.json'));
  const config = JSON.parse(contents.get('mlc-chat-config.json'));
  if (!Array.isArray(index.records) || !index.records.length || !Array.isArray(config.tokenizer_files)) throw new Error(TEXT.corrupt);
  const seen = new Set();
  for (const r of index.records) {
    if (!/^params_shard_\d+\.bin$/.test(r.dataPath) || seen.has(r.dataPath) || !expected.has(r.dataPath) || r.nbytes !== expected.get(r.dataPath).bytes) throw new Error(TEXT.corrupt);
    seen.add(r.dataPath);
  }
  if (manifest.files.some(f => /^params_shard_/.test(f.path) && !seen.has(f.path))) throw new Error(TEXT.corrupt);
  if (!config.tokenizer_files.includes('tokenizer.json') || config.tokenizer_files.some(f => !isSafeRelativePath(f) || !expected.has(f) || !/^tokenizer[_.]/.test(f))) throw new Error(TEXT.corrupt);
}
async function verifyRelease(dir, manifest, signal) {
  validateManifest(manifest);
  const contents = new Map();
  for (const file of manifest.files) {
    signal?.throwIfAborted();
    const bytes = await verifiedBytes(dir, file);
    if (['tensor-cache.json', 'mlc-chat-config.json', 'SHA256SUMS'].includes(file.path)) contents.set(file.path, bytes.toString('utf8'));
  }
  validateReferences(manifest, contents);
  if (contents.has('SHA256SUMS')) {
    const lines = contents.get('SHA256SUMS').trim().split('\n');
    const expected = manifest.files.filter(f => f.path !== 'SHA256SUMS');
    if (lines.length !== expected.length || new Set(lines.map(l => l.slice(66))).size !== lines.length || !expected.every(f => lines.includes(`${f.sha256}  ${f.path}`))) throw new Error(TEXT.sums);
  }
  return true;
}
module.exports = { checkedPath, verifiedBytes, validateReferences, verifyRelease };
