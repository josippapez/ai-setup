'use strict';

// These exercise the in-process embedder/reranker; the shared model server has its own tests.
process.env.MODEL_SERVER_DISABLE = '1';
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const { CONFIG_DIR } = require('../lib/platform.cjs');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { createContext } = require('../lib/context.cjs');
const { shutdown: shutdownEmbedder } = require('../lib/semantic-index.cjs');
const { buildDocIndex, builtAtOtherHead, builtWithOtherIgnore, cancelTrailingBuilds } = require('./build-semantic-index.cjs');
const { getDocFiles } = require('../lib/docs.cjs');
const { readRecords } = require('../lib/doc-index.cjs');
const shutdown = () => { cancelTrailingBuilds(); return shutdownEmbedder(); };
const { skipWithoutRuntimeDeps } = require('../lib/test-runtime-deps.cjs');
const skip = skipWithoutRuntimeDeps();

function makeRepo(fileCount) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-semantic-index-'));
  for (let i = 0; i < fileCount; i++) {
    fs.writeFileSync(path.join(root, `doc${i}.md`), `# Doc ${i}\ncontent for doc ${i}\n`);
  }
  return root;
}

// The incremental-cache tests force each build to bypass the debounce window
// (they intentionally rebuild twice back-to-back to exercise the mtime cache).
test('second build reuses unchanged files and only re-embeds a touched one', { skip }, async (t) => {
  const root = makeRepo(4);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);

  const first = await buildDocIndex(context, { force: true });
  assert.strictEqual(first.updated, 4);
  assert.strictEqual(first.unchanged, 0);
  assert.strictEqual(first.skipped, 0);

  const touched = path.join(root, 'doc0.md');
  fs.writeFileSync(touched, '# Doc 0\nUPDATED content for doc 0\n');
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(touched, future, future);

  const second = await buildDocIndex(context, { force: true });
  assert.strictEqual(second.updated, 1, 'only the touched file should be re-embedded');
  assert.strictEqual(second.unchanged, 3, 'the other files should be reused from cache');
  assert.strictEqual(second.skipped, 0);
});

test('a file with a new mtime but the same content is reused, not re-embedded', { skip }, async (t) => {
  const root = makeRepo(3);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  await buildDocIndex(context, { force: true });

  const future = new Date(Date.now() + 5000);
  for (let i = 0; i < 3; i++) fs.utimesSync(path.join(root, `doc${i}.md`), future, future);

  const second = await buildDocIndex(context, { force: true });
  assert.strictEqual(second.updated, 0);
  assert.strictEqual(second.unchanged, 3);
});

test('after new mtimes, changing one file re-embeds only that file', { skip }, async (t) => {
  const root = makeRepo(3);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  await buildDocIndex(context, { force: true });

  fs.writeFileSync(path.join(root, 'doc1.md'), '# Doc 1\nCHANGED content for doc 1\n');
  const future = new Date(Date.now() + 5000);
  for (let i = 0; i < 3; i++) fs.utimesSync(path.join(root, `doc${i}.md`), future, future);

  const second = await buildDocIndex(context, { force: true });
  assert.strictEqual(second.updated, 1);
  assert.strictEqual(second.unchanged, 2);
});

test('a build removes temp files a killed writer left behind', { skip }, async (t) => {
  const root = makeRepo(1);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  fs.mkdirSync(dir, { recursive: true });
  const leftover = path.join(dir, 'repo-docs-index.json.tmp.999999');
  fs.writeFileSync(leftover, '');

  await buildDocIndex(context, { force: true });

  assert.ok(!fs.existsSync(leftover), 'the abandoned temp file should be gone');
  assert.ok(fs.existsSync(path.join(dir, 'repo-docs-index.json')), 'the build still writes the index');
});

test('a pre-v2 (mtime-less) index triggers a full rebuild instead of crashing', { skip }, async (t) => {
  const root = makeRepo(2);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);

  const first = await buildDocIndex(context, { force: true });
  assert.strictEqual(first.updated, 2);

  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  fs.writeFileSync(path.join(dir, 'repo-docs-index.meta.json'), JSON.stringify({ schemaVersion: 1 }));

  const second = await buildDocIndex(context, { force: true });
  assert.strictEqual(second.updated, 2, 'stale schema version must force a full rebuild, not a crash');
  assert.strictEqual(second.unchanged, 0);
});

