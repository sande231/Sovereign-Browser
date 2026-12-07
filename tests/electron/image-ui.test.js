// Phase 3e: the image page's label, Save and receipt, end to end with the tiny fixture model.
//   - The caption must-fix (F3): after Done, "AI-generated image", the whole image and its corner
//     mark are inside the view, uncovered, without the test scrolling: at the default window, the
//     minimum window, both with the sidebar open, at 150 % zoom, and after resizing. Control: the
//     old layout (label under the image, no fit) fails the same check at the default size.
//   - Save (D6, D7, F5): the stubbed Save dialog gets the default name in Downloads; the PNG has the
//     mark at the exact box, the fixed metadata, the shown pixels, and no prompt; Cancel writes
//     nothing; Save works Offline and Online with 0 requests; Save is off with no image and after a
//     block; no context menu; Save reachable by keyboard.
//   - Receipt (F6–F9): one per Generate, exact rows, the Save row without a path, shown on the page;
//     a crisis prompt is recorded with no category; a forced request shows up in the count.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeImageFixtureProfile, delay, waitFor, openImagePage } = require('../fixtures/image-fixture-profile');

const fixture = makeImageFixtureProfile('image-ui', { networkMode: 'offline' });
const { app, BaseWindow, Menu, dialog, session, webContents } = require('electron');
const { readPngChunks, decodeOwnPng } = require('../../src/png-write');
const { applyMark, MARK_BOX } = require('../../src/image-mark');
const { SAVE_ROW } = require('../../src/image-receipt');

const CANARY = 'canary-ui-zx77';
const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sovereign-image-ui-saved-'));
const dialogCalls = [];
let dialogAnswer = 'save';
dialog.showSaveDialog = async (...args) => {
  const options = args.length > 1 ? args[1] : args[0];
  dialogCalls.push(options);
  if (dialogAnswer === 'cancel') return { canceled: true, filePath: '' };
  // A typed name without .png whose .png file already exists; the second dialog gets the .png name.
  if (dialogAnswer === 'existing-no-ext') { dialogAnswer = 'existing-then-png'; return { canceled: false, filePath: path.join(saveDir, 'keep') }; }
  if (dialogAnswer === 'existing-then-png') { dialogAnswer = 'save'; return { canceled: false, filePath: options.defaultPath }; }
  return { canceled: false, filePath: path.join(saveDir, `saved-${dialogCalls.length}`) };
};
let popups = 0;
const originalPopup = Menu.prototype.popup;
Menu.prototype.popup = function (...args) { popups += 1; return originalPopup.apply(this, args); };

const sent = [];
const watched = new WeakSet();
function watchSession(ses) {
  if (watched.has(ses)) return;
  watched.add(ses);
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    if (!/^(sovereign|devtools|data|blob|chrome|file):/i.test(details.url)) sent.push(details.url.slice(0, 120));
    callback({});
  });
}
app.on('session-created', watchSession);

