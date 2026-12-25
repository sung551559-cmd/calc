'use strict';
/* 여러 장면을 겹쳐 한 장의 깨끗한 사진으로 만든다 (휴대폰의 "야간 모드"와 같은 원리).
   왜 이렇게 했나:
   - 한 장만 고르면 어두운 곳의 자글자글한 잡티가 그대로 남는다. 같은 장면 여러 장을 평균 내면 잡티만 줄어든다.
   - 손이 흔들려 장면마다 위치가 다르므로 먼저 위치를 맞춘다(전체 이동·회전 → 구역별 미세 이동).
   - 움직인 물체는 겹치면 유령처럼 남으므로, 기준 장면과 잡티 이상으로 다른 점은 섞지 않는다.
   - 결과는 "기준 장면 + 고칠 만큼의 차이"로 만든다. 섞을 것이 없는 점은 기준 장면 그대로라 색·밝기가 변하지 않는다.
   메모리: 장면은 밝기(1바이트/점)와 절반 크기의 색(0.5바이트/점)으로만 보관한다. 1200만 화소 한 장면 = 18MB. */
const Burst = (() => {
  const STRIP = 256, M = 3, BINS = 16, TILE = 64, BUDGET = 15000;
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const drop = c => { if (c) c.width = c.height = 0; };
  const rest = () => new Promise(r => setTimeout(r, 0));   // 화면이 멈추지 않게 잠깐 쉰다
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  class Stop extends Error {}

  /* ================= 위치 맞추기 (작은 흑백 사본에서 계산) ================= */
  function pyramid(l, w, h, W, H, s) {
    const lv = [{ l, w, h, z: s }];
    while (lv.length < 4 && Math.min(w, h) >= 48) {
      const p = lv[lv.length - 1], a = p.l, pw = p.w, nw = p.w >> 1, nh = p.h >> 1, o = new Float32Array(nw * nh);
      for (let y = 0; y < nh; y++) for (let x = 0, i = y * nw, q = y * 2 * pw; x < nw; x++, i++, q += 2) o[i] = (a[q] + a[q + 1] + a[q + pw] + a[q + pw + 1]) * 0.25;
      lv.push({ l: o, w: nw, h: nh, z: p.z * 2 }); w = nw; h = nh;
    }
    for (const p of lv) { p.cx = W / 2 / p.z - 0.5; p.cy = H / 2 / p.z - 0.5; }   // 사진 가운데를 회전 중심으로
    return lv;
  }
  function gradients(p) {
    const { l, w, h } = p, gx = p.gx = new Float32Array(w * h), gy = p.gy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) { gx[i] = (l[i + 1] - l[i - 1]) * 0.5; gy[i] = (l[i + w] - l[i - w]) * 0.5; }
  }
  function solve(A, b, n) {
    for (let i = 0; i < n; i++) {
      let m = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r * n + i]) > Math.abs(A[m * n + i])) m = r;
      if (Math.abs(A[m * n + i]) < 1e-9) return false;
      if (m !== i) { for (let c = i; c < n; c++) { const t = A[i * n + c]; A[i * n + c] = A[m * n + c]; A[m * n + c] = t; } const t = b[i]; b[i] = b[m]; b[m] = t; }
      for (let r = i + 1; r < n; r++) {
        const f = A[r * n + i] / A[i * n + i];
        for (let c = i; c < n; c++) A[r * n + c] -= f * A[i * n + c];
        b[r] -= f * b[i];
      }
    }
    for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) b[i] -= A[i * n + c] * b[c]; b[i] /= A[i * n + i]; }
    return true;
  }
  /* 대강 맞추기: 아주 작은 사본에서 모든 이동을 다 대 본다. 같은 점수면 덜 움직인 쪽을 고른다(모눈종이 같은 반복 무늬 대비). */
  function coarse(R, F, rad) {
    const { w, h } = R, a = R.l, b = F.l;
    let best = 1e9, bx = 0, by = 0;
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const x0 = Math.max(0, -dx), x1 = Math.min(w, w - dx), y0 = Math.max(0, -dy), y1 = Math.min(h, h - dy);
      if ((x1 - x0) * (y1 - y0) < w * h * 0.5) continue;
      let m = 0, n = 0, s = 0;
      for (let y = y0; y < y1; y += 2) for (let x = x0, i = y * w + x0, j = (y + dy) * w + x0 + dx; x < x1; x += 2, i += 2, j += 2) { m += b[j] - a[i]; n++; }
      m /= n; n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0, i = y * w + x0, j = (y + dy) * w + x0 + dx; x < x1; x++, i++, j++) { s += Math.abs(b[j] - a[i] - m); n++; }
      s = s / n * (1 + 0.004 * Math.hypot(dx, dy)) + 0.002 * Math.hypot(dx, dy);
      if (s < best) { best = s; bx = dx; by = dy; }
    }
    return [bx, by];
  }
  /* 정밀하게 맞추기: 이동 2 + 크기·회전 2 + 밝기 차이 2 를 함께 푼다. 크게 다른 점(움직인 물체)은 힘을 줄인다. */
  function refine(R, F, p, iters, step) {
    const { l, w, h, gx, gy, cx, cy } = R, f = F.l, k = 1 / w;
    let scale = 1e9, score = 1e9, cover = 0, fin = false;
    for (let it = 0; it <= iters; it++) {
      const A = new Float64Array(36), B = new Float64Array(6), J = new Float64Array(6);
      const a = p.a, b = p.b, g = 1 + p.g, off = p.o + 128, lim = scale * 1.5, cut = scale * 8;
      let n = 0, tot = 0, sum = 0;
      for (let y = 1; y < h - 1; y += step) for (let x = 1; x < w - 1; x += step) {
        tot++;
        const X = x - cx, Y = y - cy, u = x + a * X - b * Y + p.x, v = y + b * X + a * Y + p.y;
        if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) continue;
        const i = y * w + x, ui = u | 0, vi = v | 0, q = vi * w + ui, fx = u - ui, fy = v - vi;
        const top = f[q] + (f[q + 1] - f[q]) * fx, bot = f[q + w] + (f[q + w + 1] - f[q + w]) * fx, fv = top + (bot - top) * fy;
        if (fv > 253 || l[i] > 253) { n++; continue; }     // 하얗게 날아간 곳은 밝기 계산을 속인다
        const e = (fv - 128) * g + off - l[i], ae = e < 0 ? -e : e;
        n++; sum += ae < 40 ? ae : 40;
        if (it === iters || fin || ae > cut) continue;
        const wt = ae < lim ? 1 : lim / ae, dx = gx[i], dy = gy[i];
        J[0] = (dx * X + dy * Y) * k; J[1] = (dy * X - dx * Y) * k; J[2] = dx; J[3] = dy; J[4] = (fv - 128) / 128; J[5] = 1;
        for (let r = 0; r < 6; r++) { const t = J[r] * wt; B[r] -= t * e; for (let c = r; c < 6; c++) A[r * 6 + c] += t * J[c]; }
      }
      cover = n / Math.max(1, tot);
      if (n < 50 || cover < 0.3) return { score: 1e9, cover };
      score = sum / n; scale = Math.max(0.7, score * 1.5);
      if (it === iters || fin) break;
      for (let r = 0; r < 6; r++) for (let c = 0; c < r; c++) A[r * 6 + c] = A[c * 6 + r];
      // 근거가 없는 민무늬 장면에서 값이 튀지 않도록 "거의 안 변했다"는 쪽으로 살짝 당긴다
      const v2 = scale * scale, pr = [v2 / (w * w * 4e-4), v2 / (w * w * 4e-4), v2 / 400, v2 / 400, v2 / 2.5, v2 / 400], cur = [p.a * w, p.b * w, p.x, p.y, p.g * 128, p.o];
      for (let r = 0; r < 6; r++) { A[r * 7] += pr[r]; B[r] -= pr[r] * cur[r]; }
      if (!solve(A, B, 6)) return { score: 1e9, cover };
      p.a += B[0] * k; p.b += B[1] * k; p.x += B[2]; p.y += B[3]; p.g += B[4] / 128; p.o += B[5];
      fin = (Math.abs(B[0]) + Math.abs(B[1])) * 0.5 + Math.abs(B[2]) + Math.abs(B[3]) < 0.01;
      if (Math.abs(p.a) > 0.1 || Math.abs(p.b) > 0.15 || Math.abs(p.g) > 0.6) return { score: 1e9, cover };
    }
    return { score, cover };
  }
  function globalAlign(R, F) {
    const top = R.length - 1, [dx, dy] = coarse(R[top], F[top], 12), starts = [[0, 0]];
    if (dx || dy) starts.push([dx, dy]);
    let best = null, bs = 1e9;
    for (const [x, y] of starts) {
      const p = { a: 0, b: 0, x, y, g: 0, o: 0 };
      let s = refine(R[top], F[top], p, 6, 1);
      if (top > 0 && s.score < 1e9) { p.x *= 2; p.y *= 2; s = refine(R[top - 1], F[top - 1], p, 6, 1); }
      if (s.score < bs * 0.95) { bs = s.score; best = p; }   // 멀리 옮기는 답은 확실히 나을 때만 (모눈종이는 한 칸 밀려도 비슷해 보인다)
    }
    if (!best) return null;
    let s = { score: bs };
    for (let i = top - 2; i >= 0; i--) { best.x *= 2; best.y *= 2; s = refine(R[i], F[i], best, i ? 5 : 4, i ? 1 : 2); if (s.score >= 1e9) return null; }
    best.score = s.score; best.cover = s.cover;
    exposure(R[0], F[0], best);
    return best;
  }
  /* 장면마다 자동 노출이 조금씩 다를 수 있어 밝기를 기준 장면에 맞춘다.
     흐린 장면은 글씨 대비가 낮아 "밝기가 다르다"고 속기 쉬우므로, 무늬가 없는 점만 골라 밝기 단계별 가운데 값으로 비교한다. */
  function exposure(R, F, p) {
    const { l, w, h, gx, gy, cx, cy } = R, f = F.l, B = 16, bins = Array.from({ length: B }, () => new Uint32Array(1024)), gs = new Uint32Array(256);
    const grad = i => Math.abs(gx[i]) + Math.abs(gy[i]);
    for (let i = w * 3; i < w * (h - 3); i += 7) gs[Math.min(255, grad(i) * 8 | 0)]++;
    let tot = 0, c = 0, t = 0;
    for (const n of gs) tot += n;
    while (t < 255 && (c += gs[t]) < tot * 0.35) t++;
    const lim = (t + 1) / 8 + 0.2;
    for (let y = 3; y < h - 3; y += 2) for (let x = 3, i = y * w + 3; x < w - 3; x++, i++) {
      if (grad(i) > lim || grad(i - 2) > lim * 1.5 || grad(i + 2) > lim * 1.5 || grad(i - 2 * w) > lim * 1.5 || grad(i + 2 * w) > lim * 1.5) continue;
      const X = x - cx, Y = y - cy, u = x + p.a * X - p.b * Y + p.x, v = y + p.b * X + p.a * Y + p.y;
      if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) continue;
      const ui = u | 0, vi = v | 0, q = vi * w + ui, fx = u - ui, fy = v - vi, t0 = f[q] + (f[q + 1] - f[q]) * fx, t1 = f[q + w] + (f[q + w + 1] - f[q + w]) * fx, z = t0 + (t1 - t0) * fy;
      if (z > 248 || l[i] > 248) continue;
      bins[Math.min(B - 1, (z + l[i]) / 32 | 0)][clamp((l[i] - z) * 16 + 512, 0, 1023) | 0]++;   // 두 장면의 평균 밝기로 나눠야 한쪽 잡티에 치우치지 않는다
    }
    const pts = [];
    let all = 0;
    bins.forEach((a, b) => { let n = 0, s = 0, v = 0; for (const k of a) n += k; if (n < 150) return; while ((s += a[v]) < n / 2) v++; pts.push([b * 16 + 8 - 128, (v + 0.5 - 512) / 16, n]); all += n; });
    p.g = p.o = 0;
    if (!pts.length) return;
    let W = 0, mx = 0, my = 0, xx = 0, xy = 0;
    for (const q of pts) { q[2] = Math.sqrt(q[2] / all); W += q[2]; mx += q[2] * q[0]; my += q[2] * q[1]; }
    mx /= W; my /= W;
    for (const [x, y, n] of pts) { xx += n * (x - mx) ** 2; xy += n * (x - mx) * (y - my); }
    const s = xy / (xx + 400 * W), o = my - s * mx;
    if (pts.every(([x]) => Math.abs(s * x + o) < 0.3)) return;      // 잴 수 있는 한계보다 작은 차이는 건드리지 않는다
    p.g = (1 + s / 2) / (1 - s / 2) - 1; p.o = o / (1 - s / 2);
  }
  /* 구역별 미세 이동: 가까운 물체와 먼 배경은 손떨림에 서로 다르게 움직인다. */
  function localAlign(R0, F0, p, gw, gh) {
    const { l, w, h, gx, gy, cx, cy } = R0, f = F0.l, n = gw * gh, dx = new Float32Array(n), dy = new Float32Array(n), g = 1 + p.g, off = p.o + 128;
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      const x0 = Math.max(1, Math.floor(tx * w / gw) - 8), x1 = Math.min(w - 1, Math.floor((tx + 1) * w / gw) + 8);
      const y0 = Math.max(1, Math.floor(ty * h / gh) - 8), y1 = Math.min(h - 1, Math.floor((ty + 1) * h / gh) + 8);
      let ox = 0, oy = 0, scale = 1e9, first = 0, last = 0, fin = false;
      for (let it = 0; it < 5; it++) {
        let a = 0, b = 0, c = 0, d = 0, e2 = 0, cnt = 0, sum = 0, me = 0;
        const lim = scale * 1.5, cut = scale * 6;
        for (let y = y0; y < y1; y++) for (let x = x0 + (y & 1), i = y * w + x; x < x1; x += 2, i += 2) {   // 바둑판처럼 절반만 봐도 정확도는 같다
          const X = x - cx, Y = y - cy, u = x + p.a * X - p.b * Y + p.x + ox, v = y + p.b * X + p.a * Y + p.y + oy;
          if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) continue;
          const ui = u | 0, vi = v | 0, q = vi * w + ui, fx = u - ui, fy = v - vi;
          const t0 = f[q] + (f[q + 1] - f[q]) * fx, t1 = f[q + w] + (f[q + w + 1] - f[q + w]) * fx;
          const e = (t0 + (t1 - t0) * fy - 128) * g + off - l[i], ae = e < 0 ? -e : e;
          cnt++; sum += ae < 40 ? ae : 40; me += e;
          if (ae > cut) continue;
          const wt = ae < lim ? 1 : lim / ae, wx = gx[i] * wt, wy = gy[i] * wt;
          a += wx * gx[i]; b += wx * gy[i]; c += wy * gy[i]; d -= wx * e; e2 -= wy * e;
        }
        if (cnt < 100) { ox = oy = 0; break; }
        const sc = sum / cnt;
        if (!it) first = sc;
        last = sc; scale = Math.max(0.7, sc * 1.5);
        if (it === 4 || fin) break;
        const lam = scale * scale * 60; a += lam; c += lam; d -= lam * ox; e2 -= lam * oy;
        const det = a * c - b * b;
        if (det < 1e-6) break;
        const mx = (c * d - b * e2) / det, my = (a * e2 - b * d) / det; ox += mx; oy += my; fin = Math.abs(mx) + Math.abs(my) < 0.03;
        if (Math.hypot(ox, oy) > 5) { ox = oy = 0; last = first; break; }
      }
      if (last <= first) { dx[ty * gw + tx] = ox; dy[ty * gw + tx] = oy; }
    }
    // 혼자 튀는 구역은 이웃 값의 가운데 값으로 누른다
    const med = a => {
      const o = new Float32Array(n);
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const v = [];
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (x + i >= 0 && x + i < gw && y + j >= 0 && y + j < gh) v.push(a[(y + j) * gw + x + i]);
        v.sort((p1, q1) => p1 - q1); const m = v[v.length >> 1], c = a[y * gw + x];
        o[y * gw + x] = Math.abs(c - m) > 0.35 ? m : c;
      }
      return o;
    };
    return { dx: med(dx), dy: med(dy) };
  }
  /* 한 장면 안에서 잰 잡티 크기. 전혀 다른 장면끼리의 차이를 "잡티가 심한 것"으로 착각하지 않게 하는 상한으로 쓴다. */
  function ownNoise(p) {
    const { l, w, h } = p, hist = new Uint32Array(1024);
    let n = 0, c = 0, v = 0;
    for (let i = w + 1; i < w * (h - 1) - 1; i += 3) { hist[Math.min(1023, Math.abs(l[i] - (l[i - 1] + l[i + 1]) / 2) * 32 | 0)]++; n++; }
    while (v < 1023 && (c += hist[v]) < n * 0.4) v++;
    return (v + 0.5) / 32 / 0.524 / 1.225;
  }
  const bil = (a, gw, gh, x, y) => {   // 구역 값의 부드러운 보간 (x,y 는 0~1)
    const u = clamp(x * gw - 0.5, 0, gw - 1), v = clamp(y * gh - 0.5, 0, gh - 1), i = Math.min(gw - 1, u | 0), j = Math.min(gh - 1, v | 0);
    const i1 = Math.min(gw - 1, i + 1), j1 = Math.min(gh - 1, j + 1), fx = u - i, fy = v - j;
    const t = a[j * gw + i] * (1 - fx) + a[j * gw + i1] * fx, b = a[j1 * gw + i] * (1 - fx) + a[j1 * gw + i1] * fx;
    return t * (1 - fy) + b * fy;
  };
  /* 움직인 곳 찾기: 작은 사본은 잡티가 적어서, 배경과 색이 비슷한 물체가 움직인 것도 잡아낸다. */
  function motionMask(R0, F0, p, dev, gw, gh, own) {
    const { l, w, h, cx, cy } = R0, f = F0.l, n = w * h, d = new Float32Array(n), g = 1 + p.g, off = p.o + 128;
    for (let y = 0; y < h; y++) {
      const ny = (y + 0.5) / h;
      for (let bx = 0; bx < w; bx += 16) {      // 16점마다 구역 이동을 새로 구한다 (점마다 하면 느리다)
        const e = Math.min(w, bx + 16), ox = bil(dev.dx, gw, gh, (bx + 8) / w, ny) + p.x, oy = bil(dev.dy, gw, gh, (bx + 8) / w, ny) + p.y;
        for (let x = bx, i = y * w + bx; x < e; x++, i++) {
          const X = x - cx, Y = y - cy, u = x + p.a * X - p.b * Y + ox, v = y + p.b * X + p.a * Y + oy;
          if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) { d[i] = NaN; continue; }
          const ui = u | 0, vi = v | 0, q = vi * w + ui, fx = u - ui, fy = v - vi;
          const t0 = f[q] + (f[q + 1] - f[q]) * fx, t1 = f[q + w] + (f[q + w + 1] - f[q + w]) * fx;
          d[i] = (t0 + (t1 - t0) * fy - 128) * g + off - l[i];
        }
      }
    }
    const s = new Float32Array(n), con = new Float32Array(n), s2 = new Float32Array(n), con2 = new Float32Array(n), m = new Uint8Array(n).fill(255), o = new Uint8Array(n);
    let mean = 0;
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
      let sum = 0, mn = 255, mx = 0;
      const y0 = y ? -w : 0, y1 = y < h - 1 ? w : 0, x0 = x ? -1 : 0, x1 = x < w - 1 ? 1 : 0;
      for (let j = y0; j <= y1; j += w) for (let k = x0; k <= x1; k++) { const q = i + j + k, v = l[q]; sum += d[q]; if (v < mn) mn = v; if (v > mx) mx = v; }
      s[i] = sum / (((y0 ? 1 : 0) + (y1 ? 1 : 0) + 1) * (x1 - x0 + 1)); con[i] = mx - mn;
    }
    // 더 넓은 칸(9x9)의 평균: 배경과 밝기가 몇 단계만 다른 물체는 이래야 잡티와 구별된다
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - 3) * w, b = y * w, c = Math.min(h - 1, y + 3) * w;
      for (let x = 0, i = b; x < w; x++, i++) {
        const p0 = x < 3 ? 0 : x - 3, p1 = x > w - 4 ? w - 1 : x + 3;
        s2[i] = (s[a + p0] + s[a + x] + s[a + p1] + s[b + p0] + s[i] + s[b + p1] + s[c + p0] + s[c + x] + s[c + p1]) / 9;
        con2[i] = Math.max(con[a + x], con[b + p0], con[i], con[b + p1], con[c + x]);
      }
    }
    const test = (a, c, base, kc) => {
      const hist = new Uint32Array(8 * 256), sig = [];
      for (let i = 0; i < n; i++) if (a[i] === a[i]) hist[(l[i] >> 5) * 256 + Math.min(255, Math.abs(a[i]) * 32 | 0)]++;
      for (let b = 0; b < 8; b++) { let t = 0; for (let v = 0; v < 256; v++) t += hist[b * 256 + v]; if (t < 300) { sig.push(0); continue; } let k = 0, v = 0; while ((k += hist[b * 256 + v]) < t * 0.4) v++; sig.push((v + 0.5) / 32 / 0.524); }
      const any = sig.filter(v => v).sort((x, y) => x - y), md = any.length ? any[any.length >> 1] : 1;
      for (let b = 0; b < 8; b++) sig[b] = Math.min(sig[b] || md, own * 1.5 + 0.5);
      for (let i = 0; i < n; i++) {
        const v = a[i];
        if (v !== v) { m[i] = 0; continue; }
        // 글씨 테두리처럼 명암이 센 곳은 아주 작은 어긋남에도 차이가 나므로 그만큼 봐준다
        const thr = 3.2 * sig[l[i] >> 5] + base + kc * c[i], z = v < 0 ? -v : v;
        if (z > thr) m[i] *= 1 - smooth(thr, thr * 1.7, z);
      }
    };
    test(s, con, 0.4, 0.12); test(s2, con2, 0.3, 0.06);    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {   // 움직인 곳 둘레도 조금 넓게 뺀다
      let v = 255;
      for (let j = y ? -w : 0; j <= (y < h - 1 ? w : 0); j += w) for (let k = x ? -1 : 0; k <= (x < w - 1 ? 1 : 0); k++) if (m[i + j + k] < v) v = m[i + j + k];
      o[i] = v; mean += v;
    }
    return { mask: o, mean: mean / n / 255 };
  }

  /* ================= 그림 처리 장치(WebGL2) 쪽 ================= */
  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler2D;
