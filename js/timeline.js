// Timeline dashboard: timelines are ordered steps (library items) with their own time and look.
// Saved in localStorage; import/export as JSON.

const $ = (s) => document.querySelector(s);
const KEY = 'ol.timelines2';
let ctx, timelines, current;
let selectedId = null;
let dragFrom = null;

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
  current = timelines.find((t) => t.id === localStorage.getItem('ol.tl')) || timelines[0];
}

export const list = () => timelines || [];
export const currentTimeline = () => current;
export const currentItems = () => current?.items || [];

export function addItems(items, tlId) {
  const tl = timelines.find((t) => t.id === tlId) || current;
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
    const c = document.createElement('canvas'); ctx.drawThumb(c, ctx.thumbFor(it.page, it.n)); d.appendChild(c);
    const num = document.createElement('span'); num.className = 'pos'; num.textContent = pos + 1; d.appendChild(num);
    if (Object.values(it.look || {}).some((v) => v != null)) {
      const b = document.createElement('span'); b.className = 'badge edit'; b.textContent = 'edited'; d.appendChild(b);
    }
    const l = document.createElement('div'); l.className = 'lbl'; l.textContent = it.name; d.appendChild(l);

    const row = document.createElement('div'); row.className = 'dur';
    const r = Object.assign(document.createElement('input'), { type: 'range', min: 0.5, max: 60, step: 0.5, value: it.seconds });
    const v = document.createElement('span'); v.textContent = fmt(it.seconds * lf);
    for (const ev of ['click', 'mousedown', 'pointerdown']) r.addEventListener(ev, (e) => e.stopPropagation());
    r.draggable = false;
    r.addEventListener('dragstart', (e) => { e.preventDefault(); e.stopPropagation(); });
    r.addEventListener('input', () => { it.seconds = +r.value; v.textContent = fmt(it.seconds * ctx.lengthFactor()); save(); renderTotals(); });
    row.append(r, v); d.appendChild(row);

    const prog = document.createElement('div'); prog.className = 'prog'; prog.innerHTML = '<i></i><b></b>'; d.appendChild(prog);

    d.draggable = true;
    d.addEventListener('dragstart', (e) => { dragFrom = pos; d.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.id); });
    d.addEventListener('dragend', () => d.classList.remove('dragging'));
    d.addEventListener('dragover', (e) => { e.preventDefault(); d.classList.add('dropover'); });
    d.addEventListener('dragleave', () => d.classList.remove('dropover'));
    d.addEventListener('drop', (e) => {
      e.preventDefault();
      if (dragFrom == null || dragFrom === pos) return;
      const [moved] = current.items.splice(dragFrom, 1);
      current.items.splice(pos, 0, moved);
      dragFrom = null; save(); render();
    });
    d.addEventListener('click', () => {
      selectedId = it.id; render();
      if (ctx.player.state !== 'playing') ctx.playNow(it);
    });
    d.addEventListener('dblclick', () => ctx.openEditor(it, 'timeline'));
    grid.appendChild(d);
  });
  renderSelection();
  renderTotals();
  tick();
}

function renderTotals() {
  const active = current.items.filter((i) => !i.skip);
  const total = active.reduce((a, i) => a + i.seconds, 0) * ctx.lengthFactor();
  $('#tlTotal').textContent = `${active.length} steps · ${fmt(total)} per loop`;
}

function selectedItem() { return current.items.find((i) => i.id === selectedId) || null; }

function renderSelection() {
  const it = selectedItem();
  $('#tlSelInfo').textContent = it ? `Selected: ${it.name}` : 'Click a step to select it, drag to reorder.';
  for (const id of ['#tlEdit', '#tlSkip', '#tlDup', '#tlRemove', '#tlDownload', '#tlFromHere']) $(id).disabled = !it;
  $('#tlSkip').textContent = it?.skip ? 'Include' : 'Skip';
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
  $('#tlStop').addEventListener('click', () => ctx.player.stop());
  $('#tlNext').addEventListener('click', () => ctx.player.next());
  $('#tlPrev').addEventListener('click', () => ctx.player.prev());
  $('#tlFromHere').addEventListener('click', () => { const it = selectedItem(); if (!it) return; if (ctx.player.timeline !== current) ctx.player.play(current, current.items.filter((i) => !i.skip).indexOf(it)); else ctx.player.jump(it); });
  $('#tlEdit').addEventListener('click', () => { const it = selectedItem(); if (it) ctx.openEditor(it, 'timeline'); });
  $('#tlSkip').addEventListener('click', () => { const it = selectedItem(); if (!it) return; it.skip = !it.skip; save(); render(); });
  $('#tlDup').addEventListener('click', () => {
    const it = selectedItem(); if (!it) return;
    const copy = JSON.parse(JSON.stringify(it)); copy.id = crypto.randomUUID();
    current.items.splice(current.items.indexOf(it) + 1, 0, copy); selectedId = copy.id; save(); render();
  });
  $('#tlRemove').addEventListener('click', () => {
    const it = selectedItem(); if (!it) return;
    current.items.splice(current.items.indexOf(it), 1); selectedId = null; save(); render();
  });
  $('#tlDownload').addEventListener('click', () => { const it = selectedItem(); if (it) ctx.downloadStep(it); });
  $('#tlExport').addEventListener('click', () => ctx.download(`${current.name.replace(/\W+/g, '_')}.openlazor.json`, { format: 'openlazor-timeline', version: 2, timeline: current }));
  $('#tlImport').addEventListener('click', () => $('#tlFile').click());
  $('#tlFile').addEventListener('change', async (e) => {
    for (const f of e.target.files) {
      try {
        const j = JSON.parse(await f.text());
        if (j.format === 'openlazor-step') {
          addItems([{ ...j.step, id: crypto.randomUUID() }]);
          continue;
        }
        const t = j.timeline || j;
        const items = t.items || (t.chapters || []).map((c) => ({ page: c.page, n: c.file, name: c.name, seconds: c.seconds, look: {} }));
        if (!Array.isArray(items)) throw new Error('no steps in file');
        const tl = { id: crypto.randomUUID(), name: t.name || f.name, loop: t.loop !== false, items: items.map((i) => ({ look: {}, ...i, id: crypto.randomUUID() })) };
        timelines.push(tl); current = tl;
      } catch (err) { alert(`Could not import ${f.name}: ${err.message}`); }
    }
    save(); render(); ctx.onTimelineChanged();
    e.target.value = '';
  });
  ctx.player.addEventListener('change', () => { render(); });
  ctx.player.addEventListener('tick', tick);
  render();
}
