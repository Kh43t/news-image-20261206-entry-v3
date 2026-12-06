// THE SUNDAY WORLD — Sunday 6 December 2026
// A dense, date-checked illustrated broadsheet summing up the day's world
// news in one 1024x1024 image. Drawn procedurally from scratch with a
// truecolour framebuffer, a hand-made 5x7 bitmap font and a hand-written
// PNG encoder. Node 22, standard library only, no network, deterministic.
//
// Layout (top to bottom):
//   masthead / gold date-check ribbon / one big hero scene (Bitcoin crash)
//   / two lead stories (Fort Hood, Reko Diq) / 8 picture stories
//   / world map with numbered pins + 17 one-line briefs
//   / markets strip / sources footer. 28 dated stories in total.

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

const W = 1024;
const H = 1024;

type RGB = [number, number, number];

// ---------------------------------------------------------------------------
// Deterministic pseudo-random numbers (mulberry32). No Date, no Math.random.
// ---------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Cheap 2-D hash for grain: deterministic, no state.
function hash2(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// CRC-32 (PNG chunks) and the PNG encoder (truecolour RGB, per-row filter
// chosen by smallest absolute byte sum — deterministic).
// ---------------------------------------------------------------------------
const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function encodePNG(rgb: Uint8Array, width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2 = truecolour RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  const prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride);
    // Score the three filters; keep the smallest absolute-byte sum.
    const cands: Buffer[] = [];
    for (let f = 0; f <= 2; f++) {
      const filtered = Buffer.alloc(stride);
      for (let i = 0; i < stride; i++) {
        const left = i >= 3 ? row[i - 3] : 0;
        const up = prev[i];
        const v = f === 0 ? row[i] : f === 1 ? row[i] - left : row[i] - up;
        filtered[i] = v & 0xff;
      }
      cands.push(filtered);
    }
    let best = 0;
    let bestScore = Infinity;
    for (let f = 0; f <= 2; f++) {
      let s = 0;
      for (let i = 0; i < stride; i++) {
        const b = cands[f][i];
        s += b < 128 ? b : 256 - b;
      }
      if (s < bestScore) {
        bestScore = s;
        best = f;
      }
    }
    raw[y * (stride + 1)] = best;
    cands[best].copy(raw, y * (stride + 1) + 1);
    prev.set(row);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Framebuffer + drawing primitives
// ---------------------------------------------------------------------------
class Canvas {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h * 3);
  }
  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.px[i] = c[0];
    this.px[i + 1] = c[1];
    this.px[i + 2] = c[2];
  }
  get(x: number, y: number): RGB {
    const i = (y * this.w + x) * 3;
    return [this.px[i], this.px[i + 1], this.px[i + 2]];
  }
  fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(this.w, x + w);
    const y1 = Math.min(this.h, y + h);
    for (let yy = y0; yy < y1; yy++) {
      let i = (yy * this.w + x0) * 3;
      for (let xx = x0; xx < x1; xx++) {
        this.px[i] = c[0];
        this.px[i + 1] = c[1];
        this.px[i + 2] = c[2];
        i += 3;
      }
    }
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, t = 1): void {
    this.fillRect(x, y, w, t, c);
    this.fillRect(x, y + h - t, w, t, c);
    this.fillRect(x, y, t, h, c);
    this.fillRect(x + w - t, y, t, h, c);
  }
  // Vertical gradient: top colour -> bottom colour.
  vgrad(x: number, y: number, w: number, h: number, top: RGB, bot: RGB): void {
    for (let yy = 0; yy < h; yy++) {
      const f = h <= 1 ? 0 : yy / (h - 1);
      const c: RGB = [
        Math.round(top[0] + (bot[0] - top[0]) * f),
        Math.round(top[1] + (bot[1] - top[1]) * f),
        Math.round(top[2] + (bot[2] - top[2]) * f),
      ];
      this.fillRect(x, y + yy, w, 1, c);
    }
  }
  // Horizontal gradient: left colour -> right colour.
  hgrad(x: number, y: number, w: number, h: number, left: RGB, right: RGB): void {
    for (let xx = 0; xx < w; xx++) {
      const f = w <= 1 ? 0 : xx / (w - 1);
      const c: RGB = [
        Math.round(left[0] + (right[0] - left[0]) * f),
        Math.round(left[1] + (right[1] - left[1]) * f),
        Math.round(left[2] + (right[2] - left[2]) * f),
      ];
      this.fillRect(x + xx, y, 1, h, c);
    }
  }
  line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.set(x, y, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }
  // Thick line: draw parallel lines offset perpendicular.
  thickLine(x0: number, y0: number, x1: number, y1: number, t: number, c: RGB): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * (t / 2);
    const ny = (dx / len) * (t / 2);
    for (let k = -Math.floor(t / 2); k <= Math.floor(t / 2); k++) {
      this.line(
        Math.round(x0 + nx * (k / Math.max(1, t / 2))),
        Math.round(y0 + ny * (k / Math.max(1, t / 2))),
        Math.round(x1 + nx * (k / Math.max(1, t / 2))),
        Math.round(y1 + ny * (k / Math.max(1, t / 2))),
        c,
      );
    }
  }
  disc(cx: number, cy: number, r: number, c: RGB): void {
    for (let y = -r; y <= r; y++) {
      const half = Math.floor(Math.sqrt(r * r - y * y));
      this.fillRect(cx - half, cy + y, half * 2 + 1, 1, c);
    }
  }
  ring(cx: number, cy: number, r: number, t: number, c: RGB): void {
    for (let k = 0; k < t; k++) {
      const rr = r - k;
      for (let a = 0; a < 360; a += 1) {
        const rad = (a * Math.PI) / 180;
        this.set(Math.round(cx + rr * Math.cos(rad)), Math.round(cy + rr * Math.sin(rad)), c);
      }
    }
  }
  // Scanline polygon fill.
  poly(points: Array<[number, number]>, c: RGB): void {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of points) {
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    for (let y = Math.ceil(minY); y <= Math.floor(maxY); y++) {
      const xs: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const [x0, y0] = points[i];
        const [x1, y1] = points[(i + 1) % points.length];
        if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
          xs.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        this.fillRect(Math.ceil(xs[k]), y, Math.floor(xs[k + 1]) - Math.ceil(xs[k]) + 1, 1, c);
      }
    }
  }
  // Five-point star, outer radius r, inner radius r*0.45.
  star(cx: number, cy: number, r: number, c: RGB): void {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      pts.push([cx + rr * Math.cos(ang), cy + rr * Math.sin(ang)]);
    }
    this.poly(pts, c);
  }
  // Deterministic grain over a region: +/- amount on every channel.
  grain(x: number, y: number, w: number, h: number, amount: number): void {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const d = Math.round((hash2(xx, yy) - 0.5) * 2 * amount);
        const i = (yy * this.w + xx) * 3;
        this.px[i] = Math.max(0, Math.min(255, this.px[i] + d));
        this.px[i + 1] = Math.max(0, Math.min(255, this.px[i + 1] + d));
        this.px[i + 2] = Math.max(0, Math.min(255, this.px[i + 2] + d));
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 5x7 bitmap font, drawn from a hand-written table. Rows are 5-bit strings.
// ---------------------------------------------------------------------------
const GLYPHS: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  '"': ["01010", "01010", "01010", "00000", "00000", "00000", "00000"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  "*": ["00000", "10101", "01110", "11111", "01110", "10101", "00000"],
  "#": ["01010", "01010", "11111", "01010", "11111", "01010", "01010"],
  _: ["00000", "00000", "00000", "00000", "00000", "00000", "11111"],
  "<": ["00010", "00100", "01000", "10000", "01000", "00100", "00010"],
  ">": ["01000", "00100", "00010", "00001", "00010", "00100", "01000"],
  "@": ["01110", "10001", "10111", "10101", "10110", "10000", "01110"],
  "[": ["01110", "01000", "01000", "01000", "01000", "01000", "01110"],
  "]": ["01110", "00010", "00010", "00010", "00010", "00010", "01110"],
  "^": ["00100", "01010", "10001", "00000", "00000", "00000", "00000"],
  "~": ["00000", "00000", "01001", "10110", "00000", "00000", "00000"],
  "|": ["00100", "00100", "00100", "00100", "00100", "00100", "00100"],
  "\u2022": ["00000", "00100", "01110", "01110", "01110", "00100", "00000"],
};

const CHAR_ADV = 6; // 5 px glyph + 1 px gap, before scaling

function textWidth(s: string, scale: number): number {
  return s.length * CHAR_ADV * scale - scale;
}

function drawGlyph(cv: Canvas, ch: string, x: number, y: number, scale: number, c: RGB): void {
  const g = GLYPHS[ch];
  if (!g) return;
  for (let r = 0; r < 7; r++) {
    const row = g[r];
    for (let col = 0; col < 5; col++) {
      if (row[col] === "1") {
        cv.fillRect(x + col * scale, y + r * scale, scale, scale, c);
      }
    }
  }
}

// Draw text; uppercases automatically (the font is capitals-only). The
// Bitcoin sign is drawn as a B with two vertical strokes through it.
function drawText(cv: Canvas, s: string, x: number, y: number, scale: number, c: RGB): number {
  const up = s.toUpperCase();
  let cx = x;
  for (const ch0 of up) {
    const ch = ch0 === "\u2013" || ch0 === "\u2014" ? "-" : ch0 === "\u2019" ? "'" : ch0;
    if (ch === "\u20bf") {
      drawGlyph(cv, "B", cx, y, scale, c);
      const bx = cx + 1 * scale;
      cv.fillRect(bx, y - scale, scale, 9 * scale, c);
      cv.fillRect(bx + 3 * scale, y - scale, scale, 9 * scale, c);
    } else {
      drawGlyph(cv, ch, cx, y, scale, c);
    }
    cx += CHAR_ADV * scale;
  }
  return cx - x - scale;
}

function drawTextCentered(cv: Canvas, s: string, cx: number, y: number, scale: number, c: RGB): void {
  const w = textWidth(s.toUpperCase(), scale);
  drawText(cv, s, cx - Math.floor(w / 2), y, scale, c);
}

// Word-wrap a string into lines that fit maxWidth (at the given scale).
function wrapText(s: string, maxWidth: number, scale: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur === "" ? w : cur + " " + w;
    if (textWidth(trial, scale) <= maxWidth || cur === "") {
      cur = trial;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

const INK: RGB = [16, 16, 24];
const PAPER: RGB = [250, 246, 232];
const GOLD: RGB = [201, 162, 39];
const GOLD_LT: RGB = [232, 196, 82];
const RED: RGB = [178, 24, 24];
const RED_DK: RGB = [122, 12, 12];

// Hero: the Bitcoin crash — dusk sky, falling gold coin, plunging red
// candlesticks, city skyline. Drawn inside (x, y, w, h); the headline band
// is drawn separately by the layout code.
function drawHero(cv: Canvas, x: number, y: number, w: number, h: number): void {
  // Dusk sky in bands: indigo -> violet -> orange -> ember red.
  const bands: Array<[number, RGB, RGB]> = [
    [0.0, [22, 14, 58], [52, 24, 88]],
    [0.38, [52, 24, 88], [150, 52, 78]],
    [0.62, [150, 52, 78], [255, 122, 47]],
    [0.82, [255, 122, 47], [146, 28, 22]],
  ];
  for (let i = 0; i < bands.length; i++) {
    const y0 = y + Math.floor(bands[i][0] * h);
    const y1 = i + 1 < bands.length ? y + Math.floor(bands[i + 1][0] * h) : y + h;
    cv.vgrad(x, y0, w, y1 - y0, bands[i][1], bands[i][2]);
  }
  // Stars in the upper sky.
  const rnd = mulberry32(60612);
  for (let i = 0; i < 90; i++) {
    const sx = x + Math.floor(rnd() * w);
    const sy = y + Math.floor(rnd() * h * 0.42);
    const b = 140 + Math.floor(rnd() * 115);
    cv.set(sx, sy, [b, b, Math.min(255, b + 20)]);
    if (rnd() > 0.7) cv.set(sx + 1, sy, [b, b, b]);
  }
  // Low pale moon, top right.
  cv.disc(x + w - 130, y + 52, 30, [238, 228, 200]);
  cv.ring(x + w - 130, y + 52, 36, 2, [238, 228, 200]);
  cv.disc(x + w - 142, y + 44, 7, [210, 198, 170]);
  cv.disc(x + w - 118, y + 62, 5, [210, 198, 170]);

  // Candlestick chart plunging across the right two-thirds.
  const chartX0 = x + Math.floor(w * 0.52);
  const chartX1 = x + w - 26;
  const chartY0 = y + 18;
  const chartY1 = y + h - 78;
  const n = 14;
  const step = (chartX1 - chartX0) / n;
  // Faint grid.
  for (let gy = 0; gy < 5; gy++) {
    const gyY = chartY0 + Math.floor(((chartY1 - chartY0) / 4) * gy);
    for (let gx = chartX0; gx < chartX1; gx += 6) cv.set(gx, gyY, [255, 255, 255]);
  }
  let prevClose = chartY0 + 26;
  for (let i = 0; i < n; i++) {
    const cx0 = chartX0 + Math.floor(i * step) + 3;
    const cw = Math.max(5, Math.floor(step) - 7);
    const drop = 8 + Math.floor(rnd() * 16);
    const open = prevClose;
    const close = Math.min(chartY1 - 8, open + drop);
    const high = open - 4 - Math.floor(rnd() * 8);
    const low = close + 3 + Math.floor(rnd() * 7);
    const red = i % 5 !== 4; // mostly red candles, a rare green bounce
    const body: RGB = red ? [214, 32, 32] : [46, 160, 90];
    const wick: RGB = red ? [255, 90, 70] : [120, 220, 150];
    cv.fillRect(cx0 + Math.floor(cw / 2), high, 2, low - high, wick);
    cv.fillRect(cx0, Math.min(open, close), cw, Math.max(4, Math.abs(close - open)), body);
    prevClose = close;
  }
  // Big red down arrow over the chart.
  const ax = chartX1 - 118;
  const ay = chartY0 + 8;
  cv.poly(
    [
      [ax, ay],
      [ax + 64, ay],
      [ax + 64, ay + 26],
      [ax + 92, ay + 26],
      [ax + 32, ay + 78],
      [ax - 28, ay + 26],
      [ax, ay + 26],
    ],
    [226, 30, 30],
  );
  cv.poly(
    [
      [ax + 4, ay + 4],
      [ax + 60, ay + 4],
      [ax + 60, ay + 22],
      [ax + 84, ay + 22],
      [ax + 32, ay + 68],
      [ax - 20, ay + 22],
      [ax + 4, ay + 22],
    ],
    [255, 88, 66],
  );

  // The falling coin: concentric gold discs, a bold B, motion streaks.
  const coinCx = x + 218;
  const coinCy = y + 118;
  const coinR = 74;
  for (let r = coinR; r > 0; r -= 2) {
    const f = r / coinR;
    const c: RGB = [
      Math.round(120 + 135 * (1 - f)),
      Math.round(82 + 110 * (1 - f)),
      Math.round(18 + 40 * (1 - f)),
    ];
    cv.disc(coinCx, coinCy, r, c);
  }
  cv.ring(coinCx, coinCy, coinR - 2, 3, [255, 214, 120]);
  cv.ring(coinCx, coinCy, coinR - 12, 2, [170, 116, 20]);
  // Motion streaks behind the coin (upper right).
  for (let i = 0; i < 7; i++) {
    const sx = coinCx + 60 + i * 14;
    const sy = coinCy - 66 + i * 10;
    cv.thickLine(sx, sy, sx + 52, sy - 26, 3, [255, 200, 120]);
  }
  // The B of Bitcoin, scale 7, in deep bronze, with two strokes.
  drawText(cv, "B", coinCx - 26, coinCy - 26, 7, [96, 58, 8]);
  cv.fillRect(coinCx - 34, coinCy - 34, 5, 68, [96, 58, 8]);
  cv.fillRect(coinCx - 12, coinCy - 34, 5, 68, [96, 58, 8]);

  // City skyline along the bottom of the scene.
  const baseY = y + h;
  const skyRnd = mulberry32(1206);
  let bx = x;
  while (bx < x + w) {
    const bw = 26 + Math.floor(skyRnd() * 44);
    const bh = 26 + Math.floor(skyRnd() * 62);
    cv.fillRect(bx, baseY - bh, bw, bh, [14, 12, 30]);
    // Lit windows.
    for (let wy = baseY - bh + 6; wy < baseY - 6; wy += 11) {
      for (let wx = bx + 5; wx < bx + bw - 5; wx += 10) {
        if (skyRnd() > 0.55) {
          const warm: RGB = skyRnd() > 0.5 ? [255, 196, 90] : [150, 200, 255];
          cv.fillRect(wx, wy, 4, 5, warm);
        }
      }
    }
    // Roof antenna on some towers.
    if (skyRnd() > 0.6) {
      cv.fillRect(bx + Math.floor(bw / 2), baseY - bh - 14, 2, 14, [14, 12, 30]);
      cv.disc(bx + Math.floor(bw / 2) + 1, baseY - bh - 15, 2, [255, 80, 60]);
    }
    bx += bw + 2;
  }
  // Ember glow strip just above the skyline.
  cv.hgrad(x, baseY - 8, w, 8, [255, 122, 47], [146, 28, 22]);
  cv.grain(x, y, w, h, 7);
}

// Lead scene: Fort Hood at dusk — flag, sun, parade ground.
function drawFortHoodScene(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [250, 170, 80], [120, 50, 60]);
  cv.disc(x + Math.floor(w * 0.78), y + Math.floor(h * 0.3), 16, [255, 232, 170]);
  cv.fillRect(x, y + Math.floor(h * 0.68), w, h - Math.floor(h * 0.68), [74, 52, 36]);
  // Flag pole and US flag.
  const px = x + 22;
  cv.fillRect(px, y + 10, 3, Math.floor(h * 0.68), [40, 30, 20]);
  const fw = Math.floor(w * 0.42);
  const fh = Math.floor(h * 0.34);
  for (let s = 0; s < 7; s++) {
    cv.fillRect(px + 3, y + 10 + Math.floor((s * fh) / 7), fw, Math.ceil(fh / 7), s % 2 === 0 ? [178, 34, 34] : [240, 240, 235]);
  }
  cv.fillRect(px + 3, y + 10, Math.floor(fw * 0.45), Math.floor(fh * 0.55), [30, 50, 110]);
  const rnd = mulberry32(5513);
  for (let i = 0; i < 12; i++) {
    cv.set(px + 6 + Math.floor(rnd() * (fw * 0.45 - 8)), y + 13 + Math.floor(rnd() * (fh * 0.55 - 6)), [255, 255, 255]);
  }
  // Fence posts and a barracks silhouette.
  cv.fillRect(x + Math.floor(w * 0.62), y + Math.floor(h * 0.52), w - Math.floor(w * 0.62), Math.floor(h * 0.16), [52, 38, 28]);
  for (let i = 0; i < 5; i++) {
    cv.fillRect(x + Math.floor(w * 0.62) + 6 + i * 14, y + Math.floor(h * 0.52) - 8, 3, 8, [52, 38, 28]);
  }
  cv.grain(x, y, w, h, 6);
}

// Lead scene: Reko Diq mine at night — headframe, explosion glow, dust.
function drawRekoDiqScene(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [12, 18, 44], [40, 26, 20]);
  const rnd = mulberry32(2906);
  for (let i = 0; i < 26; i++) {
    cv.set(x + Math.floor(rnd() * w), y + Math.floor(rnd() * h * 0.4), [220, 220, 240]);
  }
  // Explosion glow, right side.
  const gx = x + Math.floor(w * 0.74);
  const gy = y + Math.floor(h * 0.52);
  for (let r = 46; r > 0; r -= 3) {
    const f = r / 46;
    cv.disc(gx, gy, r, [Math.round(255 - 60 * f), Math.round(120 + 80 * (1 - f)), 30]);
  }
  cv.disc(gx, gy, 10, [255, 240, 180]);
  // Mine headframe tower, left.
  const tx = x + 26;
  cv.fillRect(tx, y + 12, 6, Math.floor(h * 0.62), [16, 14, 22]);
  cv.fillRect(tx + 34, y + 12, 6, Math.floor(h * 0.62), [16, 14, 22]);
  cv.line(tx, y + 12, tx + 40, y + Math.floor(h * 0.62), [16, 14, 22]);
  cv.line(tx + 40, y + 12, tx, y + Math.floor(h * 0.62), [16, 14, 22]);
  cv.fillRect(tx - 6, y + 6, 52, 8, [16, 14, 22]);
  cv.line(tx + 20, y + 14, tx + 20, y + 2, [16, 14, 22]);
  // Ground, dust clouds, truck headlights.
  cv.fillRect(x, y + Math.floor(h * 0.74), w, h - Math.floor(h * 0.74), [58, 44, 28]);
  cv.disc(x + Math.floor(w * 0.5), y + Math.floor(h * 0.72), 12, [150, 130, 100]);
  cv.disc(x + Math.floor(w * 0.58), y + Math.floor(h * 0.78), 9, [130, 112, 86]);
  cv.fillRect(x + 12, y + Math.floor(h * 0.8), 26, 8, [30, 26, 20]);
  cv.disc(x + 16, y + Math.floor(h * 0.8), 3, [255, 240, 160]);
  cv.disc(x + 34, y + Math.floor(h * 0.8), 3, [255, 240, 160]);
  cv.grain(x, y, w, h, 6);
}

// ---------------------------------------------------------------------------
// Picture-story mini scenes (each drawn in a w x h box)
// ---------------------------------------------------------------------------
function drawTunnelFire(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [30, 16, 12], [90, 30, 10]);
  // Tunnel mouth: black arch (radius kept small — the scene is short).
  cv.fillRect(x + Math.floor(w * 0.3), y + Math.floor(h * 0.45), Math.floor(w * 0.4), Math.floor(h * 0.55), [8, 6, 6]);
  cv.disc(x + Math.floor(w * 0.5), y + Math.floor(h * 0.45), 24, [8, 6, 6]);
  // Flames licking out of the mouth.
  const flames: Array<[number, number, number, RGB]> = [
    [0.34, 0.86, 16, [255, 200, 60]],
    [0.48, 0.8, 20, [255, 140, 30]],
    [0.62, 0.88, 14, [255, 200, 60]],
    [0.55, 0.7, 12, [255, 90, 20]],
  ];
  for (const [fx, fy, fr, fc] of flames) {
    cv.poly(
      [
        [x + fx * w - fr, y + fy * h],
        [x + fx * w, y + fy * h - fr * 1.6],
        [x + fx * w + fr, y + fy * h],
      ],
      fc,
    );
  }
  // Smoke.
  cv.disc(x + Math.floor(w * 0.5), y + Math.floor(h * 0.16), 10, [120, 116, 110]);
  cv.disc(x + Math.floor(w * 0.58), y + Math.floor(h * 0.08), 8, [140, 136, 130]);
  // Road.
  cv.fillRect(x, y + h - 8, w, 8, [50, 48, 46]);
  cv.fillRect(x + Math.floor(w * 0.1), y + h - 5, 18, 2, [240, 220, 90]);
  cv.fillRect(x + Math.floor(w * 0.55), y + h - 5, 18, 2, [240, 220, 90]);
}