test('a version 8 index with Float32 vectors is reused and rewritten as version 10 int8', { skip }, async (t) => {
  const { unpackVector } = require('../lib/doc-index.cjs');
  const root = makeRepo(2);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  await buildDocIndex(context, { force: true });

  // Rewrite it the way a version 8 build left it: plain base64 Float32 vectors.
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  const file = path.join(dir, 'repo-docs-index.json');
  const f32 = v => Buffer.from(Float32Array.from(unpackVector(v)).buffer).toString('base64');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => {
    const rec = JSON.parse(line);
    return JSON.stringify({ ...rec, embedding: f32(rec.embedding), ctxEmbedding: f32(rec.embedding) });
  });
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const meta = path.join(dir, 'repo-docs-index.meta.json');
  fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), schemaVersion: 8 }));

  const second = await buildDocIndex(context, { force: true });
  assert.strictEqual(second.updated, 0, 'version 8 vectors are reused, not re-embedded');
  assert.strictEqual(second.unchanged, 2);
  assert.strictEqual(JSON.parse(fs.readFileSync(meta, 'utf8')).schemaVersion, 10);
  assert.ok(fs.readFileSync(file, 'utf8').includes('"embedding":"i8:'), 'rewritten as int8');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('ctxEmbedding'), 'rewritten with one vector per chunk');
});

test('a rapid unforced rebuild is debounced (no re-embed)', { skip }, async (t) => {
  const root = makeRepo(2);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);

  const first = await buildDocIndex(context, { force: true });
  assert.strictEqual(first.updated, 2);

  // Immediate second build with no force → within the debounce window → skipped.
  const second = await buildDocIndex(context);
  assert.strictEqual(second.debounced, true, 'a rebuild within the debounce window should be skipped');
  assert.strictEqual(second.updated, 0);
  assert.strictEqual(second.unchanged, 0);
});

test('a held build lock makes a concurrent build back off (single-writer guard)', { skip }, async (t) => {
  const root = makeRepo(2);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);

  // Simulate another process mid-build: a fresh lock file owned by THIS process
  // (alive), so it must not be taken over by the age rule alone.
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index-build.lock'), String(process.pid));

  // force bypasses debounce but must NOT bypass the lock.
  const res = await buildDocIndex(context, { force: true });
  assert.strictEqual(res.locked, true, 'a build must back off when the lock is held');
  assert.strictEqual(res.updated, 0);
  assert.ok(!fs.existsSync(path.join(dir, 'repo-docs-index.json')), 'no index should be written while locked');
});

test('a lock owned by a dead pid is stale and gets taken over', { skip }, async (t) => {
  const root = makeRepo(2);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);

  // A fresh but dead-owner lock: above macOS's pid_max, so guaranteed unused.
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index-build.lock'), '999999');

  const res = await buildDocIndex(context, { force: true });
  assert.ok(!res.locked, 'a dead-owner lock must be taken over, not backed off');
  assert.strictEqual(res.updated, 2);
});

test('a live build that started longer ago than the stale window keeps its lock', { skip }, async (t) => {
  const root = makeRepo(33); // two embed rounds
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  const lock = path.join(dir, 'index-build.lock');
  const progress = path.join(dir, 'index-build.progress');

  // As round one starts, date the lock 20 minutes back and start a rival build.
  let rival;
  const realWrite = fs.writeFileSync.bind(fs);
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    const out = realWrite(file, ...rest);
    if (file === progress && !rival) {
      const old = new Date(Date.now() - 20 * 60 * 1000);
      fs.utimesSync(lock, old, old);
      rival = buildDocIndex(context, { force: true });
    }
    return out;
  });

  const res = await buildDocIndex(context, { force: true });
  assert.strictEqual(res.updated, 33);
  assert.strictEqual((await rival).locked, true, 'a rival must back off while the build still writes progress');
});

