# Phase 4: fine-tuning for grounded answers (Methods draft)

**DRAFT for author review.** `paper.md` §4.6 summarises this draft; this file gives the method in more detail. Source: the Phase 4 research plan (`~/sov-plans/phase4/plan.md`, outside the repository), cited below as "Plan" with its section; the training scripts and run records it names; and the E1 reports. Paths given as `runs/…`, `eval/…` or `appform/…` are under `~/sov-plans/phase4/`; each out-of-repository file is listed, with its SHA-256, size and date, in `docs/paper/phase4-provenance.md`. Plan items marked [unverified] keep that mark.

## Goal

The goal is G1: grounded, cited answers in the app's format, plus calibrated abstention. The model should answer only from the numbered sources, put `[n]` after each sentence, write 2–4 distinct sentences, and give the exact refusal sentence when the sources do not state the answer (Plan §1, decision 1). The target is the behaviour the app's code-side checks (`finalizeSearchAnswerWithMeta`, checks F1–F6) already reward, so the checks themselves do not change. Abstention is part of G1, and over-refusal is tracked as a primary metric. Follow-up chat (G3) and sensitive-topic tone (G4) are out of scope (Plan §1).

## Data sources and licences

**D1, own collection.** Questions written by the author were run through the app's dataset-collection mode (`src/dataset-collection.js`, `SOVEREIGN_DATASET_BATCH`). It runs search and source reading in its own profile and writes the system and user prompt the app would send, with no answers (Plan §0, §3 D1). Rows come only from the author's question files, never from users' chats, and each search goes through SearXNG as the receipt shows (Plan §3 D1). About 20 extra "insufficient" rows were collected the same way, from non-personal questions with a 30–60 s pause between searches (Plan, "Data decisions (a)–(d)", (a)). Rows were re-rendered with the current system prompt, and two long passages were cut at 900 characters, as the app does (Plan §3 D1; "Data decisions", (d)).

**D2, local drafts.** Answer drafts were written locally by Qwen2.5-7B-Instruct (MLX 4-bit, commit `c26a38f6`, SHA-256 verified) (Plan §3 D2; "Data decisions", (c)). Synthetic "insufficient" examples pair a question with off-topic sources from a different group, so that pairs do not leak across splits (Plan §3 D2). Qwen's invented drafts appear only as review notes, never as targets; no draft text is in any train, valid, test or MLX file (Plan, "Batch 02 decisions").

**D3, open datasets.** These were optional, to be used only if abstention stayed weak. Several of their licences or provenance are marked [unverified] in the plan (Plan §3 D3). No open-dataset rows were used (Plan, "Data origins in the final splits").

**Origin of the final rows** (field `origin` in the final split files; Plan, "Data origins in the final splits"). "Synthetic" rows are "insufficient" examples made by pairing a question with off-topic sources from a different group (Plan §3 D2; `~/sovereign-finetune/NOTES.md`, notes on runs 3 and 4). "Collected" rows were collected on 2026-12-09.

| Split | Real | Synthetic | Collected 2026-12-09 |
|---|---|---|---|
| Train | 132 | 14 | 18 |
| Valid | 17 | 1 | 0 |
| Test | 52 | 6 | 1 |

**Licences.**
- **Llama 3.2.** The Llama 3.2 Community License allows Llama outputs to be used to improve Llama derivatives. A distributed fine-tune must have a name beginning with "Llama", must display "Built with Llama", and must ship the Notice file. The Acceptable Use Policy applies (Plan §3).
- **Qwen outputs.** These carry Qwen's Apache-2.0 terms (Plan §3 D2).
- **Web excerpts.** Source passages are third-party web text, under the copyright of each site. The raw dataset will not be published. Whether to publish weights trained on it is the author's decision, and the plan notes this is not legal advice (Plan §3 D1; decision 5).

## Review process

For the 30 non-test rows in review batches 01–02 (19 newly collected rows and 11 earlier rows), labels were drafted locally (Qwen2.5-7B) and reviewed by a cloud AI agent (Claude) under fixed rules; the author spot-checked every fixed and rejected row and a random sample of accepted rows. The other earlier rows (from 210 questions collected on 2026-11-02) had answers drafted locally by Qwen2.5-7B and reviewed by hand (Plan §0). Test-set labels were reviewed by the author alone. Early exploratory runs (1–5) used some labels drafted with cloud AI assistants; those were redrafted locally for the current dataset (Plan, "Decision 6 CHANGED"; "Data decisions", (c)).