function drawF16(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [120, 180, 225], [210, 225, 240]);
  cv.disc(x + Math.floor(w * 0.82), y + Math.floor(h * 0.24), 11, [255, 244, 200]);
  // Sea.
  cv.fillRect(x, y + Math.floor(h * 0.66), w, h - Math.floor(h * 0.66), [24, 80, 140]);
  for (let i = 0; i < 4; i++) {
    const wy = y + Math.floor(h * 0.7) + i * 6;
    for (let wx = x + 6; wx < x + w - 10; wx += 22) {
      cv.fillRect(wx, wy, 12, 2, [200, 225, 245]);
    }
  }
  // Jet: fuselage + swept wings + tail, banking down.
  const jx = x + Math.floor(w * 0.42);
  const jy = y + Math.floor(h * 0.42);
  const jet: RGB = [88, 96, 110];
  cv.poly(
    [
      [jx - 52, jy + 6],
      [jx + 46, jy - 8],
      [jx + 58, jy - 2],
      [jx + 30, jy + 8],
      [jx - 40, jy + 14],
    ],
    jet,
  );
  cv.poly(
    [
      [jx - 6, jy - 2],
      [jx + 22, jy - 30],
      [jx + 34, jy - 28],
      [jx + 12, jy + 2],
    ],
    [70, 78, 92],
  );
  cv.poly(
    [
      [jx - 30, jy + 10],
      [jx - 44, jy + 30],
      [jx - 34, jy + 30],
      [jx - 14, jy + 12],
    ],
    [70, 78, 92],
  );
  cv.disc(jx + 34, jy - 4, 4, [170, 210, 235]);
  // Contrail.
  cv.thickLine(jx - 52, jy + 6, jx - 96, jy + 16, 2, [255, 255, 255]);
}

