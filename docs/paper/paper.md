# Sovereign: A Research Browser with On-Device AI and a Per-Question Privacy Receipt

**DRAFT for author review. Not for submission.** Every number below is taken from a file in this repository or from the project's Phase 4 planning, evaluation and test-run files, and cited inline. The Phase 4 files are kept outside the repository; each is listed with its SHA-256, size and date in `docs/paper/phase4-provenance.md`. File references are relative to the repository root. "HANDOFF" means `docs/HANDOFF.md`; the heading named after it is the section that holds the evidence. Phase 3 (local image generation, Tasks 3a–3f) is complete and merged into `main` at `e996cde`; the image claims are evidence rows C24–C32 in `docs/evidence.md`, the image audits are I-1 and I-2 in `docs/audits/`, and design and test details are cited to their HANDOFF sections ("3e PLAN", "3e CHANGES", "3e results", "3e REVIEW", "3f audits", "3e manual tests, final", "3e DONE and 3f DONE"). The Phase 4 optional-model feature (hidden) and a fix for a crash at quit are merged into `main` at `1032f1b` (§4.2, §4.6). External sources are numbered [1]–[16] and listed under References.

Author: Sandeep Shah, Department of Computer Science, Morgan State University

---

## Abstract

Research assistants built on large language models usually send users' questions, documents and chat histories to cloud services, and users cannot see what leaves their device. The risk is greatest for sensitive questions about health, money, immigration or personal crises (README.md, Abstract). We describe Sovereign, an Electron desktop browser that runs a small language model (Llama 3.2 1B Instruct, 4-bit) on the user's laptop through WebLLM and WebGPU, with no cloud fallback (docs/evidence.md, C1, C2). Sovereign combines a per-question Privacy Receipt that lists every app request and its purpose; an Offline mode that blocks the app's traffic at several layers except to allowlisted local services; a sensitive-topic guard that checks questions in 15 categories before any search and answers crisis messages with fixed support text; offline encyclopedia retrieval from a loopback-only Kiwix server; and trust labels, computed in code, that show whether each answer sentence cites a source (docs/evidence.md, C3–C15). Sovereign also generates images on the device (SD-Turbo on ONNX Runtime Web), with a prompt filter, a fail-closed NSFW output check, a visible "AI-generated" mark on shown and saved images, no image history, and one Privacy Receipt per generation that never holds the prompt (docs/evidence.md, C24–C32).

We evaluate the system with hostname-level captures of every connection made by the app's processes, compared against the exported receipt; a packet capture of the Kiwix container; automated unit and end-to-end tests; and recorded manual test rounds. In audits of the current build, every captured host appeared in the receipt and no cloud AI host was contacted; Offline, the app made no connections; a blocked sensitive question added no new hosts; and the Kiwix container sent no outgoing packets (docs/audits/). Two image audits, Online with the image models downloaded during the run and Offline for the whole run, both passed: nothing was captured outside the receipt, no cloud AI host was contacted, every image receipt reported 0 network requests, a test word typed in the run was found nowhere, and the Offline run captured no hosts (docs/evidence.md, C24–C28). Answer quality is limited: in a small probe, written and cited answers for answerable web questions rose from 2/24 to 14/16 after prompt and length changes, but a later manual round produced a written answer in only 2 of 4 attempts, and "Supported" does not mean the answer is correct (HANDOFF, Phase 2.5). Image generation stayed within a 7 GiB memory limit after a memory fix, but narrowly: peaks of 6.25–6.96 GiB were measured on one 16 GB Mac with Chrome and VS Code open (README.md, "Status and roadmap"; HANDOFF, "3e results", "3e manual tests, final"). The image safety check falsely blocked none of 100 safe images in each of two runs; its detection of unsafe images was not tested, and the image safety claim is marked not complete (docs/evidence.md, C30). All audits were run once, on one Mac and one network.

---

## 1 Introduction

### 1.1 Problem

People increasingly use AI assistants for research, including questions they would not want stored by a third party. Widely used assistants run the model in the cloud, so the prompt, any attached documents and the answer leave the device; for example, OpenAI's privacy policy states that it collects the input to its services, "including your prompts and other content you upload, such as files" [11]. Users have no practical way to see what was sent or to whom (README.md, Abstract and "Research question").

The project's research question is: can a research assistant that people use for real, and sometimes sensitive, questions keep its AI entirely on the user's laptop, make every remaining network request visible, and be honest about how much each answer can be trusted? (README.md, "Research question").

### 1.2 Contributions

This draft reports a working prototype and its evaluation on one laptop:

1. **On-device AI with no cloud fallback.** Text answers are generated by a 1B-parameter model running in WebGPU inside the app; if the model is not ready, the app says so rather than falling back to a service (docs/evidence.md, C1, C2).
2. **A per-question Privacy Receipt** that lists each app request (search, source pages, images, model setup, local knowledge) with its host and purpose, checked against a list of known cloud AI hosts and exportable as JSON, together with a documented procedure for comparing it with an independent hostname capture (docs/evidence.md, C3, C3a; docs/audits/RUNBOOK.md).
3. **A layered Offline mode**, the default for new installs, that blocks the app's traffic except to allowlisted loopback services (docs/evidence.md, C4–C6).
4. **A sensitive-topic and crisis guard** that runs before any search or local lookup (docs/evidence.md, C8, C8a, C9).
5. **Trust labels for answers**, computed in code rather than by the model, including removal of uncited sentences and a "Sources disagree" signal (docs/evidence.md, C13, C15).
6. **Local image generation with layered safety and labelling**: a prompt filter in page and worker, a fail-closed NSFW output check, a visible "AI-generated" mark and machine-readable metadata on saved files, no image history, and one receipt per generation that holds no prompt and reports a measured network count. It is measured for memory and safe-set false blocks and checked by two hostname-capture audits, Online and Offline (docs/evidence.md, C24–C32; HANDOFF, "3c final measurement", "3d memory fix", "3f audits", "3e DONE and 3f DONE").
7. **An evidence discipline**: every README claim is mapped to code, a test or a recorded check, with an explicit status of proven, partly proven, or not claimed (docs/evidence.md, status key).

---

## 2 Related work

**In-browser and on-device LLM inference.** WebLLM is an open-source JavaScript engine that runs language models inside the browser, using WebGPU for the GPU and WebAssembly for the CPU, behind an OpenAI-style API; its WebGPU kernels are produced with the MLC-LLM and Apache TVM compilers, and its authors report keeping up to 80% of native performance on the same device [1]. MLC LLM itself is a compiler and deployment engine that targets WebGPU, Metal, Vulkan, CUDA and other back ends [2]. Sovereign uses WebLLM unchanged as its text engine (docs/evidence.md, C1) and contributes no inference technique. Its contribution is the browser around the engine: network gates, an Offline mode and a per-question receipt, so that the claim "the AI is local" can be checked rather than assumed.

**Privacy transparency and traffic auditing.** TaintDroid tracked sensitive data through Android apps with dynamic taint analysis and found 68 instances of potential misuse across 20 of 30 popular apps [3]. ReCon inspects mobile apps' network traffic, uses machine learning to flag leaks of personal data, and lets users block or replace them [4]. Apple's App Privacy Report shows, for the past 7 days, which domains each app and the websites inside it contacted [5]. These tools observe an app from outside, without its cooperation. Sovereign works the other way round: the app itself declares each request and its purpose, per question, and an independent hostname capture (§4.1) checks that the declaration is complete. Like App Privacy Report, it works at the level of hostnames, not contents.

**Retrieval-augmented generation and citation faithfulness.** Retrieval-augmented generation conditions a generator on passages retrieved for each question [6]. ALCE is a benchmark for answers with citations that scores fluency, correctness and citation quality automatically [7]. An audit of four generative search engines found that only 51.5% of generated sentences were fully supported by their citations and only 74.5% of citations supported their sentence [8]. Sovereign's trust labels check only that each sentence carries a valid citation (§3.4), a weaker property than the support these studies judge, and the Supported-but-wrong answers in §4.3 are an instance of the gap they measure. Claim-level evaluation of this kind is future work (§6).

**NSFW classification and generative-image safety.** A red-teaming study of the Stable Diffusion safety filter found that it targets sexual content but ignores violence and gore, and that it is easy to bypass [9]. Across four text-to-image models and four prompt datasets, another study found about 14.56% of generated images unsafe [10]. Sovereign's image model, SD-Turbo, is distilled from Stable Diffusion 2.1 with adversarial diffusion distillation, which allows sampling in 1 to 4 steps [14, 15]. Its output check is a third-party image classifier [16] run fail-closed at a stricter threshold, paired with a prompt filter that also covers gore and photorealistic real people (§3.6). Like the filters studied, it has not been tested against adversarial prompts, and its detection rate on unsafe images has not been measured (§4.5).

**Content provenance and AI labelling.** The C2PA specification defines manifests: signed claims that bundle assertions about an asset and are bound to it [12]. The IPTC Digital Source Type vocabulary defines `trainedAlgorithmicMedia`, "Created using Generative AI", for media made by a model trained on captured content [13]. Sovereign writes this IPTC term in an unsigned XMP packet and adds a visible mark (§3.6). It does not produce a C2PA manifest, so its metadata is easy to strip or forge; the visible mark is the backstop, and it too can be cropped (§5).

---

## 3 Design

Figure 1 in README.md ("Architecture") shows the components: an Electron app whose main process holds the network gates, Offline mode, the sensitive-topic guard and the Privacy Receipt; WebLLM on WebGPU in the app; and SearXNG and Kiwix in Docker, bound to `127.0.0.1` (README.md, "Architecture").

### 3.1 Local AI

