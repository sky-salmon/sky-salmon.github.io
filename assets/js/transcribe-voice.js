/* sky-salmon — 音檔轉樂譜, for a song with singing: the voice is taken out of the recording and becomes the tune.
 *
 *   const { voice, rest } = await separate(left, right, net)   // in: 44100 Hz; out: 22050 Hz mono. net: Spleeter's voice network
 *   const sung = await sungNotes(voice)                        // { notes: [{ t, d, midi, amp, mean, hit, gap }], share } what is sung
 *   const beat = await findBeat(rest)                          // { step, marks, steady, ok }: the band's sixteenth notes
 *   const all  = joinBand(sung.notes, bandNotes, { beat, shift, chords, findTune, snap })   // notes for toSky, voice: true = the tune
 *
 * A singer slides between notes and drags behind the beat. Written down as it is, that sounds like stray notes (people in
 * Sky are 6–8 % of a step off their beat, a pop singer was 19 % off, tapping at random gives 25 %). So the voice
 * is put on the band's beat, one main note to a slot, and slides are joined to the note they lead to. */
import { FFT } from './transcribe-sky.js';

const SR = 22050, pc = m => ((m % 12) + 12) % 12;
const tick = () => new Promise(r => setTimeout(r));
const quantile = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };

/* ---- the voice and the rest ---- */
// Spleeter (Deezer, MIT): the spectrogram, 4096 points every 1024, 512 frames at a time, its lower 1024 lines (to 11 kHz)
const N = 4096, HOP = 1024, T = 512, F = 1024;
const hann = n => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
// net: Float32Array [1, 2, 512, 1024] (left, right) → the voice's share of it, the same shape
export async function separate(left, right, net, onProgress = () => {}) {
  // (put back together at half the rate: the 1024 lines the network sees are exactly what 22050 Hz can hold)
  const n = left.length, half = N / 2, hop = HOP / 2, frames = Math.floor((n + N) / HOP) + 2, len = Math.ceil(n / 2);
  const fwd = new FFT(N), inv = new FFT(half), W = hann(N), w = hann(half), re = new Float64Array(N), im = new Float64Array(N), a = new Float64Array(half), b = new Float64Array(half);
  const voice = new Float32Array(len), rest = new Float32Array(len), x = new Float32Array(2 * T * F), Z = new Float32Array(4 * T * (F + 1));
  // what the overlapping windows add up to
  const sum = new Float64Array(hop); for (let i = 0; i < half; i++) sum[i % hop] += w[i] * w[i];
  for (let from = 0; from < frames; from += T) {
    x.fill(0); const m = Math.min(T, frames - from);
    for (let f = 0; f < m; f++) {
      const s0 = (from + f) * HOP - N;
      for (let i = 0; i < N; i++) { const s = s0 + i, on = s >= 0 && s < n; re[i] = on ? left[s] * W[i] : 0; im[i] = on ? right[s] * W[i] : 0; }
      fwd.run(re, im);
      for (let k = 0; k <= F; k++) {      // two real signals out of one transform
        const j = (N - k) % N, lr = (re[k] + re[j]) / 2, li = (im[k] - im[j]) / 2, rr = (im[k] + im[j]) / 2, ri = (re[j] - re[k]) / 2, z = 4 * (f * (F + 1) + k);
        Z[z] = lr; Z[z + 1] = li; Z[z + 2] = rr; Z[z + 3] = ri;
        if (k < F) { x[f * F + k] = Math.hypot(lr, li); x[(T + f) * F + k] = Math.hypot(rr, ri); }
      }
    }
    const y = await net(x);
    for (let f = 0; f < m; f++) {
      a.fill(0); b.fill(0);
      for (let k = 0; k < F; k++) {
        const mask = q => { const v = y[q], r = x[q] - v; return (v * v + 5e-11) / (v * v + r * r + 1e-10); };
        const z = 4 * (f * (F + 1) + k), ml = mask(f * F + k), mr = mask((T + f) * F + k), j = (half - k) % half;
        // both channels to one, at half the rate (hence the 1/4); the voice as the real part, all of it as the imaginary
        const vr = (Z[z] * ml + Z[z + 2] * mr) / 4, vi = (Z[z + 1] * ml + Z[z + 3] * mr) / 4, ar = (Z[z] + Z[z + 2]) / 4, ai = (Z[z + 1] + Z[z + 3]) / 4;
        a[k] += vr - ai; b[k] += vi + ar; if (k) { a[j] += vr + ai; b[j] += ar - vi; }
      }
      inv.run(a, b, true);
      const s0 = ((from + f) * HOP - N) / 2;
      for (let i = 0; i < half; i++) { const s = s0 + i; if (s < 0 || s >= len) continue; const g = w[i] / sum[i % hop]; voice[s] += a[i] * g; rest[s] += (b[i] - a[i]) * g; }
    }
    onProgress(Math.min(1, (from + T) / frames)); await tick();
  }
  return { voice, rest };
}

