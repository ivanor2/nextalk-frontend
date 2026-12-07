/**
 * NexTalk Messenger — клиентское шифрование конца в конец (E2EE), Web Crypto API.
 *
 * Протокол `nextalk-e2e-v1`:
 *   Identity — долговременный ECDH P-256 keypair. Приватная половина хранится только на
 *   устройстве (localStorage), публичная — base64 raw uncompressed point (65 байт) —
 *   публикуется в auth-сервер (`users.public_key`), узел её только передаёт.
 *   Message — Double Ratchet на каждый чат:
 *     chainKey(n+1) = HMAC-SHA256(chainKey(n), "nt:v1:chain")
 *     msgKey(n)     = HMAC-SHA256(chainKey(n), "nt:v1:msg")
 *     AES key       = HKDF-SHA256(msgKey(n), "nt:v1:aes") → AES-GCM-256, IV 12 байт случайно.
 *     Root chain    = HKDF-SHA256(ECDH(мой ratchet-priv, ключ собеседника), info)
 *     Ключ собеседника = его опубликованный ratchet-ключ (или identity-ключ до первого ответа).
     DM   : v=1 | tag(8) | ratchet(65) | iv(12) | n(u16BE) | ciphertext
     Group: v=2 | count(u8) | { recipient_id(u32BE) tag(8) ratchet(65) iv(12) n(u16BE) len(u32BE) ciphertext } * N
   * ключом (identity / текущий / предыдущий ratchet) был получен shared secret.
 *   Envelope — бинарный blob, base64 в колонке `messages.ciphertext`:
 *     DM   : v=1 | tag(8) | ratchet(65) | iv(12) | n(u16BE) | ciphertext
 *     Group: v=2 | count(u8) | { recipient_id(u32BE) tag(8) ratchet(65) iv(12) n(u16BE) len(u32BE) ciphertext } * N
 *   tag = первые 8 байт SHA-256(ключа собеседника) — указывает получателю, каким его
 *   ключом (identity / текущий / предыдущий ratchet) был получен shared secret.
 *   PFS: на каждый исходящий «ход» создаётся новая DH-пара; приватная половина старых
 *   ratchet-ключей хранится только пока нужно расшифровывать сообщения, отправленные в
 *   них (не более 6), затем удаляется навсегда. Plaintext на узел не попадает никогда.
 */
