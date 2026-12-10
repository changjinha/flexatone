/**
 * Flexatone — studios/chaos/chaos-systems-ext.js
 * Layer 2 (studios, pure): five more laws for the Chaos Studio, chosen to fill the gaps of the first set —
 *   vanderpol  an entry-level law: every start ends on the same stable cycle (no chaos until it is driven)
 *   chua       the classic electronic-circuit attractor (double scroll)
 *   kuramoto   six coupled oscillators: raise K and they fall into step (synchronisation)
 *   lotka      predator and prey: closed cycles, one per starting point
 *   circle     the circle map: mode locking — rhythms that snap to simple ratios
 * 카오스 스튜디오의 법칙 다섯 개 추가 (첫 세트의 빈자리를 채움): 입문형 판데르폴(같은 안정 궤도로 수렴),
 * 추아 회로(이중 소용돌이), 구라모토(결합 진동자의 동기화), 로트카–볼테라(포식자–피식자 순환), 원 사상(모드 잠금).
 *
 * Adding a law = one registerChaosSystem() call; labels and help live in chaos-i18n.js.
 */

import { registerSelfCheck } from '../../core/state.js';
import { registerChaosSystem, getChaosSystem, createRK4 } from './chaos-engine.js';

const P = (id, min, max, def, step) => Object.freeze({ id, min, max, default: def, step });
const TAU = 2 * Math.PI;

registerChaosSystem({
  id: 'vanderpol',
  name: { en: 'Van der Pol', ko: '판데르폴' },
  kind: 'flow',
  dim: 3, // [x, v, θ = ωt] / 구동 위상으로 자율계화
  params: [P('mu', 0.05, 8, 1.5, 0.05), P('amp', 0, 2.5, 0, 0.01), P('omega', 0.2, 3, 1.15, 0.01)],
  deriv(s, p, t, out = new Float64Array(3)) {
    out[0] = s[1];
    out[1] = p.mu * (1 - s[0] * s[0]) * s[1] - s[0] + p.amp * Math.cos(s[2]);
    out[2] = p.omega;
    return out;
  },
  coords(s, p, t, out) {
    out[0] = s[0];
    out[1] = s[1];
    out[2] = Math.cos(s[2]);
    return out;
  },
  defaultIC: [0.2, 0, 0],
  scaleHint: 2,
  perturbMask: [1, 1, 0],
  diamDims: [0, 1],
  defaultView: 'xy',
  defaultMap: { pitch: 'x', gain: 'speed', bright: 'speed' },
  docDefaults: { dt: 0.01, transient: 0, simTime: 60 }, // no transient: the approach to the cycle is the piece / 궤도로 다가가는 과정이 곧 음악
  equation: 'ẍ − μ(1 − x²)ẋ + x = A cos(ωt)',
});

/** Chua's diode: three straight pieces. / 추아 다이오드 (세 직선 조각) */
const chuaF = (x, m0, m1) => m1 * x + 0.5 * (m0 - m1) * (Math.abs(x + 1) - Math.abs(x - 1));

registerChaosSystem({
  id: 'chua',
  name: { en: 'Chua circuit', ko: '추아 회로' },
  kind: 'flow',
  dim: 3,
  params: [P('alpha', 8, 16.5, 15.6, 0.05), P('beta', 20, 36, 28, 0.1), P('m0', -1.3, -1, -1.143, 0.001), P('m1', -0.8, -0.6, -0.714, 0.001)],
  deriv(s, p, t, out = new Float64Array(3)) {
    out[0] = p.alpha * (s[1] - s[0] - chuaF(s[0], p.m0, p.m1));
    out[1] = s[0] - s[1] + s[2];
    out[2] = -p.beta * s[1];
    return out;
  },
  defaultIC: [0.7, 0, 0],
  scaleHint: 2.5,
  defaultView: 'xz',
  defaultMap: { pitch: 'x', gain: 'radius', bright: 'speed' },
  docDefaults: { dt: 0.005, transient: 20, simTime: 80 },
  equation: 'ẋ = α(y − x − f(x)),  ẏ = x − y + z,  ż = −βy,   f = m₁x + ½(m₀ − m₁)(|x+1| − |x−1|)',
});

