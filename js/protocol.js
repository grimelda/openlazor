// OpenLazor protocol layer for BLEAPP_xxxx laser projectors.
// Pure functions: packet building, AES-CTR crypto, reply parsing. No Bluetooth here.
// See docs/PROTOCOL.md for the reverse-engineered description.

import { KEY_TABLE } from './keytable.js';

export const SERVICE_UUID = '0000ffe0-0000-1000-8000-00805f9b34fb';
export const CHAR_UUID = '0000ffe1-0000-1000-8000-00805f9b34fb';
export const NAME_PREFIX = 'BLEAPP';

export const HDR = {
  CMD: 0xad, CMD_ACK: 0x85,
  CONT: 0xa5,
  SHAKE: 0xab, SHAKE_ACK: 0x8b,
  ACTIVATE: 0xac, ACTIVATE_ACK: 0x8c,
  SHORT: 0xaa, SHORT_ACK: 0x8a,
};

// "function" byte
export const FN = {
  MY_DEVICE: 1, REAL_TIME_PLAY: 2, PATTERN_LIBRARY: 3, SCENE_EDIT: 4, SCENE_PLAY: 5,
  CONNECT_DEVICE: 6, DISCONNECT_DEVICE: 7,
};

// MY_DEVICE actions
export const ACT = {
  DEVICE_SET_MODEL: 1, ENABLE_LASER_OUTPUT: 5, TEST_PATTERN: 6,
  SEARCH_LIB_FILE: 10, SEARCH_DEVICE_SET_MODEL: 11, SET_RUN_PARAMETERS: 12,
  SAVE_PLAY_LIST: 13, CONTROLLER_FUNCTION: 14, SYNC_TO_PLAY_LIST: 15, SEARCH_PLAY_LIST: 16,
  SEARCH_PATTERN_LIB_DATA: 17, SEARCH_EFFECT_LIB_DATA: 18, SYNC_TO_TIME_PLAY_LIST: 19,
  SEARCH_TIME_PLAY_LIST: 20, ACTIVATE_TIME_PLAY: 21, SYNC_TIME: 22, GET_TIME: 23,
  DEVICE_BIND: 24, GET_DEVICE_BIND_INFO: 25, GET_DEVICE_PREVIOUS_VER: 26,
  SEARCH_EDIT_EFFECT: 27, SYNC_TO_EDIT_EFFECT: 28, REALTIME_EDIT_EFFECT: 29,
};

// PATTERN_LIBRARY actions
export const LIB_ACT = { PLAY_STOP: 1, LIB_PLAYING: 2, LIST_PLAYING: 3, PLAYING_EFFECT: 4, FRAME_PLAYING: 5 };
// REAL_TIME_PLAY actions
export const RT_ACT = { PLAY_STOP: 1, PLAY_START: 2, PLAY_EFFECT: 3, CLEAR_PLAY_DATA: 6, FRAME_PLAY: 12 };

export const PLAY_MODES = ['loop', 'random', 'sequence', 'single'];

// Names the vendor app gives to library "filesNumber" ids (same id can be a pattern or an effect library).
export const LIBRARY_NAMES = {
  1: 'Downloads', 2: 'Mixture', 3: 'Animation', 4: 'Northlight', 5: 'Time tunnel', 6: 'Outdoors', 7: 'Hotspot',
  8: 'Circles', 9: 'Lines', 10: 'Polygons', 11: 'Waves', 12: 'Geometry', 13: 'High beams', 14: 'Highlight',
  15: 'Point beams', 16: 'Dancers', 17: 'People', 18: 'Holidays', 19: 'Sports', 20: 'Christmas', 21: 'Chinese',
  22: 'Wedding', 23: 'Text & logo', 24: 'Numbers & clock', 25: 'KTV', 26: 'Club', 27: 'Party', 28: 'Live',
  29: 'Interaction', 30: 'Advertising',
};

// ---------- byte helpers ----------

