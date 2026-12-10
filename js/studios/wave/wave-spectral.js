/**
 * Flexatone — studios/wave/wave-spectral.js
 * Layer 2 (studios, pure): a Fourier (pseudo-spectral) solver for the stiff pattern equations of the Wave Studio.
 * The linear part of the equation is solved exactly in Fourier space, the nonlinear part with a second-order
 * exponential Runge–Kutta step (ETDRK2), so fourth derivatives cost no tiny time step.
 * 웨이브 스튜디오의 뻣뻣한 패턴 방정식용 푸리에(의사 스펙트럼) 풀이기. 선형 항은 푸리에 공간에서 정확히,
 * 비선형 항은 2차 지수 룽게–쿠타(ETDRK2)로 풀어, 4계 미분이 있어도 시간 간격을 잘게 쪼갤 필요가 없다.
 *
 *   û_t = L(k)·û + m(k)·FFT[f(u)]          L, m complex per mode; f evaluated in physical space
 *   a   = e^(L·dt)·û + dt·φ₁(L·dt)·N̂(u)
 *   û'  = a + dt·φ₂(L·dt)·(N̂(a) − N̂(u)),   φ₁(z) = (e^z − 1)/z,  φ₂(z) = (e^z − 1 − z)/z²
 *
 * Boundaries: the solver is periodic. The other ends are made by symmetry on a doubled string:
 * free = even mirror (no flux), fixed = odd mirror (u = 0 at the walls); absorbing is treated as free.
 * This is exact as long as the nonlinear term keeps the symmetry (odd powers do; the callers see to it).
 * 경계: 풀이기 자체는 주기. 나머지는 두 배 길이 줄 위의 대칭으로 만든다 (자유 = 짝 대칭, 고정 = 홀 대칭).
 *
 * The inner grid has a power-of-two number of points M (≥ the points of the period); input and output are
 * read by linear interpolation on the studio's own N-point grid. No imports beyond math helpers.
 */

