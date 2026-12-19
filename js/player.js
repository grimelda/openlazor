// Timeline player: plays a list of steps with per-step times, from the browser.
// One player for the whole app; the UI listens to 'change' and 'tick' events.

export class Player extends EventTarget {
  constructor(playStep) {
    super();
    this.playStep = playStep;   // async (item) => void : sends the step to the laser
    this.state = 'stopped';     // stopped | playing | paused
    this.timeline = null;
    this.index = -1;
    this.item = null;
    this.duration = 0;          // ms of the current step
    this.remaining = 0;         // ms left (valid when paused)
    this.endsAt = 0;
    this._timer = null;
    this._ticker = null;
    this.lengthFactor = () => 1;
    this.secondsOf = (tl, item) => item.seconds || 5;   // hook: step length
    this.modFor = () => ({});                          // hook: per-step modulation (variance, flow cycling)
    this.count = 0;
    this.mod = {};
  }

  get active() { return this.state !== 'stopped'; }
  timeLeft() { return this.state === 'playing' ? Math.max(0, this.endsAt - Date.now()) : this.remaining; }

  _emit(type) { this.dispatchEvent(new Event(type)); }
  _items() { return (this.timeline?.items || []).filter((it) => !it.skip); }

  async play(timeline, startIndex = 0) {
    this.stop(true);
    this.timeline = timeline;
    this.count = 0;
    this.state = 'playing';
    this._ticker = setInterval(() => this._emit('tick'), 200);
    await this._go(startIndex);
  }

  async _go(i) {
    const items = this._items();
    if (!items.length) return this.stop();
    if (i >= items.length) {
      if (this.timeline.loop === false) return this.stop();
      i = 0;
    }
    if (i < 0) i = items.length - 1;
    this.index = i;
    this.item = items[i];
    this.mod = this.modFor(this.timeline, this.count++);
    this.duration = Math.max(200, this.secondsOf(this.timeline, this.item, this.mod) * 1000 * this.lengthFactor());
    this.endsAt = Date.now() + this.duration;
    this.remaining = this.duration;
    this._emit('change');
    try { await this.playStep(this.item); } catch (e) { console.warn('step failed', e); }
    if (this.state === 'playing') this._arm(this.endsAt - Date.now());
  }

  _arm(ms) {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._go(this.index + 1), Math.max(0, ms));
  }

  pause() {
    if (this.state !== 'playing') return;
    clearTimeout(this._timer);
    this.remaining = Math.max(0, this.endsAt - Date.now());
    this.state = 'paused';
    this._emit('change');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.endsAt = Date.now() + this.remaining;
    this._arm(this.remaining);
    this._emit('change');
  }

  toggle(timeline) {
    if (this.state === 'playing') this.pause();
    else if (this.state === 'paused') this.resume();
    else if (timeline) this.play(timeline);
  }

  next() { if (this.active) { clearTimeout(this._timer); this.state = 'playing'; this._go(this.index + 1); } }
  prev() { if (this.active) { clearTimeout(this._timer); this.state = 'playing'; this._go(this.index - 1); } }
  jump(item) {
    const i = this._items().indexOf(item);
    if (i < 0) return;
    if (!this.active) return this.play(this.timeline, i);
    clearTimeout(this._timer); this.state = 'playing'; this._go(i);
  }

  stop(silent = false) {
    clearTimeout(this._timer); clearInterval(this._ticker);
    this.state = 'stopped'; this.index = -1; this.item = null;
    if (!silent) this._emit('change');
  }
}
