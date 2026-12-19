// Color flow styles (run parameter colorMode 8-63). The vendor app only shows a number slider, but the
// effect steps in the laser use the same color codes at 4x scale (effect color byte = 4 x style), and the
// vendor app's effect renderer documents those: 32 = random color, 36 = random R/G/B, 44+ = a table of
// color segment patterns, 240+ = white-headed comets. Checked against what you saw: 8, 9, 11, 12.
import { SEG } from './render.js';
export const FLOW_MIN = 8, FLOW_MAX = 63;
const BASE_CSS = ['#fff', '#f00', '#ff0', '#0f0', '#0ff', '#00f', '#f0f'];
const BASE_NAME = ['white', 'red', 'yellow', 'green', 'cyan', 'blue', 'purple'];

/** {cols: css[], segs: number (0 = changes along the line), gaps, kind, label} */
export function styleOf(n) {
  if (n === 8) return { cols: [1, 2, 3, 4, 5, 6, 0].map((i) => BASE_CSS[i]), segs: 7, kind: 'cycle', label: 'Jumps through red, yellow, green, cyan, blue, purple, white' };
  if (n === 9) return { cols: ['#f00', '#0f0', '#00f'], segs: 3, kind: 'cycle', label: 'Jumps through red, green, blue' };
  if (n === 10) return { cols: [], segs: 0, kind: 'unknown', label: 'Not used by any effect (unknown)' };
  if (n === 11) return { cols: ['#0f0', '#0f0', '#0f0', '#0f0', '#0f0', '#0f0', '#0f0', '#fff'], segs: 8, kind: 'segments', label: 'Green with a short white strand floating through (calm)', override: { busy: 0.15 } };
  if (n >= 12 && n <= 59) {
    const t = SEG[n - 11];
    if (!t) return { cols: [], segs: 0, kind: 'unknown', label: 'Unknown' };
    const names = t.c.map((i) => BASE_NAME[i]);
    const seen = { 12: ['Fast train of all colors in equal wagons (hectic)', 1], 13: ['Red and white train, medium speed (semi calm)', 0.35] }[n];
    if (seen) return { cols: t.c.map((i) => BASE_CSS[i]), segs: t.f, gaps: !!t.b, kind: t.f === 0 ? 'snake' : 'segments', label: seen[0], override: { busy: seen[1] } };
    return {
      cols: t.c.map((i) => BASE_CSS[i]), segs: t.f, gaps: !!t.b, kind: t.f === 0 ? 'snake' : 'segments',
      label: t.f === 0 ? `Every point a different color (${names.join(', ')}), moving like a snake`
        : `${t.f} color blocks along the shape: ${[...new Set(names)].join(' / ')}${t.b ? ', with gaps' : ''}`,
    };
  }
  const k = n - 60, cnt = [1, 2, 4, 6][k] || 1;
  return { cols: ['#fff', '#f00', '#0f0', '#00f'], segs: cnt, kind: 'comet', label: `${cnt} comet${cnt > 1 ? 's' : ''} with a white head, random colors` };
}

/** CSS background for a style's icon. */
export function iconCss(n) {
  const st = styleOf(n);
  if (!st.cols.length) return '#21262d';
  if (st.kind === 'solid') return st.cols[0];
  if (st.kind === 'snake') return `conic-gradient(${[...st.cols, st.cols[0]].join(',')})`;
  if (st.kind === 'comet') {
    const step = 360 / st.segs;
    return `conic-gradient(${Array.from({ length: st.segs }, (_, i) => `#fff ${i * step}deg ${i * step + 8}deg, ${['#f0f', '#0ff', '#ff0', '#f00', '#0f0', '#00f'][i % 6]} ${i * step + 8}deg ${(i + 1) * step - 4}deg, #000 ${(i + 1) * step - 4}deg ${(i + 1) * step}deg`).join(',')})`;
  }
  const segs = Math.max(st.segs, st.cols.length), step = 360 / segs, gap = st.gaps ? 6 : 0;
  const stops = Array.from({ length: segs }, (_, i) => {
    const c = st.cols[i % st.cols.length];
    return gap ? `${c} ${i * step}deg ${(i + 1) * step - gap}deg, #000 ${(i + 1) * step - gap}deg ${(i + 1) * step}deg` : `${c} ${i * step}deg ${(i + 1) * step}deg`;
  });
  return st.kind === 'cycle' ? `linear-gradient(90deg,${Array.from({ length: segs }, (_, i) => `${st.cols[i]} ${(i * 100) / segs}% ${((i + 1) * 100) / segs}%`).join(',')})` : `conic-gradient(${stops.join(',')})`;
}

function describe(n) { return `Style ${n}: ${styleOf(n).label}`; }
const codeOf = (n) => styleOf(n).kind !== 'unknown';

/**
 * Dropdown with an icon per style. onChange(n) fires on pick.
 * The popup also lets you name the current style ("what do you see?") so the icon becomes meaningful.
 */
export function flowPicker(value, onChange) {
  let val = value ?? FLOW_MIN;
  const wrap = document.createElement('span');
  wrap.className = 'fpick';
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'fbtn';
  wrap.appendChild(btn);
  const draw = () => {
    btn.innerHTML = '';
    const i = document.createElement('i'); i.style.background = iconCss(val);
    btn.append(i, document.createTextNode(` ${val} ▾`));
    btn.title = describe(val);
  };
  let pop = null;
  const close = () => { pop?.remove(); pop = null; document.removeEventListener('click', outside, true); };
  const outside = (e) => { if (pop && !pop.contains(e.target) && e.target !== btn && !btn.contains(e.target)) close(); };
  const pick = (n) => { val = n; draw(); onChange(n); if (pop) renderPop(); };
  function renderPop() {
    pop.innerHTML = '';
    const grid = document.createElement('div'); grid.className = 'fgrid';
    for (let n = FLOW_MIN; n <= FLOW_MAX; n++) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'fitem' + (n === val ? ' on' : '') + (codeOf(n) ? '' : ' unknown');
      b.title = describe(n);
      const i = document.createElement('i'); i.style.background = iconCss(n);
      b.append(i, Object.assign(document.createElement('small'), { textContent: n }));
      b.addEventListener('click', (e) => { e.stopPropagation(); pick(n); });
      grid.appendChild(b);
    }
    const name = document.createElement('div'); name.className = 'fname';
    const prev = Object.assign(document.createElement('button'), { type: 'button', textContent: '◀' });
    const next = Object.assign(document.createElement('button'), { type: 'button', textContent: '▶' });
    prev.addEventListener('click', (e) => { e.stopPropagation(); if (val > FLOW_MIN) pick(val - 1); });
    next.addEventListener('click', (e) => { e.stopPropagation(); if (val < FLOW_MAX) pick(val + 1); });
    name.append(prev, Object.assign(document.createElement('span'), { className: 'grow', textContent: describe(val) }), next);
    pop.append(grid, name);
  }
  btn.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (pop) return close();
    pop = document.createElement('div'); pop.className = 'fpop';
    renderPop();
    (btn.closest('dialog') || document.body).appendChild(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.max(4, Math.min(window.innerWidth - pop.offsetWidth - 4, r.left)) + 'px';
    pop.style.top = (r.bottom + pop.offsetHeight + 4 > window.innerHeight ? Math.max(4, r.top - pop.offsetHeight - 4) : r.bottom + 4) + 'px';
    document.addEventListener('click', outside, true);
  });
  draw();
  wrap.setValue = (n) => { val = n ?? FLOW_MIN; draw(); };
  return wrap;
}
