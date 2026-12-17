'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readDocTool } = require('./read-doc.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readdoc-'));
const ctx = { root, maxFileSizeBytes: 64 };
const text = '# Title\n\nSee [docs](https://x.dev).\n';
fs.writeFileSync(path.join(root, 'a.md'), text);
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('returns the raw file by default so find_docs line numbers line up', () => {
  assert.strictEqual(readDocTool.execute({ path: 'a.md' }, ctx), text);
});

test('compact:true returns the minified rendering', () => {
  assert.strictEqual(readDocTool.execute({ path: 'a.md', compact: true }, ctx), 'Title See docs .');
});

test('startLine and endLine return just those lines, inclusive', () => {
  fs.writeFileSync(path.join(root, 'lines.md'), 'one\ntwo\nthree\nfour\nfive\n');
  assert.strictEqual(readDocTool.execute({ path: 'lines.md', startLine: 2, endLine: 4 }, ctx), 'two\nthree\nfour');
  assert.strictEqual(readDocTool.execute({ path: 'lines.md', startLine: 4 }, ctx), 'four\nfive');
  assert.strictEqual(readDocTool.execute({ path: 'lines.md', endLine: 2 }, ctx), 'one\ntwo');
  assert.strictEqual(readDocTool.execute({ path: 'lines.md', startLine: 5, endLine: 99 }, ctx), 'five');
  assert.strictEqual(readDocTool.execute({ path: 'lines.md', startLine: 2, endLine: 2, compact: true }, ctx), 'two');
});

test('a range that cannot be read says why', () => {
  assert.strictEqual(
    readDocTool.execute({ path: 'lines.md', startLine: 6 }, ctx),
    'startLine 6 is past the end of lines.md (5 lines).',
  );
  assert.strictEqual(readDocTool.execute({ path: 'lines.md', startLine: 0 }, ctx), 'startLine must be a whole number, 1 or more.');
  assert.strictEqual(readDocTool.execute({ path: 'lines.md', endLine: 1.5 }, ctx), 'endLine must be a whole number, 1 or more.');
  assert.strictEqual(
    readDocTool.execute({ path: 'lines.md', startLine: 4, endLine: 2 }, ctx),
    'endLine 2 is before startLine 4.',
  );
});

test('rejects paths outside the root and files over the size cap', () => {
  assert.strictEqual(readDocTool.execute({ path: '../etc/passwd' }, ctx), 'Path is outside the repository root.');
  fs.writeFileSync(path.join(root, 'big.md'), 'x'.repeat(100));
  assert.match(readDocTool.execute({ path: 'big.md' }, ctx), /^File too large/);
});

// A cloned repo can ship a link that points outside it.
test('rejects a symlink inside the repo that leads outside it', (t) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'readdoc-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'secret.md'), 'OUTSIDE SECRET');
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'leak.md'));
  fs.symlinkSync(outside, path.join(root, 'leakdir'));
  assert.strictEqual(readDocTool.execute({ path: 'leak.md' }, ctx), 'Path is outside the repository root.');
  assert.strictEqual(readDocTool.execute({ path: 'leakdir/secret.md' }, ctx), 'Path is outside the repository root.');
  fs.symlinkSync(path.join(root, 'a.md'), path.join(root, 'alias.md'));
  assert.strictEqual(readDocTool.execute({ path: 'alias.md' }, ctx), text, 'a link to a file inside the repo still reads');
});
