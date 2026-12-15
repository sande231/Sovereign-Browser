'use strict';

// Where the sources in "Add to project" and "Save citations" come from (Codex reviews 1 and 2,
// 2026-12-15). Main records the citation fields of every source it returns to an Ask AI tab, per
// chat, and builds project items and citation files from that record only. The page names a chat
// and, for each source, the address, title and access date it shows; main uses them only to pick
// which of its own copies is meant. A title main never returned for that address is refused.
// A reopened saved chat's sources come from main's own copy, written into the saved-chats file when
// the chat was saved (researchSources, see researchSourcesForChat); the page's saved fields are
// never read.
//
// Bounded per tab: MAX_SERVED_SOURCES_PER_TAB copies in all, at most MAX_VERSIONS_PER_SOURCE per
// chat and address; the oldest drop out first. Asking for one that dropped out, or one main never
// returned, refuses the whole request: nothing is added or saved in part. Chat IDs longer than
// MAX_CHAT_ID characters are refused, not shortened, so two chats can't share a record.
// No Electron imports, so this can be tested with plain Node.
const citationFormat = require('./citation-format');

const MAX_SERVED_SOURCES_PER_TAB = 2000;
const MAX_VERSIONS_PER_SOURCE = 4;
const MAX_CHAT_ID = 100;
// The same fields served again within this time are the same copy (a search, then reading the page).
const SAME_COPY_MS = 60 * 60 * 1000;

const chatIdOf = value => (typeof value === 'string' && value && value.length <= MAX_CHAT_ID ? value : '');

// Main's own copy of one source's citation fields, or null if it can't be cited.
function servedEntry(item, origin, accessedAt) {
  if (!item || typeof item !== 'object') return null;
  return citationFormat.normalizeSource({
    title: item.title,
    url: item.url,
    origin: origin === 'local' ? 'local' : 'web',
    bookTitle: item.bookTitle,
    book: item.book,
    bookDate: item.bookDate,
    accessedAt
  });
}

// A saved copy, checked again: origin and fields as main wrote them, or null.
function storedEntry(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  return citationFormat.normalizeSource({
    title: item.title,
    url: item.url,
    origin: item.origin,
    evidenceMode: item.evidenceMode,
    fileName: item.fileName,
    bookTitle: item.bookTitle,
    bookDate: item.bookDate,
    accessedAt: item.accessedAt
  });
}

const sameFields = (a, b) => a.title === b.title && a.origin === b.origin &&
  (a.bookTitle || '') === (b.bookTitle || '') && (a.bookDate || '') === (b.bookDate || '');

// Of the copies of one address, the one with the page's title and the access date nearest the
// page's (the newest if the page gives none). Null if no copy has that title.
function pickVersion(versions, wanted) {
  let best = null;
  let bestGap = Infinity;
  const at = Date.parse(wanted.accessedAt || '');
  for (const version of versions || []) {
    if (version.title !== wanted.title) continue;
    const gap = Number.isFinite(at) ? Math.abs(Date.parse(version.accessedAt) - at) : -Date.parse(version.accessedAt);
    if (best === null || gap <= bestGap) {
      best = version;
      bestGap = gap;
    }
  }
  return best;
}

function createServedSources({ maxPerTab = MAX_SERVED_SOURCES_PER_TAB, maxVersions = MAX_VERSIONS_PER_SOURCE, now = () => new Date() } = {}) {
  // tabId -> { byKey: Map(`${chat}\n${url}` -> copies, oldest first), order: Set of { key, entry } }
  const byTab = new Map();

  function drop(served, record) {
    served.order.delete(record);
    const versions = served.byKey.get(record.key);
    if (!versions) return;
    const index = versions.indexOf(record.entry);
    if (index >= 0) versions.splice(index, 1);
    if (!versions.length) served.byKey.delete(record.key);
  }

  // items: results or read pages main is returning to tab tabId for chat chatId.
  function note(tabId, chatId, items, origin) {
    const chat = chatIdOf(chatId);
    if (!chat || typeof tabId !== 'number' || !Array.isArray(items)) return 0;
    let served = byTab.get(tabId);
    if (!served) {
      served = { byKey: new Map(), order: new Set() };
      byTab.set(tabId, served);
    }
    const servedAt = now().toISOString();
    let count = 0;
    for (const item of items) {
      let entry = servedEntry(item, origin, servedAt);
      if (!entry) continue;
      count++;
      const key = `${chat}\n${entry.url}`;
      const versions = served.byKey.get(key) || [];
      const newest = versions.at(-1);
      // A read page with no title keeps the search result's title, as the page shows it.
      if (newest && !entry.title) entry = { ...entry, title: newest.title };
      if (newest && sameFields(newest, entry) && Date.parse(entry.accessedAt) - Date.parse(newest.accessedAt) < SAME_COPY_MS) continue;
      versions.push(entry);
      served.byKey.set(key, versions);
      served.order.add({ key, entry });
      while (versions.length > maxVersions) drop(served, [...served.order].find(record => record.key === key));
    }
    while (served.order.size > maxPerTab) drop(served, served.order.values().next().value);
    return count;
  }

  // Every copy main holds of this address for this tab's chat, oldest first.
  function versions(tabId, chatId, url) {
    const chat = chatIdOf(chatId);
    return chat ? [...(byTab.get(tabId)?.byKey.get(`${chat}\n${url}`) || [])] : [];
  }

  function get(tabId, chatId, url, wanted = {}) {
    return pickVersion(versions(tabId, chatId, url), { title: '', ...wanted });
  }

  function forget(tabId) {
    byTab.delete(tabId);
  }

  function size(tabId) {
    return byTab.get(tabId)?.order.size || 0;
  }

  return { note, versions, get, forget, size };
}

