// Step editor popup: duration and look of one step, shown live on the laser.
// Every slider is active right away; ↺ puts a value back to "use master".
import { colorPicker } from './colors.js';
import { flowPicker } from './flow.js';

const $ = (s) => document.querySelector(s);
let ctx;

const FIELDS = [
  ['bright', 'Brightness', 0, 100, '%', 100],
  ['size', 'Size (X+Y)', 10, 100, '%', 100],
  ['speed', 'Speed', 10, 300, '%', 100],
  ['rotateZ', 'Rotation', 0, 360, '°', 0],
];

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
}
const stop = (fn) => (e) => { e.preventDefault(); fn(e); };

/**
 * context: 'timeline' (a step in a timeline), 'bank' (a step in one of your banks)
 * or 'library' (a step on the laser, which can't be overwritten).
 */
export function open(original, context) {
  const item = JSON.parse(JSON.stringify(original));
  item.look ||= {};
  const dlg = $('#editDlg');
  const body = $('#editBody');
  body.innerHTML = '';
  $('#editTitle').textContent = `Edit step · ${item.name}`;
  const live = () => $('#editLive').checked && ctx.laser.connected;

  // --- live preview: show the step once, then only resend what changed ---
  let lookTimer = null;
  const changedLook = () => {
    if (!live()) return;
    clearTimeout(lookTimer);
    lookTimer = setTimeout(() => ctx.previewLook(item), 80);
  };
  const changedChannels = () => {
    if (!live()) return;
    clearTimeout(lookTimer);
    lookTimer = setTimeout(() => ctx.playNow(item, true), 150);
  };
  if (live()) ctx.playNow(item, true);
  $('#editLive').onchange = () => { if (live()) ctx.playNow(item, true); };

  // --- header: preview + info ---
  const top = el('div', { className: 'edtop' });
  const cv = el('canvas');
  const redraw = () => ctx.drawItem(cv, item, 160);
  redraw();
  const meta = ctx.stepMeta(item.page, item.n);
  const name = el('input', { value: item.name, className: 'grow' });
  name.addEventListener('input', () => { item.name = name.value; });
  const info = el('div', { className: 'hint' });
  info.innerText = `Library page ${item.page}, ${item.kind === 'effect' ? 'step' : 'pattern'} ${item.n}` +
    (item.parts > 1 ? ` (${item.parts} parts)` : '') +
    (meta ? `\nFirst part shows pattern ${meta.lib}.${meta.idx}` : '');
  top.append(cv, el('div', { className: 'grow' }, el('label', {}, 'Name ', name), info));
  body.appendChild(top);

  // --- length: a factor of the timeline's step length ---
  item.factor ??= 1;
  const facs = el('div', { className: 'facs' });
  const drawF = () => {
    facs.innerHTML = '';
    for (const f of [0.3, 0.7, 1, 1.5, 3]) {
      const b = el('button', { type: 'button', textContent: '×' + f, className: Math.abs((item.factor ?? 1) - f) < 1e-6 ? 'on' : '' });
      b.addEventListener('click', (e) => { e.preventDefault(); item.factor = f; drawF(); });
      facs.appendChild(b);
    }
  };
  drawF();
  body.appendChild(el('div', { className: 'edrow', title: 'Multiplies the step length set in the timeline settings' }, el('span', { textContent: 'Length factor' }), facs));

  // --- look: sliders always active; untouched = follows master ---
  for (const [key, label, min, max, unit, dflt] of FIELDS) {
    const r = el('input', { type: 'range', min, max, value: item.look[key] ?? dflt });
    const v = el('span', { className: 'v' });
    const reset = el('button', { textContent: '↺', title: 'Back to master', className: 'ghost small' });
    const show = () => {
      const own = item.look[key] != null;
      v.textContent = own ? r.value + unit : 'master';
      reset.disabled = !own;
      r.classList.toggle('master', !own);
    };
    r.addEventListener('input', () => { item.look[key] = +r.value; show(); changedLook(); });
    reset.addEventListener('click', stop(() => { item.look[key] = null; r.value = dflt; show(); changedLook(); }));
    show();
    body.appendChild(el('div', { className: 'edrow' }, el('span', { textContent: label }), r, v, reset));
  }

  // --- color: click several to combine; M = follow master ---
  const picker = colorPicker(item.look.color, (v) => { item.look.color = v ?? null; redraw(); changedLook(); }, { master: true });
  const flowRow = el('div', { className: 'edrow' });
  // flow style and color speed switch this step to color flow (the only mode where they work)
  const toFlow = () => { if (item.look.color !== 'flow') { item.look.color = 'flow'; picker.setValue('flow'); redraw(); } };
  const flow = flowPicker(item.look.flow ?? 8, (n) => { item.look.flow = n; toFlow(); changedLook(); });
  flowRow.append(el('span', { textContent: 'Flow style' }), flow);
  // color speed: fade per item, or color running through; the one moved last is used, ↺ = master
  const csRows = [];
  const drawCs = () => csRows.forEach(({ t, r, v, row }) => {
    const on = item.look.ctype === t && item.look.cspeed != null;
    row.classList.toggle('dim', !on);
    v.textContent = on ? item.look.cspeed + '%' : 'master';
    if (on) r.value = item.look.cspeed;
  });
  for (const [t, label] of [['fade', 'Fade speed'], ['run', 'Run speed']]) {
    const r = el('input', { type: 'range', min: 0, max: 100, value: (item.look.ctype === t ? item.look.cspeed : null) ?? 30,
      title: t === 'fade' ? 'Each drawn item fades from color to color' : 'One color with the next running through it' });
    const v = el('span', { className: 'v' });
    const reset = el('button', { className: 'ghost small', textContent: '↺', title: 'Use master color speed' });
    const row = el('div', { className: 'edrow cs' }, el('span', { textContent: label }), r, v, reset);
    r.addEventListener('input', () => { v.textContent = r.value + '%'; row.classList.remove('dim'); });
    r.addEventListener('change', () => { item.look.cspeed = +r.value; item.look.ctype = t; drawCs(); toFlow(); changedLook(); });   // on release: each write blanks the laser
    reset.addEventListener('click', (e) => { e.preventDefault(); item.look.cspeed = null; item.look.ctype = null; drawCs(); changedLook(); });
    csRows.push({ t, r, v, row });
  }
  drawCs();
  body.append(el('div', { className: 'edrow colors' }, el('span', { textContent: 'Color' }), picker), flowRow, ...csRows.map((c) => c.row));

  // --- raw channels (effects): one box per channel, changes play live ---
  const base = item.channels?.length ? item.channels : meta?.channels;
  if (base) {
    const NAMES = {
      0: 'A library', 1: 'A pattern', 3: 'A size', 4: 'A move X', 5: 'A move Y', 6: 'A color', 9: 'A rotate',
      16: 'A wave X', 17: 'A wave Y', 18: 'B library', 19: 'B pattern', 21: 'B size', 22: 'B move X', 23: 'B move Y',
      24: 'B color', 27: 'B rotate', 34: 'B wave X', 35: 'B wave Y', 36: 'B mode (255 = A along B)',
      39: 'copies (÷16)', 40: 'copy effect', 42: 'copy step', 43: 'A color speed', 44: 'B color speed',
    };
    const vals = base.slice();
    const grid = el('div', { className: 'chgrid' });
    vals.forEach((v, i) => {
      const inp = el('input', { type: 'number', min: 0, max: 255, value: v, title: `Channel ${i}${NAMES[i] ? ': ' + NAMES[i] : ' (unknown)'}` });
      inp.addEventListener('change', () => { vals[i] = Math.max(0, Math.min(255, +inp.value || 0)); item.channels = vals.slice(); changedChannels(); });
      grid.appendChild(el('label', { className: NAMES[i] ? 'known' : v ? 'used' : '' }, el('small', { textContent: i }), inp));
    });
    const resetCh = el('button', { textContent: '↺ laser values', className: 'ghost small' });
    resetCh.addEventListener('click', stop(() => {
      delete item.channels;
      (meta?.channels || base).forEach((v, i) => { vals[i] = v; grid.children[i].querySelector('input').value = v; });
      changedChannels();
    }));
    body.append(
      el('div', { className: 'hint', textContent: 'Raw channel values of the first part (experimental). Hover a box for what it does (if known); boxes in color are known, outlined ones are used but unknown. Changes play live.' }),
      grid, el('div', { className: 'edrow' }, resetCh),
    );
  }

  const clean = () => { for (const k of Object.keys(item.look)) if (item.look[k] == null) delete item.look[k]; return item; };
  const finish = () => { clearTimeout(lookTimer); dlg.close(); };

  // Save in place only where the step is yours (timeline or bank)
  const save = $('#editSave');
  save.hidden = context === 'library';
  save.textContent = context === 'bank' ? 'Save in bank' : 'Save';
  save.onclick = stop(() => {
    clean();
    if (context === 'timeline') ctx.updateItem(item); else if (context === 'bank') ctx.updateBankItem(item);
    finish();
  });
  $('#editAdd').hidden = context === 'timeline';
  $('#editAdd').onclick = stop(() => { const c = clean(); ctx.addToTimeline([{ ...c, id: crypto.randomUUID(), bank: undefined }]); finish(); });
  $('#editAsNew').onclick = stop(async () => { if (await ctx.saveToBank(clean())) finish(); });
  $('#editDownload').onclick = stop(() => ctx.downloadStep(clean()));
  $('#editCancel').onclick = stop(() => {
    finish();
    if (live()) ctx.previewLook(original);   // put the original look back
  });
  dlg.showModal();
}

export function init(c) { ctx = c; }
