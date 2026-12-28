const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { check, viewsFrom, appFrom, exitCode, OWN } = require('./check.js');
const { report, summary } = require('./report.js');
const { RULES, UI } = require('./text.js');

const page = (name) => path.join(__dirname, 'test-pages', name);
const quiet = () => {};
const all = check([page('faults.html'), page('clean.html'), page('tour.html'), { ...appFrom(page('tour.html')), views: [{ name: 'after', steps: [{ skip: 'Next' }, { skip: 'Not there' }] }] },
  { ...appFrom(page('clean.html')), views: [{ name: 'broken', steps: [{ click: '#missing' }] }] }].map((a) => (typeof a === 'string' ? appFrom(a) : a)), quiet);

test('finds every fault on the page with faults, and nothing else that must be fixed', async () => {
  const [faults] = await all;
  assert.deepStrictEqual(faults.errors, []);
  const got = Object.fromEntries(faults.findings.filter((f) => f.kind === 'fail').map((f) => [f.id, f.nodes.map((n) => n.target).sort()]));
  assert.ok(got['own-focus-covered']?.every((s) => s.startsWith('#row')), 'rows behind the fixed bar');
  delete got['own-focus-covered'];
  assert.deepStrictEqual(got, {
    'button-name': ['#nameless'], label: ['#unlabelled'], 'own-focus-trap': ['#trap'], 'color-contrast': ['#night', '#pale'], 'html-has-lang': ['html'],
    'own-mouse-only': ['#fake'], 'own-focus-visible': ['#invisible'], 'own-reflow': ['#wide'], 'target-size': ['#one', '#two'],
  });
  const contrast = faults.findings.find((f) => f.id === 'color-contrast').nodes;
  assert.deepStrictEqual(contrast.find((n) => n.target === '#night').modes, ['dark']);
  assert.ok(faults.findings.some((f) => f.id === 'own-canvas' && f.kind === 'check'));
  assert.ok(faults.findings.some((f) => f.id === 'own-motion' && f.kind === 'advice'));
  assert.ok(faults.findings.find((f) => f.id === 'own-focus-visible').image, 'has a picture');
});

test('reports nothing to fix on a page without faults, also on the screen behind the example button', async () => {
  const clean = (await all)[1];
  assert.deepStrictEqual(clean.errors, []);
  assert.deepStrictEqual(clean.views, ['start', 'example']);
  assert.deepStrictEqual(clean.findings.filter((f) => f.kind !== 'check').map((f) => f.id), []);
});

test('sees the keyboard going on behind a tour, and not once the tour is closed', async () => {
  const [, , open, closed] = await all;
  assert.deepStrictEqual(open.findings.filter((f) => f.id.startsWith('own-')).map((f) => [f.id, f.nodes[0].target]), [['own-behind-layer', '#shade']]);
  assert.deepStrictEqual(closed.findings.filter((f) => f.id.startsWith('own-')), []);
  assert.deepStrictEqual(closed.errors, []);
});

test('a screen that cannot be opened counts as not checked', async () => {
  const broken = (await all)[4];
  assert.strictEqual(broken.errors.length, 3);
  assert.match(broken.errors[0], /#missing/);
  assert.strictEqual(exitCode([broken], 'never'), 2);
});

test('the exit code follows the chosen level', async () => {
  const [faults, clean] = await all;
  const [only] = [{ errors: [], findings: [{ kind: 'fail', impact: 'moderate' }, { kind: 'advice', impact: 'critical' }] }];
  assert.strictEqual(exitCode([faults], 'serious'), 1);
  assert.strictEqual(exitCode([faults], 'never'), 0);
  assert.strictEqual(exitCode([clean], 'minor'), 0);
  assert.strictEqual(exitCode([only], 'serious'), 0);
  assert.strictEqual(exitCode([only], 'moderate'), 1);
});

test('the report passes its own check and does not let page text in as code', async () => {
  const results = structuredClone(await all);
  results[0].findings[0].nodes[0].html = '</script><script>document.title = "hacked"</script>';
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'a11y-test-')), file = path.join(folder, 'report.html');
  try {
    fs.writeFileSync(file, report(results, '2026-01-15T12:00:00Z'));
    const views = [{ name: 'start', steps: [] }, { name: 'open', steps: [{ click: 'a[href="#app-0"]' }, { wait: 300 },
      { run: "if (document.title === 'hacked') throw new Error('hacked'); if (!document.querySelector('#app-0[open] .finding img')) throw new Error('not open'); document.getElementById('lang').click(); if (document.documentElement.lang !== 'en') throw new Error('not English');" }] }];
    const [own] = await check([{ ...appFrom(file), views }], quiet);
    assert.deepStrictEqual(own.errors, []);
    assert.deepStrictEqual(own.findings.filter((f) => f.kind !== 'check').map((f) => [f.id, f.nodes.map((n) => [n.target, n.modes])]), []);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('uses the screens from screenshots.json, each once', () => {
  assert.deepStrictEqual(viewsFrom({ page: 'a.html', shots: [{ name: 'one', steps: [{ click: '#a' }] }, { name: 'same', steps: [{ click: '#a' }] }, { name: 'plain' }, { name: 'elsewhere', page: 'b.html', steps: [{ click: '#b' }] }] }),
    [{ name: 'start', steps: [] }, { name: 'one', steps: [{ click: '#a' }] }]);
});

test('all texts exist in both languages, and every own test has one', () => {
  for (const [id, r] of Object.entries(RULES)) assert.ok(r.length === 7 && r.every(Boolean), id);
  for (const [key, u] of Object.entries(UI)) assert.ok(u.length === 2 && u.every(Boolean), key);
  for (const id of Object.keys(OWN)) assert.ok(RULES[id], id);
  assert.ok(Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, 'views.json')))).length);
});

test('the summary for GitHub cannot be broken by a name', () => {
  const s = summary([{ name: 'a|b\n<script>', errors: [], findings: [{ kind: 'fail', id: 'label', count: 2 }] }]);
  assert.match(s, /\| a b {2}script {2}\| 1 \| 0 \| Input field without a name \(2\) \|/);
});
