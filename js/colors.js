// Color choices. A color value is one of:
//   0 / null  -> the preset's own colors
//   'flow'    -> color flow (speed and style sliders)
//   1..7      -> one fixed color
//   [ids]     -> several colors: the preset's colors are limited to those laser diodes (device "color function")
import { PALETTE } from './palette.js';

export const SINGLE = [
  { id: 1, name: 'White' }, { id: 2, name: 'Red' }, { id: 3, name: 'Yellow' }, { id: 4, name: 'Green' },
  { id: 5, name: 'Cyan' }, { id: 6, name: 'Blue' }, { id: 7, name: 'Magenta' },
].map((c) => ({ ...c, rgb: PALETTE[c.id], css: `rgb(${PALETTE[c.id].join(',')})` }));
export const MIXES = [
  { ids: [2, 4], name: 'Red + Green' }, { ids: [2, 6], name: 'Red + Blue' }, { ids: [4, 6], name: 'Green + Blue' },
  { ids: [1, 3, 5, 7], name: 'White, Yellow, Cyan, Magenta' },
];
const DIODES = { 1: 7, 2: 1, 3: 3, 4: 2, 5: 6, 6: 4, 7: 5 };            // bit 1 red, 2 green, 4 blue
const FUNC = { 1: 2, 2: 4, 4: 6, 3: 8, 5: 9, 6: 10, 7: 11 };            // diode set -> device color function
const FUNC_NAME = { 2: 'red', 4: 'green', 6: 'blue', 8: 'red + green', 9: 'red + blue', 10: 'green + blue', 11: 'all colors', 12: 'white, yellow, cyan, magenta' };

const norm = (c) => (Array.isArray(c) ? (c.length === 0 ? 0 : c.length === 1 ? c[0] : c) : c ?? 0);

/** What to send: colorMode (run parameter) and colorFunc (device setting, null = leave). */
export function colorSpec(color) {
  const c = norm(color);
  if (c === 'flow') return { mode: 'flow', func: 11 };   // all diodes, or the flow would be limited to an earlier mix
  if (Array.isArray(c)) {
    if (c.every((i) => [1, 3, 5, 7].includes(i))) return { mode: 0, func: 12 };
    const bits = c.reduce((a, i) => a | DIODES[i], 0);
    return { mode: 0, func: FUNC[bits] || 11 };
  }
  if (+c >= 1 && +c <= 7) return { mode: +c, func: +c };
  return { mode: 0, func: 11 };
}

export function describe(color) {
  const c = norm(color);
  if (c === 'flow') return 'Color flow';
  if (Array.isArray(c)) return `Laser uses ${FUNC_NAME[colorSpec(c).func]}`;
  if (+c >= 1) return SINGLE[c - 1].name;
  return 'Original colors';
}

/** For previews: how to tint the points. */
export function colorMask(color) {
  const c = norm(color);
  if (c == null || c === 0 || c === 'flow') return null;
  if (!Array.isArray(c)) return { fixed: PALETTE[c] };
  const { func } = colorSpec(c);
  if (func === 12 || func === 11) return null;
  const bits = Object.entries(FUNC).find(([, f]) => f === func)?.[0] | 0;
  return { r: bits & 1, g: bits & 2, b: bits & 4 };
}

const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

/**
 * Swatch picker. Click colors to combine them; Original and Flow are exclusive.
 * opts.master adds a "use master" swatch (value undefined).
 */
export function colorPicker(value, onChange, opts = {}) {
  const box = document.createElement('div');
  box.className = 'cpick';
  let val = value;
  const sw = (title, css, isOn, click, text = '') => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'swatch' + (isOn ? ' on' : ''); b.title = title; b.style.background = css; b.textContent = text;
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); click(); });
    return b;
  };
  const set = (v) => { val = v; draw(); onChange(v); };
  const sel = () => { const c = norm(val); return Array.isArray(c) ? c : +c >= 1 ? [+c] : []; };
  function draw() {
    box.innerHTML = '';
    if (opts.master) box.append(sw(opts.masterLabel || 'Use master color', '#21262d', val === undefined || val === null, () => set(undefined), opts.masterLabel ? 'S' : 'M'));
    box.append(sw('Original colors', 'conic-gradient(#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)', val !== undefined && val !== null && norm(val) === 0, () => set(0)));
    const s = sel();
    for (const c of SINGLE) {
      box.append(sw(`${c.name} (click more colors to combine)`, c.css, s.includes(c.id), () => {
        const next = s.includes(c.id) ? s.filter((i) => i !== c.id) : [...s, c.id].sort();
        set(next.length === 0 ? 0 : next.length === 1 ? next[0] : next);
      }));
    }
    box.append(Object.assign(document.createElement('span'), { className: 'sep' }));
    for (const m of MIXES) {
      const css = `linear-gradient(135deg,${m.ids.map((i) => SINGLE[i - 1].css).join(',')})`;
      box.append(sw(m.name, css, same(val, m.ids), () => set(m.ids)));
    }
    box.append(sw('Color flow (use the color speed slider)', 'linear-gradient(90deg,#f0f,#0ff,#ff0,#f00)', norm(val) === 'flow', () => set('flow'), '~'));
    const cap = document.createElement('span'); cap.className = 'cap';
    cap.textContent = val === undefined || val === null ? (opts.masterLabel || 'Master color') : describe(val);
    box.append(cap);
  }
  draw();
  box.setValue = (v) => { val = v; draw(); };
  return box;
}