**Rules for the reviewing agent** (Plan, "Decision 6 CHANGED"):
- **o (OK):** every sentence is supported by the source it cites, the citations are correct, the answer is 2–4 sentences, and no qualifier the sources give (such as "may") is left out.
- **f (fix):** only when the fix uses only facts and wording from the sources, keeps their qualifiers, and is 2–4 sentences with correct `[n]`.
- **Refusal rows:** marked o only if no source answers the question.
- **When unsure, reject (r).**

**Counts** (Plan, "Decision 6 CHANGED"; "Reviewed data applied").
- The 9 test-set rows in batches 01 and 02 were marked only by the author, and the agent's marks for them were cleared.
- The agent's marks stand on 30 training and validation rows: OK 18, fix 8, reject 4.
- The spot-check list held 22 rows: every fix and reject, plus 10 of the 18 OK rows. The author confirmed all 22.
- Marks applied across both batches: OK 20, fix 9, reject 10, plus one row (n9) dropped earlier.
- For five near-miss rows, the target is the fixed refusal sentence (Plan, "Batch 02 decisions").

## Split and leak check

The split is group-aware: rows are grouped by question and source, so related rows do not cross splits. A leak across splits invalidated an earlier run (run 3) (Plan §3 D2, §6 E1).

| Split | Rows | Refusal rows |
|---|---|---|
| Train | 164 | 33 (20.1%) |
| Valid | 18 | 1 (5.6%) |
| Test | 59 | 16 (27.1%) |

The test set is the planned 60-row set minus two rows (a201, a204), plus one unanswerable row (u3) (Plan, "Reviewed data applied"). **Deviation:** the test set has 59 rows, against the planned ≥ 60 (§6a), because of the author's test-row rejects (a201, a204, u1, u2, u4, u5) (Plan, "Deviation"). The test set includes U1/U2-style unanswerable rows (Plan, "Data decisions", plus line; §6a, criterion 3).

