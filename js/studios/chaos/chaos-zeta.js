/**
 * Flexatone — studios/chaos/chaos-zeta.js
 * Chaos Studio — the Riemann zeta function as a system: the path of ζ(σ + it) in the complex plane
 * while t rises at a constant speed. It is not a dynamical system (nothing feeds back), but it is a
 * deterministic curve with no period, and it fits the studio's contract: a state that moves, three
 * display coordinates, sources to map onto pitch / gain / brightness.
 * 카오스 스튜디오 — 리만 제타 함수를 시스템으로: t가 일정 속도로 오르는 동안 ζ(σ + it)가 복소평면에 그리는 경로.
 * 되먹임이 없으므로 동역학계는 아니지만, 주기 없는 결정론적 곡선이고 스튜디오의 계약(움직이는 상태, 표시 좌표 3개,
 * 음고·게인·밝기에 연결할 소스)에 맞음.
 *
 *   state   s = [u, dσ]      u̇ = v (speed), dσ̇ = 0   →   t = t₀ + u,  σ = σ₀ + dσ
 *   coords  x = Re ζ,  y = Im ζ,  z = |ζ|      (x, y: the curve that passes through 0 at every zero)
 *   extras  zabs = |ζ| · zarg = unwrapped-free argument in turns (−0.5 … 0.5) · height = t
 *   voices  differ in σ only (perturbMask [0, 1]): Spread = the step in σ between neighbouring voices —
 *           on the critical line (σ = ½, spread ≈ 0) every voice is the same line; a spread of 0.05
 *           fans the voices across the critical strip, and only the σ = ½ voice touches 0.
 *
 * ζ is evaluated with the Euler–Maclaurin sum (N terms, N grows with |t|): exact to about 1e-8 for
 * 0 ≤ σ < 1 and 0 ≤ t ≤ 2000, far below what is heard. Cost per value ≈ N = 24 + |t| / 3 terms.
 * 오일러–매클로린 합으로 계산 (항 수 N은 |t|에 비례): 0 ≤ σ < 1, 0 ≤ t ≤ 2000에서 약 1e-8 정확도.
 * Imports: core/*, ./chaos-engine.js (registry).
 */

import { registerSelfCheck } from '../../core/state.js';
import { registerChaosSystem } from './chaos-engine.js';

const MAX_N = 2048;
const LN = new Float64Array(MAX_N + 1);
for (let n = 1; n <= MAX_N; n++) LN[n] = Math.log(n);
// B₂ₖ / (2k)!  for k = 1 … 6 / 베르누이 수 계수
const BK = [1 / 12, -1 / 720, 1 / 30240, -1 / 1209600, 1 / 47900160, -691 / 1307674368000];

/**
 * ζ(σ + it) → out = [re, im] (Euler–Maclaurin). / 리만 제타 함수값
 *   ζ(s) = Σ_{n<N} n^−s + N^{1−s}/(s − 1) + N^−s/2 + Σ_k B₂ₖ/(2k)! · s(s+1)…(s+2k−2) · N^{−s−2k+1}
 */
export function zeta(sigma, t, out = [0, 0]) {
  const N = Math.min(MAX_N, Math.ceil(24 + Math.abs(t) / 3));
  let re = 0;
  let im = 0;
  for (let n = 1; n < N; n++) {
    const a = Math.exp(-sigma * LN[n]);
    const ph = t * LN[n];
    re += a * Math.cos(ph);
    im -= a * Math.sin(ph);
  }
  const lnN = LN[N];
  const aN = Math.exp(-sigma * lnN); // N^−s = aN·(cN − i·sN)
  const cN = Math.cos(t * lnN);
  const sN = Math.sin(t * lnN);
  const pr = aN * cN;
  const pi = -aN * sN;
  // N^{1−s} / (s − 1)
  const dr = sigma - 1;
  const den = dr * dr + t * t;
  if (den < 1e-300) { out[0] = Infinity; out[1] = 0; return out; } // the pole at s = 1 / s = 1의 극
  const qr = N * pr;
  const qi = N * pi;
  re += (qr * dr + qi * t) / den;
  im += (qi * dr - qr * t) / den;
  re += pr / 2;
  im += pi / 2;
  // correction terms: T_k = B₂ₖ/(2k)! · [s(s+1)…(s+2k−2)] · N^{−s−2k+1}
  let fr = sigma; // running product s(s+1)…, starts at s / 누적 곱
  let fi = t;
  let scale = 1 / N; // N^{−2k+1}
  for (let k = 1; k <= BK.length; k++) {
    const tr = (fr * pr - fi * pi) * scale * BK[k - 1];
    const ti = (fr * pi + fi * pr) * scale * BK[k - 1];
    re += tr;
    im += ti;
    // next product: × (s + 2k − 1)(s + 2k)
    for (const add of [2 * k - 1, 2 * k]) {
      const nr = fr * (sigma + add) - fi * t;
      const ni = fr * t + fi * (sigma + add);
      fr = nr;
      fi = ni;
    }
    scale /= N * N;
  }
  out[0] = re;
  out[1] = im;
  return out;
}

