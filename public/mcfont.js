// Minecraft's own font, and item tooltips drawn with it exactly as the game draws them: the same letters,
// widths, shadows, italics and the dark purple box with its gradient border.
//
// The font is the game's default bitmap font for the server's version, out of the client jar: which characters
// each picture holds comes from /api/mc/font.json and the pictures from /api/mc/textures/font/… (src/mcassets.js).
// Characters it doesn't have (the game falls back to Unifont, which isn't served) are drawn in the browser's font
// at the same size. Liveview (public/liveview.js) reads the same font from the mod instead, for its own screens.
// Loaded on demand by app.js: loadFont() -> Promise, then tooltipPicture(lines) -> { url, width, height } | null.

const BASE = window.MCS?.base ?? '';
const SPACE = 4; // the game's space is 4 pixels wide, with no picture

let font = null; // Promise<Map<char, glyph>>
let glyphs = null; // the same map, once it's in: tooltipPicture draws only then

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`couldn't load ${src}`));
    img.src = src;
  });
}

// Each character's place in its picture and how far the pen moves after it: the game measures a glyph as far as
// its rightmost lit column, scales that to the provider's height and adds one pixel of spacing.
async function build() {
  const res = await fetch(`${BASE}/api/mc/font.json`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`font: HTTP ${res.status}`);
  const { providers } = await res.json();
  const pics = await Promise.all(providers.map((p) => loadImage(`${BASE}/api/mc/textures/font/${p.file}.png`).catch(() => null)));
  const map = new Map();
  providers.forEach((p, k) => {
    const img = pics[k];
    if (!img) return;
    const rows = p.chars.length, cols = [...p.chars[0]].length;
    const cw = img.width / cols, ch = img.height / rows;
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const height = p.height ?? 8, ascent = p.ascent ?? 7;
    const scale = height / ch;
    p.chars.forEach((row, r) => [...row].forEach((chr, col) => {
      if (chr === '\u0000' || chr === ' ' || map.has(chr)) return;
      let w = 0;
      for (let x = cw - 1; x >= 0 && !w; x--) {
        for (let y = 0; y < ch; y++) if (data[((r * ch + y) * c.width + col * cw + x) * 4 + 3] > 0) { w = x + 1; break; }
      }
      map.set(chr, { sheet: c, sx: col * cw, sy: r * ch, sw: cw, sh: ch, dw: cw * scale, dh: height, top: 7 - ascent, adv: Math.floor(0.5 + w * scale) + 1 });
    }));
  });
  if (!map.size) throw new Error('font: no glyphs');
  return map;
}

export function loadFont() {
  font ??= build().then((map) => (glyphs = map), (err) => { font = null; throw err; });
  return font;
}

/* ---------- measuring and drawing text ---------- */

const STAND_IN = '8px sans-serif';
let measurer = null;
function standInAdvance(chr) {
  measurer ??= document.createElement('canvas').getContext('2d');
  measurer.font = STAND_IN;
  return Math.max(2, Math.ceil(measurer.measureText(chr).width)) + 1;
}

function advance(chr, bold) {
  if (chr === ' ') return SPACE;
  const g = glyphs.get(chr);
  return (g ? g.adv : standInAdvance(chr)) + (bold ? 1 : 0);
}

const lineWidth = (line) => line.reduce((w, p) => w + [...p.t].reduce((a, c) => a + advance(c, p.b), 0), 0);