`;
  const VS = `#version 300 es
void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(p, 0.0, 1.0); }`;
  const YCC = `const vec3 KY = vec3(0.299, 0.587, 0.114);
vec2 chroma(vec3 c){ float y = dot(c, KY); return vec2((c.b - y) / 1.772, (c.r - y) / 1.402); }
`;
  const FS = {
    luma: HEAD + YCC + `uniform sampler2D src; out vec4 o;
void main(){ o = vec4(dot(texelFetch(src, ivec2(gl_FragCoord.xy), 0).rgb, KY)); }`,
    chroma: HEAD + YCC + `uniform sampler2D src; uniform ivec2 size; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy) * 2, q = min(p + 1, size - 1);
  vec3 c = (texelFetch(src, p, 0).rgb + texelFetch(src, ivec2(q.x, p.y), 0).rgb + texelFetch(src, ivec2(p.x, q.y), 0).rgb + texelFetch(src, q, 0).rgb) * 0.25;
  o = vec4(chroma(c) + 128.0 / 255.0, 0.0, 1.0); }`,
    /* 작은 사본: 평균 밝기(16비트)와 가로·세로 또렷함 */
    small: HEAD + `uniform sampler2DArray Y; uniform int layer, s; uniform ivec2 size; out vec4 o;
void main(){ ivec2 b = ivec2(gl_FragCoord.xy) * s; float m = 0.0, gx = 0.0, gy = 0.0;
  for (int j = 0; j < s; j++) for (int i = 0; i < s; i++) { ivec2 p = b + ivec2(i, j);
    float v = texelFetch(Y, ivec3(p, layer), 0).r, r = texelFetch(Y, ivec3(min(p.x + 1, size.x - 1), p.y, layer), 0).r, d = texelFetch(Y, ivec3(p.x, min(p.y + 1, size.y - 1), layer), 0).r;
    m += v; gx += (r - v) * (r - v); gy += (d - v) * (d - v); }
  float n = float(s * s), v = m / n * 255.0; o = vec4(floor(v) / 255.0, fract(v), sqrt(gx / n) * 2.0, sqrt(gy / n) * 2.0); }`
  };
  const WARP = `uniform sampler2DArray Y, C, dev, msk; uniform int layer, slot; uniform ivec2 size; uniform vec2 csize, area; uniform vec4 T, G;