function drawHouthi(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [250, 190, 110], [210, 130, 60]);
  cv.disc(x + Math.floor(w * 0.85), y + Math.floor(h * 0.26), 13, [255, 240, 190]);
  // City skyline.
  const rnd = mulberry32(624);
  let bx = x;
  const baseY = y + Math.floor(h * 0.82);
  while (bx < x + w) {
    const bw = 14 + Math.floor(rnd() * 20);
    const bh = 10 + Math.floor(rnd() * 22);
    cv.fillRect(bx, baseY - bh, bw, bh, [60, 40, 30]);
    bx += bw + 2;
  }
  cv.fillRect(x, baseY, w, h - Math.floor(h * 0.82), [170, 120, 60]);
  // Missile arc with flame.
  const mx0 = x + Math.floor(w * 0.12);
  const my0 = y + Math.floor(h * 0.78);
  const mx1 = x + Math.floor(w * 0.62);
  const my1 = y + Math.floor(h * 0.2);
  for (let t = 0; t <= 20; t++) {
    const f = t / 20;
    const px = mx0 + (mx1 - mx0) * f;
    const py = my0 + (my1 - my0) * f - Math.sin(f * Math.PI) * h * 0.28;
    cv.disc(Math.round(px), Math.round(py), 2, [255, 255, 255]);
  }
  cv.poly(
    [
      [mx1 - 4, my1 + 2],
      [mx1 + 10, my1 - 6],
      [mx1 + 4, my1 + 10],
    ],
    [40, 40, 44],
  );
  cv.disc(mx1 - 6, my1 + 4, 5, [255, 150, 40]);
}