/* ---- what is sung ---- */
const STEP = 220, WIN = 1024, LAGS = 330;                       // a pitch every 10 ms, from 67 Hz up
const LOW = 40, HIGH = 82, FINE = 5;                            // E2 … A♯5, in fifths of a semitone
export async function sungNotes(v, onProgress = () => {}) {
  const n = Math.max(0, Math.floor((v.length - WIN - LAGS - 1) / STEP)), S = (HIGH - LOW) * FINE, time = i => (i * STEP + (WIN + LAGS) / 2) / SR, sec = STEP / SR;
  if (n < 50) return { notes: [], share: 0 };
  // YIN: how well the sound repeats after each lag
  const size = 2048, fft = new FFT(size), re = new Float64Array(size), im = new Float64Array(size), cm = new Float64Array(LAGS), sal = new Float32Array(n * S), rms = new Float64Array(n);
  const at = Array.from({ length: S }, (_, s) => { const lag = SR / (440 * 2 ** ((LOW + s / FINE - 69) / 12)), i = Math.floor(lag); return [i, lag - i]; });
  for (let t = 0; t < n; t++) {
    const o = t * STEP; re.fill(0); im.fill(0); for (let i = 0; i < WIN + LAGS; i++) { im[i] = v[o + i]; if (i < WIN) re[i] = v[o + i]; }
    fft.run(re, im);
    for (let k = 0; k <= size / 2; k++) {
      const j = (size - k) % size, ar = (re[k] + re[j]) / 2, ai = (im[k] - im[j]) / 2, br = (im[k] + im[j]) / 2, bi = (re[j] - re[k]) / 2, cr = ar * br + ai * bi, ci = ar * bi - ai * br;
      re[k] = cr; im[k] = ci; re[j] = cr; im[j] = -ci;
    }
    fft.run(re, im, true);
    let e0 = 0; for (let i = 0; i < WIN; i++) e0 += v[o + i] * v[o + i];
    rms[t] = 20 * Math.log10(Math.sqrt(e0 / WIN) + 1e-6);
    let e = e0, sum = 0; for (let l = 0; l < LAGS; l++) { const d = Math.max(0, e0 + e - 2 * re[l]); sum += d; cm[l] = l ? d * l / Math.max(sum, 1e-12) : 1; e += v[o + l + WIN] ** 2 - v[o + l] ** 2; }
    for (let s = 0; s < S; s++) { const [i, f] = at[s]; sal[t * S + s] = 1 - (cm[i] * (1 - f) + cm[Math.min(i + 1, LAGS - 1)] * f); }
    if (t % 2000 === 0) { onProgress(0.6 * t / n); await tick(); }
  }
  const loud = quantile(rms, 0.9);
  // a smooth path through it: a pitch, or silence, for every frame
  const K = 12, QUIET = 0.55, SWITCH = 0.6, back = new Uint8Array(n * (S + 1)), path = new Int32Array(n); let cost = new Float64Array(S + 1), next = new Float64Array(S + 1);
  for (let t = 0; t < n; t++) {
    let q = 0; for (let s = 1; s < S; s++) if (cost[s] > cost[q]) q = s;
    const on = rms[t] > loud - 26, rest = cost[S]; let top = -Infinity;
    for (let s = 0; s < S; s++) {
      let b = -Infinity, w = 0; for (let o = Math.max(-K, -s), z = Math.min(K, S - 1 - s); o <= z; o++) { const c = cost[s + o] - 0.06 * Math.abs(o); if (c > b) { b = c; w = o + K; } }
      if (rest - SWITCH > b) { b = rest - SWITCH; w = 255; }
      next[s] = b + (on ? Math.max(0, sal[t * S + s]) : 0); back[t * (S + 1) + s] = w; if (next[s] > top) top = next[s];
    }
    const stay = rest > cost[q] - SWITCH; next[S] = (stay ? rest : cost[q] - SWITCH) + QUIET; back[t * (S + 1) + S] = stay ? 255 : q; top = Math.max(top, next[S]);
    for (let s = 0; s <= S; s++) next[s] -= top; [cost, next] = [next, cost];
    if (t % 4000 === 0) { onProgress(0.6 + 0.35 * t / n); await tick(); }
  }
  let s = 0; for (let i = 1; i <= S; i++) if (cost[i] > cost[s]) s = i;
  for (let t = n - 1; t >= 0; t--) { path[t] = s; const b = back[t * (S + 1) + s]; s = s === S ? (b === 255 ? S : b) : b === 255 ? S : s + b - K; }
  // the singer's own tuning, off by a fraction of a semitone
  let sx = 0, sy = 0, voiced = 0; const g = new Float64Array(n).fill(NaN); path.forEach((p, t) => { if (p === S) return; g[t] = LOW + p / FINE; sx += Math.cos(2 * Math.PI * g[t]); sy += Math.sin(2 * Math.PI * g[t]); voiced++; });
  const off = Math.atan2(sy, sx) / (2 * Math.PI); for (let t = 0; t < n; t++) g[t] -= off;
  // semitones: leaving one costs, being away from it costs; extra: semitones the song doesn't use
  const steps = (extra, change) => {
    const out = [], M = HIGH - LOW;
    for (let t = 0; t < n; t++) {
      if (path[t] === S) continue; let u = t; while (u < n && path[u] !== S) u++;
      if (u - t >= 6) {
        const bk = new Uint8Array((u - t) * M); let c = new Float64Array(M);
        for (let k = 0; k < u - t; k++) { let q = 0; for (let m = 1; m < M; m++) if (c[m] > c[q]) q = m; const from = c[q] - change; for (let m = 0; m < M; m++) { const sw = k && from > c[m]; bk[k * M + m] = sw ? q : m; } c = c.map((x, m) => (k && from > x ? from : x) - Math.min(2, Math.abs(g[t + k] - LOW - m)) - extra[m]); }
        const z = new Uint8Array(u - t); let m = c.indexOf(Math.max(...c)); for (let k = u - t - 1; k >= 0; k--) { z[k] = m; m = bk[k * M + m]; }
        for (let k = 1, a = 0; k <= u - t; k++) if (k === u - t || z[k] !== z[a]) { if (k - a >= 7) out.push([t + a, t + k, LOW + z[a]]); a = k; }
      }
      t = u;
    }
    return out;
  };
  const M = HIGH - LOW, h = new Float64Array(12); steps(new Float64Array(M), 4.5).forEach(([a, b, m]) => { h[pc(m)] += b - a; });
  const major = [0, 2, 4, 5, 7, 9, 11], fit = k => major.reduce((q, x) => q + h[(k + x) % 12], 0); let key = 0; for (let k = 1; k < 12; k++) if (fit(k) > fit(key)) key = k;
  // (a voice slides through the semitones between: off the song's scale a note has to be clearly held)
  const notes = steps(Float64Array.from({ length: M }, (_, m) => (major.includes(pc(LOW + m - key)) ? 0 : 0.3)), 5.5);
  // the short start or tail of a slide belongs to the longer note it runs into
  for (let k = 0; k < notes.length;) {
    const [a, b, m] = notes[k];
    if (b - a < 13) {
      const nx = notes[k + 1], pv = notes[k - 1], to = [nx && nx[0] === b ? nx : null, pv && pv[1] === a ? pv : null].find(q => q && Math.abs(q[2] - m) <= 3 && q[1] - q[0] > b - a);
      if (to) { to[0] = Math.min(to[0], a); to[1] = Math.max(to[1], b); notes.splice(k, 1); continue; }
    }
    k++;
  }
  // a syllable on the same pitch: the level dips and comes back
  const r = rms.map((x, i) => ((rms[i - 1] ?? 0) + x + (rms[i + 1] ?? 0)) / 3), most = (a, b) => { let x = -Infinity; for (let i = Math.max(0, a); i < Math.min(n, b); i++) x = Math.max(x, r[i]); return x; }, least = (a, b) => { let x = Infinity; for (let i = Math.max(0, a); i < Math.min(n, b); i++) x = Math.min(x, r[i]); return x; };
  const out = [];
  notes.forEach(([a, b, midi]) => {
    const cut = [a];
    for (let k = a + 10; k < b - 7;) { const c = cut[cut.length - 1]; if (r[k] === least(Math.max(c, k - 15), k + 16) && most(c, k) - r[k] > 4 && most(k, Math.min(b, k + 20)) - r[k] > 4) { cut.push(k); k += 10; } else k++; }
    cut.forEach((x, i) => {
      const y = cut[i + 1] ?? b, w = Array.from(g.subarray(x + 3, Math.max(x + 6, y - 2))).filter(q => !Number.isNaN(q)).sort((p, q) => p - q);
      out.push({ t: time(x), d: (y - x) * sec, midi, amp: Math.min(1, Math.max(0.2, (most(x, y) - loud + 26) / 26)), mean: w.length ? (w[(w.length - 1) >> 1] + w[w.length >> 1]) / 2 : midi });
    });
  });
  // is it a new syllable? the sound changes, or there was a rest before
  const fl = flux(v, 110), top = quantile(fl, 0.9) || 1;
  out.forEach((q, i) => { const a = Math.floor((q.t * SR - 512) / 110); let x = 0; for (let j = Math.max(0, a - 14); j < Math.min(fl.length, a + 8); j++) x = Math.max(x, fl[j]); q.hit = x / top; q.gap = i ? q.t - out[i - 1].t - out[i - 1].d : 9; });
  onProgress(1);
  return { notes: out, share: voiced / n };
}
// how much new sound comes in, every `hop` samples, above its own running mean
function flux(x, hop) {
  const size = 1024, fft = new FFT(size), W = hann(size), n = Math.max(0, Math.floor((x.length - size) / hop) + 1), re = new Float64Array(size), im = new Float64Array(size), d = new Float64Array(n), L = size / 2 + 1;
  let prev = new Float64Array(L), a = new Float64Array(L), b = new Float64Array(L);
  for (let t = 0; t < n; t += 2) {
    for (let i = 0; i < size; i++) { re[i] = x[t * hop + i] * W[i]; im[i] = t + 1 < n ? x[(t + 1) * hop + i] * W[i] : 0; }
    fft.run(re, im); let p = 0, q = 0;
    for (let k = 0; k < L; k++) {
      const j = (size - k) % size; a[k] = Math.log1p(25 * Math.hypot(re[k] + re[j], im[k] - im[j])); b[k] = Math.log1p(25 * Math.hypot(im[k] + im[j], re[j] - re[k]));
      if (a[k] > prev[k]) p += a[k] - prev[k]; if (b[k] > a[k]) q += b[k] - a[k];
    }
    if (t) d[t] = p; if (t + 1 < n) d[t + 1] = q; [prev, b] = [b, prev];
  }
  const w = Math.round(40 * 110 / hop), c = new Float64Array(n + 1); for (let i = 0; i < n; i++) c[i + 1] = c[i] + d[i];
  return d.map((v, i) => Math.max(0, v - (c[Math.min(n, i + w + 1)] - c[Math.max(0, i - w)]) / (2 * w + 1)));
}