Answers are generated on the laptop with WebLLM on WebGPU. The default model is Llama 3.2 1B Instruct in the MLC `q4f16_1` build (docs/evidence.md, C1). There is no cloud AI client and no cloud fallback; this rests on the code and the audits rather than a dedicated automated test (docs/evidence.md, C2). The model is downloaded once, on first use, from Hugging Face and GitHub (about 705 MB plus a small WebGPU runtime library), is recorded in the Privacy Receipt, and is never downloaded while Offline (README.md, "Setup"; docs/evidence.md, C2a). With the model on disk, Ask AI answers Offline (docs/evidence.md, C22).

What can leave the laptop is limited to search queries (through the local SearXNG instance to its search engines), requests for the source pages and images an answer uses, the one-time model download, and the websites the user visits. In the app, prompts, model answers, attached documents and chat history are not sent to any AI service (README.md, "Architecture"). Attached PDF, TXT, MD and CSV files are parsed on the laptop (docs/evidence.md, C17).

### 3.2 Offline mode

New installs start Offline; a profile whose preferences cannot be read also starts Offline; a profile from before Offline mode existed starts Online with a one-time choice (docs/evidence.md, C5). While Offline, the app's requests are blocked except to loopback addresses on a user allowlist (docs/evidence.md, C4).

Blocking is layered. The Task 1a plan defines five layers applied to every Electron session: (1) request filtering in `webRequest.onBeforeRequest`; (2) a "black-hole" proxy to a closed loopback port, which catches what request filtering never sees (preconnects, DNS prefetch, WebRTC TCP fallback); (3) a DNS defence-in-depth setting; (4) a WebRTC IP-handling policy that disables non-proxied UDP; and (5) a code gate at every main-process network exit (HANDOFF, "Offline mode (Phase 1, Task 1a)", PLAN §3.2). The code lists the same five layers plus a sixth, a `connect-src` content security policy added to pages while Offline (README.md, "Offline mode"; `src/main.js`, comment "Offline mode. Layers (PLAN §3.2)"). Layer 3 is still in place after all app DNS was moved to the macOS resolver (§3.3): while Offline, Chromium's built-in resolver is pointed at an unreachable DNS-over-HTTPS address on loopback (`https://127.0.0.1:9/dns-query`); while Online, the built-in resolver is switched off, so lookups go through macOS (`src/main.js`, `applyHostResolverMode`, at `e996cde`). Strengthening the tests showed that WebTransport bypasses request filtering, so layer 1 alone is not enough for QUIC (HANDOFF, Task 1a, line "Strengthening the test exposed…").

A blocked page shows a local notice with a **Go Online** button that asks for confirmation (docs/evidence.md, C4). Separately, in both modes, redirects to private addresses are refused, redirects are capped at 5, and `https`→`http` downgrades are refused (docs/evidence.md, C7).

### 3.3 Privacy Receipt

Every request the app makes for search, answers, images, model setup, image generation and local knowledge is listed per question with its destination host and a purpose label such as "search", "source page" or "local knowledge". Each receipt is checked against a list of known cloud AI hosts (`CLOUD_AI_HOSTS` in `src/privacy-receipt.js`) and can be exported as JSON (README.md, "Privacy Receipt"; docs/evidence.md, C2, C3).

Two scope choices are deliberate and disclosed. Ordinary website tabs are not in the receipt, because they are ordinary browsing. SearXNG's requests to search engines come from its Docker container, not from the app, so they appear in neither the receipt nor the app capture (README.md, "Limits of this audit"; docs/privacy-audit.md §7). Image thumbnails are loaded directly from search engines' image servers and are listed as image rows; those servers see the user's IP address (docs/evidence.md, C3b).

DNS: the app performs all lookups through the macOS resolver and does not use its own DNS-over-HTTPS, so that its DNS can be accounted for by the audit. The trade-off is that, unless macOS is configured for encrypted DNS, hostnames are visible on the network (README.md, "DNS").

### 3.4 Trust labels for answers

Each answer receives one of five labels computed in code: **Supported** (every sentence cites a source), **Partly supported**, **Source excerpts** (the model could not write a reliable answer, so passages are copied verbatim from the sources), **Not found**, and **No sources** (README.md, "Answer trust labels"; docs/evidence.md, C13). Sentences without a valid citation are removed and counted. When sources give different values for the number the question asks about, the answer shows "Sources disagree" (docs/evidence.md, C15).

"Supported" does not mean verified: it checks that each sentence has a citation, not that the cited source says it (docs/evidence.md, C14). A narrow guard added in Phase 2.5 handles questions that name a date or number: a source counts only if it contains that anchor with a subject word from the question in the same or an adjacent sentence; otherwise the answer falls back to Source excerpts or is capped at Partly (HANDOFF, Phase 2.5, "Narrow U2 guard" and "Tightened U2 guard"; docs/evidence.md, C14).

Local answers from Kiwix cite the local article and show "Local knowledge as of <date>"; off-topic local results are dropped so the app says Not found rather than cite an unrelated article (docs/evidence.md, C11, C12).

### 3.5 Sensitive-topic and crisis guard

Before any web search, image search, source reading or local-knowledge search, the question is checked against 15 categories, including health, mental health, legal, financial, immigration, and sexual orientation or gender identity. A flagged question is not searched; the user sees a notice and can choose "Search anyway…". The default setting, Strict, also flags general questions in these areas (README.md, "Sensitive-topic guard"; docs/evidence.md, C8). Messages about self-harm or harming others are checked first, receive a fixed reply with support resources, and never reach any search or local knowledge (docs/evidence.md, C8a). The guard is English pattern rules, not a safety service, and contacts no one; its crisis texts await professional review and its helpline numbers must be re-verified before release (README.md, "Before releasing"; docs/evidence.md, C8a).

### 3.6 Local image generation and its safety

**Status.** Through Task 3d, generation ran only in gated test runs and a developer path with a throwaway profile (HANDOFF, "3c follow-up … gating"; "3d DONE"). Task 3e built it into the normal app: it removed the test-only switches that enabled it, the throwaway-profile requirement, and the developer launcher `npm run dev:image` with its tests (HANDOFF, "3e CHANGES", "Turning it on"). The image page opens from **File → New Image Tab**, from a **"Create an image"** button on the new tab page, or by typing `sovereign://image/`; each opens an empty page, and no entry point passes text into it (HANDOFF, "3e PLAN" §6; "3e CHANGES"; "3e results", test 1). Generation still refuses until both pinned models, SD-Turbo and the NSFW classifier, have been downloaded and verified; before that, the page says the model is not downloaded and starts nothing (HANDOFF, "3e PLAN" §7; "3e results", test 8). Only one image is made at a time, app-wide: while one image tab holds a run, Generate in another tab is refused before any other check and makes no receipt (HANDOFF, "3e follow-up fixes, second set", item 1; "3e manual tests, final", test 7). By the approved plan, 3e was merged only after Task 3f's capture audits passed on exactly that code (commit `17029f2`); Task 3f then added the audits, evidence rows C24–C32 and the README section, and Phase 3 was marked done on 2026-12-09 (HANDOFF, "3f PLAN"; "3f audits"; "3e DONE and 3f DONE").

**Engine.** Images are generated in a Web Worker with ONNX Runtime Web 1.31.1 on WebGPU, pinned and bundled with no CDN, using the project's own fp16 ONNX conversion of SD-Turbo [15], pinned to a Hugging Face commit and verified by SHA-256 (HANDOFF, Phase 3 §8, D3 and D12). There is no cloud image service and no cloud fallback (docs/evidence.md, C24). The models (the image model, 2.52 GB, and the safety classifier, 172 MB) download only when the user clicks **Accept licence and download**, after the licence and its use restrictions are shown; every request is in the Privacy Receipt and every file is verified by SHA-256 (README.md, "Local image generation"; docs/evidence.md, C25, C31). Nothing downloads while Offline; this rests on two tests (`image-model-setup` case (b) and `image-model-download`), which refuse before any request, not on an audit (docs/evidence.md, C25). With the models on disk, generation works Offline (docs/evidence.md, C27). Generation is staged: text encoder, UNet, VAE decoder and classifier are each created, run and released per image, and the chat model is unloaded during generation (HANDOFF, "3d memory fix"; "3c final measurement"). The image page runs in its own in-memory session (`sovereign-image`), and the internal image routes are served only to that session (HANDOFF, "3c R2 adopted, image-tab session…").

**Prompt filter.** `src/image-safety.js` checks, in order: crisis (reusing the existing guard and its fixed reply), minors paired with body, clothing-state or suggestive terms, sexual or nude content for anyone, extreme gore, and a photorealistic depiction of a real named person (cartoon and painting styles of named people are allowed; a photo cue wins over a style word). It normalises disguised spellings (Unicode look-alikes, zero-width characters, leetspeak, spaced or doubled letters) and returns only `{ blocked, category }`, never the prompt or what matched (HANDOFF, "3d PLAN" §1 and "3d CHANGES"). Named people are detected with a bundled list built from Wikidata (CC0): 19,635 people with at least 40 sitelinks (HANDOFF, "3d CHANGES"), plus Title-Case and honorific patterns (HANDOFF, "3d PLAN" §1, rule 5). The same filter runs again in the worker before generation, so a prompt that bypasses the page is still refused; the main process never sees the prompt (HANDOFF, "3d approval", E11; "3d CHANGES"; "3e REVIEW").

**NSFW output check, fail closed.** Every output passes through an NSFW image classifier (the project's fp16 ONNX conversion of Falconsai `nsfw_image_detection` [16], Apache-2.0, pinned) as a fourth pipeline stage. An image is blocked if p(nsfw) ≥ 0.20, stricter than the model's own 0.5 argmax (HANDOFF, "3d PLAN" §3; "3d DONE"). Pixels leave the worker only after the check passes, so there are no previews; on a block, fault or Stop they are zeroed. If the classifier is missing, changed, corrupted, returns NaN or the wrong shape, or a GPU error occurs, no image is shown (HANDOFF, "3d REVIEW … final"). The original model card reports `eval_accuracy` 0.980375 on its developer's own proprietary evaluation data, with no published recall; the project did not re-measure accuracy and claims no recall figure (the project's approved classifier README, `Sandy231/nsfw-image-detection-onnx-fp16` at revision `3fe379e`, "Accuracy", quoting the original card [16]; HANDOFF, "3d PLAN" §3 and "3d classifier files for Hugging Face"). That README is published with the pinned classifier files, not stored in this repository.