test('a build that dies partway keeps what it embedded for the next build', { skip }, async (t) => {
  const root = makeRepo(33); // two embed rounds
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  const progress = path.join(root, CONFIG_DIR, 'repo-docs', 'index-build.progress');

  // Round one runs past the checkpoint interval, then the embedder dies as round two starts.
  let offset = 0;
  const realNow = Date.now.bind(Date);
  t.mock.method(Date, 'now', () => realNow() + offset);
  let rounds = 0;
  const realWrite = fs.writeFileSync.bind(fs);
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (file === progress && ++rounds === 1) offset = 2 * 60 * 1000;
    if (file === progress && rounds === 2) shutdownEmbedder();
    return realWrite(file, ...rest);
  });
  await assert.rejects(buildDocIndex(context, { force: true }), /no longer ready/);
  t.mock.restoreAll();

  const second = await buildDocIndex(context, { force: true });
  assert.strictEqual(second.updated, 1, 'only the doc the first build never reached is embedded');
  assert.strictEqual(second.unchanged, 32);
  const names = fs.readdirSync(path.join(root, CONFIG_DIR, 'repo-docs'));
  assert.ok(!names.some(n => n.includes('checkpoint')), 'a finished build removes its checkpoint');
});

test('a stale lock another server claims mid-takeover is not overwritten', { skip }, async (t) => {
  const root = makeRepo(1);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);

  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  const lock = path.join(dir, 'index-build.lock');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lock, '999999');
  // The rival claims the dead owner's lock while this build is still checking that owner.
  const rivalPid = String(process.ppid);
  const realKill = process.kill.bind(process);
  t.mock.method(process, 'kill', (pid, signal) => {
    if (pid === 999999) fs.writeFileSync(lock, rivalPid);
    return realKill(pid, signal);
  });

  const res = await buildDocIndex(context, { force: true });
  assert.strictEqual(res.locked, true, 'the build must back off once another server holds the lock');
  assert.strictEqual(fs.readFileSync(lock, 'utf8'), rivalPid);
});

// Deterministic without loading any model: an empty NODE_PATH means
// @huggingface/transformers can never resolve, so the embedder never becomes
// ready — the same condition a fresh checkout hits before the SessionStart
// hook's npm install has run.
// A cloned repo can ship links in its index folder. Writing through one let a
// build overwrite any file the user can write (the stamp held a timestamp after).
test('a build never writes through a link planted in the index folder', { skip }, async (t) => {
  t.after(() => shutdown());
  const root = makeRepo(1);
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  fs.mkdirSync(dir, { recursive: true });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'build-victim-'));
  const names = ['.gitignore', 'index-build.stamp', 'index-build.head', 'index-build.progress', 'repo-docs-index.meta.json', `repo-docs-index.json.tmp.${process.pid}`];
  for (const name of names) {
    fs.writeFileSync(path.join(outside, name), 'precious');
    fs.symlinkSync(path.join(outside, name), path.join(dir, name));
  }
  await buildDocIndex(createContext(root), { force: true }).catch(() => {});
  for (const name of names) assert.strictEqual(fs.readFileSync(path.join(outside, name), 'utf8'), 'precious', `${name} was written through`);
});

// O_NOFOLLOW only checks the last path part, so a linked CONFIG_DIR or repo-docs
// folder sent every write (and the .gitignore holding '*') into the link's target.
test('a build writes nothing when the index folder or its parent is a link out of the repo', { skip }, async (t) => {
  t.after(() => shutdown());
  for (const linked of [path.join(CONFIG_DIR, 'repo-docs'), CONFIG_DIR]) {
    const root = makeRepo(1);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'build-victim-'));
    fs.mkdirSync(path.dirname(path.join(root, linked)), { recursive: true });
    fs.symlinkSync(outside, path.join(root, linked));
    const result = await buildDocIndex(createContext(root), { force: true });
    assert.ok(result.refused, `${linked}: the build must refuse`);
    const written = fs.readdirSync(outside, { recursive: true }).filter(name => !fs.statSync(path.join(outside, name)).isDirectory());
    assert.deepStrictEqual(written, [], `${linked}: nothing may be written through the link`);
  }
});

