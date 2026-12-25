'use strict';
/* 암호화 + 저장. 화면(main.js)과 서비스워커(sw.js)가 함께 쓴다.
   - 암호 → PBKDF2-SHA256 → 잠금열쇠 → 앨범열쇠(무작위 256비트)를 풀어 쓴다.
   - 파일은 1MB 조각마다 AES-256-GCM으로 암호화한다. 암호화 안 된 내용은 저장하지 않는다.
   - 칸(slot)은 늘 2개다. 가짜 앨범이 없으면 무작위 값으로 채워서 있는지 없는지 구별되지 않는다. */
const Store = (() => {
  const CHUNK = 1024 * 1024;
  const ITER = 1000000;
  const MIN_PASS = 8;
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
  async function tx(stores, mode, fn) {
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
  async function setDecoy(realPass, decoyPass, oldRawB64) {
    const h = await header();
    const s = await openSlot(realPass, h);
    if (!s || !s.real) throw new Error('지금 암호가 맞지 않습니다');
    if (await openSlot(decoyPass, h)) throw new Error('다른 암호를 써 주세요');
    const raw = oldRawB64 ? unb64(oldRawB64) : rnd(32);
    h.slots[1 - s.slot] = await seal(decoyPass, h, 0, raw);
    await put('kv', 'header', h);
    return b64(raw);
  }

  /* ---------- 항목 ---------- */
  const putMeta = async (key, id, meta) =>
    put('items', id, await enc(key, te.encode(JSON.stringify(meta)), id + ':meta'));
  async function getMeta(key, id) {
    const buf = await get('items', id);
    return buf ? JSON.parse(td.decode(await dec(key, buf, id + ':meta'))) : null;
  }
  async function list(key) {
    const out = [];
    for (const id of await keys('items')) {
      try { out.push({ id, ...(await getMeta(key, id)) }); } catch { /* 이 앨범 것이 아님 */ }
    }
    return out;
  }
  const putThumb = async (key, id, bytes) => put('thumbs', id, await enc(key, bytes, id + ':thumb'));
  async function getThumb(key, id) {
    const buf = await get('thumbs', id);
    return buf ? dec(key, buf, id + ':thumb') : null;
  }
  /* 조각을 모두 쓴 다음에만 목록에 올린다. 중간에 끊기면 반쪽짜리가 보이지 않는다. */
  async function addFile(key, blob, meta, thumb, onProgress, stopped) {
    const id = newId();
    const n = Math.ceil(blob.size / CHUNK);
    try {
      for (let i = 0; i < n; i++) {
        if (stopped()) throw new DOMException('중단', 'AbortError');
        const part = await blob.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
        await put('chunks', [id, i], await enc(key, part, id + ':' + i));
        onProgress((i + 1) / n);
      }
      if (stopped()) throw new DOMException('중단', 'AbortError');
      if (thumb) await putThumb(key, id, thumb);
      await putMeta(key, id, { ...meta, size: blob.size, chunks: n });
      return id;
    } catch (e) {
      await removeItem(id).catch(() => {});
      throw e;
    }
  }
  /* 녹화처럼 조금씩 들어오는 것을 받는 대로 저장한다. 1MB가 찰 때마다 목록 정보도 고쳐 써서,
     중간에 끊겨도 그때까지 찍힌 부분은 남는다. */
  function writer(key, thumb) {
    const id = newId();
    let buf = new Uint8Array(0), n = 0, size = 0, thumbDone = !thumb;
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
        if (buf.length) { await putPart(buf); buf = new Uint8Array(0); }
        if (size) { await flushThumb(); await putMeta(key, id, { ...meta, size, chunks: n }); }
        return { id, size, chunks: n };
      },
      abort: () => removeItem(id)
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
  /* 가져오다 끊겨 주인 없이 남은 조각을 치운다. */
  async function sweep() {
    const have = new Set(await keys('items'));
    const lost = new Set();
    for (const k of await keys('chunks')) if (!have.has(k[0])) lost.add(k[0]);
    for (const id of await keys('thumbs')) if (!have.has(id)) lost.add(id);
    for (const id of lost) await removeItem(id);
    return lost.size;
  }

  /* ---------- 백업 (암호화된 그대로 꺼내고 넣는다) ---------- */
  const MAGIC = 'CALCBK1\n';
  const u32 = n => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
  function planBackup(items, limit) {
    const parts = [[]]; let size = 0;
    for (const it of items) {
      parts[parts.length - 1].push({ id: it.id, meta: true, n: it.chunks || 0 });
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
    const add = (info, data) => {
      const j = te.encode(JSON.stringify(info));
      out.push(new Blob([u32(j.length), j, u32(data.byteLength), data]));
      count++;
    };
    for (let p = 0; p < plan.length; p++) {
      if (stopped()) throw new DOMException('중단', 'AbortError');
      const r = plan[p];
      if (r.meta) {
        add({ s: 'items', k: r.id, n: r.n }, await get('items', r.id));
        const th = await get('thumbs', r.id);
        if (th) add({ s: 'thumbs', k: r.id }, th);
      } else {
        const c = await get('chunks', [r.id, r.i]);
        if (!c) throw new Error('조각이 없습니다');
        add({ s: 'chunks', k: [r.id, r.i] }, c);
      }
      onProgress((p + 1) / plan.length);
    }
    const end = te.encode(JSON.stringify({ end: count }));
    out.push(new Blob([u32(end.length), end, u32(0)]));
    return new Blob(out, { type: 'application/octet-stream' });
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
  /* 돌려주는 값: { ok: 되살린 수, bad: 조각이 모자라 뺀 수 } */
  async function restore(files, onProgress = () => {}) {
    const heads = [];
    for (const f of files) heads.push(await readBackupHeader(f));
    let cur = await header();
    for (const h of heads) {
      if (h.header.id !== (cur || heads[0].header).id) throw new Error('다른 앨범의 백업 파일이 섞여 있습니다');
    }
    const existing = new Set(await keys('items'));
    const total = files.reduce((a, f) => a + f.size, 0);
    const want = new Map(), touched = new Set();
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
          if (info.s === 'items') want.set(id, info.n);
          if (!existing.has(id)) {
            touched.add(id);
            await put(info.s, info.k, (await bytes(at + 8 + jl, dl)).buffer);
          }
          at += 8 + jl + dl; count++;
          onProgress((done + at) / total);
        }
        if (!ended) throw new Error('백업 파일이 잘려 있습니다');
        done += files[x].size;
      }
    } catch (e) {
      for (const id of touched) await removeItem(id).catch(() => {});
      throw e;
    }
    let ok = 0, bad = 0;
    for (const id of touched) {
      const n = (await keys('chunks', chunkRange(id))).length;
      if (want.has(id) && want.get(id) === n) ok++;
      else { await removeItem(id); bad++; }
    }
    if (!cur) await put('kv', 'header', heads[0].header);
    return { ok, bad };
  }

  return {
    CHUNK, MIN_PASS, header, create, unlock, changePass, setDecoy, list, putMeta, getMeta, putThumb, getThumb,
    addFile, writer, getChunk, readBlob, removeItem, sweep, planBackup, makeBackup, restore, newId, get, keys
  };
})();
