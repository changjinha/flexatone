/**
 * Flexatone — studios/wave/wave-media.js
 * Layer 2 (studios, pure): more media for the Wave Studio that need no Fourier solver — spreading and reacting
 * fields (finite differences), peakons (particles) and the Dirac equation (an exact lattice walk).
 * 푸리에 풀이기가 필요 없는 매질: 퍼지고 반응하는 장(유한 차분), 피콘(입자), 디랙 방정식(정확한 격자 걸음).
 *
 *   allen    Allen–Cahn      u_t = ρ·(ε²·u_xx + u − u³)            two phases; small domains shrink and vanish
 *   fisher   Fisher–KPP      u_t = D·u_xx + r·u·(1 − u)            an invasion front of speed 2√(D·r)
 *   brus     Brusselator     u_t = Du·u_xx + a − (b + 1)u + u²v,  v_t = Dv·v_xx + b·u − u²v   Turing stripes / clocks
 *   porous   Porous medium   u_t = D·(uᵐ)_xx                       spreads at a finite speed with sharp edges
 *   camassa  Camassa–Holm    peakons u = Σ pᵢ·e^(−|x − qᵢ|/α)       peaked solitons; height = speed
 *   dirac    Dirac (1 + 1)   i·ψ_t = −i·c·σ·ψ_x + μ·σ'·ψ + V·ψ     two parts moving at ±c, mixed by the mass
 */

/**
 * Explicit reaction–diffusion for `nf` fields.  cfg.react(v, out, i) writes the reaction rates of cell i;
 * cfg.wall = values held at both ends for a fixed boundary (null = hold the starting values).
 * free / absorbing = no flux, periodic = wrap. The frame step is split so that diffusion and reaction are stable.
 * nf개 장의 양해 반응–확산. 고정 경계는 벽 값을 유지, 자유·흡수 = 무유속, 주기 = 이어짐.
 */
export function createReactionSim(cfg) {
  const { N, dx, boundary } = cfg;
  const nf = cfg.fields.length;
  const D = cfg.D;
  const periodic = boundary === 'periodic';
  const fixed = boundary === 'fixed';
  let cur = cfg.fields.map((f) => Float64Array.from(f));
  let nxt = cfg.fields.map(() => new Float64Array(N));
  const wall = fixed ? (cfg.wall || cur.map((f) => [f[0], f[N - 1]])) : null;
  if (fixed) for (let q = 0; q < nf; q++) { const w = wall[q]; cur[q][0] = Array.isArray(w) ? w[0] : w; cur[q][N - 1] = Array.isArray(w) ? w[1] : w; }
  const dmax = Math.max(1e-12, ...D);
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const dtLimit = 1 / (dmax / (0.45 * dx * dx) + (cfg.reactRate || 0) / 0.2 + 1e-12);
  const sub = Math.max(1, Math.ceil(dtReq / dtLimit - 1e-9));
  const dt = dtReq / sub;
  const idx2 = 1 / (dx * dx);
  const v = new Float64Array(nf);
  const out = new Float64Array(nf);
  const lo = cfg.lo ?? -Infinity;
  const hi = cfg.hi ?? Infinity;
  const sim = {
    N, dx, dt, sub,
    cfl: dt / dtLimit,
    clamped: sub > 1,
    t: 0,
    steps: 0,
    field(q) { return cur[q]; },
    get u() { return cur[0]; },
    step() {
      for (let i = 0; i < N; i++) {
        const l = i > 0 ? i - 1 : periodic ? N - 1 : 1;
        const r = i < N - 1 ? i + 1 : periodic ? 0 : N - 2;
        for (let q = 0; q < nf; q++) v[q] = cur[q][i];
        cfg.react(v, out, i);
        for (let q = 0; q < nf; q++) {
          let x = v[q] + dt * (D[q] * (cur[q][l] - 2 * v[q] + cur[q][r]) * idx2 + out[q]);
          if (!(x >= lo)) x = lo; else if (x > hi) x = hi;
          nxt[q][i] = x;
        }
      }
      if (fixed) for (let q = 0; q < nf; q++) { const w = wall[q]; nxt[q][0] = Array.isArray(w) ? w[0] : w; nxt[q][N - 1] = Array.isArray(w) ? w[1] : w; }
      const tmp = cur; cur = nxt; nxt = tmp;
      sim.t += dt;
      sim.steps++;
    },
  };
  return sim;
}

