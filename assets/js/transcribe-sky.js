/* sky-salmon — 音檔轉樂譜, for a recording of someone playing in Sky: which of the 15 keys were pressed, and when.
 *
 *   const r = await readSky(pcm, strikes, { sure, onProgress })
 *       pcm: mono, 22050 Hz; strikes: [{ t, midi, p }], what the pitch model heard and how likely each is
 *   r = { base, left, notes: [{ t, k, loud }] }   base: the pitch of key 0; left: the share of the sound that 15 keys can't
 *       explain. null when it doesn't look like a Sky recording (sure: true reads it as one all the same)
 *
 * In the game a key plays the same recording, equally loud, every time. So the whole performance is 15 sounds laid over
 * each other, and they can be learnt from the performance itself: start from the notes the pitch model is fairly sure
 * of, solve for the 15 sounds that add up to the recording, take them out, and look at what is left. A press that was
 * missed leaves its key's own sound behind; a press that never happened comes out silent. A few rounds of this settle
 * it — also where a pitch model can't know: a key struck again while it rings, or a key together with its octave. */
const IN = 22050, SR = IN / 2, KEYS = 15, SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
const LONG = Math.round(1.4 * SR);        // how much of each key's sound is learnt
const HEAD = Math.round(0.2 * SR);        // the part a press is judged by
const SIZE = 4096;                        // transform for matching: HEAD plus the room to look around
const LIKE = 0.6;                         // how much of what is left there a press must explain
// what 15 fixed sounds can't explain, after two rounds and at the end. Six recordings of people playing in Sky: at most
// 0.058 and 0.044. Of 85 ordinary piano recordings, where every note is struck differently, two short ones get below both
// lines (0.056 and 0.063 at the end); the visitor can switch those back
const NOT_SKY = [0.12, 0.065];

export class FFT {
  constructor(n) {
    this.n = n; this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2); this.rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = Math.sin(2 * Math.PI * i / n); }
    for (let i = 0, bits = Math.log2(n); i < n; i++) this.rev[i] = (this.rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  }
  run(re, im, back) {
    const { n, cos, sin, rev } = this;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let v = re[i]; re[i] = re[j]; re[j] = v; v = im[i]; im[i] = im[j]; im[j] = v; } }
    for (let half = 1; half < n; half *= 2) {
      const step = n / (2 * half);
      for (let j = 0, q = 0; j < half; j++, q += step) {
        const c = cos[q], s = back ? sin[q] : -sin[q];
        for (let a = j; a < n; a += 2 * half) {
          const b = a + half, x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
          re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
        }
      }
    }
    if (back) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
}

// 80–4000 Hz, both ways so nothing moves in time, then every other sample
function band(pcm) {
  const y = Float64Array.from(pcm);
  const pass = (type, f, q) => {
    const w = 2 * Math.PI * f / IN, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al, k = type === 'low' ? 1 - c : 1 + c;
    const b0 = k / 2 / a0, b1 = (type === 'low' ? k : -k) / a0, a1 = -2 * c / a0, a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) { const x = y[i], v = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = v; y[i] = v; }
  };
  for (let way = 0; way < 2; way++) { for (const q of [0.5412, 1.3066]) { pass('high', 80, q); pass('low', 4000, q); } y.reverse(); }
  let top = 0; for (let i = 0; i < y.length; i++) top = Math.max(top, Math.abs(y[i]));
  const out = new Float32Array(y.length >> 1); if (top) for (let i = 0; i < out.length; i++) out[i] = y[2 * i] / top;
  return out;
}

// the 15 keys sit where they hold the most of what was heard; between equals, nearest the game's own C4
export function findBase(strikes) {
  const sum = new Float64Array(128);
  strikes.forEach(s => { if (s.p > 0.3) sum[s.midi] += s.p; });
  let best = 60, most = -1;
  for (let b = 36; b < 80; b++) {
    const v = SCALE.reduce((a, d) => a + sum[b + d], 0);
    if (v > most + 1e-9 || (v > most - 1e-9 && Math.abs(b - 60) < Math.abs(best - 60))) { most = v; best = b; }
  }
  return best;
}

