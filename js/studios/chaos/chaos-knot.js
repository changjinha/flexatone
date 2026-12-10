/**
 * Flexatone — studios/chaos/chaos-knot.js
 * Chaos Studio — the torus knot (p, q) as a system: a closed curve wound on a torus, given in
 * cylinder coordinates
 *     r₀ = R + a·cos(q/p · θ + φ),   θ = t,   z = a·sin(q/p · θ + φ),   t = 0 … 2πp
 * (R = 2, a = 1 is the textbook form). While θ goes p times round the axis, the curve goes q times
 * round the tube; with whole p and q that have no common factor it closes after t = 2πp and is the
 * (p, q) torus knot — (2, 3) is the trefoil. Like the zeta path it is not a dynamical system
 * (nothing feeds back), but it fits the studio's contract: a state that moves, three display
 * coordinates, sources to map onto pitch / gain / brightness.
 * 카오스 스튜디오 — 토러스 매듭 (p, q)를 시스템으로: 토러스에 감긴 닫힌 곡선 (원통 좌표). θ가 축을 p번 도는
 * 동안 곡선은 관을 q번 돎; p, q가 서로소인 정수이면 t = 2πp에서 닫히는 (p, q) 토러스 매듭 — (2, 3)은 세잎
 * 매듭. 제타 경로처럼 동역학계는 아니지만 스튜디오의 계약에 맞음.
 *
 *   state   s = [θ, φ]       θ̇ = v (speed), φ̇ = 0
 *   coords  x = r₀·cos θ,  y = r₀·sin θ,  z = a·sin(q/p · θ + φ)
 *   extras  knotr = r₀ (distance from the axis) · knotturn = θ / 2π within one turn (0 … 1, a ramp)
 *   voices  differ in φ only (perturbMask [0, 1]): Spread = the step in φ between neighbouring voices —
 *           the same knot turned about the axis, so the voices run side by side on the torus.
 *   p, q    the sliders give whole numbers; a sweep passes through the values in between, where the
 *           curve no longer closes and slowly covers the whole torus.
 *
 * Imports: core/*, ./chaos-engine.js (registry).
 */

import { registerSelfCheck } from '../../core/state.js';
import { registerChaosSystem } from './chaos-engine.js';

const TAU = 2 * Math.PI;

/** Angle round the tube at state s. / 관을 도는 각 */
const tubeAngle = (s, p) => (p.q / p.p) * s[0] + s[1];

const KNOT = registerChaosSystem({
  id: 'torusknot',
  name: { en: 'Torus knot (p, q)', ko: '토러스 매듭 (p, q)' },
  family: 'curve',
  kind: 'flow',
  dim: 2,
  params: [
    Object.freeze({ id: 'p', min: 1, max: 12, default: 2, step: 1 }),
    Object.freeze({ id: 'q', min: 1, max: 24, default: 3, step: 1 }),
    Object.freeze({ id: 'R', min: 1, max: 6, default: 2, step: 0.05 }),
    Object.freeze({ id: 'a', min: 0.05, max: 3, default: 1, step: 0.05 }),
    Object.freeze({ id: 'speed', min: 0.05, max: 10, default: 1, step: 0.05 }),
  ],
  deriv(s, p, t, out = new Float64Array(2)) {
    out[0] = p.speed;
    out[1] = 0;
    return out;
  },
  coords(s, p, t, out) {
    const psi = tubeAngle(s, p);
    const r0 = p.R + p.a * Math.cos(psi);
    out[0] = r0 * Math.cos(s[0]);
    out[1] = r0 * Math.sin(s[0]);
    out[2] = p.a * Math.sin(psi);
    return out;
  },
  extras: [
    { id: 'knotr', get: (s, p) => p.R + p.a * Math.cos(tubeAngle(s, p)) },
    { id: 'knotturn', get: (s) => { const u = s[0] / TAU; return u - Math.floor(u); } },
  ],
  defaultIC: [0, 0],
  perturbMask: [0, 1], // voices differ in φ only / 보이스는 φ만 다름
  scaleHint: 3,
  defaultView: 'xy',
  defaultMap: { pitch: 'z', gain: 'knotr', bright: 'speed' },
  docDefaults: { dt: 0.01, transient: 0, simTime: 12.57 }, // one loop of the default (2, 3): 2π·2 / 기본 (2, 3)의 한 바퀴
  equation: 'r₀ = R + a·cos(qθ/p + φ),  z = a·sin(qθ/p + φ),  θ = v·τ   (x = r₀ cos θ, y = r₀ sin θ)',
});

registerSelfCheck('Chaos: torus knot (p, q) — on the torus, closes after 2πp, q turns round the tube', (a) => {
  const at = (theta, par, phi = 0) => KNOT.coords([theta, phi], par, 0, [0, 0, 0]);
  const par = { p: 2, q: 3, R: 2, a: 1, speed: 1 };
  const s0 = at(0, par);
  a.near(s0[0], 3, 1e-12, 'starts at r₀ = R + a');
  a.near(s0[2], 0, 1e-12, 'starts at z = 0');
  let off = 0;
  let cross = 0;
  let prevZ = at(1e-6, par)[2];
  const n = 4000;
  for (let i = 1; i <= n; i++) {
    const c = at(1e-6 + (i / n) * TAU * par.p, par);
    off = Math.max(off, Math.abs((Math.hypot(c[0], c[1]) - par.R) ** 2 + c[2] ** 2 - par.a ** 2));
    if ((c[2] >= 0) !== (prevZ >= 0)) cross++;
    prevZ = c[2];
  }
  a.ok(off < 1e-9, 'every point lies on the torus (r₀ − R)² + z² = a²');
  a.ok(cross === 2 * par.q, `z changes sign 2q = 6 times in one loop (${cross})`);
  const end = at(TAU * par.p, par);
  a.ok(Math.hypot(end[0] - s0[0], end[1] - s0[1], end[2] - s0[2]) < 1e-9, 'closed at t = 2πp');
  const half = at(TAU, par);
  a.ok(Math.hypot(half[0] - s0[0], half[1] - s0[1], half[2] - s0[2]) > 1, 'not closed after one turn of θ (p = 2)');
  const open = at(TAU * 2, { ...par, q: 3.3 });
  a.ok(Math.hypot(open[0] - s0[0], open[1] - s0[1], open[2] - s0[2]) > 0.1, 'a fractional q does not close');
  // a voice shifted by φ is the same knot turned about the axis by −pφ/q / φ만큼 민 보이스 = 축을 중심으로 돌린 같은 매듭
  const phi = 0.4;
  const turn = (-par.p * phi) / par.q;
  const v = at(1.1, par, phi);
  const w = at(1.1 - turn, par);
  a.near(v[0], w[0] * Math.cos(turn) - w[1] * Math.sin(turn), 1e-9, 'φ shift = rotation (x)');
  a.near(v[1], w[0] * Math.sin(turn) + w[1] * Math.cos(turn), 1e-9, 'φ shift = rotation (y)');
  a.near(v[2], w[2], 1e-9, 'φ shift = rotation (z)');
  a.near(KNOT.extras[0].get([0, 0], par), 3, 1e-12, 'source r₀');
  a.near(KNOT.extras[1].get([TAU * 1.25, 0], par), 0.25, 1e-9, 'source turn wraps to 0 … 1');
}, { group: 'studio' });
