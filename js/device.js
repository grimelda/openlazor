// Web Bluetooth device wrapper: connect, handshake, encrypted request/response.
import * as P from './protocol.js';

/** Master: brightness scales all color maxima, speed (%) scales autoSpeed, color speed, fps and scan rate override. */
export function applyMaster(p, m) {
  if (!m) return p;
  const k = (m.brightness ?? 255) / 255;
  return {
    ...p,
    whiteMax: Math.round((p.whiteMax ?? 255) * k), redMax: Math.round((p.redMax ?? 255) * k),
    greenMax: Math.round((p.greenMax ?? 255) * k), blueMax: Math.round((p.blueMax ?? 255) * k),
    autoSpeed: Math.max(0, Math.min(100, Math.round((p.autoSpeed ?? 50) * (m.speed ?? 100) / 100))), colorSpeed: m.colorSpeed ?? p.colorSpeed, frameRate: m.fps ?? p.frameRate, scannerRate: m.scan ?? p.scannerRate,
  };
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
    this._buf = [];
    this._timer = null;
    this._hi = []; this._lo = []; this._busy = false;
  }

  log(dir, msg, bytes) {
    this.dispatchEvent(new CustomEvent('log', { detail: { dir, msg, bytes, t: Date.now() } }));
  }

  get connected() { return !!this.device?.gatt?.connected && !!this.info; }

  static supported() { return !!navigator.bluetooth; }

  /** Opens the browser chooser (first time) or reuses a remembered device. */
  async connect({ remembered = false } = {}) {
    let dev = null;
    if (remembered && navigator.bluetooth.getDevices) {
      const devs = await navigator.bluetooth.getDevices();
      dev = devs.find((d) => d.name?.startsWith(P.NAME_PREFIX)) || null;
    }
    if (!dev) {
      dev = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: P.NAME_PREFIX }],
        optionalServices: [P.SERVICE_UUID],
      });
    }
    this.device = dev;
    dev.addEventListener('gattserverdisconnected', () => {
      this.info = null;
      this.log('sys', 'disconnected');
      this.dispatchEvent(new Event('disconnected'));
    });
    this.log('sys', `connecting to ${dev.name}`);
    const server = await dev.gatt.connect();
    const svc = await server.getPrimaryService(P.SERVICE_UUID);
    this.char = await svc.getCharacteristic(P.CHAR_UUID);
    this.char.addEventListener('characteristicvaluechanged', (e) => this._onNotify(e));
    await this.char.startNotifications();
    await this.handshake();
    this.dispatchEvent(new Event('connected'));
    return this.info;
  }

  async disconnect() {
    try { this.device?.gatt?.disconnect(); } catch {}
  }

  _onNotify(e) {
    const v = new Uint8Array(e.target.value.buffer.slice(0));
    // A reply can arrive split over several notifications: gather for a short window.
    this._buf.push(v);
    clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      const all = P.concat(this._buf);
      this._buf = [];
      const w = this._waiter; this._waiter = null;
      if (w) w(all); else this.log('rx', 'unsolicited (encrypted)', all);
    }, 40);
  }

  async _rawExchange(pkt, keys, timeout = 5000) {
    this.log('tx', 'plain', pkt);
    const encd = await P.encryptPacket(pkt, keys);
    const reply = new Promise((res, rej) => {
      this._waiter = res;
      setTimeout(() => { if (this._waiter === res) { this._waiter = null; rej(new Error('timeout waiting for reply')); } }, timeout);
    });
    await sleep(30);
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
      const t = (this._hi.length ? this._hi : this._lo).shift();
      try { t.resolve(await t.fn()); } catch (e) { t.reject(e); }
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
  /** Run parameters with the master controls applied on top. */
  setRunParams(p) { return this.command(P.FN.MY_DEVICE, P.ACT.SET_RUN_PARAMETERS, P.encodeRunParams(applyMaster(p, this.master))); }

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

  async readPattern(lib, idx, palette, maxChunks = 200) {
    let acc = null;
    for (let guard = 0; guard < maxChunks; guard++) {
      const r = P.parsePattern(await this.command(P.FN.MY_DEVICE, P.ACT.SEARCH_PATTERN_LIB_DATA,
        P.payload.pattern(lib, idx, acc ? acc.points.length : 1), LO), palette);
      if (!r) break;
      if (acc) acc.points.push(...r.points); else acc = r;
      if (r.points.length === 0 || acc.points.length >= acc.pointTotal) break;
    }
    return acc;
  }
}
