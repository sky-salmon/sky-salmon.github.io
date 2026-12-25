/* sky-salmon — drawing a song's numbered score and the 15 keys on a canvas, for the pictures (music-picture.js) and the
 * video (music-video.js): the same scene behind, the same digits and keys. */
export const M = window.MusicScore;
export const INK = '#fffaf0', GOLD = '#e9c27a', HOT = '#ffcf74', RED = '#e8594c';
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const image = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('background')); i.src = src; });

// the typefaces: the page's digits, and a serif for the words; the characters used are fetched before drawing
export async function faces(words) {
  const css = getComputedStyle(document.body), NUM = css.getPropertyValue('--font-mono') || 'sans-serif', WORD = `"Noto Serif TC", ${css.getPropertyValue('--font-serif-tc') || 'serif'}`;
  await Promise.all([document.fonts.load(`500 40px ${NUM}`, '0123456789()'), document.fonts.load(`700 40px ${NUM}`, '1234567'), document.fonts.load(`700 60px ${WORD}`, words + '《》…')]);
  return { NUM, WORD };
}
export const scene = () => image(new URL('../img/home-video.jpg', import.meta.url).href);

/* W × H: the picture; U: a pixel of a 1080-line picture; key: the keys' { x, y, s(ize), g(ap) }; box: the score's place;
 * geo: MusicScore.paginate(…); focus: which part of the scene shows (0 left – 1 right); edge: the shade at its right;
 * plain: white line art, as on paper */
