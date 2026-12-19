// Step editor popup: duration and look overrides for one step, raw channels for effect steps.
import { COLORS } from './protocol.js';

const $ = (s) => document.querySelector(s);
let ctx;

const FIELDS = [
  ['bright', 'Brightness', 0, 100, '%'],
  ['size', 'Size (X+Y)', 10, 100, '%'],
  ['speed', 'Speed', 10, 300, '%'],
  ['rotateZ', 'Rotation', 0, 360, '°'],
];

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
}

export function open(original, context) {
  const item = JSON.parse(JSON.stringify(original));
  item.look ||= {};
  const dlg = $('#editDlg');
  const body = $('#editBody');
  body.innerHTML = '';
  $('#editTitle').textContent = `Edit step · ${item.name}`;

  const top = el('div', { className: 'edtop' });
  const cv = el('canvas');
  ctx.drawThumb(cv, ctx.thumbFor(item.page, item.n), 160);
  const meta = ctx.stepMeta(item.page, item.n);
  const info = el('div', { className: 'hint' });
  info.innerText = `Library page ${item.page}, ${item.kind === 'effect' ? 'step' : 'pattern'} ${item.n}` +
    (meta ? `\nShows pattern ${meta.lib}.${meta.idx}\nTime on the laser: ${meta.ms / 1000}s` : '');
  top.append(cv, info);
  body.appendChild(top);

  // duration
  const dur = el('input', { type: 'range', min: 0.5, max: 60, step: 0.5, value: item.seconds });
  const durN = el('input', { type: 'number', min: 0.5, max: 600, step: 0.5, value: item.seconds });
  dur.addEventListener('input', () => { item.seconds = +dur.value; durN.value = dur.value; });
  durN.addEventListener('input', () => { item.seconds = +durN.value; dur.value = durN.value; });
  body.appendChild(el('label', { className: 'edrow' }, el('span', { textContent: 'Duration (s)' }), dur, durN));

  // look overrides: "Use master" checkbox per field
  for (const [key, label, min, max, unit] of FIELDS) {
    const own = item.look[key] != null;
    const chk = el('input', { type: 'checkbox', checked: own, title: 'Override for this step' });
    const r = el('input', { type: 'range', min, max, value: item.look[key] ?? (key === 'rotateZ' ? 0 : 100), disabled: !own });
    const v = el('span', { className: 'v', textContent: own ? r.value + unit : 'master' });
    chk.addEventListener('change', () => {
      r.disabled = !chk.checked;
      item.look[key] = chk.checked ? +r.value : null;
      v.textContent = chk.checked ? r.value + unit : 'master';
    });
    r.addEventListener('input', () => { item.look[key] = +r.value; v.textContent = r.value + unit; });
    body.appendChild(el('label', { className: 'edrow' }, chk, el('span', { textContent: label }), r, v));
  }

  // color
  const colorRow = el('div', { className: 'edrow colors' }, el('span', { textContent: 'Color' }));
  const flowRow = el('div', { className: 'edrow' });
  const opts = [{ id: null, name: 'Use master', css: '#21262d' }, ...COLORS];
  const renderColors = () => {
    colorRow.querySelectorAll('button').forEach((b) => b.remove());
    for (const o of opts) {
      const b = el('button', { title: o.name, className: 'swatch' + ((item.look.color ?? null) === o.id ? ' on' : '') });
      b.style.background = o.css;
      if (o.id === null) b.textContent = 'M';
      b.addEventListener('click', (e) => { e.preventDefault(); item.look.color = o.id; renderColors(); });
      colorRow.appendChild(b);
    }
    flowRow.hidden = item.look.color !== 'flow';
  };
  const flow = el('input', { type: 'range', min: 8, max: 63, value: item.look.flow ?? 8 });
  const fspeed = el('input', { type: 'range', min: 8, max: 63, value: item.look.colorSpeed ?? 8 });
  flow.addEventListener('input', () => { item.look.flow = +flow.value; });
  fspeed.addEventListener('input', () => { item.look.colorSpeed = +fspeed.value; });
  flowRow.append(el('span', { textContent: 'Flow style' }), flow, el('span', { textContent: 'Flow speed' }), fspeed);
  body.append(colorRow, flowRow);
  renderColors();

  // raw channels (effects)
  if (meta) {
    const ta = el('input', { value: (item.channels || meta.channels).join(' '), className: 'grow' });
    const tryBtn = el('button', { textContent: 'Try on laser' });
    tryBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const vals = ta.value.trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      ctx.guard(() => ctx.laser.playChannels(vals, item.seconds * 1000));
    });
    const keep = el('button', { textContent: 'Keep for this step' });
    keep.addEventListener('click', (e) => { e.preventDefault(); item.channels = ta.value.trim().split(/[\s,]+/).map(Number); keep.textContent = 'Kept ✓'; });
    body.append(
      el('div', { className: 'hint', textContent: 'Raw step values from the laser (experimental). The first two are the pattern; the rest set motion and color. Change a number and press Try to see what it does.' }),
      el('div', { className: 'edrow' }, ta, tryBtn, keep),
    );
  }

  const save = $('#editSave');
  save.textContent = context === 'timeline' ? 'Save' : 'Add to timeline';
  save.onclick = (e) => {
    e.preventDefault();
    for (const k of Object.keys(item.look)) if (item.look[k] == null) delete item.look[k];
    if (context === 'timeline') ctx.updateItem(item); else ctx.addToTimeline([item]);
    dlg.close();
  };
  $('#editPreview').onclick = (e) => { e.preventDefault(); ctx.playNow(item, true); };
  $('#editDownload').onclick = (e) => { e.preventDefault(); ctx.downloadStep(item); };
  $('#editCancel').onclick = (e) => { e.preventDefault(); dlg.close(); };
  dlg.showModal();
}

export function init(c) { ctx = c; }
