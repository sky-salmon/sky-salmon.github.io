/* sky-salmon — 樂譜 page, 「導出」 drawer: the song on the stage as pictures (圖片譜, music-picture.js) or as a video
 * (music-video.js). Everything is made in the browser; nothing is uploaded. */
(function () {
  'use strict';
  const body = document.querySelector('#export-body'); if (!body) return;
  const $ = s => body.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const HERE = document.currentScript.src, PHONE = window.matchMedia('(pointer: coarse)').matches;
  const store = window.Site && window.Site.store, KEY = 'candle.music.export', toast = m => window.Site && window.Site.toast && window.Site.toast(m);
  const was = (store && store.get(KEY, null)) || {}, bool = (v, d) => (typeof v === 'boolean' ? v : d);
  // the choices: `tab` picture / video; pictures: `cut` one / each / div with `each` pages to a long picture or `div` long pictures; video: `wide`, `big` (1080p)
  const opts = { tab: was.tab === 'video' ? 'video' : 'picture', sign: typeof was.sign === 'string' ? was.sign : 'sky-salmon', cut: ['one', 'each', 'div'].includes(was.cut) ? was.cut : was.long === false ? 'one' : 'each', each: was.each > 0 ? was.each : 7, div: was.div > 0 ? was.div : 2, wide: bool(was.wide, true), big: bool(was.big, !PHONE) };
  const keep = () => store && store.set(KEY, { tab: opts.tab, sign: opts.sign, cut: opts.cut, each: opts.each, div: opts.div, wide: opts.wide, big: opts.big });
  let title = '', cols = {}, kit = null, made = '', total = 0, mods = {}, job = null, done = { picture: null, video: null }, error = '', turn = 0;

  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, mb = n => (n / 1048576).toFixed(1) + ' MB';
  const name = () => title.trim() || kit.song.name, shape = () => (opts.tab === 'picture' ? 'picture' : opts.wide ? 'wide' : 'tall');
  const CHOICES = { picture: [2, 3, 4, 5, 6], wide: [2, 3, 4, 5, 6], tall: [1, 2, 3, 4] };
  const colsNow = () => cols[shape()] || { picture: 4, wide: PHONE ? 4 : Math.max(2, kit.cols), tall: 2 }[shape()];
  const seg = (key, items, cur) => `<div class="mu-seg vd-seg" role="group">${items.map(([v, l]) => `<button type="button" data-${key}="${v}" aria-pressed="${String(v) === String(cur)}">${l}</button>`).join('')}</div>`;
  const viewClass = () => 'vd-view' + (opts.tab === 'picture' ? ' is-page' : opts.wide ? '' : ' is-tall');
  const canShare = files => PHONE && navigator.canShare && navigator.canShare({ files });
  const get = async m => mods[m] || (mods[m] = await import(new URL(m, HERE).href));

  function render() {
    if (!kit) { body.innerHTML = '<p class="hint">先從「樂譜」選一首歌，再回來導出。</p>'; return; }
    const tabs = `<div class="mu-seg vd-seg vd-tabs" role="tablist">${[['picture', '圖片譜'], ['video', '影片']].map(([v, l]) => `<button type="button" role="tab" data-tab="${v}" aria-selected="${v === opts.tab}" aria-pressed="${v === opts.tab}"${job ? ' disabled' : ''}>${l}</button>`).join('')}</div>`;
    const d = done[opts.tab]; if (!job && !d) total = 0;        // counted again by preview(): it depends on the song and the columns
    body.innerHTML = tabs + (job ? working() : d ? (opts.tab === 'picture' ? pictures(d) : film(d)) : settings());
    if (job || !d) preview();
  }
  function settings() {
    const pic = opts.tab === 'picture';
    return `<canvas class="${viewClass()}" data-view></canvas>
      <label class="field tr-name"><span>曲名</span><input class="input" data-title maxlength="60" value="${esc(title)}"></label>
      <label class="field tr-name"><span>署名（可以留空）</span><input class="input" data-sign maxlength="30" value="${esc(opts.sign)}"></label>
      ${pic ? '' : `<h3 class="mu-d-label">版面</h3>${seg('wide', [[1, '橫式 16:9'], [0, '直式 9:16']], opts.wide ? 1 : 0)}`}
      <h3 class="mu-d-label">一行幾小節</h3>${seg('cols', CHOICES[shape()].map(v => [v, v]), colsNow())}
      ${pic ? `<h3 class="mu-d-label">怎麼切</h3>${seg('cut', [['one', '一張一張'], ['each', '固定張數'], ['div', '平均切 ÷']], opts.cut)}<div class="vd-cut" data-plan></div>` : ''}
      ${pic ? '' : `<h3 class="mu-d-label">畫質</h3>${seg('big', [[1, '1080p'], [0, '720p（比較快）']], opts.big ? 1 : 0)}`}
      ${pic ? '' : `<p class="hint">長度 ${fmt(kit.song.notes[kit.song.notes.length - 1][0] / 1000 / kit.rate + 3.8)}，用現在選的樂器「${esc(kit.instrument.name)}」和速度 ${Math.round(kit.rate * 100)}%。</p>`}
      <p class="hint">在你的瀏覽器裡產生，不會上傳。</p>
      ${error ? `<p class="status is-error">${esc(error)}</p>` : ''}
      <div class="tr-actions"><button type="button" class="btn btn-primary" data-act="start">${pic ? '做成圖片' : '開始導出'}</button></div>`;
  }
  const working = () => `<canvas class="${viewClass()}" data-view></canvas>
      <div class="tr-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i data-bar style="width:0"></i></div>
      <p class="hint" data-say>${opts.tab === 'picture' ? '畫圖中…' : '準備樂器的聲音…'}</p>
      ${opts.tab === 'picture' ? '' : `<p class="hint">做好之前，請讓這個頁面留在最前面${PHONE ? '、螢幕不要關' : ''}。</p><div class="tr-actions"><button type="button" class="btn" data-act="cancel">取消</button></div>`}`;
  function film(d) {
    const share = canShare([d.file]);
    return `<video class="${viewClass()}" src="${d.url}" controls playsinline></video>
      <p class="tr-sum">影片做好了：<b>${fmt(d.seconds)}</b>，${mb(d.file.size)}，${d.w}×${d.h}。</p>
      ${d.codec === 'avc' ? '' : '<p class="hint">這個瀏覽器做不出最通用的 H.264 格式，有些 App 可能不能播。用 Chrome 或 Safari 再導出一次會比較保險。</p>'}
      <div class="tr-actions">${share ? '<button type="button" class="btn btn-primary" data-act="share">分享／存到相簿</button>' : ''}<a class="btn${share ? '' : ' btn-primary'}" href="${d.url}" download="${esc(d.file.name)}">下載影片</a>
      <button type="button" class="text-link" data-act="again">改設定再導出</button></div>`;
  }
  function pictures(d) {
    const share = canShare(d.files), many = d.files.length > 1;
    const long = d.sizes[0] > 1; let at = 0; const span = i => { const from = at + 1; at += d.sizes[i]; return long ? `第 ${from}${at > from ? `–${at}` : ''} 張` : `${i + 1} / ${d.files.length}`; };
    return `<p class="tr-sum">做好了：<b>${d.files.length}</b> 張${long ? `長圖（總共 ${d.total} 張圖）` : ''}，${d.sizes[0] > d.sizes[d.sizes.length - 1] ? '最長的 ' : ''}${d.w}×${d.h}，共 ${mb(d.files.reduce((s, f) => s + f.size, 0))}。${PHONE ? '也可以長按圖片存起來。' : ''}</p>
      <div class="tr-actions">${share ? '<button type="button" class="btn btn-primary" data-act="share">分享／存到相簿</button>' : ''}${many ? `<button type="button" class="btn${share ? '' : ' btn-primary'}" data-act="zip">全部下載（.zip）</button>` : `<a class="btn${share ? '' : ' btn-primary'}" href="${d.urls[0]}" download="${esc(d.files[0].name)}">下載圖片</a>`}
      <button type="button" class="text-link" data-act="again">改設定再做</button></div>
      <div class="vd-shots${long && many ? ' is-long' : ''}">${d.files.map((f, i) => `<figure><img src="${d.urls[i]}" alt="${esc(name())} 圖片譜 ${i + 1}" loading="lazy"><figcaption><span class="mono">${span(i)}</span><a href="${d.urls[i]}" download="${esc(f.name)}">下載這張</a></figcaption></figure>`).join('')}</div>`;
  }

  // 怎麼切: how many pictures there are, the number to cut by, and what each long picture will hold
  const sizes = () => mods['music-picture.js'].cut(opts.cut, opts[opts.cut], total);
  function plan(keepInput) {
    const box = $('[data-plan]'); if (!box || !total) return;
    const s = sizes(), n = s.length, even = s.every(x => x === s[0]), many = s[0] > 1, w = mods['music-picture.js'].widthFor(s[0], PHONE), size = h => `${w}×${w / 2 * h}`;
    if (!keepInput) {
      const step = `<span class="vd-step"><button type="button" data-by="-1" aria-label="少一">−</button><input data-num inputmode="numeric" maxlength="3" value="${Math.min(total, opts[opts.cut])}" aria-label="${opts.cut === 'div' ? '切成幾張長圖' : '一張長圖接幾張'}"><button type="button" data-by="1" aria-label="多一">＋</button></span>`;
      box.innerHTML = `<p class="vd-total">總共 <b>${total}</b> 張圖</p>${opts.cut === 'one' ? '' : `<p class="vd-eq">${opts.cut === 'div' ? `<span class="mono">${total} ÷</span>${step}<span data-eq></span>` : `<span>每</span>${step}<span>張接成一張長圖</span>`}</p>`}<div class="vd-plan" aria-hidden="true"></div><p class="hint" data-out aria-live="polite"></p>`;
    }
    const eq = $('[data-eq]'); if (eq) eq.textContent = even ? `＝ ${s[0]} 張接一張` : n <= 5 ? `＝ ${s.join('、')} 張` : `＝ ${s[n - 1]}～${s[0]} 張接一張`;
    let at = 0; $('.vd-plan').innerHTML = s.map(k => { const from = at + 1; at += k; return `<figure><div>${'<i></i>'.repeat(k)}</div>${n <= 10 ? `<figcaption>${k > 1 ? `${from}–${at}` : from}</figcaption>` : ''}</figure>`; }).join('');
    $('[data-out]').textContent = many ? `會做出 ${n} 張長圖，${n === 1 ? '' : even ? '每張 ' : '最長的 '}${size(s[0])}${w < (PHONE ? 1920 : 2560) ? '（太長，已自動縮小）' : ''}。` : `會做出 ${n} 張圖，${n === 1 ? '' : '每張 '}${size(1)}。`;
    body.querySelectorAll('[data-by]').forEach(b => { const v = Math.min(total, opts[opts.cut]) + +b.dataset.by; b.disabled = v < 1 || v > total; });
  }
  function count(v, keepInput) { if (!(v >= 1)) return; opts[opts.cut] = Math.min(total, Math.round(v)); keep(); if (!keepInput) $('[data-num]').value = opts[opts.cut]; plan(true); }

  // what comes out, before it is made: the first picture, or a frame from the song
  const book = w => get('music-picture.js').then(m => m.makePictures({ kit, title: name(), sign: opts.sign.trim(), cols: colsNow(), width: w }));
  const movie = small => get('music-video.js').then(m => m.makeFilm({ kit, title: name(), sign: opts.sign.trim(), wide: opts.wide, cols: colsNow(), height: small ? (opts.wide ? 540 : 960) : opts.wide ? (opts.big ? 1080 : 720) : (opts.big ? 1920 : 1280) }));
  async function preview() {
    const c = $('[data-view]'), now = ++turn; if (!c) return;
    try {
      const pic = opts.tab === 'picture', f = await (pic ? book(960) : movie(true)); if (now !== turn || !c.isConnected) return;
      c.width = f.width; c.height = f.height; const g = c.getContext('2d', { alpha: false }); if (pic) f.draw(g, 0); else f.draw(g, f.middle);
      if (pic) { total = f.pages; plan(document.activeElement === $('[data-num]') && !!$('[data-num]')); }
    } catch (e) { console.warn('export preview', e); }
  }
  function progress(p, t0) {
    const bar = $('[data-bar]'), say = $('[data-say]'); if (!bar || !say) return;
    const left = p > 0.02 ? (performance.now() - t0) / 1000 * (1 - p) / p : null, pct = Math.floor(p * 100);
    bar.style.width = (p * 100).toFixed(1) + '%'; bar.parentElement.setAttribute('aria-valuenow', pct);
    say.textContent = opts.tab === 'picture' ? `畫圖中 ${pct}%` : `導出中 ${pct}%${left == null ? '' : `，大約還要 ${left < 60 ? Math.max(1, Math.round(left)) + ' 秒' : fmt(left)}`}`;
  }
  async function start() {
    const pic = opts.tab === 'picture'; error = ''; kit.pause(); job = new AbortController(); render();
    let lock = null; try { lock = !pic && navigator.wakeLock && await navigator.wakeLock.request('screen'); } catch (e) { /* not allowed: fine */ }
    const t0 = performance.now(), signal = job.signal, onProgress = p => progress(p, t0);
    try {
      if (pic) {
        if (!total) total = (await book(960)).pages;
        const s = sizes(), b = await book(mods['music-picture.js'].widthFor(s[0], PHONE)), files = await b.files({ sizes: s, onProgress });
        done.picture = { total, files, urls: files.map(f => URL.createObjectURL(f)), sizes: s, w: b.width, h: b.height * s[0] }; toast('圖片譜做好了');
      } else {
        const m = await get('music-video.js'); if (!m.canMake()) throw Object.assign(new Error('no WebCodecs'), { code: 'unsupported' });
        const f = await movie(false), r = await f.encode({ signal, onProgress });
        const file = new File([r.blob], (name().replace(/[\\/:*?"<>|#]+/g, '_').slice(0, 60).trim() || 'song') + '.mp4', { type: 'video/mp4' });
        done.video = { file, url: URL.createObjectURL(file), seconds: f.duration, w: f.width, h: f.height, codec: r.codec }; toast('影片做好了');
      }
    } catch (e) {
      if (e.code !== 'cancelled') { console.warn('export', e); error = pic ? '圖片沒有做成，請再試一次。' : e.code === 'unsupported' ? '這個瀏覽器不能做影片。請更新瀏覽器，或改用電腦的 Chrome、Edge。' : opts.big ? '導出失敗了。換成 720p 再試一次，或改用電腦。' : '導出失敗了，請再試一次。'; }
    }
    if (lock) lock.release().catch(() => {});
    job = null; render();
  }
  function forget(what) { const d = done[what]; if (d) (d.urls || [d.url]).forEach(u => URL.revokeObjectURL(u)); done[what] = null; }
  function save(blob, file) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); }

  body.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset, now = done[opts.tab];
    if (d.act === 'start') return void start();
    if (d.act === 'cancel') return void (job && job.abort());
    if (d.act === 'again') { forget(opts.tab); render(); return; }
    if (d.act === 'share') { try { await navigator.share({ files: now.files || [now.file] }); } catch (x) { /* closed without sharing */ } return; }
    if (d.act === 'zip') { b.disabled = true; try { save(await (await get('music-picture.js')).zip(now.files), now.files[0].name.replace(/_[^_]*\.jpg$/, '') + '_圖片譜.zip'); } finally { b.disabled = false; } return; }
    if (d.tab) { opts.tab = d.tab; error = ''; body.scrollTop = 0; } 
    else if (d.by) { count(Math.min(total, opts[opts.cut]) + +d.by); return; }
    else if (d.cut) { opts.cut = d.cut; keep(); body.querySelectorAll('[data-cut]').forEach(x => x.setAttribute('aria-pressed', x === b)); plan(); return; }
    else if (d.wide !== undefined) opts.wide = d.wide === '1';
    else if (d.big !== undefined) opts.big = d.big === '1'; else if (d.cols) cols[shape()] = +d.cols; else return;
    keep(); const top = body.scrollTop; render(); body.scrollTop = top;
  });
  body.addEventListener('change', e => { if (e.target.matches('[data-num]')) e.target.value = Math.min(total, opts[opts.cut]); });
  let typing = 0;
  body.addEventListener('input', e => {
    if (e.target.matches('[data-num]')) { count(parseInt(e.target.value.replace(/\D/g, ''), 10), true); return; }
    if (e.target.matches('[data-title]')) title = e.target.value; else if (e.target.matches('[data-sign]')) { opts.sign = e.target.value; keep(); } else return;
    clearTimeout(typing); typing = setTimeout(preview, 250);
  });

  window.ExportUI = { open() {
    if (job) return;                                   // still at work: leave its progress up
    const k = window.CandleMusic.videoKit(), id = k ? [k.song.id, k.instrument.id, k.rate].join() : '';
    if (id !== made) { if (k && (!kit || kit.song.id !== k.song.id)) { title = k.song.name.slice(0, 60); cols = {}; } forget('picture'); forget('video'); error = ''; }
    kit = k || null; made = id; render();
  } };
})();
