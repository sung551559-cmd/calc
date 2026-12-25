'use strict';
/* 암호화 + 저장. 화면(main.js)과 서비스워커(sw.js)가 함께 쓴다.
   - 암호 → PBKDF2-SHA256 → 잠금열쇠 → 앨범열쇠(무작위 256비트)를 풀어 쓴다.
   - 파일은 1MB 조각마다 AES-256-GCM으로 암호화한다. 암호화 안 된 내용은 저장하지 않는다.
   - 칸(slot)은 늘 2개다. 가짜 앨범이 없으면 무작위 값으로 채워서 있는지 없는지 구별되지 않는다. */
const Store = (() => {
  const CHUNK = 1024 * 1024;
  const ITER = 1000000;
  const MIN_PASS = 4;
  const DB = 'calc-data';
  const te = new TextEncoder(), td = new TextDecoder();
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const hex = u => Array.from(u, b => b.toString(16).padStart(2, '0')).join('');
  const b64 = u => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const newId = () => hex(rnd(16));

  /* ---------- 저장소 ---------- */
  let dbp = null;
  function open() {
    if (!dbp) {
      dbp = new Promise((ok, no) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => {
          for (const s of ['kv', 'items', 'thumbs', 'chunks']) r.result.createObjectStore(s);
        };
        r.onsuccess = () => {
          const db = r.result;
          db.onversionchange = () => { db.close(); dbp = null; };
          db.onclose = () => { dbp = null; };
          ok(db);
        };
        r.onerror = () => { dbp = null; no(r.error); };
      });
    }
    return dbp;
  }
  /* 아이폰은 저장소 연결을 가끔 끊는다("Connection to Indexed Database server lost").
     그때는 새로 연결해서 다시 한다. 같은 칸에 같은 값을 쓰는 일이라 두 번 해도 괜찮다. 공간 부족은 다시 하지 않는다. */
  const retry = async work => {
    for (let k = 0; ; k++) {
      try { return await work(); }
      catch (e) {
        if (k >= 2 || ['QuotaExceededError', 'MissingPart', 'DataError', 'DataCloneError'].includes(e && e.name)) throw e;
        const old = dbp; dbp = null;
        if (old) old.then(db => db.close()).catch(() => {});
        await new Promise(r => setTimeout(r, 200 * (k + 1)));
      }
    }
  };
  const tx = (stores, mode, fn) => retry(() => tx1(stores, mode, fn));
  async function tx1(stores, mode, fn) {
    const db = await open();
    return new Promise((ok, no) => {
      const t = db.transaction(stores, mode);
      let out;
      const r = fn(t);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => ok(out);
      t.onabort = () => no(t.error || new Error('저장이 중단되었습니다'));
      t.onerror = () => {};
    });
  }
  const get = (s, k) => tx([s], 'readonly', t => t.objectStore(s).get(k));
  const put = (s, k, v) => tx([s], 'readwrite', t => t.objectStore(s).put(v, k));
  const keys = (s, range) => tx([s], 'readonly', t => t.objectStore(s).getAllKeys(range));
  const chunkRange = id => IDBKeyRange.bound([id, 0], [id, Infinity]);
  const removeItem = id => tx(['items', 'thumbs', 'chunks'], 'readwrite', t => {
    t.objectStore('items').delete(id);
    t.objectStore('thumbs').delete(id);
    t.objectStore('chunks').delete(chunkRange(id));
  });

  /* ---------- 암호화 ---------- */
  async function enc(key, bytes, aad) {
    const iv = rnd(12);
    const ct = new Uint8Array(await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, bytes));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return out.buffer;
  }
  async function dec(key, buf, aad) {
    const u = new Uint8Array(buf);
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(aad) }, key, u.subarray(12)));
  }
  const importKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function kekOf(pass, header) {
    const base = await crypto.subtle.importKey('raw', te.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: header.salt, iterations: header.iter },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  /* ---------- 암호 칸 ---------- */
  const header = () => get('kv', 'header');
  const seal = async (pass, h, role, raw) => {
    const p = new Uint8Array(33); p[0] = role; p.set(raw, 1);
    return enc(await kekOf(pass, h), p, 'slot');
  };
  const fakeSlot = () => rnd(12 + 33 + 16).buffer;

  async function create(pass) {
    if (await header()) throw new Error('이미 만들어져 있습니다');
    const h = { v: 1, id: newId(), salt: rnd(16), iter: ITER, slots: [fakeSlot(), fakeSlot()] };
    h.slots[rnd(1)[0] & 1] = await seal(pass, h, 1, rnd(32));
    await put('kv', 'header', h);
  }
  async function openSlot(pass, h) {
    const kek = await kekOf(pass, h);
    let hit = null;
    for (let i = 0; i < 2; i++) {
      try { const p = await dec(kek, h.slots[i], 'slot'); hit = { slot: i, real: p[0] === 1, raw: p.slice(1) }; }
      catch { /* 이 칸이 아님 */ }
    }
    return hit;
  }
  async function unlock(pass) {
    const h = await header();
    if (!h) return null;
    const s = await openSlot(pass, h);
    return s && { key: await importKey(s.raw), real: s.real };
  }
  async function changePass(oldPass, newPass, session) {
    const h = await header();
    const s = await openSlot(oldPass, h);
    if (!s || s.real !== session.real) throw new Error('지금 암호가 맞지 않습니다');
    if (await openSlot(newPass, h)) throw new Error('다른 암호를 써 주세요');
    h.slots[s.slot] = await seal(newPass, h, s.real ? 1 : 0, s.raw);
    await put('kv', 'header', h);
  }
  /* 가짜 앨범 열쇠를 돌려준다. 이미 있으면 같은 열쇠에 암호만 바꿔 사진을 잃지 않게 한다. */
  /* 쓸 열쇠를 먼저 정한다. 부르는 쪽이 이것을 저장한 다음에 setDecoy 를 부른다. 그래야 도중에 꺼져도 열쇠를 잃지 않는다.
     열쇠를 잃은 적이 있어도(v28 까지의 문제) 예전 가짜 암호를 그대로 누르면 그 칸에서 열쇠를 되찾는다. */
  async function decoyKey(realPass, decoyPass, oldRawB64) {
    const h = await header();
    const s = await openSlot(realPass, h);
    if (!s || !s.real) throw new Error('지금 암호가 맞지 않습니다');
    const d = await openSlot(decoyPass, h);
    if (d && d.real) throw new Error('다른 암호를 써 주세요');
    return d ? b64(d.raw) : oldRawB64 || b64(rnd(32));
  }
  async function setDecoy(realPass, decoyPass, oldRawB64) {
    const h = await header();
    const s = await openSlot(realPass, h);
    if (!s || !s.real) throw new Error('지금 암호가 맞지 않습니다');
    const raw = unb64(oldRawB64);
    h.slots[1 - s.slot] = await seal(decoyPass, h, 0, raw);
    await put('kv', 'header', h);
  }

  /* ---------- 항목 ---------- */
  const putMeta = async (key, id, meta) =>
    put('items', id, await enc(key, te.encode(JSON.stringify(meta)), id + ':meta'));
  /* 이미 있는 항목의 정보만 고친다. 그 사이에 지워졌으면 아무것도 하지 않는다(지운 사진이 빈 껍데기로 되살아나던 문제). */
  const updateMeta = async (key, id, meta) => {
    const buf = await enc(key, te.encode(JSON.stringify(meta)), id + ':meta');
    return (await tx(['items'], 'readwrite', t => {
      const s = t.objectStore('items'), r = s.getKey(id);
      r.addEventListener('success', () => { if (r.result !== undefined) s.put(buf, id); });
      return r;
    })) !== undefined;
  };
  async function getMeta(key, id) {
    const buf = await get('items', id);
    return buf ? JSON.parse(td.decode(await dec(key, buf, id + ':meta'))) : null;
  }
  /* 열쇠가 안 맞는 것(다른 보관함 것)만 조용히 건너뛴다. 저장소를 읽다 난 오류는 out.unread 로 세어 화면에 알린다.
     예전에는 오류까지 조용히 건너뛰어서, 사진이 있는데도 안 보일 수 있었다. */
  async function list(key) {
    const out = []; out.unread = 0;
    // 한꺼번에 읽어서 여러 개를 같이 푼다(3천 장이면 열리는 데 몇 초씩 걸렸다). 한꺼번에 읽기가 안 되면 아래에서 하나씩 읽는다.
    try {
      let ks = null, bufs = null;
      await retry(async () => { const db = await open(); return new Promise((ok, no) => {
        const t = db.transaction(['items'], 'readonly'), s = t.objectStore('items');
        s.getAllKeys().onsuccess = e => { ks = e.target.result; }; s.getAll().onsuccess = e => { bufs = e.target.result; };
        t.oncomplete = () => ok(); t.onabort = () => no(t.error || new Error('읽기가 중단되었습니다'));
      }); });
      if (ks.length !== bufs.length) throw new Error('개수가 다름');
      for (let i = 0; i < ks.length; i += 200) {
        const got = await Promise.all(ks.slice(i, i + 200).map(async (id, k) => {
          try { return { id, ...JSON.parse(td.decode(await dec(key, bufs[i + k], id + ':meta'))) }; }
          catch (e) { return e.name === 'OperationError' ? null : 0; }
        }));
        for (const x of got) if (x) out.push(x); else if (x === 0) out.unread++;
      }
      return out;
    } catch { out.length = 0; out.unread = 0; }
    for (const id of await keys('items')) {
      let buf;
      try { buf = await get('items', id); }
      catch { try { buf = await get('items', id); } catch { out.unread++; continue; } }
      if (!buf) continue;
      try { out.push({ id, ...JSON.parse(td.decode(await dec(key, buf, id + ':meta'))) }); }
      catch (e) { if (e.name !== 'OperationError') out.unread++; }
    }
    return out;
  }
  const putThumb = async (key, id, bytes) => put('thumbs', id, await enc(key, bytes, id + ':thumb'));
  async function getThumb(key, id) {
    const buf = await get('thumbs', id);
    return buf ? dec(key, buf, id + ':thumb') : null;
  }
  const writing = new Set();   // 지금 쓰고 있는 항목. 청소(sweep)가 건드리지 않고, 새 판 새로고침도 미룬다.
  const oops = (name, msg) => Object.assign(new Error(msg), { name });
  /* 목록에 올리는 마지막 단계. 조각이 n개 다 저장됐는지 저장소에서 직접 세어 보고, 맞을 때만 올린다(한 번에). */
  async function commitItem(key, id, meta, n, thumb) {
    const m = await enc(key, te.encode(JSON.stringify(meta)), id + ':meta');
    const th = thumb ? await enc(key, thumb, id + ':thumb') : null;
    return retry(async () => { const db = await open(); return new Promise((ok, no) => {
      const t = db.transaction(['items', 'thumbs', 'chunks'], 'readwrite', { durability: 'strict' });   // 바로 뒤에 앱이 꺼져도 남게
      let short = false;
      const c = t.objectStore('chunks').count(chunkRange(id));
      c.onsuccess = () => {
        if (c.result !== n) { short = true; t.abort(); return; }
        if (th) t.objectStore('thumbs').put(th, id);
        t.objectStore('items').put(m, id);
      };
      t.oncomplete = () => ok();
      t.onabort = () => no(short ? oops('MissingPart', '저장된 조각이 모자람') : t.error || new Error('저장이 중단되었습니다'));
    }); });
  }
  /* 조각을 모두 쓴 다음에만 목록에 올린다. 중간에 끊기면 반쪽짜리가 보이지 않는다. */
  async function addFile(key, blob, meta, thumb, onProgress, stopped) {
    if (!blob.size) throw oops('EmptyFile', '내용이 비어 있음');
    const id = newId();
    const n = Math.ceil(blob.size / CHUNK);
    writing.add(id);
    try {
      for (let i = 0; i < n; i++) {
        if (stopped()) throw new DOMException('중단', 'AbortError');
        const part = await blob.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
        if (part.byteLength !== Math.min(CHUNK, blob.size - i * CHUNK)) throw oops('ShortRead', '내용을 끝까지 읽지 못함');
        await put('chunks', [id, i], await enc(key, part, id + ':' + i));
        onProgress((i + 1) / n);
      }
      if (stopped()) throw new DOMException('중단', 'AbortError');
      await commitItem(key, id, { ...meta, size: blob.size, chunks: n }, n, thumb);
      return id;
    } catch (e) {
      await removeItem(id).catch(() => {});
      throw e;
    } finally { writing.delete(id); }
  }
  const countChunks = id => tx(['chunks'], 'readonly', t => t.objectStore('chunks').count(chunkRange(id)));
  /* 이름·크기가 같은 저장본이 정말 같은 파일인지: 조각 수가 맞고 첫 조각·끝 조각의 내용이 같아야 한다. 저장본이 깨졌으면 false. */
  async function sameAs(key, it, file) {
    try {
      if (!it.chunks || it.size !== file.size || await countChunks(it.id) !== it.chunks) return false;
      for (const i of new Set([0, it.chunks - 1])) {
        const a = await getChunk(key, it.id, i), b = new Uint8Array(await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer());
        if (a.length !== b.length) return false;
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
      }
      return true;
    } catch { return false; }
  }
  /* 저장된 것을 끝까지 실제로 풀어 본다. 조각이 없거나 깨졌으면 오류가 난다. */
  async function verify(key, it, stopped = () => false) {
    let size = 0;
    for (let i = 0; i < (it.chunks || 0); i++) {
      if (stopped()) throw new DOMException('중단', 'AbortError');
      size += (await getChunk(key, it.id, i)).length;
    }
    if (size !== (it.size || 0)) throw oops('MissingPart', '크기가 맞지 않음');
  }
  /* 가져오기 기록: 앱이 꺼져도 무엇이 안 들어갔는지 알 수 있게 암호화해서 둔다. 다른 보관함의 기록이면 null. */
  const putRun = async (key, run) => put('kv', 'run', await enc(key, te.encode(JSON.stringify(run)), 'run'));
  async function getRun(key) {
    const buf = await get('kv', 'run');
    if (!buf) return null;
    try { return JSON.parse(td.decode(await dec(key, buf, 'run'))); } catch { return null; }
  }
  const clearRun = () => tx(['kv'], 'readwrite', t => { t.objectStore('kv').delete('run'); });
  /* 쓰다 만 메모·설명. 잠겨도 글이 사라지지 않게 암호화해서 둔다. */
  const putDraft = async (key, d) => put('kv', 'draft', await enc(key, te.encode(JSON.stringify(d)), 'draft'));
  async function getDraft(key) {
    const buf = await get('kv', 'draft');
    if (!buf) return null;
    try { return JSON.parse(td.decode(await dec(key, buf, 'draft'))); } catch { return null; }
  }
  /* 하다 만 편집·그림. 쓰다 만 글과 같은 방식으로 암호화해서 둔다. */
  const putWork = async (key, w) => put('kv', 'work', await enc(key, te.encode(JSON.stringify(w)), 'work'));
  async function getWork(key) {
    const buf = await get('kv', 'work');
    if (!buf) return null;
    try { return JSON.parse(td.decode(await dec(key, buf, 'work'))); } catch { return null; }
  }
  const clearWork = () => tx(['kv'], 'readwrite', t => { t.objectStore('kv').delete('work'); });
  const clearDraft = () => tx(['kv'], 'readwrite', t => { t.objectStore('kv').delete('draft'); });
  /* 녹화처럼 조금씩 들어오는 것을 받는 대로 저장한다. 1MB가 찰 때마다 목록 정보도 고쳐 써서,
     중간에 끊겨도 그때까지 찍힌 부분은 남는다. */
  function writer(key, thumb) {
    const id = newId();
    let buf = new Uint8Array(0), n = 0, size = 0, thumbDone = !thumb;
    writing.add(id);
    const flushThumb = async () => { if (!thumbDone) { thumbDone = true; await putThumb(key, id, thumb); } };
    const putPart = async part => { await put('chunks', [id, n], await enc(key, part, id + ':' + n)); n++; size += part.length; };
    return {
      id,
      async write(u, meta) {
        const nb = new Uint8Array(buf.length + u.length);
        nb.set(buf); nb.set(u, buf.length); buf = nb;
        let wrote = false;
        while (buf.length >= CHUNK) { await putPart(buf.subarray(0, CHUNK)); buf = buf.slice(CHUNK); wrote = true; }
        if (wrote) { await flushThumb(); await putMeta(key, id, { ...meta, size, chunks: n, partial: true }); }
      },
      async finish(meta) {
        try {
          if (buf.length) { await putPart(buf); buf = new Uint8Array(0); }
          if (size) { await flushThumb(); await commitItem(key, id, { ...meta, size, chunks: n }, n, null); }
          return { id, size, chunks: n };
        } finally { writing.delete(id); }
      },
      abort: () => { writing.delete(id); return removeItem(id); }
    };
  }
  async function getChunk(key, id, i) {
    const buf = await get('chunks', [id, i]);
    if (!buf) throw new Error('조각이 없습니다');
    return dec(key, buf, id + ':' + i);
  }
  async function readBlob(key, id, meta, onProgress = () => {}, stopped = () => false) {
    const parts = [];
    for (let i = 0; i < meta.chunks; i++) {
      if (stopped()) throw new DOMException('중단', 'AbortError');
      parts.push(new Blob([await getChunk(key, id, i)]));
      onProgress((i + 1) / meta.chunks);
    }
    return new Blob(parts, { type: meta.type });
  }
  /* 가져오다 끊겨 주인 없이 남은 조각을 치운다. 확인과 지우기를 한 번에(한 트랜잭션) 해서,
     그 사이에 저장이 끝난 사진을 잘못 지우지 않는다. 지금 쓰고 있는 것은 건드리지 않는다. */
  async function sweep() {
    const db = await open();
    return new Promise((ok, no) => {
      const t = db.transaction(['items', 'thumbs', 'chunks'], 'readwrite');
      const I = t.objectStore('items'), T = t.objectStore('thumbs'), C = t.objectStore('chunks'), lost = new Set();
      I.getAllKeys().onsuccess = a => {
        const have = new Set(a.target.result), gone = id => !have.has(id) && !writing.has(id);
        T.getAllKeys().onsuccess = b => { for (const id of b.target.result) if (gone(id)) { lost.add(id); T.delete(id); } };
        C.getAllKeys().onsuccess = c => {
          const ids = new Set(c.target.result.map(k => k[0]));
          for (const id of ids) if (gone(id)) { lost.add(id); C.delete(chunkRange(id)); }
        };
      };
      t.oncomplete = () => ok(lost.size);
      t.onabort = () => no(t.error || new Error('정리가 중단되었습니다'));
    });
  }

  /* ---------- 백업 (암호화된 그대로 꺼내고 넣는다) ---------- */
  const MAGIC = 'CALCBK1\n';
  const u32 = n => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
  function planBackup(items, limit) {
    const parts = [[]]; let size = 0;
    for (const it of items) {
      parts[parts.length - 1].push({ id: it.id, meta: true, n: it.chunks || 0, thin: !!it.thin, look: !!it.look, cfg: !!it.cfg });
      if (it.thin) continue;   // 전에 백업한 것: 정보만 넣는다
      for (let i = 0; i < (it.chunks || 0); i++) {
        if (size + CHUNK > limit) { parts.push([]); size = 0; }
        parts[parts.length - 1].push({ id: it.id, i });
        size += CHUNK;
      }
    }
    return parts;
  }
  async function makeBackup(plan, onProgress = () => {}, stopped = () => false) {
    const h = await header();
    const hj = te.encode(JSON.stringify({
      v: 1, id: h.id, salt: b64(h.salt), iter: h.iter, slots: h.slots.map(s => b64(new Uint8Array(s)))
    }));
    const out = [new Blob([MAGIC, u32(hj.length), hj])];
    let count = 0;
    const missing = new Set();   // 조각이 빠진 항목. 이것 때문에 백업 전체가 실패하지 않게 건너뛰고 알린다.
    const add = (info, data) => {
      const j = te.encode(JSON.stringify(info));
      out.push(new Blob([u32(j.length), j, u32(data.byteLength), data]));
      count++;
    };
    for (let p = 0; p < plan.length; p++) {
      if (stopped()) throw new DOMException('중단', 'AbortError');
      const r = plan[p];
      if (r.meta) {
        const m = await get('items', r.id), th = r.thin && !r.look ? null : await get('thumbs', r.id);
        if (m) add({ s: 'items', k: r.id, n: r.n, ...(r.cfg ? { c: 1 } : {}) }, m); else missing.add(r.id);
        if (m && th) add({ s: 'thumbs', k: r.id }, th);
      } else {
        const c = await get('chunks', [r.id, r.i]);
        if (c) add({ s: 'chunks', k: [r.id, r.i] }, c); else missing.add(r.id);
      }
      onProgress((p + 1) / plan.length);
    }
    const end = te.encode(JSON.stringify({ end: count }));
    out.push(new Blob([u32(end.length), end, u32(0)]));
    return { blob: new Blob(out, { type: 'application/octet-stream' }), missing: [...missing] };
  }
  async function readBackupHeader(file) {
    const bytes = async (a, n) => {
      const u = new Uint8Array(await file.slice(a, a + n).arrayBuffer());
      if (u.length !== n) throw new Error('백업 파일이 잘려 있습니다');
      return u;
    };
    const num = async a => new DataView((await bytes(a, 4)).buffer).getUint32(0);
    if (file.size < 12 || td.decode(await bytes(0, 8)) !== MAGIC) throw new Error('이 앱의 백업 파일이 아닙니다');
    const n = await num(8);
    if (n > 65536) throw new Error('백업 파일이 손상되었습니다');
    const j = JSON.parse(td.decode(await bytes(12, n)));
    return {
      bytes, num, start: 12 + n,
      header: { v: j.v, id: j.id, salt: unb64(j.salt), iter: j.iter, slots: j.slots.map(s => unb64(s).buffer) }
    };
  }
  /* 돌려주는 값: { ok: 되살린 수, bad: 조각이 모자라 뺀 수, light: ok 가운데 원본 조각이 없는 것(메모·설정), cfg: 그 가운데 설정으로 표시된 수, marked: 설정 표시가 있는 백업인지 } */
  /* 설정에는 v29 부터 표시(c)를 달아 둔다 */
  async function restore(files, onProgress = () => {}) {
    const heads = [];
    for (const f of files) heads.push(await readBackupHeader(f));
    let cur = await header();
    for (const h of heads) {
      if (h.header.id !== (cur || heads[0].header).id) throw new Error('다른 앨범의 백업 파일이 섞여 있습니다');
    }
    // 목록 정보(items)는 조각이 다 모인 것을 확인한 뒤 맨 나중에 쓴다. 도중에 꺼져도 반쪽짜리가 목록에 남지 않는다.
    // 이미 있는 사진이라도 빠진 조각이 있으면 백업에서 채워 넣는다(fixed).
    const existing = new Set(await keys('items'));
    const haveChunk = new Set((await keys('chunks')).map(k => k[0] + ':' + k[1])), haveThumb = new Set(await keys('thumbs'));
    const total = files.reduce((a, f) => a + f.size, 0);
    const cfgs = new Set(), want = new Map(), metas = new Map(), touched = new Set(), filled = new Set();
    let done = 0;
    try {
      for (let x = 0; x < files.length; x++) {
        const { bytes, num } = heads[x];
        let at = heads[x].start, count = 0, ended = false;
        while (at < files[x].size) {
          const jl = await num(at);
          if (jl > 65536) throw new Error('백업 파일이 손상되었습니다');
          const info = JSON.parse(td.decode(await bytes(at + 4, jl)));
          const dl = await num(at + 4 + jl);
          if ('end' in info) { ended = info.end === count; break; }
          if (!['items', 'thumbs', 'chunks'].includes(info.s)) throw new Error('백업 파일이 손상되었습니다');
          const id = info.s === 'chunks' ? info.k[0] : info.k;
          const old = existing.has(id), data = async () => (await bytes(at + 8 + jl, dl)).buffer;
          writing.add(id);
          if (!old) touched.add(id);
          if (info.s === 'items') { if (info.c) cfgs.add(id); want.set(id, info.n); if (!old) metas.set(id, await data()); }
          else if (info.s === 'thumbs') { if (!haveThumb.has(id)) await put('thumbs', id, await data()); }
          else if (!haveChunk.has(info.k[0] + ':' + info.k[1])) { await put('chunks', info.k, await data()); if (old) filled.add(id); }
          at += 8 + jl + dl; count++;
          onProgress((done + at) / total);
        }
        if (!ended) throw new Error('백업 파일이 잘려 있습니다');
        done += files[x].size;
      }
    } catch (e) {
      for (const id of touched) await removeItem(id).catch(() => {});
      writing.clear();
      throw e;
    }
    let ok = 0, bad = 0, fixed = 0, light = 0, cfg = 0;
    try {
      for (const id of touched) {
        if (metas.has(id) && want.get(id) === await countChunks(id)) { await put('items', id, metas.get(id)); ok++; if (!want.get(id)) light++; if (cfgs.has(id)) cfg++; }
        else { await removeItem(id); bad++; }
      }
      for (const id of filled) if (want.get(id) === await countChunks(id)) fixed++;
      if (!cur) await put('kv', 'header', heads[heads.length - 1].header);   // 가장 나중 백업의 암호
    } finally { writing.clear(); }
    return { ok, bad, fixed, light, cfg, marked: cfgs.size > 0 };
  }

  return {
    CHUNK, MIN_PASS, header, create, unlock, changePass, decoyKey, setDecoy, list, putMeta, updateMeta, getMeta, putThumb, getThumb,
    addFile, writer, getChunk, readBlob, removeItem, sweep, planBackup, makeBackup, restore, newId, get, keys,
    sameAs, verify, countChunks, putRun, getRun, clearRun, putDraft, getDraft, clearDraft, putWork, getWork, clearWork, busy: () => writing.size > 0
  };
})();
