'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const crypto = require('node:crypto');
const { createContext } = require('../lib/context.cjs');
const { CONFIG_DIR } = require('../lib/platform.cjs');
const { getDocFiles, ignoreFileHash } = require('../lib/docs.cjs');
const { relativePath, writeFileNoFollow } = require('../lib/fs-utils.cjs');
const { waitUntilReady, embedDocsChunks, isReady, shutdown, MODEL_ID, MODEL_DTYPE } = require('../lib/semantic-index.cjs');
const { saveRecords, readRecords } = require('../lib/doc-index.cjs');

const MAX_FILE_BYTES = 1_000_000;
// Bumped 1 -> 2 for the mtime-cache field added to index records: a pre-v2
// (mtime-less) index fails the meta check below and triggers a clean full rebuild.
// Bumped 2 -> 3 for the chunker's fenced-code-block heading fix: a pre-v3 index
// may hold chunks split on a `#` comment inside a fence, so it's rebuilt too.
// Bumped 3 -> 4 when chunks started being sized by model tokens: a pre-v4 index
// may hold chunks whose tail past 512 tokens never made it into their vector.
// Bumped 4 -> 5 for the second, context-prefixed vector per chunk (ctxEmbedding).
// Bumped 5 -> 6 so each chunk records the line its own text starts on.
// Bumped 6 -> 7 when the index became one line per record with packed vectors,
// and the embedder moved to 8-bit weights.
// Bumped 7 -> 8 when records gained a content hash, so a checkout with new mtimes reuses unchanged chunks.
// Bumped 8 -> 9 when vectors became int8. An 8 build reused "i8:" lines as Float32 and wrote
// 97-number garbage vectors that no version could load; the bump makes it re-embed instead.
// Bumped 9 -> 10 when each chunk kept one vector instead of two.
const SCHEMA_VERSION = 10;
// Version 8 indexes hold Float32 vectors that this version still reads, and 8 and 9 hold a
// second vector per chunk that reading drops, so all three are reused.
const REUSABLE_SCHEMA_VERSIONS = new Set([8, 9, SCHEMA_VERSION]);

function indexPath(context) { return path.join(context.root, CONFIG_DIR, 'repo-docs', 'repo-docs-index.json'); }
function metaPath(context) { return path.join(path.dirname(indexPath(context)), 'repo-docs-index.meta.json'); }
function lockPath(context) { return path.join(path.dirname(indexPath(context)), 'index-build.lock'); }
function stampPath(context) { return path.join(path.dirname(indexPath(context)), 'index-build.stamp'); }
// "<done> <total>" while a build runs, for the status-line mod; removed with the lock.
function headPath(context) { return path.join(path.dirname(indexPath(context)), 'index-build.head'); }
function progressPath(context) { return path.join(path.dirname(indexPath(context)), 'index-build.progress'); }
// The hash of the repo-docs-ignore file the index was built with.
function ignoreStatePath(context) { return path.join(path.dirname(indexPath(context)), 'index-build.ignore'); }
// A build saves what it has embedded here about once a minute, so one that stops partway
// (its session closed) loses at most that much. Only builds read it; find_docs never sees a half-built index.
function checkpointPath(context, version = SCHEMA_VERSION) { return path.join(path.dirname(indexPath(context)), `repo-docs-index.checkpoint-v${version}.json`); }
// A build that stopped partway before a schema bump left its checkpoint under the old version.
const reusableCheckpoints = context => [...REUSABLE_SCHEMA_VERSIONS].map(v => checkpointPath(context, v));
const CHECKPOINT_MS = 60 * 1000;

// A build that shows no sign of life for this long is treated as crashed or hung and
// its lock is taken over. The progress file, rewritten every embed round, is that sign.
const BUILD_LOCK_STALE_MS = 15 * 60 * 1000;
// Coalesce bursts of rebuild triggers (e.g. many reindex ops from rapid .md
// edits, or several sessions connecting at once) into at most one build per window.
const BUILD_DEBOUNCE_MS = 5000;
// Changed docs are embedded this many to a worker round, so their chunks fill
// model batches together instead of each small doc running a part-empty batch.
const DOCS_PER_ROUND = 32;

function ensureGitignore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const gi = path.join(dir, '.gitignore');
  try { writeFileNoFollow(gi, '*\n', { exclusive: true }); } catch {} // already there, or a link
}

