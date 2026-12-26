'use strict';
// Builds a signed CRX3 from a folder, the way the Chrome Web Store serves one. Test helper only.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Minimal protobuf writers (varint + length-delimited)
function varint(n) { const b = []; do { let x = n & 127; n = Math.floor(n / 128); if (n) x |= 128; b.push(x); } while (n); return Buffer.from(b); }
const tagLen = (field, buf) => Buffer.concat([varint(field * 8 + 2), varint(buf.length), buf]);

// Store-method ZIP (no compression) of a directory tree.
function zipDir(dir) {
  const files = [];
  (function walk(d, base) { for (const name of fs.readdirSync(d)) { const f = path.join(d, name), rel = base ? `${base}/${name}` : name; if (fs.statSync(f).isDirectory()) walk(f, rel); else files.push([rel, fs.readFileSync(f)]); } })(dir, '');
  const locals = [], centrals = []; let offset = 0;
  for (const [name, data] of files) {
    const nb = Buffer.from(name), crc = zlib.crc32 ? zlib.crc32(data) : require('zlib').crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8); lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    locals.push(lh, nb, data);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nb);
    offset += lh.length + nb.length + data.length;
  }
  const local = Buffer.concat(locals), central = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(central.length, 12); eocd.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, eocd]);
}

function build(dir, out) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const crxId = crypto.createHash('sha256').update(spki).digest().subarray(0, 16);
  const zip = zipDir(dir);
  const signedData = tagLen(1, crxId); // SignedData { crx_id = 1 }
  const len = Buffer.alloc(4); len.writeUInt32LE(signedData.length);
  const sig = crypto.sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), len, signedData, zip]), privateKey);
  const proof = Buffer.concat([tagLen(1, spki), tagLen(2, sig)]); // AsymmetricKeyProof { public_key=1, signature=2 }
  const header = Buffer.concat([tagLen(2, proof), tagLen(10000, signedData)]); // sha256_with_rsa=2, signed_header_data=10000
  const head = Buffer.alloc(12); head.write('Cr24', 0, 'latin1'); head.writeUInt32LE(3, 4); head.writeUInt32LE(header.length, 8);
  fs.writeFileSync(out, Buffer.concat([head, header, zip]));
  const id = [...crxId].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('');
  return id;
}
if (require.main === module) console.log(build(process.argv[2], process.argv[3]));
module.exports = { build };
