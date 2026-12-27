/* sky-salmon — 音檔轉樂譜: a new left hand for a recording that wasn't played in Sky.
 *
 *   findChords(notes, isTune)   the chord under each moment: [{ t, end, root, q, tones }]
 *   accompany({ … })            what to press under the tune: [{ t, x, bass }]
 *
 * A piano's left hand doesn't fit on 15 keys that all sound equally loud: thinned to the notes that fit, it leaves chords
 * with holes. People who arrange for Sky play something else, and all much the same way (measured on six performances,
 * 3,854 presses): two low keys at a steady pace, one pair every 0.6 to 0.9 s, under the tune's note; between them the tune
 * alone, and a few single low notes. This does the same, at the moments where the recording's own left hand plays. */
const WHITE = [0, 2, 4, 5, 7, 9, 11], KEY = Array.from({ length: 15 }, (_, k) => 60 + 12 * Math.floor(k / 7) + WHITE[k % 7]);
const pc = m => ((Math.round(m) % 12) + 12) % 12;

// The best path (Viterbi) through 36 chords — major, minor, diminished on each root — where a note that belongs to the
// chord counts for it and any other against it, the tune less than the accompaniment (it passes through notes outside
// the chord), the lowest note for the chord it is the root of, and a change of chord costs, less when the bass is struck.
// (Tuned on 65 pop songs with labelled chords, POP909; on 64 others it names the chord right 88 % of the time.)
const CHORD = { change: 2.75, bassMove: 1.1, miss: 0.9, fifth: 1.25, bassRoot: 1.4, bassOther: 0.44, key: 0.07, tune: 0.3, dim: 0.21, dur: 0.625 };
const TRIADS = { maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6] };
export function findChords(notes, isTune) {
  const M = [];
  notes.forEach((n, i) => { const x = { n, pc: pc(n.midi), tune: isTune(i) }, m = M[M.length - 1]; if (m && n.t - m.t <= 0.07) m.items.push(x); else M.push({ t: n.t, items: [x] }); });
  if (!M.length) return [];
  const low = notes.map(n => n.midi).sort((a, b) => a - b)[Math.floor(notes.length * 0.1)] + 10;
  const hist = new Array(12).fill(0);
  M.forEach(m => m.items.forEach(x => { hist[x.pc] += Math.min(x.n.d, 1) * (x.n.amp ?? 0.5); }));
  const inKey = k => WHITE.reduce((a, x) => a + hist[(k + x) % 12], 0);
  const key = hist.map((_, k) => k).reduce((a, b) => (inKey(b) > inKey(a) ? b : a)), scale = new Set(WHITE.map(x => (x + key) % 12));
  const S = [];
  for (let r = 0; r < 12; r++) for (const q in TRIADS) { const tones = TRIADS[q].map(x => (r + x) % 12); S.push({ root: r, q, tones, own: tones.every(x => scale.has(x)) }); }
  let cost = null; const back = [], best = c => c.reduce((a, x, i) => (x > c[a] ? i : a), 0);
  M.forEach(m => {
    const lo = Math.min(...m.items.map(x => x.n.midi)), bass = lo <= low && m.items.some(x => x.n.midi === lo && !x.tune);
    m.items.forEach(x => { x.w = Math.pow(Math.min(Math.max(x.n.d, 0.1), 1.5), CHORD.dur) * (0.3 + (x.n.amp ?? 0.5)); });
    const fit = S.map(c => m.items.reduce((s, x) => {
      const at = c.tones.indexOf(x.pc);
      s += x.w * (x.tune ? CHORD.tune : 1) * (at < 0 ? -CHORD.miss : at === 2 ? CHORD.fifth : 1);
      return bass && x.n.midi === lo && at >= 0 ? s + x.w * (at ? CHORD.bassOther : CHORD.bassRoot) : s;
    }, (c.own ? CHORD.key : 0) - (c.q === 'dim' ? CHORD.dim : 0)));
    if (!cost) { cost = fit; back.push(null); return; }
    const from = best(cost), jump = cost[from] - CHORD.change + (bass ? CHORD.bassMove : 0);
    back.push(cost.map((c, i) => (c >= jump ? i : from)));
    cost = cost.map((c, i) => Math.max(c, jump) + fit[i]);
  });
  const out = []; let k = best(cost);
  for (let i = M.length - 1; i >= 0; i--) { if (out[0] && out[0].s === k) out[0].t = M[i].t; else out.unshift({ s: k, t: M[i].t, end: out[0] ? out[0].t : Infinity, ...S[k] }); if (back[i]) k = back[i][k]; }
  return out;
}