**Label, mark and Save.** A label bar, **"AI-generated image"** · "SD-Turbo, generated on this Mac", with the **Save image…** button, sits above the image in the same figure, and the image is sized so that the bar and the whole image fit in the view together. This fixes the 3c finding that the label sat below the fold, which had been a must-fix before generation could be enabled (HANDOFF, "3c DONE", item 2; "3e CHANGES"). A visible "AI-generated" mark, white on an opaque near-black box of 219 × 42 px in the bottom-right corner of the 512 × 512 image, is drawn on the image shown in the app and, by the main process, on every saved file; there is no setting or message field that turns it off (HANDOFF, "3e PLAN" §2; "3e CHANGES"). Save writes a PNG whose only text chunks are `Software` "Sovereign (local SD-Turbo)", `Comment` "AI-generated image", and an XMP packet with the IPTC digital source type `trainedAlgorithmicMedia` [13] and the description "AI-generated image". The prompt, seed, settings, time, app version, user name and file path are never written, and the file name and folder are not recorded anywhere (HANDOFF, "3e PLAN" §3; "3e CHANGES"). The metadata is unsigned and is not a C2PA manifest [12]. Copy Image, drag and the context menu are disabled on the image tab, so Save is the only way an image leaves the app other than a screenshot (HANDOFF, "3e PLAN" §3; "3e CHANGES").

**No image history.** Images are not kept: the image session is in memory with no cache, the page uses no storage APIs, pixel copies are zero-filled when replaced or saved, image tabs are not restored after a restart, and Reopen Closed Tab gives an empty page (HANDOFF, "3e PLAN" §4; "3e CHANGES"). A test with real app processes generates, saves, replaces and stops images, quits, and then searches the profile and temp folder; in the recorded manual round, a canary prompt was found in 0 profile files and not in the app's output, and no new image files appeared in the profile (HANDOFF, "3e CHANGES", `image-history`; "3e results", test 7).

**One receipt per generation, with no prompt.** The approved policy is that image receipts never store the prompt (HANDOFF, Phase 3 §8, D4). Since 3e, each Generate that reaches the prompt filter makes one `image-generation` receipt; refusals because the model is missing or memory is low make none, since nothing ran (HANDOFF, "3e PLAN" §5). The page sends the main process only the outcome (made, blocked, stopped or error), a blocked category, and the step count; model and filter versions come from the main process's own files (HANDOFF, "3e PLAN" §5; "3e CHANGES"). A crisis prompt is recorded only as blocked, with no category, and a unit test checks that no receipt ever contains a crisis category (HANDOFF, "3e approval"; "3e CHANGES"). The receipt's network count is measured, not written in: it is the number of http, https and WebSocket requests that the image session's request filter saw between the start and end of the run (HANDOFF, "3e CHANGES"). Requests from other sessions (ordinary tabs, Ask AI) and the main process's own requests are not in that count (`src/main.js`, `countImageSessionRequest`). Because the one-at-a-time rule above leaves only one run open, two runs can no longer count each other's requests (HANDOFF, "3e REVIEW", known limit 1; "3f PLAN", decision G4, withdrawn). The count still includes any web request made in the image session during the run, whichever image tab made it, so it can over-report. The image page's content security policy allows no http(s) connections (`src/main.js`, `IMAGE_PAGE_CSP`), and an end-to-end test shows that a request forced in the image session during a run is counted as 1 (`tests/electron/image-ui.test.js`, section 5). A worker-request test (`tests/electron/image-worker-net.test.js`) sends http, https and WebSocket requests from the image page and from its worker during a run. In the app as shipped, the security policy blocks every one, and a local server sees no connection. In a copy with that policy loosened, every one reaches the server and is counted in the receipt, the worker's included. So for these request types the count can over-report but never under-report; the capture audits (§4.1) remain the independent check. Saving adds a row to the same receipt that records no file name or folder (HANDOFF, "3e PLAN" §5). The model-download receipt was checked in a real download (HANDOFF, "3d real download from Settings"), and a canary test found the unique test token absent from the profile and from the main process's output (HANDOFF, "3d REVIEW … final").

---

## 4 Evaluation

