// Web Bluetooth device wrapper: connect, handshake, encrypted request/response.
import * as P from './protocol.js';
import { colorSpec } from './colors.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

/** Color speed byte (8-63) holds two kinds of color change (found by testing on the laser):
 *    8-31  'run'  : one color with the next color running through it; higher = faster
 *    32-63 'fade' : each drawn item fades slowly from color to color; higher = faster
 *  pct 0-100 (0 = slowest) is spread over the chosen range. */
export const COLOR_TRANSITIONS = { fade: 'Fade per item', run: 'Color running through' };
export function colorSpeedToDevice(pct, type = 'fade') {
  const t = Math.max(0, Math.min(100, pct)) / 100;
  return type === 'run' ? 8 + Math.round(23 * t) : 32 + Math.round(31 * t);
}

/**
 * Final run parameters = base look, then step overrides, then master.
 * Brightness and size are percentages; speed is a percentage of autoSpeed.
 * look.color / master.color: 0 original, 1-7 fixed, 'flow'.
 */
export function finalParams(base, look = {}, m = {}) {
  const p = { ...base };
  const bright = (look.bright ?? 100) * (m.brightness ?? 100) / 100;
  for (const k of ['whiteMax', 'redMax', 'greenMax', 'blueMax']) p[k] = clamp((p[k] ?? 100) * bright / 100, 0, 100);
  const size = (look.size ?? 100) * (m.size ?? 100) / 100;
  p.sizeX = clamp((p.sizeX ?? 100) * size / 100, 10, 100);
  p.sizeY = clamp((p.sizeY ?? 100) * size / 100, 10, 100);
  p.autoSpeed = clamp((p.autoSpeed ?? 50) * (look.speed ?? 100) / 100 * (m.speed ?? 100) / 100, 0, 100);
  if (look.rotateZ != null) p.rotateZ = look.rotateZ;
  const color = look.color ?? m.color ?? 0;
  const spec = colorSpec(color);
  const cs = colorSpeedToDevice(look.cspeed ?? m.cspeed ?? 30, look.ctype ?? m.ctype ?? 'fade');
  if (spec.mode === 'flow') {
    p.colorMode = clamp(look.flow ?? m.flow ?? 8, 8, 63);
    p.colorSpeed = cs;
  } else {
    p.colorMode = spec.mode;
    p.colorSpeed = cs;
  }
  p._colorFunc = spec.func; // device setting: 11 = original colors, 8-12 = color mixes
  if (spec.func != null) p.runColorMode = spec.func;
  p.frameRate = clamp(p.frameRate ?? 60, 30, 120);
  p.scannerRate = clamp(p.scannerRate ?? 30, 10, 40);
  return p;
}

