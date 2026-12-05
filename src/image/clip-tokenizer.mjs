// Phase 3c: CLIP BPE tokenizer for SD-Turbo, built from the downloaded tokenizer/vocab.json and
// tokenizer/merges.txt. Pure (no fetch, no DOM), so it runs in the worker and in Node tests.
export const START_TOKEN = 49406;
export const END_TOKEN = 49407;
export const CONTEXT_LENGTH = 77;

function byteToUnicode() {
  const bs = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = bs.slice();
  let n = 0;
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) { bs.push(b); cs.push(256 + n); n++; }
  }
  const map = {};
  bs.forEach((b, i) => { map[b] = String.fromCharCode(cs[i]); });
  return map;
}

const PATTERN = /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/giu;

// vocab: object token -> id; mergesText: the merges.txt contents (first line is a header).
export function createTokenizer(vocab, mergesText) {
  if (!vocab || typeof vocab !== 'object') throw new Error('Tokenizer vocabulary is missing.');
  const merges = String(mergesText || '').split('\n').slice(1).filter(Boolean);
  const ranks = new Map(merges.map((m, i) => [m, i]));
  const byteMap = byteToUnicode();
  const encoder = new TextEncoder();
  const pad = vocab['!'] ?? 0;
  const cache = new Map();
  const bpe = token => {
    if (cache.has(token)) return cache.get(token);
    let word = [...token.slice(0, -1), token.slice(-1) + '</w>'];
    while (word.length > 1) {
      let best = -1, bestRank = Infinity;
      for (let i = 0; i < word.length - 1; i++) {
        const r = ranks.get(word[i] + ' ' + word[i + 1]);
        if (r !== undefined && r < bestRank) { bestRank = r; best = i; }
      }
      if (best < 0) break;
      const a = word[best], b = word[best + 1];
      const merged = [];
      for (let i = 0; i < word.length; i++) {
        if (i < word.length - 1 && word[i] === a && word[i + 1] === b) { merged.push(a + b); i++; } else merged.push(word[i]);
      }
      word = merged;
    }
    cache.set(token, word);
    return word;
  };
  return function tokenize(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const ids = [];
    for (const m of clean.matchAll(PATTERN)) {
      const chars = [...encoder.encode(m[0])].map(b => byteMap[b]).join('');
      for (const piece of bpe(chars)) {
        const id = vocab[piece];
        if (Number.isInteger(id)) ids.push(id);
      }
    }
    const out = [START_TOKEN, ...ids.slice(0, CONTEXT_LENGTH - 2), END_TOKEN];
    while (out.length < CONTEXT_LENGTH) out.push(pad);
    return out;
  };
}
