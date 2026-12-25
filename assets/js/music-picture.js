/* sky-salmon — a song as pictures (圖片譜): the numbered score three lines to a picture, the 15 numbered keys beside it.
 *
 *   const book = await makePictures({ kit, title, sign, cols, width })   // kit = CandleMusic.videoKit()
 *   book.pages, book.draw(ctx, n)                                        // one picture on a canvas of book.width × book.height
 *   await book.files({ sizes, onProgress })                              // [File] .jpg — sizes: how many pages each file joins, top to bottom
 *   cut('each', 5, 14) → [5, 5, 4]   cut('div', 2, 14) → [7, 7]          // ways to cut 14 pages */
import { M, canvas, faces, scene, painter } from './music-draw.js';

// n pages into files: one each, `k` to a file, or `k` files as even as can be (the first ones take what is left over)
export function cut(how, k, n) {
  if (how === 'one') return Array(n).fill(1);
  k = Math.min(n, Math.max(1, Math.round(k) || 1));
  if (how === 'div') return Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));
  return Array.from({ length: Math.ceil(n / k) }, (_, i) => Math.min(k, n - i * k));
}
/* how wide a picture can be when `n` are joined. Browsers refuse a canvas that is too large: on phones older iPhones stop at
 * 16.7 million pixels, elsewhere some stop at 32,767 pixels high. Past that the whole picture is made smaller, not cut off. */
export function widthFor(n, phone) {
  const full = phone ? 1920 : 2560, fits = phone ? Math.sqrt(2 * 16.7e6 / n) : 2 * 32700 / n;
  return Math.floor(Math.min(full, fits) / 4) * 4;
}
const COUNT = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

export async function makePictures({ kit, title, sign, cols, width }) {
  const W = width, H = Math.round(width / 2), U = H / 1080, { song } = kit, lay = M.layout(song.notes, song.bpm);
  const most = Math.max(...lay.moments.map(m => m.ks.length)), hands = `${COUNT[most] || most}指版`, left = `樂器：${kit.instrument.name}`, right = `速度：${song.bpm} BPM`;
  const { NUM, WORD } = await faces(title + sign + hands + left + right), photo = await scene();
  const box = { x: 96 * U, y: 12 * U, w: 1136 * U, h: 922 * U }, key = { x: 1304 * U, y: 289 * U, s: 140.4 * U, g: 24.3 * U }, end = key.x + 5 * key.s + 4 * key.g, mid = (key.x + end) / 2;
  const geo = M.paginate(lay, box.w, box.h, cols, 10 * U, 41 * U, cols > 4 ? 4 : 3);
  const p = painter({ lay, geo, glyphs: kit.glyphs, photo, W, H, U, key, box, focus: 0.5, edge: .34, plain: true, NUM, WORD });
  const still = canvas(W, H);
  {
    const g = still.getContext('2d', { alpha: false }), o = { w: 700, f: WORD }; g.drawImage(p.back(), 0, 0);
    p.heading(g, title, mid, 160 * U, 94 * U, 46 * U, end - key.x + 30 * U); p.text(g, hands, mid, 240 * U, 57 * U, o);
    for (let k = 0; k < 15; k++) p.drawKey(g, k, 0, 0, 0);
    p.text(g, left, key.x, 842 * U, 44 * U, { ...o, a: 'left' }); p.text(g, right, end, 842 * U, 44 * U, { ...o, a: 'right' });
    if (sign) p.text(g, sign, mid, 940 * U, 58 * U, o);
  }
  const pages = geo.pages.length;
  function draw(g, n) {
    g.drawImage(still, 0, 0); g.drawImage(p.sheet(n), 0, 0);
    p.text(g, `${n + 1} / ${pages}`, end, 1024 * U, 30 * U, { a: 'right', c: 'rgba(255,250,240,.75)' });
  }
  const jpg = c => new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('picture'))), 'image/jpeg', 0.93));
  async function files({ sizes, onProgress = () => {} }) {
    const name = title.replace(/[\\/:*?"<>|#]+/g, '_').slice(0, 50).trim() || 'song', out = [], all = sizes.length, long = sizes.some(n => n > 1);
    let from = 0;
    for (let i = 0; i < all; i++) {
      const n = sizes[i], c = canvas(W, H * n), g = c.getContext('2d', { alpha: false });
      for (let j = 0; j < n; j++) { g.save(); g.translate(0, H * j); draw(g, from + j); g.restore(); }
      const no = long ? (all > 1 ? `_長圖${i + 1}` : '_長圖') : `_${String(i + 1).padStart(2, '0')}`;
      out.push(new File([await jpg(c)], `${name}${no}.jpg`, { type: 'image/jpeg' })); c.width = c.height = 0; from += n;
      onProgress((i + 1) / all); await new Promise(r => setTimeout(r));
    }
    return out;
  }
  return { width: W, height: H, pages, bars: lay.bars, draw, files };
}

// the files in one .zip, stored as they are (a .jpg does not get smaller)
export async function zip(files) {
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = table[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const parts = [], central = []; let at = 0;
  const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  for (const f of files) {
    const d = new Uint8Array(await f.arrayBuffer()), n = new TextEncoder().encode(f.name), sum = crc(d);
    const head = (sig, extra) => { const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0; const w2 = x => { v.setUint16(o, x, true); o += 2; }, w4 = x => { v.setUint32(o, x, true); o += 4; };
      w4(sig); if (extra) w2(20); w2(20); w2(0x800); w2(0); w2(time); w2(date); w4(sum); w4(d.length); w4(d.length); w2(n.length); w2(0); if (extra) { w2(0); w2(0); w2(0); w4(0); w4(at); } return new Uint8Array(v.buffer); };
    central.push(head(0x02014b50, true), n); parts.push(head(0x04034b50, false), n, d); at += 30 + n.length + d.length;
  }
  const size = central.reduce((s, x) => s + x.length, 0), v = new DataView(new ArrayBuffer(22));
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
  return new Blob([...parts, ...central, new Uint8Array(v.buffer)], { type: 'application/zip' });
}
