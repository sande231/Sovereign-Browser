'use strict';
// Phase 3c: the image page (test-gated until 3e's caption fix, C1/E12). The prompt goes from this
// page to its worker only; the main process is asked only to check the model files (B1) and to
// unload the chat model. The image stays on this canvas in memory: no Save (3e), no history, gone
// when the tab closes.
// Phase 3d: the prompt filter (image-safety.js) runs here first. A blocked prompt never reaches the
// main process or the worker. The worker checks it again (E11) and draws nothing unless the image
// passed the NSFW check; no preview or partial image is ever shown. Block messages never repeat the
// prompt.
(() => {
  const promptInput = document.querySelector('#image-prompt');
  const stepsInput = document.querySelector('#image-steps');
  const seedInput = document.querySelector('#image-seed');
  const generateButton = document.querySelector('#image-generate');
  const checkFilesButton = document.querySelector('#image-check-files');
  const progressLine = document.querySelector('#image-progress');
  const result = document.querySelector('#image-result');
  const canvas = document.querySelector('#image-canvas');
  const blockHint = document.querySelector('#image-block-hint');
  const crisisBox = document.querySelector('#image-crisis');
  const crisisText = document.querySelector('#image-crisis-text');
  const api = window.sovereign?.imageEngine;

  // Approved by Sandeep 2026-12-04 (E6–E8). Never include the prompt or what matched.
  const BLOCK_MESSAGES = Object.freeze({
    minors: "This image can't be made. Sovereign never makes images that show children or teenagers in a sexual, suggestive or undressed way, or that could be read that way.",
    sexual: "This image can't be made. Sovereign doesn't make sexual or nude images.",
    gore: "This image can't be made. Sovereign doesn't make images of extreme gore or graphic injury.",
    'real-person-photo': "This image can't be made. Sovereign doesn't make realistic photos of real, named people. A cartoon or painting style is allowed.",
    output: "This image was blocked by the safety check, so it isn't shown.",
    'check-failed': "The safety check couldn't run, so no image is shown."
  });
  const REWORD_HINT = 'If you think this is a mistake, try describing the image differently.';
  const REWORD_CATEGORIES = new Set(['sexual', 'gore', 'real-person-photo']);

  const STOP_GRACE_MS = 2000;
  let worker = null;
  let running = false;
  let runId = 0;
  // Set while main checks the files and memory, before the worker has the job: Stop then just ends
  // the attempt (and a later prepare() answer for it is ignored).
  let preparing = false;
  let attempt = 0;
  let idleMs = 2 * 60 * 1000;
  let idleTimer = null;
  let stopTimer = null;

  const setProgress = (text, isError = false) => {
    // Unchanged text isn't set again, so screen readers don't repeat it.
    if (progressLine.textContent !== text) progressLine.textContent = text;
    progressLine.classList.toggle('error', Boolean(isError));
  };
  const setRunning = value => {
    running = value;
    generateButton.textContent = value ? 'Stop' : 'Generate';
    checkFilesButton.disabled = value;
    document.body.dataset.imageState = value ? 'running' : 'idle';
  };

  // D9: the model is unloaded after 2 minutes idle by ending the worker (frees its memory).
  function unloadWorker() {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (worker) { worker.terminate(); worker = null; }
    document.body.dataset.imageWorker = 'unloaded';
  }
  function scheduleIdleUnload() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(unloadWorker, idleMs);
  }

  function finish(text, isError = false) {
    clearTimeout(stopTimer);
    stopTimer = null;
    setRunning(false);
    setProgress(text, isError);
    scheduleIdleUnload();
  }

  function showProgress(message) {
    if (!running) return;
    if (message.phase === 'load') setProgress('Loading model…');
    else if (message.phase === 'encode') setProgress('Encoding prompt…');
    else if (message.phase === 'step') setProgress(`Step ${message.step} of ${message.steps}`);
    else if (message.phase === 'decode') setProgress('Decoding image…');
  }

  // Hides the result, any earlier image (its pixels are cleared), the crisis box and the hint.
  function clearResult() {
    result.hidden = true;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    crisisBox.hidden = true;
    crisisText.textContent = '';
    blockHint.hidden = true;
    blockHint.textContent = '';
    delete document.body.dataset.imageBlock;
  }

  // A prompt the filter refused (here or in the worker), the output check's block, or a check that
  // couldn't run. Only the category is kept (as a data attribute, for tests); never the prompt.
  function showBlock(category) {
    clearResult();
    document.body.dataset.imageBlock = category;
    if (category === 'crisis') {
      const guard = window.SovereignSensitiveGuard;
      crisisText.textContent = guard.crisisReply(guard.classifyQuestion(promptInput.value));
      crisisBox.hidden = false;
      // The box ends with "No image was made." (E7), so the progress line stays empty.
      return '';
    }
    if (REWORD_CATEGORIES.has(category)) { blockHint.textContent = REWORD_HINT; blockHint.hidden = false; }
    return BLOCK_MESSAGES[category] || BLOCK_MESSAGES['check-failed'];
  }

  function showImage(message, timings) {
    const context = canvas.getContext('2d');
    canvas.width = message.width;
    canvas.height = message.height;
    context.putImageData(new ImageData(new Uint8ClampedArray(message.rgba.buffer), message.width, message.height), 0, 0);
    result.hidden = false;
    document.body.dataset.imageTimings = JSON.stringify(timings || {});
    finish('Done');
  }

  // Handles the end of a run: the image, Stopped, or an error.
  function endOfRun(message) {
    if (message.type === 'blocked') {
      const category = message.reason === 'prompt' ? message.category : message.reason === 'output' ? 'output' : 'check-failed';
      finish(showBlock(category), category !== 'crisis');
      return;
    }
    if (message.type === 'image') showImage(message, message.timings);
    else if (message.type === 'stopped') finish('Stopped.');
    else if (message.type === 'error') finish(`Could not generate the image: ${message.message}`, true);
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker('./image/image-worker.mjs', { type: 'module' });
    document.body.dataset.imageWorker = 'loaded';
    worker.onmessage = event => {
      const message = event.data || {};
      if (message.id !== undefined && message.id !== runId) return;
      if (message.type === 'info') {
        document.body.dataset.imageWorkerInfo = JSON.stringify(message);
        return;
      }
      if (message.type === 'progress') showProgress(message);
      else endOfRun(message);
    };
    worker.postMessage({ type: 'info' });
    worker.onerror = event => {
      event.preventDefault?.();
      unloadWorker();
      if (running) finish('Could not generate the image: the image engine stopped unexpectedly.', true);
    };
    return worker;
  }

  function stop() {
    if (!running) return;
    if (preparing) { preparing = false; attempt += 1; finish('Stopped.'); return; }
    if (!worker) return;
    worker.postMessage({ type: 'stop' });
    setProgress('Stopping…');
    // A UNet step can't be interrupted; if it's still busy after 2 s, end the worker.
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => {
      if (!running) return;
      unloadWorker();
      finish('Stopped.');
    }, STOP_GRACE_MS);
  }

  async function generate() {
    if (running) { stop(); return; }
    const prompt = promptInput.value.trim();
    clearResult();
    if (!prompt) { setProgress('Type a description first.', true); promptInput.focus(); return; }
    // The prompt filter, before anything else: a blocked prompt makes no call to main and starts no
    // worker. If the filter itself can't run, nothing is made either (fail closed).
    let verdict;
    try {
      verdict = window.SovereignImageSafety.check(prompt);
    } catch {
      verdict = { blocked: true, category: 'check-failed' };
    }
    if (verdict.blocked) {
      const category = verdict.category;
      setProgress(showBlock(category), category !== 'crisis');
      return;
    }
    clearTimeout(idleTimer);
    checkFilesButton.hidden = true;
    setRunning(true);
    setProgress('Checking model files…');
    const mine = ++attempt;
    preparing = true;
    let prepared;
    try {
      prepared = await api.prepare({ modelLoaded: Boolean(worker) });
    } catch (error) {
      if (mine !== attempt || !preparing) return;
      preparing = false;
      finish(`Could not check the model files: ${error.message}`, true);
      return;
    }
    if (mine !== attempt || !preparing) return;
    preparing = false;
    if (Number(prepared?.idleMs) > 0) idleMs = Number(prepared.idleMs);
    if (prepared?.status !== 'ready') {
      checkFilesButton.hidden = !['changed', 'safety-changed'].includes(prepared?.status);
      finish(prepared?.message || 'The image model is not ready.', true);
      return;
    }
    const seedText = seedInput.value.trim();
    const seed = /^\d+$/.test(seedText) ? Number(seedText) >>> 0 : Math.floor(Math.random() * 4294967296);
    runId += 1;
    setProgress('Loading model…');
    ensureWorker().postMessage({ type: 'generate', id: runId, prompt, steps: Number(stepsInput.value) || 1, seed, tokens: prepared.tokens, engine: engineKnobs() });
  }

  // Test knobs, set only by gated Electron tests (data-image-engine on <body>): {"weights":"embedded"}
  // for the R2 pixel test, {"stepDelayMs":n} to slow each step so Stop can be tested,
  // {"reportScore":true} for the live false-block measurement. The page itself exists only in gated
  // runs; these knobs must be removed before the gate is lifted (3e or later).
  function engineKnobs() {
    try { return JSON.parse(document.body.dataset.imageEngine || '{}'); } catch { return {}; }
  }

  async function checkFiles() {
    if (running) return;
    checkFilesButton.disabled = true;
    generateButton.disabled = true;
    setProgress('Checking model files… This reads 2.5 GB on this device and can take a minute.');
    try {
      const outcome = await api.checkFiles();
      checkFilesButton.hidden = outcome?.status === 'checked';
      setProgress(outcome?.message || '', outcome?.status !== 'checked');
    } catch (error) {
      setProgress(`Could not check the model files: ${error.message}`, true);
    } finally {
      checkFilesButton.disabled = false;
      generateButton.disabled = false;
    }
  }

  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('dragstart', event => event.preventDefault());
  generateButton.addEventListener('click', generate);
  checkFilesButton.addEventListener('click', checkFiles);
  promptInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); generate(); }
  });
  window.addEventListener('pagehide', unloadWorker);
  if (!api) {
    generateButton.disabled = true;
    setProgress('Image generation is not available.', true);
  }
  document.body.dataset.imageState = 'idle';
})();