// O_NOFOLLOW only checks a path's last part. A cloned repo can ship CONFIG_DIR or
// its repo-docs folder as a link to somewhere else, and every write would land
// there, so a build only runs when neither one is a link.
function indexDirInRepo(context) {
  return [CONFIG_DIR, path.join(CONFIG_DIR, 'repo-docs')].every((rel) => {
    try { return !fs.lstatSync(path.join(context.root, rel)).isSymbolicLink(); }
    catch { return true; } // not there yet: the build creates it as a real folder
  });
}

// A dead lock owner makes the lock stale immediately, so a server that exits
// mid-build (its finally never ran) doesn't block every other session for up to
// BUILD_LOCK_STALE_MS. process.kill(pid, 0) sends no signal: ESRCH means the pid
// is gone, EPERM means it exists but we can't signal it (still alive).
function isLockOwnerAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (err) { return err.code === 'EPERM'; }
}

// Single-writer guard: only one process builds the shared index at a time. Each
// concurrent Claude Code session in this repo spawns its own repo-docs MCP server,
// so N sessions would otherwise write the same repo-docs-index.json concurrently.
// Exclusive create wins the lock; a stale lock (crashed build) is taken over.
function acquireBuildLock(context) {
  const lock = lockPath(context);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return true; }
  catch {
    let stale = false;
    let owner = null;
    try {
      owner = fs.readFileSync(lock, 'utf8');
      const dead = !isLockOwnerAlive(parseInt(owner, 10));
      // The lock's own mtime stays the build's start time, which buildProgress needs for the ETA.
      let lastSign = fs.statSync(lock).mtimeMs;
      try { lastSign = Math.max(lastSign, fs.statSync(progressPath(context)).mtimeMs); } catch {}
      stale = dead || Date.now() - lastSign > BUILD_LOCK_STALE_MS;
    }
    catch { stale = true; } // lock vanished between the failed create and here
    if (!stale) return false;
    // Another server can find the same stale lock: only remove it while it is still that one.
    try { if (owner !== null && fs.readFileSync(lock, 'utf8') === owner) fs.rmSync(lock); } catch {}
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return true; } catch { return false; }
  }
}
function releaseBuildLock(context) { try { fs.rmSync(lockPath(context), { force: true }); } catch {} }
function recentlyBuilt(context) {
  try { return Date.now() - Number(fs.readFileSync(stampPath(context), 'utf8')) < BUILD_DEBOUNCE_MS; }
  catch { return false; }
}
function debounceLeftMs(context) {
  try { return Math.max(0, BUILD_DEBOUNCE_MS - (Date.now() - Number(fs.readFileSync(stampPath(context), 'utf8')))); }
  catch { return 0; }
}

// A skipped call (debounced or locked) used to drop its edit until some later trigger.
// One trailing build per repo root stands in for every call skipped meanwhile. It is an
// ordinary unforced build, so it skips again (and re-arms) if the window or lock is still
// in the way. unref: it must not keep a CLI or a test process alive.
const LOCK_RETRY_MS = 2000;
const trailing = new Map();
function scheduleTrailingBuild(context, delayMs) {
  if (trailing.has(context.root)) return;
  const timer = setTimeout(() => {
    trailing.delete(context.root);
    buildDocIndex(context).catch(() => {});
  }, delayMs);
  timer.unref();
  trailing.set(context.root, timer);
}
// A trailing build that fires after shutdown() would start the embedder again and keep the process alive.
function cancelTrailingBuilds() {
  for (const timer of trailing.values()) clearTimeout(timer);
  trailing.clear();
}
// saveRecords writes `<index>.tmp.<pid>` and renames it over the index; a server killed
// mid-write leaves that file behind. Only the lock holder writes, so any left now is dead.
function removeAbandonedTempFiles(context) {
  const dir = path.dirname(indexPath(context));
  const prefixes = [indexPath(context), checkpointPath(context)].map(p => `${path.basename(p)}.tmp.`);
  try {
    for (const name of fs.readdirSync(dir)) if (prefixes.some(p => name.startsWith(p))) fs.rmSync(path.join(dir, name), { force: true });
  } catch {}
}
// The running build's progress, with the time left at the pace so far (null before the
// first round lands). The lock is written when the build starts.
function buildProgress(context) {
  try {
    const [done, total] = fs.readFileSync(progressPath(context), 'utf8').split(' ').map(Number);
    const elapsed = Date.now() - fs.statSync(lockPath(context)).mtimeMs;
    return { done, total, etaMs: done > 0 ? (elapsed / done) * (total - done) : null };
  } catch { return null; }
}
function markBuilt(context) { try { writeFileNoFollow(stampPath(context), String(Date.now())); } catch {} }

