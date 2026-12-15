// Every new user-facing text for research projects and citation export lives here: labels,
// buttons, messages, empty states, errors, save-dialog text, and the words the citation styles
// put into their output. Used by the Ask AI page (window.SovereignResearchStrings) and by the
// main process and Node tests (require).
(function attachResearchStrings(global) {
  'use strict';
  const RESEARCH_STRINGS = Object.freeze({
    // Ask AI header and Projects panel.
    projectsButton: 'Projects',
    projectsPanelLabel: 'Research projects',
    projectsTitle: 'Research projects',
    projectsHelp: 'Projects are stored on this device only. Opening a saved source loads the page, like any link.',
    newProjectPlaceholder: 'Project name',
    createProject: 'Create project',
    emptyProjects: 'No projects yet. Create one, then add sources from an answer.',
    emptyProject: 'No sources yet. Use "Add to project" under an answer.',
    unreadableProjects: "Saved projects couldn't be read. To start again, choose Delete all projects.",
    sourceCount: count => `${count} source${count === 1 ? '' : 's'}`,
    rename: 'Rename',
    renameLabel: name => `Rename ${name}`,
    save: 'Save',
    cancel: 'Cancel',
    deleteProject: 'Delete',
    deleteLabel: name => `Delete ${name}`,
    confirmDelete: 'Delete project and its sources',
    removeSource: 'Remove',
    deleteAllProjects: 'Delete all projects',
    // Confirmation dialog for "Delete all projects" (native dialog, like Clear history for chats).
    deleteAllTitle: 'Research projects',
    deleteAllMessage: count => (count > 0
      ? `Delete all ${count} project${count === 1 ? '' : 's'} and their sources from Sovereign's storage?`
      : "Delete the unreadable project file from Sovereign's storage?"),
    deleteAllDetail: "Citation files you saved, and system backups or snapshots, are not affected.",
    deleteAllConfirm: 'Delete',
    deletedAll: count => (count > 0 ? `Deleted ${count} project${count === 1 ? '' : 's'}.` : 'Deleted the project file.'),
    removeSourceLabel: title => `Remove ${title} from this project`,
    // Note added to Ask AI's Clear history dialog (Sandeep, 2026-12-12: Clear history keeps projects, and
    // must say so). Shown only when a project file exists; count is 0 when that file can't be read.
    // Wording APPROVED by Sandeep 2026-12-13 (gate E for this string only); used by main.js (Clear history only).
    clearHistoryProjectsNote: count => (count > 0
      ? `${count === 1 ? 'Your research project is' : `Your ${count} research projects are`} kept. To delete ${count === 1 ? 'it' : 'them'}, open Projects and choose Delete all projects.`
      : 'Your saved research projects are kept. To delete them, open Projects and choose Delete all projects.'),

    // Citation controls (under an answer and in each project).
    citeLabel: 'Cite as',
    formatApa: 'APA 7',
    formatBibtex: 'BibTeX',
    formatRis: 'RIS',
    copyCitations: 'Copy citations',
    saveCitations: 'Save citations…',
    addToProject: 'Add to project',
    projectPickerLabel: 'Project',
    noProjectsOption: 'Create a project first',

    // Status messages.
    copied: count => `Copied ${count} citation${count === 1 ? '' : 's'}.`,
    savedFile: 'Citations saved.',
    added: (count, name) => `Added ${count} source${count === 1 ? '' : 's'} to ${name}.`,
    nothingToCite: 'These sources have no web address to cite.',
    tooLongToCopy: 'Too many citations to copy at once. Use Save citations instead.',
    created: name => `Created ${name}.`,
    renamed: name => `Renamed to ${name}.`,
    deleted: name => `Deleted ${name} and its sources.`,

    // Errors (shown in the page; thrown by the main process).
    nameRequired: 'Give the project a name.',
    nameTooLong: max => `Project names can be up to ${max} characters.`,
    tooManyProjects: max => `You can keep up to ${max} projects. Delete one to make room.`,
    projectFull: max => `A project can hold up to ${max} sources.`,
    projectMissing: 'That project no longer exists.',
    addUnavailable: "Sources from this conversation can't be added to a project.",
    saveFailed: "Citations couldn't be saved.",
    actionFailed: "That didn't work. Try again.",

    // Native save dialog.
    saveDialogTitle: 'Save citations',
    saveDialogButton: 'Save',
    fileFilterApa: 'Text',
    fileFilterBibtex: 'BibTeX',
    fileFilterRis: 'RIS',

    // Words the citation styles put into their output.
    apaNoDate: 'n.d.',
    apaRetrieved: (date, url) => `Retrieved ${date}, from ${url}`,
    offlineCopy: date => (date ? `Offline copy dated ${date}` : 'Offline copy'),
    accessed: date => `Accessed ${date}`,
    months: Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'])
  });
  global.SovereignResearchStrings = RESEARCH_STRINGS;
  if (typeof module !== 'undefined' && module.exports) module.exports = RESEARCH_STRINGS;
})(typeof window !== 'undefined' ? window : globalThis);