// How often people press each pair of low keys, of all their pairs (0 = C4): E+A, C+F, D+G, E+G, C+G, D+F, C+E, G+B, E+B
const PAIRS = { '2,5': 0.23, '0,3': 0.2, '1,4': 0.19, '2,4': 0.12, '0,4': 0.11, '1,3': 0.07, '0,2': 0.05, '4,6': 0.02, '2,6': 0.01, '1,5': 0.01, '3,5': 0.005, '3,6': 0.005 };
export const HAND = {
  pace: 0.55,                          // seconds between pairs: the beat, doubled until it is at least this
  bass: 3, start: 1.5, withTune: 1.3,  // which moment of the left hand gets the pair: its bass, a new chord, together with the tune
  steady: 3, skip: 0.4,                // how much an uneven gap costs, and each beat left out
  sameBass: 2, own: 0.5, slash: 0.8, root: 0.3, third: 0.6, unheard: 1.2, move: 0.12, close: 1.2,   // which pair
  quiet: 0.35, apart: 0.14,            // a single note between pairs: this long after the tune's last note, this far from any press,
  again: 0.6,                          // and this long after the left hand's last press of the same key
  ring: 0.5                            // on an instrument whose notes last, pairs come no faster than this share of its ring
};

/* tune: [{ t, x }] (x: the MIDI key it is on, 60–84), left: the recording's other notes [{ t, midi, amp, bass }], both by
 * time; shift: semitones from the recording to the keys; beat: seconds; ring: how long the instrument's notes last (s);
 * level: 精簡度 (0: every note that fits between; 2: half as many pairs, nothing between but the bass where a chord starts) */