const LO = { priority: 'lo' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Laser extends EventTarget {
  constructor() {
    super();
    this.device = null;
    this.char = null;
    this.info = null;
    this.keys = null;         // keys used for normal commands
    this.handshakeKeys = null;
    this.keyMode = localStorage.getItem('ol.keyMode') || 'auto'; // auto | session | default
    this._waiter = null;
    this._buf = []; this._rxSeq = 0;
    this._timer = null;
    this._hi = []; this._lo = []; this._busy = false;
  }

  log(dir, msg, bytes) {
    this.dispatchEvent(new CustomEvent('log', { detail: { dir, msg, bytes, t: Date.now() } }));
  }

  get connected() { return !!this.device?.gatt?.connected && !!this.info; }

  static supported() { return !!navigator.bluetooth; }

  /** Opens the browser chooser. */
  async connect() {
    const dev = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: P.NAME_PREFIX }],
      optionalServices: [P.SERVICE_UUID],
    });
    return this._open(dev);
  }

  /** Previously allowed laser, without the chooser (needs Chrome's persistent Bluetooth permissions). */
  static async rememberedDevice() {
    if (!navigator.bluetooth?.getDevices) return null;
    const devs = await navigator.bluetooth.getDevices();
    const last = localStorage.getItem('ol.lastDevice');
    return devs.find((d) => d.id === last) || devs.find((d) => d.name?.startsWith(P.NAME_PREFIX)) || null;
  }

  /** Try to reconnect to the remembered laser; waits for its advertisement if it is not in range yet. */
  async reconnect({ tries = 3 } = {}) {
    const dev = await Laser.rememberedDevice();
    if (!dev) return null;
    for (let i = 0; i < tries; i++) {
      try { return await this._open(dev); }
      catch (e) {
        this.log('sys', `reconnect attempt ${i + 1} failed: ${e.message}`);
        if (dev.watchAdvertisements) {
          // wait (max 8 s) until the laser is seen, then try again
          await new Promise((res) => {
            const ac = new AbortController();
            const done = () => { ac.abort(); res(); };
            dev.addEventListener('advertisementreceived', done, { once: true });
            dev.watchAdvertisements({ signal: ac.signal }).catch(done);
            setTimeout(done, 8000);
          });
        } else await sleep(1500);
      }
    }
    throw new Error('laser not reachable');
  }

  async _open(dev) {
    this.device = dev;
    this.userDisconnect = false;
    if (!dev._olListener) {
      dev._olListener = true;
      dev.addEventListener('gattserverdisconnected', () => {
        this.info = null;
        this.log('sys', 'disconnected');
        this.dispatchEvent(new Event('disconnected'));
      });
    }
    this.log('sys', `connecting to ${dev.name}`);
    const server = await Promise.race([dev.gatt.connect(), sleep(10000).then(() => { throw new Error('connect timeout'); })]);
    const svc = await server.getPrimaryService(P.SERVICE_UUID);
    this.char = await svc.getCharacteristic(P.CHAR_UUID);
    if (!this.char._olListener) {
      this.char._olListener = true;
      this.char.addEventListener('characteristicvaluechanged', (e) => this._onNotify(e));
    }
    await this.char.startNotifications();
    this._lastRun = null;
    await this.handshake();
    localStorage.setItem('ol.lastDevice', dev.id);
    this.dispatchEvent(new Event('connected'));
    return this.info;
  }

  async disconnect() {
    this.userDisconnect = true;
    try { this.device?.gatt?.disconnect(); } catch {}
  }

  _onNotify(e) {
    const v = new Uint8Array(e.target.value.buffer.slice(0));
    // A reply can arrive split over several notifications. Finish as soon as it is complete
    // (acks are 4 bytes, data replies say their length); otherwise after a short quiet window.
    this._buf.push(v);
    clearTimeout(this._timer);
    const finish = () => {
      clearTimeout(this._timer);
      if (!this._buf.length) return;
      const all = P.concat(this._buf);
      this._buf = []; this._rxSeq = 0;
      const w = this._waiter; this._waiter = null;
      if (w) w(all); else this.log('rx', 'unsolicited (encrypted)', all);
    };
    this._timer = setTimeout(finish, 40);
    const keys = this._rxKeys, seq = ++this._rxSeq;
    if (!keys) return;
    const all = P.concat(this._buf);
    P.decryptPacket(all, keys).then((plain) => {
      if (seq !== this._rxSeq) return;   // more data arrived meanwhile
      const isAck = plain[0] === 0x85 && plain.length >= 4;
      const isData = plain[4] === 0xaa && plain[5] === 0x55 && plain[6] > 0 && plain.length >= plain[6];
      if (isAck || isData) finish();
    }).catch(() => {});
  }

  async _rawExchange(pkt, keys, timeout = 5000) {
    this.log('tx', 'plain', pkt);
    const encd = await P.encryptPacket(pkt, keys);
    this._rxKeys = keys; this._rxSeq = (this._rxSeq || 0) + 1;
    const reply = new Promise((res, rej) => {
      this._waiter = res;
      setTimeout(() => { if (this._waiter === res) { this._waiter = null; rej(new Error('timeout waiting for reply')); } }, timeout);
    });
    await this.char.writeValueWithResponse(encd);
    const raw = await reply;
    const plain = await P.decryptPacket(raw, keys);
    this.log('rx', 'plain', plain);
    return plain;
  }

  /**
   * Serialise all exchanges: the device handles one request at a time.
   * 'hi' tasks (user actions) always run before queued 'lo' tasks (background reads).
   */
  _exclusive(fn, priority = 'hi') {
    return new Promise((resolve, reject) => {
      (priority === 'lo' ? this._lo : this._hi).push({ fn, resolve, reject });
      this._pump();
    });
  }

  async _pump() {
    if (this._busy) return;
    this._busy = true;
    while (this._hi.length || this._lo.length) {
      if (!this._hi.length) {
        // background reads keep out of the way for a moment after anything you do
        const wait = (this._lastHi || 0) + 1200 - Date.now();
        if (wait > 0) { await sleep(Math.min(wait, 200)); continue; }
      }
      const hi = this._hi.length > 0;
      const t = (hi ? this._hi : this._lo).shift();
      try { t.resolve(await t.fn()); } catch (e) { t.reject(e); }
      if (hi) this._lastHi = Date.now();
    }
    this._busy = false;
  }

  /** Drop queued background reads (e.g. when switching library). */
  cancelBackground() {
    const dropped = this._lo.splice(0);
    dropped.forEach((t) => t.reject(new Error('cancelled')));
  }

  async handshake() {
    this.handshakeKeys = P.defaultKeys(this.device.name);
    const reply = await this._exclusive(() => this._rawExchange(P.buildHandshake(), this.handshakeKeys));
    const info = P.parseHandshake(reply);
    if (info.status !== 0 && info.status !== 138) throw new Error('handshake refused, status ' + info.status);
    info.name = this.device.name;
    this.info = info;
    this.log('sys', `handshake ok: fw ${info.cpuFirmware}, ble ${info.bleFirmware}, buffer ${info.bufferMax}, format ${info.dataFormatType}, activated ${info.activateType}`);
    await this._pickKeys();
    return info;
  }

  /** Decide which key works for normal commands by trying a harmless read. */
  async _pickKeys() {
    const session = P.sessionKeys(this.info);
    const candidates = this.keyMode === 'default' ? [this.handshakeKeys]
      : this.keyMode === 'session' ? [session]
      : [session, this.handshakeKeys];
    for (const k of candidates) {
      this.keys = k;
      try {
        const r = await this.command(P.FN.MY_DEVICE, P.ACT.SEARCH_DEVICE_SET_MODEL, null, { timeout: 2500 });
        if (P.dataPayload(r)) {
          this.setModel = P.parseSetModel(r);
          this.log('sys', `using ${k === session ? 'session' : 'default'} key`);
          return;
        }
      } catch (e) { this.log('sys', 'key probe failed: ' + e.message); }
    }
    this.keys = this.keyMode === 'default' ? this.handshakeKeys : session;
    this.log('sys', 'could not confirm key; set key mode in the console if commands fail');
  }

  /** Send a framed command (split into chunks), return the final reply (decrypted). */
  command(fn, action, data = null, opts = {}) {
    return this._exclusive(async () => {
      if (!this.char) throw new Error('not connected');
      const packets = P.buildCommand(fn, action, data, {
        formatType: this.info?.dataFormatType ?? 0,
        bufferMax: this.info?.bufferMax || 256,
        ...opts,
      });
      let reply = null;
      for (let k = 0; k < packets.length; k++) {
        let tries = 0;
        for (;;) {
          reply = await this._rawExchange(packets[k], this.keys, opts.timeout ?? 5000);
          const ack = P.parseAck(reply);
          if (ack.status === 1 && tries++ < 3) continue; // device asks to resend
          if (ack.status === 128) return reply;           // device aborted the frame
          break;
        }
        opts.onProgress?.((k + 1) / packets.length);
      }
      return reply;
    }, opts.priority);
  }

  // ---------- high level ----------
  laser(on) { return this.command(P.FN.MY_DEVICE, P.ACT.ENABLE_LASER_OUTPUT, P.payload.laser(on)); }
  playPreset(page, file) { return this.command(P.FN.PATTERN_LIBRARY, P.LIB_ACT.FRAME_PLAYING, P.payload.playPreset(page, file)); }
  /** Send run parameters (already final). Also updates the device color function when it changes. */
  async setRunParams(p) {
    // the laser blanks briefly on every run-parameter write, so never send the same values twice
    const bytes = P.encodeRunParams(p), key = bytes.join(',');
    if (key !== this._lastRun) {
      await this.command(P.FN.MY_DEVICE, P.ACT.SET_RUN_PARAMETERS, bytes);
      this._lastRun = key;
    }
    if (p._colorFunc != null && this.setModel && this.setModel.colorFunc !== p._colorFunc) {
      await this.writeSetModel({ colorFunc: p._colorFunc });
    }
  }

  /** Change device settings (DEVICE_SET_MODEL); needs the settings read at connect. */
  async writeSetModel(changes) {
    if (!this.setModel) throw new Error('device settings not read yet');
    const m = { ...this.setModel, ...changes };
    await this.command(P.FN.MY_DEVICE, P.ACT.DEVICE_SET_MODEL, P.encodeSetModel(m));
    this.setModel = m;
  }

  /** Experimental: show one effect step from raw channel values. */
  playChannels(channels, durationMs = 5000) {
    return this.command(P.FN.PATTERN_LIBRARY, P.LIB_ACT.PLAYING_EFFECT, P.payload.playEffectStep(0, durationMs, channels), { r: 1, l: 1 });
  }

  async readLibraries() {
    const libs = [];
    for (let n = 1; n <= 64; n++) {
      const lib = P.parseLibFile(await this.command(P.FN.MY_DEVICE, P.ACT.SEARCH_LIB_FILE, P.payload.libFile(n), LO));
      if (!lib) break;
      libs.push(lib);
      if (lib.libTotal < n + 1) break;
    }
    return libs;
  }

  async readPlayLists() {
    const lists = [];
    for (let idx = 1; idx <= 8; idx++) {
      let acc = null;
      for (let guard = 0; guard < 50; guard++) {
        const part = P.parsePlayList(await this.command(P.FN.MY_DEVICE, P.ACT.SEARCH_PLAY_LIST, P.payload.playList(idx, acc ? acc.items.length : 0), LO));
        if (!part) break;
        if (acc) acc.items.push(...part.items); else acc = part;
        if (acc.items.length >= acc.total || part.items.length === 0) break;
      }
      lists.push(acc);
    }
    return lists;
  }

  async readEffect(page) {
    const all = { page, steps: [] };
    let step = 1;
    for (let guard = 0; guard < 300; guard++) {
      const r = P.parseEffectSteps(await this.command(P.FN.MY_DEVICE, P.ACT.SEARCH_EFFECT_LIB_DATA, P.payload.effectSteps(page, step), LO));
      if (!r || r.steps.length === 0) break;
      all.stepTotal = r.stepTotal; all.recLen = r.recLen;
      all.steps.push(...r.steps);
      step = r.steps[r.steps.length - 1].step + 1;
      if (step > r.stepTotal) break;
    }
    return all;
  }

  /**
   * Read a pattern's first frame for a preview. Small patterns are read whole; big ones are sampled:
   * a few chunks spread over the path (each chunk is ~45 points), so a preview costs at most ~8 round trips.
   */
  async readPattern(lib, idx, palette, maxChunks = 6) {
    const read = (offset) => this.command(P.FN.MY_DEVICE, P.ACT.SEARCH_PATTERN_LIB_DATA, P.payload.pattern(lib, idx, offset), LO)
      .then((r) => P.parsePattern(r, palette));
    const acc = await read(1);
    if (!acc || !acc.points.length) return acc;
    const per = acc.points.length;
    if (acc.pointTotal <= per * maxChunks) {
      while (acc.points.length < acc.pointTotal) {
        const r = await read(acc.points.length);
        if (!r || !r.points.length) break;
        acc.points.push(...r.points);
      }
      return acc;
    }
    for (let j = 1; j < maxChunks; j++) {
      const r = await read(Math.round((j * acc.pointTotal) / maxChunks));
      if (!r || !r.points.length) break;
      r.points[0].start = true;            // don't join the samples with a line
      acc.points.push(...r.points);
    }
    acc.sampled = true;
    return acc;
  }
}
