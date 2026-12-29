/**
 * Generates platform-native, supersampled anti-aliased icons matching `ui/public/icon.svg`:
 *
 * - Windows (`icon.ico`) & Linux/Tray (`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.png`):
 *   Full-bleed squircle (~98% canvas fill, zero artificial margin) with full Windows DPI sizes
 *   (16, 24, 32, 40, 48, 64, 128, 256) so Windows 10/11 taskbar, Start menu, Explorer, installer,
 *   and Linux GNOME/KDE docks render at full native size across every DPI scale.
 *
 * - macOS (`icon.icns`):
 *   Apple HIG safe-area optical sizing (~80.5% squircle inside 1024x1024 canvas, ~9.75% margin per
 *   side) with multi-resolution ICNS chunks (16..1024px) so macOS Dock & Finder align with native
 *   macOS rounded-square icons.
 * - macOS menu bar (`tray-template.png`): transparent V for system tinting at 22 pt.
 *
 * - Web & Public Site (`ui/public/`, `site/assets/`):
 *   Full-bleed `favicon.ico`, `icon-192.png`, `icon-256.png`, `icon-512.png`.
 */
import { deflateSync } from "node:zlib";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const DESKTOP_OUT = path.join(process.cwd(), "crates", "desktop", "icons");
const UI_OUT = path.join(process.cwd(), "ui", "public");
const SITE_OUT = path.join(process.cwd(), "site", "assets");
mkdirSync(DESKTOP_OUT, { recursive: true });
mkdirSync(UI_OUT, { recursive: true });

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crcBuf]);
}

type Pt = [number, number];

function pointInPoly(px: number, py: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function roundedRectSdf(
  x: number,
  y: number,
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  r: number,
): number {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

function lerp(a: number, b: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return a + (b - a) * clamped;
}

function linearGradT(
  x: number,
  y: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  return Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lenSq));
}

// Exact paths from ui/public/icon.svg in 32x32 coordinate space
const LEFT_ARM: Pt[] = [
  [6.2, 7.8],
  [11.1, 7.8],
  [15.1, 21.2],
  [12.5, 25.2],
];

const RIGHT_ARM: Pt[] = [
  [13.6, 25.2],
  [16.2, 21.2],
  [21.1, 7.8],
  [26.0, 7.8],
  [16.8, 25.2],
];

function sampleVerkLogo(u: number, v: number): [number, number, number, number] {
  // Full-bleed squircle filling 0.3..31.7 of the 32x32 artwork space (~98% canvas fill)
  const sdf = roundedRectSdf(u, v, 16, 16, 15.7, 15.7, 7.6);
  if (sdf > 0.35) {
    return [0, 0, 0, 0];
  }

  // Background gradient #1E2532 -> #0A0D14
  const bgT = linearGradT(u, v, 0, 0, 32, 32);
  let r = lerp(0x1e, 0x0a, bgT);
  let g = lerp(0x25, 0x0d, bgT);
  let b = lerp(0x32, 0x14, bgT);

  // Crisp optical border stroke (white top-left -> teal bottom-right)
  if (sdf >= -0.75 && sdf <= 0.35) {
    const bt = linearGradT(u, v, 0, 0, 32, 32);
    const br = lerp(255, 0x2d, bt);
    const bg = lerp(255, 0xd4, bt);
    const bb = lerp(255, 0xbf, bt);
    const alpha = lerp(0.36, 0.3, bt);
    r = lerp(r, br, alpha);
    g = lerp(g, bg, alpha);
    b = lerp(b, bb, alpha);
  }

  // Left bright titanium arm (#FFFFFF -> #CBD5E1)
  if (pointInPoly(u, v, LEFT_ARM)) {
    const t = linearGradT(u, v, 6, 6, 15, 26);
    r = lerp(0xff, 0xcb, t);
    g = lerp(0xff, 0xd5, t);
    b = lerp(0xff, 0xe1, t);
  }

  // Right vibrant teal-glow arm (#10B981 -> #14B8A6 -> #5EEAD4)
  if (pointInPoly(u, v, RIGHT_ARM)) {
    const t = linearGradT(u, v, 14, 26, 26, 6);
    if (t < 0.5) {
      const k = t * 2;
      r = lerp(0x10, 0x14, k);
      g = lerp(0xb9, 0xb8, k);
      b = lerp(0x81, 0xa6, k);
    } else {
      const k = (t - 0.5) * 2;
      r = lerp(0x14, 0x5e, k);
      g = lerp(0xb8, 0xea, k);
      b = lerp(0xa6, 0xd4, k);
    }
  }

  // Apex dot cx=15.0, cy=25.0, r=1.35 (#5EEAD4)
  if (Math.hypot(u - 15.0, v - 25.0) <= 1.35) {
    r = 0x5e;
    g = 0xea;
    b = 0xd4;
  }

  return [r, g, b, 1];
}

// Keep the two strokes distinct at menu-bar size without the Dock tile or accent dot.
function sampleMenuBarMark(u: number, v: number): [number, number, number, number] {
  const x = 16.1 + (u - 16) * 0.92;
  const y = 16.5 + (v - 16) * 0.92;
  const ink = pointInPoly(x + 0.4, y, LEFT_ARM) || pointInPoly(x - 0.4, y, RIGHT_ARM);
  return [0, 0, 0, ink ? 1 : 0];
}

/**
 * Renders the Verk icon at `size x size`.
 * `insetRatio` adds transparent padding on each side (0 for full-bleed Windows/Linux/Web;
 * ~0.0975 for macOS Big Sur+ Dock HIG safe area where the squircle occupies 824/1024).
 */
