/**
 * Flexatone — studios/wave/wave-extra.js
 * Layer 2 (studios, pure): the document groups and the frame loop of the media added in 0.135 — pattern
 * equations (wave-spectral.js), spreading / reacting fields, peakons and Dirac (wave-media.js) and the lattice
 * models (wave-models.js). wave-engine.js owns the document; it merges these groups and calls
 * simulateWaveExtra() for the equations listed in WAVE_EXTRA_EQS. No import from wave-engine.js (no cycle).
 * 0.135에서 추가된 매질의 문서 그룹과 프레임 루프. 문서는 wave-engine.js가 소유하고 여기 그룹을 합친다.
 */

import { clamp, roundTo, createSeededRandom } from '../../core/math-utils.js';
import { createSwiftHohenbergSim, createCahnHilliardSim, createKsSim, createCglSim, createNlsSim } from './wave-spectral.js';
import { createAllenCahnSim, createFisherSim, createBrusselatorSim, createPorousSim, createPeakonSim, createDiracSim } from './wave-media.js';
import { createChainSim, createKuramotoChainSim, createCmlSim, createEcaSim, createOsloSim } from './wave-models.js';

/** Equations simulated here. / 여기서 시뮬레이션하는 방정식 */
export const WAVE_EXTRA_EQS = Object.freeze(['camassa', 'fisher', 'porous', 'brus', 'allen', 'cahn', 'sh', 'ks', 'cgl', 'nls', 'dirac', 'toda', 'hertz', 'kuramoto', 'cml', 'eca', 'sandpile']);
export const isWaveExtraEq = (eq) => WAVE_EXTRA_EQS.includes(eq);

/** Ranges: group → key → [default, min, max, decimals]. One table for defaults, sanitize and the panel. / 범위 표 */
export const WAVE_EXTRA_RANGES = Object.freeze({
  // Pump: the wave speed² of the whole medium swings by ±depth at `hz` (parametric resonance) / 매질 전체의 c²를 흔듦
  pump: { depth: [0, 0, 0.9, 3], hz: [1, 0.05, 20, 3] },
  // Kirchhoff string: tension grows with the stretch, c² × (1 + beta·∫u_x²dx) / 늘어난 만큼 장력 증가
  kir: { beta: [2, 0, 20, 3] },
  // Two coupled strings: how fast they trade energy [rad/s] / 두 현이 에너지를 주고받는 빠르기
  cp: { k: [2, 0, 20, 3] },
  // Nonlinear Schrödinger: g > 0 focusing, < 0 defocusing; bg = a level background / 비선형 세기, 배경 높이
  nls: { g: [1.5, -8, 8, 3], bg: [0, 0, 1, 3] },
  // Dirac: c [st/s], mu = rest energy m·c² [rad/s] / 광속, 정지 에너지
  dirac: { c: [12, 0.5, 60, 3], mu: [2, 0, 40, 3] },
  // Swift–Hohenberg: r = how far past the onset, space = distance between heard peaks [st], rate [1/s]
  sh: { r: [0.3, -0.5, 1.5, 3], space: [3, 0.5, 24, 3], rate: [2, 0.1, 40, 3] },
  // Phase separation (Allen–Cahn, Cahn–Hilliard): eps = wall width [st], rate [1/s], mean = starting mixture
  ps: { eps: [0.7, 0.2, 6, 3], rate: [4, 0.1, 80, 3], mean: [0, -0.9, 0.9, 3] },
  // Kuramoto–Sivashinsky: scale ℓ [st] (cells ≈ 8.9·ℓ wide), rate [1/s]
  ks: { scale: [0.8, 0.2, 6, 3], rate: [4, 0.1, 60, 3] },
  // Complex Ginzburg–Landau: b (dispersion), c (nonlinear frequency shift), scale ℓ [st], rate [1/s]
  cgl: { b: [2, -4, 4, 3], c: [-1.2, -4, 4, 3], scale: [1, 0.2, 8, 3], rate: [2, 0.1, 40, 3] },
  // Camassa–Holm peakons: alpha = width [st], v = speed of a peakon of height 1 [st/s]
  cam: { alpha: [1.5, 0.2, 12, 3], v: [8, 0.5, 60, 3] },
  // Fisher–KPP: D [st²/s], r = growth rate [1/s]
  fk: { D: [2, 0.02, 80, 3], r: [2, 0.05, 40, 3] },
  // Brusselator: a, b (feeds), Du, Dv [st²], rate [1/s]
  br: { a: [2, 0.5, 5, 3], b: [3.5, 0.5, 12, 3], Du: [1, 0.05, 20, 3], Dv: [8, 0.05, 80, 3], rate: [1, 0.05, 20, 3] },
  // Porous medium: D [st²/s at u = 1], m = exponent
  pm: { D: [20, 0.1, 400, 3], m: [2, 1, 6, 2] },
  // Toda chain: rate = chain time units per second (a small wave crosses one mass per unit), kick = strength of a push
  td: { rate: [12, 0.5, 200, 3], kick: [2, 0.05, 6, 3] },
  // Hertz chain: the same, pre = how hard the beads are pressed together at rest (0 = just touching)
  hc: { rate: [20, 0.5, 200, 3], kick: [1, 0.05, 6, 3], pre: [0, 0, 2, 3] },
  // Kuramoto chain: K coupling [1/s], w0 = middle rate [Hz], spread = random part [Hz], grad = slope across the range [Hz]
  ku: { K: [1.5, 0, 40, 3], w0: [1, 0, 12, 3], spread: [0.3, 0, 6, 3], grad: [2, -12, 12, 3] },
  // Coupled map lattice: r of the logistic map, eps = coupling, rate = steps per second
  cm: { r: [3.8, 2.8, 4, 4], eps: [0.3, 0, 1, 3], rate: [8, 0.5, 60, 3] },
  // Cellular automaton: Wolfram rule number, steps per second
  ca: { rule: [30, 0, 255, 0], rate: [8, 0.5, 60, 3] },
  // Sandpile: ticks per second (a tick = one sweep of an avalanche, or one new grain)
  sp: { rate: [60, 2, 400, 3] },
});

