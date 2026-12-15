# Phase 4: provenance of out-of-repository files

**DRAFT for author review.** The paper (§4.2, §4.6, §5, §6) and `phase4-methods-draft.md` cite files that are kept outside this repository, in the Phase 4 working folder `~/sov-plans/phase4/`. This file records each one: its path, what it holds, its SHA-256, its size and its date, so that a later reader can check that the file they are given is the one the paper was written from.

**What this file does not contain.** No dataset rows, prompts, reference answers or model outputs are copied here; only one-line summaries and hashes. Several of the hashed files do contain such material (marked "contains rows" or "contains model outputs" below). They stay outside the repository: the source passages are third-party web text, and the raw dataset will not be published (`phase4-methods-draft.md`, "Licences").

**How the values were taken.** On 2026-12-10 at 14:29 EST:
- SHA-256 with `shasum -a 256`;
- size in bytes with `stat -f %z`;
- date is the file's last-modified time, local time (EST), with `stat -f '%Sm'`.

A file changed after that time will not match. `plan.md` is the file most likely to change, because decisions are appended to it.

Paths are relative to `~/sov-plans/phase4/` unless marked otherwise. 47 entries: 46 hashed files, plus one in-repository file not yet committed (entry 47).

## 1. Plan and decisions

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| 1 | `plan.md` | The Phase 4 research plan, cited as "Plan": goal, method, data and licences, the §6a done criteria (approved 2026-12-09) and every later decision, including "E1 method details", "App-form runs 9–11 …", "App-form E1 result" and "DECISION: Option A". | `af21eb4f1b2280973c2d9e53758b8b469168b11560c078af14f9ea4aa2f82ce2` | 61454 | 2026-12-10 07:35 |

