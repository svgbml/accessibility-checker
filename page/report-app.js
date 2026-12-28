const { results, date, rules, ui } = JSON.parse(document.getElementById('data').textContent);
const GROUPS = ['look', 'keys', 'names', 'size', 'structure'], KINDS = ['fail', 'check', 'advice'];
// Addresses of the W3C explanation per success criterion.
const WCAG = { '1.1.1': 'non-text-content', '1.3.1': 'info-and-relationships', '1.3.5': 'identify-input-purpose', '1.4.1': 'use-of-color', '1.4.3': 'contrast-minimum', '1.4.4': 'resize-text', '1.4.10': 'reflow', '1.4.12': 'text-spacing',
  '2.1.1': 'keyboard', '2.1.2': 'no-keyboard-trap', '2.4.1': 'bypass-blocks', '2.4.2': 'page-titled', '2.4.3': 'focus-order', '2.4.4': 'link-purpose-in-context', '2.4.7': 'focus-visible', '2.4.11': 'focus-not-obscured-minimum',
  '2.5.3': 'label-in-name', '2.5.8': 'target-size-minimum', '3.1.1': 'language-of-page', '3.1.2': 'language-of-parts', '4.1.2': 'name-role-value' };
let lang = navigator.language.startsWith('nl') ? 'nl' : 'en';
try { lang = localStorage.getItem('accessibility-checker-lang') || lang; } catch { /* storage is off: use the language of the browser */ }

const t = (key, values = {}) => ui[key][lang === 'nl' ? 0 : 1].replace(/\{(\w+)\}/g, (_, k) => values[k]);
const el = (tag, props = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  e.append(...children.flat().filter((c) => c || c === 0));
  return e;
};
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
const nameOf = (r) => (typeof r.name === 'string' ? r.name : r.name[lang]);
const text = (f) => { const r = rules[f.id], i = lang === 'nl' ? 1 : 4; return r ? { title: r[i], why: r[i + 1], fix: r[i + 2] } : { title: f.help, why: '', fix: '' }; };
const groupOf = (f) => rules[f.id]?.[0] || 'structure';
const fails = (r) => r.findings.filter((f) => f.kind === 'fail');
const number = (n) => n.toLocaleString(lang, { maximumFractionDigits: 2 });

function only(n) { // when a problem shows in one mode only, that is the first thing to know
  if (n.modes.length !== 1) return '';
  return n.modes[0] === 'light' ? '' : t(n.modes[0]);
}

function place(f, n) {
  const facts = [n.ratio && t('ratio', { a: number(n.ratio), b: number(n.need) }), n.width && t('px', { w: n.width, h: n.height }), n.right && t('right', { n: n.right }), f.id.startsWith('own-') ? '' : only(n)].filter(Boolean).join(', ');
  const pair = n.fg && n.bg ? el('span', { className: 'pair', 'aria-hidden': 'true' }) : '';
  if (pair) { pair.style.background = `linear-gradient(90deg, ${n.fg} 50%, ${n.bg} 50%)`; }
  return el('li', {}, n.text ? el('div', {}, `“${n.text}”`) : '', facts ? el('div', { className: 'meta' }, pair, facts) : '', el('code', {}, n.html), el('br'), el('code', { className: 'meta' }, n.target));
}

function finding(f, r) {
  const x = text(f), n = f.count;
  const criteria = f.wcag.map((c) => (WCAG[c] ? link(`https://www.w3.org/WAI/WCAG22/Understanding/${WCAG[c]}.html`, `WCAG ${c}`) : `WCAG ${c}`));
  const where = [...new Set(f.nodes.flatMap((p) => p.views))];
  const meta = el('p', { className: 'meta' }, el('span', { className: f.kind === 'fail' ? f.impact : '' }, t(f.impact || 'moderate')), ...criteria.flatMap((c) => [' · ', c]),
    where.length < r.views.length ? ` · ${t('onScreen', { list: where.join(', ') })}` : '');
  const left = el('div', {}, el('h5', {}, x.title), meta, x.why && el('p', {}, x.why), x.fix && el('p', {}, el('b', {}, `${t('solve')}: `), x.fix),
    !x.fix && f.url && el('p', {}, link(f.url, t('explain'))),
    el('details', { className: 'places' }, el('summary', {}, t(n === 1 ? 'places1' : 'places', { n })),
      el('ul', {}, f.nodes.map((p) => place(f, p)), n > f.nodes.length ? el('li', {}, t('more', { n: n - f.nodes.length })) : '')));
  return el('div', { className: 'finding' }, left, f.image ? el('div', {}, el('img', { src: `data:image/jpeg;base64,${f.image}`, alt: t('picture'), loading: 'lazy' })) : '');
}

const tally = (r) => KINDS.map((k) => [k, r.findings.filter((f) => f.kind === k).length]).filter(([, n]) => n).map(([k, n]) => `${t(k)}: ${n}`).join(' · ');

