'use strict';
/* 문서 스캔: 종이 찾기 → 네 모서리 맞추기 → 반듯하게 펴기 → 밝기 고르게 → 사진 또는 PDF.
   바깥 도움 없이 이 파일 하나로 계산한다(인터넷 사용 없음). */
const Scan = (() => {
  const FINE = 1200;            // 모서리를 다듬을 때 쓰는 크기(긴 변)
  const COARSE = 360;           // 종이를 처음 찾을 때 쓰는 크기
  const PREV = 1600;            // 화면에 보여 주는 크기
  const MAXPX = 4032 * 3024;    // 아이폰 사파리의 캔버스 한도(약 1677만 점)보다 아래로 묶는다
  const SURE = 0.5;             // 이보다 자신 없으면 사진 전체를 잡아 준다
  const PDF_LONG = 3508;        // A4 를 300dpi 로 인쇄할 때의 긴 변. 더 커도 파일만 커진다

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  /* ───────── 작은 그림 도구 ───────── */
  function freeCanvas(c) { if (c) c.width = c.height = 0; }

  // 칸 평균으로 줄인다. 브라우저마다 다른 축소 방식에 기대지 않아 결과가 늘 같다.
  function boxDown(data, w, h, long) {
    const k = Math.max(1, Math.max(w, h) / long), cw = Math.max(8, Math.round(w / k)), ch = Math.max(8, Math.round(h / k));
    const out = [new Float32Array(cw * ch), new Float32Array(cw * ch), new Float32Array(cw * ch)];
    const xs = new Int32Array(cw + 1);
    for (let x = 0; x <= cw; x++) xs[x] = Math.round(x * w / cw);
    for (let y = 0; y < ch; y++) {
      const y0 = Math.round(y * h / ch), y1 = Math.max(y0 + 1, Math.round((y + 1) * h / ch));
      for (let x = 0; x < cw; x++) {
        const x0 = xs[x], x1 = Math.max(x0 + 1, xs[x + 1]);
        let r = 0, g = 0, b = 0;
        for (let j = Math.min(y0, h - 1); j < y1 && j < h; j++) {
          for (let i = (j * w + Math.min(x0, w - 1)) * 4, e = (j * w + Math.min(x1, w)) * 4; i < e; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
        }
        const n = (y1 - y0) * (x1 - x0), o = y * cw + x;
        out[0][o] = r / n; out[1][o] = g / n; out[2][o] = b / n;
      }
    }
    return { w: cw, h: ch, c: out };
  }

  // 가로·세로 최댓값(또는 최솟값) 거르개
  function rank(a, w, h, r, max) {
    const t = new Float32Array(a.length), o = new Float32Array(a.length), s = max ? 1 : -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = -1e9;
      for (let i = Math.max(0, x - r), e = Math.min(w - 1, x + r); i <= e; i++) { const v = s * a[y * w + i]; if (v > m) m = v; }
      t[y * w + x] = m;
    }
    for (let y = 0; y < h; y++) {
      const j0 = Math.max(0, y - r), j1 = Math.min(h - 1, y + r);
      for (let x = 0; x < w; x++) {
        let m = -1e9;
        for (let j = j0; j <= j1; j++) { const v = t[j * w + x]; if (v > m) m = v; }
        o[y * w + x] = s * m;
      }
    }
    return o;
  }
  // 글자처럼 가늘고 어두운 것을 지운다(넓혔다가 다시 좁히기)
  const closing = (a, w, h, r) => rank(rank(a, w, h, r, true), w, h, r, false);

  function boxBlur(a, w, h, r) {
    const t = new Float32Array(a.length), o = new Float32Array(a.length);
    for (let y = 0; y < h; y++) {
      let s = 0, n = 0;
      for (let x = 0; x < Math.min(r, w); x++) { s += a[y * w + x]; n++; }
      for (let x = 0; x < w; x++) {
        if (x + r < w) { s += a[y * w + x + r]; n++; }
        if (x - r - 1 >= 0) { s -= a[y * w + x - r - 1]; n--; }
        t[y * w + x] = s / n;
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let y = 0; y < Math.min(r, h); y++) { s += t[y * w + x]; n++; }
      for (let y = 0; y < h; y++) {
        if (y + r < h) { s += t[(y + r) * w + x]; n++; }
        if (y - r - 1 >= 0) { s -= t[(y - r - 1) * w + x]; n--; }
        o[y * w + x] = s / n;
      }
    }
    return o;
  }

  /* ───────── 종이 찾기 ───────── */
  // 색이 바뀌는 자리(가장자리 점)를 모은다
  function edgePoints(p, w, h) {
    const n = w * h, L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      L[i] = .3 * p[0][i] + .59 * p[1][i] + .11 * p[2][i];
      A[i] = (p[0][i] - p[1][i]) * .8; B[i] = ((p[0][i] + p[1][i]) / 2 - p[2][i]) * .6;
    }
    // 비스듬한 변은 계단처럼 보여 방향이 흔들린다. 두 번 번지게 해서 고르게 만든다.
    const chs = [L, A, B].map((c) => boxBlur(boxBlur(c, w, h, 1), w, h, 1));
    const mag = new Float32Array(n), dx = new Float32Array(n), dy = new Float32Array(n), sg = new Float32Array(n);
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      let best = 0;
      for (let c = 0; c < 3; c++) {
        const a = chs[c];
        const gx = (a[i + 1] - a[i - 1]) * .5 + (a[i + 1 - w] - a[i - 1 - w] + a[i + 1 + w] - a[i - 1 + w]) * .25;
        const gy = (a[i + w] - a[i - w]) * .5 + (a[i + w - 1] - a[i - w - 1] + a[i + w + 1] - a[i - w + 1]) * .25;
        const m = gx * gx + gy * gy;
        if (m > best) { best = m; dx[i] = gx; dy[i] = gy; }
        if (!c) sg[i] = Math.atan2(gy, gx);   // 밝기 기준의 방향(어느 쪽이 더 밝은가)
      }
      mag[i] = Math.sqrt(best);
    }
    const pts = [];
    for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
      const i = y * w + x, m = mag[i];
      if (m < 1.2) continue;
      const ux = dx[i] / m, uy = dy[i] / m, q = Math.round(uy) * w + Math.round(ux);
      if (m < mag[i + q] || m <= mag[i - q]) continue;   // 가장 가파른 한 줄만 남긴다
      let th = Math.atan2(uy, ux), d = Math.cos(sg[i] - th);
      if (th < 0) { th += Math.PI; d = -d; }
      if (th >= Math.PI) th -= Math.PI;
      pts.push({ x, y, th, w: Math.min(1, Math.sqrt(m / 9)), s: Math.sign(d) });
    }
    return pts;
  }

  const angDiff = (a, b) => { let d = Math.abs(a - b) % Math.PI; return d > Math.PI / 2 ? Math.PI - d : d; };

  // 점들이 많이 늘어선 곧은 줄을 뽑는다
  function findLines(pts, w, h) {
    const NT = 180, R = Math.ceil(Math.hypot(w, h)) + 2, NR = 2 * R + 1, acc = new Float32Array(NT * NR);
    const cs = [], sn = [];
    for (let t = 0; t < NT; t++) { cs.push(Math.cos(t * Math.PI / NT)); sn.push(Math.sin(t * Math.PI / NT)); }
    for (const p of pts) {
      const t0 = Math.round(p.th * NT / Math.PI);
      for (let k = -7; k <= 7; k++) {
        const t = ((t0 + k) % NT + NT) % NT, rho = Math.round(p.x * cs[t] + p.y * sn[t]) + R;
        acc[t * NR + rho] += p.w * (1 - Math.abs(k) * .1);
      }
    }
    const lines = [], need = Math.min(w, h) * .13;
    const sm = new Float32Array(acc.length);
    for (let t = 0; t < NT; t++) for (let r = 1; r < NR - 1; r++) { const i = t * NR + r; sm[i] = acc[i] + .7 * (acc[i - 1] + acc[i + 1]); }
    for (let n = 0; n < 30; n++) {
      let bi = 0, bv = 0;
      for (let i = 0; i < sm.length; i++) if (sm[i] > bv) { bv = sm[i]; bi = i; }
      if (bv < need) break;
      const t = Math.floor(bi / NR), r = bi - t * NR - R;
      for (let k = -6; k <= 6; k++) {
        const tt = t + k, wrap = tt < 0 || tt >= NT, q = (tt + NT) % NT, c = (wrap ? -r : r) + R;
        for (let j = Math.max(0, c - 5); j <= Math.min(NR - 1, c + 5); j++) sm[q * NR + j] = 0;
      }
      const ln = fitLine(pts, { nx: cs[t], ny: sn[t], r }, w, h);
      if (ln && !lines.some((o) => angDiff(o.th, ln.th) < .035 && Math.abs(lineAt(o, w / 2, h / 2) - lineAt(ln, w / 2, h / 2) * Math.sign(o.nx * ln.nx + o.ny * ln.ny)) < 2.5)) lines.push(ln);
    }
    return lines;
  }
  const lineAt = (l, x, y) => l.nx * x + l.ny * y - l.r;

  function fitLine(pts, l, w, h) {
    let near = [];
    for (let it = 0; it < 3; it++) {
      const th = ((Math.atan2(l.ny, l.nx) % Math.PI) + Math.PI) % Math.PI, tol = it ? 2 : 3;
      near = pts.filter((p) => Math.abs(lineAt(l, p.x, p.y)) < tol && angDiff(p.th, th) < .26);
      if (near.length < 12) return null;
      let sw = 0, mx = 0, my = 0, xx = 0, xy = 0, yy = 0;
      for (const p of near) { sw += p.w; mx += p.w * p.x; my += p.w * p.y; }
      mx /= sw; my /= sw;
      for (const p of near) { const a = p.x - mx, b = p.y - my; xx += p.w * a * a; xy += p.w * a * b; yy += p.w * b * b; }
      const dir = .5 * Math.atan2(2 * xy, xx - yy), nx = -Math.sin(dir), ny = Math.cos(dir);
      l = { nx, ny, r: nx * mx + ny * my };
    }
    // 줄을 따라 "점이 있는 자리"를 누적해 두면 어느 구간이든 한 번에 셀 수 있다
    const R = Math.ceil(Math.hypot(w, h)) + 4, N = 2 * R + 1, hit = new Float32Array(N), sig = new Float32Array(N);
    for (const p of near) {
      const t = Math.round(-l.ny * p.x + l.nx * p.y) + R;
      const sgn = p.s * Math.sign(Math.cos(p.th) * l.nx + Math.sin(p.th) * l.ny);
      for (let k = -1; k <= 1; k++) if (t + k >= 0 && t + k < N) { const v = .4 + .6 * p.w; if (v > hit[t + k]) { hit[t + k] = v; sig[t + k] = sgn * v; } }
    }
    const H = new Float32Array(N + 1), S = new Float32Array(N + 1);
    for (let i = 0; i < N; i++) { H[i + 1] = H[i] + hit[i]; S[i + 1] = S[i] + sig[i]; }
    l.H = H; l.S = S; l.R = R; l.th = ((Math.atan2(l.ny, l.nx) % Math.PI) + Math.PI) % Math.PI;
    return l;
  }

  function cross(a, b) {
    const d = a.nx * b.ny - a.ny * b.nx;
    if (Math.abs(d) < 1e-6) return null;
    return { x: (a.r * b.ny - a.ny * b.r) / d, y: (a.nx * b.r - a.r * b.nx) / d };
  }
  const quadArea = (q) => { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a.x * b.y - a.y * b.x; } return s / 2; };
  function convex(q) {
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      const s = ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) / ((dist(a, b) * dist(b, c)) || 1);
      if (s < .35) return false;    // 한 귀퉁이가 너무 납작하거나 꼬인 모양은 종이가 아니다
    }
    return true;
  }
  const inFrame = (p, w, h, m) => p.x >= -m * w && p.x <= w * (1 + m) && p.y >= -m * h && p.y <= h * (1 + m);

  // 한 변이 실제 가장자리 위에 얼마나 놓여 있는지
  function sideScore(l, a, b, w, h, cx, cy) {
    if (l.border) return { cov: .42, pol: 0, over: 0 };
    let t0 = -l.ny * a.x + l.nx * a.y, t1 = -l.ny * b.x + l.nx * b.y;
    if (t0 > t1) [t0, t1] = [t1, t0];
    const len = t1 - t0;
    if (len < 10) return null;
    // 사진 안에 들어온 구간만 센다
    let lo = -1e9, hi = 1e9;
    const px = l.nx * l.r, py = l.ny * l.r, ux = -l.ny, uy = l.nx;
    for (const [p, u, m] of [[px, ux, w - 1], [py, uy, h - 1]]) {
      if (Math.abs(u) < 1e-6) continue;
      const a1 = (3 - p) / u, a2 = (m - 3 - p) / u;
      lo = Math.max(lo, Math.min(a1, a2)); hi = Math.min(hi, Math.max(a1, a2));
    }
    const s0 = Math.max(t0, lo), s1 = Math.min(t1, hi);
    if (s1 - s0 < len * .4) return null;
    const N = l.H.length - 2, at = (A, t) => A[clamp(Math.round(t) + l.R, 0, N)];
    const hit = at(l.H, s1) - at(l.H, s0), sig = at(l.S, s1) - at(l.S, s0), inner = lineAt(l, cx, cy) > 0 ? 1 : -1;
    // 종이 변은 모서리에서 끝난다. 더 뻗어 나가면 책상 무늬일 가능성이 크다.
    const ex = len * .14;
    let ol = 0, oh = 0;
    for (const [e0, e1] of [[s0 - ex, s0 - 3], [s1 + 3, s1 + ex]]) {
      const x0 = Math.max(e0, lo), x1 = Math.min(e1, hi);
      if (x1 - x0 > 4) { ol += x1 - x0; oh += at(l.H, x1) - at(l.H, x0); }
    }
    return { cov: Math.min(1, hit / (s1 - s0)), pol: hit ? inner * sig / hit : 0, over: ol ? Math.min(1, oh / ol) : 0 };
  }

  function bestQuad(lines, w, h, img) {
    const all = lines.concat([
      { nx: 1, ny: 0, r: 0, border: 1 }, { nx: 1, ny: 0, r: w, border: 1 }, { nx: 0, ny: 1, r: 0, border: 1 }, { nx: 0, ny: 1, r: h, border: 1 },
    ]);
    for (const l of all) l.th = ((Math.atan2(l.ny, l.nx) % Math.PI) + Math.PI) % Math.PI;
    const pairs = [], minD = Math.min(w, h) * .2;
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (angDiff(a.th, b.th) > .75) continue;
      const da = lineAt(a, w / 2, h / 2), db = lineAt(b, w / 2, h / 2) * Math.sign(a.nx * b.nx + a.ny * b.ny || 1);
      if (Math.abs(da - db) < minD) continue;
      pairs.push([a, b, (a.border || 0) + (b.border || 0)]);
    }
    let top = [], low = -1e9;
    const area = w * h;
    for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
      const [a, b, n1] = pairs[i], [c, d, n2] = pairs[j];
      if (n1 + n2 > 2 || angDiff(a.th, c.th) < .7 || angDiff(b.th, d.th) < .7) continue;
      let q = [cross(a, c), cross(a, d), cross(b, d), cross(b, c)], ls = [a, d, b, c];
      if (q.some((p) => !p || !inFrame(p, w, h, .25))) continue;
      if (quadArea(q) < 0) { q = [q[0], q[3], q[2], q[1]]; ls = [c, b, d, a]; }
      const ar = quadArea(q) / area;
      if (ar < .1 || !convex(q)) continue;
      const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
      let sum = 0, min = 1, pol = 0, over = 0, ok = true;
      for (let k = 0; k < 4 && ok; k++) {
        const s = sideScore(ls[k], q[k], q[(k + 1) % 4], w, h, cx, cy);
        if (!s) { ok = false; break; }
        sum += s.cov; if (s.cov < min) min = s.cov; pol += s.pol; over += s.over;
      }
      if (!ok) continue;
      const cov = sum / 4;
      const score = .46 * cov + .26 * min + .3 * Math.sqrt(Math.min(1, ar)) + .08 * pol / 4 - .45 * over / 4;
      if (score <= low) continue;
      top.push({ q, ls, score, cov, min, pol: pol / 4, over: over / 4, area: ar, borders: n1 + n2 });
      if (top.length > 160) { top.sort((x, y) => y.score - x.score); top.length = 80; low = top[79].score; }
    }
    if (!top.length) return null;
    // 2차 심사: 변의 안쪽은 종이 색, 바깥쪽은 다른 색이어야 한다(종이 안의 그림 테두리·그림자 경계를 걸러 낸다)
    for (const b of top) { lookAround(b, img, w, h); b.score -= .9 * Math.min(.4, b.same) + .3 * b.odd + .3 * b.blur + b.skew; }
    return top.reduce((a, b) => b.score > a.score ? b : a);
  }
  function lookAround(b, c, w, h) {
    const q = b.q, at = (x, y) => (clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1));
    const rs = [], gs = [], bs = [];
    for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
      const u = i / 10, v = j / 10, x = (q[0].x * (1 - u) + q[1].x * u) * (1 - v) + (q[3].x * (1 - u) + q[2].x * u) * v, y = (q[0].y * (1 - u) + q[1].y * u) * (1 - v) + (q[3].y * (1 - u) + q[2].y * u) * v, k = at(x, y);
      rs.push(c[0][k]); gs.push(c[1][k]); bs.push(c[2][k]);
    }
    const med = (a) => a.sort((x, y) => x - y)[a.length * .6 | 0], P = [med(rs) + 1, med(gs) + 1, med(bs) + 1], pl = P[0] + P[1] + P[2];
    let worst = 0, odd = 0, ni = 0, blur = 0;
    const lum = (x, y) => { const o = at(x, y); return Math.log(c[0][o] + c[1][o] + c[2][o] + 3); };
    for (let k = 0; k < 4; k++) {
      let same = 0, ns = 0, near = 0, far = 0;
      const p = q[k], r = q[(k + 1) % 4], len = dist(p, r), tx = (r.x - p.x) / len, ty = (r.y - p.y) / len, border = b.ls[k].border;
      for (let i = 1; i < 25; i++) {
        const x = p.x + tx * len * i / 25, y = p.y + ty * len * i / 25, a = at(x - ty * 5, y + tx * 5), al = c[0][a] + c[1][a] + c[2][a] + 3;
        if (x < 0 || y < 0 || x > w || y > h) continue;
        ni++;
        if (!border) {   // 종이 끝은 뚝 끊기고 그림자 끝은 천천히 변한다
          const s = lum(x - ty * 5, y + tx * 5) - lum(x + ty * 5, y - tx * 5) > 0 ? 1 : -1;
          near += s * (lum(x - ty * 3, y + tx * 3) - lum(x + ty * 3, y - tx * 3)); far += s * (lum(x - ty * 14, y + tx * 14) - lum(x + ty * 14, y - tx * 14));
        }
        if (al < pl * .5 || al > pl * 1.35 || Math.abs(c[0][a] / al - P[0] / pl) > .05 || Math.abs(c[2][a] / al - P[2] / pl) > .05) odd++;
        for (const d of border ? [] : [5, 12, 20, 32, 46]) {
          const X = x + ty * d, Y = y - tx * d;
          if (X < 1 || Y < 1 || X > w - 2 || Y > h - 2) continue;
          const o = at(X, Y), ol = c[0][o] + c[1][o] + c[2][o] + 3;
          ns++; if (Math.abs(Math.log(ol / al)) < .05 && Math.abs(c[0][o] / ol - c[0][a] / al) < .015 && Math.abs(c[2][o] / ol - c[2][a] / al) < .015) same++;
        }
      }
      if (far > ni * .04 && far > 1) blur = Math.max(blur, clamp((.75 - near / far) / .4, 0, 1));
      if (ns > 6) worst = Math.max(worst, same / ns);
    }
    const ang = (i) => { const p = q[i], r = q[(i + 1) % 4]; return Math.atan2(r.y - p.y, r.x - p.x); };
    b.same = worst; b.blur = blur; b.odd = ni ? odd / ni : 1;
    // 마주 보는 변이 지나치게 벌어진 모양은 드물다
    b.skew = .5 * Math.max(0, Math.max(angDiff(ang(0), ang(2)), angDiff(ang(1), ang(3))) - .25);
  }

  // 왼쪽 위부터 시계 방향으로 맞춘다
  function order(q, ls) {
    let k = 0, m = 1e9;
    q.forEach((p, i) => { if (p.x + p.y < m) { m = p.x + p.y; k = i; } });
    const rot = (a) => a.slice(k).concat(a.slice(0, k));
    return [rot(q), ls && rot(ls)];
  }

  // 큰 사진에서 각 변을 다시 재어 모서리를 한 점보다 잘게 맞춘다
  function refine(data, w, h, q, ls) {
    const lum = (x, y) => {   // 두 점 사이 값까지 읽는다
      x = clamp(x - .5, 0, w - 1.001); y = clamp(y - .5, 0, h - 1.001);   // 점의 값은 칸 한가운데 값이다
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, i = (yi * w + xi) * 4, o = [0, 0, 0];
      for (let c = 0; c < 3; c++) o[c] = (data[i + c] * (1 - fx) + data[i + 4 + c] * fx) * (1 - fy) + (data[i + w * 4 + c] * (1 - fx) + data[i + w * 4 + 4 + c] * fx) * fy;
      return o;
    };
    const S = Math.max(w, h), M = Math.max(6, Math.round(S * .009)), out = [];
    for (let k = 0; k < 4; k++) {
      const a = q[k], b = q[(k + 1) % 4], len = dist(a, b), tx = (b.x - a.x) / len, ty = (b.y - a.y) / len, nx = -ty, ny = tx;   // n 은 안쪽
      const base = { nx, ny, r: nx * a.x + ny * a.y };
      if (ls[k].border) { out.push(base); continue; }
      // 안쪽과 바깥쪽의 색 차이를 한 줄로 요약해 그 방향으로만 본다
      const din = [0, 0, 0], N = 70, prof = [];
      for (let i = 0; i < N; i++) {
        const t = len * (.03 + .94 * (i + .5) / N), x = a.x + tx * t, y = a.y + ty * t;
        if (x < 3 || y < 3 || x > w - 4 || y > h - 4) continue;
        const row = [];
        for (let d = -M - 2; d <= M + 2; d++) {
          let s = [0, 0, 0];
          for (let e = -2; e <= 2; e += 2) { const v = lum(x + nx * d + tx * e, y + ny * d + ty * e); s = [s[0] + v[0] / 3, s[1] + v[1] / 3, s[2] + v[2] / 3]; }
          row.push(s);
        }
        const m = row.length;
        for (let c = 0; c < 3; c++) din[c] += (row[m - 1][c] + row[m - 2][c] + row[m - 3][c]) - (row[0][c] + row[1][c] + row[2][c]);
        prof.push({ x, y, row });
      }
      const dn = Math.hypot(din[0], din[1], din[2]) || 1, pts = [];
      for (const p of prof) {
        const v = p.row.map((s) => (s[0] * din[0] + s[1] * din[1] + s[2] * din[2]) / dn);
        let bv = 0, bi = -1;
        const g = v.map((_, i) => i > 0 && i < v.length - 1 ? v[i + 1] - v[i - 1] : 0);
        for (let i = 2; i < v.length - 2; i++) { const s = (g[i] + .5 * (g[i - 1] + g[i + 1])) * (1 - .3 * Math.abs(i - M - 2) / M); if (s > bv) { bv = s; bi = i; } }
        if (bi < 0 || bv < 3) continue;
        const l = g[bi - 1], c = g[bi], r = g[bi + 1], den = l - 2 * c + r, sub = den < 0 ? clamp(.5 * (l - r) / den, -.5, .5) : 0;
        const d = bi - M - 2 + sub;
        pts.push({ x: p.x + nx * d, y: p.y + ny * d, w: Math.min(bv, 30) });
      }
      let l = base, good = 0;
      if (pts.length >= 14) {
        // 크게 벗어난 점은 힘을 줄여 가며 여러 번 맞춘다
        for (let it = 0; it < 8; it++) {
          const cut = it < 2 ? M : it < 4 ? M / 2 : Math.max(1.5, M / 5);
          let sw = 0, mx = 0, my = 0, xx = 0, xy = 0, yy = 0; good = 0;
          const ww = pts.map((p) => { const e = (l.nx * p.x + l.ny * p.y - l.r) / cut; if (Math.abs(e) >= 1) return 0; good++; const z = 1 - e * e; return p.w * z * z; });
          pts.forEach((p, i) => { sw += ww[i]; mx += ww[i] * p.x; my += ww[i] * p.y; });
          if (!sw) break;
          mx /= sw; my /= sw;
          pts.forEach((p, i) => { const u = p.x - mx, v = p.y - my; xx += ww[i] * u * u; xy += ww[i] * u * v; yy += ww[i] * v * v; });
          const dir = .5 * Math.atan2(2 * xy, xx - yy), ax = -Math.sin(dir), ay = Math.cos(dir), sg = ax * nx + ay * ny < 0 ? -1 : 1;
          l = { nx: ax * sg, ny: ay * sg, r: (ax * mx + ay * my) * sg };
        }
      }
      const moved = Math.max(Math.abs(lineAt(l, a.x, a.y)), Math.abs(lineAt(l, b.x, b.y)));
      out.push(good >= prof.length * .35 && good >= 12 && moved < M * 1.6 ? l : base);
    }
    const r = out.map((l, k) => cross(out[(k + 3) % 4], l));
    return r.every((p, i) => p && dist(p, q[i]) < S * .03) ? r : q;
  }

  // 한 변이 사진 밖으로 잘린 종이: 사진 끝은 종이와 나란하지 않아 그대로 펴면 글줄이 기운다.
  // 보이는 세 변과 휴대폰 렌즈 값으로 잘린 변의 진짜 방향을 셈해 모서리를 사진 밖에 둔다.
  function extend(q, ls, w, h) {
    const k = ls.findIndex((l) => l.border);
    if (k < 0 || ls.filter((l) => l.border).length !== 1) return q;
    const F = .75 * Math.max(w, h), P = (p) => [(p.x - w / 2) / F, (p.y - h / 2) / F, 1];
    const X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const [a, b, c, d] = [0, 1, 2, 3].map((i) => q[(k + i) % 4]), right = X(P(b), P(c)), left = X(P(d), P(a));
    const dir = X(X(P(c), P(d)), X(right, left));
    let best = null;
    for (const p of [a, b]) {
      const l = X(dir, P({ x: clamp(p.x, 0, w), y: clamp(p.y, 0, h) })), n = [X(l, left), X(l, right)].map((v) => ({ x: v[0] / v[2] * F + w / 2, y: v[1] / v[2] * F + h / 2 }));
      const r = q.slice(); r[k] = n[0]; r[(k + 1) % 4] = n[1];
      if (n.every((v) => isFinite(v.x) && isFinite(v.y) && inFrame(v, w, h, .4)) && quadArea(r) > 0 && convex(r) && (!best || quadArea(r) > quadArea(best))) best = r;
    }
    return best || q;
  }

  const insetQuad = (w, h) => {
    const m = .04 * Math.min(w, h);
    return [{ x: m, y: m }, { x: w - m, y: m }, { x: w - m, y: h - m }, { x: m, y: h - m }];
  };

  const srcSize = (s) => ({ w: s.naturalWidth || s.videoWidth || s.displayWidth || s.width, h: s.naturalHeight || s.videoHeight || s.displayHeight || s.height });

  /** 종이의 네 모서리를 찾는다. source: 이미지·영상·캔버스. fast: 카메라 화면용(다듬기 생략).
      sure 가 거짓이면 사람이 한 번 봐야 한다(종이가 사진 끝에서 잘렸거나 단서가 약함).
      corners 는 source 의 실제 점 단위이고 왼쪽 위부터 시계 방향이다. */
  function detect(source, { fast = false } = {}) {
    const T = performance.now(), { w: W, h: H } = srcSize(source);
    const miss = (confidence) => ({ corners: insetQuad(W || 1, H || 1), confidence, found: false, sure: false, width: W || 0, height: H || 0, ms: performance.now() - T });
    if (!W || !H) return miss(0);
    const k = Math.min(1, (fast ? COARSE * 1.5 : FINE) / Math.max(W, H)), w = Math.max(16, Math.round(W * k)), h = Math.max(16, Math.round(H * k));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    let data;
    try {
      const x = c.getContext('2d', { willReadFrequently: true });
      x.imageSmoothingQuality = 'high';
      x.drawImage(source, 0, 0, w, h);
      data = x.getImageData(0, 0, w, h).data;
    } finally { freeCanvas(c); }
    const small = boxDown(data, w, h, COARSE), kx = w / small.w, ky = h / small.h;
    const soft = small.c.map((a) => closing(a, small.w, small.h, 4)), quad = (c) => bestQuad(findLines(edgePoints(c, small.w, small.h), small.w, small.h), small.w, small.h, soft);
    let b = quad(soft);
    // 흰 책상 위 흰 종이처럼 가는 그림자 선만 단서일 때는 글자 지우기를 빼고 한 번 더 본다
    if (!b || quality(b) < .62) {
      const b2 = quad(small.c);
      if (b2 && (!b || b2.score - .05 > b.score)) b = b2;
    }
    if (!b) return miss(0);
    const conf = quality(b);
    if (conf < SURE) return miss(conf);
    let [q, ls] = order(b.q.map((p) => ({ x: (p.x + .5) * kx, y: (p.y + .5) * ky })), b.ls);
    if (!fast) q = extend(refine(data, w, h, q, ls), ls, w, h);
    return { corners: q.map((p) => ({ x: p.x * W / w, y: p.y * H / h })), confidence: conf, found: true, sure: conf >= .85 && !b.borders && !(b.over > .1 && b.same > .1), width: W, height: H, ms: performance.now() - T };
  }
  const quality = (b) => clamp((.55 * b.cov + .45 * b.min - .5 * b.over + .06 * b.pol - .22) / .5 - (b.borders ? .7 * b.same : 0) - .5 * b.blur, 0, 1);   // 사진 끝을 변으로 쓰면서 안팎이 똑같으면 책상일 뿐이다

  /* ───────── 반듯하게 펴기 ───────── */
  // 단위 네모 → 네 모서리로 보내는 식
  function squareTo(q) {
    const [p0, p1, p2, p3] = q, dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, sx = p0.x - p1.x + p2.x - p3.x;
    const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, sy = p0.y - p1.y + p2.y - p3.y, den = dx1 * dy2 - dx2 * dy1 || 1e-9;
    const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
    return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
  }

  // 비스듬히 찍힌 종이의 진짜 가로:세로. 변 길이만 재면 눕혀 찍은 쪽이 짧게 나오므로 카메라의 원근을 풀어서 구한다.
  function aspect(q, W, H) {
    const S = Math.max(W, H), m = squareTo(q.map((p) => ({ x: (p.x - W / 2) / S, y: (p.y - H / 2) / S })));
    let best = null;
    for (let i = 0; i <= 600; i++) {
      const f = .33 * Math.pow(4 / .33, i / 600);
      const a = [m[0] / f, m[3] / f, m[6]], b = [m[1] / f, m[4] / f, m[7]];
      const la = Math.hypot(...a), lb = Math.hypot(...b), cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
      // 두 변이 직각이 되는 렌즈 값을 찾되, 정보가 모자라면 휴대폰 기본 렌즈(약 26mm)에 가깝게
      const cost = (cos / .008) ** 2 + (Math.log(f / .75) / .3) ** 2;
      if (!best || cost < best.cost) best = { cost, r: la / lb };
    }
    return clamp(best.r, .15, 7);
  }

  function outSize(q, W, H, maxLong, maxPx) {
    const r = aspect(q, W, H), wm = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), hm = Math.max(dist(q[1], q[2]), dist(q[0], q[3]));
    let w = Math.max(wm, hm * r), h = w / r;
    const k = Math.min(1, maxLong / Math.max(w, h), Math.sqrt(maxPx / (w * h)));
    w = Math.max(16, Math.round(w * k)); h = Math.max(16, Math.round(h * k));
    return { w, h };
  }

  // 부드러운 4×4 점 섞기(글자 테두리가 계단지지 않는다). 무게는 미리 계산해 둔다.
  const PH = 256;
  let cubic = null;
  function cubicTable() {
    if (cubic) return cubic;
    cubic = new Float32Array((PH + 1) * 4);
    for (let i = 0; i <= PH; i++) {
      const t = i / PH, t2 = t * t, t3 = t2 * t;
      cubic.set([-.5 * t3 + t2 - .5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + .5 * t, .5 * t3 - .5 * t2], i * 4);
    }
    return cubic;
  }
  // src 의 네모꼴을 w×h 로 펴서 y0~y1 줄만 out 에 쓴다
  function warp(src, m, w, h, y0, y1, out) {
    const { data, w: sw, h: sh } = src, T = cubicTable(), s4 = sw * 4;
    let o = 0;
    for (let y = y0; y < y1; y++) {
      const v = (y + .5) / h, A = m[1] * v + m[2], B = m[4] * v + m[5], C = m[7] * v + 1;
      for (let x = 0; x < w; x++, o += 4) {
        const u = (x + .5) / w, z = 1 / (m[6] * u + C), sx = (m[0] * u + A) * z - .5, sy = (m[3] * u + B) * z - .5;
        out[o + 3] = 255;
        if (sx < -.5 || sy < -.5 || sx > sw - .5 || sy > sh - .5) { out[o] = out[o + 1] = out[o + 2] = 255; continue; }   // 사진 밖은 흰 종이로
        const xi = Math.floor(sx), yi = Math.floor(sy), px = ((sx - xi) * PH + .5 | 0) * 4, py = ((sy - yi) * PH + .5 | 0) * 4;
        let r = 0, g = 0, b = 0;
        if (xi >= 1 && yi >= 1 && xi < sw - 2 && yi < sh - 2) {
          let i = ((yi - 1) * sw + xi - 1) * 4;
          const a0 = T[px], a1 = T[px + 1], a2 = T[px + 2], a3 = T[px + 3];
          for (let j = 0; j < 4; j++, i += s4) {
            const q = T[py + j];
            r += q * (a0 * data[i] + a1 * data[i + 4] + a2 * data[i + 8] + a3 * data[i + 12]);
            g += q * (a0 * data[i + 1] + a1 * data[i + 5] + a2 * data[i + 9] + a3 * data[i + 13]);
            b += q * (a0 * data[i + 2] + a1 * data[i + 6] + a2 * data[i + 10] + a3 * data[i + 14]);
          }
        } else {
          for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) {
            const i = (clamp(yi - 1 + j, 0, sh - 1) * sw + clamp(xi - 1 + k, 0, sw - 1)) * 4, q = T[py + j] * T[px + k];
            r += q * data[i]; g += q * data[i + 1]; b += q * data[i + 2];
          }
        }
        out[o] = r; out[o + 1] = g; out[o + 2] = b;
      }
    }
  }

  // 90도 돌리기는 모서리 순서만 바꾸면 된다(그림을 한 번 더 들고 있지 않아도 된다)
  const turned = (q, rot) => { const k = (4 - (rot & 3)) % 4; return q.slice(k).concat(q.slice(0, k)); };
  // 자동으로 찾은 모서리는 책상이 실처럼 비치지 않게 아주 조금 안으로
  function trimmed(q, k) {
    const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
    return q.map((p) => ({ x: p.x + (cx - p.x) * k, y: p.y + (cy - p.y) * k }));
  }

  /* ───────── 밝기 고르게 / 색 모양 ───────── */
  // 종이 바탕의 밝기 지도. 그림자(천천히 어두워짐)는 따라가고, 인쇄된 그림(갑자기 어두워짐)은 건너뛰어 주변 값으로 메운다.
  function lightMap(flat) {
    const s = boxDown(flat.data, flat.w, flat.h, 320), { w, h } = s, n = w * h;
    const c = s.c.map((a) => closing(a, w, h, 4)), L = new Float32Array(n), cr = new Float32Array(n), cb = new Float32Array(n);
    const hist = new Float32Array(50 * 50);
    for (let i = 0; i < n; i++) {
      const l = L[i] = Math.max(1, .3 * c[0][i] + .59 * c[1][i] + .11 * c[2][i]);
      cr[i] = c[0][i] / l; cb[i] = c[2][i] / l;
      hist[clamp(cr[i] / .04 | 0, 0, 49) * 50 + clamp(cb[i] / .04 | 0, 0, 49)] += l;
    }
    let bi = 0; for (let i = 0; i < hist.length; i++) if (hist[i] > hist[bi]) bi = i;
    let pr = ((bi / 50 | 0) + .5) * .04, pb = (bi % 50 + .5) * .04;
    for (let it = 0; it < 3; it++) {   // 종이 색(가장 흔한 색)의 정확한 값
      let a = 0, b = 0, k = 0;
      for (let i = 0; i < n; i++) if (Math.abs(cr[i] - pr) < .06 && Math.abs(cb[i] - pb) < .08) { a += cr[i]; b += cb[i]; k++; }
      if (k) { pr = a / k; pb = b / k; }
    }
    const lab = new Int32Array(n), comps = [null], stack = new Int32Array(n), lg = L.map(Math.log);
    // 살짝 기운 그림 테두리는 줄을 따라가며 조금씩 어두워져 새어 들어가기 쉽다. 둘레까지 한꺼번에 보고 막는다.
    const hi = rank(lg, w, h, 1, true), lo = rank(lg, w, h, 1, false);
    const paper = (i) => hi[i] - lo[i] < .16 && Math.abs(cr[i] - pr) < .1 && Math.abs(cb[i] - pb) < .15;
    for (let i0 = 0; i0 < n; i0++) {
      if (lab[i0] || !paper(i0)) continue;
      const id = comps.length, co = { n: 0, sum: 0, edge: 0, x0: w, x1: 0, y0: h, y1: 0 };
      let sp = 0; stack[sp++] = i0; lab[i0] = id;
      while (sp) {
        const i = stack[--sp], x = i % w, y = i / w | 0;
        co.n++; co.sum += L[i]; if (!x || !y || x === w - 1 || y === h - 1) co.edge++;
        if (x < co.x0) co.x0 = x; if (x > co.x1) co.x1 = x; if (y < co.y0) co.y0 = y; if (y > co.y1) co.y1 = y;
        for (let k = 0; k < 4; k++) {
          if (k === 0 ? x === 0 : k === 1 ? x === w - 1 : k === 2 ? y === 0 : y === h - 1) continue;
          const j = i + (k === 0 ? -1 : k === 1 ? 1 : k === 2 ? -w : w);
          if (!lab[j] && paper(j) && Math.abs(lg[j] - lg[i]) < .055 && Math.abs(cr[j] - cr[i]) < .018 && Math.abs(cb[j] - cb[i]) < .025) { lab[j] = id; stack[sp++] = j; }
        }
      }
      comps.push(co);
    }
    let main = 0;
    for (let i = 1; i < comps.length; i++) if (!main || comps[i].sum > comps[main].sum) main = i;
    // 종이 끝에 닿은 네모반듯한 덩어리는 그림자가 아니라 인쇄된 그림이다
    const boxy = (co) => { const bw = co.x1 - co.x0 + 1, bh = co.y1 - co.y0 + 1; return co.n > .88 * bw * bh && bw < w * .9 && bh < h * .9; };
    const ok = comps.map((co, i) => !!co && (i === main || (co.n > n * .03 && co.edge > (w + h) * .06 && !boxy(co) && co.sum / co.n > .3 * comps[main].sum / comps[main].n)));
    let kept = 0;
    const wt = new Float32Array(n);
    for (let i = 0; i < n; i++) if (ok[lab[i]]) { wt[i] = 1; kept++; }
    if (kept < n * .12) {   // 종이로 볼 바탕이 거의 없다 → 전체를 한 값으로만 밝힌다
      const so = Array.from(L).sort((a, b) => a - b), v = Math.max(60, so[n * .97 | 0]);
      return { w: 1, h: 1, c: [0, 1, 2].map(() => new Float32Array([v])) };
    }
    // 빈 곳은 가까운 종이 밝기로, 멀면 더 넓은 범위의 평균으로 메운다
    const fill = c.map((a) => a.map((v, i) => wt[i] ? v : 0)), done = wt.slice();
    for (const r of [4, 10, 24, 60, 140, 320]) {
      const bw = boxBlur(wt, w, h, r), bc = c.map((a) => boxBlur(a.map((v, i) => v * wt[i]), w, h, r));
      let left = 0;
      for (let i = 0; i < n; i++) if (!done[i]) { if (bw[i] > .06) { for (let k = 0; k < 3; k++) fill[k][i] = bc[k][i] / bw[i]; done[i] = 1; } else left++; }
      if (!left) break;
    }
    return { w, h, c: fill.map((a) => boxBlur(boxBlur(a, w, h, 1), w, h, 1).map((v) => Math.max(v, 30))) };
  }

  // 흑백용: 자리마다 글씨가 얼마나 진한지 보고 검정·하양을 가르는 선을 정한다(연필도 살린다)
  function inkMap(flat, lm) {
    const w = clamp(Math.round(flat.w / 28), 1, 60), h = clamp(Math.round(flat.h / 28), 1, 60), mn = new Float32Array(w * h).fill(1);
    const rd = lm.c.map((a) => a);
    for (let y = 0; y < flat.h; y++) {
      const my = Math.min(lm.h - 1, y * lm.h / flat.h | 0), cy = Math.min(h - 1, y * h / flat.h | 0);
      for (let x = 0; x < flat.w; x++) {
        const i = (y * flat.w + x) * 4, k = my * lm.w + Math.min(lm.w - 1, x * lm.w / flat.w | 0), o = cy * w + Math.min(w - 1, x * w / flat.w | 0);
        const v = (.3 * flat.data[i] + .59 * flat.data[i + 1] + .11 * flat.data[i + 2]) / (.3 * rd[0][k] + .59 * rd[1][k] + .11 * rd[2][k]);
        if (v < mn[o]) mn[o] = v;
      }
    }
    const t = mn.map((m) => m > .86 ? .66 : clamp(m + (1 - m) * .56, .5, .86));
    return { w, h, c: [boxBlur(t, w, h, 1)] };
  }

  const TN = 1024, tone = new Uint8Array(TN);   // 0~1.25 배 밝기 → 0~255
  for (let i = 0; i < TN; i++) tone[i] = Math.round(255 * clamp((i / (TN - 1) * 1.25 - .07) / .85, 0, 1));

  // 지도 한 줄을 화면 줄 너비로 부드럽게 늘린다
  function mapRow(a, mw, mh, W, H, y, out, inv) {
    const fy = clamp((y + .5) / H * mh - .5, 0, mh - 1), y0 = fy | 0, y1 = Math.min(mh - 1, y0 + 1), t = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = clamp((x + .5) / W * mw - .5, 0, mw - 1), x0 = fx | 0, x1 = x0 + 1 < mw ? x0 + 1 : x0, u = fx - x0;
      const v = (a[y0 * mw + x0] * (1 - u) + a[y0 * mw + x1] * u) * (1 - t) + (a[y1 * mw + x0] * (1 - u) + a[y1 * mw + x1] * u) * t;
      out[x] = inv ? inv / v : v;
    }
  }

  // px: y0 줄부터 rows 줄. 그 자리에서 바꾼다.
  function applyLook(px, W, H, y0, rows, look, maps) {
    if (look === 'orig') return;
    const lm = maps.light, g = [0, 1, 2].map(() => new Float32Array(W)), th = new Float32Array(W), K = (TN - 1) / 1.25;
    for (let y = 0, i = 0; y < rows; y++) {
      for (let c = 0; c < 3; c++) mapRow(lm.c[c], lm.w, lm.h, W, H, y0 + y, g[c], 1);
      if (look === 'bw') mapRow(maps.ink.c[0], maps.ink.w, maps.ink.h, W, H, y0 + y, th, 0);
      for (let x = 0; x < W; x++, i += 4) {
        const r = px[i] * g[0][x], q = px[i + 1] * g[1][x], b = px[i + 2] * g[2][x];
        if (look === 'color') {
          px[i] = tone[Math.min(TN - 1, r * K | 0)]; px[i + 1] = tone[Math.min(TN - 1, q * K | 0)]; px[i + 2] = tone[Math.min(TN - 1, b * K | 0)];
        } else {
          const n = .3 * r + .59 * q + .11 * b;
          px[i] = px[i + 1] = px[i + 2] = look === 'gray' ? tone[Math.min(TN - 1, n * K | 0)] : clamp((n - th[x] + .13) * 981, 0, 255);
        }
      }
    }
  }
  function makeMaps(flat, look) {
    if (look === 'orig') return null;
    const light = lightMap(flat);
    return { light, ink: look === 'bw' ? inkMap(flat, light) : null };
  }

  /* ───────── PDF 직접 쓰기 ───────── */
  // JPEG 을 훑어 크기·방향·색 정보를 알아내고, 위치 정보 같은 딸린 기록은 떼어 낸다
  function readJpeg(u) {
    if (u[0] !== 0xFF || u[1] !== 0xD8) return null;
    const keep = [u.subarray(0, 2)];
    let p = 2, info = null, ori = 1, icc = null, iccN = 0;
    while (p + 4 <= u.length) {
      if (u[p] !== 0xFF) return null;
      const m = u[p + 1];
      if (m === 0xFF) { p++; continue; }
      const len = (u[p + 2] << 8) | u[p + 3], end = p + 2 + len, d = p + 4;
      if (len < 2 || end > u.length) return null;
      if (m === 0xDA) {
        // 그림 자료의 끝표시까지만. 아이폰 사진 뒤에는 보조 그림이 더 붙어 있을 수 있다.
        let e = end; while (e + 1 < u.length && !(u[e] === 0xFF && u[e + 1] === 0xD9)) e++;
        keep.push(u.subarray(p, Math.min(u.length, e + 2)));
        return info && { ...info, ori, icc: iccN === 1 ? icc : null, parts: keep };
      }
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) info = { h: (u[d + 1] << 8) | u[d + 2], w: (u[d + 3] << 8) | u[d + 4], comps: u[d + 5], bits: u[d] };
      if (m === 0xE1 && String.fromCharCode(...u.subarray(d, d + 4)) === 'Exif') ori = exifOrientation(u.subarray(d + 6, end)) || ori;
      if (m === 0xE2 && String.fromCharCode(...u.subarray(d, d + 11)) === 'ICC_PROFILE') { iccN = u[d + 13]; icc = u.slice(d + 14, end); }
      if (m < 0xE0 || m === 0xEE) keep.push(u.subarray(p, end));   // 딸린 기록(E0~EF, 설명) 중 색 해석에 필요한 것만
      p = end;
    }
    return null;
  }
  function exifOrientation(t) {
    if (t.length < 14) return 0;
    const v = new DataView(t.buffer, t.byteOffset, t.length), le = v.getUint16(0) === 0x4949, at = v.getUint32(4, le);
    if (at + 2 > t.length) return 0;
    for (let i = 0, n = v.getUint16(at, le); i < n && at + 14 + i * 12 <= t.length; i++) {
      if (v.getUint16(at + 2 + i * 12, le) === 0x112) { const o = v.getUint16(at + 10 + i * 12, le); return o >= 1 && o <= 8 ? o : 0; }
    }
    return 0;
  }
  const num = (v) => String(+v.toFixed(3));

  /** [{blob, width, height}] → PDF. 한 쪽에 한 장, A4 에 꽉 차게(비율 유지). */
  async function makePdf(items) {
    if (!items || !items.length) throw new Error('PDF로 만들 쪽이 없습니다.');
    const parts = [], off = [], add = (x) => { const b = typeof x === 'string' ? new TextEncoder().encode(x) : x; parts.push(b); pos += b.size === undefined ? b.length : b.size; };
    let pos = 0, id = 2;
    const obj = (n, body) => { off[n] = pos; add(n + ' 0 obj\n'); for (const b of [].concat(body)) add(b); add('\nendobj\n'); };
    add('%PDF-1.4\n%'); add(new Uint8Array([0xE2, 0xE3, 0xCF, 0xD3, 10]));
    const kids = [];
    for (const it of items) {
      let j = readJpeg(new Uint8Array(await it.blob.arrayBuffer()));
      if (!j || j.bits !== 8 || (j.comps !== 1 && j.comps !== 3) || !j.w || !j.h) j = readJpeg(new Uint8Array(await (await toJpeg(it.blob)).arrayBuffer()));
      if (!j) throw new Error('사진을 PDF에 넣지 못했습니다.');
      const body = new Blob(j.parts), swap = j.ori > 4, iw = swap ? j.h : j.w, ih = swap ? j.w : j.h;
      const land = iw > ih, PW = land ? 841.89 : 595.28, PH2 = land ? 595.28 : 841.89, k = Math.min(PW / iw, PH2 / ih);
      const w = iw * k, h = ih * k, x = (PW - w) / 2, y = (PH2 - h) / 2;
      // PDF 는 사진 속 "방향 표시"를 무시하므로 여기서 직접 돌려 놓는다
      const cm = { 1: [w, 0, 0, h, x, y], 2: [-w, 0, 0, h, x + w, y], 3: [-w, 0, 0, -h, x + w, y + h], 4: [w, 0, 0, -h, x, y + h],
        5: [0, -h, -w, 0, x + w, y + h], 6: [0, -h, w, 0, x, y + h], 7: [0, h, w, 0, x, y], 8: [0, h, -w, 0, x + w, y] }[j.ori];
      const cs = 'q\n' + cm.map(num).join(' ') + ' cm\n/Im0 Do\nQ', pg = ++id, ct = ++id, im = ++id, ic = j.icc && j.comps === 3 ? ++id : 0;
      kids.push(pg + ' 0 R');
      obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH2}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`);
      obj(ct, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
      obj(im, [`<< /Type /XObject /Subtype /Image /Width ${j.w} /Height ${j.h} /ColorSpace ${ic ? `[/ICCBased ${ic} 0 R]` : j.comps === 1 ? '/DeviceGray' : '/DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${body.size} >>\nstream\n`, body, '\nendstream']);
      if (ic) obj(ic, [`<< /N 3 /Alternate /DeviceRGB /Length ${j.icc.length} >>\nstream\n`, j.icc, '\nendstream']);
    }
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`);
    const xref = pos;
    let t = `xref\n0 ${id + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= id; i++) t += String(off[i]).padStart(10, '0') + ' 00000 n \n';
    add(t + `trailer\n<< /Size ${id + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  /* ───────── 사진 열기 / 저장용 만들기 ───────── */
  const toBlob = (c, q) => new Promise((res, rej) => c.toBlob((b) => b ? res(b) : rej(new Error('사진을 만들지 못했습니다.')), 'image/jpeg', q));

  // ses 가 있으면 닫힐 때 함께 치울 수 있게 적어 둔다
  async function loadImage(blob, ses) {
    const url = URL.createObjectURL(blob), img = new Image();
    if (ses) ses.urls.add(url);
    try {
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); if (ses) ses.urls.delete(url); }
  }
  async function toJpeg(blob) {
    const img = await loadImage(blob), { w, h } = srcSize(img), k = Math.min(1, Math.sqrt(MAXPX / (w * h))), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    try {
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      return await toBlob(c, .92);
    } finally { freeCanvas(c); img.src = ''; }
  }

  const GONE = Symbol('closed');
  const alive = (ses) => { if (ses && ses.dead) throw GONE; };
  const rest = () => new Promise((r) => setTimeout(r, 0));
  function newCanvas(w, h, ses) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    if (ses) ses.canvases.add(c);
    return c;
  }
  const dropCanvas = (c, ses) => { freeCanvas(c); if (ses && c) ses.canvases.delete(c); };

  // 사진(또는 줄인 사본)에서 필요한 부분만 픽셀로 꺼낸다. k: 원래 크기에 대한 비율
  function grab(img, W, H, q, k, ses) {
    const xs = q.map((p) => p.x * k), ys = q.map((p) => p.y * k), w = Math.round(W * k), h = Math.round(H * k);
    const x0 = clamp(Math.floor(Math.min(...xs)) - 3, 0, w - 1), y0 = clamp(Math.floor(Math.min(...ys)) - 3, 0, h - 1);
    const x1 = clamp(Math.ceil(Math.max(...xs)) + 3, x0 + 1, w), y1 = clamp(Math.ceil(Math.max(...ys)) + 3, y0 + 1, h);
    const c = newCanvas(x1 - x0, y1 - y0, ses);
    try {
      const x = c.getContext('2d', { willReadFrequently: true });
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, -x0, -y0, w, h);
      return { data: x.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height, q: q.map((p) => ({ x: p.x * k - x0, y: p.y * k - y0 })) };
    } finally { dropCanvas(c, ses); }
  }
  const usedQuad = (pg) => turned(pg.auto ? trimmed(pg.corners, .003) : pg.corners, pg.rot);

  // 미리보기용으로 편 그림(긴 변 1600 이하)
  function flatten(src, W, H, q, ses) {
    const k = srcSize(src).w / W, s = grab(src, W, H, q, k, ses), z = outSize(q, W, H, PREV, PREV * PREV);
    const kk = Math.min(1, k * 1.15 * Math.max(W, H) / Math.max(z.w, z.h));   // 없는 자세함을 억지로 늘리지 않는다
    const w = Math.max(16, Math.round(z.w * kk)), h = Math.max(16, Math.round(z.h * kk)), data = new Uint8ClampedArray(w * h * 4);
    warp(s, squareTo(s.q), w, h, 0, h, data);
    return { data, w, h };
  }

  // 저장용: 큰 픽셀 묶음 하나 + 큰 캔버스 하나만 쓰면서 띠 모양으로 나눠 만든다
  async function render(pg, maxLong, ses) {
    const img = await loadImage(pg.blob, ses);
    alive(ses);
    let src, maps = null, z, q;
    try {
      const { w: W, h: H } = srcSize(img);
      q = usedQuad(pg);
      if (pg.look !== 'orig') {
        const p = newCanvas(...prevSize(W, H), ses);
        const x = p.getContext('2d', { willReadFrequently: true });
        x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, p.width, p.height);
        maps = makeMaps(flatten(p, W, H, q, ses), pg.look);   // 미리보기와 똑같은 지도를 써야 결과도 똑같다
        dropCanvas(p, ses);
        await rest(); alive(ses);
      }
      z = outSize(q, W, H, maxLong, MAXPX);
      src = grab(img, W, H, q, Math.min(1, Math.sqrt(MAXPX / (W * H))), ses);
    } finally { img.src = ''; }
    const c = newCanvas(z.w, z.h, ses);
    try {
      const x = c.getContext('2d'), m = squareTo(src.q), step = Math.max(8, Math.ceil(400000 / z.w));
      let strip = x.createImageData(z.w, Math.min(step, z.h));
      for (let y = 0; y < z.h; y += step) {
        const n = Math.min(step, z.h - y);
        if (n !== strip.height) strip = x.createImageData(z.w, n);
        warp(src, m, z.w, z.h, y, y + n, strip.data);
        applyLook(strip.data, z.w, z.h, y, n, pg.look, maps);
        x.putImageData(strip, 0, y);
        await rest(); alive(ses);   // 중간에 잠기면 여기서 바로 멈춘다
      }
      src = null;
      const blob = await toBlob(c, .92);
      alive(ses);
      return { blob, width: z.w, height: z.h };
    } finally { dropCanvas(c, ses); }
  }
  const prevSize = (W, H) => { const k = Math.min(1, PREV / Math.max(W, H)); return [Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k))]; };

  /* ───────── 화면 ───────── */
  const LOOKS = [['color', '컬러 문서'], ['bw', '흑백 문서'], ['gray', '회색'], ['orig', '원본']];
  const ICONS = {
    crop: ['M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4'],
    rot: ['M19.5 12a7.5 7.5 0 1 1-2.6-5.7', 'M16.5 2.8l.5 3.8-3.8.6'],
    prev: ['M14.5 5l-7 7 7 7'], next: ['M9.5 5l7 7-7 7'],
    del: ['M6 6l12 12M18 6L6 18'],
    auto: ['M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z', 'M18.5 16v4M16.5 18h4'],
    full: ['M4.5 4.5h15v15h-15z'],
    img: ['M4 5h16v14H4z', 'M4 16l4.5-4.5 4 4 2.5-2.5 5 5'],
    pdf: ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M9 12h6M9 15.5h6'],
  };
  function icon(name) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    for (const d of ICONS[name]) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); }
    return s;
  }
  function el(tag, cls, parent, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (tag === 'button') e.type = 'button';
    if (text) e.textContent = text;
    if (parent) parent.append(e);
    return e;
  }

  let S = null;   // 지금 열려 있는 화면 하나

  function close() { finish(S, null); }
  function finish(s, result) {
    if (!s || s.dead) return;
    s.dead = true;
    if (S === s) S = null;
    s.off.forEach((f) => f());
    clearTimeout(s.toastT); cancelAnimationFrame(s.raf);
    s.canvases.forEach(freeCanvas); s.canvases.clear();
    s.root.querySelectorAll('canvas').forEach(freeCanvas);
    s.urls.forEach((u) => URL.revokeObjectURL(u)); s.urls.clear();
    s.root.remove(); s.root.textContent = '';
    s.pages.forEach((p) => { p.blob = null; p.thumb = null; }); s.pages = [];
    s.src = s.flat = s.maps = s.undo = null;
    s.resolve(result);
  }

  function open({ blobs, name, state: old } = {}) {
    close();
    return new Promise((resolve) => {
      const s = S = { resolve, dead: false, was: (blobs || []).length, off: [], urls: new Set(), canvases: new Set(), i: 0, mode: 'view', seq: 0, chain: Promise.resolve(), name: name || '',
        pages: Array.from(blobs || []).map((blob, n) => ({ blob, n, look: 'color', rot: 0, corners: null, auto: true, sure: true, thumb: null })) };
      if (old && Array.isArray(old.pages) && old.pages.length && old.pages.every((p) => s.pages[p.n])) { s.pages = old.pages.map((p) => ({ ...s.pages[p.n], ...p })); }
      build(s);
      if (!s.pages.length) { finish(s, null); return; }
      select(s, 0).then(() => background(s)).catch(quiet);
    });
  }
  const quiet = (e) => { if (e !== GONE) console.error(e); };
  // 무거운 일은 한 번에 하나씩만(메모리)
  function queue(s, fn) {
    const p = s.chain.then(() => { alive(s); return fn(); });
    s.chain = p.catch(() => {});
    return p;
  }
  const on = (s, t, ev, f, o) => { t.addEventListener(ev, f, o); s.off.push(() => t.removeEventListener(ev, f, o)); };

  function build(s) {
    const root = s.root = el('div', 'overlay sc-root');
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', '문서 스캔');
    const head = el('header', 'sc-head', root);
    s.left = el('button', 'sc-txt', head, '취소');
    s.title = el('span', 'sc-title', head);
    s.right = el('button', 'sc-txt sc-done', head, '완료');
    s.hint = el('p', 'sc-hint', root);
    s.stage = el('div', 'sc-stage', root);
    s.view = el('canvas', 'sc-view', s.stage); s.crop = el('canvas', 'sc-crop', s.stage);
    s.wait = el('p', 'sc-wait', s.stage); s.wait.hidden = true;
    s.toast = el('div', 'sc-toast', s.stage); s.toast.hidden = true;
    s.strip = el('div', 'sc-strip', root);

    s.vTools = el('div', 'sc-tools', root);
    const looks = el('div', 'sc-looks', s.vTools);
    s.lookBtns = LOOKS.map(([k, t]) => { const b = el('button', '', looks, t); on(s, b, 'click', () => setLook(s, k)); return [k, b]; });
    s.allBtn = el('button', 'sc-all', s.vTools, '이 색을 모든 쪽에 똑같이');
    on(s, s.allBtn, 'click', () => {
      const k = s.pages[s.i].look; s.pages.forEach((p) => { p.look = k; });
      sync(s); queue(s, () => rethumb(s)).catch(quiet);
    });
    const row = el('div', 'sc-row', s.vTools);
    const tool = (parent, ic, t, f) => { const b = el('button', '', parent); b.append(icon(ic)); el('span', '', b, t); on(s, b, 'click', f); return b; };
    s.bCrop = tool(row, 'crop', '모서리', () => enterCrop(s));
    s.bRot = tool(row, 'rot', '돌리기', () => { const p = s.pages[s.i]; p.rot = (p.rot + 1) & 3; reshow(s); });
    s.bPrev = tool(row, 'prev', '순서 앞으로', () => move(s, -1));
    s.bNext = tool(row, 'next', '순서 뒤로', () => move(s, 1));
    s.bDel = tool(row, 'del', '이 쪽 빼기', () => remove(s));

    s.cTools = el('div', 'sc-tools', root);
    const cr = el('div', 'sc-row', s.cTools);
    tool(cr, 'auto', '자동으로 찾기', () => autoCorners(s));
    tool(cr, 'full', '사진 전체', () => { const c = s.src; if (!c) return; s.edit = fullQuad(c.W, c.H); s.editAuto = false; cropFit(s); });

    on(s, s.left, 'click', () => { if (s.mode === 'crop') leaveCrop(s, false); else finish(s, null); });
    on(s, s.right, 'click', () => { if (s.mode === 'crop') leaveCrop(s, true); else choose(s); });
    cropPointer(s); viewPointer(s);
    on(s, window, 'resize', () => { if (s.mode === 'crop') cropFit(s); else fitView(s); });
    document.body.append(root);
    sync(s);
  }
  const fullQuad = (W, H) => [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];

  // 단추·글씨를 지금 상태에 맞춘다
  function sync(s) {
    const n = s.pages.length, p = s.pages[s.i], crop = s.mode === 'crop', busy = !s.src || !!s.err;
    s.title.textContent = crop ? '모서리 맞추기' : n > 1 ? `${s.i + 1} / ${n}쪽` : '문서 스캔';
    s.left.textContent = crop ? '되돌리기' : '취소'; s.right.textContent = crop ? '확인' : '완료';
    s.right.disabled = crop ? !s.src : !s.pages.some((q) => !q.bad);
    s.hint.textContent = s.err ? '' : crop ? (p && !p.sure && !s.touched ? (p.found ? '모서리가 맞는지 봐 주세요. 다르면 동그라미를 끌어 옮기세요.' : '종이를 찾지 못했어요. 동그라미를 종이 모서리로 끌어 주세요.') : '동그라미를 끌어 종이 모서리에 맞춰 주세요.') : '';
    s.hint.hidden = !s.hint.textContent;
    s.view.hidden = crop; s.crop.hidden = !crop; s.vTools.hidden = crop; s.cTools.hidden = !crop;
    s.strip.hidden = crop || n < 2;
    s.lookBtns.forEach(([k, b]) => { const yes = !!p && p.look === k; b.className = yes ? 'on' : ''; b.setAttribute('aria-pressed', yes); b.disabled = busy; });
    s.allBtn.hidden = n < 2 || s.pages.every((q) => q.look === p.look);
    s.bCrop.disabled = s.bRot.disabled = busy;
    s.bPrev.hidden = s.bNext.hidden = s.bDel.hidden = n < 2;
    s.bPrev.disabled = s.i === 0; s.bNext.disabled = s.i >= n - 1;
    if (!crop) drawStrip(s);
  }
  function drawStrip(s) {
    // 쪽 그림(캔버스)은 다시 만들지 않고 자리만 옮긴다
    s.strip.replaceChildren();
    if (s.pages.length < 2) return;
    s.pages.forEach((p, i) => {
      const b = el('button', 'sc-pg' + (i === s.i ? ' on' : ''), s.strip);
      b.setAttribute('aria-label', `${i + 1}쪽`);
      if (p.thumb) b.append(p.thumb);
      el('b', '', b, String(i + 1));
      if (!p.sure || p.bad) { const m = el('i', '', b, '!'); m.setAttribute('aria-label', '모서리를 확인해 주세요'); }
      b.onclick = () => { if (i !== s.i) select(s, i).catch(quiet); };
    });
    const c = s.strip.children[s.i];
    if (c) s.strip.scrollLeft = c.offsetLeft - (s.strip.clientWidth - c.offsetWidth) / 2;
  }
  function waiting(s, text) { s.wait.textContent = text || ''; s.wait.hidden = !text; }

  // 사진 하나를 열어 모서리까지 찾는다. 돌려주는 캔버스(긴 변 1600)는 부른 쪽이 치운다.
  async function prepare(s, p) {
    const img = await loadImage(p.blob, s);
    alive(s);
    const { w: W, h: H } = srcSize(img), c = newCanvas(...prevSize(W, H), s), x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
    img.src = '';
    if (!p.corners) {
      const d = detect(c), k = W / c.width;
      p.corners = d.corners.map((q) => ({ x: q.x * k, y: q.y * k })); p.auto = p.found = d.found; p.sure = d.sure;
    }
    c.W = W; c.H = H;
    return c;
  }
  function paint(flat, look, maps, canvas) {
    const d = new ImageData(new Uint8ClampedArray(flat.data), flat.w, flat.h);
    applyLook(d.data, flat.w, flat.h, 0, flat.h, look, maps);
    canvas.width = flat.w; canvas.height = flat.h;
    canvas.getContext('2d').putImageData(d, 0, 0);
  }
  function setThumb(s, p, from) {
    const k = Math.min(132 / from.height, 160 / from.width), t = p.thumb || newCanvas(1, 1, s);
    t.width = Math.max(1, Math.round(from.width * k)); t.height = Math.max(1, Math.round(from.height * k));
    const x = t.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(from, 0, 0, t.width, t.height);
    p.thumb = t;
  }

  function select(s, i) {
    s.i = i; s.mode = 'view'; s.err = null; s.touched = false;
    dropCanvas(s.src, s); s.src = s.flat = s.maps = null;
    freeCanvas(s.view); waiting(s, '종이를 찾는 중…'); sync(s);
    const seq = ++s.seq, p = s.pages[i];
    return queue(s, async () => {
      if (seq !== s.seq || !p) return;
      let c;
      try { c = await prepare(s, p); } catch (e) {
        alive(s);
        p.bad = true;
        if (seq === s.seq) { s.err = e; waiting(s, '이 사진은 열 수 없어요.'); sync(s); }
        return;
      }
      if (seq !== s.seq) { dropCanvas(c, s); return; }
      s.src = c;
      await rest(); alive(s);
      if (seq !== s.seq) return;
      show(s);
      if (!p.sure && !p.seen) { p.seen = true; enterCrop(s); }   // 자신 없으면 바로 손으로 맞추는 화면을 보여 준다
    });
  }
  // 펴기부터 다시
  function show(s) {
    const p = s.pages[s.i], c = s.src;
    if (!c || !p) return;
    s.flat = flatten(c, c.W, c.H, usedQuad(p), s); s.maps = null;
    colorize(s);
  }
  // 색만 다시
  function colorize(s) {
    const p = s.pages[s.i];
    if (!s.flat) return;
    if (p.look !== 'orig' && (!s.maps || (p.look === 'bw' && !s.maps.ink))) s.maps = makeMaps(s.flat, p.look);
    paint(s.flat, p.look, s.maps, s.view);
    setThumb(s, p, s.view); waiting(s, ''); s.zoom = null; fitView(s); sync(s);
  }
  function reshow(s) { const q = s.seq; queue(s, () => { if (q === s.seq) show(s); }).catch(quiet); }
  function setLook(s, k) {
    if (s.pages[s.i].look === k) return;
    s.pages[s.i].look = k; sync(s);
    const q = s.seq; queue(s, () => { if (q === s.seq) colorize(s); }).catch(quiet);
  }

  // 나머지 쪽의 작은 그림을 하나씩 준비한다
  async function background(s) {
    for (;;) {
      const p = s.pages.find((q) => !q.thumb && !q.bad);
      if (!p) return;
      await queue(s, () => thumbOf(s, p));
      drawStripSafe(s);
      await rest(); alive(s);
    }
  }
  const drawStripSafe = (s) => { if (s.mode !== 'crop') { const x = s.strip.scrollLeft; drawStrip(s); s.strip.scrollLeft = x; } };
  async function thumbOf(s, p) {
    if (p.thumb && !p.stale) return;
    try {
      const c = await prepare(s, p), flat = flatten(c, c.W, c.H, usedQuad(p), s), t = newCanvas(1, 1, s);
      dropCanvas(c, s);
      paint(flat, p.look, makeMaps(flat, p.look), t); setThumb(s, p, t); dropCanvas(t, s); p.stale = false;
    } catch (e) { alive(s); p.bad = true; }
  }
  async function rethumb(s) {
    for (const p of s.pages.slice()) { if (p === s.pages[s.i] || p.bad) continue; p.stale = true; await thumbOf(s, p); drawStripSafe(s); await rest(); alive(s); }
  }

  function move(s, d) {
    const j = s.i + d;
    if (j < 0 || j >= s.pages.length) return;
    [s.pages[s.i], s.pages[j]] = [s.pages[j], s.pages[s.i]];
    s.i = j; sync(s);
  }
  function remove(s) {
    if (s.pages.length < 2) return;
    const at = s.i, p = s.pages.splice(at, 1)[0];
    select(s, Math.min(at, s.pages.length - 1)).catch(quiet);
    s.toast.replaceChildren(document.createTextNode(`${at + 1}쪽을 뺐어요 (사진은 그대로 있어요)`));
    const b = el('button', '', s.toast, '되살리기');
    b.onclick = () => { s.toast.hidden = true; s.pages.splice(Math.min(at, s.pages.length), 0, p); select(s, Math.min(at, s.pages.length - 1)).catch(quiet); };
    s.toast.hidden = false;
    clearTimeout(s.toastT); s.toastT = setTimeout(() => { s.toast.hidden = true; }, 5000);
  }

  /* 결과 보기: 두 손가락으로 키워 글자가 잘 보이는지 확인할 수 있다 */
  function fitView(s) {
    const c = s.view;
    if (!c.width) return;
    const r = s.stage.getBoundingClientRect(), k = Math.min((r.width - 24) / c.width, (r.height - 16) / c.height);
    c.style.width = c.width * k + 'px'; c.style.height = c.height * k + 'px';
    const z = s.zoom || { k: 1, x: 0, y: 0 };
    c.style.transform = `translate(-50%, -50%) translate(${z.x}px, ${z.y}px) scale(${z.k})`;
  }
  function viewPointer(s) {
    const ps = new Map(); let st = null, tap = 0;
    const begin = () => {
      const a = [...ps.values()], z = s.zoom || { k: 1, x: 0, y: 0 };
      st = a.length ? { ...z, cx: a.reduce((t, p) => t + p.x, 0) / a.length, cy: a.reduce((t, p) => t + p.y, 0) / a.length, d: a.length > 1 ? dist(a[0], a[1]) : 0 } : null;
    };
    const limit = (z) => {
      const r = s.stage.getBoundingClientRect(), w = parseFloat(s.view.style.width) * z.k, h = parseFloat(s.view.style.height) * z.k;
      const mx = Math.max(0, (w - r.width) / 2 + 12), my = Math.max(0, (h - r.height) / 2 + 12);
      return { k: z.k, x: clamp(z.x, -mx, mx), y: clamp(z.y, -my, my) };
    };
    on(s, s.view, 'pointerdown', (e) => {
      try { s.view.setPointerCapture(e.pointerId); } catch {}
      ps.set(e.pointerId, { x: e.clientX, y: e.clientY }); begin();
      if (ps.size === 1) {
        if (e.timeStamp - tap < 300) {   // 두 번 톡톡: 크게 / 원래대로
          const r = s.stage.getBoundingClientRect(), k = 2.5;
          s.zoom = s.zoom && s.zoom.k > 1.05 ? null : limit({ k, x: -(e.clientX - r.left - r.width / 2) * (k - 1), y: -(e.clientY - r.top - r.height / 2) * (k - 1) });
          fitView(s); begin(); tap = 0;
        } else tap = e.timeStamp;
      } else tap = 0;
    });
    on(s, s.view, 'pointermove', (e) => {
      if (!ps.has(e.pointerId) || !st) return;
      ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const a = [...ps.values()], cx = a.reduce((t, p) => t + p.x, 0) / a.length, cy = a.reduce((t, p) => t + p.y, 0) / a.length;
      const r = s.stage.getBoundingClientRect(), ox = st.cx - r.left - r.width / 2, oy = st.cy - r.top - r.height / 2;
      const k = a.length > 1 && st.d ? clamp(st.k * dist(a[0], a[1]) / st.d, 1, 6) : st.k;
      s.zoom = limit({ k, x: (st.x - ox) * k / st.k + ox + cx - st.cx, y: (st.y - oy) * k / st.k + oy + cy - st.cy });
      fitView(s);
    });
    const up = (e) => { ps.delete(e.pointerId); begin(); };
    on(s, s.view, 'pointerup', up); on(s, s.view, 'pointercancel', up);
  }

  /* 모서리 맞추기 */
  function enterCrop(s) {
    if (!s.src) return;
    const p = s.pages[s.i];
    s.mode = 'crop'; s.edit = p.corners.map((q) => ({ ...q })); s.editAuto = p.auto; s.touched = false;
    sync(s); cropFit(s);
  }
  function leaveCrop(s, keep) {
    const p = s.pages[s.i];
    if (keep) { p.corners = s.edit; p.auto = s.editAuto; p.sure = true; }
    s.mode = 'view'; s.drag = null; freeCanvas(s.crop); sync(s);
    if (keep) reshow(s); else fitView(s);
  }
  function autoCorners(s) {
    const c = s.src;
    if (!c) return;
    const d = detect(c), k = c.W / c.width;
    if (d.found) { s.edit = d.corners.map((q) => ({ x: q.x * k, y: q.y * k })); s.editAuto = true; s.touched = true; cropFit(s); sync(s); }
    else { s.hint.textContent = '자동으로는 찾지 못했어요. 손으로 맞춰 주세요.'; s.hint.hidden = false; cropFit(s); }
  }
  // 사진(과 사진 밖으로 나간 모서리)이 모두 보이게 자리를 잡는다
  function cropFit(s) {
    const c = s.src, r = s.stage.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), m = 26;
    if (!c || !r.width) return;
    s.crop.width = Math.round(r.width * dpr); s.crop.height = Math.round(r.height * dpr);
    const xs = s.edit.map((p) => p.x), ys = s.edit.map((p) => p.y);
    const b = { x0: Math.min(0, ...xs), y0: Math.min(0, ...ys), x1: Math.max(c.W, ...xs), y1: Math.max(c.H, ...ys) };
    const k = Math.min((r.width - 2 * m) / (b.x1 - b.x0), (r.height - 2 * m) / (b.y1 - b.y0));
    s.geo = { k, dpr, b, w: r.width, h: r.height, ox: (r.width - (b.x1 - b.x0) * k) / 2 - b.x0 * k, oy: (r.height - (b.y1 - b.y0) * k) / 2 - b.y0 * k };
    drawCrop(s);
  }
  function drawCrop(s) {
    cancelAnimationFrame(s.raf);
    s.raf = requestAnimationFrame(() => {
      const g = s.geo, c = s.src;
      if (s.dead || s.mode !== 'crop' || !g || !c) return;
      const x = s.crop.getContext('2d'), P = s.edit.map((p) => ({ x: g.ox + p.x * g.k, y: g.oy + p.y * g.k }));
      const path = (pts) => { x.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < 4; i++) x.lineTo(pts[i].x, pts[i].y); x.closePath(); };
      x.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
      x.fillStyle = '#000'; x.fillRect(0, 0, g.w, g.h);
      x.imageSmoothingQuality = 'high';
      x.drawImage(c, g.ox, g.oy, c.W * g.k, c.H * g.k);
      x.beginPath(); x.rect(0, 0, g.w, g.h); path(P); x.fillStyle = 'rgba(0,0,0,.5)'; x.fill('evenodd');
      x.beginPath(); path(P); x.lineWidth = 2; x.strokeStyle = '#ffd60a'; x.stroke();
      P.forEach((p, i) => {
        const on1 = s.drag && s.drag.i === i;
        x.beginPath(); x.arc(p.x, p.y, on1 ? 15 : 11, 0, 7); x.fillStyle = on1 ? 'rgba(255,214,10,.15)' : 'rgba(0,0,0,.28)'; x.fill();
        x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke(); x.lineWidth = 1.5; x.strokeStyle = '#ffd60a'; x.stroke();
      });
      if (s.drag) loupe(s, x, g, c, P);
    });
  }
  // 손가락에 가려지는 모서리를 반대편 위쪽 구석에 크게 보여 준다
  function loupe(s, x, g, c, P) {
    const R = 58, Z = Math.max(2.6 * g.k, .9), i = s.drag.i, p = s.edit[i], cx = P[i].x < g.w / 2 ? g.w - R - 10 : R + 10, cy = R + 10;
    x.save();
    x.beginPath(); x.arc(cx, cy, R, 0, 7); x.clip();
    x.fillStyle = '#222'; x.fillRect(cx - R, cy - R, 2 * R, 2 * R);
    x.drawImage(c, cx - p.x * Z, cy - p.y * Z, c.W * Z, c.H * Z);
    x.lineWidth = 1.5; x.strokeStyle = '#ffd60a'; x.beginPath();
    for (const j of [(i + 3) % 4, (i + 1) % 4]) { x.moveTo(cx, cy); x.lineTo(cx + (s.edit[j].x - p.x) * Z, cy + (s.edit[j].y - p.y) * Z); }
    x.stroke();
    x.beginPath(); x.moveTo(cx - 9, cy); x.lineTo(cx + 9, cy); x.moveTo(cx, cy - 9); x.lineTo(cx, cy + 9); x.lineWidth = 1; x.strokeStyle = '#fff'; x.stroke();
    x.restore();
    x.beginPath(); x.arc(cx, cy, R, 0, 7); x.lineWidth = 2.5; x.strokeStyle = '#fff'; x.stroke();
  }
  function cropPointer(s) {
    const pos = (e) => { const r = s.crop.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    on(s, s.crop, 'pointerdown', (e) => {
      if (s.drag || !s.geo || !s.src) return;   // 두 번째 손가락은 무시한다
      const g = s.geo, m = pos(e);
      let bi = -1, bd = 64;
      s.edit.forEach((p, i) => { const d = Math.hypot(g.ox + p.x * g.k - m.x, g.oy + p.y * g.k - m.y); if (d < bd) { bd = d; bi = i; } });
      if (bi < 0) return;
      e.preventDefault();
      try { s.crop.setPointerCapture(e.pointerId); } catch {}
      s.drag = { id: e.pointerId, i: bi, dx: s.edit[bi].x - m.x / g.k, dy: s.edit[bi].y - m.y / g.k };
      drawCrop(s);
    });
    on(s, s.crop, 'pointermove', (e) => {
      const d = s.drag;
      if (!d || e.pointerId !== d.id) return;
      const g = s.geo, m = pos(e), p = { x: clamp(m.x / g.k + d.dx, g.b.x0, g.b.x1), y: clamp(m.y / g.k + d.dy, g.b.y0, g.b.y1) };
      const q = s.edit.map((o, i) => i === d.i ? p : o);
      if (!usable(q, s.src)) return;    // 꼬인 네모는 만들 수 없게 막는다
      s.edit = q; s.editAuto = false; s.touched = true;
      drawCrop(s);
    });
    const up = (e) => { if (s.drag && e.pointerId === s.drag.id) { s.drag = null; sync(s); if (s.stage.clientHeight !== Math.round(s.geo.h)) cropFit(s); else drawCrop(s); } };
    on(s, s.crop, 'pointerup', up); on(s, s.crop, 'pointercancel', up);
  }
  function usable(q, c) {
    if (quadArea(q) < c.W * c.H * .01) return false;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], d = q[(i + 2) % 4];
      if (((b.x - a.x) * (d.y - b.y) - (b.y - a.y) * (d.x - b.x)) / ((dist(a, b) * dist(b, d)) || 1) < .08) return false;
    }
    return true;
  }

  /* 끝내기 */
  function choose(s) {
    if (s.sheet) return;
    const n = s.pages.filter((p) => !p.bad).length, back = s.sheet = el('div', 'sc-sheet', s.root), box = el('div', 'sc-box', back);
    const shut = () => { back.remove(); s.sheet = null; };
    el('h2', '', box, `${n}쪽을 어떻게 저장할까요?`);
    const item = (ic, t, d, f) => { const b = el('button', 'sc-act', box); b.append(icon(ic)); const x = el('span', '', b); el('b', '', x, t); el('small', '', x, d); b.onclick = f; };
    item('img', '사진으로 저장', n > 1 ? `사진 ${n}장으로 저장해요` : '사진 한 장으로 저장해요', () => make(s, 'images', box));
    item('pdf', 'PDF로 저장', n > 1 ? `${n}쪽을 파일 하나로 묶어요` : '인쇄하기 좋은 파일로 만들어요', () => make(s, 'pdf', box));
    const b = el('button', 'sc-back', box, '더 고치기'); b.onclick = shut;
    back.onclick = (e) => { if (e.target === back && !s.making) shut(); };
  }
  async function make(s, kind, box) {
    if (s.making) return;
    s.making = true;
    box.replaceChildren();
    const h = el('h2', '', box, '준비하는 중…'), bar = el('div', 'sc-bar', box), fill = el('i', '', bar), stop = el('button', 'sc-back', box, '그만두기');
    // 멈추면 저장만 취소하고 고치던 화면으로 돌아간다
    const job = { urls: s.urls, canvases: s.canvases, get dead() { return s.dead || job.stop; }, stop: false };
    stop.onclick = () => { job.stop = true; stop.disabled = true; h.textContent = '멈추는 중…'; };
    try {
      const out = await queue(s, async () => {
        const list = s.pages.filter((p) => !p.bad), res = [];
        for (let i = 0; i < list.length; i++) {
          h.textContent = list.length > 1 ? `${list.length}쪽 중 ${i + 1}쪽 만드는 중…` : '만드는 중…';
          fill.style.width = (i + .3) / list.length * 100 + '%';
          if (!list[i].corners) {
            try { dropCanvas(await prepare(s, list[i]), s); } catch (e) { alive(s); list[i].bad = true; continue; }
            alive(job);
          }
          res.push(await render(list[i], kind === 'pdf' ? PDF_LONG : 1e9, job));
          fill.style.width = (i + 1) / list.length * 100 + '%';
        }
        if (!res.length) throw new Error('저장할 쪽이 없습니다.');
        if (kind !== 'pdf') return { kind, blobs: res.map((r) => r.blob) };
        const blob = await makePdf(res);
        alive(job);
        return { kind, blob };
      });
      finish(s, out);
    } catch (e) {
      if (s.dead) return;
      s.making = false; if (s.sheet) { s.sheet.remove(); s.sheet = null; }
      if (e === GONE) return;
      console.error(e);
      choose(s); s.sheet.querySelector('h2').textContent = '저장하지 못했어요. 다시 해 볼까요?';
    }
  }

  /* 하던 스캔(바꾼 것이 없으면 null): 쪽 차례·색·방향·손으로 맞춘 모서리 */
  const state = () => {
    if (!S || S.dead || !S.pages.length) return null;
    const ps = S.pages.map(({ n, look, rot, corners, auto, sure, found }) => ({ n, look, rot, corners, auto, sure, found }));
    return ps.length !== S.was || ps.some((p, i) => p.n !== i || p.look !== 'color' || p.rot || (p.corners && !p.auto && p.found !== false)) ? { pages: ps } : null;
  };
  return { open, close, state, detect, makePdf,
    // 시험용: 화면 없이 펴기·색 바꾸기를 재어 볼 때 쓴다
    _test: { render, flatten, makeMaps, applyLook, aspect, outSize, prevSize } };
})();
