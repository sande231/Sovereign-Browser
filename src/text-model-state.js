(function (root) {
  'use strict';
  const MODEL_ID = 'Llama-3.2-1B-Instruct-Sovereign-Cite-q4f16_1-MLC';
  function candidateTransition(previous, next) {
    return Boolean(previous?.id && next?.id && previous.id !== next.id &&
      (previous.id === MODEL_ID || next.id === MODEL_ID));
  }
  const CANCELED = 'TEXT_MODEL_LOAD_CANCELED';
  function canceledLoad() { return Object.assign(new Error(), { code: CANCELED }); }
  function isCanceled(error) { return error?.code === CANCELED || error?.name === 'AbortError'; }
  function mainAction(state = {}) {
    if (state.status === 'downloading') return 'cancel';
    if (state.loaded) return 'loaded';
    if (state.errorCode === 'corrupt') return 'repair';
    if (['paused', 'stalled', 'incomplete', 'bad-response', 'disk-low', 'offline-pause'].includes(state.errorCode) || state.status === 'canceled') return 'resume';
    if (['hash', 'hash-mismatch', 'sums', 'http', 'redirect', 'disk', 'load-failed'].includes(state.errorCode)) return 'retry';
    if (state.cached) return 'loadAction';
    return 'download';
  }
  const api = { candidateTransition, mainAction, canceledLoad, isCanceled, CANCELED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SovereignTextModelState = api;
})(typeof window === 'undefined' ? globalThis : window);
