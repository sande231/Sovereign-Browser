'use strict';
const { canceledLoad } = require('./text-model-state');
const { text } = require('./text-model-strings');
const { randomBytes } = require('node:crypto');
const { runtimeRecord } = require('./text-model-manifest');
const { verifyRelease, verifiedBytes } = require('./text-model-files');
// Fresh, single-load URL namespace: WebLLM never sees a previous load's cache keys.
// Capability URLs are issued only to trusted AI renderers; never log these URLs.
function createTextModelRoute({ manifest, dir, now = Date.now }) {
  const grants = new Map();
  const generations = new Map();
  let tail = Promise.resolve();
  const serial = work => { const result = tail.then(work); tail = result.catch(() => {}); return result; };
  function revoke(owner) {
    if (owner === undefined) for (const key of generations.keys()) generations.set(key, generations.get(key) + 1);
    generations.set(owner, (generations.get(owner) || 0) + 1);
    for (const [key, g] of grants) if (owner === undefined || g.owner === owner) grants.delete(key);
  }
  function reserve(owner) { revoke(owner); return generations.get(owner); }
  async function prepare(owner, onRow = () => {}, generation = reserve(owner)) {
    return serial(async () => {
      if (generations.get(owner) !== generation) throw canceledLoad();
      try { await verifyRelease(dir, manifest); }
      catch (error) { if (generations.get(owner) !== generation) throw canceledLoad(); throw error; }
      for (const file of manifest.files) onRow({ category: 'local-check', method: 'CHECK', url: '', whatWasSent: text('checkPassed', { file: file.path, bytes: file.bytes }) });
      if (generations.get(owner) !== generation) throw canceledLoad();
      const token = randomBytes(32).toString('hex');
      const base = `sovereign://text-model/${token}/resolve/${manifest.revision}/`;
      grants.set(token, { owner, expires: now() + 10 * 60 * 1000, base, served: new Set(), onRow });
      return { ...runtimeRecord(manifest, base), activeBases: [...grants.values()].filter(g => now() <= g.expires).map(g => g.base) };
    });
  }
  async function serve(request) {
    return serial(async () => {
      const url = new URL(request.url);
      const token = url.pathname.split('/')[1];
      const grant = grants.get(token);
      const deny = () => new Response(null, { status: 403 });
      if (!grant || now() > grant.expires || request.method !== 'GET' || url.search || url.hash || !url.href.startsWith(grant.base)) return deny();
      const relative = url.href.slice(grant.base.length);
      const file = manifest.files.find(f => f.path === relative);
      if (!file || grant.served.has(relative)) return deny();
      grant.served.add(relative);
      try {
        const bytes = await verifiedBytes(dir, file);
        if (grants.get(token) !== grant) return deny();
        grant.onRow({ category: 'local-check', method: 'CHECK', url: '', whatWasSent: text('checkPassed', { file: file.path, bytes: file.bytes }) });
        return new Response(bytes, { headers: { 'Content-Type': relative.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } });
      } catch { grant.onRow({ category: 'local-check', method: 'CHECK', url: '', whatWasSent: text('checkFailed', { file: file.path }) }); revoke(grant.owner); return new Response(null, { status: 409 }); }
    });
  }
  return { prepare, serve, revoke, reserve };
}
module.exports = { createTextModelRoute };