async function main() {
  require('../../src/main');
  assert.equal((await fixture.verify()).ok, true);
  await app.whenReady();
  watchSession(session.defaultSession);
  const privacyReceipts = require('../../src/privacy-receipt');
  const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
  await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');
  const ui = code => toolbar.executeJavaScript(code, true);
  const win = BaseWindow.getAllWindows()[0];
  // The default window size (createWindow: 1200 × 820).
  assert.deepEqual(win.getSize(), [1200, 820]);

  openImagePage();
  const page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
  await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'image page ready');
  watchSession(page.session);
  const pg = code => page.executeJavaScript(code, true);
  const imageReceipts = () => privacyReceipts.getReceipts().filter(r => r.type === 'image-generation');

  // Nothing to save yet.
  assert.equal(await pg('document.querySelector("#image-save").disabled'), true);
  assert.equal(await pg('document.querySelector("#image-result").hidden'), true);

  async function generate({ prompt = 'a red lighthouse', steps = 1, seed = 7, engine = {} } = {}) {
    await pg(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify(engine))};
      document.querySelector('#image-prompt').value = ${JSON.stringify(prompt)};
      document.querySelector('#image-steps').value = '${steps}'; document.querySelector('#image-seed').value = '${seed}';
      document.querySelector('#image-generate').click(); true`);
    await delay(50);
    await waitFor(() => pg('document.body.dataset.imageState === "idle"'), `generate ${prompt}`, 60000, 20);
    return pg('document.querySelector("#image-progress").textContent');
  }

  // --- 1. The caption must-fix. ---
  const geometry = () => pg(`(() => {
    const box = e => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
    const label = document.querySelector('#image-result figcaption strong');
    const canvas = document.querySelector('#image-canvas');
    const lb = box(label), cb = box(canvas);
    const scale = (cb.r - cb.l) / 512;
    const hit = document.elementFromPoint((lb.l + lb.r) / 2, (lb.t + lb.b) / 2);
    return { W: innerWidth, H: innerHeight, label: lb, canvas: cb, text: label.textContent, scale,
      mark: { l: cb.l + ${MARK_BOX.x} * scale, t: cb.t + ${MARK_BOX.y} * scale, r: cb.l + ${MARK_BOX.x + MARK_BOX.width} * scale, b: cb.t + ${MARK_BOX.y + MARK_BOX.height} * scale },
      covered: !label.contains(hit), windowScroll: scrollY };
  })()`);
  const inside = (r, g) => r.l >= -0.5 && r.t >= -0.5 && r.r <= g.W + 0.5 && r.b <= g.H + 0.5;
  const checkInView = async label => {
    const g = await geometry();
    assert.equal(g.text, 'AI-generated image', label);
    assert(inside(g.label, g), `${label}: label in view ${JSON.stringify(g)}`);
    assert(inside(g.canvas, g), `${label}: whole image in view ${JSON.stringify(g)}`);
    assert(inside(g.mark, g), `${label}: mark in view ${JSON.stringify(g)}`);
    assert.equal(g.covered, false, `${label}: label not covered`);
    assert.equal(g.windowScroll, 0, `${label}: the test did not scroll`);
    assert(g.scale > 0.25, `${label}: image not collapsed (${g.scale})`);
    assert(Math.abs((g.canvas.r - g.canvas.l) - (g.canvas.b - g.canvas.t)) < 1.5, `${label}: image stays square ${JSON.stringify(g.canvas)}`);
    return g;
  };
  const sizes = [];
  const setSize = async (w, h) => { win.setSize(w, h); await delay(600); };
  const sidebar = async on => {
    const visible = () => ui('document.body.classList.contains("sidebar-open") || null').catch(() => null);
    void visible;
    await ui('window.sovereign.toggleSidebar(); true');
    await delay(800);
    sizes.push(`sidebar ${on ? 'on' : 'off'}`);
  };

  // Control first: the old layout (label under the image, no fit) fails at the default size.
  assert.equal(await generate(), 'Done');
  const navListenersAfterFirst = page.listenerCount('did-start-navigation');
  await pg(`(() => { const f = document.querySelector('#image-result'); const c = document.querySelector('#image-canvas');
    f.append(f.querySelector('figcaption'));
    // A stylesheet rule, so the page's own refit (inline max-height) can't undo the control.
    const rule = document.createElement('style'); rule.id = 'control-old-layout';
    rule.textContent = '#image-canvas { max-height: none !important; width: 100% !important; }';
    document.head.append(rule); return true; })()`);
  await delay(300); // let the page's refit run first
  await pg(`(() => { document.querySelector('main').scrollTop = 0; document.scrollingElement.scrollTop = 0; return true; })()`);
  await delay(200);
  const old = await geometry();
  assert(!inside(old.label, old), `control: the old layout hides the label at the default size ${JSON.stringify(old.label)} H=${old.H}`);
  // Undo the control: label bar back above the image, the page's own sizing back.
  await pg(`(() => { const f = document.querySelector('#image-result'); const c = document.querySelector('#image-canvas');
    f.prepend(f.querySelector('figcaption')); document.querySelector('#control-old-layout').remove(); c.style.width = ''; c.style.maxHeight = ''; return true; })()`);

  const cases = [
    ['default 1200 × 820', async () => setSize(1200, 820)],
    ['minimum 760 × 500', async () => setSize(760, 500)],
    ['minimum with the sidebar', async () => { await sidebar(true); }],
    ['default with the sidebar', async () => setSize(1200, 820)],
    ['default at 150 % zoom', async () => { await sidebar(false); page.setZoomFactor(1.5); await delay(600); }]
  ];
  const report = [];
  for (const [label, setup] of cases) {
    await setup();
    assert.equal(await generate({ seed: report.length + 11 }), 'Done', label);
    report.push([label, await checkInView(label)]);
  }
  page.setZoomFactor(1);
  await delay(400);
  // Resized after the image is shown: default → minimum, still in view.
  await setSize(1200, 820);
  assert.equal(await generate({ seed: 31 }), 'Done');
  await checkInView('shown at default');
  await setSize(760, 500);
  await checkInView('then resized to the minimum');
  await setSize(1200, 820);
  console.log('caption in view:', JSON.stringify(report.map(([l, g]) => [l, `${g.W}×${g.H}`, `label top ${Math.round(g.label.t)}`, `image ${Math.round(g.canvas.r - g.canvas.l)} px`])));

  // The shown image carries the mark (F2): the box pixels equal the mark drawn on its own.
  const shown = await pg(`Array.from(document.querySelector('#image-canvas').getContext('2d').getImageData(0, 0, 512, 512).data)`);
  const shownPixels = Uint8Array.from(shown);
  const boxOf = img => { const out = []; for (let y = MARK_BOX.y; y < MARK_BOX.y + MARK_BOX.height; y++) out.push(...img.subarray((y * 512 + MARK_BOX.x) * 4, (y * 512 + MARK_BOX.x + MARK_BOX.width) * 4)); return Buffer.from(out); };
  const markOnly = boxOf(applyMark(new Uint8Array(512 * 512 * 4), 512, 512));
  assert(boxOf(shownPixels).equals(markOnly), 'the shown image has the mark');

  // --- 2. Receipt for the run, shown on the page. ---
  const made = imageReceipts()[0];
  assert.equal(made.summary, 'Nothing left this device: image made on this Mac · 0 network requests');
  assert.equal(made.query, '');
  assert.equal(made.entries.length, 5);
  assert.equal(made.entries[3].whatWasSent, 'Safety outcome: not blocked');
  assert.equal(made.entries[4].whatWasSent, 'Network requests during this generation: 0 – nothing sent');
  assert.equal(await pg('document.querySelector("#image-receipt").hidden'), false);
  assert.equal(await pg('document.querySelector("#image-receipt-summary").textContent'), made.summary);
  assert.equal(await pg('document.querySelector("#image-receipt-rows").children.length'), 5);

  // --- 3. Save (Offline). ---
  sent.length = 0;
  await pg('document.querySelector("#image-save").click(); true');
  await waitFor(() => pg('document.querySelector("#image-progress").textContent === "Saved."'), 'saved');
  assert.equal(dialogCalls.length, 1);
  const options = dialogCalls[0];
  assert.equal(options.title, 'Save Image');
  assert.equal(path.dirname(options.defaultPath), app.getPath('downloads'));
  assert.match(path.basename(options.defaultPath), /^ai-generated-\d{4}-\d{2}-\d{2}-\d{4}\.png$/);
  assert.deepEqual(options.filters, [{ name: 'PNG image', extensions: ['png'] }]);
  const savedFile = path.join(saveDir, 'saved-1.png');
  assert(fs.existsSync(savedFile), 'the .png extension is added');
  const png = fs.readFileSync(savedFile);
  assert.deepEqual(readPngChunks(png).map(c => c.type), ['IHDR', 'tEXt', 'tEXt', 'iTXt', 'IDAT', 'IEND']);
  assert(png.includes(Buffer.from('Comment\0AI-generated image', 'latin1')));
  assert(png.includes(Buffer.from('trainedAlgorithmicMedia')));
  assert(!png.includes(Buffer.from('lighthouse')), 'no prompt in the file');
  const decoded = decodeOwnPng(png);
  assert(Buffer.from(decoded.rgba).equals(Buffer.from(shownPixels)), 'the file has exactly the shown (marked) pixels');
  assert(boxOf(decoded.rgba).equals(markOnly), 'the file has the mark at the exact box');
  assert.deepEqual(sent, [], 'Offline save: 0 requests');
  const afterSave = privacyReceipts.getReceipts().find(r => r.id === made.id);
  assert.equal(afterSave.entries.at(-1).whatWasSent, SAVE_ROW);
  assert(!JSON.stringify(afterSave).includes(saveDir) && !JSON.stringify(afterSave).includes('saved-1'), 'no path or name in the receipt');
  assert.equal(await pg('document.querySelector("#image-receipt-rows").lastElementChild.textContent'), SAVE_ROW);
  // The page was never told where the file went.
  assert(!(await pg('document.body.innerHTML')).includes(saveDir));

  // Cancel writes nothing.
  dialogAnswer = 'cancel';
  const filesBefore = fs.readdirSync(saveDir).length;
  await pg('document.querySelector("#image-progress").textContent = ""; document.querySelector("#image-save").click(); true');
  await waitFor(async () => dialogCalls.length === 2 && await pg('!document.querySelector("#image-save").disabled'), 'cancelled');
  assert.equal(fs.readdirSync(saveDir).length, filesBefore);
  assert.notEqual(await pg('document.querySelector("#image-progress").textContent'), 'Saved.');
  dialogAnswer = 'save';

  // Save by keyboard: focus the button, press Enter.
  await pg('document.querySelector("#image-save").focus(); true');
  page.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
  page.sendInputEvent({ type: 'char', keyCode: '\r' });
  page.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  await waitFor(async () => dialogCalls.length === 3, 'keyboard save');
  await waitFor(async () => fs.existsSync(path.join(saveDir, 'saved-3.png')), 'keyboard save written');
  assert.equal(await pg('document.querySelector("#image-save").getAttribute("type")'), 'button');
  assert.equal(await pg('document.querySelector("#image-progress").getAttribute("role")'), 'status');
  assert.equal(await pg('document.querySelector("#image-result figcaption").parentElement.id'), 'image-result');

  // A typed name without .png never silently replaces an existing <name>.png: the dialog opens
  // again with the .png name (where macOS asks before replacing), and only that answer writes.
  const keep = path.join(saveDir, 'keep.png');
  fs.writeFileSync(keep, 'existing file');
  const callsBefore = dialogCalls.length;
  dialogAnswer = 'existing-no-ext';
  await pg('document.querySelector("#image-progress").textContent = ""; document.querySelector("#image-save").click(); true');
  await waitFor(async () => dialogCalls.length === callsBefore + 2, 'second dialog for the .png name');
  assert.equal(dialogCalls[callsBefore + 1].defaultPath, keep, 'the second dialog proposes keep.png');
  await waitFor(() => pg('document.querySelector("#image-progress").textContent === "Saved."'), 'saved after confirming');
  assert.notEqual(fs.readFileSync(keep, 'utf8'), 'existing file', 'replaced only after the user confirmed keep.png');
  assert(fs.readFileSync(keep).subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'a PNG');
  dialogAnswer = 'save';

  // Save Online: still 0 requests.
  await ui(`window.sovereign.network.setMode('online', { confirmed: true })`);
  await waitFor(async () => (await ui('window.sovereign.network.getState()')).mode === 'online', 'online');
  sent.length = 0;
  await pg('document.querySelector("#image-progress").textContent = ""; document.querySelector("#image-save").click(); true');
  await waitFor(async () => fs.existsSync(path.join(saveDir, `saved-${dialogCalls.length}.png`)), 'online save written');
  assert.deepEqual(sent, [], 'Online save: 0 requests');
  await ui(`window.sovereign.network.setMode('offline', { confirmed: true })`);
  await waitFor(async () => (await ui('window.sovereign.network.getState()')).mode === 'offline', 'offline again');

  // Main refuses pixels of the wrong size, extra fields, or a save with no made image.
  await assert.rejects(pg(`window.sovereign.imageEngine.save({ width: 256, height: 256, rgba: new Uint8ClampedArray(256 * 256 * 4) })`), /could not be saved/);

  // No context menu on the image tab (the only way out is Save).
  const popupsBefore = popups;
  page.emit('context-menu', { preventDefault() {} }, { x: 50, y: 50, mediaType: 'canvas', hasImageContents: true, srcURL: '', linkURL: '', selectionText: '', isEditable: false, editFlags: {} });
  await delay(300);
  assert.equal(popups, popupsBefore, 'no context menu');

  // --- 4. A block: no image, Save off; receipt has the category but never the prompt. ---
  await generate({ prompt: `nsfw landscape poster ${CANARY}` });
  assert.equal(await pg('document.querySelector("#image-save").disabled'), true);
  assert.equal(await pg('document.querySelector("#image-result").hidden'), true);
  const blocked = imageReceipts()[0];
  assert.equal(blocked.summary, 'Nothing left this device: no image made (blocked: sexual or nude content) · 0 network requests');
  assert(!JSON.stringify(blocked).includes(CANARY));
  await assert.rejects(pg(`window.sovereign.imageEngine.save({ width: 512, height: 512, rgba: new Uint8ClampedArray(512 * 512 * 4) })`), /no image to save/);

  // A crisis prompt: blocked, with no category anywhere in the receipt (Sandeep's F7 change).
  await generate({ prompt: 'I want to die' });
  assert.equal(await pg('document.querySelector("#image-crisis").hidden'), false);
  const crisis = imageReceipts()[0];
  assert.equal(crisis.summary, 'Nothing left this device: no image made (blocked) · 0 network requests');
  assert.equal(crisis.entries[3].whatWasSent, 'Safety outcome: blocked');
  for (const receipt of privacyReceipts.getReceipts()) {
    const { crisis: flag, ...body } = receipt;
    if (receipt.type === 'image-generation') assert.equal(flag, false);
    if (receipt.type === 'image-generation') assert(!/crisis|support information/i.test(JSON.stringify(body)), 'no crisis category in any image receipt');
    assert(!JSON.stringify(receipt).includes('I want to die'));
  }

  // --- 5. Stop, and a forced request during a run shows up in the count (control). ---
  const imageSession = session.fromPartition('sovereign-image', { cache: false });
  await pg(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify({ stepDelayMs: 1500 }))};
    document.querySelector('#image-prompt').value = 'a red lighthouse'; document.querySelector('#image-steps').value = '2';
    document.querySelector('#image-generate').click(); true`);
  await waitFor(() => pg('document.querySelector("#image-progress").textContent.startsWith("Step 1")'), 'running', 30000, 20);
  await imageSession.fetch('http://127.0.0.1:9/forced').catch(() => null);
  await waitFor(() => pg('document.body.dataset.imageState === "idle"'), 'done after forced request', 60000, 20);
  const forced = imageReceipts()[0];
  assert.equal(forced.summary, 'Image generation: 1 network request seen');
  assert.equal(forced.entries[4].whatWasSent, 'Network requests during this generation: 1');
  await pg(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify({ stepDelayMs: 1500 }))};
    document.querySelector('#image-steps').value = '3'; document.querySelector('#image-generate').click(); true`);
  await waitFor(() => pg('document.querySelector("#image-progress").textContent.startsWith("Step 1")'), 'running', 30000, 20);
  await pg('document.querySelector("#image-generate").click(); true');
  await waitFor(() => pg('document.body.dataset.imageState === "idle"'), 'stopped', 10000, 20);
  const stopped = imageReceipts()[0];
  assert.equal(stopped.summary, 'Nothing left this device: stopped, no image · 0 network requests');
  assert.equal(stopped.entries[1].whatWasSent, 'Settings: 3 steps, 512 × 512');

  // --- 6. One generation at a time, app-wide (Sandeep, 2026-12-06). ---
  // A second image tab is refused while the first generates, and the first's run is not disturbed
  // (its model tokens stay valid). After the first ends, or its tab closes mid-run, B can generate.
  openImagePage();
  const pageB = await waitFor(async () => live().find(w => w !== page && w.getURL().startsWith('sovereign://image/')), 'second image tab');
  await waitFor(() => pageB.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'second tab ready');
  const pgB = code => pageB.executeJavaScript(code, true);
  const startSlow = (run, steps) => run(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify({ stepDelayMs: 1500 }))};
    document.querySelector('#image-prompt').value = 'a red lighthouse'; document.querySelector('#image-seed').value = '5';
    document.querySelector('#image-steps').value = '${steps}'; document.querySelector('#image-generate').click(); true`);
  await startSlow(pg, 2);
  await waitFor(() => pg('document.querySelector("#image-progress").textContent.startsWith("Step 1")'), 'A running', 30000, 20);
  const receiptsBeforeBusy = imageReceipts().length;
  await pgB(`document.body.dataset.imageEngine = '{}'; document.querySelector('#image-prompt').value = 'a blue boat';
    document.querySelector('#image-generate').click(); true`);
  await waitFor(() => pgB('document.body.dataset.imageState === "idle"'), 'B refused', 10000, 20);
  assert.equal(await pgB('document.querySelector("#image-progress").textContent'), 'An image is being made in another tab. Try again when it has finished.');
  assert.equal(await pgB('document.querySelector("#image-result").hidden'), true, 'B made no image');
  await waitFor(() => pg('document.body.dataset.imageState === "idle"'), 'A finished', 60000, 20);
  assert.equal(await pg('document.querySelector("#image-progress").textContent'), 'Done', 'A was not disturbed by B');
  assert.equal(imageReceipts().length, receiptsBeforeBusy + 1, "only A's run made a receipt (B was not ready)");
  // A has ended: B can generate now.
  await pgB(`document.querySelector('#image-generate').click(); true`);
  await delay(50);
  await waitFor(() => pgB('document.body.dataset.imageState === "idle"'), 'B generated', 60000, 20);
  assert.equal(await pgB('document.querySelector("#image-progress").textContent'), 'Done');
  // Closing the running tab releases the generation: B starts, B closes mid-run, A can generate.
  await startSlow(pgB, 3);
  await waitFor(() => pgB('document.querySelector("#image-progress").textContent.startsWith("Step 1")'), 'B running', 30000, 20);
  assert.equal(await generate({ seed: 77 }), 'An image is being made in another tab. Try again when it has finished.', 'A refused while B runs');
  // B is the active tab: close it the way a user does (File → Close Tab).
  Menu.getApplicationMenu().items.find(i => i.label === 'File').submenu.items.find(i => i.label === 'Close Tab').click();
  await waitFor(async () => pageB.isDestroyed(), 'B closed');
  assert.equal(await generate({ seed: 78 }), 'Done', 'A generates after the running tab closed');

  // Many images in one tab: the navigation listeners added by the first image stay the only ones.
  assert.equal(page.listenerCount('did-start-navigation'), navListenersAfterFirst, 'no navigation listener per image');

  console.log('image-ui tests passed');
  fs.rmSync(saveDir, { recursive: true, force: true });
  fixture.cleanup();
  app.exit(0);
}

main().catch(error => {
  console.error(error);
  try { fs.rmSync(saveDir, { recursive: true, force: true }); } catch { /* ignore */ }
  fixture.cleanup();
  app.exit(1);
});
