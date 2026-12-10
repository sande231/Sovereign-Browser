# Paper draft: files, sources and open items

`paper.md` is a DRAFT for the author's review, written only from files in this repository, the out-of-repository Phase 4 files listed in `phase4-provenance.md`, and the external sources listed in its References. Nothing here is ready for submission.

## Files in this folder

- `paper.md`: the paper draft (§1–§7 and References).
- `phase4-methods-draft.md`: the detailed method for the Phase 4 fine-tuning experiment (data, review, splits, training, the app-form runs 9–11 and their validation-only checkpoint choice, the §6a criteria, the E1 result and the decision). `paper.md` §4.6 summarises it.
- `phase4-provenance.md`: one entry per out-of-repository file that `paper.md` or `phase4-methods-draft.md` cites (path under `~/sov-plans/phase4/`, a one-line summary, SHA-256, size and date). It holds summaries and hashes only, no dataset rows, prompts, answers or model outputs.
- `README.md`: this file.
- `director-report-draft.md`: a separate report for the director. It is **not part of the paper**; whether it is committed is the lead's decision.

## Sources used

All paths are relative to the repository root. The list below was written for the Phase 1–3 sections against `main` at `caf3093` and the 3e working tree; Phase 3 has since been merged (`main` at `e996cde`), and the paper's Phase 3 citations (evidence rows C24–C32, audits I-1 and I-2, the 3e and 3f HANDOFF sections) refer to that merged state. The Phase 4 and test-reliability text (§4.2, §4.6, §5, §6) refers to `main` at `1032f1b` and to the files in `phase4-provenance.md`. The Phase 4 HANDOFF sections it cites are in the working copy of `main` but not yet committed (provenance entry 47).

- `README.md`: Abstract, Research question, What Sovereign does, Architecture, Evaluation ("Results so far", "Limits of this audit"), Privacy guarantees and known limits, DNS, Setup, Status and roadmap, Before releasing.
- `docs/evidence.md`: rows C1–C32 and the status key, as on `main` (C19 and C20 as updated for Phase 4).
- `docs/privacy-audit.md`: session-proxy method, §6 verdicts, §7 expected differences.
- `docs/audits/RUNBOOK.md`: local-capture method, and the summary step that writes "Hosts captured" as `wc -l < mitm-hosts.txt`.
- `docs/audits/2026-11-19-dryrun-local.txt`, `2026-11-19-online.txt`, `2026-11-19-online-local.txt`, `2026-11-19-offline-local.txt`, `2026-11-20-sensitive-local.txt`, `2026-11-22-kiwix-capture-summary.txt`, `2026-11-24-offline-local-2d.txt`, `2026-11-27-online-local-2d.txt`.
- `src/main.js`: the Offline layer list comment and `applyHostResolverMode` (layer 3), read at `caf3093` and in the 3e working tree.
- `package.json`: the `check` script (37 unit/integration test files at `caf3093`, 40 in the 3e working tree) and the `test:electron:*` scripts (34 Electron suites in the 3e working tree).
- `docs/HANDOFF.md` (read only), these sections:
  - "Offline mode (Phase 1, Task 1a)", PLAN §3.2 (layers) and §3.8 (background requests);
  - "Phase 2.5: answer quality and small fixes": probe runs 1–3, "2.5a closed", "Narrow U2 guard", "Tightened U2 guard" (live runs), "P2 follow-ups", "Test results after the tightening", "Manual test run (Claude, automated, 2026-12-03)" (Test 11, the 2/4 result);
  - "Phase 3: local image generation": §0 (hardware), §3 (safety plan), §6 (tasks 3a–3f), §7 (planned evidence rows C24–C31), §8 (decisions D3, D4, D5, D9, D10, D12), §11.1 (3a results);
  - 3c: "memory gate measurement", "memory spike 2", "R2 adopted, image-tab session…", "3c decisions … memory limit 7 GiB", "3c CHANGES" (pre-load check), "3c final measurement under realistic load", "3c follow-up" (gating), "3c DONE";
  - 3d: "3d PLAN" (§0–§6), "3d approval", "3d CHANGES", "3d results", "3d memory fix", "3d REVIEW" (both), "3d real download from Settings", "3d manual tests, run by Claude through the UI", "3d decisions … and fixes", "3d DONE";
  - 3e (3e working tree): "3e PLAN" (§0–§8, §11), "3e approval", "3e CHANGES", "3e results", "3e REVIEW", "3e status".
  - Phase 4 (working copy of `main`, not yet committed): "Phase 4 week 2 CHANGES … and REVIEW", "Phase 4 DECISION: Option A", "Week-2 fix 2: REVIEW of Agent F's report", "fix/quit-crash: REVIEW of Agent G's build", "Phase 4 week 2 merged".