function section(r, i, open) {
  const list = [];
  for (const kind of KINDS) {
    const of = r.findings.filter((f) => f.kind === kind);
    if (of.length) list.push(el('h4', {}, t(kind)), kind === 'fail' ? '' : el('p', { className: 'note' }, t(`${kind}Note`)), ...of.map((f) => finding(f, r)));
  }
  return el('details', { className: 'app', id: `app-${i}`, open },
    el('summary', {}, el('h3', {}, nameOf(r)), el('span', {}, r.errors.length ? t('errors') : tally(r) || t('clean'))),
    el('p', { className: 'links' }, /^https:/.test(r.page) ? link(r.page, t('open')) : '', r.repo ? link(r.repo, t('code')) : '', r.views.length ? el('span', {}, t('screens', { list: r.views.join(', ') })) : ''),
    r.errors.length ? el('div', { className: 'error' }, el('b', {}, t('errors')), r.errors.map((e) => el('div', {}, e))) : '', list);
}

function matrix() {
  const row = (r, i) => el('tr', {}, el('th', { scope: 'row' }, jump(r, i)), GROUPS.map((g) => {
    const n = fails(r).filter((f) => groupOf(f) === g).length;
    return el('td', {}, n ? el('b', {}, String(n)) : '–');
  }));
  const order = results.map((r, i) => [r, i]).sort((a, b) => fails(b[0]).length - fails(a[0]).length);
  return el('div', { className: 'scroll', tabIndex: 0, role: 'region', 'aria-label': t('all') }, el('table', {},
    el('thead', {}, el('tr', {}, ['app', ...GROUPS].map((g) => el('th', { scope: 'col' }, t(g))))), el('tbody', {}, order.map(([r, i]) => row(r, i)))));
}
const jump = (r, i) => el('a', { href: `#app-${i}` }, nameOf(r));

function common() {
  const by = new Map();
  results.forEach((r, i) => fails(r).forEach((f) => { if (!by.has(f.id)) by.set(f.id, { f, apps: [] }); by.get(f.id).apps.push([r, i]); }));
  const list = [...by.values()].filter((x) => x.apps.length > 1).sort((a, b) => b.apps.length - a.apps.length);
  return list.length ? [el('h2', {}, t('common')), el('p', { className: 'note' }, t('commonNote')),
    el('ul', { className: 'common' }, list.map(({ f, apps }) => el('li', {}, el('b', {}, text(f).title), ' ', apps.flatMap(([r, i], k) => [k ? ', ' : '', jump(r, i)]))))] : [];
}

function draw() {
  document.documentElement.lang = lang;
  document.title = t('title');
  document.getElementById('title').textContent = t('title');
  const button = document.getElementById('lang');
  button.textContent = t('lang'); button.lang = lang === 'nl' ? 'en' : 'nl';
  const bad = results.filter((r) => fails(r).length).length, n = results.length === 1 ? fails(results[0]).length : 0;
  document.getElementById('headline').textContent = !bad ? t(results.some((r) => r.errors.length) ? 'errors' : 'headlineNone') : results.length > 1 ? t('headlineMany', { bad, all: results.length }) : t(n === 1 ? 'headlineOne1' : 'headlineOne', { n });
  document.getElementById('date').textContent = t('checked', { date: new Date(date).toLocaleString(lang, { dateStyle: 'long', timeStyle: 'short' }) });
  const opened = new Set([...document.querySelectorAll('.app[open]')].map((e) => e.id));
  const many = results.length > 1;
  document.getElementById('main').replaceChildren(
    ...(many ? [el('h2', {}, t('all')), el('p', { className: 'note' }, t('matrixNote')), matrix(), ...common()] : []),
    ...results.map((r, i) => section(r, i, !many || opened.has(`app-${i}`))),
    el('h2', {}, t('aboutTitle')), el('p', { className: 'note' }, t('about1')), el('p', { className: 'note' }, t('about2')),
    el('p', { className: 'note' }, `${t('sources')}: `, link('https://www.w3.org/TR/WCAG22/', 'WCAG 2.2'), ', ', link('https://github.com/dequelabs/axe-core#readme', 'axe-core')));
}
const show = () => { const e = document.getElementById(location.hash.slice(1)); if (e?.classList.contains('app')) { e.open = true; e.scrollIntoView(); e.querySelector('summary').focus({ preventScroll: true }); } };
document.getElementById('lang').addEventListener('click', () => {
  lang = lang === 'nl' ? 'en' : 'nl';
  try { localStorage.setItem('accessibility-checker-lang', lang); } catch { /* not remembered, the rest works */ }
  draw();
});
document.addEventListener('click', (e) => { if (e.target.closest('a[href^="#app-"]')) setTimeout(show); });
addEventListener('hashchange', show);
draw(); show();
