// Color flow styles (run parameter colorMode 8-63). The firmware defines them and the vendor app only
// shows a number slider, so styles are described here as short codes and can be named from the app:
//   letters W R Y G C B P = colors in order (e.g. "RYGCBPW" cycles through them)
//   "~" at the start = the colors run along the shape like a snake (rainbow when there are no letters)
//   "|" at the start = hard color blocks on the shape at the same time
const KNOWN = { 8: 'RYGCBPW', 9: 'RGB', 11: 'B', 12: '~' };
const KEY = 'ol.flowNames';
const RGB = { W: '#fff', R: '#f00', Y: '#ff0', G: '#0f0', C: '#0ff', B: '#00f', P: '#f0f' };
export const FLOW_MIN = 8, FLOW_MAX = 63;

const mine = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
export const codeOf = (n) => mine()[n] ?? KNOWN[n] ?? '';
export function setCode(n, code) { const m = mine(); if (code) m[n] = code.toUpperCase(); else delete m[n]; localStorage.setItem(KEY, JSON.stringify(m)); }

/** CSS background for a style's icon. */
export function iconCss(n) {
  const code = codeOf(n);
  const snake = code.startsWith('~'), blocks = code.startsWith('|');
  const cols = [...code.replace(/[~|]/g, '')].map((ch) => RGB[ch]).filter(Boolean);
  if (!cols.length) return snake ? 'conic-gradient(#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)' : '#21262d';
  if (cols.length === 1) return cols[0];
  if (snake) return `conic-gradient(${[...cols, cols[0]].join(',')})`;
  // a cycle (or blocks): hard stripes
  const step = 100 / cols.length;
  const stops = cols.map((c, i) => `${c} ${i * step}% ${(i + 1) * step}%`).join(',');
  return blocks ? `conic-gradient(${stops})` : `linear-gradient(90deg,${stops})`;
}

function describe(n) {
  const code = codeOf(n);
  if (!code) return `Style ${n} (not named yet)`;
  const names = { W: 'white', R: 'red', Y: 'yellow', G: 'green', C: 'cyan', B: 'blue', P: 'purple' };
  const cols = [...code.replace(/[~|]/g, '')].map((c) => names[c]).filter(Boolean).join(' → ');
  return `Style ${n}: ${code.startsWith('~') ? 'snake ' : code.startsWith('|') ? 'blocks ' : ''}${cols || 'all colors'}`;
}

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
    const inp = Object.assign(document.createElement('input'), { value: codeOf(val), placeholder: 'e.g. RGB or ~RYG', title: 'Letters W R Y G C B P in the order you see them. Start with ~ for a snake, | for blocks.' });
    const save = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Name' });
    save.addEventListener('click', (e) => { e.stopPropagation(); setCode(val, inp.value.trim()); draw(); renderPop(); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save.click(); } });
    const prev = Object.assign(document.createElement('button'), { type: 'button', textContent: '◀' });
    const next = Object.assign(document.createElement('button'), { type: 'button', textContent: '▶' });
    prev.addEventListener('click', (e) => { e.stopPropagation(); if (val > FLOW_MIN) pick(val - 1); });
    next.addEventListener('click', (e) => { e.stopPropagation(); if (val < FLOW_MAX) pick(val + 1); });
    name.append(prev, Object.assign(document.createElement('span'), { textContent: `Style ${val} looks like:` }), inp, save, next);
    pop.append(grid, name,
      Object.assign(document.createElement('div'), { className: 'hint', textContent: 'Grey ones are not named yet. Pick one, watch the laser, and type the colors you see (W R Y G C B P; ~ = snake, | = blocks). ◀ ▶ step through them.' }));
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
