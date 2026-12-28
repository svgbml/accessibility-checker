// Everything in this file runs inside the page that is being checked. The functions are sent there as text,
// so they may only use what is defined inside `a11y`.
function install() {
  const css = (e) => getComputedStyle(e);
  const NATIVE = 'a[href],area[href],button,input,select,textarea,summary,option,label,audio[controls],video[controls],iframe,[contenteditable=""],[contenteditable=true]';
  const shown = (e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && e.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true });
  };

  // Shortest readable selector that finds exactly this element.
  function selector(e) {
    const root = e.getRootNode(), only = (s) => { try { return root.querySelectorAll(s).length === 1; } catch { return false; } };
    const parts = [];
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      if (n.id && only('#' + CSS.escape(n.id))) { parts.unshift('#' + CSS.escape(n.id)); break; }
      let part = n.localName;
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.localName === n.localName) : [];
      const named = [...n.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
      if (named) part += named;
      if (same.length > 1 && (!named || same.filter((c) => c.matches(part)).length > 1)) part += `:nth-of-type(${same.indexOf(n) + 1})`;
      parts.unshift(part);
      if (only(parts.join(' > '))) break;
    }
    return parts.join(' > ');
  }
  const html = (e) => { const s = e.cloneNode(false).outerHTML; return s.length > 220 ? s.slice(0, 220) + '…' : s; };
  const node = (e, data) => ({ target: selector(e), html: html(e), text: (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 60), ...data });

  // A hidden file input or checkbox shows its focus on its label, so that is the area to look at.
  function seenPart(e) {
    if (e.matches('input') && e.closest('label')) return e.closest('label');
    const r = e.getBoundingClientRect();
    if (r.width >= 8 && r.height >= 8 && css(e).opacity !== '0' && css(e).clipPath === 'none') return e;
    return e.labels?.[0] || e.parentElement || e;
  }
  const deepActive = () => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return e; };

  const stops = [];
  const clip = (e, pad) => {
    const r = e.getBoundingClientRect(), x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad);
    const w = Math.min(innerWidth, r.right + pad) - x, h = Math.min(innerHeight, r.bottom + pad) - y;
    return w > 0 && h > 0 ? { x: x + scrollX, y: y + scrollY, width: Math.min(w, 700), height: Math.min(h, 400), scale: 1 } : null;
  };

  return {
    // Called after every Tab press. Says where the focus is now.
    stop() {
      const e = deepActive();
      if (!e || e === document.body || e === document.documentElement) return { at: 'none' };
      const before = stops.indexOf(e);
      if (before >= 0) return { at: 'again', last: before === stops.length - 1, node: node(e) };
      stops.push(e);
      const part = seenPart(e), r = part.getBoundingClientRect();
      const points = [[.5, .5], [.1, .1], [.9, .1], [.1, .9], [.9, .9]].map(([a, b]) => [r.left + r.width * a, r.top + r.height * b])
        .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
      const root = e.getRootNode();
      const over = css(part).pointerEvents === 'none' ? [] : points.map(([x, y]) => root.elementFromPoint(x, y)).filter((t) => t && !part.contains(t) && !t.contains(part));
      const covered = points.length > 0 && over.length === points.length;
      // A layer over (almost) the whole window is a dialog or tour: the focus should not be behind it at all.
      let layer = null;
      if (covered) for (let n = over[0]; n && n !== document.body; n = n.parentElement) {
        const b = n.getBoundingClientRect();
        if (!n.contains(part) && b.width >= innerWidth * .9 && b.height >= innerHeight * .9) layer = n;
      }
      return { at: 'new', index: stops.length - 1, clip: clip(part, 6), covered, layer: layer && node(layer), node: node(e), frame: e.localName === 'iframe' };
    },
    restart() {
      stops.length = 0;
      deepActive()?.blur();
      scrollTo({ top: 0, left: 0, behavior: 'instant' });
      for (const e of document.querySelectorAll('body *')) if (e.scrollTop) e.scrollTo({ top: 0, behavior: 'instant' });
      // Start before the first element, wherever the last click was.
      const start = document.createElement('span');
      start.tabIndex = -1; document.body.prepend(start); start.focus(); start.remove();
    },
    // The same as stop(), on the way back with Shift+Tab. That is where sticky headers cover things.
    back() { stops.length = 0; return this.stop(); },
    blur() { deepActive()?.blur(); },
    focusAgain() { stops.at(-1)?.focus({ focusVisible: true, preventScroll: true }); },
    // Elements the keyboard could still reach when the focus got stuck.
    left() {
      return [...document.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')]
        .filter((e) => e.tabIndex >= 0 && !e.disabled && e.type !== 'radio' && shown(e) && !e.closest('[inert]') && !stops.includes(e)).length;
    },

    // Things that look clickable but that the Tab key never reaches.
    mouseOnly() {
      const found = [];
      for (const e of document.querySelectorAll('body *')) {
        if (e instanceof SVGElement && e.localName !== 'svg' && !e.hasAttribute('tabindex') && !css(e).cursor.includes('pointer')) continue;
        const pointer = css(e).cursor === 'pointer', canvas = e.localName === 'canvas';
        if (!pointer && !canvas) continue;
        if (pointer && !canvas && e.parentElement && css(e.parentElement).cursor === 'pointer') continue; // only the outermost
        if (!shown(e) || e.matches(NATIVE) || e.closest('a[href],button,label,summary,select,[tabindex],[role=option],[role=tab],[role=menuitem],[role=radio],[aria-hidden=true],[inert],[aria-disabled=true]')) continue;
        if (e.querySelector('a[href],button,input,select,textarea,summary,[tabindex]')) continue; // the control inside does the job
        found.push(e);
      }
      window.__a11yFound = found;
      return found.map((e) => node(e, { canvas: e.localName === 'canvas' }));
    },

    // At 320 px wide a page may only scroll one way. Wide things inside their own scroll box are fine.
    reflow() {
      const width = document.documentElement.clientWidth, page = Math.max(document.documentElement.scrollWidth, 0);
      if (page <= width + 1) return null;
      const before = scrollX;
      scrollTo({ left: 9999, behavior: 'instant' });
      const moves = scrollX > 0;
      scrollTo({ left: before, behavior: 'instant' });
      if (!moves) return null;
      const boxed = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (css(p).overflowX !== 'visible') return true; return false; };
      const wide = [...document.querySelectorAll('body *')].filter((e) => shown(e) && e.getBoundingClientRect().right + scrollX > width + 1 && !boxed(e));
      const cause = wide.filter((e) => ![...e.children].some((c) => wide.includes(c)));
      return { page, nodes: (cause.length ? cause : wide).slice(0, 8).map((e) => node(e, { right: Math.round(e.getBoundingClientRect().right + scrollX) })) };
    },

    // Runs with "reduce motion" switched on: whatever still moves without end ignores that setting.
    moving() {
      return document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity && a.effect.target && shown(a.effect.target))
        .map((a) => node(a.effect.target)).slice(0, 8);
    },

    openDetails() { document.querySelectorAll('details:not([open]):not([name])').forEach((d) => { d.open = true; }); },
    clipOf(s) {
      let e; try { e = document.querySelector(s); } catch { return null; }
      if (!e || !shown(e)) return null;
      e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      return clip(e, 14);
    },
  };
}

async function runAxe(tags) {
  const r = await axe.run(document, { resultTypes: ['violations', 'incomplete'], runOnly: { type: 'tag', values: tags }, rules: { 'target-size': { enabled: true } } });
  const small = (list) => list.map((v) => ({ id: v.id, impact: v.impact, tags: v.tags, help: v.help, url: v.helpUrl, nodes: v.nodes.map((n) => {
    const d = [...n.any, ...n.all, ...n.none].find((c) => c.data && typeof c.data === 'object')?.data || {};
    return { target: n.target.flat().join(' '), html: n.html.length > 220 ? n.html.slice(0, 220) + '…' : n.html, impact: n.impact, frame: n.target.length > 1,
      text: (n.target.length === 1 && typeof n.target[0] === 'string' && document.querySelector(n.target[0])?.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60),
      ...(d.contrastRatio ? { ratio: d.contrastRatio, need: parseFloat(d.expectedContrastRatio), fg: d.fgColor, bg: d.bgColor } : {}),
      ...(v.id === 'target-size' && d.width ? { width: Math.round(d.width), height: Math.round(d.height) } : {}) };
  }) }));
  return { fail: small(r.violations), check: small(r.incomplete), passed: r.passes.length };
}

module.exports = { install, runAxe };