// Natural frequencies of the six oscillators: evenly spread around 0 (a rotating frame). / 고유 진동수 (회전 좌표계)
const KUR_N = 6;
const KUR_G = [-1, -0.6, -0.2, 0.2, 0.6, 1];
const kurOrder = (s) => {
  let c = 0;
  let q = 0;
  for (let i = 0; i < KUR_N; i++) { c += Math.cos(s[i]); q += Math.sin(s[i]); }
  return [c / KUR_N, q / KUR_N];
};

registerChaosSystem({
  id: 'kuramoto',
  name: { en: 'Kuramoto (sync)', ko: '구라모토 (동기화)' },
  kind: 'flow',
  dim: KUR_N,
  params: [P('K', 0, 4, 1.2, 0.01), P('width', 0.05, 2, 0.8, 0.01)],
  deriv(s, p, t, out = new Float64Array(KUR_N)) {
    const [c, q] = kurOrder(s); // mean field: (K/N) Σ sin(θⱼ − θᵢ) = K·(q cos θᵢ − c sin θᵢ) / 평균장
    for (let i = 0; i < KUR_N; i++) out[i] = p.width * KUR_G[i] + p.K * (q * Math.cos(s[i]) - c * Math.sin(s[i]));
    return out;
  },
  coords(s, p, t, out) {
    const [c, q] = kurOrder(s);
    out[0] = c; // order parameter r·e^{iψ} / 질서 변수
    out[1] = q;
    out[2] = Math.hypot(c, q);
    return out;
  },
  extras: [
    { id: 'kr', get: (s) => { const [c, q] = kurOrder(s); return Math.hypot(c, q); } },
    { id: 'kgap', get: (s) => s[KUR_N - 1] - s[0] }, // fastest − slowest: grows while they drift, constant once locked / 가장 빠른 것 − 가장 느린 것
    { id: 'kmid', get: (s) => s[3] - s[2] },
  ],
  defaultIC: [0, 1.1, 2.3, 3.4, 4.6, 5.5],
  scaleHint: 1,
  defaultView: 'xy',
  defaultMap: { pitch: 'kgap', gain: 'kr', bright: 'speed' },
  docDefaults: { dt: 0.02, transient: 0, simTime: 80 },
  equation: 'θ̇ᵢ = ωᵢ + (K/N) Σⱼ sin(θⱼ − θᵢ),  N = 6,  r·e^{iψ} = (1/N) Σ e^{iθⱼ}',
});

registerChaosSystem({
  id: 'lotka',
  name: { en: 'Predator–prey', ko: '포식자–피식자' },
  kind: 'flow',
  dim: 2, // [prey, predator] / [피식자, 포식자]
  params: [P('alpha', 0.2, 3, 1.1, 0.01), P('beta', 0.05, 1.5, 0.4, 0.01), P('delta', 0.02, 1, 0.1, 0.01), P('gamma', 0.1, 2, 0.4, 0.01)],
  deriv(s, p, t, out = new Float64Array(2)) {
    const x = Math.max(0, s[0]);
    const y = Math.max(0, s[1]);
    out[0] = p.alpha * x - p.beta * x * y;
    out[1] = p.delta * x * y - p.gamma * y;
    return out;
  },
  coords(s, p, t, out) {
    out[0] = s[0];
    out[1] = s[1];
    out[2] = s[0] - s[1];
    return out;
  },
  defaultIC: [6, 2],
  scaleHint: 4,
  defaultView: 'xy',
  defaultMap: { pitch: 'x', gain: 'y', bright: 'speed' },
  docDefaults: { dt: 0.01, transient: 0, simTime: 60 },
  equation: 'ẋ = αx − βxy  (prey),   ẏ = δxy − γy  (predator)',
});

registerChaosSystem({
  id: 'circle',
  name: { en: 'Circle map', ko: '원 사상' },
  kind: 'map',
  dim: 2, // [θₙ, θₙ₋₁] / 반환 사상 표시용
  params: [P('Omega', 0, 1, 0.606, 0.001), P('K', 0, 3, 1, 0.01)],
  step(s, p, n, out = new Float64Array(2)) {
    const th = s[0];
    const next = th + p.Omega - (p.K / TAU) * Math.sin(TAU * th);
    out[0] = next - Math.floor(next);
    out[1] = th;
    return out;
  },
  coords(s, p, t, out) {
    out[0] = s[0];
    out[1] = s[1];
    out[2] = p.Omega;
    return out;
  },
  defaultIC: [0.1, 0.1],
  scaleHint: 0.5,
  perturbMask: [1, 0],
  defaultView: 'xy',
  defaultMap: { pitch: 'x', gain: 'speed', bright: 'x' },
  docDefaults: { transient: 100 },
  equation: 'θₙ₊₁ = θₙ + Ω − (K/2π) sin(2πθₙ)   (mod 1)',
});

