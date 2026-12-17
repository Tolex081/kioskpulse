// Renders the PWA PNG icons (apps/web/public/icon-192.png, icon-512.png) from the same geometry as
// apps/web/public/icon.svg, with no dependency: pixels by hand, PNG via node:zlib.
// Usage: node scripts/make-icons.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

type Rgb = [number, number, number];
const INDIGO: Rgb = [0x1e, 0x2a, 0x78];
const MARIGOLD: Rgb = [0xf2, 0xa9, 0x00];
const INK: Rgb = [0x11, 0x11, 0x11];
const VERMILION: Rgb = [0xc8, 0x32, 0x1a];

/** Colour at (x, y) in the 512-unit icon space (matches icon.svg). */
function colourAt(x: number, y: number): Rgb {
  const d = Math.hypot(x - 256, y - 256);
  if (d <= 58) return VERMILION;
  if (d <= 132) return INDIGO;
  const inOuter = x >= 48 && x <= 464 && y >= 48 && y <= 464;
  const inInner = x >= 64 && x <= 448 && y >= 64 && y <= 448;
  if (inInner) return MARIGOLD;
  if (inOuter) return INK;
  return INDIGO;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size: number): Buffer {
  const ss = 4; // 4x4 supersampling for smooth circle edges
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 3 + 1)] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const [cr, cg, cb] = colourAt(((px + (sx + 0.5) / ss) / size) * 512, ((py + (sy + 0.5) / ss) / size) * 512);
          r += cr; g += cg; b += cb;
        }
      }
      const o = py * (size * 3 + 1) + 1 + px * 3;
      raw[o] = Math.round(r / ss / ss);
      raw[o + 1] = Math.round(g / ss / ss);
      raw[o + 2] = Math.round(b / ss / ss);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const out = join(import.meta.dirname, '..', 'apps', 'web', 'public');
for (const size of [192, 512]) {
  writeFileSync(join(out, `icon-${size}.png`), png(size));
  console.log(`wrote apps/web/public/icon-${size}.png`);
}