/** Default values of every group. / 그룹별 기본값 */
export function createWaveExtraDefaults() {
  const out = {};
  for (const [g, keys] of Object.entries(WAVE_EXTRA_RANGES)) {
    out[g] = {};
    for (const [k, r] of Object.entries(keys)) out[g][k] = r[0];
  }
  return out;
}

/** Clamp every group of a raw document (missing → default). / 정규화 */
export function sanitizeWaveExtra(s) {
  const out = {};
  for (const [g, keys] of Object.entries(WAVE_EXTRA_RANGES)) {
    const src = s && typeof s[g] === 'object' && s[g] ? s[g] : {};
    out[g] = {};
    for (const [k, [d, lo, hi, dec]] of Object.entries(keys)) {
      const n = Number(src[k]);
      out[g][k] = roundTo(Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d, dec);
    }
  }
  return out;
}

/** The groups as one object (for the bake signature). / 베이킹 시그니처용 */
export function waveExtraPhysics(p) {
  const out = {};
  for (const g of Object.keys(WAVE_EXTRA_RANGES)) out[g] = p[g];
  return out;
}

/** Bloch period of a tilted lattice [s]: T = 2π/(F·a). / 기울어진 격자의 블로흐 주기 */
export const blochPeriod = (qm) => (2 * Math.PI) / Math.max(1e-9, Math.abs(qm.F) * qm.a);

/** Width [st] of the bright NLS soliton of height a (ψ = a·sech(x/w)). / 밝은 솔리톤의 폭 */
export const nlsSolitonWidth = (D, g, a = 1) => Math.sqrt((2 * D) / Math.max(1e-9, Math.abs(g))) / Math.max(1e-9, Math.abs(a));

/** Mode of a uniform string that a pump of `hz` drives (pump at twice the mode's own rate): n = hz·L/c. / 펌프가 키우는 모드 */
export const pumpMode = (hz, L, c) => (hz * L) / Math.max(1e-9, c);

/**
 * Run one of WAVE_EXTRA_EQS and fill the frame matrices.
 * @param {object} p   normalized document
 * @param {{ N:number, dx:number, frames:number, dtau:number, U:Float32Array, W:Float32Array, sum:Float64Array,
 *   shapes:Array<{ f:Float64Array, vel:number, it:object }>, V:Float64Array, psi0:{ re:Float64Array, im:Float64Array } }} env
 *   sum = Σ shapes; dtau = model seconds per frame
 * @returns {{ cfl:number, dt:number, steps:number, clamped:boolean, uMax:number, wMax:number, finite:boolean }}
 */