// The font's sheet in one color (the game multiplies its white letters by the text color), kept per color.
const tintedSheets = new Map();
function tinted(sheet, rgb) {
  let byColor = tintedSheets.get(sheet);
  if (!byColor) tintedSheets.set(sheet, (byColor = new Map()));
  let c = byColor.get(rgb);
  if (!c) {
    c = document.createElement('canvas');
    c.width = sheet.width;
    c.height = sheet.height;
    const g = c.getContext('2d');
    g.drawImage(sheet, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`;
    g.fillRect(0, 0, c.width, c.height);
    byColor.set(rgb, c);
  }
  return c;
}

// One piece of a line at (x, y) in game pixels, drawn s screen pixels to each; returns where the pen ends up.
function drawPiece(ctx, piece, x, y, rgb, s) {
  for (const chr of piece.t) {
    const adv = advance(chr, piece.b);
    if (chr !== ' ') {
      const g = glyphs.get(chr);
      // italic: the game slants each letter, its top a pixel right and its bottom a pixel left
      const at = (dx) => {
        if (piece.i) ctx.setTransform(s, 0, -0.25 * s, s, (x + dx + 1 + 0.25 * (y + (g ? g.top : 0))) * s, 0);
        else ctx.setTransform(s, 0, 0, s, (x + dx) * s, 0);
        if (g) ctx.drawImage(tinted(g.sheet, rgb), g.sx, g.sy, g.sw, g.sh, 0, y + g.top, g.dw, g.dh);
        else {
          ctx.font = STAND_IN;
          ctx.textBaseline = 'alphabetic';
          ctx.fillStyle = `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`;
          ctx.fillText(chr, 0, y + 7);
        }
      };
      at(0);
      if (piece.b) at(1);
    }
    x += adv;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return x;
}

/* ---------- the tooltip ---------- */

const GUI = 2; // CSS pixels to each of the game's, as the game's default GUI scale on a large window
const BG = [16, 0, 16, 0xf0 / 255];
const BORDER_TOP = [80, 0, 255, 0x50 / 255];
const BORDER_BOTTOM = [40, 0, 127, 0x50 / 255];
const rgba = ([r, g, b, a]) => `rgba(${r},${g},${b},${a})`;
const hex = (c) => (c ? parseInt(c.slice(1), 16) : 0xffffff);

const pictures = new WeakMap();

// lines: [[{ t, c?: '#rrggbb', i?, b? }]], as the server mod sends a tooltip. -> { url, width, height } in CSS
// pixels, or null before the font is in. Each line is 10 pixels apart and the name has 2 more under it; the box
// is the game's TooltipRenderUtil: a 1-pixel notched background 4 pixels around the text, and inside it a border
// shading from blue-violet at the top to deep purple at the bottom.
export function tooltipPicture(lines) {
  if (!glyphs || !Array.isArray(lines) || !lines.length) return null;
  if (pictures.has(lines)) return pictures.get(lines);
  const w = Math.max(0, ...lines.map(lineWidth));
  const h = lines.length === 1 ? 8 : lines.length * 10;
  const W = w + 8, H = h + 8;
  const s = GUI * Math.max(1, Math.round(window.devicePixelRatio || 1));
  const c = document.createElement('canvas');
  c.width = W * s;
  c.height = H * s;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  const x = 4, y = 4;
  const fill = (color, fx, fy, fw, fh) => { ctx.fillStyle = color; ctx.fillRect(fx * s, fy * s, fw * s, fh * s); };
  const bg = rgba(BG);
  fill(bg, x - 3, y - 4, w + 6, 1);
  fill(bg, x - 3, y + h + 3, w + 6, 1);
  fill(bg, x - 3, y - 3, w + 6, h + 6);
  fill(bg, x - 4, y - 3, 1, h + 6);
  fill(bg, x + w + 3, y - 3, 1, h + 6);
  // the sides shade a pixel row at a time, as the game's gradient does across its height
  const rows = h + 4;
  for (let r = 0; r < rows; r++) {
    const f = (r + 0.5) / rows;
    const col = rgba(BORDER_TOP.map((v, k) => v + (BORDER_BOTTOM[k] - v) * f));
    fill(col, x - 3, y - 2 + r, 1, 1);
    fill(col, x + w + 2, y - 2 + r, 1, 1);
  }
  fill(rgba(BORDER_TOP), x - 3, y - 3, w + 6, 1);
  fill(rgba(BORDER_BOTTOM), x - 3, y + h + 2, w + 6, 1);

  // each line with its shadow a pixel down and right, at a quarter of the color's brightness
  let ly = y;
  lines.forEach((line, k) => {
    let pen = x;
    for (const p of line) {
      drawPiece(ctx, p, pen + 1, ly + 1, (hex(p.c) & 0xfcfcfc) >> 2, s);
      pen = drawPiece(ctx, p, pen, ly, hex(p.c), s);
    }
    ly += 10 + (k === 0 ? 2 : 0);
  });

  const out = { url: c.toDataURL(), width: W * GUI, height: H * GUI };
  pictures.set(lines, out);
  return out;
}

/* ---------- plain text ---------- */

// lines: [[{ t, c?: '#rrggbb', i?, b?, u?, s? }]] -> { url, width, height } in the game's own pixels (show it at
// `GUI` CSS pixels to each, or smaller), or null before the font is in. Text as the game draws it outside a tooltip:
// each line 9 pixels below the one before, every letter with its shadow, underline and strikethrough drawn across
// the piece. The landing page's server status lookup draws a server's list entry with it (public/home.js).
export function textPicture(lines, { gap = 9 } = {}) {
  if (!glyphs || !Array.isArray(lines) || !lines.length) return null;
  const w = Math.max(1, ...lines.map(lineWidth)) + 1;
  const h = (lines.length - 1) * gap + 9;
  const s = GUI * Math.max(1, Math.round(window.devicePixelRatio || 1));
  const c = document.createElement('canvas');
  c.width = w * s;
  c.height = h * s;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const rule = (p, x0, x1, y, rgb) => {
    ctx.fillStyle = `rgb(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255})`;
    ctx.fillRect((x0 - 1) * s, y * s, (x1 - x0 + 1) * s, s);
  };
  lines.forEach((line, k) => {
    const ly = k * gap;
    // shadows first, so no letter's shadow falls over the letter before it
    for (const shadow of [true, false]) {
      let pen = 0;
      for (const p of line) {
        const off = shadow ? 1 : 0;
        const rgb = shadow ? (hex(p.c) & 0xfcfcfc) >> 2 : hex(p.c);
        const end = drawPiece(ctx, p, pen + off, ly + off, rgb, s);
        if (p.u) rule(p, pen + off, end - 1 + off, ly + 8 + off, rgb);
        if (p.s) rule(p, pen + off, end - 1 + off, ly + 3.5 + off, rgb);
        pen = end - off;
      }
    }
  });
  return { url: c.toDataURL(), width: w, height: h };
}