// What a request names: for each source, { url, title, accessedAt }. Only the address, the title
// (to match one of main's copies) and the access date (to choose between them) are read. Null when
// the list is empty, too long, or holds anything that isn't a web address with a title string.
function requestedSources(list, max) {
  if (!Array.isArray(list) || !list.length || list.length > max) return null;
  const wanted = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.title !== 'string') return null;
    const url = citationFormat.webUrl(item.url);
    if (!url) return null;
    // The title as the page's own citation code cleans it, so the same text compares equal.
    const title = citationFormat.normalizeSource({ url, title: item.title, origin: 'web' })?.title ?? '';
    if (!wanted.some(entry => entry.url === url)) {
      wanted.push({ url, title, accessedAt: typeof item.accessedAt === 'string' ? item.accessedAt : '' });
    }
  }
  return wanted;
}

// A saved chat's sources by address: only main's own copies (message.researchSources). The page's
// "sources" in the file are never read, so a chat saved by an older version has none.
function savedChatSources(chat) {
  const found = new Map();
  for (const message of Array.isArray(chat?.messages) ? chat.messages : []) {
    if (!message || typeof message !== 'object' || message.role !== 'assistant' || !Array.isArray(message.researchSources)) continue;
    for (const item of message.researchSources) {
      const entry = storedEntry(item);
      if (!entry) continue;
      const list = found.get(entry.url) || [];
      if (!list.some(version => sameFields(version, entry) && version.accessedAt === entry.accessedAt)) list.push(entry);
      found.set(entry.url, list);
    }
  }
  return found;
}

// Main's entries for every requested source, or null if any one is unknown (nothing partial).
// served(url): this tab's copies for the chat; saved(): the saved chat's copies (read lazily).
function resolveSources(list, { max, served, saved }) {
  const wanted = requestedSources(list, max);
  if (!wanted) return null;
  let savedMap = null;
  const entries = [];
  for (const source of wanted) {
    let entry = pickVersion(served(source.url), source);
    if (!entry) {
      savedMap ??= saved();
      entry = pickVersion(savedMap.get(source.url), source);
    }
    if (!entry) return null;
    entries.push(entry);
  }
  return entries;
}

// The chat to write to saved-chats.json: a copy in which every message's researchSources is main's
// own. Anything the page put there is removed. Unless blocked (a crisis conversation, Sandeep's S1),
// each answer gets main's copy of the sources it shows, matched by address, title and the answer's
// retrieval time, from this tab's record (served(url)) or the chat's earlier saved copy (previous).
function researchSourcesForChat(chat, { blocked, served, previous }) {
  if (!chat || typeof chat !== 'object' || !Array.isArray(chat.messages)) return chat;
  const earlier = blocked ? new Map() : savedChatSources(previous);
  const messages = chat.messages.map(message => {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return message;
    const { researchSources: _dropped, ...clean } = message;
    if (blocked || clean.role !== 'assistant') return clean;
    const retrievedAt = typeof clean.retrievedAt === 'string' ? clean.retrievedAt : '';
    const own = [];
    for (const shown of citationFormat.citableSources(clean.sources, retrievedAt)) {
      const wanted = { title: shown.title, accessedAt: shown.accessedAt };
      const entry = pickVersion(served(shown.url), wanted) || pickVersion(earlier.get(shown.url), wanted);
      if (entry) own.push(entry);
    }
    if (own.length) clean.researchSources = own;
    return clean;
  });
  return { ...chat, messages };
}

module.exports = {
  MAX_SERVED_SOURCES_PER_TAB,
  MAX_VERSIONS_PER_SOURCE,
  MAX_CHAT_ID,
  chatIdOf,
  createServedSources,
  requestedSources,
  savedChatSources,
  resolveSources,
  researchSourcesForChat
};
