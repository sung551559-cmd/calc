'use strict';
/* GIF를 한 장면씩 직접 그린다. 속도를 바꾸거나 정한 구간만 되풀이할 때 쓴다. 원본은 고치지 않는다.
   장면을 전부 펼쳐 두면 메모리가 모자라므로, 볼 장면만 그때그때 풀어서 캔버스 하나에 그린다. */
const Gif = (() => {
  /* 장면마다 자리·시간·지우는 방법만 읽어 둔다(그림은 아직 풀지 않는다). GIF가 아니면 null. */
  function parse(u) {
    if (u.length < 13 || u[0] !== 71 || u[1] !== 73 || u[2] !== 70) return null;
    const w16 = p => u[p] | u[p + 1] << 8, W = w16(6), H = w16(8), frames = [];
    const table = (p, n) => {   // 색 표 → 캔버스 색(ABGR)
      const t = new Uint32Array(256);
      for (let i = 0; i < n && p + i * 3 + 2 < u.length; i++) t[i] = (0xFF000000 | u[p + i * 3 + 2] << 16 | u[p + i * 3 + 1] << 8 | u[p + i * 3]) >>> 0;
      return t;
    };
    let p = 13, all = null, d = 0, clear = -1, way = 0;
    if (u[10] & 0x80) { const n = 2 << (u[10] & 7); all = table(p, n); p += n * 3; }
    const skip = () => { while (p < u.length && u[p]) p += u[p] + 1; p++; };
    while (p < u.length) {
      if (u[p] === 0x21) {
        if (u[p + 1] === 0xF9) { way = u[p + 3] >> 2 & 7; d = w16(p + 4) * 10; clear = u[p + 3] & 1 ? u[p + 6] : -1; }
        p += 2; skip();
      } else if (u[p] === 0x2C) {
        const f = { x: w16(p + 1), y: w16(p + 3), w: w16(p + 5), h: w16(p + 7), ms: d <= 10 ? 100 : d, clear, way, lace: !!(u[p + 9] & 0x40), pal: all };
        const flag = u[p + 9]; p += 10;
        if (flag & 0x80) { const n = 2 << (flag & 7); f.pal = table(p, n); p += n * 3; }
        f.data = p; p++; skip();
        if (p > u.length + 1) break;   // 잘린 마지막 장면은 버린다
        frames.push(f); d = 0; clear = -1; way = 0;
      } else break;
    }
    return W && H && frames.length ? { W, H, frames } : null;
  }
  /* LZW 풀기. out 에 색 번호를 채운다. */
  const prefix = new Uint16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
  function unpack(u, p, out, total) {
    const min = u[p++], CLR = 1 << min, END = CLR + 1;
    if (min < 1 || min > 11) return 0;
    let size = min + 1, mask = (1 << size) - 1, next = CLR + 2, old = -1, first = 0, bits = 0, have = 0, at = 0, left = 0;
    for (let i = 0; i < CLR && i < 256; i++) { prefix[i] = 0; suffix[i] = i; }
    while (at < total) {
      while (have < size) {
        if (!left) { left = u[p++]; if (!left) return at; }
        if (p >= u.length) return at;
        bits |= u[p++] << have; have += 8; left--;
      }
      let code = bits & mask; bits >>>= size; have -= size;
      if (code === CLR) { size = min + 1; mask = (1 << size) - 1; next = CLR + 2; old = -1; continue; }
      if (code === END) return at;
      if (old < 0) { if (code >= CLR) return at; out[at++] = first = code; old = code; continue; }
      const now = code; let n = 0;
      if (code >= next) { if (code > next) return at; stack[n++] = first; code = old; }
      while (code >= CLR) { stack[n++] = suffix[code]; code = prefix[code]; }
      first = code; stack[n++] = first;
      while (n && at < total) out[at++] = stack[--n];
      if (next < 4096) { prefix[next] = old; suffix[next] = first; next++; if (next > mask && size < 12) { size++; mask = (1 << size) - 1; } }
      old = now;
    }
    return at;
  }
  /* opt.edit: 구간을 고르는 중(아무 장면이나 바로 보여 주도록 중간 상태를 군데군데 기억해 둔다) */
  function player(u, opt = {}) {
    const g = parse(u);
    if (!g) return null;
    const { W, H, frames } = g, N = frames.length;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    cv.naturalWidth = W; cv.naturalHeight = H;   // 크기를 재는 쪽에서 사진과 똑같이 다룰 수 있게
    const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), px = new Uint32Array(img.data.buffer);
    let idx = new Uint8Array(0), at = -1, save = null, a = 0, b = N - 1, speed = 1, timer = 0, due = 0, dead = false;
    const keys = new Map(), step = Math.max(8, Math.ceil(N * W * H * 4 / (40 * 1048576)));   // 기억해 두는 것은 모두 합쳐 40MB 까지
    const undo = i => {   // i 번째 장면을 치운다
      const f = frames[i];
      if (f.way === 3 && save) { px.set(save); return; }
      if (f.way === 2 || f.way === 3) for (let y = f.y; y < Math.min(H, f.y + f.h); y++) px.fill(0, y * W + Math.min(W, f.x), y * W + Math.min(W, f.x + f.w));
    };
    const draw = i => {
      const f = frames[i], total = f.w * f.h;
      save = f.way === 3 && i ? px.slice() : null;
      if (idx.length < total) idx = new Uint8Array(total);
      const got = unpack(u, f.data, idx, total), rows = f.lace ? order(f.h) : null, pal = f.pal;
      if (!pal) return;
      for (let r = 0, q = 0; r < f.h && q < got; r++) {
        const y = f.y + (rows ? rows[r] : r);
        if (y >= H) { q += f.w; continue; }
        const o = y * W + f.x, m = Math.min(f.w, W - f.x, got - q);
        for (let x = 0; x < m; x++) { const c = idx[q + x]; if (c !== f.clear) px[o + x] = pal[c]; }
        q += f.w;
      }
    };
    /* i 번째 장면이 보이는 상태로 만든다 */
    const seek = i => {
      if (at === i) return;
      let from = at < i ? at : -1;
      for (const k of keys.keys()) if (k <= i && k - 1 > from) from = k - 1;
      if (from !== at) { if (from < 0) px.fill(0); else px.set(keys.get(from + 1)); save = null; }
      const jumped = from !== at;
      for (let k = from + 1; k <= i; k++) {
        if (k && !(jumped && k === from + 1)) undo(k - 1);
        if (k && !keys.has(k) && (k === a || (opt.edit && k % step === 0))) keys.set(k, px.slice());   // k 번째를 그리기 직전 상태
        draw(k);
      }
      at = i;
    };
    const show = i => { seek(i); ctx.putImageData(img, 0, 0); };
    const wait = i => Math.max(20, frames[i].ms / speed);
    const tick = () => {
      if (dead) return;
      if (opt.alive && !opt.alive()) return stop();
      const last = at >= b || at < a;
      if (last && opt.onloop && opt.onloop() === true) return;
      if (dead) return;
      show(last ? a : at + 1);
      due = Math.max(due + wait(at), performance.now());
      timer = setTimeout(tick, due - performance.now());
    };
    const play = () => { clearTimeout(timer); if (dead) return; show(a); due = performance.now() + wait(a); timer = setTimeout(tick, wait(a)); };
    const pause = () => clearTimeout(timer);
    const stop = () => { dead = true; clearTimeout(timer); keys.clear(); save = null; cv.width = cv.height = 0; };
    const range = (x, y) => {
      a = Math.max(0, Math.min(N - 1, x | 0)); b = Math.max(a, Math.min(N - 1, y | 0));
      if (!opt.edit) keys.clear();
    };
    /* 처음부터 i 번째 장면 앞까지의 시간(초) */
    const time = i => { let s = 0; for (let k = 0; k < i && k < N; k++) s += frames[k].ms; return s / 1000; };
    return { cv, W, H, n: N, play, pause, stop, show, range, time, speed: s => { speed = s; } };
  }
  /* 한 줄씩 건너 저장된(인터레이스) 그림의 줄 차례 */
  function order(h) {
    const r = [];
    for (const [s, d] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = s; y < h; y += d) r.push(y);
    return r;
  }
  /* 속도만 바꾼 사본. 장면 시간만 고쳐 적으므로 가볍고, 아이폰이 원래 방식대로 매끄럽게 보여 준다. */
  function retime(u, speed) {
    const out = u.slice();
    let p = 13 + (u[10] & 0x80 ? 3 << ((u[10] & 7) + 1) : 0);
    const skip = () => { while (p < u.length && u[p]) p += u[p] + 1; p++; };
    while (p < u.length) {
      if (u[p] === 0x21) {
        if (u[p + 1] === 0xF9) {
          const ms = (u[p + 4] | u[p + 5] << 8) * 10, cs = Math.max(2, Math.min(65535, Math.round((ms <= 10 ? 100 : ms) / speed / 10)));
          out[p + 4] = cs & 255; out[p + 5] = cs >> 8;
        }
        p += 2; skip();
      } else if (u[p] === 0x2C) { const f = u[p + 9]; p += 11 + (f & 0x80 ? 3 << ((f & 7) + 1) : 0); skip(); }
      else break;
    }
    return out;
  }
  return { parse, player, retime };
})();