// The commit the docs were read at. A branch switch or pull changes the docs without
// any edit this plugin sees, and find_docs kept answering from the old branch.
function gitHead(context) {
  try { return execFileSync('git', ['-C', context.root, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
}
function builtAtOtherHead(context) {
  const head = gitHead(context);
  if (!head) return false;
  try { return fs.readFileSync(headPath(context), 'utf8') !== head; } catch { return true; }
}
// An ignore-file edit changes which docs belong in the index, so it needs a build like a branch switch.
// No state file reads as built without one, so repos that never had an ignore file never rebuild for it.
function builtWithOtherIgnore(context) {
  let built = '';
  try { built = fs.readFileSync(ignoreStatePath(context), 'utf8'); } catch {}
  return built !== ignoreFileHash(context.root);
}

// Groups the prior index's records by path, keyed to their mtime and content hash, so
// buildDocIndex can reuse cached chunks verbatim for files whose mtime or content is unchanged.
async function loadPriorCache(context) {
  const byPath = new Map();
  let indexCurrent = false;
  try { indexCurrent = REUSABLE_SCHEMA_VERSIONS.has(JSON.parse(fs.readFileSync(metaPath(context), 'utf8')).schemaVersion); } catch {}
  // A checkpoint is newer than the index, so its groups replace the index's.
  for (const file of [indexCurrent && indexPath(context), ...reusableCheckpoints(context)]) {
    const records = file && await readRecords(file);
    if (!records) continue;
    const groups = new Map();
    for (const rec of records) {
      if (!rec || typeof rec.mtime !== 'number' || typeof rec.hash !== 'string' || typeof rec.path !== 'string') continue;
      let group = groups.get(rec.path);
      if (!group) { group = { mtime: rec.mtime, hash: rec.hash, records: [] }; groups.set(rec.path, group); }
      // A path's records should all share one mtime and hash (written together per build).
      // If they don't (corrupt/foreign index), force a rebuild for that path.
      if (group.mtime !== rec.mtime) group.mtime = NaN;
      if (group.hash !== rec.hash) group.hash = null;
      group.records.push(rec);
    }
    for (const [p, group] of groups) byPath.set(p, group);
  }
  return byPath;
}

// force=true bypasses the debounce (manual /reindex should always rebuild); it
// still respects the single-writer lock so it never races an in-progress build.
async function buildDocIndex(context, { force = false } = {}) {
  const ready = await waitUntilReady();
  if (!ready) return { updated: 0, unchanged: 0, skipped: 0, cache: indexPath(context), unavailable: true };
  if (!indexDirInRepo(context)) return { updated: 0, unchanged: 0, skipped: 0, cache: indexPath(context), refused: true };
  ensureGitignore(path.dirname(indexPath(context))); // dir must exist for the lock
  if (!force && recentlyBuilt(context)) {
    scheduleTrailingBuild(context, debounceLeftMs(context) + 50);
    return { updated: 0, unchanged: 0, skipped: 0, cache: indexPath(context), debounced: true };
  }
  if (!acquireBuildLock(context)) {
    scheduleTrailingBuild(context, LOCK_RETRY_MS);
    return { updated: 0, unchanged: 0, skipped: 0, cache: indexPath(context), locked: true };
  }
  removeAbandonedTempFiles(context);
  const head = gitHead(context);
  try {
    let ignore, result;
    // An ignore edit mid-build stops the build at a checkpoint; it goes again on the new file list.
    do {
      ignore = ignoreFileHash(context.root);
      result = await runBuild(context, ignore);
    } while (result.ignoreChanged);
    if (head) try { writeFileNoFollow(headPath(context), head); } catch {}
    try { writeFileNoFollow(ignoreStatePath(context), ignore); } catch {}
    return result;
  } finally {
    markBuilt(context);
    try { fs.rmSync(progressPath(context), { force: true }); } catch {}
    releaseBuildLock(context);
  }
}

async function runBuild(context, ignore) {
  const priorCache = await loadPriorCache(context);
  let updated = 0, unchanged = 0, skipped = 0;
  const files = getDocFiles(context);
  // One slot per file, in file order, so the index keeps the same record order
  // whichever files were re-embedded.
  const slots = files.map(() => []);
  const changed = [];
  for (const [i, filePath] of files.entries()) {
    let stat;
    try {
      stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size > Math.min(context.maxFileSizeBytes, MAX_FILE_BYTES)) { skipped++; continue; }
    } catch { skipped++; continue; }
    const rel = relativePath(context.root, filePath);
    const prior = priorCache.get(rel);
    if (prior && prior.mtime === stat.mtimeMs) {
      slots[i] = prior.records;
      unchanged++;
      continue;
    }
    let content;
    try {
      content = fs.readFileSync(filePath, 'utf8');
    } catch { skipped++; continue; }
    const hash = crypto.createHash('sha256').update(content).digest('hex');
    if (prior && prior.hash === hash) {
      slots[i] = prior.records.map(rec => ({ ...rec, mtime: stat.mtimeMs }));
      unchanged++;
      continue;
    }
    changed.push({ i, rel, content, mtime: stat.mtimeMs, hash });
  }
  let checkpointedAt = Date.now();
  for (let start = 0; start < changed.length; start += DOCS_PER_ROUND) {
    if (ignoreFileHash(context.root) !== ignore) {
      await saveRecords(slots.flat(), checkpointPath(context));
      return { ignoreChanged: true };
    }
    try { writeFileNoFollow(progressPath(context), `${start} ${changed.length}`); } catch {}
    const round = changed.slice(start, start + DOCS_PER_ROUND);
    const results = await embedDocsChunks(round.map(d => ({ path: d.rel, text: d.content })));
    // A dead embedder means every remaining file would also come back null, so
    // abort instead of saving an index with those files missing but the build
    // looking complete — that partial state would never self-heal.
    if (!results && !isReady()) throw new Error('embedder is no longer ready mid-build');
    round.forEach((doc, k) => {
      const records = [];
      for (const ch of (results && results[k]) || []) {
        // A live worker skipping one bad chunk keeps today's behavior.
        if (!ch.vector) continue;
        records.push({ path: doc.rel, heading: ch.headingPath, content: ch.text, startLine: ch.startLine, embedding: ch.vector, mtime: doc.mtime, hash: doc.hash });
      }
      if (records.length) { slots[doc.i] = records; updated++; }
    });
    if (Date.now() - checkpointedAt >= CHECKPOINT_MS) {
      await saveRecords(slots.flat(), checkpointPath(context));
      checkpointedAt = Date.now();
    }
  }
  const all = slots.flat();
  const dir = path.dirname(indexPath(context));
  ensureGitignore(dir);
  // Orphan the legacy per-file embedding cache from the old design.
  fs.rmSync(path.join(dir, 'interactive-mcp-doc-embeddings.json'), { force: true });
  // Drop the stale binary index from before the json-persist fix.
  fs.rmSync(path.join(dir, 'repo-docs-index.msp'), { force: true });
  // Write the index (atomic rename) FIRST, then the meta. A reader that sees
  // schemaVersion===current in meta is then guaranteed a complete matching index.
  await saveRecords(all, indexPath(context));
  writeFileNoFollow(metaPath(context), JSON.stringify({ model: MODEL_ID, dtype: MODEL_DTYPE, schemaVersion: SCHEMA_VERSION }));
  for (const file of reusableCheckpoints(context)) fs.rmSync(file, { force: true });
  return { updated, unchanged, skipped, cache: indexPath(context) };
}

module.exports = { buildDocIndex, cancelTrailingBuilds, indexPath, builtAtOtherHead, builtWithOtherIgnore, buildProgress };

if (require.main === module) {
  (async () => {
    const context = createContext(process.argv[2] || process.cwd());
    const r = await buildDocIndex(context, { force: true }); // manual run always rebuilds
    if (r.unavailable) {
      process.stderr.write('repo_docs_index error: embedder unavailable (dependencies missing or still installing) — no index built\n');
      await shutdown();
      process.exit(1);
    }
    const note = r.locked ? ' (skipped: another build in progress)' : r.refused ? ' (skipped: the index folder is a link out of the repo)' : '';
    process.stdout.write(`repo_docs_index updated=${r.updated} unchanged=${r.unchanged} skipped=${r.skipped} cache=${r.cache}${note}\n`);
    await shutdown();
  })().catch((e) => { process.stderr.write(`repo_docs_index error: ${e.message}\n`); process.exit(1); });
}