/* ---- the band's beat ---- */
const STEADY = 0.85;       // a produced song: 0.98; a free piano performance: 0.54
export async function findBeat(rest) {
  const hop = 220, fl = flux(rest, hop), X = [], w = []; fl.forEach((v, i) => { if (v > 0) { X.push((i * hop + 512) / SR); w.push(v); } });
  const none = { steady: 0, ok: false }; if (X.length < 200) return none;
  const end = X[X.length - 1];
  // how well the rises agree on a step of 1/f seconds between a and b, and where the steps fall
  const agree = (f, a, b) => { let x = 0, y = 0, s = 0; for (let i = a; i < b; i++) { const p = 2 * Math.PI * f * X[i]; x += w[i] * Math.cos(p); y += w[i] * Math.sin(p); s += w[i]; } return [Math.hypot(x, y) / (s || 1), Math.atan2(y, x) / (2 * Math.PI)]; };
  const idx = t => { let a = 0, b = X.length; while (a < b) { const m = (a + b) >> 1; if (X[m] < t) a = m + 1; else b = m; } return a; };
  // sixteenth notes (or eighths) of any usual tempo: 0.14–0.30 s. First in pieces of 15 s, then the whole song around what they like
  const pieces = []; for (let t = 0; t + 15 <= end + 1 || !pieces.length; t += 15) pieces.push([idx(t), idx(t + 15)]);
  const F0 = 1 / 0.30, F1 = 1 / 0.14, coarse = []; for (let f = F0; f <= F1; f += 0.012) coarse.push(f);
  const tab = []; for (const [a, b] of pieces) { tab.push(coarse.map(f => agree(f, a, b)[0])); await tick(); }
  const own = tab.map(r => Math.max(...r)), mean = coarse.map((_, i) => tab.reduce((s, r) => s + r[i], 0));
  let best = [0, 0, 0]; const peaks = mean.map((m, i) => [m, i]).filter(([m, i]) => m >= (mean[i - 1] ?? 0) && m >= (mean[i + 1] ?? 0)).sort((a, b) => b[0] - a[0]).slice(0, 5), fine = 0.12 / Math.max(15, end);
  for (const [, i] of peaks) { for (let f = coarse[i] - 0.03; f <= coarse[i] + 0.03; f += fine) { const [z, ph] = agree(f, 0, X.length); if (z > best[0]) best = [z, f, ph]; } await tick(); }
  const [, f, ph0] = best, step = 1 / f;
  // the steps may drift a little over the song: where they fall, every 5 s from 15 s around
  const marks = []; let was = ph0, sum = [];
  for (let t = 0; t <= end; t += 5) { const [z, p] = agree(f, idx(t - 7.5), idx(t + 7.5)); let q = p; while (q - was > 0.5) q--; while (was - q > 0.5) q++; if (z > 0.2) was = q; marks.push([t, was]); sum.push(z); }
  const smooth = marks.map(([t], i) => [t, quantile(marks.slice(Math.max(0, i - 2), i + 3).map(m => m[1]), 0.5)]);
  const steady = quantile(sum, 0.5) / quantile(own, 0.5);
  return { step, steady, ok: steady >= STEADY, marks: smooth.map(m => step * m[1]) };
}
// slots count in half steps, so a fast pair of notes still fits
function beatGrid({ step, marks }) {
  const shiftAt = t => { const x = Math.min(marks.length - 1, Math.max(0, t / 5)), i = Math.floor(x), a = marks[i]; return a + ((marks[i + 1] ?? a) - a) * (x - i); };
  return { slot: t => 2 * (t - shiftAt(t)) / step, at: j => j * step / 2 + shiftAt(j * step / 2) };
}

