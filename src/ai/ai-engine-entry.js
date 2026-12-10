import { canceledLoad, isCanceled } from '../text-model-state.js';
import { clearTextModelCache } from './text-model-cache.js';
import { MODEL_ID as CANDIDATE_ID } from '../text-model-manifest.js';
import { TEXT, text } from '../text-model-strings.js';
import {
  MLCEngine,
  hasModelInCache,
  prebuiltAppConfig
} from '@mlc-ai/web-llm';

const DEFAULT_MODEL_ID = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';
let appConfig = {
  ...prebuiltAppConfig,
  cacheBackend: 'indexeddb'
};

let engine = null;
let loaded = false;
let loadedModelId = '';
let candidateRecord = null;
let loading = false;
let loadEpoch = 0;

async function clearCandidateCache(record) {
  if (record) await clearTextModelCache({ base: record.model });
}


function modelId(value) {
  return String(value || DEFAULT_MODEL_ID).trim() || DEFAULT_MODEL_ID;
}

function ensureWebGPU() {
  if (!navigator.gpu) {
    throw new Error('WebGPU is not available. Local WebLLM inference requires Electron/Chromium WebGPU support.');
  }
}

async function environment() {
  return {
    webgpu: Boolean(navigator.gpu),
    secureContext: window.isSecureContext,
    userAgent: navigator.userAgent
  };
}

async function isModelCached(targetModelId) {
  if (modelId(targetModelId) === CANDIDATE_ID) return window.sovereign.textModel.cached();
  return hasModelInCache(modelId(targetModelId), appConfig);
}

async function loadModel(onProgress, targetModelId) {
  ensureWebGPU();
  const target = modelId(targetModelId);
  if (loading) throw new Error(TEXT.loadFailed);
  if (target === CANDIDATE_ID) return loadCandidate(onProgress);
  if (candidateRecord) await unload();
  if (!engine) {
    engine = new MLCEngine({
      appConfig,
      initProgressCallback: progress => onProgress?.(progress)
    });
  } else {
    engine.setInitProgressCallback(progress => onProgress?.(progress));
  }

  if (loaded && loadedModelId && loadedModelId !== target) {
    await engine.unload();
    loaded = false;
    loadedModelId = '';
  }

  if (!loaded) {
    await engine.reload(target, {
      temperature: 0.1,
      top_p: 0.9,
      context_window_size: 4096
    });
    loaded = true;
    loadedModelId = target;
  }
}

async function loadCandidate(onProgress) {
  if (loaded && loadedModelId === CANDIDATE_ID) return;
  if (loading) throw new Error(TEXT.loadFailed);
  loading = true;
  let epoch;
  try {
    await unload();
    epoch = loadEpoch;
    onProgress?.({ progress: 0, text: TEXT.verifying });
    const prepared = await window.sovereign.textModel.prepare();
    if (epoch !== loadEpoch || prepared.canceled) throw canceledLoad();
    if (prepared.code === 'missing') return { absent: true };
    if (!prepared.record) throw new Error(prepared.error || TEXT.loadFailed);
    candidateRecord = prepared.record;
    await clearTextModelCache({ activeBases: candidateRecord.activeBases });
    appConfig = { ...prebuiltAppConfig, cacheBackend: 'indexeddb', model_list: [...prebuiltAppConfig.model_list, candidateRecord] };
    engine = new MLCEngine({ appConfig, logLevel: 'SILENT', initProgressCallback: () => onProgress?.({ progress: 0, text: TEXT.loading }) });
    await engine.reload(CANDIDATE_ID, { temperature: 0.1, top_p: 0.9, context_window_size: 4096 });
    // Do not report success for WebLLM's aborted reload (which can resolve normally).
    if (epoch !== loadEpoch) throw canceledLoad();
    if (!engine?.loadedModelIdToPipeline?.has(CANDIDATE_ID)) throw new Error(TEXT.loadFailed);
    await clearCandidateCache(candidateRecord);
    if (epoch !== loadEpoch || !engine) throw canceledLoad();
    loaded = true; loadedModelId = CANDIDATE_ID;
    onProgress?.({ progress: 1, text: TEXT.loaded });
  } catch (error) {
    const canceled = isCanceled(error) || (epoch !== undefined && epoch !== loadEpoch);
    await unload().catch(() => {});
    if (canceled) return { canceled: true };
    if (error.name === 'IntegrityError' && error.url) throw new Error(text('integrity', { file: new URL(error.url).pathname.split('/').pop() }));
    throw new Error(error.message === TEXT.corrupt || error.message.startsWith("The fine-tuned model isn't") ? error.message : TEXT.loadFailed);
  } finally { loading = false; }
}

const DEFAULT_MAX_TOKENS = 420;

// options.maxTokens: an optional lower limit for one call (Phase 2.5a: web answers use 250).
async function summarize(messages, onChunk, options = {}) {
  if (!engine || !loaded) {
    throw new Error('The local model is not loaded yet.');
  }

  if (loadedModelId === CANDIDATE_ID && await window.sovereign.textModel.selected() !== CANDIDATE_ID) {
    await unload(); throw new Error(TEXT.loadFailed);
  }
  const requested = Number(options?.maxTokens);
  const maxTokens = Number.isInteger(requested) && requested > 0 && requested <= DEFAULT_MAX_TOKENS
    ? requested
    : DEFAULT_MAX_TOKENS;
  await engine.resetChat();
  const chunks = await engine.chat.completions.create({
    messages,
    stream: true,
    temperature: 0.1,
    top_p: 0.9,
    max_tokens: maxTokens
  });

  for await (const chunk of chunks) {
    const content = chunk.choices?.[0]?.delta?.content || '';
    if (content) {
      onChunk(content);
    }
  }
}

async function stop() {
  if (engine) {
    await engine.interruptGenerate();
  }
}

async function unload() {
  // Preserve the base/3B path: no candidate cache or IPC work when neither is involved.
  if (!candidateRecord && !loading) {
    if (engine) await engine.unload();
    loaded = false; loadedModelId = '';
    return;
  }
  loadEpoch++;
  const previous = engine;
  const record = candidateRecord;
  engine = null;
  candidateRecord = null;
  loaded = false;
  loadedModelId = '';
  appConfig = { ...prebuiltAppConfig, cacheBackend: 'indexeddb' };
  try {
    await previous?.unload();
  } finally {
    if (record || loading) {
      try { await clearCandidateCache(record); }
      catch { throw new Error(TEXT.loadFailed); }
      finally { await window.sovereign.textModel.release(); }
    }
  }
}

window.SovereignAIEngine = {
  environment,
  isModelCached,
  loadModel,
  summarize,
  stop,
  unload
};