export function accompany({ tune, left, chords, shift, beat, ring = 0, level = 1 }) {
  if (!left.length || !chords.length) return [];
  const moments = [];
  left.forEach(n => { const m = moments[moments.length - 1]; if (m && n.t - m.t <= 0.07) m.notes.push(n); else moments.push({ t: n.t, notes: [n] }); });
  const near = (t, w) => tune.filter(n => Math.abs(n.t - t) <= w);
  let c = 0;
  moments.forEach(m => {
    while (c + 1 < chords.length && chords[c + 1].t <= m.t + 0.03) c++;
    m.chord = chords[c]; m.at = near(m.t, 0.1);
    m.score = m.notes.reduce((a, n) => a + (n.bass ? HAND.bass : 1) * (n.amp ?? 0.5), 0) * (m.at.length ? HAND.withTune : 1);
  });
  moments.forEach((m, i) => { if (!i || moments[i - 1].chord !== m.chord) m.score *= HAND.start; });
  const mean = moments.reduce((a, m) => a + m.score, 0) / moments.length;
  // the moments that get a pair: the strongest ones that come at a steady pace, as the recording has them
  let pace = beat; while (pace < Math.max(HAND.pace, HAND.ring * ring)) pace *= 2; if (level === 2) pace *= 2;
  const best = [], from = [];
  moments.forEach((m, i) => {
    best[i] = 0; from[i] = -1;
    for (let j = i - 1; j >= 0 && m.t - moments[j].t < 6 * pace; j--) {
      const gap = (m.t - moments[j].t) / pace, n = Math.max(1, Math.round(gap)), v = best[j] - HAND.steady * Math.log2(gap / n) ** 2 * (gap < 1 ? 2 : 1) - HAND.skip * (n - 1);
      if (v > best[i]) { best[i] = v; from[i] = j; }
    }
    // (after a long rest the count starts afresh)
    for (let j = i - 1; j >= 0; j--) if (m.t - moments[j].t >= 6 * pace) { if (best[j] - 1 > best[i]) { best[i] = best[j] - 1; from[i] = j; } break; }
    best[i] += Math.min(3, m.score / mean);
  });
  for (let i = best.reduce((a, v, j) => (v > best[a] ? j : a), 0); i >= 0; i = from[i]) moments[i].pair = true;

  const out = [], tuneAt = t => { let a = null; for (const n of tune) { if (n.t > t + 0.03) break; a = n; } return a; };
  const has = (on, tone, t) => tune.some(n => n.t >= on.t - 0.05 && n.t < Math.min(on.end, t) + 0.05 && pc(n.x) === tone) || out.some(n => n.t >= on.t - 0.05 && n.t <= t && pc(n.x) === tone);
  let last = null;
  moments.forEach(m => {
    if (!m.pair) return;
    const on = m.chord, top = m.at.length ? KEY.indexOf(Math.min(...m.at.map(n => n.x))) : 15;
    // (the chord's third — is it major or minor? — once the first pair is down without it, and nothing else has played it)
    const tones = on.tones.map(x => (x + shift + 120) % 12), lacks = m.t > on.t + 0.1 && !has(on, tones[1], m.t), heard = new Set(left.filter(n => n.t >= on.t - 0.03 && n.t < on.end - 0.03).map(n => pc(n.midi + shift)));
    // what the left hand itself plays here: its bass stays, and a note on its way between chords is pressed alone
    const own = m.notes.map(n => ({ x: pc(n.midi + shift), bass: n.bass })).filter(n => WHITE.includes(n.x)), low = own.find(n => n.bass), passing = !low && own.length && !own.some(n => tones.includes(n.x));
    const bass = low ? low.x : passing ? own[0].x : null;
    let pick = null;
    if (!passing) for (const p in PAIRS) {
      const [a, b] = p.split(',').map(Number), A = pc(KEY[a]), B = pc(KEY[b]);
      // (a bass outside the chord — a walking one — is pressed all the same, with a note of the chord)
      const out1 = !tones.includes(A), out2 = !tones.includes(B); if (b >= top || (out1 && out2) || (out1 && A !== bass) || (out2 && B !== bass)) continue;
      const cost = -Math.log(PAIRS[p]) - (bass === A || bass === B ? HAND.sameBass : 0) - (own.some(n => n.x === A || n.x === B) ? HAND.own : 0) + (out1 || out2 ? HAND.slash : 0) - (A === tones[0] || B === tones[0] ? HAND.root : 0) - (lacks && (A === tones[1] || B === tones[1]) ? HAND.third : 0)
        + HAND.unheard * (!heard.has(A) + !heard.has(B)) + (last ? HAND.move * (Math.abs(a - last[0]) + Math.abs(b - last[1])) : 0) + (top - b === 1 ? HAND.close : 0);
      if (!pick || cost < pick.cost) pick = { cost, keys: [a, b] };
    }
    if (pick) last = pick.keys;
    else {                             // no room for two, or the chord has one white key: one note of it, the bass if it can be
      const one = [bass, ...tones].filter(x => x != null).map(x => KEY.findIndex(k => pc(k) === x)).find(k => k >= 0 && k < top);
      if (one == null) return;
      pick = { keys: [one] };
    }
    // (with two fingers under a tune note only one of them is pressed: the recording's bass, or else the chord's root)
    const main = [bass, tones[0]].map(x => pick.keys.find(k => pc(KEY[k]) === x)).find(k => k != null) ?? pick.keys[0];
    pick.keys.forEach(k => out.push({ t: m.t, x: KEY[k], bass: k === main }));
  });
  // between them, the recording's own bass, alone: it is what gives the left hand its character
  const press = (a, b) => Math.abs(a.t - b.t) < HAND.apart;
  moments.forEach(m => {
    const n = m.notes.find(q => q.bass); if (m.pair || !n || (level === 2 && m.t - m.chord.t > 0.1) || out.some(o => press(o, m))) return;
    const y = pc(n.midi + shift), k = KEY.findIndex(v => pc(v) === y), top = m.at.length ? Math.min(...m.at.map(q => q.x)) : 85;
    if (k >= 0 && KEY[k] < top) out.push({ t: m.t, x: KEY[k], bass: true });
  });
  // and where the tune rests, its other notes, one at a time
  if (level < 2) {
    const hits = tune.concat(out).map(n => n.t);
    moments.forEach(m => {
      if (hits.some(t => Math.abs(t - m.t) < HAND.apart)) return;
      const a = tuneAt(m.t); if (level && a && m.t - a.t < HAND.quiet) return;
      const third = (m.chord.tones[1] + shift + 120) % 12, n = (!has(m.chord, third, m.t) && m.notes.find(q => pc(q.midi + shift) === third)) || m.notes.reduce((p, q) => (q.midi > p.midi ? q : p));
      const y = pc(n.midi + shift), k = KEY.findIndex(v => pc(v) === y); if (k < 0) return;
      // (as high as fits under the tune, and not a key the left hand has only just pressed)
      const key = [k + 7, k].find(v => v < 15 && (!a || KEY[v] < a.x) && !out.some(o => o.x === KEY[v] && Math.abs(m.t - o.t) < HAND.again));
      if (key == null) return;
      out.push({ t: m.t, x: KEY[key], bass: false }); hits.push(m.t);
    });
  }
  return out.sort((a, b) => a.t - b.t || a.x - b.x);
}
