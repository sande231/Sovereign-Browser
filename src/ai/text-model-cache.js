'use strict';
const PREFIX = 'sovereign://text-model/';
const DATABASES = ['webllm/model', 'webllm/config', 'webllm/wasm'];
function shouldDelete(url, { base, activeBases = [] } = {}) {
  return typeof url === 'string' && url.startsWith(PREFIX) && (base ? url.startsWith(base) : !activeBases.some(active => url.startsWith(active)));
}
async function clearTextModelCache(options, idb = globalThis.indexedDB) {
  if (!idb) throw new Error('IndexedDB unavailable');
  // Schema is from the locked WebLLM 0.2.85 ArtifactIndexedDBCache. Never touch other keys.
  for (const name of DATABASES) await new Promise((resolve, reject) => {
    const open = idb.open(name, 1);
    open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains('urls')) open.result.createObjectStore('urls', { keyPath: 'url' }); };
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('Cache unavailable'));
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('urls')) { db.close(); reject(new Error('Unexpected cache schema')); return; }
      const tx = db.transaction('urls', 'readwrite');
      const cursor = tx.objectStore('urls').openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        if (shouldDelete(item.key, options)) item.delete();
        item.continue();
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('Cache cleanup failed')); };
    };
  });
}
module.exports = { shouldDelete, clearTextModelCache, DATABASES };
