#!/usr/bin/env node
// Checks web pages for accessibility problems in a real browser and writes one report.
// By hand: node check.js <page, folder or address>... On GitHub it runs as an action (action.yml).
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launch, wait } = require('./chrome.js');
const { install, runAxe } = require('./inpage.js');
const { report, summary } = require('./report.js');

const VIEWS = JSON.parse(fs.readFileSync(path.join(__dirname, 'views.json'), 'utf8')); // screens to check in apps without their own list
const AXE = fs.readFileSync(path.join(__dirname, 'vendor/axe.min.js'), 'utf8');
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const MODES = {
  light: { width: 1280, height: 800 },
  dark: { width: 1280, height: 800, dark: true },
  small: { width: 320, height: 640 }, // 1280 px at 400% zoom, the width WCAG 1.4.10 asks for
};
const LEVELS = ['critical', 'serious', 'moderate', 'minor'];
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', woff2: 'font/woff2', wasm: 'application/wasm', webmanifest: 'application/manifest+json' };
const MAX_TABS = 120;

// Own tests, next to those of axe-core. The texts are in text.js.
const OWN = {
  'own-focus-visible': { impact: 'serious', wcag: '2.4.7' },
  'own-focus-covered': { impact: 'serious', wcag: '2.4.11' },
  'own-behind-layer': { impact: 'serious', wcag: '2.4.3' },
  'own-focus-trap': { impact: 'critical', wcag: '2.1.2' },
  'own-mouse-only': { impact: 'serious', wcag: '2.1.1' },
  'own-canvas': { impact: 'serious', wcag: '2.1.1' },
  'own-reflow': { impact: 'serious', wcag: '1.4.10' },
  'own-motion': { impact: 'moderate', wcag: '' },
};

/* ---------- what to check ---------- */

// Reuses screenshots.json (svgbml/readme-screenshots): the clicks that make a good picture also open the screens worth checking.
function viewsFrom(config) {
  if (config.views) return config.views.map((v, i) => ({ name: v.name || `view-${i + 1}`, steps: v.steps || [] }));
  const views = [{ name: 'start', steps: [] }], seen = new Set(['[]']);
  for (const s of config.shots || []) {
    const steps = s.steps || config.steps || [], key = JSON.stringify(steps);
    if ((s.page || config.page) !== config.page || seen.has(key)) continue;
    seen.add(key); views.push({ name: s.name, steps });
  }
  return views;
}

