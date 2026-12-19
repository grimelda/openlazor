// Timelines: a list of chapters, each a preset plus look settings and a duration.
// Saved in localStorage; import/export as JSON ("openlazor-timeline" format).

const KEY = 'ol.timelines';
const $ = (s) => document.querySelector(s);
let ctx, timelines, current, playing = null;

const newChapter = (n = 1) => ({ name: `Chapter ${n}`, page: 7, file: 1, seconds: 20, pause: 0, bright: 255, color: '#ffffff', speed: 50, size: 100, rotate: 0 });
const newTimeline = (name = 'My timeline') => ({ id: crypto.randomUUID(), name, loop: true, chapters: [newChapter()] });

function save() { localStorage.setItem(KEY, JSON.stringify(timelines)); }
function load() {
  try { timelines = JSON.parse(localStorage.getItem(KEY)) || []; } catch { timelines = []; }
  if (!timelines.length) timelines = [newTimeline()];
  current = timelines[0];
}

const COLS = [
  ['name', 'text'], ['page', 'lib'], ['file', 'number', 1, 255], ['seconds', 'number', 1, 3600],
  ['pause', 'number', 0, 600], ['bright', 'number', 0, 255], ['color', 'color'], ['speed', 'number', 0, 100],
  ['size', 'number', 10, 100], ['rotate', 'number', 0, 360],
];

export function render() {
  const sel = $('#tlSelect');
  sel.innerHTML = '';
  timelines.forEach((t) => sel.add(new Option(t.name, t.id)));
  sel.value = current.id;
  $('#tlLoop').checked = current.loop !== false;
  const body = $('#tlBody');
  body.innerHTML = '';
  current.chapters.forEach((ch, i) => {
    const tr = document.createElement('tr');
    if (playing?.index === i) tr.className = 'playing';
    const move = document.createElement('td');
    const up = Object.assign(document.createElement('button'), { textContent: '↑', title: 'Move up' });
    up.addEventListener('click', () => { if (i > 0) { current.chapters.splice(i - 1, 0, current.chapters.splice(i, 1)[0]); save(); render(); } });
    move.appendChild(up); tr.appendChild(move);
    for (const [key, type, min, max] of COLS) {
      const td = document.createElement('td');
      let el;
      if (type === 'lib') {
        el = document.createElement('select');
        for (const o of ctx.libraryOptions()) el.add(new Option(o.name, o.page));
        el.value = ch.page;
      } else {
        el = document.createElement('input');
        el.type = type; el.value = ch[key];
        if (min != null) { el.min = min; el.max = max; }
      }
      el.addEventListener('change', () => { ch[key] = type === 'text' || type === 'color' ? el.value : +el.value; save(); });
      td.appendChild(el); tr.appendChild(td);
    }
    const act = document.createElement('td');
    const play = Object.assign(document.createElement('button'), { textContent: '▶', title: 'Play this chapter now' });
    play.addEventListener('click', () => ctx.guard(() => applyChapter(ch)));
    const del = Object.assign(document.createElement('button'), { textContent: '✕', title: 'Remove', className: 'danger' });
    del.addEventListener('click', () => { current.chapters.splice(i, 1); save(); render(); });
    act.append(play, del); tr.appendChild(act);
    body.appendChild(tr);
  });
}

function chapterParams(ch) {
  const p = { ...ctx.getRunParams() };
  const hex = ch.color.replace('#', '');
  const k = ch.bright / 255;
  p.redMax = Math.round(parseInt(hex.slice(0, 2), 16) * k);
  p.greenMax = Math.round(parseInt(hex.slice(2, 4), 16) * k);
  p.blueMax = Math.round(parseInt(hex.slice(4, 6), 16) * k);
  p.whiteMax = ch.bright;
  p.autoSpeed = ch.speed;
  p.sizeX = p.sizeY = ch.size;
  p.rotateZ = ch.rotate;
  p.playMode = 3; // single: we do the sequencing ourselves
  return p;
}

async function applyChapter(ch) {
  await ctx.laser.setRunParams(chapterParams(ch));
  await ctx.laser.playPreset(ch.page, ch.file);
  ctx.onPlayState(true);
}

function wait(ms, token) {
  return new Promise((res) => {
    const t = setTimeout(res, ms);
    token.cancel = () => { clearTimeout(t); res(); };
  });
}

export function stop() {
  if (playing) { playing.stopped = true; playing.token.cancel?.(); }
  playing = null;
  $('#tlNow').textContent = '';
  if (current) render();
}

async function play() {
  stop();
  const run = { stopped: false, token: {}, index: 0 };
  playing = run;
  const tl = current;
  do {
    for (let i = 0; i < tl.chapters.length && !run.stopped; i++) {
      const ch = tl.chapters[i];
      run.index = i; render();
      $('#tlNow').textContent = `Playing “${ch.name}” for ${ch.seconds}s`;
      await applyChapter(ch);
      await wait(ch.seconds * 1000, run.token);
      if (ch.pause > 0 && !run.stopped) {
        $('#tlNow').textContent = `Pause ${ch.pause}s`;
        await ctx.laser.laser(false);
        await wait(ch.pause * 1000, run.token);
        if (!run.stopped) await ctx.laser.laser(true);
      }
    }
  } while (!run.stopped && tl.loop !== false);
  if (playing === run) stop();
}

export function init(c) {
  ctx = c;
  load();
  $('#tlSelect').addEventListener('change', (e) => { current = timelines.find((t) => t.id === e.target.value); render(); });
  $('#tlNew').addEventListener('click', () => { const n = prompt('Name', 'New timeline'); if (!n) return; current = newTimeline(n); timelines.push(current); save(); render(); });
  $('#tlRename').addEventListener('click', () => { const n = prompt('Name', current.name); if (!n) return; current.name = n; save(); render(); });
  $('#tlDelete').addEventListener('click', () => {
    if (!confirm(`Delete “${current.name}”?`)) return;
    timelines = timelines.filter((t) => t !== current);
    if (!timelines.length) timelines.push(newTimeline());
    current = timelines[0]; save(); render();
  });
  $('#tlAdd').addEventListener('click', () => {
    const last = current.chapters[current.chapters.length - 1];
    current.chapters.push(last ? { ...last, name: `Chapter ${current.chapters.length + 1}`, file: last.file + 1 } : newChapter());
    save(); render();
  });
  $('#tlLoop').addEventListener('change', (e) => { current.loop = e.target.checked; save(); });
  $('#tlPlay').addEventListener('click', () => ctx.guard(play));
  $('#tlStop').addEventListener('click', stop);
  $('#tlExport').addEventListener('click', () => ctx.download(`${current.name.replace(/\W+/g, '_')}.openlazor.json`, { format: 'openlazor-timeline', version: 1, timeline: current }));
  $('#tlImport').addEventListener('click', () => $('#tlFile').click());
  $('#tlFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const t = j.timeline || j;
      if (!Array.isArray(t.chapters)) throw new Error('no chapters in file');
      t.id = crypto.randomUUID();
      t.chapters = t.chapters.map((c, i) => ({ ...newChapter(i + 1), ...c }));
      timelines.push(t); current = t; save(); render();
    } catch (err) { alert('Could not import: ' + err.message); }
    e.target.value = '';
  });
  render();
}
