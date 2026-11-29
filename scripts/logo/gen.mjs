// Logo pixel art de Mercadillo -> SVG (crispEdges).
// Uso: node scripts/logo/gen.mjs docs/assets   (y node scripts/logo/render.cjs docs/assets docs/assets para los PNG)
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });

// ---------- Canvas ----------
class Canvas {
  constructor(w, h) { this.w = w; this.h = h; this.p = new Map(); }
  px(x, y, c) { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= this.w || y >= this.h || !c) return; this.p.set(y * 10000 + x, c); }
  rect(x, y, w, h, c) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, c); }
  hline(x, y, w, c) { this.rect(x, y, w, 1, c); }
  vline(x, y, h, c) { this.rect(x, y, 1, h, c); }
  sprite(x, y, rows, pal) { rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch !== '.' && ch !== ' ') this.px(x + i, y + j, typeof pal === 'function' ? pal(ch, i, j) : pal[ch]); })); }
  disc(cx, cy, r, c) { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r * 0.6) this.px(cx + x, cy + y, c); }
  ring(cx, cy, r0, r1, c) { for (let y = -r1; y <= r1; y++) for (let x = -r1; x <= r1; x++) { const d = x * x + y * y; if (d <= r1 * r1 + r1 * 0.6 && d > r0 * r0 + r0 * 0.6) this.px(cx + x, cy + y, c); } }
  svgBody() {
    const byColor = new Map();
    const keys = [...this.p.keys()].sort((a, b) => a - b);
    let i = 0;
    while (i < keys.length) {
      const k = keys[i], c = this.p.get(k), y = Math.floor(k / 10000), x = k % 10000;
      let w = 1;
      while (i + w < keys.length && keys[i + w] === k + w && this.p.get(keys[i + w]) === c) w++;
      if (!byColor.has(c)) byColor.set(c, []);
      byColor.get(c).push(`M${x} ${y}h${w}v1h-${w}z`);
      i += w;
    }
    return [...byColor].map(([c, d]) => `<path fill="${c}" d="${d.join('')}"/>`).join('\n');
  }
}