/** Allen–Cahn: the starting end values are held when the ends are fixed. / 앨런–칸 */
export function createAllenCahnSim(cfg) {
  const rate = cfg.rate;
  return createReactionSim({
    N: cfg.N, dx: cfg.dx, boundary: cfg.boundary, dtReq: cfg.dtReq,
    fields: [cfg.u0], D: [rate * cfg.eps * cfg.eps], reactRate: 2 * rate, lo: -1.5, hi: 1.5,
    react: (v, out) => { out[0] = rate * (v[0] - v[0] * v[0] * v[0]); },
  });
}

/** Fisher–KPP: u = 0 at fixed ends. / 피셔–KPP */
export function createFisherSim(cfg) {
  const r = cfg.r;
  return createReactionSim({
    N: cfg.N, dx: cfg.dx, boundary: cfg.boundary, dtReq: cfg.dtReq,
    fields: [cfg.u0], D: [cfg.D], reactRate: r, lo: 0, hi: 1.5, wall: [0],
    react: (v, out) => { out[0] = r * v[0] * (1 - v[0]); },
  });
}

/** Front speed of Fisher–KPP [st/s]. / 침투 전선의 속도 */
export const fisherSpeed = (fk) => 2 * Math.sqrt(fk.D * fk.r);

/** Brusselator: rest state (a, b/a); Turing stripes above bT, a clock (Hopf) above bH. / 브뤼셀레이터 */
export function createBrusselatorSim(cfg) {
  const { a, b, rate } = cfg;
  return createReactionSim({
    N: cfg.N, dx: cfg.dx, boundary: cfg.boundary, dtReq: cfg.dtReq,
    fields: [cfg.u0, cfg.v0], D: [rate * cfg.Du, rate * cfg.Dv], reactRate: rate * (b + 1 + 4 * a * a), lo: 0, hi: 40 * (a + 1),
    wall: [a, b / a],
    react: (v, out) => {
      const uuv = v[0] * v[0] * v[1];
      out[0] = rate * (a - (b + 1) * v[0] + uuv);
      out[1] = rate * (b * v[0] - uuv);
    },
  });
}

/** Thresholds of the Brusselator and the wavelength of its stripes [st]. / 문턱값과 줄무늬 파장 */
export function brusselatorInfo(br) {
  const eta = Math.sqrt(br.Du / br.Dv);
  return { bTuring: (1 + br.a * eta) ** 2, bHopf: 1 + br.a * br.a, wavelength: 2 * Math.PI * Math.sqrt(Math.sqrt(br.Du * br.Dv) / br.a) };
}

/**
 * Porous medium  u_t = D·(uᵐ)_xx, u ≥ 0 (conservative flux form). Unlike heat, it spreads at a finite speed and
 * keeps a sharp edge. Fixed ends: u = 0; free / absorbing: no flux; periodic: wrap.
 * 다공질 매질: 열과 달리 유한한 속도로 퍼지고 가장자리가 날카롭다.
 */
export function createPorousSim(cfg) {
  const { N, dx, boundary } = cfg;
  const m = Math.max(1, cfg.m);
  const D = Math.max(1e-9, cfg.D);
  const periodic = boundary === 'periodic';
  const fixed = boundary === 'fixed';
  let u = Float64Array.from(cfg.u0, (x) => Math.abs(x));
  let un = new Float64Array(N);
  const w = new Float64Array(N);
  let peak = 1e-6;
  for (let i = 0; i < N; i++) peak = Math.max(peak, u[i]);
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const dtLimit = (0.4 * dx * dx) / (D * m * Math.pow(peak, m - 1)); // maximum principle: u never exceeds its first peak / 최대 원리
  const sub = Math.max(1, Math.ceil(dtReq / dtLimit - 1e-9));
  const dt = dtReq / sub;
  const k = (D * dt) / (dx * dx);
  const sim = {
    N, dx, dt, sub,
    cfl: dt / dtLimit,
    clamped: sub > 1,
    t: 0,
    steps: 0,
    get u() { return u; },
    mass() { let s = 0; for (let i = 0; i < N; i++) s += u[i]; return s * dx; },
    step() {
      for (let i = 0; i < N; i++) w[i] = Math.pow(u[i], m);
      for (let i = 0; i < N; i++) {
        const wl = i > 0 ? w[i - 1] : periodic ? w[N - 1] : w[i];
        const wr = i < N - 1 ? w[i + 1] : periodic ? w[0] : w[i];
        const x = u[i] + k * (wl - 2 * w[i] + wr);
        un[i] = x > 0 ? x : 0;
      }
      if (fixed) { un[0] = 0; un[N - 1] = 0; }
      const tmp = u; u = un; un = tmp;
      sim.t += dt;
      sim.steps++;
    },
  };
  return sim;
}