function drawUkraine(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h * 0.55, [70, 130, 200], [150, 190, 235]);
  cv.disc(x + Math.floor(w * 0.8), y + Math.floor(h * 0.2), 12, [255, 240, 180]);
  // Wheat field.
  cv.fillRect(x, y + Math.floor(h * 0.55), w, h - Math.floor(h * 0.55), [214, 168, 52]);
  const rnd = mulberry32(700);
  for (let i = 0; i < 60; i++) {
    const wx = x + Math.floor(rnd() * w);
    const wy = y + Math.floor(h * 0.55) + Math.floor(rnd() * (h * 0.45));
    cv.line(wx, wy, wx + 2, wy - 8, [160, 118, 30]);
    cv.set(wx + 1, wy - 9, [240, 200, 80]);
  }
  // Smoke column on the horizon.
  cv.disc(x + Math.floor(w * 0.24), y + Math.floor(h * 0.4), 9, [90, 88, 86]);
  cv.disc(x + Math.floor(w * 0.26), y + Math.floor(h * 0.28), 7, [110, 108, 106]);
  cv.disc(x + Math.floor(w * 0.22), y + Math.floor(h * 0.18), 6, [130, 128, 126]);
}

function drawWaltz(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [24, 48, 96], [16, 32, 66]);
  // Seal circle behind the podium.
  cv.disc(x + Math.floor(w * 0.5), y + Math.floor(h * 0.34), 20, [201, 162, 39]);
  cv.ring(x + Math.floor(w * 0.5), y + Math.floor(h * 0.34), 16, 2, [250, 246, 232]);
  cv.star(x + Math.floor(w * 0.5), y + Math.floor(h * 0.34), 9, [250, 246, 232]);
  // Podium.
  cv.poly(
    [
      [x + Math.floor(w * 0.3), y + Math.floor(h * 0.55)],
      [x + Math.floor(w * 0.7), y + Math.floor(h * 0.55)],
      [x + Math.floor(w * 0.76), y + h],
      [x + Math.floor(w * 0.24), y + h],
    ],
    [70, 52, 36],
  );
  cv.fillRect(x + Math.floor(w * 0.28), y + Math.floor(h * 0.55), Math.floor(w * 0.44), 5, [96, 72, 48]);
  // Two microphones.
  cv.line(x + Math.floor(w * 0.42), y + Math.floor(h * 0.55), x + Math.floor(w * 0.4), y + Math.floor(h * 0.34), [200, 200, 200]);
  cv.line(x + Math.floor(w * 0.58), y + Math.floor(h * 0.55), x + Math.floor(w * 0.6), y + Math.floor(h * 0.34), [200, 200, 200]);
  cv.disc(x + Math.floor(w * 0.4), y + Math.floor(h * 0.32), 4, [40, 40, 40]);
  cv.disc(x + Math.floor(w * 0.6), y + Math.floor(h * 0.32), 4, [40, 40, 40]);
  // Flags at the sides.
  cv.fillRect(x + 8, y + 8, 3, Math.floor(h * 0.6), [200, 200, 200]);
  cv.fillRect(x + 11, y + 10, 16, 22, [178, 34, 34]);
  cv.fillRect(x + w - 27, y + 8, 3, Math.floor(h * 0.6), [200, 200, 200]);
  cv.fillRect(x + w - 24, y + 10, 16, 22, [30, 50, 110]);
}