// --- Electromagnetism / 전자기 -------------------------------------------------------------------

registerChaosSystem({
  id: 'rlc',
  name: { en: 'RLC resonance', ko: 'RLC 공진' },
  kind: 'flow',
  dim: 3, // [q, q̇, θ = Ωt] / 전하, 전류, 구동 위상
  params: [P('R', 0.02, 2, 0.15, 0.01), P('w0', 0.5, 3, 1, 0.01), P('amp', 0, 2, 1, 0.01), P('Omega', 0.2, 3, 1, 0.01)],
  deriv(s, p, t, out = new Float64Array(3)) {
    out[0] = s[1];
    out[1] = -p.R * s[1] - p.w0 * p.w0 * s[0] + p.amp * Math.cos(s[2]);
    out[2] = p.Omega;
    return out;
  },
  coords(s, p, t, out) {
    out[0] = s[0];
    out[1] = s[1];
    out[2] = Math.cos(s[2]);
    return out;
  },
  extras: [
    { id: 'swing', get: (s, p) => Math.hypot(s[0], s[1] / p.w0) }, // size of the oscillation right now / 지금의 진동 크기
  ],
  defaultIC: [0, 0, 0],
  scaleHint: 2,
  perturbMask: [1, 1, 0],
  diamDims: [0, 1],
  defaultView: 'xy',
  defaultMap: { pitch: 'x', gain: 'swing', bright: 'speed' },
  docDefaults: { dt: 0.01, transient: 0, simTime: 120 },
  equation: 'q̈ + R·q̇ + ω₀²·q = A cos(Ωt)',
});

registerChaosSystem({
  id: 'josephson',
  name: { en: 'Josephson junction', ko: '조지프슨 접합' },
  kind: 'flow',
  dim: 3, // [φ, φ̇, θ = Ωt] — φ is never wrapped / φ는 래핑하지 않음
  params: [P('idc', 0, 2.5, 1.2, 0.005), P('iac', 0, 2, 0.7, 0.01), P('damp', 0.05, 2, 0.5, 0.01), P('Omega', 0.2, 2, 0.66, 0.01)],
  deriv(s, p, t, out = new Float64Array(3)) {
    out[0] = s[1];
    out[1] = p.idc + p.iac * Math.sin(s[2]) - Math.sin(s[0]) - p.damp * s[1];
    out[2] = p.Omega;
    return out;
  },
  coords(s, p, t, out) {
    out[0] = Math.sin(s[0]);
    out[1] = s[1];
    out[2] = Math.cos(s[2]);
    return out;
  },
  extras: [
    { id: 'volt', get: (s) => s[1] }, // voltage ∝ φ̇ / 전압
    { id: 'phiu', get: (s) => s[0] }, // unwrapped phase: its slope is the mean voltage / 펼친 위상 (기울기 = 평균 전압)
  ],
  defaultIC: [0, 0, 0],
  scaleHint: 2,
  perturbMask: [1, 1, 0],
  diamDims: [1],
  defaultView: 'xy',
  defaultMap: { pitch: 'phiu', gain: 'speed', bright: 'volt' },
  docDefaults: { dt: 0.01, transient: 30, simTime: 200 },
  equation: 'φ̈ + β·φ̇ + sin φ = I₀ + I₁ sin(Ωt)   (voltage ∝ φ̇)',
});

