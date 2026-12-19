// Per-timeline settings: a second "master" that only applies while this timeline plays.
// Steps keep their own look; the timeline scales it (brightness/size/speed), can override color and flow,
// sets the base step length (each step has a factor), and can drift parameters step by step (variance, like an LFO).
import { colorPicker } from './colors.js';
import { styleOf, iconCss, FLOW_MIN, FLOW_MAX } from './flow.js';

export const VARY_STEPS = [0, 0.33, 0.5, 0.9];
export const defaults = () => ({
  brightness: 100, size: 100, speed: 100, stepLength: 8, cspeed: null,
  color: null,                                   // null = from the steps
  flowMode: 'steps', flows: [], flow: 12, cycle: false,   // steps | cycle | single
  vary: { brightness: 0, size: 0, speed: 0, length: 0, cspeed: 0 },
});

/** Make sure a timeline has settings; old steps get a length factor from their seconds. */
export function ensure(tl) {
  if (tl.settings?._ok) return tl.settings;          // already filled in (keep the same object: the panel edits it)
  const d = defaults();
  tl.settings = Object.assign(tl.settings || {}, { ...d, ...(tl.settings || {}), vary: { ...d.vary, ...(tl.settings?.vary || {}) } });
  Object.defineProperty(tl.settings, '_ok', { value: true, enumerable: false });
  for (const it of tl.items) {
    if (it.factor == null) {
      const want = (it.seconds || tl.settings.stepLength) / tl.settings.stepLength;
      it.factor = [0.3, 0.7, 1, 1.5, 3].reduce((best, f) => (Math.abs(f - want) < Math.abs(best - want) ? f : best), 1);
    }
  }
  return tl.settings;
}

// ---------- modulation ----------
const PHASE = { brightness: 0, size: 0.37, speed: 0.71, length: 0.19, cspeed: 0.53 };
/** LFO value for step number n of a run: a slow sine (8 steps per cycle) with a little wobble, in -1..1. */
function lfo(n, key) {
  const p = n / 8 + PHASE[key];
  return Math.max(-1, Math.min(1, 0.8 * Math.sin(2 * Math.PI * p) + 0.2 * Math.sin(2 * Math.PI * p * 2.7 + 1.3)));
}
/** Multipliers for one step of a run. */
export function modFor(tl, n) {
  const s = ensure(tl), m = {};
  for (const k of Object.keys(PHASE)) {
    const v = s.vary[k] || 0, w = lfo(n, k);
    // brightness can't go above 100%, so it only dips; the others swing both ways
    m[k] = k === 'brightness' ? 1 - v * (1 - w) / 2 : 1 + v * w;
  }
  // flow cycling: the n-th selected style
  if (s.flowMode === 'cycle' && s.flows.length) m.flow = s.flows[n % s.flows.length];
  else if (s.flowMode === 'single') m.flow = s.flow;
  return m;
}

/** Seconds a step lasts in this timeline (before the master length factor). */
export function seconds(tl, item, mod = {}) {
  const s = ensure(tl);
  return Math.max(0.3, s.stepLength * (item.factor ?? 1) * (mod.length ?? 1));
}

/** The look to send for a step while its timeline plays. */
export function lookFor(tl, item, mod = {}) {
  const s = ensure(tl), look = { ...(item.look || {}) };
  const scale = (k, key) => { look[k] = Math.round((look[k] ?? 100) * (s[key] / 100) * (mod[key] ?? 1)); };
  scale('bright', 'brightness'); look.bright = Math.min(100, look.bright);
  scale('size', 'size'); scale('speed', 'speed');
  if (s.color != null) look.color = s.color;
  if (mod.flow != null) { look.color = 'flow'; look.flow = mod.flow; }
  const cs = s.cspeed ?? look.cspeed;
  if (cs != null) look.cspeed = Math.max(0, Math.min(100, Math.round(cs * (mod.cspeed ?? 1))));
  return look;
}

// ---------- UI ----------
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

function varyButton(s, key, onChange) {
  const b = el('button', { type: 'button', className: 'vary', title: 'Variance: drifts this value from step to step (like an LFO). Click to change.' });
  const draw = () => { const v = s.vary[key] || 0; b.textContent = v ? `±${Math.round(v * 100)}%` : '±0'; b.classList.toggle('on', v > 0); };
  b.addEventListener('click', () => { const i = VARY_STEPS.indexOf(s.vary[key] || 0); s.vary[key] = VARY_STEPS[(i + 1) % VARY_STEPS.length]; draw(); onChange(); });
  draw();
  return b;
}

