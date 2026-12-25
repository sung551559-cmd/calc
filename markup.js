'use strict';
/* 사진 위에 그리기 · 글자 · 도형 · 가리기.
   모든 것을 "사진의 실제 픽셀" 좌표로 기억하고, 미리보기와 저장이 같은 그리기 함수(paint)를 쓴다.
   그래야 보이는 자리와 저장되는 자리가 어긋나지 않는다. */
const Markup = (() => {
  // 아이폰은 이보다 넓은 캔버스를 조용히 빈 그림으로 만들 수 있다
  const MAXPX = 16777216;
  const PREV = 1600, MINI = 256, TILE = 1024, ZOOM = 10;
  const COLORS = [['#ffffff', '흰색'], ['#000000', '검은색'], ['#ff3b30', '빨강'], ['#ff9f0a', '주황'], ['#ffd60a', '노랑'], ['#34c759', '초록'], ['#0a84ff', '파랑'], ['#bf5af2', '보라']];
  const FONT = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  // 굵기 범위: 사진 크기(가로·세로의 기하평균)에 대한 비율
  const RANGE = { pen: [.003, .04], hl: [.012, .09], shape: [.003, .04], hide: [.04, .25], text: [.018, .3] };
  const ICON = {
    undo: ['M8 4L4 8l4 4', 'M4 8h10.5a5.5 5.5 0 0 1 0 11H10'],
    redo: ['M16 4l4 4-4 4', 'M20 8H9.5a5.5 5.5 0 0 0 0 11H14'],
    trash: ['M4 7h16', 'M9 7V4.5h6V7', 'M6 7l1 13h10l1-13', 'M10 11v5.5', 'M14 11v5.5'],
    pen: ['M4 20l1.2-4.2L16.3 4.7a2.1 2.1 0 0 1 3 3L8.2 18.8z', 'M14.2 6.8l3 3'],
    hl: ['M8.5 12.5L16.8 4.2l3.8 3.8-8.3 8.3z', 'M8.5 12.5l-1.2 3.8-2.8 3.2h5l1.3-1.5 1.5-1.7'],
    eraser: ['M8.7 19.5l-4.9-4.9a1.5 1.5 0 0 1 0-2.1l8.5-8.5a1.5 1.5 0 0 1 2.1 0l5.3 5.3a1.5 1.5 0 0 1 0 2.1l-8.1 8.1z', 'M8 8.3l7.5 7.5', 'M8.7 19.5H20'],
    text: ['M5 7.5V5h14v2.5', 'M12 5v14.5', 'M9 19.5h6'],
    shape: ['M3.5 9.5h11v11h-11z', 'M9.5 6.3a5.7 5.7 0 1 1 8.2 8'],
    hide: ['M4 4l16 16', 'M9.5 5.6A9.7 9.7 0 0 1 12 5.3c5.2 0 8.4 4.4 9.3 6.7-.4 1-1.2 2.3-2.4 3.5', 'M6.2 7.3C4.3 8.7 3.1 10.7 2.7 12c.9 2.3 4.1 6.7 9.3 6.7 1.7 0 3.1-.4 4.4-1.1', 'M9.9 9.9a3 3 0 0 0 4.2 4.2'],
    arrow: ['M5 19L19 5', 'M9.5 5H19v9.5'],
    rect: ['M4 5.5h16v13H4z'],
    ellipse: ['M12 5c5 0 8.5 3 8.5 7s-3.5 7-8.5 7-8.5-3-8.5-7 3.5-7 8.5-7z'],
    line: ['M5 19L19 5'],
    brush: ['M4 15c2.5-6 4.5-8.5 6-7.5 2.2 1.5-3 8.5-.5 9.5 2 .8 4.5-7 7-6 1.8.8-.5 4.5 3.5 4.5'],
    box: ['M4 8V5h3', 'M17 5h3v3', 'M20 16v3h-3', 'M7 19H4v-3', 'M10.5 5h3', 'M10.5 19h3', 'M4 10.8v2.4', 'M20 10.8v2.4'],
    add: ['M12 5v14', 'M5 12h14']
  };
  const TOOLS = [['pen', '펜'], ['hl', '형광펜'], ['eraser', '지우개'], ['text', '글자'], ['shape', '도형'], ['hide', '가리기']];
  const SHAPES = [['arrow', '화살표'], ['rect', '네모'], ['ellipse', '동그라미'], ['line', '줄']];
  const HIDES = [['mosaic', '모자이크'], ['blur', '흐리게'], ['black', '검은 칠']];

  let S = null; // 지금 열린 화면. 닫히면 null — 늦게 끝난 작업은 S !== me 로 알아채고 그만둔다

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (cls, text, fn, label) => { const b = el('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); b.addEventListener('click', fn); return b; };
  const icon = name => {
    const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    for (const d of ICON[name]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); }
    return s;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const ctxOf = (c, o) => { const x = c.getContext('2d', o); if (!x) throw new Error('메모리가 부족합니다'); return x; };
  const drop = c => { if (c) c.width = c.height = 0; };
  const wait = ms => new Promise(r => setTimeout(r, ms));

  async function decode(blob) {
    const url = URL.createObjectURL(blob), img = new Image();
    try { img.src = url; await img.decode(); return img; }
    catch { throw new Error('사진을 열 수 없습니다'); }
    finally { URL.revokeObjectURL(url); }
  }

  /* ── 가리기 자료 ───────────────────────────────────────────
     가린 자리는 원본 픽셀로 만들지 않는다. 긴 변 256점으로 줄인 사진을 다시 넓게 평균 낸
     아주 작은 색 판만 쓰므로, 저장된 사진 어디에도 되살릴 정보가 남지 않는다. */
  function makeHider(src, w, h) {
    let c = src, own = false;
    const k = Math.min(1, MINI / Math.max(w, h)), mw = Math.max(1, Math.round(w * k)), mh = Math.max(1, Math.round(h * k));
    // 한 번에 확 줄이면 점을 건너뛰므로 반씩 줄인다
    for (;;) {
      const nw = Math.max(mw, Math.ceil(c.width / 2)), nh = Math.max(mh, Math.ceil(c.height / 2));
      const n = canvas(nw, nh); ctxOf(n, { willReadFrequently: true }).drawImage(c, 0, 0, nw, nh);
      if (own) drop(c);
      c = n; own = true;
      if (nw === mw && nh === mh) break;
    }
    const d = ctxOf(c).getImageData(0, 0, mw, mh).data; drop(c);
    // 누적합: 어떤 네모의 평균도 바로 구한다
    const W = mw + 1, sat = new Float64Array(W * (mh + 1) * 3);
    for (let y = 0; y < mh; y++) for (let ch = 0; ch < 3; ch++) {
      let run = 0;
      for (let x = 0; x < mw; x++) { run += d[(y * mw + x) * 4 + ch]; sat[((y + 1) * W + x + 1) * 3 + ch] = sat[(y * W + x + 1) * 3 + ch] + run; }
    }
    const mean = (cx, cy, r, out, o) => { // 사진 좌표의 중심과 반지름 → 평균색
      const sx = mw / w, sy = mh / h;
      const x0 = clamp(Math.floor((cx - r) * sx), 0, mw - 1), x1 = clamp(Math.ceil((cx + r) * sx), x0 + 1, mw);
      const y0 = clamp(Math.floor((cy - r) * sy), 0, mh - 1), y1 = clamp(Math.ceil((cy + r) * sy), y0 + 1, mh), n = (x1 - x0) * (y1 - y0);
      for (let ch = 0; ch < 3; ch++) out[o + ch] = (sat[(y1 * W + x1) * 3 + ch] - sat[(y0 * W + x1) * 3 + ch] - sat[(y1 * W + x0) * 3 + ch] + sat[(y0 * W + x0) * 3 + ch]) / n;
    };
    const avg = [0, 0, 0]; mean(w / 2, h / 2, Math.max(w, h), avg, 0);
    const base = Math.max(12, Math.sqrt(w * h) / 26), steps = [1, 1.5, 2.25, 3.4].map(v => Math.round(base * v)), cache = new Map();
    const make = (kind, i) => {
      const B = steps[i], cell = kind === 'mosaic' ? B : B / 2.5, pad = 1;
      const gw = Math.ceil(w / cell) + 2 * pad, gh = Math.ceil(h / cell) + 2 * pad;
      let a = new Float32Array(gw * gh * 3);
      const r = kind === 'mosaic' ? B : B * .8; // 칸보다 두 배 넓게 평균 → 이웃 칸과 섞인다
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) mean(clamp((x - pad + .5) * cell, 0, w), clamp((y - pad + .5) * cell, 0, h), r, a, (y * gw + x) * 3);
      if (kind === 'blur') for (let pass = 0; pass < 3; pass++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const b = new Float32Array(a.length);
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) for (let ch = 0; ch < 3; ch++) {
          const p = (Math.max(0, y - dy) * gw + Math.max(0, x - dx)) * 3 + ch, q = (Math.min(gh - 1, y + dy) * gw + Math.min(gw - 1, x + dx)) * 3 + ch, m = (y * gw + x) * 3 + ch;
          b[m] = (a[p] + 2 * a[m] + a[q]) / 4;
        }
        a = b;
      }
      // 칸마다 무작위로 조금 흔든다: 글자를 하나씩 대입해 칸 색을 맞춰 보는 방법을 막는다
      const rnd = crypto.getRandomValues(new Uint8Array(gw * gh > 65536 ? 65536 : gw * gh)), amp = kind === 'mosaic' ? 7 : 2.5;
      const cv = canvas(gw, gh), x2 = ctxOf(cv), im = x2.createImageData(gw, gh);
      for (let j = 0; j < gw * gh; j++) {
        const nz = (rnd[j % rnd.length] / 255 * 2 - 1) * amp;
        for (let ch = 0; ch < 3; ch++) im.data[j * 4 + ch] = a[j * 3 + ch] + nz;
        im.data[j * 4 + 3] = 255;
      }
      x2.putImageData(im, 0, 0);
      return { cv, cell, x: -pad * cell };
    };
    return {
      steps, base,
      avg: 'rgb(' + avg.map(v => Math.round(v)).join(',') + ')',
      get(kind, side) { // side: 가린 곳의 짧은 변. 큰 글자를 가리면 칸도 함께 커진다
        let i = steps.findIndex(v => v >= side / 3); if (i < 0) i = steps.length - 1;
        const key = kind + i; if (!cache.has(key)) cache.set(key, make(kind, i));
        return cache.get(key);
      },
      free() { for (const m of cache.values()) drop(m.cv); cache.clear(); sat.fill(0); }
    };
  }

  /* ── 그리기 (미리보기·저장 공용) ── m = {s, x, y}: 캔버스 = 사진 × s + (x, y) */
  function trace(c, p) {
    c.beginPath(); c.moveTo(p[0], p[1]);
    const n = p.length;
    if (n === 2) { c.lineTo(p[0] + .1, p[1]); return; } // 길이 0인 선은 그려지지 않는다
    for (let i = 2; i < n - 2; i += 2) c.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
    c.lineTo(p[n - 2], p[n - 1]);
  }
  function strokeVar(c, p, q, w) { // 누르는 힘에 따라 굵기가 변하는 선: 곡선을 잘게 나눠 굵기를 이어 준다
    const n = q.length, W = i => w * (.35 + 1.3 * q[i]);
    if (n === 1) { c.lineWidth = W(0); trace(c, p); c.stroke(); return; }
    let ax = p[0], ay = p[1], aw = W(0);
    for (let i = 1; i < n; i++) {
      const last = i === n - 1, x = p[i * 2], y = p[i * 2 + 1];
      const ex = last ? x : (x + p[i * 2 + 2]) / 2, ey = last ? y : (y + p[i * 2 + 3]) / 2, ew = last ? W(i) : (W(i) + W(i + 1)) / 2;
      let px = ax, py = ay;
      for (let k = 1; k <= 4; k++) {
        const t = k / 4, u = 1 - t, nx = u * u * ax + 2 * u * t * x + t * t * ex, ny = u * u * ay + 2 * u * t * y + t * t * ey;
        c.beginPath(); c.moveTo(px, py); c.lineTo(nx === px && ny === py ? nx + .1 : nx, ny); c.lineWidth = aw + (ew - aw) * t; c.stroke();
        px = nx; py = ny;
      }
      ax = ex; ay = ey; aw = ew;
    }
  }
  const LH = 1.25, PADX = .38, PADY = .16;
  const textBox = t => { const w = (t.tw + PADX * 2) * t.size, h = (t.lines.length * LH + PADY * 2) * t.size; return { x: t.x - w / 2, y: t.y - h / 2, w, h }; };
  const lum = c => { const n = parseInt(c.slice(1), 16); return ((n >> 16) * .3 + ((n >> 8) & 255) * .59 + (n & 255) * .11) / 255; };
  const backOf = c => lum(c) > .5 ? '#000000' : '#ffffff';

  function boundsOf(it) {
    if (it.k === 'box') return { x: it.x, y: it.y, w: it.w, h: it.h };
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < it.p.length; i += 2) { x0 = Math.min(x0, it.p[i]); x1 = Math.max(x1, it.p[i]); y0 = Math.min(y0, it.p[i + 1]); y1 = Math.max(y1, it.p[i + 1]); }
    const r = it.w / 2; return { x: x0 - r, y: y0 - r, w: x1 - x0 + it.w, h: y1 - y0 + it.w };
  }
  function drawMap(c, map, smooth) {
    c.imageSmoothingEnabled = smooth; // 모자이크는 칸이 또렷하게, 흐리게는 부드럽게
    c.drawImage(map.cv, map.x, map.x, map.cv.width * map.cell, map.cv.height * map.cell);
    c.imageSmoothingEnabled = true;
  }
  function paintHide(c, it, m, H) {
    const black = it.h1 === 'black';
    const b = boundsOf(it);
    if (it.k === 'box' && black) { c.fillStyle = '#000'; c.fillRect(b.x, b.y, b.w, b.h); return; }
    if (black) { c.strokeStyle = '#000'; c.lineWidth = it.w; trace(c, it.p); c.stroke(); return; }
    const map = H.get(it.h1, it.side || Math.min(b.w, b.h)), smooth = it.h1 === 'blur';
    if (it.k === 'box') {
      c.save(); c.beginPath(); c.rect(b.x, b.y, b.w, b.h); c.clip();
      // 평균색을 먼저 깐다: 색 판이 어디선가 비쳐도 원본이 아니라 평균색이 비친다
      c.fillStyle = H.avg; c.fillRect(b.x, b.y, b.w, b.h); drawMap(c, map, smooth); c.restore(); return;
    }
    // 붓 자국 모양으로 오려 붙이기. 사진 크기 캔버스를 하나 더 쓰지 않도록 작은 조각으로 나눠 한다
    const X0 = Math.max(0, Math.floor(b.x * m.s + m.x) - 1), Y0 = Math.max(0, Math.floor(b.y * m.s + m.y) - 1);
    const X1 = Math.min(c.canvas.width, Math.ceil((b.x + b.w) * m.s + m.x) + 1), Y1 = Math.min(c.canvas.height, Math.ceil((b.y + b.h) * m.s + m.y) + 1);
    if (X1 <= X0 || Y1 <= Y0) return;
    const t = canvas(Math.min(TILE, X1 - X0), Math.min(TILE, Y1 - Y0)), x = ctxOf(t);
    for (let oy = Y0; oy < Y1; oy += TILE) for (let ox = X0; ox < X1; ox += TILE) {
      const tw = Math.min(TILE, X1 - ox), th = Math.min(TILE, Y1 - oy);
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, t.width, t.height);
      x.setTransform(m.s, 0, 0, m.s, m.x - ox, m.y - oy);
      x.lineCap = x.lineJoin = 'round'; x.lineWidth = it.w; x.strokeStyle = H.avg; trace(x, it.p); x.stroke();
      x.globalCompositeOperation = 'source-atop'; drawMap(x, map, smooth);
      c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(t, 0, 0, tw, th, ox, oy, tw, th); c.restore();
    }
    drop(t);
  }
  function paint(c, it, m, H) {
    c.setTransform(m.s, 0, 0, m.s, m.x, m.y);
    c.lineCap = c.lineJoin = 'round'; c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    if (it.t === 'hide') { paintHide(c, it, m, H); return; }
    if (it.t === 'text') {
      const b = textBox(it), s = it.size;
      if (it.bg) {
        const r = Math.min(.28 * s, b.h / 2);
        c.beginPath(); c.moveTo(b.x + r, b.y); c.arcTo(b.x + b.w, b.y, b.x + b.w, b.y + b.h, r); c.arcTo(b.x + b.w, b.y + b.h, b.x, b.y + b.h, r);
        c.arcTo(b.x, b.y + b.h, b.x, b.y, r); c.arcTo(b.x, b.y, b.x + b.w, b.y, r); c.closePath(); c.fillStyle = backOf(it.c); c.fill();
      }
      c.font = '600 ' + s + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillStyle = it.c;
      it.lines.forEach((ln, i) => c.fillText(ln, it.x, b.y + (PADY + (i + .5) * LH + .35) * s));
      return;
    }
    c.strokeStyle = it.c; c.lineWidth = it.w;
    if (it.t === 'pen') { if (it.q) strokeVar(c, it.p, it.q, it.w); else { trace(c, it.p); c.stroke(); } return; }
    if (it.t === 'hl') {
      // 선 전체를 한 번에 칠하므로 같은 선이 겹쳐도 진해지지 않는다.
      // 곱하기(글자는 검게 남음) + 옅은 덧칠(어두운 사진에서도 보임)
      trace(c, it.p);
      c.globalCompositeOperation = 'multiply'; c.globalAlpha = .6; c.stroke();
      c.globalCompositeOperation = 'source-over'; c.globalAlpha = .2; c.stroke();
      c.globalAlpha = 1; return;
    }
    const [x0, y0, x1, y1] = it.p; c.beginPath();
    if (it.k === 'rect') c.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    else if (it.k === 'ellipse') c.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
    else {
      c.moveTo(x0, y0); c.lineTo(x1, y1);
      if (it.k === 'arrow') for (const [i, h] of arrowHead(it).entries()) i ? c.lineTo(h[0], h[1]) : (c.moveTo(h[0], h[1]), c.lineTo(x1, y1));
    }
    c.stroke();
  }
  function arrowHead(it) {
    const [x0, y0, x1, y1] = it.p, len = Math.hypot(x1 - x0, y1 - y0), a = Math.atan2(y1 - y0, x1 - x0), L = Math.min(Math.max(it.w * 4.2, len * .16), len * .7);
    return [-1, 1].map(k => [x1 - L * Math.cos(a + k * .52), y1 - L * Math.sin(a + k * .52)]);
  }

  /* ── 지우개가 닿았는지 ── */
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }
  function outline(it) {
    if (it.t !== 'shape') return [it.p];
    const [a, b, c, d] = it.p;
    if (it.k === 'rect') return [[a, b, c, b, c, d, a, d, a, b]];
    if (it.k === 'ellipse') { const o = []; for (let i = 0; i <= 48; i++) o.push((a + c) / 2 + (c - a) / 2 * Math.cos(i * Math.PI / 24), (b + d) / 2 + (d - b) / 2 * Math.sin(i * Math.PI / 24)); return [o]; }
    return it.k === 'arrow' ? [it.p, ...arrowHead(it).map(h => [c, d, h[0], h[1]])] : [it.p];
  }
  function touches(it, x, y, r) {
    if (it.t === 'text' || it.k === 'box') { const b = it.t === 'text' ? textBox(it) : it, e = it.t === 'text' ? r / 2 : 0; return x >= b.x - e && x <= b.x + b.w + e && y >= b.y - e && y <= b.y + b.h + e; }
    const R = it.w / 2 + (it.t === 'hide' ? 0 : r);
    return outline(it).some(p => { if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= R; for (let i = 0; i < p.length - 2; i += 2) if (segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= R) return true; return false; });
  }

  /* ── 화면 ── */
  const items = () => S.work || S.hist[S.hi];
  const find = id => items().find(i => i.id === id);
  const widthOf = (tool, v) => { const [a, b] = RANGE[tool]; return S.G * a * Math.pow(b / a, v / 100); };
  const sliderOf = (tool, w) => { const [a, b] = RANGE[tool]; return clamp(Math.log(w / S.G / a) / Math.log(b / a) * 100, 0, 100); };

  function commit(list) {
    S.work = null; S.live = null; S.skip = 0;
    S.hist.length = S.hi + 1; S.hist.push(list); S.hi++;
    if (S.hist.length > 200) { S.hist.shift(); S.hi--; }
    changed();
  }
  function changed() {
    if (S.sel && !find(S.sel)) S.sel = 0;
    S.dirty = true; bars(); redraw();
  }
  function step(d) {
    if (!ready() || S.g || S.pinch) return;
    settle(); const n = S.hi + d; if (n < 0 || n >= S.hist.length) return;
    S.hi = n; changed(); panel();
  }
  const ready = () => S && S.hider && !S.busy && !S.ed && !S.ask;
  function settle() { // 굵기 막대로 글자 크기를 바꾸던 중이면 확정한다
    if (S.live && S.sliding) { const l = S.live; S.sliding = false; commit(items().map(i => i.id === l.id ? l : i)); }
    S.sliding = false;
  }
  function redraw() { if (S && !S.raf) S.raf = requestAnimationFrame(() => { if (S) { S.raf = 0; draw(); } }); }

  function dm() { const r = S.dpr, v = S.view; return { s: v.s * r, x: v.x * r, y: v.y * r }; }
  function photoClip(c, m) { c.setTransform(1, 0, 0, 1, 0, 0); c.beginPath(); c.rect(m.x, m.y, S.w * m.s, S.h * m.s); c.clip(); }
  function draw() {
    if (!S.hider || S.busy || !S.cv.width) return;
    const c = S.cx, m = dm(), W = S.cv.width, H = S.cv.height;
    if (S.dirty || S.cache.width !== W || S.cache.height !== H) {
      if (S.cache.width !== W || S.cache.height !== H) { S.cache.width = W; S.cache.height = H; }
      const k = ctxOf(S.cache); S.dirty = false;
      k.setTransform(1, 0, 0, 1, 0, 0); k.globalAlpha = 1; k.globalCompositeOperation = 'source-over'; k.fillStyle = '#000'; k.fillRect(0, 0, W, H);
      k.save(); k.imageSmoothingQuality = 'high'; k.drawImage(S.prev, m.x, m.y, S.w * m.s, S.h * m.s); photoClip(k, m);
      for (const it of items()) if (it.id !== S.skip) { k.save(); paint(k, it, m, S.hider); k.restore(); }
      k.restore();
    }
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.drawImage(S.cache, 0, 0);
    if (S.live) {
      c.save(); photoClip(c, m); paint(c, S.live, m, S.hider); c.restore();
      if (S.live.k === 'box') frame(c, S.live, m, false);
    }
    const t = S.tool === 'text' && S.sel && (S.live && S.live.id === S.sel ? S.live : find(S.sel));
    if (t) frame(c, textBox(t), m, true);
    if (S.eraseAt) { c.setTransform(S.dpr, 0, 0, S.dpr, 0, 0); c.beginPath(); c.arc(S.eraseAt.x, S.eraseAt.y, 14, 0, 7); c.fillStyle = 'rgba(255,255,255,.35)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = '#fff'; c.stroke(); }
  }
  function frame(c, b, m, handle) {
    const r = S.dpr, x = b.x * m.s + m.x, y = b.y * m.s + m.y, w = b.w * m.s, h = b.h * m.s;
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.lineWidth = 1.5 * r; c.strokeStyle = 'rgba(0,0,0,.5)'; c.strokeRect(x, y, w, h);
    c.setLineDash([6 * r, 4 * r]); c.strokeStyle = '#fff'; c.strokeRect(x, y, w, h);
    if (handle) { c.setLineDash([]); c.beginPath(); c.arc(x + w, y + h, 9 * r, 0, 7); c.fillStyle = '#0a84ff'; c.fill(); c.lineWidth = 2.5 * r; c.strokeStyle = '#fff'; c.stroke(); }
    c.restore();
  }

  /* ── 보는 위치와 크기 ── */
  function fitView() { const s = Math.min(S.sw / S.w, S.sh / S.h); S.fit = s; S.view = { s, x: (S.sw - S.w * s) / 2, y: (S.sh - S.h * s) / 2 }; S.dirty = true; zoomPill(); redraw(); }
  function setView(s, x, y) {
    s = clamp(s, S.fit, S.fit * ZOOM);
    const w = S.w * s, h = S.h * s;
    x = w <= S.sw ? (S.sw - w) / 2 : clamp(x, S.sw - w, 0); y = h <= S.sh ? (S.sh - h) / 2 : clamp(y, S.sh - h, 0);
    S.view = { s, x, y }; S.dirty = true; zoomPill(); redraw();
  }
  const zoomPill = () => { S.pill.hidden = S.view.s < S.fit * 1.02; };
  function resize() {
    if (!S || !S.hider) return;
    const w = S.stage.clientWidth, h = S.stage.clientHeight; if (!w || !h || (w === S.sw && h === S.sh)) return;
    const zoomed = S.view && S.view.s > S.fit * 1.02, v = S.view, cx = zoomed && (S.sw / 2 - v.x) / v.s, cy = zoomed && (S.sh / 2 - v.y) / v.s;
    S.sw = w; S.sh = h; S.dpr = Math.min(3, window.devicePixelRatio || 1);
    S.cv.width = Math.round(w * S.dpr); S.cv.height = Math.round(h * S.dpr);
    fitView(); if (zoomed) setView(v.s, w / 2 - cx * v.s, h / 2 - cy * v.s);
    draw(); // 캔버스 크기를 바꾸면 비므로 바로 다시 그려 깜박임을 막는다
  }

  /* ── 손가락 ── */
  const at = e => { const r = S.rect; return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const toPhoto = p => ({ x: (p.x - S.view.x) / S.view.s, y: (p.y - S.view.y) / S.view.s });
  const press = e => e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : null;

  function down(e) {
    if (!ready() || e.button > 0) return;
    e.preventDefault();
    const pen = e.pointerType === 'pen';
    if (S.penId != null && !pen) return; // 펜으로 쓰는 동안 닿은 손바닥은 무시
    S.rect = S.cv.getBoundingClientRect();
    if (e.isPrimary && S.ptr.size) { cancel(); S.ptr.clear(); } // 떼는 신호를 놓친 손가락 정리
    if (S.ptr.size >= 2) return;
    // 이미 한참 그리던 선이면 스친 손가락 때문에 버리지 않는다
    if (S.ptr.size === 1 && S.g && S.g.len > 80 && performance.now() - S.g.t0 > 700) return;
    try { S.cv.setPointerCapture(e.pointerId); } catch { /* 없어도 된다 */ }
    settle(); S.ptr.set(e.pointerId, at(e)); S.tap = null;
    if (pen) S.penId = e.pointerId;
    if (S.ptr.size === 1) begin(e); else { cancel(); pinchStart(); }
  }
  function begin(e) {
    const s = at(e), p = toPhoto(s), T = S.tool, id = ++S.ids;
    const g = S.g = { id: e.pointerId, t0: performance.now(), len: 0, s0: s, last: s, p0: p, kind: T };
    if (T === 'pen' || T === 'hl' || (T === 'hide' && S.hideMode === 'brush')) {
      const q = T === 'pen' ? press(e) : null;
      S.live = { id, t: T, w: widthOf(T, S.wid[T]), c: S.color[T], p: [p.x, p.y] };
      if (q != null) S.live.q = [q];
      if (T === 'hide') { S.live.k = 'brush'; S.live.h1 = S.hide; }
    } else if (T === 'eraser') { S.work = items(); S.eraseAt = s; g.hide = null; erase(s, s); }
    else if (T === 'text') textDown(g, s, p);
    redraw();
  }
  function move(e) {
    if (!S || !S.ptr.has(e.pointerId)) return;
    e.preventDefault();
    S.ptr.set(e.pointerId, at(e));
    if (S.pinch) { pinchMove(); return; }
    const g = S.g; if (!g || g.id !== e.pointerId) return;
    let evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null; if (!evs || !evs.length) evs = [e];
    for (const ev of evs) step1(g, ev);
    redraw();
  }
  function step1(g, e) {
    const s = at(e), p = toPhoto(s), d = Math.hypot(s.x - g.last.x, s.y - g.last.y), T = g.kind, L = S.live;
    if (T === 'pen' || T === 'hl' || (T === 'hide' && L && L.k === 'brush')) {
      if (d < 1.5) return; // 너무 촘촘한 점은 선을 떨리게 한다
      L.p.push(p.x, p.y); if (L.q) L.q.push(press(e) ?? L.q[L.q.length - 1]);
    } else if (T === 'eraser') { erase(g.last, s); S.eraseAt = s; }
    else if (T === 'shape' || T === 'hide') {
      if (Math.hypot(s.x - g.s0.x, s.y - g.s0.y) < 6 && !L) return;
      if (T === 'shape') S.live = { id: S.ids, t: 'shape', k: S.shape, w: widthOf('shape', S.wid.shape), c: S.color.shape, p: [g.p0.x, g.p0.y, p.x, p.y] };
      else S.live = boxItem(g.p0, p);
    } else if (T === 'text') textMove(g, s, p);
    g.len += d; g.last = s;
  }
  function boxItem(a, b) { // 바깥쪽 정수 픽셀로 넓혀 가장자리에 원본이 반쯤 비치지 않게 한다
    const x0 = clamp(Math.floor(Math.min(a.x, b.x)), 0, S.w), y0 = clamp(Math.floor(Math.min(a.y, b.y)), 0, S.h), x1 = clamp(Math.ceil(Math.max(a.x, b.x)), 0, S.w), y1 = clamp(Math.ceil(Math.max(a.y, b.y)), 0, S.h);
    return { id: S.ids, t: 'hide', k: 'box', h1: S.hide, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function up(e) {
    if (!S || !S.ptr.has(e.pointerId)) return;
    const lost = e.type === 'pointercancel', g = S.g;
    if (!lost && g && g.id === e.pointerId) step1(g, e);
    S.ptr.delete(e.pointerId); if (S.penId === e.pointerId) S.penId = null;
    if (S.pinch) { pinchEnd(); return; }
    if (!g || g.id !== e.pointerId) return;
    if (lost) { cancel(); return; }
    S.g = null; S.eraseAt = null;
    const L = S.live;
    if (g.kind === 'eraser') {
      const w = S.work; S.work = null;
      if (w !== items()) { commit(w); if (g.hide) toast('가린 곳을 지웠어요. 원래 사진이 보입니다.'); } else redraw();
    } else if (g.kind === 'text') textUp(g);
    else if (L && !(L.k === 'box' && (L.w < 1 || L.h < 1))) {
      // 손가락을 뗀 점까지 정확히 잇는다
      if (L.t === 'pen' || L.t === 'hl' || L.k === 'brush') { const p = toPhoto(g.last), n = L.p.length; if (n > 2 && (L.p[n - 2] !== p.x || L.p[n - 1] !== p.y)) { L.p.push(p.x, p.y); if (L.q) L.q.push(L.q[L.q.length - 1]); } }
      commit(L.t === 'hide' && L.h1 !== 'black' ? joinHide([...items(), L]) : [...items(), L]);
    } else { S.live = null; redraw(); }
  }
  function joinHide(list) { // 큰 글자를 가는 붓으로 여러 번 덮으면 이어진 자국 전체를 한 덩어리로 보고 더 세게 가린다
    const me = list[list.length - 1], g = S.hider.base / 2, set = new Set([me]);
    let u = boundsOf(me), more = true;
    while (more) {
      more = false;
      for (const it of list) {
        if (set.has(it) || it.t !== 'hide' || it.h1 !== me.h1) continue;
        const b = boundsOf(it); if (b.x > u.x + u.w + g || b.x + b.w < u.x - g || b.y > u.y + u.h + g || b.y + b.h < u.y - g) continue;
        const x = Math.min(u.x, b.x), y = Math.min(u.y, b.y); u = { x, y, w: Math.max(u.x + u.w, b.x + b.w) - x, h: Math.max(u.y + u.h, b.y + b.h) - y };
        set.add(it); more = true;
      }
    }
    const side = Math.min(u.w, u.h); return list.map(it => set.has(it) ? { ...it, side: Math.max(side, it.side || 0) } : it);
  }
  function cancel() { S.g = null; S.work = null; S.live = null; S.skip = 0; S.eraseAt = null; S.tap = null; S.dirty = true; redraw(); }
  function erase(a, b) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4)), g = S.g, r = 11 / S.view.s;
    for (let i = 0; i <= n; i++) {
      const p = toPhoto({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n }), out = new Set();
      for (let j = S.work.length - 1; j >= 0; j--) {
        const it = S.work[j]; if (!touches(it, p.x, p.y, r)) continue;
        if (it.t !== 'hide') { if (!g.hide) { g.hide = false; out.add(it.id); } continue; }
        // 가린 곳은 거기서 바로 시작했을 때만 지운다: 선을 지우다 비밀이 드러나지 않게
        if (g.hide === null && i === 0 && g.len === 0) g.hide = true;
        if (g.hide) out.add(it.id);
        break; // 가린 곳 아래에 숨은 것은 건드리지 않는다
      }
      if (out.size) { S.work = S.work.filter(it => !out.has(it.id)); S.dirty = true; }
    }
    if (g.hide === null) g.hide = false;
  }

  function pinchStart() {
    const [a, b] = [...S.ptr.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    S.pinch = { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), mx, my, v: S.view };
    const t = S.tool === 'text' && S.sel && find(S.sel);
    if (t) { // 고른 글자 위에서 벌리면 사진이 아니라 글자 크기가 바뀐다
      const B = textBox(t), e = 24 / S.view.s, inside = q => { const p = toPhoto(q); return p.x > B.x - e && p.x < B.x + B.w + e && p.y > B.y - e && p.y < B.y + B.h + e; };
      if (inside({ x: mx, y: my }) || inside(a) || inside(b)) { S.pinch.t = t; S.skip = t.id; S.live = t; S.dirty = true; }
    }
  }
  function pinchMove() {
    if (S.ptr.size < 2) return;
    const [a, b] = [...S.ptr.values()], P = S.pinch, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, k = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) / P.d;
    if (P.t) { S.live = { ...P.t, size: textSize(P.t.size * k), x: clamp(P.t.x + (mx - P.mx) / S.view.s, 0, S.w), y: clamp(P.t.y + (my - P.my) / S.view.s, 0, S.h) }; redraw(); return; }
    const s = clamp(P.v.s * k, S.fit, S.fit * ZOOM), f = s / P.v.s;
    setView(s, mx - (P.mx - P.v.x) * f, my - (P.my - P.v.y) * f);
  }
  function pinchEnd() {
    const P = S.pinch, l = S.live; S.pinch = null;
    if (P.t && l && l !== P.t) { commit(items().map(i => i.id === l.id ? l : i)); panel(); } else cancel();
  }

  /* ── 글자 ── */
  const textSize = v => clamp(v, S.G * RANGE.text[0], S.G * RANGE.text[1]);
  function layout(text, wrap) { // 줄 나눔을 한 번만 정해 두어 미리보기와 저장이 똑같게 한다. 단위는 글자 크기의 배수
    const c = S.cx, lines = []; c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.font = '600 100px ' + FONT;
    const W = s => c.measureText(s).width / 100;
    for (const raw of text.replace(/\t/g, ' ').split('\n')) {
      let cur = '';
      for (const word of raw.split(/(?<= )/)) {
        if (!cur || W((cur + word).trimEnd()) <= wrap) cur += word; else { lines.push(cur.trimEnd()); cur = word; }
        while (W(cur.trimEnd()) > wrap) { // 띄어쓰기 없는 긴 글은 글자 단위로 끊는다
          const ch = Array.from(cur); let n = ch.length - 1; while (n > 1 && W(ch.slice(0, n).join('')) > wrap) n--;
          if (n < 1) break;
          lines.push(ch.slice(0, n).join('')); cur = ch.slice(n).join('');
          if (ch.length <= 1) break;
        }
      }
      lines.push(cur.trimEnd());
    }
    const tw = Math.max(.3, ...lines.map(W)); c.restore(); return { lines, tw };
  }
  const wrapOf = (size, room) => Math.max(3, room * .94 / size - PADX * 2);
  function settleIn(n, q) { // 글자가 사진 밖으로 나가지 않는 자리에 놓는다
    const b = textBox(n), fit = (v, half, max) => half * 2 >= max ? max / 2 : clamp(v, half, max - half);
    n.x = fit(q.x, b.w / 2, S.w); n.y = fit(q.y, b.h / 2, S.h);
  }
  const topText = p => { const l = items(); for (let i = l.length - 1; i >= 0; i--) if (l[i].t === 'text') { const b = textBox(l[i]), ex = Math.max(8, 22 - b.w * S.view.s / 2) / S.view.s, ey = Math.max(6, 22 - b.h * S.view.s / 2) / S.view.s; if (p.x > b.x - ex && p.x < b.x + b.w + ex && p.y > b.y - ey && p.y < b.y + b.h + ey) return l[i]; } return null; };
  function textDown(g, s, p) {
    const sel = S.sel && find(S.sel);
    if (sel) { const b = textBox(sel), hx = (b.x + b.w) * S.view.s + S.view.x, hy = (b.y + b.h) * S.view.s + S.view.y; if (Math.hypot(s.x - hx, s.y - hy) < 24) { g.t = sel; g.size = Math.max(8, Math.hypot(s.x - (sel.x * S.view.s + S.view.x), s.y - (sel.y * S.view.s + S.view.y))); return; } }
    g.t = topText(p); g.was = g.t && S.sel === g.t.id;
  }
  function textMove(g, s, p) {
    if (!g.t || (!g.moved && Math.hypot(s.x - g.s0.x, s.y - g.s0.y) < 6)) return;
    const t = g.t;
    if (!g.moved) { g.moved = true; S.skip = t.id; S.dirty = true; if (S.sel !== t.id) { S.sel = t.id; panel(); } }
    S.live = g.size ? { ...t, size: textSize(t.size * Math.hypot(s.x - (t.x * S.view.s + S.view.x), s.y - (t.y * S.view.s + S.view.y)) / g.size) }
      : { ...t, x: clamp(t.x + p.x - g.p0.x, 0, S.w), y: clamp(t.y + p.y - g.p0.y, 0, S.h) };
  }
  function textUp(g) {
    if (g.moved && S.live) { const l = S.live; commit(items().map(i => i.id === l.id ? l : i)); panel(); return; }
    if (Math.hypot(g.last.x - g.s0.x, g.last.y - g.s0.y) > 10) { redraw(); return; }
    // 아이폰은 "누름(click)" 안에서 불러야 자판이 올라온다. 그래서 할 일만 정해 두고 click 때 한다
    S.tap = () => {
      if (g.size) return;
      if (g.t) { if (g.was) editText(g.t); else { S.sel = g.t.id; panel(); redraw(); } }
      else if (S.sel) { S.sel = 0; panel(); redraw(); }
      else editText(null, g.p0);
    };
    const me = S, f = S.tap; setTimeout(() => { if (S === me && S.tap === f) tapped(); }, 350);
  }
  function tapped() { const f = S && S.tap; if (!f) return; S.tap = null; if (ready()) f(); }

  function editText(t, pos) {
    if (!ready()) return;
    settle();
    let color = t ? t.c : S.color.text, bg = t ? t.bg : S.textBg;
    const ed = S.ed = el('div', 'mk-ed'), ta = el('textarea', 'mk-ta'), mid = el('div', 'mk-edmid');
    ta.rows = 1; ta.spellcheck = false; ta.maxLength = 500; ta.placeholder = '글자를 쓰세요';
    for (const [k, v] of [['autocomplete', 'off'], ['autocorrect', 'off'], ['autocapitalize', 'off'], ['aria-label', '사진에 넣을 글자']]) ta.setAttribute(k, v);
    ta.value = t ? t.text : '';
    const grow = () => { ta.style.height = '0px'; ta.style.height = ta.scrollHeight + 'px'; ta.scrollTop = ta.scrollHeight; };
    const place = () => { const v = window.visualViewport; ed.style.top = (v ? v.offsetTop : 0) + 'px'; ed.style.height = (v ? v.height : window.innerHeight) + 'px'; grow(); };
    const shut = ok => {
      const text = ta.value.replace(/\r/g, '').replace(/\s+$/, ''), v = window.visualViewport;
      if (v) { v.removeEventListener('resize', place); v.removeEventListener('scroll', place); }
      ta.blur(); ta.value = ''; ed.remove(); if (!S) return; S.ed = null; S.root.classList.remove('mk-editing');
      if (window.scrollY) window.scrollTo(0, 0); // 자판이 밀어 올린 화면을 되돌린다
      if (!ok) { redraw(); return; }
      S.color.text = color; S.textBg = bg;
      if (!text.trim()) { if (t) { commit(items().filter(i => i.id !== t.id)); } panel(); redraw(); return; }
      let n;
      if (t) { if (t.text === text && t.c === color && t.bg === bg) { redraw(); return; } n = { ...t, text, c: color, bg }; if (text !== t.text) { n.wrap = wrapOf(t.size, S.w); Object.assign(n, layout(text, n.wrap)); settleIn(n, t); } }
      else {
        const size = textSize(28 / S.view.s), wrap = wrapOf(size, Math.min(S.w, S.sw / S.view.s));
        n = { id: ++S.ids, t: 'text', text, c: color, bg, size, wrap, ...layout(text, wrap), x: 0, y: 0 };
        settleIn(n, pos || toPhoto({ x: S.sw / 2, y: S.sh / 2 }));
      }
      S.sel = n.id; commit(t ? items().map(i => i.id === t.id ? n : i) : [...items(), n]); panel();
    };
    const look = () => {
      ta.style.color = color; ta.style.background = bg ? backOf(color) : lum(color) < .35 ? 'rgba(235,235,240,.85)' : 'transparent';
      ta.style.caretColor = bg || lum(color) < .35 ? color : '#ffd60a'; bgB.setAttribute('aria-pressed', String(!!bg));
    };
    const top = el('div', 'mk-edtop'), bgB = btn('mk-chip', '글자 바탕', () => { bg = !bg; look(); });
    top.append(btn('mk-txt', '취소', () => shut(false)), bgB, btn('mk-txt mk-done', '완료', () => shut(true)));
    // 단추를 눌러도 글자 칸이 초점을 잃지 않게(자판이 내려갔다 올라오지 않게) 한다
    const row = swatches(() => color, c => { color = c; look(); });
    for (const x of [bgB, row]) x.addEventListener('pointerdown', e => e.preventDefault());
    for (const x of [bgB, row]) x.addEventListener('mousedown', e => e.preventDefault());
    mid.append(ta); ed.append(top, mid, row); S.root.append(ed); S.root.classList.add('mk-editing');
    ta.addEventListener('input', grow);
    const v = window.visualViewport; if (v) { v.addEventListener('resize', place); v.addEventListener('scroll', place); }
    S.edOff = () => { if (v) { v.removeEventListener('resize', place); v.removeEventListener('scroll', place); } ta.value = ''; ta.blur(); };
    look(); place(); ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  /* ── 막대와 단추 ── */
  function swatches(get, set) {
    const r = el('div', 'mk-colors'); r.setAttribute('role', 'group'); r.setAttribute('aria-label', '색');
    const all = COLORS.map(([c, name]) => {
      const b = btn('mk-color', null, () => { set(c); mark(); }, name); b.style.setProperty('--c', c); b.dataset.c = c; r.append(b); return b;
    });
    const mark = () => all.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.c === get()))); mark(); return r;
  }
  function slider(tool) {
    const w = el('label', 'mk-slide'), i = el('input', 'mk-range'); i.type = 'range'; i.min = 0; i.max = 100; i.step = 1;
    const t = tool === 'text' && find(S.sel); i.value = t ? sliderOf('text', t.size) : S.wid[tool]; i.setAttribute('aria-label', tool === 'text' ? '글자 크기' : '굵기');
    i.addEventListener('input', () => {
      if (!ready()) return;
      const v = +i.value;
      if (tool === 'text') { const x = find(S.sel); if (!x) return; if (!S.sliding) { S.sliding = true; S.skip = x.id; S.dirty = true; } S.live = { ...x, size: widthOf('text', v) }; redraw(); return; }
      S.wid[tool] = v; const d = Math.max(1, widthOf(tool, v) * S.view.s); S.dot.style.width = S.dot.style.height = d + 'px';
      S.dot.style.background = tool === 'hide' ? 'rgba(255,255,255,.45)' : S.color[tool]; S.dot.hidden = false;
      clearTimeout(S.dotT); S.dotT = setTimeout(() => { if (S) S.dot.hidden = true; }, 700);
    });
    i.addEventListener('change', () => { if (S && S.sliding) settle(); });
    w.append(el('span', 'mk-dot1'), i, el('span', 'mk-dot2')); return w;
  }
  function choice(list, cur, set, cls, icons) {
    const r = el('div', cls); r.setAttribute('role', 'group');
    for (const [k, name] of list) { const b = btn('mk-opt', icons ? null : name, () => { if (!ready()) return; set(k); panel(); redraw(); }, name); if (icons) b.append(icon(k)); b.setAttribute('aria-pressed', String(cur === k)); r.append(b); }
    return r;
  }
  function panel() {
    const A = S.rowA, B = S.rowB, T = S.tool; A.textContent = B.textContent = '';
    for (const b of S.tools.children) b.setAttribute('aria-pressed', String(b.dataset.t === T));
    const colors = k => swatches(() => S.color[k], c => {
      if (!ready()) return;
      S.color[k] = c; const t = k === 'text' && find(S.sel);
      if (t && t.c !== c) { settle(); const cur = find(S.sel); commit(items().map(i => i.id === cur.id ? { ...cur, c } : i)); }
    });
    if (T === 'pen' || T === 'hl') { A.append(slider(T)); B.append(colors(T)); }
    else if (T === 'eraser') { A.append(el('p', 'mk-hint mk-big', '지울 것을 손가락으로 문지르세요.')); B.append(el('p', 'mk-hint', '가린 곳은 그 자리를 바로 눌러야 지워집니다.')); }
    else if (T === 'shape') { A.append(choice(SHAPES, S.shape, k => { S.shape = k; }, 'mk-seg mk-ic', true), slider(T)); B.append(colors(T)); }
    else if (T === 'text') {
      const t = find(S.sel);
      if (t) {
        const bg = btn('mk-chip', '바탕', () => { if (!ready()) return; settle(); const x = find(S.sel); if (!x) return; S.textBg = !x.bg; commit(items().map(i => i.id === x.id ? { ...x, bg: !x.bg } : i)); panel(); }); bg.setAttribute('aria-pressed', String(!!t.bg));
        A.append(btn('mk-chip', '고치기', () => { const x = find(S.sel); if (x) editText(x); }), bg, btn('mk-chip mk-red', '지우기', () => { if (!ready()) return; settle(); const id = S.sel; commit(items().filter(i => i.id !== id)); panel(); }), slider('text'));
        S.color.text = t.c;
      } else { const b = btn('mk-chip mk-add', null, () => editText(null)); b.append(icon('add'), el('span', '', '글자 넣기')); A.append(b, el('p', 'mk-hint', '사진을 눌러도 됩니다.')); }
      B.append(colors('text'));
    } else {
      A.append(choice(HIDES, S.hide, k => { S.hide = k; }, 'mk-seg', false), choice([['brush', '붓'], ['box', '네모']], S.hideMode, k => { S.hideMode = k; }, 'mk-seg', false));
      if (S.hideMode === 'brush') B.append(slider('hide'));
      B.append(el('p', 'mk-hint mk-safe', '비밀번호·숫자는 ‘검은 칠’이 가장 안전해요.'));
    }
  }
  function bars() {
    const n = items().length; S.bUndo.disabled = S.hi === 0; S.bRedo.disabled = S.hi >= S.hist.length - 1; S.bClear.disabled = !n;
  }
  function toast(msg) { const me = S; S.toast.textContent = msg; S.toast.hidden = false; clearTimeout(S.toastT); S.toastT = setTimeout(() => { if (S === me) S.toast.hidden = true; }, 2600); }
  function setTool(t) { if (!ready() || S.g || S.pinch) return; settle(); S.tool = t; S.sel = 0; panel(); redraw(); }

  function build() {
    const root = S.root = el('div', 'overlay mk-root'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', '사진에 그리기');
    const top = el('div', 'mk-top'), mid = el('div', 'mk-mid');
    const ib = (name, label, fn) => { const b = btn('mk-ib', null, fn, label); b.append(icon(name)); b.disabled = true; mid.append(b); return b; };
    S.bUndo = ib('undo', '되돌리기', () => step(-1)); S.bRedo = ib('redo', '다시 하기', () => step(1));
    S.bClear = ib('trash', '전체 지우기', () => { if (!ready() || S.g || S.pinch || !items().length) return; settle(); commit([]); panel(); toast('모두 지웠어요. 되돌리기를 누르면 다시 나옵니다.'); });
    S.bDone = btn('mk-txt mk-done', '완료', save); S.bDone.disabled = true;
    top.append(btn('mk-txt', '취소', askCancel), mid, S.bDone);
    const stage = S.stage = el('div', 'mk-stage'); S.cv = el('canvas', 'mk-cv'); S.cv.width = S.cv.height = 1; S.cx = ctxOf(S.cv); S.cache = canvas(1, 1);
    S.pill = btn('mk-pill', '화면에 맞추기', () => { if (ready() && !S.g && !S.pinch) fitView(); }); S.pill.hidden = true;
    S.dot = el('div', 'mk-dot'); S.dot.hidden = true; S.toast = el('div', 'mk-toast'); S.toast.hidden = true; S.toast.setAttribute('role', 'status');
    S.cover = el('div', 'mk-cover'); S.coverT = el('span', '', '사진을 여는 중…'); S.cover.append(el('i', 'mk-spin'), S.coverT);
    stage.append(S.cv, S.dot, S.pill, S.toast);
    const p = el('div', 'mk-panel'); S.rowA = el('div', 'mk-row'); S.rowB = el('div', 'mk-row'); S.tools = el('div', 'mk-tools');
    for (const [k, name] of TOOLS) { const b = btn('mk-tool', null, () => setTool(k)); b.dataset.t = k; b.append(icon(k), el('span', '', name)); S.tools.append(b); }
    p.append(S.rowA, S.rowB, S.tools); root.append(top, stage, p, S.cover);
    const c = S.cv; c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('click', tapped);
    // 두 손가락 확대가 화면 전체 확대로 번지는 것을 막는다(아이폰 전용 신호)
    S.noZoom = e => e.preventDefault(); root.addEventListener('gesturestart', S.noZoom); stage.addEventListener('touchmove', S.noZoom, { passive: false });
    panel(); document.body.append(root);
    if (window.ResizeObserver) { S.ro = new ResizeObserver(resize); S.ro.observe(stage); }
    window.addEventListener('resize', resize);
  }

  function askCancel() {
    if (!S || S.ed || S.ask || S.busy) return;
    if (S.g || S.pinch) cancel();
    if (!S.hider || !items().length) { finish(null); return; }
    const a = S.ask = el('div', 'mk-ask'), b = el('div', 'mk-card'); a.setAttribute('role', 'alertdialog');
    b.append(el('h2', '', '그린 것을 버릴까요?'), el('p', '', '지금 나가면 그린 것과 가린 것이 사라집니다. 원래 사진은 그대로 있습니다.'));
    b.append(btn('mk-big1', '계속 그리기', () => { a.remove(); S.ask = null; }), btn('mk-big1 mk-red', '버리고 나가기', () => finish(null)));
    a.append(b); S.root.append(a);
  }

  async function save() {
    if (!ready() || S.g || S.pinch) return;
    settle();
    const me = S, list = items(); if (!list.length) { finish(null); return; }
    S.busy = true; S.coverT.textContent = '사진을 만드는 중…'; S.cover.hidden = false; S.bDone.disabled = true;
    let img = null, cv = null;
    try {
      await wait(40); if (S !== me) return; // 안내 글자가 먼저 보이도록 한 박자 쉰다
      drop(me.cache); // 저장하는 동안에는 메모리를 아낀다
      img = await decode(me.blob); if (S !== me) return;
      cv = me.out = canvas(me.w, me.h); const c = ctxOf(cv, { alpha: false });
      c.fillStyle = '#fff'; c.fillRect(0, 0, me.w, me.h); c.imageSmoothingQuality = 'high'; c.drawImage(img, 0, 0, me.w, me.h);
      img.src = ''; img = null;
      let t = performance.now();
      for (const it of list) {
        c.save(); paint(c, it, { s: 1, x: 0, y: 0 }, me.hider); c.restore();
        // 오래 걸리면 중간중간 쉬어 잠금(close)이 끼어들 수 있게 한다
        if (performance.now() - t > 60) { await wait(0); if (S !== me) return; t = performance.now(); }
      }
      const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', .92)); if (S !== me) return;
      drop(cv); me.out = null;
      if (!blob) throw new Error('메모리가 부족합니다');
      finish({ blob, width: me.w, height: me.h });
    } catch (e) {
      if (S !== me) return;
      drop(cv); S.out = null; S.busy = false; S.cover.hidden = true; S.bDone.disabled = false; S.dirty = true; redraw();
      toast('사진을 만들지 못했어요. 그린 것은 그대로 있으니 다시 눌러 주세요.');
    } finally { if (img) img.src = ''; if (S !== me) drop(cv); }
  }

  function teardown() { // 화면과 메모리에서 흔적을 모두 없앤다
    const s = S; S = null; if (!s) return null;
    cancelAnimationFrame(s.raf); clearTimeout(s.dotT); clearTimeout(s.toastT);
    if (s.edOff && s.ed) s.edOff();
    if (s.ro) s.ro.disconnect(); window.removeEventListener('resize', resize);
    if (s.root) { s.root.remove(); s.root.textContent = ''; }
    for (const c of [s.cv, s.cache, s.prev, s.out]) drop(c);
    if (s.hider) s.hider.free();
    s.hist = []; s.work = s.live = s.blob = s.hider = s.tap = null; s.ptr.clear();
    return s;
  }
  function finish(r) { const s = teardown(); if (s) s.resolve(r); }
  const close = () => finish(null);

  function open(opt) {
    close();
    let old = opt.state && Array.isArray(opt.state.list) ? opt.state : null;   // 하다 만 그림을 잇는다
    return new Promise((resolve, reject) => {
      const me = S = { resolve, blob: opt.blob, ptr: new Map(), hist: old ? [[], old.list] : [[]], hi: old ? 1 : 0, ids: old ? Math.max(0, ...old.list.map(i => +i.id || 0)) : 0, work: null, live: null, skip: 0, sel: 0, tool: 'pen', penId: null,
        wid: { pen: 40, hl: 45, shape: 40, hide: 45 }, color: { pen: '#ff3b30', hl: '#ffd60a', shape: '#ff3b30', text: '#ffffff' }, textBg: false, shape: 'arrow', hide: 'mosaic', hideMode: 'brush', view: null, fit: 1, sw: 0, sh: 0, dpr: 1, dirty: true };
      (async () => {
        build();
        const img = await decode(opt.blob);
        try {
          if (S !== me) return;
          let w = img.naturalWidth, h = img.naturalHeight; if (!w || !h) throw new Error('사진을 열 수 없습니다');
          const over = Math.sqrt(MAXPX / (w * h)); if (over < 1) { w = Math.floor(w * over); h = Math.floor(h * over); }
          const k = Math.min(1, PREV / Math.max(w, h));
          me.w = w; me.h = h; me.G = Math.sqrt(w * h);
          if (old && (old.w !== w || old.h !== h)) { me.hist = [[]]; me.hi = 0; }
          me.prev = canvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
          const c = ctxOf(me.prev); c.fillStyle = '#fff'; c.fillRect(0, 0, me.prev.width, me.prev.height); c.imageSmoothingQuality = 'high'; c.drawImage(img, 0, 0, me.prev.width, me.prev.height);
        } finally { img.src = ''; }
        me.hider = makeHider(me.prev, me.w, me.h);
        me.cover.hidden = true; me.bDone.disabled = false; resize(); bars();
      })().catch(e => { if (S === me) { teardown(); reject(e); } });
    });
  }

  const state = () => S && S.w && items().length ? { w: S.w, h: S.h, list: items() } : null;
  return { open, close, state };
})();
