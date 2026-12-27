const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZES = [16, 32, 48, 64, 128, 256];
const SS = 4;

function sdRoundRect(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - (hx - r);
  const qy = Math.abs(py - cy) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const polyline = [];
polyline.push([40, 16], [23, 16]);
for (let i = 1; i <= 12; i++) {
  const a = -Math.PI / 2 - (Math.PI / 2) * (i / 12);
  polyline.push([23 + 7 * Math.cos(a), 23 + 7 * Math.sin(a)]);
}
polyline.push([16, 41]);
for (let i = 1; i <= 12; i++) {
  const a = Math.PI - (Math.PI / 2) * (i / 12);
  polyline.push([23 + 7 * Math.cos(a), 41 + 7 * Math.sin(a)]);
}
polyline.push([40, 48]);

function distToSegment(px, py, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const wx = px - a[0], wy = py - a[1];
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (a[0] + t * vx), py - (a[1] + t * vy));
}
function distToPolyline(px, py) {
  let best = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const d = distToSegment(px, py, polyline[i], polyline[i + 1]);
    if (d < best) best = d;
  }
  return best;
}

function sample(u, v) {
  if (sdRoundRect(u, v, 32, 32, 32, 32, 15) > 0) return [0, 0, 0, 0];
  const t = Math.max(0, Math.min(1, (u + v) / 128));
  const bg = [Math.round(37 + (8 - 37) * t), Math.round(99 + (145 - 99) * t), Math.round(235 + (178 - 235) * t), 255];
  if (distToPolyline(u, v) <= 2.5) return [255, 255, 255, 255];
  if (Math.abs(u - 48) / 5 + Math.abs(v - 32) / 9 <= 1) return [165, 243, 252, 255];
  return bg;
}

function render(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = ((x + (sx + 0.5) / SS) / size) * 64;
          const v = ((y + (sy + 0.5) / SS) / size) * 64;
          const p = sample(u, v);
          r += p[0] * p[3]; g += p[1] * p[3]; b += p[2] * p[3]; a += p[3];
        }
      }
      const n = SS * SS, off = rowStart + 1 + x * 4;
      if (a > 0) {
        raw[off] = Math.round(r / a);
        raw[off + 1] = Math.round(g / a);
        raw[off + 2] = Math.round(b / a);
        raw[off + 3] = Math.round(a / n);
      }
    }
  }
  return encodePng(raw, size, size);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePng(raw, w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.join(__dirname, '..', 'public');
const pngs = SIZES.map((size) => ({ size, buf: render(size) }));
fs.writeFileSync(path.join(outDir, 'icon.png'), pngs.find((p) => p.size === 256).buf);

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
let offset = 6 + pngs.length * 16;
const dirs = [], datas = [];
for (const p of pngs) {
  const d = Buffer.alloc(16);
  const dim = p.size === 256 ? 0 : p.size;
  d.writeUInt8(dim, 0); d.writeUInt8(dim, 1);
  d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6);
  d.writeUInt32LE(p.buf.length, 8); d.writeUInt32LE(offset, 12);
  dirs.push(d); datas.push(p.buf);
  offset += p.buf.length;
}
fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([header, ...dirs, ...datas]));
console.log('Generated icon.png (256) and icon.ico (6 sizes)');