- `src/text-model-manifest.js` on `main` at `1032f1b` (`TEXT_MODEL = null`), and `tests/electron/window-close-teardown.test.js`.
- External sources: the 16 numbered references at the end of `paper.md`, each opened on 2026-12-06 to confirm the title, authors, date and the statement it supports.

Not used: tests were not read in detail; claims about them are taken from `docs/evidence.md`, `package.json` and HANDOFF.

## Open [check] items

None in `paper.md` or `phase4-methods-draft.md`.

## Resolved [check] items

Section numbers below are the paper's current ones (Related work is §2; Design §3; Evaluation §4; Limitations §5; Future work §6; Conclusion §7).

- **Author and affiliation:** Sandeep Shah, Department of Computer Science, Morgan State University (given by Sandeep).
- **Classifier accuracy (§3.6):** `eval_accuracy` 0.980375 confirmed by Sandeep, as quoted from the original model card in the project's approved classifier README (`Sandy231/nsfw-image-detection-onnx-fp16` at `3fe379e`, "Accuracy"; not stored in this repository) and in HANDOFF "3d PLAN" §3.
- **Cloud assistants claim (§1.1):** now cites OpenAI's privacy policy [11] as an example; the wording no longer says "most".
- **Offline layers (§3.2):** `src/main.js` still has layer 3 (Offline: Chromium's resolver pointed at an unreachable DoH address on loopback; Online: built-in resolver off, macOS resolver used) and lists a sixth layer, an Offline `connect-src` CSP.
- **Image evidence rows (§3.6):** confirmed absent; `docs/evidence.md` ends at C23. The planned range is C24–C31 (HANDOFF Phase 3 §7 and "3e PLAN" §0), not C24–C30.
- **Online audit host count (§4.1):** "Hosts captured: 15" is the line count of `mitm-hosts.txt` (RUNBOOK), i.e. the 13 MATCHED hostnames plus 2 `dns:` lines. Quote 13 hosts.
- **Test counts (§4.2):** recounted from `package.json`.
- **Related work:** filled, with references, and moved to §2 after the Introduction.
- **Reference dates [15], [16]:** the model cards show no publication date; the references give the repository's creation and last-modified dates from the Hugging Face API instead, and say so.
- **§4.6 sources outside the repository:** listed with SHA-256, size and date in `phase4-provenance.md`; the paper's Sources paragraph points to it.
- **`phase4-methods-draft.md` describing run 6 and the cancelled runs 7–8:** updated for the app-form runs 9–11 (validation-only checkpoints at iterations 48, 72 and 16, the selection rule, the E1 result and the decision); run 6 stays marked as superseded.

## Notes on wording

- Memory figures are given in the unit used by the source: HANDOFF's 3a table uses GB; 3c, 3d and 3e use GiB (1024³). README rounds the image-generation figures to "about 7 GB" and "6.2–6.4 GB".
- The 7 GiB image memory limit replaced an approved ≤ 5 GB target; the paper states this and the reason, as recorded in HANDOFF. The worst headroom since the 3d memory fix is 0.04 GiB (6.96 GiB, one 3e run); the 3d pre-fix reading of 7.21 GiB exceeded the limit and is reported separately.
- README.md says "a 16 GB Mac is the practical minimum"; the paper says only that image generation was tested on a 16 GB Mac.
- Image safety: the paper claims no false blocks on 100 safe images and states that detection of unsafe images was not tested.
- Single-run results are worded as "suggests", not "shows".
- Image generation is described as built into the normal app in 3e, merged, and audited in Task 3f (I-1, I-2).
- The crash at quit and its fix are reported in §4.2 as a test-reliability note, not as a contribution.
- Phase 4: pre-registered results first; observations made after seeing results are labelled as such. Criterion 1 and the decisions (Option A on 2026-12-10; the blind check skipped by decision) are reported as made.