function drawManUtd(cv: Canvas, x: number, y: number, w: number, h: number): void {
  // Crowd strip.
  cv.fillRect(x, y, w, Math.floor(h * 0.22), [40, 40, 56]);
  const rnd = mulberry32(3101);
  for (let i = 0; i < 46; i++) {
    const cols: RGB[] = [[220, 60, 60], [240, 240, 240], [60, 90, 200], [240, 200, 60]];
    cv.disc(x + 4 + Math.floor(rnd() * (w - 8)), y + 3 + Math.floor(rnd() * (h * 0.22 - 6)), 3, cols[i % 4]);
  }
  // Pitch.
  cv.vgrad(x, y + Math.floor(h * 0.22), w, h - Math.floor(h * 0.22), [46, 140, 70], [30, 110, 52]);
  cv.fillRect(x, y + Math.floor(h * 0.55), w, 2, [255, 255, 255]);
  cv.line(x + Math.floor(w * 0.2), y + Math.floor(h * 0.55), x + Math.floor(w * 0.32), y + h, [255, 255, 255]);
  cv.line(x + Math.floor(w * 0.8), y + Math.floor(h * 0.55), x + Math.floor(w * 0.68), y + h, [255, 255, 255]);
  // Goal.
  cv.fillRect(x + Math.floor(w * 0.62), y + Math.floor(h * 0.3), 4, Math.floor(h * 0.34), [255, 255, 255]);
  cv.fillRect(x + Math.floor(w * 0.62), y + Math.floor(h * 0.3), Math.floor(w * 0.24), 4, [255, 255, 255]);
  cv.fillRect(x + Math.floor(w * 0.86), y + Math.floor(h * 0.3), 4, Math.floor(h * 0.34), [255, 255, 255]);
  // Ball.
  cv.disc(x + Math.floor(w * 0.42), y + Math.floor(h * 0.78), 9, [245, 245, 245]);
  cv.disc(x + Math.floor(w * 0.42) - 3, y + Math.floor(h * 0.78) - 3, 3, [30, 30, 30]);
  cv.disc(x + Math.floor(w * 0.42) + 4, y + Math.floor(h * 0.78) + 3, 2, [30, 30, 30]);
  // Red player.
  cv.disc(x + Math.floor(w * 0.2), y + Math.floor(h * 0.66), 6, [200, 30, 30]);
  cv.fillRect(x + Math.floor(w * 0.2) - 4, y + Math.floor(h * 0.66) + 5, 8, 12, [200, 30, 30]);
}