(function () {
  'use strict';

  const globalScope = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
  const nativeSubtle = globalScope.crypto && globalScope.crypto.subtle;

  function createJsSubtleFallback() {
    const SHA_K = new Uint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    function toBytes(input) {
      if (input instanceof Uint8Array) return input;
      if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      if (input instanceof ArrayBuffer) return new Uint8Array(input);
      return new Uint8Array(input);
    }
    function sha256Sync(data) {
      const msg = toBytes(data);
      const len = msg.length;
      const bitLenHi = Math.floor((len * 8) / 0x100000000);
      const bitLenLo = (len * 8) >>> 0;
      const padLen = ((len + 9 + 63) & ~63);
      const padded = new Uint8Array(padLen);
      padded.set(msg);
      padded[len] = 0x80;
      const dv = new DataView(padded.buffer);
      dv.setUint32(padLen - 8, bitLenHi, false);
      dv.setUint32(padLen - 4, bitLenLo, false);

      let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
      let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
      const w = new Uint32Array(64);

      for (let i = 0; i < padLen; i += 64) {
        for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4, false);
        for (let t = 16; t < 64; t++) {
          const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
          const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
          w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
        }
        let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
        for (let t = 0; t < 64; t++) {
          const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
          const ch = (e & f) ^ (~e & g);
          const temp1 = (h + S1 + ch + SHA_K[t] + w[t]) >>> 0;
          const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
          const maj = (a & b) ^ (a & c) ^ (b & c);
          const temp2 = (S0 + maj) >>> 0;
          h = g; g = f; f = e; e = (d + temp1) >>> 0;
          d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
        }
        h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
        h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
      }
      const out = new Uint8Array(32);
      const outDv = new DataView(out.buffer);
      outDv.setUint32(0, h0, false); outDv.setUint32(4, h1, false);
      outDv.setUint32(8, h2, false); outDv.setUint32(12, h3, false);
      outDv.setUint32(16, h4, false); outDv.setUint32(20, h5, false);
      outDv.setUint32(24, h6, false); outDv.setUint32(28, h7, false);
      return out;
    }
    function hmacSha256Sync(keyBytes, data) {
      let k = toBytes(keyBytes);
      if (k.length > 64) k = sha256Sync(k);
      const ipad = new Uint8Array(64 + toBytes(data).length);
      const opad = new Uint8Array(64 + 32);
      ipad.fill(0x36, 0, 64);
      opad.fill(0x5c, 0, 64);
      for (let i = 0; i < k.length; i++) { ipad[i] ^= k[i]; opad[i] ^= k[i]; }
      ipad.set(toBytes(data), 64);
      opad.set(sha256Sync(ipad), 64);
      return sha256Sync(opad);
    }

    // AES-256 + GCM
    const SBOX = new Uint8Array([
      0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
      0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
      0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
      0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
      0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
      0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
      0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
      0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
      0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
      0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
      0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
      0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
      0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
      0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
      0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
      0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16
    ]);
    const RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
    function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }
    function aesExpandKey(keyBytes) {
      const nk = keyBytes.length / 4;
      const nr = nk + 6;
      const w = new Uint32Array(4 * (nr + 1));
      const dv = new DataView(keyBytes.buffer, keyBytes.byteOffset, keyBytes.byteLength);
      for (let i = 0; i < nk; i++) w[i] = dv.getUint32(i * 4, false);
      for (let i = nk; i < w.length; i++) {
        let temp = w[i - 1];
        if (i % nk === 0) {
          temp = (SBOX[(temp >>> 16) & 0xff] << 24) | (SBOX[(temp >>> 8) & 0xff] << 16) |
            (SBOX[temp & 0xff] << 8) | SBOX[(temp >>> 24) & 0xff];
          temp ^= (RCON[(i / nk) - 1] << 24);
        } else if (nk > 6 && i % nk === 4) {
          temp = (SBOX[(temp >>> 24) & 0xff] << 24) | (SBOX[(temp >>> 16) & 0xff] << 16) |
            (SBOX[(temp >>> 8) & 0xff] << 8) | SBOX[temp & 0xff];
        }
        w[i] = (w[i - nk] ^ temp) >>> 0;
      }
      return { w, nr };
    }
    function aesEncryptBlock(ks, input) {
      const s = new Uint8Array(input);
      const { w, nr } = ks;
      function addRoundKey(round) {
        for (let c = 0; c < 4; c++) {
          const k = w[round * 4 + c];
          s[c * 4] ^= (k >>> 24) & 0xff; s[c * 4 + 1] ^= (k >>> 16) & 0xff;
          s[c * 4 + 2] ^= (k >>> 8) & 0xff; s[c * 4 + 3] ^= k & 0xff;
        }
      }
      addRoundKey(0);
      for (let round = 1; round <= nr; round++) {
        for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
        let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
        t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
        t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
        if (round < nr) {
          for (let c = 0; c < 4; c++) {
            const idx = c * 4;
            const a0 = s[idx], a1 = s[idx + 1], a2 = s[idx + 2], a3 = s[idx + 3];
            const u = a0 ^ a1 ^ a2 ^ a3;
            s[idx] ^= u ^ xtime(a0 ^ a1);
            s[idx + 1] ^= u ^ xtime(a1 ^ a2);
            s[idx + 2] ^= u ^ xtime(a2 ^ a3);
            s[idx + 3] ^= u ^ xtime(a3 ^ a0);
          }
        }
        addRoundKey(round);
      }
      return s;
    }
    function gfMul(x, y) {
      const z = new Uint8Array(16);
      const v = new Uint8Array(y);
      for (let i = 0; i < 16; i++) {
        const xb = x[i];
        for (let b = 7; b >= 0; b--) {
          if ((xb >>> b) & 1) { for (let k = 0; k < 16; k++) z[k] ^= v[k]; }
          const lsb = v[15] & 1;
          for (let k = 15; k > 0; k--) v[k] = (v[k] >>> 1) | ((v[k - 1] & 1) << 7);
          v[0] = (v[0] >>> 1) ^ (lsb ? 0xe1 : 0);
        }
      }
      return z;
    }
    function ghash(h, cipherBytes) {
      let y = new Uint8Array(16);
      for (let off = 0; off < cipherBytes.length; off += 16) {
        const end = Math.min(off + 16, cipherBytes.length);
        for (let i = 0; i < end - off; i++) y[i] ^= cipherBytes[off + i];
        y = gfMul(y, h);
      }
      const lenBlock = new Uint8Array(16);
      const dv = new DataView(lenBlock.buffer);
      dv.setUint32(8, Math.floor((cipherBytes.length * 8) / 0x100000000), false);
      dv.setUint32(12, (cipherBytes.length * 8) >>> 0, false);
      for (let i = 0; i < 16; i++) y[i] ^= lenBlock[i];
      return gfMul(y, h);
    }
    function aesGcmCrypt(keyBytes, ivBytes, inputBytes, encryptMode) {
      const ks = aesExpandKey(keyBytes);
      const h = aesEncryptBlock(ks, new Uint8Array(16));
      let j0;
      if (ivBytes.length === 12) {
        j0 = new Uint8Array(16);
        j0.set(ivBytes, 0);
        j0[15] = 1;
      } else {
        j0 = ghash(h, ivBytes);
      }
      const s0 = aesEncryptBlock(ks, j0);
      const ctr = new Uint8Array(j0);
      function incCtr() {
        for (let i = 15; i >= 12; i--) {
          ctr[i] = (ctr[i] + 1) & 0xff;
          if (ctr[i] !== 0) break;
        }
      }
      function gctr(data) {
        const out = new Uint8Array(data.length);
        for (let off = 0; off < data.length; off += 16) {
          incCtr();
          const pad = aesEncryptBlock(ks, ctr);
          const n = Math.min(16, data.length - off);
          for (let i = 0; i < n; i++) out[off + i] = data[off + i] ^ pad[i];
        }
        return out;
      }
      if (encryptMode) {
        const cipher = gctr(inputBytes);
        const tag = ghash(h, cipher);
        for (let i = 0; i < 16; i++) tag[i] ^= s0[i];
        const out = new Uint8Array(cipher.length + 16);
        out.set(cipher, 0);
        out.set(tag, cipher.length);
        return out;
      } else {
        if (inputBytes.length < 16) throw new Error('Invalid AES-GCM ciphertext');
        const cipher = inputBytes.subarray(0, inputBytes.length - 16);
        const recvTag = inputBytes.subarray(inputBytes.length - 16);
        const calcTag = ghash(h, cipher);
        let diff = 0;
        for (let i = 0; i < 16; i++) diff |= (calcTag[i] ^ s0[i] ^ recvTag[i]);
        if (diff !== 0) throw new Error('AES-GCM tag mismatch');
        return gctr(cipher);
      }
    }

    // ECDH P-256 (BigInt Jacobian arithmetic)
    const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
    const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
    const P256_B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
    const P256_GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
    const P256_GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;

    function modP(a) { const r = a % P256_P; return r >= 0n ? r : r + P256_P; }
    function modPow(base, exp, mod) {
      let res = 1n, b = base % mod, e = exp;
      if (b < 0n) b += mod;
      while (e > 0n) {
        if (e & 1n) res = (res * b) % mod;
        b = (b * b) % mod;
        e >>= 1n;
      }
      return res;
    }
    function bytesToBigInt(bytes) {
      let r = 0n;
      for (let i = 0; i < bytes.length; i++) r = (r << 8n) | BigInt(bytes[i]);
      return r;
    }
    function bigIntTo32Bytes(n) {
      const out = new Uint8Array(32);
      let v = n;
      for (let i = 31; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
      return out;
    }
    function b64UrlEncode(bytes) {
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    }
    function b64UrlDecode(str) {
      let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
      while (s.length % 4 !== 0) s += '=';
      const bin = atob(s);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    function jacDouble(p) {
      const [X1, Y1, Z1] = p;
      if (Z1 === 0n || Y1 === 0n) return [0n, 1n, 0n];
      const Z1sq = modP(Z1 * Z1);
      const Y1sq = modP(Y1 * Y1);
      const S = modP(4n * X1 * Y1sq);
      const M = modP(3n * modP((X1 - Z1sq) * (X1 + Z1sq))); // a = -3
      const X3 = modP(M * M - 2n * S);
      const Y14 = modP(Y1sq * Y1sq);
      const Y3 = modP(M * (S - X3) - 8n * Y14);
      const Z3 = modP(2n * Y1 * Z1);
      return [X3, Y3, Z3];
    }
    function jacAdd(p, q) {
      const [X1, Y1, Z1] = p;
      const [X2, Y2, Z2] = q;
      if (Z1 === 0n) return q;
      if (Z2 === 0n) return p;
      const Z1sq = modP(Z1 * Z1), Z2sq = modP(Z2 * Z2);
      const U1 = modP(X1 * Z2sq), U2 = modP(X2 * Z1sq);
      const S1 = modP(Y1 * Z2 * Z2sq), S2 = modP(Y2 * Z1 * Z1sq);
      if (U1 === U2) return S1 === S2 ? jacDouble(p) : [0n, 1n, 0n];
      const H = modP(U2 - U1), R = modP(S2 - S1);
      const H2 = modP(H * H), H3 = modP(H * H2);
      const U1H2 = modP(U1 * H2);
      const X3 = modP(R * R - H3 - 2n * U1H2);
      const Y3 = modP(R * (U1H2 - X3) - S1 * H3);
      const Z3 = modP(H * Z1 * Z2);
      return [X3, Y3, Z3];
    }
    function scalarMul(k, ax, ay) {
      let res = [0n, 1n, 0n];
      let base = [ax, ay, 1n];
      let s = k;
      while (s > 0n) {
        if (s & 1n) res = jacAdd(res, base);
        base = jacDouble(base);
        s >>= 1n;
      }
      if (res[2] === 0n) throw new Error('Point at infinity');
      const zInv = modPow(res[2], P256_P - 2n, P256_P);
      const zInv2 = modP(zInv * zInv);
      return { x: modP(res[0] * zInv2), y: modP(res[1] * zInv * zInv2) };
    }
    function validatePoint(x, y) {
      if (x <= 0n || x >= P256_P || y <= 0n || y >= P256_P) throw new Error('Invalid EC point');
      const lhs = modP(y * y);
      const rhs = modP(modP(modP(x * x) * x) - 3n * x + P256_B);
      if (lhs !== rhs) throw new Error('Point not on P-256 curve');
    }

    return {
      __isFallback: true,
      async digest(alg, data) {
        return sha256Sync(toBytes(data)).buffer;
      },
      async importKey(format, keyData, algorithm, extractable, usages) {
        const name = typeof algorithm === 'string' ? algorithm : algorithm.name;
        if (name === 'HMAC' || name === 'AES-GCM' || name === 'PBKDF2') {
          return { type: 'secret', algorithm, raw: new Uint8Array(toBytes(keyData)) };
        }
        if (name === 'ECDH') {
          if (format === 'raw') {
            const b = toBytes(keyData);
            if (b.length !== 65 || b[0] !== 0x04) throw new Error('Invalid uncompressed EC point');
            const x = bytesToBigInt(b.subarray(1, 33));
            const y = bytesToBigInt(b.subarray(33, 65));
            validatePoint(x, y);
            return { type: 'public', algorithm, x, y, raw: new Uint8Array(b) };
          }
          if (format === 'jwk') {
            const x = bytesToBigInt(b64UrlDecode(keyData.x));
            const y = bytesToBigInt(b64UrlDecode(keyData.y));
            validatePoint(x, y);
            const raw = new Uint8Array(65);
            raw[0] = 0x04;
            raw.set(bigIntTo32Bytes(x), 1);
            raw.set(bigIntTo32Bytes(y), 33);
            if (keyData.d) {
              const d = bytesToBigInt(b64UrlDecode(keyData.d));
              return { type: 'private', algorithm, d, x, y, jwk: { ...keyData } };
            }
            return { type: 'public', algorithm, x, y, raw };
          }
        }
        throw new Error('Unsupported importKey in JS fallback');
      },
      async sign(alg, key, data) {
        return hmacSha256Sync(key.raw, toBytes(data)).buffer;
      },
      async encrypt(alg, key, data) {
        return aesGcmCrypt(key.raw, toBytes(alg.iv), toBytes(data), true).buffer;
      },
      async decrypt(alg, key, data) {
        return aesGcmCrypt(key.raw, toBytes(alg.iv), toBytes(data), false).buffer;
      },
      async deriveBits(alg, baseKey, lengthBits) {
        const name = typeof alg === 'string' ? alg : alg.name;
        if (name === 'ECDH') {
          const pub = alg.public;
          const pt = scalarMul(baseKey.d, pub.x, pub.y);
          return bigIntTo32Bytes(pt.x).subarray(0, lengthBits / 8).buffer;
        }
        if (name === 'PBKDF2') {
          const dkLen = lengthBits / 8;
          const salt = toBytes(alg.salt);
          const iters = alg.iterations || 1;
          const out = new Uint8Array(dkLen);
          const blockCount = Math.ceil(dkLen / 32);
          for (let b = 1; b <= blockCount; b++) {
            const sBlock = new Uint8Array(salt.length + 4);
            sBlock.set(salt, 0);
            new DataView(sBlock.buffer).setUint32(salt.length, b, false);
            let u = hmacSha256Sync(baseKey.raw, sBlock);
            const t = new Uint8Array(u);
            for (let c = 1; c < iters; c++) {
              u = hmacSha256Sync(baseKey.raw, u);
              for (let j = 0; j < 32; j++) t[j] ^= u[j];
            }
            const copyLen = Math.min(32, dkLen - (b - 1) * 32);
            out.set(t.subarray(0, copyLen), (b - 1) * 32);
          }
          return out.buffer;
        }
        throw new Error('Unsupported deriveBits in JS fallback');
      },
      async generateKey(alg, extractable, usages) {
        const rnd = new Uint8Array(32);
        let d = 0n;
        do {
          globalScope.crypto.getRandomValues(rnd);
          d = bytesToBigInt(rnd);
        } while (d < 1n || d >= P256_N);
        const pt = scalarMul(d, P256_GX, P256_GY);
        const xb = bigIntTo32Bytes(pt.x);
        const yb = bigIntTo32Bytes(pt.y);
        const db = bigIntTo32Bytes(d);
        const raw = new Uint8Array(65);
        raw[0] = 0x04; raw.set(xb, 1); raw.set(yb, 33);
        const jwk = {
          kty: 'EC', crv: 'P-256', ext: true,
          key_ops: ['deriveBits'],
          x: b64UrlEncode(xb), y: b64UrlEncode(yb), d: b64UrlEncode(db)
        };
        return {
          publicKey: { type: 'public', algorithm: alg, raw, x: pt.x, y: pt.y },
          privateKey: { type: 'private', algorithm: alg, d, x: pt.x, y: pt.y, jwk }
        };
      },
      async exportKey(format, key) {
        if (format === 'raw') return key.raw.buffer;
        if (format === 'jwk') return { ...key.jwk };
        throw new Error('Unsupported exportKey format');
      }
    };
  }

  const canJsFallback = typeof BigInt === 'function'
    && !!(globalScope.crypto && typeof globalScope.crypto.getRandomValues === 'function');
  const subtle = (nativeSubtle && typeof nativeSubtle.generateKey === 'function'
    && typeof nativeSubtle.deriveBits === 'function'
    && typeof nativeSubtle.importKey === 'function')
    ? nativeSubtle
    : (canJsFallback ? createJsSubtleFallback() : null);

  const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
  const TXT = new TextEncoder();
  const DEC = new TextDecoder();

  // Хранилища ключей привязаны к аккаунту (username), поэтому на одном устройстве
  // можно работать с несколькими аккаунтами — у каждого свои identity/ratchet-ключи.
  const IDENTITY_STORE = 'nt-e2e-identity-v1';
  const RATCHET_STORE = 'nt-e2e-ratchet-v1';
  const SENT_CACHE_STORE = 'nt-e2e-sent-cache-v1';
  const DECRYPTED_CACHE_STORE = 'nt-e2e-decrypted-cache-v1';
  const LOST_RATCHET_STORE = 'nt-e2e-lost-ratchets-v1';
  const KEYBOX_PREFIX = 'nt-keybox:';            // зашифрованный бокс ключей аккаунта для переноса между устройствами
  const TRANSFER_PREFIX = 'nt-xfer:';            // временные материалы одноразовой передачи ключей
  const TRANSFER_TTL_MS = 15 * 60 * 1000;        // 15 минут на жизнь запроса передачи
  const MAX_PREV_RATCHETS = 6;
  const MAX_SKIPPED_KEYS = 40;
  const MAX_SENT_CACHE = 200;
  const MAX_DECRYPTED_CACHE = 500;

  function available() {
    return !!(subtle && typeof subtle.generateKey === 'function'
      && typeof subtle.deriveBits === 'function'
      && typeof subtle.importKey === 'function');
  }

  function isFallbackMode() {
    return !!(subtle && subtle.__isFallback);
  }

  function diagnose() {
    if (available()) {
      return {
        ok: true,
        mode: isFallbackMode() ? 'js-fallback' : 'webcrypto',
        secureContext: !isFallbackMode()
      };
    }
    const isSec = typeof globalScope.isSecureContext !== 'undefined' ? globalScope.isSecureContext : null;
    const proto = globalScope.location ? globalScope.location.protocol : '';
    const host = globalScope.location ? globalScope.location.hostname : '';
    if (isSec === false || (proto === 'http:' && host !== 'localhost' && host !== '127.0.0.1')) {
      return {
        ok: false,
        reason: 'insecure_context',
        message: 'Браузер блокирует Web Crypto API на незащищённых HTTP-доменах (требуется HTTPS или http://localhost).'
      };
    }
    return {
      ok: false,
      reason: 'unsupported',
      message: 'Web Crypto API не поддерживается в этом браузере.'
    };
  }

  // ── Байтовые утилиты ────────────────────────────────────────────────
  function b64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  function unb64(str) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(String(str), 'base64'));
    const bin = atob(String(str));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function concatBytes(parts) {
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  }

  function u8(value) { return new Uint8Array([value & 255]); }

  function u16(value) { return new Uint8Array([(value >>> 8) & 255, value & 255]); }

  function u32(value) {
    return new Uint8Array([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
  }

  function readU32(bytes, off) {
    return bytes[off] * 16777216 + bytes[off + 1] * 65536 + bytes[off + 2] * 256 + bytes[off + 3];
  }

  function readU16(bytes, off) { return bytes[off] * 256 + bytes[off + 1]; }

  function randomBytes(len) {
    const bytes = new Uint8Array(len);
    globalScope.crypto.getRandomValues(bytes);
    return bytes;
  }

  // ── HASH / HMAC / HKDF (SHA-256, никаких экзотических алгоритмов) ───
  async function sha256(bytes) {
    return new Uint8Array(await subtle.digest('SHA-256', bytes));
  }

  function hmacKey(bytes) {
    return subtle.importKey('raw', bytes, { name: 'HMAC', hash: { name: 'SHA-256' } }, false, ['sign']);
  }

  async function hmac(key, data) {
    return new Uint8Array(await subtle.sign('HMAC', key, data));
  }

  /** HKDF-SHA256 (RFC 5861, extract-then-expand) на базе HMAC — работает во всех браузерах. */
  async function hkdf(ikm, info, length = 32) {
    const salt = await hmacKey(TXT.encode('nextalk-e2e-salt-v1'));
    const prk = await hmac(salt, ikm);
    const mac = await hmacKey(prk);
    const infoBytes = TXT.encode(String(info));
    let out = new Uint8Array(0);
    let block = new Uint8Array(0);
    while (out.length < length) {
      block = await hmac(mac, concatBytes([block, infoBytes]));
      out = concatBytes([out, block]);
    }
    return out.slice(0, length);
  }

  async function chainNext(chainKey) {
    return hmac(await hmacKey(chainKey), TXT.encode('nt:v1:chain'));
  }

  async function chainMessageKey(chainKey) {
    return hmac(await hmacKey(chainKey), TXT.encode('nt:v1:msg'));
  }

  async function aesEncrypt(keyBytes, iv, plain) {
    const key = await subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
    return new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, plain));
  }

  async function aesDecrypt(keyBytes, iv, cipher) {
    const key = await subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, cipher));
  }

  // ── Хранилище устройства: приватные ключи никогда не покидают браузер ──────
  function storage() { return globalScope.localStorage; }

  function readJson(key, fallback) {
    try {
      const raw = storage() ? storage().getItem(key) : null;
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) { return fallback; }
  }

  function writeJson(key, value) {
    try { if (storage()) storage().setItem(key, JSON.stringify(value)); } catch (e) { /* localStorage quota */ }
  }

  // ── ECDH-ключи и кэш CryptoKey ────────────────────────────────────────────
  const pubKeyCache = new Map();
  const privKeyCache = new Map();

  async function peerPublicKey(pubB64) {
    if (pubKeyCache.has(pubB64)) return pubKeyCache.get(pubB64);
    const raw = unb64(pubB64);
    if (raw.length !== 65) throw new Error('Некорректная длина публичного ключа (ожидается 65 байт)');
    const key = await subtle.importKey('raw', raw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    pubKeyCache.set(pubB64, key);
    return key;
  }

  async function privateKeyFromJwk(jwk) {
    const cacheKey = JSON.stringify(jwk);
    if (privKeyCache.has(cacheKey)) return privKeyCache.get(cacheKey);
    const key = await subtle.importKey('jwk', jwk, CURVE, true, ['deriveBits']);
    privKeyCache.set(cacheKey, key);
    return key;
  }

  async function deriveSecret(privKey, peerPubB64) {
    const bits = await subtle.deriveBits({ name: 'ECDH', public: await peerPublicKey(peerPubB64) }, privKey, 256);
    return new Uint8Array(bits);
  }

  async function newKeyPair() {
    const pair = await subtle.generateKey(CURVE, true, ['deriveBits']);
    const raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
    return { pub: b64(raw), privJwk: await subtle.exportKey('jwk', pair.privateKey) };
  }

  /** Первые 8 байт SHA-256 публичного ключа — идентификатор ключа внутри конверта. */
  async function tagOf(pubB64) {
    return b64((await sha256(unb64(pubB64))).slice(0, 8));
  }

  /** Человекочитаемый fingerprint публичного ключа (проверка собеседника). */
  async function fingerprint(pubB64) {
    const hash = await sha256(unb64(pubB64));
    const hex = Array.from(hash.slice(0, 8)).map(b => b.toString(16).padStart(2, '0')).join('');
    return hex.match(/.{1,4}/g).join(' ');
  }

  /** base64url (как в JWK) → Uint8Array. */
  function unb64url(str) {
    let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4 !== 0) s += '=';
    return unb64(s);
  }

  /** Проверка пары: raw uncompressed point (0x04 || x || y) соответствует JWK-координатам привата. */
  function publicKeyMatchesPrivate(pubB64, privJwk) {
    const raw = unb64(pubB64);
    if (raw.length !== 65 || raw[0] !== 0x04) return false;
    if (!privJwk || privJwk.crv !== 'P-256' || !privJwk.x || !privJwk.y) return false;
    const x = unb64url(privJwk.x);
    const y = unb64url(privJwk.y);
    if (x.length !== 32 || y.length !== 32) return false;
    for (let i = 0; i < 32; i++) {
      if (x[i] !== raw[1 + i] || y[i] !== raw[33 + i]) return false;
    }
    return true;
  }

  /**
   * HKDF-«info» одинаков для обеих сторон: id чата + ratchet-ключ отправителя + tag
   * ключа получателя. Sender и receiver вычисляют его без передачи идентификаторов.
   */
  function chainInfo(chatId, senderRatchetPub, recipientTag) {
    return `nt:v1:ck:${chatId}:${senderRatchetPub}:${recipientTag}`;
  }

  // ── Долговременные identity-ключи пользователя ────────────────────────────
  function identityRecords() { return readJson(IDENTITY_STORE, {}); }

  async function loadIdentity(username) {
    const rec = identityRecords()[username];
    if (!rec || !rec.pub || !rec.priv_jwk) return null;
    return {
      username: username,
      pub: rec.pub,
      privJwk: rec.priv_jwk,
      privKey: await privateKeyFromJwk(rec.priv_jwk),
      created_at: rec.created_at || null
    };
  }

  async function createIdentity(username) {
    const keys = await newKeyPair();
    const records = identityRecords();
    records[username] = { pub: keys.pub, priv_jwk: keys.privJwk, created_at: new Date().toISOString() };
    writeJson(IDENTITY_STORE, records);
    return { username: username, pub: keys.pub, privJwk: keys.privJwk, created_at: records[username].created_at };
  }

  // ── Ratchet-сессии на каждый чат ──────────────────────────────────────────
  function ratchetRecords() { return readJson(RATCHET_STORE, {}); }

  function sessionFor(username, chatId, create) {
    const all = ratchetRecords();
    const bucket = all[username] || {};
    const key = String(chatId);
    let sess = bucket[key];
    if (!sess && create) {
      sess = { out: null, in: {} };
      bucket[key] = sess;
      all[username] = bucket;
      writeJson(RATCHET_STORE, all);
    }
    return sess;
  }

  function persistSession(username, chatId, sess) {
    const all = ratchetRecords();
    if (!all[username]) all[username] = {};
    all[username][String(chatId)] = sess;
    writeJson(RATCHET_STORE, all);
  }

  /** DH-ratchet: новый keypair на исходящий «ход», старые приваты ограничены MAX_PREV_RATCHETS. */
  async function rotateOut(session, username) {
    const prev = session.out ? (session.out.prev || []) : [];
    if (session.out) prev.unshift({ pub: session.out.pub, priv_jwk: session.out.priv_jwk });
    while (prev.length > MAX_PREV_RATCHETS) {
      const evicted = prev.pop();
      archiveLostRatchet({ username: username, pub: evicted.pub, priv_jwk: evicted.priv_jwk });
    }
    const keys = await newKeyPair();
    session.out = { pub: keys.pub, priv_jwk: keys.privJwk, prev: prev, peers: {}, needs_rotate: false };
  }

  function archiveLostRatchet(entry) {
    const username = String(entry.username || '');
    if (!username) return;
    const lost = readJson(LOST_RATCHET_STORE, {});
    const bucket = lost[username] || [];
    bucket.push({ pub: entry.pub, priv_jwk: entry.priv_jwk });
    lost[username] = bucket;
    writeJson(LOST_RATCHET_STORE, lost);
  }

  async function sendChainKey(session, chatId, recipientTag, peerPub) {
    const priv = await privateKeyFromJwk(session.out.priv_jwk);
    return hkdf(await deriveSecret(priv, peerPub), chainInfo(chatId, session.out.pub, recipientTag), 32);
  }

  /** Приватный ключ получателя, corresponding to tag inside the envelope. */
  async function resolveOwnPrivateKey(session, tag, identityRecord, username) {
    if (identityRecord && await tagOf(identityRecord.pub) === tag) {
      return await privateKeyFromJwk(identityRecord.priv_jwk);
    }
    if (session && session.out) {
      if (await tagOf(session.out.pub) === tag) return await privateKeyFromJwk(session.out.priv_jwk);
      for (const prev of (session.out.prev || [])) {
        if (await tagOf(prev.pub) === tag) return await privateKeyFromJwk(prev.priv_jwk);
      }
    }
    if (username) {
      const lost = readJson(LOST_RATCHET_STORE, {});
      const bucket = lost[username] || [];
      for (const entry of bucket) {
        if (await tagOf(entry.pub) === tag) return await privateKeyFromJwk(entry.priv_jwk);
      }
    }
    return null;
  }

  async function recoverLostRatchet(username, chatId, tag) {
    const lost = readJson(LOST_RATCHET_STORE, {});
    const bucket = lost[username] || [];
    for (const entry of bucket) {
      if (await tagOf(entry.pub) === tag) {
        return await privateKeyFromJwk(entry.priv_jwk);
      }
    }
    return null;
  }

  // ── Конверт сообщения (бинарный, base64 в messages.ciphertext) ────────────
  function packEnvelope(chatType, entries) {
    if (chatType === 'group') {
      const parts = [u8(2), u8(entries.length)];
      for (const e of entries) {
        parts.push(u32(e.recipient_id), unb64(e.tag), unb64(e.ratchet), e.iv, u16(e.n), u32(e.ciphertext.length), e.ciphertext);
      }
      return concatBytes(parts);
    }
    const e = entries[0];
    return concatBytes([u8(1), unb64(e.tag), unb64(e.ratchet), e.iv, u16(e.n), e.ciphertext]);
  }

  function unpackEnvelope(blob) {
    if (!blob || blob.length < 14) throw new Error('Повреждённый конверт сообщения');
    const version = blob[0];
    const entries = [];
    let off = 1;
    if (version === 1) {
      const tag = b64(blob.slice(off, off + 8)); off += 8;
      const ratchet = b64(blob.slice(off, off + 65)); off += 65;
      const iv = blob.slice(off, off + 12); off += 12;
      const n = readU16(blob, off); off += 2;
      entries.push({ recipient_id: null, tag: tag, ratchet: ratchet, iv: iv, n: n, ciphertext: blob.slice(off) });
      return { chatType: 'private', entries: entries };
    }
    if (version === 2) {
      const count = blob[off]; off += 1;
      for (let i = 0; i < count; i++) {
        const recipient = readU32(blob, off); off += 4;
        const tag = b64(blob.slice(off, off + 8)); off += 8;
        const ratchet = b64(blob.slice(off, off + 65)); off += 65;
        const iv = blob.slice(off, off + 12); off += 12;
        const n = readU16(blob, off); off += 2;
        const len = readU32(blob, off); off += 4;
        entries.push({ recipient_id: recipient, tag: tag, ratchet: ratchet, iv: iv, n: n, ciphertext: blob.slice(off, off + len) });
        off += len;
      }
      return { chatType: 'group', entries: entries };
    }
    throw new Error('Неизвестная версия конверта сообщения');
  }

  /** Последовательная очередь на чат: расшифровка/шифрование не конкурируют за ratchet-состояние. */
  const queues = new Map();

  function withQueue(key, fn) {
    const previous = queues.get(key) || Promise.resolve();
    const next = previous.then(fn, fn);
    queues.set(key, next.catch(() => { }));
    return next;
  }

  // ── Шифрование исходящего сообщения ───────────────────────────────────────
  async function encrypt(chatId, chatType, recipients, plaintext, username) {
    if (!available()) throw new Error('Web Crypto API недоступен в этом браузере');
    return withQueue(`${username}:${chatId}`, async () => {
      const sess = sessionFor(username, chatId, true);
      if (!sess.out || sess.out.needs_rotate) await rotateOut(sess, username);

      const entries = [];
      for (const recipient of recipients) {
        const peerId = String(recipient.id);
        const peerPub = String(recipient.pub || '');
        if (!peerPub) throw new Error(`Публичный ключ пользователя ${peerId} не найден`);

        let state = sess.out.peers[peerId];
        if (!state || state.peer_pub !== peerPub) {
          const tag = await tagOf(peerPub);
          state = {
            peer_pub: peerPub,
            tag: tag,
            chain_key: b64(await sendChainKey(sess, chatId, tag, peerPub)),
            counter: 0
          };
          sess.out.peers[peerId] = state;
        }

        const chain = unb64(state.chain_key);
        const aesKey = await hkdf(await chainMessageKey(chain), 'nt:v1:aes', 32);
        const iv = randomBytes(12);
        const cipher = await aesEncrypt(aesKey, iv, TXT.encode(String(plaintext)));
        state.chain_key = b64(await chainNext(chain));
        entries.push({
          recipient_id: chatType === 'group' ? Number(peerId) : null,
          tag: state.tag,
          ratchet: sess.out.pub,
          iv: iv,
          n: state.counter,
          ciphertext: cipher
        });
        state.counter += 1;
      }

      persistSession(username, chatId, sess);
      return {
        ciphertext: b64(packEnvelope(chatType, entries)),
        nonce: b64(entries[0].iv),
        ratchet: sess.out.pub,
        public_key: sess.out.pub
      };
    });
  }

  // ── Расшифровка входящего сообщения на этом устройстве ────────────────────
  async function decrypt(chatId, senderId, fields, username, myUserId) {
    if (!available()) throw new Error('Web Crypto API недоступен в этом браузере');
    if (!fields || !fields.ciphertext) throw new Error('Сообщение не зашифровано');
    const cached = cachedDecrypted(username, fields.ciphertext, myUserId);
    if (cached !== null) return cached;
    return withQueue(`${username}:${chatId}`, async () => {
      const secondCheck = cachedDecrypted(username, fields.ciphertext, myUserId);
      if (secondCheck !== null) return secondCheck;
      const unpacked = unpackEnvelope(unb64(fields.ciphertext));
      let entry = null;
      if (unpacked.chatType === 'group') {
        entry = unpacked.entries.find(e => Number(e.recipient_id) === Number(myUserId));
        if (!entry) throw new Error('В групповом сообщении нет ключа для этого получателя');
      } else {
        entry = unpacked.entries[0];
      }

      const sess = sessionFor(username, chatId, true);
      const identityRecord = identityRecords()[username];
      const senderKey = String(senderId);
      const stored = sess.in[senderKey];
      const fresh = !stored || stored.ratchet !== entry.ratchet || stored.tag !== entry.tag;

      let chain;
      let counter;
      let skipped;
      let rederivedPast = false;
      if (fresh) {
        const priv = await resolveOwnPrivateKey(sess, entry.tag, identityRecord, username);
        if (priv) {
          chain = await hkdf(await deriveSecret(priv, entry.ratchet), chainInfo(chatId, entry.ratchet, entry.tag), 32);
          counter = 0;
          skipped = {};
        } else {
          const recovered = await recoverLostRatchet(username, chatId, entry.tag);
          if (recovered) {
            chain = await hkdf(await deriveSecret(recovered, entry.ratchet), chainInfo(chatId, entry.ratchet, entry.tag), 32);
            counter = 0;
            skipped = {};
          } else {
            throw new Error('Ключ рэтчета уже удалён (нет ключа для этого получателя на этом устройстве)');
          }
        }
      } else {
        chain = unb64(stored.chain_key);
        counter = stored.counter;
        skipped = stored.skipped || {};
      }

      const skippedKey = skipped[String(entry.n)];
      if (skippedKey) {
        chain = unb64(skippedKey);
        delete skipped[String(entry.n)];
        counter = entry.n;
      } else if (!fresh && counter > entry.n) {
        const priv = await resolveOwnPrivateKey(sess, entry.tag, identityRecord, username);
        if (priv) {
          chain = await hkdf(await deriveSecret(priv, entry.ratchet), chainInfo(chatId, entry.ratchet, entry.tag), 32);
          for (let i = 0; i < entry.n; i++) {
            chain = await chainNext(chain);
          }
          rederivedPast = true;
        }
      } else {
        while (counter < entry.n) {
          if (Object.keys(skipped).length < MAX_SKIPPED_KEYS) skipped[String(counter)] = b64(chain);
          chain = await chainNext(chain);
          counter += 1;
        }
      }

      const aesKey = await hkdf(await chainMessageKey(chain), 'nt:v1:aes', 32);
      let plain;
      try {
        plain = DEC.decode(await aesDecrypt(aesKey, entry.iv, entry.ciphertext));
        rememberDecrypted(username, fields.ciphertext, plain, myUserId);
      } catch (e) {
        throw new Error('Сообщение не расшифровывается: ключ или данные повреждены (AES-GCM auth tag)');
      }

      if (!rederivedPast) {
        sess.in[senderKey] = {
          ratchet: entry.ratchet,
          tag: entry.tag,
          chain_key: b64(await chainNext(chain)),
          counter: entry.n + 1,
          skipped: skipped
        };
        if (sess.out) sess.out.needs_rotate = true;
        persistSession(username, chatId, sess);
      }
      return plain;
    });
  }

  // ── Управление identity-ключами (генерация / экспорт / импорт) ────────────
  async function ensureIdentity(username) {
    return await loadIdentity(username) || await createIdentity(username);
  }

  async function identityInfo(username) {
    const rec = identityRecords()[username];
    if (!rec || !rec.pub) return null;
    return {
      username: username,
      public_key: rec.pub,
      fingerprint: await fingerprint(rec.pub),
      created_at: rec.created_at || null,
      stored_on_device: true
    };
  }

  /** Новая keypar: старые ключи и ratchet-состояния этого пользователя удаляются. */
  async function regenerateIdentity(username) {
    const fresh = await createIdentity(username);
    const ratchets = ratchetRecords();
    const bucket = ratchets[username] || {};
    for (const chatId of Object.keys(bucket)) {
      const sess = bucket[chatId];
      if (sess && sess.out) {
        for (const prev of (sess.out.prev || [])) {
          archiveLostRatchet({ username: username, pub: prev.pub, priv_jwk: prev.priv_jwk });
        }
        archiveLostRatchet({ username: username, pub: sess.out.pub, priv_jwk: sess.out.priv_jwk });
      }
    }
    const records = identityRecords();
    if (records[username]) archiveLostRatchet({ username: username, pub: records[username].pub, priv_jwk: records[username].priv_jwk });
    delete ratchets[username];
    writeJson(RATCHET_STORE, ratchets);
    delete identityRecords()[username];
    const sentCache = readJson(SENT_CACHE_STORE, {});
    delete sentCache[username];
    writeJson(SENT_CACHE_STORE, sentCache);
    const decCache = readJson(DECRYPTED_CACHE_STORE, {});
    delete decCache[username];
    writeJson(DECRYPTED_CACHE_STORE, decCache);
    return { username: username, pub: fresh.pub, privJwk: fresh.privJwk, created_at: fresh.created_at };
  }

  function wipeIdentity(username) {
    const records = identityRecords();
    const rec = records[username];
    delete records[username];
    writeJson(IDENTITY_STORE, records);
    const ratchets = ratchetRecords();
    const bucket = ratchets[username] || {};
    for (const chatId of Object.keys(bucket)) {
      const sess = bucket[chatId];
      if (sess && sess.out) {
        for (const prev of (sess.out.prev || [])) {
          archiveLostRatchet({ username: username, pub: prev.pub, priv_jwk: prev.priv_jwk });
        }
        archiveLostRatchet({ username: username, pub: sess.out.pub, priv_jwk: sess.out.priv_jwk });
      }
    }
    if (rec) archiveLostRatchet({ username: username, pub: rec.pub, priv_jwk: rec.priv_jwk });
    delete ratchets[username];
    writeJson(RATCHET_STORE, ratchets);
    const sentCache = readJson(SENT_CACHE_STORE, {});
    delete sentCache[username];
    writeJson(SENT_CACHE_STORE, sentCache);
    const decCache = readJson(DECRYPTED_CACHE_STORE, {});
    delete decCache[username];
    writeJson(DECRYPTED_CACHE_STORE, decCache);
  }

  /** Локальный кэш собственных исходящих сообщений (plaintext только на устройстве). */
  function rememberSent(chatId, messageId, plaintext, username) {
    if (!messageId) return;
    const cache = readJson(SENT_CACHE_STORE, {});
    const bucket = cache[username] || {};
    const key = String(chatId);
    bucket[key] = bucket[key] || [];
    bucket[key].push({ id: Number(messageId), text: String(plaintext) });
    if (bucket[key].length > MAX_SENT_CACHE) bucket[key] = bucket[key].slice(-MAX_SENT_CACHE);
    cache[username] = bucket;
    writeJson(SENT_CACHE_STORE, cache);
  }

  function cachedSent(chatId, messageId, username) {
    const bucket = (readJson(SENT_CACHE_STORE, {})[username] || {})[String(chatId)] || [];
    const hit = bucket.find(e => Number(e.id) === Number(messageId));
    return hit ? hit.text : null;
  }

  /** Локальный кэш расшифрованных входящих сообщений (PFS-ключ уже сдвинут, повторное чтение из кэша). */
  function cacheKeyForCipher(ciphertext, myUserId = '') {
    if (!ciphertext) return '';
    const uPrefix = myUserId ? (String(myUserId) + ':') : '';
    return uPrefix + (ciphertext.length > 80
      ? (ciphertext.substring(0, 40) + '_' + ciphertext.slice(-40) + '_' + ciphertext.length)
      : ciphertext);
  }

  function rememberDecrypted(username, ciphertext, plaintext, myUserId = '') {
    if (!username || !ciphertext || plaintext === undefined || plaintext === null) return;
    try {
      const cache = readJson(DECRYPTED_CACHE_STORE, {});
      const bucket = cache[username] || {};
      const key = cacheKeyForCipher(ciphertext, myUserId);
      bucket[key] = String(plaintext);
      const keys = Object.keys(bucket);
      if (keys.length > MAX_DECRYPTED_CACHE) {
        delete bucket[keys[0]];
      }
      cache[username] = bucket;
      writeJson(DECRYPTED_CACHE_STORE, cache);
    } catch (e) { }
  }

  function cachedDecrypted(username, ciphertext, myUserId = '') {
    if (!username || !ciphertext) return null;
    try {
      const cache = readJson(DECRYPTED_CACHE_STORE, {});
      const bucket = cache[username] || {};
      const key = cacheKeyForCipher(ciphertext, myUserId);
      return bucket[key] !== undefined ? bucket[key] : null;
    } catch (e) {
      return null;
    }
  }

  /** Экспорт ключей: файл с паролем (PBKDF2-SHA256 210k итераций + AES-GCM) или без пароля. */
  async function exportIdentity(username, passphrase = '') {
    const rec = identityRecords()[username];
    if (!rec || !rec.priv_jwk) throw new Error('Ключи этого пользователя не найдены на устройстве');
    const payload = {
      schema: 'nextalk-e2e-keys-v1',
      username: username,
      algorithm: 'ECDH-P256 + HKDF-SHA256 + AES-GCM-256',
      public_key: rec.pub,
      private_key: rec.priv_jwk,
      created_at: rec.created_at || null,
      ratchets: ratchetRecords()[username] || {},
      sent_cache: readJson(SENT_CACHE_STORE, {})[username] || {},
      decrypted_cache: readJson(DECRYPTED_CACHE_STORE, {})[username] || {}
    };
    if (!passphrase) {
      return { schema: 'nextalk-e2e-keys-v1', encrypted: false, exported_at: new Date().toISOString(), keys: payload };
    }
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const pwKey = await subtle.importKey('raw', TXT.encode(String(passphrase)), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await subtle.deriveBits(
      { name: 'PBKDF2', salt: salt, iterations: 210000, hash: 'SHA-256' }, pwKey, 256
    ));
    const cipher = await aesEncrypt(bits, iv, TXT.encode(JSON.stringify(payload)));
    return {
      schema: 'nextalk-e2e-keys-v1',
      encrypted: true,
      kdf: 'PBKDF2-SHA256',
      iterations: 210000,
      salt: b64(salt),
      nonce: b64(iv),
      ciphertext: b64(cipher),
      exported_at: new Date().toISOString()
    };
  }

  async function importIdentity(file, passphrase = '') {
    if (!file || file.schema !== 'nextalk-e2e-keys-v1') throw new Error('Файл ключей NexTalk не распознан');
    let payload;
    if (file.encrypted) {
      if (!passphrase) throw new Error('Файл защищён паролем — введите пароль');
      const pwKey = await subtle.importKey('raw', TXT.encode(String(passphrase)), 'PBKDF2', false, ['deriveBits']);
      const bits = new Uint8Array(await subtle.deriveBits({
        name: 'PBKDF2', salt: unb64(file.salt), iterations: Number(file.iterations || 210000), hash: 'SHA-256'
      }, pwKey, 256));
      let decrypted;
      try {
        decrypted = DEC.decode(await aesDecrypt(bits, unb64(file.nonce), unb64(file.ciphertext)));
      } catch (e) {
        throw new Error('Неверный пароль или файл ключей повреждён');
      }
      payload = JSON.parse(decrypted);
    } else {
      payload = file.keys;
    }
    if (!payload || !payload.public_key || !payload.private_key) throw new Error('Файл ключей повреждён');
    if (!publicKeyMatchesPrivate(payload.public_key, payload.private_key)) {
      throw new Error('Приватный ключ из файла не соответствует публичному ключу');
    }
    const username = String(payload.username || '');
    if (!username) throw new Error('В файле ключей не указан пользователь');
    const records = identityRecords();
    records[username] = {
      pub: payload.public_key,
      priv_jwk: payload.private_key,
      created_at: payload.created_at || new Date().toISOString()
    };
    writeJson(IDENTITY_STORE, records);
    const ratchets = ratchetRecords();
    if (payload.ratchets && typeof payload.ratchets === 'object') {
      ratchets[username] = payload.ratchets;
    } else {
      delete ratchets[username];
    }
    writeJson(RATCHET_STORE, ratchets);
    mergeTransferredCaches(username, payload.sent_cache, payload.decrypted_cache);
    return { username: username, public_key: payload.public_key, fingerprint: await fingerprint(payload.public_key) };
  }

  function outgoingPublicKey(username, chatId) {
    const sess = sessionFor(username, chatId, false);
    return sess && sess.out ? sess.out.pub : null;
  }

  function sessionSummary(username, chatId) {
    const sess = sessionFor(username, chatId, false);
    if (!sess) return { chat_id: Number(chatId), state: 'нет сессии' };
    return {
      chat_id: Number(chatId),
      outgoing_ratchet: sess.out ? sess.out.pub : null,
      kept_previous_ratchets: sess.out ? (sess.out.prev || []).length : 0,
      outgoing_peers: sess.out ? Object.keys(sess.out.peers || {}).length : 0,
      incoming_senders: Object.keys(sess.in || {}).length
    };
  }

  function isEncrypted(str) {
    if (!str || typeof str !== 'string' || str.length < 80) return false;
    try {
      const raw = unb64(str.trim());
      const unpacked = unpackEnvelope(raw);
      return !!(unpacked && unpacked.entries && unpacked.entries.length > 0);
    } catch (e) {
      return false;
    }
  }

  async function decryptSafe(chatId, senderId, content, username, myUserId) {
    if (!isEncrypted(content)) {
      return { encrypted: false, plaintext: content, success: true };
    }
    try {
      const plain = await decrypt(chatId, senderId, { ciphertext: content.trim() }, username, myUserId);
      return { encrypted: true, plaintext: plain, success: true };
    } catch (err) {
      return { encrypted: true, plaintext: null, success: false, error: err.message };
    }
  }

  // ── Мультиаккаунтность на устройстве ─────────────────────────────────────
  // Все identity/ratchet-записи уже разделены по username. Здесь ведётся список
  // аккаунтов, чьи ключи хранятся на этом устройстве (для отображения/переключения).

  const ACCOUNTS_STORE = 'nt-e2e-accounts-v1';

  function listAccounts() {
    const ids = identityRecords();
    const stored = readJson(ACCOUNTS_STORE, []);
    const map = {};
    for (const a of Array.isArray(stored) ? stored : []) {
      if (a && a.username) map[a.username] = a;
    }
    for (const uname of Object.keys(ids)) {
      if (!ids[uname] || !ids[uname].pub) continue;
      if (!map[uname]) map[uname] = { username: uname };
      map[uname].public_key = ids[uname].pub;
      map[uname].created_at = map[uname].created_at || ids[uname].created_at || null;
    }
    return Object.values(map).sort((x, y) => String(x.username).localeCompare(String(y.username)));
  }

  function forgetAccountKeys(username) {
    wipeIdentity(username);
    const stored = readJson(ACCOUNTS_STORE, []).filter(a => a && a.username !== username);
    writeJson(ACCOUNTS_STORE, stored);
    try { storage().removeItem(KEYBOX_PREFIX + username); } catch (e) { }
  }

  // ── Передача ключей на новое устройство (по кнопке с авторизованного) ─────
  // Схема: новое устройство генерирует одноразовую ECDH-пару и публикует ephemeral
  // публичный ключ через auth-сервер (blob). Авторизованное устройство по кнопке
  // шифрует identity + ratchet-состояния AES-GCM на общем секрете и загружает бокс.
  // Приватные ключи в открытом виде не покидают устройство — только зашифрованный
  // бокс, который может расшифровать исключительно новое устройство (его ephemeral
  // приват никогда не передается). Бокс действует 15 минут и удаляется после получения.

  function xferKey(username) { return TRANSFER_PREFIX + username; }

  async function deriveTransferSecret(privJwk, peerPubB64) {
    const priv = await privateKeyFromJwk(privJwk);
    return await deriveSecret(priv, peerPubB64);
  }

  /** Новое устройство: создать запрос на получение ключей (одноразовая ECDH-пара). */
  async function beginKeyTransfer(username) {
    const keys = await newKeyPair();
    const material = {
      eph_priv_jwk: keys.privJwk,
      eph_pub: keys.pub,
      created_at: Date.now()
    };
    writeJson(xferKey(username), material);
    return { ephemeral_public_key: keys.pub };
  }

  function loadTransferMaterial(username) {
    const m = readJson(xferKey(username), null);
    if (!m || !m.eph_priv_jwk || !m.eph_pub) return null;
    if (Date.now() - Number(m.created_at || 0) > TRANSFER_TTL_MS) {
      try { storage().removeItem(xferKey(username)); } catch (e) { }
      return null;
    }
    return m;
  }

  function clearTransferMaterial(username) {
    try { storage().removeItem(xferKey(username)); } catch (e) { }
  }

  function mergeTransferredCaches(username, sentBucket, decBucket) {
    if (!username) return;
    if (sentBucket && typeof sentBucket === 'object') {
      const allSent = readJson(SENT_CACHE_STORE, {});
      const cur = allSent[username] || {};
      for (const cid of Object.keys(sentBucket)) {
        const incoming = Array.isArray(sentBucket[cid]) ? sentBucket[cid] : [];
        const existing = Array.isArray(cur[cid]) ? cur[cid] : [];
        const byId = new Map();
        for (const item of existing) {
          if (item && item.id != null) byId.set(Number(item.id), item);
        }
        for (const item of incoming) {
          if (item && item.id != null) byId.set(Number(item.id), item);
        }
        cur[cid] = Array.from(byId.values()).slice(-MAX_SENT_CACHE);
      }
      allSent[username] = cur;
      writeJson(SENT_CACHE_STORE, allSent);
    }
    if (decBucket && typeof decBucket === 'object') {
      const allDec = readJson(DECRYPTED_CACHE_STORE, {});
      const curDec = Object.assign({}, allDec[username] || {}, decBucket);
      const keys = Object.keys(curDec);
      if (keys.length > MAX_DECRYPTED_CACHE) {
        const excess = keys.length - MAX_DECRYPTED_CACHE;
        for (let i = 0; i < excess; i++) delete curDec[keys[i]];
      }
      allDec[username] = curDec;
      writeJson(DECRYPTED_CACHE_STORE, allDec);
    }
  }

  /**
   * Авторизованное устройство: собрать и зашифровать бокс ключей для нового устройства.
   * Общий секрет ECDH: наша ЭФЕМЕРНАЯ пара (не identity) × ephemeral-публич ключ получателя.
   */
  async function prepareKeyBox(username, peerEphemeralPubB64) {
    const rec = identityRecords()[username];
    if (!rec || !rec.pub || !rec.priv_jwk) throw new Error('Ключи этого пользователя не найдены на устройстве');

    const raw = unb64(peerEphemeralPubB64);
    if (raw.length !== 65 || raw[0] !== 0x04) throw new Error('Некорректный одноразовый ключ нового устройства');

    const rBucket = ratchetRecords()[username] || {};
    const lBucket = readJson(LOST_RATCHET_STORE, {})[username] || [];
    const sentBucket = readJson(SENT_CACHE_STORE, {})[username] || {};
    const decBucket = readJson(DECRYPTED_CACHE_STORE, {})[username] || {};

    const payload = {
      schema: 'nextalk-keybox-v1',
      username: username,
      public_key: rec.pub,
      private_key: rec.priv_jwk,
      created_at: rec.created_at || null,
      ratchets: rBucket,
      lost_ratchets: lBucket,
      sent_cache: sentBucket,
      decrypted_cache: decBucket,
      prepared_at: new Date().toISOString()
    };

    const senderEph = await newKeyPair();
    const secret = await deriveTransferSecret(senderEph.privJwk, peerEphemeralPubB64);
    const aesKey = await hkdf(secret, 'nt:keybox-v1', 32);
    const iv = randomBytes(12);
    const cipher = await aesEncrypt(aesKey, iv, TXT.encode(JSON.stringify(payload)));

    return {
      schema: 'nextalk-keybox-v1',
      eph_pub: senderEph.pub,
      nonce: b64(iv),
      ciphertext: b64(cipher)
    };
  }

  /**
   * Новое устройство: расшифровать полученный бокс своей ephemeral-парой и
   * установить ключи аккаунта локально. Возвращает публичный ключ аккаунта.
   */
  async function acceptKeyBox(box, usernameHint = '') {
    if (!box || box.schema !== 'nextalk-keybox-v1') throw new Error('Бокс ключей не распознан');
    const username = String(usernameHint || box.username || '');
    const material = loadTransferMaterial(username);
    if (!material) throw new Error('Запрос на передачу ключей истёк или отсутствует — начните заново');

    let plain;
    try {
      const secret = await deriveTransferSecret(material.eph_priv_jwk, box.eph_pub);
      const aesKey = await hkdf(secret, 'nt:keybox-v1', 32);
      plain = DEC.decode(await aesDecrypt(aesKey, unb64(box.nonce), unb64(box.ciphertext)));
    } catch (e) {
      throw new Error('Не удалось расшифровать бокс ключей (запрос устарел или данные повреждены)');
    }

    let payload;
    try { payload = JSON.parse(plain); } catch (e) { throw new Error('Бокс ключей повреждён'); }
    if (!payload || payload.schema !== 'nextalk-keybox-v1' || !payload.public_key || !payload.private_key) {
      throw new Error('Бокс ключей повреждён');
    }
    const uname = String(payload.username || username);
    if (!uname) throw new Error('В боксе не указан пользователь');
    if (!publicKeyMatchesPrivate(payload.public_key, payload.private_key)) {
      throw new Error('Приватный ключ из бокса не соответствует публичному');
    }

    // Установка identity
    const records = identityRecords();
    records[uname] = {
      pub: payload.public_key,
      priv_jwk: payload.private_key,
      created_at: payload.created_at || new Date().toISOString()
    };
    writeJson(IDENTITY_STORE, records);

    // Восстановление ratchet-сессий
    if (payload.ratchets && typeof payload.ratchets === 'object') {
      const all = ratchetRecords();
      all[uname] = payload.ratchets;
      writeJson(RATCHET_STORE, all);
    }
    // Архив утраченных ratchet-ключей
    if (Array.isArray(payload.lost_ratchets) && payload.lost_ratchets.length) {
      const lost = readJson(LOST_RATCHET_STORE, {});
      lost[uname] = payload.lost_ratchets;
      writeJson(LOST_RATCHET_STORE, lost);
    }

    // Кэш собственных исходящих и ранее расшифрованных сообщений
    mergeTransferredCaches(uname, payload.sent_cache, payload.decrypted_cache);

    clearTransferMaterial(uname);
    registerAccount(uname, payload.public_key);
    return { username: uname, public_key: payload.public_key, fingerprint: await fingerprint(payload.public_key) };
  }

  /** Локальный кэш keybox (для повторного скачивания/проверки тем же устройством). */
  function saveKeyBoxLocal(username, box) {
    try { writeJson(KEYBOX_PREFIX + username, box); } catch (e) { }
  }

  function loadKeyBoxLocal(username) {
    return readJson(KEYBOX_PREFIX + username, null);
  }

  function registerAccount(username, publicKey) {
    const stored = readJson(ACCOUNTS_STORE, []).filter(a => a && a.username !== username);
    stored.push({ username: username, public_key: publicKey || null, added_at: new Date().toISOString() });
    writeJson(ACCOUNTS_STORE, stored);
  }

  const api = {
    available: available,
    isFallbackMode: isFallbackMode,
    diagnose: diagnose,
    fingerprint: fingerprint,
    isEncrypted: isEncrypted,
    encrypt: encrypt,
    decrypt: decrypt,
    decryptSafe: decryptSafe,
    ensureIdentity: ensureIdentity,
    identityInfo: identityInfo,
    regenerateIdentity: regenerateIdentity,
    wipeIdentity: wipeIdentity,
    exportIdentity: exportIdentity,
    importIdentity: importIdentity,
    outgoingPublicKey: outgoingPublicKey,
    sessionSummary: sessionSummary,
    rememberSent: rememberSent,
    cachedSent: cachedSent,
    rememberDecrypted: rememberDecrypted,
    cachedDecrypted: cachedDecrypted,
    recoverLostRatchet: recoverLostRatchet,
    listAccounts: listAccounts,
    forgetAccountKeys: forgetAccountKeys,
    registerAccount: registerAccount,
    beginKeyTransfer: beginKeyTransfer,
    loadTransferMaterial: loadTransferMaterial,
    clearTransferMaterial: clearTransferMaterial,
    prepareKeyBox: prepareKeyBox,
    acceptKeyBox: acceptKeyBox,
    saveKeyBoxLocal: saveKeyBoxLocal,
    loadKeyBoxLocal: loadKeyBoxLocal,
    _createJsSubtleFallback: createJsSubtleFallback
  };

  globalScope.E2EE = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();