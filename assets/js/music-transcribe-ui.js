/* sky-salmon — 樂譜 page, 「轉譜」 drawer: a recording becomes a Sky sheet (assets/js/transcribe.js). Two ways in: 無人聲 (piano,
 * instruments, someone playing in Sky) and 有人聲 (a song: the voice is taken out and becomes the tune).
 * A restricted feature, "transcribe": open to everyone, approved accounts or listed emails as the admins set it in
 * admin.html → 權限 (access.js asks). The recording is read in the browser; nothing is uploaded.
 * The sheet goes into the songbook through window.CandleMusic (music.js). */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, ms) => window.Site && window.Site.toast && window.Site.toast(m, ms);
  const HERE = document.currentScript.src;
  const body = $('#tr-body');
  if (!body) return;
  const FINGERS = [[1, '1 指'], [2, '2 指'], [3, '3 指'], [4, '4 指'], [0, '不限']];
  const SENS = [['low', '低'], ['mid', '中'], ['high', '高']];
  const SIMPLE = [[0, '完整'], [1, '適中'], [2, '精簡']];
  const SOURCE = [['sky', '光遇演奏'], ['piano', '一般錄音']];
  // measured on 84 piano test clips with known notes (computer-rendered pop covers with human timing, clean to a pedalled,
  // roomy, mp3'd home recording; none used to fit the note reading, half of them on pianos it never heard), at 適中,
  // by 靈敏度 and finger count: tune = the share of the tune's notes that are in the sheet (%); noise = the share of the
  // sheet's notes that aren't in the piece (%)
  const ACC = { low: { tune: { 1: 80, 2: 89, 3: 89, 4: 89, 0: 89 }, noise: { 1: 1, 2: 2, 3: 2, 4: 2, 0: 2 } }, mid: { tune: { 1: 81, 2: 89, 3: 89, 4: 89, 0: 89 }, noise: { 1: 2, 2: 4, 3: 4, 4: 4, 0: 4 } },
    high: { tune: { 1: 81, 2: 89, 3: 90, 4: 90, 0: 90 }, noise: { 1: 4, 2: 6, 3: 6, 4: 6, 0: 6 } } };
  const LAYERS = { 1: '只有旋律', 2: '旋律＋低音＋伴奏，同時最多 2 個鍵', 3: '旋律＋低音＋伴奏，同時最多 3 個鍵', 4: '旋律＋低音＋伴奏，同時最多 4 個鍵', 0: '旋律＋低音＋伴奏，不限同時按幾個' };
  let gate = { code: 'loading' }, busy = false, mod = null;
  // job: the file being read and what came out of it; opts: what the visitor picked
  let job = null;
  const HANDS = [['piano', '照原曲'], ['sky', '重編']];
  const opts = { source: 'piano', hand: 'piano', fingers: 2, nudge: 0, quantize: false, sensitivity: 'mid', simplify: 1 };
  // what each way in starts with: a song sounds best with the left hand rearranged and the voice on the band's beat
  const START = { plain: { hand: 'piano', fingers: 2, quantize: false }, song: { hand: 'sky', fingers: 3, quantize: true } }, mine = { plain: null, song: null };
  const STAGES = { model: '下載人聲模型中', split: '分離人聲中', voice: '聽旋律中', band: '辨識伴奏中' };
  let sheet = null;
  // the instrument the sheet is arranged for: the one chosen on the stage (music.js), with how long its notes ring
  // and how low it sits (music-instruments.js), so a violin or a cello gets less accompaniment than a glockenspiel
  function stageInstrument() {
    const id = window.CandleMusic && window.CandleMusic.instrument;
    const it = (window.SKY_INSTRUMENTS || []).find(x => x.id === id);
    return it ? { id: it.id, name: it.name, ring: it.ring, base: it.base } : { id: 'piano', name: '鋼琴' };
  }
  function instNote(it) {
    const why = [];
    if (it.ring >= 1.5) why.push(`音很長（約 ${it.ring.toFixed(1)} 秒才淡掉）`);
    else if (it.ring && it.ring <= 0.45) why.push('音很短');
    if (it.base && it.base <= 36) why.push('音域很低');
    const more = it.ring && it.ring <= 0.45 && !why.includes('音域很低');
    return `依目前的樂器<b>「${esc(it.name)}」</b>編排${why.length ? `：${why.join('、')}，伴奏會留得${more ? '多一點' : '少一點'}` : ''}。換了樂器再回到這裡，會重新編排。`;
  }

  async function checkGate() {
    if (!window.Access || !window.Access.enabled) { gate = { code: 'offline' }; render(); return; }
    gate = { code: 'loading' }; render();
    gate = await window.Access.check('transcribe');
    render();
  }
  async function gateAct(kind) {
    busy = true; render();
    try {
      if (kind === 'signin') await window.Access.signIn();
      if (kind === 'apply') await window.Access.request();
    } catch (e) { console.warn('transcribe access', e); }
    busy = false;
    await checkGate();
  }

  function lockHTML() {
    const who = gate.email ? `<b>${esc(gate.email)}</b>` : '';
    const btn = (act, label, primary) => `<button type="button" class="btn${primary ? ' btn-primary' : ''}" data-tr-g="${act}"${busy ? ' disabled' : ''}>${label}</button>`;
    const html = {
      loading: '<p class="hint">確認權限中…</p>',
      signin: `<p>音檔轉樂譜目前只開放給站長開通的人。用 Google 登入並送出申請；或請站長把你的 Email 加進名單。</p>${btn('signin', '用 Google 登入', true)}`,
      apply: `<p>這個帳號（${who}）還沒申請音檔轉樂譜。</p>${btn('apply', '送出申請', true)}`,
      pending: `<p>已送出申請（${who}），站長核准後按「重新檢查」就能用。</p>${btn('retry', '重新檢查')}`,
      denied: `<p>這個帳號（${who}）的申請沒有通過。</p>`,
      noperm: `<p>這個帳號（${who}）已核准，但還沒開通音檔轉樂譜。</p>${btn('retry', '重新檢查')}`,
      offline: `<p>連不到 Google 服務，暫時無法確認權限。</p>${btn('retry', '再試一次')}`
    }[gate.code] || '';
    return `<div class="tr-lock">${html}</div>`;
  }
  const entry = (kind, title, note, icon) => `<div class="dropzone mu-drop tr-entry" id="tr-zone-${kind}" role="button" tabindex="0">
        <svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span><b>${title}</b><small>${note}</small></span></div>
      <input type="file" id="tr-file-${kind}" accept="audio/*,video/*,.mp3,.m4a,.wav,.ogg,.flac,.mp4,.mov" hidden>`;
  function pickHTML() {
    return `<div class="tr-entries">${entry('plain', '無人聲', '鋼琴、純音樂、光遇演奏', '<path d="M9 18V6.2l10-2.2v11.4"/><circle cx="6.6" cy="18" r="2.4"/><circle cx="16.6" cy="15.4" r="2.4"/>')}
      ${entry('song', '有人聲', '有人唱的歌，歌聲變成旋律', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>')}</div>
      <p class="hint">mp3 / m4a / wav / mp4，8 分鐘以內。檔案只在你的瀏覽器裡處理，不會上傳。</p>
      <p class="hint">「有人聲」第一次要下載約 35 MB，處理也比較久，建議用電腦。</p>`;
  }
  function workHTML() {
    const pct = Math.round((job.progress || 0) * 100);
    return `<p class="tr-file mono">${esc(job.name)}</p>
      <div class="tr-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
      <p class="hint">${esc(job.stage)}${job.stage.endsWith('中') && pct ? ` ${pct}%` : ''}</p>`;
  }
  function seg(name, items, current) {
    return `<div class="mu-seg tr-seg" role="group">${items.map(([v, label]) => `<button type="button" data-tr-${name}="${v}" aria-pressed="${String(v) === String(current)}">${label}</button>`).join('')}</div>`;
  }
  function rollSVG(notes) {
    if (!notes.length) return '';
    const span = Math.max(4000, notes[notes.length - 1][0] + 500), W = 300, H = 92;
    const dots = notes.map(([t, k]) => `<rect class="dot" x="${(4 + (t / span) * (W - 8)).toFixed(1)}" y="${(4 + (14 - k) * 5.8).toFixed(1)}" width="2.6" height="3.4" rx="1"/>`).join('');
    return `<svg class="tr-roll" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><rect class="bg" x="0" y="0" width="${W}" height="${H}" rx="8"/>${dots}</svg>`;
  }
  function saveHTML(n) {
    return `<label class="field tr-name"><span>樂譜名稱</span><input class="input" id="tr-name" maxlength="60" value="${esc(job.title)}"></label>
      <div class="tr-actions"><button type="button" class="btn btn-primary" data-tr-act="preview"${n ? '' : ' disabled'}>試聽</button>
        <button type="button" class="btn" data-tr-act="save"${n ? '' : ' disabled'}>存進樂譜庫</button>
        <button type="button" class="text-link" data-tr-act="again">換一個檔案</button></div>`;
  }
  function songHTML() {
    const i = sheet.info, n = sheet.notes.length;
    return `<p class="tr-file mono">${esc(job.name)}</p>
      <p class="tr-sum">歌聲當旋律，共 <b>${i.sung}</b> 個音。原曲約為 <b>${esc(i.keyName)}</b>，${moved(i.shift)}後放進光遇的 15 個鍵。</p>
      <h3 class="mu-d-label">伴奏</h3>${seg('hand', HANDS, opts.hand)}
      <h3 class="mu-d-label">手指數 <small>同一時間最多按幾個鍵</small></h3>${seg('fingers', FINGERS, opts.fingers)}
      <h3 class="mu-d-label">精簡度 <small>伴奏留多少</small></h3>${seg('simple', SIMPLE, opts.simplify)}
      <h3 class="mu-d-label">移調</h3>${nudgeHTML()}
      ${job.raw.beat.ok ? `<h3 class="mu-d-label">節奏</h3>${seg('quantize', [[1, `對齊拍子<small>約 ${sheet.bpm} BPM</small>`], [0, '照唱的時間']], opts.quantize ? 1 : 0)}` : '<p class="hint">這首的速度忽快忽慢，照唱的時間轉。</p>'}
      ${rollSVG(sheet.notes)}
      <p class="hint">${n} 個音、${i.steps} 個時間點。</p>
      ${saveHTML(n)}`;
  }
  const moved = n => (n === 0 ? '不用移調' : `移調 ${n > 0 ? '+' : ''}${n} 半音`);
  const nudgeHTML = () => `<div class="tr-row"><button type="button" class="btn" data-tr-nudge="-1" aria-label="降半音">−</button>
        <span class="tr-shift">${opts.nudge ? `自動 ${opts.nudge > 0 ? '+' : ''}${opts.nudge}` : '自動（升降音最少）'}</span>
        <button type="button" class="btn" data-tr-nudge="1" aria-label="升半音">＋</button></div>`;
  const sourceHTML = () => `<h3 class="mu-d-label">來源</h3>${seg('source', SOURCE, opts.source)}`;
  // someone playing in Sky: the keys as they were pressed, so there is nothing to choose
  function skyHTML() {
    return `<p class="tr-file mono">${esc(job.name)}</p>${sourceHTML()}
      <p class="tr-sum">聽到 <b>${sheet.info.total}</b> 個音，照原本按的鍵和時間，不刪音。</p>
      ${rollSVG(sheet.notes)}${saveHTML(sheet.notes.length)}`;
  }
  function resultHTML() {
    if (job.kind === 'song') return songHTML();
    if (opts.source === 'sky') return skyHTML();
    const i = sheet.info, n = sheet.notes.length;
    return `${job.note ? `<p class="status">${esc(job.note)}</p>` : ''}<p class="tr-file mono">${esc(job.name)}</p>${sourceHTML()}
      <p class="tr-sum">聽到 <b>${i.total}</b> 個音，其中旋律 <b>${i.tune}</b> 個。原曲約為 <b>${esc(i.keyName)}</b>，${moved(i.shift)}後放進光遇的 15 個鍵。</p>
      <h3 class="mu-d-label">伴奏</h3>${seg('hand', HANDS, opts.hand)}
      ${opts.hand === 'sky' ? '<p class="hint">照原曲的和弦和底音，改成光遇玩家常用的配法：低音兩個鍵一組。旋律不變。</p>' : ''}
      <h3 class="mu-d-label">手指數 <small>同一時間最多按幾個鍵</small></h3>${seg('fingers', FINGERS, opts.fingers)}
      <p class="hint tr-acc"><b>${LAYERS[opts.fingers]}</b>。測試錄音上約有 ${ACC[opts.sensitivity].tune[opts.fingers]}% 的旋律音${opts.hand === 'sky' ? '' : `、雜音約 ${ACC[opts.sensitivity].noise[opts.fingers]}%`}${opts.sensitivity === 'high' ? '（「高」會多聽出雜音，漏了很多音時再用）' : ''}。</p>
      <h3 class="mu-d-label">精簡度 <small>光遇的鍵一樣大聲又會一直響，伴奏容易變吵</small></h3>${seg('simple', SIMPLE, opts.simplify)}
      <p class="hint">${(opts.hand === 'sky' ? ['兩組之間，原曲的伴奏音放得下就留。', '旋律休息時，補一點原曲的伴奏音。', '低音按得更少，中間不補音。'] : ['伴奏全部保留。', '旋律全部保留（包括旋律裡往下跑的音）；伴奏本來就不快的（八分音符的分解和弦、反覆的伴奏句）完整保留，伴奏太快（每秒超過 4 個音）的段落每拍只留一組；同一個鍵不連續重按，前面的音還在響時不再加伴奏。', '旋律全部保留；伴奏每拍最多留一組，挑落在拍點上的，低音優先，更清爽。'])[opts.simplify]}</p>
      ${opts.simplify && opts.hand !== 'sky' ? `<p class="hint tr-inst">${instNote(job.inst)}</p>` : ''}
      <h3 class="mu-d-label">移調</h3>${nudgeHTML()}
      <h3 class="mu-d-label">節奏</h3>${seg('quantize', [[0, '照原本的時間'], [1, `對齊拍子<small>約 ${sheet.bpm} BPM</small>`]], opts.quantize ? 1 : 0)}
      <h3 class="mu-d-label">靈敏度 <small>越高聽到越多音，也越容易多出雜音</small></h3>${seg('sens', SENS, opts.sensitivity)}
      ${rollSVG(sheet.notes)}
      <p class="hint">${n} 個音、${i.steps} 個時間點${i.snapped ? `；旋律有 ${i.snapped} 個升降音吸附到旁邊的鍵` : ''}${i.folded ? `；${i.folded} 個旋律音超出兩個八度，移了八度` : ''}${i.dropped ? `；${i.dropped} 個伴奏音在黑鍵上或旋律下方放不下，略過` : ''}${i.thinned ? `；精簡掉 ${i.thinned} 個伴奏音` : ''}${i.doubled ? `；${i.doubled} 個高八度的疊音併進旋律` : ''}。</p>
      ${saveHTML(n)}`;
  }
  function render() {
    if (!gate.ok) { body.innerHTML = lockHTML(); return; }
    body.innerHTML = !job ? pickHTML() : job.raw ? resultHTML() : job.error ? `<p class="status is-error">${esc(job.error)}</p>${pickHTML()}` : workHTML();
    ['plain', 'song'].forEach(kind => {
      const zone = $('#tr-zone-' + kind), file = $('#tr-file-' + kind); if (!zone) return;
      if (window.Site && window.Site.bindDropzone) window.Site.bindDropzone(zone, file, f => start(f, kind));
      else { zone.addEventListener('click', () => file.click()); file.addEventListener('change', () => file.files[0] && start(file.files[0], kind)); }
    });
  }
  // the model ran once (job.raw.out); 靈敏度 re-reads its notes, everything else only re-arranges them
  async function reread() { job.raw.notes = await mod.notesFrom(job.raw.out, opts.sensitivity); }
  function rebuild() {
    if (opts.source === 'sky') { sheet = job.sky; return; }
    job.inst = stageInstrument();
    if (job.kind === 'song') { sheet = mod.songSheet(job.raw, { fingers: opts.fingers, quantize: opts.quantize, nudge: opts.nudge, simplify: opts.simplify, hand: opts.hand, instrument: job.inst }); return; }
    const auto = mod.toSky(job.raw.notes, { fingers: opts.fingers }).info.autoShift;
    sheet = mod.toSky(job.raw.notes, { fingers: opts.fingers, quantize: opts.quantize, transpose: auto + opts.nudge, simplify: opts.simplify, hand: opts.hand, instrument: job.inst });
  }
  // read as someone playing in Sky; sure: the visitor says so, whatever it sounds like
  async function readSky(sure) {
    let last = 0;
    job.stage = '比對光遇的 15 個鍵中'; job.progress = 0; render();
    job.sky = await mod.sheetFromSky(job.pcm, job.heard, { sure, onProgress: p => { job.progress = p; const now = performance.now(); if (now - last > 200) { last = now; render(); } } });
  }
  async function pickSource(to) {
    if (to === opts.source) return;
    if (to === 'sky' && !job.sky) {
      job.raw = null;
      try { await readSky(true); } catch (e) { console.warn('transcribe sky', e); }
      job.raw = job.heard;
      if (!job.sky) { toast('這段錄音對不上光遇的 15 個鍵'); render(); return; }
    }
    opts.source = to; rebuild(); render();
  }
  // each way in keeps its own choices
  function enter(kind) {
    if (job && job.kind) mine[job.kind] = keep();
    job.kind = kind; Object.assign(opts, START[kind], mine[kind] || {}, { nudge: 0, before: undefined });
  }
  const keep = () => ({ hand: opts.hand, fingers: opts.fingers, quantize: opts.quantize });
  async function start(file, kind = 'plain') {
    if (!file) return;
    job = { name: file.name, title: file.name.replace(/\.[^.]+$/, '').slice(0, 60), stage: '讀取音檔中', progress: 0 };
    enter(kind); render();
    try {
      if (!mod) mod = await import(new URL('transcribe.js', HERE).href);
      if (kind === 'song') {
        let last = 0, was = '';
        const song = await mod.transcribeSong(file, (stage, p) => {
          job.stage = STAGES[stage]; job.progress = p;
          const now = performance.now(); if (stage !== was || now - last > 200) { last = now; was = stage; render(); }
        });
        if (song.sung.length) { opts.source = 'piano'; job.raw = song; rebuild(); render(); return; }
        // nobody sings in it: read it the other way
        enter('plain'); job.note = '這段沒聽到人聲，改用「無人聲」轉。'; job.stage = '讀取音檔中'; job.progress = 0; render();
      }
      const pcm = await mod.decodeToMono(file);
      job.stage = '載入辨識模型中'; render();
      let last = 0;
      job.pcm = pcm;
      job.heard = await mod.transcribeAudio(pcm, p => {
        job.stage = '辨識音符中'; job.progress = p;
        const now = performance.now(); if (now - last > 200) { last = now; render(); }
      });
      if (!job.heard.notes.length) throw Object.assign(new Error('empty'), { code: 'empty' });
      await readSky(false).catch(e => console.warn('transcribe sky', e));
      opts.source = job.sky ? 'sky' : 'piano'; job.raw = job.heard;
      if (opts.sensitivity !== 'mid') await reread();
      rebuild(); render();
    } catch (e) {
      console.warn('transcribe', e);
      job = { name: file.name, error: e.code === 'too-long' ? '這個檔案超過 8 分鐘，請先剪短再試。'
        : e.code === 'empty' ? '這段錄音裡沒有聽到音符。' : e.name === 'EncodingError' || /decode/i.test(e.message || '') ? '讀不了這個檔案的聲音，換成 mp3、m4a 或 wav 再試。'
          : '辨識失敗了，請再試一次（或換一個瀏覽器）。' };
      render();
    }
  }
  function song() {
    return { name: ($('#tr-name') || {}).value || job.title, bpm: sheet.bpm, author: '音檔轉譜', notes: sheet.notes };
  }

  body.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.trG) { if (!busy) gateAct(d.trG); return; }
    if (!job || !job.raw) return;
    if (d.trSource) { const name = ($('#tr-name') || {}).value; if (name != null) job.title = name; pickSource(d.trSource); return; }
    // (two keys under the tune take three fingers)
    if (d.trHand) { if (d.trHand !== opts.hand) { opts.hand = d.trHand; if (opts.hand === 'sky') { opts.before = opts.fingers; opts.fingers = opts.fingers === 1 || opts.fingers === 2 ? 3 : opts.fingers; } else opts.fingers = opts.before ?? opts.fingers; } }
    else if (d.trFingers !== undefined) opts.fingers = +d.trFingers;
    else if (d.trNudge) opts.nudge = Math.max(-11, Math.min(11, opts.nudge + +d.trNudge));
    else if (d.trQuantize !== undefined) opts.quantize = d.trQuantize === '1';
    else if (d.trSimple !== undefined) opts.simplify = +d.trSimple;
    else if (d.trSens) { opts.sensitivity = d.trSens; reread().then(() => { rebuild(); render(); }); return; }
    else if (d.trAct === 'again') { mine[job.kind] = keep(); job = null; sheet = null; render(); return; }
    else if (d.trAct === 'preview') { window.CandleMusic.preview(song()); return; }
    else if (d.trAct === 'save') { const s = window.CandleMusic.addSong(song()); toast(s ? `已存入樂譜庫：「${s.name}」` : '存不進樂譜庫'); return; }
    else return;
    const name = ($('#tr-name') || {}).value; if (name != null) job.title = name;
    rebuild(); render();
  });

  window.TranscribeUI = { open() {
    if (!gate.ok) { checkGate(); return; }
    // back from the instrument drawer with another instrument: arrange the sheet again for it
    if (job && job.raw && sheet && job.inst && job.inst.id !== stageInstrument().id) {
      const name = ($('#tr-name') || {}).value; if (name != null) job.title = name;
      rebuild(); render();
    }
  } };
  if (window.FIREBASE_EMULATOR) window.__transcribeTest = { start, state: () => ({ gate, job: job && { stage: job.stage, error: job.error, raw: !!job.raw, kind: job.kind, note: job.note, level: job.raw && job.raw.level, beat: job.raw && job.raw.beat }, sheet, opts }) };
})();
