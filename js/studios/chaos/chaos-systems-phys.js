/**
 * Flexatone — studios/chaos/chaos-systems-phys.js
 * Layer 2 (studios, pure): five laws from other corners of physics, each with a kind of motion the set lacked —
 *   fhn        a nerve cell (FitzHugh–Nagumo): a threshold — small pushes die out, larger ones fire one full spike
 *   stickslip  two blocks dragged by springs over a belt (earthquake model): slow loading, sudden slips
 *   threebody  three equal bodies under gravity: the figure-eight orbit, and the chaos next to it
 *   laser      a laser being switched on: sharp spikes that settle; with a modulated pump, irregular giant pulses
 *   rikitake   two coupled dynamos (Earth's magnetic field): long stays on one polarity, irregular reversals
 * 물리의 다른 분야에서 온 법칙 다섯 개 (세트에 없던 움직임): 신경 세포(문턱과 스파이크), 스틱–슬립(천천히 쌓이고 갑자기 미끄러짐),
 * 삼체 문제(8자 궤도와 그 곁의 카오스), 레이저(켤 때의 스파이크), 리키타케 발전기(불규칙한 극성 역전).
 *
 * Labels and help live in chaos-i18n.js. / 이름과 도움말은 chaos-i18n.js.
 */

import { registerSelfCheck } from '../../core/state.js';
import { registerChaosSystem, getChaosSystem, createRK4 } from './chaos-engine.js';

const P = (id, min, max, def, step) => Object.freeze({ id, min, max, default: def, step });

registerChaosSystem({
  id: 'fhn',
  name: { en: 'Neuron (FitzHugh–Nagumo)', ko: '뉴런 (피츠휴–나구모)' },
  kind: 'flow',
  dim: 3, // [v membrane voltage, w recovery, θ = ωt] / 막전위, 회복 변수, 구동 위상
  params: [P('cur', 0, 1.6, 0.5, 0.005), P('eps', 0.01, 0.3, 0.08, 0.005), P('amp', 0, 1.5, 0, 0.01), P('omega', 0.1, 3, 0.8, 0.01)],
  deriv(s, p, t, out = new Float64Array(3)) {
    out[0] = s[0] - (s[0] * s[0] * s[0]) / 3 - s[1] + p.cur + p.amp * Math.cos(s[2]);
    out[1] = p.eps * (s[0] + 0.7 - 0.8 * s[1]);
    out[2] = p.omega;
    return out;
  },
  coords(s, p, t, out) {
    out[0] = s[0];
    out[1] = s[1];
    out[2] = Math.cos(s[2]);
    return out;
  },
  defaultIC: [-1.2, -0.6, 0],
  scaleHint: 2,
  perturbMask: [1, 1, 0],
  diamDims: [0, 1],
  defaultView: 'xy',
  defaultMap: { pitch: 'x', gain: 'speed', bright: 'speed' },
  docDefaults: { dt: 0.02, transient: 0, simTime: 200 },
  equation: 'v̇ = v − v³/3 − w + I + A cos(ωt),   ẇ = ε(v + 0.7 − 0.8w)',
});

// Friction of a block sliding at relative speed vr: static level 1, falling to μ when it moves (Stribeck),
// smoothed through zero so the equations stay ordinary. / 상대 속도 vr에서의 마찰 (정지 1 → 운동 μ)
const FRIC_SOFT = 0.006;
const friction = (vr, mud) => -(mud + (1 - mud) * Math.exp(-Math.abs(vr) / 0.15)) * Math.tanh(vr / FRIC_SOFT);