registerChaosSystem({
  id: 'bottle',
  name: { en: 'Magnetic bottle', ko: '자기 병' },
  kind: 'flow',
  dim: 6, // [x, y, z, vx, vy, vz] — a charge in B = B₀(−xz/L², −yz/L², 1 + z²/L²), div B = 0 / 자기 거울 장 속의 전하
  params: [P('B0', 0.5, 8, 3, 0.05), P('L', 0.5, 4, 1.5, 0.05)],
  deriv(s, p, t, out = new Float64Array(6)) {
    const L2 = p.L * p.L;
    const bx = (-p.B0 * s[0] * s[2]) / L2;
    const by = (-p.B0 * s[1] * s[2]) / L2;
    const bz = p.B0 * (1 + (s[2] * s[2]) / L2);
    out[0] = s[3];
    out[1] = s[4];
    out[2] = s[5];
    out[3] = s[4] * bz - s[5] * by; // v × B: perpendicular to v, the speed never changes / 속력 불변
    out[4] = s[5] * bx - s[3] * bz;
    out[5] = s[3] * by - s[4] * bx;
    return out;
  },
  extras: [
    { id: 'vperp', get: (s) => Math.hypot(s[3], s[4]) }, // gyration speed: grows toward the mirrors / 회전 속력 (거울 쪽에서 커짐)
    { id: 'vpar', get: (s) => s[5] }, // speed along the bottle: reverses at the mirrors / 병 축 방향 속도
  ],
  defaultIC: [0.3, 0, 0, 0, 1, 0.75],
  scaleHint: 1,
  perturbMask: [1, 1, 1, 0, 0, 0],
  diamDims: [0, 1, 2],
  defaultView: 'xz',
  defaultMap: { pitch: 'z', gain: 'vperp', bright: 'speed' },
  docDefaults: { dt: 0.004, transient: 0, simTime: 60 },
  equation: 'v̇ = v × B,   B = B₀(−xz/L², −yz/L², 1 + z²/L²)',
});

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

function run(id, params, ic, tEnd, dt = 0.01) {
  const sys = getChaosSystem(id);
  const s = Float64Array.from(ic || sys.defaultIC);
  const p = { ...Object.fromEntries(sys.params.map((d) => [d.id, d.default])), ...params };
  const rk = createRK4(sys.dim);
  const n = Math.round(tEnd / dt);
  for (let k = 0; k < n; k++) rk(sys.deriv, s, p, k * dt, dt, s);
  return { s, p, sys };
}

registerSelfCheck('Chaos: Van der Pol — two different starts end on the same cycle (amplitude ≈ 2)', (a) => {
  const amp = (ic) => {
    const { s, p, sys } = run('vanderpol', { mu: 1.5, amp: 0 }, ic, 60);
    const rk = createRK4(3);
    let hi = 0;
    for (let k = 0; k < 2000; k++) { rk(sys.deriv, s, p, 0, 0.01, s); hi = Math.max(hi, Math.abs(s[0])); }
    return hi;
  };
  const small = amp([0.05, 0, 0]);
  const big = amp([4, 0, 0]);
  a.near(small, 2, 0.05, `from a small start: ${small.toFixed(3)}`);
  a.near(big, small, 1e-3, 'from a large start: the same cycle');
}, { group: 'studio' });

registerSelfCheck('Chaos: Kuramoto — weak coupling drifts, strong coupling locks', (a) => {
  const sys = getChaosSystem('kuramoto');
  const r = sys.extras.find((e) => e.id === 'kr').get;
  const gap = sys.extras.find((e) => e.id === 'kgap').get;
  const weak = run('kuramoto', { K: 0.1, width: 0.8 }, null, 80, 0.02).s;
  const strongA = run('kuramoto', { K: 3, width: 0.8 }, null, 60, 0.02).s;
  const strongB = run('kuramoto', { K: 3, width: 0.8 }, null, 80, 0.02).s;
  a.ok(r(strongB) > 0.9, `K = 3: in step (r = ${r(strongB).toFixed(3)})`);
  a.near(gap(strongA), gap(strongB), 1e-3, 'locked: the gap between fastest and slowest stays');
  a.ok(Math.abs(gap(weak)) > 20, `K = 0.1: they drift apart (gap ${gap(weak).toFixed(1)} rad)`);
}, { group: 'studio' });

registerSelfCheck('Chaos: predator–prey keeps its invariant; circle map locks 1 : 2; Chua stays bounded', (a) => {
  // V = δx − γ ln x + βy − α ln y is constant on an orbit / 궤도 위에서 일정
  const V = (s, p) => p.delta * s[0] - p.gamma * Math.log(s[0]) + p.beta * s[1] - p.alpha * Math.log(s[1]);
  const sys = getChaosSystem('lotka');
  const p0 = Object.fromEntries(sys.params.map((d) => [d.id, d.default]));
  const end = run('lotka', {}, null, 40);
  a.near(V(end.s, end.p), V(sys.defaultIC, p0), 1e-6, 'conserved quantity after 40 time units');
  a.ok(end.s[0] > 0 && end.s[1] > 0, 'populations stay positive');
  // winding number at Ω = 0.5, K = 1 is exactly 1/2 / 감김수가 정확히 1/2
  const cm = getChaosSystem('circle');
  const s = Float64Array.from([0.1, 0.1]);
  let lift = 0;
  const N = 2000;
  for (let n = 0; n < N + 200; n++) {
    const th = s[0];
    const step = 0.5 - (1 / TAU) * Math.sin(TAU * th);
    if (n >= 200) lift += step;
    cm.step(s, { Omega: 0.5, K: 1 }, n, s);
  }
  a.near(lift / N, 0.5, 1e-3, `circle map winding number ${(lift / N).toFixed(4)}`);
  const ch = run('chua', {}, null, 100, 0.005).s;
  a.ok(ch.every(Number.isFinite) && Math.abs(ch[0]) < 5 && Math.abs(ch[2]) < 8, `Chua on the double scroll (${[...ch].map((v) => v.toFixed(2)).join(', ')})`);
}, { group: 'studio' });

