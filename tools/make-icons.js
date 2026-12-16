// アプリアイコン（PNG）を作るスクリプト。追加ライブラリ不要。
// 使い方：node tools/make-icons.js   → icons/ に icon-192.png, icon-512.png, maskable-512.png
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crcTable() {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
}
const CRC = crcTable();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 乱数（毎回同じ絵になるよう固定シード）
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// 512 基準の図形
const buildings = [];
for (let x = -10; x < 520;) {
  const w = 34 + Math.floor(rnd() * 46);
  const h = 70 + Math.floor(rnd() * 150);
  buildings.push({ x0: x, x1: x + w, top: 512 - h });
  x += w + 4;
}
const windows = [];
for (const b of buildings) {
  for (let y = b.top + 14; y < 500; y += 20) {
    for (let x = b.x0 + 8; x < b.x1 - 12; x += 14) {
      if (rnd() < 0.42) windows.push({ x0: x, x1: x + 6, y0: y, y1: y + 8, a: 0.55 + rnd() * 0.45 });
    }
  }
}
const stars = Array.from({ length: 26 }, () => ({ x: rnd() * 512, y: rnd() * 260, r: 1 + rnd() * 1.8 }));

const GOLD = [244, 185, 66];
function shade(x, y, safe) {
  // safe=true（マスカブル）は中身を少し小さく
  if (safe) { x = (x - 256) / 0.82 + 256; y = (y - 256) / 0.82 + 256; }
  const t = Math.min(1, Math.max(0, y / 512));
  let c = [11 + 20 * t, 16 + 26 * t, 32 + 52 * t];
  for (const s of stars) if ((x - s.x) ** 2 + (y - s.y) ** 2 < s.r * s.r) c = [220, 228, 255];
  // 三日月
  const inMoon = (x - 380) ** 2 + (y - 120) ** 2 < 46 ** 2 && (x - 398) ** 2 + (y - 106) ** 2 > 40 ** 2;
  if (inMoon) c = [250, 222, 150];
  // ビル
  for (const b of buildings) {
    if (x >= b.x0 && x < b.x1 && y >= b.top) {
      c = [6, 9, 20];
      for (const w of windows) {
        if (x >= w.x0 && x < w.x1 && y >= w.y0 && y < w.y1) c = GOLD.map((g, i) => g * w.a + c[i] * (1 - w.a));
      }
    }
  }
  // ピン
  const cx = 256, cy = 200, r = 82;
  const d = Math.hypot(x - cx, y - cy);
  // 円＋下向きの三角（円の接線でつなぐ）
  const tipY = 360;
  let inPin = d < r;
  if (!inPin && y > cy && y < tipY) {
    const half = r * (tipY - y) / (tipY - cy) * 1.0;
    inPin = Math.abs(x - cx) < half * 0.92;
  }
  if (inPin) {
    c = d < 32 ? [14, 20, 42] : [GOLD[0], GOLD[1] + (y < cy ? 15 : 0), GOLD[2]];
    if (d >= 32 && d < 34) c = [200, 150, 50];
  }
  return c;
}

function render(size, safe) {
  const ss = 3;
  const buf = Buffer.alloc(size * size * 4);
  const k = 512 / size;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = shade((px + (sx + 0.5) / ss) * k, (py + (sy + 0.5) / ss) * k, safe);
        r += c[0]; g += c[1]; b += c[2];
      }
      const i = (py * size + px) * 4;
      buf[i] = r / ss / ss; buf[i + 1] = g / ss / ss; buf[i + 2] = b / ss / ss; buf[i + 3] = 255;
    }
  }
  return png(size, buf);
}

const out = path.join(__dirname, '..', 'icons');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon-192.png'), render(192, false));
fs.writeFileSync(path.join(out, 'icon-512.png'), render(512, false));
fs.writeFileSync(path.join(out, 'maskable-512.png'), render(512, true));
console.log('icons written to', out);
