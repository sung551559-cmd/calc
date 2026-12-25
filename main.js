'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const h = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'data') Object.assign(e.dataset, v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of kids) if (c != null) e.append(c);
    return e;
  };
  const sizeText = n => n >= 1073741824 ? (n / 1073741824).toFixed(1) + 'GB' : n >= 1048576 ? Math.round(n / 1048576) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB';
  const clock = s => { s = Math.round(s || 0); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const touch = matchMedia('(pointer: coarse)').matches;

  let S = null;            // 열려 있는 보관함 { key, real, items, cfg, cfgId, urls }
  let job = null;          // 오래 걸리는 작업 { stop }
  let hasVault = false;
  let picker = false;      // 사진 고르기·카메라·공유 창이 떠 있는 동안에는 자동 잠금을 미룬다
  let lastTouch = Date.now();
  let unlocking = false;
  let reloadWhenLocked = false;
  const view = { kind: 'all', folder: '', sel: null };

  function show(name) { for (const id of ['calc', 'setup', 'album']) $(id).hidden = id !== name; }

  /* ================= 계산기 ================= */
  const C = { cur: '0', acc: null, op: null, fresh: true, seq: '', ask: null };
  const SEQ = { '÷': '/', '×': '*', '−': '-', '±': 'n' };
  const PRETTY = { '/': '÷', '*': '×', '-': '−', 'n': '±' };
  const ROWS = [['AC', '±', '%', '÷'], ['7', '8', '9', '×'], ['4', '5', '6', '−'], ['1', '2', '3', '+'], ['0', '.', '=']];
  for (const row of ROWS) for (const k of row) {
    const cls = 'AC±%'.includes(k) ? 'fn' : '÷×−+='.includes(k) ? 'op' : k === '0' ? 'wide' : '';
    $('keys').append(h('button', { type: 'button', class: cls, text: k, onclick: () => press(k) }));
  }
  const num = () => parseFloat(C.cur) || 0;
  function fmt(n) {
    if (!isFinite(n)) return '오류';
    const s = String(+n.toPrecision(9));
    return s.includes('e') || s.replace(/\D/g, '').length > 10 ? n.toExponential(4) : s;
  }
  const calcOp = (a, b, op) => op === '+' ? a + b : op === '−' ? a - b : op === '×' ? a * b : b === 0 ? NaN : a / b;
  function resetCalc() { C.cur = '0'; C.acc = null; C.op = null; C.fresh = true; C.seq = ''; draw(); }
  function press(k) {
    if (k === 'AC') return resetCalc();
    if (k === '=') {
      if (C.op !== null) { C.acc = calcOp(C.acc, num(), C.op); C.cur = fmt(C.acc); C.op = null; }
      C.fresh = true;
      const code = C.seq; C.seq = '';
      draw();
      return onCode(code);
    }
    if (C.seq.length < 64) C.seq += SEQ[k] || k;
    if (C.cur === '오류') { C.cur = '0'; C.acc = null; C.op = null; C.fresh = true; }
    if (/^\d$/.test(k)) {
      if (C.fresh) { C.cur = k; C.fresh = false; }
      else if (C.cur.replace(/\D/g, '').length < 9) C.cur = C.cur === '0' ? k : C.cur === '-0' ? '-' + k : C.cur + k;
    } else if (k === '.') {
      if (C.fresh) { C.cur = '0.'; C.fresh = false; }
      else if (!C.cur.includes('.')) C.cur += '.';
    } else if (k === '±') {
      C.cur = C.cur.startsWith('-') ? C.cur.slice(1) : '-' + C.cur;
    } else if (k === '%') {
      C.cur = fmt(num() / 100); C.fresh = true;
    } else {
      if (C.op !== null && !C.fresh) { C.acc = calcOp(C.acc, num(), C.op); C.cur = fmt(C.acc); }
      else C.acc = num();
      C.op = k; C.fresh = true;
    }
    draw();
  }
  function draw() {
    let s;
    if (C.ask) s = [...C.seq].map(c => PRETTY[c] || c).join('') || '\u00a0';
    else {
      const m = /^(-?)(\d+)(\.\d*)?$/.exec(C.cur);
      s = m ? m[1] + m[2].replace(/\B(?=(\d{3})+$)/g, ',') + (m[3] || '') : C.cur;
    }
    const d = $('disp');
    d.textContent = s;
    d.className = s.length > 16 ? 'xs' : s.length > 11 ? 's' : s.length > 7 ? 'm' : '';
  }
  function onCode(code) {
    if (C.ask) {
      if (code.length < Store.MIN_PASS) {
        $('bannerHint').textContent = `단추를 ${Store.MIN_PASS}개 이상 눌러야 합니다. 다시 눌러 주세요.`;
        return resetCalc();
      }
      return endAsk(code);
    }
    if (!S && hasVault && code.length >= Store.MIN_PASS) tryUnlock(code);
  }
  /* 계산기 단추로 암호를 받는다. 취소하거나 잠기면 null. */
  function askCode(title) {
    return new Promise(res => {
      const back = ['setup', 'album'].find(id => !$(id).hidden) || 'calc';
      C.ask = { res, back };
      $('bannerText').textContent = title;
      $('bannerHint').textContent = '단추로 누른 다음 = 를 누르세요';
      $('banner').hidden = false;
      resetCalc(); show('calc');
    });
  }
  function endAsk(v) {
    const a = C.ask; if (!a) return;
    C.ask = null; $('banner').hidden = true;
    resetCalc(); show(a.back); a.res(v);
  }
  $('bannerCancel').onclick = () => endAsk(null);
  async function askTwice(title) {
    const a = await askCode(title);
    if (!a) return null;
    const b = await askCode('확인을 위해 한 번 더');
    if (!b) return null;
    if (a !== b) { await dlg({ title: '두 번 누른 것이 서로 다릅니다', text: '처음부터 다시 해 주세요.', cancel: null }); return null; }
    return a;
  }

  /* ================= 열기 · 잠그기 ================= */
  async function tryUnlock(code) {
    if (unlocking) return;
    unlocking = true;
    try { const s = await Store.unlock(code); if (s && !S) await enter(s); }
    catch { /* 틀리면 그냥 계산기로 남는다 */ }
    finally { unlocking = false; }
  }
  async function enter(s) {
    const me = S = { key: s.key, real: s.real, items: [], cfg: { kind: 'cfg' }, cfgId: null, urls: new Map() };
    lastTouch = Date.now();
    await Store.sweep().catch(() => {});
    await reload(me);
    if (S !== me) return;
    view.kind = 'all'; view.folder = ''; view.sel = null;
    resetCalc(); show('album'); render();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }
  async function reload(me) {
    const all = await Store.list(me.key);
    me.items = [];
    for (const it of all) {
      if (it.kind === 'cfg') { me.cfg = it; me.cfgId = it.id; } else me.items.push(it);
    }
    me.items.sort((a, b) => b.added - a.added);
  }
  function lock() {
    if (job) job.stop = true;
    if (S) for (const u of S.urls.values()) URL.revokeObjectURL(u);
    S = null; view.sel = null;
    closeViewer(); closeSheet(); closeDlg(null); closeCam();
    $('prog').hidden = true;
    $('grid').replaceChildren();
    if (C.ask) { C.ask.back = hasVault ? 'calc' : 'setup'; endAsk(null); }
    resetCalc();
    if (hasVault) show('calc');
    if (reloadWhenLocked) { reloadWhenLocked = false; location.reload(); }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (!picker) lock(); }
    else if (S && Date.now() - lastTouch > idleMs()) lock();
  });
  addEventListener('pagehide', lock);
  const idleMs = () => ((S && S.cfg.idle) || 3) * 60000;
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove']) {
    addEventListener(ev, () => { lastTouch = Date.now(); if (ev === 'pointerdown') picker = false; }, { passive: true, capture: true });
  }
  setInterval(() => {
    if (!S) return;
    const v = $('stage').querySelector('video');
    if (job || cam.rec || (v && !v.paused && !v.ended)) { lastTouch = Date.now(); return; }
    if (Date.now() - lastTouch > idleMs()) lock();
  }, 3000);

  /* 서비스워커가 영상 조각을 풀 때 열쇠를 물어본다. 잠겨 있으면 주지 않는다. */
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('message', ev => {
      const id = ev.data && ev.data.need;
      if (!id || !ev.ports[0]) return;
      const it = S && S.items.find(x => x.id === id);
      ev.ports[0].postMessage(it ? { key: S.key, type: it.type, size: it.size } : null);
    });
  }

  /* ================= 목록 ================= */
  const filtered = () => S.items.filter(it =>
    (view.kind === 'all' || it.kind === view.kind) && (!view.folder || (it.folder || '') === view.folder));
  const folders = () => [...new Set(S.items.map(i => i.folder).filter(Boolean))].sort();
  const io = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); loadThumb(e.target); }
  }, { root: $('grid'), rootMargin: '300px' });
  async function loadThumb(t) {
    const me = S, id = t.dataset.id;
    if (!me) return;
    let u = me.urls.get(id);
    if (!u) {
      const b = await Store.getThumb(me.key, id).catch(() => null);
      if (!b || S !== me) return;
      u = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }));
      me.urls.set(id, u);
    }
    const img = t.querySelector('img');
    if (img) img.src = u;
  }
  function tile(it) {
    const t = h('button', { type: 'button', class: 'tile ' + it.kind, data: { id: it.id } });
    if (it.kind === 'note') t.append(h('span', { class: 'nt', text: it.title || '메모' }), h('span', { class: 'nx', text: (it.text || '').slice(0, 120) }));
    else if (it.kind === 'file') t.append(h('span', { class: 'nt', text: it.name || '파일' }), h('span', { class: 'nx', text: sizeText(it.size) }));
    else {
      t.append(h('img', { alt: '' }));
      if (it.kind === 'video') t.append(h('span', { class: 'dur', text: clock(it.dur) }));
      io.observe(t);
    }
    if (view.sel && view.sel.has(it.id)) t.classList.add('on');
    return t;
  }
  function render() {
    if (!S) return;
    const fs = folders();
    if (!fs.includes(view.folder)) view.folder = '';
    $('fFolder').replaceChildren(h('option', { value: '', text: '모든 폴더' }), ...fs.map(f => h('option', { value: f, text: f })));
    $('fFolder').value = view.folder;
    for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.k === view.kind);
    io.disconnect();
    const list = filtered();
    $('grid').replaceChildren(...list.map(tile));
    $('empty').hidden = list.length > 0;
    $('selBar').hidden = !view.sel;
    $('bAdd').hidden = !!view.sel;
    $('bSelect').textContent = view.sel ? '끝' : '선택';
    if (view.sel) $('selCount').textContent = view.sel.size + '개 고름';
  }
  $('tabs').onclick = e => { const k = e.target.dataset.k; if (k) { view.kind = k; render(); } };
  $('fFolder').onchange = e => { view.folder = e.target.value; render(); };
  $('bLock').onclick = lock;
  $('bSelect').onclick = $('selDone').onclick = () => { view.sel = view.sel ? null : new Set(); render(); };
  $('grid').onclick = e => {
    const t = e.target.closest('.tile'); if (!t || !S) return;
    if (!view.sel) return openViewer(t.dataset.id);
    const id = t.dataset.id;
    view.sel.has(id) ? view.sel.delete(id) : view.sel.add(id);
    t.classList.toggle('on');
    $('selCount').textContent = view.sel.size + '개 고름';
  };
  const saveMeta = it => { const { id, ...m } = it; return Store.putMeta(S.key, id, m); };
  async function saveCfg() {
    if (!S.cfgId) S.cfgId = Store.newId();
    const { id, ...m } = S.cfg;
    await Store.putMeta(S.key, S.cfgId, { ...m, kind: 'cfg' });
  }
  async function removeItems(ids) {
    const me = S;
    for (const id of ids) {
      await Store.removeItem(id);
      const u = me.urls.get(id); if (u) { URL.revokeObjectURL(u); me.urls.delete(id); }
      me.items = me.items.filter(x => x.id !== id);
    }
  }
  async function askFolder(now) {
    const r = await dlg({
      title: '어느 폴더에 둘까요?', text: '새 이름을 쓰면 새 폴더가 생깁니다. 비워 두면 폴더에서 뺍니다.',
      fields: [{ key: 'f', label: '폴더 이름', value: now || '' }], pick: folders()
    });
    return r ? r.f.trim().slice(0, 40) : null;
  }
  $('selMove').onclick = async () => {
    if (!view.sel || !view.sel.size) return;
    const me = S, ids = [...view.sel];
    const f = await askFolder('');
    if (f === null || S !== me) return;
    for (const it of me.items) if (ids.includes(it.id)) { it.folder = f; await saveMeta(it); }
    view.sel = null; render();
  };
  $('selDel').onclick = async () => {
    if (!view.sel || !view.sel.size) return;
    const me = S, ids = [...view.sel];
    if (!await dlg({ title: `${ids.length}개를 지울까요?`, text: '지우면 되살릴 수 없습니다.', ok: '지우기' }) || S !== me) return;
    await removeItems(ids);
    view.sel = null; render();
  };

  /* ================= 넣기 ================= */
  $('bAdd').onclick = () => sheet('무엇을 넣을까요?', [
    ['소리 없이 사진 · 영상 찍기', openCam],
    ['사진 찍기 (화질 좋음, 찰칵 소리 남)', () => openPicker('inPhoto')],
    ['영상 찍기 (시작·끝 소리 남)', () => openPicker('inVideo')],
    ['사진첩에서 가져오기', () => openPicker('inPick')],
    ['파일 앱에서 가져오기', () => openPicker('inFile')],
    ['메모 쓰기', () => editNote(null)]
  ]);
  function openPicker(id) { picker = true; $(id).click(); }
  for (const id of ['inPhoto', 'inVideo', 'inPick', 'inFile', 'inRestore']) {
    $(id).addEventListener('cancel', () => { picker = false; });
    $(id).addEventListener('change', e => {
      const files = [...e.target.files];
      e.target.value = ''; picker = false; lastTouch = Date.now();
      if (!files.length) return;
      if (id === 'inRestore') doRestore(files);
      else importFiles(files, id === 'inPick' || id === 'inFile');
    });
  }
  function setProg(text, p) {
    if (text !== null) $('progText').textContent = text;
    $('progBar').value = p;
    $('prog').hidden = false;
  }
  $('progStop').onclick = () => { if (job) job.stop = true; };
  async function withJob(fn) {
    const j = job = { stop: false };
    let wl = null;
    try { if (navigator.wakeLock) wl = await navigator.wakeLock.request('screen'); } catch { /* 없어도 된다 */ }
    try { return await fn(j); }
    finally { job = null; $('prog').hidden = true; if (wl) wl.release().catch(() => {}); }
  }
  async function shrink(src, w, hh) {
    if (!w || !hh) return null;
    const k = Math.min(1, 360 / Math.min(w, hh), 1080 / Math.max(w, hh));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(hh * k));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.72));
    c.width = c.height = 0;
    return b ? new Uint8Array(await b.arrayBuffer()) : null;
  }
  async function thumbImage(f) {
    const u = URL.createObjectURL(f);
    try {
      const img = new Image(); img.src = u; await img.decode();
      return { bytes: await shrink(img, img.naturalWidth, img.naturalHeight), extra: { w: img.naturalWidth, h: img.naturalHeight } };
    } finally { URL.revokeObjectURL(u); }
  }
  function thumbVideo(f) {
    return new Promise(res => {
      const u = URL.createObjectURL(f), v = document.createElement('video');
      let done = false;
      const dur = () => isFinite(v.duration) ? v.duration : 0;
      const end = r => { if (done) return; done = true; clearTimeout(t); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(u); res(r); };
      const t = setTimeout(() => end({ bytes: null, extra: { dur: dur() } }), 7000);
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.onloadeddata = () => { v.currentTime = Math.min(1, dur() / 2); };
      v.onseeked = async () => {
        const extra = { dur: dur(), w: v.videoWidth, h: v.videoHeight };
        try { end({ bytes: await shrink(v, v.videoWidth, v.videoHeight), extra }); } catch { end({ bytes: null, extra }); }
      };
      v.onerror = () => end(null);
      v.src = u; v.load();
    });
  }
  async function importFiles(files, fromLibrary) {
    if (!S || job) return;
    const me = S;
    let ok = 0, fail = 0, full = false;
    await withJob(async j => {
      for (let n = 0; n < files.length && !j.stop && !full; n++) {
        const f = files[n];
        const kind = f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : 'file';
        setProg(`${files.length}개 중 ${n + 1}번째를 암호화해서 넣는 중`, 0);
        let th = null, extra = {};
        try {
          const r = kind === 'image' ? await thumbImage(f) : kind === 'video' ? await thumbVideo(f) : null;
          if (r) { th = r.bytes; extra = r.extra; }
        } catch { /* 작은 그림을 못 만들어도 넣기는 계속한다 */ }
        const meta = { kind, name: f.name || '', type: f.type || 'application/octet-stream', added: Date.now(), folder: view.folder || '', ...extra };
        try {
          const id = await Store.addFile(me.key, f, meta, th, p => setProg(null, p), () => j.stop);
          me.items.unshift({ id, ...meta, size: f.size, chunks: Math.ceil(f.size / Store.CHUNK) });
          ok++;
        } catch (e) {
          if (e.name === 'AbortError') break;
          if (e.name === 'QuotaExceededError') full = true;
          fail++;
        }
      }
    });
    if (S !== me) return;
    render();
    const lines = [`${ok}개를 넣었습니다.`];
    if (fail) lines.push(`${fail}개는 넣지 못했습니다.`);
    if (full) lines.push('아이폰 저장 공간이 부족합니다.');
    if (ok && fromLibrary) lines.push('\n기본 사진첩이나 파일 앱에 남아 있는 원본은 직접 지워야 합니다. 사진첩의 "최근 삭제된 항목"에서도 지워야 완전히 없어집니다.');
    await dlg({ title: '넣기 끝', text: lines.join('\n'), cancel: null });
  }
  /* ================= 무음 카메라 =================
     시스템 카메라를 쓰지 않고 미리보기 영상에서 직접 뜬다. 그래서 찰칵 소리도, 녹화 시작음도 없다. */
  const PHOTO_RES = [[4032, 3024], [3840, 2160], [3264, 2448], [2592, 1944], [1920, 1440]];
  const cam = {
    stream: null, mode: 'photo', deviceId: null, label: '', devices: [], zoom: null, z: 1, q4k: false, mic: true,
    rec: null, grabbing: false, queue: Promise.resolve(), saved: 0, pending: 0, failed: 0
  };
  const area = t => { const s = t && t.getSettings ? t.getSettings() : {}; return (s.width || 0) * (s.height || 0); };
  const maxPending = () => ($('camVideo').videoWidth * $('camVideo').videoHeight > 9e6 ? 2 : 3);
  let shotNo = 0;
  const stampName = (pre, ext, d) => {
    const p = n => String(n).padStart(2, '0');
    return `${pre}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${++shotNo}.${ext}`;
  };
  function camInfo() {
    const v = $('camVideo'), photo = cam.mode === 'photo', busy = !!cam.rec;
    let t;
    if (busy) t = `● ${clock((performance.now() - cam.rec.t0) / 1000)} · ${sizeText(cam.rec.bytes)}`;
    else {
      const parts = [v.videoWidth ? `${v.videoWidth}×${v.videoHeight}` : '준비 중', `${cam.saved}${photo ? '장' : '개'} 저장`];
      if (cam.pending) parts.push(`${cam.pending}장 처리 중`);
      if (cam.failed) parts.push(`${cam.failed}번 실패`);
      t = parts.join(' · ');
    }
    $('camInfo').textContent = t;
    $('camShot').className = photo ? '' : busy ? 'rec on' : 'rec';
    $('camShot').disabled = photo && (cam.grabbing || cam.pending >= maxPending());
    $('camLens').hidden = cam.devices.length < 2;
    $('camLens').disabled = busy;
    $('camLens').textContent = cam.label ? cam.label.slice(0, 16) : '렌즈 바꾸기';
    $('camZoom').hidden = !cam.zoom;
    $('camQ').hidden = $('camMic').hidden = photo;
    $('camQ').disabled = $('camMic').disabled = busy;
    $('camQ').textContent = cam.q4k ? '4K' : '1080p';
    $('camMic').textContent = cam.mic ? '소리 녹음 켬' : '소리 녹음 끔';
    for (const b of $('camMode').children) { b.classList.toggle('on', b.dataset.m === cam.mode); b.disabled = busy; }
  }
  function stopRec() {
    const r = cam.rec;
    if (!r) return;
    if (r.rec.state === 'inactive') cam.rec = null; else r.rec.stop();
  }
  function stopCam() {
    if (cam.stream) { for (const t of cam.stream.getTracks()) t.stop(); cam.stream = null; }
    $('camVideo').srcObject = null;
  }
  function closeCam() {
    const had = cam.saved;
    stopRec(); stopCam();
    $('cam').hidden = true;
    cam.saved = cam.failed = 0;
    if (S && had) render();
  }
  /* 사진 모드: 카메라가 줄 수 있는 가장 큰 화면을 찾는다. */
  async function tune(track) {
    let best = area(track), bestRes = PHOTO_RES[0];
    if (!best || best >= 11e6) return;
    for (const r of PHOTO_RES.slice(1)) {
      if (r[0] * r[1] <= best) break;
      try { await track.applyConstraints({ width: { ideal: r[0] }, height: { ideal: r[1] } }); } catch { continue; }
      const a = area(track);
      if (a > best) { best = a; bestRes = r; }
    }
    if (area(track) !== best) {
      try { await track.applyConstraints({ width: { ideal: bestRes[0] }, height: { ideal: bestRes[1] } }); } catch { /* 그대로 쓴다 */ }
    }
  }
  async function getStream(deviceId) {
    const photo = cam.mode === 'photo';
    const [w, hh] = photo ? PHOTO_RES[0] : cam.q4k ? [3840, 2160] : [1920, 1080];
    const video = { width: { ideal: w }, height: { ideal: hh } };
    if (!photo) video.frameRate = { ideal: 30 };
    if (deviceId) video.deviceId = { exact: deviceId }; else video.facingMode = { ideal: 'environment' };
    const wantMic = !photo && cam.mic;
    try { return await navigator.mediaDevices.getUserMedia({ audio: wantMic, video }); }
    catch (e) {
      if (!wantMic) throw e;
      const st = await navigator.mediaDevices.getUserMedia({ audio: false, video });   // 마이크만 막힌 경우
      cam.mic = false;
      return st;
    }
  }
  async function startCam(deviceId, again) {
    const me = S;
    picker = true;
    try {
      stopRec(); stopCam();
      let st;
      try { st = await getStream(deviceId); }
      catch (e) { if (!deviceId) throw e; st = await getStream(null); deviceId = null; }
      if (!me || S !== me) { for (const t of st.getTracks()) t.stop(); return false; }
      cam.stream = st; cam.z = 1; cam.zoom = null;
      const track = st.getVideoTracks()[0];
      if (cam.mode === 'photo') await tune(track);
      try { const c = track.getCapabilities ? track.getCapabilities() : {}; if (c.zoom && c.zoom.max > 1) cam.zoom = c.zoom; } catch { /* 확대는 없어도 된다 */ }
      cam.label = track.label || '';
      cam.deviceId = (track.getSettings && track.getSettings().deviceId) || deviceId || null;
      try { cam.devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId); } catch { cam.devices = []; }
      if (S !== me || cam.stream !== st) return false;
      const want = me.cfg.camLabel;
      if (!deviceId && !again && want && want !== cam.label) {
        const d = cam.devices.find(x => x.label === want);
        if (d) return await startCam(d.deviceId, true);
      }
      $('camZoom').textContent = '1x';
      const v = $('camVideo');
      v.srcObject = st; v.onloadedmetadata = camInfo; v.onresize = camInfo;
      await v.play().catch(() => {});
      if (S !== me || cam.stream !== st) return false;
      $('cam').hidden = false; camInfo();
      return true;
    } catch (e) {
      stopCam(); $('cam').hidden = true;
      await dlg({
        title: '카메라를 열 수 없습니다', cancel: null,
        text: e && e.name === 'NotAllowedError' ? '카메라 사용을 허용해야 합니다. 거절했다면 아이폰 설정에서 카메라 권한을 다시 켜 주세요.' : '이 기기에서는 소리 없이 찍기를 쓸 수 없습니다. 대신 "사진 찍기"를 써 주세요.'
      });
      return false;
    } finally { picker = false; lastTouch = Date.now(); }
  }
  async function openCam() {
    if (!S) return;
    cam.saved = cam.failed = 0;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return dlg({ title: '카메라를 열 수 없습니다', text: '이 기기에서는 소리 없이 찍기를 쓸 수 없습니다. 대신 "사진 찍기"를 써 주세요.', cancel: null });
    }
    await startCam(null, false);
  }

  /* 단추를 누르는 순간에는 손이 흔들린다. 잇따른 5장면 가운데 가장 또렷한 것을 고른다. */
  const nextFrame = v => new Promise(res => {
    let done = false;
    const f = () => { if (!done) { done = true; res(); } };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(f);
    setTimeout(f, 120);
  });
  async function grabBest(v) {
    const w = v.videoWidth, hh = v.videoHeight, n = Math.min(512, w, hh), st = cam.stream;
    const probe = document.createElement('canvas'); probe.width = probe.height = n;
    const pg = probe.getContext('2d', { willReadFrequently: true });
    const out = document.createElement('canvas'); out.width = w; out.height = hh;
    const og = out.getContext('2d');
    let best = -1;
    for (let i = 0; i < 5; i++) {
      if (i) await nextFrame(v);
      if (cam.stream !== st || v.videoWidth !== w || v.videoHeight !== hh) break;
      pg.drawImage(v, (w - n) >> 1, (hh - n) >> 1, n, n, 0, 0, n, n);     // 가운데를 실제 크기 그대로
      const d = pg.getImageData(0, 0, n, n).data;
      let s = 0;
      for (let y = 0; y < n - 1; y++) {
        let p = y * n * 4 + 1;
        for (let x = 0; x < n - 1; x++, p += 4) { const a = d[p] - d[p + 4], b = d[p] - d[p + n * 4]; s += a * a + b * b; }
      }
      if (s > best) { best = s; og.drawImage(v, 0, 0); }
    }
    probe.width = probe.height = 0;
    if (best < 0) { out.width = out.height = 0; return null; }
    return out;
  }
  async function shoot() {
    const v = $('camVideo'), me = S;
    if (!me || !cam.stream || !v.videoWidth || cam.grabbing || cam.pending >= maxPending()) return;
    cam.grabbing = true; cam.pending++; camInfo();
    v.classList.add('blink'); setTimeout(() => v.classList.remove('blink'), 90);
    const d = new Date();
    let c = null;
    try { c = await grabBest(v); } catch { /* 아래에서 실패로 센다 */ }
    cam.grabbing = false;
    if (!c) { cam.pending--; cam.failed++; return camInfo(); }
    camInfo();
    cam.queue = cam.queue.then(async () => {
      try {
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
        const th = await shrink(c, c.width, c.height);
        const meta = { kind: 'image', name: stampName('IMG', 'jpg', d), type: 'image/jpeg', added: d.getTime(), folder: view.folder || '', w: c.width, h: c.height };
        c.width = c.height = 0;
        if (!blob) throw new Error('그림을 만들지 못함');
        if (S !== me) return;
        const id = await Store.addFile(me.key, blob, meta, th, () => {}, () => S !== me);
        me.items.unshift({ id, ...meta, size: blob.size, chunks: Math.ceil(blob.size / Store.CHUNK) });
        cam.saved++;
        if (S === me && $('cam').hidden) render();
      } catch (e) { if (e.name !== 'AbortError') cam.failed++; }
      finally { cam.pending--; camInfo(); }
    });
  }

  /* 영상: 녹화되는 대로 1초마다 받아서 바로 암호화해 저장한다. 긴 영상도 메모리에 쌓이지 않는다. */
  async function startRec() {
    const me = S, st = cam.stream, v = $('camVideo');
    if (!me || !st || cam.rec) return;
    let rec = null, mime = '';
    try {
      mime = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        .find(m => MediaRecorder.isTypeSupported(m)) || '';
      rec = new MediaRecorder(st, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: cam.q4k ? 35e6 : 10e6, audioBitsPerSecond: 128000 });
    } catch {
      return dlg({ title: '영상을 찍을 수 없습니다', text: '이 기기에서는 소리 없이 영상 찍기를 쓸 수 없습니다. 대신 "영상 찍기"를 써 주세요.', cancel: null });
    }
    const r = cam.rec = { rec, t0: performance.now(), bytes: 0, tick: 0, wl: null, error: null };
    camInfo();
    const type = (rec.mimeType || mime || 'video/mp4').split(';')[0];
    const d = new Date();
    const meta = { kind: 'video', name: stampName('VID', type.includes('webm') ? 'webm' : 'mp4', d), type, added: d.getTime(), folder: view.folder || '', w: v.videoWidth, h: v.videoHeight };
    let thumb = null;
    try { thumb = await shrink(v, v.videoWidth, v.videoHeight); } catch { /* 작은 그림 없이 간다 */ }
    try { if (navigator.wakeLock) r.wl = await navigator.wakeLock.request('screen'); } catch { /* 없어도 된다 */ }
    if (cam.rec !== r || cam.stream !== st || S !== me) { if (cam.rec === r) cam.rec = null; if (r.wl) r.wl.release().catch(() => {}); return camInfo(); }
    const wr = Store.writer(me.key, thumb);
    const dur = () => (performance.now() - r.t0) / 1000;
    let chain = Promise.resolve();
    rec.ondataavailable = e => {
      if (!e.data || !e.data.size) return;
      r.bytes += e.data.size;
      chain = chain.then(async () => { if (!r.error) await wr.write(new Uint8Array(await e.data.arrayBuffer()), { ...meta, dur: dur() }); })
        .catch(err => { r.error = err; if (rec.state !== 'inactive') rec.stop(); });
    };
    rec.onerror = () => { if (rec.state !== 'inactive') rec.stop(); };
    rec.onstop = () => {
      const total = dur();
      clearInterval(r.tick);
      if (r.wl) r.wl.release().catch(() => {});
      if (cam.rec === r) cam.rec = null;
      camInfo();
      chain = chain.then(async () => {
        const done = await wr.finish({ ...meta, dur: total });
        if (!done.size) { await wr.abort(); throw new Error('빈 영상'); }
        if (S === me) {
          me.items.unshift({ id: wr.id, ...meta, dur: total, size: done.size, chunks: done.chunks });
          cam.saved++;
          if ($('cam').hidden) render();
        }
      }).catch(() => { cam.failed++; }).finally(() => {
        camInfo();
        if (r.error && r.error.name === 'QuotaExceededError' && S === me) {
          dlg({ title: '저장 공간이 부족합니다', text: '녹화를 멈췄습니다. 그때까지 찍힌 부분은 남아 있습니다.', cancel: null });
        }
      });
    };
    r.t0 = performance.now();
    try { rec.start(1000); } catch { cam.rec = null; if (r.wl) r.wl.release().catch(() => {}); return camInfo(); }
    r.tick = setInterval(camInfo, 500);
    camInfo();
  }

  $('camShot').onclick = () => { if (cam.mode === 'photo') shoot(); else if (cam.rec) stopRec(); else startRec(); };
  $('camClose').onclick = closeCam;
  $('camMode').onclick = e => {
    const m = e.target.dataset.m;
    if (!m || m === cam.mode || cam.rec) return;
    cam.mode = m; startCam(cam.deviceId, true);
  };
  $('camLens').onclick = async () => {
    if (cam.rec || cam.devices.length < 2 || !S) return;
    const i = cam.devices.findIndex(x => x.deviceId === cam.deviceId);
    const next = cam.devices[(i + 1) % cam.devices.length];
    if (await startCam(next.deviceId, true) && S) { S.cfg.camLabel = cam.label; saveCfg().catch(() => {}); }
  };
  $('camQ').onclick = () => { if (!cam.rec) { cam.q4k = !cam.q4k; startCam(cam.deviceId, true); } };
  $('camMic').onclick = () => { if (!cam.rec) { cam.mic = !cam.mic; startCam(cam.deviceId, true); } };
  $('camZoom').onclick = async () => {
    if (!cam.zoom || !cam.stream) return;
    const steps = [1, 2, 3].filter(z => z >= cam.zoom.min && z <= cam.zoom.max);
    if (!steps.length) return;
    const next = steps[(steps.indexOf(cam.z) + 1) % steps.length];
    try { await cam.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: next }] }); cam.z = next; $('camZoom').textContent = next + 'x'; }
    catch { /* 이 카메라는 확대가 안 된다 */ }
  };

  async function editNote(it) {
    const me = S;
    const r = await dlg({
      title: it ? '메모 고치기' : '새 메모', ok: '저장',
      fields: [{ key: 'title', label: '제목', value: it ? it.title : '' }, { key: 'text', label: '내용', value: it ? it.text : '', area: true }]
    });
    if (!r || S !== me) return;
    if (it) { it.title = r.title; it.text = r.text; it.edited = Date.now(); await saveMeta(it); }
    else {
      it = { id: Store.newId(), kind: 'note', title: r.title, text: r.text, added: Date.now(), folder: view.folder || '', size: 0, chunks: 0 };
      await saveMeta(it); me.items.unshift(it);
    }
    render();
    if (V) showItem();
  }

  /* ================= 크게 보기 ================= */
  let V = null;   // { list, i, url, tok, z }
  function openViewer(id) {
    const list = filtered(), i = list.findIndex(x => x.id === id);
    if (i < 0) return;
    V = { list, i, url: null, tok: 0, z: 1 };
    $('viewer').hidden = false;
    showItem();
  }
  function freeView() {
    if (!V) return;
    const v = $('stage').querySelector('video');
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
    if (V.url) { URL.revokeObjectURL(V.url); V.url = null; }
    $('stage').replaceChildren();
  }
  function closeViewer() { freeView(); V = null; $('viewer').hidden = true; $('vMemo').textContent = ''; }
  function fitImage() {
    const img = $('stage').querySelector('img');
    if (!img || !img.naturalWidth) return;
    const st = $('stage'), k = Math.min(st.clientWidth / img.naturalWidth, st.clientHeight / img.naturalHeight);
    img.style.width = Math.round(img.naturalWidth * k * V.z) + 'px';
    img.style.height = Math.round(img.naturalHeight * k * V.z) + 'px';
  }
  const titleOf = (v, it) => [`${v.i + 1} / ${v.list.length}`, it.folder, it.w && it.h ? `${it.w}×${it.h}` : '', it.size ? sizeText(it.size) : '']
    .filter(Boolean).join(' · ');
  async function showItem() {
    const me = S, v = V;
    if (!me || !v) return;
    const it = v.list[v.i], tok = ++v.tok;
    const stale = () => S !== me || V !== v || v.tok !== tok;
    freeView(); v.z = 1;
    const st = $('stage');
    $('vTitle').textContent = titleOf(v, it);
    $('vMemo').textContent = it.kind === 'note' ? '' : (it.memo || '');
    const info = t => { const p = h('p', { class: 'info', text: t }); st.replaceChildren(p); return p; };
    const whole = async label => {
      const p = info(label);
      const b = await Store.readBlob(me.key, it.id, it, x => { p.textContent = `${label} ${Math.round(x * 100)}%`; }, stale).catch(() => null);
      if (stale()) return null;
      if (!b) { info('열 수 없습니다.'); return null; }
      return v.url = URL.createObjectURL(b);
    };
    if (it.kind === 'image') {
      const u = await whole('여는 중');
      if (!u) return;
      const img = h('img', { alt: '' });
      img.onload = () => { if (!stale()) fitImage(); };
      img.onerror = () => { if (!stale()) info('이 형식은 여기서 볼 수 없습니다. "더보기"에서 꺼내서 보세요.'); };
      st.replaceChildren(img); img.src = u;
    } else if (it.kind === 'video') {
      const vid = h('video', { controls: '', playsinline: '' });
      const slow = async () => {
        if (stale()) return;
        const u = await whole('영상 전체를 푸는 중');
        if (!u) return;
        const v2 = h('video', { controls: '', playsinline: '' });
        v2.onerror = () => { if (!stale()) info('이 영상 형식은 여기서 재생할 수 없습니다. "더보기"에서 꺼내서 보세요.'); };
        st.replaceChildren(v2); v2.src = u;
      };
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        vid.addEventListener('error', slow, { once: true });
        st.replaceChildren(vid); vid.src = './m/' + it.id;
      } else slow();
    } else if (it.kind === 'note') {
      st.replaceChildren(h('div', { class: 'note' }, h('h2', { text: it.title || '메모' }), h('pre', { text: it.text || '' })));
    } else info(`${it.name || '파일'}\n${sizeText(it.size)}\n\n"더보기"에서 꺼내서 열 수 있습니다.`);
  }
  function step(d) {
    if (!V) return;
    const n = V.i + d;
    if (n < 0 || n >= V.list.length) return;
    V.i = n; showItem();
  }
  $('vClose').onclick = closeViewer;
  $('vPrev').onclick = () => step(-1);
  $('vNext').onclick = () => step(1);
  addEventListener('resize', () => { if (V) fitImage(); });
  {
    const st = $('stage');
    let sx = 0, sy = 0, d0 = 0, z0 = 1, lastTap = 0;
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    st.addEventListener('touchstart', e => {
      if (e.touches.length === 2) { d0 = dist(e.touches); z0 = V ? V.z : 1; }
      else { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }
    }, { passive: true });
    st.addEventListener('touchmove', e => {
      if (e.touches.length !== 2 || !V || !d0) return;
      e.preventDefault();
      V.z = Math.max(1, Math.min(6, z0 * dist(e.touches) / d0));
      fitImage();
    }, { passive: false });
    st.addEventListener('touchend', e => {
      if (e.touches.length || !V) return;
      if (d0) { d0 = 0; return; }
      const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (V.z === 1 && Math.abs(dx) > 70 && Math.abs(dy) < 50 && !st.querySelector('video')) return step(dx < 0 ? 1 : -1);
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
        const now = Date.now();
        if (now - lastTap < 320) { V.z = V.z > 1 ? 1 : 2.5; fitImage(); lastTap = 0; } else lastTap = now;
      }
    }, { passive: true });
    st.addEventListener('dblclick', () => { if (V && !touch) { V.z = V.z > 1 ? 1 : 2.5; fitImage(); } });
  }
  $('vMore').onclick = () => {
    if (!V || !S) return;
    const it = V.list[V.i], acts = [];
    if (it.kind === 'note') acts.push(['고치기', () => editNote(it)]);
    else acts.push(['설명 달기', () => editMemo(it)]);
    acts.push(['폴더로 옮기기', async () => {
      const me = S, f = await askFolder(it.folder);
      if (f === null || S !== me) return;
      it.folder = f; await saveMeta(it); render(); if (V) $('vTitle').textContent = titleOf(V, it);
    }]);
    if (it.kind !== 'note') acts.push(['꺼내기 (암호 풀린 파일로 내보내기)', () => exportItem(it)]);
    acts.push(['지우기', () => deleteCurrent(it), 'danger']);
    sheet('', acts);
  };
  async function editMemo(it) {
    const me = S;
    const r = await dlg({ title: '설명', ok: '저장', fields: [{ key: 'memo', label: '이 사진에 대한 설명', value: it.memo || '', area: true }] });
    if (!r || S !== me) return;
    it.memo = r.memo; await saveMeta(it);
    if (V && V.list[V.i] === it) $('vMemo').textContent = it.memo;
  }
  async function deleteCurrent(it) {
    const me = S;
    if (!await dlg({ title: '지울까요?', text: '지우면 되살릴 수 없습니다.', ok: '지우기' }) || S !== me) return;
    await removeItems([it.id]);
    render();
    if (!V) return;
    V.list = V.list.filter(x => x.id !== it.id);
    if (!V.list.length) return closeViewer();
    V.i = Math.min(V.i, V.list.length - 1);
    showItem();
  }
  async function save(blob, name) {
    const f = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    if (touch && navigator.canShare && navigator.canShare({ files: [f] })) {
      picker = true;
      try { await navigator.share({ files: [f] }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
      finally { picker = false; lastTouch = Date.now(); }
    }
    const u = URL.createObjectURL(blob), a = h('a', { href: u, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  async function exportItem(it) {
    const me = S;
    if (job) return;
    const blob = await withJob(j => {
      setProg('꺼낼 준비를 하는 중', 0);
      return Store.readBlob(me.key, it.id, it, p => setProg(null, p), () => j.stop).catch(() => null);
    });
    if (!blob || S !== me) return;
    const go = await dlg({ title: '꺼낼 준비가 되었습니다', text: '꺼낸 파일은 암호가 풀린 상태입니다. 저장한 곳에서는 누구나 볼 수 있습니다.', ok: '꺼내기' });
    if (go) await save(blob, it.name || ('file-' + it.id.slice(0, 6)));
  }

  /* ================= 설정 ================= */
  $('bMenu').onclick = () => sheet('설정', [
    ['암호 바꾸기', changePass],
    ['가짜 암호 만들기 · 바꾸기', setDecoy],
    [`자동 잠금: ${(S.cfg.idle || 3)}분 동안 안 만지면`, setIdle],
    ['백업 파일 만들기', backup],
    ['백업 파일에서 되살리기', () => openPicker('inRestore')],
    ['저장 공간 보기', showSpace]
  ]);
  async function changePass() {
    const me = S;
    const old = await askCode('지금 쓰는 암호');
    if (!old || S !== me) return;
    const nw = await askTwice('새 암호');
    if (!nw || S !== me) return;
    try { await Store.changePass(old, nw, me); await dlg({ title: '암호를 바꿨습니다', cancel: null }); }
    catch (e) { await dlg({ title: '바꾸지 못했습니다', text: e.message, cancel: null }); }
  }
  async function setDecoy() {
    const me = S;
    const go = await dlg({
      title: '가짜 암호', ok: '계속',
      text: '가짜 암호로 열면 텅 빈 다른 보관함이 열립니다. 누가 열어 보라고 할 때 이 암호를 누르면 됩니다.\n\n가짜 보관함에도 평범한 사진을 몇 장 넣어 두어야 자연스럽습니다.'
    });
    if (!go || S !== me) return;
    const real = await askCode('진짜 암호 확인');
    if (!real || S !== me) return;
    const fake = await askTwice('가짜 암호');
    if (!fake || S !== me) return;
    try {
      if (!me.real) throw new Error('지금 암호가 맞지 않습니다');
      me.cfg.decoy = await Store.setDecoy(real, fake, me.cfg.decoy);
      await saveCfg();
      await dlg({ title: '가짜 암호를 정했습니다', cancel: null });
    } catch (e) { await dlg({ title: '정하지 못했습니다', text: e.message, cancel: null }); }
  }
  function setIdle() {
    sheet('안 만지면 몇 분 뒤에 잠글까요?', [1, 3, 10].map(m => [`${m}분`, async () => { S.cfg.idle = m; await saveCfg(); }]));
  }
  async function showSpace() {
    let t = '이 기기에서는 알 수 없습니다.';
    try {
      const e = await navigator.storage.estimate();
      const kept = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      t = `지금 쓰는 양: ${sizeText(e.usage || 0)}\n쓸 수 있는 양: 약 ${sizeText(e.quota || 0)}\n보관 ${S.items.length}개\n\n` +
        (kept ? '아이폰이 이 자료를 함부로 지우지 않도록 설정되어 있습니다.' : '아이폰이 공간이 모자랄 때 이 자료를 지울 수도 있습니다. 백업을 꼭 만들어 두세요.');
    } catch { /* 그대로 둔다 */ }
    await dlg({ title: '저장 공간', text: t, cancel: null });
  }
  async function backup() {
    const me = S;
    if (job) return;
    const all = me.items.map(i => ({ id: i.id, chunks: i.chunks || 0 }));
    if (me.cfgId) all.push({ id: me.cfgId, chunks: 0 });
    if (!all.length) return dlg({ title: '백업할 것이 없습니다', cancel: null });
    const parts = Store.planBackup(all, 150 * Store.CHUNK);
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const go = await dlg({
      title: '백업 파일 만들기', ok: '시작',
      text: `파일 ${parts.length}개로 나뉩니다. 암호화된 그대로 들어 있어서 암호 없이는 열 수 없습니다.\n\n되살릴 때는 ${parts.length}개를 한꺼번에 골라야 합니다.`
    });
    if (!go || S !== me) return;
    for (let p = 0; p < parts.length; p++) {
      const blob = await withJob(j => {
        setProg(`백업 파일 ${p + 1} / ${parts.length} 만드는 중`, 0);
        return Store.makeBackup(parts[p], x => setProg(null, x), () => j.stop).catch(() => null);
      });
      if (!blob || S !== me) return;
      if (!await dlg({ title: `백업 파일 ${p + 1} / ${parts.length}`, text: '저장할 곳을 골라 주세요. "파일에 저장"을 권합니다.', ok: '저장하기' })) return;
      await save(blob, `calc-${day}-${p + 1}of${parts.length}.bin`);
    }
  }
  async function doRestore(files) {
    if (job) return;
    const me = S;
    let r = null, err = null;
    await withJob(async () => {
      setProg('백업 파일을 읽는 중', 0);
      $('progStop').hidden = true;
      try { r = await Store.restore(files, p => setProg(null, p)); } catch (e) { err = e; }
      $('progStop').hidden = false;
    });
    if (S !== me) return;
    if (err) return dlg({ title: '되살리지 못했습니다', text: err.message, cancel: null });
    const text = `${r.ok}개를 되살렸습니다.` + (r.bad ? `\n${r.bad}개는 조각이 모자라서 뺐습니다. 백업 파일을 전부 골랐는지 확인해 주세요.` : '');
    if (me) { await reload(me); if (S === me) render(); return dlg({ title: '되살리기 끝', text, cancel: null }); }
    hasVault = true;
    await dlg({ title: '되살리기 끝', text: text + '\n\n이제 계산기가 나옵니다. 예전 암호를 누르고 = 를 누르세요.', cancel: null });
    show('calc');
  }

  /* ================= 작은 창 ================= */
  function closeSheet() { $('sheet').hidden = true; $('sheet').replaceChildren(); }
  function sheet(title, acts) {
    const p = h('div', { class: 'panel' });
    if (title) p.append(h('h2', { text: title }));
    for (const [label, fn, cls] of acts) {
      p.append(h('button', { type: 'button', class: 'act ' + (cls || ''), text: label, onclick: () => { closeSheet(); fn(); } }));
    }
    p.append(h('button', { type: 'button', class: 'ghost', text: '닫기', onclick: closeSheet }));
    $('sheet').replaceChildren(p); $('sheet').hidden = false;
  }
  $('sheet').onclick = e => { if (e.target === $('sheet')) closeSheet(); };
  let dlgRes = null;
  function closeDlg(v) { $('dlg').hidden = true; $('dlg').replaceChildren(); const r = dlgRes; dlgRes = null; if (r) r(v); }
  function dlg({ title = '', text = '', fields = [], ok = '확인', cancel = '취소', pick = [] }) {
    closeDlg(null);
    return new Promise(res => {
      dlgRes = res;
      const inputs = {}, p = h('div', { class: 'panel' });
      if (title) p.append(h('h2', { text: title }));
      if (text) p.append(h('p', { text }));
      for (const f of fields) {
        const el = f.area ? h('textarea', { rows: '8' }) : h('input', { type: 'text', autocomplete: 'off' });
        el.value = f.value || ''; el.placeholder = f.label || '';
        inputs[f.key] = el; p.append(el);
      }
      if (pick.length) p.append(h('div', { class: 'chips' }, ...pick.map(v => h('button', { type: 'button', text: v, onclick: () => { inputs[fields[0].key].value = v; } }))));
      const row = h('div', { class: 'row' });
      if (cancel) row.append(h('button', { type: 'button', class: 'ghost', text: cancel, onclick: () => closeDlg(null) }));
      row.append(h('button', {
        type: 'button', class: 'main', text: ok,
        onclick: () => { const o = {}; for (const k in inputs) o[k] = inputs[k].value; closeDlg(fields.length ? o : true); }
      }));
      p.append(row);
      $('dlg').replaceChildren(p); $('dlg').hidden = false;
    });
  }

  /* ================= 시작 ================= */
  $('sNew').onclick = async () => {
    const code = await askTwice('새 암호 정하기');
    if (!code) return;
    try {
      await Store.create(code);
      hasVault = true;
      await enter(await Store.unlock(code));
      await dlg({
        title: '만들었습니다', cancel: null,
        text: '다음부터는 계산기가 먼저 나옵니다. 암호를 누르고 = 를 누르면 열립니다.\n\n다른 앱으로 나가거나 화면을 끄면 바로 잠깁니다.\n\n아이폰을 바꾸거나 이 아이콘을 지우면 안의 자료도 사라집니다. "설정 → 백업 파일 만들기"를 가끔 해 두세요.'
      });
    } catch (e) { await dlg({ title: '만들지 못했습니다', text: e.message, cancel: null }); }
  };
  $('sRestore').onclick = () => openPicker('inRestore');
  (async () => {
    if (!window.isSecureContext || !window.crypto || !crypto.subtle || !window.indexedDB) {
      $('setupWarn').textContent = '이 주소에서는 쓸 수 없습니다. https 로 시작하는 주소로 열어야 합니다.';
      $('setupWarn').hidden = false; $('sNew').disabled = $('sRestore').disabled = true;
      return show('setup');
    }
    if (navigator.serviceWorker) {
      // 새 판이 깔리면, 잠겨 있을 때 한 번 다시 불러와서 바로 새 판으로 바꾼다.
      const hadOld = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadOld) return;
        if (!S && !C.ask && !job && !picker) location.reload(); else reloadWhenLocked = true;
      });
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    try { hasVault = !!(await Store.header()); }
    catch { $('setupWarn').textContent = '저장소를 열 수 없습니다. 사파리의 "개인정보 보호 브라우징"에서는 쓸 수 없습니다.'; $('setupWarn').hidden = false; }
    draw(); show(hasVault ? 'calc' : 'setup');
  })();
})();