/* ---- the sheet's notes ---- */
// slides: off the scale (the 15 keys, moved by shift) a sung note is mostly a voice on its way. It goes to the neighbour it leans to,
// and becomes one with a note of that pitch right beside it when nothing new is sung
function joinSlides(notes, shift, chords) {
  const inScale = m => [0, 2, 4, 5, 7, 9, 11].includes(pc(m + shift)), v = notes.map(n => ({ ...n })), out = [];
  const to = v.map((n, i) => {
    if (inScale(n.midi)) return n.midi;
    let c = null; for (const q of chords) { if (q.t > n.t + 0.1) break; c = q; }
    const p = v[i - 1], x = v[i + 1], lean = m => 0.8 * (m - n.midi) * (n.mean - n.midi) + (c && c.tones.some(q => pc(q) === pc(m)) ? 0.4 : 0) + (p && p.midi === m ? (n.gap < 0.05 ? 1 : 0.3) : 0) + (x && x.midi === m ? (x.gap < 0.05 ? 1 : 0.3) : 0);
    n.slid = true; return lean(n.midi - 1) >= lean(n.midi + 1) ? n.midi - 1 : n.midi + 1;
  });
  v.forEach((n, i) => {
    n.midi = to[i]; const p = out[out.length - 1];
    if (p && n.gap < 0.05 && p.midi === n.midi && (n.slid || p.slid) && Math.min(n.d, p.d) < 0.2) { p.d = n.t + n.d - p.t; p.slid = false; } else out.push(n);
  });
  return out;
}
const fresh = n => n.hit > 0.8 || n.gap > 0.05;
// which slot each sung note takes; null: an ornament, left out. A note moves as little as it can, keeps the order, and has a slot to
// itself; half steps and notes right after one another cost, and so does leaving out a note that is long or a new syllable
function slots(notes, beat, grid) {
  const H = beat.step / 2, LATE = 0.012, hist = []; let cur = new Map([[-99, 0]]);
  for (const n of notes) {
    const drop = 0.35 + 3.4 * Math.min(1, Math.max(0, (n.d - 0.07) / 0.22)) + (fresh(n) ? 0.9 : 0) + (n.gap > 0.25 ? 1.2 : 0), c = grid.slot(n.t - LATE), next = new Map(), bk = new Map();
    const put = (j, cost, from, kept) => { if (cost < (next.get(j) ?? Infinity)) { next.set(j, cost); bk.set(j, [from, kept]); } };
    for (const [last, co] of cur) {
      put(last, co + drop, last, null);
      for (let j = Math.floor(c) - 1; j <= Math.floor(c) + 2; j++) if (j > last) put(j, co + 0.5 * ((c - j) * H / 0.045) ** 2 + (j % 2 ? 1.1 : 0) + (j - last === 1 ? 1.6 : 0), last, j);
    }
    const lo = Math.min(...next.values()); cur = new Map([...next].filter(([, x]) => x < lo + 14)); hist.push(bk);
  }
  let j = [...cur].reduce((a, b) => (b[1] < a[1] ? b : a))[0]; const out = [];
  for (let i = notes.length - 1; i >= 0; i--) { const [from, kept] = hist[i].get(j); out[i] = kept; j = from; }
  return out;
}
// the voice as the tune and the band as the rest. snap: on the beat (when the band keeps one), else at the times it was sung
export function joinBand(sung, band, { beat = { ok: false }, shift = 0, chords = [], findTune = () => new Set(), snap = true } = {}) {
  const v = joinSlides(sung, shift, chords), g = beat.ok ? beatGrid(beat) : null, grid = g && snap, place = g ? slots(v, beat, g) : v.map(n => (n.d < 0.1 && !fresh(n) ? null : 0)), voice = [];
  v.forEach((n, i) => {
    const p = voice[voice.length - 1], glued = n.gap < 0.05;
    // left out, or back on the same pitch after an ornament with nothing new sung: the note before it goes on
    if (place[i] == null || (p && p.midi === n.midi && n.hit <= 0.8 && glued)) { if (p && p.midi === n.midi && glued) p.d = n.t + n.d - p.from; return; }
    voice.push({ t: grid ? g.at(place[i]) : n.t, from: n.t, d: n.d, midi: n.midi, amp: n.amp, voice: true });
  });
  voice.forEach((n, i) => { if (voice[i + 1]) n.d = Math.min(n.d, voice[i + 1].t - n.t); });
  // where nobody sings for a while the band has the tune
  const gaps = []; let end = 0; for (const n of voice) { if (n.t - end > 2.5) gaps.push([end, n.t]); end = Math.max(end, n.t + n.d); } gaps.push([end, Infinity]);
  const alone = t => gaps.some(([a, b]) => t >= a + 0.1 && t < b - 0.1), T0 = findTune(band), seen = new Map(), out = [];
  band.forEach((n, i) => {
    let t = n.t; if (grid) { const s = g.slot(t), j = 2 * Math.round(s / 2); t = g.at(Math.abs(s - j) * beat.step / 2 <= 0.075 ? j : Math.round(s)); }
    const id = t.toFixed(3) + '|' + n.midi, q = seen.get(id); if (q && grid) { q.d = Math.max(q.d, n.d); q.amp = Math.max(q.amp, n.amp); if (T0.has(i) && alone(n.t)) q.voice = true; return; }
    const o = { ...n, t, voice: T0.has(i) && alone(n.t) }; seen.set(id, o); out.push(o);
  });
  return voice.concat(out).sort((a, b) => a.t - b.t || b.midi - a.midi);
}