function makeIconPng(size: number, ssaa: number, insetRatio = 0, sample = sampleVerkLogo): Buffer {
  const rows: Buffer[] = [];
  const samples = ssaa * ssaa;
  const span = 1 - insetRatio * 2;

  for (let y = 0; y < size; y += 1) {
    const row = Buffer.alloc(1 + size * 4);
    row[0] = 0;
    for (let x = 0; x < size; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let sy = 0; sy < ssaa; sy += 1) {
        for (let sx = 0; sx < ssaa; sx += 1) {
          const nx = (x + (sx + 0.5) / ssaa) / size;
          const ny = (y + (sy + 0.5) / ssaa) / size;
          const u = ((nx - insetRatio) / span) * 32;
          const v = ((ny - insetRatio) / span) * 32;
          const [r, g, b, a] = sample(u, v);
          sr += r * a;
          sg += g * a;
          sb += b * a;
          sa += a;
        }
      }
      const off = 1 + x * 4;
      if (sa > 0) {
        row[off] = Math.round(sr / sa);
        row[off + 1] = Math.round(sg / sa);
        row[off + 2] = Math.round(sb / sa);
        row[off + 3] = Math.round((sa / samples) * 255);
      }
    }
    rows.push(row);
  }
  const raw = Buffer.concat(rows);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeMultiSizeIco(entries: Array<{ size: number; png: Buffer }>): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const dirs: Buffer[] = [];
  let offset = 6 + entries.length * 16;
  for (const e of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = e.size >= 256 ? 0 : e.size;
    dir[1] = e.size >= 256 ? 0 : e.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(e.png.length, 8);
    dir.writeUInt32LE(offset, 12);
    offset += e.png.length;
    dirs.push(dir);
  }

  return Buffer.concat([header, ...dirs, ...entries.map((e) => e.png)]);
}

function makeAppleIcns(chunks: Array<{ type: string; png: Buffer }>): Buffer {
  const parts: Buffer[] = [];
  let totalLen = 8;
  for (const c of chunks) {
    const hdr = Buffer.alloc(8);
    hdr.write(c.type, 0, 4, "ascii");
    hdr.writeUInt32BE(8 + c.png.length, 4);
    parts.push(hdr, c.png);
    totalLen += 8 + c.png.length;
  }
  const fileHdr = Buffer.alloc(8);
  fileHdr.write("icns", 0, 4, "ascii");
  fileHdr.writeUInt32BE(totalLen, 4);
  return Buffer.concat([fileHdr, ...parts]);
}

// 1. Full-bleed PNGs for Windows ICO, Linux launchers, Tauri tray/window, and Web/PWA
const png16 = makeIconPng(16, 8, 0);
const png24 = makeIconPng(24, 8, 0);
const png32 = makeIconPng(32, 8, 0);
const png40 = makeIconPng(40, 8, 0);
const png48 = makeIconPng(48, 8, 0);
const png64 = makeIconPng(64, 6, 0);
const png128 = makeIconPng(128, 4, 0);
const png192 = makeIconPng(192, 4, 0);
const png256 = makeIconPng(256, 4, 0);
const png512 = makeIconPng(512, 2, 0);

// Full multi-DPI Windows ICO (16..256px) — 32px first for Tauri window icon, 256px for HiDPI taskbar/Explorer
const ico = makeMultiSizeIco([
  { size: 32, png: png32 },
  { size: 16, png: png16 },
  { size: 24, png: png24 },
  { size: 40, png: png40 },
  { size: 48, png: png48 },
  { size: 64, png: png64 },
  { size: 128, png: png128 },
  { size: 256, png: png256 },
]);

// 2. macOS HIG safe-area ICNS (~9.75% margin per side -> 824/1024 squircle)
const MAC_INSET = 100 / 1024;
const icns = makeAppleIcns([
  { type: "icp4", png: makeIconPng(16, 6, MAC_INSET) },
  { type: "icp5", png: makeIconPng(32, 6, MAC_INSET) },
  { type: "icp6", png: makeIconPng(64, 4, MAC_INSET) },
  { type: "ic07", png: makeIconPng(128, 4, MAC_INSET) },
  { type: "ic08", png: makeIconPng(256, 3, MAC_INSET) },
  { type: "ic09", png: makeIconPng(512, 2, MAC_INSET) },
  { type: "ic10", png: makeIconPng(1024, 2, MAC_INSET) },
]);

// Write Tauri 2 desktop icons
writeFileSync(path.join(DESKTOP_OUT, "32x32.png"), png32);
writeFileSync(path.join(DESKTOP_OUT, "128x128.png"), png128);
writeFileSync(path.join(DESKTOP_OUT, "128x128@2x.png"), png256);
writeFileSync(path.join(DESKTOP_OUT, "icon.png"), png512);
writeFileSync(path.join(DESKTOP_OUT, "icon.ico"), ico);
writeFileSync(path.join(DESKTOP_OUT, "icon.icns"), icns);
writeFileSync(path.join(DESKTOP_OUT, "tray-template.png"), makeIconPng(44, 8, 0, sampleMenuBarMark));

// Write Vite UI web/taskbar icons
writeFileSync(path.join(UI_OUT, "icon-192.png"), png192);
writeFileSync(path.join(UI_OUT, "icon-256.png"), png256);
writeFileSync(path.join(UI_OUT, "icon-512.png"), png512);
writeFileSync(path.join(UI_OUT, "favicon.ico"), ico);

// Sync public site icons if site/assets exists
if (existsSync(SITE_OUT)) {
  writeFileSync(path.join(SITE_OUT, "icon-256.png"), png256);
  writeFileSync(path.join(SITE_OUT, "favicon.ico"), ico);
}

console.log(
  "Generated platform-native Verk icons: full-bleed Windows ICO (16..256px) + Linux/Web PNGs + Apple HIG macOS ICNS (16..1024px)!",
);
