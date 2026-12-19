// Step editor popup: duration and look of one step, shown live on the laser.
// Every slider is active right away; ↺ puts a value back to "use master".
import { COLORS } from './protocol.js';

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
  ctx.drawItem(cv, item, 160);
  const meta = ctx.stepMeta(item.page, item.n);
  const name = el('input', { value: item.name, className: 'grow' });
  name.addEventListener('input', () => { item.name = name.value; });
  const info = el('div', { className: 'hint' });
  info.innerText = `Library page ${item.page}, ${item.kind === 'effect' ? 'step' : 'pattern'} ${item.n}` +
    (item.parts > 1 ? ` (${item.parts} parts)` : '') +
    (meta ? `\nFirst part shows pattern ${meta.lib}.${meta.idx}` : '');
  top.append(cv, el('div', { className: 'grow' }, el('label', {}, 'Name ', name), info));
  body.appendChild(top);

  // --- duration ---
  const dur = el('input', { type: 'range', min: 0.5, max: 60, step: 0.5, value: item.seconds });
  const durN = el('input', { type: 'number', min: 0.5, max: 600, step: 0.5, value: item.seconds });
  dur.addEventListener('input', () => { item.seconds = +dur.value; durN.value = dur.value; });
  durN.addEventListener('input', () => { item.seconds = +durN.value; dur.value = durN.value; });
  body.appendChild(el('label', { className: 'edrow' }, el('span', { textContent: 'Duration (s)' }), dur, durN));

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

  // --- color ---
  const colorRow = el('div', { className: 'edrow colors' }, el('span', { textContent: 'Color' }));
  const opts = [{ id: null, name: 'Use master', css: '#21262d' }, ...COLORS];
  const renderColors = () => {
    colorRow.querySelectorAll('button').forEach((b) => b.remove());
    for (const o of opts) {
      const b = el('button', { title: o.name, className: 'swatch' + ((item.look.color ?? null) === o.id ? ' on' : '') });
      b.style.background = o.css;
      if (o.id === null) b.textContent = 'M';
      b.addEventListener('click', stop(() => { item.look.color = o.id; renderColors(); changedLook(); }));
      colorRow.appendChild(b);
    }
  };
  const flowRow = el('div', { className: 'edrow' });
  const flow = el('input', { type: 'range', min: 8, max: 63, value: item.look.flow ?? 8 });
  const fspeed = el('input', { type: 'range', min: 8, max: 63, value: item.look.colorSpeed ?? 8 });
  // moving a flow slider switches this step to color flow (the only mode where they work)
  const toFlow = () => { if (item.look.color !== 'flow') { item.look.color = 'flow'; renderColors(); } };
  flow.addEventListener('input', () => { item.look.flow = +flow.value; toFlow(); changedLook(); });
  fspeed.addEventListener('input', () => { item.look.colorSpeed = +fspeed.value; toFlow(); changedLook(); });
  flowRow.append(el('span', { textContent: 'Flow style' }), flow, el('span', { textContent: 'Color speed' }), fspeed);
  body.append(colorRow, flowRow);
  renderColors();

  // --- raw channels (effects) ---
  if (meta) {
    const ta = el('input', { value: (item.channels || meta.channels).join(' '), className: 'grow' });
    ta.addEventListener('change', () => {
      const vals = ta.value.trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      item.channels = vals;
      changedChannels();
    });
    const resetCh = el('button', { textContent: '↺', title: 'Back to the values on the laser', className: 'ghost small' });
    resetCh.addEventListener('click', stop(() => { delete item.channels; ta.value = meta.channels.join(' '); changedChannels(); }));
    body.append(
      el('div', { className: 'hint', textContent: 'Raw values of the first part (experimental). The first two pick the pattern; the rest set motion and color. Edit and press Enter to try.' }),
      el('div', { className: 'edrow' }, ta, resetCh),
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