function readConfig(folder) {
  for (const name of ['accessibility.json', 'screenshots.json']) {
    const file = path.join(folder, name);
    if (!fs.existsSync(file)) continue;
    let c; try { c = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${name} is not valid JSON: ${e.message}`); }
    c.page ||= c.shots?.[0]?.page;
    if (!c.page) throw new Error(`${name}: "page" is missing.`);
    return c;
  }
  if (fs.existsSync(path.join(folder, 'index.html'))) return { page: 'index.html' };
  throw new Error(`No accessibility.json, screenshots.json or index.html in ${folder}.`);
}

// One thing on the command line becomes one app: { name, url or root + page, views, internet }.
function appFrom(arg) {
  if (/^https?:/.test(arg)) return { name: new URL(arg).pathname.split('/').filter(Boolean).pop() || new URL(arg).host, page: arg, views: null, internet: true };
  if (!fs.existsSync(arg)) throw new Error(`"${arg}" does not exist.`);
  const full = path.resolve(arg);
  if (!fs.statSync(full).isDirectory()) return { name: path.basename(full).replace(/\.html?$/i, ''), root: path.dirname(full), page: path.basename(full), views: null };
  const c = readConfig(full);
  if (c.build) execSync(c.build, { cwd: full, stdio: ['ignore', 'inherit', 'inherit'] });
  return { name: c.name || path.basename(full), root: full, page: c.page, views: c.shots || c.views ? viewsFrom(c) : null, internet: c.internet || /^https?:/.test(c.page) };
}

// Every app in a list like tools.json of svgbml.github.io.
async function appsFromPortal(address, folder) {
  const get = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`${url} gives error ${r.status}`); return r; };
  const site = new URL('.', address).href, { tools } = await (await get(address)).json(), owner = new URL(address).host.split('.')[0];
  const apps = [{ name: 'Portal', page: site, views: null, internet: true }];
  for (const t of tools) {
    const name = typeof t.name === 'string' ? { nl: t.name, en: t.name } : t.name, repo = `https://github.com/${owner}/${t.repo}`;
    if (!t.web && t.release !== 'html') continue; // Android, Minecraft and command line tools have no page
    const app = { name, repo, page: t.demo || t.web, internet: true, views: null };
    try {
      const c = await fetch(`https://raw.githubusercontent.com/${owner}/${t.repo}/HEAD/screenshots.json`, { signal: AbortSignal.timeout(30000) });
      if (VIEWS[t.repo]) app.views = VIEWS[t.repo]; else if (c.ok) app.views = viewsFrom(await c.json());
      if (!app.page) {
        app.root = path.join(folder, t.repo); app.page = t.file; app.internet = false;
        fs.mkdirSync(app.root, { recursive: true });
        fs.writeFileSync(path.join(app.root, t.file), Buffer.from(await (await get(`${repo}/releases/latest/download/${t.file}`)).arrayBuffer()));
      }
    } catch (e) { app.error = e.message; }
    apps.push(app);
  }
  return apps;
}

/* ---------- opening a page ---------- */

function serve(root) {
  const server = http.createServer((req, res) => {
    let file;
    try { file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname)); } catch { /* 404 below */ }
    if (file && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!file || !file.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((ok) => { server.listen(0, '127.0.0.1', () => ok(server)); });
}

const find = (selector) => `document.querySelector(${JSON.stringify(selector)})`;

async function until(page, test, message, tries = 100) {
  for (let i = 0; i < tries; i++) { if (await page.run(test)) return true; await wait(100); }
  if (message) throw new Error(message);
  return false;
}

// The same steps as readme-screenshots.
async function doStep(page, step) {
  if (step.run) return page.run(`(async () => { ${step.run} })()`);
  if (typeof step.wait === 'number') return wait(step.wait);
  const text = step.clickText || step.skip; // "skip" is for a tour that may or may not appear
  if (text) {
    const button = `[...document.querySelectorAll('button,a,[role=button]')].find((e) => e.checkVisibility() && e.textContent.trim() === ${JSON.stringify(text)})`;
    if (await until(page, `!!${button}`, step.skip ? '' : `no button "${text}" appeared within 10 seconds`, step.skip ? 30 : 100)) await page.run(`${button}.click()`);
    return wait(300);
  }
  const selector = step.click || step.type || step.wait;
  if (!selector) throw new Error(`unknown step ${JSON.stringify(step)}`);
  await until(page, `!!${find(selector)}?.checkVisibility({ visibilityProperty: true })`, `"${selector}" did not appear within 10 seconds`);
  if (step.click) {
    await until(page, `!${find(selector)}.disabled`, `"${selector}" stayed disabled for 10 seconds`);
    await page.run(`${find(selector)}.click()`);
  }
  if (step.type) {
    await page.run(`{ const e = ${find(selector)}; e.focus(); e.value = ${JSON.stringify(step.text)};
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }`);
  }
}

async function open(browser, url, app, view, mode) {
  const page = await browser.page(), m = MODES[mode];
  let loaded = false, status = 0;
  try {
    await page.call('Page.enable'); await page.call('Runtime.enable'); await page.call('Network.enable');
    const main = (await page.call('Page.getFrameTree')).frameTree.frame.id;
    page.hear((method, p) => {
      if (method === 'Page.loadEventFired') loaded = true;
      if (method === 'Network.responseReceived' && p.type === 'Document' && p.frameId === main) status = p.response.status;
      if (method === 'Page.javascriptDialogOpening') page.call('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    });
    await page.call('Emulation.setDeviceMetricsOverride', { width: m.width, height: m.height, deviceScaleFactor: 1, mobile: false });
    await page.call('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: m.dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.call('Emulation.setFocusEmulationEnabled', { enabled: true });
    if (!app.internet) await page.call('Network.setBlockedURLs', { urls: ['https://*', 'wss://*'] });
    const { errorText } = await page.call('Page.navigate', { url });
    if (errorText) throw new Error(`does not open: ${errorText}`);
    for (let i = 0; i < 300 && !loaded; i++) await wait(100);
    if (!loaded) throw new Error('did not finish loading within 30 seconds');
    if (status >= 400) throw new Error(`gives error ${status}`);
    await wait(400);
    for (const step of view.steps) await doStep(page, step);
    await page.run('document.fonts.ready.then(() => {})');
    // Wait until the page stops changing: text that is still fading in has the wrong contrast.
    let last = '';
    for (let i = 0; i < 20; i++) {
      const now = (await page.call('Page.captureScreenshot', { format: 'jpeg', quality: 40 })).data;
      if (now === last) break;
      last = now; await wait(250);
    }
    await page.run(`window.__a11y = (${install})(); __a11y.openDetails()`);
    return page;
  } catch (e) { await page.close().catch(() => {}); throw e; }
}

/* ---------- the tests ---------- */

const picture = async (page, clip, quality) => (await page.call('Page.captureScreenshot', quality ? { format: 'jpeg', quality, clip } : { format: 'png', clip })).data;

async function press(page, back) {
  const key = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: back ? 8 : 0 };
  await page.call('Input.dispatchKeyEvent', { type: 'keyDown', ...key });
  await page.call('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
}

// Presses Tab like a person would. The first round only looks whether you can get everywhere; the second round
// takes the focus away at every stop and compares the two pictures: no difference means you cannot see where you are.
async function keyboard(page, add) {
  const reset = () => page.run('__a11y.restart()');
  await reset();
  const covered = (s) => { if (s.layer) add('own-behind-layer', 'fail', [s.layer]); else if (s.covered) add('own-focus-covered', 'fail', [s.node]); };
  let same = 0, outside = 0, forward = 0;
  for (let i = 0; i < MAX_TABS; i++) {
    await press(page);
    const s = await page.run('__a11y.stop()');
    if (s.at === 'none') { if (++outside > 1) break; continue; }
    if (s.at === 'again') {
      if (!s.last) break; // went round
      if (++same < 10) continue; // a date field has up to six stops of its own
      if (await page.run('__a11y.left()')) add('own-focus-trap', 'fail', [s.node]);
      break;
    }
    same = 0; forward++;
    covered(s);
  }
  for (let i = 0; i < Math.min(forward, 60); i++) { await press(page, true); covered(await page.run('__a11y.back()')); }
  await reset();
  let stops = 0;
  same = 0;
  for (let i = 0; i < MAX_TABS; i++) {
    await press(page);
    const s = await page.run('__a11y.stop()');
    if (s.at === 'none' && i === 0) continue;
    if (s.at === 'again' && s.last && ++same < 10) continue;
    if (s.at !== 'new') break;
    stops++; same = 0;
    if (s.frame || !s.clip) continue;
    await wait(30);
    const withFocus = await picture(page, s.clip);
    await page.run('__a11y.blur()');
    await wait(30);
    if (withFocus !== await picture(page, s.clip)) continue;
    // No difference: look once more, slowly, before calling it a problem.
    await page.run('__a11y.focusAgain()'); await wait(300);
    const again = await picture(page, s.clip);
    await page.run('__a11y.blur()'); await wait(300);
    if (again === await picture(page, s.clip)) add('own-focus-visible', 'fail', [s.node]);
  }
  return stops;
}

async function mouseOnly(page, add) {
  const found = await page.run('__a11y.mouseOnly()');
  for (let i = 0; i < Math.min(found.length, 60); i++) {
    const { result } = await page.call('Runtime.evaluate', { expression: `__a11yFound[${i}]` });
    const { listeners } = await page.call('DOMDebugger.getEventListeners', { objectId: result.objectId });
    const has = (...types) => listeners.some((l) => types.includes(l.type));
    if (found[i].canvas) { if (has('click', 'mousedown', 'pointerdown', 'mousemove', 'pointermove')) add('own-canvas', 'check', [found[i]]); }
    else add('own-mouse-only', has('click', 'mousedown', 'pointerdown', 'pointerup') ? 'fail' : 'check', [found[i]]);
  }
}

const wcagOf = (tags) => tags.map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t)).filter(Boolean).map((m) => m.slice(1).join('.'));

// At most this many pages open at the same time.
const queue = [];
let free = Math.max(3, Math.min(8, Math.ceil(os.availableParallelism() * 1.5)));
async function limit(work) {
  if (free > 0) free--; else await new Promise((ok) => { queue.push(ok); });
  try { return await work(); } finally { const next = queue.shift(); if (next) next(); else free++; }
}

// One screen in one mode. Leaves what it finds in the job.
async function checkView(browser, url, app, job) {
  const { view, mode, adds, images } = job;
  const add = (id, kind, nodes, extra = OWN[id]) => { adds.push([id, kind, nodes, extra]); };
  let page;
  try {
    page = await open(browser, url, app, view, mode);
    await page.run(`${AXE};0`);
    const axe = await page.run(`(${runAxe})(${JSON.stringify(mode === 'dark' ? ['cat.color'] : [...WCAG, 'best-practice'])})`);
    for (const [kind, list] of [['fail', axe.fail], ['check', axe.check]]) for (const v of list) {
      const official = v.tags.some((t) => WCAG.includes(t));
      if (!official && (kind === 'check' || !v.tags.includes('best-practice'))) continue; // AAA and experimental rules
      add(v.id, official ? kind : 'advice', v.nodes, { impact: v.impact, wcag: wcagOf(v.tags), help: v.help, url: v.url });
    }
    if (mode === 'small') { const r = await page.run('__a11y.reflow()'); if (r) add('own-reflow', 'fail', r.nodes.length ? r.nodes : [{ target: 'body', html: '<body>' }]); }
    if (mode === 'light') {
      const moving = await page.run('__a11y.moving()');
      if (moving.length) add('own-motion', 'advice', moving);
      await mouseOnly(page, add);
      job.stops = await keyboard(page, add);
    }
    for (const [id, kind, nodes] of adds) { // one small picture per problem
      const key = `${kind} ${id}`, n = nodes.find((x) => !x.frame);
      if (images.has(key) || !n) continue;
      const clip = await page.run(`__a11y.clipOf(${JSON.stringify(n.target)})`);
      if (clip) { await wait(50); images.set(key, { image: await picture(page, clip, 70), imageOf: n.target }); }
    }
  } catch (e) { job.error = e.message.split('\n')[0]; } finally { await page?.close().catch(() => {}); }
}

// Checks one app and returns { name, page, views, findings: [{ id, kind, impact, wcag, nodes: [{ target, html, views, modes }] }], errors }.
async function checkApp(browser, app, log) {
  const result = { name: app.name, repo: app.repo, page: app.internet ? app.page : path.basename(app.page), views: [], findings: [], errors: [], stops: 0 };
  if (app.error) { result.errors.push(app.error); return result; }
  const all = new Map();
  const server = /^https?:/.test(app.page) ? null : await serve(app.root);
  const url = server ? new URL(app.page.split(path.sep).join('/'), `http://127.0.0.1:${server.address().port}/`).href : app.page;
  try {
    let views = app.views;
    if (!views) { // no list of screens: check the first one, and the example if there is an example button
      const example = await limit(async () => {
        const page = await open(browser, url, app, { steps: [] }, 'light');
        try { return await page.run(`!!${find('button#example')}?.checkVisibility()`); } finally { await page.close(); }
      });
      views = [{ name: 'start', steps: [] }, ...(example ? [{ name: 'example', steps: [{ click: '#example' }] }] : [])];
    }
    result.views = views.map((v) => v.name);
    const jobs = views.flatMap((view) => Object.keys(MODES).map((mode) => ({ view, mode, adds: [], images: new Map() })));
    await Promise.all(jobs.map((job) => limit(() => checkView(browser, url, app, job))));
    for (const { view, mode, adds, images, error, stops } of jobs) { // in a fixed order, so two runs give the same report
      if (error) result.errors.push(`${view.name}, ${mode}: ${error}`);
      result.stops = Math.max(result.stops, stops || 0);
      for (const [id, kind, nodes, extra] of adds) {
        const key = `${kind} ${id}`;
        if (!all.has(key)) all.set(key, { id, kind, impact: extra.impact, wcag: [].concat(extra.wcag).filter(Boolean), help: extra.help, url: extra.url, nodes: new Map() });
        const f = all.get(key);
        if (!f.image && images.has(key)) Object.assign(f, images.get(key));
        for (const n of nodes) {
          const old = f.nodes.get(n.target);
          if (!old) { f.nodes.set(n.target, { ...n, views: [view.name], modes: [mode] }); continue; }
          if (!old.views.includes(view.name)) old.views.push(view.name);
          if (!old.modes.includes(mode)) old.modes.push(mode);
        }
      }
    }
  } catch (e) { result.errors.push(e.message.split('\n')[0]); } finally { server?.close(); }
  const order = { fail: 0, check: 1, advice: 2 };
  result.findings = [...all.values()].map((f) => {
    const nodes = [...f.nodes.values()];
    return { ...f, count: nodes.length, nodes: nodes.sort((a, b) => (b.target === f.imageOf) - (a.target === f.imageOf)).slice(0, 12) };
  }).sort((a, b) => order[a.kind] - order[b.kind] || LEVELS.indexOf(a.impact) - LEVELS.indexOf(b.impact) || b.count - a.count);
  const n = (k) => result.findings.filter((f) => f.kind === k).length;
  log(`${typeof app.name === 'string' ? app.name : app.name.en}: ${n('fail')} to fix, ${n('check')} to look at, ${n('advice')} tips${result.errors.length ? `, NOT FULLY CHECKED (${result.errors.join('; ')})` : ''}`);
  return result;
}

async function check(apps, log = console.log) {
  const browser = await launch('nl-NL');
  try { return await Promise.all(apps.map((app) => checkApp(browser, app, log))); } finally { await browser.close(); }
}

/* ---------- command line and GitHub ---------- */

function exitCode(results, failOn) {
  if (results.some((r) => r.errors.length)) return 2;
  if (failOn === 'never') return 0;
  const limit = LEVELS.indexOf(failOn);
  return results.some((r) => r.findings.some((f) => f.kind === 'fail' && LEVELS.indexOf(f.impact) <= limit)) ? 1 : 0;
}

const HELP = `node check.js [options] <page.html, folder or https address>...

  --portal <address>   check every app in a tools.json, for example https://svgbml.github.io/tools.json
  --out <file>         where the report goes (accessibility-report.html)
  --json <file>        also save the results as JSON
  --fail-on <level>    critical, serious, moderate, minor or never (serious)

Exit code: 0 nothing at that level, 1 problems found, 2 something could not be checked.`;

async function main(argv) {
  const opt = { out: 'accessibility-report.html', 'fail-on': 'serious' }, places = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--help' || argv[i] === '-h') { console.log(HELP); return 0; }
    if (argv[i].startsWith('--')) {
      const name = argv[i].slice(2);
      if (!['portal', 'out', 'json', 'fail-on'].includes(name) || argv[i + 1] === undefined) throw new Error(`Unknown or incomplete option ${argv[i]}.\n\n${HELP}`);
      opt[name] = argv[++i];
    } else places.push(argv[i]);
  }
  if (![...LEVELS, 'never'].includes(opt['fail-on'])) throw new Error(`--fail-on must be ${LEVELS.join(', ')} or never.`);
  if (!places.length && !opt.portal) { console.log(HELP); return 2; }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'accessibility-checker-'));
  try {
    const apps = [...(opt.portal ? await appsFromPortal(opt.portal, temp) : []), ...places.map(appFrom)];
    const results = await check(apps), date = new Date().toISOString();
    fs.mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true });
    fs.writeFileSync(opt.out, report(results, date));
    if (opt.json) fs.writeFileSync(opt.json, JSON.stringify({ date, results: results.map((r) => ({ ...r, findings: r.findings.map(({ image, imageOf, ...f }) => f) })) }, null, 1));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(results));
    console.log(`Report: ${path.resolve(opt.out)}`);
    return exitCode(results, opt['fail-on']);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

if (require.main === module) {
  const input = (name) => process.env[`INPUT_${name.toUpperCase()}`] || '';
  const argv = process.env.INPUT_PAGES !== undefined
    ? [...input('pages').split(/\s+/).filter((p) => p && !(p === '.' && input('portal'))), '--out', input('report'), '--fail-on', input('fail-on'), ...(input('portal') ? ['--portal', input('portal')] : [])]
    : process.argv.slice(2);
  main(argv).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 2; });
}

module.exports = { check, viewsFrom, appFrom, exitCode, main, OWN };
