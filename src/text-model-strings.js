'use strict';
// Gate E approved 2026-12-09. Keep exact templates centralized here.
const TEXT = Object.freeze({
  // Action labels approved in GATE-E-approved.md §9 (2026-12-10).
  "loadAction": "Load model",
  "resume": "Resume",
  "retry": "Retry",
  "repair": "Repair",
  "checkAction": "Check files",
  "removeAction": "Delete model files",
  // Existing image download local-check wording, reused unchanged.
  "checkPassed": "SHA-256 check passed: {file} ({bytes} bytes) – local, nothing sent",
  "checkFailed": "SHA-256 check failed: {file} – file deleted – local, nothing sent",
  "name": "Llama 3.2 1B Instruct Sovereign-Cite q4f16_1",
  "status": "Optional: fine-tuned for cited answers. Not downloaded until you choose it.",
  "size": "about {size} MB (pinned version, checked with SHA-256 after download)",
  "confirm": "Download {model name} ({size} MB) from {host}? The files are a pinned version and are checked with SHA-256 before use. Nothing you type or read is sent.",
  "offline": "The fine-tuned model isn't on this computer yet. Offline mode is on, so it can't be downloaded. Switch to Online to download it (about {size} MB); you can turn Offline back on afterwards.",
  "pausedOffline": "Model download paused: Offline mode is on.",
  "hash": "A file failed its SHA-256 check and was deleted: {file}. Click Retry.",
  "sums": "The model's checksum list doesn't match the pinned version. Nothing was installed.",
  "integrity": "{file} didn't match its pinned hash, so the model wasn't loaded.",
  "corrupt": "A downloaded model file has changed on disk and failed its check. Go Online and click Repair to download it again.",
  "http": "The server returned HTTP {status} for {file}.",
  "redirect": "The download was redirected to an unexpected host ({host}) and was stopped.",
  "stalled": "Download stalled. Click Resume.",
  "incomplete": "The download of {file} ended early. Click Resume.",
  "disk": "Not enough disk space: needs {need} GB free, {free} GB free.",
  "diskLow": "Paused: less than 1 GB of disk space is left.",
  "loadFailed": "The fine-tuned model couldn't load. Your selection was kept; choose the default model in Settings to continue.",
  "purpose": "Download fine-tuned local AI model (pinned)",
  "runtimePurpose": "Download local AI runtime library (pinned)",
  "sent": "model/runtime file request – no page content, prompt, or AI output sent",
  "attribution": "Built with Llama. Llama 3.2 is licensed under the Llama 3.2 Community License, Copyright © Meta Platforms, Inc. All Rights Reserved.",
  "credit": "Built with Llama.",
  "absent": "Not downloaded",
  "downloading": "Downloading… {done} of {total} MB",
  "paused": "Paused. Click Resume to continue.",
  "verifying": "Checking files (SHA-256)…",
  "ready": "Downloaded and verified",
  "loading": "Loading model…",
  "loaded": "Loaded",
  "error": "Error: {reason}",
  "download": "Download",
  "cancel": "Cancel"
});
function text(key, values = {}) { return TEXT[key].replace(/\{([^}]+)\}/g, (all, name) => Object.hasOwn(values, name) ? String(values[name]) : all); }
module.exports = { TEXT, text };
