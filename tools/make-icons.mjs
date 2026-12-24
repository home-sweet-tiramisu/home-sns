// アイコンの PNG を作る。node tools/make-icons.mjs で icons/ に書き出す。依存なし。
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// 0〜1 の座標で色を決める：薄い緑の地に、水色の家
function color(x, y) {
  const bg = [220, 243, 220];
  const house = [120, 180, 225];
  const door = [250, 250, 247];
  // 屋根（三角）
  if (y >= 0.22 && y <= 0.48 && Math.abs(x - 0.5) <= (y - 0.22) * 1.25) return house;
  // 壁
  if (y > 0.48 && y <= 0.78 && x >= 0.26 && x <= 0.74) {
    if (x >= 0.44 && x <= 0.56 && y >= 0.6) return door;
    return house;
  }
  return bg;
}

function png(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = color((x + 0.5) / size, (y + 0.5) / size);
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8bit
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const out = new URL('../icons/', import.meta.url);
for (const s of [180, 192, 512]) writeFileSync(new URL(`icon-${s}.png`, out), png(s));
console.log('icons/icon-180.png icon-192.png icon-512.png');