registerChaosSystem({
  id: 'stickslip',
  name: { en: 'Stick–slip (earthquake)', ko: '스틱–슬립 (지진)' },
  kind: 'flow',
  dim: 4, // [x₁, x₂, v₁, v₂] — two blocks on a belt, each on a spring to a wall, joined by a spring / 벨트 위의 두 블록
  params: [P('V', 0.02, 1.5, 0.12, 0.01), P('kc', 0, 3, 1.2, 0.01), P('mud', 0.2, 0.95, 0.5, 0.01), P('load', 1, 2, 1.3, 0.01)],
  deriv(s, p, t, out = new Float64Array(4)) {
    out[0] = s[2];
    out[1] = s[3];
    out[2] = -s[0] + p.kc * (s[1] - s[0]) + friction(s[2] - p.V, p.mud);
    out[3] = -s[1] + p.kc * (s[0] - s[1]) + p.load * friction(s[3] - p.V, p.mud); // the second block is pressed harder / 두 번째 블록은 더 세게 눌림
    return out;
  },
  coords(s, p, t, out) {
    out[0] = s[0];
    out[1] = s[1];
    out[2] = s[2];
    return out;
  },
  extras: [
    { id: 'slip', get: (s, p) => Math.abs(s[2] - p.V) + Math.abs(s[3] - p.V) }, // 0 while both stick / 둘 다 붙어 있으면 0
    { id: 'strain', get: (s) => s[0] + s[1] }, // stored in the springs: rises slowly, drops in a slip / 스프링에 쌓인 변형
  ],
  defaultIC: [0, 0.3, 0, 0],
  scaleHint: 1,
  defaultView: 'xy',
  defaultMap: { pitch: 'strain', gain: 'slip', bright: 'slip' },
  docDefaults: { dt: 0.004, transient: 20, simTime: 240 },
  equation: 'ẍᵢ = −xᵢ + k(xⱼ − xᵢ) + Nᵢ·F(ẋᵢ − V),   F = friction: 1 at rest → μ when sliding',
});

const TB_SOFT_MIN = 0.01;
function threeBodyAccel(s, p, out) {
  const e2 = Math.max(TB_SOFT_MIN, p.soft) ** 2;
  for (let i = 0; i < 3; i++) { out[6 + 2 * i] = 0; out[7 + 2 * i] = 0; }
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      const dx = s[2 * j] - s[2 * i];
      const dy = s[2 * j + 1] - s[2 * i + 1];
      const r2 = dx * dx + dy * dy + e2;
      const f = p.G / (r2 * Math.sqrt(r2));
      out[6 + 2 * i] += f * dx; out[7 + 2 * i] += f * dy;
      out[6 + 2 * j] -= f * dx; out[7 + 2 * j] -= f * dy;
    }
  }
}
const tbDist = (s, i, j) => Math.hypot(s[2 * j] - s[2 * i], s[2 * j + 1] - s[2 * i + 1]);

registerChaosSystem({
  id: 'threebody',
  name: { en: 'Three bodies', ko: '삼체' },
  kind: 'flow',
  dim: 12, // [x₁, y₁, x₂, y₂, x₃, y₃, then the six velocities] / 위치 여섯, 속도 여섯
  params: [P('G', 0.5, 2, 1, 0.01), P('soft', TB_SOFT_MIN, 0.3, 0.02, 0.005)],
  deriv(s, p, t, out = new Float64Array(12)) {
    for (let i = 0; i < 6; i++) out[i] = s[6 + i];
    threeBodyAccel(s, p, out);
    return out;
  },
  coords(s, p, t, out) {
    out[0] = s[0];
    out[1] = s[1];
    out[2] = s[2];
    return out;
  },
  extras: [
    { id: 'near', get: (s) => Math.min(tbDist(s, 0, 1), tbDist(s, 0, 2), tbDist(s, 1, 2)) }, // the closest pair / 가장 가까운 쌍의 거리
    { id: 'b2y', get: (s) => s[3] },
    { id: 'b3y', get: (s) => s[5] },
  ],
  // the figure-eight orbit of Chenciner & Montgomery (2000) / 8자 궤도
  defaultIC: [0.97000436, -0.24308753, -0.97000436, 0.24308753, 0, 0, 0.466203685, 0.43236573, 0.466203685, 0.43236573, -0.93240737, -0.86473146],
  scaleHint: 1,
  diamDims: [0, 1, 2, 3, 4, 5],
  defaultView: 'xy',
  defaultMap: { pitch: 'y', gain: 'near', bright: 'speed' },
  docDefaults: { dt: 0.002, transient: 0, simTime: 40 },
  equation: 'r̈ᵢ = G Σⱼ (rⱼ − rᵢ) / (|rⱼ − rᵢ|² + ε²)^{3/2},   three equal masses in a plane',
});