## 2. App-form E1 (runs 9–11): reports, checkpoint choice and scored outputs

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| 2 | `eval/appform/e1-appform-report.md` | Combined E1 report for base and runs 9–11 (the "E1 report"): §6a table, outcome, and observations labelled as made after seeing results. | `ae2cac9ac2d18a1a5021878e22f415399e81dbe1e6fbe54224e32abee7092093` | 2875 | 2026-12-10 00:18 |
| 3 | `eval/appform/run9/e1-report.md` | Per-run E1 report, base vs run9: counts, Wilson intervals, paired bootstrap and Newcombe intervals, trust-label totals. | `158d9979757b9f4bbf03c6b9561698d173de68c04aa253b21099e1bfed90df53` | 1760 | 2026-12-10 00:17 |
| 4 | `eval/appform/run10/e1-report.md` | Per-run E1 report, base vs run10 (same layout). | `f616664a991772a480a1152ed1152d9fa37158c42715d36f2e3e98775922f530` | 1735 | 2026-12-10 00:17 |
| 5 | `eval/appform/run11/e1-report.md` | Per-run E1 report, base vs run11 (same layout). | `5465eef11fef8c1c89801e322bc1538733091431eadff55f4cc68544d7b8427d` | 1739 | 2026-12-10 00:17 |
| 6 | `eval/appform/run9/e1-report.json` | Machine-readable form of entry 3 (criteria, summaries, trust labels, timing). | `ee4c940cdea3de9f8f18978c2a391665c5aaad9fba490f5e3943f4347c3e728e` | 6092 | 2026-12-10 00:17 |
| 7 | `eval/appform/run10/e1-report.json` | Machine-readable form of entry 4. | `189199479bfde517932d6193895c878d91548d63178d65ec56a2b8b9b668764d` | 6021 | 2026-12-10 00:17 |
| 8 | `eval/appform/run11/e1-report.json` | Machine-readable form of entry 5. | `4e919351811f2ddba9d70bf2144a13c203ba9e595db66a751e321a2ce0a1a966` | 6021 | 2026-12-10 00:17 |
| 9 | `eval/appform/selection-run9.json` | Validation-only checkpoint choice for run9: the rule, the chosen iteration, and over-refusal, written count and validation loss for all 21 checkpoints. | `ffea0c34c7f73bf39ae38a8b0e335cc4dbf31e13125165bbc56a298546d82d77` | 3017 | 2026-12-09 21:01 |
| 10 | `eval/appform/selection-run10.json` | The same for run10. | `4e2ad1ffa393d048f95aad2eceb5ba116d818d8f0b957d60a35aa035a907c556` | 3018 | 2026-12-09 22:21 |
| 11 | `eval/appform/selection-run11.json` | The same for run11. | `2ba4e1018d3d992d6a4bc87dfaca7fb85bad198bd6c9dea80bb63cb35ca5db22` | 3018 | 2026-12-09 23:42 |
| 12 | `eval/appform/run9/scored-base.jsonl` | Base model's 177 test samples (59 rows × 3 seeds), one line each, with the app's scoring fields and trust label. Contains model outputs. | `5c25ba618d16da39cf440b5c7d648368946f506e1a803dc4511f30c8f584fd6d` | 266482 | 2026-12-10 00:17 |
| 13 | `eval/appform/run9/scored-run9.jsonl` | run9's 177 test samples, scored the same way. Contains model outputs. | `08f1f80d63bb21035d31d1586c0d3291b50ca174344bbd16b22358029298a412` | 155818 | 2026-12-10 00:17 |
| 14 | `eval/appform/run10/scored-base.jsonl` | Base samples, scored for the run10 comparison; byte-identical to entry 12 (same hash). Contains model outputs. | `5c25ba618d16da39cf440b5c7d648368946f506e1a803dc4511f30c8f584fd6d` | 266482 | 2026-12-10 00:17 |
| 15 | `eval/appform/run10/scored-run10.jsonl` | run10's 177 test samples, scored. Contains model outputs. | `562f8469e1bf9330c65e354361ee5e31a19854e200263d8c62abeeb1365f1d8a` | 152786 | 2026-12-10 00:17 |
| 16 | `eval/appform/run11/scored-base.jsonl` | Base samples, scored for the run11 comparison; byte-identical to entry 12. Contains model outputs. | `5c25ba618d16da39cf440b5c7d648368946f506e1a803dc4511f30c8f584fd6d` | 266482 | 2026-12-10 00:17 |
| 17 | `eval/appform/run11/scored-run11.jsonl` | run11's 177 test samples, scored. Contains model outputs. | `92bdc6e63f0472517d556aa136ca941313573eb88af72b49bf5628990958a1c5` | 127573 | 2026-12-10 00:17 |
| 18 | `eval/appform/pipeline.log` | Log of the app-form pipeline (2026-12-09 19:42 to 2026-12-10 00:17): preflight checks, training time per run, validation sweep, chosen checkpoints, test E1 times, lock release. | `4bff68ef37aab00bd0e976eec521a01b86377e7f2db8173bbaa0e8541ded42e6` | 8623 | 2026-12-10 00:17 |
| 19 | `eval/valid_select.js` | Script that applies the validation-only checkpoint rule. | `722fac76cdfe6c5ed2b10c74aac4b7d4c3d490f75db83017abcbab4c55410b15` | 3586 | 2026-12-09 19:41 |

## 3. Run 6 (superseded) and the prompt-form check

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| 20 | `eval/run6/e1-report.md` | E1 report for run 6 (first use of the test set; superseded). | `c608043a28e1594202a0abe3176db1aa87575168249da21106d5679f6a077ebc` | 1653 | 2026-12-09 18:46 |
| 21 | `eval/run6/SUPERSEDED.txt` | Note recording that run 6's E1 used the wrong prompt form and was replaced by the app-form E1 (the author's decision, 2026-12-09 19:41 EST). | `f86bbfbbbafbfa4d7b44686d5e859a4d52a699dfc42a7cff0f1955b912fac7e8` | 446 | 2026-12-09 19:42 |
| 22 | `e2/template-check.json` | Token-level comparison of E1 prompts with the app's prompts on the 59 test rows (0 identical in the app's form, 59 identical in the E1 form). Contains a prompt excerpt. | `67510d19f2e267c795c58c6613970d938bfdea250d21fcf1384b3ca5ad13e57c` | 14716 | 2026-12-09 19:02 |
| 23 | `appform/verify_appform.py` | Script that checks, on all 241 rows, that app-form prompts are token-identical to WebLLM's and that the training mask covers exactly the prompt. | `655314e2364ce55f7a75df44a3f154bac4bee2daf6def6de586c7c009ce360fc` | 2791 | 2026-12-09 19:40 |

