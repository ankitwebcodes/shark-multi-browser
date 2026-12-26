'use strict';
// Reads Chrome extension packages (CRX3): checks the signature, then unpacks the files.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const MAX_TOTAL = 400e6, MAX_FILES = 20000;

// The few parts of the protobuf format that a CRX header uses
function fields(buf) {
  const out = []; let i = 0;
  const varint = () => { let v = 0, m = 1, b; do { if (i >= buf.length || m > 2 ** 49) throw new Error('bad header'); b = buf[i++]; v += (b & 127) * m; m *= 128; } while (b & 128); return v; };
  while (i < buf.length) {
    const tag = varint(), type = tag % 8, no = Math.floor(tag / 8);
    if (type === 0) varint(); else if (type === 1) i += 8; else if (type === 5) i += 4;
    else if (type === 2) { const n = varint(); if (i + n > buf.length) throw new Error('bad header'); out.push([no, buf.subarray(i, i + n)]); i += n; }
    else throw new Error('bad header');
  }
  return out;
}
const idOf = (hash) => [...hash.subarray(0, 16)].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('');

// Returns { id, key, zip }. Throws unless the package is signed by the key that its ID comes from.
function openCrx(buf) {
  if (buf.toString('latin1', 0, 4) !== 'Cr24' || buf.readUInt32LE(4) !== 3) throw new Error('This is not a Chrome extension package');
  const n = buf.readUInt32LE(8), zip = buf.subarray(12 + n), head = fields(buf.subarray(12, 12 + n));
  const signed = head.find(([no]) => no === 10000)?.[1];
  const idBytes = signed && fields(signed).find(([no]) => no === 1)?.[1];
  if (!idBytes || idBytes.length !== 16) throw new Error('The extension package has no ID');
  const len = Buffer.alloc(4); len.writeUInt32LE(signed.length);
  for (const [no, proof] of head) {
    if (no !== 2 && no !== 3) continue; // RSA and ECDSA proofs
    const p = Object.fromEntries(fields(proof));
    if (!p[1] || !p[2] || !crypto.createHash('sha256').update(p[1]).digest().subarray(0, 16).equals(idBytes)) continue;
    const v = crypto.createVerify('sha256');
    v.update('CRX3 SignedData\0'); v.update(len); v.update(signed); v.update(zip);
    if (v.verify({ key: p[1], format: 'der', type: 'spki' }, p[2])) return { id: idOf(idBytes), key: p[1].toString('base64'), zip };
  }
  throw new Error('The extension\'s signature is not valid');
}

function unzip(buf, dir) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('The extension package is damaged');
  const count = buf.readUInt16LE(e + 10); let at = buf.readUInt32LE(e + 16), total = 0;
  if (count > MAX_FILES) throw new Error('The extension has too many files');
  const root = path.resolve(dir);
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('The extension package is damaged');
    const method = buf.readUInt16LE(at + 10), packed = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24);
    const nl = buf.readUInt16LE(at + 28), xl = buf.readUInt16LE(at + 30), cl = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nl); at += 46 + nl + xl + cl;
    if (name.startsWith('_metadata/') || name.endsWith('/')) continue; // Chrome's own bookkeeping, and folders
    const file = path.resolve(root, name);
    if (name.includes('\\') || name.includes('\0') || !file.startsWith(root + path.sep)) throw new Error('The extension package has an unsafe file name');
    if ((total += size) > MAX_TOTAL) throw new Error('The extension is too large');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), raw = buf.subarray(start, start + packed);
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : null;
    if (!data || data.length !== size) throw new Error('The extension package is damaged');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data);
  }
}
module.exports = { openCrx, unzip };