function drawWorldCup(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [40, 130, 70], [24, 96, 50]);
  // Centre circle and lines.
  cv.ring(x + Math.floor(w * 0.5), y + Math.floor(h * 0.55), 18, 2, [255, 255, 255]);
  cv.fillRect(x, y + Math.floor(h * 0.55), w, 2, [255, 255, 255]);
  // Two flags on poles.
  const flagY = y + 8;
  cv.fillRect(x + 14, flagY, 3, 26, [220, 220, 220]);
  cv.fillRect(x + 17, flagY, 30, 8, [206, 17, 38]);
  cv.fillRect(x + 17, flagY + 8, 30, 8, [252, 209, 22]);
  cv.fillRect(x + 17, flagY + 16, 30, 8, [0, 107, 63]);
  cv.star(x + 32, flagY + 12, 5, [20, 20, 20]);
  cv.fillRect(x + w - 47, flagY, 3, 26, [220, 220, 220]);
  cv.fillRect(x + w - 44, flagY, 30, 8, [0, 122, 77]);
  cv.fillRect(x + w - 44, flagY + 8, 30, 8, [255, 255, 255]);
  cv.fillRect(x + w - 44, flagY + 16, 30, 8, [222, 56, 49]);
  // Ball.
  cv.disc(x + Math.floor(w * 0.5), y + Math.floor(h * 0.72), 11, [245, 245, 245]);
  cv.disc(x + Math.floor(w * 0.5), y + Math.floor(h * 0.72), 4, [30, 30, 30]);
  cv.disc(x + Math.floor(w * 0.5) - 7, y + Math.floor(h * 0.72) - 5, 2, [30, 30, 30]);
  cv.disc(x + Math.floor(w * 0.5) + 7, y + Math.floor(h * 0.72) + 5, 2, [30, 30, 30]);
}

function drawKim(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.vgrad(x, y, w, h, [150, 20, 24], [90, 12, 18]);
  cv.disc(x + Math.floor(w * 0.84), y + Math.floor(h * 0.26), 12, [255, 220, 120]);
  // Great Wall silhouette on the horizon.
  cv.fillRect(x, y + Math.floor(h * 0.5), w, 6, [60, 10, 12]);
  for (let i = 0; i < 5; i++) {
    cv.fillRect(x + 10 + i * 46, y + Math.floor(h * 0.5) - 8, 16, 8, [60, 10, 12]);
  }
  // Armoured train.
  const ty = y + Math.floor(h * 0.58);
  cv.fillRect(x + Math.floor(w * 0.08), ty, Math.floor(w * 0.84), Math.floor(h * 0.26), [24, 22, 26]);
  cv.fillRect(x + Math.floor(w * 0.08), ty - 8, Math.floor(w * 0.2), 8, [24, 22, 26]);
  for (let i = 0; i < 7; i++) {
    cv.fillRect(x + Math.floor(w * 0.14) + i * 26, ty + 5, 16, 10, [255, 214, 120]);
  }
  cv.fillRect(x + Math.floor(w * 0.08), ty + Math.floor(h * 0.26), Math.floor(w * 0.84), 3, [120, 110, 100]);
  for (let i = 0; i < 6; i++) {
    cv.disc(x + Math.floor(w * 0.16) + i * 32, ty + Math.floor(h * 0.26) + 4, 4, [40, 38, 36]);
  }
  // Red flag on the engine.
  cv.line(x + Math.floor(w * 0.1), ty - 8, x + Math.floor(w * 0.1), ty - 22, [220, 220, 220]);
  cv.poly(
    [
      [x + Math.floor(w * 0.1), ty - 22],
      [x + Math.floor(w * 0.1) + 20, ty - 18],
      [x + Math.floor(w * 0.1), ty - 14],
    ],
    [255, 220, 60],
  );
}

// ---------------------------------------------------------------------------
// World map (stylised equirectangular continents + numbered pins)
// ---------------------------------------------------------------------------
type LonLat = [number, number];

const CONTINENTS: LonLat[][] = [
  [
    [-168, 66], [-140, 70], [-125, 72], [-110, 73], [-95, 80], [-85, 80],
    [-80, 73], [-75, 72], [-65, 60], [-55, 52], [-60, 46], [-70, 42],
    [-75, 35], [-80, 32], [-81, 26], [-84, 30], [-90, 21], [-95, 18],
    [-97, 16], [-105, 20], [-110, 23], [-115, 28], [-120, 34], [-125, 40],
    [-125, 49], [-130, 55], [-140, 60], [-155, 58], [-165, 60],
  ],
  [
    [-55, 60], [-45, 60], [-40, 65], [-30, 68], [-22, 70], [-25, 76],
    [-40, 80], [-58, 76], [-60, 70],
  ],
  [
    [-80, 9], [-75, 11], [-62, 10], [-52, 5], [-50, 0], [-44, -3],
    [-35, -8], [-38, -15], [-40, -22], [-48, -28], [-55, -35], [-65, -41],
    [-70, -50], [-73, -53], [-70, -45], [-73, -37], [-70, -30], [-75, -20],
    [-78, -12], [-80, -5],
  ],
  [
    [-17, 15], [-10, 30], [0, 36], [10, 37], [20, 32], [32, 31], [35, 28],
    [43, 12], [48, 11], [51, 12], [44, 5], [40, -2], [40, -10], [36, -18],
    [32, -26], [26, -33], [18, -35], [15, -27], [12, -18], [9, -2], [8, 4],
    [-8, 5], [-13, 8],
  ],
  [
    [-10, 36], [-2, 44], [-2, 48], [0, 50], [5, 58], [10, 60], [15, 64],
    [20, 70], [30, 72], [45, 70], [60, 69], [70, 72], [80, 73], [90, 75],
    [100, 77], [110, 74], [120, 73], [130, 72], [140, 72], [150, 70],
    [160, 66], [170, 66], [178, 65], [178, 62], [170, 60], [162, 56],
    [158, 52], [150, 59], [142, 55], [140, 45], [135, 40], [130, 33],
    [127, 35], [122, 30], [120, 25], [115, 22], [108, 18], [105, 10],
    [100, 8], [95, 15], [90, 22], [85, 20], [80, 15], [75, 8], [72, 20],
    [68, 23], [62, 25], [58, 26], [55, 26], [52, 28], [50, 30], [48, 29],
    [44, 29], [40, 32], [36, 36], [30, 36], [28, 38], [23, 40], [18, 40],
    [12, 38], [8, 38], [3, 37], [-2, 36],
  ],
  [
    [113, -22], [114, -30], [115, -35], [120, -34], [125, -32], [130, -32],
    [135, -35], [140, -38], [145, -38], [150, -37], [153, -32], [150, -27],
    [146, -19], [142, -11], [137, -12], [135, -15], [132, -12], [130, -13],
    [126, -14], [122, -17], [118, -20],
  ],
  [[-5, 50], [-3, 53], [-5, 56], [-2, 58], [0, 52], [-2, 51]],
  [
    [130, 31], [133, 34], [137, 35], [140, 38], [142, 42], [145, 44],
    [142, 40], [140, 36], [136, 33], [132, 31],
  ],
  [[43, -16], [47, -15], [50, -16], [48, -22], [44, -25], [43, -20]],
  [
    [95, 5], [100, 2], [105, -5], [110, -7], [115, -8], [120, -9],
    [125, -9], [130, -4], [135, -4], [140, -8], [138, -6], [130, -2],
    [120, 0], [110, 2], [100, 5],
  ],
];