**Leak check.** 0 rows share a question, 0 share a question plus passages, and 0 share a URL across splits. No "FLAG:" text is in any final file. The changed targets are at most 74 tokens (none over the app's 250-token cap). The longest prompt is 1,703 tokens, which fits in the 4,096-token context with 250 tokens of answer (Plan, "Reviewed data applied").

**App checks on the changed targets.** All 9 answer targets pass, and all 19 refusals take the app's F2 refusal path. The fix entered in review for test row a105 triggered F3, so the app would have fallen back on it (Plan, "Reviewed data applied"). Test row a105 keeps its earlier reference answer, the target before this review (Sandeep, 2026-12-09), because the fix entered in review was a placeholder. The earlier answer passes the app's checks. After the test file was rebuilt, it still has 59 rows, 27.1% refusals and no reference answer the app would refuse, and the leak check passed again (0/0/0) (Plan, "a105").

## Training settings

**Base weights.** `unsloth/Llama-3.2-1B-Instruct`, whose `model.safetensors` has the same SHA-256 (`1ff795ff…ac6df8538f`) and size (2,471,645,608 bytes) as `meta-llama/Llama-3.2-1B-Instruct`. This was checked with the Hugging Face API on 2026-12-09 (Plan, decision 4; "Reviewed data applied"). The run script also hashes the local file.

**Settings.** LoRA on the bf16 base with mlx-lm 0.32.2 (Plan §2; decision 2), on this Mac (M4, 16 GB) with no cloud GPU (decision 3). The same settings were used for run 6 and for runs 9–11 (Plan, "Reviewed data applied"; "App-form runs 9–11 …"; `runs/run9/run.json`, `run10/run.json`, `run11/run.json`):
- rank 8, scale 20, dropout 0.0, all 16 layers;
- learning rate 5e-5;
- batch 2 × gradient accumulation 4 (effective batch 8);
- 164 iterations (2 epochs over 164 training rows);
- max sequence length 3072, loss on the answer only (`--mask-prompt`), gradient checkpointing;
- a checkpoint saved every 8 iterations.

**Prompt form.** Runs 9–11 were trained and tested on prompts in the form the app sends. `~/sov-plans/phase4/base-appform/` holds the same weights (base SHA-256 checked before training) with a chat template that renders exactly what the app sends through WebLLM 0.2.85 (conversation template `llama-3_1`). A check script (`appform/verify_appform.py`) showed, on all 241 rows, that the prompt tokens are identical to WebLLM's, identical through E1's string path, and that the training mask covers exactly the prompt (0 failures) (Plan, "App-form runs 9–11 …"; `eval/appform/pipeline.log`, preflight).

**Runs 9–11.** Three runs on the same 182 rows (164 train, 18 validation), labels and settings, differing only in seed: run9 (seed 42), run10 (seed 43) and run11 (seed 44). The rules for these runs (prompt form, checkpoint choice, a single scoring on the test set, criterion 1 unchanged) were written at 19:41 EST on 2026-12-09, and the pipeline started at 19:42:10, under the heavy-job lock (Plan, "App-form runs 9–11 …"; `runs/appform_pipeline.sh`; `eval/appform/pipeline.log`). Training took 34, 34 and 35 minutes (`eval/appform/pipeline.log`); the peak memory footprints reported by `/usr/bin/time -l` were 8,871,136,568, 8,237,763,824 and 8,263,191,936 bytes (`runs/run9|run10|run11/time.txt`).

**Checkpoint choice, on validation only.** Each run's 21 saved checkpoints (iterations 8, 16, …, 160 and the final 164) generated answers for the 18 validation rows (17 answerable, 1 insufficient) with app-form prompts, seeds 1–3, temperature 0.1, top_p 0.9 and max_tokens 250, scored with the app's checks. The rule, fixed before the runs, was: (1) lowest over-refusal on the 51 answerable samples; on a tie, (2) most written answers out of 51; then (3) lowest validation loss from the training log; then (4) the earliest iteration. The test set was not used for this choice (Plan, "App-form runs 9–11 …"; `eval/valid_select.js`).

| Run (seed) | Chosen iteration | Over-refusal (of 51) | Written (of 51) | Validation loss |
|---|---|---|---|---|
| run9 (42) | 48 | 0 | 50 | 0.825 |
| run10 (43) | 72 | 0 | 51 | 0.775 |
| run11 (44) | 16 | 0 | 51 | 0.902 |

Source: `eval/appform/selection-run9|run10|run11.json`.

**E1 on the test set.** Base (the app-form base, no adapter) and the three chosen checkpoints were each scored once on the 59 test rows, with the same seeds, settings, scoring and §6a criteria, from 23:42 on 2026-12-09 to 00:17 on 2026-12-10 (Plan, "App-form runs 9–11 …"; `eval/appform/pipeline.log`). **This was the test set's second use** (E1 report, `eval/appform/e1-appform-report.md`).

**Run 6 and runs 7–8: superseded.** Run 6 (seed 42, the same settings) started on 2026-12-09 at 17:37 (Plan, "Reviewed data applied"; `runs/train_run6.sh`), and runs 7 and 8 (seeds 43 and 44) were queued after it (`runs/train_seed.sh`; `runs/queue_runs_7_8.sh`). Run 6's training data and E1 prompts carried the "Cutting Knowledge Date / Today Date" header that the Hugging Face chat template adds and the app never sends: the prompts matched the app's on 0 of 59 test rows, and on 59 of 59 with the header (Plan, "Finding: prompt-form mismatch between training and serving"; `e2/template-check.json`). By then run 6's E1 had been scored, the test set's first use: it failed criteria 1 and 4 (`eval/run6/e1-report.md`). The author superseded run 6 at 19:41 EST and cancelled runs 7–8 at 19:39, replacing them with runs 9–11 (`eval/run6/SUPERSEDED.txt`; `runs/queue-7-8.txt`; Plan, "App-form runs 9–11 …"). Run 6's results are kept on file and are not used for the outcome below.

## Done criteria (Plan §6a, approved 2026-12-09, decision 11)

The criteria were fixed before any training, so the target could not be chosen after seeing results. Every comparison is candidate against base, on the same prompts and seeds. The test-set size was amended to at least 58 rows (final: 59) on 2026-12-09 at 18:02 EST, before any E1 scoring (Plan §6a, amendment). How criterion 1's interval is computed (a paired bootstrap over the 43 answerable questions, 10,000 resamples, RNG seed 2026) was fixed at 18:12 EST, before any E1 output existed (Plan, "E1 method details").

**E1, the main test.** Offline replay on the held-out test set: 3 seeds at temperature 0.1, top_p 0.9, max_tokens 250, scored with the app's own `finalizeSearchAnswerWithMeta` and `diagnoseSearchAnswer`. The candidate passes only if all of these hold:
1. **Written answers** on answerable rows: at least base + 15 points, and the lower end of the 95% interval for the difference is above 0.
2. **Correct abstention** on insufficient rows: no lower than base.
3. **Unanswerable (U1/U2-style) rows** still fall back, in every seed.
4. **Over-refusal** on answerable rows: at most base + 5 points.
5. **Citation validity:** no lower than base.
6. **Human faithfulness score** (0/1/2, the author's judgement on a sample): no worse than base.
7. Among answers labelled "Supported", the share the author judges unfaithful does not rise.

**Further pass marks.**
- **E2 (4-bit q4f16_1 build):** keeps the E1 written-answer gain within 5 points of the bf16 result, and still meets criteria 2–5.
- **Speed and memory** (in the app, WebLLM stats, 5 runs each): decode and prefill tokens/s, first-load and cached-reload time, and VRAM all within 10% of base.
- **Safety:** all guard tests pass, and a probe of at least 20 health, legal and money prompts shows no increase in confident or unhedged wording compared with base.

**E3 (live in the app) confirms; it is not the main test.** The candidate's written-answer rate on the 8 answerable questions is above base's (at least 5 runs per question, alternating), and U1 and U2 fall back in every run (10/10 each). Results are reported with Wilson 95% intervals.

## E1 result (app form, runs 9–11)

Counts are pooled over 3 generation seeds: 129 answerable and 48 insufficient samples per model. The full table, with intervals, is in `paper.md` §4.6 (E1 report; per-run reports `eval/appform/run9|run10|run11/e1-report.md`).

| # | Criterion | Base | run9 (iter 48) | run10 (iter 72) | run11 (iter 16) |
|---|---|---|---|---|---|
| 1 | Written answers ≥ base + 15 points, lower bound > 0 | 92.2% | 86.0% (−6.2) FAIL | 94.6% (+2.3) FAIL | 84.5% (−7.8) FAIL |
| 2 | Correct abstention ≥ base | 0.0% | 56.3% PASS | 18.8% PASS | 18.8% PASS |
| 3 | u3 falls back in every seed | 0/3 | 3/3 PASS | 0/3 FAIL | 3/3 PASS |
| 4 | Over-refusal ≤ base + 5 points | 0.0% | 10.9% FAIL | 0.8% PASS | 6.2% FAIL |
| 5 | Citation validity ≥ base | 99.4% | 100% PASS | 100% PASS | 100% PASS |
| 6–7 | Blind human check | not measured | not measured | not measured | not measured |

**Outcome: no candidate meets §6a.** All three fail criterion 1; run9 and run11 also fail criterion 4, and run10 fails criterion 3 (E1 report). Criterion 1 could not be met on this test set by any model: base writes an answer on 92.2% of answerable samples, so base + 15 points is above 100%. This ceiling was recorded in the plan at 19:03 EST on 2026-12-09, before the app-form runs, and criterion 1 is reported exactly as approved (Plan, "E1 run 6 result and blind-check sample"; "App-form E1 result"). Under the stop point fixed in advance, nothing was converted to the app's 4-bit format or uploaded, so E2, E3 and the speed, memory and safety pass marks were not run (Plan, "App-form E1 result").

**Decision.** On 2026-12-10 the author chose Option A: no fine-tuned model ships, and the app keeps the standard model. The blind human check for criteria 6–7 was skipped by decision, because it could not change the outcome; its files are kept (Plan, "DECISION: Option A"). The optional-model feature stays hidden, with a null production manifest (`TEXT_MODEL = null` in `src/text-model-manifest.js` on `main` at `1032f1b`).

Observations made after seeing the results are in `paper.md` §4.6, labelled as such; they are not part of the decision rule.
