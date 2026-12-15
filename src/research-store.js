'use strict';

// Research projects: named lists of sources the user added from Ask AI answers. One JSON file in
// the user-data folder, owned by the main process. No Electron imports, so it can be tested with
// plain Node. Same rules as chat-store.js: atomic write (temp file + rename), user-only file mode,
// validation and size limits on every write, a corrupt file reads as empty and is reported, and
// deleting the last project removes the file.
//
// What is stored per source: title, web address, site or local-knowledge book name, book date,
// and access date. Never the question, the answer, snippets or page text.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeSource } = require('./citation-format');

const FILE_NAME = 'research-projects.json';
const MAX_PROJECTS = 50;
const MAX_ITEMS = 200;
const MAX_NAME = 80;
const MAX_PROJECT_BYTES = 1024 * 1024;

class ResearchStoreError extends Error {
  constructor(code, max) {
    super(code);
    this.code = code;
    if (max !== undefined) this.max = max;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanId(value) {
  return typeof value === 'string' ? value.trim().slice(0, 100) : '';
}

function validIso(value) {
  if (typeof value !== 'string' || value.length > 40) return '';
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : '';
}

// A project name: one line, no control characters. Throws for an empty or too long name.
function cleanName(value) {
  const name = String(typeof value === 'string' ? value : '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) throw new ResearchStoreError('name-required');
  if (name.length > MAX_NAME) throw new ResearchStoreError('name-too-long', MAX_NAME);
  return name;
}

function sanitizeItem(item) {
  if (!isPlainObject(item)) return null;
  const id = cleanId(item.id);
  const entry = normalizeSource(item);
  if (!id || !entry) return null;
  return { id, ...entry, addedAt: validIso(item.addedAt) || entry.accessedAt || new Date(0).toISOString() };
}

// Returns a clean copy of one project, or null if it is not a valid project.
function sanitizeProject(project) {
  if (!isPlainObject(project)) return null;
  const id = cleanId(project.id);
  if (!id) return null;
  let name;
  try {
    name = cleanName(project.name);
  } catch {
    return null;
  }
  const seen = new Set();
  const items = (Array.isArray(project.items) ? project.items : [])
    .map(sanitizeItem)
    .filter(item => item && !seen.has(item.url) && seen.add(item.url))
    .slice(0, MAX_ITEMS);
  const createdAt = validIso(project.createdAt) || new Date(0).toISOString();
  const clean = { id, name, createdAt, updatedAt: validIso(project.updatedAt) || createdAt, items };
  if (Buffer.byteLength(JSON.stringify(clean), 'utf8') > MAX_PROJECT_BYTES) return null;
  return clean;
}

function createResearchStore({ directory, fileName = FILE_NAME, now = () => new Date(), newId = () => crypto.randomUUID() } = {}) {
  if (!directory) throw new Error('createResearchStore needs a directory.');
  const file = path.join(directory, fileName);
  const tempFile = `${file}.tmp`;

  function removeIfPresent(target) {
    try {
      fs.unlinkSync(target);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  // unreadable: a file exists but is not a valid project list (for example cut short by a crash).
  function load() {
    let raw;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { projects: [], unreadable: false };
      throw error;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { projects: [], unreadable: true };
      const projects = parsed.map(sanitizeProject).filter(Boolean);
      return { projects: projects.slice(0, MAX_PROJECTS), unreadable: projects.length !== parsed.length };
    } catch {
      return { projects: [], unreadable: true };
    }
  }

  const read = () => load().projects;

  function write(projects) {
    const clean = projects.slice(0, MAX_PROJECTS);
    if (clean.length === 0) {
      removeIfPresent(file);
      removeIfPresent(tempFile);
      return [];
    }
    fs.mkdirSync(directory, { recursive: true });
    try {
      fs.writeFileSync(tempFile, `${JSON.stringify(clean)}\n`, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tempFile, file);
    } catch (error) {
      // A partial temp file (for example after a full disk) holds project names and addresses.
      try { removeIfPresent(tempFile); } catch { /* the original error matters more */ }
      throw error;
    }
    fs.chmodSync(file, 0o600);
    return clean;
  }

  // Applies change(project) to one project, checks the result and moves it to the top.
  function update(id, change) {
    const projects = read();
    const target = cleanId(id);
    const project = projects.find(item => item.id === target);
    if (!project) throw new ResearchStoreError('project-missing');
    const changed = change({ ...project, items: [...project.items] });
    changed.updatedAt = now().toISOString();
    const clean = sanitizeProject(changed);
    if (!clean) throw new ResearchStoreError('project-full', MAX_ITEMS);
    write([clean, ...projects.filter(item => item.id !== target)]);
    return clean;
  }

  // A leftover temp file can only exist after a crash mid-write.
  removeIfPresent(tempFile);

  return {
    file,
    list: () => read(),
    // hasData is true whenever a project file (or a temp file) is on disk, whatever it holds.
    // A file that exists but can't be read at all (for example no permission) counts as unreadable
    // here, so Delete all stays reachable (Codex review finding 4). list() and every write still throw.
    status() {
      const hasData = fs.existsSync(file) || fs.existsSync(tempFile);
      try {
        const { projects, unreadable } = load();
        return { count: projects.length, unreadable, hasData };
      } catch {
        return { count: 0, unreadable: true, hasData };
      }
    },
    create(name) {
      const clean = cleanName(name);
      const projects = read();
      if (projects.length >= MAX_PROJECTS) throw new ResearchStoreError('too-many-projects', MAX_PROJECTS);
      const stamp = now().toISOString();
      const project = { id: newId(), name: clean, createdAt: stamp, updatedAt: stamp, items: [] };
      write([project, ...projects]);
      return project;
    },
    rename(id, name) {
      const clean = cleanName(name);
      return update(id, project => ({ ...project, name: clean }));
    },
    // Deleting a project deletes its data: the file is rewritten without it, or removed.
    remove(id) {
      const target = cleanId(id);
      const projects = read();
      if (!projects.some(item => item.id === target)) throw new ResearchStoreError('project-missing');
      return write(projects.filter(item => item.id !== target));
    },
    // Adds sources that have a web address; one already in the project is kept as it was.
    // All or nothing: a batch that would pass the limit adds none. Returns the number added.
    addSources(id, sources) {
      let added = 0;
      update(id, project => {
        const known = new Set(project.items.map(item => item.url));
        const stamp = now().toISOString();
        for (const source of Array.isArray(sources) ? sources.slice(0, MAX_ITEMS + 1) : []) {
          // Access date only when the page knew it; never invented from the time of adding.
          const entry = normalizeSource(source);
          if (!entry || known.has(entry.url)) continue;
          known.add(entry.url);
          project.items.push({ id: newId(), ...entry, addedAt: stamp });
          added += 1;
        }
        if (project.items.length > MAX_ITEMS) throw new ResearchStoreError('project-full', MAX_ITEMS);
        return project;
      });
      return added;
    },
    // Deletes every project: the file and any temp file are removed, whatever they hold (an
    // unreadable file too). Returns how many readable projects there were.
    deleteAll() {
      let count = 0;
      try {
        count = read().length;
      } catch {
        // An unreadable file is still removed below.
      }
      removeIfPresent(file);
      removeIfPresent(tempFile);
      return count;
    },
    removeSource(id, itemId) {
      const target = cleanId(itemId);
      return update(id, project => ({ ...project, items: project.items.filter(item => item.id !== target) }));
    }
  };
}

module.exports = {
  FILE_NAME,
  MAX_ITEMS,
  MAX_NAME,
  MAX_PROJECTS,
  MAX_PROJECT_BYTES,
  ResearchStoreError,
  createResearchStore,
  sanitizeProject
};