export function simulateWaveExtra(p, env) {
  const { N, dx, frames, dtau, U, W, sum } = env;
  const L = (N - 1) * dx;
  const rng = createSeededRandom((p.seed ^ 0x6a09e667) >>> 0);
  const noise = (amp) => Float64Array.from({ length: N }, () => amp * (2 * rng() - 1));
  let uMax = 1e-12;
  let wMax = 1e-12;
  let finite = true;
  const put = (j, val, w) => {
    if (!(val === val) || !(w === w) || !Number.isFinite(val) || !Number.isFinite(w)) { finite = false; return; }
    U[j] = val;
    W[j] = w;
    const av = val < 0 ? -val : val;
    if (av > uMax) uMax = av;
    if (w > wMax) wMax = w;
  };
  const b = p.boundary;
  let sim;
  const info = () => ({ cfl: sim.cfl ?? 1, dt: sim.dt ?? dtau, steps: sim.steps || 0, clamped: !!sim.clamped, uMax, wMax, finite });
  /** Frame loop of a field simulation with sub-steps. / 서브스텝이 있는 장 시뮬레이션의 프레임 루프 */
  const run = (write) => {
    for (let f = 0; f < frames && finite; f++) {
      if (f > 0) for (let s = 0; s < sim.sub; s++) sim.step();
      write(f * N, f);
    }
  };
  /** Frame loop of a model that counts its own time (units per second = rate). / 자기 시간을 세는 모델의 프레임 루프 */
  const runTo = (rate, tick, write) => {
    for (let f = 0; f < frames && finite; f++) {
      const target = f * dtau * rate;
      while (sim.t < target - 1e-9) tick();
      write(f * N, f);
    }
  };
  const re = new Float64Array(N);
  const im = new Float64Array(N);

  switch (p.eq) {
    case 'sh': {
      const n0 = noise(0.001); // faint, so that a pattern started by an item can spread as a front first / 항목에서 시작한 무늬가 먼저 번지도록 희미하게
      sim = createSwiftHohenbergSim({ N, dx, boundary: b, r: p.sh.r, space: p.sh.space, rate: p.sh.rate, dtReq: dtau, u0: Float64Array.from(sum, (x, i) => 0.3 * x + n0[i]) });
      run((row) => { sim.read(re, null); for (let i = 0; i < N; i++) put(row + i, re[i], re[i] * re[i]); });
      break;
    }
    case 'cahn':
    case 'allen': {
      const n0 = noise(0.03);
      const u0 = Float64Array.from(sum, (x, i) => clamp(p.ps.mean + x + n0[i], -1.2, 1.2));
      if (p.eq === 'cahn') {
        sim = createCahnHilliardSim({ N, dx, boundary: b, eps: p.ps.eps, rate: p.ps.rate, dtReq: dtau, u0 });
        run((row) => { sim.read(re, null); for (let i = 0; i < N; i++) { const v = 0.5 * (clamp(re[i], -1.5, 1.5) + 1); put(row + i, v, v * v); } });
      } else {
        sim = createAllenCahnSim({ N, dx, boundary: b, eps: p.ps.eps, rate: p.ps.rate, dtReq: dtau, u0 });
        run((row) => { const u = sim.u; for (let i = 0; i < N; i++) { const v = 0.5 * (u[i] + 1); put(row + i, v, v * v); } });
      }
      break;
    }
    case 'ks': {
      const n0 = noise(0.05);
      sim = createKsSim({ N, dx, scale: p.ks.scale, rate: p.ks.rate, dtReq: dtau, u0: Float64Array.from(sum, (x, i) => x + n0[i]) });
      run((row) => { sim.read(re, null); for (let i = 0; i < N; i++) put(row + i, re[i], re[i] * re[i]); });
      break;
    }
    case 'cgl': {
      const n0 = noise(0.02);
      const n1 = noise(0.02);
      sim = createCglSim({ N, dx, boundary: b, b: p.cgl.b, c: p.cgl.c, scale: p.cgl.scale, rate: p.cgl.rate, dtReq: dtau, re0: Float64Array.from(sum, (x, i) => x + n0[i]), im0: n1 });
      run((row) => { sim.read(re, im); for (let i = 0; i < N; i++) put(row + i, re[i], re[i] * re[i] + im[i] * im[i]); });
      break;
    }
    case 'nls': {
      const bg = p.nls.bg;
      let gam = null;
      if (b === 'absorbing') {
        gam = new Float64Array(N);
        const nAbs = Math.max(4, Math.round(0.12 * N));
        const gmax = (60 * p.qm.D) / ((nAbs * dx) * (nAbs * dx));
        for (let i = 0; i < nAbs; i++) { const q = ((nAbs - i) / nAbs) ** 2; gam[i] = gmax * q; gam[N - 1 - i] = gmax * q; }
      }
      sim = createNlsSim({ N, dx, boundary: b, D: p.qm.D, g: p.nls.g, V: env.V, gam, dtReq: dtau, re0: Float64Array.from(env.psi0.re, (x) => x + bg), im0: env.psi0.im });
      run((row) => { sim.read(re, im); for (let i = 0; i < N; i++) { const w = re[i] * re[i] + im[i] * im[i]; put(row + i, w, w); } });
      break;
    }
    case 'dirac': {
      const pr = new Float64Array(N);
      const mr = new Float64Array(N);
      const pi = new Float64Array(N);
      const mi = new Float64Array(N);
      for (const sh of env.shapes) {
        // a packet of positive energy moving at v·c: momentum k = μv/(c√(1 − v²)), parts √((1 ± v)/2)
        // v·c로 움직이는 양의 에너지 파속: 운동량 k = μv/(c√(1 − v²)), 두 성분 √((1 ± v)/2)
        const v = clamp(sh.vel, -0.95, 0.95);
        const a = Math.sqrt(0.5 * (1 + v));
        const c2 = Math.sqrt(0.5 * (1 - v));
        const k = Math.min((p.dirac.mu * v) / (p.dirac.c * Math.sqrt(1 - v * v)), 0.6 / dx);
        const x0 = (sh.it.x || 0) * L;
        for (let i = 0; i < N; i++) {
          const cs = Math.cos(k * (i * dx - x0));
          const sn = Math.sin(k * (i * dx - x0));
          pr[i] += a * sh.f[i] * cs; pi[i] += a * sh.f[i] * sn;
          mr[i] += c2 * sh.f[i] * cs; mi[i] += c2 * sh.f[i] * sn;
        }
      }
      sim = createDiracSim({ N, dx, boundary: b, c: p.dirac.c, mu: p.dirac.mu, V: env.V, dtReq: dtau, plusRe: pr, plusIm: pi, minusRe: mr, minusIm: mi });
      for (let f = 0; f < frames; f++) {
        const tau = f * dtau;
        while (sim.t < tau - 0.5 * sim.dt) sim.step();
        sim.density(re);
        const row = f * N;
        for (let i = 0; i < N; i++) put(row + i, re[i], re[i]);
      }
      break;
    }
    case 'fisher': {
      sim = createFisherSim({ N, dx, boundary: b, D: p.fk.D, r: p.fk.r, dtReq: dtau, u0: Float64Array.from(sum, (x) => clamp(Math.abs(x), 0, 1)) });
      run((row) => { const u = sim.u; for (let i = 0; i < N; i++) put(row + i, u[i], u[i] * u[i]); });
      break;
    }
    case 'porous': {
      sim = createPorousSim({ N, dx, boundary: b, D: p.pm.D, m: p.pm.m, dtReq: dtau, u0: sum });
      run((row) => { const u = sim.u; for (let i = 0; i < N; i++) put(row + i, u[i], u[i] * u[i]); });
      break;
    }
    case 'brus': {
      const { a, b: bb } = p.br;
      const n0 = noise(0.01 * a);
      sim = createBrusselatorSim({ N, dx, boundary: b, a, b: bb, Du: p.br.Du, Dv: p.br.Dv, rate: p.br.rate, dtReq: dtau,
        u0: Float64Array.from(sum, (x, i) => Math.max(0, a + 0.25 * a * x + n0[i])), v0: new Float64Array(N).fill(bb / a) });
      run((row) => { const u = sim.u; for (let i = 0; i < N; i++) { const v = u[i] - a; put(row + i, v, v * v); } });
      break;
    }
    case 'camassa': {
      const its = p.init.length ? p.init : [{ x: 0.2, amp: 1 }];
      const v = p.cam.v;
      const periodic = b === 'periodic';
      sim = createPeakonSim({ alpha: p.cam.alpha, period: periodic ? N * dx : null, q: its.map((it) => it.x * L), p: its.map((it) => Math.abs(it.amp) * v), dtReq: dtau });
      run((row) => { for (let i = 0; i < N; i++) { const u = sim.at(i * dx) / v; put(row + i, u, u * u); } });
      break;
    }
    case 'toda':
    case 'hertz': {
      const g = p.eq === 'toda' ? p.td : p.hc;
      sim = createChainSim({ N, kind: p.eq, boundary: b, pre: p.hc.pre, vel0: Float64Array.from(sum, (x) => g.kick * x) });
      runTo(g.rate, () => sim.step(), (row) => {
        sim.bondForce(re);
        sim.siteEnergy(im);
        for (let i = 0; i < N; i++) put(row + i, re[i], im[i]);
      });
      sim.cfl = sim.dt;
      break;
    }
    case 'kuramoto': {
      const ku = p.ku;
      const om = Float64Array.from({ length: N }, (_, i) => 2 * Math.PI * (ku.w0 + ku.grad * (i / Math.max(1, N - 1) - 0.5) + ku.spread * (2 * rng() - 1)));
      sim = createKuramotoChainSim({ N, K: ku.K, omega: om, boundary: b, dtReq: dtau, theta0: Float64Array.from(sum, (x) => Math.PI * x) });
      run((row) => {
        const th = sim.theta;
        for (let i = 0; i < N; i++) {
          const l = i > 0 ? th[i - 1] : th[i + 1];
          const r = i < N - 1 ? th[i + 1] : th[i - 1];
          // weight = how well the clock is in step with its neighbours (0 … 1) / 가중치 = 이웃과 발이 맞는 정도
          put(row + i, Math.cos(th[i]), 0.25 * (2 + Math.cos(l - th[i]) + Math.cos(r - th[i])));
        }
      });
      break;
    }
    case 'cml': {
      sim = createCmlSim({ N, r: p.cm.r, eps: p.cm.eps, boundary: b, x0: Float64Array.from(sum, (x) => clamp(0.5 + 0.35 * (2 * rng() - 1) + 0.15 * x, 0.02, 0.98)) });
      runTo(p.cm.rate, () => sim.step(), (row) => { const x = sim.x; for (let i = 0; i < N; i++) put(row + i, x[i], x[i] * x[i]); });
      break;
    }
    case 'eca': {
      const cells = new Uint8Array(N);
      if (p.init.length) for (let i = 0; i < N; i++) cells[i] = Math.abs(sum[i]) > 0.5 ? 1 : 0;
      else cells[N >> 1] = 1;
      sim = createEcaSim({ N, rule: p.ca.rule, boundary: b, cells0: cells });
      const per = b === 'periodic';
      runTo(p.ca.rate, () => sim.step(), (row) => {
        const c = sim.cells;
        for (let i = 0; i < N; i++) {
          const l = i > 0 ? c[i - 1] : per ? c[N - 1] : 0;
          const r = i < N - 1 ? c[i + 1] : per ? c[0] : 0;
          const v = 0.25 * l + 0.5 * c[i] + 0.25 * r;
          put(row + i, v, v * v);
        }
      });
      break;
    }
    case 'sandpile': {
      sim = createOsloSim({ N, seed: p.seed });
      sim.warm(N * N);
      const level = new Float64Array(N);
      const keep = Math.exp(-(dtau * p.sp.rate) / 4); // a topple rings for about four ticks / 무너짐은 네 틱쯤 울림
      runTo(p.sp.rate, () => sim.tick(), (row) => {
        const act = sim.activity;
        for (let i = 0; i < N; i++) {
          level[i] = Math.min(1, level[i] * keep + 0.5 * act[i]);
          act[i] = 0;
          put(row + i, level[i], level[i] * level[i]);
        }
      });
      break;
    }
    default:
      sim = { cfl: 1, dt: dtau, steps: 0, clamped: false };
  }
  return info();
}
