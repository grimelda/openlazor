// Timeline dashboard: timelines are ordered steps (library items) with their own time and look.
// Saved in localStorage; import/export as JSON.
import { showMenu } from './menu.js';
import * as TLS from './tlsettings.js';

const $ = (s) => document.querySelector(s);
const KEY = 'ol.timelines2';
let ctx, timelines, current;
let selectedId = null;
let dragFrom = null;
let panelFor = null;

const newTimeline = (name = 'My timeline') => ({ id: crypto.randomUUID(), name, loop: true, items: [] });

function migrateOld() {
  // v1 timelines had "chapters" with page/file/seconds
  try {
    const old = JSON.parse(localStorage.getItem('ol.timelines'));
    if (!Array.isArray(old)) return [];
    return old.map((t) => ({
      id: t.id || crypto.randomUUID(), name: t.name, loop: t.loop !== false,
      items: (t.chapters || []).map((c) => ({ id: crypto.randomUUID(), page: c.page, n: c.file, kind: '?', name: c.name, seconds: c.seconds || 5, look: {} })),
    }));
  } catch { return []; }
}

function save() { localStorage.setItem(KEY, JSON.stringify(timelines)); }
function load() {
  try { timelines = JSON.parse(localStorage.getItem(KEY)); } catch { timelines = null; }
  if (!Array.isArray(timelines) || !timelines.length) timelines = migrateOld();
  if (!timelines.length) timelines = [newTimeline()];
  timelines.forEach(TLS.ensure);
  current = timelines.find((t) => t.id === localStorage.getItem('ol.tl')) || timelines[0];
}

export const list = () => timelines || [];
export const currentTimeline = () => current;
export const currentItems = () => current?.items || [];

export function addItems(items, tlId) {
  const tl = timelines.find((t) => t.id === tlId) || current;
  for (const it of items) if (it.factor == null) it.factor = 1;
  tl.items.push(...items);
  save();
  if (tl === current) render();
  return tl;
}

export function updateItem(item) {
  for (const t of timelines) {
    const i = t.items.findIndex((x) => x.id === item.id);
    if (i >= 0) { t.items[i] = item; save(); render(); return true; }
  }
  return false;
}

