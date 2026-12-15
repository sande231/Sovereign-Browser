// Ask AI: research projects panel and citation controls under each answer's sources.
// Projects live in the main process (research-store.js); this page only shows them and sends
// the user's actions. Citations are formatted here (citation-format.js). No network: Copy uses the
// existing clipboard IPC and Save writes a file the user picks.
(function attachResearchUi(global) {
  'use strict';
  const S = global.SovereignResearchStrings;
  const C = global.SovereignCitationFormat;
  const api = global.sovereign?.research;
  const MAX_COPY_CHARS = 50000; // The clipboard IPC keeps at most this many characters.
  const MAX_NAME = 80; // research-store.js MAX_NAME

  let projects = [];
  let unreadable = false;
  let hasData = false;
  let panelOpen = false;
  let format = 'apa';
  let targetProjectId = '';
  let renamingId = '';
  let renameDraft = '';
  let createDraft = '';
  let confirmingId = '';
  // Panel re-renders rebuild its controls; this keeps keyboard focus on the same control (or the
  // one an action moves it to). Keys look like "kind:projectId[:itemId]".
  let pendingFocus = '';
  const toolRows = new Set();

  const statusLine = document.querySelector('#chat-status');
  const panel = document.querySelector('#research-panel');
  const headerActions = document.querySelector('.header-actions');

  function setStatus(message, isError = false) {
    if (!statusLine) return;
    statusLine.textContent = message || '';
    statusLine.classList.toggle('error', Boolean(isError));
  }

  function errorText(result) {
    const texts = {
      'name-required': S.nameRequired,
      'name-too-long': S.nameTooLong(result.max),
      'too-many-projects': S.tooManyProjects(result.max),
      'project-full': S.projectFull(result.max),
      'project-missing': S.projectMissing,
      'save-failed': S.saveFailed,
      'add-unavailable': S.addUnavailable
    };
    return texts[result.code] || S.actionFailed;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, onClick, className = 'secondary-action compact-action', focusKey = '') {
    const node = element('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    if (focusKey) node.dataset.focus = focusKey;
    return node;
  }

  function moveFocusAfterRender(key) {
    pendingFocus = key;
    render();
  }

  function formatSelect(focusKey = '') {
    const select = element('select', 'research-select research-format');
    if (focusKey) select.dataset.focus = focusKey;
    select.setAttribute('aria-label', S.citeLabel);
    for (const [value, info] of Object.entries(C.FORMATS)) {
      const option = element('option', '', info.label);
      option.value = value;
      select.append(option);
    }
    select.value = format;
    select.addEventListener('change', () => {
      format = select.value;
      for (const other of document.querySelectorAll('.research-format')) other.value = format;
    });
    return select;
  }

  async function run(action, success) {
    try {
      const result = await action();
      if (result && result.ok === false && result.code) {
        if (result.projects) apply(result);
        setStatus(errorText(result), true);
        return null;
      }
      if (result?.projects) apply(result);
      if (success) setStatus(typeof success === 'function' ? success(result) : success);
      return result || {};
    } catch {
      setStatus(S.actionFailed, true);
      return null;
    }
  }

  async function copyCitations(entries) {
    const text = C.formatCitations(entries, format);
    if (!text) {
      setStatus(S.nothingToCite, true);
      return;
    }
    if (text.length > MAX_COPY_CHARS) {
      setStatus(S.tooLongToCopy, true);
      return;
    }
    await run(() => global.sovereign.copyText(text), S.copied(C.citableSources(entries).length));
  }

  // Address, title and access date of each source: main uses them only to pick its own copy, and
  // refuses a title it never returned (Codex review 2, finding 4). No other field is sent.
  const sourceKeys = entries => C.citableSources(entries).map(entry => ({ url: entry.url, title: entry.title, accessedAt: entry.accessedAt }));

  // target: { projectId } or { chatId }. Main formats the file from its own copy of these sources
  // (Codex review blocker 2).
  async function saveCitations(entries, target) {
    const text = C.formatCitations(entries, format);
    if (!text) {
      setStatus(S.nothingToCite, true);
      return;
    }
    await run(() => api.saveCitations(format, sourceKeys(entries), target), result => (result?.ok ? S.savedFile : ''));
  }

  function citeControls(getEntries, projectId = '', chatId = '') {
    const key = kind => (projectId ? `${kind}:${projectId}` : '');
    const target = projectId ? { projectId } : { chatId };
    const wrap = element('div', 'research-cite');
    wrap.append(
      element('span', 'research-label', S.citeLabel),
      formatSelect(key('format')),
      button(S.copyCitations, () => copyCitations(getEntries()), 'secondary-action compact-action research-copy', key('copy')),
      button(S.saveCitations, () => saveCitations(getEntries(), target), 'secondary-action compact-action research-save', key('save'))
    );
    return wrap;
  }

  // ---- Under an answer's sources ----

  function fillProjectSelect(select, addButton) {
    select.textContent = '';
    if (!projects.length) {
      const option = element('option', '', S.noProjectsOption);
      option.value = '';
      select.append(option);
    }
    for (const project of projects) {
      const option = element('option', '', project.name);
      option.value = project.id;
      select.append(option);
    }
    if (!projects.some(project => project.id === targetProjectId)) targetProjectId = projects[0]?.id || '';
    select.value = targetProjectId;
    select.disabled = !projects.length;
    addButton.disabled = !projects.length;
  }

  // sources: the answer's sources; access date = when its web sources were retrieved. When the
  // page doesn't know that (local-only answers, older chats), no access date is given.
  // options.allowAdd: false in a conversation that showed a crisis reply (then only Cite is shown).
  function renderSourceTools(container, sources, message, options = {}) {
    if (!api || !C.citableSources(sources).length) return;
    for (const old of [...toolRows]) if (!old.select.isConnected) toolRows.delete(old);
    const entries = () => C.citableSources(sources, message?.retrievedAt || '');
    const chatId = typeof options.chatId === 'string' ? options.chatId : '';
    const row = element('div', 'research-tools');
    row.append(citeControls(entries, '', chatId));
    if (options.allowAdd !== false) {
      const select = element('select', 'research-select research-target');
      select.setAttribute('aria-label', S.projectPickerLabel);
      select.addEventListener('change', () => { targetProjectId = select.value; });
      const add = button(S.addToProject, async () => {
        const project = projects.find(item => item.id === select.value);
        if (!project) return;
        // Main adds its own record of these sources, never the page's fields (Codex review blockers 1–2).
        await run(() => api.addSources(project.id, sourceKeys(entries()), chatId), result => S.added(result.result, project.name));
      }, 'secondary-action compact-action research-add');
      fillProjectSelect(select, add);
      toolRows.add({ select, add });
      row.append(element('span', 'research-label', S.projectPickerLabel), select, add);
    }
    container.append(row);
  }

  function refreshToolRows() {
    for (const row of [...toolRows]) {
      if (!row.select.isConnected) toolRows.delete(row);
      else fillProjectSelect(row.select, row.add);
    }
  }

  // ---- Projects panel ----

  function projectHead(project) {
    const head = element('div', 'research-project-head');
    const id = project.id;
    if (renamingId === id) {
      const input = element('input', 'research-input research-rename-input');
      input.type = 'text';
      input.value = renameDraft;
      input.maxLength = MAX_NAME;
      input.dataset.focus = `rename-input:${id}`;
      input.setAttribute('aria-label', S.renameLabel(project.name));
      input.addEventListener('input', () => { renameDraft = input.value; });
      const finish = () => { renamingId = ''; moveFocusAfterRender(`rename:${id}`); };
      const saveRename = async () => {
        if (await run(() => api.rename(id, input.value), result => S.renamed(projectName(result.result)))) finish();
      };
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') saveRename();
        if (event.key === 'Escape') finish();
      });
      head.append(input,
        button(S.save, saveRename, 'secondary-action compact-action research-rename-save', `rename-save:${id}`),
        button(S.cancel, finish, 'secondary-action compact-action', `rename-cancel:${id}`));
      return head;
    }
    const title = element('span', 'research-project-name', project.name);
    const count = element('span', 'research-project-count', S.sourceCount(project.items.length));
    head.append(title, count);
    if (confirmingId === id) {
      head.append(
        button(S.confirmDelete, async () => {
          confirmingId = '';
          pendingFocus = 'create-input';
          await run(() => api.remove(id), S.deleted(project.name));
          moveFocusAfterRender(pendingFocus || 'create-input');
        }, 'secondary-action compact-action research-confirm-delete', `confirm:${id}`),
        button(S.cancel, () => { confirmingId = ''; moveFocusAfterRender(`delete:${id}`); }, 'secondary-action compact-action', `confirm-cancel:${id}`)
      );
    } else {
      const rename = button(S.rename, () => {
        renamingId = id;
        renameDraft = project.name;
        confirmingId = '';
        moveFocusAfterRender(`rename-input:${id}`);
      }, 'secondary-action compact-action research-rename', `rename:${id}`);
      rename.setAttribute('aria-label', S.renameLabel(project.name));
      const remove = button(S.deleteProject, () => {
        confirmingId = id;
        renamingId = '';
        moveFocusAfterRender(`confirm:${id}`);
      }, 'secondary-action compact-action research-delete', `delete:${id}`);
      remove.setAttribute('aria-label', S.deleteLabel(project.name));
      head.append(rename, remove);
    }
    return head;
  }

  function projectName(id) {
    return projects.find(project => project.id === id)?.name || '';
  }

  function projectCard(project) {
    const card = element('article', 'research-project');
    card.dataset.projectId = project.id;
    card.append(projectHead(project));
    if (!project.items.length) {
      card.append(element('p', 'research-empty', S.emptyProject));
      return card;
    }
    card.append(citeControls(() => project.items, project.id));
    const list = element('ul', 'research-items');
    for (const item of project.items) {
      const row = element('li', 'research-item');
      const open = button(item.title || item.url, () => global.sovereign.newTab(item.url), 'research-item-title', `open:${project.id}:${item.id}`);
      open.title = item.url;
      const where = element('span', 'research-item-site', item.origin === 'local' ? (item.bookTitle || '') : (item.siteName || ''));
      const remove = button(S.removeSource, () => {
        // Focus moves to the next source's Remove, or to the project's Rename.
        const next = project.items[project.items.indexOf(item) + 1] || project.items[project.items.indexOf(item) - 1];
        pendingFocus = next ? `remove:${project.id}:${next.id}` : `rename:${project.id}`;
        return run(() => api.removeSource(project.id, item.id));
      }, 'secondary-action compact-action research-remove', `remove:${project.id}:${item.id}`);
      remove.setAttribute('aria-label', S.removeSourceLabel(item.title || item.url));
      row.append(open, where, remove);
      list.append(row);
    }
    card.append(list);
    return card;
  }

  function restoreFocus(key) {
    if (!key) return;
    const find = wanted => [...panel.querySelectorAll('[data-focus]')].find(node => node.dataset.focus === wanted);
    const projectId = key.split(':')[1];
    const target = find(key) || (projectId && find(`rename:${projectId}`)) || find('create-input');
    target?.focus();
  }

  function render() {
    if (!panel) return;
    // Only move focus when it was in the panel or an action asked for it: a broadcast from another
    // tab must not pull focus away from the question box.
    const active = document.activeElement;
    const focusKey = pendingFocus || (panel.contains(active) ? active?.dataset?.focus || '' : '');
    // Keep the caret and selection of the field being edited (Codex review finding 6).
    const selection = active?.tagName === 'INPUT' && panel.contains(active) && active.dataset.focus === focusKey
      ? { start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection || 'none' }
      : null;
    pendingFocus = '';
    panel.hidden = !panelOpen;
    toggle?.setAttribute('aria-expanded', String(panelOpen));
    if (!panelOpen) return;
    panel.textContent = '';
    const head = element('div', 'research-panel-head');
    head.append(element('h2', 'section-title research-heading', S.projectsTitle), element('p', 'research-help', S.projectsHelp));
    const form = element('form', 'research-create');
    const input = element('input', 'research-input research-name-input');
    input.type = 'text';
    input.maxLength = MAX_NAME;
    input.value = createDraft;
    input.placeholder = S.newProjectPlaceholder;
    input.dataset.focus = 'create-input';
    input.setAttribute('aria-label', S.newProjectPlaceholder);
    input.addEventListener('input', () => { createDraft = input.value; });
    const create = element('button', 'primary-action compact-action research-create-button', S.createProject);
    create.type = 'submit';
    create.dataset.focus = 'create';
    form.append(input, create);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      pendingFocus = 'create-input';
      if (await run(() => api.create(input.value), result => S.created(projectName(result.result)))) {
        createDraft = '';
        moveFocusAfterRender('create-input');
      }
    });
    panel.append(head, form);
    if (unreadable) panel.append(element('p', 'research-notice', S.unreadableProjects));
    if (hasData || projects.length) {
      panel.append(button(S.deleteAllProjects, async () => {
        pendingFocus = 'create-input';
        const result = await run(() => api.removeAll(), value => (value?.ok ? S.deletedAll(value.deleted) : ''));
        if (result && result.canceled) moveFocusAfterRender('delete-all');
      }, 'secondary-action compact-action research-delete-all', 'delete-all'));
    }
    if (!projects.length) panel.append(element('p', 'research-empty', S.emptyProjects));
    const list = element('div', 'research-list');
    for (const project of projects) list.append(projectCard(project));
    panel.append(list);
    if (focusKey) {
      restoreFocus(focusKey);
      const field = document.activeElement;
      if (field?.tagName === 'INPUT') {
        const length = field.value.length;
        if (selection && field.dataset.focus === focusKey && Number.isInteger(selection.start)) {
          field.setSelectionRange(Math.min(selection.start, length), Math.min(selection.end ?? selection.start, length), selection.direction);
        } else {
          field.setSelectionRange(length, length);
        }
      }
    }
  }

  function apply(snapshot) {
    projects = Array.isArray(snapshot?.projects) ? snapshot.projects : [];
    unreadable = snapshot?.unreadable === true;
    hasData = snapshot?.hasData === true;
    if (!projects.some(project => project.id === renamingId)) renamingId = '';
    if (!projects.some(project => project.id === confirmingId)) confirmingId = '';
    refreshToolRows();
    render();
  }

  let toggle = null;
  if (api && panel && headerActions) {
    toggle = button(S.projectsButton, () => {
      panelOpen = !panelOpen;
      render();
    }, 'secondary-action compact-action research-toggle');
    toggle.id = 'research-toggle';
    toggle.setAttribute('aria-controls', 'research-panel');
    toggle.setAttribute('aria-expanded', 'false');
    panel.setAttribute('aria-label', S.projectsPanelLabel);
    headerActions.insertBefore(toggle, headerActions.lastElementChild);
    api.onChanged(apply);
    api.list().then(apply).catch(() => setStatus(S.actionFailed, true));
  }

  global.SovereignResearchUI = { renderSourceTools };
})(window);