registerSelfCheck('Chaos: RLC peaks at resonance; the magnetic bottle keeps the speed and turns the charge back', (a) => {
  // steady amplitude A / √((ω₀² − Ω²)² + (RΩ)²) / 정상 상태 진폭
  const swing = (Omega) => {
    const { s, p, sys } = run('rlc', { R: 0.2, w0: 1, amp: 1, Omega }, null, 120);
    const rk = createRK4(3);
    let hi = 0;
    for (let k = 0; k < 4000; k++) { rk(sys.deriv, s, p, 0, 0.01, s); hi = Math.max(hi, Math.abs(s[0])); }
    return hi;
  };
  const at = (Omega) => 1 / Math.sqrt((1 - Omega * Omega) ** 2 + (0.2 * Omega) ** 2);
  a.near(swing(1), at(1), 0.05, `on resonance: ${swing(1).toFixed(3)} (theory ${at(1).toFixed(3)})`);
  a.near(swing(0.5), at(0.5), 0.03, 'below resonance');
  a.ok(swing(1) > 3 * swing(1.8), 'the peak stands out');
  const sys = getChaosSystem('bottle');
  const p = { B0: 3, L: 1.5 };
  const s = Float64Array.from(sys.defaultIC);
  const v0 = Math.hypot(s[3], s[4], s[5]);
  const rk = createRK4(6);
  let zMax = 0;
  let turns = 0;
  let last = Math.sign(s[5]);
  for (let k = 0; k < 15000; k++) {
    rk(sys.deriv, s, p, 0, 0.004, s);
    zMax = Math.max(zMax, Math.abs(s[2]));
    const sg = Math.sign(s[5]);
    if (sg && sg !== last) { turns++; last = sg; }
  }
  a.near(Math.hypot(s[3], s[4], s[5]), v0, 2e-3, 'speed unchanged after 60 time units (the force does no work)');
  a.ok(turns >= 4, `reflected at the mirrors ${turns} times`);
  a.ok(zMax < 3 * p.L, `stays in the bottle (|z| ≤ ${zMax.toFixed(2)})`);
}, { group: 'studio' });

registerSelfCheck('Chaos: Josephson junction — zero voltage below the critical current, locked steps under a drive', (a) => {
  const meanV = (params) => {
    const { s, p, sys } = run('josephson', params, null, 100);
    const rk = createRK4(3);
    const phi0 = s[0];
    const T = 300;
    for (let k = 0; k < T / 0.01; k++) rk(sys.deriv, s, p, 0, 0.01, s);
    return (s[0] - phi0) / T;
  };
  a.near(meanV({ idc: 0.6, iac: 0, damp: 0.5 }), 0, 1e-3, 'I₀ < 1, no drive: the phase is trapped (zero voltage)');
  a.ok(meanV({ idc: 1.6, iac: 0, damp: 0.5 }) > 1, 'I₀ > 1: the phase runs (a voltage appears)');
  // Shapiro step: over a range of I₀ the mean voltage stays at a whole multiple of Ω / 샤피로 계단
  const Om = 0.66;
  const v1 = meanV({ idc: 0.95, iac: 0.9, damp: 1, Omega: Om });
  const v2 = meanV({ idc: 1.0, iac: 0.9, damp: 1, Omega: Om });
  const n = Math.round(v1 / Om);
  a.ok(n >= 1, `locked to step ${n}`);
  a.near(v1, n * Om, 0.01, `mean voltage ${v1.toFixed(4)} = ${n}·Ω`);
  a.near(v2, v1, 0.01, 'a different current, the same voltage: a step');
}, { group: 'studio' });