/** Big-endian unsigned int of fixed width (vendor $i for numbers). */
export function u(n, width) {
  n = Math.max(0, Math.round(Number(n) || 0));
  if (width === undefined) {
    width = 1;
    for (let v = n >>> 8; v > 0; v >>>= 8) width++;
  }
  const out = new Uint8Array(width);
  for (let i = width - 1; i >= 0; i--) { out[i] = n & 0xff; n = Math.floor(n / 256); }
  return out;
}

/** ASCII string zero-padded/truncated to width (vendor $i for strings). */
export function ascii(s, width) {
  const out = new Uint8Array(width ?? s.length);
  for (let i = 0; i < out.length && i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function concat(parts) {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function readUint(bytes, off, width) {
  let v = 0;
  for (let i = 0; i < width; i++) v = v * 256 + (bytes[off + i] ?? 0);
  return v;
}

export function readAscii(bytes, off, width) {
  let s = '';
  for (let i = 0; i < width; i++) { const c = bytes[off + i]; if (!c) continue; s += String.fromCharCode(c); }
  return s;
}

export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');
export function parseHex(s) {
  const clean = s.replace(/0x/gi, '').replace(/[^0-9a-f]/gi, '');
  if (clean.length % 2) throw new Error('odd number of hex digits');
  return Uint8Array.from(clean.match(/../g) || [], (h) => parseInt(h, 16));
}

const MAGIC = u(0x1234, 2);
const frame = (hdr, body) => concat([u(hdr, 1), MAGIC, u(body.length, 2), body]);

// ---------- crypto ----------

const pad16 = (s) => String(s ?? '').padEnd(16, '0').slice(0, 16);

/** Default key/iv derived from the advertised name, e.g. BLEAPP_C98E -> chars '9','E' -> 0x9E. */
export function defaultKeys(deviceName) {
  let start = 0;
  const parts = String(deviceName || '').split('_');
  if (parts.length >= 2 && parts[1].length >= 4) start = parseInt(parts[1][1] + parts[1][3], 16) || 0;
  const take = (s) => Array.from({ length: 16 }, (_, n) => String.fromCharCode(KEY_TABLE[(s + n) % KEY_TABLE.length])).join('');
  return { key: take(start), iv: take(start + 16) };
}

/** Session keys once the handshake reply is known. */
export function sessionKeys(info) {
  if (!info) return null;
  if (info.activateType === 1) return { key: pad16(info.deviceSecret), iv: pad16(info.deviceKey) };
  return { key: pad16(info.productKey), iv: pad16(info.productKey) };
}

const enc = new TextEncoder();
const subtle = globalThis.crypto.subtle;

async function ctr(keys, data, encrypt) {
  const k = await subtle.importKey('raw', enc.encode(keys.key), 'AES-CTR', false, ['encrypt', 'decrypt']);
  const algo = { name: 'AES-CTR', counter: enc.encode(keys.iv), length: 32 };
  const out = encrypt ? await subtle.encrypt(algo, k, data) : await subtle.decrypt(algo, k, data);
  return new Uint8Array(out);
}

/** Byte 0 stays plain; next <=240 bytes are zero-padded to 16 and AES-CTR encrypted; the rest stays plain. */
export async function encryptPacket(pkt, keys) {
  const head = pkt.subarray(0, 1);
  let body = pkt.subarray(1);
  let tail = null;
  if (body.length > 240) { tail = body.subarray(240); body = body.subarray(0, 240); }
  const padded = new Uint8Array(Math.ceil(body.length / 16) * 16);
  padded.set(body);
  const c = await ctr(keys, padded, true);
  return concat(tail ? [head, c, tail] : [head, c]);
}

export async function decryptPacket(pkt, keys) {
  const head = pkt.subarray(0, 1);
  let body = pkt.subarray(1);
  let tail = null;
  if (body.length > 240) { tail = body.subarray(240); body = body.subarray(0, 240); }
  const p = await ctr(keys, body, false);
  return concat(tail ? [head, p, tail] : [head, p]);
}

// ---------- packet builders ----------

function timestamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * Split a command into 0xAD first packet + 0xA5 continuation packets.
 * opts: { formatType, a, r, l, i, bufferMax }
 */
export function buildCommand(fn, action, data = null, opts = {}) {
  const { formatType = 0, a = 0, r = 0, l = 0, i = 0, bufferMax = 256 } = opts;
  const firstSize = bufferMax - 47;
  const nextSize = bufferMax - 5;
  const ts = ascii('A' + timestamp(), 30);
  const head = (total, chunk) => concat([
    u(fn), u(action), u(a), u(formatType),
    u(total, 4), u(r, 1), u(l, 1), ts, u(i, 2), ...(chunk ? [chunk] : []),
  ]);
  if (!data || data.length === 0) return [frame(HDR.CMD, head(0, null))];
  const packets = [];
  for (let off = 0; off < data.length;) {
    const size = off === 0 ? firstSize : nextSize;
    const chunk = data.subarray(off, Math.min(off + size, data.length));
    packets.push(off === 0 ? frame(HDR.CMD, head(data.length, chunk)) : frame(HDR.CONT, chunk));
    off += chunk.length;
  }
  return packets;
}

export function buildHandshake({ userId = 0, appVersion = [2, 3, 1] } = {}) {
  const rnd = crypto.getRandomValues(new Uint8Array(4));
  const body = concat([
    u(userId, 4), u(0, 4), u(2, 4), Uint8Array.from(appVersion.slice(0, 3)), u(0, 1),
    ascii('ChinaTemeiAI', 16), Uint8Array.from([1, 0, 0]), u(0, 1), Uint8Array.from([0, 0, 0]), rnd,
  ]);
  return frame(HDR.SHAKE, body);
}

// ---------- reply parsing ----------

export function parseAck(bytes) {
  return { cmd: bytes[0], addr: readUint(bytes, 1, 2), status: bytes[3] };
}

const EXT_FIELDS = [
  ['userKey', 4], ['userAuth', 4], ['appSN', 4], ['appVer', 3, 'ver'], ['appProFile', 1],
  ['appCompany', 16, 'ascii'], ['protocols', 3, 'ver'], ['resourceAuth', 1], ['resourceVer', 3, 'ver'],
  ['random', 4, 'raw'], ['contract', 1],
];

export function parseHandshake(b) {
  const ack = parseAck(b);
  if (ack.cmd !== HDR.SHAKE_ACK) throw new Error('not a handshake reply: 0x' + ack.cmd.toString(16));
  const out = { status: ack.status };
  let o = 4;
  const take = (n) => { const s = o; o += n; return s; };
  out.bufferMax = readUint(b, take(2), 2);
  out.connInterval = readUint(b, take(2), 2);
  out.bleFirmware = Array.from(b.subarray(take(3), o)).join('.');
  out.cpuFirmware = Array.from(b.subarray(take(3), o)).join('.');
  out.dataFormatType = b[take(1)];
  out.sceneNumberMax = b[take(1)];
  out.activateType = b[take(1)];
  const k1 = readAscii(b, take(32), 32);
  const k2 = readAscii(b, take(32), 32);
  out.productKey = readAscii(b, take(32), 32);
  if (out.activateType === 0) { out.communicationMac = k1; out.mac = k2; }
  else { out.deviceKey = k1; out.deviceSecret = k2; }
  out.makerKey = readUint(b, take(4), 4);
  out.bleHardwareKey = readUint(b, take(2), 2);
  out.macHardwareKey = readUint(b, take(2), 2);
  out.testFirmware = b[take(1)];
  let extLen = b[take(1)] ?? 0;
  for (const [name, n, kind] of EXT_FIELDS) {
    if (extLen <= 0 || o + n > b.length) break;
    const s = take(n);
    if (kind === 'ver') out[name] = Array.from(b.subarray(s, s + n)).join('.');
    else if (kind === 'ascii') out[name] = readAscii(b, s, n);
    else if (kind === 'raw') out[name] = Array.from(b.subarray(s, s + n));
    else out[name] = readUint(b, s, n);
  }
  return out;
}

/** Data replies: [85][addr2][status][AA][55][totalBytes][payload...] */
export function dataPayload(b) {
  if (b[4] !== 0xaa || b[5] !== 0x55) return null;
  return { totalBytes: b[6], payload: b.subarray(7) };
}

function readFields(bytes, off, fields) {
  const out = {};
  for (const [name, n] of fields) { out[name] = readUint(bytes, off, n); off += n; }
  return [out, off];
}

export const LIB_FILE_FIELDS = [
  ['pageNumber', 1], ['fileNameKeyId', 4], ['flags', 1], ['size', 4], ['stepTotal', 1],
  ['fileTotal', 1], ['filesNumber', 1], ['filesMerge', 1], ['downloadPageMax', 1], ['reserve', 1],
];

export function parseLibFile(b) {
  const d = dataPayload(b); if (!d) return null;
  const libTotal = d.payload[0];
  const [f] = readFields(d.payload, 1, LIB_FILE_FIELDS);
  // flags bit 0x40 = effect library (items are steps), 0x10 = user download.
  const isEffect = !!(f.flags & 0x40), isDownload = !!(f.flags & 0x10);
  const count = isEffect ? f.stepTotal : f.fileTotal;
  return {
    libTotal, ...f, isEffect, isDownload, count,
    kind: isDownload ? 'download' : isEffect ? 'effect' : 'pattern',
    name: LIBRARY_NAMES[f.filesNumber] || `Library ${f.filesNumber}`,
  };
}

export function parsePlayList(b) {
  const d = dataPayload(b); if (!d) return null;
  const p = d.payload;
  const items = [];
  const n = (d.totalBytes - 5) / 2;
  for (let k = 0; k < n; k++) items.push({ page: p[2 + 2 * k], file: p[3 + 2 * k] });
  return { index: p[0], total: p[1], items };
}

export const SET_MODEL_FIELDS = [
  ['scannerRate', 2], ['sizeX', 2], ['sizeY', 2], ['sizeXY', 2], ['positionX', 2], ['positionY', 2],
  ['invertX', 1], ['invertY', 1], ['swapXY', 1], ['colorFunc', 1], ['laserType', 1], ['masterFunc', 1],
  ['channelMode', 1], ['address', 2], ['runWorkMode', 1], ['autoSpeed', 1], ['musicDb', 1], ['safety', 1],
  ['redMax', 1], ['greenMax', 1], ['blueMax', 1], ['controllerFunc', 1], ['stdChannelTotal', 1],
  ['proChannelTotal', 1], ['sceChannelTotal', 1], ['whiteMax', 1], ['rotateZ', 2], ['zoneX', 1],
  ['zoneY', 1], ['frameRate', 1], ['reserve', 96],
];

/** Encode the full device settings block (DEVICE_SET_MODEL); reserve is zero-filled. */
export function encodeSetModel(m) {
  return concat(SET_MODEL_FIELDS.map(([n, w]) => u(n === 'reserve' ? 0 : (m[n] ?? 0), w)));
}

/** Color choices: 0 = the preset's own colors, 1-7 fixed colors, 'flow' = color flow (pattern 8-63). */
export const COLORS = [
  { id: 0, name: 'Original', css: 'conic-gradient(#fff,#f00,#ff0,#0f0,#0ff,#00f,#f0f)' },
  { id: 1, name: 'White', css: '#fff' }, { id: 2, name: 'Red', css: '#f00' }, { id: 3, name: 'Yellow', css: '#ff0' },
  { id: 4, name: 'Green', css: '#0f0' }, { id: 5, name: 'Cyan', css: '#0ff' }, { id: 6, name: 'Blue', css: '#00f' },
  { id: 7, name: 'Magenta', css: '#f0f' }, { id: 'flow', name: 'Color flow', css: 'linear-gradient(90deg,#f0f,#0ff,#ff0)' },
];

export function parseSetModel(b) {
  const d = dataPayload(b); if (!d) return null;
  const [f] = readFields(d.payload, 0, SET_MODEL_FIELDS.filter(([n]) => n !== 'reserve'));
  return f;
}

export const RUN_FIELDS = [
  // Color maxima are percentages (0-100) in the vendor app.
  ['whiteMax', 1, 100], ['redMax', 1, 100], ['greenMax', 1, 100], ['blueMax', 1, 100],
  ['colorMode', 1, 0], ['colorSpeed', 1, 8], ['playMode', 1, 0], ['workMode', 1, 1],
  ['autoSpeed', 1, 50], ['musicDb', 1, 80], ['sizeX', 2, 100], ['sizeY', 2, 100],
  ['positionX', 2, 128], ['positionY', 2, 128], ['rotateZ', 2, 0], ['rotateX', 2, 0], ['rotateY', 2, 0],
  ['address', 2, 1], ['channelMode', 1, 0], ['runColorMode', 1, 11], ['zoneX', 1, 100], ['zoneY', 1, 100],
  ['frameRate', 1, 60], ['scannerRate', 1, 30], ['setColor', 1, 11], ['reserve', 5, 0],
];

export const defaultRunParams = () => Object.fromEntries(RUN_FIELDS.map(([n, , d]) => [n, d]));

export function encodeRunParams(p) {
  return concat(RUN_FIELDS.map(([n, w, d]) => u(p[n] ?? d, w)));
}

/** Effect steps: each record = [?][time x50ms][subSteps][channels...] of length recLen. */
export function parseEffectSteps(b) {
  const d = dataPayload(b); if (!d) return null;
  const p = d.payload;
  const page = p[0], stepTotal = p[1], stepIndex = p[2], recLen = p[3];
  const steps = [];
  if (!recLen) return { page, stepTotal, stepIndex, recLen, steps };
  const count = Math.floor((d.totalBytes - 7) / recLen);
  let t = 3; // index of recLen byte; records read relative to it like the vendor code
  for (let k = 0; k < count; k++) {
    if (stepIndex + k > stepTotal) break;
    steps.push({
      step: stepIndex + k,
      durationMs: 50 * p[t + 1],
      subSteps: p[t + 2],
      channels: Array.from(p.subarray(t + 3, t + 3 + recLen - 2)),
    });
    t += recLen;
  }
  return { page, stepTotal, stepIndex, recLen, steps };
}

export const PATTERN_HEAD = [
  ['libIndex', 1], ['patternTotal', 1], ['patternIndex', 1], ['frameTotal', 2], ['frameIndex', 2],
  ['pointFormat', 1], ['pointTotal', 2], ['pointOffset', 2],
];

/** Pattern point read-back (preview resolution, 0..254). */
export function parsePattern(b, palette) {
  const d = dataPayload(b); if (!d) return null;
  const p = d.payload;
  const [h, off] = readFields(p, 0, PATTERN_HEAD);
  const size = h.pointFormat === 3 ? 3 : 5;
  const points = [];
  for (let o = off; o + size <= p.length && points.length + h.pointOffset < h.pointTotal; o += size) {
    const b0 = p[o], b1 = p[o + 1];
    const pt = { x: 2 * (b0 & 127), y: 2 * (b1 & 127), blank: !!(b0 & 128), start: !!(b1 & 128) };
    if (size === 3) { pt.colorIndex = p[o + 2]; pt.rgb = palette?.[p[o + 2]] ?? [255, 255, 255]; }
    else pt.rgb = [p[o + 2], p[o + 3], p[o + 4]];
    points.push(pt);
  }
  return { ...h, points };
}

// ---------- payload builders for common commands ----------

export const payload = {
  laser: (on, mode = 0) => concat([u(on ? 1 : 0), u(mode)]),
  playPreset: (page, file) => concat([u(page), u(file)]),
  libFile: (n) => u(n),
  playList: (index, offset = 0) => concat([u(index), u(offset)]),
  writePlayList: (index, items) => concat([u(index), u(items.length), ...items.flatMap((it) => [u(it.page), u(it.file)])]),
  effectSteps: (page, step) => concat([u(page), u(0), u(step)]),
  pattern: (lib, idx, offset = 0) => concat([u(lib), u(0), u(idx), u(0, 2), u(1, 2), u(0), u(0, 2), u(offset, 2)]),
  /** Play a single effect step live: duration in ms (50 ms units), channel values (send with opts {r:1,l:1}). */
  playEffectStep: (index, durationMs, channels) => concat([u(0), u(index), u(Math.round(durationMs / 50), 2), Uint8Array.from(channels)]),
};
