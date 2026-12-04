'use strict';

const fs = require('node:fs');
const { loadIndex, hybridSearch, topCosine } = require('./doc-index.cjs');
const { waitUntilReady, embedderStatus, embedQuery } = require('./semantic-index.cjs');
const { rerankWithScores } = require('./reranker.cjs');
const { indexPath, buildDocIndex, builtAtOtherHead, builtWithOtherIgnore, buildProgress } = require('../tools/build-semantic-index.cjs');
const { REINDEX_COMMAND } = require('./platform.cjs');

// Chunk hits per vector search: deep enough that both file rankings reach well
// past the candidates the cross-encoder votes on.
const CAND = 200;
const RERANK_TOP = 10;
const RRF_K = 60;
// Below this top cross-encoder logit nothing in the index answers the query. On the ranking
// eval (evals/ranking) every on-topic question that finds its doc scores above -1.31 and every
// off-topic query below -1.52; the cutoff sits between. The rerank:false path has no such signal.
const RERANK_FLOOR = -1.4;
// The embedder loads in 252-504 ms once its model is on disk, so a query that finds it
// not loaded yet (a fresh server, or a retry after a failed load) waits for it instead
// of answering with keyword search. Past this, find_docs falls back and says when to retry.
const QUERY_WAIT_MS = 5000;

// Loaded index cache, keyed by index path and its mtime: a query only reloads the
// index from disk when a build has actually changed it, instead of parsing it
// fresh on every call (~130 ms for a 50 MB index).
const dbCache = new Map();

async function getCachedDb(idxPath) {
  let stat;
  try { stat = fs.statSync(idxPath); } catch { dbCache.delete(idxPath); return null; }
  const cached = dbCache.get(idxPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.db;
  const db = await loadIndex(idxPath);
  if (!db) return null;
  dbCache.set(idxPath, { mtimeMs: stat.mtimeMs, db });
  return db;
}

// Best-scoring chunk per file, in rank order.
function bestPerFile(hits, threshold) {
  const seen = new Set();
  const files = [];
  for (const h of hits) {
    if (h.score < threshold || seen.has(h.path)) continue;
    seen.add(h.path);
    files.push(h);
  }
  return files;
}

// Reciprocal rank fusion of file rankings (hit lists, best first). Each file keeps
// the chunk from the list that ranked it highest.
function fuseRankings(lists) {
  const fused = new Map();
  for (const list of lists) {
    list.forEach((h, i) => {
      const cur = fused.get(h.path) || { hit: h, score: 0, best: Infinity };
      cur.score += 1 / (RRF_K + i + 1);
      if (i < cur.best) { cur.best = i; cur.hit = h; }
      fused.set(h.path, cur);
    });
  }
  return [...fused.values()].sort((a, b) => b.score - a.score).map(x => x.hit);
}

// Ranking core for find_docs. Plain chunk vectors match what a section says;
// context vectors (doc path and heading breadcrumb prepended) match what its doc
// is for. Their hybrid rankings are fused, then a cross-encoder votes on the top
// candidates as a third ranking. On a 40-query labelled eval each of these moved
// paraphrased questions up without moving any query down.
// Resolves null when semantic search is unavailable (model not ready, no index
// yet), so the caller can fall back to keyword search; [] means no match.
async function rankDocs(context, { query, limit = 12, threshold = 0, rerank: withRerank = true, withSignals = false } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  if (!(await waitUntilReady(QUERY_WAIT_MS))) return null;
  // Rebuilt incrementally, so only docs the checkout or ignore edit changed are re-embedded.
  if (builtAtOtherHead(context) || builtWithOtherIgnore(context)) await buildDocIndex(context, { force: true });
  const db = await getCachedDb(indexPath(context));
  if (!db) return null;
  const vector = await embedQuery(q);
  if (!vector) return null;

  const ranked = async property => bestPerFile(await hybridSearch(db, { term: q, vector, property, limit: CAND }), threshold);
  const plain = await ranked('embedding');
  const withContext = await ranked('ctxEmbedding');
  let files = fuseRankings([plain, withContext]);
  const signals = { rerank: null };
  if (withSignals) Object.assign(signals, { cosine: await topCosine(db, { vector }), hybrid: plain[0]?.score });
  if (withRerank && files.length > 1) {
    const top = files.slice(0, RERANK_TOP);
    const { order, scores } = await rerankWithScores(q, top.map(h => ({ text: h.content })));
    if (scores) {
      signals.rerank = Math.max(...scores);
      if (signals.rerank < RERANK_FLOOR) return Object.assign([], { signals });
    }
    const inTop = new Set(top.map(h => h.path));
    const voted = fuseRankings([plain, withContext, order.map(i => top[i])]).filter(h => inTop.has(h.path));
    files = [...voted, ...files.slice(RERANK_TOP)];
  }
  const out = files.slice(0, limit);
  out.signals = signals;
  return out;
}

const secs = ms => Math.max(1, Math.ceil(ms / 1000));

// Why rankDocs resolved null (or threw `err`), and when find_docs should be called
// again to get semantic results.
function unavailableReason(context, err) {
  if (err) return `semantic search failed to start (${String(err.message).split('\n')[0]}); retry find_docs in 30s, runtime deps may still be installing`;
  const status = embedderStatus();
  if (status.state === 'failed') return `embedding model failed to load (${status.error}); retry find_docs in ${secs(status.retryInMs)}s`;
  if (status.state === 'loading') return `embedding model still loading after ${secs(status.forMs)}s; retry find_docs in 30s`;
  const build = buildProgress(context);
  if (!build) return `semantic index not built yet; run ${REINDEX_COMMAND}, then retry find_docs`;
  const eta = build.etaMs === null ? '' : `, about ${secs(build.etaMs)}s left`;
  return `semantic index building (${build.done} of ${build.total} docs embedded${eta}); retry find_docs when it finishes`;
}

module.exports = { rankDocs, fuseRankings, unavailableReason };