test('buildDocIndex reports unavailable instead of silent zeros when the embedder never becomes ready', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-semantic-index-unavailable-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const emptyNodePath = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-node-path-'));
  t.after(() => fs.rmSync(emptyNodePath, { recursive: true, force: true }));
  const repoRoot = path.join(root, 'repo');
  fs.mkdirSync(repoRoot, { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'doc.md'), '# Doc\ncontent\n');

  const driver = path.join(root, 'driver.cjs');
  fs.writeFileSync(driver, `
    'use strict';
    const { createContext } = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'context.cjs'))});
    const { buildDocIndex } = require(${JSON.stringify(path.join(__dirname, 'build-semantic-index.cjs'))});
    (async () => {
      const context = createContext(${JSON.stringify(repoRoot)});
      const r = await buildDocIndex(context, { force: true });
      console.log(JSON.stringify(r));
      process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });
  `);

  const stdout = await new Promise((resolve, reject) => {
    execFile('node', [driver], {
      // No REPO_DOCS_EMBED_RETRY_MS override: waitUntilReady's own poll only
      // notices "in cooldown" on a tick where the cooldown is still active, so
      // a cooldown shorter than its 250ms poll interval (already elapsed by
      // the first tick) would defeat that fast-fail path and stall until
      // buildDocIndex's un-overridable 300s default timeoutMs. The 30s default
      // cooldown here is comfortably longer than one poll tick.
      env: { ...process.env, NODE_PATH: emptyNodePath },
      timeout: 15000,
    }, (err, out, stderr) => (err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(out)));
  });

  const result = JSON.parse(stdout.trim().split('\n').pop());
  assert.strictEqual(result.unavailable, true);
  assert.strictEqual(result.updated, 0);
  assert.strictEqual(result.unchanged, 0);
  assert.strictEqual(result.skipped, 0);
});

// Stub @huggingface/transformers via the same NODE_PATH-in-a-child technique
// semantic-index.test.cjs uses. The stub's embed() detaches an uncaught throw
// via setImmediate on the 2nd call — that crashes the worker thread itself
// (an 'error' + 'exit' on the parent) rather than just failing the awaited
// embed() call, standing in for a real ONNX crash/OOM that the worker's own
// per-message try/catch (fix a) cannot catch.
test('a worker that dies mid-build leaves the previous (cold, absent) index untouched and reports failure', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-semantic-index-crash-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const modDir = path.join(root, 'node_modules', '@huggingface', 'transformers');
  const repoRoot = path.join(root, 'repo');
  fs.mkdirSync(repoRoot, { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'doc0.md'), '# Doc 0\ncontent for doc 0\n');
  fs.writeFileSync(path.join(repoRoot, 'doc1.md'), '# Doc 1\ncontent for doc 1\n');
  fs.writeFileSync(path.join(repoRoot, 'doc2.md'), '# Doc 2\ncontent for doc 2\n');

  fs.mkdirSync(modDir, { recursive: true });
  fs.writeFileSync(path.join(modDir, 'package.json'),
    JSON.stringify({ name: '@huggingface/transformers', version: '0.0.0', main: 'index.js' }));
  fs.writeFileSync(path.join(modDir, 'index.js'), [
    "let calls = 0;",
    "const f = async (t, o) => {",
    "  calls++;",
    "  if (calls === 2) {",
    "    setImmediate(() => { throw new Error('simulated ONNX crash'); });",
    "    return new Promise(() => {});",
    "  }",
    "  return { data: new Array(384).fill(0) };",
    "};",
    "f.tokenizer = { _tokenizerConfig: {}, encode: (t) => String(t).split(/\\s+/) };",
    "exports.env = {};",
    "exports.pipeline = async () => f;",
  ].join('\n'));

  const indexFile = path.join(repoRoot, CONFIG_DIR, 'repo-docs', 'repo-docs-index.json');
  const driver = path.join(root, 'driver.cjs');
  fs.writeFileSync(driver, `
    'use strict';
    const { createContext } = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'context.cjs'))});
    const { buildDocIndex } = require(${JSON.stringify(path.join(__dirname, 'build-semantic-index.cjs'))});
    (async () => {
      const context = createContext(${JSON.stringify(repoRoot)});
      let threw = false;
      try { await buildDocIndex(context, { force: true }); }
      catch { threw = true; }
      const fs = require('node:fs');
      console.log(JSON.stringify({ threw, indexExists: fs.existsSync(${JSON.stringify(indexFile)}) }));
      process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });
  `);

  const stdout = await new Promise((resolve, reject) => {
    execFile('node', [driver], {
      env: {
        ...process.env,
        NODE_PATH: path.join(root, 'node_modules'),
        REPO_DOCS_EMBED_RETRY_MS: '50000',
        REPO_DOCS_MODELS_DIR: path.join(root, 'models'),
      },
      timeout: 30000,
    }, (err, out, stderr) => (err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(out)));
  });

  const result = JSON.parse(stdout.trim().split('\n').pop());
  assert.strictEqual(result.threw, true, 'the build must report failure, not silently save a partial index');
  assert.strictEqual(result.indexExists, false, 'no index should be written on a cold root once the worker dies mid-build');
});