const fmt = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${s.toFixed(s % 1 ? 1 : 0)}s`);

export function render() {
  const sel = $('#tlSelect');
  sel.innerHTML = '';
  timelines.forEach((t) => sel.add(new Option(`${t.name} (${t.items.length})`, t.id)));
  sel.value = current.id;
  $('#tlLoop').checked = current.loop !== false;

  if (panelFor !== current) {
    panelFor = current;
    const box = $('#tlSettings'); box.innerHTML = '';
    box.appendChild(TLS.panel(current, (kind) => { save(); if (kind === 'length') { relabel(); renderTotals(); } else ctx.resendLook(); }));
  }
  const grid = $('#tlGrid');
  grid.innerHTML = '';
  $('#tlEmpty').hidden = current.items.length > 0;
  const playing = ctx.player.timeline === current ? ctx.player.item : null;
  const lf = ctx.lengthFactor();
  current.items.forEach((it, pos) => {
    const d = document.createElement('div');
    d.className = 'preset step';
    d.dataset.id = it.id;
    if (it.skip) d.classList.add('skipped');
    if (it.id === selectedId) d.classList.add('selected');
    if (playing === it) d.classList.add('playing');
    const c = document.createElement('canvas'); ctx.drawItem(c, it); d.appendChild(c);
    const num = document.createElement('span'); num.className = 'pos'; num.textContent = pos + 1; d.appendChild(num);
    if (Object.values(it.look || {}).some((v) => v != null) || it.channels) {
      const b = document.createElement('button'); b.className = 'badge edit'; b.textContent = 'edited ↺'; b.title = 'Revert this step to the original (keeps its length factor)';
      b.addEventListener('click', (e) => { e.stopPropagation(); revert(it); });
      d.appendChild(b);
    }
    const l = document.createElement('div'); l.className = 'lbl'; l.textContent = it.name + (it.parts > 1 ? ` · ${it.parts} parts` : ''); d.appendChild(l);

    const row = document.createElement('div'); row.className = 'dur';
    // length = timeline step length x this factor
    const r = Object.assign(document.createElement('button'), { className: 'factor', title: 'Length factor of the timeline step length (click to change)' });
    const v = document.createElement('span'); v.className = 'durv';
    const show = () => { r.textContent = '×' + (it.factor ?? 1); v.textContent = fmt(TLS.seconds(current, it) * ctx.lengthFactor()); };
    for (const ev of ['dblclick', 'mousedown', 'pointerdown']) r.addEventListener(ev, (e) => e.stopPropagation());
    r.addEventListener('click', (e) => { e.stopPropagation(); it.factor = nextFactor(it.factor); show(); save(); renderTotals(); });
    show();
    row.append(r, v); d.appendChild(row);

    const prog = document.createElement('div'); prog.className = 'prog'; prog.innerHTML = '<i></i><b></b>'; d.appendChild(prog);

    // only the grip is draggable, so sliders work normally
    const grip = Object.assign(document.createElement('span'), { className: 'grip', textContent: '⠿', title: 'Drag to reorder', draggable: true });
    grip.addEventListener('click', (e) => e.stopPropagation());
    grip.addEventListener('dragstart', (e) => { dragFrom = pos; d.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.id); e.dataTransfer.setDragImage(d, 20, 20); });
    grip.addEventListener('dragend', () => d.classList.remove('dragging'));
    d.appendChild(grip);
    d.addEventListener('dragover', (e) => { if (dragFrom == null) return; e.preventDefault(); d.classList.add('dropover'); });
    d.addEventListener('dragleave', () => d.classList.remove('dropover'));
    d.addEventListener('drop', (e) => {
      e.preventDefault(); d.classList.remove('dropover');
      if (dragFrom == null || dragFrom === pos) return;
      const [moved] = current.items.splice(dragFrom, 1);
      current.items.splice(pos, 0, moved);
      dragFrom = null; save(); render();
    });

    const more = Object.assign(document.createElement('button'), { className: 'more', textContent: '⋯', title: 'Step options' });
    more.addEventListener('click', (e) => { e.stopPropagation(); selectedId = it.id; markSelected(); stepMenu(more, it); });
    d.appendChild(more);

    d.addEventListener('click', () => {
      selectedId = it.id; markSelected();
      if (ctx.player.state !== 'playing') ctx.playNow(it);
    });
    d.addEventListener('dblclick', () => ctx.openEditor(it, 'timeline'));
    grid.appendChild(d);
  });
  renderTotals();
  tick();
}

export const FACTORS = [0.3, 0.7, 1, 1.5, 3];
const nextFactor = (f = 1) => FACTORS.find((x) => x > f + 1e-6) ?? FACTORS[0];
const durText = (it) => fmt(TLS.seconds(current, it) * ctx.lengthFactor());
function relabel() {
  document.querySelectorAll('#tlGrid .preset').forEach((el) => {
    const it = current.items.find((i) => i.id === el.dataset.id);
    const v = el.querySelector('.durv'); if (it && v) v.textContent = durText(it);
  });
}
function renderTotals() {
  const active = current.items.filter((i) => !i.skip);
  const total = active.reduce((a, i) => a + TLS.seconds(current, i), 0) * ctx.lengthFactor();
  $('#tlTotal').textContent = `${active.length} steps · ${fmt(total)} per loop`;
}

function revert(it) { it.look = {}; delete it.channels; save(); render(); if (ctx.player.item === it) ctx.resendLook(); }
const isEdited = (it) => Object.values(it.look || {}).some((v) => v != null) || !!it.channels;

const freshItem = (st) => ({ id: crypto.randomUUID(), page: st.page, n: st.n, kind: st.kind || 'effect', parts: st.parts || 1, name: st.name || `Step ${st.n}`,
  seconds: st.seconds || 8, factor: st.factor ?? 1, look: st.look || {}, ...(st.channels ? { channels: st.channels } : {}) });
/** Import an openlazor file: a timeline (added as a new timeline), a step (added here) or a bank. */
function importData(d) {
  if (d.format === 'openlazor-timeline' && d.timeline) {
    const t = { ...d.timeline, id: crypto.randomUUID(), items: (d.timeline.items || []).map((it) => ({ ...it, id: crypto.randomUUID() })) };
    delete t.settings?._ok;
    TLS.ensure(t); timelines.push(t); current = t; localStorage.setItem('ol.tl', t.id);
    return [`timeline “${t.name}”`];
  }
  if (d.format === 'openlazor-step' && d.step) {
    const st = { ...d.step, channels: d.step.channels || d.device?.channels };
    current.items.push(freshItem(st));
    return [`step “${st.name}”`];
  }
  if (d.format === 'openlazor-bank' && d.bank) { ctx.importBank(d.bank); return [`bank “${d.bank.name}”`]; }
  throw new Error('not an OpenLazor file');
}

function selectedItem() { return current.items.find((i) => i.id === selectedId) || null; }
function markSelected() {
  document.querySelectorAll('#tlGrid .preset').forEach((el) => el.classList.toggle('selected', el.dataset.id === selectedId));
}

function playFrom(it) {
  const idx = current.items.filter((i) => !i.skip).indexOf(it);
  if (idx < 0) return;
  if (ctx.player.timeline !== current || !ctx.player.active) ctx.player.play(current, idx); else ctx.player.jump(it);
}

function stepMenu(anchor, it) {
  const i = current.items.indexOf(it);
  const move = (to) => { current.items.splice(i, 1); current.items.splice(to, 0, it); save(); render(); };
  showMenu(anchor, [
    { label: '▶ Play from here', disabled: it.skip, action: () => playFrom(it) },
    { label: 'Preview now', action: () => ctx.playNow(it, true) },
    { label: 'Edit…', action: () => ctx.openEditor(it, 'timeline') },
    '-',
    { label: 'Revert edits', disabled: !isEdited(it), action: () => revert(it) },
    { label: it.skip ? 'Include in playback' : 'Skip in playback', action: () => { it.skip = !it.skip; save(); render(); } },
    { label: 'Duplicate', action: () => { const c = JSON.parse(JSON.stringify(it)); c.id = crypto.randomUUID(); current.items.splice(i + 1, 0, c); save(); render(); } },
    { label: 'Move to start', disabled: i === 0, action: () => move(0) },
    { label: 'Move to end', disabled: i === current.items.length - 1, action: () => move(current.items.length - 1) },
    { label: 'Set length factor…', action: () => { const v = parseFloat(prompt(`Length factor (× ${TLS.ensure(current).stepLength}s step length)`, it.factor ?? 1)); if (v > 0) { it.factor = v; save(); render(); } } },
    '-',
    ...timelines.filter((t) => t !== current).map((t) => ({ label: `Copy to “${t.name}”`, action: () => addItems([{ ...JSON.parse(JSON.stringify(it)), id: crypto.randomUUID() }], t.id) })),
    { label: 'Save to a bank…', action: () => ctx.saveToBank(it) },
    { label: 'Download step file', action: () => ctx.downloadStep(it) },
    '-',
    { label: 'Remove', danger: true, action: () => { current.items.splice(i, 1); if (selectedId === it.id) selectedId = null; save(); render(); } },
  ]);
}

function fieldMenu(anchor) {
  const items = current.items;
  const shuffle = () => { for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; } };
  showMenu(anchor, [
    { label: 'All steps the same length (×1)', action: () => { items.forEach((i) => { i.factor = 1; }); save(); render(); } },
    { label: 'Scale all length factors…', action: () => { const v = parseFloat(prompt('Multiply every length factor by', '1.5')); if (v > 0) { items.forEach((i) => { i.factor = Math.max(0.1, Math.round((i.factor ?? 1) * v * 10) / 10); }); save(); render(); } } },
    { label: 'Reset timeline settings', action: () => { current.settings = TLS.defaults(); TLS.ensure(current); panelFor = null; save(); render(); ctx.resendLook(); } },
    { label: 'Shuffle order', action: () => { shuffle(); save(); render(); } },
    { label: 'Reverse order', action: () => { items.reverse(); save(); render(); } },
    { label: 'Include all skipped steps', action: () => { items.forEach((i) => { i.skip = false; }); save(); render(); } },
    { label: 'Remove skipped steps', action: () => { current.items = items.filter((i) => !i.skip); save(); render(); } },
    { label: 'Clear all edits (use master)', action: () => { items.forEach((i) => { i.look = {}; delete i.channels; }); save(); render(); } },
    '-', { header: 'Tile size' },
    ...[['Small', 88], ['Medium', 120], ['Large', 170]].map(([n, px]) => ({ label: n, action: () => ctx.setTileSize(px) })),
    '-',
    { label: 'Duplicate timeline', action: () => { const t = JSON.parse(JSON.stringify(current)); t.id = crypto.randomUUID(); t.name += ' copy'; t.items.forEach((i) => { i.id = crypto.randomUUID(); }); timelines.push(t); current = t; save(); render(); } },
    { label: 'Empty this timeline', danger: true, action: () => { if (confirm('Remove all steps?')) { current.items = []; save(); render(); } } },
  ]);
}

/** Update the now-playing line, the progress on the playing tile and the tab icon. */
export function tick() {
  const p = ctx.player;
  const mine = p.timeline === current;
  const btn = $('#tlPlay');
  btn.textContent = p.state === 'playing' ? '⏸ Pause' : p.state === 'paused' ? '▶ Resume' : '▶ Play';
  const icon = $('#tabTlIcon');
  icon.textContent = p.state === 'playing' ? '⏸' : '▶';
  icon.classList.toggle('on', p.active);
  icon.title = p.state === 'playing' ? 'Pause timeline' : 'Play timeline';
  document.querySelectorAll('#tlGrid .preset').forEach((el) => {
    const isPlaying = mine && p.item && el.dataset.id === p.item.id;
    el.classList.toggle('playing', !!isPlaying);
    const bar = el.querySelector('.prog');
    if (!isPlaying) { bar.style.display = 'none'; return; }
    const left = p.timeLeft();
    bar.style.display = 'block';
    bar.querySelector('i').style.width = `${100 * (1 - left / p.duration)}%`;
    bar.querySelector('b').textContent = `${(left / 1000).toFixed(1)}s left`;
  });
  if (!p.active) { $('#tlNow').textContent = 'Stopped'; $('#tlNowBar').style.width = '0'; return; }
  const items = p._items();
  const left = p.timeLeft();
  $('#tlNow').textContent = `${p.state === 'paused' ? 'Paused' : 'Playing'} · ${p.timeline.name} · step ${p.index + 1}/${items.length}: ${p.item.name} · ${(left / 1000).toFixed(1)}s left`;
  $('#tlNowBar').style.width = `${100 * (1 - left / p.duration)}%`;
}

export function init(c) {
  ctx = c;
  load();
  $('#tlSelect').addEventListener('change', (e) => { current = timelines.find((t) => t.id === e.target.value); localStorage.setItem('ol.tl', current.id); selectedId = null; render(); ctx.onTimelineChanged(); });
  $('#tlNew').addEventListener('click', () => { const n = prompt('Name', 'New timeline'); if (!n) return; current = newTimeline(n); timelines.push(current); save(); render(); ctx.onTimelineChanged(); });
  $('#tlRename').addEventListener('click', () => { const n = prompt('Name', current.name); if (!n) return; current.name = n; save(); render(); ctx.onTimelineChanged(); });
  $('#tlDelete').addEventListener('click', () => {
    if (!confirm(`Delete “${current.name}”?`)) return;
    if (ctx.player.timeline === current) ctx.player.stop();
    timelines = timelines.filter((t) => t !== current);
    if (!timelines.length) timelines.push(newTimeline());
    current = timelines[0]; save(); render(); ctx.onTimelineChanged();
  });
  $('#tlLoop').addEventListener('change', (e) => { current.loop = e.target.checked; save(); });
  $('#tlPlay').addEventListener('click', () => {
    if (ctx.player.active && ctx.player.timeline !== current) ctx.player.play(current);
    else ctx.player.toggle(current);
  });
  $('#tlMore').addEventListener('click', (e) => { e.stopPropagation(); fieldMenu(e.currentTarget); });
  $('#tlStop').addEventListener('click', () => ctx.player.stop());
  // export / import: timelines, single steps, banks
  $('#tlExport').addEventListener('click', () => ctx.download(`${current.name.replace(/\W+/g, '_')}.timeline.openlazor.json`, { format: 'openlazor-timeline', version: 1, timeline: current }));
  $('#tlImport').addEventListener('click', () => $('#tlFile').click());
  $('#tlFile').addEventListener('change', async (e) => {
    const added = [];
    for (const f of e.target.files) {
      try { added.push(...importData(JSON.parse(await f.text()))); }
      catch (err) { ctx.setStatus(`Could not import ${f.name}: ${err.message}`, 'busy'); }
    }
    e.target.value = '';
    save(); panelFor = null; render(); ctx.onTimelineChanged();
    if (added.length) ctx.setStatus(`Imported ${added.join(', ')}`, 'on');
  });
  $('#tlNext').addEventListener('click', () => ctx.player.next());
  $('#tlPrev').addEventListener('click', () => ctx.player.prev());
  ctx.player.addEventListener('change', () => { render(); });
  ctx.player.addEventListener('tick', tick);
  render();
}
