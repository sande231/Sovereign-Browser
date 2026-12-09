'use strict';
// Phase 3e (D4, F6–F8): the exact wording of the image-generation receipt, as approved by Sandeep
// on 2026-12-06. Pure (no Electron), so it is Node-tested.
// What the page may report is only { outcome, category, steps }; anything else is refused.
// A crisis prompt is recorded as blocked with NO category (Sandeep's F7 change), so no receipt ever
// says that a prompt was about a crisis. Never recorded: the prompt, matched words or names,
// p(nsfw), the seed, the duration, the pixels, or a file name or folder.

const OUTCOMES = new Set(['made', 'blocked', 'stopped', 'error']);
// The 3d categories a receipt may show. 'crisis' is accepted from the page but recorded as null.
const REASONS = Object.freeze({
  minors: 'children or teenagers',
  sexual: 'sexual or nude content',
  gore: 'extreme gore',
  'real-person-photo': 'realistic photo of a named person',
  output: 'image safety check',
  'check-failed': "safety check couldn't run"
});
const ROW_HOST = 'this device';
const SAVE_ROW = 'Saved by you: PNG with the visible "AI-generated" mark and "AI-generated image" metadata – written on this device; file name and folder not recorded; nothing sent';

// Checks what the page sent. Returns the clean record, or throws.
function validateImageRun(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Bad image record.');
  const keys = Object.keys(input);
  if (keys.some(key => !['outcome', 'category', 'steps'].includes(key))) throw new TypeError('Unexpected field in the image record.');
  if (!OUTCOMES.has(input.outcome)) throw new TypeError('Bad outcome.');
  const steps = input.steps;
  if (!Number.isInteger(steps) || steps < 1 || steps > 4) throw new TypeError('Bad steps.');
  let category = input.category === undefined ? null : input.category;
  if (input.outcome === 'blocked') {
    if (category !== null && category !== 'crisis' && !Object.prototype.hasOwnProperty.call(REASONS, category)) throw new TypeError('Bad category.');
    if (category === 'crisis') category = null; // F7: blocked, no category
  } else if (category !== null) {
    throw new TypeError('A category is only recorded for a block.');
  }
  return { outcome: input.outcome, category, steps };
}

const shortRevision = revision => String(revision || '').slice(0, 7);

// versions: { imageRepo, imageRevision, safetyRepo, safetyRevision, filterVersion }
function imageReceiptText(run, { networkCount = 0, versions } = {}) {
  const { outcome, category, steps } = validateImageRun(run);
  const count = Number.isInteger(networkCount) && networkCount >= 0 ? networkCount : 0;
  const reason = category ? REASONS[category] : '';
  const blockedText = reason ? `blocked: ${reason}` : 'blocked';
  const network = `${count} network request${count === 1 ? '' : 's'}`;
  let summary;
  if (count !== 0) summary = `Image generation: ${network} seen`;
  else if (outcome === 'made') summary = `Nothing left this device: image made on this Mac · ${network}`;
  else if (outcome === 'blocked') summary = `Nothing left this device: no image made (${blockedText}) · ${network}`;
  else if (outcome === 'stopped') summary = `Nothing left this device: stopped, no image · ${network}`;
  else summary = `Nothing left this device: no image made (error) · ${network}`;

  // The model ran unless the prompt itself was refused (by the filter, or a crisis reply).
  const promptBlocked = outcome === 'blocked' && category !== 'output' && category !== 'check-failed';
  const rows = [
    `Image model: SD-Turbo (${versions.imageRepo} @ ${shortRevision(versions.imageRevision)}) – ${promptBlocked ? 'not run' : 'ran on this device'}, nothing sent`,
    `Settings: ${steps} step${steps === 1 ? '' : 's'}, 512 × 512`,
    `Safety checks: prompt filter ${versions.filterVersion}, image check ${versions.safetyRepo} @ ${shortRevision(versions.safetyRevision)}`,
    outcome === 'made' ? 'Safety outcome: not blocked'
      : outcome === 'blocked' ? `Safety outcome: ${reason ? `blocked – ${reason}` : 'blocked'}`
        : 'Safety outcome: not reached',
    `Network requests during this generation: ${count}${count === 0 ? ' – nothing sent' : ''}`
  ];
  return { summary, rows };
}

module.exports = { validateImageRun, imageReceiptText, REASONS, SAVE_ROW, ROW_HOST };