vec2 warp(vec2 p){ vec2 X = p - vec2(size) * 0.5; return p + vec2(T.x * X.x - T.y * X.y, T.y * X.x + T.x * X.y) + T.zw + texture(dev, vec3(p / area, slot)).xy; }
vec4 cr(float t){ return vec4(((-0.5 * t + 1.0) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1.0, ((-1.5 * t + 2.0) * t + 0.5) * t, (0.5 * t - 0.5) * t * t); }
float yAt(vec2 q){ vec2 f = q - 0.5; ivec2 i = ivec2(floor(f)); f -= vec2(i); vec4 wx = cr(f.x), wy = cr(f.y); float s = 0.0;
  for (int b = 0; b < 4; b++) for (int a = 0; a < 4; a++) s += texelFetch(Y, ivec3(clamp(i + ivec2(a, b) - 1, ivec2(0), size - 1), layer), 0).r * wx[a] * wy[b];
  return s; }
vec2 cAt(vec2 q){ return texture(C, vec3(q / csize, layer)).rg; }
bool inside(vec2 q){ return q.x >= 0.5 && q.y >= 0.5 && q.x <= float(size.x) - 0.5 && q.y <= float(size.y) - 0.5; }
`;
  /* 잡티 크기 재기: 맞춘 두 장면의 차이를 띄엄띄엄 읽는다 */
  FS.noise = HEAD + WARP + `uniform int ref; uniform vec2 pitch; out vec4 o;
void main(){ ivec2 i = min(ivec2(gl_FragCoord.xy * pitch), size - 1); vec2 p = vec2(i) + 0.5, q = warp(p);
  float r = texelFetch(Y, ivec3(i, ref), 0).r; vec2 rc = texture(C, vec3(p / csize, ref)).rg;
  if (!inside(q) || texture(msk, vec3(p / area, slot)).r < 0.9) { o = vec4(r, 0.0, 0.0, 0.0); return; }
  vec3 d = vec3(yAt(q) * G.x + G.y - r, cAt(q) - rc); o = vec4(r, clamp(0.5 + d * 6.0, 1.0 / 255.0, 1.0)); }`;
  /* 한 장면을 기준 장면 자리에 맞춰 놓는다. 색 칸이 0,0 이면 "없는 점"이라는 표시 */
  FS.warp = HEAD + WARP + `uniform int y0, isRef; out vec4 o;
void main(){ ivec2 i = ivec2(gl_FragCoord.xy); i.y = clamp(i.y + y0, 0, size.y - 1); vec2 p = vec2(i) + 0.5; float y; vec2 c;
  if (isRef == 1) { y = texelFetch(Y, ivec3(i, layer), 0).r; c = cAt(p); }
  else { vec2 q = warp(p); if (!inside(q)) { o = vec4(0.0); return; } y = yAt(q) * G.x + G.y; c = cAt(q) + G.zw; }
  float v = clamp(y, 0.0, 1.0) * 255.0; o = vec4(floor(v) / 255.0, fract(v), clamp(c, 1.0 / 255.0, 1.0)); }`;
  /* 점마다 섞기: 둘레 3x3 의 차이가 잡티로 설명되는 만큼만 섞는다 */
  FS.merge = HEAD + `uniform sampler2DArray S, dev, msk; uniform int count, y0; uniform ivec2 size; uniform vec2 area; uniform vec2 sig[17];
layout(location = 0) out vec4 o; layout(location = 1) out vec4 o2;
vec3 un(vec4 t){ return vec3(t.r * 255.0 + t.g, t.b * 255.0, t.a * 255.0); }
void main(){ ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(S, 0).xy - 1; vec3 r[9]; float lo = 255.0, hi = 0.0, mean = 0.0;
  for (int k = 0; k < 9; k++) { r[k] = un(texelFetch(S, ivec3(clamp(i + ivec2(k % 3 - 1, k / 3 - 1), ivec2(0), mx), 0), 0)); lo = min(lo, r[k].x); hi = max(hi, r[k].x); mean += r[k].x; }
  mean /= 9.0; float b = clamp(mean / 16.0, 0.0, 15.999); int bi = int(b); vec2 sg = mix(sig[bi], sig[bi + 1], b - float(bi));
  float edge = max(0.0, hi - lo - 3.0 * sg.x) * 0.03, sharpArea = smoothstep(3.0 * sg.x, 5.0 * sg.x, hi - lo); float vy = sg.x * sg.x + edge * edge, vc = sg.y * sg.y + edge * edge * 0.25;
  vec3 sum = r[4]; float W = 1.0, W2 = 1.0; vec2 uv = (vec2(i.x, clamp(i.y + y0, 0, size.y - 1)) + 0.5) / area;
  for (int n = 1; n < count; n++) {
    vec4 c4 = texelFetch(S, ivec3(i, n), 0); if (c4.b == 0.0 && c4.a == 0.0) continue;
    float q = mix(1.0, texture(dev, vec3(uv, n)).z, sharpArea) * texture(msk, vec3(uv, n)).r; if (q < 0.01) continue;
    float dy = 0.0, dc = 0.0; bool ok = true;
    for (int k = 0; k < 9; k++) { vec4 t = texelFetch(S, ivec3(clamp(i + ivec2(k % 3 - 1, k / 3 - 1), ivec2(0), mx), n), 0); if (t.b == 0.0 && t.a == 0.0) ok = false; vec3 e = un(t) - r[k]; dy += e.x * e.x; dc += dot(e.yz, e.yz) * 0.5; }
    if (!ok) continue;
    float D = max(dy / (9.0 * vy), 0.8 * dc / (9.0 * vc)) * (1.0 + sharpArea); float w = q * exp(-max(0.0, D - 1.5) * 0.6) * (1.0 - smoothstep(5.0, 9.0, D));
    sum += un(c4) * w; W += w; W2 += w * w; }
  sum /= W; float v = clamp(sum.x, 0.0, 255.0); vec2 c = clamp(sum.yz, 0.0, 255.0); o = vec4(floor(v) / 255.0, fract(v), floor(c) / 255.0); o2 = vec4(W2 / (W * W), fract(c), 1.0); }`;
  /* 마무리: 남은 잡티를 약하게 누르고, 잡티보다 확실히 큰 테두리만 또렷하게 한 뒤, 기준 사진에 차이만 더한다 */
  FS.final = HEAD + YCC + `uniform sampler2D A, B, src; uniform sampler2DArray S; uniform int m, rows; uniform vec2 sig[17]; uniform float sharpen, denoise; out vec4 o;
float yy(ivec2 p){ vec4 t = texelFetch(A, p, 0); return t.r * 255.0 + t.g; }
vec2 cc(ivec2 p){ return texelFetch(A, p, 0).ba * 255.0 + texelFetch(B, p, 0).gb; }
void main(){ ivec2 i = ivec2(gl_FragCoord.xy); i.y = rows - 1 - i.y; vec3 s = texelFetch(src, i, 0).rgb * 255.0; ivec2 p = i + ivec2(0, m), mx = textureSize(A, 0) - 1;
  vec4 r4 = texelFetch(S, ivec3(p, 0), 0); float ry = r4.r * 255.0 + r4.g; vec2 rc = r4.ba * 255.0;
  float y = yy(p); vec2 c = cc(p); float inv = texelFetch(B, p, 0).r;
  float b = clamp(y / 16.0, 0.0, 15.999); int bi = int(b); vec2 sg = mix(sig[bi], sig[bi + 1], b - float(bi)) * 0.7071; float sy = sg.x * sqrt(inv), sc = sg.y * sqrt(inv);
  float ws = 0.0, vs = 0.0, wb = 0.0, vb = 0.0, wc = 0.0, lo = 255.0, hi = 0.0; vec2 cs = vec2(0.0);
  float ky = 1.0 / (2.0 * 4.0 * sy * sy + 0.02), kc = 1.0 / (2.0 * 6.0 * sc * sc + 0.02);
  for (int j = -2; j <= 2; j++) for (int k = -2; k <= 2; k++) { ivec2 q = clamp(p + ivec2(k, j), ivec2(0), mx); float v = yy(q); vec2 cv = cc(q); float r2 = float(j * j + k * k);
    float g = exp(-r2 * 0.4); ws += g; vs += g * v; float d = v - y; float w = exp(-r2 * 0.22 - d * d * ky); wb += w; vb += w * v;
    vec2 e = cv - c; float u = exp(-r2 * 0.1 - dot(e, e) * kc - d * d * ky * 0.3); wc += u; cs += u * cv;
    if (abs(j) < 2 && abs(k) < 2) { lo = min(lo, v); hi = max(hi, v); } }
  float yn = mix(y, vb / wb, denoise); c = mix(c, cs / wc, min(1.0, denoise * 1.5));
  float hp = yn - vs / ws, ah = abs(hp), amt = sharpen * smoothstep(1.5 * sy + 0.6, 4.0 * sy + 2.0, ah);
  float over = (hi - lo) * 0.06; yn = clamp(yn + hp * amt, min(yn, lo - over), max(yn, hi + over));
  float s0 = dot(s, KY); vec2 dc = chroma(s) + 128.0 - rc; vec2 th = vec2(1.5 * sg.y + 0.5); vec2 keep = sign(dc) * max(vec2(0.0), abs(dc) - th * denoise * 2.0);
  float Yo = s0 + yn - ry; vec2 Co = c - 128.0 + (denoise > 0.0 ? keep : dc);
  o = vec4(clamp(vec3(Yo + 1.402 * Co.y, Yo - 0.344136 * Co.x - 0.714136 * Co.y, Yo + 1.772 * Co.x) / 255.0, 0.0, 1.0), 1.0); }`;

  function gpu(W, H, cap, s, sw, sh) {
    const cv = mk(1, 1);
    const gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    const kill = () => { try { const e = gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); } catch { /* 이미 사라짐 */ } drop(cv); };
    try {
      const max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0]);
      if (W > max || H > max) { kill(); return null; }
      const { TEXTURE_2D: T2, TEXTURE_2D_ARRAY: TA } = gl, hw = (W + 1) >> 1, hh = (H + 1) >> 1;
      while (gl.getError()) { /* 비우기 */ }
      const tex = (t, filter) => {
        const x = gl.createTexture(); gl.bindTexture(t, x);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(t, k, v);
        return x;
      };
      const t2 = (f, w, h, filter = gl.NEAREST) => { const x = tex(T2, filter); gl.texStorage2D(T2, 1, f, w, h); return x; };
      const ta = (f, w, h, n, filter = gl.NEAREST) => { const x = tex(TA, filter); gl.texStorage3D(TA, 1, f, w, h, n); return x; };
      const fb = gl.createFramebuffer(), prog = {};
      const build = name => {
        const p = gl.createProgram();
        for (const [t, c] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS[name]]]) { const sd = gl.createShader(t); gl.shaderSource(sd, c); gl.compileShader(sd); gl.attachShader(p, sd); gl.deleteShader(sd); }
        gl.linkProgram(p);
        return { p, u: {} };
      };
      const use = (name, vals) => {
        const g = prog[name] || (prog[name] = build(name));
        if (!g.ok) { if (!gl.getProgramParameter(g.p, gl.LINK_STATUS)) throw new Error('GL ' + name + ' ' + gl.getAttachedShaders(g.p).map(x => gl.getShaderInfoLog(x)).join(' ')); g.ok = true; }
        gl.useProgram(g.p);
        let unit = 0;
        for (const k in vals) {
          const l = k in g.u ? g.u[k] : (g.u[k] = gl.getUniformLocation(g.p, k)), [t, v] = vals[k];
          if (t === 't2' || t === 'ta') { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(t === 't2' ? T2 : TA, v); gl.uniform1i(l, unit++); }
          else if (t === 'i') gl.uniform1i(l, v); else if (t === 'f') gl.uniform1f(l, v);
          else if (t === '2i') gl.uniform2i(l, v[0], v[1]); else if (t === '2f') gl.uniform2f(l, v[0], v[1]);
          else if (t === '4f') gl.uniform4f(l, v[0], v[1], v[2], v[3]); else gl.uniform2fv(l, v);
        }
        gl.activeTexture(gl.TEXTURE0);
      };
      const run = (w, h) => { gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); };
      const to = (x, layer) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, T2, null, 0);
        if (layer === undefined) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T2, x, 0); else gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, x, 0, layer);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      };
      const check = () => { const e = gl.getError(); if (gl.isContextLost() || e) throw new Error('GL ' + e); };
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      const Y = ta(gl.R8, W, H, cap), C = ta(gl.RG8, hw, hh, cap, gl.LINEAR), small = t2(gl.RGBA8, sw, sh);
      let full = t2(gl.RGBA8, W, H), dev = null, msk = null, S = null, A = null, B = null, src = null, list = null, sig = null, N = 0;
      check();
      const common = f => ({ Y: ['ta', Y], C: ['ta', C], dev: ['ta', dev], msk: ['ta', msk], layer: ['i', f.id], slot: ['i', f.slot], size: ['2i', [W, H]], csize: ['2f', [hw * 2, hh * 2]], area: ['2f', [sw * s, sh * s]],
        T: ['4f', [f.p.a, f.p.b, f.p.x * s, f.p.y * s]], G: ['4f', [1 + f.p.g, (128 + f.p.o - 128 * (1 + f.p.g)) / 255, -f.cb / 255, -f.cr / 255]] });
      return {
        kind: 'gpu', gl,
        put(canvas, id) {
          gl.bindTexture(T2, full); gl.texSubImage2D(T2, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
          to(Y, id); use('luma', { src: ['t2', full] }); run(W, H);
          to(C, id); use('chroma', { src: ['t2', full], size: ['2i', [W, H]] }); run(hw, hh);
          to(small); use('small', { Y: ['ta', Y], layer: ['i', id], s: ['i', s], size: ['2i', [W, H]] }); run(sw, sh);
          const px = new Uint8Array(sw * sh * 4); gl.readPixels(0, 0, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, px); check();
          const l = new Float32Array(sw * sh), ex = new Uint8Array(sw * sh), ey = new Uint8Array(sw * sh);
          for (let i = 0, q = 0; i < l.length; i++, q += 4) { l[i] = px[q] + px[q + 1] / 255; ex[i] = px[q + 2]; ey[i] = px[q + 3]; }
          return { l, ex, ey };
        },
        prepare(frames, gw, gh) {
          gl.deleteTexture(full); full = null; gl.deleteTexture(small);
          list = frames; N = frames.length;
          dev = ta(gl.RGBA16F, gw, gh, N, gl.LINEAR); msk = ta(gl.R8, sw, sh, N, gl.LINEAR);
          this.grid(gw, gh);
          gl.bindTexture(TA, msk);
          for (const f of frames) if (f.mask) { gl.texSubImage3D(TA, 0, 0, 0, f.slot, sw, sh, 1, gl.RED, gl.UNSIGNED_BYTE, f.mask); f.mask = null; }
          check();
        },
        grid(gw, gh) {
          gl.bindTexture(TA, dev);
          for (const f of list) if (f.slot) {
            const d = new Float32Array(gw * gh * 4);
            for (let i = 0; i < gw * gh; i++) { d[i * 4] = f.dev.dx[i] * s; d[i * 4 + 1] = f.dev.dy[i] * s; d[i * 4 + 2] = f.q ? f.q[i] : 1; }
            gl.texSubImage3D(TA, 0, 0, 0, f.slot, gw, gh, 1, gl.RGBA, gl.FLOAT, d);
          }
        },
        noise(f, nw, nh) {
          const t = t2(gl.RGBA8, nw, nh), px = new Uint8Array(nw * nh * 4);
          to(t); use('noise', { ...common(f), ref: ['i', list[0].id], pitch: ['2f', [W / nw, H / nh]] }); run(nw, nh);
          gl.readPixels(0, 0, nw, nh, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.deleteTexture(t); check();
          return px;
        },
        begin(sg) {
          sig = sg; cv.width = W; cv.height = STRIP;
          if (gl.drawingBufferWidth !== W || gl.drawingBufferHeight !== STRIP) throw new Error('GL size');
          const h = STRIP + 2 * M;
          S = ta(gl.RGBA8, W, h, N); A = t2(gl.RGBA8, W, h); B = t2(gl.RGBA8, W, h); src = t2(gl.RGBA8, W, STRIP); check();
        },
        rows: STRIP,
        strip(y0, bh, piece, o) {
          const h = STRIP + 2 * M;
          for (const f of list) { to(S, f.slot); use('warp', { ...common(f), y0: ['i', y0 - M], isRef: ['i', f.slot ? 0 : 1] }); run(W, h); }
          to(A); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, T2, B, 0); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
          use('merge', { S: ['ta', S], dev: ['ta', dev], msk: ['ta', msk], count: ['i', N], y0: ['i', y0 - M], size: ['2i', [W, H]], area: ['2f', [sw * s, sh * s]], sig: ['2fv', sig] }); run(W, h);
          gl.bindTexture(T2, src); gl.texSubImage2D(T2, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, piece);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          use('final', { A: ['t2', A], B: ['t2', B], src: ['t2', src], S: ['ta', S], m: ['i', M], rows: ['i', STRIP], sig: ['2fv', sig], sharpen: ['f', o.sharpen], denoise: ['f', o.denoise] }); run(W, STRIP);
          check();
          return cv;
        },
        free: kill
      };
    } catch (e) { kill(); return null; }
  }

  /* ================= 그림 처리 장치를 못 쓸 때: 같은 계산을 자바스크립트로 (느리지만 결과는 거의 같다) ================= */
  function cpu(W, H, cap, s, sw, sh) {
    const hw = (W + 1) >> 1, hh = (H + 1) >> 1, HH = W > 2600 ? 32 : 64;
    let fr = [], list = null, sig = null, gW = 0, gH = 0, strip = null, img = null;
    const sg = v => { const b = clamp(v / 16, 0, 15.999), i = b | 0, t = b - i; return [sig[i * 2] * (1 - t) + sig[i * 2 + 2] * t, sig[i * 2 + 1] * (1 - t) + sig[i * 2 + 3] * t]; };
    const chr = (a, x, y) => {   // 절반 크기 색을 부드럽게 읽기 (x,y 는 큰 사진 좌표)
      const u = clamp(x / 2 - 0.5, 0, hw - 1), v = clamp(y / 2 - 0.5, 0, hh - 1), i = u | 0, j = v | 0, i1 = i < hw - 1 ? 1 : 0, j1 = j < hh - 1 ? hw : 0, q = j * hw + i, fx = u - i, fy = v - j;
      return (a[q] * (1 - fx) + a[q + i1] * fx) * (1 - fy) + (a[q + j1] * (1 - fx) + a[q + j1 + i1] * fx) * fy;
    };
    const cub = (Y, x, y) => {
      const u = x - 0.5, v = y - 0.5, i = Math.floor(u), j = Math.floor(v), t = u - i, r = v - j;
      const a0 = ((-0.5 * t + 1) * t - 0.5) * t, a1 = (1.5 * t - 2.5) * t * t + 1, a2 = ((-1.5 * t + 2) * t + 0.5) * t, a3 = (0.5 * t - 0.5) * t * t;
      const b0 = ((-0.5 * r + 1) * r - 0.5) * r, b1 = (1.5 * r - 2.5) * r * r + 1, b2 = ((-1.5 * r + 2) * r + 0.5) * r, b3 = (0.5 * r - 0.5) * r * r;
      if (i >= 1 && j >= 1 && i < W - 2 && j < H - 2) {
        const q = j * W + i, p = q - W, n = q + W, m = n + W;
        return b0 * (Y[p - 1] * a0 + Y[p] * a1 + Y[p + 1] * a2 + Y[p + 2] * a3) + b1 * (Y[q - 1] * a0 + Y[q] * a1 + Y[q + 1] * a2 + Y[q + 2] * a3) + b2 * (Y[n - 1] * a0 + Y[n] * a1 + Y[n + 1] * a2 + Y[n + 2] * a3) + b3 * (Y[m - 1] * a0 + Y[m] * a1 + Y[m + 1] * a2 + Y[m + 2] * a3);
      }
      const at = (a, b) => Y[clamp(j + b, 0, H - 1) * W + clamp(i + a, 0, W - 1)];
      let o = 0; const wb = [b0, b1, b2, b3];
      for (let b = 0; b < 4; b++) o += wb[b] * (at(-1, b - 1) * a0 + at(0, b - 1) * a1 + at(1, b - 1) * a2 + at(2, b - 1) * a3);
      return o;
    };
    const pos = (f, x, y) => { const X = x - W / 2, Yy = y - H / 2, nx = x / (sw * s), ny = y / (sh * s); return [x + f.p.a * X - f.p.b * Yy + (f.p.x + bil(f.dev.dx, gW, gH, nx, ny)) * s, y + f.p.b * X + f.p.a * Yy + (f.p.y + bil(f.dev.dy, gW, gH, nx, ny)) * s]; };
    return {
      kind: 'cpu', rows: HH,
      put(canvas, id) {
        const f = fr[id] || (fr[id] = { Y: new Uint8Array(W * H), U: new Uint8Array(hw * hh), V: new Uint8Array(hw * hh) }), g = canvas.getContext('2d');
        for (let y0 = 0; y0 < H; y0 += 256) {
          const bh = Math.min(256, H - y0), d = g.getImageData(0, y0, W, bh).data;
          for (let i = 0, q = 0, o = y0 * W; i < W * bh; i++, q += 4) f.Y[o + i] = d[q] * 0.299 + d[q + 1] * 0.587 + d[q + 2] * 0.114 + 0.5;
          for (let y = 0; y < bh; y += 2) for (let x = 0; x < W; x += 2) {
            const q = (y * W + x) * 4, a = x < W - 1 ? 4 : 0, b = y < bh - 1 ? W * 4 : 0;
            const r = d[q] + d[q + a] + d[q + b] + d[q + a + b], gg = d[q + 1] + d[q + a + 1] + d[q + b + 1] + d[q + a + b + 1], bb = d[q + 2] + d[q + a + 2] + d[q + b + 2] + d[q + a + b + 2];
            const yy = r * 0.299 + gg * 0.587 + bb * 0.114, o = ((y0 + y) >> 1) * hw + (x >> 1);
            f.U[o] = clamp((bb - yy) / 7.088 + 128.5, 0, 255); f.V[o] = clamp((r - yy) / 5.608 + 128.5, 0, 255);
          }
        }
        const l = new Float32Array(sw * sh), ex = new Uint8Array(sw * sh), ey = new Uint8Array(sw * sh), Y = f.Y;
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
          let m = 0, a = 0, b = 0;
          for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) { const X = x * s + i, Yy = y * s + j, q = Yy * W + X, v = Y[q], r = Y[X < W - 1 ? q + 1 : q] - v, d = Y[Yy < H - 1 ? q + W : q] - v; m += v; a += r * r; b += d * d; }
          const q = y * sw + x, n = s * s; l[q] = m / n; ex[q] = Math.min(255, Math.sqrt(a / n) * 2 + 0.5); ey[q] = Math.min(255, Math.sqrt(b / n) * 2 + 0.5);
        }
        return { l, ex, ey };
      },
      prepare(frames, gw, gh) { list = frames; gW = gw; gH = gh; fr = fr.map((f, i) => (frames.some(k => k.id === i) ? f : null)); },
      grid() { /* 구역 값은 list 에서 바로 읽는다 */ },
      noise(f, nw, nh) {
        const px = new Uint8Array(nw * nh * 4), R = fr[list[0].id], F = fr[f.id];
        for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) {
          const x = Math.min(W - 1, ((i + 0.5) * W / nw) | 0), y = Math.min(H - 1, ((j + 0.5) * H / nh) | 0), q = (j * nw + i) * 4, r = R.Y[y * W + x];
          px[q] = r;
          const [u, v] = pos(f, x + 0.5, y + 0.5);
          if (u < 0.5 || v < 0.5 || u > W - 0.5 || v > H - 0.5 || f.mask[Math.min(sh - 1, (y / s) | 0) * sw + Math.min(sw - 1, (x / s) | 0)] < 230) continue;
          const e = d => clamp(127.5 + d * 6 + 0.5, 1, 255);
          px[q + 1] = e((cub(F.Y, u, v) - 128) * (1 + f.p.g) + 128 + f.p.o - r); px[q + 2] = e(chr(F.U, u, v) - chr(R.U, x + 0.5, y + 0.5)); px[q + 3] = e(chr(F.V, u, v) - chr(R.V, x + 0.5, y + 0.5));
        }
        return px;
      },
      begin(sg2) {
        sig = sg2; const n = W * (HH + 2 * M);
        strip = list.map(() => ({ y: new Float32Array(n), u: new Float32Array(n), v: new Float32Array(n) }));
        strip.m = { y: new Float32Array(n), u: new Float32Array(n), v: new Float32Array(n), i: new Float32Array(n), sm: new Float32Array(n), w: new Float32Array(n), w2: new Float32Array(n), dy: new Float32Array(n), dc: new Float32Array(n), vy: new Float32Array(n), vc: new Float32Array(n), sa: new Float32Array(n) };
        img = mk(W, HH);
      },
      strip(y0, bh, piece, o) {
        const h = bh + 2 * M, m = strip.m, R = fr[list[0].id], r = strip[0], row = [];
        for (let j = 0; j < h; j++) { const y = clamp(y0 - M + j, 0, H - 1); for (let x = 0, q = j * W, p = y * W; x < W; x++, q++, p++) { r.y[q] = R.Y[p]; r.u[q] = chr(R.U, x + 0.5, y + 0.5); r.v[q] = chr(R.V, x + 0.5, y + 0.5); } }
        const near = (q, x, j, fn) => { for (let b = j ? -W : 0; b <= (j < h - 1 ? W : 0); b += W) for (let a = x ? -1 : 0; a <= (x < W - 1 ? 1 : 0); a++) fn(q + b + a); };
        for (let j = 0; j < h; j++) for (let x = 0, q = j * W; x < W; x++, q++) {
          let lo = 255, hi = 0, mean = 0, n = 0;
          near(q, x, j, p => { const v = r.y[p]; if (v < lo) lo = v; if (v > hi) hi = v; mean += v; n++; });
          const [a, b] = sg(mean / n), e = Math.max(0, hi - lo - 3 * a) * 0.03;
          m.vy[q] = a * a + e * e; m.vc[q] = b * b + e * e * 0.25; m.y[q] = r.y[q]; m.u[q] = r.u[q]; m.v[q] = r.v[q]; m.w[q] = m.w2[q] = 1; m.sa[q] = smooth(3 * a, 5 * a, hi - lo);
        }
        for (const f of list) if (f.slot) {
          const F = fr[f.id], t = strip[f.slot], g = 1 + f.p.g, off = 128 + f.p.o;
          for (let j = 0; j < h; j++) {
            const y = clamp(y0 - M + j, 0, H - 1) + 0.5;
            for (let bx = 0; bx < W; bx += 32) {
              const e = Math.min(W, bx + 32), [u0, v0] = pos(f, bx + 0.5, y), [u1, v1] = pos(f, bx + 32.5, y), du = (u1 - u0) / 32, dv = (v1 - v0) / 32;
              for (let x = bx, q = j * W + bx; x < e; x++, q++) {
                const u = u0 + du * (x - bx), v = v0 + dv * (x - bx);
                if (u < 0.5 || v < 0.5 || u > W - 0.5 || v > H - 0.5) { t.y[q] = -9999; m.dy[q] = m.dc[q] = 1e9; continue; }
                const a = t.y[q] = (cub(F.Y, u, v) - 128) * g + off, c = t.u[q] = chr(F.U, u, v) - f.cb, d = t.v[q] = chr(F.V, u, v) - f.cr;
                const ey = a - r.y[q], eu = c - r.u[q], ev = d - r.v[q]; m.dy[q] = ey * ey; m.dc[q] = (eu * eu + ev * ev) * 0.5;
              }
            }
          }
          for (let j = 0; j < h; j++) {
            const y = clamp(y0 - M + j, 0, H - 1), ny = (y + 0.5) / (sh * s), my = Math.min(sh - 1, (y / s) | 0) * sw;
            let Q = 1;
            for (let x = 0, q = j * W; x < W; x++, q++) {
              if (!(x & 15)) Q = f.q ? bil(f.q, gW, gH, (x + 8) / (sw * s), ny) : 1;
              const k = (1 + (Q - 1) * m.sa[q]) * f.mask[my + Math.min(sw - 1, (x / s) | 0)] / 255;
              if (k < 0.01 || t.y[q] === -9999) continue;
              const x0 = x ? 1 : 0, x1 = x < W - 1 ? 1 : 0, up = j ? W : 0, dn = j < h - 1 ? W : 0, a = m.dy, c = m.dc;
              const sy = a[q] + a[q - x0] + a[q + x1] + a[q - up] + a[q - up - x0] + a[q - up + x1] + a[q + dn] + a[q + dn - x0] + a[q + dn + x1], sc = c[q] + c[q - x0] + c[q + x1] + c[q - up] + c[q - up - x0] + c[q - up + x1] + c[q + dn] + c[q + dn - x0] + c[q + dn + x1];
              const D = Math.max(sy / (9 * m.vy[q]), 0.8 * sc / (9 * m.vc[q])) * (1 + m.sa[q]);   // 테두리에서는 더 엄격하게(글씨가 흐려지지 않게)
              if (D >= 9) continue;
              const w = k * Math.exp(-Math.max(0, D - 1.5) * 0.6) * (1 - smooth(5, 9, D));
              m.y[q] += t.y[q] * w; m.u[q] += t.u[q] * w; m.v[q] += t.v[q] * w; m.w[q] += w; m.w2[q] += w * w;
            }
          }
        }
        for (let q = 0; q < W * h; q++) { const w = m.w[q]; m.y[q] /= w; m.u[q] /= w; m.v[q] /= w; m.i[q] = m.w2[q] / (w * w); }
        for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) { const r2 = j * j + k * k; row.push([j * W, k, Math.exp(-r2 * 0.4), -r2 * 0.22, -r2 * 0.1, Math.abs(j) < 2 && Math.abs(k) < 2]); }
        const g = img.getContext('2d'), out = piece.getContext('2d').getImageData(0, 0, W, bh), d = out.data, my = m.y, mu = m.u, mv = m.v, dn = o.denoise;
        for (let j = 0; j < bh; j++) for (let x = 0, q = (j + M) * W, p = j * W * 4; x < W; x++, q++, p += 4) {
          const y = my[q], u = mu[q], v = mv[q], [a, b] = sg(y), n = Math.sqrt(m.i[q]) * 0.7071, sy = a * n, sc = b * n, ky = 1 / (8 * sy * sy + 0.02), kc = 1 / (12 * sc * sc + 0.02);
          let ws = 0, vs = 0, wb = 0, vb = 0, wc = 0, us = 0, vv = 0, lo = 255, hi = 0;
          for (const t of row) {
            const xx = x + t[1], i = q + t[0] + (xx < 0 || xx >= W ? 0 : t[1]), f = my[i], e = f - y;
            ws += t[2]; vs += t[2] * f;
            if (dn) { const w = Math.exp(t[3] - e * e * ky), eu = mu[i] - u, ev = mv[i] - v, w2 = Math.exp(t[4] - (eu * eu + ev * ev) * kc - e * e * ky * 0.3); wb += w; vb += w * f; wc += w2; us += w2 * mu[i]; vv += w2 * mv[i]; }
            if (t[5]) { if (f < lo) lo = f; if (f > hi) hi = f; }
          }
          let yn = y, U = u, V = v;
          if (dn) { const c = Math.min(1, dn * 1.5); yn += (vb / wb - y) * dn; U += (us / wc - u) * c; V += (vv / wc - v) * c; }
          const hp = yn - vs / ws, amt = o.sharpen * smooth(1.5 * sy + 0.6, 4 * sy + 2, Math.abs(hp)), over = (hi - lo) * 0.06;
          yn = clamp(yn + hp * amt, Math.min(yn, lo - over), Math.max(yn, hi + over));
          const s0 = d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114, th = (1.5 * b * 0.7071 + 0.5) * dn * 2, du = (d[p + 2] - s0) / 1.772 + 128 - r.u[q], dv = (d[p] - s0) / 1.402 + 128 - r.v[q];
          U += -128 + Math.sign(du) * Math.max(0, Math.abs(du) - th); V += -128 + Math.sign(dv) * Math.max(0, Math.abs(dv) - th);
          const Yo = s0 + yn - r.y[q];
          d[p] = Yo + 1.402 * V; d[p + 1] = Yo - 0.344136 * U - 0.714136 * V; d[p + 2] = Yo + 1.772 * U;
        }
        g.putImageData(out, 0, 0);
        return img;
      },
      free() { fr = []; list = strip = null; drop(img); img = null; }
    };
  }

  /* ================= 한 번의 촬영 ================= */
  function start(width, height, opts = {}) {
    const W = width | 0, H = height | 0, big = W * H > 9e6;
    const cap = Math.max(1, Math.min(8, opts.maxFrames || (big ? 6 : 8))), s = Math.max(1, Math.round(Math.max(W, H) / 1000));
    const sw = Math.floor(W / s), sh = Math.floor(H / s), sx = opts.sx || 0, sy = opts.sy || 0;
    const gw = Math.max(2, Math.round(sw / TILE)), gh = Math.max(2, Math.round(sh / TILE));
    let best = null, spare = null, eng = null, frames = [], dead = false, busy = false, done = false, bestFrame = null, piece = null, eye = null, order = 0;
    const info = { method: 'single', engine: '', added: 0, used: 1, ref: -1, noise: 0, maxShift: 0, reason: '' };
    const wipe = keep => {
      if (eng) { eng.free(); eng = null; }
      frames = []; bestFrame = null; drop(spare); drop(piece); drop(eye); spare = piece = eye = null;
      if (!keep) { drop(best); best = null; }
    };
    let rush = false;
    const alive = () => { if (dead) throw new Stop(); if (rush) throw new Error('rush'); };
    const breathe = async () => { await rest(); alive(); };
    function engine() {
      if (!opts.forceCpu && sw >= 32 && sh >= 32) for (let n = cap; n >= Math.min(cap, 3) && !eng; n--) eng = gpu(W, H, n, s, sw, sh), n > 1 && eng && (eng.cap = n);
      // 자바스크립트 계산은 느리므로 장수를 줄인다
      if (!eng && sw >= 32 && sh >= 32) { const n = Math.min(cap, big ? 4 : 5); eng = cpu(W, H, n, s, sw, sh); eng.cap = n; }
      info.engine = eng ? eng.kind : 'none';
    }
    /* 한 장면 넣기. source 는 부른 그 순간에 바로 베껴 두므로, 돌아온 뒤에는 원본이 바뀌어도 된다. */
    async function add(source) {
      if (dead || done || busy) return false;
      const idx = order++;
      if (!spare) spare = mk(W, H);
      const g = spare.getContext('2d', opts.forceCpu ? { willReadFrequently: true } : undefined);
      if (!g) return false;
      if (sx || sy || opts.crop) g.drawImage(source, sx, sy, W, H, 0, 0, W, H); else g.drawImage(source, 0, 0, W, H);
      busy = true;
      try {
        if (!eng && info.engine === '') engine();
        const keepOnly = () => { if (best) return false; best = spare; spare = null; info.ref = idx; return true; };
        if (!eng) return keepOnly();
        let id = frames.length, worst = null;
        if (id >= eng.cap) {      // 자리가 없으면 가장 흐린 장면 자리에 덮어쓴다
          worst = frames.filter(f => f !== bestFrame).sort((a, b) => a.sharp - b.sharp)[0];
          if (!worst) return false;
          id = worst.id;
        }
        let r;
        try { r = eng.put(spare, id); }
        catch { eng.free(); eng = null; frames = []; bestFrame = null; info.reason = 'gpu-lost'; return keepOnly(); }
        const f = { id, idx, l: r.l, sharp: 0, ex: new Float32Array(gw * gh), ey: new Float32Array(gw * gh) }, cnt = new Uint32Array(gw * gh);
        for (let y = 0, i = 0; y < sh; y++) { const ty = Math.min(gh - 1, (y * gh / sh) | 0) * gw; for (let x = 0; x < sw; x++, i++) { const t = ty + Math.min(gw - 1, (x * gw / sw) | 0), a = r.ex[i] * r.ex[i], b = r.ey[i] * r.ey[i]; f.ex[t] += a; f.ey[t] += b; cnt[t]++; f.sharp += a + b; } }
        for (let t = 0; t < cnt.length; t++) { f.ex[t] /= cnt[t] * 4; f.ey[t] /= cnt[t] * 4; }   // 이웃한 점 사이 차이의 제곱 평균
        f.sharp /= sw * sh * 4;
        if (worst) frames.splice(frames.indexOf(worst), 1);
        // 영상이 아직 안 넘어가서 같은 장면이 또 들어오면 잡티도 똑같아 소용이 없다
        const same = o => { let d = 0; for (let i = 0; i < f.l.length; i += 7) d += Math.abs(o.l[i] - f.l[i]); return d < 0.004 * f.l.length / 7; };
        if (frames.some(same)) return false;
        frames.push(f); info.added++;
        if (!bestFrame || f.sharp > bestFrame.sharp) { const t = best; best = spare; spare = t; bestFrame = f; info.ref = idx; }
        await rest();
        return !dead;
      } finally { busy = false; if (dead) wipe(false); }
    }
    function noiseOf(others, R0) {
      const nw = Math.min(512, W >> 1), nh = Math.max(1, Math.round(nw * H / W)), flat = new Uint8Array(nw * nh), gs = new Uint32Array(512);
      // 글씨 테두리의 차이가 잡티로 잡히지 않게 무늬가 적은 점만 쓴다
      const edge = q => { const x = clamp(((q % nw) + 0.5) * sw / nw | 0, 2, sw - 3), y = clamp(((q / nw | 0) + 0.5) * sh / nh | 0, 2, sh - 3), i = y * sw + x, g = k => Math.abs(R0.gx[k]) + Math.abs(R0.gy[k]); return Math.min(511, Math.max(g(i), g(i - 1), g(i + 1), g(i - sw), g(i + sw)) * 8 | 0); };
      for (let q = 0; q < flat.length; q++) gs[edge(q)]++;
      let c0 = 0, lim = 0;
      while (lim < 511 && (c0 += gs[lim]) < flat.length * 0.35) lim++;
      for (let q = 0; q < flat.length; q++) flat[q] = edge(q) <= lim ? 1 : 0;
      const hist = [0, 1, 2].map(() => new Float64Array(BINS * 512));
      for (const f of others) {
        const px = eng.noise(f, nw, nh), all = [0, 1, 2].map(() => new Uint32Array(256));
        for (let q = 0; q < px.length; q += 4) if (px[q + 1] && flat[q >> 2]) for (let c = 0; c < 3; c++) all[c][px[q + 1 + c]]++;
        const med = all.map(a => { let t = 0, c = 0, v = 0; for (const n of a) t += n; while (v < 255 && (c += a[v]) < t / 2) v++; if (!t) return 127.5; return v + 0.5 - (c - t / 2) / Math.max(1, a[v]); });
        f.cb = clamp((med[1] - 127.5) / 6, -8, 8); f.cr = clamp((med[2] - 127.5) / 6, -8, 8);
        for (let q = 0; q < px.length; q += 4) if (px[q + 1] && flat[q >> 2]) { const b = px[q] >> 4; for (let c = 0; c < 3; c++) hist[c][b * 512 + Math.min(511, Math.abs(px[q + 1 + c] - (c ? med[c] : 127.5)) * 2 | 0)]++; }
      }
      const sig = [0, 1, 2].map(c => {
        const o = new Array(BINS).fill(0);
        for (let b = 0; b < BINS; b++) { const a = hist[c].subarray(b * 512, b * 512 + 512); let t = 0, n = 0, v = 0; for (const k of a) t += k; if (t < 150) continue; while ((n += a[v]) < t * 0.4) v++; o[b] = (v + 0.5) / 12 / 0.524; }
        const have = o.map((v, i) => (v ? i : -1)).filter(i => i >= 0);
        return o.map((v, i) => v || (have.length ? o[have.reduce((p, k) => (Math.abs(k - i) < Math.abs(p - i) ? k : p))] : 1));
      });
      const out = new Float32Array((BINS + 1) * 2), at = (a, i) => (a[Math.max(0, i - 1)] + a[Math.min(BINS - 1, i)]) / 2;
      for (let i = 0; i <= BINS; i++) { out[i * 2] = clamp(at(sig[0], i), 0.6, 30); out[i * 2 + 1] = clamp((at(sig[1], i) + at(sig[2], i)) / 2, 0.5, 20); }
      let t = 0, m = 0; for (let b = 0; b < BINS; b++) { let n = 0; for (let v = 0; v < 512; v++) n += hist[0][b * 512 + v]; t += n; m += n * sig[0][b]; }
      info.noise = t ? Math.round(m / t / 1.414 * 100) / 100 : 0;
      return out;
    }
    /* 구역마다 기준 장면보다 흐린 장면은 덜 섞는다. 단, 이 값은 명암이 있는 점에만 쓴다(민무늬 점에서는 흐린 장면도 잡티를 줄여 준다). */
    function quality(ref, others) {
      const low = a => Array.from(a).sort((x, y) => x - y)[Math.floor(a.length * 0.1)], nx = Math.min(low(ref.ex), 2 * info.noise ** 2), ny = Math.min(low(ref.ey), 2 * info.noise ** 2);
      for (const f of others) {
        f.q = new Float32Array(gw * gh);
        for (let y = 0, i = 0; y < gh; y++) for (let x = 0; x < gw; x++, i++) {
          const u = (x + 0.5) / gw + f.p.x / sw, v = (y + 0.5) / gh + f.p.y / sh;
          const rat = (a, b, n) => { const r = a[i] - n; return r < 0.5 * n + 0.6 ? 1 : (bil(b, gw, gh, u, v) - n) / r; };
          f.q[i] = smooth(0.7, 0.95, Math.min(rat(ref.ex, f.ex, nx), rat(ref.ey, f.ey, ny)));
        }
      }
    }
    async function merge(o) {
      const T = opts.debug ? (info.time = {}) : null; let tm = performance.now(); const lap = k => { if (T) { const n = performance.now(); T[k] = Math.round((T[k] || 0) + n - tm); tm = n; } };
      const say = v => { if (o.onProgress) try { o.onProgress(v); } catch { /* 화면 쪽 문제로 사진을 잃지 않는다 */ } };
      const ref = bestFrame, R = pyramid(ref.l, sw, sh, W, H, s);
      R.forEach(gradients);
      const own = ownNoise(R[0]);
      let use = [ref]; ref.slot = 0; ref.p = { a: 0, b: 0, x: 0, y: 0, g: 0, o: 0 }; ref.cb = ref.cr = 0;
      const list = frames.filter(f => f !== ref);
      for (let i = 0; i < list.length; i++) {
        const f = list[i], F = pyramid(f.l, sw, sh, W, H, s), p = globalAlign(R, F);
        lap('global');
        await breathe();
        if (p && Math.hypot(p.x / sw, p.y / sh) < 0.2) {
          f.p = p; f.dev = localAlign(R[0], F[0], p, gw, gh);
          lap('tiles');
          await breathe();
          const m = motionMask(R[0], F[0], p, f.dev, gw, gh, own);
          lap('mask');
          if (m.mean > 0.3) { f.mask = m.mask; f.cb = f.cr = 0; f.slot = use.length; use.push(f); info.maxShift = Math.max(info.maxShift, Math.round(Math.hypot(p.x, p.y) * s * 10) / 10); }
        }
        f.l = null; say(0.35 * (i + 1) / list.length);
        await breathe();
      }
      const others = use.slice(1);
      if (!others.length) { info.reason = info.reason || 'no-match'; return; }
      eng.prepare(use, gw, gh);
      lap('up');
      const sig = noiseOf(others, R[0]);
      ref.l = null; R.length = 0;
      lap('noise');
      quality(ref, others); eng.grid(gw, gh);
      if (opts.debug) info.debug = others.map(f => ({ idx: f.idx, p: { ...f.p }, dev: f.dev, q: f.q, gw, gh, s, sw, sh, sig, cb: f.cb, cr: f.cr }));
      eng.begin(sig);
      const rows = eng.rows, bg = best.getContext('2d');
      piece = mk(W, rows); eye = mk(32, 8);
      const pg = piece.getContext('2d', eng.kind === 'cpu' ? { willReadFrequently: true } : undefined), eg = eye.getContext('2d', { willReadFrequently: true });
      const mean = c => { eg.drawImage(c, 0, 0, W, rows, 0, 0, 32, 8); const d = eg.getImageData(0, 0, 32, 8).data, m = [0, 0, 0]; for (let i = 0; i < d.length; i++) if ((i & 3) < 3) m[i & 3] += d[i] / 256; return m; };
      const tol = 2.5 + info.noise * 0.5;
      for (let y = 0; y < H; y += rows) {
        const bh = Math.min(rows, H - y);
        pg.fillRect(0, 0, W, rows); pg.drawImage(best, 0, y, W, bh, 0, 0, W, bh);
        lap('misc');
        const t0 = performance.now(), c = eng.strip(y, bh, piece, o);
        // 첫 띠를 재 보고 너무 오래 걸릴 기기면 겹치지 않고 가장 또렷한 한 장을 준다
        if (!y && bh === rows && (performance.now() - t0) * H / rows > (opts.budget || BUDGET)) throw new Error('too-slow');
        lap('strip');
        if (bh === rows) {   // 그림 처리 장치가 엉뚱한 그림(검정 등)을 내놓으면 원래 사진을 지킨다
          const a = mean(piece), b = mean(c);
          if (a.some((v, i) => Math.abs(v - b[i]) > tol)) throw new Error('strip');
        }
        bg.drawImage(c, 0, 0, W, bh, 0, y, W, bh);
        info.used = use.length; info.method = 'partial';
        say(0.35 + 0.65 * (y + bh) / H);
        await breathe();
      }
      info.method = 'merged';
    }
    /* 겹쳐서 한 장으로. 겹치지 못하면 가장 또렷한 한 장을 그대로 준다. 취소했으면 null. */
    async function finish(o = {}) {
      while (busy) await rest();
      if (done) return null;
      done = true;
      if (dead || !best) { wipe(false); return null; } drop(spare); spare = null;
      const cfg = { sharpen: clamp(o.sharpen === undefined ? 0.3 : +o.sharpen || 0, 0, 2), denoise: clamp(o.denoise === undefined ? 0.4 : +o.denoise || 0, 0, 1), onProgress: o.onProgress };
      try { if (eng && frames.length > 1) await merge(cfg); else info.reason = info.reason || 'one-frame'; }
      catch (e) { if (e instanceof Stop || dead) { wipe(false); return null; } info.reason = String(e && e.message || e).slice(0, 200); }
      if (dead) { wipe(false); return null; }
      const c = best; best = null; wipe(true);
      return c;
    }
    function cancel() { dead = true; wipe(false); }
    /* 앱을 나가는 등 시간이 없을 때: 합치기를 멈추고 finish 가 지금까지의 사진을 바로 돌려주게 한다(사진을 잃지 않게). */
    const hurry = () => { rush = true; };
    return { add, finish, cancel, hurry, info };
  }
  return { start };
})();