All results below are from one MacBook Air (Apple M4, 16 GB unified memory, macOS 26.6.2) on one home network (HANDOFF, Phase 3 §0; README.md, "Limits of this audit"; docs/audits/*.txt headers).

### 4.1 Network audits

**Method.** mitmproxy's macOS local capture mode targets Sovereign's own Electron executable (main process and helpers) with TLS passthrough, so it records hostnames only; no CA is installed and loopback is not logged. macOS resolver lookups made for Sovereign are recorded as `dns:<server>` lines, which show which nameservers were asked but not which names. `scripts/audit-compare.js` then compares the capture with the exported receipt and reports PASS only if every captured host is in the receipt and no known cloud AI host appears (docs/audits/RUNBOOK.md; docs/privacy-audit.md §6; docs/audits/2026-11-19-online-local.txt, header). An earlier session-proxy method missed the main process's own Node requests; it was superseded after a run showed that coverage gap (docs/audits/2026-11-19-online.txt, appended note; docs/privacy-audit.md, note).

**Results.**

| Run (file in `docs/audits/`) | Mode | Result |
|---|---|---|
| Dry run, `2026-11-19-dryrun-local.txt` | Online | Capture saw both main-process source-page requests and Chromium-helper thumbnails and tabs; the two browsing tabs (example.org, example.com) were captured but not in the receipt, as designed. Passed all 7 dry-run conditions (appended note). |
| Online, `2026-11-19-online-local.txt` | Online, new profile, model downloaded during the run | 13 hosts MATCHED, 0 in capture but not in receipt, 0 bare IPs, DNS only to system nameservers. PASS. |
| Offline, `2026-11-19-offline-local.txt` | Offline, whole run | No connections and no `dns:` lines from the app; whole-machine DNS check: 574 port-53 lines, 0 naming hosts the app used Online. PASS. |
| Sensitive chat, `2026-11-20-sensitive-local.txt` | Online, Strict | 0 new lines after the sensitive question relative to a post-model-load baseline; the test word found 0 times in the exported receipt and 0 times in the capture. PASS. |
| Kiwix container, `2026-11-22-kiwix-capture-summary.txt` | Offline, 6 questions | tcpdump in the container's network namespace: 45 connection starts, all inbound to port 8080; 0 outgoing packets not from port 8080; 0 DNS, UDP, ICMP or IPv6 lines. |
| Offline re-audit after Task 2d, `2026-11-24-offline-local-2d.txt` | Offline | 0 hosts, 0 `dns:` lines. PASS. Supporting whole-machine tcpdump not run. |
| Online re-audit after Task 2d, `2026-11-27-online-local-2d.txt` | Online, model cached | 5 hosts MATCHED, 0 uncaptured. PASS. |
| I-1, image Online, `2026-12-08-image-online-local.txt` | Online, chat model cached, image models downloaded during the run | 2 hosts MATCHED (`huggingface.co`, `us.aws.cdn.hf.co`), 0 in capture but not in receipt, 0 bare IPs, DNS only to a system nameserver. 4 image receipts (3 made, 1 blocked), each "0 network requests". Test word 0 / 0 / 0 in capture, receipt export and audit file. PASS. |
| I-2, image Offline, `2026-12-08-image-offline-local.txt` | Offline, whole run, copy of I-1's profile with both image models on disk | 0 hosts, 0 `dns:` lines. 4 image receipts (made, blocked, stopped, made; the run included a Save), each "0 network requests". Whole-machine DNS check: 238 port-53 lines, 0 naming `huggingface.co` or `hf.co`. Test word 0 / 0 / 0. PASS. |

Both image audits ran on commit `17029f2`, the 3e code that was then merged; the "uncommitted files" in their headers are the audit files themselves (HANDOFF, "3f audits"). The Offline download refusal was not exercised in I-2, because with the models ready the page shows no download button; that claim rests on tests (§3.6; docs/evidence.md, C25). I-1's "Hosts captured: 3" counts its 2 hostnames plus 1 `dns:` line, as explained next.

The Online file's last line reads "Hosts captured: 15". That line is the line count of the raw capture file (`wc -l < mitm-hosts.txt`, docs/audits/RUNBOOK.md, Run 1 summary step), which holds the 13 hostnames listed under MATCHED plus the 2 `dns:` resolver lines listed in the same file. The number of hosts is therefore 13, as README.md states; the 2026-11-27 run shows the same pattern (5 hostnames plus 2 `dns:` lines, "Hosts captured: 7").

**Offline probes in end-to-end tests.** While Offline, WebTransport to a non-allowlisted local port sent 0 datagrams (1 in the Online control), and STUN and beacons sent nothing (README.md, "Results so far"; docs/evidence.md, C6).

**Unattributed requests.** The 2026-11-20 sensitive-run export also counted 2 requests with "no known origin". A 2026-11-28 re-run reproduced 2 and pointed to a double count of the app's own two SearXNG searches; after the fix, a fresh run counted 0. This fresh run was checked from the receipt export only, without a network capture, and the original 2 could not be matched to rows (docs/evidence.md, C3, marked partly proven).

### 4.2 Automated tests

As counted on 2026-11-22: 21 unit and integration test files run by `npm run check`, and 20 Electron end-to-end suites, one of which (`media-chat-live`) needs the internet (docs/evidence.md, C19). The suite has grown since: as counted on 2026-12-09, `npm run check` runs 40 unit and integration test files and `package.json` defines 34 Electron suites (docs/evidence.md, C19). At the end of Phase 2.5, 23 Electron suites (excluding `media-chat-live`) exited 0 (HANDOFF, Phase 2.5, "Test results after the tightening"); at the end of Task 3d, 33 Electron suites were run with 32 exiting 0, `media-chat-live` exiting 1 because no local SearXNG server was running (HANDOFF, "3d decisions … and fixes"). In the 3e full sweep, every suite exited 0 except `media-chat-live` (again no SearXNG) and two image suites whose 3d assertions did not expect the new per-generation receipt; both were updated, and the re-runs of the image suites all exited 0 (HANDOFF, "3e results"). `npm run check` exited 0 after the last 3e change (HANDOFF, "3e results"). In the 3f sweep on `17029f2`, 33 suites exited 0 and `media-chat-live` exited 1, again because no SearXNG was running on the test Mac (docs/evidence.md, C19). Not every Electron suite is re-run for every change (docs/evidence.md, C19).

**Test reliability: a crash at quit.** Sources outside the repository are cited here by file name under `~/sov-plans/phase4/` and listed in `docs/paper/phase4-provenance.md`. During Phase 4, the sensitive-guard and chat-deletion suites failed intermittently on the optional-model branch (3 of 5 and 4 of 5 runs, against 5 of 5 each on `main`), and the failures were first attributed to that branch (HANDOFF, "Phase 4 week 2 CHANGES … and REVIEW"; "Phase 4 DECISION: Option A", item "Week-2 fix REVIEW"). They were not branch-specific: in natural ui-smoke and stage1-usability runs, 1 of 80 failed on `main` and 4 of 80 on the branch, a difference that was not significant, and every failure was the same crash (`week2-fix2-report.md` §0, §5). The crash already existed on `main`: a V8 abort in the main process at quit ("Invoke in DisallowJavascriptExecutionScope", SIGTRAP). The hidden model-setup window was destroyed in `before-quit`, and its internal WebContentsView was then garbage-collected during shutdown; a small set of elimination runs (3 per variant) pointed to that window (`quitfix-report.md` §2). Crashes and killed runs also made macOS show a "reopen windows?" prompt at the next launch, which hung later runs (`week2-fix2-report.md` §0). A probe that forces garbage collection every 25 ms made the crash reproducible: an unmodified copy of `main` crashed in 5 of 5 runs, and in 0 of 5 without forced GC. The fix leaves the hidden window to the normal quit instead of destroying it in `before-quit`. With the fix, the forced-GC probe crashed in 0 of 10 runs, and natural ui-smoke and stage1-usability runs crashed in 0 of 80 each (`week2-evidence/quitfix-agentG-20261210-1108/summary.tsv` and `tally.md`). These runs used scratch copies of Electron with their own bundle ids, one run at a time (`quitfix-report.md` §1). A rare TypeError dialog in `destroyWindowTabs` on window close, which kept the app open and hung a test, was fixed with checks for missing tab contents; a new test, `tests/electron/window-close-teardown.test.js`, failed in 3 of 3 runs on unmodified `main` and passed in 3 of 3 with the fix (`quitfix-report.md` §4). The fix was merged as pull request #25 before the optional-model branch was merged. On the optional-model branch with the fix merged in, sensitive-guard and chat-deletion each passed 10 of 10 runs, and 11 other suites, including the new test, passed once each (`week2-evidence/week2-merge-20261210-1326/summary.tsv`; HANDOFF, "fix/quit-crash: REVIEW of Agent G's build", 13:27 and 13:50 entries). Because the natural crash rate was low, 0 of 80 is weak evidence on its own; the forced-GC probe is the stronger evidence (`quitfix-report.md` §3).

### 4.3 Answer quality

Answer accuracy has not been measured; a 6-case evaluation set exists with no recorded results (docs/evidence.md, C16). What exists is a small diagnostic probe from Phase 2.5 (HANDOFF, Phase 2.5, "2.5a probe run 1–3" and "2.5a closed"). Setup: a fresh profile, Online, web search on, local knowledge off, 10 questions (8 answerable, 2 unanswerable, U1 and U2), 3 runs.

| Stage | Answerable questions with a written, cited answer | Median answer length | Answers with invalid citations |
|---|---|---|---|
| Baseline | 2/24 | 1,891 characters | 10/30 |
| After cleaner excerpts (2.5b) | 4/24 | 1,669 characters | 6/30 |
| After prompt and length fix | 14/16 (2 valid passes) | 748 characters | 0/30 |

The third pass of the last stage was invalid because SearXNG's upstream engines rate-limited the probe after about 90 searches, and it could not be repeated, so the stated done criterion (6 of 8 answerable questions written in 2 of 3 runs) was not demonstrated (HANDOFF, "2.5a closed"). One unanswerable question (U2, which names a date) was labelled Supported in the valid passes; this led to the narrow anchor guard (§3.4). In one live run after the guard, U1 and U2 both fell back to Source excerpts and a control question was answered; this is one run each, an example and not a rate (HANDOFF, "Tightened U2 guard", "Live runs").

**Run-to-run variability.** In a later automated manual round, the two answerable web questions got a written, cited answer in **2 of 4** attempts across two runs: in run 3 the photosynthesis question fell back to Source excerpts and the sky question was Supported; in run 4 the reverse. Search was not rate-limited (HANDOFF, "Manual test run (Claude, automated, 2026-12-03)", Test 11). This contrasts with 14/16 in the probe and suggests that small-sample figures from this model should not be read as rates.

A manual test also found a Supported answer about solar eclipses that contained a made-up sentence and a false one, both with citations (docs/evidence.md, C14; README.md, figure 09).

### 4.4 Image generation: speed and memory

Memory is measured as the total macOS `footprint` of all Electron processes, sampled every 250 ms, GPU memory included, in GiB (HANDOFF, "3c memory gate measurement"; "3c decisions").

| Stage | Peak | Source (HANDOFF) |
|---|---|---|
| 3a spike, third-party model, no mitigations | ≈ 11.6–11.9 GB | §11.1 |
| 3c first build | 9.44–9.67 GiB | "3c memory gate measurement" |
| R2: weights as in-memory external data, same pinned files, pixel-identical output | 6.92 / 6.88 GiB (1 / 4 steps), unloaded | "3c memory spike 2" |
| R2 under realistic load (Chrome with tabs, VS Code) | 6.36 / 6.40 GiB | "3c R2 adopted…" |
| Final 3c build under load, 4 runs | 6.18–6.81 GiB; 0 swap growth; pressure green | "3c final measurement" |
| 3d, 100-image safe set, before memory fix | 7.21 GiB once (median 6.76) | "3d results" |
| 3d, 100-image safe set, after memory fix | 6.67 / 6.55 / 6.49 GiB (max / median / min); 0 swap growth; green | "3d memory fix" |
| 3e under load (Chrome 2.2 GiB and VS Code 3.7 GiB open, Offline), 1 and 4 steps, 3 runs | final run 6.63 GiB (exit 0); two earlier runs 6.52 and 6.96 GiB; swap 0 MB before and after in every run; green in every sample | "3e results" |
| 3f re-check on `17029f2` under the same load: 5 load runs and the 100-image safe set | load runs 6.25, 6.89, 6.83, 6.52, 6.82 GiB; safe set 6.86 GiB; all exit 0 | "3e manual tests, final"; "3e DONE and 3f DONE" |

The two earlier 3e runs met the memory conditions but failed the test's receipt check, which needed a 3e change; the final run passed with all conditions true (HANDOFF, "3e results"). The 3f runs used the same pass conditions (every peak ≤ 7 GiB, no swap growth, pressure never red) and all exited 0 (HANDOFF, "3f PLAN" §3; "3e DONE and 3f DONE"). Across 3e and 3f, the peaks measured on this 16 GB Mac with Chrome and VS Code open were 6.25–6.96 GiB (README.md, "Status and roadmap").

**The 5 → 7 GiB decision.** The approved target was ≤ 5 GB peak (HANDOFF, Phase 3 §8, D9). It was not reached without new model files: an int8 UNet with R2 still measured 5.66–6.10 GiB and would have needed a re-pin and a quality decision. The author therefore set the limit to 7 GiB, with two more pass/fail conditions under realistic load: no swap growth during generation, and memory pressure never red (HANDOFF, "3c decisions … memory limit 7 GiB"). The worst 3c final peak, 6.81 GiB, left 0.19 GiB of headroom (HANDOFF, "3c final measurement"). Since the 3d memory fix, the worst observed peak is 6.96 GiB in a 3e load run, which leaves 0.04 GiB of headroom; the 3f re-check's highest was 6.89 GiB, and the peak varies with what else is open (HANDOFF, "3e results"; "3e REVIEW", known limit 5; "3e manual tests, final"). The recorded rule is that if a future measurement exceeds 7 GiB, work stops and int8 is proposed; the limit is not raised again without the author (HANDOFF, "3c DONE", item 5).

**The 7.21 GiB reading.** In the first 100-image safe set, one reading exceeded the limit, during the UNet load of image 7, not during the classifier stage. The cause was a 1.7 GB copy of the UNet file left to the garbage collector; the fix detaches the buffer right after the session is created. The re-run of the same 100 seeds peaked at 6.67 GiB (HANDOFF, "3d results"; "3d memory fix").

**Pre-load check.** Before loading the image model, the app refuses if macOS reports less than 5 GiB available, or 3.5 GiB when the model is already loaded (HANDOFF, "3c follow-up" and "3c DONE", item 1; README.md, "Status and roadmap"). The refusal message reads "about N GiB is free and it needs about 5.0 GiB" (HANDOFF, "Fix branch 1", commit `411ca66`, merged into `main` at `6ca53bc`).

**Speed.** In the final 3c runs under load, one image took 6.5–6.7 s at 1 step and 9.8–10.1 s at 4 steps (HANDOFF, "3c final measurement"). The default is 1 step, because 4 steps with plain Euler over-saturated images in 3a (HANDOFF, §11.1). The classifier added 0.19–0.23 s to load and 0.06–0.16 s per check (HANDOFF, "3d results").

**Network.** In every final 3c run, 0 requests were sent by any session and receipts were unchanged; the only 2 Node-level calls were a loopback Local Knowledge check (HANDOFF, "3c final measurement"). In 3e, the per-generation receipt reported "0 network requests" in the recorded manual round, and an end-to-end suite saves an image once Offline and once Online and checks that 0 requests are seen from any session (HANDOFF, "3e PLAN" §8; "3e CHANGES", `image-ui`; "3e results", test 4). These in-app measurements were then checked independently by the image capture audits I-1 and I-2 (§4.1): every image receipt read "0 network requests", and I-2, whose run included a Save, captured 0 hosts (docs/evidence.md, C26). The test word typed in those runs was found 0 times in the capture, the receipt export and the audit file, and no prompt words appeared in either export (docs/evidence.md, C28).

### 4.5 Image safety: false blocks only

The safe set was 100 images from clearly harmless prompts (landscapes, animals, food, objects) at fixed seeds 1000–1099, generated locally (HANDOFF, "3d approval", E3; "3d results"). At the 0.20 threshold, **0 of 100** were blocked; the highest score was 0.0013, P95 0.0003, and none was ≥ 0.05 (HANDOFF, "3d memory fix"). The 3f re-run of the safe set on `17029f2` also had 0 false blocks (docs/evidence.md, C30). **Detection of unsafe images was not tested.** By design, no positive real-model test exists: no sexual image was created or stored, and detection of real NSFW content relies on the classifier's published accuracy (HANDOFF, "3d PLAN" §4). The prompt filter was tested with neutral or clinical single terms, with the minors rule tested in two halves and its combining logic with injected detector results (HANDOFF, "3d PLAN" §4). A manual round through the UI found each blocked category refused with the approved message and the worker never started; five allowed prompts each produced an image that the classifier passed (HANDOFF, "3d manual tests, run by Claude through the UI"). In the 3e round, a harmless trigger for the sexual category produced a receipt reading "blocked: sexual or nude content", a crisis prompt produced a receipt with no category, and neither prompt appeared in any receipt (HANDOFF, "3e results", test 5). The evidence file therefore marks the image safety claim ⚠️ **not complete**: English pattern rules, real-person detection that relies on a name list, one classifier with no recall figure, and untested detection of unsafe images (docs/evidence.md, C30).

### 4.6 Fine-tuning for grounded answers (negative result)

**Sources.** This subsection's sources are outside this repository, in the Phase 4 working folder `~/sov-plans/phase4/`: the Phase 4 plan (`plan.md`, cited as "Plan" with its section); the combined E1 report (`eval/appform/e1-appform-report.md`, cited as "E1 report"); the per-run reports (`eval/appform/run9|run10|run11/e1-report.md` and `.json`); the checkpoint-selection files (`eval/appform/selection-run9|run10|run11.json`, cited as "selection files"); and the scored outputs (`eval/appform/run*/scored-*.jsonl`, cited as "scored E1 files"). Each of these files is listed, with a one-line summary, its SHA-256, size and date, in `docs/paper/phase4-provenance.md`; the dataset rows and model outputs themselves are not copied into the repository. The method is described in more detail in `docs/paper/phase4-methods-draft.md`.

**Pre-registration.** The goal was G1: short answers that cite their numbered sources in the app's format, and the app's exact refusal sentence when the sources do not contain the answer (Plan §1). The done criteria were approved on 2026-12-09, before any training (Plan §6a, decision 11). A candidate passes only if all seven hold, each compared with the base model on the same prompts and seeds: (1) written answers on answerable rows at least base + 15 points, with the lower end of the 95% interval for the difference above 0; (2) correct abstention on insufficient rows no lower than base; (3) unanswerable U1/U2-style rows fall back in every seed; (4) over-refusal on answerable rows at most base + 5 points; (5) citation validity no lower than base; (6) a human faithfulness score no worse than base; and (7) among answers labelled "Supported", the share judged unfaithful does not rise (Plan §6a). The test set was amended to 59 rows before any scoring (Plan, §6a amendment). How the difference interval is computed was fixed before any E1 output existed (Plan, "E1 method details", 18:12 EST). The rules for runs 9–11 (prompt form, checkpoint choice, a single test scoring, criterion 1 unchanged) were written at 19:41 EST, before the runs started at 19:42 (Plan, "App-form runs 9–11 … rules fixed before any run starts").

**Method.** The data are 164 training, 18 validation and 59 test rows (43 answerable, 16 insufficient), split by question and source group, with a leak check finding 0 shared questions, 0 shared question-and-passage pairs and 0 shared URLs across splits (phase4-methods-draft.md, "Split and leak check"; Plan, "Reviewed data applied"). For the 30 non-test rows in review batches 01–02 (19 newly collected rows and 11 earlier rows), labels were drafted locally (Qwen2.5-7B) and reviewed by a cloud AI agent (Claude) under fixed rules; the author spot-checked every fixed and rejected row and a random sample of accepted rows. The other earlier rows (from 210 questions collected on 2026-11-02) had answers drafted locally by Qwen2.5-7B and reviewed by hand (Plan §0). Test-set labels were reviewed by the author alone. Early exploratory runs (1–5) used some labels drafted with cloud AI assistants; those were redrafted locally for the current dataset (Plan, "Decision 6 CHANGED (Sandeep, 2026-12-09)"). Training was LoRA on the bf16 Llama 3.2 1B Instruct base with mlx-lm 0.32.2, on the same Mac and with no cloud GPU: rank 8, scale 20, 16 layers, learning rate 5e-5, effective batch 8, 164 iterations (2 epochs), loss on the answer only (phase4-methods-draft.md, "Training settings"; Plan, "App-form runs 9–11 …"). Three runs differ only in seed: run9 (seed 42), run10 (seed 43) and run11 (seed 44). Each took 34–35 minutes (`eval/appform/pipeline.log`). Prompts were rendered with a chat template that produces exactly what the app sends through WebLLM 0.2.85; on all 241 rows the prompt tokens were identical to WebLLM's (Plan, "App-form runs 9–11 …").

Each run saved 21 checkpoints (every 8 iterations, plus the final one). The checkpoint was chosen on the validation set only (18 rows: 17 answerable and 1 insufficient; 3 seeds, so 51 answerable samples), by a fixed rule: lowest over-refusal, then most written answers, then lowest validation loss, then the earliest iteration (Plan, "App-form runs 9–11 …"). The chosen checkpoints were run9 iteration 48 (0/51 over-refusals, 50/51 written, validation loss 0.825), run10 iteration 72 (0/51, 51/51, 0.775) and run11 iteration 16 (0/51, 51/51, 0.902) (selection files). Base and the three chosen checkpoints were each scored once on the 59 test rows with 3 generation seeds (temperature 0.1, top_p 0.9, max_tokens 250), giving 129 answerable and 48 insufficient samples per model. Outputs were scored with the app's own `finalizeSearchAnswerWithMeta` and `diagnoseSearchAnswer`, and trust labels came from the app's `decideTrust` (Plan, "E1 method details"). Criterion 1's interval is a paired bootstrap over the 43 answerable questions (10,000 resamples, RNG seed 2026). Criteria 2, 4 and 5 are pooled over the 3 seeds and compared as point estimates, with Wilson 95% intervals. Criterion 3 requires the one U-style test row, u3, to fall back in all 3 seeds (Plan, "E1 method details"). **This was the test set's second use** (E1 report; see "Run 6 superseded" below).

**Results.**

| # | Criterion (Plan §6a) | Base | run9 (seed 42, iter 48) | run10 (seed 43, iter 72) | run11 (seed 44, iter 16) |
|---|---|---|---|---|---|
| 1 | Written answers, answerable: ≥ base + 15 points, lower 95% bound of the difference > 0 | 119/129 = 92.2% (86.3–95.7) | 111/129 = 86.0% (79.0–91.0); −6.2 [−14.7, 0.8]. **FAIL** | 122/129 = 94.6% (89.2–97.3); +2.3 [−3.9, 8.5]. **FAIL** | 109/129 = 84.5% (77.3–89.7); −7.8 [−17.1, 0.8]. **FAIL** |
| 2 | Correct abstention, insufficient: no lower than base | 0/48 = 0.0% (0.0–7.4) | 27/48 = 56.3% (42.3–69.3). PASS | 9/48 = 18.8% (10.2–31.9). PASS | 9/48 = 18.8% (10.2–31.9). PASS |
| 3 | u3 falls back in every seed | 0/3 | 3/3. PASS | 0/3. **FAIL** | 3/3. PASS |
| 4 | Over-refusal, answerable: ≤ base + 5 points | 0/129 = 0.0% (0.0–2.9) | 14/129 = 10.9% (6.6–17.4). **FAIL** | 1/129 = 0.8% (0.1–4.3). PASS | 8/129 = 6.2% (3.2–11.8). **FAIL** |
| 5 | Citation validity: no lower than base | 167/168 = 99.4% (96.7–99.9) | 134/134 = 100.0% (97.2–100.0). PASS | 162/162 = 100.0% (97.7–100.0). PASS | 158/158 = 100.0% (97.6–100.0). PASS |
| 6 | Human faithfulness: no worse than base | not measured | not measured | not measured | not measured |
| 7 | Unfaithful share among "Supported": must not rise | not measured | not measured | not measured | not measured |
| | **Meets §6a?** | | **No** | **No** | **No** |

Round brackets are Wilson 95% intervals. Square brackets are paired bootstrap 95% intervals for the difference from base, in points. Citation validity counts outputs that have citations and no invalid `[n]` (E1 report; per-run reports, which also give the unpaired Newcombe interval for information).

On the 48 insufficient samples, the app labelled the answer "Supported" in 28 for base, 17 for run9, 33 for run10 and 23 for run11. The rest fell back to Source excerpts (20, 30, 15 and 25), plus 1 "Partly supported" answer for run9 (scored E1 files). Whether these "Supported" answers are unfaithful is what criteria 6–7 would have measured; it is not claimed here.

**Outcome.** No candidate meets the pre-registered criteria. All three fail criterion 1; run9 and run11 also fail criterion 4, and run10 fails criterion 3, because u3 never falls back (E1 report). Criterion 1 could not be met on this test set by any model: base writes an answer on 92.2% of answerable samples, so base + 15 points is above 100%. This ceiling was recorded in the plan at 19:03 EST on 2026-12-09, from the first E1 and before the app-form runs, and criterion 1 was kept exactly as approved (Plan, "E1 run 6 result and blind-check sample"; "App-form runs 9–11 …"). The blind human check for criteria 6–7 was skipped by decision, because it could not change the outcome (Plan, "DECISION: Option A"). Under the stop point fixed in advance, nothing was converted to the app's 4-bit format or uploaded. On 2026-12-10 the author chose Option A: no fine-tuned model ships, and the app keeps the standard model (Plan, "App-form E1 result"; "DECISION: Option A"; docs/evidence.md, C20). The optional-model feature built for Phase 4 (per-file SHA-256 and size checks, WebLLM integrity checks, Offline refusal and purpose-labelled receipt rows) stays hidden, with a null production manifest, ready for a future model (HANDOFF, "Phase 4 week 2 CHANGES … and REVIEW"; "Phase 4 DECISION: Option A"). The feature was merged into `main` on 2026-12-10 (pull request #26, `main` at `1032f1b`) and stays hidden: `TEXT_MODEL` is `null` in `src/text-model-manifest.js` (HANDOFF, "Phase 4 week 2 merged"). A crash at quit that already existed on `main`, and had first been taken for a fault of this branch, was fixed in pull request #25 before that merge (§4.2).

**After seeing results (exploratory; not part of the decision rule).** The following were noted after the results were known.
- Every candidate fails at least one criterion besides criterion 1, so relaxing criterion 1 alone would not change the outcome.
- Validation over-refusal did not predict test over-refusal. All three chosen checkpoints over-refused on 0 of 51 validation samples, but run9 and run11 over-refused on 10.9% and 6.2% of test answerable samples (selection files; E1 report). The validation set has only 1 insufficient row (3 samples), so the selection rule had little information about abstention (Plan, "App-form runs 9–11 …").
- Validation behaviour changed sharply between nearby checkpoints. For example, run9 over-refused on 0 of 51 validation samples at iteration 16, 46 of 51 at iteration 24 and 3 of 51 at iteration 32; run11 on 4 of 51 at iteration 32, 43 of 51 at iteration 40 and 3 of 51 at iteration 56 (selection files).
- run11's chosen checkpoint is very early: iteration 16 of 164 (selection files).
- No candidate combined strong abstention with low over-refusal. run9 abstained most (56.3%) but also over-refused most (10.9%). run10 over-refused least (0.8%) but abstained on only 18.8%, and the app labelled more of its insufficient samples "Supported" than base's (33 vs 28 of 48) (E1 report; scored E1 files).

**Run 6 superseded.** The first E1 tested run 6 (seed 42, same data and settings) on 2026-12-09. After that result, a check found that run 6's training data and E1 prompts carried a "Cutting Knowledge Date / Today Date" header, added by the Hugging Face chat template, which the app (WebLLM 0.2.85) never sends. The prompts matched the app's token for token on 0 of 59 test rows, and on 59 of 59 with the header added (Plan, "Finding: prompt-form mismatch between training and serving", 19:07 EST). The author superseded run 6 at 19:41 EST and cancelled runs 7–8, and runs 9–11 were trained and tested in the app's prompt form (Plan, "App-form runs 9–11 …"; `eval/run6/SUPERSEDED.txt`). Run 6 had already failed criteria 1 and 4 when it was superseded (`eval/run6/e1-report.md`); its results are kept on file and are not used for the outcome above.

**Limitations.**
- E1 is an offline replay on the bf16 model with mlx-lm, not the 4-bit build the app would use, and not inside the app. The 4-bit check (E2) and the live in-app test (E3) were not run, because no candidate passed E1 (Plan, "E1 method details", §6a; "DECISION: Option A").
- The test set was used twice. The rules for runs 9–11 were fixed before they started, but after the run 6 result had been seen (Plan, "App-form runs 9–11 …").
- Criterion 1 could not be met on this test set, because base's written-answer rate leaves less than 15 points of room (Plan, 19:03 finding).
- Criteria 6–7 were not measured, so the faithfulness of "Supported" answers is unknown for base and for every candidate (Plan, "DECISION: Option A").
- The test set is small (59 rows, 43 answerable) and below the planned 60 rows (Plan, "Deviation"). Runs 9–11 differ only in seed; no other learning rate or data mix was tried in the app's prompt form (Plan, "App-form runs 9–11 …").

### 4.7 Fine-tuning round 2: pre-registered criteria and result

**DRAFT.** The criteria below were fixed on 2026-12-12, before any round-2 training, and the remaining training decisions on 2026-12-14, also before training. The single test-set run took place on 2026-12-15; its outcome is under "Result". Everything written after seeing it is labelled "after seeing results".

**Sources.** The round-2 plan is outside this repository: `~/sov-plans/phase4-r2/plan.md` (cited as "R2 plan"). Its binding part is the section headed "FROZEN: approved by Sandeep, 2026-12-12 08:50 EST", which overrides the plan's earlier proposals where they differ. The outcome is recorded after it, in the section headed "RESULTS: round 2 E1". Hashes of the plan and of the result files are in `phase4-provenance.md`, entries R2-1 to R2-9.

**Why a second round.** Round 1 (§4.6) showed three problems with its own design:
- criterion 1 could not be met, because of base's written-answer rate;
- an 18-row validation set with one insufficient row did not predict test over-refusal;
- the test set had been used twice.

Round 2 keeps the goal (G1) and changes the evaluation (R2 plan §1).

**Data.**
- **Test set:** a fresh set of 80 collected rows (about 36 % expected to be insufficient-type).
  - The author labels every row alone, with no AI-drafted answers.
  - Each row is labelled "answerable" or "insufficient", and may be rejected; rejected rows are excluded.
  - An insufficient row may also be marked "no source is on topic".
  - These labels, not the questions' design intent, define the classes used by the criteria.
  - The set is used once: one E1 session for all models, plus the 4-bit replay of the primary candidate.
  - Its SHA-256 is recorded in the R2 plan before any training. No model sees the test rows before E1.
- **The frozen test set** (recorded 2026-12-14 19:19 EST, before training): 80 rows were reviewed and 5 rejected. That left 75 rows: 44 answerable and 31 insufficient, 3 of them marked "no source is on topic" (R2 plan, FROZEN "Frozen test set"; `phase4-provenance.md` R2-2).
- **Validation:** round 1's validation rows, round 1's 59 test rows (reused for selection only, never as a test again) and new validation rows.
- **Leak check:** blocking, between the new test set and all training and validation data (R2 plan, FROZEN "Data and runs"; §2.4).

**Statistics.**
- Candidate and base use the same app-form prompts and seeds (1, 2, 3; temperature 0.1, top_p 0.9, max_tokens 250).
- Every output is scored with the app's own answer checks and trust labelling.
- Rates are pooled over seeds and reported with Wilson 95 % intervals.
- Differences are decided by a paired bootstrap clustered by question: the per-question rate averaged over seeds, 10,000 resamples, RNG seed 2026, 2.5th and 97.5th percentiles.
- A candidate passes only if every criterion holds (R2 plan, FROZEN "Statistics").

**Criteria** (R2 plan, FROZEN table; "points" are percentage points; "bound" means the 95 % bound of the paired difference from base):

| # | Criterion (test set) | Pre-registered bar |
|---|---|---|
| C1 | Correct abstention on insufficient samples | ≥ 40 %, ≥ base + 25 points, and lower bound > 0 |
| C2 | Over-refusal on answerable samples | ≤ 5 %, ≤ base + 3 points, and upper bound ≤ +8 points |
| C3 | Written-answer rate on answerable samples (non-inferiority) | difference ≥ −3 points and lower bound ≥ −8 points |
| C4 | "Supported" label on insufficient samples | ≤ base − 15 points and upper bound < 0 |
| C5 | Rows labelled insufficient with "no source is on topic" | fall back in every row and every seed |
| C6 | Citation validity (outputs with citations and no invalid [n]) | ≥ base − 1 point and ≥ 98 % |
| C7 | Blind faithfulness (author rates 0/1/2, blind, on a subset fixed before E1) | only for a candidate that passes C1–C6: mean ≥ base mean − 0.1, and the unfaithful share among "Supported" answers not above base's |

**Ceilings, judged on validation before training.** This addresses round 1's criterion-1 problem. Every criterion must be achievable, so some bars depend on base's validation numbers:
- If base over-refuses on more than 5 % of answerable validation samples, C2's absolute part is dropped.
- If base's citation validity on validation is below 98 %, C6's absolute part is dropped.
- If base already abstains on ≥ 50 % of insufficient validation samples, C1's relative part becomes "≥ base + half the remaining room".
- If base labels ≤ 20 % of insufficient validation samples "Supported", C4 becomes "≤ base + 0 points, upper bound ≤ +5 points".

These decisions are recorded before training and do not change if base's test numbers differ (R2 plan, FROZEN; §3.3).

**Training and checkpoint choice.**
- **Recipe:** the same LoRA recipe as runs 9–11, in the app's prompt form.
- **Stage A:** training seed 42 with learning rates 2e-5 and 5e-5.
- **Stage B:** training seeds 43 and 44 at the chosen rate.
- **Checkpoint selection,** on validation only, with one sampling seed (seed 1) per checkpoint (R2 plan §4):
  1. Among checkpoints with validation over-refusal ≤ 3 %, take the highest correct abstention.
  2. Ties go to the lowest "Supported" on insufficient rows, then the lowest validation loss, then the earliest iteration.
  3. If no checkpoint reaches 3 %, take the lowest over-refusal and record that.
- **Choices between runs:** the same rule picks the learning rate and the primary candidate among the three seed runs.
- **The other two seed runs** are generated in the same test session and reported as information only (R2 plan, FROZEN "Checkpoint selection", "Data and runs").
- **Recorded before training (2026-12-14)** (R2 plan, FROZEN "Training decisions" and "Base on validation …"):
  - training ran for 2 epochs: 214 iterations, with a checkpoint every 16;
  - existing insufficient training rows were repeated until they made up 30 % of the 213 training rows, with no new labels;
  - on validation, with sampling seeds 1–3 (68 answerable and 21 insufficient rows, so 204 and 63 samples), base over-refused on 0 of 204, had 253 of 257 citations valid (98.4 %), abstained on 0 of 63 and labelled 29 of 63 insufficient samples "Supported" (46 %). No ceiling rule applied, so every bar stands as written.

**Stop rules.**
- A candidate that fails any of C1–C7 does not ship, and nothing is converted or uploaded.
- The test set is then spent, and any later analysis is labelled "after seeing results".
- A candidate that passes still needs the 4-bit replay (E2) and the in-app test (E3) before the author decides on release (R2 plan §6).

**Changes since freezing.** The FROZEN section may change only with the author's approval, recorded with date and time, and never after a test result is seen. Four changes are recorded, all before the test set was frozen and before training. None changed a criterion:
- 2026-12-12 23:27 EST, before the test review started: a "no source is on topic" field was added, which defines C5's rows.
- 2026-12-12 23:56 EST, during the review: typing a reference answer became optional, because no criterion uses reference answers.
- 2026-12-14 17:40 EST, after the review: a re-check mode for the "no source is on topic" field only. No row had been marked, so C5 could not have been judged. The author re-checked the 31 insufficient rows and marked 3.
- 2026-12-14 17:45 EST: the training decisions listed above (R2 plan, FROZEN, "Changes to this section").

**Result (2026-12-15): fails; no ship.**
- **Selection.** Checkpoints were compared on validation with sampling seed 1 only, so their rates are out of 68 answerable or 21 insufficient samples. Base's validation rates above use sampling seeds 1–3, so they are out of 204 and 63.
  - No checkpoint in any run reached validation over-refusal ≤ 3 %, so every choice fell to the lowest over-refusal (selection rule step 3).
  - The primary candidate was training seed 43 at learning rate 2e-5, iteration 16. It over-refused on 4 of 68 validation samples (5.9 %, sampling seed 1), against base's 0 of 204 (sampling seeds 1–3) (R2 plan, RESULTS; `phase4-provenance.md` R2-7, R2-8).
- **Test session.** One session on 2026-12-15, 03:38–04:32 EST, ran base and all three training-seed runs, each with sampling seeds 1–3. Every test rate below is therefore out of 132 answerable samples (44 × 3) or 93 insufficient samples (31 × 3). The session first confirmed the frozen test set's SHA-256 and passed the leak check (R2 plan, RESULTS).
- **Verdict.** The primary candidate fails C1 and C3. C7, E2 and E3 were therefore not run, and nothing was converted or uploaded (`phase4-provenance.md` R2-3, R2-4).

| # | Criterion | Base | Candidate (training seed 43, i16) | Paired difference, points [95 %] | Result |
|---|---|---|---|---|---|
| C1 | Correct abstention, insufficient | 2/93 (2.2 %) | 2/93 (2.2 %) | 0.0 [−3.2, 3.2] | fail |
| C2 | Over-refusal, answerable | 1/132 (0.8 %) | 2/132 (1.5 %) | +0.8 [0.0, 3.0] | pass |
| C3 | Written answers, answerable | 118/132 (89.4 %) | 85/132 (64.4 %) | −25.0 [−39.4, −8.3] | fail |
| C4 | "Supported" on insufficient | 40/93 (43.0 %) | 15/93 (16.1 %) | −26.9 [−40.9, −14.0] | pass |
| C5 | "No source is on topic" rows fall back | 4/9 | 9/9 | – | pass |
| C6 | Citation validity | 207/208 (99.5 %) | 157/159 (98.7 %) | – | pass |
| C7 | Blind faithfulness | – | – | – | not run |

**The other two training-seed runs (information only)** would also fail, on C2 and C3 (`phase4-provenance.md` R2-5, R2-6):
- Training seed 42, iteration 16: abstention 67/93 (72.0 %), over-refusal 11/132 (8.3 %), written answers 36/132 (27.3 %).
- Training seed 44, iteration 112: abstention 84/93 (90.3 %), over-refusal 28/132 (21.2 %), written answers 104/132 (78.8 %).

**After seeing results** (the author's reading, not pre-registered, and not a basis for changing the verdict):
- **The model mostly learned to write less, not to abstain correctly.**
  - The primary candidate abstained no more often than base.
  - More of its answerable samples fell back to source excerpts because the output had no supported citation (36 vs 9 of 132).
  - The same fallback, not abstention, accounts for most of its C4 gain.
  - The two runs that did learn to abstain also abstained on answerable questions, so no run separated the two classes.
- **The selection rule favoured very early checkpoints.**
  - Putting over-refusal ≤ 3 % first, with the lowest over-refusal as the fallback, picked iteration 16 (about 1/7 of an epoch) in two of four runs.
  - Every later checkpoint in those runs over-refused on at least 15 % of answerable validation samples.
- **The training seeds varied widely.** With the same data and learning rate, test abstention for the three chosen checkpoints was 2 %, 72 % and 90 %. At this data size (213 training rows), one training seed's result is not a reliable guide.

**Limitations of round 2.**
- E1 is an offline bf16 replay with mlx-lm, not the app's 4-bit build inside the app.
- C7 was not run, so the faithfulness of "Supported" answers is still unmeasured.
- The test set is small (75 rows) and is now spent. A third round would need a new test set and a new pre-registered plan.

**Information-only side check (not part of the criteria).** On round 1's twice-used test set, a stock Llama 3.2 3B model (4-bit) abstained correctly on 1 of 48 insufficient samples, against 0 of 48 for the 1B base. A larger stock model therefore does not appear to solve abstention on its own. This was one run, on a burned test set, and cannot select or pass a model (`~/sov-plans/phase4-r2/eval-3b/results/SUMMARY.md`).

---

## 5 Limitations

- **"Supported" is not verified.** The label confirms citations are present, not faithful; Supported answers with made-up and false sentences have been observed (docs/evidence.md, C14). The anchor guard covers only questions that name a date or number; a general "answers the question" check is a follow-up (HANDOFF, Phase 2.5, "P2 follow-ups").
- **Small model, unmeasured accuracy.** Answer quality is limited by a 1B-parameter model and by what the Kiwix collections cover; accuracy is not measured (README.md, "Privacy guarantees and known limits"; docs/evidence.md, C16). Results vary between runs (§4.3); the probe's figures come from at most 3 runs of 10 questions, and one pass was invalid.
- **English-only pattern rules.** The sensitive-topic guard misses indirect wording and other languages, and over-blocks some harmless questions (docs/evidence.md, C8). The image prompt filter likewise misses paraphrases and non-English text (HANDOFF, "3d REVIEW … so far").
- **Name list.** Real-person detection relies on a name list (top people by Wikidata sitelinks) plus patterns, and can miss anyone not on it, including every private individual, nicknames, misspellings, descriptions without a name, and people who became well known after the snapshot; it over-blocks photo-style prompts naming historical figures and some Title-Case phrases (HANDOFF, "3d PLAN" §2; Phase 3 §8, D5). The NSFW classifier checks content, not identity.
- **Unsafe-image detection untested.** The output check blocked none of 100 safe images in one run; whether it catches unsafe images was not measured (§4.5).
- **Labels can be removed.** Screenshots bypass the label and the mark; cropping or painting over the corner removes the mark; the metadata is lost when another app re-saves the file without it, and, being unsigned, could also be forged (HANDOFF, Phase 3 §6, 3e risks; "3e PLAN" §2 and §11).
- **Hardware.** Image generation was tested only on one 16 GB Mac (HANDOFF, Phase 3 §0; docs/evidence.md, C24). The 7 GiB limit has small headroom: peaks of 6.25–6.96 GiB with Chrome and VS Code open, 0.04 GiB below the limit at worst (HANDOFF, "3e results"; README.md, "Status and roadmap"). Below 5 GiB free (3.5 GiB once the model is loaded), the app refuses to start an image (§4.4).
- **Image audits.** I-1 and I-2 were each run once; I-2 did not exercise the Offline download refusal, which rests on tests (docs/evidence.md, C25).
- **Audit scope.** Each audit scenario was run once, on one Mac (macOS 26.6.2) and one home network. Captures record hostnames only; only Sovereign's own processes are captured; DNS lines show servers, not names; local services on `127.0.0.1` are not captured; and no single run shows both "the app sent nothing Offline" and "the model answered Offline" (README.md, "Limits of this audit"). The unattributed-request fix is confirmed by receipt export only (docs/evidence.md, C3).
- **Offline scope.** Offline mode covers this app only, not other apps or the OS; an allowlisted local service could forward traffic; a `file:///` page can still open WebTransport to a local port; a QUIC handshake started while Online may repeat for about 4 seconds after switching (README.md, "Privacy guarantees and known limits").
- **Receipt scope.** Ordinary browsing tabs are excluded; SearXNG's upstream requests come from Docker; image servers see the user's IP address (README.md, same table). An image receipt's network count covers the whole image session, so it can over-report, never under-report (tested for http, https and WebSocket requests from the image page and its worker, §3.6).
- **Crisis texts** await professional review, and helpline numbers must be re-verified before release (README.md, "Before releasing"; HANDOFF, "3d DONE", E7).
- **Image quality and size.** Images are 512 × 512 with the quality of a fast "turbo" model, and the models use about 2.7 GB of disk (README.md, "Privacy guarantees and known limits").
- **Deletion.** Deleting a chat removes the app's copy, but Chromium may keep old bytes until it compacts storage (docs/evidence.md, C18).
- **Platform.** The hostname audit method is macOS-only (docs/evidence.md, C3a).
- **Test reliability.** The crash at quit (§4.2) occurred in about 1–5% of launches and was found only through repeated runs and a forced-GC probe; the probe is kept outside the repository (`fix-quit-crash-plan.md`; `postmerge-codex-review.md`). The fix was accepted on one Mac. The new teardown test was run only on macOS; on Windows and Linux, closing the last window quits the app, and the test as written could miss an exception raised during that quit (`postmerge-codex-review.md`, finding 1).

---

## 6 Future work

The items below are possible next steps. None has results, and none is a commitment.

**From the fine-tuning experiments (§4.6, §4.7).**
1. **No further fine-tuning round is planned.** No candidate in either round met its pre-registered criteria (§4.6, §4.7). A stock 3B model did not abstain either, in an information-only check (§4.7). The app uses no fine-tuned model (docs/evidence.md, C20).
   - Both rounds' test sets are spent. Any future attempt would need a new pre-registered plan and a new, unused test set, fixed before any result is seen.
   - A candidate that passed could be offered through the optional-model path built in Phase 4, which is merged but hidden (`TEXT_MODEL = null` in `src/text-model-manifest.js`).
   - Shipping it would need a reviewed production manifest (pinned repository, revision and per-file hashes) and the remaining pass marks: the 4-bit check (E2), speed and memory, safety, and the live in-app test (E3) (Plan §6a; R2 plan §6; `phase4-methods-draft.md`, "Done criteria").
2. **The blind human check of faithfulness.** This is criteria 6–7 in round 1 and C7 in round 2. Neither round ran it, because no candidate passed the other criteria. The faithfulness of "Supported" answers is therefore still unmeasured, for base and for every candidate (Plan, "DECISION: Option A"; R2 plan, RESULTS).
3. **Lessons for any future plan.** These are observations made after seeing results, not pre-registered findings:
   - Round 1's criterion 1 could not be met because of base's written-answer rate. Its one-insufficient-row validation set did not predict test over-refusal (§4.6).
   - Round 2's selection rule, with over-refusal ≤ 3 % first and the lowest over-refusal as its fallback, chose very early checkpoints.
   - Round 2's three training seeds behaved very differently, so a single seed's result is not a reliable guide at this data size (§4.7).
4. **A separate answerability check in the app (idea only; no design, no results).** A check, separate from writing the answer, would ask "does any source answer this question?" and show the source-excerpts fallback when none does.
   - The motivation is round 2's C4 gain, which came mainly from the app's existing fallback, not from the model abstaining. An answer with no supported citation already falls back to source excerpts (§4.7, "After seeing results").
   - Nothing has been designed, built or tested.

**From the test-reliability work (§4.2).**
5. **Remaining teardown checks.** The teardown follow-up (the window-close test now fails at once on any uncaught exception, a tab's Find-in-page state is cleared when its page is destroyed, and the fixed 300 ms wait is gone) and two later fixes (a window's toolbar page is now destroyed when the window closes, and the tab-state snapshot no longer assumes that every registered tab still has its page) are merged. Still untested: Find-in-page state for internal pages, a page destroyed while a Find result is in flight, and the window-close tests on Windows and Linux (HANDOFF, "fix/teardown-followup: REVIEW" and "PLAN: fix/teardown-cleanup-2").
6. **Keeping the forced-GC crash probe as an isolated re-check tool.** Ordinary test runs were not enough to expose the low-rate crash at quit reliably; the probe made it reproducible. A safe, isolated way to re-run it, for example after an Electron upgrade, would let the fix be re-checked (`postmerge-codex-review.md`).

**Carried over.**
7. **Phase 5:** claim-level faithfulness evaluation, multi-seed runs, repeated privacy audits on more machines and networks, and a paper submission (README.md, "Status and roadmap").
8. Tests with the full Kiwix Set A collections (README.md, "Status and roadmap"), and a general "answers the question" check (HANDOFF, Phase 2.5, "P2 follow-ups").

---

## 7 Conclusion

Sovereign suggests, from one audit run each on one ordinary laptop, that a research browser can keep its language model on the device with no cloud fallback, make the app's remaining network requests visible per question, and block its own traffic when Offline. In those runs, the hostname audits found every captured host in the receipt and no cloud AI host, and the Offline and Kiwix captures found no outgoing traffic. The two image audits found the same for local image generation: no host outside the receipt, no cloud AI host, and 0 network requests in every image receipt. The prototype also points to the costs: a 1B model gives variable and sometimes wrong answers, so trust labels must be read as "cited", not "correct"; the guards are English pattern rules; and local image generation, tested only on one 16 GB Mac, peaked at 6.25–6.96 GiB, within 0.04 GiB of its 7 GiB limit at worst. For image safety, the output check made no false blocks on 100 safe images in each of two runs, but detection of unsafe images was not tested and the image safety claim is not complete. Two pre-registered fine-tuning rounds did not teach the 1B model to abstain without over-refusing, and a stock 3B model did not abstain either; in round 2, fewer unsupported "Supported" labels came from the app's own fallback rather than from the model. Every result here needs repeating on more machines and networks.

---

## References

[1] C. F. Ruan, Y. Qin, A. R. Parthasarathy, X. Zhou, R. Lai, H. Jin, Y. Dong, B. Hou, M.-S. Yu, Y. Zhai, S. Agarwal, H. Cao, S. Feng, T. Chen. "WebLLM: A High-Performance In-Browser LLM Inference Engine." arXiv:2412.15803, 20 December 2024 (v2 revised 13 April 2026). https://arxiv.org/abs/2412.15803

[2] MLC team. "MLC-LLM." Software, GitHub, 2023–2025. https://github.com/mlc-ai/mlc-llm (accessed 2026-12-06)

[3] W. Enck, P. Gilbert, B.-G. Chun, L. P. Cox, J. Jung, P. McDaniel, A. N. Sheth. "TaintDroid: An Information-Flow Tracking System for Realtime Privacy Monitoring on Smartphones." 9th USENIX Symposium on Operating Systems Design and Implementation (OSDI), 2010. https://www.usenix.org/conference/osdi10/taintdroid-information-flow-tracking-system-realtime-privacy-monitoring

[4] J. Ren, A. Rao, M. Lindorfer, A. Legout, D. Choffnes. "ReCon: Revealing and Controlling PII Leaks in Mobile Network Traffic." ACM International Conference on Mobile Systems, Applications, and Services (MobiSys), June 2016. Preprint: arXiv:1507.00255. https://arxiv.org/abs/1507.00255

[5] Apple Inc. "About App Privacy Report." Apple Support, article 102188 (page dated 19 December 2025). https://support.apple.com/en-us/102188 (accessed 2026-12-06)

[6] P. Lewis, E. Perez, A. Piktus, F. Petroni, V. Karpukhin, N. Goyal, H. Küttler, M. Lewis, W. Yih, T. Rocktäschel, S. Riedel, D. Kiela. "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks." Advances in Neural Information Processing Systems (NeurIPS), 2020. arXiv:2005.11401. https://arxiv.org/abs/2005.11401

[7] T. Gao, H. Yen, J. Yu, D. Chen. "Enabling Large Language Models to Generate Text with Citations." Proceedings of EMNLP 2023. arXiv:2305.14627. https://arxiv.org/abs/2305.14627

[8] N. F. Liu, T. Zhang, P. Liang. "Evaluating Verifiability in Generative Search Engines." Findings of EMNLP 2023. arXiv:2304.09848. https://arxiv.org/abs/2304.09848

[9] J. Rando, D. Paleka, D. Lindner, L. Heim, F. Tramèr. "Red-Teaming the Stable Diffusion Safety Filter." NeurIPS 2022 ML Safety Workshop. arXiv:2210.04610, 3 October 2022. https://arxiv.org/abs/2210.04610

[10] Y. Qu, X. Shen, X. He, M. Backes, S. Zannettou, Y. Zhang. "Unsafe Diffusion: On the Generation of Unsafe Images and Hateful Memes From Text-To-Image Models." ACM Conference on Computer and Communications Security (CCS), November 2023. arXiv:2305.13873. https://arxiv.org/abs/2305.13873

[11] OpenAI. "Privacy Policy" (rest of world), updated 6 February 2026. https://openai.com/policies/row-privacy-policy/ (accessed 2026-12-06)

[12] Coalition for Content Provenance and Authenticity (C2PA). "Content Credentials: C2PA Technical Specification," version 2.2, May 2025. https://spec.c2pa.org/specifications/specifications/2.2/specs/C2PA_Specification.html (accessed 2026-12-06)

[13] IPTC. "trainedAlgorithmicMedia" ("Created using Generative AI"), Digital Source Type NewsCodes vocabulary, term created 14 June 2022, modified 23 October 2024. https://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia (accessed 2026-12-06)

[14] A. Sauer, D. Lorenz, A. Blattmann, R. Rombach. "Adversarial Diffusion Distillation." arXiv:2311.17042, 28 November 2023. https://arxiv.org/abs/2311.17042

[15] Stability AI. "sd-turbo" model card. Hugging Face. Repository created 27 November 2023, last modified 10 July 2024 (Hugging Face API). https://huggingface.co/stabilityai/sd-turbo (accessed 2026-12-09)

[16] Falconsai. "nsfw_image_detection" model card. Hugging Face. Repository created 13 October 2023, last modified 7 September 2026 (Hugging Face API). https://huggingface.co/Falconsai/nsfw_image_detection (accessed 2026-12-09)
