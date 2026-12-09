'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// The rule-card mod (hooks/rule-cards.ts) reads these triggers; this checks them against
// command shapes the model actually produced, with plain Node, no Claude Code needed.
const DIR = path.join(__dirname, '..', 'rule-cards');
const triggers = JSON.parse(fs.readFileSync(path.join(DIR, 'triggers.json'), 'utf8'));

test('every trigger names a card that exists and is under the context cap', () => {
  for (const t of triggers) {
    const file = path.join(DIR, `${t.card}.md`);
    assert.ok(fs.existsSync(file), `missing card ${t.card}`);
    assert.ok(fs.readFileSync(file, 'utf8').length < 9000, `${t.card} too big`);
    for (const re of [t.fire, t.skip]) if (re) new RegExp(re);
  }
});

test('the Bash triggers fire on real command shapes', () => {
  const argsFor = (card) => triggers.find((t) => t.card === card && t.tools.includes('Bash'));
  const patternFor = (card) => new RegExp(argsFor(card).fire);
  // Commands recorded from the 2026-09-14 benchmark, where the model did every file
  // read, write, search and move through Bash and no tool-name matcher ever fired.
  const cases = [
    ['writing-code', "cat >> src/math.js <<'EOF'", true],
    ['writing-code', `sed -i '' "s|'./utils.js'|'./helpers.js'|" src/index.js`, true],
    ['writing-code', 'git status --short', false],
    ['writing-code', 'node -e "x" > /dev/null', false],
    ['reading-libraries', 'cat -n node_modules/tiny-dep/package.json', true],
    ['reading-libraries', 'find node_modules/tiny-dep -type f', true],
    ['reading-libraries', '/repo/node_modules/tiny-dep/index.js', true],
    ['reading-libraries', 'cat -n src/math.js', false],
    ['git-commit', 'git add -A && git commit -m x', true],
    ['git-commit', 'node --check x.cjs && rg -n DEBOUNCE x.cjs', false],
  ];
  for (const [card, cmd, want] of cases) {
    assert.equal(patternFor(card).test(cmd), want, `${card} on: ${cmd}`);
  }

  // Naming a path is not working on it. These fired the wrong card during this plugin's
  // own audit: a find that excludes node_modules, and a grep over a Markdown file.
  const fires = (card, cmd) => {
    const { fire, skip } = argsFor(card);
    return new RegExp(fire).test(cmd) && !(skip && new RegExp(skip).test(cmd));
  };
  const skipCases = [
    ['reading-libraries', 'find . -type f -not -path "./node_modules/*"', false],
    ['reading-libraries', 'find . -path ./node_modules -prune -o -type f -print', false],
    ['reading-libraries', "rg -n foo -g '!node_modules' .", false],
    ['reading-libraries', 'grep -rn x --exclude-dir=node_modules .', false],
    ['reading-libraries', 'cat -n node_modules/tiny-dep/package.json', true],
    ['reading-libraries', 'rg -n useState node_modules/react/', true],
  ];
  for (const [card, cmd, want] of skipCases) {
    assert.equal(fires(card, cmd), want, `${card} should ${want ? 'fire' : 'skip'} on: ${cmd}`);
  }
});

// 37 of 209 writing-code cards in main sessions since 2026-11-30 fired on writes that only
// touched the session scratchpad or a temp folder. Replayed against these triggers, all 37
// skip and all 102 that touched project files still fire.
test('writing-code skips temp and scratchpad files', () => {
  const firesFor = (tool, subject) =>
    triggers.some((t) => t.card === 'writing-code' && t.tools.includes(tool) &&
      (!t.fire || new RegExp(t.fire).test(subject)) && !(t.skip && new RegExp(t.skip).test(subject)));
  const S = '/private/tmp/claude-501/-Users-me-repo/0d1e/scratchpad';
  const cases = [
    ['Bash', `cat > ${S}/scripts/usage.py <<'PY'`, false],
    ['Bash', 'cat > /private/tmp/out.json <<EOF', false],
    ['Bash', 'echo x > tmp/bench/run.sh', false],
    ['Bash', "cat >> src/math.js <<'EOF'", true],
    ['Write', `${S}/notes.md`, false],
    ['Write', '/var/folders/ab/xyz/T/probe.ts', false],
    ['Edit', '/Users/me/repo/tmp/bench/prompts.txt', false],
    ['Edit', '/Users/me/repo/src/app.ts', true],
    ['Write', '/Users/me/repo/src/tmpl/view.ts', true],
  ];
  for (const [tool, subject, want] of cases) {
    assert.equal(firesFor(tool, subject), want, `${tool} should ${want ? 'fire' : 'skip'} on: ${subject}`);
  }
});
