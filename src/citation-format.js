// Citation export: APA 7 (web page form), BibTeX and RIS, built locally from the metadata a shown
// source already has (title, web address, local-knowledge book and date, access date). No network
// and no lookups: missing fields are left out, never guessed. Works in the Ask AI page
// (window.SovereignCitationFormat) and in Node (require), so it can be tested without Electron.
(function attachCitationFormat(global) {
  'use strict';
  const S = typeof module !== 'undefined' && module.exports ? require('./research-strings') : global.SovereignResearchStrings;

  const FORMATS = Object.freeze({
    apa: Object.freeze({ extension: 'txt', label: S.formatApa, filter: S.fileFilterApa }),
    bibtex: Object.freeze({ extension: 'bib', label: S.formatBibtex, filter: S.fileFilterBibtex }),
    ris: Object.freeze({ extension: 'ris', label: S.formatRis, filter: S.fileFilterRis })
  });
  const MAX_TITLE = 500;
  const MAX_NAME = 200;
  const MAX_URL = 2048;
  const BOOK_DATE = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/;

  // One line of plain text: no control characters, single spaces.
  function cleanText(value, max) {
    return String(typeof value === 'string' ? value : '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  function webUrl(value) {
    if (typeof value !== 'string' || !value || value.length > MAX_URL) return '';
    try {
      const parsed = new URL(value);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return '';
      return parsed.href;
    } catch {
      return '';
    }
  }

  function hostName(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  function validIso(value) {
    if (typeof value !== 'string' || value.length > 40) return '';
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : '';
  }

  // The fields a citation (and a saved project item) may use, from a shown source or a saved item.
  // Returns null for a source without a web address, and for any uploaded file even if it has one
  // (Codex review finding 2): a file has no published location to cite, and its name stays out of
  // projects. Also null for an offline-library source with neither a title nor a book name: its only
  // other field is a local address, which is never cited (finding 3).
  function normalizeSource(source, fallbackAccessedAt = '') {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
    if (source.evidenceMode === 'file' || source.origin === 'file' || (typeof source.fileName === 'string' && source.fileName.trim())) return null;
    const url = webUrl(source.url);
    if (!url) return null;
    const local = source.origin === 'local';
    let title = cleanText(source.title, MAX_TITLE);
    if (title === url || title === source.url) title = '';
    const entry = {
      title,
      url,
      origin: local ? 'local' : 'web',
      accessedAt: validIso(source.accessedAt) || validIso(fallbackAccessedAt)
    };
    if (local) {
      const bookTitle = cleanText(source.bookTitle || source.book, MAX_NAME);
      const bookDate = cleanText(source.bookDate, 10);
      if (bookTitle) entry.bookTitle = bookTitle;
      if (BOOK_DATE.test(bookDate)) entry.bookDate = bookDate;
      if (!entry.title && !entry.bookTitle) return null;
    } else {
      const siteName = hostName(url);
      if (siteName) entry.siteName = siteName;
    }
    return entry;
  }

  function citableSources(sources, fallbackAccessedAt = '') {
    const seen = new Set();
    const list = [];
    for (const source of Array.isArray(sources) ? sources : []) {
      const entry = normalizeSource(source, fallbackAccessedAt);
      if (entry && !seen.has(entry.url)) {
        seen.add(entry.url);
        list.push(entry);
      }
    }
    return list;
  }

  // Calendar date in the user's time zone, as the user saw it.
  function dateParts(iso) {
    const time = Date.parse(iso || '');
    if (!Number.isFinite(time)) return null;
    const date = new Date(time);
    return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
  }
  const pad = number => String(number).padStart(2, '0');
  const isoDay = parts => `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;

  function endSentence(text) {
    return /[.!?]$/.test(text) ? text : `${text}.`;
  }

  // APA 7, web page with no author and no date: the title takes the author position. Without a
  // title the host name leads (APA would use a bracketed description; nothing is invented here).
  // Plain text cannot show APA's italics.
  function apaEntry(entry) {
    // A local entry never leads with its address (a loopback URL); normalizeSource keeps only local
    // entries that have a title or a book name.
    const lead = entry.origin === 'local' ? (entry.title || entry.bookTitle) : (entry.title || entry.siteName || entry.url);
    if (!lead) return '';
    const parts = [endSentence(lead), `(${S.apaNoDate}).`];
    if (entry.origin === 'local') {
      if (entry.bookTitle && entry.bookTitle !== lead) parts.push(endSentence(entry.bookTitle));
      parts.push(endSentence(S.offlineCopy(entry.bookDate || '')));
      return parts.join(' ');
    }
    if (entry.siteName && entry.siteName !== lead) parts.push(endSentence(entry.siteName));
    const accessed = dateParts(entry.accessedAt);
    parts.push(accessed
      ? S.apaRetrieved(`${S.months[accessed.month - 1]} ${accessed.day}, ${accessed.year}`, entry.url)
      : entry.url);
    return parts.join(' ');
  }

  function formatApa(entries) {
    // APA reference lists are in alphabetical order.
    return entries.map(apaEntry).filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
      .join('\n');
  }

  const BIBTEX_SPECIAL = {
    '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '%': '\\%', '&': '\\&', '$': '\\$',
    '#': '\\#', '_': '\\_', '^': '\\^{}', '~': '\\~{}'
  };
  function bibtexText(value) {
    return String(value).replace(/[\\{}%&$#_^~]/g, char => BIBTEX_SPECIAL[char]);
  }
  // A URL keeps its characters; only those that would break the braced field are encoded.
  function bibtexUrl(value) {
    return String(value).replace(/[{}\\\s]/g, char => encodeURIComponent(char));
  }

  function keyWord(value) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .find(word => word.length > 2 && !['the', 'and', 'www'].includes(word)) || '';
  }

  function bibtexKey(entry, used) {
    const site = entry.origin === 'local' ? entry.bookTitle : (entry.siteName || '').split('.').slice(-2, -1)[0];
    const base = [keyWord(site), keyWord(entry.title)].filter(Boolean).join('_') || 'source';
    let key = base;
    for (let index = 2; used.has(key); index += 1) key = `${base}_${index}`;
    used.add(key);
    return key;
  }

  function bibtexEntry(entry, used) {
    const fields = [];
    const accessed = dateParts(entry.accessedAt);
    if (entry.title) fields.push(['title', `{${bibtexText(entry.title)}}`]);
    if (entry.origin === 'local') {
      if (entry.bookTitle) fields.push(['howpublished', bibtexText(entry.bookTitle)]);
      const note = [S.offlineCopy(entry.bookDate || '')];
      if (accessed) note.push(S.accessed(isoDay(accessed)));
      fields.push(['note', bibtexText(note.join('. '))]);
    } else {
      if (entry.siteName) fields.push(['howpublished', bibtexText(entry.siteName)]);
      fields.push(['url', bibtexUrl(entry.url)]);
      // The access date once, as biblatex's urldate (a note as well would print it twice).
      if (accessed) fields.push(['urldate', isoDay(accessed)]);
    }
    return `@misc{${bibtexKey(entry, used)},\n${fields.map(([name, value]) => `  ${name} = {${value}}`).join(',\n')}\n}`;
  }

  function formatBibtex(entries) {
    const used = new Set();
    return entries.map(entry => bibtexEntry(entry, used)).join('\n\n');
  }

  // RIS: one "TAG  - value" per line (CRLF), every value on one line, ER closes the record.
  function risLine(tag, value) {
    return `${tag}  - ${cleanText(value, 4000)}`;
  }

  function risEntry(entry) {
    const lines = [risLine('TY', 'ELEC')];
    if (entry.title) lines.push(risLine('TI', entry.title));
    const container = entry.origin === 'local' ? entry.bookTitle : entry.siteName;
    if (container) lines.push(risLine('T2', container));
    if (entry.origin !== 'local') lines.push(risLine('UR', entry.url));
    const accessed = dateParts(entry.accessedAt);
    if (accessed) lines.push(risLine('Y2', `${accessed.year}/${pad(accessed.month)}/${pad(accessed.day)}/`));
    if (entry.origin === 'local') lines.push(risLine('N1', endSentence(S.offlineCopy(entry.bookDate || ''))));
    lines.push('ER  - ');
    return lines.join('\r\n');
  }

  function formatRis(entries) {
    return entries.map(risEntry).join('\r\n\r\n');
  }

  // entries: from citableSources() or saved project items (normalized again here).
  function formatCitations(entries, format) {
    const clean = citableSources(entries);
    if (!clean.length) return '';
    if (format === 'bibtex') return `${formatBibtex(clean)}\n`;
    if (format === 'ris') return `${formatRis(clean)}\r\n`;
    if (format === 'apa') return `${formatApa(clean)}\n`;
    throw new Error(`Unknown citation format: ${format}`);
  }

  const api = { FORMATS, citableSources, formatCitations, normalizeSource, webUrl, bibtexText, bibtexUrl };
  global.SovereignCitationFormat = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