// Pins: [number, lon, lat, badge offset dx, dy] — offsets keep close pins
// (Hormuz/Riyadh, Fort Hood/Havana) from colliding.
const PINS: Array<[number, number, number, number, number]> = [
  [1, -74, 41, 0, 0], // Bitcoin / New York
  [2, -98, 31, 0, 0], // Fort Hood
  [3, 62, 29, 0, 0], // Reko Diq
  [4, 118, 26, 0, 0], // Fujian tunnel
  [5, 57, 26, 0, 0], // Strait of Hormuz
  [6, 46, 24, -16, -18], // Riyadh
  [7, 31, 49, 0, 0], // Ukraine
  [8, 116, 40, 0, 0], // Beijing
  [9, -82, 23, -14, 12], // Havana
  [10, 85, 28, 0, 16], // Nepal
];

function drawMap(cv: Canvas, mx: number, my: number, mw: number, mh: number): void {
  cv.fillRect(mx, my, mw, mh, [18, 48, 86]);
  // Faint graticule every 30 degrees.
  for (let lon = -150; lon <= 150; lon += 30) {
    const gx = mx + Math.floor(((lon + 180) / 360) * mw);
    for (let y = my; y < my + mh; y += 3) cv.set(gx, y, [44, 76, 118]);
  }
  for (let lat = -30; lat <= 60; lat += 30) {
    const gy = my + Math.floor(((84 - lat) / 142) * mh);
    for (let x = mx; x < mx + mw; x += 3) cv.set(x, gy, [44, 76, 118]);
  }
  const proj = (lon: number, lat: number): [number, number] => [
    Math.round(mx + ((lon + 180) / 360) * mw),
    Math.round(my + ((84 - lat) / 142) * mh),
  ];
  const LAND: RGB = [206, 188, 130];
  const COAST: RGB = [122, 102, 58];
  for (const cont of CONTINENTS) {
    const pts = cont.map(([lo, la]) => proj(lo, la));
    cv.poly(pts, LAND);
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      cv.line(x0, y0, x1, y1, COAST);
    }
  }
  // Leader lines first, then badges, then numbers.
  const badgePos: Array<[number, number, number]> = [];
  for (const [n, lon, lat, dx, dy] of PINS) {
    const [px, py] = proj(lon, lat);
    const bx = px + dx;
    const by = py + dy;
    badgePos.push([n, bx, by]);
    if (dx !== 0 || dy !== 0) {
      cv.line(px, py, bx, by, [255, 255, 255]);
      cv.disc(px, py, 2, [255, 255, 255]);
    }
  }
  for (const [n, bx, by] of badgePos) {
    cv.disc(bx, by, 11, [200, 28, 28]);
    cv.ring(bx, by, 11, 2, [255, 255, 255]);
    const label = String(n);
    if (label.length === 1) {
      drawText(cv, label, bx - 5, by - 7, 2, [255, 255, 255]);
    } else {
      drawText(cv, label, bx - 5, by - 4, 1, [255, 255, 255]);
    }
  }
}

// ---------------------------------------------------------------------------
// Content: 28 dated stories (3 leads + 8 picture stories + 17 briefs)
// ---------------------------------------------------------------------------
interface PicStory {
  n: number; // map pin number, 0 = none
  scene: (cv: Canvas, x: number, y: number, w: number, h: number) => void;
  head: string;
  sub: string;
}

const PIC_STORIES: PicStory[] = [
  { n: 4, scene: drawTunnelFire, head: "TUNNEL FIRE KILLS 26", sub: "FUJIAN, CHINA 6 DEC" },
  { n: 5, scene: drawF16, head: "F-16 DOWN IN HORMUZ", sub: "PILOT RESCUED - 6 DEC" },
  { n: 6, scene: drawHouthi, head: "HOUTHIS HIT RIYADH", sub: "SAUDI STRIKES - 6 DEC" },
  { n: 7, scene: drawUkraine, head: "600K RUSSIANS KILLED", sub: "UK SPY CHIEF - 6 DEC" },
  { n: 0, scene: drawWaltz, head: "WALTZ TO PRESS PODIUM", sub: "FROM 1 JAN - W. HOUSE" },
  { n: 0, scene: drawManUtd, head: "MAN UTD 3-1 COVENTRY", sub: "5 DEC - OLD TRAFFORD" },
  { n: 0, scene: drawWorldCup, head: "GHANA, SA ADVANCE", sub: "WOMEN'S WC - 5 DEC" },
  { n: 8, scene: drawKim, head: "KIM IN BEIJING", sub: "STATE VISIT - 2 DEC" },
];

const BRIEFS_COL1: string[] = [
  "BOLTON JAILED 6 MONTHS",
  "NVIDIA DELAYS 10-Q FILING",
  "9 LEAFLET PLANE IN HAVANA",
  "HEZBOLLAH GOES POLITICAL",
  "10 NEPAL: 3,915 FLOOD DEAD",
  "ABBY CHOI: GUILTY VERDICTS",
  "BOAT SINKS OFF MAURITANIA",
  "CHURCHES TORCHED, W. BANK",
  "GREECE TAX SITE HACKED",
];
const BRIEFS_COL2: string[] = [
  "CHINA TESTS MISSILE SHIELD",
  "FED HIKE 9 DEC - 91% ODDS",
  "PP WINS, SANCHEZ QUITS",
  "MEASLES: 1,771 CASES IN PA.",
  "IRAN WARNS OVER BLOCKADE",
  "ARGENTINA PASSPORT CURBS",
  "KOREA EXPORTS HIT RECORD",
  "ASIA LNG IMPORTS TO FALL",
];

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
function drawNumberBadge(cv: Canvas, x: number, y: number, n: number, size: number): void {
  cv.fillRect(x, y, size, size, GOLD);
  cv.rect(x, y, size, size, INK, 1);
  const label = String(n);
  const s = size >= 30 ? 4 : 2;
  const tw = textWidth(label, s);
  drawText(cv, label, x + Math.floor((size - tw) / 2), y + Math.floor((size - 7 * s) / 2), s, INK);
}