function svg(c, scale, layers = [], title = 'Mercadillo') {
  const W = c.w * scale, H = c.h * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${c.w} ${c.h}" shape-rendering="crispEdges" role="img" aria-label="${title}">
<title>${title}</title>
${c.svgBody()}
${layers.join('\n')}
</svg>`;
}
const layer = (cv, inner = '', attrs = '') => `<g ${attrs}>${cv.svgBody()}${inner}</g>`;

// ---------- Fuentes ----------
const BIG = {
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  I: ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
};
const SM = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'], B: ['##.', '#.#', '##.', '#.#', '##.'], C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'], E: ['###', '#..', '##.', '#..', '###'], F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'], H: ['#.#', '#.#', '###', '#.#', '#.#'], I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '.#.'], K: ['#.#', '#.#', '##.', '#.#', '#.#'], L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#.#', '###', '###', '#.#', '#.#'], N: ['##.', '#.#', '#.#', '#.#', '#.#'], O: ['.#.', '#.#', '#.#', '#.#', '.#.'],
  P: ['##.', '#.#', '##.', '#..', '#..'], Q: ['.#.', '#.#', '#.#', '##.', '.##'], R: ['##.', '#.#', '##.', '#.#', '#.#'],
  S: ['.##', '#..', '.#.', '..#', '##.'], T: ['###', '.#.', '.#.', '.#.', '.#.'], U: ['#.#', '#.#', '#.#', '#.#', '###'],
  V: ['#.#', '#.#', '#.#', '#.#', '.#.'], W: ['#.#', '#.#', '###', '###', '#.#'], X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'], Z: ['###', '..#', '.#.', '#..', '###'],
  0: ['###', '#.#', '#.#', '#.#', '###'], 1: ['.#.', '##.', '.#.', '.#.', '###'], 2: ['##.', '..#', '.#.', '#..', '###'],
  3: ['##.', '..#', '.#.', '..#', '##.'], 4: ['#.#', '#.#', '###', '..#', '..#'], 5: ['###', '#..', '##.', '..#', '##.'],
  6: ['.##', '#..', '###', '#.#', '###'], 7: ['###', '..#', '.#.', '.#.', '.#.'], 8: ['###', '#.#', '###', '#.#', '###'], 9: ['###', '#.#', '###', '..#', '##.'],
  '%': ['#.#', '..#', '.#.', '#..', '#.#'],
  '>': ['#..', '.#.', '..#', '.#.', '#..'], '-': ['...', '...', '###', '...', '...'], '.': ['.', '.', '.', '.', '#'],
  '·': ['.', '.', '#', '.', '.'], '/': ['..#', '..#', '.#.', '#..', '#..'], '!': ['#', '#', '#', '.', '#'],
  '€': ['..###', '.#...', '####.', '.#...', '..###'], ' ': ['..', '..', '..', '..', '..'], '"': ['#.#', '#.#', '...', '...', '...'],
};
function textWidth(str, font, scale = 1, gap = 1) {
  let w = 0; for (const ch of str) w += (font[ch][0].length + gap) * scale; return w - gap * scale;
}
function text(cv, x, y, str, font, color, scale = 1, gap = 1) {
  let cx = x;
  for (const ch of str) {
    const g = font[ch];
    g.forEach((row, j) => [...row].forEach((b, i) => {
      if (b === '#') {
        const col = typeof color === 'function' ? color(j, i + (cx - x) / scale) : color;
        cv.rect(cx + i * scale, y + j * scale, scale, scale, col);
      }
    }));
    cx += (g[0].length + gap) * scale;
  }
  return cx - x - gap * scale;
}

// ---------- Tiles de los marketplaces ----------
const MARKETS = {
  cash: { bg: '#E2007A', fg: '#FFFFFF', hi: '#FF4FA7', lo: '#A8005B', glyph: ['........##', '##.##...##', '##.##...##', '........##', '........##', '.......##.', '......###.', '....####..', '..#####...', '..###.....'] },
  mila: { bg: '#127A58', fg: '#FFFFFF', hi: '#2BA57A', lo: '#0B5640', glyph: ['#######.', '########', '##.##.##', '##.##.##', '##.##.##', '##.##.##'] },
  vint: { bg: '#007782', fg: '#FFFFFF', hi: '#14A0AB', lo: '#005159', glyph: ['##....##', '##....##', '##....##', '.##..##.', '.##..##.', '..####..', '..####..', '...##...'] },
  walla: { bg: '#13C1AC', fg: '#FFFFFF', hi: '#5EE0CF', lo: '#0B9585', glyph: ['##.##.##', '##.##.##', '##.##.##', '##.##.##', '########', '.######.'] },
  ebay: { bg: '#FFFFFF', fg: null, hi: '#FFFFFF', lo: '#D5D9E0', glyph: null },
};
const EBAY = [ // e b a y con ascendente/descendente, 4 colores
  { c: '#E53238', y: 2, g: ['###', '#.#', '###', '#..', '###'] },
  { c: '#0064D2', y: 0, g: ['#..', '#..', '###', '#.#', '#.#', '#.#', '###'] },
  { c: '#F5AF02', y: 2, g: ['###', '..#', '###', '#.#', '###'] },
  { c: '#86B817', y: 2, g: ['#.#', '#.#', '#.#', '#.#', '###', '..#', '###'] },
];
const ORDER = ['cash', 'mila', 'vint', 'walla', 'ebay'];
const T = 18;
function tile(cv, x, y, key, { outline = '#1B1B2F', shadow = null } = {}) {
  const m = MARKETS[key];
  if (shadow) { cv.rect(x + 1, y + T, T - 2, 1, shadow); cv.px(x + T - 1, y + T - 1, shadow); }
  cv.rect(x + 1, y, T - 2, T, outline); cv.rect(x, y + 1, T, T - 2, outline);
  cv.rect(x + 1, y + 1, T - 2, T - 2, m.bg);
  cv.hline(x + 2, y + 1, T - 4, m.hi); cv.vline(x + 1, y + 2, T - 4, m.hi);
  cv.hline(x + 2, y + T - 2, T - 4, m.lo); cv.vline(x + T - 2, y + 2, T - 4, m.lo);
  if (key === 'ebay') {
    let gx = x + 2, gy = y + 3;
    for (const l of EBAY) { cv.sprite(gx, gy + l.y, l.g, { '#': l.c }); gx += 4; }
  } else {
    const g = m.glyph, gw = g[0].length, gh = g.length;
    cv.sprite(x + Math.floor((T - gw) / 2), y + Math.floor((T - gh) / 2), g, { '#': m.fg });
  }
}

// Animación por fotogramas: cada canvas se muestra 1/n del ciclo
function frameLayers(cvs, dur) {
  const n = cvs.length, kt = cvs.map((_, k) => (k / n).toFixed(3)).join(';');
  return cvs.map((cv, i) => layer(cv, `<animate attributeName="opacity" values="${cvs.map((_, k) => (k === i ? 1 : 0)).join(';')}" keyTimes="${kt}" calcMode="discrete" dur="${dur}s" repeatCount="indefinite"/>`, i ? 'opacity="0"' : ''));
}
let vx = 0;
const TITLE = 'MERCADILLO';

// =====================================================================
// BANNER — EL PUESTO — puesto de mercadillo con toldo y los mercados en el mostrador
// =====================================================================
function puesto() {
  const W = 200, H = 86, c = new Canvas(W, H);
  // cielo en bandas con dithering
  const sky = ['#FFE7C2', '#FFDDB0', '#FFD39E', '#FFC98C'];
  for (let y = 0; y < 76; y++) {
    const b = Math.min(3, Math.floor(y / 19)), next = Math.min(3, b + 1), inT = y % 19 >= 16;
    for (let x = 0; x < W; x++) c.px(x, y, inT && (x + y) % 2 === 0 ? sky[next] : sky[b]);
  }
  // sol y nubes
  c.disc(180, 13, 7, '#FFB547'); c.disc(180, 13, 5, '#FFC864');
  // rayos del sol (2 fotogramas: rectos / diagonales)
  const rays = [0, 1].map((f) => {
    const r = new Canvas(W, H);
    const dirs = f ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) for (let k = f ? 7 : 9; k <= (f ? 8 : 11); k++) r.px(180 + dx * k, 13 + dy * k, '#FFB547');
    return r;
  });
  // nubes a la deriva (pasos de 1 px, ida y vuelta)
  const clouds = new Canvas(W, H);
  const cloud = (x, y) => { clouds.rect(x + 3, y, 10, 2, '#FFF6E8'); clouds.rect(x, y + 2, 18, 3, '#FFF6E8'); clouds.rect(x + 1, y + 5, 16, 1, '#F4D9B8'); };
  cloud(6, 8);
  const clouds2 = new Canvas(W, H);
  clouds2.rect(188, 26, 7, 2, '#FFF6E8'); clouds2.rect(186, 28, 12, 2, '#FFF6E8'); clouds2.rect(187, 30, 10, 1, '#F4D9B8');
  const drift2 = [0, -1, -2, -3, -4, -3, -2, -1].map((d) => `${d} 0`).join(';');
  const cloudAnim2 = `<animateTransform attributeName="transform" type="translate" values="${drift2}" calcMode="discrete" dur="12s" repeatCount="indefinite"/>`;
  const drift = [...Array(9).keys(), ...[...Array(9).keys()].reverse().slice(1, -1)].map((d) => `${d} 0`).join(';');
  const cloudAnim = `<animateTransform attributeName="transform" type="translate" values="${drift}" calcMode="discrete" dur="16s" repeatCount="indefinite"/>`;
  // suelo adoquinado
  c.rect(0, 76, W, 10, '#B79B7C');
  for (let y = 76; y < H; y += 3) for (let x = ((y / 3) % 2) * 3; x < W; x += 6) { c.hline(x, y, 5, '#C9AF91'); c.px(x + 5, y, '#8F7559'); }
  c.hline(0, 76, W, '#7A6047');
  // pared del puesto bajo el toldo
  c.rect(24, 39, 152, 24, '#E9A86B'); c.rect(24, 39, 152, 2, '#C27E45');
  for (let x = 24; x < 176; x += 10) c.vline(x, 41, 22, '#DE9A5C');
  // postes
  for (const px of [24, 173]) { c.rect(px, 30, 3, 47, '#6B3F1D'); c.vline(px, 30, 47, '#8E5A2E'); }
  // toldo a rayas con festón
  const ax = 18, aw = 164, ay = 29;
  for (let x = 0; x < aw; x++) {
    const red = Math.floor(x / 8) % 2 === 0;
    const col = red ? '#E63946' : '#FFF4E6', sh = red ? '#B82733' : '#E8D9C4';
    c.vline(ax + x, ay, 9, col); c.px(ax + x, ay + 8, sh);
    const s = x % 8; if (s >= 1 && s <= 6) c.px(ax + x, ay + 9, col); if (s >= 2 && s <= 5) c.px(ax + x, ay + 10, sh);
  }
  c.hline(ax, ay - 1, aw, '#5A1A20'); 
  // cartel de madera con el título
  const tw = textWidth(TITLE, BIG, 2), sw = tw + 14, sx = Math.floor((W - sw) / 2), sy = 2, sh2 = 23;
  c.vline(sx + 12, sy + sh2, 4, '#4A2E14'); c.vline(sx + sw - 13, sy + sh2, 4, '#4A2E14');
  c.rect(sx, sy, sw, sh2, '#3B2410');
  c.rect(sx + 1, sy + 1, sw - 2, sh2 - 2, '#9C6535');
  for (let y = sy + 6; y < sy + sh2 - 1; y += 6) c.hline(sx + 1, y, sw - 2, '#83522A');
  c.hline(sx + 1, sy + 1, sw - 2, '#B97C47');
  for (const [nx, ny] of [[sx + 3, sy + 3], [sx + sw - 4, sy + 3], [sx + 3, sy + sh2 - 4], [sx + sw - 4, sy + sh2 - 4]]) c.px(nx, ny, '#E8C07A');
  text(c, sx + 7 + 1, sy + 5 + 1, TITLE, BIG, '#3B2410', 2);
  text(c, sx + 7, sy + 5, TITLE, BIG, (j) => (j < 3 ? '#FFF6DA' : '#FFE3A3'), 2);
  // mercados en el mostrador, con hueco para el vendedor en el centro
  const gap = 6, VW = 16, rw = 5 * T + VW + 5 * gap, rx = Math.floor((W - rw) / 2);
  const xs = []; let cx0 = rx;
  ['cash', 'mila', null, 'vint', 'walla', 'ebay'].forEach((k) => { if (k) { tile(c, cx0, 44, k, { shadow: null }); xs.push(cx0); cx0 += T + gap; } else { vx = cx0 + 1; cx0 += VW + gap; } });
  // vendedor animado (saluda y pregona)
  const vframes = [0, 1].map((f) => {
    const v = new Canvas(W, 62), oy = 41 + f, ox = vx;
    const pal = (ch, i, j) => ({ C: '#3D5A80', c: '#293E5A', S: '#F2C094', s: '#D9A272', E: '#1B1B2F', M: '#3B2410', R: '#F29E8E', A: '#2A9D8F', a: '#1F7A70', O: '#7A1E2A', T: j % 2 ? '#FFF4E6' : '#E63946' })[ch];
    const body = [
      '....CCCCCC....', '...CCCCCCCC...', '...ccccccccCC.', '...SSSSSSSS...', '...SSESSESS...', '...SRSSSSRS...',
      '...SMMMMMMS...', f ? '....SSOOSS....' : '....SSSSSS....', '.....ssss.....',
      '..TTTTTTTTTT..', '.TTTTTTTTTTTT.', '.TTTAAAAAATTT.', '.TTTAAAAAATTT.', '.TTTAAAAAATTT.', '.TTTAAAAAATTT.',
      '.TTTAaaaaATTT.', '.TTTAaaaaATTT.', '.TTTAAAAAATTT.', 'SSSTAAAAAATTT.', 'SSSTAAAAAATTT.',
    ];
    v.sprite(ox, oy, body, pal);
    // brazo derecho saludando: dos posiciones
    const arm = f
      ? [[0, 15, 2, 'S'], [1, 15, 3, 'S'], [2, 15, 3, 'S'], [3, 14, 2, 'S'], [4, 14, 2, 'S'], [5, 13, 2, 'S'], [6, 13, 2, 'T'], [7, 12, 3, 'T'], [8, 12, 2, 'T'], [9, 11, 3, 'T']]
      : [[-1, 13, 2, 'S'], [0, 13, 3, 'S'], [1, 13, 3, 'S'], [2, 13, 2, 'S'], [3, 13, 2, 'S'], [4, 13, 2, 'S'], [5, 12, 3, 'T'], [6, 12, 3, 'T'], [7, 12, 3, 'T'], [8, 11, 3, 'T']];
    for (const [r, x0, w, ch] of arm) v.rect(ox + x0, oy + r, w, 1, pal(ch, 0, r));
    return v;
  });
  // mostrador
  c.rect(20, 62, 160, 3, '#3B2410'); c.rect(21, 62, 158, 2, '#C98B52'); c.hline(21, 62, 158, '#E0A66B');
  c.rect(22, 65, 156, 11, '#9C6535'); c.vline(22, 65, 11, '#3B2410'); c.vline(177, 65, 11, '#3B2410');
  for (let x = 22; x < 178; x += 13) c.vline(x, 65, 11, '#7C4C25');
  c.hline(22, 75, 156, '#3B2410');
  // etiquetas de precio colgando
  xs.forEach((x0) => {
    const tx = x0 + 5;
    c.rect(tx, 67, 9, 6, '#FFF4E6'); c.hline(tx, 72, 9, '#D8C6AE'); c.px(tx + 4, 66, '#3B2410');
    text(c, tx + 2, 68, '€', SM, '#E63946');
  });
  // peatón con bolsa que cruza de vez en cuando (2 fotogramas de paso)
  const walker = [0, 1].map((f) => {
    const w = new Canvas(W + 20, H), ox = 0, oy = 70;
    const pal = { H: '#2B2D42', S: '#F2C094', E: '#1B1B2F', J: '#457B9D', j: '#335C7A', P: '#1D3557', K: '#1B1B2F', B: '#F4A261', b: '#C97B3D' };
    w.sprite(ox, oy, [
      '..HHH....', '.HHHHH...', '.HSSSS...', '..SSES...', '..SSSS...', '...SS....',
      '..JJJJ...', '.JJJJJJ..', '.jJJJJS..', '.SJJJJ.bb', '..PPPP.BB',
      f ? '..PPPP.BB' : '..PP.PP..',
      f ? '...PP....' : '.PP...PP.',
      f ? '...KK....' : '.KK...KK.',
    ], pal);
    return w;
  });
  const walkMove = `<animateTransform attributeName="transform" type="translate" values="-12 0;204 0;204 0" keyTimes="0;0.7;1" dur="20s" repeatCount="indefinite"/>`;
  return svg(c, 5, [
    layer(clouds, cloudAnim), layer(clouds2, cloudAnim2),
    ...frameLayers(rays, 1.6),
    ...frameLayers(vframes, 0.9),
    `<g>${walkMove}${frameLayers(walker, 0.5).join('')}</g>`,
  ], 'Mercadillo — el puesto');
}

// =====================================================================
// ICONOS — toldo supersimplificado, 32x32, sin marcas
// =====================================================================
const RED = '#E63946', RED_D = '#B82733', CREAM = '#FFF4E6', CREAM_D = '#E8D9C4', INK = '#5A1A20';
// Toldo en perspectiva: tejadillo trapezoidal + faldón recto + festón
function awning(cv, x, y, w, stripes, roofH, valH) {
  const sw = w / stripes;
  // tejadillo: se estrecha hacia arriba
  for (let r = 0; r < roofH; r++) {
    const inset = Math.round((roofH - 1 - r) * 0.5), L = x + inset, R = x + w - 1 - inset;
    for (let px = L; px <= R; px++) {
      const s = Math.min(stripes - 1, Math.floor(((px - L) / (R - L + 1)) * stripes));
      cv.px(px, y + r, s % 2 ? CREAM_D : RED_D);
    }
    cv.px(L - 1, y + r, INK); cv.px(R + 1, y + r, INK);
  }
  const topInset = Math.round((roofH - 1) * 0.5);
  cv.hline(x + topInset, y - 1, w - 2 * topInset, INK);
  // faldón
  const vy = y + roofH;
  cv.hline(x - 1, vy - 1 + 1, w + 2, INK);
  for (let r = 1; r <= valH; r++) for (let px = 0; px < w; px++) cv.px(x + px, vy + r, Math.floor(px / sw) % 2 ? CREAM : RED);
  cv.vline(x - 1, vy, valH + 1, INK); cv.vline(x + w, vy, valH + 1, INK);
  // festón: medio círculo por raya
  const fy = vy + valH + 1;
  for (let s = 0; s < stripes; s++) {
    const sx = x + Math.round(s * sw), ex = x + Math.round((s + 1) * sw) - 1, col = s % 2 ? CREAM : RED, sh = s % 2 ? CREAM_D : RED_D;
    cv.hline(sx, fy, ex - sx + 1, col);
    cv.hline(sx + 1, fy + 1, ex - sx - 1, sh);
    cv.px(sx, fy + 1, INK); cv.px(ex, fy + 1, INK); cv.hline(sx + 1, fy + 2, ex - sx - 1, INK);
  }
  return fy + 2;
}
function iconToldo() {
  const c = new Canvas(32, 32);
  awning(c, 2, 8, 28, 7, 6, 7);
  return svg(c, 16, [], 'Mercadillo');
}
function miniPuesto(c, ox, oy) {
  const bottom = awning(c, ox + 2, oy + 3, 24, 6, 4, 5);
  const wood = '#9C6535', woodL = '#C98B52', woodD = '#6B3F1D', ink = '#3B2410';
  // postes
  for (const px of [ox + 3, ox + 23]) { c.rect(px, bottom - 1, 2, 26 - bottom + oy, woodD); }
  // mostrador
  const cy = oy + 19;
  c.rect(ox + 1, cy, 26, 7, ink);
  c.rect(ox + 2, cy + 1, 24, 2, woodL); c.rect(ox + 2, cy + 3, 24, 3, wood);
  for (const vx of [ox + 8, ox + 14, ox + 20]) c.vline(vx, cy + 3, 3, woodD);
}
function iconAvatar() {
  const c = new Canvas(32, 32);
  const bands = ['#FFE7C2', '#FFDDB0', '#FFD39E', '#FFC98C'];
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const corner = (x < 3 || x > 28) && (y < 3 || y > 28) && Math.hypot(x < 3 ? 3 - x : x - 28, y < 3 ? 3 - y : y - 28) > 3;
    if (!corner) c.px(x, y, bands[Math.min(3, Math.floor(y / 8))]);
  }
  miniPuesto(c, 2, 2);
  return svg(c, 16, [], 'Mercadillo');
}

const files = { 'banner.svg': puesto(), 'icono-toldo.svg': iconToldo(), 'icono-avatar.svg': iconAvatar() };
for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), s);
console.log('ok', Object.keys(files));
