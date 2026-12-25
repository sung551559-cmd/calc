'use strict';
/* 사진 편집 화면: 조절 · 필터 · 자르기.
   화면용(줄인 사진)과 저장용(원래 크기)이 같은 계산식을 쓴다. 계산식은 두 벌(그래픽칩용 FRAG, 예비용 cpuDraw)이라 하나를 고치면 다른 하나도 꼭 같이 고친다. */
const Editor = (() => {
  const PREV = 1600, SMALL = 256;             // 화면용 사진의 긴 변, 밝기 지도의 긴 변
  const MAX_AREA = 16700000, MAX_SIDE = 16000; // 아이폰 캔버스가 버티는 크기(넘으면 빈 그림이 나온다)
  const TILE = 2048;
  const YEL = '#ffd60a';

  /* ---------- 도구 목록 ---------- */
  const TOOLS = [
    ['auto', '자동', 0, ['M5 19L15.5 8.5M13.5 6.5l4 4M17 3v3M15.5 4.5h3M20 9.5v3M18.5 11h3M7 5v3M5.5 6.5h3']],
    ['ev', '노출', -100, ['M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M8.5 9h4M10.5 7v4M12 16h4M7 17L17 7']],
    ['br', '밝기', -100, ['M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4']],
    ['ct', '대비', -100, ['M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M12 3.5v17M12 7.5h5.8M12 12h8.5M12 16.5h5.8']],
    ['hl', '하이라이트', -100, ['M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M12 3.5v17M6 7.5h6M3.6 12H12M6 16.5h6']],
    ['sh', '그림자', -100, ['M10 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M15.6 6.6A7.3 7.3 0 1 1 7 18.6M17.5 10.5h3.2M16.5 14h4.2M14 17.5h4']],
    ['sat', '채도', -100, ['M9 4a5 5 0 1 0 0 10a5 5 0 1 0 0-10M15 4a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12 10a5 5 0 1 0 0 10a5 5 0 1 0 0-10']],
    ['tmp', '색온도', -100, ['M10 13.5V5.5a2 2 0 0 1 4 0v8a4 4 0 1 1-4 0M12 9v7.5M17.5 5.5h3M17.5 9h2']],
    ['tnt', '색조', -100, ['M12 3.2c3.6 4.2 6 7.3 6 10.3a6 6 0 0 1-12 0c0-3 2.4-6.1 6-10.3M9 14a3 3 0 0 0 3 3']],
    ['shp', '선명도', 0, ['M12 4L3.5 19.5h17zM12 4v15.5M12 9.5l3.5 0M12 13h5.3M12 16.5h7']],
    ['vig', '비네트', -100, ['M3.5 5.5h17v13h-17zM12 8c-3.3 0-5.5 1.8-5.5 4s2.2 4 5.5 4s5.5-1.8 5.5-4s-2.2-4-5.5-4']],
  ];
  const RATIOS = [['free', '자유'], ['orig', '원본'], ['1:1', '정사각형'], ['4:3', '4:3'], ['3:4', '3:4'], ['16:9', '16:9'], ['9:16', '9:16']];
  const SWAP = { '4:3': '3:4', '3:4': '4:3', '16:9': '9:16', '9:16': '16:9' };

  /* ---------- 필터 ----------
     m: 색 섞기, gam: 중간 밝기, ct: 대비, sT/hT: 어두운/밝은 곳에 얹는 색, lo/hi: 가장 어두운/밝은 색 */
  const satM = (s, g = [1, 1, 1]) => {
    const w = [.2126, .7152, .0722], m = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m.push(((1 - s) * w[j] + (i === j ? s : 0)) * g[i]);
    return m;
  };
  const bw = (r, g, b) => [r, g, b, r, g, b, r, g, b];
  const F = (id, name, m, o = {}) => ({ id, name, m, gam: o.gam || 1, ct: o.ct || 0, sT: o.sT || [0, 0, 0], hT: o.hT || [0, 0, 0], lo: o.lo || [0, 0, 0], hi: o.hi || [1, 1, 1] });
  const FILTERS = [
    F('', '원본', satM(1)),
    F('vivid', '생생하게', satM(1.28), { ct: .28, gam: .97 }),
    F('warm', '따뜻하게', satM(1.14, [1.05, 1, .89]), { ct: .16, gam: .96 }),
    F('cool', '시원하게', satM(1.08, [.93, 1, 1.05]), { ct: .16, gam: .95, hT: [0, .008, .015] }),
    F('sunset', '노을', satM(1.12, [1.08, .97, .8]), { ct: .1, gam: .94, sT: [.02, 0, .025], hT: [.02, .005, -.02] }),
    F('film', '필름', satM(.86), { ct: .22, gam: .95, sT: [0, .012, .022], lo: [.045, .045, .055], hi: [.985, .97, .925] }),
    F('calm', '차분하게', satM(.62), { ct: -.12, gam: .95, lo: [.03, .03, .035], hi: [.98, .98, .97] }),
    F('mono', '흑백', bw(.33, .55, .12), { ct: .18 }),
    F('silver', '은은한 흑백', bw(.3, .56, .14), { ct: -.2, gam: .86, lo: [.045, .045, .048], hi: [.975, .972, .965] }),
    F('noir', '진한 흑백', bw(.46, .44, .1), { ct: .78, gam: 1.12 }),
  ];
  const filterOf = id => FILTERS.find(f => f.id === id) || FILTERS[0];

  /* ---------- 작은 도우미 ---------- */
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const icon = paths => {
    const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); }
    return s;
  };
  const btn = (cls, text, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const drop = c => { if (c) c.width = c.height = 0; };
  const nap = () => new Promise(r => setTimeout(r));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const toL = c => c > .04045 ? Math.pow((c + .055) / 1.055, 2.4) : c / 12.92;
  const toS = c => c > .0031308 ? 1.055 * Math.pow(c, 1 / 2.4) - .055 : c * 12.92;
  const STOP = new Error('stop');

  /* ---------- 자리 계산 ----------
     원본 → (90도 회전·뒤집기 d) → (기울기 ang) → 평면. 평면의 가운데는 사진 가운데, 단위는 원본 점.
     box 는 기울이기 전 좌표의 "바라는" 자르기 칸이고, 실제 칸은 cropOf 가 빈 모서리가 없도록 줄여서 준다.
     그래서 기울였다가 0도로 돌아오면 칸도 원래대로 돌아온다. */
  const orient = (st, W, H) => [Math.abs(st.d[0]) * W + Math.abs(st.d[1]) * H, Math.abs(st.d[2]) * W + Math.abs(st.d[3]) * H];
  const rad = a => a * Math.PI / 180;
  function cropOf(st, W, H) {
    const [OW, OH] = orient(st, W, H), c = Math.cos(rad(st.ang)), s = Math.sin(rad(st.ang)), as = Math.abs(s);
    let { x, y, w, h } = st.box;
    const k = Math.min(1, OW / (w * c + h * as), OH / (w * as + h * c));
    w *= k; h *= k;
    const mx = Math.max(0, OW / 2 - (w * c + h * as) / 2), my = Math.max(0, OH / 2 - (w * as + h * c) / 2);
    x = clamp(x, -mx, mx); y = clamp(y, -my, my);
    return { x: c * x - s * y, y: s * x + c * y, w, h, px: x, py: y };
  }
  // 평면 가운데(cx,cy)와 크기로 box 만들기
  const boxAt = (st, cx, cy, w, h) => { const c = Math.cos(rad(st.ang)), s = Math.sin(rad(st.ang)); return { x: c * cx + s * cy, y: -s * cx + c * cy, w, h }; };
  const mul = (A, B) => [A[0] * B[0] + A[1] * B[3], A[0] * B[1] + A[1] * B[4], A[0] * B[2] + A[1] * B[5] + A[2],
    A[3] * B[0] + A[4] * B[3], A[3] * B[1] + A[4] * B[4], A[3] * B[2] + A[4] * B[5] + A[5]];
  const at = (A, x, y) => [A[0] * x + A[1] * y + A[2], A[3] * x + A[4] * y + A[5]];
  // 화면 점 → 평면. v: {s 배율, x, y 가운데, f 돌아간 각(회전 움직임용)}
  function viewMat(v, ocx, ocy) {
    const c = Math.cos(v.f || 0) / v.s, s = Math.sin(v.f || 0) / v.s;
    return [c, s, v.x - c * ocx - s * ocy, -s, c, v.y + s * ocx - c * ocy];
  }
  function srcMat(st, W, H) {
    const c = Math.cos(rad(st.ang)), s = Math.sin(rad(st.ang)), [a, b, e, f] = st.d;
    return [a * c - e * s, a * s + e * c, W / 2, b * c - f * s, b * s + f * c, H / 2];
  }
  // 네모(0,0)-(w,h)가 원본에서 차지하는 범위
  function bounds(A, w, h) {
    const p = [at(A, 0, 0), at(A, w, 0), at(A, 0, h), at(A, w, h)], xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  /* ---------- 조절값 → 계산에 쓰는 숫자 ---------- */
  function pack(st, auto) {
    const k = st.adj.auto / 100, v = n => clamp(st.adj[n] / 100 + (auto && auto[n] || 0) * k, -1, 1);
    const ev = v('ev'), t = v('tmp'), n = v('tnt');
    const wb = [Math.exp(.34 * t + .1 * n), Math.exp(.03 * t - .2 * n), Math.exp(-.42 * t + .1 * n)];
    const wu = (auto && auto.wu || 0) * k, wv = (auto && auto.wv || 0) * k; // 자동이 찾은 조명 색(조절 막대보다 넓은 범위)
    wb[0] *= Math.exp(wu); wb[2] *= Math.exp(wv);
    const l = wb[0] * .2126 + wb[1] * .7152 + wb[2] * .0722;
    const f = filterOf(st.fil);
    return { lin: ev !== 0 || t !== 0 || n !== 0 || wu !== 0 || wv !== 0, wk: wu !== 0 || wv !== 0 ? 1 : 0, g: Math.pow(2, ev * 2), wb: wb.map(x => x / l), br: Math.pow(2, -v('br') * .75),
      hl: v('hl'), sh: v('sh'), ct: v('ct'), sat: v('sat'), shp: Math.max(0, v('shp')), vig: v('vig'), f, fa: f.id ? st.amt / 100 : 0 };
  }
  const NEUTRAL = { adj: { auto: 0, ev: 0, br: 0, ct: 0, hl: 0, sh: 0, sat: 0, tmp: 0, tnt: 0, shp: 0, vig: 0 }, fil: '', amt: 100 };

  /* ---------- 그래픽칩(WebGL2) 계산 ---------- */
  const VERT = `#version 300 es
void main(){ vec2 p=vec2(float((gl_VertexID&1)<<2)-1.,float((gl_VertexID&2)<<1)-1.); gl_Position=vec4(p,0.,1.); }`;
  const BLUR = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uTex; uniform ivec2 uDir; uniform int uR; uniform float uK[13]; uniform bool uFirst; out vec4 o;
float g(ivec2 p){ ivec2 z=textureSize(uTex,0)-1; vec4 c=texelFetch(uTex,clamp(p,ivec2(0),z),0); return uFirst?dot(c.rgb,vec3(.2126,.7152,.0722)):c.r; }
void main(){ ivec2 p=ivec2(gl_FragCoord.xy); float a=g(p)*uK[0];
 for(int i=1;i<=uR;i++) a+=uK[i]*(g(p+uDir*i)+g(p-uDir*i)); o=vec4(a,a,a,1.); }`;
  const FRAG = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uTex,uBlur,uMap;
uniform vec3 uA0,uA1,uC0,uC1; uniform vec4 uM; uniform vec2 uCS; uniform float uH,uOut,uPx; uniform int uMode;
uniform bool uLin; uniform float uWk; uniform float uG,uBr,uHl,uSh,uCt,uSat,uShp,uVig,uFa,uFg,uFc; uniform vec3 uWb,uFs,uFh,uFl,uFw; uniform mat3 uFm;
out vec4 o;
const vec3 W=vec3(.2126,.7152,.0722);
vec3 toL(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c)); }
vec3 toS(vec3 c){ return mix(c*12.92,1.055*pow(max(c,1e-7),vec3(1./2.4))-.055,step(vec3(.0031308),c)); }
vec3 ex(vec3 x){ return uG>1.?x*uG/(1.+.62*x*(uG-1.)):x*uG; }
vec3 sc(vec3 x,float k){ if(k>=0.){ float p=exp2(k*.85); return mix(.5*pow(2.*x,vec3(p)),1.-.5*pow(max(2.-2.*x,0.),vec3(p)),step(vec3(.5),x)); }
 return x+k*.8*x*(1.-x)*(2.*x-1.); }
vec4 cw(float f){ float a=f*f,b=a*f; return vec4(-.5*b+a-.5*f,1.5*b-2.5*a+1.,-1.5*b+2.*a+.5*f,.5*b-.5*a); }
vec3 pick(vec2 t){ ivec2 z=textureSize(uTex,0)-1;
 if(uMode==2) return texelFetch(uTex,clamp(ivec2(floor(t)),ivec2(0),z),0).rgb;
 if(uMode==0) return texture(uTex,t/vec2(z+1)).rgb;
 vec2 q=t-.5,i=floor(q),f=q-i; vec4 wx=cw(f.x),wy=cw(f.y); vec3 s=vec3(0.);
 for(int y=0;y<4;y++) for(int x=0;x<4;x++) s+=wx[x]*wy[y]*texelFetch(uTex,clamp(ivec2(i)+ivec2(x-1,y-1),ivec2(0),z),0).rgb;
 return clamp(s,0.,1.); }
void main(){
 vec3 q=vec3(gl_FragCoord.x,uH-gl_FragCoord.y,1.);
 vec2 t=vec2(dot(uA0,q),dot(uA1,q)),uv=vec2(dot(uC0,q),dot(uC1,q)),ts=vec2(textureSize(uTex,0));
 float cov=1.;
 if(uPx>0.){ vec2 e=min(t,ts-t)/uPx,g=min(uv,1.-uv)*uCS;
  cov=clamp(min(e.x,e.y)+.5,0.,1.)*mix(uOut,1.,clamp(min(g.x,g.y)+.5,0.,1.));
  if(cov<=0.){ o=vec4(0.,0.,0.,1.); return; } }
 vec3 c=pick(t); float y=dot(c,W);
 vec2 ab=texture(uMap,t*uM.xy+uM.zw).rg; float b=clamp(ab.x*y+ab.y,0.,1.);
 if(uShp>0.){ float d=y-texture(uBlur,t/ts).r; c=clamp(c+d*uShp*2.6/(1.+7.*abs(d)),0.,1.); }
 if(uLin){ vec3 lc=toL(c),x=lc*uWb; // 하얗게 날아간 곳(전등·창문)은 색을 빼도 하얗게 남긴다
  if(uWk>0.) x=mix(x,vec3(dot(lc,W)),smoothstep(.88,1.,max(c.r,max(c.g,c.b)))*smoothstep(.35,.9,min(c.r,min(c.g,c.b))));
  c=toS(clamp(ex(x),0.,1.)); b=toS(clamp(ex(toL(vec3(b))),0.,1.)).r; }
 if(uBr!=1.){ c=pow(c,vec3(uBr)); b=pow(b,uBr); }
 if(uHl!=0.||uSh!=0.){ float d=1.-b,g=exp2(uSh*1.3*d*d*d); g*=uHl<0.?exp2(uHl*.46*b*b*b):1.+uHl*b*d; c*=min(g,1./max(max(c.r,max(c.g,c.b)),1e-4)); }
 if(uCt!=0.) c=sc(c,uCt);
 if(uSat!=0.){ float l=dot(c,W),k=max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b)); c=clamp(l+(c-l)*(uSat<0.?1.+uSat:1.+uSat*(1.15-.65*k)),0.,1.); }
 if(uFa>0.){ vec3 x=sc(pow(clamp(uFm*c,0.,1.),vec3(uFg)),uFc); float l=dot(x,W); x+=uFs*(1.-l)*(1.-l)+uFh*l*l; c=mix(c,clamp(uFl+x*(uFw-uFl),0.,1.),uFa); }
 if(uVig!=0.){ float w=smoothstep(.3,1.08,length(uv-.5)*1.41421356); if(uVig>0.) c*=1.-uVig*.88*w; else c-=uVig*.6*w*(1.-c); }
 o=vec4(c*cov,1.); }`;

  function gauss(sig) {
    const r = clamp(Math.ceil(sig * 2.6), 1, 12), k = []; let sum = 0;
    for (let i = 0; i <= r; i++) { k.push(Math.exp(-i * i / (2 * sig * sig))); sum += i ? 2 * k[i] : k[i]; }
    return { r, k: k.map(x => x / sum) };
  }

  /* 두 계산기(gpu, cpu)는 모양이 같다: src(그림 올리기) / free / draw(그리기) / end(치우기).
     m: {x0,y0 원본에서의 시작점, qx,qy 원본 한 점당 그림 점, sig 선명도 반지름} */
  function gpu(cv, map, W, H) {
    const gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) return null;
    const lose = () => { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); };
    try {
      const prog = fs => {
        const p = gl.createProgram();
        for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]]) {
          const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h);
          if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error('shader ' + gl.getShaderInfoLog(h));
          gl.attachShader(p, h);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link');
        const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[a] = gl.getUniformLocation(p, a); }
        return { p, u };
      };
      const tex = () => {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return t;
      };
      const main = prog(FRAG), bl = prog(BLUR);
      gl.bindVertexArray(gl.createVertexArray());
      gl.activeTexture(gl.TEXTURE0);
      const mt = tex(), md = new Float32Array(map.w * map.h * 4);
      for (let i = 0; i < map.a.length; i++) { md[i * 4] = map.a[i]; md[i * 4 + 1] = map.b[i]; }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, map.w, map.h, 0, gl.RGBA, gl.FLOAT, md);
      const max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
      const check = () => { if (gl.isContextLost() || gl.getError()) throw new Error('gl'); };
      check();
      const blur = s => {
        const { r, k } = gauss(s.sig), K = new Float32Array(13); K.set(k);
        const fb = gl.createFramebuffer(), ta = tex(), tb = tex();
        for (const t of [ta, tb]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB10_A2, s.tw, s.th); }
        gl.useProgram(bl.p); gl.uniform1i(bl.u.uTex, 0); gl.uniform1i(bl.u.uR, r); gl.uniform1fv(bl.u.uK, K);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, s.tw, s.th);
        for (const [from, to, dx, dy] of [[s.tex, ta, 1, 0], [ta, tb, 0, 1]]) {
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0);
          gl.bindTexture(gl.TEXTURE_2D, from); gl.uniform2i(bl.u.uDir, dx, dy); gl.uniform1i(bl.u.uFirst, dx);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteTexture(ta);
        s.blur = tb;
      };
      return {
        kind: 'gpu', cv, max, lose, check,
        src(c, m) {
          const s = { ...m, tw: c.width, th: c.height, tex: tex(), blur: null };
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
          return s;
        },
        free(s) { if (!s) return; gl.deleteTexture(s.tex); if (s.blur) gl.deleteTexture(s.blur); s.tex = s.blur = null; },
        draw(s, g, pk, w, h) {
          if (pk.shp > 0 && !s.blur) blur(s);
          if (cv.width < w || cv.height < h || g.exact && (cv.width !== w || cv.height !== h)) { cv.width = w; cv.height = h; }
          const u = main.u, f = pk.f;
          gl.useProgram(main.p); gl.viewport(0, cv.height - h, w, h);
          [s.tex, s.blur || s.tex, mt].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
          gl.activeTexture(gl.TEXTURE0);
          gl.uniform1i(u.uTex, 0); gl.uniform1i(u.uBlur, 1); gl.uniform1i(u.uMap, 2);
          gl.uniform3f(u.uA0, g.A[0], g.A[1], g.A[2]); gl.uniform3f(u.uA1, g.A[3], g.A[4], g.A[5]);
          gl.uniform3f(u.uC0, g.C[0], g.C[1], g.C[2]); gl.uniform3f(u.uC1, g.C[3], g.C[4], g.C[5]);
          gl.uniform4f(u.uM, 1 / (s.qx * W), 1 / (s.qy * H), s.x0 / W, s.y0 / H); gl.uniform2f(u.uCS, g.cs[0], g.cs[1]);
          gl.uniform1f(u.uH, cv.height); gl.uniform1f(u.uOut, g.out); gl.uniform1f(u.uPx, g.px); gl.uniform1i(u.uMode, g.mode);
          gl.uniform1i(u.uLin, pk.lin ? 1 : 0); gl.uniform1f(u.uWk, pk.wk); gl.uniform1f(u.uG, pk.g); gl.uniform3fv(u.uWb, pk.wb); gl.uniform1f(u.uBr, pk.br);
          gl.uniform1f(u.uHl, pk.hl); gl.uniform1f(u.uSh, pk.sh); gl.uniform1f(u.uCt, pk.ct); gl.uniform1f(u.uSat, pk.sat);
          gl.uniform1f(u.uShp, pk.shp); gl.uniform1f(u.uVig, pk.vig); gl.uniform1f(u.uFa, pk.fa);
          gl.uniformMatrix3fv(u.uFm, true, f.m); gl.uniform1f(u.uFg, f.gam); gl.uniform1f(u.uFc, f.ct);
          gl.uniform3fv(u.uFs, f.sT); gl.uniform3fv(u.uFh, f.hT); gl.uniform3fv(u.uFl, f.lo); gl.uniform3fv(u.uFw, f.hi);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        },
        end() { lose(); drop(cv); },
      };
    } catch (e) { lose(); return null; }
  }

  /* ---------- 예비 계산(그래픽칩을 못 쓸 때) ---------- */
  function cpuBlur(s) {
    const { r, k } = gauss(s.sig), { tw, th, data } = s, a = new Float32Array(tw * th), t = new Float32Array(tw * th);
    for (let i = 0, j = 0; i < a.length; i++, j += 4) a[i] = (data[j] * .2126 + data[j + 1] * .7152 + data[j + 2] * .0722) / 255;
    for (let y = 0; y < th; y++) for (let x = 0, o = y * tw; x < tw; x++) {
      let v = a[o + x] * k[0];
      for (let i = 1; i <= r; i++) v += k[i] * (a[o + (x - i < 0 ? 0 : x - i)] + a[o + (x + i >= tw ? tw - 1 : x + i)]);
      t[o + x] = v;
    }
    for (let y = 0; y < th; y++) for (let x = 0, o = y * tw; x < tw; x++) {
      let v = t[o + x] * k[0];
      for (let i = 1; i <= r; i++) v += k[i] * (t[(y - i < 0 ? 0 : y - i) * tw + x] + t[(y + i >= th ? th - 1 : y + i) * tw + x]);
      a[o + x] = v;
    }
    s.blur = a;
  }
  const mix2 = (a, w, h, x, y) => { // 네 점 섞어 읽기
    x -= .5; y -= .5;
    let i = Math.floor(x), j = Math.floor(y); const f = x - i, g = y - j;
    const i1 = clamp(i + 1, 0, w - 1), j1 = clamp(j + 1, 0, h - 1) * w; i = clamp(i, 0, w - 1); j = clamp(j, 0, h - 1) * w;
    return (a[j + i] * (1 - f) + a[j + i1] * f) * (1 - g) + (a[j1 + i] * (1 - f) + a[j1 + i1] * f) * g;
  };
  const sc1 = (x, k, p) => k >= 0 ? (x >= .5 ? 1 - .5 * Math.pow(Math.max(2 - 2 * x, 0), p) : .5 * Math.pow(2 * x, p)) : x + k * .8 * x * (1 - x) * (2 * x - 1);
  const c01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
  const cub = (f, w) => { const a = f * f, b = a * f; w[0] = -.5 * b + a - .5 * f; w[1] = 1.5 * b - 2.5 * a + 1; w[2] = -1.5 * b + 2 * a + .5 * f; w[3] = .5 * b - .5 * a; };
  function cpuDraw(out, w, h, s, g, pk, map, W, H) {
    const { data, tw, th } = s, A = g.A, C = g.C, f = pk.f, m = f.m, needBase = pk.hl !== 0 || pk.sh !== 0;
    const wx = [0, 0, 0, 0], wy = [0, 0, 0, 0], cp = Math.pow(2, pk.ct * .85), fp = Math.pow(2, f.ct * .85), G = pk.g;
    const ex = x => G > 1 ? x * G / (1 + .62 * x * (G - 1)) : x * G;
    if (pk.shp > 0 && !s.blur) cpuBlur(s);
    for (let py = 0, o = 0; py < h; py++) for (let px = 0; px < w; px++, o += 4) {
      const qx = px + .5, qy = py + .5, tx = A[0] * qx + A[1] * qy + A[2], ty = A[3] * qx + A[4] * qy + A[5];
      const u = C[0] * qx + C[1] * qy + C[2], v = C[3] * qx + C[4] * qy + C[5];
      let cov = 1;
      out[o + 3] = 255;
      if (g.px > 0) {
        cov = c01(Math.min(tx, tw - tx, ty, th - ty) / g.px + .5) * (g.out + (1 - g.out) * c01(Math.min(Math.min(u, 1 - u) * g.cs[0], Math.min(v, 1 - v) * g.cs[1]) + .5));
        if (cov <= 0) { out[o] = out[o + 1] = out[o + 2] = 0; continue; }
      }
      let r = 0, gr = 0, b = 0;
      if (g.mode === 2) {
        const j = (clamp(Math.floor(ty), 0, th - 1) * tw + clamp(Math.floor(tx), 0, tw - 1)) * 4;
        r = data[j]; gr = data[j + 1]; b = data[j + 2];
      } else {
        const x = tx - .5, y = ty - .5, ix = Math.floor(x), iy = Math.floor(y), n = g.mode ? 4 : 2, d0 = g.mode ? 1 : 0;
        if (g.mode) { cub(x - ix, wx); cub(y - iy, wy); } else { wx[1] = x - ix; wx[0] = 1 - wx[1]; wy[1] = y - iy; wy[0] = 1 - wy[1]; }
        for (let a = 0; a < n; a++) {
          const row = clamp(iy + a - d0, 0, th - 1) * tw;
          for (let c = 0; c < n; c++) { const j = (row + clamp(ix + c - d0, 0, tw - 1)) * 4, k = wx[c] * wy[a]; r += data[j] * k; gr += data[j + 1] * k; b += data[j + 2] * k; }
        }
      }
      r = c01(r / 255); gr = c01(gr / 255); b = c01(b / 255);
      const y0 = r * .2126 + gr * .7152 + b * .0722;
      let bs = 0;
      if (needBase) {
        const mx = (tx / s.qx + s.x0) / W * map.w, my = (ty / s.qy + s.y0) / H * map.h;
        bs = c01(mix2(map.a, map.w, map.h, mx, my) * y0 + mix2(map.b, map.w, map.h, mx, my));
      }
      if (pk.shp > 0) { const d = y0 - mix2(s.blur, tw, th, tx, ty), a = d * pk.shp * 2.6 / (1 + 7 * Math.abs(d)); r = c01(r + a); gr = c01(gr + a); b = c01(b + a); }
      if (pk.lin) {
        const lr = toL(r), lg = toL(gr), lb = toL(b), hot = pk.wk ? smooth(.88, 1, Math.max(r, gr, b)) * smooth(.35, .9, Math.min(r, gr, b)) : 0, ly = (lr * .2126 + lg * .7152 + lb * .0722) * hot;
        r = toS(c01(ex(lr * pk.wb[0] * (1 - hot) + ly))); gr = toS(c01(ex(lg * pk.wb[1] * (1 - hot) + ly))); b = toS(c01(ex(lb * pk.wb[2] * (1 - hot) + ly)));
        if (needBase) bs = toS(c01(ex(toL(bs))));
      }
      if (pk.br !== 1) { r = Math.pow(r, pk.br); gr = Math.pow(gr, pk.br); b = Math.pow(b, pk.br); if (needBase) bs = Math.pow(bs, pk.br); }
      if (needBase) {
        const d = 1 - bs, k = Math.pow(2, pk.sh * 1.3 * d * d * d) * (pk.hl < 0 ? Math.pow(2, pk.hl * .46 * bs * bs * bs) : 1 + pk.hl * bs * d);
        const e = Math.min(k, 1 / Math.max(r, gr, b, 1e-4)); // 진한 색이 한쪽만 넘쳐 형광색처럼 되지 않게
        r *= e; gr *= e; b *= e;
      }
      if (pk.ct !== 0) { r = sc1(r, pk.ct, cp); gr = sc1(gr, pk.ct, cp); b = sc1(b, pk.ct, cp); }
      if (pk.sat !== 0) {
        const l = r * .2126 + gr * .7152 + b * .0722, k = pk.sat < 0 ? 1 + pk.sat : 1 + pk.sat * (1.15 - .65 * (Math.max(r, gr, b) - Math.min(r, gr, b)));
        r = c01(l + (r - l) * k); gr = c01(l + (gr - l) * k); b = c01(l + (b - l) * k);
      }
      if (pk.fa > 0) {
        let x = sc1(Math.pow(c01(m[0] * r + m[1] * gr + m[2] * b), f.gam), f.ct, fp), y = sc1(Math.pow(c01(m[3] * r + m[4] * gr + m[5] * b), f.gam), f.ct, fp),
          z = sc1(Math.pow(c01(m[6] * r + m[7] * gr + m[8] * b), f.gam), f.ct, fp);
        const l = x * .2126 + y * .7152 + z * .0722, d = (1 - l) * (1 - l), e = l * l, k = pk.fa;
        x += f.sT[0] * d + f.hT[0] * e; y += f.sT[1] * d + f.hT[1] * e; z += f.sT[2] * d + f.hT[2] * e;
        r += (c01(f.lo[0] + x * (f.hi[0] - f.lo[0])) - r) * k; gr += (c01(f.lo[1] + y * (f.hi[1] - f.lo[1])) - gr) * k; b += (c01(f.lo[2] + z * (f.hi[2] - f.lo[2])) - b) * k;
      }
      if (pk.vig !== 0) {
        const q = smooth(.3, 1.08, Math.hypot(u - .5, v - .5) * 1.41421356), k = pk.vig;
        if (k > 0) { const e = 1 - k * .88 * q; r *= e; gr *= e; b *= e; } else { const e = -k * .6 * q; r += e * (1 - r); gr += e * (1 - gr); b += e * (1 - b); }
      }
      out[o] = r * cov * 255; out[o + 1] = gr * cov * 255; out[o + 2] = b * cov * 255;
    }
  }
  function cpu(cv, map, W, H) {
    const cx = cv.getContext('2d', { alpha: false });
    if (!cx) return null;
    return {
      kind: 'cpu', cv, max: 4096, check() {}, lose() {},
      src: (c, m) => ({ ...m, tw: c.width, th: c.height, data: c.getContext('2d').getImageData(0, 0, c.width, c.height).data, blur: null }),
      free(s) { if (s) s.data = s.blur = null; },
      draw(s, g, pk, w, h) {
        if (cv.width < w || cv.height < h || g.exact && (cv.width !== w || cv.height !== h)) { cv.width = w; cv.height = h; }
        const im = cx.createImageData(w, h); cpuDraw(im.data, w, h, s, g, pk, map, W, H); cx.putImageData(im, 0, 0);
      },
      end() { drop(cv); },
    };
  }

  /* ---------- 밝기 지도와 자동 보정값 ----------
     하이라이트·그림자는 점 하나가 아니라 "그 둘레가 밝은지"를 보고 고쳐야 자연스럽다. 경계는 지키면서 뭉갠 밝기(가이디드 필터)를
     작은 지도로 한 번만 만들고, 화면용과 저장용이 같은 지도를 쓴다. 그래야 둘이 똑같이 나온다. */
  function makeMap(d, w, h) {
    const n = w * h, I = new Float32Array(n), II = new Float32Array(n), r = Math.max(2, Math.round(Math.max(w, h) / 28));
    for (let i = 0; i < n; i++) { const y = (d[i * 4] * .2126 + d[i * 4 + 1] * .7152 + d[i * 4 + 2] * .0722) / 255; I[i] = y; II[i] = y * y; }
    const box = a => {
      const t = new Float32Array(n), o = new Float32Array(n);
      for (let y = 0; y < h; y++) { let s = 0, c = 0; for (let x = -r; x < w; x++) { if (x + r < w) { s += a[y * w + x + r]; c++; } if (x - r - 1 >= 0) { s -= a[y * w + x - r - 1]; c--; } if (x >= 0) t[y * w + x] = s / c; } }
      for (let x = 0; x < w; x++) { let s = 0, c = 0; for (let y = -r; y < h; y++) { if (y + r < h) { s += t[(y + r) * w + x]; c++; } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * w + x]; c--; } if (y >= 0) o[y * w + x] = s / c; } }
      return o;
    };
    const mI = box(I), mII = box(II), a = new Float32Array(n), b = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = Math.max(0, mII[i] - mI[i] * mI[i]); a[i] = v / (v + .008); b[i] = mI[i] * (1 - a[i]); }
    return { w, h, a: box(a), b: box(b) };
  }
  const LIN = new Float32Array(256).map((_, i) => toL(i / 255));
  /* 자동 보정값(v29 에서 새로 짬). 밝기 분포와, 어두운 곳~밝은 곳이 저마다 어떤 색을 띠는지를 본다.
     - 조명 때문에 노란 사진은 어두운 곳도 밝은 곳도 한결같이 노랗다. 노을은 밝은 하늘만 노랗고 그늘은 아니다. 그래서 "모든 밝기에서 겹치는 만큼"만 뺀다.
     - 밤 사진은 거의 까만 점이 많다. 억지로 밝히면 잡티 낀 회색이 되므로 조금만 손댄다.
     - 이미 알맞은 사진은 거의 그대로 둔다. */
  function autoOf(d, w, h) {
    const n = d.length / 4, hist = new Uint32Array(256), Y = new Float32Array(n); let sat = 0;
    for (let i = 0, j = 0; j < n; i += 4, j++) { const y = d[i] * .2126 + d[i + 1] * .7152 + d[i + 2] * .0722; Y[j] = y / 255; hist[Math.round(y)]++; sat += (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 255; }
    sat /= n;
    const pc = p => { let s = 0; for (let i = 0; i < 256; i++) { s += hist[i]; if (s >= p * n) return i / 255; } return 1; };
    const p1 = pc(.01), p20 = pc(.2), p50 = pc(.5), p80 = pc(.8), p85 = pc(.85), p99 = pc(.99);
    let black = 0; for (let i = 0; i < 12; i++) black += hist[i]; black /= n;
    // 밝기 순서로 네 무리(어두운 1/3 · 가운데 · 밝은 1/3 · 가장 밝은 7%)의 색 치우침. u: 빨강 쪽, v: 파랑 쪽(노랑이면 음수)
    let use = 0; const cum = new Float32Array(257), ok = i => Y[i] > .03 && Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < 250;
    const cnt = new Uint32Array(256); for (let i = 0; i < n; i++) if (ok(i)) { cnt[Math.min(255, Math.round(Y[i] * 255))]++; use++; }
    for (let i = 0; i < 256; i++) cum[i + 1] = cum[i] + cnt[i] / Math.max(1, use);
    const B = [[0, .33], [.33, .67], [.67, 1], [.93, 1]].map(r => ({ r, R: 0, G: 0, B: 0 }));
    for (let i = 0; i < n; i++) if (ok(i)) {
      const q = Math.min(255, Math.round(Y[i] * 255)), at = (cum[q] + cum[q + 1]) / 2, r = LIN[d[i * 4]], g = LIN[d[i * 4 + 1]], b = LIN[d[i * 4 + 2]], t = r + g + b + 1e-6;
      for (const x of B) if (at >= x.r[0] && at <= x.r[1]) { x.R += r / t; x.G += g / t; x.B += b / t; }
    }
    for (const x of B) { const some = x.G > 0; x.u = some ? Math.log((x.R + 1e-4) / (x.G + 1e-4)) : 0; x.v = some ? Math.log((x.B + 1e-4) / (x.G + 1e-4)) : 0; }
    const lowU = Math.min(...B.map(x => x.u)), highV = Math.max(...B.map(x => x.v)), highU = Math.max(...B.map(x => x.u)), lowV = Math.min(...B.map(x => x.v));
    // 노을: 위쪽이 아래쪽보다 훨씬 밝고 매끈하며 노랗다
    let up = 0, down = 0, rough = 0, ur = 0, ub = 0, ug = 0; const hh = Math.max(1, Math.floor(h * .45));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (y < hh) { up += Y[i]; ur += LIN[d[i * 4]]; ug += LIN[d[i * 4 + 1]]; ub += LIN[d[i * 4 + 2]]; if (x) rough += Math.abs(Y[i] - Y[i - 1]); } else if (y >= h - hh) down += Y[i];
    }
    up /= w * hh; down /= w * hh; rough /= w * hh * Math.max(up, .05);
    const warmUp = Math.log((ur + .01) / (ub + .01)), sky = smooth(1.25, 1.9, up / Math.max(down, .02)) * (1 - smooth(.035, .08, rough)) * smooth(.3, .8, warmUp) * (1 - smooth(.03, .12, black));
    const split = smooth(.25, .6, B[2].u - B[2].v) * smooth(.12, .5, Math.max(highV - B[3].v, highV - B[2].v)) * smooth(1.15, 1.6, up / Math.max(down, .02)) * smooth(-.5, -.2, highV);   // 그늘까지 노라면 노을이 아니라 조명이다
    const dusk = Math.max(sky, split), blue = smooth(.2, .5, (B[0].v + B[1].v) / 2) * smooth(.4, .7, p99) * smooth(.34, .24, p50);   // blue: 해 진 뒤 푸른 시간
    const lamps = smooth(.2, .34, black) * smooth(.6, .8, p99) * smooth(.17, .08, up) * smooth(.1, .4, B[2].u);   // 까만 하늘 아래 노란 불빛(낮에 창문만 밝은 어두운 방은 아니다)
    const night = Math.max(smooth(.42, .62, black), .6 * blue, .6 * lamps);

    // 색: 노란 쪽은 겹치는 만큼에서 약한 것은 반쯤, 심한 것은 거의 다 뺀다. 조금 따뜻한 느낌은 남긴다.
    let wu = 0, wv = 0;
    if (lowU > .04 && highV < -.06) {
      const m = lowU - highV, k = (.45 + .42 * smooth(.3, 1.1, m)) * smooth(.12, .4, m) * (1 - .85 * dusk) * (1 - .8 * night);
      wv = Math.min(1.25, -highV * k); const left = x => Math.max(0, x.u - .42 * Math.max(0, -x.v - wv));
      wu = -Math.min(.85, lowU * k, (left(B[2]) + left(B[3])) / 2);   // 노랑이 남았는데 빨강만 빼면 풀빛이 된다
    } else if (highU < .05 && lowV > .08) {   // 푸른 쪽은 조금만(해 질 녘 푸른빛은 남긴다)
      const k = .4 * smooth(.12, .3, p50) * (1 - night);
      wu = Math.min(.25, -Math.min(0, highU) * k); wv = -Math.min(.25, lowV * k);
    }

    // 밝기: 가운데 밝기를 .42 쪽으로. 이미 .36 을 넘으면 건드리지 않는다.
    const stops = v => Math.log2(toL(v));
    let ev = p50 < .36 ? Math.min(2.6, stops(.42) - stops(Math.max(p50, .03))) * .72 : 0;
    ev = Math.min(ev, Math.max(.15, stops(.9) - stops(Math.max(p80, .05))));   // 밝은 곳이 많으면 날아가지 않을 만큼만
    if (p99 > .985) ev *= .8;
    ev *= smooth(.36, .25, p50) * (1 - .45 * smooth(.4, .6, pc(.88)) * (1 - smooth(.75, .95, p99))) * (1 - .82 * night) * (1 - .7 * dusk);
    let sh = clamp((.3 - p20) * 1.7, 0, .5) * (1 - .75 * night) * (1 - .6 * dusk) * smooth(.62, .3, Math.min(p50, .6));
    if (p50 > .66 && p20 > .35) ev = -.12 * (1 - smooth(.7, .82, p50));       // 허옇게 뜬 사진만 살짝 낮춘다(흰 종이·눈은 그대로)
    const lift = Math.max(0, ev), calm2 = (1 - .7 * night) * (1 - .5 * dusk), span = Math.min(1, p99 * Math.pow(2, lift * .6)) - p1;
    return { ev: clamp(ev / 2, -.1, .95), sh, ct: (clamp((.86 - span) * .6, 0, .24) + .04) * calm2 + .05 * Math.min(1, lift),
      hl: -clamp((p85 - .8) * 1.6 + lift * .12, 0, .4) * (1 - smooth(.6, .8, p50)), sat: sat < .02 ? 0 : clamp((.3 - sat) * .4, 0, .1) * calm2, tmp: 0, tnt: 0, wu, wv };
  }

  // 화면용으로 줄인 그림에서 밝기 지도와 자동 보정값 뽑기
  function study(c) {
    const k = Math.min(1, SMALL / Math.max(c.width, c.height)), sm = canvas(Math.max(1, Math.round(c.width * k)), Math.max(1, Math.round(c.height * k)));
    try {
      const x = sm.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, sm.width, sm.height);
      const data = x.getImageData(0, 0, sm.width, sm.height).data;
      return { data, map: makeMap(data, sm.width, sm.height), auto: autoOf(data, sm.width, sm.height) };
    } finally { drop(sm); }
  }

  /* ---------- 원본 크기로 저장 ----------
     큰 그림을 한꺼번에 올리면 아이폰이 앱을 꺼 버리므로 조각으로 나눠 계산한다.
     조각마다 둘레를 조금 넉넉히 읽어서(margin) 이어 붙인 자국이 생기지 않는다. */
  async function render(img, W, H, st, auto, map, o) {
    const c = cropOf(st, W, H), [OW, OH] = orient(st, W, H), pk = pack(st, auto), track = o.track || (() => {});
    const q = Math.min(1, Math.sqrt(MAX_AREA / (c.w * c.h)), MAX_SIDE / Math.max(c.w, c.h));
    let w, h, cx = c.x, cy = c.y; const flat = st.ang === 0 && q === 1;
    if (flat) { // 기울이지 않았으면 점을 그대로 옮기게 딱 맞춘다
      const l = clamp(Math.round(c.x - c.w / 2 + OW / 2), 0, OW - 1), t = clamp(Math.round(c.y - c.h / 2 + OH / 2), 0, OH - 1);
      w = clamp(Math.round(c.w), 1, OW - l); h = clamp(Math.round(c.h), 1, OH - t); cx = l + w / 2 - OW / 2; cy = t + h / 2 - OH / 2;
    } else { w = Math.max(1, Math.floor(c.w * q + 1e-6)); h = Math.max(1, Math.floor(c.h * q + 1e-6)); }
    const TW = Math.round(W * q), TH = Math.round(H * q), qx = TW / W, qy = TH / H, sig = Math.max(.9, Math.max(W, H) / PREV * .9) * q;
    const P = viewMat({ s: q, x: cx, y: cy }, w / 2, h / 2), S = srcMat(st, W, H), mar = 4 + (pk.shp > 0 ? gauss(sig).r + 1 : 0);
    const out = canvas(w, h), tmp = canvas(1, 1), rc = canvas(1, 1); let R = null;
    track(() => { drop(out); drop(tmp); if (R) R.end(); drop(rc); });
    try {
      const ox = out.getContext('2d', { alpha: false }), tx = tmp.getContext('2d', { alpha: false, willReadFrequently: !!o.cpu });
      if (!ox || !tx) throw new Error('canvas');
      R = (o.cpu ? cpu : gpu)(rc, map, W, H);
      if (!R) throw new Error('gpu');
      const a = Math.abs(Math.cos(rad(st.ang))) + Math.abs(Math.sin(rad(st.ang)));
      const size = o.tile || Math.max(64, Math.floor(Math.min(o.cpu ? 768 : TILE, R.max) / a) - 2 * mar);
      const nx = Math.ceil(w / size), ny = Math.ceil(h / size); let done = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = i * size, y = j * size, bw2 = Math.min(size, w - x), bh = Math.min(size, h - y);
        const toPlane = mul(P, [1, 0, x, 0, 1, y]), toTex = mul([qx, 0, 0, 0, qy, 0], mul(S, toPlane)), bb = bounds(toTex, bw2, bh);
        const x0 = clamp(Math.floor(bb[0]) - mar, 0, TW - 1), y0 = clamp(Math.floor(bb[1]) - mar, 0, TH - 1);
        const x1 = clamp(Math.ceil(bb[2]) + mar, x0 + 1, TW), y1 = clamp(Math.ceil(bb[3]) + mar, y0 + 1, TH), tw = x1 - x0, th = y1 - y0;
        tmp.width = tw; tmp.height = th;
        tx.fillStyle = '#fff'; tx.fillRect(0, 0, tw, th); tx.imageSmoothingQuality = 'high'; // 투명한 그림은 흰 바탕으로
        tx.drawImage(img, x0 / qx, y0 / qy, tw / qx, th / qy, 0, 0, tw, th);
        const s = R.src(tmp, { x0: x0 / qx, y0: y0 / qy, qx, qy, sig });
        const A = [...toTex]; A[2] -= x0; A[5] -= y0;
        R.draw(s, { A, C: mul([1 / (w / q), 0, .5 - cx / (w / q), 0, 1 / (h / q), .5 - cy / (h / q)], toPlane), cs: [w, h], mode: flat ? 2 : 1, out: 1, px: 0 }, pk, bw2, bh);
        ox.drawImage(rc, 0, 0, bw2, bh, x, y, bw2, bh);
        R.check(); R.free(s);
        done++;
        if (o.onProgress) o.onProgress(done / (nx * ny));
        await nap();
        if (o.stop && o.stop()) throw STOP;
      }
      R.end(); R = null; drop(tmp); drop(rc);
      const blob = await new Promise(r => out.toBlob(r, 'image/jpeg', .92));
      if (o.stop && o.stop()) throw STOP;
      if (!blob) throw new Error('blob');
      return { blob, width: w, height: h };
    } finally { if (R) R.end(); drop(out); drop(tmp); drop(rc); }
  }

  /* ---------- 화면 없이 자동 보정만 (카메라용) ----------
     받은 캔버스에 조각조각 바로 덮어쓴다. 자동 보정은 점마다 자기 자리 색만 쓰므로 옆 조각이 이미 바뀌었어도 괜찮다.
     open/close 와 상관없이 돈다. 연달아 찍어도 메모리가 겹치지 않게 한 장씩 차례로 한다. */
  let line = Promise.resolve();
  function auto(cv, strength = 100) {
    const p = line.then(() => autoRun(cv, strength)).catch(() => {}).then(() => cv);
    line = p; return p;
  }
  /* 딸깍 보정: 값만 뽑고(look), 나중에 그 값으로 그린다(fix). 값은 사진 정보에 적어 두므로 원본도 저장 공간도 그대로다. */
  function look(cv) {
    const a = study(cv).auto, o = {};
    for (const k of ['ev', 'ct', 'sh', 'hl', 'sat', 'wu', 'wv']) { const x = Math.round(a[k] * 1000) / 1000; if (x) o[k] = x; }
    return o;
  }
  function fix(cv, o) {
    const p = line.then(() => autoRun(cv, 100, o)); line = p.catch(() => {}); return p.then(() => cv);
  }
  async function autoRun(cv, strength, given) {
    const n = Number(strength), W = cv.width, H = cv.height, x = cv.getContext('2d');
    if (!(n > 0) || !W || !H || !x) return;
    const b = pre({ img: cv, W, H }, 0, 0, W, H, Math.min(1, PREV / Math.max(W, H)));
    let a; try { a = study(b.c); } finally { drop(b.c); }
    const pk = pack({ ...NEUTRAL, adj: { ...NEUTRAL.adj, auto: Math.min(100, n) } }, given || a.auto);
    const tmp = canvas(1, 1), tx = tmp.getContext('2d', { alpha: false }); let R = null, slow = false;
    const make = () => { if (!slow) R = gpu(canvas(1, 1), a.map, W, H); if (!R) { slow = true; R = cpu(canvas(1, 1), a.map, W, H); } if (!R) throw new Error('no renderer'); };
    const fallen = () => { try { R.end(); } catch (e) { /* 이미 잃은 것 */ } R = null; slow = true; };
    try {
      if (!tx) return;
      make();
      for (let y = 0; y < H; y += 1024) for (let i = 0; i < W; i += 1024) {
        const w = Math.min(1024, W - i), h = Math.min(1024, H - y);
        if (tmp.width !== w || tmp.height !== h) { tmp.width = w; tmp.height = h; }
        tx.fillStyle = '#fff'; tx.fillRect(0, 0, w, h); tx.drawImage(cv, i, y, w, h, 0, 0, w, h); // 이 조각의 원본은 tmp 에 남아 있어 실패해도 다시 할 수 있다
        for (let tries = 0; ; tries++) {
          try {
            if (!R) make();
            const s = R.src(tmp, { x0: i, y0: y, qx: 1, qy: 1, sig: .9 });
            R.draw(s, { A: [1, 0, 0, 0, 1, 0], C: [1 / W, 0, i / W, 0, 1 / H, y / H], cs: [W, H], mode: 2, out: 1, px: 0 }, pk, w, h);
            R.check();
            x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.shadowColor = 'transparent';
            try { x.drawImage(R.cv, 0, 0, w, h, i, y, w, h); } finally { x.restore(); }
            R.check(); R.free(s); break;
          } catch (e) { if (R) fallen(); if (tries > 3) throw e; await nap(); }
        }
        await nap();
        if (cv.width !== W || cv.height !== H) return; // 부른 쪽이 그사이 캔버스를 비웠다
      }
    } finally { if (R) R.end(); drop(tmp); }
  }

  /* ---------- 화면 ---------- */
  let cur = null;

  function close() { if (cur) finish(cur, null); }
  function finish(s, result) {
    if (s.dead) return;
    s.dead = true; if (cur === s) cur = null;
    s.ac.abort(); if (s.ro) s.ro.disconnect();
    cancelAnimationFrame(s.raf); cancelAnimationFrame(s.traf); for (const k in s.t) clearTimeout(s.t[k]);
    for (const f of s.jobs) { try { f(); } catch (e) { /* 이미 치워진 것 */ } }
    s.jobs.length = 0;
    if (s.R) { s.R.free(s.base); s.R.free(s.det); s.R.end(); }
    if (s.img) { s.img.onload = s.img.onerror = null; s.img.removeAttribute('src'); }
    if (s.url) URL.revokeObjectURL(s.url);
    s.root.querySelectorAll('canvas').forEach(drop);
    s.root.remove(); s.root.replaceChildren();
    s.R = s.base = s.det = s.img = s.url = s.map = s.small = s.hist = null;
    s.resolve(result);
  }

  function open({ blob, name, state } = {}) {
    close();
    return new Promise(resolve => {
      const s = cur = { resolve, name, state, dead: false, ac: new AbortController(), t: {}, jobs: [], raf: 0, traf: 0, tab: 'adj', tool: 'ev', hist: [], hi: 0,
        v: null, z: { k: 1, x: 0, y: 0 }, orig: false, fast: false, ptr: new Map(), lost: 0 };
      build(s);
      load(s, blob).catch(() => { if (!s.dead) fail(s); });
    });
  }

  async function load(s, blob) {
    s.url = URL.createObjectURL(blob);
    const img = s.img = new Image();
    img.src = s.url; await img.decode();
    if (s.dead) return;
    const W = s.W = img.naturalWidth, H = s.H = img.naturalHeight;
    if (!W || !H) throw new Error('size');
    const base = pre(s, 0, 0, W, H, Math.min(1, PREV / Math.max(W, H)));
    const a = study(base.c); s.map = a.map; s.auto = a.auto;
    s.small = { data: a.data, tw: a.map.w, th: a.map.h, x0: 0, y0: 0, qx: a.map.w / W, qy: a.map.h / H, sig: .9, blur: null };
    s.st = { ...JSON.parse(JSON.stringify(NEUTRAL)), d: [1, 0, 0, 1], ang: 0, box: { x: 0, y: 0, w: W, h: H }, ratio: 'free' };
    s.first = keyOf(s.st); s.hist = [JSON.stringify(s.st)]; s.hi = 0;
    const old = s.state; s.state = null;   // 하다 만 편집을 잇는다(사진 크기가 같을 때만)
    if (old && old.W === W && old.H === H && old.st && old.st.adj && old.st.box) { s.st = { ...s.st, ...old.st, adj: { ...s.st.adj, ...old.st.adj } }; s.hist.push(JSON.stringify(s.st)); s.hi = 1; }
    renderer(s, base);
    s.ready = true; s.ui.wait.hidden = true; s.root.classList.remove('ed-loading');
    s.ro = new ResizeObserver(() => { if (s.dead) return; view(s, false); ruler(s); }); s.ro.observe(s.ui.stage); s.ro.observe(s.ui.rul);
    setTab(s, 'adj', false);
  }

  // 원본의 한 부분을 화면용 크기로 줄여 그린다
  function pre(s, x, y, w, h, q) {
    const c = canvas(Math.max(1, Math.round(w * q)), Math.max(1, Math.round(h * q))), cx = c.getContext('2d', { alpha: false });
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); cx.imageSmoothingQuality = 'high';
    cx.drawImage(s.img, x, y, w, h, 0, 0, c.width, c.height);
    const qx = c.width / w;
    return { c, m: { x0: x, y0: y, qx, qy: c.height / h, rw: w, rh: h, sig: Math.max(.9, Math.max(s.W, s.H) / PREV * .9) * qx } };
  }

  function renderer(s, base) {
    if (s.R) { s.R.end(); s.R = null; }
    s.det = null;
    const put = () => { const c = el('canvas', 'ed-cv'); if (s.ui.cv) { drop(s.ui.cv); s.ui.cv.replaceWith(c); } else s.ui.stage.prepend(c); return s.ui.cv = c; };
    let R = null;
    if (s.lost < 3) {
      const c = put(); R = gpu(c, s.map, s.W, s.H);
      // 다른 앱에 다녀오면 아이폰이 그래픽칩을 거둬 갈 수 있다. 새로 만들어서 잇는다.
      if (R) c.addEventListener('webglcontextlost', e => { e.preventDefault(); if (s.dead || s.ui.cv !== c) return; s.lost++; renderer(s); draw(s); }, { signal: s.ac.signal });
    }
    if (!R) R = cpu(put(), s.map, s.W, s.H);
    if (!R) throw new Error('no renderer');
    s.R = R;
    const b = base || pre(s, 0, 0, s.W, s.H, Math.min(1, PREV / Math.max(s.W, s.H)));
    s.base = R.src(b.c, b.m); drop(b.c);
  }

  /* ---------- 화면 뼈대 ---------- */
  function build(s) {
    const root = s.root = el('div', 'overlay ed-root ed-loading'), ui = s.ui = {}, on = { signal: s.ac.signal };
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', s.name ? `사진 편집: ${s.name}` : '사진 편집');
    const top = el('div', 'ed-top');
    ui.cancel = btn('ed-txt', '취소', () => cancel(s));
    ui.undo = btn('ed-ic', '', () => step(s, -1)); ui.undo.append(icon(['M8.5 5L4 9.5l4.5 4.5M4.5 9.5H14a5 5 0 0 1 0 10H9'])); ui.undo.setAttribute('aria-label', '한 단계 뒤로');
    ui.redo = btn('ed-ic', '', () => step(s, 1)); ui.redo.append(icon(['M15.5 5L20 9.5L15.5 14M19.5 9.5H10a5 5 0 0 0 0 10h5'])); ui.redo.setAttribute('aria-label', '한 단계 앞으로');
    ui.reset = btn('ed-txt ed-reset', '되돌리기', () => reset(s));
    ui.done = btn('ed-txt ed-done', '완료', () => done(s));
    const mid = el('div', 'ed-mid'); mid.append(ui.undo, ui.redo, ui.reset); top.append(ui.cancel, mid, ui.done);

    ui.stage = el('div', 'ed-stage');
    ui.frame = el('div', 'ed-frame'); ui.frame.hidden = true;
    for (const c of ['tl', 'tr', 'bl', 'br', 't', 'b', 'l', 'r', 'v1', 'v2', 'h1', 'h2']) ui.frame.append(el('i', 'ed-' + c));
    ui.badge = el('div', 'ed-badge', '원본'); ui.badge.hidden = true;
    ui.wait = el('div', 'ed-wait', '사진을 불러오는 중…');
    ui.stage.append(ui.frame, ui.badge, ui.wait);
    stagePointers(s);

    const pan = el('div', 'ed-panel');
    ui.val = el('div', 'ed-val'); ui.vn = el('span', 'ed-vn'); ui.vv = el('b', 'ed-vv'); ui.val.append(ui.vn, ui.vv);
    ui.rul = el('canvas', 'ed-rul'); ui.rul.tabIndex = 0; ui.rul.setAttribute('role', 'slider');
    ui.rbox = el('div', 'ed-rbox'); ui.rbox.append(ui.val, ui.rul);
    rulerPointers(s);
    ui.adj = el('div', 'ed-row ed-tools'); ui.tb = {};
    for (const [id, label, , paths] of TOOLS) {
      const b = ui.tb[id] = btn('ed-tool', '', () => pickTool(s, id)), c = el('span', 'ed-circ'), ring = document.createElementNS(NS, 'svg');
      ring.setAttribute('viewBox', '0 0 48 48'); ring.setAttribute('class', 'ed-ring');
      const p = document.createElementNS(NS, 'path'); p.setAttribute('pathLength', '100'); ring.append(p); b.ring = p;
      c.append(icon(paths), ring); b.append(c, el('span', 'ed-lb', label)); ui.adj.append(b);
    }
    ui.fil = el('div', 'ed-row ed-fils'); ui.fb = {};
    for (const f of FILTERS) {
      const b = ui.fb[f.id] = btn('ed-fil', '', () => pickFilter(s, f.id)); b.cv = canvas(112, 112); b.cv.className = 'ed-th';
      b.append(b.cv, el('span', 'ed-lb', f.name)); ui.fil.append(b);
    }
    ui.crop = el('div', 'ed-crop');
    const tools = el('div', 'ed-turn'), T = (label, paths, fn) => { const b = btn('ed-tb', '', fn); b.append(icon(paths), el('span', '', label)); tools.append(b); };
    T('회전', ['M4 11.5a8 8 0 1 1 2.3 6.2M4 6v5.5h5.5'], () => rotate(s));
    T('좌우 뒤집기', ['M12 3v18M9 7L3.5 17H9zM15 7l5.5 10H15z'], () => flip(s, 0));
    T('위아래 뒤집기', ['M3 12h18M7 9L17 3.5V9zM7 15l10 5.5V15z'], () => flip(s, 1));
    ui.chips = el('div', 'ed-row ed-chips'); ui.cb = {};
    for (const [id, label] of RATIOS) { const b = ui.cb[id] = btn('ed-chip', '', () => setRatio(s, id)); b.append(el('span', '', label)); ui.chips.append(b); }
    ui.crop.append(ui.chips, tools);
    pan.append(ui.rbox, ui.adj, ui.fil, ui.crop);

    const tabs = el('div', 'ed-tabs'); ui.tabs = {};
    for (const [id, label, paths] of [['adj', '조절', ['M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4M9 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4']],
      ['fil', '필터', ['M12 4a4.8 4.8 0 1 0 0 9.6a4.8 4.8 0 1 0 0-9.6M8.3 10.2a4.8 4.8 0 1 0 0 9.6a4.8 4.8 0 1 0 0-9.6M15.7 10.2a4.8 4.8 0 1 0 0 9.6a4.8 4.8 0 1 0 0-9.6']],
      ['crop', '자르기', ['M7 2.5V17h14.5M2.5 7H17v14.5']]]) {
      const b = ui.tabs[id] = btn('ed-tab', '', () => setTab(s, id, true)); b.append(icon(paths), el('span', '', label)); tabs.append(b);
    }
    ui.ask = el('div', 'ed-ask'); ui.ask.hidden = true;
    root.append(top, ui.stage, pan, tabs, ui.ask);
    // 화면 길게 눌러 뜨는 메뉴·두 손가락 화면 확대가 편집을 방해하지 않게
    for (const t of ['contextmenu', 'gesturestart']) root.addEventListener(t, e => e.preventDefault(), { ...on, passive: false });
    // 끌기를 브라우저가 화면 넘기기로 착각하면 바로 다음 두드림을 삼켜 버린다
    for (const e of [ui.stage, ui.rbox]) e.addEventListener('touchstart', x => { if (x.cancelable) x.preventDefault(); }, { ...on, passive: false });
    document.body.append(root);
  }

  function ask(s, text, sub, buttons) {
    const box = el('div', 'ed-box'); s.ui.ask.replaceChildren(box); s.ui.ask.hidden = false;
    box.append(el('p', 'ed-q', text)); if (sub) box.append(el('p', 'ed-s', sub));
    for (const [label, cls, fn] of buttons) box.append(btn('ed-abtn ' + cls, label, () => { s.ui.ask.hidden = true; fn(); }));
    return box;
  }
  const fail = s => { s.ui.wait.hidden = true; ask(s, '이 사진은 열 수 없어요.', '파일이 상했거나 편집할 수 없는 종류예요.', [['닫기', '', () => finish(s, null)]]); };

  /* ---------- 상태와 되돌리기 ---------- */
  const keyOf = st => JSON.stringify([st.adj, st.fil, st.fil ? st.amt : 0, st.d, st.ang, [st.box.x, st.box.y, st.box.w, st.box.h].map(n => Math.round(n * 100) / 100 + 0)]);
  const changed = s => !!s.ready && keyOf(s.st) !== s.first;
  function commit(s) {
    const j = JSON.stringify(s.st);
    if (j !== s.hist[s.hi]) { s.hist.length = s.hi + 1; s.hist.push(j); if (s.hist.length > 80) s.hist.shift(); s.hi = s.hist.length - 1; }
    sync(s);
  }
  function step(s, d) {
    if (!s.ready || !s.hist[s.hi + d]) return;
    settle(s); s.hi += d; s.st = JSON.parse(s.hist[s.hi]); s.z = { k: 1, x: 0, y: 0 };
    view(s, true); sync(s);
  }
  function reset(s) {
    if (!changed(s)) return;
    settle(s); s.st = { ...JSON.parse(s.hist[0]) };
    if (keyOf(s.st) !== s.first) s.st = { ...JSON.parse(JSON.stringify(NEUTRAL)), d: [1, 0, 0, 1], ang: 0, box: { x: 0, y: 0, w: s.W, h: s.H }, ratio: 'free' }; // 기록이 길어 처음 것이 밀려난 경우
    s.z = { k: 1, x: 0, y: 0 }; view(s, true); commit(s);
  }
  function cancel(s) {
    if (!changed(s)) return finish(s, null);
    ask(s, '바꾼 내용을 버릴까요?', '원래 사진은 그대로 남아 있어요.', [['버리기', 'ed-red', () => finish(s, null)], ['계속 편집하기', '', () => {}]]);
  }
  async function done(s) {
    if (!s.ready || s.busy) return;
    if (!changed(s)) return finish(s, null);
    settle(s); s.busy = true;
    let stop = false; const st = JSON.parse(JSON.stringify(s.st)), halt = () => stop || s.dead;
    const box = ask(s, '사진을 만드는 중이에요', '', [['그만두기', '', () => { stop = true; }]]), bar = el('div', 'ed-bar'), fill = el('i'); bar.append(fill); box.children[0].after(bar);
    const o = { stop: halt, onProgress: p => { if (!s.dead) fill.style.width = Math.round(p * 95) + '%'; }, track: f => { s.jobs.push(f); } };
    try {
      await nap(); await nap();
      if (halt()) throw STOP;
      let r;
      try { r = await render(s.img, s.W, s.H, st, s.auto, s.map, { ...o, cpu: s.R.kind === 'cpu' }); }
      catch (e) { if (halt() || s.R.kind === 'cpu') throw e; r = await render(s.img, s.W, s.H, st, s.auto, s.map, { ...o, cpu: true }); } // 그래픽칩이 실패하면 느려도 확실한 방법으로
      finish(s, r);
    } catch (e) {
      if (s.dead) return;
      s.busy = false; s.jobs.length = 0;
      if (e === STOP) s.ui.ask.hidden = true;
      else ask(s, '사진을 만들지 못했어요.', '다른 앱을 닫고 다시 해 보세요. 바꾼 내용은 그대로 있어요.', [['확인', '', () => {}]]);
    }
  }

  /* ---------- 보이는 자리 ---------- */
  const fitView = (s, c) => {
    const w = s.ui.stage.clientWidth, h = s.ui.stage.clientHeight, p = s.tab === 'crop' ? 26 : 0;
    return { s: Math.max(1e-4, Math.min((w - 2 * p) / c.w, (h - 2 * p) / c.h)), x: c.x, y: c.y, f: 0, o: s.tab === 'crop' ? .3 : 0 };
  };
  function target(s) {
    const c = cropOf(s.st, s.W, s.H), v = fitView(s, c);
    if (s.tab !== 'crop' && s.z.k > 1) {
      v.s *= s.z.k;
      const mx = Math.max(0, c.w / 2 - s.ui.stage.clientWidth / 2 / v.s), my = Math.max(0, c.h / 2 - s.ui.stage.clientHeight / 2 / v.s);
      s.z.x = clamp(s.z.x, -mx, mx); s.z.y = clamp(s.z.y, -my, my); v.x += s.z.x; v.y += s.z.y;
    }
    return v;
  }
  const noFit = s => { clearTimeout(s.t.fit); s.t.fit = 0; };
  function view(s, anim, from) {
    noFit(s); const to = target(s);
    if (!anim || !s.v) { s.an = null; s.v = to; } else s.an = { from: from || { ...s.v }, to, t0: performance.now() };
    draw(s);
  }
  function settle(s) { noFit(s); if (s.ready) { s.an = null; s.v = target(s); } }

  function draw(s) { if (!s.raf && !s.dead && s.ready) s.raf = requestAnimationFrame(t => { s.raf = 0; if (!s.dead) paint(s, t); }); }
  // 화면에 보이는 부분이 원본의 어디인지
  function seen(s) {
    const b = bounds(mul(srcMat(s.st, s.W, s.H), viewMat(s.v, s.ui.stage.clientWidth / 2, s.ui.stage.clientHeight / 2)), s.ui.stage.clientWidth, s.ui.stage.clientHeight);
    const x = clamp(b[0], 0, s.W), y = clamp(b[1], 0, s.H); return [x, y, clamp(b[2], 0, s.W) - x, clamp(b[3], 0, s.H) - y];
  }
  const covers = (d, b) => d && b[0] >= d.x0 - .5 && b[1] >= d.y0 - .5 && b[0] + b[2] <= d.x0 + d.rw + .5 && b[1] + b[3] <= d.y0 + d.rh + .5;
  function paint(s, now) {
    if (s.an) {
      const t = clamp((Math.max(now, s.an.t0) - s.an.t0) / 260, 0, 1), e = 1 - Math.pow(1 - t, 3), a = s.an.from, b = s.an.to, l = (p, q) => p + (q - p) * e;
      s.v = { s: Math.exp(l(Math.log(a.s), Math.log(b.s))), x: l(a.x, b.x), y: l(a.y, b.y), f: l(a.f, b.f), o: l(a.o, b.o) };
      if (t >= 1) { s.an = null; s.v = b; }
    }
    const cw = s.ui.stage.clientWidth, ch = s.ui.stage.clientHeight;
    if (!cw || !ch) return;
    let r = Math.min(window.devicePixelRatio || 1, 3); r = Math.min(r, Math.sqrt((s.R.kind === 'gpu' ? 2200000 : s.rest ? 700000 : 130000) / (cw * ch)));
    const w = Math.max(1, Math.round(cw * r)), h = Math.max(1, Math.round(ch * r)), v = { ...s.v, s: s.v.s * r };
    const b = seen(s), d = !s.an && covers(s.det, b) ? s.det : s.base, c = cropOf(s.st, s.W, s.H), P = viewMat(v, w / 2, h / 2);
    const A = mul([d.qx, 0, -d.x0 * d.qx, 0, d.qy, -d.y0 * d.qy], mul(srcMat(s.st, s.W, s.H), P));
    const o = s.tab === 'crop' && s.mode ? Math.max(v.o, .5) : v.o; // 손을 대고 있을 때는 바깥도 더 잘 보이게
    const pk = pack(s.orig ? { ...NEUTRAL } : s.st, s.auto);
    try {
      s.R.draw(d, { A, C: mul([1 / c.w, 0, .5 - c.x / c.w, 0, 1 / c.h, .5 - c.y / c.h], P), cs: [c.w * v.s, c.h * v.s], mode: 0, out: o, px: d.qx / v.s, exact: true }, pk, w, h);
    } catch (e) { s.lost = 3; renderer(s); draw(s); return; }
    frame(s, c, cw, ch);
    if (s.an) return draw(s);
    if (s.R.kind === 'cpu') { // 예비 계산은 느리니 움직일 때는 거칠게, 멈추면 곱게
      if (!s.rest) { clearTimeout(s.t.rest); s.t.rest = setTimeout(() => { s.rest = true; draw(s); }, 180); } else s.rest = false;
    }
    clearTimeout(s.t.det); s.t.det = setTimeout(() => detail(s), 260);
  }
  function frame(s, c, cw, ch) {
    const f = s.ui.frame, on = s.tab === 'crop' && !s.v.f; f.hidden = !on;
    if (!on) return;
    f.style.left = (c.x - c.w / 2 - s.v.x) * s.v.s + cw / 2 + 'px'; f.style.top = (c.y - c.h / 2 - s.v.y) * s.v.s + ch / 2 + 'px';
    f.style.width = c.w * s.v.s + 'px'; f.style.height = c.h * s.v.s + 'px';
    f.classList.toggle('ed-act', !!s.mode || !!s.turning); f.classList.toggle('ed-fine', !!s.turning);
  }
  // 많이 잘랐거나 확대했을 때, 보이는 부분만 원본에서 다시 가져와 또렷하게 한다
  function detail(s) {
    if (s.dead || !s.ready || s.busy || s.ptr.size || s.an) return;
    const b = seen(s), dpr = Math.min(window.devicePixelRatio || 1, 3), need = Math.min(1, s.v.s * dpr);
    if (b[2] < 1 || b[3] < 1 || s.base.qx >= need * .85) return;
    const e = Math.max(b[2], b[3]) * .08 + 8, x = Math.floor(Math.max(0, b[0] - e)), y = Math.floor(Math.max(0, b[1] - e));
    const w = Math.min(s.W, Math.ceil(b[0] + b[2] + e)) - x, h = Math.min(s.H, Math.ceil(b[1] + b[3] + e)) - y, q = Math.min(need, PREV / Math.max(w, h));
    if (q <= s.base.qx * 1.1 || covers(s.det, b) && s.det.qx >= q * .85) return;
    const p = pre(s, x, y, w, h, q); s.R.free(s.det); s.det = s.R.src(p.c, p.m); drop(p.c); draw(s);
  }

  /* ---------- 탭 · 도구 · 필터 ---------- */
  function setTab(s, id, anim) {
    if (!s.ready || s.busy) return;
    s.tab = id; s.z = { k: 1, x: 0, y: 0 };
    for (const k in s.ui.tabs) { s.ui.tabs[k].classList.toggle('on', k === id); s.ui.tabs[k].setAttribute('aria-pressed', k === id); }
    s.ui.adj.hidden = id !== 'adj'; s.ui.fil.hidden = id !== 'fil'; s.ui.crop.hidden = id !== 'crop';
    sync(s); view(s, anim);
    const pick = id === 'adj' ? s.ui.tb[s.tool] : id === 'fil' ? s.ui.fb[s.st.fil] : s.ui.cb[s.st.ratio];
    middle(pick, false);
  }
  const middle = (b, smoothly) => { const r = b.parentNode; r.scrollTo({ left: b.offsetLeft - (r.clientWidth - b.offsetWidth) / 2, behavior: smoothly ? 'smooth' : 'auto' }); };
  function pickTool(s, id) {
    if (!s.ready) return;
    if (id === 'auto' && (s.tool === 'auto' || !s.st.adj.auto)) { s.st.adj.auto = s.st.adj.auto ? 0 : 100; draw(s); } // 자동은 누르면 켜지고 다시 누르면 꺼진다
    s.tool = id; commit(s); middle(s.ui.tb[id], true);
  }
  function pickFilter(s, id) { if (!s.ready) return; if (s.st.fil !== id) { s.st.fil = id; s.st.amt = 100; } commit(s); draw(s); middle(s.ui.fb[id], true); }

  function sync(s) {
    const { ui, st } = s, ch = changed(s);
    ui.undo.disabled = !s.hi; ui.redo.disabled = s.hi >= s.hist.length - 1; ui.reset.disabled = !ch; ui.done.classList.toggle('on', ch);
    for (const [id] of TOOLS) {
      const b = ui.tb[id], v = st.adj[id], p = Math.abs(v);
      b.classList.toggle('on', s.tool === id); b.classList.toggle('ed-set', v !== 0); b.setAttribute('aria-pressed', s.tool === id);
      b.ring.setAttribute('d', v < 0 ? 'M24 2a22 22 0 0 0 0 44a22 22 0 0 0 0-44' : 'M24 2a22 22 0 0 1 0 44a22 22 0 0 1 0-44');
      b.ring.setAttribute('stroke-dasharray', `${p} 200`); b.ring.setAttribute('visibility', p ? 'visible' : 'hidden');
    }
    for (const f of FILTERS) { ui.fb[f.id].classList.toggle('on', st.fil === f.id); ui.fb[f.id].setAttribute('aria-pressed', st.fil === f.id); }
    for (const [id] of RATIOS) { ui.cb[id].classList.toggle('on', st.ratio === id); ui.cb[id].setAttribute('aria-pressed', st.ratio === id); }
    ruler(s); if (s.tab === 'fil') thumbs(s);
  }
  // 필터 작은 그림: 지금 조절값과 자른 모양이 그대로 들어간다. 한 번에 하나씩 그려 화면이 멈추지 않게 한다.
  function thumbs(s) {
    const k = JSON.stringify([s.st.adj, s.st.d, s.st.ang, s.st.box]); if (s.thk === k) return;
    s.thk = k; cancelAnimationFrame(s.traf); let i = 0; const st = JSON.parse(JSON.stringify(s.st));
    const one = () => {
      if (s.dead) return;
      const f = FILTERS[i++], cv = s.ui.fb[f.id].cv, n = cv.width, c = cropOf(st, s.W, s.H), q = n / Math.min(c.w, c.h), x = cv.getContext('2d'), im = x.createImageData(n, n), d = s.small;
      const P = viewMat({ s: q, x: c.x, y: c.y }, n / 2, n / 2), A = mul([d.qx, 0, 0, 0, d.qy, 0], mul(srcMat(st, s.W, s.H), P));
      cpuDraw(im.data, n, n, d, { A, C: mul([1 / c.w, 0, .5 - c.x / c.w, 0, 1 / c.h, .5 - c.y / c.h], P), cs: [n, n], mode: 0, out: 1, px: 0 }, pack({ ...st, fil: f.id, amt: 100 }, s.auto), s.map, s.W, s.H);
      x.putImageData(im, 0, 0);
      if (i < FILTERS.length) s.traf = requestAnimationFrame(one);
    };
    s.traf = requestAnimationFrame(one);
  }

  /* ---------- 눈금자 ---------- */
  function conf(s) {
    if (s.tab === 'crop') return { name: '기울기', min: -45, max: 45, def: 0, px: 9, tick: 1, big: 5, get: () => s.st.ang, set: v => { s.st.ang = Math.round(v * 10) / 10 + 0; }, show: v => (v > 0 ? '+' : '') + v.toFixed(1) + '°' };
    if (s.tab === 'fil') return { name: s.st.fil ? filterOf(s.st.fil).name : '필터를 골라 보세요', off: !s.st.fil, min: 0, max: 100, def: 100, px: 2.6, tick: 5, big: 25, get: () => s.st.amt, set: v => { s.st.amt = Math.round(v); }, show: v => String(v) };
    const t = TOOLS.find(x => x[0] === s.tool);
    return { name: t[1], min: t[2], max: 100, def: 0, px: 2.6, tick: 5, big: 25, get: () => s.st.adj[s.tool], set: v => { s.st.adj[s.tool] = Math.round(v) + 0; }, show: v => (v > 0 && t[2] ? '+' : '') + v };
  }
  function ruler(s) {
    if (!s.ready) return;
    const c = conf(s), cv = s.ui.rul, w = s.ui.rbox.clientWidth, h = 34, r = Math.min(window.devicePixelRatio || 1, 3), v = c.get();
    s.ui.vn.textContent = c.name; s.ui.vv.textContent = c.off ? '' : c.show(v); s.ui.vv.classList.toggle('ed-nz', v !== c.def || c.def !== 0);
    cv.classList.toggle('ed-off', !!c.off);
    cv.setAttribute('aria-label', c.name); cv.setAttribute('aria-valuemin', c.min); cv.setAttribute('aria-valuemax', c.max); cv.setAttribute('aria-valuenow', v);
    if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    const x = cv.getContext('2d'); x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, w, h);
    for (let i = Math.round(c.min / c.tick); i * c.tick <= c.max + 1e-6; i++) {
      const t = i * c.tick, X = w / 2 + (t - v) * c.px; if (X < 6 || X > w - 6) continue;
      const big = i % Math.round(c.big / c.tick) === 0, inn = !c.off && (t - 0) * (t - v) <= 0 && v !== 0;
      x.globalAlpha = Math.min(1, (w / 2 - Math.abs(X - w / 2)) / 60) * (big || inn ? 1 : .5); x.fillStyle = inn ? YEL : '#fff';
      x.fillRect(Math.round(X * r) / r - .5, big ? 14 : 18, 1, big ? 16 : 10);
    }
    const Z = w / 2 + (0 - v) * c.px; x.fillStyle = '#fff';
    if (Z > 6 && Z < w - 6) { x.globalAlpha = Math.min(1, (w / 2 - Math.abs(Z - w / 2)) / 60); x.beginPath(); x.arc(Z, 8, 2.2, 0, 7); x.fill(); }
    x.globalAlpha = 1; x.fillStyle = YEL; if (!c.off) x.fillRect(w / 2 - 1, 4, 2, 28);
  }
  function rulerPointers(s) {
    const box = s.ui.rbox, on = { signal: s.ac.signal }; let g = null, tap = 0;
    const put = v => { const c = conf(s); v = clamp(v, c.min, c.max); const b = c.get(); c.set(v); if (c.get() === b) return; if (s.tab === 'crop') view(s, false); else draw(s); ruler(s); };
    const end = e => {
      if (!g || e.pointerId !== g.id) return;
      const still = g.far < 6; g = null; s.turning = false;
      if (still && e.type === 'pointerup') { if (e.timeStamp - tap < 350) { put(conf(s).def); tap = 0; } else tap = e.timeStamp; } else tap = 0;
      commit(s); draw(s);
    };
    box.addEventListener('pointerdown', e => {
      if (!s.ready || s.busy || g || conf(s).off) return;
      settle(s); g = { id: e.pointerId, x: e.clientX, v: conf(s).get(), far: 0 }; s.turning = s.tab === 'crop'; try { box.setPointerCapture(e.pointerId); } catch (x) { /* 손을 이미 뗀 경우 */ } draw(s);
    }, on);
    box.addEventListener('pointermove', e => {
      if (!g || e.pointerId !== g.id) return;
      const c = conf(s), dx = e.clientX - g.x; g.far = Math.max(g.far, Math.abs(dx)); if (g.far < 3) return;
      let v = g.v - dx / c.px; if (Math.abs(v) * c.px < 6) v = 0; // 0 근처에서는 살짝 달라붙는다
      put(v);
    }, on);
    for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, end, on);
    s.ui.rul.addEventListener('keydown', e => {
      const k = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (!k || !s.ready || s.busy || conf(s).off) return;
      e.preventDefault(); const c = conf(s); put(c.get() + k * (s.tab === 'crop' ? .5 : 1)); commit(s);
    }, on);
  }

  /* ---------- 자르기 ---------- */
  function rotate(s) {
    if (!s.ready || s.busy) return;
    settle(s); const { st } = s, [a, b, c, d] = st.d, o = st.box, v = s.v;
    st.d = [c + 0, d + 0, -a + 0, -b + 0]; st.box = { x: o.y + 0, y: -o.x + 0, w: o.h, h: o.w }; st.ratio = SWAP[st.ratio] || st.ratio;
    // 방금 전 모습(90도 덜 돈 상태)에서 시작해 제자리로 돈다
    view(s, true, { ...v, x: v.y, y: -v.x, f: Math.PI / 2 }); commit(s);
  }
  function flip(s, vert) {
    if (!s.ready || s.busy) return;
    settle(s); const { st } = s, i = vert ? 2 : 0;
    st.d[i] = -st.d[i] + 0; st.d[i + 1] = -st.d[i + 1] + 0; st.ang = -st.ang + 0;
    if (vert) st.box.y = -st.box.y + 0; else st.box.x = -st.box.x + 0;
    view(s, false); commit(s);
  }
  const ratioOf = s => { const { st } = s; if (st.ratio === 'free') return 0; const [w, h] = st.ratio === 'orig' ? orient(st, s.W, s.H) : st.ratio.split(':').map(Number); return w / h; };
  function setRatio(s, id) {
    if (!s.ready || s.busy) return;
    settle(s); s.st.ratio = id; const r = ratioOf(s);
    if (r) { // 그 비율로 담을 수 있는 가장 큰 칸. 비율을 이것저것 눌러 봐도 점점 작아지지 않는다.
      const [OW, OH] = orient(s.st, s.W, s.H), k = cropOf(s.st, s.W, s.H), a = Math.abs(Math.sin(rad(s.st.ang))), c = Math.cos(rad(s.st.ang)), h = Math.min(OW / (r * c + a), OH / (r * a + c));
      s.st.box = { x: k.px, y: k.py, w: r * h, h }; const f = cropOf(s.st, s.W, s.H); s.st.box = { x: f.px, y: f.py, w: f.w, h: f.h };
    }
    view(s, true); commit(s); middle(s.ui.cb[id], true);
  }
  const inside = (s, r) => {
    const [OW, OH] = orient(s.st, s.W, s.H), c = Math.cos(rad(s.st.ang)), n = Math.sin(rad(s.st.ang)), e = 1e-6 * Math.max(OW, OH);
    for (const x of [r[0], r[2]]) for (const y of [r[1], r[3]]) if (Math.abs(c * x + n * y) > OW / 2 + e || Math.abs(-n * x + c * y) > OH / 2 + e) return false;
    return true;
  };
  // 지금 칸(a)에서 바라는 칸(b) 쪽으로, 사진 밖으로 나가지 않는 만큼만 간다
  const toward = (s, a, b) => { if (inside(s, b)) return b; let l = 0, h = 1; const m = t => a.map((x, i) => x + (b[i] - x) * t); for (let i = 0; i < 22; i++) { const t = (l + h) / 2; if (inside(s, m(t))) l = t; else h = t; } return m(l); };
  function dragHandle(s, g, dx, dy) {
    const { hx, hy, r0 } = g, [OW, OH] = orient(s.st, s.W, s.H), low = Math.max(60 / s.v.s, Math.max(OW, OH) * .03, 24), r = ratioOf(s);
    const mnW = Math.min(low, r0[2] - r0[0]), mnH = Math.min(low, r0[3] - r0[1]); let c = g.r;
    if (!r) {
      if (hx) { const t = [...c]; if (hx < 0) t[0] = Math.min(r0[0] + dx, r0[2] - mnW); else t[2] = Math.max(r0[2] + dx, r0[0] + mnW); c = toward(s, c, t); }
      if (hy) { const t = [...c]; if (hy < 0) t[1] = Math.min(r0[1] + dy, r0[3] - mnH); else t[3] = Math.max(r0[3] + dy, r0[1] + mnH); c = toward(s, c, t); }
    } else {
      const w0 = r0[2] - r0[0], h0 = r0[3] - r0[1], a = w0 + hx * dx, b = (h0 + hy * dy) * r;
      const w = Math.max(!hx ? b : !hy ? a : Math.abs(a - w0) > Math.abs(b - w0) ? a : b, Math.min(w0, Math.max(low, low * r))), h = w / r, mx = (r0[0] + r0[2]) / 2, my = (r0[1] + r0[3]) / 2;
      const x = hx < 0 ? r0[2] - w : hx > 0 ? r0[0] : mx - w / 2, y = hy < 0 ? r0[3] - h : hy > 0 ? r0[1] : my - h / 2;
      c = toward(s, c, [x, y, x + w, y + h]);
    }
    g.r = c; s.st.box = boxAt(s.st, (c[0] + c[2]) / 2, (c[1] + c[3]) / 2, c[2] - c[0], c[3] - c[1]);
  }
  // 손가락 가운데가 (x0,y0)→(x1,y1)로 가고 k배 벌어졌을 때. 좌표는 화면 가운데 기준.
  function moveZoom(s, x0, y0, x1, y1, k) {
    const v = s.v;
    if (s.tab === 'crop') {
      const c = cropOf(s.st, s.W, s.H), [OW, OH] = orient(s.st, s.W, s.H), low = Math.min(1, Math.max(OW, OH) * .03 / Math.min(c.w, c.h));
      const sa = Math.abs(Math.sin(rad(s.st.ang))), ca = Math.cos(rad(s.st.ang)), top = Math.min(OW / (c.w * ca + c.h * sa), OH / (c.w * sa + c.h * ca)), m = clamp(1 / k, low, Math.max(1, top));
      s.st.box = boxAt(s.st, c.x + x0 / v.s - x1 * m / v.s, c.y + y0 / v.s - y1 * m / v.s, c.w * m, c.h * m);
      const f = cropOf(s.st, s.W, s.H); s.st.box = { x: f.px, y: f.py, w: f.w, h: f.h };
    } else {
      const n = clamp(s.z.k * k, 1, 8), m = s.z.k / n; s.z.x += x0 / v.s - x1 * m / v.s; s.z.y += y0 / v.s - y1 * m / v.s; s.z.k = n;
      if (n === 1) s.z.x = s.z.y = 0;
    }
    view(s, false);
  }

  /* ---------- 사진 위의 손가락 ---------- */
  function stagePointers(s) {
    const st = s.ui.stage, on = { signal: s.ac.signal }; let g = null, last = null, tap = null;
    const pos = e => { const r = st.getBoundingClientRect(); return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }; };
    const mid = () => { const p = [...s.ptr.values()]; return p.length > 1 ? { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2, d: Math.max(20, Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y)) } : { ...p[0], d: 0 }; };
    const orig = v => { clearTimeout(s.t.hold); if (s.orig !== v) { s.orig = v; s.ui.badge.hidden = !v; draw(s); } };
    const grab = p => { // 어느 모서리·변을 잡았나
      const c = cropOf(s.st, s.W, s.H), w = c.w * s.v.s / 2, h = c.h * s.v.s / 2, x = (c.x - s.v.x) * s.v.s, y = (c.y - s.v.y) * s.v.s, X = p.x - x, Y = p.y - y, R = 26, ix = Math.min(R, w * .5), iy = Math.min(R, h * .5);
      const hit = (q, a, i) => q > -a - R && q < -a + i ? -1 : q < a + R && q > a - i ? 1 : 0;
      if (Math.abs(X) > w + R || Math.abs(Y) > h + R) return null;
      const hx = hit(X, w, ix), hy = hit(Y, h, iy); return hx || hy ? { hx, hy, p, r0: [c.x - c.w / 2, c.y - c.h / 2, c.x + c.w / 2, c.y + c.h / 2] } : null;
    };
    st.addEventListener('pointerdown', e => {
      if (!s.ready || s.busy || s.ptr.size > 1) return;
      e.preventDefault(); try { st.setPointerCapture(e.pointerId); } catch (x) { /* 손을 이미 뗀 경우 */ }
      const p = pos(e); s.ptr.set(e.pointerId, p);
      if (s.ptr.size === 1) {
        const wait = s.tab === 'crop' && s.t.fit && !s.an; // 막 칸을 놓은 직후 다시 잡으면 화면을 움직이지 않는다
        noFit(s); if (!wait) settle(s);
        g = null; s.mode = 'pan'; tap = { x: p.x, y: p.y, t: e.timeStamp, far: 0 };
        if (s.tab === 'crop') { g = grab(p); if (g) { g.r = g.r0; s.mode = 'handle'; } else settle(s); }
        else s.t.hold = setTimeout(() => orig(true), 160);
      } else { orig(false); tap = null; g = null; s.mode = 'pinch'; settle(s); }
      last = mid(); draw(s);
    }, on);
    st.addEventListener('pointermove', e => {
      if (!s.ptr.has(e.pointerId)) return;
      const p = pos(e); s.ptr.set(e.pointerId, p);
      if (tap) tap.far = Math.max(tap.far, Math.hypot(p.x - tap.x, p.y - tap.y));
      if (s.mode === 'handle' && g) { dragHandle(s, g, (p.x - g.p.x) / s.v.s, (p.y - g.p.y) / s.v.s); draw(s); return; }
      if (s.mode === 'pan' && s.tab !== 'crop') { if (s.z.k <= 1) return; if (!s.orig && tap && tap.far > 8) clearTimeout(s.t.hold); if (tap && tap.far < 4) { last = mid(); return; } }
      const m = mid(); moveZoom(s, last.x, last.y, m.x, m.y, last.d && m.d ? m.d / last.d : 1); last = m;
    }, on);
    const up = e => {
      if (!s.ptr.delete(e.pointerId)) return;
      const was = s.orig; orig(false);
      if (s.ptr.size) { s.mode = 'pan'; last = mid(); draw(s); return; }
      const h = s.mode === 'handle'; s.mode = ''; g = null;
      if (s.tab === 'crop') { if (h) { noFit(s); s.t.fit = setTimeout(() => { s.t.fit = 0; if (!s.dead) view(s, true); }, 350); } commit(s); }
      else if (tap && tap.far < 8 && !was && e.type === 'pointerup') { // 두 번 두드리면 크게/원래대로
        if (s.tapAt && e.timeStamp - s.tapAt < 320) {
          s.tapAt = 0; const f = s.v.s;
          s.z = s.z.k > 1 ? { k: 1, x: 0, y: 0 } : { k: 2.5, x: tap.x / f * .6, y: tap.y / f * .6 }; view(s, true);
        } else s.tapAt = e.timeStamp;
      }
      draw(s);
    };
    for (const t of ['pointerup', 'pointercancel']) st.addEventListener(t, up, on);
  }

  /* 하던 편집(바꾼 것이 없으면 null). 앱을 나가도 이어서 할 수 있게 밖에서 저장해 둔다. */
  const state = () => cur && changed(cur) ? { W: cur.W, H: cur.H, st: cur.st } : null;
  return { open, close, auto, look, fix, state };
})();