export function painter({ lay, geo, glyphs, photo, W, H, U, key, box, focus, edge, plain, NUM, WORD }) {
  const fs = geo.fs;
  const text = (c, s, x, y, size, o = {}) => { c.font = `${o.w || 500} ${size}px ${o.f || NUM}`; c.textAlign = o.a || 'center'; c.fillStyle = o.c || INK; c.fillText(s, x, y); };
  function back() {
    const c = canvas(W, H), g = c.getContext('2d', { alpha: false }), k = Math.max(W / photo.width, H / photo.height), w = photo.width * k, h = photo.height * k;
    g.drawImage(photo, (W - w) * focus, (H - h) * 0.4, w, h);
    const down = g.createLinearGradient(0, 0, 0, H); [[0, .6], [.3, .5], [1, .64]].forEach(([p, a]) => down.addColorStop(p, `rgba(4,4,5,${a})`));
    const over = g.createLinearGradient(0, 0, W, 0); [[0, .62], [.55, .5], [1, edge]].forEach(([p, a]) => over.addColorStop(p, `rgba(4,4,5,${a})`));
    g.fillStyle = down; g.fillRect(0, 0, W, H); g.fillStyle = over; g.fillRect(0, 0, W, H);
    return c;
  }
  const box15 = k => ({ x: key.x + (k % 5) * (key.s + key.g), y: key.y + Math.floor(k / 5) * (key.s + key.g) });
  const round = (g, x, y, s, r) => { g.beginPath(); g.roundRect ? g.roundRect(x, y, s, s, r) : g.rect(x, y, s, s); };
  // one key: `lit` 0–1 how brightly it glows, `cue` 0–1 how near its next note is, `wave` 0–1 the ring running outwards
  function drawKey(g, k, lit, cue, wave) {
    const { x, y } = box15(k), s = key.s, cx = x + s / 2, cy = y + s / 2, r = s * 0.2, kind = glyphs[k], q = s / 48 * (plain ? 1.24 : 0.92);
    g.save(); if (lit) { const z = 1 - 0.045 * lit; g.translate(cx, cy); g.scale(z, z); g.translate(-cx, -cy); }
    round(g, x, y, s, r); g.fillStyle = 'rgba(10,9,8,.46)'; g.fill();
    if (lit) {
      const glow = g.createRadialGradient(cx, cy, 0, cx, cy, s * 0.72); glow.addColorStop(0, `rgba(233,194,122,${0.62 * lit})`); glow.addColorStop(1, `rgba(233,194,122,${0.1 * lit})`);
      g.fillStyle = glow; g.fill(); g.shadowColor = `rgba(255,206,120,${0.85 * lit})`; g.shadowBlur = 34 * U * lit;
    }
    g.lineWidth = (lit ? 3 : plain ? 4.4 : 2.4) * U; g.strokeStyle = lit > 0.05 ? `rgba(255,${Math.round(246 - 24 * lit)},${Math.round(228 - 78 * lit)},${0.55 + 0.45 * lit})` : `rgba(255,246,228,${plain ? 0.95 : k % 7 ? 0.5 : 0.62})`; g.stroke(); g.shadowBlur = 0;
    g.lineWidth = (plain ? 2.7 : 2.4) * U; g.strokeStyle = lit > 0.3 ? HOT : plain ? 'rgba(255,250,240,.95)' : 'rgba(233,194,122,.86)';
    if (kind !== 'circle') { const d = (kind === 'root' ? 16 : 14) * q; g.beginPath(); g.moveTo(cx, cy - d); g.lineTo(cx + d, cy); g.lineTo(cx, cy + d); g.lineTo(cx - d, cy); g.closePath(); g.stroke(); }
    if (kind !== 'diamond') { g.beginPath(); g.arc(cx, cy, (kind !== 'root' ? 13 : plain ? 10.5 : 12.5) * q, 0, 7); g.stroke(); }
    if (cue) { const m = s * (0.07 - 0.05 * (1 - cue)); round(g, x + m, y + m, s - 2 * m, r * 0.8); g.lineWidth = 2.6 * U; g.strokeStyle = `rgba(255,216,146,${cue})`; g.stroke(); }
    if (wave > 0 && wave < 1) { g.save(); round(g, x, y, s, r); g.clip(); g.beginPath(); g.arc(cx, cy, s * (0.12 + 0.62 * wave), 0, 7); g.lineWidth = 3 * U; g.strokeStyle = `rgba(255,220,150,${0.8 * (1 - wave)})`; g.stroke(); g.restore(); }
    const n = s * 0.235, o = Math.floor(k / 7); text(g, String(k % 7 + 1), cx, cy + n * 0.36, n, { c: lit > 0.3 ? '#ffe9b8' : INK });
    g.fillStyle = lit > 0.3 ? '#ffe9b8' : INK; for (let i = 0; i < o; i++) { g.beginPath(); g.arc(cx, cy - n * (0.58 + i * 0.27), n * 0.085, 0, 7); g.fill(); }
    g.restore();
  }
  function digits(g, i, color, weight) {
    const m = lay.moments[i], l = M.lineAt(geo, m.p), x = box.x + M.xAt(geo, l, m.p);
    m.ks.forEach((k, j) => {
      const y = box.y + M.yAt(geo, l, m, j); text(g, String(k % 7 + 1), x, y, fs, { c: color, w: weight });
      for (let o = 0; o < Math.floor(k / 7); o++) { g.beginPath(); g.arc(x, y - fs * (0.86 + o * 0.2), fs * 0.068, 0, 7); g.fill(); }
    });
  }
  function sheet(n) {
    const c = canvas(W, H), g = c.getContext('2d'), pg = geo.pages[n];
    pg.forEach(l => {
      const count = Math.min(geo.cols, lay.bars - l.bar), t = Math.max(2, fs * (plain ? 0.13 : 0.075));
      text(g, plain ? `(${l.bar + 1})` : String(l.bar + 1), box.x - (plain ? fs * 0.9 : 0), box.y + l.y - fs * 0.42, fs * (plain ? 0.62 : 0.54), { a: 'left', c: plain ? INK : 'rgba(255,226,166,.8)' });
      g.fillStyle = plain ? INK : 'rgba(255,250,240,.85)'; for (let b = 0; b <= count; b++) g.fillRect(box.x + b * geo.bw - t / 2, box.y + l.y, t, l.h);
    });
    const [a, b] = M.momentsOn(lay, geo, pg); for (let i = a; i < b; i++) digits(g, i, INK, 500);
    return c;
  }
  // the title centred on `mid`, as large as fits `room`, on two lines (or cut) when it is long; `y` is its last line
  function heading(g, title, mid, y, most, least, room) {
    const full = `《${title}》`; let size = most; const fits = s => { g.font = `700 ${size}px ${WORD}`; return g.measureText(s).width <= room; };
    while (size > least && !fits(full)) size -= 2 * U;
    let lines = [full];
    if (!fits(full)) {
      const ch = [...full]; let a = ''; while (ch.length && fits(a + ch[0])) a += ch.shift();
      let b = ch.join(''); if (!fits(b)) { while (b && !fits(b + '…')) b = [...b].slice(0, -1).join(''); b += '…'; } lines = [a, b];
    }
    lines.forEach((s, i) => text(g, s, mid, y + (i - (lines.length - 1)) * size * 1.25, size, { w: 700, f: WORD }));
  }
  return { text, back, place: box15, drawKey, digits, sheet, heading };
}