## 4. Training scripts and run records

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| 24 | `runs/train_run6.sh` | Training script for run 6 (settings, lock, free-space and base-hash checks). | `742e2933abe504df0642aca58c86d1c1686339e87d051911d35de1a81396fe96` | 5383 | 2026-12-09 17:36 |
| 25 | `runs/train_seed.sh` | Training script for the old runs 7–8 (same settings, seed as argument). | `317b99abe753304ecbc27981b13e20071f59c0a1dade71bc8c605b89e065018e` | 5730 | 2026-12-09 17:46 |
| 26 | `runs/queue_runs_7_8.sh` | Queue that would have started runs 7–8 after run 6. | `de5179e427f2a2da4b9c6b54b8c6ea83668fe42ed73a8724e08b0611f50aaf8c` | 627 | 2026-12-09 17:46 |
| 27 | `runs/queue-7-8.txt` | Queue log; its last line records that runs 7–8 were cancelled and replaced by runs 9–11. | `53155a968c5ed587b6c9a5cb312c96babf04ab8f9de8e3d1b925631a249c232b` | 232 | 2026-12-09 19:39 |
| 28 | `runs/appform_pipeline.sh` | The app-form pipeline: training for runs 9–11, validation sweep, checkpoint choice, test E1. | `f47265a5b76f52b31c1d8b282ad3846fd255a780566c37ca83550b63338798dd` | 6886 | 2026-12-09 19:41 |
| 29 | `runs/run9/run.json` | run9 record: start time, base path and SHA-256, prompt form, mlx-lm and mlx versions, all training settings, and 16-character hash prefixes of the data files. | `8a2a6b598248ae56c74978e86bc0e8278bae579419a00ac95b4ed4317709e2cf` | 756 | 2026-12-09 19:42 |
| 30 | `runs/run10/run.json` | The same for run10. | `42d7de6f3be7c09c5e8c23930d2512897a32dda5c2cf43df2999907b7b3907c4` | 757 | 2026-12-09 21:01 |
| 31 | `runs/run11/run.json` | The same for run11. | `9e2e30faaa50dd9e4ac81f0d100fee33ff50ce2963e5b7ee5d23003ff1114883` | 757 | 2026-12-09 22:21 |
| 32 | `runs/run9/time.txt` | `/usr/bin/time -l` output for run9's training (wall time, peak memory footprint). | `dff01f911db153474fb2ea5c70cac5a1c96ebce336eab4a2cdeb4bbe1fca8b5b` | 777 | 2026-12-09 20:16 |
| 33 | `runs/run10/time.txt` | The same for run10. | `b24dde8c04a9873a83689373ef85e83497caf13458505585717962c7f8ebe703` | 777 | 2026-12-09 21:36 |
| 34 | `runs/run11/time.txt` | The same for run11. | `10cf8dba0c5b9fa82d89d0220b0c5973d79bf1d149f8cf0a5e09750fbdb9ab6d` | 777 | 2026-12-09 22:57 |

## 5. Data splits (hashed only)

