// Makes the report: one HTML file without connections to the internet.
const fs = require('node:fs');
const path = require('node:path');
const { RULES, UI } = require('./text.js');

const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
const font = (weight) => `@font-face{font-family:Hyper;font-weight:${weight};src:url(data:font/woff2;base64,${fs.readFileSync(path.join(__dirname, `vendor/atkinson-hyperlegible-next-latin-${weight}-normal.woff2`)).toString('base64')}) format('woff2')}`;

function report(results, date) {
  const data = JSON.stringify({ results, date, rules: RULES, ui: UI }).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
  const parts = { STYLE: font(400) + font(700) + read('page/report.css'), DATA: data, SCRIPT: read('page/report-app.js') };
  return read('page/report.html').replace(/%(STYLE|DATA|SCRIPT)%/g, (_, k) => parts[k]);
}

const nameOf = (r) => (typeof r.name === 'string' ? r.name : r.name.en);
const cell = (s) => String(s).replace(/[|<>\r\n]/g, ' ');

// The short table on the page of a GitHub Action.
function summary(results) {
  const rows = results.map((r) => {
    const count = (k) => r.findings.filter((f) => f.kind === k).length;
    const list = r.findings.filter((f) => f.kind === 'fail').map((f) => `${RULES[f.id]?.[4] || f.help} (${f.count})`).join('<br>');
    return `| ${cell(nameOf(r))}${r.errors.length ? ' ⚠️' : ''} | ${count('fail')} | ${count('check')} | ${list ? list.split('<br>').map(cell).join('<br>') : '-'} |`;
  });
  const errors = results.flatMap((r) => r.errors.map((e) => `- ${cell(nameOf(r))}: ${cell(e)}`));
  return ['## Accessibility', '', '| App | To fix | To look at | What to fix (places) |', '| --- | --- | --- | --- |', ...rows, '', ...(errors.length ? ['Not fully checked:', ...errors, ''] : [])].join('\n') + '\n';
}

module.exports = { report, summary };
