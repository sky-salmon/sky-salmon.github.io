/* sky-salmon — 樂譜 page, the numbered score (簡譜) beside the keys while a song plays.
 *
 *   const lay = MusicScore.layout(notes, bpm)      // [[ms, key 0–14]] → bars, slots, rows (no DOM)
 *   const view = MusicScore.create(el, { onSeek, onCols, calm })
 *   view.load(song); view.setCols(4 | null); view.update(ms)
 *
 * Songs only store milliseconds, so the bars are worked out here: the grid the notes sit on (a share of the song's
 * BPM), how many slots make a bar, and where the bars start — the left hand's chords fall on the first and the middle
 * slot. The playhead is one element moved by a transform; the page is redrawn only when it turns. */
(function () {
  'use strict';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const mod = (a, b) => ((a % b) + b) % b;
  const LOW = 4;                    // keys 1–5 (C4–G4): where the left hand plays
  const SHIFT_COST = 3;

  // ── bars ──────────────────────────────────────────────────────────────────
  // notes struck together (within 40 ms) are one moment
  function momentsOf(notes) {
    const out = [];
    for (const [t, k] of notes.slice().sort((a, b) => a[0] - b[0])) {
      const m = out[out.length - 1];
      if (m && t - m.t <= 40) { if (!m.ks.includes(k)) m.ks.push(k); } else out.push({ t, ks: [k] });
    }
    out.forEach(m => m.ks.sort((a, b) => b - a));
    return out;
  }
  // a slot's length: the largest share of the beat that nearly every moment falls on; null when the song keeps its
  // own time (a recording, a transcription at the original timing)
  function gridUnit(ms, bpm) {
    const q = 60000 / bpm, t0 = ms[0].t;
    for (const u of [q * 4, q * 2, q, q / 2, q / 3, q / 4, q / 6, q / 8]) {
      if (u < 60) break;
      const tol = Math.min(u * 0.12, 22);
      let on = 0; for (const m of ms) { const d = (m.t - t0) / u; if (Math.abs(d - Math.round(d)) * u <= tol) on++; }
      if (on >= ms.length * 0.97) return u;
    }
    return null;
  }
  // each moment's place in slots; between two slots (a very fast run) it sits at the half
  function place(ms, bpm) {
    const t0 = ms[0].t; let u = gridUnit(ms, bpm);
    if (u) { ms.forEach(m => { m.p = Math.round((m.t - t0) / u * 2) / 2; }); return u; }
    u = 60000 / bpm / 4; while (u < 110) u *= 2; while (u > 320) u /= 2;
    const U = u; let ref = t0, at = 0; ms[0].p = 0;     // follow the player's tempo from note to note
    for (let i = 1; i < ms.length; i++) {
      const d = (ms[i].t - ref) / u;
      if (d < 0.75) { ms[i].p = at + 0.5; continue; }
      const n = Math.round(d), err = ms[i].t - (ref + n * u);
      at += n; ms[i].p = at; ref += n * u + err * 0.5; u = clamp(u + 0.05 * err / n, U * 0.9, U * 1.1);
    }
    return U;
  }
  // How well bars of S slots fit: each chord weighs its low keys and scores by the slot it falls on. A sheet's BPM is a
  // whole number and the song's isn't, so over a few minutes the notes slide a slot against the bars: the shift may
  // change by one at an empty slot (dropped, or doubled) when the chords after it ask for it.
  function fit(ms, S) {
    const grid = new Map();
    ms.forEach(m => { const u = Math.floor(m.p); grid.set(u, (grid.get(u) || 0) + (m.ks.length > 1 ? m.ks.filter(k => k <= LOW).length : m.ks[0] === 0 ? 1 : 0)); });
    const N = Math.floor(ms[ms.length - 1].p) + 1, total = [...grid.values()].reduce((a, b) => a + b, 0);
    const third = S % 3 === 0;
    const at = p => (p === 0 ? 1 : third ? (p % (S / 3) === 0 ? 0.55 : S > 6 && p % 2 ? -0.5 : 0) : p === S / 2 ? 0.9 : S >= 8 && p % 2 ? -0.5 : 0);
    if (total < 8 || N > 60000) return { S, score: 0, shift: null };      // a bare melody: nothing to go by, bars from the first note
    const D = []; for (let d = -(S - 1); d <= 8; d++) D.push(d);
    // starting anywhere but on the first slot (a pickup) has to be clearly better
    let best = D.map(d => (d > 0 ? -Infinity : (d ? -1 - 0.12 * total : 0) + (grid.get(0) || 0) * at(mod(-d, S))));
    const from = [null];
    for (let u = 1; u < N; u++) {
      const w = grid.get(u), next = new Array(D.length), f = new Int8Array(D.length);
      for (let i = 0; i < D.length; i++) {
        let b = best[i], j = i;
        if (w === undefined) {
          if (i > 0 && best[i - 1] - SHIFT_COST > b) { b = best[i - 1] - SHIFT_COST; j = i - 1; }
          if (i + 1 < D.length && best[i + 1] - SHIFT_COST > b) { b = best[i + 1] - SHIFT_COST; j = i + 1; }
        }
        next[i] = b + (w ? w * at(mod(u - D[i], S)) : 0); f[i] = j;
      }
      best = next; from.push(f);
    }
    let i = best.indexOf(Math.max(...best));
    const score = best[i] / total, shift = new Int16Array(N);
    for (let u = N - 1; u >= 0; u--) { shift[u] = D[i]; if (u) i = from[u][i]; }
    return { S, score, shift };
  }

  function layout(notes, bpm) {
    const ms = momentsOf(notes); if (!ms.length) return null;
    const unit = place(ms, clamp(bpm || 120, 20, 400));
    // bars of 1.3 to 3.6 s; the shortest that fits, three-time only when it is clearly better
    const long = [4, 8, 16, 32].filter(S => S * unit >= 1300 && S * unit <= 3600), three = [3, 6, 12, 24].filter(S => S * unit >= 1300 && S * unit <= 3600);
    const pick = list => list.map(S => fit(ms, S)).reduce((a, b) => (a && a.score >= b.score - 0.02 ? a : b), null);
    const f4 = pick(long.length ? long : [unit > 900 ? 4 : 8]), f3 = pick(three);
    const best = f3 && f3.score > f4.score + 0.08 ? f3 : f4, S = best.S;
    if (best.shift) ms.forEach(m => { m.p -= best.shift[Math.floor(m.p)]; });
    for (let i = 1; i < ms.length; i++) if (ms[i].p <= ms[i - 1].p) ms[i].p = ms[i - 1].p + 0.25;
    // rows: the tune on top; a bare chord leaves the tune's row empty; low keys climbing slot after slot (a broken
    // chord, 1 2 3 5) go on the chord's row
    ms.forEach(m => { const [a, b] = m.ks; m.row = m.ks.length === 2 && a <= 5 && b <= LOW && a - b > 1 ? 1 : 0; });
    const single = m => m && m.ks.length === 1 && m.ks[0] <= LOW;
    for (let i = 0; i < ms.length;) {
      if (!single(ms[i])) { i++; continue; }
      let j = i; while (single(ms[j + 1]) && ms[j + 1].p === ms[j].p + 1 && ms[j + 1].ks[0] > ms[j].ks[0]) j++;
      const b = ms[i - 1], lead = b && b.p === ms[i].p - 1 && b.ks.length > 1 && b.ks[b.ks.length - 1] === 0 ? 1 : 0;
      if (j - i + 1 + lead >= 3) for (let k = i; k <= j; k++) ms[k].row = 1;
      i = j + 1;
    }
    return { slots: S, unit, bars: Math.floor(ms[ms.length - 1].p / S) + 1, moments: ms };
  }
  // song time ↔ place in the score, straight lines between the moments
  function upTo(ms, v, key) { let lo = 0, hi = ms.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ms[m][key] <= v) lo = m + 1; else hi = m; } return lo - 1; }
  function convert(lay, v, a, b) {
    const ms = lay.moments, k = a === 't' ? 1 / lay.unit : lay.unit, i = upTo(ms, v, a);
    if (i < 0) return ms[0][b] + (v - ms[0][a]) * k;
    if (i === ms.length - 1) return ms[i][b] + (v - ms[i][a]) * k;
    return ms[i][b] + (v - ms[i][a]) / (ms[i + 1][a] - ms[i][a]) * (ms[i + 1][b] - ms[i][b]);
  }
  const placeAt = (lay, t) => convert(lay, t, 't', 'p'), timeAt = (lay, p) => convert(lay, p, 'p', 't');

  // ── the view ──────────────────────────────────────────────────────────────
  const LINES = { 1: 3, 2: 3, 3: 4, 4: 4, 5: 5, 6: 5 };     // lines a page aims for, by columns
  const ROW = 1.26, GAP = 1.5, TIGHT = 1.12;                               // row height, space above a line (bar number, dots) and the least of it, in digits
  // the score cut into lines of `cols` bars and pages of W × H: { S, bw, pad, slot, fs, lines, pages, cols }
  function paginate(lay, W, H, cols, min, max, want) {
    const aim = want || LINES[cols];
    const S = lay.slots, bw = (W - 3) / cols, pad = bw * 0.045, slot = (bw - pad * 1.4) / S;
    // (one row to spare, so a line with four keys at once doesn't push the last line to the next page)
    const fs = clamp(Math.min(slot / 0.6, H / (aim * (3 * ROW + 0.2 + GAP) + ROW)), min, max);
    const lines = []; for (let b = 0; b < lay.bars; b += cols) lines.push({ bar: b, rows: 3 });
    lay.moments.forEach(m => { const l = lines[Math.floor(m.p / S / cols)]; l.rows = Math.max(l.rows, m.row + m.ks.length); });
    // the same number of lines on every page: taller lines take their room from the space between the lines
    const most = want || Math.max(aim, Math.floor(H / ((3 * ROW + 0.2 + GAP) * fs))), pages = [];
    let used = 0, gap = 0;
    lines.forEach(l => {
      l.h = (l.rows * ROW + 0.2) * fs;
      const pg = pages[pages.length - 1];
      if (!pg || pg.length >= most || used + l.h + (pg.length + 1) * TIGHT * fs > H + 1) { pages.push([]); used = 0; }
      used += l.h; l.page = pages.length - 1; pages[l.page].push(l);
    });
    pages.forEach((pg, i) => {
      const free = (H - pg.reduce((s, l) => s + l.h, 0)) / pg.length;
      if (!i || i < pages.length - 1 || free < gap) gap = Math.min(free, (want ? 3.6 : 2.6) * fs);    // the last page keeps the spacing of the one before
      let y = 0; pg.forEach(l => { y += gap; l.y = y; y += l.h; });
    });
    return { S, bw, pad, slot, fs, lines, pages, cols };
  }
  const lineAt = (geo, p) => geo.lines[Math.floor(p / geo.S / geo.cols)];
  const xAt = (geo, l, p) => 1.5 + (p / geo.S - l.bar) * geo.bw + geo.pad + geo.slot / 2 - geo.pad * 1.4 * (mod(p, geo.S) / geo.S);
  const yAt = (geo, l, m, j) => l.y + (m.row + j + 0.86) * ROW * geo.fs;      // the baseline of a moment's j-th key
  // the moments on a page: [first index, end index)
  function momentsOn(lay, geo, pg) { return [upTo(lay.moments, pg[0].bar * geo.S - 0.01, 'p') + 1, upTo(lay.moments, (pg[pg.length - 1].bar + geo.cols) * geo.S - 0.001, 'p') + 1]; }

  function create(root, opts) {
    root.innerHTML = `<div class="mu-score-head"><span class="mu-score-page mono" data-page></span>
        <div class="mu-score-cols" role="group" aria-label="一行幾小節"><span aria-hidden="true">欄數</span><span class="mu-score-seg" data-cols></span>
        <button type="button" class="mu-score-out" data-out aria-label="導出圖片譜或影片"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/></svg><span>導出</span></button></div></div>
      <div class="mu-score-view" data-view role="img"><i class="mu-score-cursor" data-cursor></i><div class="mu-score-sheet" data-sheet></div></div>`;
    const $ = n => root.querySelector(`[data-${n}]`), view = $('view'), sheet = $('sheet'), cursor = $('cursor'), pageEl = $('page'), colsEl = $('cols');
    let song = null, lay = null, want = null, cols = 4, geo = null, pages = [], page = -1, on = -1, last = 0, W = 0, H = 0;

    // columns that keep the digits readable at this width
    function choices() {
      const S = lay ? lay.slots : 8, lo = W < 480 ? 1 : 2;
      return [1, 2, 3, 4, 5, 6].filter(n => n >= lo && (n === lo || W / n * 0.92 / S >= (S > 8 ? 7.5 : 10.5)));
    }
    function measure() {
      W = view.clientWidth; H = view.clientHeight; if (!lay || !W || !H) return;
      const list = choices(), auto = list.includes(4) ? 4 : Math.min(list[list.length - 1], W < 480 ? 2 : 4);
      cols = want ? list.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) : auto;
      if (colsEl.dataset.list !== list.join()) {
        colsEl.dataset.list = list.join();
        colsEl.innerHTML = list.map(n => `<button type="button" data-n="${n}" aria-label="一行 ${n} 小節">${n}</button>`).join('');
      }
      colsEl.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.n === cols)));
      geo = paginate(lay, W, H, cols, 9, 26); pages = geo.pages;
      page = -1; on = -1; draw(last);
    }
    function sheetSVG(pg) {
      const { bw, fs } = geo, [first, end] = momentsOn(lay, geo, pg); let s = '';
      const n1 = v => v.toFixed(1);
      pg.forEach(l => {
        const count = Math.min(cols, lay.bars - l.bar);
        s += `<text class="no" x="0" y="${n1(l.y - fs * 0.42)}" font-size="${n1(Math.max(9, fs * 0.56))}">${l.bar + 1}</text>`;
        for (let b = 0; b <= count; b++) s += `<rect x="${n1(b * bw)}" y="${n1(l.y)}" width="2" height="${n1(l.h)}"/>`;
      });
      for (let i = first; i < end; i++) {
        const m = lay.moments[i], l = lineAt(geo, m.p), cx = xAt(geo, l, m.p);
        s += `<g data-i="${i}">` + m.ks.map((k, j) => {
          const y = yAt(geo, l, m, j), r = fs * 0.068;
          let g = `<text x="${n1(cx)}" y="${n1(y)}" font-size="${n1(fs)}">${k % 7 + 1}</text>`;
          for (let o = 0; o < Math.floor(k / 7); o++) g += `<circle cx="${n1(cx)}" cy="${n1(y - fs * (0.86 + o * 0.2))}" r="${r.toFixed(2)}"/>`;
          return g;
        }).join('') + '</g>';
      }
      return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${s}</svg>`;
    }
    function draw(ms) {
      if (!geo) return;
      const p = clamp(placeAt(lay, ms), 0, lay.bars * geo.S - 0.01), l = lineAt(geo, p);
      if (l.page !== page) {
        page = l.page; on = -1;
        sheet.innerHTML = sheetSVG(pages[page]);
        pageEl.textContent = `${page + 1} / ${pages.length}`;
        if (!opts.calm()) { sheet.style.animation = 'none'; void sheet.offsetWidth; sheet.style.animation = ''; }
        cursor.style.height = '';
      }
      if (cursor.line !== l) { cursor.line = l; cursor.style.height = l.h.toFixed(1) + 'px'; }
      cursor.style.transform = `translate3d(${xAt(geo, l, p).toFixed(1)}px, ${l.y.toFixed(1)}px, 0)`;
      const i = upTo(lay.moments, ms + 4, 't'), lit = i >= 0 && ms - lay.moments[i].t < 420 ? i : -1;
      if (lit !== on) {
        const a = on >= 0 && sheet.querySelector(`g[data-i="${on}"]`), b = lit >= 0 && sheet.querySelector(`g[data-i="${lit}"]`);
        if (a) a.classList.remove('is-on'); if (b) b.classList.add('is-on');
        on = lit;
      }
    }
    $('out').addEventListener('click', e => opts.onExport(e.currentTarget));
    colsEl.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; want = +b.dataset.n; opts.onCols(want); measure(); });
    // a click goes to the moment there
    view.addEventListener('click', e => {
      if (!geo || page < 0) return;
      const r = view.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
      const l = pages[page].reduce((a, b) => (py >= b.y - geo.fs * 0.9 ? b : a)), end = Math.min(cols, lay.bars - l.bar) * geo.S - 1;
      const q = l.bar * geo.S + clamp(Math.round((px / geo.bw) * geo.S - 0.5), 0, end), i = upTo(lay.moments, q + 0.4, 'p');
      opts.onSeek(i >= 0 && lay.moments[i].p >= q - 0.5 ? lay.moments[i].t : Math.max(0, timeAt(lay, q)));
    });
    if (window.ResizeObserver) new ResizeObserver(() => { if (view.clientWidth !== W || view.clientHeight !== H) measure(); }).observe(view);
    return {
      load(s) {
        if (s === song) return;
        song = s; lay = s ? layout(s.notes, s.bpm) : null; geo = null; page = -1; on = -1; last = 0; sheet.innerHTML = '';
        if (lay) { view.setAttribute('aria-label', `${s.name} 的簡譜，共 ${lay.bars} 小節`); measure(); }
      },
      setCols(n) { want = n || null; measure(); },
      update(ms) { last = ms; draw(ms); },
      get info() { return lay && geo ? { bars: lay.bars, slots: lay.slots, cols, page: page + 1, pages: pages.length, fs: geo.fs, choices: choices() } : null; }
    };
  }
  window.MusicScore = { layout, create, placeAt, timeAt, paginate, lineAt, xAt, yAt, momentsOn };
})();
