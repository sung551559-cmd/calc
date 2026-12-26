'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const APP_VER = 'v32';   // sw.js 의 VER 와 함께 올린다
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
  let lastTouch = Date.now(), handAt = Date.now();   // handAt: 손으로 마지막에 만진 때
  const GIF_STAY = 60 * 60000;   // GIF를 보는 동안에는 자동 잠금을 미룬다. 켜 둔 채 잊어도 1시간이면 잠긴다
  let unlocking = false;
  let reloadWhenLocked = false;
  const view = { page: 'all', kind: 'all', folder: '', sel: null };
  const isGif = it => it.kind === 'image' && (/gif/i.test(it.type || '') || /\.gif$/i.test(it.name || ''));
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  function dayLabel(t) {
    const d = new Date(t), now = new Date(), y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (sameDay(d, now)) return '오늘';
    if (sameDay(d, y)) return '어제';
    return `${d.getFullYear() !== now.getFullYear() ? d.getFullYear() + '년 ' : ''}${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`;
  }
  const fullDay = t => { const d = new Date(t); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; };

  function show(name) { for (const id of ['calc', 'setup', 'album']) $(id).hidden = id !== name; }

  /* ================= 계산기 ================= */
  const C = { cur: '0', st: [], fresh: true, has: false, seq: '', ask: null };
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
  /* 계산: C.st 에 [수, 연산, 수, 연산 …]을 쌓는다. 곱셈·나눗셈을 먼저 하고 덧셈·뺄셈은 나중에 한다. C.has: 지금 수를 새로 넣었는지 */
  const isMul = op => op === '×' || op === '÷';
  function squash(all) {   // 뒤에서부터 계산해 하나로 줄인다. all 이 아니면 곱셈·나눗셈까지만
    const t = C.st;
    while (t.length >= 3 && (all || isMul(t[t.length - 2]))) {
      const b = t.pop(), op = t.pop(), a = t.pop();
      t.push(calcOp(a, b, op));
    }
  }
  function resetCalc() { C.cur = '0'; C.st = []; C.fresh = true; C.has = false; C.seq = ''; draw(); }
  function press(k) {
    if (k === 'AC') return resetCalc();
    if (k === '=') {
      if (C.st.length) { C.st.push(num()); squash(true); C.cur = fmt(C.st[0]); C.st = []; }
      C.fresh = true; C.has = false;
      const code = C.seq; C.seq = '';
      draw();
      return onCode(code);
    }
    if (C.seq.length < 64) C.seq += SEQ[k] || k;
    if (C.cur === '오류') { C.cur = '0'; C.st = []; C.fresh = true; C.has = false; }
    if (/^\d$/.test(k)) {
      if (C.fresh) { C.cur = k; C.fresh = false; }
      else if (C.cur.replace(/\D/g, '').length < 9) C.cur = C.cur === '0' ? k : C.cur === '-0' ? '-' + k : C.cur + k;
      C.has = true;
    } else if (k === '.') {
      if (C.fresh) { C.cur = '0.'; C.fresh = false; }
      else if (!C.cur.includes('.')) C.cur += '.';
      C.has = true;
    } else if (k === '±') {
      C.cur = C.cur.startsWith('-') ? C.cur.slice(1) : '-' + C.cur; C.has = true;
    } else if (k === '%') {
      C.cur = fmt(num() / 100); C.fresh = true; C.has = true;
    } else {
      if (C.st.length && !C.has) C.st.pop();   // 연산을 잇달아 누르면 나중 것으로 바꾼다
      else C.st.push(num());
      squash(!isMul(k));
      C.cur = fmt(C.st[C.st.length - 1]); C.st.push(k); C.fresh = true; C.has = false;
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
  let left = 0;     // 앱을 나간 횟수
  let waiting = null;
  let notice = null;   // 잠긴 뒤에 끝난 일. 다음에 같은 보관함을 열 때 알린다 { real, text }
  async function tryUnlock(code) {
    if (unlocking) { waiting = { code, left }; return; }   // 앞의 계산을 확인하는 중에 친 암호가 무시되지 않게 기억했다가 이어서 본다
    unlocking = true; const n = left;
    try { const s = await Store.unlock(code); if (s && !S && left === n && !document.hidden) await enter(s); }   // 암호를 확인하는 사이에 나갔으면 열지 않는다
    catch { if (S && $('album').hidden) S = null; /* 틀리거나 저장소를 못 읽으면 계산기로 남는다. 다시 누르면 다시 해 본다 */ }
    finally { unlocking = false; const w = waiting; waiting = null; if (w && w.left === left && !S && !C.ask && !document.hidden) tryUnlock(w.code); }
  }
  /* first: 처음 만든 직후(안내 창을 먼저 보여 준다). 그 밖에는 아이폰 카메라처럼 카메라가 먼저 나온다(설정에서 바꿀 수 있음).
     알릴 것이나 이어 쓸 글이 있으면 그것이 먼저라 카메라는 열지 않는다. */
  async function enter(s, first) {
    const me = S = { key: s.key, real: s.real, items: [], trash: [], cfg: { kind: 'cfg' }, cfgId: null, urls: new Map() };
    lastTouch = Date.now();
    // 잠그기 전에 하던 가져오기가 마무리(지금 파일 저장·기록)될 틈을 준다. 길어도 5초.
    if (importing) await Promise.race([importing.catch(() => {}), new Promise(r => setTimeout(r, 5000))]);
    await Store.sweep().catch(() => {});
    await reload(me);
    if (S !== me) return;
    view.page = 'all'; view.kind = 'all'; view.folder = ''; view.sel = null;
    if (!me.unread) removeItems(me.trash.filter(it => Date.now() - it.del > KEEP).map(it => it.id), me);   // 30일 지난 것은 이제 정말로 지운다
    const fixed = await repairItems(me).catch(() => 0);
    if (S !== me) return;
    const camFirst = !first && me.cfg.first !== 'album' && !me.unread && !dropped && !importing;
    if (camFirst) camCover();   // 목록이 번쩍 보였다 바뀌지 않게 카메라 화면으로 먼저 덮는다
    resetCalc(); show('album'); render();
    if (fixed) toast(`${fixed}개를 사진·영상으로 바로잡았습니다`);
    if (notice && notice.real === me.real) { toast(notice.text); notice = null; }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if (me.unread) await dlg({
      title: `${me.unread}개를 읽지 못했습니다`, cancel: null,
      text: '지워진 것이 아니라, 아이폰 저장소가 지금 읽히지 않는 것일 수 있습니다. 앱을 완전히 닫았다 다시 열어 주세요. 그 전에는 새로 넣거나 지우지 않는 것이 좋습니다.'
    });
    if (S !== me) return;
    const run = await Store.getRun(me.key).catch(() => null), draft = await Store.getDraft(me.key).catch(() => null), half = await Store.getWork(me.key).catch(() => null);
    if (S !== me) return;
    if (camFirst) { if (run || draft || half) closeCam(); else { openCam(true); return; } }   // 기다리지 않는다: 카메라가 켜지는 동안 잠갔다가 바로 다시 비번을 칠 수 있게
    if (run) await importReport(me, run);   // 지난번 가져오기 결과를 아직 못 보여 줬으면 지금 보여 준다
    if (dropped && S === me) {
      const n = dropped; dropped = 0;
      await dlg({ title: '아까 고른 것은 안 들어갔습니다', text: `고르는 사이에 보관함이 잠겨서 ${n}개를 하나도 넣지 못했습니다. 다시 골라 주세요.`, cancel: null });
    }
    if (S === me) await offerDraft(me);
    if (S === me && half && !tooling) await offerWork(me, half);
  }
  async function reload(me) {
    const all = await Store.list(me.key);
    me.items = []; me.trash = [];
    for (const it of all) {
      if (it.kind === 'cfg') { me.cfg = it; me.cfgId = it.id; } else (it.del ? me.trash : me.items).push(it);
    }
    me.items.sort((a, b) => b.added - a.added); me.trash.sort((a, b) => b.del - a.del);
    me.unread = all.unread;
  }
  /* 새 판으로 바꾸는 새로고침은, 잠겨 있고 저장 중인 것이 하나도 없을 때만 한다. 저장 도중에 새로고침하면 그 사진을 잃는다. */
  function maybeReload() {
    if (reloadWhenLocked && !S && !C.ask && !job && !importing && !picker && !dropped && !Store.busy() && !(pip && pip.on)) { reloadWhenLocked = false; location.reload(); }
  }
  function lock() {
    if (job) job.stop = true;
    if (cam.burst) { cam.burst.hurry(); mark(false); }   // 합치던 사진은 지금까지 된 것으로 바로 저장한다
    keepWork(S);
    for (const m of tools()) m.close();
    keepDraft(S);
    if (S) for (const u of S.urls.values()) URL.revokeObjectURL(u);
    S = null; view.sel = null;
    for (const e of document.querySelectorAll('.fly')) e.remove();
    closeViewer(); closeSheet(); closeDlg(null); closeCam();
    $('prog').hidden = true;
    $('grid').replaceChildren(); $('albums').replaceChildren();
    clearTimeout(toastT); if ($('toast')) $('toast').remove();   // 앨범 이름이 적힌 알림이 계산기 위에 남지 않게
    for (const id of ['title', 'mini', 'sub', 'bkNote', 'sortLoose', 'bPlayText', 'vTitle']) $(id).textContent = '';
    if (C.ask) { C.ask.back = hasVault ? 'calc' : 'setup'; endAsk(null); }
    resetCalc();
    if (hasVault) show('calc');
    cover(false);
    maybeReload();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { left++; awayAt = Date.now(); if (!picker) lock(); }
    // 고르는 창·공유 창을 띄운 채 5분 넘게 나갔다 오면 잠근다(전에는 몇 시간 뒤에 와도 열려 있었다).
    // 막 고른 것이 넘어오는 중일 수 있어 3초 기다려 본다. 찍던 사진·영상은 잃지 않게 기본 카메라는 뺀다.
    else if (S && picker && !shooting && !cam.opening && Date.now() - awayAt > 300000) {
      const me = S, at = awayAt;
      setTimeout(() => { if (S === me && picker && awayAt === at) { picker = false; lock(); } }, 3000);
    }
    else if (S && !picker && !job && Date.now() - lastTouch > idleMs()) lock();
  });
  let awayAt = 0, shooting = false;
  /* 앱 전환 화면에 보던 사진이 비치지 않게 계산기 그림으로 덮는다.
     아이폰은 앱 전환 화면으로 갈 때 웹앱에 아무것도 알려 주지 않는다(WebKit 버그 206213). 그래서 화면 맨 아래에서 쓸어올리기 시작하는 손가락을 보고 미리 덮는다.
     그대로 앱을 나가면 lock() 이 잠그고, 다시 돌아왔으면 한 번 톡 누르면 걷힌다. */
  const veil = $('veil');
  const cover = on => {
    if (on && !S) return;
    if (on && veil.hidden) {   // 진짜 계산기 화면을 그대로 본뜬다(번호가 같은 것이 둘이 되지만 $ 는 앞에 있는 진짜를 찾는다)
      const c = $('calc').cloneNode(true), d = c.querySelector('#disp');
      c.hidden = false; c.querySelector('#banner').hidden = true; d.textContent = '0'; d.className = '';
      veil.replaceChildren(c);
    }
    veil.hidden = !on; if (!on) veil.replaceChildren();
  };
  {
    let e0 = null;
    addEventListener('pointerdown', e => { e0 = S && e.isPrimary && e.pointerType !== 'mouse' && e.clientY > innerHeight - 30 ? { id: e.pointerId, y: e.clientY } : null; }, { passive: true, capture: true });
    addEventListener('pointermove', e => { if (e0 && e.pointerId === e0.id && e0.y - e.clientY > 5) cover(true); }, { passive: true, capture: true });
    addEventListener('pointercancel', e => { if (e0 && e.pointerId === e0.id) { cover(true); e0 = null; } }, { passive: true, capture: true });
    addEventListener('pointerup', e => { if (e0 && e.pointerId === e0.id) { e0 = null; cover(false); } }, { passive: true, capture: true });   // 앱 전환이 아니라 그냥 끈 것
    addEventListener('blur', () => { if (!picker && !cam.opening) cover(true); });   // 알려 주는 판에서는 이것으로도 덮는다
    addEventListener('focus', () => cover(false));
    veil.onclick = () => cover(false);
  }
  addEventListener('pagehide', () => { left++; lock(); });
  const idleMs = () => ((S && S.cfg.idle) || 3) * 60000;
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove']) {
    addEventListener(ev, () => { lastTouch = handAt = Date.now(); if (ev === 'pointerdown') picker = false; }, { passive: true, capture: true });
  }
  setInterval(() => {
    if (!S) return;
    const v = $('stage').querySelector('video');
    // 크게 보기에서 영상이 나오는 동안은 잠그지 않는다. 숏폼(작은 창)만 떠 있을 때는 보관함은 평소처럼 잠긴다.
    if (V && !job && !$('viewer').hidden && watching(V)) { if (Date.now() - handAt < GIF_STAY) lastTouch = Date.now(); else return lock(); }
    if (job || picker || cam.rec || (v && !v.paused && !v.ended && !$('viewer').hidden)) { lastTouch = Date.now(); return; }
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

  /* ================= 목록 =================
     page: all(보관함 전체) | albums(앨범 목록) | folder(앨범 하나 안)  — 앨범 = 항목의 folder 이름 */
  const kindOk = it => view.kind === 'all' || (view.kind === 'fav' ? !!it.fav :  (view.kind === 'gif' ? isGif(it)
    : view.kind === 'image' ? it.kind === 'image' && !isGif(it) : it.kind === view.kind));
  /* 보관함에서 "앨범에 안 넣은 것"만 보기(cfg.loose). 앨범에 넣은 것이 하나도 없으면 가릴 것도 없다. */
  const loose = () => view.page === 'all' && view.kind !== 'fav' && !!S.cfg.loose && S.items.some(it => it.folder);
  const filtered = () => { if (view.page === 'trash') return S.trash; const only = loose(); return S.items.filter(it => kindOk(it) && (view.page === 'folder' ? (it.folder || '') === view.folder : !only || !it.folder)); };
  /* 앨범 이름 목록: 비어 있는 앨범도 남도록 설정(cfg.albums)에 함께 적어 둔다 */
  const folders = () => [...new Set([...(S.cfg.albums || []), ...S.items.map(i => i.folder).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'ko'));
  async function addAlbumName(name, me = S) {
    const set = new Set(me.cfg.albums || []); if (set.has(name)) return;
    set.add(name); me.cfg.albums = [...set]; await saveCfg(me);
  }
  const io = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); loadThumb(e.target); }
  }, { root: $('grid'), rootMargin: '300px' });
  async function thumbUrl(me, id) {
    let u = me.urls.get(id);
    if (!u) {
      const b = await Store.getThumb(me.key, id).catch(() => null);
      if (!b || S !== me) return null;
      u = me.urls.get(id) || URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }));
      me.urls.set(id, u);
    }
    return u;
  }
  async function loadThumb(t) {
    const me = S; if (!me) return;
    let u = await thumbUrl(me, t.dataset.id);
    if (!u && S === me) u = await remakeThumb(me, t.dataset.id);
    const img = t.querySelector('img');
    if (u && img) img.src = u;
  }
  /* 작은 그림이 없는 사진·영상(긴 영상은 넣을 때 시간이 모자라 못 만들기도 한다)은 볼 때 한 번 만들어 저장한다. 하나씩 차례로. */
  let thumbQ = Promise.resolve();
  const thumbTried = new Set();
  /* 2026-12-25: 열 때 영상 작은 그림을 저절로 만들다가(큰 영상을 통째로 메모리에 올림) 아이폰에서 앱이 거듭 죽었다.
     그래서 저절로 만드는 것은 30MB 이하 사진만, 영상은 직접 재생할 때 그 화면에서 뜬다(saveThumbFromPlaying).
     만들기 전에 표시(tt)를 저장해 두어서, 만들다 앱이 꺼진 사진은 다시 시도하지 않는다. */
  function remakeThumb(me, id) {
    const it = me.items.find(x => x.id === id);
    if (!it || it.tt || it.kind !== 'image' || it.size > 30 * 1048576 || thumbTried.has(id)) return Promise.resolve(null);
    thumbTried.add(id);
    const p = thumbQ.then(async () => {
      if (S !== me || job) { thumbTried.delete(id); return null; }   // 가져오는 중에는 하지 않는다
      it.tt = 1; await saveMeta(it, me);
      const r = await Store.readBlob(me.key, id, it).then(thumbImage).catch(() => null);
      if (r && r.bytes) await Store.putThumb(me.key, id, r.bytes);
      delete it.tt; await saveMeta(it, me);
      return r && r.bytes && S === me ? thumbUrl(me, id) : null;
    });
    thumbQ = p.catch(() => null);
    return p;
  }
  /* 큰 사진을 크게 봤을 때 작은 그림이 없으면, 이미 펼쳐진 그림에서 떠서 저장한다. */
  async function saveThumbFromImage(me, it, img) {
    if (await Store.getThumb(me.key, it.id).catch(() => 1)) return;
    const bytes = await shrink(img, img.naturalWidth, img.naturalHeight).catch(() => null);
    if (!bytes || S !== me) return;
    await Store.putThumb(me.key, it.id, bytes).catch(() => {});
    if (it.tt || !it.w) { delete it.tt; it.w = img.naturalWidth; it.h = img.naturalHeight; saveMeta(it, me).catch(() => {}); }
    const u = await thumbUrl(me, it.id), t = u && $('grid').querySelector(`.tile[data-id="${it.id}"] img`);
    if (t) t.src = u;
  }
  /* 영상을 크게 보며 재생할 때, 작은 그림이 없으면 지금 화면을 떠서 저장한다(이미 재생 중이라 메모리를 더 쓰지 않는다). */
  function saveThumbFromPlaying(me, it, vid) {
    let tried = false;
    vid.addEventListener('timeupdate', async () => {
      if (tried || vid.currentTime < 0.5 || !vid.videoWidth || S !== me) return;
      tried = true;
      if (await Store.getThumb(me.key, it.id).catch(() => null)) return;
      const bytes = await shrink(vid, vid.videoWidth, vid.videoHeight).catch(() => null);
      if (!bytes || S !== me) return;
      await Store.putThumb(me.key, it.id, bytes).catch(() => {});
      if (!it.dur && isFinite(vid.duration)) { it.dur = vid.duration; it.w = vid.videoWidth; it.h = vid.videoHeight; saveMeta(it, me).catch(() => {}); }
      const u = await thumbUrl(me, it.id);
      const img = u && $('grid').querySelector(`.tile[data-id="${it.id}"] img`);
      if (img) img.src = u;
    });
  }
  /* 종류 없이 들어온 것(이름이 .MOV·.JPG 인데 "파일"로 분류된 것)을 사진·영상으로 바로잡는다. */
  async function repairItems(me) {
    let n = 0;
    for (const it of me.items) {
      if (it.kind !== 'file') continue;
      const k = kindOf({ type: it.type === 'application/octet-stream' ? '' : (it.type || ''), name: it.name });
      if (k === 'file') continue;
      it.kind = k;
      if (!it.type || it.type === 'application/octet-stream') it.type = k === 'video' ? 'video/quicktime' : 'image/jpeg';
      await saveMeta(it, me); n++;
      if (S !== me) break;
    }
    return n;
  }
  function tile(it) {
    const t = h('button', { type: 'button', class: 'tile ' + it.kind, data: { id: it.id } });
    if (it.kind === 'note') t.append(h('span', { class: 'nt', text: it.title || '메모' }), h('span', { class: 'nx', text: (it.text || '').slice(0, 120) }));
    else if (it.kind === 'file') t.append(h('span', { class: 'nt', text: it.name || '파일' }), h('span', { class: 'nx', text: sizeText(it.size) }));
    else {
      t.append(h('img', { alt: '' }));
      if (it.kind === 'video') t.append(h('span', { class: 'dur', text: clock(it.dur) }));
      else if (isGif(it)) t.append(h('span', { class: 'gif', text: 'GIF' }));
      io.observe(t);
    }
    if (it.fav) t.append(h('span', { class: 'fav', text: '♥' }));
    if (it.folder && view.page === 'all') t.append(h('span', { class: 'inalb', 'aria-label': `${it.folder} 앨범에 있음` }, SVG(ICON_ALBUM)));   // 앨범에 넣은 것 표시
    if (view.sel && view.sel.has(it.id)) t.classList.add('on');
    return t;
  }
  const SVG = (paths, extra = '') => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24');
    for (const d of paths) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); }
    if (extra) s.setAttribute('class', extra);
    return s;
  };
  const ICON_ALBUM = ['M3.5 8.5h17v11h-17z', 'M6 5.5h12'];
  const ICON_TRASH = ['M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13'];
  const ICON_PLUS = ['M12 6v12M6 12h12'];
  /* 앨범 칸: 가장 최근 사진이 표지 */
  function albumCard(name) {
    const its = S.items.filter(i => (i.folder || '') === name);
    const cover = its.find(i => i.kind === 'image' || i.kind === 'video');
    const img = h('img', { alt: '' });
    const b = h('button', { type: 'button', class: 'alb', data: { name } },
      h('span', { class: 'cv' }, cover ? img : SVG(ICON_ALBUM)), h('span', { class: 'nm', text: name }), h('span', { class: 'ct', text: its.length + '개' }));
    if (cover) { const me = S; thumbUrl(me, cover.id).then(u => { if (u) img.src = u; }); }
    return b;
  }
  function renderAlbums() {
    const fs = folders();
    const kids = [h('button', { type: 'button', class: 'alb new', data: { act: 'new' } },
      h('span', { class: 'cv' }, SVG(ICON_PLUS)), h('span', { class: 'nm', text: '새 앨범' }), h('span', { class: 'ct', text: '\u00a0' }))];
    for (const f of fs) kids.push(albumCard(f));
    if (S.trash.length) kids.push(h('button', { type: 'button', class: 'alb trash', data: { act: 'trash' } },
      h('span', { class: 'cv' }, SVG(ICON_TRASH)), h('span', { class: 'nm', text: '휴지통' }), h('span', { class: 'ct', text: S.trash.length + '개' })));
    $('albums').replaceChildren(...kids);
  }
  /* 이어보기 단추로 볼 것: 앨범 안에서는 그 앨범의 GIF 전부, 하트 목록에서는 하트 한 GIF */
  const playable = () => (view.kind === 'fav' && view.page !== 'trash' ? filtered() : view.page === 'folder' ? S.items.filter(it => (it.folder || '') === view.folder) : []).filter(it => it.kind === 'image');
  const showSec = () => (S && S.cfg.show) || 4;   // 슬라이드쇼에서 사진 한 장을 보여 주는 시간(초)
  function render() {
    if (!S) return;
    const albums = view.page === 'albums', sel = !!view.sel || view.page === 'trash';
    const trash = view.page === 'trash';
    if (trash && !view.sel) view.sel = new Set();   // 휴지통은 언제나 고르는 상태
    if (view.page === 'folder' && !folders().includes(view.folder)) { view.page = 'albums'; view.folder = ''; }
    // 위쪽 제목
    $('title').textContent = sel ? (view.sel.size ? `${view.sel.size}개 선택됨` : trash ? '휴지통' : '항목 선택') : albums ? '앨범' : view.page === 'folder' ? view.folder : '보관함';
    $('bBack').hidden = !trash && (sel || view.page !== 'folder');
    $('selAll').hidden = !sel;
    $('bAlbumMore').hidden = sel || view.page !== 'folder';
    $('bSelect').hidden = albums || trash;
    $('bSelect').textContent = sel ? '취소' : '선택';
    $('bMenu').hidden = sel;
    $('tabs').hidden = albums || trash;
    for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.k === view.kind);
    for (const b of $('tabbar').children) b.classList.toggle('on', b.dataset.p === (view.page === 'folder' ? 'albums' : view.page));
    $('tabbar').hidden = sel;
    setTimeout(fitAlbum, 0);
    $('selBar').hidden = !sel || trash; $('trashBar').hidden = !trash;
    $('bAdd').hidden = sel || albums;
    const pl = !albums && !sel ? playable() : [], gifs = pl.filter(isGif).length, pics = pl.length - gifs;
    bkNote();
    const only = loose(), rest = S.items.filter(it => !it.folder).length;
    $('sort').hidden = view.page !== 'all' || view.kind === 'fav' || sel || rest === S.items.length;
    $('sortAll').classList.toggle('on', !only); $('sortLoose').classList.toggle('on', only); $('sortLoose').textContent = `앨범에 안 넣은 것 ${rest}`;
    $('bMix').hidden = pl.length < 3;
    $('bPlay').hidden = !gifs && pics < 2;
    $('bPlayText').textContent = !pl.length ? '' : !pics ? `GIF ${gifs}개 이어보기` : !gifs ? `슬라이드쇼 ${pics}장` : '슬라이드쇼 · GIF';
    $('grid').hidden = albums; $('albums').hidden = !albums;
    io.disconnect();
    if (albums) {
      renderAlbums();
      $('sub').textContent = ''; $('empty').hidden = true; jumpUpdate();
      return;
    }
    const list = filtered(), kids = [];
    let last = '';
    for (const it of list) {   // 날짜가 바뀔 때마다 날짜 줄을 넣는다
      const d = trash ? `${dayLabel(it.del)} 지움 · ${Math.max(1, Math.ceil((it.del + KEEP - Date.now()) / 86400000))}일 남음` : dayLabel(it.added);
      if (d !== last) { kids.push(h('div', { class: 'day', text: d })); last = d; }
      kids.push(tile(it));
    }
    $('grid').replaceChildren(...kids);
    $('grid').classList.toggle('selecting', sel);
    const nImg = list.filter(i => i.kind === 'image').length, nVid = list.filter(i => i.kind === 'video').length;
    $('sub').textContent = trash ? '30일이 지나면 저절로 사라집니다' : sel || !list.length ? '' : [nImg && `사진 ${nImg}`, nVid && `영상 ${nVid}`, list.length - nImg - nVid && `기타 ${list.length - nImg - nVid}`].filter(Boolean).join(' · ');
    $('empty').hidden = list.length > 0;
    $('empty').replaceChildren(h('b', { text: trash ? '휴지통이 비었습니다' : view.kind === 'fav' ? '하트 한 것이 없습니다' : view.page === 'folder' ? '빈 앨범' : only ? '남은 것이 없습니다' : '아직 아무것도 없습니다' }),
      trash ? '' : view.kind === 'fav' ? '사진을 크게 연 다음 아래의 하트를 누르면 여기에 모입니다.' : view.page === 'folder' ? '보관함에서 "선택" → "앨범에 넣기"로 넣거나, 아래 + 로 바로 넣으세요.' : only ? '여기 있던 것은 모두 앨범에 들어 있습니다. "전체"를 누르면 다 보입니다.' : '아래 + 단추로 넣어 보세요.');
    updateSelBar();
    jumpUpdate();
  }
  /* 위·아래 막대가 덮는 만큼 목록에 여백을 준다. 재는 것은 큰 제목이 보이는 상태로. */
  const cols = () => { const c = (S && S.cfg.cols) || 3; return Math.max(c, Math.round(c * $('grid').clientWidth / 430)); };
  function fitAlbum() {
    if (!S || $('album').hidden) return;
    const a = $('album');
    a.classList.remove('sc');
    a.style.setProperty('--ht', $('head').offsetHeight + 'px');
    a.style.setProperty('--ft', (view.page === 'trash' ? $('trashBar') : view.sel ? $('selBar') : $('tabbar')).offsetHeight + 'px');
    $('grid').style.setProperty('--cols', cols());
    onAlbumScroll(); jumpUpdate();
  }
  function onAlbumScroll() {
    const el = $('grid').hidden ? $('albums') : $('grid');
    $('album').classList.toggle('sc', el.scrollTop > 36);
    $('mini').textContent = view.sel || $('grid').hidden ? $('title').textContent : dayAt(el.scrollTop + $('head').offsetHeight) || $('title').textContent;
  }
  for (const id of ['grid', 'albums']) $(id).addEventListener('scroll', onAlbumScroll, { passive: true });
  /* 두 손가락으로 벌리면 칸이 커지고 오므리면 작아진다(한 줄에 2·3·5·7칸). 손가락 사이에 있던 사진은 제자리에 둔다. */
  {
    const g = $('grid'), STEPS = [2, 3, 5, 7]; let p = null;
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    g.addEventListener('touchstart', e => { p = e.touches.length === 2 ? { d: dist(e.touches) } : null; }, { passive: true });
    g.addEventListener('touchmove', e => {
      if (!p || e.touches.length !== 2 || !S) return;
      e.preventDefault();
      const k = dist(e.touches) / p.d;
      if (k > .72 && k < 1.35) return;
      const now = STEPS.indexOf(S.cfg.cols || 3), n = Math.max(0, Math.min(STEPS.length - 1, now + (k > 1 ? -1 : 1)));
      p.d = dist(e.touches);
      if (n !== now) setCols(STEPS[n], (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
    }, { passive: false });
    g.addEventListener('touchend', () => { p = null; }, { passive: true });
  }
  function setCols(n, x, y) {
    const g = $('grid'), at = document.elementFromPoint(x, y), t = at && at.closest('#grid .tile'), top = t && t.getBoundingClientRect().top;
    S.cfg.cols = n; saveCfg().catch(() => {});
    g.style.setProperty('--cols', cols());
    if (t) g.scrollTop += t.getBoundingClientRect().top - top;
    jumpUpdate(); onAlbumScroll();
  }
  function updateSelBar() {
    if (!view.sel) return;
    const n = view.sel.size;
    $('title').textContent = $('mini').textContent = n ? `${n}개 선택됨` : view.page === 'trash' ? '휴지통' : '항목 선택';
    for (const id of ['trBack', 'trGone', 'selSave', 'selMove', 'selPlay', 'selScan', 'selDel']) $(id).disabled = !n;
    const all = filtered().length;
    $('selAll').textContent = n && n === all ? '선택 해제' : '모두 선택';
  }
  $('tabs').onclick = e => {
    const k = e.target.dataset.k; if (!k) return;
    view.kind = k;
    if (view.sel) view.sel = new Set();   // 안 보이는 칸이 골라진 채 남아 함께 지워지지 않게
    render(); $('grid').scrollTop = 0;
  };
  for (const [id, on] of [['sortAll', false], ['sortLoose', true]]) $(id).onclick = () => { if (!S || view.sel) return; S.cfg.loose = on; saveCfg().catch(() => {}); render(); $('grid').scrollTop = 0; };
  $('tabbar').onclick = e => {
    const b = e.target.closest('button'); if (!b || !S) return;
    view.page = b.dataset.p; view.folder = ''; view.sel = null; render();
    $('grid').scrollTop = 0; $('albums').scrollTop = 0;
  };
  $('bBack').onclick = () => { view.page = 'albums'; view.folder = ''; view.sel = null; render(); };
  $('albums').onclick = async e => {
    const b = e.target.closest('.alb'); if (!b || !S) return;
    if (b.dataset.act === 'trash') { view.page = 'trash'; view.sel = new Set(); render(); $('grid').scrollTop = 0; return; }
    if (b.dataset.act === 'new') {
      const name = await newAlbum(); if (!name) return;
      view.page = 'folder'; view.folder = name; view.kind = 'all'; render();
      return;
    }
    view.page = 'folder'; view.folder = b.dataset.name; view.kind = 'all'; render(); $('grid').scrollTop = 0;
  };
  async function newAlbum() {
    const me = S;
    const r = await dlg({ title: '새 앨범', text: '앨범 이름을 정해 주세요.', ok: '만들기', fields: [{ key: 'n', label: '예: 토익 문법', value: '' }] });
    if (!r || S !== me) return null;
    const name = r.n.trim().slice(0, 40);
    if (!name) return null;
    await addAlbumName(name);
    return name;
  }
  /* 앨범 안에서 … 단추: 이름 바꾸기, 앨범 지우기(사진은 보관함에 남음) */
  $('bAlbumMore').onclick = () => {
    if (!S || view.page !== 'folder') return;
    const old = view.folder;
    sheet(old, [
      ['이름 바꾸기', async () => {
        const me = S;
        const r = await dlg({ title: '앨범 이름 바꾸기', ok: '바꾸기', fields: [{ key: 'n', label: '새 이름', value: old }] });
        if (!r || S !== me) return;
        const name = r.n.trim().slice(0, 40);
        if (!name || name === old) return;
        if (folders().includes(name)) {
          const n = me.items.filter(i => i.folder === old).length, m = me.items.filter(i => i.folder === name).length;
          if (!await dlg({ title: `"${name}" 앨범이 이미 있습니다`, text: `두 앨범을 하나로 합칠까요? "${old}"의 ${n}개가 "${name}"의 ${m}개와 섞입니다. 합치면 다시 저절로 나눌 수 없습니다.`, ok: '합치기', cancel: '그만두기' }) || S !== me) return;
        }
        me.cfg.albums = [...new Set([...(me.cfg.albums || []).filter(a => a !== old), name])]; await saveCfg(me);
        for (const it of me.items) if (it.folder === old) { it.folder = name; await saveMeta(it, me); }
        if (S !== me) return;
        view.folder = name; render();
      }],
      ['앨범 지우기 (안의 사진은 보관함에 남음)', async () => {
        const me = S;
        if (!await dlg({ title: `"${old}" 앨범을 지울까요?`, text: '앨범만 없어지고, 안에 있던 사진·영상은 보관함에 그대로 남습니다.', ok: '앨범 지우기' }) || S !== me) return;
        for (const it of me.items) if (it.folder === old) { it.folder = ''; await saveMeta(it, me); }
        me.cfg.albums = (me.cfg.albums || []).filter(a => a !== old); await saveCfg(me);
        if (S !== me) return;
        view.page = 'albums'; view.folder = ''; render();
      }, 'danger']
    ]);
  };

  /* 오른쪽 빠른 이동 손잡이: 화면을 밀면 나타나고, 잡고 끌면 빠르게 넘어가며 날짜를 보여 준다. */
  let jDrag = null, jHide = 0;
  const KNOB = 46;
  function dayAt(y) {
    let lab = '';
    for (const d of $('grid').querySelectorAll('.day')) { if (d.offsetTop <= y + 8) lab = d.textContent; else break; }
    return lab;
  }
  function placeKnob() {
    const g = $('grid'), H = $('jump').clientHeight - KNOB, max = g.scrollHeight - g.clientHeight;
    const y = max > 0 ? g.scrollTop / max * H : 0;
    $('jumpKnob').style.top = y + 'px';
    $('jumpTip').style.top = y + KNOB / 2 + 'px';
    if (jDrag) $('jumpTip').textContent = dayAt(g.scrollTop + $('head').offsetHeight);
  }
  function jumpUpdate() {
    const g = $('grid'), jp = $('jump');
    const can = !!S && !$('album').hidden && !g.hidden && g.scrollHeight > g.clientHeight * 2;
    jp.hidden = !can;
    if (!can) return;
    const a = $('album').style, ht = parseFloat(a.getPropertyValue('--ht')) || 0, ft = parseFloat(a.getPropertyValue('--ft')) || 0;
    jp.style.top = ht + 6 + 'px';
    jp.style.height = Math.max(KNOB + 20, g.clientHeight - ht - ft - 20) + 'px';
    placeKnob();
  }
  $('grid').addEventListener('scroll', () => {
    if ($('jump').hidden) return;
    $('jump').classList.add('show');
    placeKnob();
    clearTimeout(jHide);
    jHide = setTimeout(() => { if (!jDrag) $('jump').classList.remove('show'); }, 1500);
  }, { passive: true });
  addEventListener('resize', () => { if (S) fitAlbum(); });
  {
    const knob = $('jumpKnob'), g = $('grid');
    knob.addEventListener('pointerdown', e => {
      if (!$('jump').classList.contains('show')) return;
      e.preventDefault();
      jDrag = { id: e.pointerId, y0: e.clientY, k0: parseFloat(knob.style.top) || 0 };
      try { knob.setPointerCapture(e.pointerId); } catch { /* 없어도 된다 */ }
      $('jumpTip').textContent = dayAt(g.scrollTop + $('head').offsetHeight);
      $('jumpTip').hidden = false;
    });
    knob.addEventListener('pointermove', e => {
      if (!jDrag || e.pointerId !== jDrag.id) return;
      const H = $('jump').clientHeight - KNOB;
      const y = Math.max(0, Math.min(H, jDrag.k0 + e.clientY - jDrag.y0));
      g.scrollTop = H > 0 ? y / H * (g.scrollHeight - g.clientHeight) : 0;
    });
    const end = e => {
      if (!jDrag || e.pointerId !== jDrag.id) return;
      jDrag = null; $('jumpTip').hidden = true;
      clearTimeout(jHide);
      jHide = setTimeout(() => { if (!jDrag) $('jump').classList.remove('show'); }, 1500);
    };
    knob.addEventListener('pointerup', end);
    knob.addEventListener('pointercancel', end);
  }
  $('bSelect').onclick = () => { view.sel = view.sel ? null : new Set(); render(); };
  $('selAll').onclick = () => {
    if (!view.sel) return;
    const ids = filtered().map(i => i.id);
    view.sel = view.sel.size === ids.length ? new Set() : new Set(ids);
    for (const el of $('grid').querySelectorAll('.tile')) el.classList.toggle('on', view.sel.has(el.dataset.id));
    updateSelBar();
  };
  let dragged = false;
  $('grid').onclick = e => {
    if (dragged) { dragged = false; return; }
    const t = e.target.closest('.tile'); if (!t || !S) return;
    if (!view.sel) return openViewer(t.dataset.id);
    const id = t.dataset.id;
    view.sel.has(id) ? view.sel.delete(id) : view.sel.add(id);
    t.classList.toggle('on');
    updateSelBar();
  };
  /* 선택 중에 손가락을 옆으로 밀기 시작하면 쓸어서 고르기. 위아래로 밀기 시작하면 평소처럼 화면이 넘어간다.
     처음 누른 칸이 안 골라져 있었으면 지나간 칸을 고르고, 골라져 있었으면 지나간 칸을 뺀다.
     손가락이 위·아래 끝에 가까이 가면 저절로 넘어간다. */
  {
    const g = $('grid');
    let d = null, raf = 0;
    const tileAt = (x, y) => { const e = document.elementFromPoint(x, y); return e && e.closest ? e.closest('#grid .tile') : null; };
    function paint() {
      const r = g.getBoundingClientRect();
      const t = tileAt(Math.max(r.left + 2, Math.min(d.x, r.right - 2)), Math.max(r.top + $('head').offsetHeight + 2, Math.min(d.y, d.bottom - 2)));
      if (!t) return;
      const a = d.ids.indexOf(d.start), b = d.ids.indexOf(t.dataset.id);
      if (a < 0 || b < 0 || b === d.cur) return;
      d.cur = b;
      const s = new Set(d.base);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) { if (d.add) s.add(d.ids[i]); else s.delete(d.ids[i]); }
      view.sel = s;
      for (const el of g.querySelectorAll('.tile')) el.classList.toggle('on', s.has(el.dataset.id));
      updateSelBar();
    }
    function auto() {
      raf = 0;
      if (!d || !d.on) return;
      const top = g.getBoundingClientRect().top + $('head').offsetHeight, zone = 70;
      let v = 0;
      if (d.y < top + zone) v = -Math.min(24, Math.ceil((top + zone - d.y) / 3));
      else if (d.y > d.bottom - zone) v = Math.min(24, Math.ceil((d.y - d.bottom + zone) / 3));
      if (v) { const before = g.scrollTop; g.scrollTop += v; if (g.scrollTop !== before) paint(); }
      raf = requestAnimationFrame(auto);
    }
    g.addEventListener('pointerdown', e => {
      dragged = false;
      if (!view.sel || !S || e.button > 0) return;
      const t = e.target.closest('.tile'); if (!t) return;
      d = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, start: t.dataset.id, on: false, mouse: e.pointerType === 'mouse', cur: -1 };
    });
    g.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      d.x = e.clientX; d.y = e.clientY;
      if (!d.on) {
        const dx = Math.abs(d.x - d.x0), dy = Math.abs(d.y - d.y0);
        if (dx < 8 && dy < 8) return;
        if (!d.mouse && dy > dx) { d = null; return; }   // 위아래로 밀면 화면 넘기기
        d.on = true; dragged = true;
        d.add = !view.sel.has(d.start);
        d.base = new Set(view.sel);
        d.ids = filtered().map(x => x.id);
        const sb = $(view.page === 'trash' ? 'trashBar' : 'selBar').getBoundingClientRect();
        d.bottom = Math.min(g.getBoundingClientRect().bottom, sb.height ? sb.top : Infinity);
        try { g.setPointerCapture(d.id); } catch { /* 없어도 된다 */ }
        raf = requestAnimationFrame(auto);
      }
      paint();
    });
    const end = e => { if (d && e.pointerId === d.id) { if (raf) cancelAnimationFrame(raf); raf = 0; d = null; } };
    g.addEventListener('pointerup', end);
    g.addEventListener('pointercancel', end);
    g.addEventListener('touchmove', e => { if (d && d.on) e.preventDefault(); }, { passive: false });
  }
  // me: 작업을 시작할 때의 보관함. 도중에 잠겨도 그 보관함 열쇠로 끝까지 저장해서 반쯤 바뀐 채 남지 않게 한다.
  const saveMeta = (it, me = S) => { const { id, ...m } = it; return Store.updateMeta(me.key, id, m); };
  async function saveCfg(me = S) {
    if (!me.cfgId) me.cfgId = Store.newId();
    const { id, ...m } = me.cfg;
    await Store.putMeta(me.key, me.cfgId, { ...m, kind: 'cfg' });
  }
  /* 휴지통: 지우면 30일 동안 정보에 지운 때(del)만 적어 두고, 원본은 그대로 둔다. 되살리면 있던 앨범으로 돌아간다. */
  const KEEP = 30 * 86400000;
  async function moveTrash(ids, back) {   // 돌려주는 값: 정말로 옮긴 수
    const me = S, want = new Set(ids), from = back ? me.trash : me.items, its = from.filter(it => want.has(it.id)), done = new Set(), now = Date.now();
    const work = async () => {
      for (const it of its) {
        if (its.length > 10) setProg(`${back ? '되살리는' : '지우는'} 중 ${done.size + 1} / ${its.length}`, done.size / its.length);
        const old = it.del;
        try { if (back) delete it.del; else it.del = now; await saveMeta(it, me); done.add(it); }
        catch { if (old) it.del = old; else delete it.del; break; }
      }
    };
    if (its.length > 10) await withJob(work); else await work();
    if (back) { me.trash = me.trash.filter(it => !done.has(it)); me.items = [...me.items, ...done].sort((a, b) => b.added - a.added); }
    else { me.items = me.items.filter(it => !done.has(it)); me.trash = [...done, ...me.trash]; }
    return done.size;
  }
  $('trBack').onclick = async () => {
    if (!S || job || !view.sel || !view.sel.size) return;
    const me = S, ids = [...view.sel], n = await moveTrash(ids, true);
    if (S !== me) return;
    view.sel = null; if (!me.trash.length) view.page = 'albums';
    render(); toast(n < ids.length ? `${ids.length}개 중 ${n}개만 되살렸습니다. 다시 해 주세요` : `${n}개를 되살렸습니다`);
  };
  $('trGone').onclick = async () => {
    if (!S || job || !view.sel || !view.sel.size) return;
    const me = S, ids = [...view.sel];
    if (!await dlg({ title: `${ids.length}개를 완전히 지울까요?`, text: '이번에는 되살릴 수 없습니다.', ok: '완전히 지우기' }) || S !== me) return;
    const n = await removeItems(ids);
    if (S !== me) return;
    view.sel = null; if (!me.trash.length) view.page = 'albums';
    render();
    if (n < ids.length) delFailed(n, ids.length);
  };
  /* 완전히 지우기(휴지통에서만 부른다) */
  async function removeItems(ids, me = S) {
    let n = 0;   // 돌려주는 값: 정말로 지운 수
    try {
      for (const id of ids) {
        await Store.removeItem(id); n++;
        const u = me.urls.get(id); if (u) { URL.revokeObjectURL(u); me.urls.delete(id); }
        me.trash = me.trash.filter(x => x.id !== id);
      }
    } catch { /* 부른 쪽에서 센 수로 알린다 */ }
    return n;
  }
  const TRASH_TEXT = '30일 동안 휴지통(앨범 화면 맨 아래)에 있어서 되살릴 수 있습니다. 저장 공간을 바로 비우려면 휴지통에서 완전히 지우세요.';
  const delFailed = (n, all) => dlg({ title: '다 지우지 못했습니다', text: `${all}개 중 ${n}개만 지웠습니다. 남은 것은 그대로 있으니 다시 지워 주세요.`, cancel: null });
  /* 앨범 고르기 창: 앨범마다 표지와 개수를 보여 주고, 한 번 누르면 끝. 맨 위에 "새 앨범". 돌려주는 값: 앨범 이름, ''(앨범에서 빼기), null(취소) */
  function askFolder(now) {
    return new Promise(res => {
      const me = S, p = h('div', { class: 'panel' }, h('h2', { text: '어느 앨범에 넣을까요?' }));
      const done = v => { closeSheet(); res(v); };
      p.append(h('button', { type: 'button', class: 'act', onclick: async () => { closeSheet(); res(await newAlbum()); } },
        h('span', { class: 'ph' }, SVG(ICON_PLUS)), h('span', { class: 'tx', text: '새 앨범 만들기' })));
      for (const f of folders()) {
        const its = me.items.filter(i => (i.folder || '') === f), cover = its.find(i => i.kind === 'image' || i.kind === 'video');
        const pic = cover ? h('img', { alt: '' }) : h('span', { class: 'ph' }, SVG(ICON_ALBUM));
        if (cover) thumbUrl(me, cover.id).then(u => { if (u) pic.src = u; });
        p.append(h('button', { type: 'button', class: 'act' + (f === now ? ' cur' : ''), onclick: () => done(f) },
          pic, h('span', { class: 'tx' }, f, h('small', { text: its.length + '개' }))));
      }
      if (now) p.append(h('button', { type: 'button', class: 'act danger', text: `"${now}" 앨범에서 빼기`, onclick: () => done('') }));
      p.append(h('button', { type: 'button', class: 'ghost', text: '취소', onclick: () => done(null) }));
      $('sheet').replaceChildren(p); $('sheet').hidden = false;
      $('sheet').onclick = e => { if (e.target === $('sheet')) done(null); };
    });
  }
  $('selMove').onclick = async () => {
    if (!view.sel || !view.sel.size || job) return;
    const me = S, ids = [...view.sel];
    const f = await askFolder(view.page === 'folder' ? view.folder : '');
    if (f === null || S !== me) return;
    if (f) await addAlbumName(f, me);
    const want = new Set(ids), its = me.items.filter(it => want.has(it.id)); let n = 0;
    await withJob(async () => {   // 많으면 진행 창을 띄워, 하는 도중에 다른 것을 누르지 않게 한다
      try { for (const it of its) { if (its.length > 10) setProg(`앨범에 넣는 중 ${n + 1} / ${its.length}`, n / its.length); await saveMeta({ ...it, folder: f }, me); it.folder = f; n++; } } catch { /* 아래에서 알린다 */ }
    });
    if (S !== me) return;
    view.sel = null; render();
    if (n < its.length) return dlg({ title: '다 넣지 못했습니다', text: `${its.length}개 중 ${n}개만 앨범을 바꿨습니다. 다시 해 주세요.`, cancel: null });
    toast(f ? `${ids.length}개를 "${f}" 앨범에 넣었습니다` : `${ids.length}개를 앨범에서 뺐습니다`);
  };
  $('selDel').onclick = async () => {
    if (!view.sel || !view.sel.size) return;
    const me = S, ids = [...view.sel];
    if (!await dlg({ title: `${ids.length}개를 지울까요?`, text: TRASH_TEXT, ok: '지우기' }) || S !== me || job) return;
    const n = await moveTrash(ids);
    if (S !== me) return;
    view.sel = null; render();
    if (n < ids.length) delFailed(n, ids.length); else toast(`${n}개를 휴지통으로 옮겼습니다`);
  };
  /* 고른 사진·영상을 한꺼번에 풀어서 아이폰 공유 창으로 넘긴다. 공유 창에서 "이미지 저장"을 누르면 사진첩에 들어간다.
     푸는 데 시간이 걸리면 공유 창이 막히므로(누른 직후에만 열 수 있음), 다 푼 다음 단추를 한 번 더 누르게 한다. */
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/heic': 'heic', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
  const fileName = it => { if (it.fix) return (it.name || 'calc-' + it.id.slice(0, 8)).replace(/\.\w{2,5}$/, '') + '.jpg'; const n = it.name || ('calc-' + it.id.slice(0, 8)); return /\.\w{2,5}$/.test(n) ? n : n + '.' + (EXT[it.type] || 'bin'); };
  $('selSave').onclick = () => {
    if (!view.sel || !view.sel.size || job || !S) return;
    const its = S.items.filter(it => view.sel.has(it.id) && (it.kind === 'image' || it.kind === 'video'));
    if (!its.length) return dlg({ title: '사진이나 영상을 골라 주세요', text: '메모와 파일은 사진첩에 넣을 수 없습니다.', cancel: null });
    sendToPhotos(its, view.sel.size - its.length, true);
  };
  async function sendToPhotos(its, skipped, fromSel) {
    if (job || !S) return;
    const me = S;
    const total = its.reduce((a, it) => a + (it.size || 0), 0);
    if (total > 1.5 * 1073741824) return dlg({ title: '한 번에 보내기에는 너무 큽니다', text: `고른 것이 ${sizeText(total)}입니다. 1.5GB보다 적게 나눠서 골라 주세요.`, cancel: null });
    let files = null;
    await withJob(async j => {
      const out = [];
      try {
        for (let n = 0; n < its.length && !j.stop; n++) {
          setProg(`${its.length}개 중 ${n + 1}번째를 꺼내는 중`, 0);
          const b = await readOut(me, its[n], p => setProg(null, p), () => j.stop);
          out.push(new File([b], fileName(its[n]), { type: its[n].fix ? b.type : its[n].type || b.type }));
        }
        if (!j.stop) files = out;
      } catch { /* 그만두었거나 못 읽음 */ }
    });
    if (!files || S !== me) return;
    const go = await dlg({
      title: files.length > 1 ? `${files.length}개 준비 완료` : '준비 완료', ok: '사진첩에 저장',
      text: '"사진첩에 저장"을 누르면 아이폰 공유 창이 뜹니다. 거기서 "이미지 저장"(영상이 섞여 있으면 "○개 항목 저장")을 누르세요.\n\n' +
        '사진첩에 들어간 것은 암호가 풀린 상태라 누구나 볼 수 있습니다. 이 보관함 안의 것은 그대로 남습니다.' +
        (skipped ? `\n\n메모·파일 ${skipped}개는 뺐습니다.` : '')
    });
    if (!go || S !== me) return;
    const finish = () => { if (fromSel) { view.sel = null; render(); } };
    if (touch && navigator.canShare && navigator.canShare({ files })) {
      picker = true;
      try { await navigator.share({ files }); finish(); }
      catch (e) { if (e.name !== 'AbortError') await dlg({ title: '공유 창을 열지 못했습니다', text: '한 번에 너무 많이 골랐을 수 있습니다. 개수를 줄여서 다시 해 주세요.', cancel: null }); }
      finally { shareDone(); }
    } else {
      for (const f of files) await save(f, f.name);   // 컴퓨터에서는 파일로 내려받는다
      finish();
    }
  }
  /* 잠깐 떴다 사라지는 알림 */
  let toastT = 0;
  function toast(text) {
    let t = $('toast');
    if (!t) { t = h('div', { id: 'toast' }); document.body.append(t); }
    t.textContent = text; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
  }

  /* ================= 넣기 ================= */
  $('bAdd').onclick = () => sheet('무엇을 넣을까요?', [
    ['소리 없이 사진 · 영상 찍기', openCam],
    ['사진 찍기 (화질 좋음, 찰칵 소리 남)', () => openPicker('inPhoto')],
    ['영상 찍기 (시작·끝 소리 남)', () => openPicker('inVideo')],
    ['사진첩에서 가져오기', () => openPicker('inPick')],
    ['파일 앱에서 가져오기', () => openPicker('inFile')],
    ['메모 쓰기', () => editNote(null)]
  ]);
  /* 공유 창·카메라 여는 동안에는 잠그지 않는데, 그 사이에 앱을 나갔으면 끝나는 즉시 잠근다. */
  function shareDone() { picker = shooting = false; lastTouch = Date.now(); if (document.hidden) lock(); }
  function openPicker(id) { picker = true; shooting = id === 'inPhoto' || id === 'inVideo'; $(id).click(); }
  for (const id of ['inPhoto', 'inVideo', 'inPick', 'inFile', 'inRestore']) {
    $(id).addEventListener('cancel', () => { picker = shooting = false; });
    $(id).addEventListener('change', e => {
      const files = [...e.target.files];
      e.target.value = ''; picker = shooting = false; lastTouch = Date.now();
      if (!files.length) return;
      if (id === 'inRestore') doRestore(files);
      else importFiles(files, id === 'inPick' || id === 'inFile');
    });
  }
  function setProg(text, p) {
    if (text !== null) $('progText').textContent = text;
    $('progBar').value = p;
    $('prog').hidden = hasVault && !S;   // 잠긴 뒤에는 계산기 위에 띄우지 않는다
  }
  $('progStop').onclick = () => { if (job) job.stop = true; };
  async function withJob(fn) {
    const j = job = { stop: false };
    let wl = null;
    try { if (navigator.wakeLock) wl = await navigator.wakeLock.request('screen'); } catch { /* 없어도 된다 */ }
    j.awake = !!wl;
    try { return await fn(j); }
    finally { job = null; $('prog').hidden = true; if (wl) wl.release().catch(() => {}); if (!S) setTimeout(maybeReload, 0); }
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
  /* GIF에서 첫 장면만 떼어 낸다. 10MB짜리를 100개 넣어도 그림 기능에는 하나에 수백 KB씩만 넘어간다. */
  async function gifFirstFrame(blob) {
    for (let take = 1 << 20; ; take *= 4) {
      const u = new Uint8Array(await blob.slice(0, take).arrayBuffer());
      if (u.length < 13 || u[0] !== 71 || u[1] !== 73 || u[2] !== 70) return blob;
      let p = 13 + (u[10] & 0x80 ? 3 << ((u[10] & 7) + 1) : 0), end = 0;
      const skip = () => { while (p < u.length && u[p]) p += u[p] + 1; p++; };
      while (p < u.length) {
        if (u[p] === 0x21) { p += 2; skip(); }
        else if (u[p] === 0x2C) { const f = u[p + 9]; p += 11 + (f & 0x80 ? 3 << ((f & 7) + 1) : 0); skip(); if (p <= u.length) end = p; break; }
        else break;
      }
      if (end) return new Blob([u.subarray(0, end), new Uint8Array([0x3B])], { type: 'image/gif' });
      if (take >= blob.size) return blob;
    }
  }
  /* GIF가 한 바퀴 도는 데 걸리는 시간(ms). 움직이지 않는 그림이면 0. 0.01초 이하로 적힌 장면은 아이폰이 0.1초로 보여 준다. */
  async function gifLength(blob) {
    const u = new Uint8Array(await blob.arrayBuffer());
    if (u.length < 13 || u[0] !== 71 || u[1] !== 73 || u[2] !== 70) return 0;
    let p = 13 + (u[10] & 0x80 ? 3 << ((u[10] & 7) + 1) : 0), ms = 0, n = 0, d = 0;
    const skip = () => { while (p < u.length && u[p]) p += u[p] + 1; p++; };
    while (p < u.length) {
      if (u[p] === 0x21) { if (u[p + 1] === 0xF9) d = (u[p + 4] | u[p + 5] << 8) * 10; p += 2; skip(); }
      else if (u[p] === 0x2C) { const f = u[p + 9]; p += 11 + (f & 0x80 ? 3 << ((f & 7) + 1) : 0); skip(); ms += d <= 10 ? 100 : d; n++; d = 0; }
      else break;
    }
    return n > 1 ? ms : 0;
  }
  /* 다 쓴 그림은 바로 놓아 준다(큰 사진은 한 장을 펼치면 수십 MB). */
  async function thumbImage(f) {
    const gif = /gif/i.test(f.type || '') || /\.gif$/i.test(f.name || '');
    const u = URL.createObjectURL(gif ? await gifFirstFrame(f) : f), img = new Image();
    try {
      img.src = u; await img.decode();
      return { bytes: await shrink(img, img.naturalWidth, img.naturalHeight), extra: { w: img.naturalWidth, h: img.naturalHeight } };
    } finally { img.removeAttribute('src'); URL.revokeObjectURL(u); }
  }
  const thumbVideo = f => thumbVideoUrl(URL.createObjectURL(f), true, 7000);
  function thumbVideoUrl(u, revoke, wait) {
    return new Promise(res => {
      const v = document.createElement('video');
      let done = false;
      const dur = () => isFinite(v.duration) ? v.duration : 0;
      const end = r => { if (done) return; done = true; clearTimeout(t); v.removeAttribute('src'); v.load(); if (revoke) URL.revokeObjectURL(u); res(r); };
      const t = setTimeout(() => end({ bytes: null, extra: { dur: dur() } }), wait);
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
  const fileKey = (name, size) => (name || '') + '|' + size;
  const kindOf = f => {
    if (f.type.startsWith('image/')) return 'image';
    if (f.type.startsWith('video/')) return 'video';
    if (/\.(mov|mp4|m4v|3gp|hevc)$/i.test(f.name || '')) return 'video';      // 종류가 비어서 오는 경우
    if (/\.(jpe?g|png|gif|heic|heif|webp|dng|tiff?|avif)$/i.test(f.name || '')) return 'image';
    return 'file';
  };
  /* ----- 여러 개 가져오기 (2026-12-25 v17 에서 새로 짬) -----
     원칙: 1) 원본을 먼저 저장하고 작은 그림은 그다음. 작은 그림을 만들다 앱이 꺼져도 원본은 이미 들어 있다.
           2) 조각 수를 저장소에서 세어 확인한 것만 "들어감"으로 친다(Store.commitItem).
           3) 무엇이 안 들어갔는지 이름을 반드시 보여 준다. 잠기거나 앱이 꺼져도 다음에 열 때 보여 준다(Store.putRun).
           4) 어떤 파일도 영영 건너뛰지 않는다.
     run.st 는 파일마다 한 글자: '.' 아직  'o' 새로 들어감  'd' 이미 있음  'x' 안 들어감 */
  let importing = null, dropped = 0;   // dropped: 고르는 사이에 잠겨서 버려진 개수
  const WHY = {
    EmptyFile: '아이폰이 내용 없는 빈 파일을 넘겨줌', ShortRead: '내용을 끝까지 읽지 못함', NotReadableError: '아이폰이 파일을 읽지 못하게 함',
    NotFoundError: '아이폰이 파일을 치워 버림', StallError: '45초 동안 읽히지 않음', MissingPart: '저장한 조각이 모자람', QuotaExceededError: '저장 공간 부족'
  };
  const whyOf = e => WHY[e && e.name] || `저장 오류 ${(e && e.name) || ''}`.trim();
  /* p 가 끝나기를 기다리되, 멈추라고 하거나(j.stop) 45초 동안 진행이 없으면 기다림을 그만둔다.
     예전에는 멈춘 파일 앞에서 "그만두기"를 누르면 영영 끝나지 않아서, 그 뒤로 가져오기가 전부 말없이 안 됐다. */
  function untilStuck(p, j, beat, ms) {
    return new Promise((ok, no) => {
      const t = setInterval(() => {
        if (j.stop) { clearInterval(t); no(new DOMException('중단', 'AbortError')); }
        else if (Date.now() - beat.at > ms) { clearInterval(t); beat.stuck = true; no(Object.assign(new Error('멈춤'), { name: 'StallError' })); }
      }, 300);
      p.then(v => { clearInterval(t); ok(v); }, e => { clearInterval(t); no(e); });
    });
  }
  function importFiles(files, fromLibrary) {
    if (!S) { dropped = files.length; return; }   // 계산기 위에 창을 띄우지 않고, 다음에 열 때 알린다
    if (job) return dlg({ title: '아직 다른 작업을 하는 중입니다', text: '끝난 다음에 다시 골라 주세요. 방금 고른 것은 넣지 않았습니다.', cancel: null });
    importing = importRun(files, fromLibrary).finally(() => { importing = null; maybeReload(); });
    return importing;
  }
  async function importRun(files, fromLibrary) {
    const me = S, folder = view.folder || '';
    const run = { at: Date.now(), lib: !!fromLibrary, f: files.map(f => [f.name || '', f.size]), st: files.map(() => '.'), why: {}, cur: -1, end: '', awake: true };
    const save = () => Store.putRun(me.key, run).catch(() => {});
    const same = new Map(), twins = new Set();   // twins: 이미 있지만 지금 연 앨범에는 없는 것
    for (const it of me.items) { const k = fileKey(it.name, it.size); if (it.chunks) same.set(k, [...(same.get(k) || []), it]); }
    await save();
    await withJob(async j => {
      run.awake = j.awake;
      for (let n = 0; n < files.length && !j.stop; n++) {
        const f = files[n], k = fileKey(f.name, f.size);
        run.cur = n;
        setProg(`${files.length}개 중 ${n + 1}번째를 넣는 중` + (j.awake ? '' : '\n화면이 꺼지면 멈춥니다. 가끔 화면을 만져 주세요.'), 0);
        const beat = { at: Date.now(), stuck: false };
        try {
          let twin = null;   // 이름·크기가 같아도 내용까지 같을 때만 건너뛴다
          for (const it of same.get(k) || []) if (await untilStuck(Store.sameAs(me.key, it, f), j, beat, 45000)) { twin = it; break; }
          if (twin) { if (folder && (twin.folder || '') !== folder) twins.add(twin); run.st[n] = 'd'; files[n] = null; await save(); continue; }
          const kind = kindOf(f);
          // 아이폰이 사진을 아주 많이 넘길 때 100바이트 남짓한 빈 껍데기를 섞어 주는 일이 있다. 그림으로 안 열리면 넣지 않는다.
          if (kind === 'video' ? f.size < 1024 : kind === 'image' && f.size < 1024 && !await thumbImage(f).catch(() => null)) throw Object.assign(new Error(), { name: 'EmptyFile' });
          const type = f.type || (kind === 'video' ? 'video/quicktime' : kind === 'image' ? 'image/jpeg' : 'application/octet-stream');
          const it = { kind, name: f.name || '', type, added: Date.now(), folder, size: f.size, chunks: Math.ceil(f.size / Store.CHUNK) };
          if (kind !== 'file') it.tt = 1;   // tt: 작은 그림을 만드는 중. 이 표시가 남아 있으면 만들다 앱이 꺼진 것이므로 다시 만들지 않는다.
          const { size, chunks, ...meta } = it;
          beat.at = Date.now();
          const add = Store.addFile(me.key, f, meta, null, p => { beat.at = Date.now(); setProg(null, p); }, () => j.stop || beat.stuck);
          it.id = await untilStuck(add, j, beat, 45000);
          me.items.unshift(it);
          same.set(k, [...(same.get(k) || []), it]);
          run.st[n] = 'o'; delete run.why[n];
          await save();
          if (it.tt) await firstThumb(me, it, f);
        } catch (e) {
          if (e.name === 'AbortError' && j.stop) break;
          if (run.st[n] !== 'o') { run.st[n] = 'x'; run.why[n] = whyOf(e); }
          await save();
          if (e.name === 'QuotaExceededError') { run.end = 'full'; break; }
        }
        files[n] = null;
        await new Promise(r => setTimeout(r, 20));   // 다 쓴 메모리를 정리할 틈
      }
      run.end = run.end || (S !== me ? 'locked' : j.stop ? 'stop' : 'done');
      await save();
    });
    if (S === me) { render(); await importReport(me, run); }
    if (S !== me || !twins.size) return;
    const from = [...new Set([...twins].map(i => i.folder).filter(Boolean))];
    if (!await dlg({ title: `이미 있던 ${twins.size}개도 "${folder}" 앨범에 넣을까요?`, ok: '넣기', cancel: '그대로 두기',
      text: '보관함에 이미 있어서 새로 넣지 않은 사진입니다. 사진은 한 벌만 두고 앨범만 정합니다.' + (from.length ? `\n\n한 사진은 앨범 하나에만 들어갑니다. 지금 있는 앨범(${from.join(', ')})에서는 빠집니다.` : '') }) || S !== me) return;
    let k = 0;
    try { for (const it of twins) { await saveMeta({ ...it, folder }, me); it.folder = folder; k++; } } catch { /* 아래에서 알린다 */ }
    if (S !== me) return;
    render(); toast(k < twins.size ? `${twins.size}개 중 ${k}개만 넣었습니다. 다시 해 주세요` : `${k}개를 "${folder}" 앨범에 넣었습니다`);
  }
  /* 막 저장한 원본의 작은 그림. 실패해도 원본은 이미 안전하다. */
  async function firstThumb(me, it, f) {
    const heavy = it.kind === 'image' ? it.size > 30 * 1048576 || /\.(dng|raw|tiff?|arw|cr2|nef)$/i.test(it.name) : it.size > 150 * 1048576;
    if (heavy) return;
    const late = ms => new Promise((_, no) => setTimeout(() => no(new Error('시간 초과')), ms));
    const r = await Promise.race([it.kind === 'image' ? thumbImage(f) : thumbVideo(f), late(15000)]).catch(() => null);
    if (r && r.bytes) await Store.putThumb(me.key, it.id, r.bytes).catch(() => {});
    if (r) Object.assign(it, r.extra);
    delete it.tt;
    await saveMeta(it, me).catch(() => {});
  }
  /* 가져온 결과. 안 들어간 것은 몇 번째의 어떤 파일인지 전부 보여 준다. */
  async function importReport(me, run) {
    // 저장이 끝난 직후 앱이 꺼져서 표시를 못 남긴 하나: 이번 가져오기 뒤에 생긴 같은 이름·크기의 것이 표시보다 많으면 들어간 것이다
    if (run.st[run.cur] === '.') {
      const k = fileKey(...run.f[run.cur]), inVault = me.items.filter(it => it.added >= run.at && fileKey(it.name, it.size) === k).length;
      if (inVault > run.f.filter((f, i) => run.st[i] === 'o' && fileKey(...f) === k).length) run.st[run.cur] = 'o';
    }
    const n = c => run.st.filter(x => x === c).length, total = run.st.length, left = total - n('o') - n('d');
    const ext = {};
    for (const [name] of run.f) { const e = ((name.match(/\.(\w{1,5})$/) || [, '이름 없음'])[1]).toUpperCase(); ext[e] = (ext[e] || 0) + 1; }
    const lines = [`아이폰이 넘겨준 것 ${total}개 (${Object.entries(ext).map(([k, v]) => `${k} ${v}`).join(' · ')})`,
      `보관함에 들어 있음 ${total - left}개 (새로 ${n('o')} · 이미 있던 것 ${n('d')})`, `안 들어간 것 ${left}개`];
    const why = { stop: '"그만두기"를 눌러서 멈췄습니다.', full: '아이폰 저장 공간이 부족해서 멈췄습니다.',
      locked: '화면이 꺼지거나 다른 앱으로 나가서 잠기는 바람에 멈췄습니다.', '': '앱이 갑자기 꺼져서 멈췄습니다.' }[run.end];
    if (why) lines.push('', why);
    if (run.end === 'locked' && !run.awake) lines.push('이 아이폰에서는 화면이 저절로 꺼지는 것을 앱이 막지 못했습니다. 가져오는 동안만 아이폰 설정 → 디스플레이 및 밝기 → 자동 잠금을 "안 함"으로 바꿔 주세요.');
    if (left) {
      lines.push('', '안 들어간 파일 (원본을 지우지 마세요):');
      run.st.forEach((s, i) => { if (s === '.' || s === 'x') lines.push(`${i + 1}번째  ${run.f[i][0] || '(이름 없음)'}  ${sizeText(run.f[i][1])}  ${run.why[i] || (i !== run.cur ? '차례가 오지 않음' : run.end ? '넣던 중에 멈춤' : '이 파일에서 앱이 꺼짐')}`); });
      lines.push('', '같은 것을 다시 고르면 안 들어간 것만 넣습니다.');
    } else lines.push('', '고르신 개수와 "넘겨준 것"이 같은지 한 번 봐 주세요. 적으면 아이폰이 일부를 빼고 넘겨준 것입니다.');
    if (run.lib && total > left) lines.push('', '사진첩에 있는 원본은 그대로 남아 있습니다. 지우시려면 먼저 "설정 → 보관함 점검"으로 확인해 주세요.');
    const read = await dlg({ title: left ? `${left}개가 안 들어갔습니다` : '전부 들어갔습니다', text: lines.join('\n'), cancel: null });
    if (read) await Store.clearRun().catch(() => {});
  }
  /* 보관함 점검: 저장된 것을 전부 끝까지 풀어 보고, 깨진 것이 있으면 이름을 보여 준다. */
  async function checkVault() {
    const me = S, list = me.items.filter(i => i.chunks), broken = [];
    if (job) return;
    let seen = 0;
    const done = await withJob(async j => {
      for (const it of list) {
        if (j.stop) return false;
        setProg(`${list.length}개 중 ${seen + 1}번째를 확인하는 중`, seen / list.length);
        try { await Store.verify(me.key, it, () => j.stop); } catch (e) { if (e.name === 'AbortError') return false; broken.push(it); }
        seen++;
      }
      return true;
    });
    if (S !== me) return;
    await dlg({
      title: broken.length ? `${broken.length}개가 깨져 있습니다` : done ? '전부 정상입니다' : '점검을 그만두었습니다', cancel: null,
      text: `사진·영상·파일 ${list.length}개 중 ${seen}개를 끝까지 풀어 보았습니다. 정상 ${seen - broken.length}개.` +
        (me.unread ? `\n\n읽지 못한 항목이 ${me.unread}개 있습니다. 앱을 완전히 닫았다 다시 열고 한 번 더 점검해 주세요.` : '') +
        (broken.length ? '\n\n깨진 것:\n' + broken.map(i => `${i.name || '(이름 없음)'}  ${sizeText(i.size)}  ${fullDay(i.added)}`).join('\n') + '\n\n원본이나 백업 파일이 있으면 다시 넣어 주세요.' : '')
    });
  }
  /* ================= 무음 카메라 =================
     시스템 카메라를 쓰지 않고 미리보기 영상에서 직접 뜬다. 그래서 찰칵 소리도, 녹화 시작음도 없다.
     설정은 보관함 설정(S.cfg)에 둔다: camSize(big|light) camRatio(4:3|16:9|1:1) camLook(vivid|raw)
     camQ4k camMic camGrid camTimer camHow camAuto */
  const PHOTO_RES = [[4032, 3024], [3840, 2160], [3264, 2448], [2592, 1944], [1920, 1440]];
  const LIGHT_RES = [1920, 1440];
  /* "기본 카메라처럼"의 대비. 2026-12-25 사용자가 보낸 사진 3쌍(기본 카메라 / 이 앱)의 같은 물체 색을 비교해 정했다:
     대비 1.12 가 가장 가깝고, 채도를 올리면 오히려 멀어졌다. 두 번째 사진 3쌍에서는 밝기가 사진마다 반대로 틀려서
     고정값 대신 찍을 때 고르는 "밝기"(brightOf)를 넣었다.
     v20 을 아이폰에서 써 본 사용자가 이 진한 색이 좋고 "아이폰식"은 너무 밝다고 했다(2026-12-25). 바꾸지 말 것. */
  const LOOK = { c: 1.12 };
  const cam = {
    stream: null, mode: 'photo', facing: 'environment', deviceId: null, label: '', devices: [], zoom: null, z: 1,
    rec: null, grabbing: false, queue: Promise.resolve(), saved: 0, pending: 0, failed: 0,
    canTorch: false, torch: false, count: null, lastId: null, lensKey: '', tok: 0, opening: 0, burst: null, last: '', quiet: false, heavy: 0, again: []
  };
  const camCfg = () => (S && S.cfg) || {};
  const lookOn = () => camCfg().camLook !== 'raw';
  const area = t => { const s = t && t.getSettings ? t.getSettings() : {}; return (s.width || 0) * (s.height || 0); };
  /* heavy: 압축하기 전의 큰 그림을 들고 있는 사진 수(합치는 중인 것 포함). 메모리 때문에 3까지만(합치는 동안은 2까지만. v20 에서 아이폰으로 써 본 만큼).
     압축이 끝난 것은 작으므로 저장을 기다리는 것(pending)은 더 많아도 된다. */
  const MAX_WAIT = 12, full = () => cam.heavy >= (cam.burst ? 2 : 3);
  /* 이보다 잡티가 적으면 합쳐도 차이가 없어서 한 장만 찍는다(0~255 단계의 표준편차) */
  const CLEAN = 1.6;
  let shotNo = 0;
  const stampName = (pre, ext, d) => {
    const p = n => String(n).padStart(2, '0');
    return `${pre}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${++shotNo}.${ext}`;
  };
  /* 아이폰 사파리가 주는 카메라 이름으로 렌즈 종류를 가린다. 예: "후면 초광각 카메라", "Back Telephoto Camera" */
  function lensKind(label) {
    const l = label || '';
    if (/전면|front|facetime|truedepth|user/i.test(l)) return 'front';
    if (/초광각|울트라|ultra/i.test(l)) return 'ultra';
    if (/망원|텔레|tele/i.test(l)) return 'tele';
    if (/듀얼|트리플|dual|triple/i.test(l)) return 'multi';
    if (/후면|back|rear|environment/i.test(l)) return 'wide';
    return 'other';
  }
  function lensSet() {
    const by = k => cam.devices.find(d => lensKind(d.label) === k);
    return { ultra: by('ultra'), wide: by('wide') || by('multi'), tele: by('tele'), front: by('front') };
  }
  /* 저장될 부분(비율에 맞춰 가운데를 자른 부분) */
  function cropOf(vw, vh) {
    const q = { '4:3': 4 / 3, '16:9': 16 / 9, '1:1': 1 }[camCfg().camRatio] || 4 / 3;
    const L = Math.max(vw, vh), Sh = Math.min(vw, vh);
    let l = L, s = Sh;
    if (q > L / Sh + 0.01) s = Math.round(L / q);
    else if (q < L / Sh - 0.01) l = Math.round(Sh * q);
    const w = vw >= vh ? l : s, hh = vw >= vh ? s : l;
    return { sx: (vw - w) >> 1, sy: (vh - hh) >> 1, w, h: hh };
  }
  /* 미리보기 캔버스와, 격자·잘려 나갈 부분을 가리는 틀을 같은 자리에 놓는다.
     video 칸(닫기 줄 아래 ~ 아래 단추 위) 안에서 영상 비율대로 가장 크게, 위쪽에 붙인다. */
  function placeFrame() {
    const v = $('camVideo'), f = $('camFrame'), cv = $('camView');
    if (!v.videoWidth || $('cam').hidden) { f.hidden = true; cv.style.visibility = 'hidden'; return; }
    const cr = cam.mode === 'photo' ? cropOf(v.videoWidth, v.videoHeight) : { sx: 0, sy: 0, w: v.videoWidth, h: v.videoHeight };
    const r = v.getBoundingClientRect(), k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const dw = v.videoWidth * k, dh = v.videoHeight * k;
    const dx = r.left + (r.width - dw) / 2, dy = r.top;
    const s = Math.min(2, devicePixelRatio || 1), pw = Math.max(1, Math.round(dw * s)), ph = Math.max(1, Math.round(dh * s));
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    Object.assign(cv.style, { left: dx + 'px', top: dy + 'px', width: dw + 'px', height: dh + 'px', visibility: 'visible' });
    Object.assign(f.style, { left: dx + cr.sx * k + 'px', top: dy + cr.sy * k + 'px', width: cr.w * k + 'px', height: cr.h * k + 'px' });
    f.classList.toggle('crop', cr.w !== v.videoWidth || cr.h !== v.videoHeight);
    f.classList.toggle('lines', !!camCfg().camGrid);
    f.hidden = false;
  }
  addEventListener('resize', () => { if (!$('cam').hidden) placeFrame(); });
  /* 화면이 그려질 때마다 카메라 장면을 캔버스에 옮겨 그린다. */
  let viewRaf = 0;
  function drawView() {
    viewRaf = 0;
    const v = $('camVideo'), c = $('camView');
    if ($('cam').hidden || !cam.stream) return;
    // 카메라를 막 켰을 때는 영상 크기·방향이 첫 장면이 나온 뒤에야 정해지기도 한다(그래서 옆 여백이 생겼었다).
    // 영상 크기나 화면 칸 크기가 바뀌면 그 자리에서 다시 잰다.
    const key = v.videoWidth + 'x' + v.videoHeight + '@' + v.clientWidth + 'x' + v.clientHeight;
    if (v.videoWidth && key !== cam.placed) { cam.placed = key; placeFrame(); }
    if (v.videoWidth && v.readyState >= 2 && c.width > 1) { try { c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); } catch { /* 다음 장면에 다시 */ } }
    viewRaf = requestAnimationFrame(drawView);
  }
  const startView = () => { if (!viewRaf) viewRaf = requestAnimationFrame(drawView); };
  const stopView = () => { if (viewRaf) cancelAnimationFrame(viewRaf); viewRaf = 0; cam.placed = ''; const c = $('camView'); c.width = c.height = 1; };
  /* 밝기: 아이폰이 장면마다 밝기를 다르게 잡아서, 찍을 때 직접 고를 수 있게 한다. 사진에만 들어간다. */
  const brightOf = () => 1 + (cam.bright || 0) * 0.12;
  function viewFilter() {
    const photo = cam.mode === 'photo', parts = [];
    if (photo && lookOn()) parts.push(`contrast(${LOOK.c})`);
    if (photo && brightOf() !== 1) parts.push(`brightness(${brightOf()})`);
    $('camView').style.filter = parts.join(' ') || 'none';
  }

  /* 렌즈 단추: .5 (초광각) · 1 (기본) · 2 (기본 렌즈 확대) · 3 (망원) */
  function lensChips() {
    if (cam.facing === 'user') return [];
    const L = lensSet(), kind = lensKind(cam.label), chips = [];
    if (L.ultra) chips.push({ t: '.5', dev: L.ultra, z: 1 });
    const base = L.wide || (kind !== 'ultra' && kind !== 'tele' && cam.deviceId ? { deviceId: cam.deviceId, label: cam.label } : null);
    if (base) {
      chips.push({ t: '1', dev: base, z: 1 });
      if (base.deviceId === cam.deviceId && cam.zoom && cam.zoom.max >= 2) chips.push({ t: '2', dev: base, z: 2 });
    }
    if (L.tele) chips.push({ t: '3', dev: L.tele, z: 1 });
    return chips.length > 1 ? chips : [];
  }
  function drawLenses() {
    const chips = lensChips(), busy = !!cam.rec;
    const mine = chips.filter(c => c.dev.deviceId === cam.deviceId);
    const act = mine.filter(c => c.z <= cam.z + 0.05).pop() || mine[0];
    // 고른 단추에는 실제 배율을 보여 준다 (예: 망원 3×, 두 손가락으로 벌리면 1.7×)
    const zt = act ? Math.round((act.t === '.5' ? 0.5 : +act.t) * cam.z / act.z * 10) / 10 : 1;
    const key = chips.map(c => c.t + (c === act ? '*' + zt : '')).join() + busy;
    if (key === cam.lensKey) return;
    cam.lensKey = key;
    $('camLenses').replaceChildren(...chips.map(c => {
      const on = c === act;
      const b = h('button', { type: 'button', class: on ? 'on' : '', text: on ? zt + '×' : c.t });
      if (busy && c.dev.deviceId !== cam.deviceId) b.disabled = true;
      b.onclick = () => pickLens(c);
      return b;
    }));
  }
  async function pickLens(c) {
    if (!S || !cam.stream) return;
    if (c.dev.deviceId !== cam.deviceId) {
      if (cam.rec) return;
      await startCam(c.dev.deviceId);
      if (c.z > 1) zoomTo(c.z);
    } else zoomTo(c.z);
  }
  let zWant = null, zBusy = false;
  async function zoomTo(z) {
    if (!cam.zoom || !cam.stream) return;
    zWant = Math.max(cam.zoom.min, Math.min(cam.zoom.max, z));
    if (zBusy) return;
    zBusy = true;
    while (zWant !== null && cam.stream) {
      const t = zWant; zWant = null;
      try { await cam.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: t }] }); cam.z = t; }
      catch { break; }
      drawLenses();
    }
    zBusy = false;
  }

  function camInfo() {
    const v = $('camVideo'), photo = cam.mode === 'photo', busy = !!cam.rec;
    let t;
    if (busy) t = `● ${clock((performance.now() - cam.rec.t0) / 1000)} · ${sizeText(cam.rec.bytes)}`;
    else {
      let size = '준비 중';
      if (v.videoWidth) { const cr = photo ? cropOf(v.videoWidth, v.videoHeight) : { w: v.videoWidth, h: v.videoHeight }; size = `${cr.w}×${cr.h}`; }
      const parts = [size, `${cam.saved}${photo ? '장' : '개'} 저장`];
      if (cam.pending) parts.push(`${cam.pending}장 처리 중`);
      if (cam.failed) parts.push(`${cam.failed}번 실패`);
      t = parts.join(' · ');
    }
    $('camInfo').textContent = t;
    $('camShot').className = cam.count ? 'wait' : photo ? '' : busy ? 'rec on' : 'rec';
    $('camShot').disabled = photo && !cam.count && cam.pending >= MAX_WAIT;
    $('camTorch').hidden = !cam.canTorch;
    $('camTorch').classList.toggle('on', cam.torch);
    $('camTorch').textContent = cam.torch ? '손전등 켬' : '손전등';
    $('camSetBtn').disabled = busy;
    const L = lensSet();
    $('camFlip').hidden = !(L.front && (L.wide || L.ultra || L.tele)) && !(cam.devices.length > 1 && !cam.devices.some(d => d.label));
    $('camFlip').disabled = $('camLast').disabled = busy;
    viewFilter();
    $('camView').classList.toggle('mirror', cam.facing === 'user');
    for (const b of $('camMode').children) { b.classList.toggle('on', b.dataset.m === cam.mode); b.disabled = busy; }
    placeFrame();
    drawLenses();
  }

  /* 카메라 설정 창 */
  function seg(label, opts, cur, onPick) {
    return h('div', { class: 'srow' }, h('span', { text: label }),
      h('div', { class: 'seg' }, ...opts.map(([val, text]) =>
        h('button', { type: 'button', class: val === cur ? 'on' : '', text, onclick: () => onPick(val) }))));
  }
  function camSettings() {
    if (!S) return;
    const c = S.cfg, photo = cam.mode === 'photo', p = $('camSet');
    const set = async (k, val, restart) => {
      if (cam.rec) return;
      c[k] = val; saveCfg().catch(() => {});
      if (restart) await startCam(cam.deviceId);
      camInfo();
      if (!p.hidden) camSettings();
    };
    const rows = [h('h2', { text: photo ? '사진 설정' : '영상 설정' })];
    if (photo) {
      rows.push(seg('크기', [['big', '크게 · 1200만'], ['light', '가볍게 · 280만']], c.camSize || 'big', val => set('camSize', val, true)));
      rows.push(h('p', { class: 'hint', text: '"가볍게"는 화면이 부드럽고 파일이 작습니다. 글씨를 찍을 때는 "크게"를 권합니다.' }));
      rows.push(seg('찍는 방식', [['merge', '깨끗하게'], ['fast', '빠르게'], ...(canApple() ? [['apple', '아이폰식']] : [])], camHow(), val => set('camHow', val)));
      rows.push(h('p', { class: 'hint', text: { merge: '소리 없이 찍습니다. 어두워서 자글자글하면 6장을 한 장으로 합치고, 밝으면 가장 또렷한 한 장만 바로 저장합니다.', fast: '소리 없이 가장 또렷한 한 장만 저장합니다.',
        apple: '아이폰의 사진 처리를 씁니다. 밝기는 "깨끗하게"보다 약간만 밝게 맞춥니다. 화질은 가장 좋을 수 있지만 찰칵 소리가 날 수 있습니다. 조용한 곳에서 쓰기 전에 먼저 시험해 보세요.' }[camHow()] + (cam.last ? `\n방금 찍은 사진: ${cam.last}` : '') }));
      rows.push(seg('비율', [['4:3', '4:3'], ['16:9', '16:9'], ['1:1', '1:1']], c.camRatio || '4:3', val => set('camRatio', val)));
      rows.push(seg('색감', [['vivid', '기본 카메라처럼'], ['raw', '원본']], c.camLook || 'vivid', val => set('camLook', val)));
      rows.push(seg('자동 보정', [[false, '끔'], [true, '켬']], !!c.camAuto, val => set('camAuto', val)));
      if (c.camAuto) rows.push(h('p', { class: 'hint', text: '찍은 사진의 밝기·대비·색을 저절로 맞춰 저장합니다. 찍기 전 화면에는 보이지 않고, 저장된 사진에만 들어갑니다.' }));
      rows.push(seg('밝기', [[-2, '−2'], [-1, '−1'], [0, '0'], [1, '+1'], [2, '+2']], cam.bright || 0, val => { cam.bright = val; camInfo(); camSettings(); }));
    } else {
      rows.push(seg('화질', [[false, '1080p'], [true, '4K']], !!c.camQ4k, val => set('camQ4k', val, true)));
      rows.push(seg('소리 녹음', [[true, '켬'], [false, '끔']], c.camMic !== false, val => set('camMic', val, true)));
    }
    rows.push(seg('격자', [[false, '끔'], [true, '켬']], !!c.camGrid, val => set('camGrid', val)));
    rows.push(seg('타이머', [[0, '끔'], [3, '3초'], [10, '10초']], c.camTimer || 0, val => set('camTimer', val)));
    // 렌즈 목록: 아래 동그란 단추가 안 뜨는 기기에서도 여기서 고를 수 있다
    const backs = cam.devices.filter(d => lensKind(d.label) !== 'front');
    if (backs.length > 1) {
      const short = l => (l || '').replace(/후면|카메라|back|camera/gi, '').trim() || l || '렌즈';
      rows.push(seg('렌즈', backs.map(d => [d.deviceId, short(d.label)]), cam.deviceId, async id => {
        if (cam.rec || id === cam.deviceId) return;
        if (!await startCam(id) || !S) return;
        camInfo(); camSettings();
      }));
    }
    rows.push(h('p', { class: 'hint', text: '이 기기의 카메라: ' + (cam.devices.map(d => d.label || '(이름 없음)').join(', ') || '알 수 없음') }));
    rows.push(h('button', { type: 'button', class: 'ghost', text: '닫기', onclick: () => { p.hidden = true; } }));
    p.replaceChildren(...rows); p.hidden = false;
  }

  /* 방금 찍은 것(없으면 보관함의 가장 최근 사진·영상)을 왼쪽 아래에 작게 보여 준다. */
  const latestShot = () => { const it = S && S.items.find(x => x.kind === 'image' || x.kind === 'video'); return it ? it.id : null; };
  async function setCamLast(id) {
    cam.lastId = id || null;
    const img = $('camLast').querySelector('img'), me = S;
    if (!id || !me) { img.removeAttribute('src'); return; }
    let u = me.urls.get(id);
    if (!u) {
      const b = await Store.getThumb(me.key, id).catch(() => null);
      if (S !== me || cam.lastId !== id) return;
      if (!b) { img.removeAttribute('src'); return; }
      u = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }));
      me.urls.set(id, u);
    }
    if (cam.lastId === id) img.src = u;
  }
  const keepThumb = (me, id, bytes) => { if (S === me && bytes && !me.urls.has(id)) me.urls.set(id, URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))); };
  /* 크게 보기를 카메라 위에 띄우는 동안에는 카메라를 잠시 쉬게 한다. */
  function camPause(on) {
    if (!cam.stream) return;
    for (const t of cam.stream.getVideoTracks()) t.enabled = !on;
  }

  function cancelCount() {
    if (!cam.count) return;
    clearInterval(cam.count.t); cam.count = null;
    $('camCount').hidden = true;
    if (!$('cam').hidden) camInfo();
  }
  function countThen(fn) {
    const tm = camCfg().camTimer || 0;
    if (!tm) return fn();
    let left = tm;
    const c = cam.count = { t: 0 };
    $('camCount').textContent = left; $('camCount').hidden = false; camInfo();
    c.t = setInterval(() => {
      if (cam.count !== c) return clearInterval(c.t);
      lastTouch = Date.now();
      if (--left > 0) { $('camCount').textContent = left; return; }
      clearInterval(c.t); cam.count = null; $('camCount').hidden = true;
      fn(); camInfo();
    }, 1000);
  }
  function stopRec() {
    const r = cam.rec;
    if (!r) return;
    if (r.rec.state === 'inactive') cam.rec = null; else r.rec.stop();
  }
  function stopCam() {
    cam.tok++;   // 여는 중이던 것이 있으면 무효로 한다
    cancelCount(); stopView(); cam.again = [];
    if (cam.stream) { for (const t of cam.stream.getTracks()) t.stop(); cam.stream = null; }
    cam.torch = false;
    $('camVideo').srcObject = null;
  }
  function closeCam() {
    const had = cam.saved;
    stopRec(); stopCam();
    $('cam').hidden = true; $('camSet').hidden = true; $('camFrame').hidden = true;
    cam.saved = cam.failed = 0; cam.lastId = null; cam.lensKey = '';
    $('camLast').querySelector('img').removeAttribute('src');
    if (S && had) render();
  }
  /* 사진 모드(크게): 카메라가 줄 수 있는 가장 큰 화면을 찾는다. 이미 충분히 크면 건드리지 않는다. */
  async function tune(track) {
    let best = area(track), bestRes = PHOTO_RES[0];
    if (!best || best >= 11e6) return;
    // 4:3 크기만 시도한다. 16:9(3840×2160)를 고르면 화면 옆에 여백이 생기고 4:3 사진이 잘려 작아진다.
    for (const r of PHOTO_RES.slice(1).filter(x => Math.abs(x[0] / x[1] - 4 / 3) < 0.01)) {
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
    const photo = cam.mode === 'photo', c = camCfg();
    const [w, hh] = photo ? (c.camSize === 'light' ? LIGHT_RES : PHOTO_RES[0]) : c.camQ4k ? [3840, 2160] : [1920, 1080];
    const video = { width: { ideal: w }, height: { ideal: hh } };
    if (!photo) video.frameRate = { ideal: 30 };
    if (deviceId) video.deviceId = { exact: deviceId }; else video.facingMode = { ideal: cam.facing };
    const wantMic = !photo && c.camMic !== false;
    try { return await navigator.mediaDevices.getUserMedia({ audio: wantMic, video }); }
    catch (e) {
      if (!wantMic) throw e;
      const st = await navigator.mediaDevices.getUserMedia({ audio: false, video });   // 마이크만 막힌 경우
      if (S) S.cfg.camMic = false;
      return st;
    }
  }
  async function startCam(deviceId) {
    const me = S;
    if (!me) return false;
    picker = true; cam.opening++;
    stopRec(); stopCam();
    // 여는 데 시간이 걸리는 사이에 닫거나 잠그거나 다른 렌즈를 고르면, 늦게 열린 카메라는 바로 끈다(예전에는 켜진 채 남았다)
    const my = cam.tok, old = () => S !== me || cam.tok !== my, off = s => { for (const t of s.getTracks()) t.stop(); };
    try {
      let st;
      try { st = await getStream(deviceId); }
      catch (e) { if (!deviceId || old()) throw e; st = await getStream(null); deviceId = null; }
      if (old()) { off(st); return false; }
      cam.stream = st; cam.z = 1; cam.zoom = null; cam.canTorch = false;
      const track = st.getVideoTracks()[0];
      if (cam.mode === 'photo' && me.cfg.camSize !== 'light') { await tune(track); if (old()) { off(st); return false; } }
      try {
        const c = track.getCapabilities ? track.getCapabilities() : {};
        if (c.zoom && c.zoom.max > 1) cam.zoom = c.zoom;
        cam.canTorch = !!c.torch;
      } catch { /* 없어도 된다 */ }
      cam.label = track.label || '';
      cam.deviceId = (track.getSettings && track.getSettings().deviceId) || deviceId || null;
      const kind = lensKind(cam.label);
      if (kind === 'front') cam.facing = 'user'; else if (kind !== 'other') cam.facing = 'environment';
      try { cam.devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId); } catch { cam.devices = []; }
      if (old()) { off(st); return false; }
      cam.lensKey = '';
      const v = $('camVideo');
      v.srcObject = st; v.onloadedmetadata = camInfo; v.onresize = camInfo;
      await v.play().catch(() => {});
      if (old()) { off(st); return false; }
      $('cam').hidden = false; cam.quiet = false; camInfo(); startView();
      return true;
    } catch (e) {
      if (old()) return false;
      stopCam(); $('cam').hidden = true; $('camSet').hidden = true;
      if (cam.quiet) { toast('카메라를 열지 못해 보관함을 보여 줍니다'); return false; }
      await dlg({
        title: '카메라를 열 수 없습니다', cancel: null,
        text: e && e.name === 'NotAllowedError' ? '카메라 사용을 허용해야 합니다. 거절했다면 아이폰 설정에서 카메라 권한을 다시 켜 주세요.' : '이 기기에서는 소리 없이 찍기를 쓸 수 없습니다. 대신 "사진 찍기"를 써 주세요.'
      });
      return false;
    } finally { if (!--cam.opening) shareDone(); }
  }
  /* 카메라가 켜지기 전의 빈 화면(위아래 단추만) */
  function camCover() {
    cam.mode = 'photo'; cam.facing = 'environment'; cam.saved = cam.failed = 0; cam.devices = []; cam.label = ''; cam.canTorch = false; cam.lensKey = '';
    $('camSet').hidden = true; $('cam').hidden = false; camInfo();
  }
  /* auto: 암호를 치고 들어와서 저절로 여는 것. 카메라를 못 열면 창을 띄우지 않고 보관함을 보여 준다. */
  async function openCam(auto) {
    if (!S) return;
    auto = auto === true; cam.quiet = auto;
    if (!auto && $('cam').hidden) camCover();
    cam.saved = cam.failed = 0; cam.facing = 'environment'; cam.bright = 0; cam.last = '';
    if (marked() && !cam.pending) {
      mark(false); S.cfg.camHow = 'fast'; saveCfg().catch(() => {});
      toast('지난번에 사진을 합치다 앱이 꺼져서 "빠르게"로 바꿨습니다');
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      closeCam();
      return auto ? undefined : dlg({ title: '카메라를 열 수 없습니다', text: '이 기기에서는 소리 없이 찍기를 쓸 수 없습니다. 대신 "사진 찍기"를 써 주세요.', cancel: null });
    }
    // 아이폰 카메라처럼 언제나 뒷면 기본 렌즈(1×, 광각)로 시작한다(2026-12-25 사용자 요청. 전에는 마지막에 쓴 렌즈로 열었다).
    // 아이폰에 맡기면 "듀얼/트리플" 묶음 카메라가 열려 크기가 달라지고 옆 여백이 생겼었다.
    const pick = list => list.find(x => x.kind === 'videoinput' && x.deviceId && lensKind(x.label) === 'wide') || null;
    let dev = null; const tok = cam.tok;
    try { const d = pick(await navigator.mediaDevices.enumerateDevices()); if (d) dev = d.deviceId; } catch { /* 이름을 아직 모름 */ }
    if (cam.tok !== tok || !S) return;   // 그 사이에 "보관함"을 눌렀거나 잠겼다
    if (!await startCam(dev)) return;
    if (!dev) {   // 이름을 몰랐던 처음 한 번만 다시 연다
      const d = pick(cam.devices);
      if (d && d.deviceId !== cam.deviceId && !await startCam(d.deviceId)) return;
    }
    setCamLast(latestShot());
  }

  /* 단추를 누르는 순간에는 손이 흔들린다. 잇따른 5장면 가운데 가장 또렷한 것을 고른다. */
  const nextFrame = v => new Promise(res => {
    let done = false;
    const f = () => { if (!done) { done = true; res(); } };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(f);
    setTimeout(f, 120);
  });
  async function grabBest(v, tries = 5) {
    const w = v.videoWidth, hh = v.videoHeight, cr = cropOf(w, hh), n = Math.min(512, cr.w, cr.h), st = cam.stream;
    const px = cr.sx + ((cr.w - n) >> 1), py = cr.sy + ((cr.h - n) >> 1);
    const probe = document.createElement('canvas'); probe.width = probe.height = n;
    const pg = probe.getContext('2d', { willReadFrequently: true });
    const out = document.createElement('canvas'); out.width = cr.w; out.height = cr.h;
    const og = out.getContext('2d');
    let best = -1;
    for (let i = 0; i < tries; i++) {
      if (i) await nextFrame(v);
      if (cam.stream !== st || v.videoWidth !== w || v.videoHeight !== hh) break;
      pg.drawImage(v, px, py, n, n, 0, 0, n, n);     // 가운데를 실제 크기 그대로
      const d = pg.getImageData(0, 0, n, n).data;
      let s = 0;
      for (let y = 0; y < n - 1; y++) {
        let p = y * n * 4 + 1;
        for (let x = 0; x < n - 1; x++, p += 4) { const a = d[p] - d[p + 4], b = d[p] - d[p + n * 4]; s += a * a + b * b; }
      }
      if (s > best) { best = s; og.drawImage(v, cr.sx, cr.sy, cr.w, cr.h, 0, 0, cr.w, cr.h); }
    }
    probe.width = probe.height = 0;
    if (best < 0) { out.width = out.height = 0; return null; }
    return out;
  }
  /* 색감(대비)과 밝기를 사진에 넣는다. 미리보기 캔버스의 CSS contrast() brightness() 와 같은 계산(그 순서대로).
     큰 사진도 메모리를 적게 쓰도록 띠 단위로 나눠서 고친다. */
  function applyLook(c, contrast, bright, gamma = 1) {
    const g = c.getContext('2d'), W = c.width, H = c.height;
    const lut = new Uint8ClampedArray(256);
    // CSS 처럼 대비 다음에 한 번 0~1 로 자르고 밝기를 곱한다(밝기를 낮출 때 흰 부분이 미리보기와 같게)
    for (let i = 0; i < 256; i++) lut[i] = Math.min(1, Math.max(0, ((i / 255) ** gamma - 0.5) * contrast + 0.5)) * bright * 255;
    for (let y = 0; y < H; y += 256) {
      const bh = Math.min(256, H - y), img = g.getImageData(0, y, W, bh), d = img.data;
      for (let p = 0; p < d.length; p += 4) { d[p] = lut[d[p]]; d[p + 1] = lut[d[p + 1]]; d[p + 2] = lut[d[p + 2]]; }
      g.putImageData(img, 0, y);
    }
  }
  /* 찍는 방식(cfg.camHow): merge=무음, 여러 장 합치기(기본) · fast=무음, 가장 또렷한 한 장 · apple=아이폰의 사진 기능(takePhoto, 사파리 18.4부터. 소리가 날 수 있음)
     합치다가 메모리가 모자라 앱이 꺼지면 표시(b)가 남는다. 그러면 다음에 카메라를 열 때 fast 로 바꿔서 거듭 꺼지지 않게 한다. */
  const canApple = () => !!(window.ImageCapture && ImageCapture.prototype.takePhoto);
  const camHow = () => { const w = camCfg().camHow || 'merge'; return w === 'apple' && !canApple() ? 'merge' : w; };
  const mark = on => { try { if (on) localStorage.setItem('b', '1'); else localStorage.removeItem('b'); } catch { /* 없어도 된다 */ } };
  const marked = () => { try { return localStorage.getItem('b') === '1'; } catch { return false; } };
  /* 잇따른 장면 6개를 모은다. 하나도 못 모으면 null. */
  async function grabMany(v) {
    const w = v.videoWidth, hh = v.videoHeight, cr = cropOf(w, hh), st = cam.stream, N = 6;
    const s = Burst.start(cr.w, cr.h, { sx: cr.sx, sy: cr.sy, crop: true, maxFrames: N });
    let n = 0;
    try {
      for (let i = 0; i < N + 2 && n < N; i++) {
        if (i) await nextFrame(v);
        if (cam.stream !== st || v.videoWidth !== w || v.videoHeight !== hh) break;
        if (await s.add(v)) n++;
        if (cam.again.length && n >= 3) break;   // 벌써 다음 사진을 눌렀으면 모은 것까지만 합친다
      }
    } catch { /* 모은 것까지만 쓴다 */ }
    if (n) return s;
    s.cancel(); return null;
  }
  /* "아이폰식"이 너무 밝다고 해서(2026-12-25), 같은 순간의 화면을 "깨끗하게"로 찍었을 때보다 APPLE_UP 배만 밝게 맞춘다.
     작은 그림 두 장(화면 a, 아이폰 사진 b)의 평균 밝기로 곡선의 세기(감마)를 구한다. 검정과 흰색은 그대로 남는다. */
  const APPLE_UP = 1.08;
  function appleGamma(a, b) {
    const Y = (d, f) => { let m = 0; for (let i = 0; i < d.length; i += 4) m += 0.2126 * f(d[i] / 255) + 0.7152 * f(d[i + 1] / 255) + 0.0722 * f(d[i + 2] / 255); return m / (d.length / 4); };
    const want = Y(a, x => Math.min(1, Math.max(0, (x - 0.5) * LOOK.c + 0.5))) * APPLE_UP;
    let lo = 0.8, hi = 2.2;
    for (let i = 0; i < 18; i++) { const g = (lo + hi) / 2; if (Y(b, x => x ** g) > want) lo = g; else hi = g; }
    return (lo + hi) / 2;
  }
  /* 아이폰의 사진 기능으로 찍는다. 실패하거나 까만 사진이 나오면(사파리의 알려진 문제) null → 원래 방식으로 찍는다. */
  async function grabApple() {
    const t = cam.stream && cam.stream.getVideoTracks()[0];
    if (!t) return null;
    let img = null, url = '';
    const eye = document.createElement('canvas'); eye.width = eye.height = 64;
    const eg = eye.getContext('2d', { willReadFrequently: true });
    const small = (src, w, hh) => { const r = cropOf(w, hh); eg.drawImage(src, r.sx, r.sy, r.w, r.h, 0, 0, 64, 64); return eg.getImageData(0, 0, 64, 64).data; };
    const light = d => { let m = 0; for (let i = 0; i < d.length; i += 4) m += d[i] + d[i + 1] + d[i + 2]; return m / (d.length / 4 * 3); };
    try {
      const v = $('camVideo'), a = small(v, v.videoWidth, v.videoHeight);
      const ic = new ImageCapture(t), c = await ic.getPhotoCapabilities().catch(() => null), o = {};
      if (c && c.imageWidth && c.imageWidth.max && c.imageHeight && c.imageHeight.max) { o.imageWidth = c.imageWidth.max; o.imageHeight = c.imageHeight.max; }   // 안 적으면 가장 작은 크기로 찍힌다
      const blob = await Promise.race([ic.takePhoto(o), new Promise((_, no) => setTimeout(() => no(new Error('시간 초과')), 8000))]);
      if (!blob || !blob.size) return null;
      url = URL.createObjectURL(blob); img = new Image(); img.src = url; await img.decode();
      const W = img.naturalWidth, H = img.naturalHeight, cr = cropOf(W, H);
      const b = small(img, W, H);
      if (light(b) < 3 && light(a) > 10) return null;
      const out = document.createElement('canvas'); out.width = cr.w; out.height = cr.h;
      out.getContext('2d').drawImage(img, cr.sx, cr.sy, cr.w, cr.h, 0, 0, cr.w, cr.h);
      return { c: out, gamma: appleGamma(a, b), blob: cr.w === W && cr.h === H && /jpeg/.test(blob.type) ? blob : null };
    } catch { return null; }
    finally { eye.width = eye.height = 0; if (img) img.removeAttribute('src'); if (url) URL.revokeObjectURL(url); }
  }
  /* 지금 화면의 잡티 크기. 잇따른 두 장면의 차이를 작은 칸으로 나눠 재고, 움직임·무늬가 적은 칸(아래쪽 20%)의 값을 쓴다. 모르면 null. */
  async function noiseNow(v) {
    const n = 128, w = v.videoWidth, hh = v.videoHeight, st = cam.stream;
    if (w < n * 4 || hh < n * 4) return null;
    const c = document.createElement('canvas'); c.width = c.height = n * 2;
    const g = c.getContext('2d', { willReadFrequently: true });
    const take = () => {
      for (let q = 0; q < 4; q++) g.drawImage(v, Math.round(w * (q & 1 ? 0.7 : 0.3)) - n / 2, Math.round(hh * (q & 2 ? 0.7 : 0.3)) - n / 2, n, n, (q & 1) * n, (q >> 1) * n, n, n);
      return g.getImageData(0, 0, n * 2, n * 2).data;
    };
    try {
      const a = take();
      for (let t = 0; t < 3; t++) {
        await nextFrame(v);
        if (cam.stream !== st || v.videoWidth !== w) return null;
        const b = take(), W = n * 2, out = []; let any = false;
        for (let y = 0; y < W; y += 16) for (let x = 0; x < W; x += 16) {
          let s1 = 0, s2 = 0, m = 0;
          for (let yy = y; yy < y + 16; yy++) for (let p = (yy * W + x) * 4 + 1, e = p + 64; p < e; p += 4) { const d = a[p] - b[p]; s1 += d; s2 += d * d; m += a[p]; }
          m /= 256; if (s2) any = true;
          if (m > 14 && m < 240) out.push(Math.sqrt(Math.max(0, s2 / 256 - (s1 / 256) ** 2) / 2));
        }
        if (!any) continue;   // 아직 같은 장면이다
        if (out.length < 12) return null;
        return out.sort((p, q) => p - q)[Math.floor(out.length * 0.2)];
      }
      return null;
    } catch { return null; }
    finally { c.width = c.height = 0; }
  }
  /* 바빠서 바로 못 찍은 셔터(누른 때)를 자리가 나는 대로 하나씩 찍는다. 너무 늦으면(1.5초) 엉뚱한 장면이 되므로 버린다. */
  function shootAgain(me) {
    if (cam.grabbing || full()) return;
    while (cam.again.length && performance.now() - cam.again[0] > 1500) cam.again.shift();
    if (!cam.again.length) return;
    cam.again.shift();
    if (S === me && cam.mode === 'photo' && !$('cam').hidden) shoot(true);
  }
  /* more: 연달아 누른 것. 기다리지 않게 지금 장면을 바로 뜬다. */
  async function shoot(more) {
    const v = $('camVideo'), me = S, cv = $('camView');
    if (!me || !cam.stream || !v.videoWidth || cam.pending >= MAX_WAIT) return;
    if (cam.grabbing || full()) { if (cam.again.length < 6) cam.again.push(performance.now()); return; }
    more = more === true || cam.heavy > 0; cam.grabbing = true; cam.pending++; cam.heavy++; camInfo();
    cv.classList.add('blink'); setTimeout(() => cv.classList.remove('blink'), 90);
    const d = new Date(), look = lookOn(), bright = brightOf(), auto = !!camCfg().camAuto;
    // 앞 사진을 아직 합치고 있으면 이번 것은 한 장으로 빨리 찍는다
    let how = camHow() === 'merge' && (more || typeof Burst === 'undefined') ? 'fast' : camHow();
    let c = null, many = null, apple = null, nz = null; const t0 = performance.now();
    try {
      if (how === 'merge') { nz = await noiseNow(v); if (nz !== null && nz < CLEAN) how = 'fast'; }
      if (how === 'apple') { apple = await grabApple(); if (apple) c = apple.c; }
      else if (how === 'merge') { mark(true); many = cam.burst = await grabMany(v); if (!many) mark(false); else if (S !== me) many.hurry(); }
      if (!c && !many) c = await grabBest(v, more ? 1 : 5);
    } catch { /* 아래에서 실패로 센다 */ }
    cam.grabbing = false;
    if (!c && !many) { mark(false); cam.pending--; cam.heavy--; cam.failed++; camInfo(); return shootAgain(me); }
    camInfo(); setTimeout(() => shootAgain(me), 0);
    // 큰 그림은 줄 서지 않고 바로 압축해서 메모리를 비운다. 저장(암호화)만 차례대로 한다.
    const ready = (async () => {
      let last = '';
      try {
        if (many) {
          c = await many.finish();
          const n = many.info;
          if (!c) throw new Error('그림을 만들지 못함');
          last = n.method === 'single' ? '한 장으로 저장' + (n.reason ? ` (${n.reason})` : '') : `${n.used}장을 합쳐서 저장`;
        } else last = apple ? '아이폰 사진 기능으로 저장' : how === 'apple' ? '아이폰 사진 기능이 안 돼서 한 장으로 저장' : nz !== null ? '깨끗해서 한 장으로 저장' : '한 장으로 저장';
        if (nz !== null) last += ` · 잡티 ${nz.toFixed(1)}`;
        const w = c.width, hh = c.height;
        // 아이폰 사진 기능으로 찍은 것은 대비 대신 밝기만 맞춘다. 색감을 "원본"으로 고르면 아이폰이 준 그대로 둔다
        // 자동 보정을 켰으면 그것이 색감까지 맞추므로 여기서 또 넣지 않는다
        const fix = auto && typeof Editor !== 'undefined' && Editor.auto, k = look && !fix, change = fix || k || bright !== 1;
        if (fix) await Editor.auto(c).catch(() => {});
        if (k || bright !== 1) applyLook(c, k && !apple ? LOOK.c : 1, bright, k && apple ? apple.gamma : 1);
        const blob = apple && apple.blob && !change ? apple.blob : await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
        if (!blob) throw new Error('그림을 만들지 못함');
        const th = await shrink(c, w, hh);
        cam.last = last + ` · ${w}×${hh} · ${((performance.now() - t0) / 1000).toFixed(1)}초`;
        return { blob, th, w, h: hh };
      } finally {
        if (c) c.width = c.height = 0;
        if (many) { mark(false); if (cam.burst === many) cam.burst = null; }
        cam.heavy--; camInfo(); shootAgain(me);
      }
    })();
    ready.catch(() => {});   // 실패는 아래 차례에서 센다
    cam.queue = cam.queue.then(async () => {
      try {
        const r = await ready;
        const meta = { kind: 'image', name: stampName('IMG', 'jpg', d), type: 'image/jpeg', added: d.getTime(), folder: view.folder || '', w: r.w, h: r.h };
        const id = await Store.addFile(me.key, r.blob, meta, r.th, () => {}, () => false);   // 잠겨도 이미 찍은 것은 끝까지 저장한다
        me.items.unshift({ id, ...meta, size: r.blob.size, chunks: Math.ceil(r.blob.size / Store.CHUNK) });
        keepThumb(me, id, r.th);
        cam.saved++;
        if (S === me && $('cam').hidden) render();
        else if (S === me) setCamLast(id);
      } catch (e) { if (e.name !== 'AbortError') cam.failed++; }
      finally { cam.pending--; camInfo(); if (S !== me) lateSaved(); }
    });
  }
  /* 잠긴 뒤에 저장이 끝난 것이 있으면: 다시 열려 있으면 목록을 새로 읽고, 잠겨 있으면 미뤄 둔 새 판을 적용한다. */
  function lateSaved() { const me = S; if (me) reload(me).then(() => { if (S === me && !view.sel && !V) render(); }).catch(() => {}); else maybeReload(); }

  /* 영상: 녹화되는 대로 1초마다 받아서 바로 암호화해 저장한다. 긴 영상도 메모리에 쌓이지 않는다. */
  async function startRec() {
    const me = S, st = cam.stream, v = $('camVideo');
    if (!me || !st || cam.rec) return;
    let rec = null, mime = '';
    try {
      mime = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        .find(m => MediaRecorder.isTypeSupported(m)) || '';
      rec = new MediaRecorder(st, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: me.cfg.camQ4k ? 35e6 : 10e6, audioBitsPerSecond: 128000 });
    } catch {
      return dlg({ title: '영상을 찍을 수 없습니다', text: '이 기기에서는 소리 없이 영상 찍기를 쓸 수 없습니다. 대신 "영상 찍기"를 써 주세요.', cancel: null });
    }
    $('camSet').hidden = true;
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
          keepThumb(me, wr.id, thumb);
          cam.saved++;
          if ($('cam').hidden) render(); else setCamLast(wr.id);
        }
      }).catch(() => { cam.failed++; }).finally(() => {
        camInfo(); if (S !== me) lateSaved();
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

  $('camShot').onclick = () => {
    if (cam.count) return cancelCount();
    if (cam.mode === 'photo') countThen(shoot);
    else if (cam.rec) stopRec();
    else countThen(startRec);
  };
  $('camClose').onclick = closeCam;
  $('camSetBtn').onclick = () => { if ($('camSet').hidden) camSettings(); else $('camSet').hidden = true; };
  $('camMode').onclick = e => {
    const m = e.target.dataset.m;
    if (!m || m === cam.mode || cam.rec) return;
    cam.mode = m; $('camSet').hidden = true; cancelCount();
    startCam(cam.deviceId);
  };
  $('camFlip').onclick = async () => {
    if (cam.rec || !S) return;
    const L = lensSet();
    if (cam.facing === 'user') {
      cam.facing = 'environment';
      await startCam((L.wide || L.ultra || L.tele || {}).deviceId || null);
    } else {
      cam.facing = 'user';
      await startCam(L.front ? L.front.deviceId : null);
    }
  };
  $('camTorch').onclick = async () => {
    if (!cam.stream || !cam.canTorch) return;
    const on = !cam.torch;
    try { await cam.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] }); cam.torch = on; } catch { /* 안 되는 렌즈 */ }
    camInfo();
  };
  $('camLast').onclick = () => {
    if (!S || !cam.lastId || cam.rec) return;
    cancelCount(); $('camSet').hidden = true;
    openViewer(cam.lastId, S.items.filter(x => x.kind === 'image' || x.kind === 'video'), true);
  };
  /* 두 손가락으로 벌리면 확대 */
  {
    const box = $('cam');
    let d0 = 0, z0 = 1;
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    box.addEventListener('touchstart', e => { if (e.touches.length === 2 && cam.zoom) { d0 = dist(e.touches); z0 = cam.z; } }, { passive: true });
    box.addEventListener('touchmove', e => {
      if (e.touches.length !== 2 || !d0 || !cam.zoom) return;
      e.preventDefault();
      zoomTo(Math.round(Math.min(10, z0 * dist(e.touches) / d0) * 10) / 10);
    }, { passive: false });
    box.addEventListener('touchend', e => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
  }

  /* v: 쓰다 만 글(잠겨서 끊겼거나 저장에 실패한 것). 저장이 정말 끝난 다음에만 화면의 것을 바꾼다. */
  async function editNote(it, v) {
    const me = S, was = { title: it ? it.title || '' : '', text: it ? it.text || '' : '' }, now = v || was;
    const r = await dlg({
      title: it ? '메모 고치기' : '새 메모', ok: '저장', draft: { note: it ? it.id : '', saved: was },
      fields: [{ key: 'title', label: '제목', value: now.title }, { key: 'text', label: '내용', value: now.text, area: true }]
    });
    if (S !== me) return;          // 잠겼다: 쓰던 글은 lock() 이 저장해 두었다
    if (!r) return dropDraft();
    const next = it ? { ...it, title: r.title, text: r.text, edited: Date.now() }
      : { id: Store.newId(), kind: 'note', title: r.title, text: r.text, added: Date.now(), folder: view.folder || '', size: 0, chunks: 0 };
    try { if (it) await saveMeta(next, me); else { const { id, ...m } = next; await Store.putMeta(me.key, id, m); } }
    catch (e) { if (await saveFailed(me, e, { note: it ? it.id : '', v: r })) editNote(it, r); return; }
    await dropDraft();
    if (it) Object.assign(it, next); else me.items.unshift(next);
    if (S !== me) return;
    render();
    if (V) showItem();
  }
  /* 글 저장 실패: 글을 잃지 않게 따로 적어 두고, 다시 쓰는 창을 연다 */
  async function saveFailed(me, e, d) {
    await Store.putDraft(me.key, d).catch(() => {});
    if (S !== me) return false;
    await dlg({ title: '저장하지 못했습니다', cancel: null, ok: '글로 돌아가기',
      text: (e && e.name === 'QuotaExceededError' ? '아이폰 저장 공간이 부족합니다. 공간을 비운 뒤 다시 저장해 주세요.' : '저장소에 쓰지 못했습니다. 다시 저장해 보세요.') + '\n\n쓴 글은 그대로 있습니다. 걱정되면 복사해 두세요.' });
    return S === me;
  }
  /* 열었을 때, 쓰다가 잠긴 글이 있으면 이어 쓸지 묻는다 */
  async function offerDraft(me) {
    const d = await Store.getDraft(me.key).catch(() => null);
    if (!d || !d.v || S !== me) return;
    const id = d.note !== undefined ? d.note : d.memo, it = id ? me.items.find(x => x.id === id) : null;
    const body = [d.v.title, d.v.text, d.v.memo].filter(Boolean).join('\n').trim();
    if (!body) return dropDraft();
    const go = await dlg({ title: '쓰다 만 글이 있습니다', text: '저장하기 전에 잠겨서 따로 보관해 둔 글입니다.\n\n' + (body.length > 160 ? body.slice(0, 160) + '…' : body), ok: '이어 쓰기', cancel: '버리기' });
    if (S !== me) return;
    if (!go) return dropDraft();
    if (d.memo !== undefined && it) return editMemo(it, d.v);
    return editNote(d.memo === undefined ? it : null, d.memo === undefined ? d.v : { title: '', text: d.v.memo });   // 사진이 지워졌으면 새 메모로
  }

  /* ================= 크게 보기 =================
     아이폰 사진 앱처럼: 옆으로 밀면 다음 사진이 따라 들어오고, 쓸어내리면 작아지면서 목록의 제자리로 돌아간다.
     메모리를 아끼려고 원본은 지금 보는 한 장만 펼친다. 옆 사진과 아래 띠는 작은 그림(ph)만 쓴다.
     V = { list, i, url, tok, fromCam, pg:[이전,지금,다음 쪽], z,x,y(확대·옮김), done(넘기는 중이면 마무리 함수) } */
  let V = null, resetTouch = () => {}, touching = () => false;
  const GAP = 18, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const EASE = 'cubic-bezier(.22,.8,.28,1)';
  const isPic = it => it.kind === 'image' || it.kind === 'video';
  const tileOf = id => $('grid').querySelector(`.tile[data-id="${id}"]`);
  const shuffled = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  /* 다음에 나올 것. 섞어 보기(v.mix)는 한 바퀴가 끝날 때마다 다시 섞고, 방금 본 것이 바로 또 나오지 않게 한다. */
  function nextOf(v) {
    if (v.i + 1 < v.list.length) return v.list[v.i + 1];
    if (!v.mix) return v.list[0];
    if (!v.round) { v.round = shuffled(v.list); if (v.round[0] === v.list[v.i]) v.round.push(v.round.shift()); }
    v.round = v.round.filter(x => v.list.includes(x));   // 그 사이에 지운 것은 뺀다
    return v.round[0];
  }
  /* 이어보기: 고른 GIF를 하나씩 끝까지 보여 주고 다음으로 넘어간다. 마지막 다음에는 처음으로 돌아간다. */
  function playNext(v, tok, ms) {
    setTimeout(() => { if (V === v && v.tok === tok && !goNext(v)) playNext(v, tok, ms); }, ms);
  }
  /* 다음 것으로 넘긴다. 지금은 넘기면 안 되거나 넘길 것이 없으면 false. */
  /* 슬라이드쇼: 앞 사진을 위에 겹쳐 두었다가, 다음 사진이 다 뜨면 스르르 걷는다 */
  let ghost = null;
  function dropGhost() { const g = ghost; ghost = null; if (!g) return; clearTimeout(g.t); g.el.remove(); if (g.cv) g.cv.width = g.cv.height = 0; }
  function takeGhost(v) {   // 지금 사진을 떼어 온다(움직이는 GIF를 직접 그리는 캔버스는 뺀다)
    dropGhost();
    const f = !calm && v.fade && !v.gif && v.pg[1] && v.pg[1].querySelector('.full');
    if (!f || !f.naturalWidth) return null;
    const cv = v.fixed || null; v.fixed = null;
    return { el: h('div', { class: 'pg image leaving' }, f), cv, t: 0 };
  }
  function unghost() {
    const g = ghost; if (!g || g.out) return;
    g.out = true; clearTimeout(g.t);
    const ms = showSec() < 2 ? 300 : 700;   // 1초마다 넘길 때는 짧게 걷는다
    g.el.style.transition = `opacity ${ms}ms ease`; g.el.style.opacity = 0;
    g.t = setTimeout(() => { if (ghost === g) dropGhost(); }, ms + 50);
  }
  function goNext(v) {
    // 만지는 중, 다른 창이 떠 있는 중에는 넘기지 않고 한 바퀴 더 보여 준다
    if (touching() || v.done || job || !$('dlg').hidden || !$('sheet').hidden || !$('gifSet').hidden || (pip && $('stage').contains(pip.el))) return false;
    if (v.list.length < 2) return false;
    if (v.i + 1 < v.list.length) v.i++;
    else { if (v.mix) { nextOf(v); v.list = v.round; v.round = null; } v.i = 0; }
    const g = takeGhost(v);
    showItem();
    if (g && V === v) { ghost = g; $('stage').append(g.el); g.t = setTimeout(unghost, 5000); }
    return true;
  }
  /* 이어보기: 다음 GIF를 미리 풀어 두어 넘어갈 때 멈칫하지 않게 한다. 너무 큰 것은 메모리를 아끼려고 그때 연다. */
  async function readAhead(me, v, stale) {
    const nx = nextOf(v);
    if (v.list.length < 2 || nx.size > 40 * 1048576 || (v.ahead && v.ahead.id === nx.id)) return;
    const b = await Store.readBlob(me.key, nx.id, nx, () => {}, stale).catch(() => null);
    if (b && !stale()) v.ahead = { id: nx.id, b };
  }
  function openViewer(id, list = filtered(), fromCam = false) {
    const i = list.findIndex(x => x.id === id);
    if (i < 0) return;
    resetTouch();
    V = { list, i, url: null, tok: 0, fromCam, pg: [], z: 1, x: 0, y: 0, zoom: {}, done: null };
    const vw = $('viewer'), it = list[i], t = !fromCam && !calm && isPic(it) && tileOf(id), im = t && t.querySelector('img');
    vw.classList.toggle('top', fromCam);   // 카메라 위에 띄운다
    vw.classList.remove('bare');
    if (fromCam) camPause(true);
    setLow(lowOf());
    vw.hidden = false; $('vBg').style.opacity = ''; $('vHead').style.opacity = $('vFoot').style.opacity = '';
    showItem();
    if (im && im.naturalWidth) {   // 누른 칸에서 커지며 열린다
      vw.classList.add('opening');
      fly(im.src, t.getBoundingClientRect(), mediaRect(), t, 0, 1).then(() => vw.classList.remove('opening'));
    }
  }
  /* 작은 그림이 a 자리에서 b 자리로 날아가는 움직임. 뒤 배경은 b0 → b1 로 짙어지거나 옅어진다. */
  function fly(src, a, b, tileEl, b0, b1) {
    const bg = h('div', { class: 'fly bg' }), el = h('div', { class: 'fly' }, h('img', { src, alt: '' }));
    document.body.append(bg, el);
    if (tileEl) tileEl.style.visibility = 'hidden';
    const box = r => ({ left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }), o = { duration: 270, easing: EASE, fill: 'forwards' };
    bg.animate([{ opacity: b0 }, { opacity: b1 }], o);
    el.animate([box(a), box(b)], o);
    return new Promise(res => setTimeout(() => { bg.remove(); el.remove(); if (tileEl) tileEl.style.visibility = ''; res(); }, 275));
  }
  /* 사진을 놓는 높이: -1(맨 위) ~ 0(가운데) ~ 1(맨 아래). 남는 자리 안에서만 움직이므로 사진이 잘리지 않는다(긴 사진만 hold 에서 따로 다룬다). */
  const lowOf = () => { const v = S && +S.cfg.low; return v >= -1 && v <= 1 ? v : 0; };
  const setLow = v => { V.low = v; $('viewer').style.setProperty('--low', (50 + v * 50) + '%'); };
  /* 확대하지 않은 사진의 위아래로 남는 자리(px) */
  const picOf = p => p && [...p.querySelectorAll('img, canvas')].find(x => x.naturalWidth);
  function spare(e = V && picOf(V.pg[1])) {
    const st = $('stage');
    return e ? Math.max(0, st.clientHeight - e.naturalHeight * Math.min(st.clientWidth / e.naturalWidth, st.clientHeight / e.naturalHeight)) : 0;
  }
  /* 화면을 거의 채우는 긴 사진인지 */
  const isTall = free => free < $('stage').clientHeight * .25;
  /* 크게 보는 동안 키운 크기와 옮긴 자리는 다음 사진·GIF에도 이어진다(닫으면 처음으로). 가로 사진에서 정한 것은 가로 사진에만, 나머지는 나머지끼리.
     V.zoom[모양] = { z, x, cy·f: 화면 가운데에서 벗어난 거리·비율, over }, V.drop: 키우지 않은 긴 사진을 내려 둔 만큼 */
  const isImg = () => !!V && V.list[V.i].kind === 'image';
  const shape = (e = V && picOf(V.pg[1])) => !e ? '' : e.naturalWidth > e.naturalHeight ? 'wide' : 'tall';
  function homeY(e = V && picOf(V.pg[1])) {
    if (!V || !V.drop || !e || !isImg()) return 0;
    const free = spare(e), min = -free * (1 + V.low) / 2;
    return isTall(free) ? Math.max(min, Math.min(min + $('stage').clientHeight / 2, V.drop)) : 0;
  }
  const keepZoom = () => { const k = isImg() && shape(), m = k && limits(); if (m) V.zoom[k] = { z: V.z, x: V.x, cy: V.y + m.c, f: m.room > 1 ? (V.y + m.c) / m.room : null, over: V.over || 0 }; };
  /* 그림 e 를 이어받은 크기로 보여 줄 때의 값 */
  function kept(e) {
    const m = V.zoom[shape(e)];
    if (!m || m.z === 1) return { z: 1, x: 0, y: homeY(e), over: 0 };
    const q = limits(e, m.z), cy = m.f !== null && q.room > 1 ? m.f * q.room : m.cy;
    return { z: m.z, x: Math.max(-q.mx, Math.min(q.mx, m.x)), y: Math.max(-q.my - q.room, Math.min(q.my + q.room + m.over, cy)) - q.c, over: m.over };
  }
  const goHome = () => {
    if (!V || touching()) return;
    const e = isImg() && picOf(V.pg[1]), t = e ? kept(e) : { z: 1, x: 0, y: 0, over: 0 };
    V.z = t.z; V.x = t.x; V.y = t.y; V.over = t.over;
    applyZoom(false);
  };
  const moveOf = t => t.z === 1 && !t.x && !t.y ? '' : `translate3d(${t.x}px,${t.y}px,0) scale(${t.z})`;
  /* 옆에서 들어올 사진도 미리 같은 크기로 맞춰 두어, 넘어간 뒤에 덜컥 커지지 않게 한다 */
  function readyNear() {
    if (!V) return;
    for (const k of [0, 2]) {
      const p = V.pg[k], it = V.list[V.i + k - 1], e = it && it.kind === 'image' && picOf(p);
      if (e) for (const x of p.querySelectorAll('img')) { x.style.transition = 'none'; x.style.transform = moveOf(kept(e)); }
    }
  }
  /* 지금 화면에서 사진이 실제로 차지하는 자리(끌거나 확대한 상태 그대로) */
  function mediaRect() {
    const p = V && V.pg[1], els = p ? [...p.querySelectorAll('.full, video, .ph')] : [], e = els.find(x => x.naturalWidth || x.videoWidth) || els[0];
    if (!e) return null;
    const it = V.list[V.i], r = e.getBoundingClientRect(), w = e.naturalWidth || e.videoWidth || it.w || 1, hh = e.naturalHeight || e.videoHeight || it.h || 1;
    const k = Math.min(r.width / w, r.height / hh);
    return { left: r.left + (r.width - w * k) / 2, top: r.top + (r.height - hh * k) * (1 + (it.kind === 'image' ? V.low : 0)) / 2, width: w * k, height: hh * k };
  }
  function freeView(keep) {
    if (pip && $('stage').contains(pip.el)) {   // 다른 것을 크게 보면 숏폼 창은 닫는다
      const p = pip; pip = null;
      if (p.on) exitPip(p.el);
      dropPip(p);
    }
    if (!V) return;
    for (const v of $('stage').querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); }
    if (V.gif) { V.gif.stop(); V.gif = null; }
    if (V.fixed) { V.fixed.width = V.fixed.height = 0; V.fixed = null; }
    V.raw = null; $('gifSet').hidden = true; $('gifSet').replaceChildren();
    if (V.url) { URL.revokeObjectURL(V.url); V.url = null; }
    dropGhost();
    if (!keep) $('stage').replaceChildren();
  }
  function closeViewer() {
    const fromCam = V && V.fromCam;
    if (V && V.awake) { const w = V.awake; V.awake = null; w.release().catch(() => {}); }
    resetTouch();
    if (pip && pip.on && $('stage').contains(pip.el)) V = null;   // 숏폼 창이 떠 있으면 영상은 그대로 두고 화면만 닫는다
    else freeView();
    V = null; $('viewer').hidden = true; $('viewer').classList.remove('top', 'opening', 'bare'); $('vMemo').textContent = ''; $('vStrip').replaceChildren();
    if (fromCam && cam.stream) { camPause(false); setCamLast(latestShot()); }   // 카메라로 돌아간다
  }
  /* 보던 사진이 있는 곳으로 뒤의 목록을 옮기고 그 칸을 돌려준다(없으면 null) */
  function toTile(it) {
    const t = V && !V.fromCam && !$('grid').hidden && tileOf(it.id);
    if (!t) return null;
    const g = $('grid'), top = $('head').offsetHeight, r = t.getBoundingClientRect(), bottom = g.getBoundingClientRect().bottom - $('tabbar').offsetHeight;
    if (r.top < top || r.bottom > bottom) { g.scrollTop += (r.top + r.bottom) / 2 - (top + bottom) / 2; onAlbumScroll(); }
    return t;
  }
  /* 목록의 제자리로 작아지며 닫는다 */
  function shutViewer() {
    if (!V) return;
    const it = V.list[V.i], src = S && S.urls.get(it.id), a = mediaRect(), dark = parseFloat($('vBg').style.opacity || '1');
    const go = !V.fromCam && !calm && isPic(it) && src && a;
    const tileEl = toTile(it);
    closeViewer();
    if (!tileEl) return;
    tileEl.style.visibility = '';
    if (go) fly(src, a, tileEl.getBoundingClientRect(), tileEl, dark, 0);
  }

  /* ----- 한 쪽(페이지) ----- */
  function pageOf(it) {
    const old = V.pg.find(p => p && p.dataset.id === it.id);
    if (old) {   // 이미 화면에 있던 쪽은 다시 써서 깜빡이지 않게 한다
      for (const e of [...old.children]) if (!e.classList.contains('ph') && !e.classList.contains('note')) e.remove();
      for (const e of old.children) { e.style.transform = e.style.transition = e.style.visibility = ''; }
      return old;
    }
    const pg = h('div', { class: 'pg ' + it.kind, data: { id: it.id } });
    if (isPic(it)) {
      const ph = h('img', { class: 'ph', alt: '' }), me = S, u = me.urls.get(it.id);
      if (u) ph.src = u; else thumbUrl(me, it.id).then(x => { if (x) ph.src = x; });
      pg.append(ph);
    } else if (it.kind === 'note') pg.append(h('div', { class: 'note' }, h('h2', { text: it.title || '메모' }), h('pre', { text: it.text || '' })));
    return pg;
  }
  const pageW = () => $('stage').clientWidth + GAP;
  /* 넘어가는 움직임이 끝나기 전에 단추를 누르면, 먼저 넘기기를 마무리해서 "화면에 보이는 사진"에 적용되게 한다. */
  const settle = () => { if (V && V.done) V.done(); };
  function place(dx, anim) {
    if (!V) return;
    V.pg.forEach((p, k) => { if (p) { p.style.transition = anim ? `transform .3s ${EASE}` : 'none'; p.style.transform = `translate3d(${(k - 1) * pageW() + dx}px,0,0)`; p.style.overflow = dx || k !== 1 ? 'hidden' : ''; } });
  }
  function applyZoom(anim) {
    if (!V || !V.pg[1]) return;
    for (const e of V.pg[1].querySelectorAll('img, canvas')) { e.style.transition = anim ? `transform .26s ${EASE}` : 'none'; e.style.transform = moveOf(V); }
  }
  /* 확대한 사진이 화면 밖으로 나가 버리지 않게 옮길 수 있는 만큼만 */
  /* 지금 크기에서 움직일 수 있는 범위. mx·my: 화면보다 커서 밀어 볼 수 있는 만큼, room: 화면보다 작아서 위아래로 남는 만큼, c: 내려 둔 만큼 사진 가운데가 화면 가운데에서 벗어난 거리 */
  function limits(e = picOf(V.pg[1]), z = V.z) {
    const st = $('stage');
    if (!e) return null;
    const k = Math.min(st.clientWidth / e.naturalWidth, st.clientHeight / e.naturalHeight) * z, w = e.naturalWidth * k, hh = e.naturalHeight * k;
    return { mx: Math.max(0, (w - st.clientWidth) / 2), my: Math.max(0, (hh - st.clientHeight) / 2), room: Math.max(0, (st.clientHeight - hh) / 2), c: V.low * spare(e) / 2 * z };
  }
  /* 키운 사진이 화면을 벗어나지 않게 한다. 위아래로 남는 자리가 있으면 그 안에서는 어디에 두어도 된다. V.over: 꾹 눌러 일부러 더 내린 만큼 */
  function clampPan() {
    const m = V.z === 1 ? null : limits();
    if (!m) { V.x = 0; V.y = homeY(); return; }
    V.x = Math.max(-m.mx, Math.min(m.mx, V.x));
    V.y = Math.max(-m.my - m.room, Math.min(m.my + m.room + (V.over || 0), V.y + m.c)) - m.c;
  }
  const timeOf = t => { const d = new Date(t), H = d.getHours(); return `${H < 12 ? '오전' : '오후'} ${H % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function vHeadText(v, it) {
    $('vTitle').replaceChildren(h('b', { text: dayLabel(it.added) }), h('small', { text: [timeOf(it.added), `${v.i + 1}/${v.list.length}`, it.folder].filter(Boolean).join(' · ') }));
  }
  async function showItem(wait = 0) {
    const me = S, v = V;
    if (!me || !v) return;
    const it = v.list[v.i], tok = ++v.tok;
    const stale = () => S !== me || V !== v || v.tok !== tok;
    freeView(true); v.z = 1; v.x = v.y = v.over = 0; v.done = null;
    vHeadText(v, it);
    $('vPip').hidden = !(isPic(it) && canPip()); $('vGif').hidden = !isGif(it); if (watching(v)) stayAwake(v); $('vFav').classList.toggle('on', !!it.fav); $('vFix').classList.toggle('on', !!it.fix); $('vFix').disabled = !canFix(it);
    $('vMemo').textContent = it.kind === 'note' ? '' : (it.memo || '');
    drawStrip();
    const vw = $('viewer');
    vw.style.setProperty('--vt', $('vHead').offsetHeight + 'px'); vw.style.setProperty('--vb', $('vFoot').offsetHeight + 'px');
    v.pg = [v.list[v.i - 1], it, v.list[v.i + 1]].map(x => x ? pageOf(x) : null);
    $('stage').replaceChildren(...v.pg.filter(Boolean)); place(0, false); goHome();
    const cur = v.pg[1], ph = cur.querySelector('.ph');
    if (ph && !ph.naturalWidth) ph.addEventListener('load', () => { if (!stale()) goHome(); }, { once: true });
    if (wait) { await new Promise(r => setTimeout(r, wait)); if (stale()) return; }   // 띠를 훑는 동안에는 원본을 열지 않는다
    const say = t => { let p = cur.querySelector('.info'); if (!p) { p = h('p', { class: 'info' }); cur.append(p); } p.textContent = t; };
    const hush = () => { const p = cur.querySelector('.info'); if (p) p.remove(); };
    let got = null;
    const whole = async label => {
      const t0 = Date.now();   // 금방 열리면 글자를 띄우지 않는다
      const b = v.ahead && v.ahead.id === it.id ? v.ahead.b : await Store.readBlob(me.key, it.id, it, x => { if (!stale() && Date.now() - t0 > 400) say(`${label} ${Math.round(x * 100)}%`); }, stale).catch(() => null);
      if (stale()) return null;
      v.ahead = null;
      if (!b) { say('열 수 없습니다.\n설정 → 보관함 점검으로 확인해 보세요.'); return null; }
      got = b;
      return v.url = URL.createObjectURL(b);
    };
    if (it.kind === 'image') {
      let u = await whole('여는 중');
      if (!u) { if (!stale()) unghost(); if (v.play && !stale()) playNext(v, tok, 2000); return; }
      if (isGif(it)) v.raw = got;
      if (it.fix && canFix(it)) {   // 딸깍 보정한 사진: 원본을 읽어 그 자리에서 보정해 보여 준다
        const t = setTimeout(() => { if (!stale()) say('보정하는 중'); }, 500);
        const cv = await fixedCanvas(got, it.fix).catch(() => null);
        clearTimeout(t);
        if (stale()) { if (cv) cv.width = cv.height = 0; return; }
        if (cv) {
          hush(); URL.revokeObjectURL(u); v.url = null;
          v.fixed = cv; cv.className = 'full'; cv.naturalWidth = cv.width; cv.naturalHeight = cv.height; cv.style.opacity = 1;
          cur.append(cv); if (ph) ph.style.visibility = 'hidden';
          goHome(); unghost();
          if (v.play) { playNext(v, tok, showSec() * 1000); readAhead(me, v, stale); }
          return;
        }
        toast('보정을 못 해서 원래 사진을 보여 줍니다');
      }
      if (isGif(it) && it.gp) {   // 속도·구간을 정해 둔 GIF
        const bytes = new Uint8Array(await got.arrayBuffer());
        if (stale()) return;
        if (it.gp.n) {
          const pl = Gif.player(bytes, { alive: () => !stale(), onloop: () => !!v.play && goNext(v) });
          if (pl && pl.n === it.gp.n) {
            pl.range(it.gp.a, it.gp.b); pl.speed(it.gp.s || 1);
            hush(); mountGif(v, pl); pl.play(); unghost();
            if (v.play) readAhead(me, v, stale);
            return;
          }
        } else { got = new Blob([Gif.retime(bytes, it.gp.s || 1)], { type: 'image/gif' }); URL.revokeObjectURL(u); u = v.url = URL.createObjectURL(got); }
      }
      const len = !v.play ? 0 : isGif(it) ? await gifLength(got).catch(() => 0) || 3000 : showSec() * 1000;
      if (stale()) return;
      const img = h('img', { class: 'full', alt: '' });
      img.onload = () => { if (stale()) return; hush(); goHome(); img.style.opacity = 1; unghost(); if (ph) ph.style.visibility = 'hidden'; saveThumbFromImage(me, it, img); if (v.play) { playNext(v, tok, len); readAhead(me, v, stale); } };
      img.onerror = () => { if (stale()) return; unghost(); if (v.play) playNext(v, tok, 2000); say('이 형식은 여기서 볼 수 없습니다.\n"…"에서 꺼내서 보세요.'); };
      img.src = u; cur.append(img); applyZoom(false);
    } else if (it.kind === 'video') {
      const ready = x => x.addEventListener('playing', () => { if (ph) ph.style.visibility = 'hidden'; }, { once: true });
      const vid = h('video', { controls: '', playsinline: '' });
      const slow = async () => {
        if (stale()) return;
        vid.remove();
        const u = await whole('영상 전체를 푸는 중');
        if (!u) return;
        const v2 = h('video', { controls: '', playsinline: '' });
        v2.onerror = () => { if (!stale()) say('이 영상 형식은 여기서 재생할 수 없습니다.\n"…"에서 꺼내서 보세요.'); };
        hush(); ready(v2); cur.append(v2); v2.src = u;
      };
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        vid.addEventListener('error', slow, { once: true });
        saveThumbFromPlaying(me, it, vid); ready(vid);
        cur.append(vid); vid.src = './m/' + it.id;
      } else slow();
    } else if (it.kind === 'file') say(`${it.name || '파일'}\n${sizeText(it.size)}\n\n"…"에서 꺼내서 열 수 있습니다.`);
  }
  function step(d) {
    if (!V) return;
    if (V.done) V.done();
    const v = V;
    if (!v.list[v.i + d] && v.play && v.list.length > 1) { if (d < 0) { v.i = v.list.length - 1; return showItem(); } if (goNext(v)) return; }   // 이어보기는 끝에서 처음으로 돈다
    if (!v.list[v.i + d]) return place(0, true);
    const end = () => { if (V !== v || v.done !== end) return; v.done = null; v.i += d; showItem(); };
    if (calm || !v.pg[1 + d]) { v.done = end; return end(); }
    v.done = end; readyNear(); place(-d * pageW(), true);
    setTimeout(end, 300);
  }

  /* ----- 아래 작은 사진 띠: 누르면 그 사진으로, 밀면 훑어 넘긴다 ----- */
  const CELL = 34;
  function drawStrip(shift = 0) {
    const st = $('vStrip'), v = V, n = v.list.length;
    st.hidden = n < 2;
    if (n < 2) return;
    const old = new Map([...st.children].map(e => [e.dataset.id, e])), half = Math.ceil(st.clientWidth / CELL / 2) + 3, kids = [];
    for (let k = Math.max(0, v.i - half); k <= Math.min(n - 1, v.i + half); k++) {
      const it = v.list[k];
      let e = old.get(it.id);
      if (!e) {
        e = h('button', { type: 'button', class: 'cell ' + it.kind, data: { id: it.id }, 'aria-label': `${k + 1}번째` });
        if (isPic(it)) { const im = h('img', { alt: '' }), me = S, u = me.urls.get(it.id); if (u) im.src = u; else thumbUrl(me, it.id).then(x => { if (x) im.src = x; }); e.append(im); }
      }
      e.classList.toggle('on', k === v.i);
      e.style.transform = `translateX(${(k - v.i) * CELL + shift + (k === v.i ? 0 : k < v.i ? -7 : 7)}px)`;
      kids.push(e);
    }
    st.replaceChildren(...kids);
  }
  {
    const st = $('vStrip'); let d = null;
    st.addEventListener('pointerdown', e => { if (!V || e.button > 0) return; if (V.done) V.done(); d = { id: e.pointerId, x: e.clientX, i: V.i, moved: false, hit: e.target.closest('.cell') }; try { st.setPointerCapture(e.pointerId); } catch { /* 없어도 된다 */ } });
    st.addEventListener('pointermove', e => {
      if (!d || !V || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) < 5) return;
      d.moved = true;
      const n = Math.max(0, Math.min(V.list.length - 1, d.i - Math.round(dx / CELL)));
      if (n !== V.i) { V.i = n; showItem(160); }
      drawStrip(Math.max(-CELL / 2, Math.min(CELL / 2, dx + (n - d.i) * CELL)));
    });
    const up = e => {
      if (!d || e.pointerId !== d.id) return;
      const c = d; d = null;
      if (!V) return;
      if (!c.moved && c.hit && e.type === 'pointerup') { const n = V.list.findIndex(x => x.id === c.hit.dataset.id); if (n >= 0 && n !== V.i) { V.i = n; return showItem(); } }
      drawStrip();
    };
    st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  }

  /* ----- 손가락 동작 ----- */
  {
    const st = $('stage'), ps = new Map();
    let g = null, tapT = 0, lastTap = null, holdT = 0;
    touching = () => ps.size > 0;
    resetTouch = () => { if (g && g.tile) g.tile.style.visibility = ''; ps.clear(); g = lastTap = null; clearTimeout(tapT); clearTimeout(holdT); };
    /* 꾹 누른 채 끌면 사진을 위아래로 옮긴다 */
    const hold = () => {
      if (!g || g.mode || !V || ps.size !== 1 || V.list[V.i].kind !== 'image' || !shape()) return;
      if (V.z !== 1) {   // 키운 사진: 남는 자리 안에서, 화면보다 크면 아래로 화면 절반까지 더 내린다
        const m = limits(); if (!m) return;
        const q = [...ps.values()][0];
        g.mode = 'lift'; g.big = m; g.y = q.y; g.vy = V.y; g.over = V.over || 0; g.low = V.low; clearTimeout(tapT); lastTap = null;
        g.min = -m.my - m.room - m.c; g.max = m.my + m.room - m.c + (m.my ? st.clientHeight / 2 : 0);
        return lift(true);
      }
      g.free = spare(); g.low = V.low; g.mode = 'lift'; clearTimeout(tapT); lastTap = null;
      const q = [...ps.values()][0], H = st.clientHeight; g.y = q.y; g.vy = V.y;
      g.tall = isTall(g.free);   // 화면을 거의 채우는 긴 사진: 아래가 화면 밖으로 나가도 내릴 수 있다. 보는 동안에는 다음 긴 사진에도 이어진다
      g.min = -g.free * (1 + g.low) / 2; g.max = g.min + H / 2;
      lift(true);
    };
    const lift = on => { const p = V && V.pg[1]; if (p) { p.style.transition = 'transform .15s'; p.style.transform = on ? 'translate3d(0,0,0) scale(.97)' : 'translate3d(0,0,0)'; } };
    const keepLow = () => { if (S && V && lowOf() !== V.low) { S.cfg.low = V.low; saveCfg().catch(() => {}); } };
    const chrome = o => { $('vHead').style.opacity = $('vFoot').style.opacity = o === 1 ? '' : o; };
    const mid = () => { const a = [...ps.values()], r = st.getBoundingClientRect(); return { x: (a[0].x + a[1].x) / 2 - r.left - r.width / 2, y: (a[0].y + a[1].y) / 2 - r.top - r.height / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1 }; };
    const drag = (dx, dy, anim) => {   // 쓸어내리는 동안: 사진은 손가락을 따라 작아지고 배경은 옅어진다
      const p = V.pg[1], H = st.clientHeight, f = Math.max(0, Math.min(1, dy / (H * .6)));
      p.style.transition = $('vBg').style.transition = anim ? `transform .26s ${EASE}, opacity .26s` : 'none';
      p.style.transform = dx || dy ? `translate3d(${dx}px,${dy}px,0) scale(${1 - f * .45})` : 'translate3d(0,0,0)';
      $('vBg').style.opacity = 1 - f; chrome(dy ? 0 : 1);
    };
    const zoomAt = (cx, cy, z) => {   // (cx,cy)=화면 가운데에서 잰 자리. 그 자리가 그대로 있게 확대한다
      const r = st.getBoundingClientRect(), px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2;
      V.x = px - (px - V.x) * z / V.z; V.y = py - (py - V.y) * z / V.z; V.z = z;
      V.over = 0;
      const m = z === 1 ? null : limits(); if (m && m.room) V.y = V.low * m.room - m.c;   // 내려 두고 보던 것은 키워도 내려온 채로
      if (z === 1) V.x = V.y = 0; clampPan(); keepZoom(); applyZoom(true);
    };
    st.addEventListener('pointerdown', e => {
      if (!V || e.button > 0 || !V.pg[1]) return;
      if (V.done) V.done();
      dropGhost();
      const it = V.list[V.i];
      if (it.kind === 'note' && e.pointerType === 'mouse') return;   // 컴퓨터에서는 메모 글자를 긁을 수 있게
      if (it.kind === 'video' && !ps.size) {   // 영상 아래쪽 재생 막대를 만질 때는 넘기지 않는다
        const v = st.querySelector('.cur video, video'), r = v && v.getBoundingClientRect();
        if (r && e.clientY > r.bottom - 80) return;
      }
      ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ps.size === 1) g = { x: e.clientX, y: e.clientY, t: Date.now(), mode: '', px: V.x, py: V.y, tr: [] }, clearTimeout(holdT), holdT = setTimeout(hold, 380);
      else if (ps.size === 2 && it.kind === 'image') {
        clearTimeout(holdT); if (g && g.mode === 'lift') { if (!g.big) setLow(g.low); V.y = g.vy; applyZoom(false); lift(false); }
        if (g && g.mode === 'page') place(0, false); if (g && g.mode === 'close') { drag(0, 0, false); if (g.tile) g.tile.style.visibility = ''; }
        const m = mid(); g = { mode: 'pinch', m, z: V.z, px: V.x, py: V.y };
      }
    });
    st.addEventListener('pointermove', e => {
      const p = ps.get(e.pointerId);
      if (!p || !g || !V) return;
      p.x = e.clientX; p.y = e.clientY;
      if (g.mode === 'pinch') {
        if (ps.size < 2) return;
        const m = mid(), z = Math.max(.5, Math.min(10, g.z * m.d / g.m.d));
        V.z = z; V.x = m.x - (g.m.x - g.px) * z / g.z; V.y = m.y - (g.m.y - g.py) * z / g.z;
        $('vBg').style.opacity = z < 1 ? Math.max(.3, z) : ''; return applyZoom(false);
      }
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (g.mode === 'lift') {
        if (g.big) { V.y = Math.max(g.min, Math.min(g.max, g.vy + e.clientY - g.y)); if (g.big.room > 20 && Math.abs(V.y + g.big.c) < 10) V.y = -g.big.c; return applyZoom(false); }
        if (g.tall) {
          V.y = Math.max(g.min, Math.min(g.max, g.vy + e.clientY - g.y));
          if (Math.abs(V.y) < 10) V.y = 0;
          return applyZoom(false);
        }
        let f = Math.max(-1, Math.min(1, g.low + dy * 2 / g.free));
        if (Math.abs(f) * g.free / 2 < 10) f = 0;   // 가운데 가까이 오면 딱 가운데에 붙는다
        return setLow(f);
      }
      if (!g.mode) {
        if (Math.hypot(dx, dy) < 9) return;
        clearTimeout(holdT);
        const it = V.list[V.i], note = V.pg[1].querySelector('.note');
        const fits = V.play && dy > Math.abs(dx) * 1.5 && (st.clientHeight - spare()) * V.z <= st.clientHeight + 1;   // 이어보기에서는 키웠어도 위아래로 다 보이면 끌어내려 끝낼 수 있다
        const side = V.z > 1.01 && Math.abs(dx) > Math.abs(dy) * 1.5 ? limits() : null, edge = side && (dx < 0 ? V.x <= -side.mx + 2 : V.x >= side.mx - 2);   // 키운 사진도 옆 끝까지 봤으면 다음 것으로 넘긴다
        g.mode = V.z > 1.01 && !fits && !edge ? 'pan' : Math.abs(dx) > Math.abs(dy) * 1.1 ? 'page' : dy > 0 ? 'close' : 'up';
        if (note && note.scrollHeight > note.clientHeight + 1 && g.mode !== 'page') g.mode = 'none';
        if (g.mode === 'up' && it.kind === 'video') g.mode = 'none';
        if (g.mode === 'page') readyNear();
        if (g.mode === 'close') { g.tile = toTile(it); if (g.tile && isPic(it)) g.tile.style.visibility = 'hidden'; }   // 뒤 목록에서는 그 칸을 비워 둔다
        try { st.setPointerCapture(e.pointerId); } catch { /* 없어도 된다 */ }
      }
      g.tr.push([Date.now(), e.clientX, e.clientY]); if (g.tr.length > 6) g.tr.shift();
      if (g.mode === 'pan') { V.x = g.px + dx; V.y = g.py + dy; applyZoom(false); }
      else if (g.mode === 'page') place(V.list[V.i + (dx < 0 ? 1 : -1)] ? dx : dx * .3, false);
      else if (g.mode === 'close') drag(dx, Math.max(0, dy), false);
    });
    const end = e => {
      if (!ps.delete(e.pointerId) || !g) return;
      const k = g, lost = e.type === 'pointercancel';
      clearTimeout(holdT);
      if (!V) { g = null; if (k.tile) k.tile.style.visibility = ''; return; }
      if (k.mode === 'pinch') {
        if (ps.size) return;   // 두 손가락이 다 떨어질 때까지
        g = null;
        if (V.z < .78 && !lost) return shutViewer();   // 오므리면 목록으로
        $('vBg').style.opacity = '';
        if (V.z < 1.02) { V.z = 1; V.x = 0; V.y = homeY(); } else { V.over = 0; V.z = Math.min(V.z, 8); clampPan(); }
        keepZoom();
        return applyZoom(true);
      }
      g = null;
      const dx = e.clientX - k.x, dy = e.clientY - k.y, a = k.tr[0], b = k.tr[k.tr.length - 1], ms = a && b ? Math.max(1, b[0] - a[0]) : 1;
      const vx = a ? (b[1] - a[1]) / ms : 0, vy = a ? (b[2] - a[2]) / ms : 0;
      if (k.mode === 'lift' && k.big) { if (lost) V.y = k.vy; else { V.over = Math.max(0, V.y + k.big.c - k.big.my - k.big.room); keepZoom(); } applyZoom(false); return lift(false); }
      if (k.mode === 'lift') { if (lost) { setLow(k.low); V.y = k.vy; applyZoom(false); } else if (k.tall) V.drop = V.y; else keepLow(); return lift(false); }
      if (k.mode === 'pan' && !lost) {   // 옆 끝을 한참 지나게 밀면 다음 것으로
        const m = limits(), past = m ? Math.abs(V.x) - m.mx : 0;
        const quick = Date.now() - k.t < 350 && vx * dx > 0 && Math.abs(vx) > .4 && Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 2;   // 빠르게 쓱 밀면 넘기기, 천천히 밀면 사진 안에서 움직이기
        if (quick || (past > st.clientWidth * .2 && Math.abs(dx) > Math.abs(dy))) { const d = dx < 0 ? 1 : -1; if (V.list[V.i + d] || (V.play && V.list.length > 1)) return step(d); }
      }
      if (k.mode === 'pan') { V.x += vx * 90; V.y += vy * 90; clampPan(); keepZoom(); return applyZoom(true); }
      if (k.mode === 'page') {
        const go = !lost && (Math.abs(dx) > st.clientWidth * .33 || (Math.abs(vx) > .35 && vx * dx > 0));
        return go ? step(dx < 0 ? 1 : -1) : place(0, true);
      }
      if (k.mode === 'close') {
        if (!lost && (dy > st.clientHeight * .14 || vy > .5)) return shutViewer();
        if (k.tile) k.tile.style.visibility = '';
        return drag(0, 0, true);
      }
      if (k.mode === 'up') { if (!lost && dy < -60) showInfo(V.list[V.i]); return; }
      if (k.mode || lost || Date.now() - k.t > 400) return;
      // 톡: 단추 숨기기/보이기, 톡톡: 그 자리를 크게
      if (V.list[V.i].kind !== 'image') return;
      if (lastTap && Date.now() - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
        clearTimeout(tapT); lastTap = null; return zoomAt(e.clientX, e.clientY, V.z > 1 ? 1 : 2.5);
      }
      lastTap = { t: Date.now(), x: e.clientX, y: e.clientY };
      clearTimeout(tapT); tapT = setTimeout(() => { if (V) $('viewer').classList.toggle('bare'); }, 260);
    };
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    addEventListener('resize', () => { if (V) { place(0, false); clampPan(); applyZoom(false); drawStrip(); } });
    addEventListener('keydown', e => {   // 컴퓨터 자판
      if (!V || !$('dlg').hidden || !$('sheet').hidden) return;
      if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); else if (e.key === 'Escape') shutViewer();
    });
  }
  /* 사진 정보: 위로 쓸어올리거나 ⓘ 단추 */
  async function showInfo(it) {
    if (!S) return;
    if (it.kind === 'note') return editNote(it);
    const d = new Date(it.added);
    const go = await dlg({
      title: it.name || '이름 없음', ok: it.memo ? '설명 고치기' : '설명 달기', cancel: '닫기',
      text: [`넣은 날  ${fullDay(d)} ${timeOf(d)}`, it.w && it.h ? `크기  ${it.w} × ${it.h}` : '', it.dur ? `길이  ${clock(it.dur)}` : '', `용량  ${sizeText(it.size || 0)}`,
        `앨범  ${it.folder || '없음'}`, it.memo ? `\n${it.memo}` : ''].filter(Boolean).join('\n')
    });
    if (go) editMemo(it);
  }
  $('vClose').onclick = shutViewer;

  /* ================= 딸깍 보정 =================
     원본은 고치지 않고, 새 사진도 만들지 않는다. 보정값(it.fix, 100바이트쯤)만 사진 정보에 적어 두고 볼 때·꺼낼 때 그 값으로 그린다.
     그래서 저장 공간을 거의 안 쓰고, 값만 지우면 언제든 원래대로 돌아온다. 목록의 작은 그림만 새로 바꿔 놓는다. */
  const canFix = it => it.kind === 'image' && !isGif(it) && typeof Editor !== 'undefined';
  const FIX_MAX = 16700000;   // 아이폰 캔버스가 버티는 크기
  async function drawOf(blob, area, side = Infinity) {
    const u = URL.createObjectURL(blob), img = new Image();
    try {
      img.src = u; await img.decode();
      const W = img.naturalWidth, H = img.naturalHeight, k = Math.min(1, Math.sqrt(area / (W * H)), side / Math.max(W, H));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.floor(W * k)); c.height = Math.max(1, Math.floor(H * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally { img.removeAttribute('src'); URL.revokeObjectURL(u); }
  }
  async function fixedCanvas(blob, fix) {
    const c = await drawOf(blob, FIX_MAX);
    try { return await Editor.fix(c, fix); } catch (e) { c.width = c.height = 0; throw e; }
  }
  /* 밖으로 꺼내거나 다른 도구로 넘길 때 쓰는 내용. 보정한 사진이면 보정된 모습의 JPEG. */
  async function readOut(me, it, onProgress, stopped) {
    const b = await Store.readBlob(me.key, it.id, it, onProgress, stopped);
    if (!it.fix || !canFix(it)) return b;
    const c = await fixedCanvas(b, it.fix);
    try { const out = await new Promise(r => c.toBlob(r, 'image/jpeg', .94)); if (!out) throw new Error('그림을 만들지 못함'); return out; }
    finally { c.width = c.height = 0; }
  }
  /* on: 보정하기, 아니면 되돌리기. 작은 크기로만 계산해서 빠르고 메모리를 적게 쓴다. */
  async function setFix(me, it, on, stopped = () => false) {
    const blob = await Store.readBlob(me.key, it.id, it, () => {}, stopped), c = await drawOf(blob, FIX_MAX, 1080);
    const old = it.fix;
    try {
      if (on) { it.fix = Editor.look(c); await Editor.fix(c, it.fix); } else delete it.fix;
      const th = await shrink(c, c.width, c.height);
      if (!await saveMeta(it, me)) throw new Error('지워진 사진');
      if (th) await Store.putThumb(me.key, it.id, th).catch(() => {});
      if (S !== me || !th) return;
      const was = me.urls.get(it.id), u = URL.createObjectURL(new Blob([th], { type: 'image/jpeg' }));
      me.urls.set(it.id, u);
      for (const e of document.querySelectorAll(`[data-id="${it.id}"] img:not(.full)`)) e.src = u;
      if (was) setTimeout(() => URL.revokeObjectURL(was), 1000);
    } catch (e) { if (old) it.fix = old; else delete it.fix; throw e; }
    finally { c.width = c.height = 0; }
  }
  const slight = f => Math.abs(f.ev || 0) * 2 + (f.sh || 0) * .6 + Math.abs(f.wu || 0) + Math.abs(f.wv || 0) < .16;
  let fixing = false;
  $('vFix').onclick = async () => {
    settle();
    const v = V, me = S;
    if (!v || !me || job || fixing) return;
    const it = v.list[v.i], on = !it.fix;
    if (!canFix(it)) return;
    fixing = true; $('vFix').classList.toggle('on', on);
    try {
      await setFix(me, it, on);
      if (S !== me) return;
      toast(!on ? '원래 사진으로 되돌렸습니다' : slight(it.fix) ? '이미 잘 나온 사진이라 조금만 바꿨습니다' : '보정했습니다. 한 번 더 누르면 원래대로 돌아갑니다');
    } catch { if (S === me) toast('보정하지 못했습니다. 다시 눌러 주세요'); }
    finally { fixing = false; }
    if (S === me && V === v && v.list[v.i] === it) { const z = [v.z, v.x, v.y]; showItem(); [v.z, v.x, v.y] = z; applyZoom(false); }   // 크게 보던 자리는 그대로 둔다
  };
  async function fixMany(ids, on) {
    const me = S, want = new Set(ids), its = me.items.filter(i => want.has(i.id) && canFix(i) && !i.fix === on), skip = ids.length - me.items.filter(i => want.has(i.id) && canFix(i)).length;
    if (!its.length) return toast(on ? '보정할 사진이 없습니다' : '되돌릴 사진이 없습니다');
    let n = 0, bad = 0;
    await withJob(async j => {
      for (const it of its) {
        if (j.stop || S !== me) break;
        setProg(`${on ? '보정하는' : '되돌리는'} 중 ${n + bad + 1} / ${its.length}`, (n + bad) / its.length);
        try { await setFix(me, it, on, () => j.stop); n++; } catch { if (!j.stop) bad++; }
        await new Promise(r => setTimeout(r, 10));   // 다 쓴 메모리를 정리할 틈
      }
    });
    if (S !== me) return;
    view.sel = null; render();
    toast(`${n}장을 ${on ? '보정' : '원래대로 되'}${on ? '했' : '돌렸'}습니다` + (bad ? ` · ${bad}장은 못 했습니다` : '') + (skip ? ` · 사진이 아닌 ${skip}개는 뺐습니다` : ''));
  }

  /* ================= 숏폼(작은 창) =================
     영상은 통째로 풀어서(서비스워커·열쇠 없이도 나오게), 사진·GIF는 캔버스에 그려 "그 사진만 나오는 영상"으로 만들어
     아이폰의 작은 창(PiP)으로 띄운다. 앱을 나가면 보관함은 평소처럼 잠기고, 작은 창의 것 하나만 남는다.
     작은 창을 닫으면 그것도 지운다.
     아이폰은 단추를 누른 "바로 그 순간"에만 작은 창을 허락하므로, 준비를 다 끝낸 뒤 확인 단추의 누름 안에서 곧바로 연다. */
  let pip = null;   // { el, url, id, on, stop }
  const PIP_MAX = 700 * 1048576;
  // 홈 화면에 추가한 앱에서는 아이폰이 작은 창을 거절한다(2026-12-25 실물 확인, WebKit 버그 303885). 눌러도 오류만 나오므로 숨긴다.
  const canPip = () => !navigator.standalone && !!(document.pictureInPictureEnabled || HTMLVideoElement.prototype.webkitSupportsPresentationMode);
  function exitPip(v) {
    try {
      if (document.pictureInPictureElement === v) document.exitPictureInPicture().catch(() => {});
      else if (v.webkitSetPresentationMode && v.webkitPresentationMode === 'picture-in-picture') v.webkitSetPresentationMode('inline');
    } catch { /* 이미 닫힘 */ }
  }
  function dropPip(p) {   // 작은 창에 쓰던 것을 모두 지운다
    try { if (p.stop) p.stop(); } catch { /* 없어도 된다 */ }
    if (p.url) URL.revokeObjectURL(p.url);
    const v = p.el; v.pause(); v.srcObject = null; v.removeAttribute('src'); v.load();
  }
  function pipLeft(v) {
    if (!pip || pip.el !== v || !pip.on) return;
    pip.on = false;
    if ($('viewer').hidden) {   // 크게 보기가 닫혀 있으면(또는 잠겼으면) 지운다
      const p = pip; pip = null;
      dropPip(p);
      if ($('stage').contains(v)) $('stage').replaceChildren();
      maybeReload();   // 작은 창 때문에 미뤄 둔 새 판 적용
    }
  }
  function watchPip(v) {
    v.addEventListener('enterpictureinpicture', () => { if (pip && pip.el === v) pip.on = true; });
    v.addEventListener('leavepictureinpicture', () => pipLeft(v));
    v.addEventListener('webkitpresentationmodechanged', () => {
      if (!pip || pip.el !== v) return;
      if (v.webkitPresentationMode === 'picture-in-picture') pip.on = true; else pipLeft(v);
    });
  }
  /* 아이폰이 왜 거절하는지 알아내려고 확인 정보를 함께 보여 준다 */
  function pipDiag() {
    const v = pip && pip.el, w = v && v.webkitSupportsPresentationMode;
    return `[${APP_VER} · 이 영상 작은창 지원: ${w ? v.webkitSupportsPresentationMode('picture-in-picture') : '확인불가'} · 표준: ${!!document.pictureInPictureEnabled} · 홈화면앱: ${!!navigator.standalone} · ${v && v.srcObject ? '실시간' : '파일'}]`;
  }
  let pipErr = null;
  function pipFailed(why) {
    if (pipErr) return;
    pipErr = why;
    setTimeout(() => {
      const w = pipErr; pipErr = null;
      dlg({
        title: '작은 창으로 볼 수 없습니다', cancel: null,
        text: '아이폰이 작은 창을 허락하지 않았습니다.\n\n다른 방법: 영상이면 재생한 뒤 전체 화면으로 키우고, 왼쪽 위 작은 창 단추를 눌러 보세요.\n\n(원인 기록: ' + w + ')\n' + pipDiag()
      });
    }, 50);
  }
  /* 반드시 단추를 누른 그 처리 안에서(기다림 없이) 불러야 한다 */
  function openPipNow(v) {
    try { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); } catch { /* 없어도 된다 */ }
    try {
      if (v.webkitSupportsPresentationMode && v.webkitSupportsPresentationMode('picture-in-picture')) {
        v.webkitSetPresentationMode('picture-in-picture');   // 아이폰 사파리 고유 방식(기다림 없이 바로)
      } else if (v.requestPictureInPicture && document.pictureInPictureEnabled) {
        v.requestPictureInPicture().catch(e => pipFailed((e && e.name) + ' ' + ((e && e.message) || '')));
        return;
      } else return pipFailed('이 기기에 작은 창 기능 없음');
    } catch (e) { return pipFailed((e && e.name) + ' ' + ((e && e.message) || '')); }
    setTimeout(() => {   // 아무 반응이 없으면 알려 준다
      if (pip && pip.el === v && !pip.on && v.webkitPresentationMode !== 'picture-in-picture' && document.pictureInPictureElement !== v) {
        if (v.requestPictureInPicture && document.pictureInPictureEnabled) pipFailed('webkit 방식 반응 없음, 표준 방식은 누름 직후에만 가능');
        else pipFailed('webkit 방식 반응 없음');
      }
    }, 1500);
  }
  const waitMeta = v => new Promise(r => { if (v.readyState >= 1) return r(); v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 6000); });
  /* 사진·GIF: 아이폰은 캔버스 실시간 영상(srcObject)을 작은 창에 못 띄운다(NotSupportedError, 2026-12-25 확인).
     그래서 캔버스에 그리는 모습을 잠깐 녹화해 "진짜 영상 파일"로 만든 뒤 되풀이 재생한다.
     사진은 1.5초, GIF는 6초 녹화(GIF는 그동안 움직이는 대로 담긴다). */
  async function photoAsVideo(blob, isAnim) {
    const src = URL.createObjectURL(blob), img = new Image();
    let c = null, st = null, timer = 0;
    try {
      img.src = src; await img.decode();
      const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
      c = document.createElement('canvas');
      c.width = Math.max(2, Math.round(img.naturalWidth * k) & ~1); c.height = Math.max(2, Math.round(img.naturalHeight * k) & ~1);
      const g = c.getContext('2d');
      const draw = () => { try { g.drawImage(img, 0, 0, c.width, c.height); } catch { /* 다음에 */ } };
      draw();
      if (!c.captureStream || !window.MediaRecorder) throw new Error('녹화 기능 없음');
      st = c.captureStream(isAnim ? 20 : 10);
      timer = setInterval(draw, isAnim ? 50 : 100);
      const mime = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m)) || '';
      const rec = new MediaRecorder(st, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 4e6 });
      const parts = [];
      rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
      const done = new Promise(r => { rec.onstop = r; });
      rec.start(500);
      const ms = isAnim ? 6000 : 1500, t0 = Date.now();
      while (Date.now() - t0 < ms) { setProg(null, (Date.now() - t0) / ms); await new Promise(r => setTimeout(r, 100)); }
      rec.stop(); await done;
      const type = (rec.mimeType || mime || 'video/mp4').split(';')[0];
      const out = new Blob(parts, { type });
      if (!out.size) throw new Error('녹화된 것이 없음');
      const url = URL.createObjectURL(out);
      const v = h('video', { playsinline: '', muted: '', loop: '' });
      v.muted = true; v.loop = true; v.src = url;
      return { v, url, stop: null };
    } finally {
      clearInterval(timer);
      if (st) for (const t of st.getTracks()) t.stop();
      img.removeAttribute('src'); URL.revokeObjectURL(src);
      if (c) c.width = c.height = 0;
    }
  }
  $('vPip').onclick = async () => {
    settle();
    if (!V || !S || job) return;
    const me = S, v0 = V, it = V.list[V.i];
    if (it.kind !== 'video' && it.kind !== 'image') return;
    if (pip && $('stage').contains(pip.el)) {   // 이미 준비해 둔 것이면 바로 연다(이 누름 안에서)
      if (pip.on) return toast('이미 작은 창으로 보고 있습니다');
      return openPipNow(pip.el);
    }
    if (it.size > PIP_MAX) return dlg({ title: '너무 큽니다', text: `숏폼(작은 창)은 ${sizeText(PIP_MAX)}까지 됩니다. 이것은 ${sizeText(it.size)}입니다.`, cancel: null });
    const old = $('stage').querySelector('video'), at = old ? old.currentTime : 0;
    if (old) old.pause();
    const blob = await withJob(j => {
      setProg('숏폼 준비 중', 0);
      return readOut(me, it, p => setProg(null, p), () => j.stop).catch(() => null);
    });
    if (!blob || S !== me || V !== v0 || v0.list[v0.i] !== it) return;
    freeView();
    let v, url = null, stop = null;
    if (it.kind === 'video') {
      url = URL.createObjectURL(blob); v = h('video', { controls: '', playsinline: '' });
      v.src = url;
    } else {
      let err = null;
      await withJob(async () => {
        setProg(isGif(it) ? 'GIF를 숏폼용 영상으로 만드는 중' : '사진을 숏폼용 영상으로 만드는 중', 0);
        try { ({ v, url, stop } = await photoAsVideo(blob, isGif(it))); } catch (e) { err = e; }
      });
      if (S !== me || V !== v0) { if (url) URL.revokeObjectURL(url); return; }
      if (err || !v) { showItem(); return dlg({ title: '숏폼을 만들 수 없습니다', text: '이 기기에서는 사진을 작은 창용 영상으로 바꿀 수 없습니다.\n(원인 기록: ' + ((err && err.message) || err) + ')', cancel: null }); }
    }
    watchPip(v);
    pip = { el: v, url, id: it.id, on: false, stop };
    V.pg = []; $('stage').replaceChildren(v);
    try { v.play().catch(() => {}); } catch { /* 없어도 된다 */ }
    await waitMeta(v);
    try { if (at && it.kind === 'video') v.currentTime = at; } catch { /* 처음부터 */ }
    if (S !== me || !pip || pip.el !== v) return;   // 기다리는 사이에 잠겼으면 계산기 위에 창을 띄우지 않는다
    await dlg({
      title: '숏폼 준비 완료', ok: '작은 창으로 보기', onOk: () => { if (pip && pip.el === v) openPipNow(v); },
      text: '작은 창은 화면 구석으로 밀거나 크기를 바꿀 수 있고, 앱을 나가도 계속 보입니다.\n\n보관함은 평소처럼 바로 잠기고, 이것 하나만 작은 창에 남습니다. 작은 창을 닫으면 이것도 지워집니다.'
    });
  };
  /* 직접 그리는 GIF를 지금 쪽에 올린다 */
  function mountGif(v, pl) {
    const cur = v.pg[1]; if (!cur) return;
    if (v.gif) v.gif.stop();
    for (const e of cur.querySelectorAll('.full')) e.remove();
    v.gif = pl; pl.cv.className = 'full'; pl.cv.style.opacity = 1;
    cur.append(pl.cv);
    const ph = cur.querySelector('.ph'); if (ph) ph.style.visibility = 'hidden';
    goHome();
  }
  /* GIF마다 속도와 되풀이할 구간을 정한다. it.gp = { s: 속도, a·b: 처음·마지막 장면, n: 전체 장면 수 }. 원본은 그대로다. 만질 때마다 바로 저장한다. */
  $('vGif').onclick = async () => {
    settle();
    const v = V, me = S;
    if (!v || !me || job || !v.raw || !$('gifSet').hidden) return;
    const it = v.list[v.i], tok = v.tok, bytes = new Uint8Array(await v.raw.arrayBuffer());
    if (S !== me || V !== v || v.tok !== tok) return;
    const pl = Gif.player(bytes, { edit: true, alive: () => S === me && V === v && v.tok === tok });
    if (!pl || pl.n < 2) return toast('움직이지 않는 GIF입니다');
    const gp = it.gp || {}, N = pl.n; let s = gp.s || 1, a = gp.n === N ? gp.a : 0, b = gp.n === N ? gp.b : N - 1;
    mountGif(v, pl); pl.range(a, b); pl.speed(s); pl.play();
    const p = $('gifSet'), label = h('p', { class: 'len' }), fill = h('i'), ha = h('button', { type: 'button', class: 'ha', 'aria-label': '시작' }), hb = h('button', { type: 'button', class: 'hb', 'aria-label': '끝' }), bar = h('div', { class: 'bar' }, fill, ha, hb);
    const sec = x => x.toFixed(1) + '초';
    const draw = () => {
      const x = a / (N - 1) * 100, y = b / (N - 1) * 100;
      ha.style.left = fill.style.left = x + '%'; hb.style.left = y + '%'; fill.style.width = y - x + '%';
      label.textContent = a || b < N - 1 ? `${sec(pl.time(a))} ~ ${sec(pl.time(b + 1))}만 반복 (전체 ${sec(pl.time(N))})` : `전체 ${sec(pl.time(N))} 반복`;
      for (const c of p.querySelectorAll('.seg button')) c.classList.toggle('on', +c.dataset.s === s);
    };
    const keep = () => {
      const g = {}; if (s !== 1) g.s = s; if (a || b < N - 1) Object.assign(g, { a, b, n: N });
      if (Object.keys(g).length) it.gp = g; else delete it.gp;
      saveMeta(it, me).catch(() => { if (S === me) toast('저장하지 못했습니다'); });
    };
    let d = null;
    bar.addEventListener('pointerdown', e => {   // 가까운 손잡이를 잡는다
      const r = bar.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * (N - 1);
      d = { id: e.pointerId, end: Math.abs(x - b) < Math.abs(x - a) || (a === b && x > b) };
      try { bar.setPointerCapture(e.pointerId); } catch { /* 없어도 된다 */ }
      pl.pause(); move(e);
    });
    const move = e => {
      if (!d || e.pointerId !== d.id) return;
      const r = bar.getBoundingClientRect(), i = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (N - 1));
      if (d.end) b = Math.max(a + 1, i); else a = Math.min(b - 1, i);
      pl.show(d.end ? b : a); draw();
    };
    const up = e => { if (!d || e.pointerId !== d.id) return; d = null; pl.range(a, b); pl.play(); keep(); };
    bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
    p.replaceChildren(
      h('div', { class: 'seg' }, ...[0.25, 0.5, 1, 1.5, 2, 3].map(x => h('button', { type: 'button', data: { s: x }, text: x + '배', onclick: () => { s = x; pl.speed(s); draw(); keep(); } }))),
      label, bar,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'ghost', text: '처음 상태로', onclick: () => { s = 1; a = 0; b = N - 1; pl.range(a, b); pl.speed(s); pl.play(); draw(); keep(); } }),
        h('button', { type: 'button', class: 'main', text: '다 됐어요', onclick: () => { if (V === v && S === me) showItem(); } })));
    draw(); p.hidden = false;
  };
  /* 하트(즐겨찾기) */
  $('vFav').onclick = async () => {
    settle();
    if (!V || !S) return;
    const me = S, it = V.list[V.i], was = it.fav;
    if (was) delete it.fav; else it.fav = 1;
    $('vFav').classList.toggle('on', !was);
    try { await saveMeta(it, me); } catch { if (was) it.fav = was; else delete it.fav; if (S === me) toast('저장하지 못했습니다'); }
    if (S !== me) return;
    if (V && V.list[V.i] === it) $('vFav').classList.toggle('on', !!it.fav);
    if (!$('grid').hidden && !view.sel) { const y = $('grid').scrollTop; render(); $('grid').scrollTop = y; }
  };
  $('vMore').onclick = () => {
    settle();
    if (!V || !S) return;
    const it = V.list[V.i], acts = [];
    if (it.kind === 'note') acts.push(['고치기', () => editNote(it)]);
    else acts.push(['설명 달기', () => editMemo(it)], ['정보 보기', () => showInfo(it)]);
    if (it.kind !== 'note') acts.push(['파일로 꺼내기 (파일 앱 등에 저장)', () => exportItem(it)]);
    sheet('', acts);
  };
  $('vAlbum').onclick = async () => {
    settle();
    if (!V || !S) return;
    const me = S, it = V.list[V.i], f = await askFolder(it.folder);
    if (f === null || S !== me) return;
    try { if (f) await addAlbumName(f, me); await saveMeta({ ...it, folder: f }, me); it.folder = f; }
    catch { if (S === me) dlg({ title: '저장하지 못했습니다', text: '앨범을 바꾸지 못했습니다. 다시 해 주세요.', cancel: null }); return; }
    if (S !== me) return;
    render(); if (V) vHeadText(V, it);
    toast(f ? `"${f}" 앨범에 넣었습니다` : '앨범에서 뺐습니다');
  };
  /* ----- 사진 도구: 편집(editor.js) · 문서 스캔(scan.js) · 그리기와 가리기(markup.js) -----
     원본은 절대 바꾸지 않는다. 결과는 새 사진(또는 PDF 파일)으로 원본 바로 옆에 넣는다. */
  const tools = () => [typeof Editor !== 'undefined' && Editor, typeof Scan !== 'undefined' && Scan, typeof Markup !== 'undefined' && Markup].filter(Boolean);
  const TOOL_MAX = 120 * 1048576;
  /* 편집·그리기·스캔을 하다가 앱을 나가도 하던 것이 남게, 1.5초마다(그리고 잠글 때) 바뀐 것을 암호화해 적어 둔다. 사진은 넣지 않고 "무엇을 했는지"만 적는다. */
  let tooling = null;   // { me, tool, tag, ids, last }
  function keepWork(me) {
    const t = tooling;
    if (!t || t.me !== me || !t.tool.state) return;
    let st = null; try { st = t.tool.state(); } catch { return; }
    const j = st ? JSON.stringify(st) : '';
    if (j === t.last) return;
    t.last = j;
    (st ? Store.putWork(me.key, { tag: t.tag, ids: t.ids, state: st }) : Store.clearWork()).catch(() => { t.last = null; });
  }
  setInterval(() => { if (S && tooling) keepWork(S); }, 1500);
  async function offerWork(me, w) {
    const its = (w.ids || []).map(id => me.items.find(x => x.id === id)), tool = { 편집: typeof Editor !== 'undefined' && Editor, 그림: typeof Markup !== 'undefined' && Markup, 스캔: typeof Scan !== 'undefined' && Scan }[w.tag];
    if (!tool || !its.length || its.some(x => !x)) return Store.clearWork().catch(() => {});
    const go = await dlg({ title: w.tag === '그림' ? '그리던 사진이 있습니다' : w.tag === '스캔' ? '하던 스캔이 있습니다' : '편집하던 사진이 있습니다', img: me.urls.get(its[0].id) || await thumbUrl(me, its[0].id),
      text: '저장하기 전에 앱을 나가서 하던 것을 남겨 두었습니다. 원래 사진은 그대로 있습니다.', ok: '이어서 하기', cancel: '버리기' });
    if (S !== me) return;
    if (!go) return Store.clearWork().catch(() => {});
    return runTool(tool, its, w.tag, w.state);
  }
  async function runTool(tool, its, tag, state) {
    if (!S || job || !its.length) return;
    const me = S, v = V, it0 = its[0], total = its.reduce((a, i) => a + (i.size || 0), 0);
    if (total > TOOL_MAX) return dlg({ title: '너무 큽니다', text: `한 번에 ${sizeText(TOOL_MAX)}까지 됩니다. 고른 것은 ${sizeText(total)}입니다. 나눠서 해 주세요.`, cancel: null });
    let bad = false;
    const blobs = await withJob(async j => {
      const out = [];
      setProg('사진을 여는 중', 0);
      try { for (let n = 0; n < its.length; n++) out.push(await readOut(me, its[n], p => setProg(null, (n + p) / its.length), () => j.stop)); }
      catch { bad = !j.stop; return null; }
      return out;
    });
    if (S !== me) return;
    if (!blobs) return bad ? dlg({ title: '사진을 열 수 없습니다', text: '설정 → 보관함 점검으로 확인해 보세요.', cancel: null }) : undefined;
    if (v && V === v) { v.tok++; freeView(); v.pg = []; }   // 도구를 쓰는 동안 뒤의 큰 사진은 메모리에서 내린다
    const back = () => { if (V && V === v) showItem(); };
    let r = null;
    tooling = { me, tool, tag, ids: its.map(i => i.id), last: state ? JSON.stringify(state) : '' };
    try { r = tool === Scan ? await tool.open({ blobs, name: it0.name || '', state }) : await tool.open({ blob: blobs[0], name: it0.name || '', state }); }
    catch { tooling = null; Store.clearWork().catch(() => {}); if (S === me) { back(); dlg({ title: '도구를 열 수 없습니다', text: '이 사진 형식은 고칠 수 없습니다.', cancel: null }); } return; }
    tooling = null;
    if (S !== me) return;   // 잠겨서 닫혔다: 하던 것은 남겨 둔다
    if (!r) { Store.clearWork().catch(() => {}); return back(); }
    const base = (it0.name || '사진').replace(/\.\w{2,5}$/, ''), pdf = r.kind === 'pdf', outs = pdf ? [r.blob] : r.blobs || [r.blob], made = [];
    const err = await withJob(async () => {
      try {
        for (let n = 0; n < outs.length; n++) {
          setProg(outs.length > 1 ? `저장하는 중 ${n + 1} / ${outs.length}` : '저장하는 중', 0);
          const src = its[Math.min(n, its.length - 1)], name = `${base}_${tag}${outs.length > 1 ? n + 1 : ''}.${pdf ? 'pdf' : 'jpg'}`;
          const th = pdf ? null : await thumbImage(outs[n]).catch(() => null);
          const meta = pdf ? { kind: 'file', name, type: 'application/pdf', added: Date.now(), folder: it0.folder || '' }
            : { kind: 'image', name, type: 'image/jpeg', added: (its.length === outs.length ? src : it0).added + 1, folder: src.folder || '', w: th ? th.extra.w : 0, h: th ? th.extra.h : 0 };
          const id = await Store.addFile(me.key, outs[n], meta, th && th.bytes, p => setProg(null, p), () => false);
          const x = { id, ...meta, size: outs[n].size, chunks: Math.ceil(outs[n].size / Store.CHUNK) };
          me.items.push(x); made.push(x);
        }
      } catch (e) { return e; }
      return null;
    });
    me.items.sort((a, b) => b.added - a.added);
    if (!err) await Store.clearWork().catch(() => {});
    if (S !== me) { if (made.length) lateSaved(); return; }
    if (made.length) view.sel = null;
    render();
    if (V && V === v) {   // 만든 사진을 바로 보여 준다
      const at = v.list.indexOf(it0);
      if (made.length && !pdf && at >= 0) { v.list = [...v.list.slice(0, at), ...made, ...v.list.slice(at)]; v.i = at; }
      showItem();
    }
    if (err) return dlg({ title: '저장하지 못했습니다', cancel: null, text: err.name === 'QuotaExceededError' ? '아이폰 저장 공간이 부족합니다. 원본은 그대로 있습니다. 하던 것도 남아 있어서 다음에 열 때 이어서 할 수 있습니다.' : '저장하는 중에 문제가 생겼습니다. 원본은 그대로 있습니다. 하던 것도 남아 있어서 다음에 열 때 이어서 할 수 있습니다.' });
    toast(pdf ? 'PDF 파일로 저장했습니다. "파일"에 있습니다' : tag === '그림' ? '새 사진으로 저장했습니다. 원본에는 가린 내용이 그대로 있습니다' : '새 사진으로 저장했습니다. 원본은 그대로 있습니다');
  }
  $('vEdit').onclick = () => {
    settle();
    if (!V || !S) return;
    const it = V.list[V.i];
    if (it.kind !== 'image') return toast('사진만 편집할 수 있습니다');
    sheet(isGif(it) ? 'GIF는 첫 장면만 사진으로 만들어집니다' : '', [
      ['편집 (자르기 · 밝기 · 색 · 필터)', () => runTool(Editor, [it], '편집')],
      ['문서 스캔 (반듯하게 펴기 · PDF)', () => runTool(Scan, [it], '스캔')],
      ['그리기 · 글자 · 모자이크', () => runTool(Markup, [it], '그림')]
    ]);
  };
  $('selScan').onclick = () => {
    if (!view.sel || !view.sel.size || job || !S) return;
    const ids = [...view.sel], any = S.items.some(i => view.sel.has(i.id) && i.fix);
    sheet(`고른 ${ids.length}개를`, [['딸깍 보정 (원본은 그대로)', () => fixMany(ids, true)], ...(any ? [['보정 되돌리기', () => fixMany(ids, false)]] : []), ['문서 스캔 · PDF로 만들기', scanSel]]);
  };
  const scanSel = () => {
    if (!view.sel || !view.sel.size || job || !S) return;
    const its = S.items.filter(it => view.sel.has(it.id) && it.kind === 'image').reverse();   // 먼저 찍은 것이 1쪽
    if (!its.length) return dlg({ title: '사진을 골라 주세요', text: '문서 스캔은 사진만 됩니다.', cancel: null });
    if (its.length > 30) return dlg({ title: '너무 많습니다', text: '한 번에 30장까지 됩니다.', cancel: null });
    if (its.length < view.sel.size) toast(`사진이 아닌 ${view.sel.size - its.length}개는 빼고 엽니다`);
    runTool(Scan, its, '스캔');
  };
  $('selPlay').onclick = () => {
    if (!view.sel || !view.sel.size || job || !S) return;
    const by = new Map(S.items.map(it => [it.id, it])), n = view.sel.size, got = [...view.sel].map(id => by.get(id)).filter(it => it && it.kind === 'image'), gifs = got.filter(isGif), its = gifs.length ? gifs : got;   // 고른 순서대로. GIF가 있으면 GIF만, 없으면 사진 슬라이드쇼
    if (!its.length) return dlg({ title: '사진이나 GIF를 골라 주세요', text: '이어보기는 사진과 GIF만 됩니다.', cancel: null });
    view.sel = null; render();
    startPlay(its, its.length < n ? `${gifs.length ? 'GIF가' : '사진이'} 아닌 ${n - its.length}개는 빼고 이어봅니다` : '');
  };
  /* 앨범(또는 하트 목록)을 한 번에 이어보기. 사진과 GIF가 섞여 있으면 무엇을 볼지 묻는다. */
  function playHere(mix) {
    if (!S || job) return;
    const all = playable(), gifs = all.filter(isGif), pics = all.filter(it => !isGif(it));
    const go = its => startPlay(mix ? shuffled(its) : its, mix ? '섞어서 이어봅니다' : '', mix);
    if (!gifs.length || !pics.length) return go(all);
    sheet(mix ? '무엇을 섞어서 볼까요?' : '무엇을 볼까요?', [[`사진만 (${pics.length}장)`, () => go(pics)], [`GIF만 (${gifs.length}개)`, () => go(gifs)], [`사진과 GIF 모두 (${all.length}개)`, () => go(all)]]);
  }
  $('bPlay').onclick = () => playHere(false);
  $('bMix').onclick = () => playHere(true);
  /* GIF를 보는 동안 아이폰 화면이 저절로 꺼지지 않게 한다. 아이폰이 도중에 풀면 다시 건다. */
  const watching = v => !!v.play || isGif(v.list[v.i]);   // 손대지 않고 보고 있는 중: 이어보기, 슬라이드쇼, GIF
  async function stayAwake(v) {
    if (v.awake || v.waking || !navigator.wakeLock) return;
    v.waking = true;
    try {
      const w = await navigator.wakeLock.request('screen');
      if (V !== v) return void w.release().catch(() => {});
      v.awake = w;
      if (w.addEventListener) w.addEventListener('release', () => { if (v.awake === w) v.awake = null; if (V === v && !document.hidden) setTimeout(() => { if (V === v && watching(v)) stayAwake(v); }, 1000); });
    } catch { /* 없어도 된다 */ }
    finally { v.waking = false; }
  }
  function startPlay(its, say, mix) {
    if (!its.length) return;
    openViewer(its[0].id, its);
    if (!V) return;
    const v = V;
    V.play = true; V.zoom = {}; V.mix = !!mix; V.fade = its.some(it => !isGif(it)); stayAwake(v); $('viewer').classList.add('bare');
    toast(say || '톡 누르면 단추가 나오고, 끌어내리면 끝납니다');
  }
  $('vDel').onclick = () => { settle(); if (V && S) deleteCurrent(V.list[V.i]); };
  $('vSave').onclick = () => {
    settle();
    if (!V || !S) return;
    const it = V.list[V.i];
    if (it.kind === 'image' || it.kind === 'video') sendToPhotos([it], 0, false);
    else if (it.kind === 'file') exportItem(it);
    else toast('메모는 사진첩에 넣을 수 없습니다');
  };
  async function editMemo(it, v) {
    const me = S;
    const r = await dlg({ title: '설명', ok: '저장', draft: { memo: it.id, saved: { memo: it.memo || '' } }, fields: [{ key: 'memo', label: '이 사진에 대한 설명', value: (v ? v.memo : it.memo) || '', area: true }] });
    if (S !== me) return;
    if (!r) return dropDraft();
    try { await saveMeta({ ...it, memo: r.memo }, me); }
    catch (e) { if (await saveFailed(me, e, { memo: it.id, v: r })) editMemo(it, r); return; }
    await dropDraft();
    it.memo = r.memo;
    if (V && V.list[V.i] === it) $('vMemo').textContent = it.memo;
  }
  async function deleteCurrent(it) {
    const me = S;
    if (!await dlg({ title: '이것을 지울까요?', text: (it.kind === 'note' ? `메모 "${it.title || '제목 없음'}"\n` : '') + TRASH_TEXT, ok: '지우기', img: me.urls.get(it.id) }) || S !== me) return;
    const n = await moveTrash([it.id]);
    if (S !== me) return;
    render();
    if (!n) return delFailed(0, 1);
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
      try { await navigator.share({ files: [f] }); return true; }
      catch (e) {   // 예전에는 실패해도 저장된 것으로 여겨서, 백업이 없는데 "마쳤습니다"라고 나왔다
        if (e.name !== 'AbortError' && S) await dlg({ title: '저장하지 못했습니다', text: '아이폰이 공유 창을 열지 못해서 파일이 저장되지 않았습니다. 다시 눌러 주세요.', cancel: null });
        return false;
      } finally { shareDone(); }
    }
    const u = URL.createObjectURL(blob), a = h('a', { href: u, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
    return true;
  }
  async function exportItem(it) {
    const me = S;
    if (job) return;
    const blob = await withJob(j => {
      setProg('꺼낼 준비를 하는 중', 0);
      return readOut(me, it, p => setProg(null, p), () => j.stop).catch(() => null);
    });
    if (!blob || S !== me) return;
    const go = await dlg({ title: '꺼낼 준비가 되었습니다', text: '꺼낸 파일은 암호가 풀린 상태입니다. 저장한 곳에서는 누구나 볼 수 있습니다.', ok: '꺼내기' });
    if (go) await save(blob, it.fix ? fileName(it) : it.name || ('file-' + it.id.slice(0, 6)));
  }

  /* ================= 설정 ================= */
  $('bMenu').onclick = () => sheet(`설정 · ${APP_VER}`, [
    ['암호 바꾸기', changePass],
    ['가짜 암호 만들기 · 바꾸기', setDecoy],
    [`자동 잠금: ${(S.cfg.idle || 3)}분 동안 안 만지면`, setIdle],
    [`슬라이드쇼: 사진 한 장에 ${showSec()}초`, () => sheet('사진 한 장을 몇 초 동안 볼까요?', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => [`${n}초`, async () => { S.cfg.show = n; await saveCfg(); }]))],
    [`백업 파일 만들기 · ${bkText()}`, backup],
    ['백업 파일에서 되살리기', () => openPicker('inRestore')],
    ['보관함 점검 (전부 제대로 들어 있는지)', checkVault],
    [`비번 치면 먼저 나오는 화면: ${S.cfg.first === 'album' ? '보관함' : '카메라'}`, setFirst],
    ['저장 공간 보기', showSpace]
  ]);
  async function changePass() {
    const me = S;
    const old = await askCode('지금 쓰는 암호');
    if (!old || S !== me) return;
    const nw = await askTwice('새 암호');
    if (!nw || S !== me) return;
    let err = null;
    try { await Store.changePass(old, nw, me); } catch (e) { err = e; }
    // 그 사이에 잠겼으면 계산기 위에 창을 띄우지 않고, 다음에 열 때 알린다
    if (S !== me) { notice = { real: me.real, text: err ? '암호를 바꾸지 못했습니다. 예전 암호 그대로입니다' : '암호가 새것으로 바뀌었습니다' }; return; }
    await dlg(err ? { title: '바꾸지 못했습니다', text: err.message, cancel: null } : { title: '암호를 바꿨습니다', cancel: null });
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
    let err = null;
    try {
      if (!me.real) throw new Error('지금 암호가 맞지 않습니다');
      if (me.unread) throw new Error('저장소를 다 읽지 못한 상태입니다. 앱을 완전히 닫았다 다시 연 뒤에 해 주세요.');
      // 열쇠를 먼저 저장하고 암호를 바꾼다. 순서가 반대면 도중에 나갔을 때 가짜 보관함 열쇠를 잃는다.
      me.cfg.decoy = await Store.decoyKey(real, fake, me.cfg.decoy);
      await saveCfg(me);
      await Store.setDecoy(real, fake, me.cfg.decoy);
    } catch (e) { err = e; }
    if (S !== me) { notice = { real: me.real, text: err ? '가짜 암호를 정하지 못했습니다. 다시 해 주세요' : '가짜 암호가 정해졌습니다' }; return; }
    await dlg(err ? { title: '정하지 못했습니다', text: err.message, cancel: null } : { title: '가짜 암호를 정했습니다', cancel: null });
  }
  function setFirst() {
    sheet('비번을 치면 무엇이 먼저 나올까요?', [['카메라', 'cam'], ['보관함', 'album']].map(([t, v]) => [t, async () => { S.cfg.first = v; await saveCfg(); toast(`다음부터 ${t}${v === 'cam' ? '가' : '이'} 먼저 나옵니다`); }]));
  }
  function setIdle() {
    sheet('안 만지면 몇 분 뒤에 잠글까요?', [1, 3, 10].map(m => [`${m}분`, async () => { S.cfg.idle = m; await saveCfg(); }]));
  }
  async function showSpace() {
    let t = '이 기기에서는 알 수 없습니다.';
    try {
      const e = await navigator.storage.estimate();
      const kept = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      const c = k => S.items.filter(k).length;
      const raw = (await Store.keys('items')).length;   // 저장소에 들어 있는 항목 전부(가짜 보관함 것·설정 포함)
      const tr = S.trash.length ? `\n휴지통 ${S.trash.length}개 (${sizeText(S.trash.reduce((a, i) => a + (i.size || 0), 0))}) — 비우면 그만큼 공간이 생깁니다` : '';
      t = `지금 쓰는 양: ${sizeText(e.usage || 0)}\n쓸 수 있는 양: 약 ${sizeText(e.quota || 0)}\n\n` +
        `보관 ${S.items.length}개 — 사진 ${c(i => i.kind === 'image' && !isGif(i))} · GIF ${c(isGif)} · 영상 ${c(i => i.kind === 'video')} · 메모 ${c(i => i.kind === 'note')} · 파일 ${c(i => i.kind === 'file')}${tr}\n` +
        `저장소 안의 항목 수: ${raw}개 (설정·가짜 보관함 것 포함)\n\n` +
        (kept ? '아이폰이 이 자료를 함부로 지우지 않도록 설정되어 있습니다.' : '아이폰이 공간이 모자랄 때 이 자료를 지울 수도 있습니다. 백업을 꼭 만들어 두세요.');
    } catch { /* 그대로 둔다 */ }
    await dlg({ title: '저장 공간', text: t, cancel: null });
  }
  /* 백업 기록 cfg.bk = { at: 마지막으로 백업한 때, ids: 백업된 것(번호 앞 12자리) }. 파일 하나를 저장할 때마다 적어서, 도중에 그만둬도 이어서 할 수 있다. */
  const bkId = id => id.slice(0, 12);
  const unsaved = () => { const has = new Set((S.cfg.bk && S.cfg.bk.ids) || []); return S.items.filter(i => !has.has(bkId(i.id))); };
  const bkDays = () => Math.floor((Date.now() - S.cfg.bk.at) / 86400000);
  const bkText = () => !S.cfg.bk ? '아직 안 함' : `마지막 ${bkDays() ? bkDays() + '일 전' : '오늘'}`;
  /* 보관함 맨 위의 백업 알림: 백업 안 된 것이 있고, 한 번도 안 했거나 30일이 지났을 때만 */
  function bkNote() {
    const n = unsaved().length, due = n && (!S.cfg.bk || bkDays() >= 30);
    $('bkNote').hidden = !due || view.page !== 'all' || !!view.sel;
    $('bkNote').textContent = due ? `백업 안 된 것 ${n}개 · 눌러서 백업하기` : '';
  }
  $('bkNote').onclick = () => { if (S && !job) backup(); };
  function backup() {
    if (job || !S) return;
    const fresh = unsaved(), sum = a => sizeText(a.reduce((x, i) => x + (i.size || 0), 0));
    if (!S.cfg.bk || fresh.length === S.items.length) return runBackup(false);
    sheet('무엇을 백업할까요?', [
      [`새로 넣은 것만 (${fresh.length}개 · ${sum(fresh)})`, () => runBackup(true)],
      [`처음부터 전부 (${S.items.length}개 · ${sum(S.items)})`, () => runBackup(false)]
    ]);
  }
  async function runBackup(onlyNew) {
    const me = S;
    if (job || !me) return;
    // 새로 넣은 것만 할 때도 모든 것의 정보(앨범·설명·메모)는 넣는다. 원본 조각만 새것 위주로 넣어서 작다.
    const fresh = new Set(unsaved().map(i => i.id)), had = onlyNew && me.cfg.bk ? me.cfg.bk.ids : [], kept = new Set(had);
    const all = me.items.map(i => ({ id: i.id, chunks: i.chunks || 0, thin: onlyNew && !fresh.has(i.id), look: !!i.fix })).sort((a, b) => b.thin - a.thin);
    if (me.cfgId) all.push({ id: me.cfgId, chunks: 0, cfg: true });
    if (!all.length) return dlg({ title: '백업할 것이 없습니다', cancel: null });
    const parts = Store.planBackup(all, 150 * Store.CHUNK);
    const day = (d => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`)(new Date());
    const go = await dlg({
      title: '백업 파일 만들기', ok: '시작',
      text: `파일 ${parts.length}개로 나뉩니다. 암호화된 그대로 들어 있어서 암호 없이는 열 수 없습니다.\n\n` +
        (onlyNew ? '전에 만든 백업 파일을 지우지 마세요. 되살릴 때는 전에 만든 것과 이번 것을 모두 한꺼번에 골라야 합니다.' : `되살릴 때는 ${parts.length}개를 한꺼번에 골라야 합니다.`) +
        `\n\n휴지통 사진${me.trash.length ? ` ${me.trash.length}개` : ''}은 빠집니다.` +
        (me.real && me.cfg.decoy ? '\n\n가짜 보관함의 사진은 여기에 들어가지 않습니다.' : '')
    });
    if (!go || S !== me) return;
    const lost = new Set(), stamp = String(Date.now() % 86400000).padStart(8, '0');
    for (let p = 0; p < parts.length; p++) {
      let err = null, stop = false;
      const r = await withJob(async j => {
        setProg(`백업 파일 ${p + 1} / ${parts.length} 만드는 중`, 0);
        try { return await Store.makeBackup(parts[p], x => setProg(null, x), () => j.stop); } catch (e) { err = e; stop = j.stop; return null; }
      });
      if (S !== me) return;
      if (!r) return dlg({ title: '백업을 끝내지 못했습니다', cancel: null,
        text: (stop ? '그만두기를 눌러서 멈췄습니다.' : `오류: ${(err && (err.message || err.name)) || '알 수 없음'}`) + `\n\n${parts.length}개 중 ${p}개를 저장했습니다.` + (p ? ' 저장한 파일은 지우지 마세요. 다음에 "새로 넣은 것만"을 고르면 이어서 할 수 있습니다.' : ' 다시 만들어 주세요.') });
      r.missing.forEach(x => lost.add(x));
      for (;;) {   // 저장 창을 취소하면 넘어가지 않고 다시 묻는다
        if (!await dlg({ title: `백업 파일 ${p + 1} / ${parts.length}`, text: '저장할 곳을 골라 주세요. "파일에 저장"을 권합니다.', ok: '저장하기', cancel: '백업 그만두기' })) return;
        if (await save(r.blob, `calc-${day}-${onlyNew ? 'new-' + stamp + '-' : ''}${p + 1}of${parts.length}.bin`)) break;
        if (S !== me) return;
      }
      // 마지막 조각까지 저장된 것만 "백업됨"으로 적는다
      const later = new Set(parts.slice(p + 1).flat().map(r => r.id));
      for (const r of parts[p]) if (!later.has(r.id) && !lost.has(r.id) && r.id !== me.cfgId) kept.add(bkId(r.id));
      me.cfg.bk = { at: Date.now(), ids: [...kept] };
      await saveCfg(me).catch(() => {});
      if (S !== me) return;
    }
    render();
    const names = me.items.filter(i => lost.has(i.id)).map(i => i.name || '(이름 없음)');
    await dlg({ title: '백업을 마쳤습니다', cancel: null, text: `백업 파일 ${parts.length}개를 저장했습니다.\n\n컴퓨터에도 옮겨 두세요. 이 아이폰에만 있으면 아이폰을 잃어버렸을 때 되살릴 수 없습니다.` + (names.length ? `\n\n조각이 빠져서 백업되지 않은 것 ${names.length}개:\n${names.join('\n')}` : '') });
  }
  async function doRestore(files) {
    if (job) return;
    files.sort((a, b) => a.name.localeCompare(b.name, 'en'));   // 날짜 차례대로: 나중 백업의 정보가 남는다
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
    // 설정은 세지 않는다. v28 까지 만든 백업에는 설정 표시가 없어서, 그때는 원본이 있는 것만 센다.
    const text = (r.marked || !r.light ? `${r.ok - r.cfg}개를 되살렸습니다.` : `사진·영상·파일 ${r.ok - r.light}개를 되살렸습니다.\n(메모와 설정도 되살렸지만 세지 않았습니다)`) + (r.fixed ? `\n빠진 조각을 채워서 고친 것: ${r.fixed}개` : '') + (r.bad ? `\n${r.bad}개는 조각이 모자라서 뺐습니다. 백업 파일을 전부 골랐는지 확인해 주세요.` : '');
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
    $('sheet').onclick = e => { if (e.target === $('sheet')) closeSheet(); };
  }
  let dlgRes = null;
  /* 글을 쓰는 창이 열려 있으면 { info, inputs, from }. 잠기거나 앱이 꺼져도 글이 남게 쓰는 동안 저장해 둔다. */
  let dlgDraft = null, draftT = 0;
  function keepDraft(me) {
    clearTimeout(draftT);
    if (!me || !dlgDraft) return;
    const v = {}; let changed = false;
    for (const k in dlgDraft.inputs) { v[k] = dlgDraft.inputs[k].value; if (v[k] !== dlgDraft.from[k]) changed = true; }
    if (changed) Store.putDraft(me.key, { ...dlgDraft.info, v }).catch(() => {});
  }
  const dropDraft = () => { clearTimeout(draftT); return Store.clearDraft().catch(() => {}); };
  function closeDlg(v) { clearTimeout(draftT); dlgDraft = null; $('dlg').hidden = true; $('dlg').replaceChildren(); const r = dlgRes; dlgRes = null; if (r) r(v); }
  // onOk: 확인을 누른 그 처리 안에서 바로 실행할 일(작은 창 열기처럼 "누른 순간"에만 되는 것)
  function dlg({ title = '', text = '', fields = [], ok = '확인', cancel = '취소', pick = [], onOk = null, img = null, draft = null }) {
    closeDlg(null);
    return new Promise(res => {
      dlgRes = res;
      const inputs = {}, p = h('div', { class: 'panel' });
      if (title) p.append(h('h2', { text: title }));
      if (img) p.append(h('img', { class: 'pv', src: img, alt: '' }));
      if (text) p.append(h('p', { text }));
      for (const f of fields) {
        const el = f.area ? h('textarea', { rows: '8' }) : h('input', { type: 'text', autocomplete: 'off' });
        el.value = f.value || ''; el.placeholder = f.label || '';
        inputs[f.key] = el; p.append(el);
        if (draft) el.addEventListener('input', () => { clearTimeout(draftT); draftT = setTimeout(() => keepDraft(S), 700); });
      }
      if (draft) dlgDraft = { info: draft, inputs, from: draft.saved || Object.fromEntries(fields.map(f => [f.key, f.value || ''])) };
      if (pick.length) p.append(h('div', { class: 'chips' }, ...pick.map(v => h('button', { type: 'button', text: v, onclick: () => { inputs[fields[0].key].value = v; } }))));
      const row = h('div', { class: 'row' });
      if (cancel) row.append(h('button', { type: 'button', class: 'ghost', text: cancel, onclick: () => closeDlg(null) }));
      row.append(h('button', {
        type: 'button', class: 'main', text: ok,
        onclick: () => { const o = {}; for (const k in inputs) o[k] = inputs[k].value; if (onOk) onOk(); closeDlg(fields.length ? o : true); }
      }));
      p.append(row);
      $('dlg').replaceChildren(p); $('dlg').hidden = false;
    });
  }

  /* ================= 시작 ================= */
  $('sNew').onclick = async () => {
    const code = await askTwice('새 암호 정하기');
    if (!code) return;
    const n = left;
    try {
      await Store.create(code);
      hasVault = true;
      const s = await Store.unlock(code);
      if (left !== n || document.hidden) return show('calc');   // 만드는 사이에 나갔다
      await enter(s, true);
      if (!S) return;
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
        reloadWhenLocked = true; maybeReload();
      });
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
    try { hasVault = !!(await Store.header()); }
    catch { $('setupWarn').textContent = '저장소를 열 수 없습니다. 사파리의 "개인정보 보호 브라우징"에서는 쓸 수 없습니다.'; $('setupWarn').hidden = false; }
    draw(); show(hasVault ? 'calc' : 'setup');
  })();
})();