test('an index built on one commit reads as stale after a branch switch', { skip }, async (t) => {
  const root = makeRepo(1);
  const git = (...args) => require('node:child_process').execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore' });
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'a');
  const context = createContext(root);
  t.after(() => shutdown());
  await buildDocIndex(context, { force: true });
  assert.strictEqual(builtAtOtherHead(context), false);
  git('checkout', '-qb', 'feat');
  fs.writeFileSync(path.join(root, 'new.md'), '# New\nquantum zebra migration\n');
  git('add', '.'); git('commit', '-qm', 'b');
  assert.strictEqual(builtAtOtherHead(context), true);
});

test('an ignore-file edit marks the index stale until the next build', { skip }, async (t) => {
  const root = makeRepo(2);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  await buildDocIndex(context, { force: true });
  assert.strictEqual(builtWithOtherIgnore(context), false);
  fs.rmSync(path.join(root, CONFIG_DIR, 'repo-docs', 'index-build.ignore'));
  assert.strictEqual(builtWithOtherIgnore(context), false, 'an index from before this check, in a repo without an ignore file, is not stale');
  fs.writeFileSync(path.join(root, CONFIG_DIR, 'repo-docs-ignore'), 'doc1.md\n');
  assert.strictEqual(builtWithOtherIgnore(context), true);
  await buildDocIndex(context, { force: true });
  assert.strictEqual(builtWithOtherIgnore(context), false);
});

test('an ignore edit during a build restarts it instead of embedding the newly ignored doc', { skip }, async (t) => {
  const root = makeRepo(33); // two embed rounds
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  // Round two holds only the last doc in build order; the edit as round one starts ignores it.
  const last = path.basename(getDocFiles(context).at(-1));
  const progress = path.join(dir, 'index-build.progress');
  const realWrite = fs.writeFileSync.bind(fs);
  let edited = false;
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (file === progress && !edited) { edited = true; realWrite(path.join(root, CONFIG_DIR, 'repo-docs-ignore'), `${last}\n`); }
    return realWrite(file, ...rest);
  });
  const res = await buildDocIndex(context, { force: true });
  t.mock.restoreAll();
  assert.strictEqual(res.updated, 0, 'the restarted build takes round one from the checkpoint and has nothing left to embed');
  assert.strictEqual(res.unchanged, 32);
  const paths = (await readRecords(path.join(dir, 'repo-docs-index.json'))).map(r => r.path);
  assert.ok(!paths.includes(last), `${last} was ignored mid-build but still indexed`);
  assert.strictEqual(builtWithOtherIgnore(context), false);
});

test('a build stores one vector per chunk and reuses a version 9 index without re-embedding', { skip }, async (t) => {
  const root = makeRepo(2);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  await buildDocIndex(context, { force: true });
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  const file = path.join(dir, 'repo-docs-index.json');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('ctxEmbedding'), 'a fresh build embeds each chunk once');

  // Rewrite it the way a version 9 build left it: a second, context-prefixed vector per chunk.
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => {
    const rec = JSON.parse(line);
    return JSON.stringify({ ...rec, ctxEmbedding: rec.embedding });
  });
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const meta = path.join(dir, 'repo-docs-index.meta.json');
  fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), schemaVersion: 9 }));

  const second = await buildDocIndex(context, { force: true });
  assert.strictEqual(second.updated, 0, 'version 9 vectors are reused, not re-embedded');
  assert.strictEqual(second.unchanged, 2);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('ctxEmbedding'), 'the second vector is dropped on rewrite');
});

test('a checkpoint left by a build before the schema bump is reused, then removed', { skip }, async (t) => {
  const root = makeRepo(3);
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); shutdown(); });
  const context = createContext(root);
  await buildDocIndex(context, { force: true });
  // Leave only what an interrupted version 9 build left behind: its checkpoint, no finished index.
  const dir = path.join(root, CONFIG_DIR, 'repo-docs');
  const old = path.join(dir, 'repo-docs-index.checkpoint-v9.json');
  fs.renameSync(path.join(dir, 'repo-docs-index.json'), old);
  fs.rmSync(path.join(dir, 'repo-docs-index.meta.json'));

  const second = await buildDocIndex(context, { force: true });
  assert.strictEqual(second.updated, 0, 'the old checkpoint\'s vectors are reused, not re-embedded');
  assert.strictEqual(second.unchanged, 3);
  assert.ok(!fs.existsSync(old), 'the finished build removes the old checkpoint');
});
