// Phase 3e (D8): no image history. The parent starts the real app as a child process with a fresh
// profile and the tiny fixture models; the child makes image A (canary prompt), saves it (Save
// dialog stubbed to a folder outside the profile), makes image B (replaces A), closes the tab,
// reopens it (empty page), makes and stops C, closes the tab and quits normally. After the child
// has exited, the parent checks the profile and every new temp folder:
//   - no new or changed file is an image (PNG, JPEG, GIF, WebP, BMP, TIFF, HEIC magic);
//   - no file holds any of 32 sampled 64-byte runs of A's or B's pixels, or the saved PNG's data;
//   - the saved file exists only where the stub put it;
//   - the image tab's in-memory partition left no folder;
//   - the canary prompt is in no file and no process output;
//   - the saved session has no image tab.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeTempDir } = require('../fixtures/temp-dirs');
const { spawn } = require('node:child_process');

const CANARY = 'canaryhistq7';
const ROLE = process.env.SOVEREIGN_IMAGE_HISTORY_ROLE === 'child' ? 'child' : 'parent';

if (ROLE === 'child') runChild();
else runParent();

// ---------------------------------------------------------------- child: the real app
function runChild() {
  const { app, dialog, Menu, webContents } = require('electron');
  const { delay, waitFor, openImagePage } = require('../fixtures/image-fixture-profile');
  const resultDir = process.env.SOVEREIGN_IMAGE_HISTORY_OUT;
  const live = () => webContents.getAllWebContents().filter(w => !w.isDestroyed());
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(resultDir, 'saved.png') });
  const fileMenu = label => Menu.getApplicationMenu().items.find(i => i.label === 'File').submenu.items.find(i => i.label === label);

  (async () => {
    require('../../src/main');
    await app.whenReady();
    const toolbar = await waitFor(async () => live().find(w => w.getURL().endsWith('/index.html')), 'toolbar');
    await waitFor(() => toolbar.executeJavaScript('Boolean(window.sovereign)'), 'toolbar api');
    const openPage = async () => {
      const page = await waitFor(async () => live().find(w => w.getURL().startsWith('sovereign://image/')), 'image page');
      await waitFor(() => page.executeJavaScript('Boolean(window.sovereign?.imageEngine) && document.body.dataset.imageState === "idle"'), 'image page ready');
      return page;
    };
    openImagePage();
    let page = await openPage();
    const generate = async (prompt, seed, engine = {}) => {
      await page.executeJavaScript(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify(engine))};
        document.querySelector('#image-prompt').value = ${JSON.stringify(prompt)};
        document.querySelector('#image-seed').value = '${seed}'; document.querySelector('#image-generate').click(); true`);
      await delay(50);
      await waitFor(() => page.executeJavaScript('document.body.dataset.imageState === "idle"'), 'generated', 60000, 20);
    };
    const pixels = () => page.executeJavaScript(`Array.from(document.querySelector('#image-canvas').getContext('2d').getImageData(0, 0, 512, 512).data)`);

    await generate(`a red lighthouse ${CANARY}`, 101);
    const a = await pixels();
    await page.executeJavaScript('document.querySelector("#image-save").click(); true');
    await waitFor(() => page.executeJavaScript('document.querySelector("#image-progress").textContent === "Saved."'), 'saved');
    await generate(`a blue boat ${CANARY}`, 202);
    const b = await pixels();
    // Replacing: the old image is gone from the page; Save now saves B only.
    fileMenu('Close Tab').click();
    await waitFor(async () => !live().some(w => w.getURL().startsWith('sovereign://image/')), 'closed');
    fileMenu('Reopen Closed Tab').click();
    page = await openPage();
    const reopened = await page.executeJavaScript(`({ prompt: document.querySelector('#image-prompt').value, hidden: document.querySelector('#image-result').hidden,
      save: document.querySelector('#image-save').disabled, url: location.href })`);
    await page.executeJavaScript(`document.body.dataset.imageEngine = ${JSON.stringify(JSON.stringify({ stepDelayMs: 1500 }))};
      document.querySelector('#image-prompt').value = ${JSON.stringify(`a green hill ${CANARY}`)}; document.querySelector('#image-steps').value = '3';
      document.querySelector('#image-generate').click(); true`);
    await waitFor(() => page.executeJavaScript('document.querySelector("#image-progress").textContent.startsWith("Step 1")'), 'C running', 30000, 20);
    await page.executeJavaScript('document.querySelector("#image-generate").click(); true');
    await waitFor(() => page.executeJavaScript('document.body.dataset.imageState === "idle"'), 'C stopped', 10000, 20);
    fileMenu('Close Tab').click();
    await waitFor(async () => !live().some(w => w.getURL().startsWith('sovereign://image/')), 'closed again');
    fs.writeFileSync(path.join(resultDir, 'child.json'), JSON.stringify({ a, b, reopened, temp: app.getPath('temp') }));
    await delay(500);
    app.quit();
  })().catch(error => { console.error(error); app.exit(1); });
}

// ---------------------------------------------------------------- parent: start, then inspect
function runParent() {
  const { app } = require('electron');
  const { makeImageFixtureProfile } = require('../fixtures/image-fixture-profile');
  const resultDir = makeTempDir('sovereign-image-history-out-');
  const fixture = makeImageFixtureProfile('image-history', { networkMode: 'offline' });
  // Keep the session, so we can check no image tab is in it.
  const prefsFile = path.join(fixture.profile, 'preferences.json');
  const prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8'));
  prefs.startup = { continueWhereLeftOff: true };
  fs.writeFileSync(prefsFile, JSON.stringify(prefs));
  const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const walk = (dir, out = []) => {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const item of items) {
      const file = path.join(dir, item.name);
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) walk(file, out);
      else if (item.isFile()) out.push(file);
    }
    return out;
  };
  const snapshot = dir => new Map(walk(dir).map(file => [file, sha(file)]));

  (async () => {
    assert.equal((await fixture.verify()).ok, true);
    const before = snapshot(fixture.profile);
    const tmpBefore = new Set(fs.readdirSync(os.tmpdir()));
    const env = { ...process.env, SOVEREIGN_IMAGE_HISTORY_ROLE: 'child', SOVEREIGN_IMAGE_HISTORY_OUT: resultDir };
    delete env.ELECTRON_RUN_AS_NODE;
    let output = '';
    const child = spawn(process.execPath, [__filename], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    const code = await new Promise(resolve => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve('timeout'); }, 180000);
      child.on('close', value => { clearTimeout(timer); resolve(value); });
    });
    assert.equal(code, 0, `child exited ${code}: ${output.slice(-3000)}`);
    const { a, b, reopened, temp } = JSON.parse(fs.readFileSync(path.join(resultDir, 'child.json'), 'utf8'));
    assert.deepEqual(reopened, { prompt: '', hidden: true, save: true, url: 'sovereign://image/' }, 'Reopen Closed Tab gives an empty page');

    // Which files are new or changed: in the profile, and in new temp folders.
    const after = snapshot(fixture.profile);
    const changed = [...after].filter(([file, hash]) => before.get(file) !== hash).map(([file]) => file);
    const newTmp = fs.readdirSync(os.tmpdir()).filter(name => !tmpBefore.has(name)).map(name => path.join(os.tmpdir(), name))
      .filter(dir => !dir.startsWith(resultDir) && !dir.startsWith(fixture.profile));
    const tmpFiles = newTmp.flatMap(dir => (fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ? walk(dir) : [dir]));
    const appTemp = path.resolve(temp) === path.resolve(os.tmpdir()) ? [] : walk(temp).filter(file => fs.statSync(file).mtimeMs > Date.now() - 300000);
    const inspect = [...changed, ...tmpFiles, ...appTemp];
    assert(changed.length > 0, 'the profile did change (cookies, preferences): the scan is live');

    const MAGIC = [[0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff], [0x47, 0x49, 0x46, 0x38], [0x42, 0x4d], [0x49, 0x49, 0x2a, 0x00], [0x4d, 0x4d, 0x00, 0x2a]];
    const isImage = bytes => MAGIC.some(m => m.every((v, i) => bytes[i] === v)) ||
      (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') || bytes.toString('latin1', 4, 12).startsWith('ftyphei');
    // 32 sampled 64-byte runs from A and B, from rows 40–440 (outside the mark), varied pixels.
    const runs = [];
    for (const img of [a, b]) {
      for (let k = 0; k < 16; k++) {
        const offset = ((40 + k * 25) * 512 + 16 + k * 7) * 4;
        runs.push(Buffer.from(img.slice(offset, offset + 64)));
      }
    }
    const saved = fs.readFileSync(path.join(resultDir, 'saved.png'));
    const savedHash = crypto.createHash('sha256').update(saved).digest('hex');
    const idat = saved.subarray(saved.indexOf('IDAT') + 4, saved.indexOf('IDAT') + 4 + 256);
    const problems = [];
    for (const file of inspect) {
      let bytes;
      try { bytes = fs.readFileSync(file); } catch { continue; }
      const name = path.relative(fixture.profile, file);
      if (bytes.length >= 12 && isImage(bytes)) problems.push(`image file: ${name}`);
      if (runs.some(run => bytes.includes(run))) problems.push(`image pixels in: ${name}`);
      if (bytes.includes(idat)) problems.push(`saved PNG data in: ${name}`);
      if (crypto.createHash('sha256').update(bytes).digest('hex') === savedHash) problems.push(`copy of the saved file: ${name}`);
      if (bytes.includes(Buffer.from(CANARY))) problems.push(`canary prompt in: ${name}`);
    }
    // The whole profile, not only changed files, never holds the canary.
    for (const file of walk(fixture.profile)) if (fs.readFileSync(file).includes(Buffer.from(CANARY))) problems.push(`canary in profile: ${path.relative(fixture.profile, file)}`);
    assert.deepEqual(problems, [], problems.join('\n'));
    assert(!output.includes(CANARY), 'canary not in any process output');
    assert(!fs.existsSync(path.join(fixture.profile, 'Partitions', 'sovereign-image')), 'no folder for the in-memory image partition');
    const savedPrefs = fs.readFileSync(prefsFile, 'utf8');
    assert(!savedPrefs.includes('sovereign://image'), 'no image tab in the saved session');
    assert(JSON.parse(savedPrefs).session?.windows?.length >= 1, 'a session was saved (the check is live)');
    console.log(`image-history tests passed (inspected ${inspect.length} new or changed files: ${changed.length} in the profile, ${tmpFiles.length + appTemp.length} in temp)`);
    fixture.cleanup();
    fs.rmSync(resultDir, { recursive: true, force: true });
    app.exit(0);
  })().catch(error => {
    console.error(error);
    fixture.cleanup();
    try { fs.rmSync(resultDir, { recursive: true, force: true }); } catch { /* ignore */ }
    app.exit(1);
  });
}