function flowSelector(s, onChange) {
  const wrap = el('span', { className: 'fpick' });
  const btn = el('button', { type: 'button', className: 'fbtn' });
  wrap.appendChild(btn);
  const draw = () => {
    btn.innerHTML = '';
    if (s.flowMode === 'steps') btn.append(el('i', { className: 'steps' }), ' From steps ▾');
    else if (s.flowMode === 'single') { const i = el('i'); i.style.background = iconCss(s.flow); btn.append(i, ` ${s.flow} ▾`); }
    else { for (const n of s.flows.slice(0, 5)) { const i = el('i'); i.style.background = iconCss(n); btn.append(i); } btn.append(` cycle ${s.flows.length} ▾`); }
  };
  let pop = null;
  const close = () => { pop?.remove(); pop = null; document.removeEventListener('click', outside, true); };
  const outside = (e) => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close(); };
  function renderPop() {
    pop.innerHTML = '';
    const grid = el('div', { className: 'fgrid' });
    const stepsBtn = el('button', { type: 'button', className: 'fitem' + (s.flowMode === 'steps' ? ' on' : ''), title: 'Use the color of each step' }, el('i', { className: 'steps' }), el('small', { textContent: 'steps' }));
    stepsBtn.addEventListener('click', (e) => { e.stopPropagation(); s.flowMode = 'steps'; changed(); });
    grid.appendChild(stepsBtn);
    for (let n = FLOW_MIN; n <= FLOW_MAX; n++) {
      const sel = s.flowMode === 'cycle' ? s.flows.includes(n) : s.flowMode === 'single' && s.flow === n;
      const inSel = s.flowMode !== 'steps' && s.flows.includes(n);
      const b = el('button', { type: 'button', className: 'fitem' + (sel ? ' on' : '') + (inSel && !sel ? ' insel' : '') + (styleOf(n).kind === 'unknown' ? ' unknown' : ''), title: `Style ${n}: ${styleOf(n).label}` });
      const i = el('i'); i.style.background = iconCss(n);
      b.append(i, el('small', { textContent: n }));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        s.flow = n;
        s.flows = s.flows.includes(n) && s.flowMode !== 'steps' ? s.flows.filter((x) => x !== n) : [...new Set([...s.flows, n])];
        s.flowMode = s.cycle && s.flows.length ? 'cycle' : 'single';
        changed();
      });
      grid.appendChild(b);
    }
    const sw = el('label', { className: 'switch' }, el('input', { type: 'checkbox', checked: s.flowMode === 'cycle' }), el('i'),
      el('span', { textContent: s.flowMode === 'cycle' ? `Cycle through ${s.flows.length} selected, one per step` : s.flowMode === 'steps' ? 'Cycle selection' : `Single: style ${s.flow} (switch on to cycle the selection)` }));
    sw.querySelector('input').addEventListener('change', (e) => {
      e.stopPropagation();
      s.cycle = e.target.checked;
      if (s.cycle) { if (!s.flows.length) s.flows = [s.flow]; s.flowMode = 'cycle'; } else s.flowMode = 'single';
      changed();
    });
    pop.append(grid, el('div', { className: 'fname' }, sw),
      el('div', { className: 'hint', textContent: 'Click styles to select them (click again to deselect). The switch picks between cycling through the selection and only the last one you clicked.' }));
  }
  const changed = () => { draw(); onChange(); if (pop) renderPop(); };
  btn.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (pop) return close();
    pop = el('div', { className: 'fpop' });
    renderPop();
    document.body.appendChild(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.max(4, Math.min(window.innerWidth - pop.offsetWidth - 4, r.left)) + 'px';
    pop.style.top = (r.bottom + pop.offsetHeight + 4 > window.innerHeight ? Math.max(4, r.top - pop.offsetHeight - 4) : r.bottom + 4) + 'px';
    document.addEventListener('click', outside, true);
  });
  draw();
  return wrap;
}

/** Build the settings strip for a timeline. onChange(kind): 'look' (resend) or 'length' (re-render times). */
export function panel(tl, onChange) {
  const s = ensure(tl);
  const box = el('div', { className: 'tlset' });
  const SL = [
    ['brightness', 'Bright', 0, 100, 1, (v) => v + '%', 'look'],
    ['size', 'Size', 10, 150, 1, (v) => v + '%', 'look'],
    ['speed', 'Speed', 10, 300, 1, (v) => v + '%', 'look'],
    ['stepLength', 'Step', 1, 60, 0.5, (v) => v + 's', 'length', 'length'],
    ['cspeed', 'Color spd', 0, 100, 1, (v) => (v == null ? 'steps' : v + '%'), 'color'],
  ];
  for (const [key, label, min, max, step, fmt, kind, varyKey = key] of SL) {
    const v = el('span', { className: 'v', textContent: fmt(s[key]) });
    const r = el('input', { type: 'range', className: 'vert', min, max, step, value: s[key] ?? 30 });
    r.addEventListener('input', () => { s[key] = +r.value; v.textContent = fmt(s[key]); if (kind !== 'color') onChange(kind); });
    // color speed blanks the laser on each write, so only on release
    r.addEventListener('change', () => { if (kind === 'color') onChange('look'); });
    const col = el('div', { className: 'vs' }, v, r, el('small', { textContent: label }), varyButton(s, varyKey, () => onChange(kind === 'length' ? 'length' : 'look')));
    if (key === 'cspeed') {
      v.title = 'Double-click to go back to the steps\' own color speed';
      v.addEventListener('dblclick', () => { s.cspeed = null; v.textContent = fmt(null); onChange('look'); });
    }
    box.appendChild(col);
  }
  const colors = el('div', { className: 'mcolors' });
  const picker = colorPicker(s.color ?? undefined, (val) => { s.color = val ?? null; onChange('look'); }, { master: true, masterLabel: 'From steps' });
  colors.append(picker, el('div', { className: 'flowrow' }, el('small', { textContent: 'Flow' }), flowSelector(s, () => onChange('look'))));
  box.appendChild(colors);
  return box;
}