const median = a => { const s = Float64Array.from(a).sort(), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

class Keys {
  constructor(y, list, base) {
    this.y = y; this.n = y.length; this.base = base;
    this.at = list.map(e => ({ p: Math.round(e.t * SR), k: e.k, a: Math.min(1, e.a), like: 1 }));
    this.h = Array.from({ length: KEYS }, () => new Float32Array(LONG));      // the 15 sounds
    this.r = new Float32Array(this.n + LONG);                                 // what is left of the recording
    this.fft = new FFT(SIZE); this.re = new Float64Array(SIZE); this.im = new Float64Array(SIZE);
    this.H = Array.from({ length: KEYS }, () => [new Float64Array(SIZE), new Float64Array(SIZE)]); this.power = new Float64Array(KEYS); this.head = Array.from({ length: KEYS }, () => new Float64Array(HEAD));
    this.spent = performance.now();
  }
  async breathe() { if (performance.now() - this.spent > 40) { await new Promise(f => setTimeout(f)); this.spent = performance.now(); } }
  put(p, k, a, r = this.r) { const h = this.h[k]; for (let i = 0; i < LONG && p + i < r.length; i++) r[p + i] += a * h[i]; }
  rest() { this.r.fill(0); this.r.set(this.y); this.at.forEach(e => this.put(e.p, e.k, -e.a)); }
  // what is left around p against the start of some keys' sounds: how loud each would be at every lag up to ±M, and how like
  spectrum(k, src = this.h[k]) {
    const [re, im] = this.H[k]; re.fill(0); im.fill(0); let e = 1e-9;
    for (let i = 0; i < HEAD; i++) { re[i] = this.head[k][i] = src[i]; e += src[i] * src[i]; }
    this.fft.run(re, im); for (let i = 0; i < SIZE; i++) im[i] = -im[i];
    this.power[k] = e;
  }
  match(p, M, keys, from = this.r, least = 0) {
    const { re, im, fft } = this, span = 2 * M + 1, B = new Float64Array(SIZE), energy = new Float64Array(span);
    for (let i = 0; i < HEAD + 2 * M; i++) { const j = p - M + i; B[i] = j >= 0 && j < this.n ? from[j] : 0; }
    let e = 1e-9; for (let i = 0; i < HEAD; i++) e += B[i] * B[i];
    for (let i = 0; i < span; i++) { energy[i] = Math.max(1e-9, e); e += B[i + HEAD] * B[i + HEAD] - B[i] * B[i]; }
    // a press this loud can't be hidden in less sound than that: such keys needn't be looked at
    if (least) { const most = energy.reduce((a, v) => Math.max(a, v), 0); keys = keys.filter(k => most >= least * least * this.power[k]); }
    const out = [];
    if (!keys.length) return out;
    if (M <= 12) {                                  // a few lags: straight
      for (const k of keys) {
        const h = this.head[k], loud = new Float64Array(span), like = new Float64Array(span);
        for (let i = 0; i < span; i++) { let v = 0; for (let j = 0; j < HEAD; j++) v += B[i + j] * h[j]; loud[i] = v / this.power[k]; like[i] = v / Math.sqrt(this.power[k] * energy[i]); }
        out.push({ k, loud, like });
      }
      return out;
    }
    const Bi = new Float64Array(SIZE); fft.run(B, Bi);
    for (let q = 0; q < keys.length; q += 2) {      // two keys in one transform: one in the real part, one in the imaginary
      const [ar, ai] = this.H[keys[q]], two = q + 1 < keys.length ? this.H[keys[q + 1]] : null;
      for (let i = 0; i < SIZE; i++) {
        const xr = two ? ar[i] - two[1][i] : ar[i], xi = two ? ai[i] + two[0][i] : ai[i];
        re[i] = B[i] * xr - Bi[i] * xi; im[i] = B[i] * xi + Bi[i] * xr;
      }
      fft.run(re, im, true);
      for (let z = 0; z < (two ? 2 : 1); z++) {
        const k = keys[q + z], v = z ? im : re, loud = new Float64Array(span), like = new Float64Array(span);
        for (let i = 0; i < span; i++) { loud[i] = v[i] / this.power[k]; like[i] = v[i] / Math.sqrt(this.power[k] * energy[i]); }
        out.push({ k, loud, like });
      }
    }
    return out;
  }
  // first guess of each key's sound: its cleanest presses, lined up with the one most like the others
  async start() {
    const M = Math.round(0.05 * SR), T = this.at.map(e => e.p);
    for (let k = 0; k < KEYS; k++) {
      const E = this.at.filter(e => e.k === k); if (!E.length) continue;
      const busy = new Map(E.map(e => [e, T.reduce((c, p) => c + (p <= e.p + 0.036 * SR && p > e.p - 0.8 * SR ? 1 : 0), 0) - 2 * e.a]));
      const S = E.slice().sort((a, b) => busy.get(a) - busy.get(b)).slice(0, 12); let best = null;
      for (const a of S.slice(0, 5)) {
        const head = new Float32Array(HEAD); for (let i = 0; i < HEAD; i++) head[i] = this.y[a.p + i] || 0;
        this.spectrum(k, head);
        const R = S.map(b => { const { like } = this.match(b.p, M, [k], this.y)[0]; let i = 0; for (let j = 1; j < like.length; j++) if (like[j] > like[i]) i = j; return [like[i], Math.max(0, b.p - M + i)]; });
        const sc = median(R.map(x => x[0])); if (!best || sc > best[0]) best = [sc, R];
        await this.breathe();
      }
      const R = best[1].sort((a, b) => b[0] - a[0]).slice(0, Math.max(1, (S.length + 1) >> 1)), h = this.h[k];
      for (let i = 0; i < LONG; i++) h[i] = median(R.map(x => this.y[x[1] + i] || 0)) * (1 - i / LONG);
      this.spectrum(k);
      for (const e of E) { const { loud } = this.match(e.p, M, [k], this.y)[0]; let i = 0; for (let j = 1; j < loud.length; j++) if (loud[j] > loud[i]) i = j; e.p = Math.max(0, e.p - M + i); }
    }
    this.tidy();
  }
  // a key heard only a few times would learn whatever else happened there: it keeps only what belongs to its own pitch
  tidy() {
    const N = 32768; let big = null;
    for (let k = 0; k < KEYS; k++) {
      const n = this.at.filter(e => e.k === k && e.a > 0.6).length, w = Math.min(1, Math.max(0, (n - 3) / 12)), h = this.h[k];
      if (w >= 1 || !this.at.some(e => e.k === k)) continue;
      big = big || new FFT(N); const re = new Float64Array(N), im = new Float64Array(N), f0 = 440 * 2 ** ((this.base + SCALE[k] - 69) / 12);
      re.set(h); big.run(re, im);
      for (let i = 0; i <= N / 2; i++) {
        const f = i * SR / N, q = Math.max(1, Math.round(f / f0)), off = Math.abs(1200 * Math.log2(Math.max(f, 1) / (q * f0)));
        const g = w + (1 - w) * (f > 0.8 * f0 ? Math.min(1, Math.max(0, (60 - off) / 20)) : 0);
        re[i] *= g; im[i] *= g; if (i && i < N / 2) { re[N - i] *= g; im[N - i] *= g; }
      }
      big.run(re, im, true); for (let i = 0; i < LONG; i++) h[i] = re[i];
    }
  }
  // the 15 sounds that, laid down at the presses, come closest to the recording (least squares, conjugate gradients)
  async learn(rounds) {
    const c = new Float64Array(KEYS), zero = () => Array.from({ length: KEYS }, () => new Float32Array(LONG));
    this.at.forEach(e => { c[e.k] += e.a * e.a; });
    const lay = async (h, out) => { for (const { p, k, a } of this.at) { const s = h[k], m = Math.min(LONG, out.length - p); for (let i = 0; i < m; i++) out[p + i] += a * s[i]; await this.breathe(); } };
    const pick = async (r, G) => { for (const { p, k, a } of this.at) { const g = G[k], m = Math.min(LONG, this.n - p); for (let i = 0; i < m; i++) g[i] += a * r[p + i]; await this.breathe(); } };
    const dot = (A, B, w) => { let v = 0; for (let k = 0; k < KEYS; k++) { let s = 0; const a = A[k], b = B[k]; for (let i = 0; i < LONG; i++) s += a[i] * b[i]; v += w ? s * w[k] : s; } return v; };
    const P = c.map(v => 1 / (v + 0.5)), G = zero(); this.rest(); await pick(this.r, G);
    const d = G.map((g, k) => g.map(v => v * P[k])), buf = new Float32Array(this.n + LONG); let gz = dot(G, G, P);
    for (let z = 0; z < rounds && gz > 0; z++) {
      buf.fill(0); await lay(d, buf); const q = zero(); await pick(buf, q);
      for (let k = 0; k < KEYS; k++) for (let i = 0; i < LONG; i++) q[k][i] += 0.5 * d[k][i];
      const al = gz / (dot(d, q) + 1e-20);
      for (let k = 0; k < KEYS; k++) for (let i = 0; i < LONG; i++) { this.h[k][i] += al * d[k][i]; G[k][i] -= al * q[k][i]; }
      const next = dot(G, G, P), be = next / gz; gz = next;
      for (let k = 0; k < KEYS; k++) for (let i = 0; i < LONG; i++) d[k][i] = P[k] * G[k][i] + be * d[k][i];
    }
    this.tidy(); this.rest(); for (let k = 0; k < KEYS; k++) this.spectrum(k);
    return this.left();
  }
  left() { let a = 0, b = 1e-12; for (let i = 0; i < this.n; i++) { a += this.r[i] * this.r[i]; b += this.y[i] * this.y[i]; } return a / b; }
  // each press in turn: taken out, found again nearby, put back as loud as it is there
  async fit(M) {
    for (const e of this.at) {
      this.put(e.p, e.k, e.a); const { loud, like } = this.match(e.p, M, [e.k])[0];
      let i = 0; for (let j = 1; j < loud.length; j++) if (loud[j] > loud[i]) i = j;
      e.p = Math.max(0, e.p - M + i); e.a = Math.min(1.4, Math.max(0, loud[i])); e.like = like[i]; this.put(e.p, e.k, -e.a); await this.breathe();
    }
    for (let k = 0; k < KEYS; k++) {                // loudness 1 = the usual press of that key
      const v = this.at.filter(e => e.k === k && e.a > 0.3).map(e => e.a); if (!v.length) continue;
      const q = median(v); for (let i = 0; i < LONG; i++) this.h[k][i] *= q;
      this.at.forEach(e => { if (e.k === k) e.a /= q; }); this.spectrum(k);
    }
  }
  drop(test) { this.at = this.at.filter(e => { if (!test(e)) return true; this.put(e.p, e.k, e.a); return false; }); }
  // A low key's own overtones can be louder than its pitch, so "the low key" and "the low key with its octave" may add up
  // to the same sound. What tells them apart is the low key's other presses: how loud is the upper key at each of them?
  // Much the same every time: it belongs to the low key's sound. Two groups, with and without: those with it are presses.
  async settle() {
    const near = 0.05 * SR, M = Math.round(0.012 * SR);
    for (let hi = 7; hi < KEYS; hi++) for (let lo = 0; lo < hi; lo++) {
      if (![12, 19, 24].includes(SCALE[hi] - SCALE[lo])) continue;
      const low = this.at.filter(e => e.k === lo), high = this.at.filter(e => e.k === hi); if (low.length < 4) continue;
      const beside = new Map(low.map(e => [e, high.find(o => Math.abs(o.p - e.p) < near)])); if ([...beside.values()].filter(Boolean).length < 3) continue;
      const seen = [];
      for (const e of low) {
        const o = beside.get(e); if (!o && high.some(u => Math.abs(u.p - e.p) < 0.2 * SR)) continue;
        if (o) this.put(o.p, hi, o.a);
        const { loud } = this.match(o ? o.p : e.p, M, [hi])[0]; let i = 0; for (let j = 1; j < loud.length; j++) if (loud[j] > loud[i]) i = j;
        if (o) this.put(o.p, hi, -o.a);
        seen.push({ e, o, v: loud[i], p: Math.max(0, (o ? o.p : e.p) - M + i) }); await this.breathe();
      }
      const v = seen.map(x => x.v).sort((x, y) => x - y); let cut = null, best = Infinity;
      const spread = q => { const m = q.reduce((x, y) => x + y, 0) / q.length; return [m, q.reduce((x, y) => x + (y - m) ** 2, 0)]; };
      const [all, whole] = spread(v);
      for (let i = 1; i < v.length; i++) { const [m1, s1] = spread(v.slice(0, i)), [m2, s2] = spread(v.slice(i)); if (m2 - m1 > 0.6 && s1 + s2 < best) { best = s1 + s2; cut = { at: (m1 + m2) / 2, base: m1 }; } }
      if (cut && best > 0.35 * whole) cut = null;
      if (!cut && all < 0.5 && Math.sqrt(whole / v.length) > 0.2) continue;   // neither: leave it as it is
      const base = cut ? cut.base : all, line = cut ? cut.at : Infinity;
      if (Math.abs(base) < 0.08 && cut) continue;
      if (this.trace) this.trace(`${lo}+${hi}: ${seen.length} presses, ${cut ? `two groups, ${base.toFixed(2)} without` : `one group at ${base.toFixed(2)}`}`);
      for (let i = 0; i < LONG; i++) this.h[lo][i] += base * this.h[hi][i];
      const gone = new Set();
      seen.forEach(x => { if (x.v > line) { if (x.o) x.o.a = Math.min(1.4, x.v - base); else this.at.push({ p: x.p, k: hi, a: Math.min(1.4, x.v - base), like: 1 }); } else if (x.o) gone.add(x.o); });
      this.at = this.at.filter(e => !gone.has(e)); this.rest(); this.spectrum(lo);
    }
  }
  // a key still standing in what is left: beside other presses a little is enough, on its own it must be clear
  async add(extra, beside, alone) {
    this.at.sort((a, b) => a.p - b.p);
    const known = new Array(KEYS).fill(0); this.at.forEach(e => { if (e.a > 0.6) known[e.k]++; });
    const keys = known.map((n, k) => (n >= 3 ? k : -1)).filter(k => k >= 0), M = Math.round(0.03 * SR), near = 0.05 * SR, spots = [];
    this.at.forEach(e => { if (!spots.length || e.p - spots[spots.length - 1][0] > near) spots.push([e.p, beside]); });
    const own = this.at.map(e => e.p); extra.forEach(t => { const p = Math.round(t * SR); if (!own.some(q => Math.abs(q - p) <= near)) spots.push([p, alone]); });
    for (const [p, least] of spots) for (let twice = 0; twice < 2; twice++) {
      let best = null;
      for (const { k, loud, like } of this.match(p, M, keys, this.r, least)) {
        if (this.at.some(e => e.k === k && Math.abs(e.p - p) < 0.085 * SR)) continue;
        for (let i = 0; i < loud.length; i++) if (like[i] >= LIKE && loud[i] >= least && (!best || loud[i] > best.a)) best = { p: Math.max(0, p - M + i), k, a: loud[i], like: like[i] };
      }
      await this.breathe();
      if (!best) break;
      best.a = Math.min(1, best.a); this.at.push(best); this.put(best.p, best.k, -best.a);
    }
    this.at.sort((a, b) => a.p - b.p);
  }
}

export async function readSky(pcm, strikes, { sure = false, onProgress = () => {}, trace = null } = {}) {
  const base = findBase(strikes), key = new Map(SCALE.map((d, k) => [base + d, k]));
  const on = strikes.filter(s => key.has(s.midi)), list = on.filter(s => s.p >= 0.35).map(s => ({ t: s.t, k: key.get(s.midi), a: s.p }));
  if (list.length < 8) return null;
  const extra = on.filter(s => s.p >= 0.03 && s.p < 0.35).map(s => s.t), K = new Keys(band(pcm), list, base);
  K.trace = trace; await K.start();
  const least = [0.2, 0.3, 0.35, 0.4, 0.45, 0.5, 0.5], beside = [0, 0.3, 0.3, 0.35, 0.4, 0.45];
  let left = 1;
  for (let z = 0; z < 7; z++) {
    onProgress(z / 7); left = await K.learn(5);
    if (z === 1 && !sure && left > NOT_SKY[0]) return null;
    await K.fit(z < 2 ? 44 : 12); K.drop(e => e.a < least[z] || (z >= 5 && e.like < LIKE));
    if (z < 5) await K.settle();
    if (trace) trace(`round ${z}: ${left.toFixed(3)} left`, K.at.map(e => [e.p / SR, e.k, e.a, e.like]));
    if (z > 0 && z < 6) await K.add(extra, beside[z], 0.6);
  }
  if (!sure && left > NOT_SKY[1]) return null;
  onProgress(1);
  if (trace) trace('done', K.at.map(e => [e.p / SR, e.k, e.a, e.like]), K);
  return { base, left, notes: K.at.map(e => ({ t: e.p / SR, k: e.k, loud: e.a, like: e.like })).sort((a, b) => a.t - b.t || b.k - a.k) };
}
