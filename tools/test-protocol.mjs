// Checks the protocol layer against the vendor's CryptoJS-based implementation.
// Run: npm install --no-save crypto-js@4 && node tools/test-protocol.mjs
import assert from 'node:assert/strict';
import CryptoJS from 'crypto-js';
import * as P from '../js/protocol.js';

// Vendor encrypt (Y) / decrypt (X), transcribed from app-service.js
function vendorEncrypt(e, keyStr, ivStr) {
  let t, a = e.subarray(0, 1), o = e.subarray(1);
  if (o.length > 240) { t = o.subarray(240); o = o.subarray(0, 240); }
  const words = []; for (let i = 0; i < o.length; i += 4) words.push((o[i] << 24) | ((o[i + 1] ?? 0) << 16) | ((o[i + 2] ?? 0) << 8) | (o[i + 3] ?? 0));
  const c = CryptoJS.AES.encrypt(CryptoJS.lib.WordArray.create(words, o.length), CryptoJS.enc.Utf8.parse(keyStr),
    { iv: CryptoJS.enc.Utf8.parse(ivStr), mode: CryptoJS.mode.CTR, padding: CryptoJS.pad.ZeroPadding }).toString(CryptoJS.format.Hex);
  const d = Uint8Array.from(c.match(/../g).map((h) => parseInt(h, 16)));
  return P.concat(t ? [a, d, t] : [a, d]);
}

const keys = P.defaultKeys('BLEAPP_C98E');
assert.equal(keys.key, 'R$&Vh{z9I>)A,#P/');
assert.equal(keys.iv, '!@()TGSQyCM6/,R{');

for (const len of [2, 7, 16, 47, 200, 241, 300]) {
  const pkt = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 11) & 255);
  pkt[0] = 0xad;
  const mine = await P.encryptPacket(pkt, keys);
  const theirs = vendorEncrypt(pkt, keys.key, keys.iv);
  assert.deepEqual(Array.from(mine), Array.from(theirs), 'encrypt mismatch at length ' + len);
  const back = await P.decryptPacket(mine, keys);
  assert.deepEqual(Array.from(back.subarray(0, len)), Array.from(pkt), 'roundtrip mismatch at length ' + len);
}

// Framing
const [first] = P.buildCommand(P.FN.PATTERN_LIBRARY, P.LIB_ACT.FRAME_PLAYING, P.payload.playPreset(7, 3), { formatType: 1, bufferMax: 256 });
assert.equal(first[0], 0xad); assert.equal(first[1], 0x12); assert.equal(first[2], 0x34);
assert.equal((first[3] << 8) | first[4], first.length - 5);
assert.deepEqual(Array.from(first.subarray(5, 9)), [3, 5, 0, 1]);
assert.deepEqual(Array.from(first.subarray(9, 13)), [0, 0, 0, 2]);
assert.equal(String.fromCharCode(first[15]), 'A');
assert.deepEqual(Array.from(first.slice(-2)), [7, 3]);

const big = P.buildCommand(1, 28, new Uint8Array(1000), { bufferMax: 200 });
assert.equal(big[0].length - 5 - 42, 153);
assert.equal(big[1][0], 0xa5);
assert.equal(big.reduce((a, p, i) => a + p.length - 5 - (i === 0 ? 42 : 0), 0), 1000);

assert.equal(P.buildHandshake().length, 5 + 43);
assert.equal(P.encodeRunParams(P.defaultRunParams()).length, 38);
console.log('protocol tests passed');