/** In-place radix-2 FFT (length = power of two). inverse → divided by n. / 제자리 radix-2 FFT */
export function fftRadix2(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let s = 0; s < n; s += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = s + k;
        const b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** φ₁(z) and φ₂(z) for complex z = x + iy → [φ₁r, φ₁i, φ₂r, φ₂i]. Taylor series near 0. / 복소 φ 함수 */
export function etdPhi(x, y) {
  const m2 = x * x + y * y;
  if (m2 < 1e-4) {
    // φ₁ = 1 + z/2 + z²/6 + z³/24 + z⁴/120,  φ₂ = 1/2 + z/6 + z²/24 + z³/120 + z⁴/720
    const z2r = x * x - y * y, z2i = 2 * x * y;
    const z3r = z2r * x - z2i * y, z3i = z2r * y + z2i * x;
    const z4r = z3r * x - z3i * y, z4i = z3r * y + z3i * x;
    return [
      1 + x / 2 + z2r / 6 + z3r / 24 + z4r / 120, y / 2 + z2i / 6 + z3i / 24 + z4i / 120,
      0.5 + x / 6 + z2r / 24 + z3r / 120 + z4r / 720, y / 6 + z2i / 24 + z3i / 120 + z4i / 720,
    ];
  }
  const ex = Math.exp(Math.min(x, 700));
  const er = ex * Math.cos(y) - 1; // e^z − 1
  const ei = ex * Math.sin(y);
  const p1r = (er * x + ei * y) / m2; // (e^z − 1)/z
  const p1i = (ei * x - er * y) / m2;
  const nr = er - x; // e^z − 1 − z
  const ni = ei - y;
  const qr = (nr * x + ni * y) / m2; // …/z
  const qi = (ni * x - nr * y) / m2;
  return [p1r, p1i, (qr * x + qi * y) / m2, (qi * x - qr * y) / m2];
}

/**
 * @param {{ N:number, dx:number, boundary?:string, re0:ArrayLike<number>, im0?:ArrayLike<number>, dtReq:number,
 *   lin:(k:number)=>[number, number], nonlin:(ur:Float64Array, ui:Float64Array, or:Float64Array, oi:Float64Array, sim:object)=>void,
 *   nlMul?:(k:number)=>[number, number], nlRate?:number, dealias?:boolean, forcePeriodic?:boolean }} cfg
 *   lin / nlMul: per-second multipliers of mode k [rad/st]; nlRate: the fastest rate of the nonlinear term [1/s]
 *   (it sets the number of sub-steps of one frame step dtReq).
 */
export function createSpectralSim(cfg) {
  const N = cfg.N;
  const dx = cfg.dx;
  const b = cfg.forcePeriodic ? 'periodic' : cfg.boundary || 'periodic';
  const periodic = b === 'periodic';
  const parity = periodic ? 0 : b === 'fixed' ? -1 : 1;
  const period = periodic ? N * dx : 2 * (N - 1) * dx;
  let M = 32;
  while (M < (periodic ? N : 2 * (N - 1))) M <<= 1;
  const h = period / M;
  const ur = new Float64Array(M), ui = new Float64Array(M); // physical field / 물리 공간
  const hr = new Float64Array(M), hi = new Float64Array(M); // its transform / 푸리에 공간
  const ar = new Float64Array(M), ai = new Float64Array(M);
  const n0r = new Float64Array(M), n0i = new Float64Array(M);
  const n1r = new Float64Array(M), n1i = new Float64Array(M);
  const tr = new Float64Array(M), ti = new Float64Array(M);

  /** Value of an N-point array at inner point j, by the symmetry of the boundary (sign = parity). / 내부 격자점 값 */
  function sampleAt(arr, j, par) {
    let s = (j * h) / dx;
    let sign = 1;
    if (periodic) {
      const i = Math.floor(s) % N;
      const f = s - Math.floor(s);
      return arr[i] + (arr[(i + 1) % N] - arr[i]) * f;
    }
    if (s > N - 1) { s = 2 * (N - 1) - s; sign = par; }
    if (s < 0) s = 0;
    const i = Math.min(N - 2, Math.floor(s));
    return sign * (arr[i] + (arr[i + 1] - arr[i]) * (s - i));
  }
  for (let j = 0; j < M; j++) {
    ur[j] = sampleAt(cfg.re0, j, parity);
    ui[j] = cfg.im0 ? sampleAt(cfg.im0, j, parity) : 0;
  }

  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const sub = Math.min(64, Math.max(1, Math.ceil((dtReq * (cfg.nlRate || 0)) / 0.25 - 1e-9)));
  const dt = dtReq / sub;
  // per-mode coefficients / 모드별 계수
  const eR = new Float64Array(M), eI = new Float64Array(M);
  const f1R = new Float64Array(M), f1I = new Float64Array(M);
  const f2R = new Float64Array(M), f2I = new Float64Array(M);
  const mR = new Float64Array(M), mI = new Float64Array(M);
  for (let j = 0; j < M; j++) {
    const k = ((j <= M / 2 ? j : j - M) * 2 * Math.PI) / period;
    const [lr, li] = cfg.lin(k);
    const x = lr * dt;
    const y = li * dt;
    const ex = Math.exp(Math.min(x, 700));
    eR[j] = ex * Math.cos(y);
    eI[j] = ex * Math.sin(y);
    const ph = etdPhi(x, y);
    let mr = 1;
    let mi = 0;
    if (cfg.nlMul) [mr, mi] = cfg.nlMul(k);
    if (cfg.dealias && Math.abs(j <= M / 2 ? j : j - M) > M / 3) { mr = 0; mi = 0; }
    mR[j] = mr; mI[j] = mi;
    f1R[j] = dt * ph[0]; f1I[j] = dt * ph[1];
    f2R[j] = dt * ph[2]; f2I[j] = dt * ph[3];
  }

  const sim = {
    N, dx, M, h, dt, sub, period, parity,
    cfl: (dtReq * (cfg.nlRate || 0)) / sub,
    clamped: sub >= 64,
    t: 0,
    steps: 0,
    get re() { return ur; },
    get im() { return ui; },
    /** An N-point array on the inner grid, mirrored evenly (for potentials and other given profiles). / 주어진 프로파일 */
    profile(arr) {
      const out = new Float64Array(M);
      for (let j = 0; j < M; j++) out[j] = sampleAt(arr, j, 1);
      return out;
    },
    /** N̂(u) = m(k)·FFT[f(u)] into (or, oi). / 비선형 항의 변환 */
    _nl(xr, xi, or, oi) {
      cfg.nonlin(xr, xi, tr, ti, sim);
      fftRadix2(tr, ti);
      for (let j = 0; j < M; j++) {
        or[j] = tr[j] * mR[j] - ti[j] * mI[j];
        oi[j] = tr[j] * mI[j] + ti[j] * mR[j];
      }
    },
    step: null,
    /** Field at the studio's N grid points → (outRe, outIm). / N개 격자점의 값 */
    read(outR, outI) {
      for (let i = 0; i < N; i++) {
        const s = (i * dx) / h;
        const j = Math.floor(s) % M;
        const f = s - Math.floor(s);
        const j1 = (j + 1) % M;
        outR[i] = ur[j] + (ur[j1] - ur[j]) * f;
        if (outI) outI[i] = ui[j] + (ui[j1] - ui[j]) * f;
      }
    },
  };
  // one ETDRK2 step / ETDRK2 한 스텝
  sim.step = () => {
    hr.set(ur); hi.set(ui);
    fftRadix2(hr, hi);
    sim._nl(ur, ui, n0r, n0i);
    for (let j = 0; j < M; j++) {
      const xr = hr[j];
      const xi = hi[j];
      ar[j] = eR[j] * xr - eI[j] * xi + f1R[j] * n0r[j] - f1I[j] * n0i[j];
      ai[j] = eR[j] * xi + eI[j] * xr + f1R[j] * n0i[j] + f1I[j] * n0r[j];
    }
    hr.set(ar); hi.set(ai);
    fftRadix2(hr, hi, true); // a in physical space / 물리 공간의 a
    sim._nl(hr, hi, n1r, n1i);
    for (let j = 0; j < M; j++) {
      const dr = n1r[j] - n0r[j];
      const di = n1i[j] - n0i[j];
      ur[j] = ar[j] + f2R[j] * dr - f2I[j] * di;
      ui[j] = ai[j] + f2R[j] * di + f2I[j] * dr;
    }
    fftRadix2(ur, ui, true);
    sim.t += dt;
    sim.steps++;
  };
  return sim;
}

// ==========================================================================
// The four pattern media / 패턴 매질 네 가지
// ==========================================================================

/**
 * Swift–Hohenberg  u_t = ρ·[r·u − (1 + ℓ²∂ₓₓ)²·u − u³].  From noise, a pattern of ONE wavelength 2πℓ grows and
 * stays. |u| has a peak every half wavelength: `space` is that distance in semitones, so ℓ = space/π.
 * 스위프트–호헨버그: 노이즈에서 한 가지 파장의 무늬가 자라 머문다. `space` = 들리는 봉우리 사이 간격(반음).
 */
export function createSwiftHohenbergSim(cfg) {
  const ell = Math.max(0.05, cfg.space) / Math.PI;
  const rate = cfg.rate;
  const r = cfg.r;
  return createSpectralSim({
    N: cfg.N, dx: cfg.dx, boundary: cfg.boundary, re0: cfg.u0, dtReq: cfg.dtReq,
    lin: (k) => { const q = 1 - ell * ell * k * k; return [rate * (r - q * q), 0]; },
    nonlin: (ur, ui, or, oi) => { for (let j = 0; j < ur.length; j++) { or[j] = -rate * ur[j] * ur[j] * ur[j]; oi[j] = 0; } },
    nlRate: rate * (Math.abs(r) + 4),
  });
}

/**
 * Cahn–Hilliard  u_t = ρ·∂ₓₓ(u³ − u − ε²·u_xx).  A mixture separates into two phases (u ≈ ±1) and the domains
 * merge, ever more slowly; the mean of u never changes. Split for stability: the linear part carries −2k² − ε²k⁴
 * (all damping), the nonlinear part u³ − 3u.
 * 칸–힐리아드: 혼합물이 두 상으로 갈라지고 영역이 점점 느리게 합쳐진다. u의 평균은 보존.
 */
export function createCahnHilliardSim(cfg) {
  const eps = Math.max(0.05, cfg.eps);
  const rate = cfg.rate;
  return createSpectralSim({
    N: cfg.N, dx: cfg.dx, boundary: cfg.boundary === 'fixed' ? 'free' : cfg.boundary, re0: cfg.u0, dtReq: cfg.dtReq,
    lin: (k) => [-rate * (2 * k * k + eps * eps * k * k * k * k), 0],
    nonlin: (ur, ui, or, oi) => { for (let j = 0; j < ur.length; j++) { const u = ur[j] > 2 ? 2 : ur[j] < -2 ? -2 : ur[j]; or[j] = rate * (u * u * u - 3 * u); oi[j] = 0; } },
    nlMul: (k) => [-k * k, 0],
    nlRate: (rate * 3) / (eps * eps),
  });
}

/**
 * Kuramoto–Sivashinsky  u_t = ρ·[−u·u_ξ − u_ξξ − u_ξξξξ],  ξ = x/ℓ.  Long waves grow, short waves die, and the
 * nonlinear term moves energy between them: cells that drift, merge and split without end. Always periodic.
 * 구라모토–시바신스키: 긴 파는 자라고 짧은 파는 죽으며 비선형 항이 에너지를 옮긴다 — 끝없이 합쳐지고 갈라지는 세포. 항상 주기.
 */
export function createKsSim(cfg) {
  const ell = Math.max(0.05, cfg.scale);
  const rate = cfg.rate;
  return createSpectralSim({
    N: cfg.N, dx: cfg.dx, forcePeriodic: true, re0: cfg.u0, dtReq: cfg.dtReq, dealias: true,
    lin: (k) => { const q = k * ell; return [rate * (q * q - q * q * q * q), 0]; },
    nonlin: (ur, ui, or, oi) => { for (let j = 0; j < ur.length; j++) { const u = ur[j] > 12 ? 12 : ur[j] < -12 ? -12 : ur[j]; or[j] = 0.5 * rate * u * u; oi[j] = 0; } },
    nlMul: (k) => [0, -k * ell],
    nlRate: rate * 6,
  });
}

/**
 * Complex Ginzburg–Landau  A_t = ρ·[A + (1 + ib)·A_ξξ − (1 + ic)·|A|²·A],  ξ = x/ℓ.  The general equation of a
 * medium that has just started to oscillate. 1 + bc > 0: plane waves; 1 + bc < 0 (Benjamin–Feir): phase
 * turbulence, then defects where |A| falls to 0.
 * 복소 긴즈부르크–란다우: 막 진동하기 시작한 매질의 일반식. 1 + bc < 0이면 위상 난류, 더 가면 결함 난류.
 */
export function createCglSim(cfg) {
  const ell = Math.max(0.05, cfg.scale);
  const rate = cfg.rate;
  const b = cfg.b;
  const c = cfg.c;
  return createSpectralSim({
    N: cfg.N, dx: cfg.dx, boundary: cfg.boundary, re0: cfg.re0, im0: cfg.im0, dtReq: cfg.dtReq,
    lin: (k) => { const q2 = k * k * ell * ell; return [rate * (1 - q2), -rate * b * q2]; },
    nonlin: (ur, ui, or, oi) => {
      for (let j = 0; j < ur.length; j++) {
        const m = Math.min(16, ur[j] * ur[j] + ui[j] * ui[j]);
        or[j] = -rate * m * (ur[j] - c * ui[j]);
        oi[j] = -rate * m * (ui[j] + c * ur[j]);
      }
    },
    nlRate: rate * (1 + Math.abs(c)) * 2,
  });
}

/**
 * Nonlinear Schrödinger / Gross–Pitaevskii  i·ψ_t = −D·ψ_xx + V(x)·ψ − g·|ψ|²·ψ.  g > 0 (focusing): a level band
 * breaks into humps by itself, bright solitons, breathers, rogue waves. g < 0: dark notches in a band.
 * `gam` is an absorbing layer (rate per point). / 비선형 슈뢰딩거: g > 0이면 고른 띠가 스스로 덩어리로 갈라짐.
 */
export function createNlsSim(cfg) {
  const D = cfg.D;
  const g = cfg.g;
  let peak = 1e-9;
  for (let i = 0; i < cfg.N; i++) peak = Math.max(peak, cfg.re0[i] * cfg.re0[i] + cfg.im0[i] * cfg.im0[i]);
  let vAbs = 0;
  for (let i = 0; i < cfg.N; i++) vAbs = Math.max(vAbs, Math.abs(cfg.V[i]));
  let V = null;
  let gam = null;
  const cap = 16 * peak + 1;
  const sim = createSpectralSim({
    N: cfg.N, dx: cfg.dx, boundary: cfg.boundary, re0: cfg.re0, im0: cfg.im0, dtReq: cfg.dtReq,
    lin: (k) => [0, -D * k * k],
    // ψ_t ∋ −i·(V − g|ψ|²)·ψ − Γψ / 비선형 + 퍼텐셜 + 흡수층
    nonlin: (ur, ui, or, oi) => {
      for (let j = 0; j < ur.length; j++) {
        const w = V[j] - g * Math.min(cap, ur[j] * ur[j] + ui[j] * ui[j]);
        or[j] = w * ui[j] - gam[j] * ur[j];
        oi[j] = -w * ur[j] - gam[j] * ui[j];
      }
    },
    nlRate: vAbs + Math.abs(g) * 9 * peak + (cfg.gam ? 4 : 0),
  });
  V = sim.profile(cfg.V);
  gam = cfg.gam ? sim.profile(cfg.gam) : new Float64Array(sim.M);
  sim.norm = () => {
    let s = 0;
    for (let j = 0; j < sim.M; j++) s += sim.re[j] * sim.re[j] + sim.im[j] * sim.im[j];
    return (s * sim.h) / (sim.parity === 0 ? 1 : 2);
  };
  return sim;
}
