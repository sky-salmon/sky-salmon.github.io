/* sky-salmon — a song as a video: the numbered score with its playhead, the 15 keys lighting up, and the sound.
 * Loaded only when a video is made (music-export-ui.js).
 *
 *   const film = await makeFilm({ kit, title, sign, wide, cols, height })   // kit = CandleMusic.videoKit()
 *   film.draw(ctx, seconds)                                                 // any frame, for the preview
 *   const blob = await film.encode({ onProgress, signal })                  // an .mp4 (H.264 + AAC), made in the browser
 *
 * Frames are drawn on a canvas and encoded with WebCodecs, faster than playing the song where the device can; the sound
 * is the page's own instrument, room and compressor, rendered offline. Packed by Mediabunny (vendor/video-mux.js). */
import { M, GOLD, HOT, RED, clamp, canvas, faces, scene, painter } from './music-draw.js';

const FPS = 30, LEAD = 1, TAIL = 2.8, PIECE = 20;          // seconds: before the first note, after the last, sound made at a time
const lastUpTo = (list, v) => { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m] <= v) lo = m + 1; else hi = m; } return lo - 1; };

export async function makeFilm({ kit, title, sign, wide, cols, height }) {
  const W = wide ? Math.round(height * 16 / 9) : Math.round(height * 9 / 16), H = height, U = (wide ? H : W) / 1080;   // U: a pixel of a 1080-line picture
  const { song, rate } = kit, lay = M.layout(song.notes, song.bpm);
  const info = `樂器：${kit.instrument.name}　速度：${Math.round(song.bpm * rate)} BPM`;
  const { NUM, WORD } = await faces(title + sign + info), photo = await scene();

  // ── places ──
  const box = wide ? { x: 74 * U, y: 84 * U, w: 1130 * U, h: 900 * U } : { x: 62 * U, y: 250 * U, w: 956 * U, h: 940 * U };
  const key = wide ? { x: 1272 * U, y: 356 * U, s: 102 * U, g: 18 * U } : { x: 118 * U, y: 1262 * U, s: 146 * U, g: 28 * U };
  const mid = wide ? key.x + (5 * key.s + 4 * key.g) / 2 : W / 2;
  const geo = M.paginate(lay, box.w, box.h, cols, 10 * U, (wide ? 40 : 38) * U);

  // ── times, in the film's seconds ──
  const at = t => LEAD + t / 1000 / rate, songAt = s => (s - LEAD) * 1000 * rate;
  const notes = song.notes.map(([t, k]) => [at(t), k]).sort((a, b) => a[0] - b[0]);
  const hits = Array.from({ length: 15 }, () => []); notes.forEach(([t, k]) => hits[k].push(t));
  const when = lay.moments.map(m => at(m.t)), duration = notes[notes.length - 1][0] + TAIL;

  // ── layers ──
  const { text, back, place, drawKey, digits, sheet, heading } = painter({ lay, geo, glyphs: kit.glyphs, photo, W, H, U, key, box, focus: wide ? 0.5 : 0.74, edge: wide ? .34 : .5, NUM, WORD });
  const bare = back(), still = canvas(W, H);
  {
    const g = still.getContext('2d', { alpha: false }); g.drawImage(bare, 0, 0);
    heading(g, title, mid, (wide ? 236 : 176) * U, (wide ? 84 : 92) * U, 44 * U, wide ? 5 * key.s + 4 * key.g + 40 * U : W - 130 * U);
    text(g, info, mid, (wide ? 800 : 1838) * U, (wide ? 30 : 32) * U, { w: 700, f: WORD, c: 'rgba(255,250,240,.88)' });
    if (sign) text(g, sign, mid, (wide ? 872 : 1888) * U, (wide ? 36 : 32) * U, { w: 700, f: WORD, c: GOLD });
    for (let k = 0; k < 15; k++) drawKey(g, k, 0, 0, 0);
  }

  // ── a frame ──
  let page = -1, layer = null;
  function draw(g, s) {
    const p = clamp(M.placeAt(lay, songAt(s)), 0, lay.bars * geo.S - 0.01), l = M.lineAt(geo, p);
    if (l.page !== page) { page = l.page; layer = sheet(page); }
    g.globalAlpha = 1; g.drawImage(still, 0, 0);
    // the playhead, under the digits
    const x = box.x + M.xAt(geo, l, p), y = box.y + l.y, w = Math.max(2, 4 * U);
    g.fillStyle = 'rgba(232,89,76,.22)'; g.fillRect(x - w * 1.8, y, w * 3.6, l.h); g.fillStyle = RED; g.fillRect(x - w / 2, y, w, l.h);
    const first = geo.pages[page][0].bar * geo.S, since = page ? s - at(M.timeAt(lay, first)) : 1;
    g.globalAlpha = clamp(0.25 + since / 0.2, 0, 1); g.drawImage(layer, 0, 0); g.globalAlpha = 1;
    const i = lastUpTo(when, s + 0.004); if (i >= 0 && s - when[i] < 0.42 && M.lineAt(geo, lay.moments[i].p).page === page) digits(g, i, HOT, 700);
    for (let k = 0; k < 15; k++) {
      const h = hits[k], j = lastUpTo(h, s + 0.004), ago = j >= 0 ? s - h[j] : 9, next = j + 1 < h.length ? h[j + 1] - s : 9;
      const lit = ago < 0.23 ? 1 : clamp(1 - (ago - 0.23) / 0.45, 0, 1), cue = clamp(1 - next / 0.42, 0, 1), wave = ago < 0.8 ? ago / 0.8 : 0;
      if (!lit && !cue && !wave) continue;
      const b = place(k), e = Math.ceil(key.g * 0.48); g.drawImage(bare, b.x - e, b.y - e, key.s + 2 * e, key.s + 2 * e, b.x - e, b.y - e, key.s + 2 * e, key.s + 2 * e);
      drawKey(g, k, lit, cue, wave);
    }
    const bar = 6 * U; g.fillStyle = 'rgba(255,250,240,.12)'; g.fillRect(0, H - bar, W, bar); g.fillStyle = GOLD; g.fillRect(0, H - bar, W * clamp(s / duration, 0, 1), bar);
  }

  // ── the file ──
  async function encode({ onProgress = () => {}, signal } = {}) {
    const lib = await import(new URL('vendor/video-mux.js', import.meta.url).href);
    const rateBits = Math.round(2.6e6 * Math.pow(Math.min(W, H) / 1080, 1.5));
    const codec = await lib.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: W, height: H, bitrate: rateBits });
    if (!codec) throw Object.assign(new Error('no video encoder'), { code: 'unsupported' });
    if (!(await lib.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 44100 }))) lib.registerAacEncoder();
    const out = new lib.Output({ format: new lib.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new lib.BufferTarget() });
    const c = canvas(W, H), g = c.getContext('2d', { alpha: false });
    const video = new lib.CanvasSource(c, { codec, bitrate: rateBits, keyFrameInterval: 4, latencyMode: 'quality' });
    const audio = new lib.AudioBufferSource({ codec: 'aac', bitrate: 160e3 });
    out.addVideoTrack(video, { frameRate: FPS }); out.addAudioTrack(audio); out.setMetadataTags({ title });
    const stop = () => { if (signal && signal.aborted) throw Object.assign(new Error('cancelled'), { code: 'cancelled' }); };
    const breathe = () => new Promise(r => { const m = new MessageChannel(); m.port1.onmessage = () => { m.port1.close(); r(); }; m.port2.postMessage(0); });
    try {
      await out.start();
      const total = Math.ceil(duration * FPS), end = total / FPS;
      for (let from = 0; from < end; from += PIECE) {      // sound and pictures of the same stretch, by turns
        stop(); const len = Math.min(PIECE, end - from);
        await audio.add(await kit.sound(notes, from, len));
        for (let f = Math.round(from * FPS); f < Math.round((from + len) * FPS); f++) {
          stop(); draw(g, f / FPS); await video.add(f / FPS, 1 / FPS);
          if (f % 8 === 0) { onProgress(f / total); await breathe(); }
        }
      }
      video.close(); audio.close(); await out.finalize(); onProgress(1);
      return { blob: new Blob([out.target.buffer], { type: 'video/mp4' }), codec };
    } catch (e) { try { await out.cancel(); } catch (e2) { /* already stopped */ } throw e; }
  }
  return { width: W, height: H, duration, pages: geo.pages.length, draw, encode, middle: when[Math.floor(when.length * 0.32)] + 0.06 };
}
// can this browser make a video at all?
export const canMake = () => typeof VideoEncoder !== 'undefined' && !!(window.OfflineAudioContext || window.webkitOfflineAudioContext);
