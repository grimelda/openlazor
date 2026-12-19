// Two sliders: fixed color (or mix) and color flow style. Moving one makes it the active one
// and greys out the other. Value: { color, flow } with color = 0 | 1..7 | [ids] | 'flow' | undefined (master).
import { SINGLE, MIXES, describe } from './colors.js';
import { FLOW_MIN, FLOW_MAX, iconCss, styleOf } from './flow.js';

const RAINBOW = 'conic-gradient(#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)';
/** Color slider stops: original, 7 singles, 4 mixes (every distinct thing the laser can do). */
const STOPS = [
  { v: 0, css: RAINBOW },
  ...SINGLE.map((c) => ({ v: c.id, css: c.css })),
  ...MIXES.map((m) => ({ v: m.ids, css: `linear-gradient(135deg,${m.ids.map((i) => SINGLE[i - 1].css).join(',')})` })),
];
const key = (v) => JSON.stringify(v);

function stopOf(color) {
  const c = Array.isArray(color) && color.length === 1 ? color[0] : color;
  const i = STOPS.findIndex((s) => key(s.v) === key(c));
  return i;   // -1 for combos that are not a stop (shown as a custom value)
}

export function colorFlow(value, onChange, opts = {}) {
  let color = value.color, flow = value.flow ?? FLOW_MIN;
  const box = document.createElement('div');
  box.className = 'cflow';
  const row = (label) => {
    const r = document.createElement('div'); r.className = 'cfrow';
    const name = Object.assign(document.createElement('small'), { textContent: label });
    const dot = document.createElement('i');
    const input = document.createElement('input'); input.type = 'range';
    const cap = document.createElement('span'); cap.className = 'cap';
    r.append(name, dot, input, cap);
    box.appendChild(r);
    return { r, dot, input, cap };
  };
  const off = opts.master ? 1 : 0;   // with a master option the color slider starts at "Master"
  const C = row('Color');
  C.input.min = 0; C.input.max = STOPS.length - 1 + off; C.input.step = 1;
  const F = row('Flow');
  F.input.min = FLOW_MIN; F.input.max = FLOW_MAX; F.input.step = 1;
  const usesMaster = () => color === undefined || color === null;
  function draw() {
    const isFlow = color === 'flow';
    C.r.classList.toggle('dim', isFlow); F.r.classList.toggle('dim', !isFlow);
    if (!isFlow) {
      if (usesMaster()) { C.input.value = 0; C.dot.style.background = '#21262d'; C.cap.textContent = opts.masterLabel || 'Master'; }
      else {
        const i = stopOf(color);
        C.input.value = (i < 0 ? 0 : i) + off;
        C.dot.style.background = i < 0 ? RAINBOW : STOPS[i].css;
        C.cap.textContent = describe(color);
      }
    } else C.cap.textContent = 'off (flow)';
    F.input.value = flow;
    F.dot.style.background = iconCss(flow);
    F.cap.textContent = isFlow ? `${flow} ${styleOf(flow).label}` : 'off';
    F.input.title = `Style ${flow}: ${styleOf(flow).label}`;
  }
  const emit = () => { draw(); onChange({ color, flow }); };
  C.input.addEventListener('input', () => {
    const i = +C.input.value - off;
    color = i < 0 ? undefined : STOPS[i].v;
    emit();
  });
  F.input.addEventListener('input', () => { flow = +F.input.value; color = 'flow'; emit(); });
  // a click on the greyed-out flow slider turns flow on at its current value
  F.input.addEventListener('pointerdown', () => { if (color !== 'flow') { color = 'flow'; emit(); } });
  C.input.addEventListener('pointerdown', () => {
    if (color === 'flow') { const i = +C.input.value - off; color = i < 0 ? undefined : STOPS[i].v; emit(); }
  });
  draw();
  box.setValue = (v) => { color = v.color; flow = v.flow ?? flow; draw(); };
  return box;
}