function buildPage(): Canvas {
  const cv = new Canvas(W, H);
  cv.fillRect(0, 0, W, H, PAPER);
  cv.fillRect(0, 0, W, 4, GOLD);

  // ---- Masthead ------------------------------------------------------------
  drawText(cv, "VOL. I - NO. 340", 16, 26, 2, INK);
  drawTextCentered(cv, "THE SUNDAY WORLD", 512, 14, 5, INK);
  const rightTag = "SUNDAY EDITION";
  drawText(cv, rightTag, 1024 - 16 - textWidth(rightTag, 2), 26, 2, INK);
  cv.fillRect(8, 58, 1008, 2, INK);

  // ---- Gold date-check ribbon ----------------------------------------------
  cv.fillRect(0, 66, W, 26, GOLD);
  const segments = ["DATE-CHECKED", "SUNDAY 6 DECEMBER 2026", "28 DATED STORIES", "WORLD EDITION"];
  const segW = segments.map((s) => textWidth(s, 2));
  const starW = 16;
  const gap = 14;
  const totalW =
    segW.reduce((a, b) => a + b, 0) + starW * 3 + gap * 2 * 4;
  let rx = Math.floor((W - totalW) / 2);
  const ribbonMid = 66 + 13;
  for (let i = 0; i < segments.length; i++) {
    drawText(cv, segments[i], rx, 66 + 6, 2, INK);
    rx += segW[i] + gap;
    if (i < segments.length - 1) {
      cv.star(rx + Math.floor(starW / 2), ribbonMid, 7, INK);
      rx += starW + gap;
    }
  }

  // ---- Hero: Bitcoin crash ---------------------------------------------------
  drawHero(cv, 8, 92, 1008, 204);
  // Headline band over the bottom of the hero.
  cv.fillRect(8, 296, 1008, 56, [10, 14, 40]);
  cv.fillRect(8, 296, 1008, 3, GOLD);
  drawNumberBadge(cv, 20, 304, 1, 40);
  drawTextCentered(cv, "BITCOIN IN FREEFALL", 512, 302, 4, [255, 255, 255]);
  drawTextCentered(
    cv,
    "SAT LOW $40,907 \u2022 $3.62BN LIQUIDATED \u2022 DOWN 25% IN A WEEK",
    512,
    332,
    2,
    GOLD_LT,
  );

  // ---- Leads -----------------------------------------------------------------
  const leads: Array<{
    n: number;
    scene: (cv: Canvas, x: number, y: number, w: number, h: number) => void;
    head: string;
    body: string;
  }> = [
    {
      n: 2,
      scene: drawFortHoodScene,
      head: "FIRING SQUAD - FORT HOOD",
      body: "NIDAL HASAN, 56, EXECUTED SAT 1:17 PM CT BY A 14-SOLDIER FIRING SQUAD. FIRST SINCE WWII. 13 KILLED IN 2009.",
    },
    {
      n: 3,
      scene: drawRekoDiqScene,
      head: "MINE SIEGE ENDS: 8 DEAD",
      body: "REKO DIQ, PAKISTAN: BLF GUNMEN SEIZED ABOUT 30 HOSTAGES SAT. 950 RESCUED. ALL 7 ATTACKERS KILLED. WORK HALTED.",
    },
  ];
  for (let i = 0; i < leads.length; i++) {
    const lx = 8 + i * 508;
    const ly = 352;
    cv.fillRect(lx, ly, 500, 140, PAPER);
    cv.rect(lx, ly, 500, 140, INK, 2);
    leads[i].scene(cv, lx + 6, ly + 6, 160, 128);
    drawNumberBadge(cv, lx + 466, ly + 8, leads[i].n, 26);
    drawText(cv, leads[i].head, lx + 174, ly + 12, 2, INK);
    cv.fillRect(lx + 174, ly + 32, 300, 2, GOLD);
    const lines = wrapText(leads[i].body, 316, 2);
    for (let li = 0; li < lines.length; li++) {
      drawText(cv, lines[li], lx + 174, ly + 40 + li * 17, 2, [40, 40, 48]);
    }
  }

  // ---- Picture stories -------------------------------------------------------
  for (let i = 0; i < PIC_STORIES.length; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const cx = 8 + col * 254;
    const cy = 492 + row * 110;
    cv.fillRect(cx, cy, 252, 110, PAPER);
    cv.rect(cx, cy, 252, 110, INK, 1);
    PIC_STORIES[i].scene(cv, cx + 4, cy + 4, 244, 56);
    if (PIC_STORIES[i].n > 0) {
      cv.fillRect(cx + 4, cy + 4, 20, 20, GOLD);
      cv.rect(cx + 4, cy + 4, 20, 20, INK, 1);
      drawText(cv, String(PIC_STORIES[i].n), cx + 9, cy + 9, 2, INK);
    }
    drawText(cv, PIC_STORIES[i].head, cx + 8, cy + 68, 2, INK);
    drawText(cv, PIC_STORIES[i].sub, cx + 8, cy + 88, 2, [110, 60, 40]);
  }

  // ---- Map + briefs ------------------------------------------------------------
  // Map panel.
  cv.fillRect(8, 712, 344, 240, PAPER);
  cv.rect(8, 712, 344, 240, INK, 2);
  drawText(cv, "WHERE IT HAPPENED", 16, 720, 2, INK);
  cv.fillRect(16, 740, 328, 2, GOLD);
  drawMap(cv, 16, 744, 328, 158);
  drawText(cv, "PINS 1-10 = STORY NUMBERS", 16, 924, 2, [90, 90, 100]);

  // Briefs panel.
  cv.fillRect(360, 712, 656, 240, PAPER);
  cv.rect(360, 712, 656, 240, INK, 2);
  drawText(cv, "THE DAY IN BRIEF - 6 DEC 2026", 368, 720, 2, INK);
  cv.fillRect(368, 740, 640, 2, GOLD);
  const briefCols: Array<[string[], number]> = [
    [BRIEFS_COL1, 368],
    [BRIEFS_COL2, 692],
  ];
  for (const [list, bx] of briefCols) {
    for (let i = 0; i < list.length; i++) {
      const by = 752 + i * 22;
      cv.fillRect(bx, by + 4, 6, 6, GOLD);
      drawText(cv, list[i], bx + 12, by, 2, [40, 40, 48]);
    }
  }

  // ---- Markets strip -----------------------------------------------------------
  cv.fillRect(0, 952, W, 40, [12, 16, 36]);
  drawText(cv, "MARKETS", 16, 966, 2, GOLD_LT);
  cv.poly([[104, 962], [116, 962], [110, 972]], [226, 30, 30]);
  drawText(
    cv,
    "BTC $43,340 -4.3% \u2022 ETH <$1,400 \u2022 BRENT $95.33 \u2022 USD 104.92 \u2022 10-YR 5.07%",
    122,
    966,
    2,
    [255, 255, 255],
  );

  // ---- Footer --------------------------------------------------------------------
  drawTextCentered(cv, "SOURCES: REUTERS \u2022 AP \u2022 CNN \u2022 WSJ \u2022 CNBC \u2022 FINNHUB", 512, 1002, 2, [90, 90, 100]);

  return cv;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  fs.mkdirSync(outDir, { recursive: true });
  const cv = buildPage();
  const png = encodePNG(cv.px, W, H);
  const outPath = path.join(outDir, "entry.png");
  fs.writeFileSync(outPath, png);
  console.log(`wrote ${outPath} (${png.length} bytes)`);
}

main();