These files are not cited by name in the paper; they are the training, validation and test data used by runs 9–11. Their hashes begin with the 16-character prefixes recorded in each run's `run.json` (entries 29–31), which ties the runs to these exact files. Contains rows.

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| 35 | `data-remake/out/final/mlx/train.jsonl` | Training split, 164 rows. | `deb93581a7f8332a19b53ba0b121f01a608923c39b47ab895557701670d18264` | 900042 | 2026-12-09 17:35 |
| 36 | `data-remake/out/final/mlx/valid.jsonl` | Validation split, 18 rows. | `880e095e3628fb19277389e78284ca4e677c86f839854faa55ce6e1d34ed30e8` | 100713 | 2026-12-09 17:35 |
| 37 | `data-remake/out/final/mlx/test.jsonl` | Test split, 59 rows. | `04a14ec4cf35946787c466201f6a8a091b05403c3817cd98c6482bd17e47d6ac` | 321699 | 2026-12-09 17:53 |

## 6. Test reliability: the crash at quit and its fix

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| 38 | `week2-fix2-report.md` | Diagnosis of the intermittent Electron test failures first seen on the week-2 branch: the V8 abort at quit, the macOS "reopen windows?" prompt, the `destroyWindowTabs` TypeError, natural failure rates on main and the branch, and the forced-GC probe. | `2a96e17897e713d77e5833313370073a97ea332a3765678221f8bc45dd4c99bb` | 21591 | 2026-12-10 11:00 |
| 39 | `fix-quit-crash-plan.md` | The approved plan for `fix/quit-crash`, with its acceptance thresholds (forced-GC probe 5/5 → 0/10; natural runs 0/80 each). | `0823ff567d258ffea2a1685b4afaf2bd6af31c1021f8cfda0bf52ebceade30bc` | 5084 | 2026-12-10 11:01 |
| 40 | `quitfix-report.md` | Build report for the fix: clean reproduction, identification of the view, fix candidate W, the guard and new test, final checks. | `22446ccf0710240c39577d356801f537cbe96afd9a06f162b721b809541dd9bd` | 21347 | 2026-12-10 11:54 |
| 41 | `week2-evidence/quitfix-agentG-20261210-1108/summary.tsv` | One line per Electron run of the fix work (398 runs): name, copy, bundle id, exit code, time, V8-abort flag, signal. | `217e96d4f343cf83fec21c0481ee744c666b62656756f4f3b866395c1603ffcc` | 42369 | 2026-12-10 11:54 |
| 42 | `week2-evidence/quitfix-agentG-20261210-1108/tally.md` | Per-batch totals of entry 41 (runs, exit 0, V8 aborts, other failures, hangs). | `04ad50bbb70e2b16c6a81bf84409168cfe47ef4faf1507d4a184adebe253d517` | 4035 | 2026-12-10 11:54 |
| 43 | `week2-evidence/week2-merge-20261210-1326/summary.tsv` | One line per Electron run of the verification of the week-2 branch after main (with the fix) was merged into it: 31 runs, all exit 0. | `0ac7c0ec8a682ba8e08fb7749612784674d1444749a3103110091cb5b8c84bed` | 1469 | 2026-12-10 13:48 |
| 44 | `postmerge-codex-review.md` | Independent review of `main` at `1032f1b` after the merge: no merge defect found; two non-blocking follow-ups (teardown test should fail fast; Find state left after a tab's page is destroyed). | `599567f8184bdc7dca3208c61e628a139f52a197583ea5ac06fb21e0f9ca6d9f` | 9813 | 2026-12-10 14:13 |
| 45 | `teardown-followup-plan.md` | Draft plan, not approved, for the follow-ups in entry 44. | `520b3b052bd8ed60e071514e09557c63b8c44c1145970be3d7096f215f558057` | 3730 | 2026-12-10 14:17 |

## 7. Outside `~/sov-plans/phase4/`

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| 46 | `~/sovereign-finetune/NOTES.md` | Notes on the early exploratory runs 3–5 (cited by `phase4-methods-draft.md` for the meaning of "synthetic" rows). | `cd8529e57acc5213992890b5e1910694ce4a78fd8238941fa43013a572c1702f` | 5405 | 2026-11-05 10:40 |

## 8. In the repository, but not yet committed

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| 47 | `docs/HANDOFF.md` (main checkout) | The project log. The Phase 4 sections the paper cites ("Phase 4 week 2 CHANGES … and REVIEW", "Phase 4 DECISION: Option A", "Week-2 fix 2: REVIEW of Agent F's report", "fix/quit-crash: REVIEW of Agent G's build", "Phase 4 week 2 merged") are in the working copy of `main` but not in commit `1032f1b`. | see note | see note | see note |

Note on entry 47: no hash is recorded, because the file is still being edited. Once these sections are committed, the commit id replaces this entry.

## Round 2 (paper §4.7)

Taken on 2026-12-15 at 08:50 EST, the same way as above, after round 2's single test-set run. It replaces the 2026-12-13 copy of R2-1 (`9fc644ff…9187`), which was taken before the test set and training decisions were added. Paths are relative to `~/sov-plans/phase4-r2/`.

| # | Path | Contents | SHA-256 | Bytes | Modified |
|---|---|---|---|---|---|
| R2-1 | `plan.md` | Round-2 plan. The binding part is "FROZEN: approved by Sandeep, 2026-12-12 08:50 EST": criteria C1–C7, statistics, ceiling rules, checkpoint selection, runs, training decisions, the frozen test set, base on validation, the C7 salt and change records 1–4. "RESULTS: round 2 E1" follows it. No dataset rows. | `b00805995fba076749cfd10317fe8215e4d47cd509c740d2ddc30f168d5cd2f8` | 40117 | 2026-12-15 08:48 |
| R2-2 | `data-r2/final/test.jsonl` | The frozen test set, 75 rows (read-only). Contains rows. | `227f9ac9c9e8a3226c53611fb1d76d313f870e744ccc74f7806ad7a59b8d9f1d` | 725198 | 2026-12-14 19:19 |
| R2-3 | `runs-r2/decision/primary/decision.md` | Decision report, base vs the primary candidate: C1–C7 table and verdict. | `8c1904bc3f2951e37c1fc636bf55bb9e886b8daa7dbde7a6e258b6d982df8790` | 2318 | 2026-12-15 04:32 |
| R2-4 | `runs-r2/decision/primary/decision.json` | The same in machine-readable form, with the bootstrap intervals. | `c9c0d810f792cb948a5b6d213e231d69a48309f0cedd5812062303ffed9c92ed` | 4681 | 2026-12-15 04:32 |
| R2-5 | `runs-r2/decision/info-A_lr2e-5_s42/decision.json` | Information-only decision for seed 42. | `e416540c467f7836cd8bb43d523aafc970d17829f6367562a554ba58dd60d1a8` | 4667 | 2026-12-15 04:32 |
| R2-6 | `runs-r2/decision/info-B_lr2e-5_s44/decision.json` | Information-only decision for seed 44. | `245d3aefc3488787670c508c78e9dbdf147425c7d1e032ceb2e2441780353cf3` | 4673 | 2026-12-15 04:32 |
| R2-7 | `runs-r2/decisions.json` | Base on validation and the checkpoint interval, recorded before training. | `3718bd95d8cc1cd7889dbca11a1e11ec4241ac0de389821d2fa4fb7939864758` | 1400 | 2026-12-14 19:43 |
| R2-8 | `runs-r2/primary.json` | Validation-only choice of the primary candidate among the three seed runs. | `20dd16838dff770fce7f9412638021e60ccb4d3dd8c641a9a096c4e1f0ea613e` | 1552 | 2026-12-15 03:38 |
| R2-9 | `runs-r2/e1/base.jsonl`, `B_lr2e-5_s43.jsonl`, `A_lr2e-5_s42.jsonl`, `B_lr2e-5_s44.jsonl` | E1 outputs, 225 samples per model. Contains model outputs. | `c171a7e5…0450`, `3396ef80…e499`, `6dfcbe0a…f391`, `f9f8638d…c260` (full hashes in R2-1, "RESULTS") | 177269, 83433, 76491, 57669 | 2026-12-15 04:00–04:32 |