registerChaosSystem({
  id: 'laser',
  name: { en: 'Laser (switch-on)', ko: '레이저 (점화)' },
  kind: 'flow',
  dim: 3, // [I light, N gain, θ = ωt] / 빛의 세기, 이득, 변조 위상
  params: [P('pump', 1.05, 5, 2, 0.01), P('K', 5, 60, 20, 0.5), P('mod', 0, 0.9, 0, 0.01), P('omega', 1, 10, 4.5, 0.05)],
  deriv(s, p, t, out = new Float64Array(3)) {
    const I = Math.max(1e-12, s[0]);
    out[0] = p.K * I * (s[1] - 1); // light grows while the gain is above the loss / 이득이 손실보다 크면 빛이 자람
    out[1] = p.pump * (1 + p.mod * Math.cos(s[2])) - s[1] - s[1] * I; // the pump fills the gain, the light eats it / 펌프가 채우고 빛이 소모
    out[2] = p.omega;
    return out;
  },
  coords(s, p, t, out) {
    out[0] = s[0];
    out[1] = s[1];
    out[2] = Math.cos(s[2]);
    return out;
  },
  defaultIC: [0.001, 0, 0],
  scaleHint: 1,
  perturbMask: [1, 1, 0],
  diamDims: [0, 1],
  defaultView: 'xy',
  defaultMap: { pitch: 'x', gain: 'x', bright: 'speed' },
  docDefaults: { dt: 0.004, transient: 0, simTime: 40 },
  equation: 'İ = K·I·(N − 1),   Ṅ = A(1 + m cos ωt) − N − N·I',
});

registerChaosSystem({
  id: 'rikitake',
  name: { en: 'Rikitake dynamo', ko: '리키타케 발전기' },
  kind: 'flow',
  dim: 3,
  params: [P('mu', 0.5, 3, 2, 0.01), P('a', 1, 8, 5, 0.01)],
  deriv(s, p, t, out = new Float64Array(3)) {
    out[0] = -p.mu * s[0] + s[2] * s[1];
    out[1] = -p.mu * s[1] + (s[2] - p.a) * s[0];
    out[2] = 1 - s[0] * s[1];
    return out;
  },
  defaultIC: [1.2, 0.4, 2],
  scaleHint: 3,
  defaultView: 'xz',
  defaultMap: { pitch: 'x', gain: 'speed', bright: 'z' },
  docDefaults: { dt: 0.005, transient: 30, simTime: 300 },
  equation: 'ẋ = −μx + zy,   ẏ = −μy + (z − a)x,   ż = 1 − xy',
});

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

function start(id, params, ic) {
  const sys = getChaosSystem(id);
  return { sys, s: Float64Array.from(ic || sys.defaultIC), p: { ...Object.fromEntries(sys.params.map((d) => [d.id, d.default])), ...params }, rk: createRK4(sys.dim) };
}

registerSelfCheck('Chaos: neuron — rests below the threshold, fires one spike above it, spikes again and again with a steady current', (a) => {
  const peaks = (params, ic, T = 200) => {
    const { sys, s, p, rk } = start('fhn', params, ic);
    let n = 0;
    let above = false;
    let vmax = -9;
    for (let k = 0; k < T / 0.02; k++) {
      rk(sys.deriv, s, p, 0, 0.02, s);
      vmax = Math.max(vmax, s[0]);
      if (s[0] > 1 && !above) { n++; above = true; } else if (s[0] < 0) above = false;
    }
    return { n, vmax, v: s[0] };
  };
  // rest point of I = 0: v ≈ −1.1994, w ≈ −0.6243 / I = 0의 정지점
  const rest = [-1.1994, -0.6243, 0];
  const small = peaks({ cur: 0 }, [rest[0] + 0.3, rest[1], 0]);
  const large = peaks({ cur: 0 }, [rest[0] + 0.8, rest[1], 0]);
  a.equal(small.n, 0, `a small push dies out (peak v ${small.vmax.toFixed(2)})`);
  a.equal(large.n, 1, 'a larger push fires exactly one spike');
  a.near(large.v, rest[0], 0.01, 'and then it is at rest again');
  a.ok(large.vmax > 1.5, `the spike is full size (${large.vmax.toFixed(2)})`);
  a.ok(peaks({ cur: 0.5 }).n >= 4, 'a steady current: a train of spikes');
}, { group: 'studio' });