// one-value memo: coords and the three extras ask for the same point / 같은 점을 여러 번 묻는 경우의 메모
const memo = { sigma: NaN, t: NaN, z: [0, 0] };
function at(s, p) {
  const sigma = p.sigma + s[1];
  const t = p.t0 + s[0];
  if (memo.sigma !== sigma || memo.t !== t) { memo.sigma = sigma; memo.t = t; zeta(sigma, t, memo.z); }
  return memo.z;
}

registerChaosSystem({
  id: 'zeta',
  name: { en: 'Riemann zeta', ko: '리만 제타' },
  kind: 'flow',
  dim: 2,
  params: [
    Object.freeze({ id: 'sigma', min: 0, max: 0.99, default: 0.5, step: 0.005 }),
    Object.freeze({ id: 't0', min: 0, max: 1500, default: 0, step: 0.1 }),
    Object.freeze({ id: 'speed', min: 0.05, max: 10, default: 1, step: 0.05 }),
  ],
  deriv(s, p, t, out = new Float64Array(2)) {
    out[0] = p.speed;
    out[1] = 0;
    return out;
  },
  coords(s, p, t, out) {
    const z = at(s, p);
    out[0] = z[0];
    out[1] = z[1];
    out[2] = Math.hypot(z[0], z[1]);
    return out;
  },
  extras: [
    { id: 'zabs', get: (s, p) => { const z = at(s, p); return Math.hypot(z[0], z[1]); } },
    { id: 'zarg', get: (s, p) => { const z = at(s, p); return Math.atan2(z[1], z[0]) / (2 * Math.PI); } },
    { id: 'height', get: (s, p) => p.t0 + s[0] },
  ],
  defaultIC: [0, 0],
  perturbMask: [0, 1], // voices differ in σ only / 보이스는 σ만 다름
  scaleHint: 2,
  defaultView: 'xy',
  defaultMap: { pitch: 'x', gain: 'zabs', bright: 'speed' },
  docDefaults: { dt: 0.01, transient: 0, simTime: 60 },
  equation: 'ζ(σ + it),  t = t₀ + v·τ   (x = Re ζ, y = Im ζ, z = |ζ|)',
});

registerSelfCheck('Chaos: Riemann zeta — known values, the first zero, the path is continuous', (a) => {
  a.near(zeta(0.5, 0)[0], -1.4603545088, 1e-7, 'ζ(½) = −1.46035…');
  a.near(zeta(0.5, 0)[1], 0, 1e-9, 'real on the real axis');
  a.near(zeta(0, 0)[0], -0.5, 1e-7, 'ζ(0) = −½');
  const z1 = zeta(0.5, 14.134725141734693);
  a.ok(Math.hypot(z1[0], z1[1]) < 1e-6, `first zero at t = 14.1347… (|ζ| = ${Math.hypot(z1[0], z1[1]).toExponential(1)})`);
  const z3 = zeta(0.5, 25.010857580145688);
  a.ok(Math.hypot(z3[0], z3[1]) < 1e-6, 'third zero at t = 25.0109…');
  const off = zeta(0.7, 14.134725141734693);
  a.ok(Math.hypot(off[0], off[1]) > 0.05, 'off the critical line the same height is not a zero');
  const hi = zeta(0.5, 1000);
  a.near(hi[0], 0.3563343672, 1e-5, 'Re ζ(½ + 1000i)');
  a.near(hi[1], 0.9319978313, 1e-5, 'Im ζ(½ + 1000i)');
  const p = zeta(0.5, 500);
  const q = zeta(0.5, 500.001);
  a.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01, 'no jump where the number of terms changes');
}, { group: 'studio' });
