const IGNORED_SCHEMES = new Set(['file:', 'devtools:', 'blob:', 'data:', 'sovereign:']);

function schemeOf(value) {
  try {
    return new URL(String(value || '')).protocol;
  } catch {
    return '';
  }
}

function originFromUrl(value) {
  try {
    const parsed = new URL(String(value || ''));
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

function isHttpUrl(value) {
  const scheme = schemeOf(value);
  return scheme === 'http:' || scheme === 'https:';
}

function isIgnoredRequestUrl(value) {
  return IGNORED_SCHEMES.has(schemeOf(value));
}

function isAppFileUrl(value, appRoot = '') {
  if (schemeOf(value) !== 'file:') {
    return false;
  }
  if (!appRoot) {
    return true;
  }
  try {
    const pathname = decodeURIComponent(new URL(String(value)).pathname);
    return pathname.startsWith(appRoot);
  } catch {
    return false;
  }
}

function isInternalCurrentUrl(value, { allowAppFile = false, appRoot = '' } = {}) {
  const scheme = schemeOf(value);
  return scheme === 'sovereign:' || (allowAppFile && isAppFileUrl(value, appRoot));
}

function requestOriginCandidates(details = {}) {
  return [
    details.initiator,
    details.documentUrl,
    details.frame?.url,
    details.referrer,
    details.originUrl
  ].filter(Boolean);
}

function classifyPrivacyRequest(details = {}, context = {}) {
  if (isIgnoredRequestUrl(details.url)) {
    return { action: 'ignore', reason: 'ignored-scheme' };
  }

  const currentUrl = String(context.currentUrl || '');
  if (context.hasWebContents) {
    if (context.tabKind === 'web' || isHttpUrl(currentUrl)) {
      return { action: 'ignore', reason: 'web-content' };
    }

    const trustedRole = Boolean(context.isUiView || context.isSidebarView || context.isAiView || (context.tabKind && context.tabKind !== 'web'));
    const trustedCurrentUrl = isInternalCurrentUrl(currentUrl, {
      allowAppFile: Boolean(context.isUiView),
      appRoot: context.appRoot
    });
    if (!trustedRole || !trustedCurrentUrl) {
      return { action: 'ignore', reason: 'untrusted-current-url' };
    }

    return context.activeReceiptId
      ? { action: 'receipt', receiptId: context.activeReceiptId, unattributed: false }
      : { action: 'background', unattributed: false };
  }

  const candidates = requestOriginCandidates(details);
  for (const candidate of candidates) {
    const origin = originFromUrl(candidate);
    if (origin && context.openWebOrigins?.has?.(origin)) {
      return { action: 'ignore', reason: 'web-origin' };
    }
    if (isHttpUrl(candidate)) {
      return { action: 'ignore', reason: 'http-origin' };
    }
    if (isInternalCurrentUrl(candidate, { allowAppFile: true, appRoot: context.appRoot })) {
      return { action: 'background', unattributed: false };
    }
  }

  return { action: 'debug-skip', reason: candidates.length === 0 ? 'unattributed' : 'unknown-origin' };
}

function receiptCategoryForAppRequest({ resourceType, tabKind, baseCategory }) {
  return resourceType === 'image' && ['ask', 'search'].includes(tabKind) && baseCategory !== 'model-download'
    ? 'image'
    : baseCategory;
}

function urlKey(url, scope = '') {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) ? `${scope} ${parsed.href}` : '';
  } catch {
    return '';
  }
}

function createUrlReceiptTracker({ maxEntries = 500 } = {}) {
  const entries = new Map();
  const limit = Number.isFinite(maxEntries) ? Math.max(0, Math.floor(maxEntries)) : 500;
  function remember(key, receiptId) {
    if (!key) return;
    entries.delete(key);
    entries.set(key, receiptId);
    while (entries.size > limit) entries.delete(entries.keys().next().value);
  }
  function lookup(key) { return entries.get(key) || ''; }
  return {
    remember,
    lookup,
    forget(key) { entries.delete(key); },
    follow(fromKey, toKey) {
      const receiptId = lookup(fromKey);
      if (receiptId) remember(toKey, receiptId);
      return receiptId;
    }
  };
}

// Phase 2.5d: requests the app makes itself with net.fetch (SearXNG searches) are receipted
// directly by fetchWithReceipt. The web-request observer then sees the same request with no tab
// or initiator. A short-lived mark lets it recognise that duplicate instead of counting it as
// "unattributed". Unmarked requests are still counted. Diagnostics only.
function createReceiptedFetchTracker({ ttlMs = 60000 } = {}) {
  const marks = new Map();
  const keyOf = url => { try { return new URL(String(url)).href; } catch { return ''; } };
  function prune(now) {
    for (const [key, list] of marks) {
      const fresh = list.filter(expiry => expiry > now);
      if (fresh.length) marks.set(key, fresh); else marks.delete(key);
    }
  }
  return {
    mark(url, now = Date.now()) {
      const key = keyOf(url);
      if (!key) return;
      prune(now);
      marks.set(key, [...(marks.get(key) || []), now + ttlMs]);
    },
    consume(url, now = Date.now()) {
      const key = keyOf(url);
      if (!key) return false;
      prune(now);
      const list = marks.get(key);
      if (!list || !list.length) return false;
      list.shift();
      if (list.length) marks.set(key, list); else marks.delete(key);
      return true;
    },
    size() { return [...marks.values()].reduce((sum, list) => sum + list.length, 0); }
  };
}

module.exports = {
  createReceiptedFetchTracker,
  createUrlReceiptTracker,
  urlKey,
  receiptCategoryForAppRequest,
  IGNORED_SCHEMES,
  classifyPrivacyRequest,
  isHttpUrl,
  isInternalCurrentUrl,
  originFromUrl,
  requestOriginCandidates,
  schemeOf
};