registerSelfCheck('Chaos: stick–slip sticks most of the time and slips suddenly; three bodies close the figure eight and keep their energy', (a) => {
  const { sys, s, p, rk } = start('stickslip', {});
  for (let k = 0; k < 20 / 0.004; k++) rk(sys.deriv, s, p, 0, 0.004, s);
  let stuck = 0;
  let fastest = 0;
  const N = Math.round(200 / 0.004);
  for (let k = 0; k < N; k++) {
    rk(sys.deriv, s, p, 0, 0.004, s);
    if (Math.abs(s[2] - p.V) < 0.03) stuck++;
    fastest = Math.max(fastest, Math.abs(s[2] - p.V));
  }
  a.ok(stuck / N > 0.45, `block 1 rides the belt ${(100 * stuck / N).toFixed(0)} % of the time`);
  a.ok(fastest > 3 * p.V, `and slips much faster than the belt (${fastest.toFixed(2)} vs ${p.V})`);
  a.ok(s.every(Number.isFinite) && Math.abs(s[0]) < 5, 'bounded');

  const tb = start('threebody', { soft: 0.01 }); // softening as small as allowed / 연화 최소
  const E = (q, pp) => {
    let ke = 0;
    for (let i = 6; i < 12; i++) ke += 0.5 * q[i] * q[i];
    let pe = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) pe -= pp.G / Math.hypot(tbDist(q, i, j), pp.soft);
    return ke + pe;
  };
  const e0 = E(tb.s, tb.p);
  const T = 6.3259; // period of the figure eight / 8자 궤도의 주기
  const steps = Math.round(T / 0.001);
  for (let k = 0; k < steps; k++) tb.rk(tb.sys.deriv, tb.s, tb.p, 0, T / steps, tb.s);
  a.near(E(tb.s, tb.p), e0, 1e-6, 'energy conserved over one period');
  a.near(Math.hypot(tb.s[0] - tb.sys.defaultIC[0], tb.s[1] - tb.sys.defaultIC[1]), 0, 0.02, 'body 1 is back where it started');
  const momentum = tb.s[6] + tb.s[8] + tb.s[10];
  a.near(momentum, 0, 1e-9, 'total momentum stays zero');
}, { group: 'studio' });

registerSelfCheck('Chaos: laser spikes at switch-on and settles at I = A − 1; the Rikitake dynamo reverses again and again', (a) => {
  const { sys, s, p, rk } = start('laser', { pump: 2, K: 20, mod: 0 });
  let peak = 0;
  for (let k = 0; k < 40 / 0.004; k++) { rk(sys.deriv, s, p, 0, 0.004, s); peak = Math.max(peak, s[0]); }
  a.near(s[0], 1, 0.02, `light settles at A − 1 (${s[0].toFixed(3)})`);
  a.near(s[1], 1, 0.02, 'gain settles at the loss level');
  a.ok(peak > 2, `the first spike overshoots (${peak.toFixed(2)} × the steady light)`);
  const rk3 = start('rikitake', {});
  let flips = 0;
  let last = Math.sign(rk3.s[0]);
  let hi = 0;
  for (let k = 0; k < 400 / 0.005; k++) {
    rk3.rk(rk3.sys.deriv, rk3.s, rk3.p, 0, 0.005, rk3.s);
    hi = Math.max(hi, Math.abs(rk3.s[0]));
    const sg = Math.sign(rk3.s[0]);
    if (sg && sg !== last) { flips++; last = sg; }
  }
  a.ok(flips >= 5, `polarity reversed ${flips} times`);
  a.ok(hi < 20 && rk3.s.every(Number.isFinite), 'bounded');
}, { group: 'studio' });
