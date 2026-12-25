/* 樂譜練習 — 15-key practice stage.
 * The game's own instrument recordings (assets/js/music-instruments.js), mouse / multi-touch / keyboard input, song library with
 * community-JSON import & export, playback with cue rings, practice mode and a recorder. */
(function () {
  'use strict';

  const Site = window.Site || { store: { get: (k, f) => f, set: () => false }, toast() {}, bindDropzone() {} };
  const store = Site.store;
  const toast = (msg, ms) => Site.toast(msg, ms);

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const now = () => performance.now();
  const uid = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  function lowerBound(arr, t, get) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (get(arr[m]) < t) lo = m + 1; else hi = m; }
    return lo;
  }

  // ── constants ───────────────────────────────────────────────────────────
  const SETTINGS_KEY = 'candle.music.settings';
  const LIB_KEY = 'candle.music.library';
  const NOTE_NAMES = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6'];
  const MIDI = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84];
  const FREQ = MIDI.map(m => 440 * Math.pow(2, (m - 69) / 12));
  const ROOTS = new Set([0, 7, 14]);
  const CUE_MS = 420;      // gold ring fades in this long (real time) before a note
  const LEAD_IN = -650;    // song-ms before the first note when starting from the top
  const CHORD_MS = 40;     // notes this close together form one practice step

  const LAYOUTS = {
    qwert: {
      name: 'QWERT · 左側', desc: '左側鍵盤：Q W E R T、A S D F G、Z X C V B',
      codes: ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB'],
      keys: ['Q', 'W', 'E', 'R', 'T', 'A', 'S', 'D', 'F', 'G', 'Z', 'X', 'C', 'V', 'B']
    },
    yuiop: {
      name: 'YUIOP · 右側', desc: '右側鍵盤：Y U I O P、H J K L ;、N M , . /',
      codes: ['KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
      keys: ['Y', 'U', 'I', 'O', 'P', 'H', 'J', 'K', 'L', ';', 'N', 'M', ',', '.', '/']
    }
  };

  const ICON = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="is-fill" d="M8 5.8v12.4l10-6.2z"/></svg>',
    practice: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/></svg>',
    export: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l.8 12h8.4L17 7"/></svg>'
  };

  // One entry per instrument sound in the game, with the game's own key → recording table (generated file).
  const INSTRUMENTS = (window.SKY_INSTRUMENTS || []).filter(i => i && i.id);
  if (!INSTRUMENTS.length) INSTRUMENTS.push({ id: 'piano', game: 'Piano', name: '鋼琴', group: 'melody', kind: 'keys', base: 60, keys: [], rec: {}, gain: 1 });
  const INST_BY_ID = Object.fromEntries(INSTRUMENTS.map(i => [i.id, i]));
  const INST_GROUPS = [['melody', '旋律', 'Melody'], ['bass', '低音', 'Bass'], ['wind', '管樂', 'Wind'], ['drums', '打擊', 'Drums']];
  // saved choices that no longer exist → the closest instrument now: the old synthesiser's timbres, and the first
  // release's 'gold' names (renamed after the item that plays each set; gold guitar and drum machine have no item)
  const OLD_INSTRUMENT = {
    musicbox: 'glock', bell: 'bell1',
    goldpiano: 'placepiano', goldhandpan: 'handpan2', golddundun: 'dundun2', goldbugle: 'bugle2', goldguitar: 'guitar', tr909: 'drum',
  };

  // ── settings ────────────────────────────────────────────────────────────
  const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fineMQ = window.matchMedia('(hover: hover) and (pointer: fine)');
  const DEFAULTS = { instrument: 'piano', labels: fineMQ.matches ? 'keys' : 'none', layout: 'qwert', volume: 80, reverb: 35, calm: null, tempo: 100, cols: null };

  function sanitizeSettings(raw) {
    const s = Object.assign({}, DEFAULTS);
    if (!raw || typeof raw !== 'object') return s;
    const inst = OLD_INSTRUMENT[raw.instrument] || raw.instrument;
    if (INST_BY_ID[inst]) s.instrument = inst;
    if (['none', 'keys', 'notes', 'numbers'].includes(raw.labels)) s.labels = raw.labels;
    if (LAYOUTS[raw.layout]) s.layout = raw.layout;
    if (Number.isFinite(raw.volume)) s.volume = clamp(Math.round(raw.volume), 0, 100);
    if (Number.isFinite(raw.reverb)) s.reverb = clamp(Math.round(raw.reverb), 0, 100);
    if (typeof raw.calm === 'boolean') s.calm = raw.calm;
    if (Number.isFinite(raw.tempo)) s.tempo = clamp(Math.round(raw.tempo / 5) * 5, 50, 150);
    if (Number.isInteger(raw.cols)) s.cols = clamp(raw.cols, 1, 6);
    return s;
  }
  let settings = sanitizeSettings(store.get(SETTINGS_KEY, null));
  let saveTimer = 0;
  function saveSettings() { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.set(SETTINGS_KEY, settings), 150); }
  const isCalm = () => (settings.calm === null ? reduceMQ.matches : settings.calm);

  // ═══════════════════════════════════════════════════════════════════════
  // Audio engine — every timbre is synthesised from oscillators / noise.
  // ═══════════════════════════════════════════════════════════════════════
  const Audio = (() => {
    let ctx = null, bus, dry, wet, master, noise = null, unlocked = false;
    const voices = new Set();
    // How many notes may ring at once. Each piano note is ~12 audio nodes, so a phone's audio thread runs out of time
    // (crackles, then the browser may reload the tab) long before a desktop's does.
    const PHONE = (window.matchMedia && matchMedia('(pointer: coarse)').matches) || (navigator.deviceMemory || 8) <= 4;
    const MAX_VOICES = PHONE ? 24 : 40;

    // quiet: make the context (to decode files) without asking to start it — that needs a tap first
    function ensure(quiet) {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { try { ctx = new AC(); } catch (e2) { return null; } }
        ({ bus, dry, wet, master } = chain(ctx, impulse(ctx, 2.9, 3.4)));
        applyMix(true);
      }
      if (ctx.state === 'suspended' && !quiet) ctx.resume().catch(() => {});
      return ctx;
    }

    // notes → bus → dry + room (wet) → master → compressor → out
    function chain(c, ir) {
      const bus = c.createGain(), dry = c.createGain(), wet = c.createGain(), master = c.createGain(), verb = c.createConvolver(), comp = c.createDynamicsCompressor();
      verb.buffer = ir;
      comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3.5; comp.attack.value = 0.003; comp.release.value = 0.25;
      bus.connect(dry); dry.connect(master);
      bus.connect(verb); verb.connect(wet); wet.connect(master);
      master.connect(comp); comp.connect(c.destination);
      return { bus, dry, wet, master };
    }

    // Touch browsers only allow audio after touchend/pointerup: resume + prime with a silent buffer.
    function unlock() {
      if (!ctx) return;
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      if (!unlocked) {
        unlocked = true;
        const s = ctx.createBufferSource();
        s.buffer = ctx.createBuffer(1, 1, 22050);
        s.connect(ctx.destination); s.start();
      }
    }

    // Generated stereo impulse response: a short pre-delay, then noise that gets darker as it decays.
    function impulse(c, seconds, decay) {
      const sr = c.sampleRate, len = Math.floor(sr * seconds), pre = Math.floor(sr * 0.014);
      const buf = c.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let lp = 0;
        for (let i = pre; i < len; i++) {
          const t = (i - pre) / (len - pre);
          lp += ((Math.random() * 2 - 1) - lp) * (0.62 - 0.5 * t);
          d[i] = lp * Math.pow(1 - t, decay) * (i - pre < sr * 0.004 ? (i - pre) / (sr * 0.004) : 1);
        }
      }
      return buf;
    }

    function applyMix(instant) {
      if (!ctx) return;
      const t = ctx.currentTime, v = settings.volume / 100, r = settings.reverb / 100, k = instant ? 0.001 : 0.04;
      master.gain.setTargetAtTime(Math.pow(v, 1.6) * 1.1, t, k);
      wet.gain.setTargetAtTime(r * 0.95, t, k);
      dry.gain.setTargetAtTime(1 - r * 0.32, t, k);
    }

    function noiseBuf() {
      if (!noise) {
        const len = ctx.sampleRate * 2;
        noise = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      return noise;
    }

    // small node helpers
    function osc(type, freq) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; return o; }
    function amp(value) { const g = ctx.createGain(); g.gain.value = value; return g; }
    function filter(type, freq, q) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q != null) f.Q.value = q; return f; }
    function noiseSrc() { const s = ctx.createBufferSource(); s.buffer = noiseBuf(); s.loop = true; return s; }
    // percussive envelope: silent → peak in `attack`, then exponential decay with time-constant `tau`
    function env(param, t, peak, attack, tau) {
      param.setValueAtTime(0, t);
      param.linearRampToValueAtTime(peak, t + attack);
      param.setTargetAtTime(0, t + attack, tau);
    }

    // ── the game's recordings ──────────────────────────────────────────────
    // Each instrument's files are fetched when it is chosen and decoded once. A file may start with a few
    // milliseconds of encoder padding: playback starts at the first audible sample.
    const banks = new Map();   // id → { state: 'loading' | 'ready' | 'failed', bufs: Map(file → { buf, at }), wait }
    const AUDIO_DIR = 'assets/audio/instruments/';
    function decode(ab) {
      return new Promise((res, rej) => { const p = ctx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); });
    }
    function onset(buf) {
      const d = buf.getChannelData(0), n = Math.min(d.length, Math.floor(buf.sampleRate * 0.25));
      for (let i = 0; i < n; i++) if (d[i] > 0.004 || d[i] < -0.004) return Math.max(0, i - 8) / buf.sampleRate;
      return 0;
    }
    // one recording: a request that hangs (it happens right after the site updates) is given up after 10 s and tried
    // once more, so a pick never stays on 「載入中…」 for good; if it fails again the synthesised piano stands in and
    // picking the instrument again starts afresh
    const LOAD_MS = 10000;
    function fetchRec(f) {
      const ac = window.AbortController ? new AbortController() : null, timer = ac && setTimeout(() => ac.abort(), LOAD_MS);
      return fetch(AUDIO_DIR + f + '.mp3', ac ? { signal: ac.signal } : undefined)
        .then(r => { if (!r.ok) throw new Error(f + ' ' + r.status); return r.arrayBuffer(); })
        .finally(() => { if (timer) clearTimeout(timer); });
    }
    function load(id) {
      const inst = INST_BY_ID[id];
      if (!inst) return Promise.resolve(null);
      let b = banks.get(id);
      if (b) return b.wait;
      b = { state: 'loading', bufs: new Map() };
      banks.set(id, b);
      const files = Object.keys(inst.rec || {});
      b.wait = Promise.all(files.map(f => {
        // another instrument may already hold this recording (the piano's top octave is the season piano's)
        for (const o of banks.values()) if (o.bufs.has(f)) { b.bufs.set(f, o.bufs.get(f)); return null; }
        return fetchRec(f).catch(() => fetchRec(f))
          .then(ab => (ensure(true) ? decode(ab) : Promise.reject(new Error('no audio'))))
          .then(buf => { b.bufs.set(f, { buf, at: onset(buf) }); });
      })).then(() => { b.state = 'ready'; return b; }, e => { b.state = 'failed'; banks.delete(id); throw e; });
      return b.wait;
    }
    const bankOf = id => { const b = banks.get(id); return b && b.state === 'ready' ? b : null; };

    // Plays the recordings the game uses for key k, shifted the way its table says.
    function sampled(v, inst, bank, k) {
      const t = v.t;
      let layers;
      if (inst.kind === 'pads') {
        const pad = inst.pads[k % inst.pads.length];
        layers = [[pad[Math.floor(Math.random() * pad.length)], 0]];
      } else layers = inst.keys[k] || [];
      let end = t;
      for (const [f, shift] of layers) {
        const s = bank.bufs.get(f);
        if (!s) continue;
        const src = ctx.createBufferSource(), g = amp((inst.gain || 1) * ((inst.rec && inst.rec[f]) || 1));
        src.buffer = s.buf;
        const rate = Math.pow(2, shift / 12);
        src.playbackRate.value = rate;
        src.connect(g); g.connect(v.vca);
        v.srcs.push(src); v.offsets.set(src, s.at);
        end = Math.max(end, t + (s.buf.duration - s.at) / rate);
      }
      v.end = end;
      return v.srcs.length > 0;
    }

    // Stand-in while nothing could be loaded (offline, or the files are missing): a synthesised piano.
    function synthPiano(v, f, k) {
      const t = v.t, body = amp(0), lp = filter('lowpass', 1000, 0.6);
      lp.frequency.setValueAtTime(Math.min(f * 8, 12000), t);
      lp.frequency.setTargetAtTime(Math.max(f * 2.6, 900), t + 0.005, 0.38);
      lp.connect(body); body.connect(v.vca);
      const o1 = osc('triangle', f), o2 = osc('sawtooth', f), o3 = osc('sine', f * 2);
      o2.detune.value = 5;
      const g2 = amp(0.15), g3 = amp(0);
      env(g3.gain, t, 0.22, 0.003, 0.2);
      o1.connect(lp); o2.connect(g2); g2.connect(lp); o3.connect(g3); g3.connect(lp);
      const decay = 0.42 + ((14 - k) / 14) * 0.55;
      env(body.gain, t, 0.34, 0.004, decay);
      const nz = noiseSrc(), bp = filter('bandpass', Math.min(f * 5, 7000), 1.1), gn = amp(0);
      env(gn.gain, t, 0.07, 0.001, 0.012);
      nz.connect(bp); bp.connect(gn); gn.connect(v.vca);
      v.srcs.push(o1, o2, o3, nz);
      v.end = t + decay * 6;
      v.until(o3, t + 1.2); v.until(nz, t + 0.1);   // silent long before the note ends
    }
    function note(k, delay) {
      if (!ensure()) return null;
      const inst = INST_BY_ID[settings.instrument] || INSTRUMENTS[0], bank = bankOf(inst.id);
      if (!bank && banks.has(inst.id)) return null;   // still loading: rather nothing than a wrong sound
      const t = ctx.currentTime + Math.max(0, delay || 0) + 0.004;
      const vca = ctx.createGain();
      vca.connect(bus);
      const stopT = new Map(), early = new Map();
      const v = {
        t, k, vca, srcs: [], offsets: new Map(), end: t + 4, released: false, dead: false, onend: null, safety: 0,
        release() {},   // the game's notes are one-shots: letting go of a key does not cut them
        until(src, when) { early.set(src, when); },   // a part that falls silent before the note ends
        // stop every source by `when` (a source already set to stop sooner keeps its time: stop() takes the last call)
        stopAt(when) {
          for (const s of v.srcs) {
            const cur = stopT.has(s) ? stopT.get(s) : Infinity, w = Math.min(cur, when);
            if (w === cur) continue;
            try { s.stop(w); stopT.set(s, w); } catch (e) { /* already stopped */ }
          }
        }
      };
      if (!(bank && sampled(v, inst, bank, k))) synthPiano(v, FREQ[k], k);
      for (const s of v.srcs) s.start(t, v.offsets.get(s) || 0);
      for (const [s, w] of early) { try { s.stop(w); stopT.set(s, w); } catch (e) { /* ignore */ } }
      v.stopAt(v.end);
      // free the voice when its longest-lived source ends
      let last = v.srcs[0];
      for (const s of v.srcs) if ((stopT.get(s) ?? Infinity) > (stopT.get(last) ?? Infinity)) last = s;
      last.onended = () => cleanup(v);
      voices.add(v);
      stats.notes++;
      // over budget: fade out the oldest notes. A faded note leaves `voices` at once, so the next one over budget
      // takes the next oldest (it used to pick the same fading note again and again while new ones piled up).
      while (voices.size > MAX_VOICES) kill(voices.values().next().value);
      return v;
    }

    function cleanup(v) {
      if (v.dead) return;
      v.dead = true; clearTimeout(v.safety); voices.delete(v);
      try { v.vca.disconnect(); } catch (e) { /* ignore */ }
      if (v.onend) v.onend(v);
    }

    function kill(v) {
      if (!v || v.dead || !ctx) return;
      voices.delete(v);
      const t = ctx.currentTime;
      if (v.t > t + 0.002) { // not started yet: silence it outright
        try { v.vca.disconnect(); } catch (e) { /* ignore */ }
      } else {
        v.vca.gain.cancelScheduledValues(t);
        v.vca.gain.setValueAtTime(v.vca.gain.value, t);
        v.vca.gain.setTargetAtTime(0, t, 0.02);
      }
      clearTimeout(v.safety);
      v.released = true;
      v.stopAt(Math.max(t, v.t) + 0.15);
    }

    // A song's sound without playing it, for a video: notes [[seconds, key]] through the same recordings, room and
    // compressor, `len` seconds from `from`. It is made in pieces (a phone has no memory for five minutes at once); each
    // piece starts `RUNUP` earlier than it is kept from, so ringing notes, the room and the compressor carry over.
    const RUNUP = 8, OFF_RATE = 44100;
    let offRoom = null;
    async function offline(id, notes, from, len) {
      const bank = await load(id), inst = INST_BY_ID[id], AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const start = Math.max(0, from - RUNUP), c = new AC(2, Math.ceil((from - start + len) * OFF_RATE), OFF_RATE);
      offRoom = offRoom || impulse(c, 2.9, 3.4);
      const g = chain(c, offRoom), r = settings.reverb / 100;
      g.master.gain.value = 0.8; g.wet.gain.value = r * 0.95; g.dry.gain.value = 1 - r * 0.32;
      notes.forEach(([t, k], n) => {
        if (t < start || t >= from + len) return;
        // a pad's recording is picked at random on the stage; here by the note's number, so the pieces agree
        const layers = inst.kind === 'pads' ? [[(pad => pad[n % pad.length])(inst.pads[k % inst.pads.length]), 0]] : inst.keys[k] || [];
        for (const [f, shift] of layers) {
          const s = bank.bufs.get(f); if (!s) continue;
          const src = c.createBufferSource(), v = c.createGain();
          src.buffer = s.buf; src.playbackRate.value = Math.pow(2, shift / 12);
          v.gain.value = (inst.gain || 1) * ((inst.rec && inst.rec[f]) || 1);
          src.connect(v); v.connect(g.bus); src.start(t - start, s.at);
        }
      });
      const all = await c.startRendering(), skip = Math.round((from - start) * OFF_RATE), size = Math.round(len * OFF_RATE);
      const out = new AudioBuffer({ numberOfChannels: 2, length: size, sampleRate: OFF_RATE });
      for (let ch = 0; ch < 2; ch++) out.copyToChannel(all.getChannelData(ch).subarray(skip, skip + size), ch);
      return out;
    }

    const stats = { notes: 0 };
    return { offline, ensure, unlock, applyMix, note, kill, stats, load, ready: id => !!bankOf(id), get ctx() { return ctx; } };
  })();

  // ═══════════════════════════════════════════════════════════════════════
  // Songs: built-in demos + persisted library
  // ═══════════════════════════════════════════════════════════════════════
  const NOTE_INDEX = Object.fromEntries(NOTE_NAMES.map((n, i) => [n, i]));
  // Mini notation: "C4+C5 D5:0.5 -:2 |" — notes joined by +, optional :beats (default 1), "-" rest, "|" bar line.
  function fromNotation(str, bpm) {
    const beat = 60000 / bpm, notes = [];
    let pos = 0;
    for (const tok of str.trim().split(/\s+/)) {
      if (tok === '|') continue;
      const [body, beats] = tok.split(':');
      if (body !== '-') body.split('+').forEach(n => { if (n in NOTE_INDEX) notes.push([Math.round(pos), NOTE_INDEX[n]]); });
      pos += (beats ? parseFloat(beats) : 1) * beat;
    }
    return notes;
  }

  // Transcribed for this page from the public-domain melodies (arranged with a simple bass on each bar).
  const DEMOS = [
    {
      id: 'demo-twinkle', name: '小星星', author: '法國童謠', bpm: 100, source: 'demo',
      notes: fromNotation(`
        C4+C5 C5 G5 G5 | F4+A5 A5 G5:2 | F4+F5 F5 E5 E5 | G4+D5 D5 C5:2 |
        C4+G5 G5 F5 F5 | E4+E5 E5 D5:2 | C4+G5 G5 F5 F5 | G4+E5 E5 D5:2 |
        C4+C5 C5 G5 G5 | F4+A5 A5 G5:2 | F4+F5 F5 E5 E5 | G4+D5 D5 C4+C5:2`, 100)
    },
    {
      id: 'demo-ode', name: '歡樂頌', author: '貝多芬', bpm: 120, source: 'demo',
      notes: fromNotation(`
        C4+E5 E5 F5 G5 | G4+G5 F5 E5 D5 | C4+C5 C5 D5 E5 | G4+E5:1.5 D5:0.5 D5:2 |
        C4+E5 E5 F5 G5 | G4+G5 F5 E5 D5 | C4+C5 C5 D5 E5 | G4+D5:1.5 C5:0.5 C4+C5:2 |
        G4+D5 D5 E5 C5 | G4+D5 E5:0.5 F5:0.5 E5 C5 | G4+D5 E5:0.5 F5:0.5 E5 D5 | E4+C5 D5 G4:2 |
        C4+E5 E5 F5 G5 | G4+G5 F5 E5 D5 | C4+C5 C5 D5 E5 | G4+D5:1.5 C5:0.5 C4+C5:2`, 120)
    }
  ];

  function normalizeStored(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.notes)) return null;
    const notes = s.notes
      .filter(n => Array.isArray(n) && Number.isFinite(n[0]) && Number.isInteger(n[1]) && n[1] >= 0 && n[1] < 15)
      .map(n => [Math.max(0, Math.round(n[0])), n[1]]);
    if (!notes.length) return null;
    return {
      id: String(s.id || uid()), name: String(s.name || '未命名樂譜').slice(0, 80), bpm: clamp(Number(s.bpm) || 120, 20, 400),
      author: String(s.author || '').slice(0, 60), source: s.source === 'record' ? 'record' : 'import',
      created: Number(s.created) || Date.now(), notes
    };
  }
  function loadLibrary() {
    const raw = store.get(LIB_KEY, []);
    return Array.isArray(raw) ? raw.map(normalizeStored).filter(Boolean) : [];
  }
  let library = loadLibrary();
  function saveLibrary() {
    if (!store.set(LIB_KEY, library)) toast('瀏覽器儲存空間不足，這次的變更只會保留到關閉頁面', 3600);
  }
  const allSongs = () => DEMOS.concat(library);
  const songById = id => allSongs().find(s => s.id === id);
  const songLength = s => (s.notes.length ? s.notes[s.notes.length - 1][0] + 500 : 0);

  // Community sheet format: array of songs or one song, { name, bpm, songNotes: [{ time, key: "1Key0" }] }.
  function parseSheets(text) {
    let data;
    try { data = JSON.parse(String(text).replace(/^﻿/, '').trim()); }
    catch (e) { throw new Error('這不是有效的 JSON 文字'); }
    const list = Array.isArray(data) ? data : [data];
    const songs = [];
    let skipped = 0, encrypted = 0;
    for (const raw of list.slice(0, 300)) {
      if (!raw || typeof raw !== 'object') { skipped++; continue; }
      if (raw.isEncrypted === true || typeof raw.songNotes === 'string') { encrypted++; continue; }
      if (!Array.isArray(raw.songNotes)) { skipped++; continue; }
      const notes = [];
      for (const n of raw.songNotes.slice(0, 30000)) {
        if (!n || typeof n !== 'object') continue;
        const t = Number(n.time);
        let k = NaN;
        if (typeof n.key === 'number') k = n.key;
        else { const m = /Key\s*(\d+)/i.exec(String(n.key ?? '')); if (m) k = Number(m[1]); }
        if (!Number.isFinite(t) || !Number.isInteger(k) || k < 0 || k > 14) continue;
        notes.push([Math.max(0, Math.round(t)), k]);
      }
      if (!notes.length) { skipped++; continue; }
      notes.sort((a, b) => a[0] - b[0]);
      songs.push({
        id: uid(), name: String(raw.name || '未命名樂譜').trim().slice(0, 80) || '未命名樂譜',
        bpm: clamp(Math.round(Number(raw.bpm)) || 120, 20, 400), author: String(raw.author || raw.transcribedBy || '').slice(0, 60),
        source: 'import', created: Date.now(), notes
      });
    }
    return { songs, skipped, encrypted };
  }

  // Sheets are often UTF-16 text files; sniff the BOM / zero bytes before decoding.
  function decodeText(buffer) {
    const b = new Uint8Array(buffer);
    if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b.subarray(2));
    if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b.subarray(2));
    const n = Math.min(b.length, 512);
    let zeros = 0;
    for (let i = 1; i < n; i += 2) if (b[i] === 0) zeros++;
    if (n > 8 && zeros > n / 5) return new TextDecoder('utf-16le').decode(b);
    return new TextDecoder('utf-8').decode(b).replace(/^﻿/, '');
  }

  function toCommunity(song) {
    return {
      name: song.name, author: song.author || '', transcribedBy: 'sky-salmon', bpm: song.bpm || 120,
      bitsPerPage: 16, pitchLevel: 0, isComposed: true,
      songNotes: song.notes.map(([t, k]) => ({ time: t, key: '1Key' + k }))
    };
  }
  function download(song) {
    try {
      const blob = new Blob([JSON.stringify([toCommunity(song)], null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (song.name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'song') + '.json';
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('已匯出「' + song.name + '」');
    } catch (e) { toast('匯出失敗：' + e.message); }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // DOM
  // ═══════════════════════════════════════════════════════════════════════
  const stage = $('#stage'), glow = stage.querySelector('.mu-glow');
  const keysEl = $('#keys');
  const hintEl = $('#hint'), hudEl = $('#hud');
  const tp = {
    play: $('#tp-play'), stop: $('#tp-stop'), kicker: $('#tp-kicker'), title: $('#tp-title'), open: $('#tp-open'),
    seek: $('#tp-seek'), time: $('#tp-time'), tempo: $('#tp-tempo'), tempoOut: $('#tp-tempo-out'), modes: $$('.mu-mode button')
  };
  const scrim = $('#scrim');
  const pills = $$('.mu-pill');
  const drawers = { instrument: $('#drawer-instrument'), library: $('#drawer-library'), compose: $('#drawer-compose'), transcribe: $('#drawer-transcribe'), export: $('#drawer-export'), settings: $('#drawer-settings') };

  // ── keys ────────────────────────────────────────────────────────────────
  const GLYPH = {
    circle: '<circle cx="24" cy="24" r="13"/>',
    diamond: '<path d="M24 10 38 24 24 38 10 24z"/>',
    root: '<path d="M24 8 40 24 24 40 8 24z"/><circle cx="24" cy="24" r="12.5"/>'
  };
  // as in the game: the same read from either end
  const glyphOf = i => ({ R: 'root', D: 'diamond', C: 'circle' })['RDCDCCDRDCCDCDR'[i]];
  const keyEls = NOTE_NAMES.map((name, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mu-key' + (ROOTS.has(i) ? ' is-root' : '');
    b.dataset.i = i;
    b.innerHTML = `<span class="mu-key-fx" aria-hidden="true"></span><svg class="mu-glyph" viewBox="0 0 48 48" aria-hidden="true">${GLYPH[glyphOf(i)]}</svg><span class="mu-key-num" data-oct="${Math.floor(i / 7)}" aria-hidden="true">${i % 7 + 1}</span><span class="mu-key-label" aria-hidden="true"></span>`;
    keysEl.append(b);
    return b;
  });
  const labelEls = keyEls.map(b => b.querySelector('.mu-key-label'));
  const fxEls = keyEls.map(b => b.querySelector('.mu-key-fx'));   // ripples go here (clipped to the key)

  // the key's note on the chosen instrument (each one sits in its own octave in the game); a pad's number for drums
  function noteName(i) {
    const it = INST_BY_ID[settings.instrument];
    if (it && it.kind === 'pads') return String((i % it.pads.length) + 1);
    const shift = it && it.base ? Math.round((it.base - 60) / 12) : 0;
    return NOTE_NAMES[i].replace(/\d$/, d => String(Number(d) + shift));
  }
  function labelFor(i) {
    switch (settings.labels) {
      case 'keys': return LAYOUTS[settings.layout].keys[i];
      case 'notes': return noteName(i);
      case 'numbers': return String(i + 1);
      default: return '';
    }
  }
  function refreshLabels() {
    const L = LAYOUTS[settings.layout];
    keyEls.forEach((b, i) => {
      labelEls[i].textContent = labelFor(i);
      b.setAttribute('aria-label', `第 ${i + 1} 鍵 ${noteName(i)}，鍵盤 ${L.keys[i]}`);
    });
  }

  // visual helpers
  const litTimers = new Array(15).fill(0), missTimers = new Array(15).fill(0);
  let energy = 0;
  function ripple(k) {
    if (isCalm()) return;
    const r = document.createElement('span');
    r.className = 'mu-ripple';
    fxEls[k].append(r);
    setTimeout(() => r.remove(), 850);
  }
  function bump() { energy = Math.min(1, energy + 0.2); kick(); }
  function flash(k, ms) {
    const el = keyEls[k];
    el.classList.add('is-lit'); ripple(k); bump();
    clearTimeout(litTimers[k]);
    litTimers[k] = setTimeout(() => el.classList.remove('is-lit'), ms || 230);
  }
  function missKey(k) {
    const el = keyEls[k];
    el.classList.remove('is-miss'); void el.offsetWidth; el.classList.add('is-miss');
    clearTimeout(missTimers[k]);
    missTimers[k] = setTimeout(() => el.classList.remove('is-miss'), 380);
  }

  // ── input: pointer (multi-touch, glide), keyboard, focused-button activation ──
  const holds = Array.from({ length: 15 }, () => new Set());
  const heldVoice = new Array(15).fill(null);

  function press(k, src) {
    const set = holds[k];
    if (set.has(src)) return;
    set.add(src);
    if (set.size > 1) return;
    Audio.ensure();
    keyEls[k].classList.add('is-down');
    ripple(k); bump();
    heldVoice[k] = Audio.note(k, 0);
    recordNote(k);
    practiceInput(k);
  }
  function release(k, src) {
    const set = holds[k];
    if (!set.delete(src) || set.size) return;
    keyEls[k].classList.remove('is-down');
    const v = heldVoice[k];
    heldVoice[k] = null;
    if (v) v.release();
  }
  function releaseAll() {
    holds.forEach((set, k) => [...set].forEach(src => release(k, src)));
    heldCodes.clear(); pointerKey.clear();
  }

  const pointerKey = new Map();
  const keyAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const key = el && el.closest ? el.closest('.mu-key') : null;
    return key && keysEl.contains(key) ? Number(key.dataset.i) : -1;
  };
  keysEl.addEventListener('pointerdown', e => {
    const key = e.target.closest('.mu-key');
    if (!key || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    try { keysEl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const k = Number(key.dataset.i);
    pointerKey.set(e.pointerId, k);
    press(k, 'p' + e.pointerId);
  });
  keysEl.addEventListener('pointermove', e => {
    if (!pointerKey.has(e.pointerId)) return;
    const k = keyAt(e.clientX, e.clientY), prev = pointerKey.get(e.pointerId);
    if (k === prev) return;
    if (prev >= 0) release(prev, 'p' + e.pointerId);
    pointerKey.set(e.pointerId, k);
    if (k >= 0) press(k, 'p' + e.pointerId);
  });
  const endPointer = e => {
    if (!pointerKey.has(e.pointerId)) return;
    const prev = pointerKey.get(e.pointerId);
    pointerKey.delete(e.pointerId);
    if (prev >= 0) release(prev, 'p' + e.pointerId);
  };
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => keysEl.addEventListener(t, endPointer));
  keysEl.addEventListener('contextmenu', e => e.preventDefault());
  // Enter / Space on a focused key (click with detail 0 = keyboard activation)
  keysEl.addEventListener('click', e => {
    if (e.detail !== 0) return;
    const key = e.target.closest('.mu-key');
    if (!key) return;
    const k = Number(key.dataset.i), src = 'c' + now();
    press(k, src);
    setTimeout(() => release(k, src), 200);
  });

  const codeMap = new Map();
  const heldCodes = new Map();
  function rebuildKeymap() { codeMap.clear(); LAYOUTS[settings.layout].codes.forEach((c, i) => codeMap.set(c, i)); }
  function isEditable(el) {
    if (!el || el === document.body) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color'].includes(el.type);
    return false;
  }
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if (closeTopmost()) e.preventDefault(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target)) return;
    if (e.code === 'Space' && P.song && !e.repeat && !e.target.closest('button, a, input, summary, [role="button"]')) {
      e.preventDefault();
      if (P.playing) pause(); else play();
      return;
    }
    const k = codeMap.get(e.code);
    if (k == null) return;
    e.preventDefault();
    if (e.repeat || heldCodes.has(e.code)) return;
    heldCodes.set(e.code, k);
    press(k, 'k' + e.code);
  });
  window.addEventListener('keyup', e => {
    if (!heldCodes.has(e.code)) return;
    const k = heldCodes.get(e.code);
    heldCodes.delete(e.code);
    release(k, 'k' + e.code);
  });
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { releaseAll(); if (P.playing && P.mode === 'listen') pause(); } });
  ['pointerup', 'touchend', 'keydown'].forEach(t => document.addEventListener(t, () => Audio.unlock(), { capture: true, passive: true }));

  // ═══════════════════════════════════════════════════════════════════════
  // Player: listen (scheduled audio) and practice (waits for the right keys)
  // ═══════════════════════════════════════════════════════════════════════
  const P = {
    song: null, notes: [], steps: [], duration: 0, mode: 'listen', rate: settings.tempo / 100,
    playing: false, pos0: LEAD_IN, anchor: 0, nextSched: 0, nextVis: 0,
    step: 0, hits: new Set(), waiting: false, started: false, hit: 0, miss: 0, elapsed: 0, since: 0,
    sched: 0, raf: 0, pending: new Set(), seeking: false, ended: false
  };
  const pos = () => (P.playing ? P.pos0 + (now() - P.anchor) * P.rate : P.pos0);

  function buildSteps(notes) {
    const steps = [];
    for (const [t, k] of notes) {
      const last = steps[steps.length - 1];
      if (last && t - last.t <= CHORD_MS) last.keys.add(k);
      else steps.push({ t, keys: new Set([k]) });
    }
    return steps;
  }

  function loadSong(song, mode, autoplay) {
    stopPlayback();
    const notes = song.notes.map(n => [n[0], n[1]]).sort((a, b) => a[0] - b[0]);
    P.song = song; P.notes = notes; P.steps = buildSteps(notes);
    P.duration = notes.length ? notes[notes.length - 1][0] + 700 : 0;
    if (mode) P.mode = mode;
    P.ended = false;
    setPosition(LEAD_IN);
    hideResult();
    updateTransport(); markCurrentSong();
    if (autoplay) play();
  }
  function unloadSong() {
    stopPlayback();
    P.song = null; P.notes = []; P.steps = []; P.duration = 0;
    updateTransport(); markCurrentSong(); render(LEAD_IN);
  }

  function setPosition(p) {
    P.pos0 = p; P.anchor = now();
    P.nextSched = P.nextVis = lowerBound(P.notes, p, n => n[0]);
    P.step = lowerBound(P.steps, p, s => s.t);
    P.hits.clear(); P.waiting = false;
    cancelPending(false);
    render(p);
  }
  function cancelPending(all) {
    const ctx = Audio.ctx;
    P.pending.forEach(v => { if (all || !ctx || v.t > ctx.currentTime) { Audio.kill(v); P.pending.delete(v); } });
  }

  function play() {
    if (!P.song || P.playing) return;
    Audio.ensure();
    if (P.mode === 'listen' && P.pos0 >= P.duration) setPosition(LEAD_IN);
    if (P.mode === 'practice' && P.step >= P.steps.length) { resetStats(); setPosition(LEAD_IN); }
    P.playing = true; P.started = true; P.ended = false;
    P.anchor = now(); P.since = now();
    clearInterval(P.sched);
    P.sched = setInterval(schedule, 25);
    schedule(); kick(); updateTransport();
  }
  function pause() {
    if (!P.playing) return;
    P.pos0 = pos(); P.playing = false; P.elapsed += now() - P.since;
    clearInterval(P.sched); P.sched = 0;
    cancelPending(false);
    P.nextSched = lowerBound(P.notes, P.pos0, n => n[0]);
    updateTransport(); render(P.pos0);
  }
  function stopPlayback(letRing) {
    P.playing = false;
    clearInterval(P.sched); P.sched = 0;
    cancelPending(!letRing);
    resetStats();
    keyEls.forEach((el, k) => { el.classList.remove('is-lit'); clearTimeout(litTimers[k]); });
    setPosition(LEAD_IN);
    updateTransport();
  }
  function resetStats() { P.hit = 0; P.miss = 0; P.elapsed = 0; P.started = false; }
  function setRate(r) {
    if (P.playing) { P.pos0 = pos(); P.anchor = now(); }
    P.rate = r;
    render(pos());
  }

  // audio look-ahead scheduler (listen mode only)
  function schedule() {
    if (!P.playing || P.mode !== 'listen' || !Audio.ctx) return;
    const p = pos(), horizon = p + 130 * P.rate;
    while (P.nextSched < P.notes.length && P.notes[P.nextSched][0] <= horizon) {
      const i = P.nextSched++, [t, k] = P.notes[i];
      if (t < p - 80) continue; // fell behind (e.g. throttled tab): skip rather than burst
      const v = Audio.note(k, (t - p) / P.rate / 1000);
      if (v) { P.pending.add(v); v.onend = () => P.pending.delete(v); }
    }
  }

  function kick() { if (!P.raf) P.raf = requestAnimationFrame(frame); }
  function frame() {
    P.raf = 0;
    if (P.song && P.playing) {
      let p = pos();
      if (P.mode === 'practice') {
        const st = P.steps[P.step];
        if (st && p >= st.t) { P.pos0 = st.t; P.anchor = now(); p = st.t; P.waiting = true; }
      } else {
        while (P.nextVis < P.notes.length && P.notes[P.nextVis][0] <= p) {
          const i = P.nextVis++;
          flash(P.notes[i][1], 230);
        }
        if (p >= P.duration) finishListen();
      }
      if (P.playing) render(p);
    }
    // only the glow reacts (setting a variable on the stage restyled every element in it, every frame)
    if (energy > 0.004) { energy *= 0.93; if (glow) glow.style.setProperty('--energy', energy.toFixed(2)); }
    else if (energy) { energy = 0; if (glow) glow.style.setProperty('--energy', '0'); }
    if (P.playing || energy) kick();
  }

  // cue rings, practice targets, progress
  const lastCue = new Float32Array(15);
  let targetSig = '';
  function render(p) {
    const cue = new Float32Array(15), win = CUE_MS * P.rate;
    const st = P.mode === 'practice' && P.song ? P.steps[P.step] : null;
    if (P.song && P.mode === 'listen') {
      for (let i = P.nextVis; i < P.notes.length; i++) {
        const dt = P.notes[i][0] - p;
        if (dt > win) break;
        const k = P.notes[i][1], c = 1 - Math.max(0, dt) / win;
        if (c > cue[k]) cue[k] = c;
      }
    } else if (st) {
      const c = P.waiting ? 1 : clamp(1 - (st.t - p) / win, 0, 1);
      st.keys.forEach(k => { if (!P.hits.has(k)) cue[k] = Math.max(cue[k], c); });
      for (let j = P.step + 1; j < P.steps.length; j++) {
        const s2 = P.steps[j], d2 = s2.t - p;
        if (d2 > win) break;
        s2.keys.forEach(k => { if (!st.keys.has(k)) cue[k] = Math.max(cue[k], (1 - d2 / win) * 0.45); });
      }
    }
    for (let k = 0; k < 15; k++) {
      if (Math.abs(cue[k] - lastCue[k]) > 0.008 || (cue[k] === 0 && lastCue[k] !== 0)) {
        lastCue[k] = cue[k];
        keyEls[k].style.setProperty('--cue', cue[k].toFixed(3));
      }
    }
    const waiting = P.waiting && P.playing;
    const sig = st ? `${P.step}|${waiting}|${[...P.hits].join(',')}` : '';
    if (sig !== targetSig) {
      targetSig = sig;
      keyEls.forEach((el, k) => {
        const on = !!st && st.keys.has(k) && !P.hits.has(k);
        el.classList.toggle('is-target', on);
        el.classList.toggle('is-wait', on && waiting);
        el.classList.toggle('is-done', !!st && P.hits.has(k));
      });
    }
    updateProgress(p);
    updateHud();
    if (split && score) score.update(p);
  }

  let lastTimeText = '';
  function updateProgress(p) {
    const d = P.duration, cur = clamp(p, 0, d || 0);
    if (!P.seeking) tp.seek.value = d ? Math.round((cur / d) * 1000) : 0;
    fill(tp.seek);
    const text = `${fmt(cur / P.rate)} / ${fmt(d / P.rate)}`;
    if (text !== lastTimeText) { tp.time.textContent = text; lastTimeText = text; }
  }

  function finishListen() {
    stopPlayback(true); // let the final chord ring out
    P.ended = true;
    updateTransport();
  }

  // practice
  function practiceInput(k) {
    if (P.mode !== 'practice' || !P.song) return;
    if (!P.playing) {
      if (openName || rec.state === 'rec' || !result.hidden) return; // only auto-start from the bare stage
      const first = P.steps[P.step >= P.steps.length ? 0 : P.step];
      if (!first || !first.keys.has(k)) return;
      play(); // pressing a glowing key starts / resumes practice
    }
    const st = P.steps[P.step];
    if (!st) return;
    if (st.keys.has(k)) {
      if (P.hits.has(k)) return;
      P.hits.add(k); P.hit++;
      if (P.hits.size >= st.keys.size) {
        if (pos() < st.t) { P.pos0 = st.t; P.anchor = now(); }
        P.step++; P.hits.clear(); P.waiting = false;
        if (P.step >= P.steps.length) return finishPractice();
      }
    } else {
      P.miss++; missKey(k);
    }
    render(pos());
  }
  function finishPractice() {
    P.elapsed += now() - P.since;
    P.playing = false;
    clearInterval(P.sched); P.sched = 0;
    const total = P.hit + P.miss, acc = total ? Math.round((P.hit / total) * 100) : 100;
    showResult({ acc, hit: P.hit, miss: P.miss, time: P.elapsed, name: P.song.name });
    P.ended = true;
    render(P.pos0); updateTransport();
  }

  // ── the score beside the keys (music-score.js) ──────────────────────────
  // Listening to a song: the numbered score on the left, the keys on the right. Playing yourself (practice, or no
  // song): the keys grow over the score to their full size in the middle.
  let split = false;
  const score = window.MusicScore ? window.MusicScore.create($('#score'), {
    calm: isCalm,
    onCols: n => { settings.cols = n; saveSettings(); },
    onExport: b => openDrawer('export', b),
    onSeek: t => { P.ended = false; setPosition(t); updateTransport(); }
  }) : null;
  if (score) score.setCols(settings.cols);
  function updateView() {
    const want = !!score && !!P.song && P.mode === 'listen';
    if (want) { score.load(P.song); score.update(pos()); }
    if (want === split) return;
    split = want;
    keysEl.getAnimations && keysEl.getAnimations().forEach(a => a.cancel());
    const body = keysEl.parentElement;
    body.getAnimations && body.getAnimations().forEach(x => x.cancel());
    const a = keysEl.getBoundingClientRect(), ha = body.offsetHeight;
    stage.classList.toggle('is-split', split);
    if (split) { score.setCols(settings.cols); score.update(pos()); }
    if (isCalm() || !keysEl.animate) return;
    const b = keysEl.getBoundingClientRect(), hb = body.offsetHeight;
    if (!a.width || !b.width) return;
    const how = { duration: 680, easing: 'cubic-bezier(.22, .8, .24, 1)' };
    if (Math.abs(ha - hb) > 1) body.animate([{ height: ha + 'px' }, { height: hb + 'px' }], how);   // a phone: the score sits above the keys
    const grow = keysEl.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})` }, { transform: 'none' }], how);
    if (!split) {
      keysEl.classList.add('is-over');
      grow.onfinish = grow.oncancel = () => keysEl.classList.remove('is-over');
    }
  }

  // ── transport UI ────────────────────────────────────────────────────────
  const SOURCE_LABEL = { demo: 'DEMO', import: '匯入', record: '自編', preview: '試聽' };
  function updateTransport() {
    const s = P.song;
    tp.play.disabled = !s; tp.stop.disabled = !s; tp.seek.disabled = !s;
    tp.play.classList.toggle('is-playing', P.playing);
    tp.play.setAttribute('aria-label', P.playing ? '暫停' : '播放');
    tp.open.hidden = !!s;
    tp.modes.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === P.mode)));
    if (s) {
      const modeText = P.mode === 'practice' ? '演奏' : '播放';
      const state = P.ended ? (P.mode === 'practice' ? '演奏完成' : '播放完畢') : P.playing ? (P.mode === 'practice' ? '演奏中' : '播放中') : P.started ? '已暫停' : modeText;
      tp.kicker.textContent = `${SOURCE_LABEL[s.source] || '樂譜'} · ${s.bpm} BPM · ${state}`;
      tp.title.textContent = s.name;
    } else {
      tp.kicker.textContent = 'FREE PLAY · 自由演奏';
      tp.title.textContent = '還沒有選曲';
    }
    updateView();
    updateHint();
  }
  function updateHint() {
    const s = P.song, practicing = s && P.mode === 'practice' && P.started;
    hudEl.hidden = !practicing;
    hintEl.hidden = !!practicing;
    if (practicing) return;
    let text;
    if (s && P.mode === 'practice') text = '按下發光的鍵，演奏就會開始 ✦';
    else if (s) text = split ? '點譜上的音，就從那裡開始 ✦' : '金色光圈亮起，就是下一個音 ✦';
    else if (fineMQ.matches) text = `點一下琴鍵，或用鍵盤 ${LAYOUTS[settings.layout].keys.slice(0, 5).join(' ')}… 彈奏`;
    else text = '用手指彈奏，可以多指同時按 ✦';
    if (hintEl.textContent !== text) hintEl.textContent = text;
  }
  let lastHud = '';
  function updateHud() {
    if (hudEl.hidden || !P.song) return;
    const total = P.hit + P.miss, acc = total ? Math.round((P.hit / total) * 100) : 100;
    const html = `STEP <b>${Math.min(P.step + 1, P.steps.length)}</b> / ${P.steps.length}<span class="sep" aria-hidden="true"></span>正確率 <b>${acc}%</b><span class="sep" aria-hidden="true"></span>按錯 <b>${P.miss}</b>`;
    if (html !== lastHud) { hudEl.innerHTML = html; lastHud = html; }
  }
  function fill(input) {
    const min = Number(input.min) || 0, max = Number(input.max) || 100;
    input.style.setProperty('--p', ((Number(input.value) - min) / (max - min)) * 100 + '%');
  }

  tp.play.addEventListener('click', () => { if (P.playing) pause(); else play(); });
  tp.stop.addEventListener('click', () => { stopPlayback(); P.ended = false; updateTransport(); });
  tp.open.addEventListener('click', () => openDrawer('library', tp.open));
  tp.modes.forEach(b => b.addEventListener('click', () => {
    if (P.mode === b.dataset.mode) return;
    const wasPlaying = P.playing;
    stopPlayback();
    P.mode = b.dataset.mode; P.ended = false;
    hideResult();
    setPosition(LEAD_IN);
    updateTransport();
    if (wasPlaying && P.mode === 'listen') play();
  }));
  tp.seek.addEventListener('pointerdown', () => { P.seeking = true; });
  ['pointerup', 'pointercancel', 'change', 'blur'].forEach(t => tp.seek.addEventListener(t, () => { P.seeking = false; }));
  tp.seek.addEventListener('input', () => {
    if (!P.song) return;
    const target = (Number(tp.seek.value) / 1000) * P.duration;
    P.ended = false;
    setPosition(target <= 0 ? LEAD_IN : target);
    fill(tp.seek);
  });
  tp.tempo.addEventListener('input', () => {
    const v = Number(tp.tempo.value);
    setRate(v / 100);
    tp.tempoOut.value = v + '%'; tp.tempoOut.textContent = v + '%';
    fill(tp.tempo);
    settings.tempo = v; saveSettings();
  });

  // ── result ticket ───────────────────────────────────────────────────────
  const result = $('#result');
  function showResult(r) {
    $('#result-acc').textContent = r.acc;
    $('#result-hit').textContent = r.hit;
    $('#result-miss').textContent = r.miss;
    $('#result-time').textContent = fmt(r.time);
    $('#result-song').textContent = r.name;
    $('#result-quip').textContent = r.acc >= 98 ? '完美的演出！' : r.acc >= 90 ? 'Bravo! 幾乎沒有失誤' : r.acc >= 75 ? '很棒，再一次會更好' : r.acc >= 50 ? '慢慢來，光會等你' : '多練幾次就熟了 ♡';
    closeDrawer(false);
    result.hidden = false;
    requestAnimationFrame(() => $('#result-again').focus({ preventScroll: true }));
  }
  function hideResult() { result.hidden = true; }
  $('#result-again').addEventListener('click', () => { hideResult(); stopPlayback(); P.ended = false; play(); });
  $('#result-close').addEventListener('click', () => { hideResult(); stopPlayback(); P.ended = false; updateTransport(); tp.play.focus({ preventScroll: true }); });
  result.addEventListener('click', e => { if (e.target === result) $('#result-close').click(); });

  // ═══════════════════════════════════════════════════════════════════════
  // Drawers
  // ═══════════════════════════════════════════════════════════════════════
  let openName = null, returnFocus = null;
  function openDrawer(name, trigger) {
    if (openName === name) return;
    closeDrawer(false);
    const el = drawers[name];
    openName = name;
    returnFocus = trigger || pills.find(p => p.dataset.drawer === name);
    if (name === 'library') renderLibrary();
    if (name === 'compose') updateRecUI();
    if (name === 'transcribe' && window.TranscribeUI) window.TranscribeUI.open();
    if (name === 'export' && window.ExportUI) window.ExportUI.open();
    el.classList.add('is-open');
    scrim.classList.add('is-on');
    pills.forEach(p => p.setAttribute('aria-expanded', String(p.dataset.drawer === name)));
    requestAnimationFrame(() => el.focus({ preventScroll: true }));
  }
  function closeDrawer(restore = true) {
    if (!openName) return false;
    drawers[openName].classList.remove('is-open');
    scrim.classList.remove('is-on');
    pills.forEach(p => p.setAttribute('aria-expanded', 'false'));
    openName = null;
    if (restore && returnFocus) returnFocus.focus({ preventScroll: true });
    return true;
  }
  function closeTopmost() {
    if (!result.hidden) { $('#result-close').click(); return true; }
    return closeDrawer(true);
  }
  pills.forEach(p => p.addEventListener('click', () => (openName === p.dataset.drawer ? closeDrawer(true) : openDrawer(p.dataset.drawer, p))));
  scrim.addEventListener('click', () => closeDrawer(true));
  $$('.mu-close').forEach(b => b.addEventListener('click', () => closeDrawer(true)));
  $('#rec-chip').addEventListener('click', e => openDrawer('compose', e.currentTarget));

  // ── 樂器 ────────────────────────────────────────────────────────────────
  const instGrid = $('#inst-grid');
  // the item's game icon as a mask (set inline: a url() inside a CSS variable would resolve against the stylesheet)
  const icoStyle = it => { const u = `url('assets/img/instruments/${it.icon || it.id}.webp')`; return `-webkit-mask-image:${u};mask-image:${u}`; };
  // 「敦敦鼓（另一款）」: the bracketed part on its own smaller line, so a long name never breaks mid-word
  const instName = n => { const i = n.indexOf('（'); return i > 0 ? `${esc(n.slice(0, i))}<small>${esc(n.slice(i))}</small>` : esc(n); };
  const instNote = it => (it.kind === 'pads' ? `${it.pads.length} 個鼓面` : `${it.range || ''} · 15 鍵`);
  instGrid.innerHTML = INST_GROUPS.map(([g, zh, en]) => {
    const list = INSTRUMENTS.filter(it => it.group === g);
    if (!list.length) return '';
    return `<p class="mu-d-label">${zh} <span class="mono">${en}</span></p><div class="mu-inst-list">` + list.map(it =>
      `<button class="mu-inst" type="button" data-id="${it.id}" aria-pressed="false">` +
      `<span class="mu-inst-ico" aria-hidden="true" style="${icoStyle(it)}"></span>` +
      `<b>${instName(it.name)}</b><span class="mono">${esc(it.game || '')}</span><span class="mu-inst-meta">${instNote(it)}</span></button>`).join('') + '</div>';
  }).join('');
  let instLoading = '';
  const instFailed = new Set();   // loading gave up: the synthesised piano is standing in
  function applyInstrument() {
    const it = INST_BY_ID[settings.instrument];
    $$('.mu-inst', instGrid).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === it.id)));
    $('#inst-chip-name').textContent = it.name;
    $('#inst-chip-en').textContent = Audio.ready(it.id) ? (it.game || '').toUpperCase() : instFailed.has(it.id) ? '合成鋼琴' : '載入中…';
    // drums have 8 (or 4) pads in the game: the keys past them repeat the pads, so they are dimmed
    const pads = it.kind === 'pads' ? it.pads.length : 0;
    keysEl.dataset.pads = pads || '';
    keyEls.forEach((b, i) => b.classList.toggle('is-extra', !!pads && i >= pads));
    $('#inst-range').textContent = pads ? `${pads} PADS` : (it.range || 'C4–C6').replace('–', ' — ');
    keysEl.setAttribute('aria-label', pads ? `${pads} 個鼓面（${it.name}）` : `十五個琴鍵（${it.range || 'C4–C6'}，${it.name}）`);
    refreshLabels();
  }
  // fetch the chosen instrument's recordings; `preview` plays a few notes once they are in
  function useInstrument(id, preview) {
    instLoading = id; instFailed.delete(id);
    const done = ok => {
      if (instLoading !== id) return;
      instLoading = '';
      if (!ok) instFailed.add(id);
      applyInstrument();
      if (!ok) toast('這個樂器的聲音載入失敗，先用合成的鋼琴聲代替', 3600);
      else if (preview && Audio.ctx && Audio.ctx.state === 'running') {
        const it = INST_BY_ID[id], ks = it.kind === 'pads' ? [0, 2, 4, 6].map(k => k % it.pads.length) : [7, 9, 11, 14];
        ks.forEach((k, n) => { Audio.note(k, n * 0.14); setTimeout(() => flash(k, 200), n * 140); });
      }
    };
    applyInstrument();
    Audio.load(id).then(() => done(true), () => done(false));
  }
  instGrid.addEventListener('click', e => {
    const b = e.target.closest('.mu-inst');
    if (!b) return;
    releaseAll();
    settings.instrument = b.dataset.id;
    saveSettings();
    Audio.ensure();
    useInstrument(b.dataset.id, true);
  });

  // ── 樂譜 library ────────────────────────────────────────────────────────
  const songList = $('#song-list');
  function renderLibrary() {
    const songs = allSongs();
    $('#lib-count').textContent = songs.length;
    songList.innerHTML = songs.map((s, i) => {
      const tag = s.source === 'demo' ? '<span class="chip is-demo">DEMO</span>' : `<span class="chip">${SOURCE_LABEL[s.source]}</span>`;
      const name = esc(s.name);
      return `<li class="mu-song${P.song && P.song.id === s.id ? ' is-current' : ''}" data-id="${esc(s.id)}">
        <span class="mu-song-no" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
        <span class="mu-song-name"><span>${name}</span>${tag}</span>
        <span class="mu-song-meta">${s.notes.length} 音 · ${fmt(songLength(s))} · ${s.bpm} BPM${s.author ? ' · ' + esc(s.author) : ''}</span>
        <span class="mu-song-acts">
          <button class="mu-act is-main" type="button" data-act="play" aria-label="播放「${name}」">${ICON.play}播放</button>
          <button class="mu-act" type="button" data-act="practice" aria-label="演奏「${name}」">${ICON.practice}演奏</button>
          <button class="mu-act is-icon" type="button" data-act="export" aria-label="匯出「${name}」為 JSON" title="匯出 JSON">${ICON.export}</button>
          ${s.source === 'demo' ? '' : `<button class="mu-act is-icon is-danger" type="button" data-act="delete" aria-label="刪除「${name}」" title="刪除">${ICON.trash}</button>`}
        </span>
      </li>`;
    }).join('');
  }
  function markCurrentSong() {
    $$('.mu-song', songList).forEach(li => li.classList.toggle('is-current', !!P.song && li.dataset.id === P.song.id));
  }
  songList.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('.mu-song').dataset.id, song = songById(id);
    if (!song) return;
    const act = btn.dataset.act;
    if (act === 'play' || act === 'practice') {
      Audio.ensure();
      closeDrawer(false);
      loadSong(song, act === 'practice' ? 'practice' : 'listen', act === 'play');
      tp.play.focus({ preventScroll: true });
      if (act === 'practice') toast('按下發光的鍵開始演奏');
    } else if (act === 'export') {
      download(song);
    } else if (act === 'delete') {
      if (btn.dataset.armed) {
        library = library.filter(s => s.id !== id);
        saveLibrary();
        if (P.song && P.song.id === id) unloadSong();
        renderLibrary();
        toast('已刪除「' + song.name + '」');
        const first = songList.querySelector('.mu-act');
        if (first) first.focus({ preventScroll: true });
      } else {
        btn.dataset.armed = '1';
        btn.classList.add('is-armed');
        btn.innerHTML = ICON.trash + '確定？';
        btn.setAttribute('aria-label', '再按一次以刪除「' + song.name + '」');
        setTimeout(() => {
          if (!btn.isConnected) return;
          delete btn.dataset.armed; btn.classList.remove('is-armed'); btn.innerHTML = ICON.trash;
          btn.setAttribute('aria-label', '刪除「' + song.name + '」');
        }, 3200);
      }
    }
  });

  const importStatus = $('#import-status');
  function setImportStatus(msg, kind) {
    importStatus.textContent = msg;
    importStatus.className = 'status' + (kind ? ' is-' + kind : '');
  }
  function importText(text, label) {
    try {
      const { songs, skipped, encrypted } = parseSheets(text);
      if (!songs.length) throw new Error(encrypted ? '這份樂譜是加密格式，無法讀取' : '找不到可用的 songNotes（key 需為 1Key0–1Key14）');
      library = library.concat(songs);
      saveLibrary(); renderLibrary();
      const extra = (skipped ? `，略過 ${skipped} 首無效樂譜` : '') + (encrypted ? `，${encrypted} 首為加密格式` : '');
      setImportStatus(`已匯入 ${songs.length} 首：${songs.map(s => s.name).join('、')}${extra}`, 'ok');
      toast(`已匯入 ${songs.length} 首樂譜`);
      return true;
    } catch (err) {
      setImportStatus((label ? label + '：' : '') + err.message, 'error');
      return false;
    }
  }
  Site.bindDropzone($('#import-zone'), $('#import-file'), async file => {
    if (file.size > 5 * 1024 * 1024) { setImportStatus(file.name + '：檔案太大（上限 5 MB）', 'error'); return; }
    try { importText(decodeText(await file.arrayBuffer()), file.name); }
    catch (err) { setImportStatus(file.name + '：讀取失敗', 'error'); }
  });
  $('#import-paste').addEventListener('click', () => {
    const ta = $('#import-text');
    if (!ta.value.trim()) { setImportStatus('請先貼上樂譜 JSON', 'error'); ta.focus(); return; }
    if (importText(ta.value)) ta.value = '';
  });

  // ── 編曲 recorder ───────────────────────────────────────────────────────
  const rec = { state: 'idle', start: 0, notes: [], dur: 0, timer: 0, drawn: -1 };
  const recEls = {
    deck: $('#rec-deck'), toggle: $('#rec-toggle'), state: $('#rec-state'), time: $('#rec-time'), count: $('#rec-count'),
    roll: $('#rec-roll'), empty: $('#rec-roll-empty'), form: $('#rec-save'), name: $('#rec-name'), bpm: $('#rec-bpm'),
    chip: $('#rec-chip'), chipTime: $('#rec-chip-time'), help: $('#rec-help')
  };
  function recordNote(k) { if (rec.state === 'rec') rec.notes.push([Math.round(now() - rec.start), k]); }
  function recStart() {
    Audio.ensure();
    rec.state = 'rec'; rec.start = now(); rec.notes = []; rec.dur = 0; rec.drawn = -1;
    clearInterval(rec.timer);
    rec.timer = setInterval(updateRecUI, 100);
    updateRecUI();
  }
  function recStop() {
    clearInterval(rec.timer);
    rec.dur = now() - rec.start;
    if (!rec.notes.length) {
      rec.state = 'idle';
      toast('沒有錄到任何音符');
    } else {
      rec.state = 'done';
      const d = new Date();
      recEls.name.value = `我的旋律 ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    rec.drawn = -1;
    updateRecUI();
    if (rec.state === 'done' && openName === 'compose') recEls.name.focus({ preventScroll: true });
  }
  function recReset() { clearInterval(rec.timer); rec.state = 'idle'; rec.notes = []; rec.dur = 0; rec.drawn = -1; updateRecUI(); }
  function recSong(id) {
    const t0 = rec.notes[0][0];
    return {
      id: id || uid(), name: recEls.name.value.trim().slice(0, 60) || '我的旋律', bpm: clamp(Math.round(Number(recEls.bpm.value)) || 120, 30, 300),
      author: '', source: 'record', created: Date.now(), notes: rec.notes.map(([t, k]) => [t - t0, k])
    };
  }
  function updateRecUI() {
    const recording = rec.state === 'rec', elapsed = recording ? now() - rec.start : rec.dur;
    recEls.deck.dataset.state = rec.state;
    recEls.toggle.setAttribute('aria-label', recording ? '停止錄音' : '開始錄音');
    recEls.state.textContent = recording ? 'RECORDING · 錄音中' : rec.state === 'done' ? 'TAKE READY · 已錄好' : 'STANDBY · 待機';
    const s = elapsed / 1000;
    recEls.time.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
    recEls.count.textContent = `${rec.notes.length} 個音符`;
    recEls.form.hidden = rec.state !== 'done';
    recEls.help.hidden = rec.state === 'done';
    recEls.chip.hidden = !recording;
    recEls.chipTime.textContent = fmt(elapsed);
    stage.classList.toggle('is-recording', recording);
    if (rec.drawn !== rec.notes.length || recording) drawRoll(elapsed);
  }
  function drawRoll(elapsed) {
    rec.drawn = rec.notes.length;
    recEls.empty.hidden = rec.notes.length > 0 || rec.state === 'rec';
    let svg = '';
    for (let k = 0; k < 15; k++) {
      const y = (6 + (14 - k) * 6).toFixed(1);
      svg += `<line class="grid-line${ROOTS.has(k) ? ' is-root' : ''}" x1="0" x2="300" y1="${y}" y2="${y}"/>`;
    }
    const span = Math.max(elapsed || 0, 4000);
    for (const [t, k] of rec.notes) svg += `<rect class="dot" x="${(4 + (t / span) * 288).toFixed(1)}" y="${(4.4 + (14 - k) * 6).toFixed(1)}" width="4" height="3.2" rx="1.4"/>`;
    recEls.roll.innerHTML = svg;
  }
  recEls.toggle.addEventListener('click', () => (rec.state === 'rec' ? recStop() : recStart()));
  recEls.form.addEventListener('submit', e => {
    e.preventDefault();
    if (rec.state !== 'done') return;
    const song = recSong();
    library.push(song); saveLibrary(); renderLibrary();
    toast('已存入樂譜庫：「' + song.name + '」');
    recReset();
  });
  $('#rec-preview').addEventListener('click', () => {
    if (rec.state !== 'done') return;
    const song = recSong('preview');
    song.source = 'preview';
    closeDrawer(false);
    loadSong(song, 'listen', true);
    tp.play.focus({ preventScroll: true });
  });
  $('#rec-export').addEventListener('click', () => { if (rec.state === 'done') download(recSong()); });
  $('#rec-discard').addEventListener('click', () => { recReset(); toast('已捨棄這次錄音'); recEls.toggle.focus({ preventScroll: true }); });

  // ── 設定 ────────────────────────────────────────────────────────────────
  const set = { labels: $('#set-labels'), layout: $('#set-layout'), volume: $('#set-volume'), reverb: $('#set-reverb'), calm: $('#set-calm') };
  set.layout.innerHTML = Object.entries(LAYOUTS).map(([id, L]) => `<button class="mu-layout" type="button" data-value="${id}" aria-pressed="false" aria-label="${esc(L.desc)}">
      <span class="mu-layout-name">${esc(L.name)}</span>
      <span class="mu-caps" aria-hidden="true">${L.keys.map(c => `<span>${esc(c)}</span>`).join('')}</span>
    </button>`).join('');

  function applySettingsUI() {
    $$('button', set.labels).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === settings.labels)));
    $$('button', set.layout).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === settings.layout)));
    set.volume.value = settings.volume; $('#set-volume-out').textContent = settings.volume; fill(set.volume);
    set.reverb.value = settings.reverb; $('#set-reverb-out').textContent = settings.reverb; fill(set.reverb);
    set.calm.setAttribute('aria-checked', String(isCalm()));
    tp.tempo.value = settings.tempo; tp.tempoOut.textContent = settings.tempo + '%'; fill(tp.tempo);
    stage.classList.toggle('is-calm', isCalm());
    rebuildKeymap(); refreshLabels(); applyInstrument(); updateHint();
  }
  set.labels.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    settings.labels = b.dataset.value; saveSettings(); applySettingsUI();
  });
  set.layout.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    releaseAll();
    settings.layout = b.dataset.value; saveSettings(); applySettingsUI();
  });
  [['volume', set.volume], ['reverb', set.reverb]].forEach(([key, input]) => input.addEventListener('input', () => {
    settings[key] = Number(input.value);
    $('#set-' + key + '-out').textContent = input.value;
    fill(input); Audio.applyMix(); saveSettings();
  }));
  set.calm.addEventListener('click', () => {
    settings.calm = !isCalm(); saveSettings(); applySettingsUI();
  });
  reduceMQ.addEventListener && reduceMQ.addEventListener('change', applySettingsUI);
  $('#set-reset').addEventListener('click', () => {
    releaseAll();
    settings = sanitizeSettings(null);
    saveSettings(); applySettingsUI(); Audio.applyMix(); setRate(settings.tempo / 100);
    toast('已恢復預設設定');
  });

  // ── stage decoration: drifting motes ────────────────────────────────────
  const motes = $('#motes');
  for (let i = 0; i < 16; i++) {
    const m = document.createElement('span');
    m.className = 'mu-mote';
    m.style.cssText = `left:${(4 + Math.random() * 92).toFixed(1)}%;--s:${(1.5 + Math.random() * 2.4).toFixed(1)}px;--d:${(11 + Math.random() * 11).toFixed(1)}s;--delay:${(-Math.random() * 22).toFixed(1)}s;--tilt:${(Math.atan2(Math.random() * 70 - 35, 460) * 180 / Math.PI).toFixed(1)}deg;--o:${(0.25 + Math.random() * 0.5).toFixed(2)}`;
    motes.append(m);
  }

  // ── boot ────────────────────────────────────────────────────────────────
  applySettingsUI();
  useInstrument(settings.instrument);
  renderLibrary();
  updateTransport();
  updateRecUI();
  render(LEAD_IN);
  fill(tp.seek);

  // read-only hook for debugging / automated checks
  // 轉譜 (music-transcribe-ui.js): put a sheet into the songbook, or play it on the stage without keeping it
  function addSong(raw) {
    const song = normalizeStored(Object.assign({ id: uid(), source: 'import', created: Date.now() }, raw));
    if (!song) return null;
    library.push(song); saveLibrary(); renderLibrary();
    return song;
  }
  function previewSong(raw) {
    const song = normalizeStored(Object.assign({ id: 'preview', source: 'import', created: Date.now() }, raw));
    if (!song) return;
    closeDrawer(false);
    loadSong(song, 'listen', true);
  }
  // 導出 (music-export-ui.js): what the pictures and the video are made of
  const videoKit = () => (P.song && {
    song: P.song, rate: P.rate, instrument: INST_BY_ID[settings.instrument], cols: score && score.info ? score.info.cols : 4,
    glyphs: NOTE_NAMES.map((n, i) => glyphOf(i)), pause, sound: (notes, from, len) => Audio.offline(settings.instrument, notes, from, len)
  });
  window.CandleMusic = { videoKit, addSong, preview: previewSong, get audio() { return Audio.ctx; }, get notesPlayed() { return Audio.stats.notes; }, get instrument() { return settings.instrument; }, get instrumentReady() { return Audio.ready(settings.instrument); }, get state() { return { mode: P.mode, split, score: score && score.info, pos: pos(), playing: P.playing, step: P.step, song: P.song && P.song.name, hit: P.hit, miss: P.miss }; } };
})();