/**
 * Peakons of the Camassa–Holm equation  m_t + u·m_x + 2·m·u_x = 0,  m = u − α²·u_xx.
 * u(x, t) = Σ pᵢ·g(x − qᵢ),  q̇ᵢ = Σⱼ pⱼ·g(qᵢ − qⱼ),  ṗᵢ = −pᵢ·Σⱼ pⱼ·g′(qᵢ − qⱼ)   (exact; RK4)
 * g(d) = e^(−|d|/α) on the line, cosh((|d| − P/2)/α)/cosh(P/2α) on a ring of length P. A lone peakon of height p
 * moves at speed p; a tall one catches a low one and they trade heights. Heights are kept ≥ 0 (a peakon and an
 * antipeakon collide in a singularity).
 * 카마사–홈 방정식의 피콘(뾰족한 솔리톤): 높이 = 속도. 높은 것이 낮은 것을 따라잡아 높이를 주고받는다.
 * @param {{ alpha:number, period:number|null, q:number[], p:number[], dtReq:number }} cfg  period null = the line
 */
export function createPeakonSim(cfg) {
  const n = cfg.q.length;
  const al = Math.max(1e-3, cfg.alpha);
  const P = cfg.period;
  const ch = P ? Math.cosh(P / (2 * al)) : 1;
  const g = (d) => {
    if (!P) return Math.exp(-Math.abs(d) / al);
    const a = ((d % P) + P) % P;
    return Math.cosh((a - P / 2) / al) / ch;
  };
  const gp = (d) => { // g′(d); 0 at d = 0 / d = 0에서 0
    if (!P) return d === 0 ? 0 : (-Math.sign(d) / al) * Math.exp(-Math.abs(d) / al);
    const a = ((d % P) + P) % P;
    return a === 0 ? 0 : Math.sinh((a - P / 2) / al) / (al * ch);
  };
  const y = new Float64Array(2 * n); // q then p / q 다음에 p
  for (let i = 0; i < n; i++) { y[i] = cfg.q[i]; y[n + i] = Math.max(0, cfg.p[i]); }
  const k1 = new Float64Array(2 * n), k2 = new Float64Array(2 * n), k3 = new Float64Array(2 * n), k4 = new Float64Array(2 * n), tmp = new Float64Array(2 * n);
  const rhs = (s, out) => {
    for (let i = 0; i < n; i++) {
      let dq = 0;
      let dp = 0;
      for (let j = 0; j < n; j++) {
        const d = s[i] - s[j];
        dq += s[n + j] * g(d);
        if (j !== i) dp += s[n + j] * gp(d);
      }
      out[i] = dq;
      out[n + i] = -s[n + i] * dp;
    }
  };
  let pmax = 1e-6;
  for (let i = 0; i < n; i++) pmax = Math.max(pmax, y[n + i]);
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const sub = Math.max(1, Math.ceil((dtReq * pmax * Math.max(1, n)) / (0.1 * al) - 1e-9));
  const dt = dtReq / Math.min(sub, 200);
  const sim = {
    n, dt, sub: Math.min(sub, 200),
    cfl: (dt * pmax) / al,
    clamped: sub > 200,
    t: 0,
    steps: 0,
    get q() { return y.subarray(0, n); },
    get p() { return y.subarray(n); },
    step() {
      rhs(y, k1);
      for (let i = 0; i < 2 * n; i++) tmp[i] = y[i] + 0.5 * dt * k1[i];
      rhs(tmp, k2);
      for (let i = 0; i < 2 * n; i++) tmp[i] = y[i] + 0.5 * dt * k2[i];
      rhs(tmp, k3);
      for (let i = 0; i < 2 * n; i++) tmp[i] = y[i] + dt * k3[i];
      rhs(tmp, k4);
      for (let i = 0; i < 2 * n; i++) y[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      for (let i = 0; i < n; i++) if (!(y[n + i] >= 0)) y[n + i] = 0;
      sim.t += dt;
      sim.steps++;
    },
    /** u at position x. / 위치 x의 u */
    at(x) { let s = 0; for (let j = 0; j < n; j++) s += y[n + j] * g(x - y[j]); return s; },
  };
  return sim;
}

/**
 * Dirac equation in one dimension, in the basis of the two directions of travel:
 *   i·∂ₜψ₊ = −i·c·∂ₓψ₊ + μ·ψ₋ + V·ψ₊        ψ₊ runs up the axis at c
 *   i·∂ₜψ₋ = +i·c·∂ₓψ₋ + μ·ψ₊ + V·ψ₋        ψ₋ runs down at c
 * Solved as an exact walk: every step each part moves ONE inner cell (dt = h/c, no numerical dispersion), then
 * the two parts are mixed at each point by e^(−i·dt·(μσₓ + V)) — unitary. The inner grid is refined so that a
 * step is no longer than a frame. Ends: periodic; fixed / free = a wall that turns ψ₊ into ψ₋; absorbing = gone.
 * 1차원 디랙 방정식: 두 진행 방향 성분이 매 스텝 정확히 한 칸씩 이동하고, 질량 μ가 둘을 섞는다 (유니터리).
 */
export function createDiracSim(cfg) {
  const { N, dx, boundary } = cfg;
  const c = Math.max(1e-6, cfg.c);
  const mu = cfg.mu;
  const periodic = boundary === 'periodic';
  const absorbing = boundary === 'absorbing';
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const r = Math.min(16, Math.max(1, Math.ceil(dx / (c * dtReq) - 1e-9)));
  const M = periodic ? N * r : (N - 1) * r + 1;
  const h = dx / r;
  const dt = h / c;
  const up = (arr) => { // N-point array → inner grid / 내부 격자로
    const out = new Float64Array(M);
    for (let j = 0; j < M; j++) {
      const s = j / r;
      const i = Math.floor(s);
      const f = s - i;
      const a = arr[Math.min(N - 1, i)];
      const b = arr[periodic ? (i + 1) % N : Math.min(N - 1, i + 1)];
      out[j] = a + (b - a) * f;
    }
    return out;
  };
  let pr = up(cfg.plusRe), pi = up(cfg.plusIm), mr = up(cfg.minusRe), mi = up(cfg.minusIm);
  let pr2 = new Float64Array(M), pi2 = new Float64Array(M), mr2 = new Float64Array(M), mi2 = new Float64Array(M);
  const V = up(cfg.V);
  const cm = Math.cos(mu * dt);
  const sm = Math.sin(mu * dt);
  const cv = Float64Array.from(V, (x) => Math.cos(x * dt));
  const sv = Float64Array.from(V, (x) => -Math.sin(x * dt));
  const sim = {
    N, dx, M, h, dt, r,
    cfl: 1,
    clamped: false,
    t: 0,
    steps: 0,
    norm() { let s = 0; for (let j = 0; j < M; j++) s += pr[j] * pr[j] + pi[j] * pi[j] + mr[j] * mr[j] + mi[j] * mi[j]; return s * h; },
    step() {
      // move: ψ₊ one cell up, ψ₋ one cell down / 이동
      for (let j = 0; j < M; j++) {
        const jm = j > 0 ? j - 1 : periodic ? M - 1 : -1;
        const jp = j < M - 1 ? j + 1 : periodic ? 0 : -1;
        if (jm >= 0) { pr2[j] = pr[jm]; pi2[j] = pi[jm]; } else if (absorbing) { pr2[j] = 0; pi2[j] = 0; } else { pr2[j] = -mr[0]; pi2[j] = -mi[0]; }
        if (jp >= 0) { mr2[j] = mr[jp]; mi2[j] = mi[jp]; } else if (absorbing) { mr2[j] = 0; mi2[j] = 0; } else { mr2[j] = -pr[M - 1]; mi2[j] = -pi[M - 1]; }
      }
      // mix: (ψ₊, ψ₋) ← e^(−iV·dt)·[cos(μdt) − i·sin(μdt)·σₓ] / 섞기
      for (let j = 0; j < M; j++) {
        const ar = cm * pr2[j] + sm * mi2[j];
        const ai = cm * pi2[j] - sm * mr2[j];
        const br = cm * mr2[j] + sm * pi2[j];
        const bi = cm * mi2[j] - sm * pr2[j];
        pr[j] = cv[j] * ar - sv[j] * ai; pi[j] = cv[j] * ai + sv[j] * ar;
        mr[j] = cv[j] * br - sv[j] * bi; mi[j] = cv[j] * bi + sv[j] * br;
      }
      sim.t += dt;
      sim.steps++;
    },
    /** |ψ₊|² + |ψ₋|² at the N grid points (mean over the inner cells of each point). / 격자점별 밀도 */
    density(out) {
      const half = r >> 1;
      for (let i = 0; i < N; i++) {
        let s = 0;
        let n = 0;
        for (let d = -half; d <= half; d++) {
          let j = i * r + d;
          if (periodic) j = (j + M) % M; else if (j < 0 || j >= M) continue;
          s += pr[j] * pr[j] + pi[j] * pi[j] + mr[j] * mr[j] + mi[j] * mi[j];
          n++;
        }
        out[i] = s / n;
      }
      return out;
    },
  };
  return sim;
}
