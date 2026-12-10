/**
 * Flexatone — studios/wave/wave-engine.js
 * Wave Studio (pure): 1-D PDE solvers on the pitch axis, edit-time bake cache, amplitude matrix
 * and ridge tracking. No DOM, no Web Audio, no ui/audio imports (architecture DAG).
 * 웨이브 스튜디오 (순수): 음고 축 위의 1차원 PDE 풀이, 에디팅 시점 베이킹 캐시, 진폭 행렬, 리지 추적.
 *
 * The pitch axis is the medium: x ∈ [pLo, pHi] in semitones (MIDI, linear), Nx grid points,
 * dx = (pHi − pLo)/(Nx − 1) st. Model time = piece time × simSpeed.
 * 음고 축 = 매질. x는 반음 단위(MIDI 선형), 모델 시간 = 곡 시간 × simSpeed.
 *
 *   wave  u_tt = c(x)²·(u_xx − D·u_xxxx) − γ·u_t        D ≥ 0 (stiff-string sign: well-posed)
 *   kg    u_tt = c(x)²·u_xx − m²·u − γ·u_t              Klein–Gordon; with γ > 0 this is the telegraph equation of a
 *                                                        lossy transmission line (γ = R/L + G/C, m² = RG/LC); m = γ/2 is
 *                                                        Heaviside's distortionless line: u = e^(−γt/2)·f(x ± ct)
 *   sg    u_tt = c(x)²·u_xx − m²·sin u − γ·u_t          sine-Gordon (kink width c/m)
 *   polar  ψ_tt = c(x)²·ψ_xx − 2iΩ·ψ_t,  ψ = u + i·v      a wave with two transverse components whose plane of vibration
 *                                                        turns at Ω (gyrotropic medium, as in Faraday rotation); solved as
 *                                                        ψ = e^(−iΩt)·φ with φ a Klein–Gordon wave of mass Ω; u is heard
 *   schrod  i·ψ_t = −D·ψ_xx + V(x)·ψ            Schrödinger (D = ħ/2m in st²/s); the field is |ψ|²
 *   diffusion  u_t = ν·u_xx + G, wall u(0,t) = A·cos 2πft   heat / Stokes' 2nd problem / Poiseuille start-up
 *   gs    u_t = Du·u_xx − u·v² + F·(1 − u),  v_t = Dv·v_xx + u·v² − (F + k)·v   Gray–Scott
 *
 * Numerics / 수치 방법
 *   wave/kg/sg  Störmer–Verlet (leapfrog), position form, damping centred (half-step correction):
 *                 uⁿ⁺¹ = (2uⁿ − (1 − γΔt/2)·uⁿ⁻¹ + Δt²·F(uⁿ)) / (1 + γΔt/2)
 *               Δt = min(CFL_req, 1)·dx/c_max, further limited by 2/ω_max when D or m are set.
 *               Frames (bakeRate) are linear interpolations between the two leapfrog levels.
 *   gs          explicit Euler, D_max·Δt/dx² ≤ 0.45 and Δt ≤ 1 t.u. (GS_TU_PER_SEC t.u. per second).
 *   Boundaries  fixed (Dirichlet at the initial end values, odd ghost → sign flip),
 *               free (Neumann, even ghost → sign kept), absorbing (Mur 1st order), periodic.
 *
 * Bake result / 베이킹 결과: U[frame·Nx + bin] (signed field; v for gs) and W (local energy
 * ½(u_t² + c²u_x²) + potential; u·v² for gs), both Float32Array — cached by a physics signature
 * (sound and view parameters are NOT part of it). Same input → same output (seeded PRNG).
 */

import { normalizeLineMix } from '../../core/line-mix.js';
import { clamp, lerp, roundTo, deepClone, createSeededRandom } from '../../core/math-utils.js';
import { createFhnSim, createFputSim, createTrafficSim, FPUT_MODES } from './wave-models.js';
import { createWaveExtraDefaults, sanitizeWaveExtra, waveExtraPhysics, simulateWaveExtra, isWaveExtraEq } from './wave-extra.js';
import { createWaveCompose, createWaveLink, sanitizeWaveCompose, waveComposeActive, waveComposePhysics, composeWave } from './wave-compose.js';
import { evaluateCurveObjectY } from '../../modules/curve-engine.js';
import { timbreSpecExtras } from '../../modules/timbre-spec.js';
import { normalizeTremolo } from '../../core/tremolo-config.js';
import { normalizeVoiceMod } from '../../core/voice-mod.js';
import { normalizeStackIn } from '../../core/stack-config.js';
import { stackPorts, stackSig, gridAt, lineAt } from '../../core/stack-port.js';

/** Points of the medium curve c(x) (an envelope: points with curvature handles). / 매질 곡선 c(x)의 최대 점 수 */
export const WAVE_C_MAX_POINTS = 64;

export const WAVE_EQS = Object.freeze([
  'wave', 'kg', 'sg', 'gs', 'schrod', 'diffusion', 'burgers', 'kdv', 'polar', 'fhn', 'fput', 'traffic',
  // 0.135 / 0.135에서 추가
  'phi4', 'kirchhoff', 'coupled', 'camassa', 'fisher', 'porous', 'brus', 'allen', 'cahn', 'sh', 'ks', 'cgl', 'nls', 'dirac',
  'toda', 'hertz', 'kuramoto', 'cml', 'eca', 'sandpile',
]);
/**
 * Families of equations, in the order they are listed. / 방정식 패밀리 (표시 순서)
 *   wave       second-order waves: they travel both ways and reflect
 *   transport  nonlinear transport: shocks and solitons
 *   diffusion  spreading and reacting media
 *   pattern    media that make a pattern of their own: stripes, phases, turbulence
 *   quantum    the wave function
 *   model      lattices and agents: not a field equation at all
 */
export const WAVE_FAMILIES = Object.freeze(['wave', 'transport', 'diffusion', 'pattern', 'quantum', 'model']);
export const WAVE_EQ_FAMILY = Object.freeze({
  wave: 'wave', kg: 'wave', sg: 'wave', polar: 'wave', phi4: 'wave', kirchhoff: 'wave', coupled: 'wave',
  burgers: 'transport', kdv: 'transport', camassa: 'transport',
  diffusion: 'diffusion', gs: 'diffusion', fhn: 'diffusion', fisher: 'diffusion', porous: 'diffusion', brus: 'diffusion',
  allen: 'pattern', cahn: 'pattern', sh: 'pattern', ks: 'pattern', cgl: 'pattern',
  schrod: 'quantum', nls: 'quantum', dirac: 'quantum',
  fput: 'model', traffic: 'model', toda: 'model', hertz: 'model', kuramoto: 'model', cml: 'model', eca: 'model', sandpile: 'model',
});
/** Equations grouped by family: [{ family, eqs }]. / 패밀리별 방정식 */
export function waveEqsByFamily() {
  return WAVE_FAMILIES.map((family) => ({ family, eqs: WAVE_EQS.filter((eq) => (WAVE_EQ_FAMILY[eq] || 'wave') === family) })).filter((g) => g.eqs.length);
}

/** Media that are not waves at all (wave-models.js): excitable medium, FPUT chain, traffic. / 파동이 아닌 매질 */
export const isWaveModelEq = (eq) => eq === 'fhn' || eq === 'fput' || eq === 'traffic';
/** Does an initial condition carry a direction of travel? (second-order waves and Schrödinger) / 초기 조건에 진행 방향이 있는가 */
export const waveHasVelocityInit = (eq) => eq === 'wave' || eq === 'kg' || eq === 'sg' || eq === 'polar' || eq === 'schrod' || eq === 'phi4' || eq === 'kirchhoff' || eq === 'coupled' || eq === 'nls' || eq === 'dirac';
/** Second-order waves solved by createWaveSim (they share speed, damping, drivers and the pump). / createWaveSim으로 푸는 2계 파동 */
export const isWaveSecondOrderEq = (eq) => eq === 'wave' || eq === 'kg' || eq === 'sg' || eq === 'polar' || eq === 'phi4' || eq === 'kirchhoff' || eq === 'coupled';
/** Equations whose 'kink' item is the medium's own kink (its width is set by the medium). / 킨크 폭을 매질이 정하는 방정식 */
export const isWaveKinkEq = (eq) => eq === 'sg' || eq === 'phi4';
/** Equations that read the quantum group `qm` (potential V(x)). / 퍼텐셜 V(x)를 쓰는 방정식 */
export const isWaveQuantumEq = (eq) => eq === 'schrod' || eq === 'nls' || eq === 'dirac';
/** Does the medium use the wave-speed profile c(x)? / 매질이 파동 속도 프로파일 c(x)를 쓰는가 */
export const waveUsesMedium = (eq) => isWaveSecondOrderEq(eq);
/** First-order nonlinear transport equations (their own solvers, parameters in `nl`). / 1계 비선형 수송 방정식 */
export const isWaveTransportEq = (eq) => eq === 'burgers' || eq === 'kdv';
/** Potentials of the Schrödinger equation. / 슈뢰딩거 퍼텐셜 종류 */
export const WAVE_POTENTIALS = Object.freeze(['zero', 'harmonic', 'barrier', 'curve', 'lattice', 'bloch', 'double']);
/** Equations whose baked field is a non-negative density / profile (no wave sign). / 부호 없는 장 */
export const isWaveFieldEq = (eq) => eq === 'gs' || eq === 'schrod' || eq === 'diffusion' || eq === 'burgers' || eq === 'kdv' || isWaveModelEq(eq) || isWaveExtraEq(eq);
export const WAVE_BOUNDARIES = Object.freeze(['fixed', 'free', 'absorbing', 'periodic']);
/** Range over time (moving lowest / highest pitch). / 시간에 따른 음역 경계 */
export const WAVE_EDGE_ENVS = Object.freeze(['off', 'linear', 'smooth', 'step']);
export const WAVE_EDGE_SHAKES = Object.freeze(['off', 'sine', 'tri', 'square', 'random', 'steps']);
export const WAVE_EDGE_FADES = Object.freeze(['const', 'in', 'out']);
export const WAVE_EDGE_LINKS = Object.freeze(['off', 'parallel', 'mirror']);
export const WAVE_EDGE_MAX_PTS = 16;
/** Largest envelope offset [st] and the narrowest range a moving edge may leave [st]. / 오프셋 한계와 최소 음역 폭 */
export const WAVE_EDGE_MAX_OFFSET = 60;
export const WAVE_EDGE_MIN_SPAN = 1;
export const WAVE_EDGE_PITCH = Object.freeze({ lo: 0, hi: 127 });
export const WAVE_INIT_KINDS = Object.freeze(['gauss', 'tri', 'box', 'standing', 'kink', 'noise']);
export const WAVE_SONIFY_MODES = Object.freeze(['spectral', 'ridge']);
export const WAVE_SOURCES = Object.freeze(['abs', 'energy']);
export const WAVE_COLORS = Object.freeze(['signed', 'abs', 'energy']);
export const WAVE_ENGINES = Object.freeze(['auto', 'oscillators']);
export const WAVE_NX = Object.freeze([64, 96, 128, 192, 256]);
export const WAVE_PRESET_IDS = Object.freeze(['pulse', 'chord', 'kink', 'medium', 'bloom', 'well', 'oscillator', 'packet', 'tunnel', 'stokes', 'poiseuille', 'shock', 'solitons', 'telegraph', 'heaviside', 'polarised', 'excitable', 'recurrence', 'trafficJam',
  'bounce', 'twang', 'twoStrings', 'pumped', 'mach', 'peakons', 'invasion', 'barenblatt', 'stripes', 'droplets', 'coarsening', 'chordGrowth', 'cells', 'turbulence',
  'rogue', 'breather', 'notches', 'bloch', 'doubleWell', 'zitter', 'klein', 'todaSolitons', 'cradle', 'clocks', 'frozenChaos', 'rule30', 'rule110', 'avalanches',
  'twoLands', 'breathing', 'handover', 'comb']);
export const WAVE_TIMBRE_WAVES = Object.freeze(['sine', 'tri', 'saw', 'sqr', 'rich']);

/** Largest baked matrix (frames × Nx); the bake rate is lowered to stay below it. / 행렬 상한 */
export const WAVE_MAX_CELLS = 2400000;
export const WAVE_MAX_INIT = 8;
export const WAVE_MAX_DRIVERS = 6;
export const WAVE_MAX_TRACKS = 64;
/** Gray–Scott time units per model second. / 모델 1초당 Gray–Scott 시간 단위 */
export const GS_TU_PER_SEC = 100;
/** Master level of the additive bank / ridge voices before 1/√Σa² normalisation. / 마스터 레벨 */
export const WAVE_MASTER = 0.25;

const G = 2; // ghost cells on each side / 양쪽 고스트 셀 수
const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());
const num = (v, d, lo, hi) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

// ==========================================================================
// 1. Document / 문서
// ==========================================================================

export function createWaveInit(kind = 'gauss', over = {}) {
  return { kind, x: 0.5, width: 2, amp: 1, mode: 3, velocity: 0, ...over };
}

export function createWaveDriver(over = {}) {
  return { x: 0.5, hz: 1, amp: 0.5, t0: 0, dur: 4, vel: 0, ...over };
}

/**
 * One moving edge of the pitch range (offsets in semitones from Lowest / Highest pitch).
 *   env    'off' | 'linear' | 'smooth' | 'step' — how the envelope points are joined
 *   pts    envelope points { x: share of the piece 0…1, d: offset in semitones }
 *   shake  'off' | 'sine' | 'tri' | 'square' | 'random' (smooth) | 'steps' (sample & hold)
 *   depth [st], rate [Hz], phase [cycles], fade 'const' | 'in' | 'out' (depth over the piece)
 * 음역의 움직이는 가장자리 하나 (최저·최고 음고로부터의 반음 오프셋).
 */
export function createWaveEdge(over = {}) {
  return { env: 'off', pts: [{ x: 0, d: 0 }, { x: 1, d: 0 }], shake: 'off', depth: 2, rate: 0.5, phase: 0, fade: 'const', ...over };
}

const flatCurve = (y0, y1) => ({ engine: 'custom', customPoints: [{ x: 0, y: y0, handles: [] }, { x: 1, y: y1, handles: [] }] });

/** Default document = the "Single Pulse" preset. Deterministic (stable bake signature). */
export function createDefaultWaveParams() {
  return {
    preset: 'pulse',
    eq: 'wave',
    Nx: 128,
    pLo: 36,
    pHi: 96,
    length: 30,
    bakeRate: 100,
    simSpeed: 1,
    speed: 12, // st / model second where the medium multiplier is 1 / 매질 배율 1에서의 파속
    cfl: 0.9,
    c: flatCurve(0.5, 0.5), // medium multiplier = lerp(cLo, cHi, y(x)) / 매질 배율 곡선
    cLo: 0.5,
    cHi: 1.5,
    damping: 0,
    dispersion: 0,
    mass: 4,
    boundary: 'fixed',
    // Range over time: the lowest / highest pitch move (envelope + shake); the baked field is re-spread, never re-simulated
    // 시간에 따른 음역 경계: 최저·최고 음고가 움직임 (엔벨로프 + 흔들기) — 베이킹된 장을 다시 펼칠 뿐, 재시뮬레이션 없음
    edge: { link: 'off', lo: createWaveEdge(), hi: createWaveEdge() },
    init: [createWaveInit('gauss', { x: 0.5, width: 2, amp: 1 })],
    drivers: [],
    gs: { Du: 0.036, Dv: 0.018, F: 0.03, k: 0.057 },
    // Schrödinger: D = ħ/2m [st²/s]; vmax = group velocity at init velocity 1 [st/s]; V0 [1/s]; omega = ladder spacing Ω [rad/s]
    // a = period of the lattice [st]; F = tilt of the 'bloch' potential [1/(s·st)] / 격자 주기, 기울기
    qm: { D: 2, vmax: 6, V: 'zero', V0: 1.6, vx: 0.65, vw: 0.03, omega: 1, a: 2, F: 0.5 },
    // Diffusion: ν [st²/s]; wall = oscillating left boundary (Stokes' 2nd problem); force G [1/s] (Poiseuille start-up)
    dif: { nu: 40, wallHz: 1, wallAmp: 1, force: 0 },
    // Burgers / KdV: adv = how fast a crest of height 1 is carried [st/s]; nu = viscosity [st²/s] (Burgers); disp = dispersion [st³/s] (KdV)
    // rot = how fast the plane of vibration of a polarised wave turns [rad/s] / 편광면이 도는 빠르기
    nl: { adv: 12, nu: 1.5, disp: 4, rot: 3 },
    // Excitable medium: D = spreading [st²/s], eps = recovery speed, cur = steady current, rate = reactions per second
    ex: { D: 1.5, eps: 0.08, cur: 0, rate: 6 },
    // FPUT chain: alpha = nonlinearity of the springs, rate = chain time units per second (the recurrence takes ≈ 10 000 units)
    fp: { alpha: 0.25, rate: 520 },
    // Traffic: density = share of cells with a car, brake = chance of a random brake, rate = steps per second
    tr: { density: 0.25, brake: 0.25, rate: 8 },
    ...createWaveExtraDefaults(), // media added in 0.135 (wave-extra.js) / 0.135에서 추가된 매질
    compose: createWaveCompose(), // more media joined to this one (wave-compose.js) / 이 매질에 이어 붙인 매질들
    sonify: {
      mode: 'spectral',
      source: 'abs',
      ampPower: 1,
      gain: 1,
      floor: 1e-3,
      stereo: 0.5,
      engine: 'auto',
      peakThresh: 0.1,
      maxTracks: 16,
      maxJump: 3,
      maxGap: 0.4,
    },
    timbre: { sine: 1, tri: 0, saw: 0, sqr: 0, rich: 0 },
    seed: 1,
    view: { tMin: -0.8, tMax: 30.6, midiMin: 32, midiMax: 100, color: 'signed', showRidges: true, showGrid: true },
  };
}

/** The five presets (full documents). / 프리셋 5종 */
export function createWavePreset(id) {
  const d = createDefaultWaveParams();
  d.preset = WAVE_PRESET_IDS.includes(id) ? id : 'pulse';
  if (id === 'chord') {
    d.init = [
      createWaveInit('standing', { mode: 3, amp: 0.8 }),
      createWaveInit('standing', { mode: 5, amp: 0.6 }),
      createWaveInit('standing', { mode: 8, amp: 0.5 }),
    ];
  } else if (id === 'kink') {
    d.eq = 'sg';
    d.Nx = 192;
    d.mass = 4;
    d.init = [
      createWaveInit('kink', { x: 0.25, amp: 1, velocity: 0.4 }),
      createWaveInit('kink', { x: 0.75, amp: -1, velocity: -0.4 }),
    ];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'medium') {
    d.speed = 10;
    d.c = flatCurve(0, 1);
    d.cLo = 0.5;
    d.cHi = 2;
    d.init = [
      createWaveInit('gauss', { x: 0.12, width: 1.5, amp: 1, velocity: 1 }),
      createWaveInit('gauss', { x: 0.6, width: 1.5, amp: -0.7, velocity: -1 }),
    ];
  } else if (id === 'bloom') {
    d.eq = 'gs';
    d.boundary = 'free';
    d.init = [createWaveInit('gauss', { x: 0.5, width: 2, amp: 1 })];
    d.sonify.ampPower = 1.5;
    d.view.color = 'abs';
  } else if (id === 'well') {
    // Infinite potential well: modes 1 + 2 + 3 → quantum revival (E_n ∝ n²)
    d.eq = 'schrod';
    d.boundary = 'fixed';
    d.pLo = 60;
    d.pHi = 72;
    d.qm.D = 40;
    d.length = 12;
    d.view.midiMin = 58;
    d.view.midiMax = 74;
    d.init = [createWaveInit('standing', { mode: 1, amp: 1 }), createWaveInit('standing', { mode: 2, amp: 0.8 }), createWaveInit('standing', { mode: 3, amp: 0.6 })];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'oscillator') {
    // Coherent state of the harmonic oscillator: a Gaussian that never spreads, period 2π/Ω
    d.eq = 'schrod';
    d.boundary = 'absorbing';
    d.Nx = 256; // fine grid: the packet reaches k ≈ 2 rad/st at the bottom of the well
    d.qm.V = 'harmonic';
    d.qm.omega = 1;
    d.init = [createWaveInit('gauss', { x: 0.35, width: 2, amp: 1 })];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'packet') {
    // Free Gaussian wave packet: group velocity glides, dispersion spreads it into a cloud
    d.eq = 'schrod';
    d.boundary = 'absorbing';
    d.init = [createWaveInit('gauss', { x: 0.2, width: 1.5, amp: 1, velocity: 0.8 })];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'tunnel') {
    // Packet hits a finite barrier: reflected + transmitted parts (quantum tunnelling)
    d.eq = 'schrod';
    d.boundary = 'absorbing';
    d.qm.V = 'barrier';
    d.qm.V0 = 1.6;
    d.init = [createWaveInit('gauss', { x: 0.25, width: 2, amp: 1, velocity: 0.5 })];
    d.sonify.source = 'energy';
    d.sonify.ampPower = 0.6;
    d.view.color = 'energy';
  } else if (id === 'stokes') {
    // Stokes' 2nd problem: the lowest pitch oscillates, a damped shear wave diffuses upward
    d.eq = 'diffusion';
    d.boundary = 'absorbing';
    d.init = [];
    d.dif = { nu: 40, wallHz: 1, wallAmp: 1, force: 0 };
    d.view.color = 'signed';
  } else if (id === 'poiseuille') {
    // Start-up of plane Poiseuille flow: u(0) = u(L) = 0, constant pressure gradient → parabola
    d.eq = 'diffusion';
    d.boundary = 'fixed';
    d.init = [];
    d.dif = { nu: 30, wallHz: 1, wallAmp: 0, force: 0.067 };
    d.sonify.source = 'abs';
    d.view.color = 'abs';
  } else if (id === 'telegraph') {
    // Lossy transmission line (telegraph equation, series loss only): the pulse fades and smears, leaving a wake;
    // the fixed end sends it back upside down / 손실 전송선: 펄스가 약해지고 번지며 뒤에 자취를 남김, 고정단에서 뒤집혀 반사
    d.eq = 'kg';
    d.boundary = 'fixed';
    d.Nx = 192;
    d.mass = 0;
    d.damping = 0.5;
    d.init = [createWaveInit('gauss', { x: 0.2, width: 1.2, amp: 1, velocity: 1 })];
    d.view.color = 'signed';
  } else if (id === 'heaviside') {
    // Heaviside's distortionless line (m = γ/2): the same loss, but the pulse keeps its shape exactly while it fades
    // 헤비사이드 무왜곡 선로 (m = γ/2): 같은 손실이지만 펄스가 모양을 정확히 유지하며 약해짐
    d.eq = 'kg';
    d.boundary = 'fixed';
    d.Nx = 192;
    d.damping = 0.5;
    d.mass = 0.25;
    d.init = [createWaveInit('gauss', { x: 0.2, width: 1.2, amp: 1, velocity: 1 })];
    d.view.color = 'signed';
  } else if (id === 'polarised') {
    // A pulse whose plane of vibration turns as it travels: in the plane we listen to, it swells and vanishes
    // 진행하면서 진동면이 도는 펄스: 우리가 듣는 면에서는 부풀었다 사라지기를 되풀이
    d.eq = 'polar';
    d.boundary = 'fixed';
    d.Nx = 128;
    d.nl = { adv: 12, nu: 1.5, disp: 4, rot: 2.5 };
    d.init = [createWaveInit('gauss', { x: 0.2, width: 1.5, amp: 1, velocity: 1 })];
    d.sonify.source = 'abs';
    d.view.color = 'signed';
  } else if (id === 'excitable') {
    // Two pushes in an excitable medium: each sends a pulse both ways; the two inner pulses meet and annihilate
    // 흥분성 매질에 두 번의 자극: 각각 양쪽으로 펄스를 보내고, 안쪽의 두 펄스는 만나서 소멸
    d.eq = 'fhn';
    d.boundary = 'free';
    d.Nx = 192;
    d.length = 20;
    d.init = [createWaveInit('gauss', { x: 0.25, width: 1, amp: 1 }), createWaveInit('gauss', { x: 0.7, width: 1, amp: 1 })];
    d.sonify.source = 'abs';
    d.view.color = 'signed';
  } else if (id === 'recurrence') {
    // FPUT: all the energy starts in the lowest mode, spreads upward, and comes back (pitch axis = mode number)
    // FPUT: 모든 에너지가 가장 낮은 모드에서 출발해 위로 퍼졌다가 돌아옴 (음고 축 = 모드 번호)
    d.eq = 'fput';
    d.boundary = 'fixed';
    d.Nx = 64;
    d.length = 30;
    d.init = [createWaveInit('standing', { mode: 1, amp: 1 })];
    d.sonify.source = 'abs';
    d.view.color = 'abs';
  } else if (id === 'trafficJam') {
    // Traffic above the critical density: jams form by themselves and drift backwards (down the pitch axis)
    // 임계 밀도를 넘은 교통: 정체가 저절로 생겨 뒤로 (음고 축 아래로) 이동
    d.eq = 'traffic';
    d.boundary = 'periodic';
    d.Nx = 128;
    d.length = 30;
    d.init = [];
    d.tr = { density: 0.3, brake: 0.3, rate: 8 };
    d.sonify.source = 'abs';
    d.view.color = 'abs';
  } else if (id === 'shock') {
    // Burgers: one smooth wave over the range steepens into a shock, then slowly fades / 매끄러운 파동이 충격파로
    d.eq = 'burgers';
    d.boundary = 'periodic';
    d.Nx = 192;
    d.nl = { adv: 10, nu: 0.6, disp: 4 };
    d.init = [createWaveInit('standing', { mode: 2, amp: 1 })];
    d.sonify.source = 'abs';
    d.view.color = 'signed';
  } else if (id === 'solitons') {
    // KdV: a tall pulse and a low one — the tall one is faster, catches up, passes through / 높은 펄스가 낮은 펄스를 따라잡아 통과
    d.eq = 'kdv';
    d.boundary = 'periodic';
    d.Nx = 192;
    d.nl = { adv: 24, nu: 1.5, disp: 4 };
    d.init = [createWaveInit('gauss', { x: 0.15, width: 1.1, amp: 1 }), createWaveInit('gauss', { x: 0.5, width: 1.8, amp: 0.4 })];
    d.sonify.source = 'abs';
    d.view.color = 'abs';
  } else if (id === 'bounce') {
    // φ⁴: a kink and an antikink run at each other. Unlike sine-Gordon they do not simply pass: they meet, ring,
    // and part again (or stay bound) — the band between them is what you hear / 킨크와 반킨크가 만나 울리고 다시 갈라짐
    d.eq = 'phi4';
    d.Nx = 192;
    d.mass = 8;
    d.length = 24;
    d.init = [createWaveInit('kink', { x: 0.3, amp: 1, velocity: 0.25 }), createWaveInit('kink', { x: 0.7, amp: -1, velocity: -0.25 })];
    d.view.color = 'abs';
  } else if (id === 'twang') {
    // Kirchhoff string: a hard pluck stretches the string, so the wave runs fast at first and slows as it fades
    // 세게 뜯으면 줄이 늘어나 파동이 처음엔 빠르고, 잦아들수록 느려짐
    d.eq = 'kirchhoff';
    d.Nx = 128;
    d.kir = { beta: 8 };
    d.damping = 0.18;
    d.init = [createWaveInit('gauss', { x: 0.2, width: 1.2, amp: 1, velocity: 1 })];
  } else if (id === 'twoStrings') {
    // Two coupled strings: the pulse fades from the string we hear into the other one, and comes back
    // 결합된 두 현: 펄스가 들리는 현에서 다른 현으로 넘어갔다가 돌아옴
    d.eq = 'coupled';
    d.cp = { k: 2.5 };
    d.init = [createWaveInit('gauss', { x: 0.2, width: 2.5, amp: 1, velocity: 1 })];
  } else if (id === 'pumped') {
    // Parametric resonance: the tension of the whole string swings at twice the rate of mode 4 — that mode,
    // barely there at the start, grows out of nothing / 장력을 모드 4의 두 배 빠르기로 흔들면 그 모드가 자라남
    d.pump = { depth: 0.3, hz: 0.8 };
    d.damping = 0.05;
    d.length = 24;
    d.init = [createWaveInit('standing', { mode: 4, amp: 0.05 }), createWaveInit('standing', { mode: 7, amp: 0.05 })];
  } else if (id === 'mach') {
    // A source that moves faster than the waves it makes: nothing is heard ahead of it, everything trails behind
    // 자기가 만든 파동보다 빠른 음원: 앞에는 아무것도 없고 모두 뒤에 끌림
    d.boundary = 'absorbing';
    d.Nx = 192;
    d.init = [];
    d.drivers = [createWaveDriver({ x: 0.08, hz: 3, amp: 0.6, t0: 0.5, dur: 2.6, vel: 18 }), createWaveDriver({ x: 0.9, hz: 2, amp: 0.6, t0: 8, dur: 6, vel: -6 })];
    d.length = 20;
  } else if (id === 'peakons') {
    // Camassa–Holm: three peaked solitons, height = speed; the tall one catches the others and trades heights
    // 뾰족한 솔리톤 셋, 높이 = 속도. 높은 것이 따라잡아 높이를 주고받음
    d.eq = 'camassa';
    d.boundary = 'periodic';
    d.init = [createWaveInit('gauss', { x: 0.1, amp: 1 }), createWaveInit('gauss', { x: 0.35, amp: 0.55 }), createWaveInit('gauss', { x: 0.6, amp: 0.3 })];
    d.view.color = 'abs';
  } else if (id === 'invasion') {
    // Fisher–KPP: a small seed at the bottom takes over the whole range at a steady speed 2√(D·r)
    // 아래쪽의 작은 씨앗이 일정한 속도로 음역 전체를 차지
    d.eq = 'fisher';
    d.boundary = 'free';
    d.length = 20;
    d.init = [createWaveInit('gauss', { x: 0.05, width: 1, amp: 0.6 })];
    d.view.color = 'abs';
  } else if (id === 'barenblatt') {
    // Porous medium: a drop spreads with a sharp edge that slows down as it goes / 날카로운 가장자리로 퍼지며 느려지는 방울
    d.eq = 'porous';
    d.boundary = 'free';
    d.pm = { D: 30, m: 3 };
    d.init = [createWaveInit('gauss', { x: 0.5, width: 1.5, amp: 1 })];
    d.sonify.ampPower = 0.6;
    d.view.color = 'abs';
  } else if (id === 'stripes') {
    // Brusselator past the Turing point: an even mixture breaks into stripes one wavelength apart, and stays
    // 튜링 문턱을 넘은 브뤼셀레이터: 고른 혼합물이 한 파장 간격의 줄무늬로 갈라져 머묾
    d.eq = 'brus';
    d.boundary = 'free';
    d.br = { a: 2, b: 4, Du: 1, Dv: 8, rate: 2 };
    d.init = [];
  } else if (id === 'droplets') {
    // Allen–Cahn: noise sorts itself into two phases; small domains shrink and vanish one by one
    // 노이즈가 두 상으로 정리되고 작은 영역이 하나씩 사라짐
    d.eq = 'allen';
    d.boundary = 'free';
    d.ps = { eps: 0.7, rate: 4, mean: 0 };
    d.init = [createWaveInit('noise', { width: 0.6, amp: 0.4 })];
    d.view.color = 'abs';
  } else if (id === 'coarsening') {
    // Cahn–Hilliard: a 35 / 65 mixture separates; droplets merge, ever more slowly, and the total never changes
    // 35 / 65 혼합물이 갈라지고 방울이 점점 느리게 합쳐짐 (총량은 보존)
    d.eq = 'cahn';
    d.boundary = 'periodic';
    d.ps = { eps: 0.6, rate: 8, mean: -0.3 };
    d.init = [];
    d.view.color = 'abs';
  } else if (id === 'chordGrowth') {
    // Swift–Hohenberg: from one bump a chord of equally spaced notes spreads over the range (3 st apart)
    // 혹 하나에서 같은 간격(3반음)의 화음이 음역으로 번져 감
    d.eq = 'sh';
    d.boundary = 'free';
    d.sh = { r: 0.35, space: 3, rate: 3 };
    d.init = [createWaveInit('gauss', { x: 0.5, width: 1, amp: 1 })];
  } else if (id === 'cells') {
    // Kuramoto–Sivashinsky: cells that drift, merge and split — never the same twice / 떠돌고 합쳐지고 갈라지는 세포
    d.eq = 'ks';
    d.boundary = 'periodic';
    d.init = [createWaveInit('noise', { width: 1.5, amp: 0.3 })];
  } else if (id === 'turbulence') {
    // Complex Ginzburg–Landau past Benjamin–Feir: travelling waves break up at defects / 결함에서 끊기는 진행파
    d.eq = 'cgl';
    d.boundary = 'periodic';
    d.cgl = { b: 2, c: -1.6, scale: 1, rate: 2 };
    d.init = [];
  } else if (id === 'rogue') {
    // Focusing NLS: a level band is unstable — it gathers into humps, some several times the height of the rest
    // 고른 띠는 불안정: 덩어리로 모이고, 몇몇은 나머지의 몇 배 높이로 솟음
    d.eq = 'nls';
    d.boundary = 'periodic';
    d.Nx = 192;
    d.nls = { g: 2, bg: 0.6 };
    d.init = [createWaveInit('noise', { width: 1, amp: 0.04 })];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'breather') {
    // Akhmediev breather: a faint ripple on the band grows into sharp peaks and then goes back to a faint ripple
    // 띠 위의 희미한 물결이 날카로운 봉우리로 자랐다가 다시 희미한 물결로 돌아감
    d.eq = 'nls';
    d.boundary = 'periodic';
    d.Nx = 192;
    d.nls = { g: 2, bg: 0.6 };
    d.init = [createWaveInit('standing', { mode: 3, amp: 0.02 })];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'notches') {
    // Defocusing NLS: a dip in the band splits into dark notches that glide apart / 띠의 홈이 어두운 틈으로 갈라져 미끄러짐
    d.eq = 'nls';
    d.boundary = 'periodic';
    d.Nx = 192;
    d.nls = { g: -2, bg: 0.8 };
    d.init = [createWaveInit('gauss', { x: 0.5, width: 1.5, amp: -0.8 })];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'bloch') {
    // Bloch oscillation: on a tilted lattice a packet does not slide down — it swings up and down, period 2π/(F·a)
    // 기울어진 격자 위의 파속은 미끄러져 내려가지 않고 위아래로 왕복 (주기 2π/(F·a))
    d.eq = 'schrod';
    d.boundary = 'absorbing';
    d.Nx = 256;
    d.pLo = 48;
    d.pHi = 84;
    d.length = 24;
    d.qm = { ...d.qm, D: 2, V: 'bloch', V0: 12, a: 1.5, F: 0.7 }; // deep wells: a shallow lattice lets the packet tunnel away (Landau–Zener) / 얕은 격자는 파속이 새어 나감
    d.init = [createWaveInit('gauss', { x: 0.5, width: 3, amp: 1 })];
    d.view.midiMin = 46;
    d.view.midiMax = 86;
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'doubleWell') {
    // Double well: a packet put in one well leaks through the hump into the other, and back, again and again
    // 한 우물에 놓인 파속이 둔덕을 뚫고 다른 우물로 갔다가 돌아오기를 되풀이
    d.eq = 'schrod';
    d.boundary = 'fixed';
    d.Nx = 192;
    d.pLo = 54;
    d.pHi = 78;
    d.qm = { ...d.qm, D: 2, V: 'double', V0: 1.2, vx: 0.5, vw: 0.11 };
    d.init = [createWaveInit('gauss', { x: 0.39, width: 1.1, amp: 1 })];
    d.view.midiMin = 52;
    d.view.midiMax = 80;
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'zitter') {
    // Dirac: a packet narrower than the Compton length cannot stay — it flies apart at ±c and trembles inside
    // 콤프턴 길이보다 좁은 파속은 머물지 못하고 ±c로 갈라지며 안쪽이 떨림
    d.eq = 'dirac';
    d.boundary = 'absorbing';
    d.Nx = 192;
    d.dirac = { c: 6, mu: 3 };
    d.length = 14;
    d.init = [createWaveInit('gauss', { x: 0.5, width: 0.7, amp: 1 })];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'klein') {
    // Klein paradox: a step higher than E + mc² does not stop the packet — much of it goes on inside the step
    // E + mc²보다 높은 계단이 파속을 막지 못하고, 상당 부분이 계단 안으로 계속 진행
    d.eq = 'dirac';
    d.boundary = 'absorbing';
    d.Nx = 192;
    d.dirac = { c: 10, mu: 3 };
    d.length = 12;
    d.qm = { ...d.qm, V: 'barrier', V0: 12, vx: 0.72, vw: 0.4 };
    d.init = [createWaveInit('gauss', { x: 0.2, width: 3, amp: 1, velocity: 0.8 })];
    d.sonify.source = 'energy';
    d.view.color = 'energy';
  } else if (id === 'todaSolitons') {
    // Toda chain: two pushes make two solitons; the stronger is faster, catches the other and passes through
    // 두 번 밀면 솔리톤 둘. 센 것이 더 빨라 따라잡고 통과
    d.eq = 'toda';
    d.boundary = 'periodic';
    d.td = { rate: 14, kick: 3 };
    d.init = [createWaveInit('gauss', { x: 0.1, width: 1.2, amp: 1 }), createWaveInit('gauss', { x: 0.5, width: 1.2, amp: 0.35 })];
    d.view.color = 'abs';
  } else if (id === 'cradle') {
    // Hertz chain (beads just touching): a strike travels as one compact pulse, bounces off the wall and returns
    // 맞닿은 구슬 줄: 타격이 하나의 좁은 펄스로 전달되어 벽에서 튕겨 돌아옴
    d.eq = 'hertz';
    d.boundary = 'fixed';
    d.Nx = 96;
    d.hc = { rate: 24, kick: 1.5, pre: 0 };
    d.length = 20;
    d.init = [createWaveInit('gauss', { x: 0.04, width: 0.5, amp: 1 })];
    d.view.color = 'abs';
  } else if (id === 'clocks') {
    // Kuramoto chain: clocks that run faster the higher they sit; neighbours pull them into plateaus that slip
    // 높을수록 빠른 시계들: 이웃이 끌어당겨 함께 도는 무리가 되고, 무리 사이가 미끄러짐
    d.eq = 'kuramoto';
    d.boundary = 'free';
    d.Nx = 64;
    d.ku = { K: 2, w0: 1.5, spread: 0.2, grad: 2.5 };
    d.init = [];
  } else if (id === 'frozenChaos') {
    // Coupled maps: each cell alone is chaotic; coupled, the row settles into domains with flickering walls
    // 혼자서는 혼돈인 칸들이 묶이면 영역으로 자리잡고 벽만 깜박임
    d.eq = 'cml';
    d.boundary = 'periodic';
    d.Nx = 96;
    d.cm = { r: 3.72, eps: 0.3, rate: 8 };
    d.init = [];
    d.view.color = 'abs';
  } else if (id === 'rule30') {
    // Rule 30: one cell, the simplest possible rule — and a pattern that never repeats / 한 칸과 가장 단순한 규칙에서 나오는 되풀이 없는 무늬
    d.eq = 'eca';
    d.boundary = 'periodic';
    d.Nx = 96;
    d.ca = { rule: 30, rate: 6 };
    d.init = [];
    d.view.color = 'abs';
  } else if (id === 'rule110') {
    // Rule 110: gliders move over a regular background and collide / 규칙적인 배경 위를 움직이며 충돌하는 글라이더
    d.eq = 'eca';
    d.boundary = 'periodic';
    d.Nx = 128;
    d.ca = { rule: 110, rate: 8 };
    d.init = [createWaveInit('noise', { width: 0.3, amp: 1 })];
    d.view.color = 'abs';
  } else if (id === 'avalanches') {
    // Sandpile: grains fall on the lowest note; avalanches of every size run up the range / 온갖 크기의 사태가 음역을 타고 오름
    d.eq = 'sandpile';
    d.boundary = 'fixed';
    d.Nx = 96;
    d.sp = { rate: 60 };
    d.init = [];
    d.view.color = 'abs';
  } else if (id === 'twoLands') {
    // Terms in a region, one simulation: a plain string below, a heavy (Klein–Gordon) string above. The pulse
    // crosses the border, is partly thrown back, and what gets through spreads into ripples.
    // 영역별 항 합성(한 시뮬레이션): 아래는 보통 현, 위는 무거운 현. 펄스가 경계에서 일부 반사되고 넘어간 것은 잔물결로 퍼짐
    d.Nx = 192;
    d.boundary = 'absorbing';
    d.init = [createWaveInit('gauss', { x: 0.2, width: 1.5, amp: 1, velocity: 1 })];
    d.compose = { on: true, slot: 0, media: [null, { eq: 'kg', mass: 9, boundary: 'absorbing', init: [], drivers: [] }], links: [null, createWaveLink({ op: 'terms', amount: 1, where: 'region', x0: 0.5, x1: 1, fx: 3 })] };
  } else if (id === 'breathing') {
    // Cascade: a slow standing wave (A, not heard) is the speed of sound of the string B — its pulses bend
    // 직렬: 느린 정상파 A(들리지 않음)가 현 B의 음속이 됨 — B의 펄스 길이 휨
    d.Nx = 160;
    d.speed = 2.5;
    d.boundary = 'fixed';
    d.init = [createWaveInit('standing', { mode: 2, amp: 1 })];
    d.compose = { on: true, slot: 0, media: [null, { eq: 'wave', speed: 14, boundary: 'fixed', drivers: [], init: [createWaveInit('gauss', { x: 0.5, width: 1.2, amp: 1 })] }], links: [null, createWaveLink({ op: 'replace', amount: 1, feed: 'speed', feedAmt: 0.85 })] };
  } else if (id === 'handover') {
    // Time concatenation: a string rings for 40 % of the piece, then KdV takes over from exactly that shape and
    // breaks it into solitons. / 시간 이어붙이기: 현이 40% 동안 울린 뒤, 그 모양 그대로 KdV가 넘겨받아 솔리톤으로 쪼갬
    d.Nx = 192;
    d.boundary = 'periodic';
    d.speed = 6;
    d.init = [createWaveInit('gauss', { x: 0.35, width: 5, amp: 1 }), createWaveInit('gauss', { x: 0.7, width: 3, amp: 0.7 })];
    d.compose = { on: true, slot: 0, media: [null, { eq: 'kdv', boundary: 'periodic', init: [], drivers: [], nl: { adv: 10, nu: 1.5, disp: 3, rot: 3 } }], links: [null, createWaveLink({ op: 'replace', amount: 1, feed: 'state', feedAmt: 1, where: 'region', x0: 0, x1: 1, t0: 0.4, t1: 1, ft: 0 })] };
    d.view.color = 'abs';
  } else if (id === 'comb') {
    // Field algebra: a bouncing pulse (A) multiplied by the stripes that grow in a Swift–Hohenberg medium (B)
    // 장 대수: 튀는 펄스 A × 스위프트–호헨버그 매질에서 자라는 줄무늬 B
    d.Nx = 192;
    d.boundary = 'fixed';
    d.init = [createWaveInit('gauss', { x: 0.3, width: 6, amp: 1 })];
    d.compose = { on: true, slot: 0, media: [null, { eq: 'sh', boundary: 'periodic', init: [], drivers: [] }], links: [null, createWaveLink({ op: 'mul', amount: 1 })] };
  }
  return d;
}

function sanitizeCurve(c, dflt) {
  const src = Array.isArray(c?.customPoints) ? c.customPoints : dflt.customPoints;
  let pts = src
    .filter((q) => q && Number.isFinite(Number(q.x)) && Number.isFinite(Number(q.y)))
    // curvature handles of the segment to the next point are kept (the envelope window bends segments) / 구간 곡률 핸들 유지
    .map((q) => ({ x: roundTo(clamp(Number(q.x), 0, 1), 4), y: roundTo(clamp(Number(q.y), 0, 1), 4), handles: (Array.isArray(q.handles) ? q.handles : []).filter((h) => h && Number.isFinite(Number(h.u)) && Number.isFinite(Number(h.y))).slice(0, 6).map((h) => ({ u: roundTo(clamp(Number(h.u), 0.001, 0.999), 4), y: roundTo(clamp(Number(h.y), -1, 2), 4) })) }))
    .sort((a, b) => a.x - b.x);
  if (pts.length < 2) pts = deepClone(dflt.customPoints);
  if (pts.length > WAVE_C_MAX_POINTS) pts = [...pts.slice(0, WAVE_C_MAX_POINTS - 1), pts[pts.length - 1]];
  pts[pts.length - 1].handles = []; // the last point starts no segment / 마지막 점은 구간을 시작하지 않음
  pts[0].x = 0;
  pts[pts.length - 1].x = 1;
  for (let i = 1; i < pts.length - 1; i++) pts[i].x = roundTo(clamp(pts[i].x, pts[i - 1].x + 0.002, 0.998), 4);
  return { engine: 'custom', customPoints: pts };
}

function sanitizeEdge(e) {
  const d = createWaveEdge();
  const src = e && typeof e === 'object' ? e : {};
  let pts = (Array.isArray(src.pts) ? src.pts : d.pts)
    .filter((q) => q && Number.isFinite(Number(q.x)) && Number.isFinite(Number(q.d)))
    .map((q) => ({ x: roundTo(clamp(Number(q.x), 0, 1), 4), d: roundTo(clamp(Number(q.d), -WAVE_EDGE_MAX_OFFSET, WAVE_EDGE_MAX_OFFSET), 3) }))
    .sort((a, b) => a.x - b.x);
  if (pts.length < 2) pts = d.pts;
  if (pts.length > WAVE_EDGE_MAX_PTS) pts = [...pts.slice(0, WAVE_EDGE_MAX_PTS - 1), pts[pts.length - 1]];
  pts[0].x = 0;
  pts[pts.length - 1].x = 1;
  for (let i = 1; i < pts.length - 1; i++) pts[i].x = roundTo(clamp(pts[i].x, pts[i - 1].x + 0.002, 0.998), 4);
  return {
    env: WAVE_EDGE_ENVS.includes(src.env) ? src.env : d.env,
    pts,
    shake: WAVE_EDGE_SHAKES.includes(src.shake) ? src.shake : d.shake,
    depth: roundTo(num(src.depth, d.depth, 0, 24), 3),
    rate: roundTo(num(src.rate, d.rate, 0.02, 20), 4),
    phase: roundTo(num(src.phase, d.phase, 0, 1), 4),
    fade: WAVE_EDGE_FADES.includes(src.fade) ? src.fade : d.fade,
  };
}

/** Fill defaults and clamp every field (old / partial documents load safely). / 문서 정규화 */
export function sanitizeWaveParams(raw, nested = false) {
  const d = createDefaultWaveParams();
  const s = raw && typeof raw === 'object' ? raw : {};
  const pick = (v, list, dv) => (list.includes(v) ? v : dv);
  const p = {};
  p.preset = typeof s.preset === 'string' ? s.preset.slice(0, 24) : d.preset;
  p.lineMix = normalizeLineMix(s.lineMix); // ridge S / M / gain (core/line-mix.js) / 리지별 S·M·게인
  p.eq = pick(s.eq, WAVE_EQS, d.eq);
  p.Nx = Math.round(num(s.Nx, d.Nx, 16, 256));
  p.pLo = roundTo(num(s.pLo, d.pLo, 0, 116), 3);
  p.pHi = roundTo(num(s.pHi, d.pHi, 4, 124), 3);
  if (p.pHi < p.pLo + 4) p.pHi = Math.min(124, p.pLo + 4);
  if (p.pHi < p.pLo + 4) p.pLo = p.pHi - 4;
  p.length = roundTo(num(s.length, d.length, 1, 120), 3);
  p.bakeRate = roundTo(num(s.bakeRate, d.bakeRate, 10, 200), 3);
  p.simSpeed = roundTo(num(s.simSpeed, d.simSpeed, 0.05, 8), 4);
  p.speed = roundTo(num(s.speed, d.speed, 0.5, 120), 4);
  p.cfl = roundTo(num(s.cfl, d.cfl, 0.05, 2), 4);
  p.c = sanitizeCurve(s.c, d.c);
  p.cLo = roundTo(num(s.cLo, d.cLo, 0.1, 4), 4);
  p.cHi = roundTo(num(s.cHi, d.cHi, 0.1, 4), 4);
  p.damping = roundTo(num(s.damping, d.damping, 0, 5), 4);
  p.dispersion = roundTo(num(s.dispersion, d.dispersion, 0, 4), 4);
  p.mass = roundTo(num(s.mass, d.mass, 0, 40), 4);
  p.boundary = pick(s.boundary, WAVE_BOUNDARIES, d.boundary);
  p.edge = { link: pick(s.edge?.link, WAVE_EDGE_LINKS, 'off'), lo: sanitizeEdge(s.edge?.lo), hi: sanitizeEdge(s.edge?.hi) };
  p.init = (Array.isArray(s.init) ? s.init : d.init).slice(0, WAVE_MAX_INIT).map((it) => ({
    kind: pick(it?.kind, WAVE_INIT_KINDS, 'gauss'),
    x: roundTo(num(it?.x, 0.5, 0, 1), 4),
    width: roundTo(num(it?.width, 2, 0.25, 24), 3),
    amp: roundTo(num(it?.amp, 1, -1, 1), 4),
    mode: Math.round(num(it?.mode, 3, 1, 32)),
    velocity: roundTo(num(it?.velocity, 0, -1, 1), 4),
  }));
  p.drivers = (Array.isArray(s.drivers) ? s.drivers : d.drivers).slice(0, WAVE_MAX_DRIVERS).map((it) => ({
    x: roundTo(num(it?.x, 0.5, 0, 1), 4),
    hz: roundTo(num(it?.hz, 1, 0.05, 30), 4),
    amp: roundTo(num(it?.amp, 0.5, -1, 1), 4),
    t0: roundTo(num(it?.t0, 0, 0, 120), 3),
    dur: roundTo(num(it?.dur, 4, 0, 120), 3),
    vel: roundTo(num(it?.vel, 0, -120, 120), 3), // the source moves along the pitch axis [st/s] / 음원이 음고 축을 따라 이동
  }));
  const g = s.gs || {};
  p.gs = {
    Du: roundTo(num(g.Du, d.gs.Du, 0.001, 5), 5),
    Dv: roundTo(num(g.Dv, d.gs.Dv, 0.001, 5), 5),
    F: roundTo(num(g.F, d.gs.F, 0.001, 0.12), 5),
    k: roundTo(num(g.k, d.gs.k, 0.01, 0.08), 5),
  };
  const q = s.qm || {};
  p.qm = {
    D: roundTo(num(q.D, d.qm.D, 0.05, 400), 4),
    vmax: roundTo(num(q.vmax, d.qm.vmax, 0.5, 20), 3),
    V: pick(q.V, WAVE_POTENTIALS, d.qm.V),
    V0: roundTo(num(q.V0, d.qm.V0, 0, 60), 4),
    vx: roundTo(num(q.vx, d.qm.vx, 0, 1), 4),
    vw: roundTo(num(q.vw, d.qm.vw, 0.005, 0.6), 4),
    omega: roundTo(num(q.omega, d.qm.omega, 0.05, 20), 4),
    a: roundTo(num(q.a, d.qm.a, 0.5, 24), 4),
    F: roundTo(num(q.F, d.qm.F, -10, 10), 4),
  };
  const df = s.dif || {};
  p.dif = {
    nu: roundTo(num(df.nu, d.dif.nu, 0.05, 400), 4),
    wallHz: roundTo(num(df.wallHz, d.dif.wallHz, 0.05, 20), 4),
    wallAmp: roundTo(num(df.wallAmp, d.dif.wallAmp, 0, 1), 4),
    force: roundTo(num(df.force, d.dif.force, -1, 1), 5),
  };
  const nl = s.nl || {};
  p.nl = {
    adv: roundTo(num(nl.adv, d.nl.adv, 0.5, 80), 4),
    nu: roundTo(num(nl.nu, d.nl.nu, 0.02, 60), 4),
    disp: roundTo(num(nl.disp, d.nl.disp, 0.05, 80), 4),
    rot: roundTo(num(nl.rot, d.nl.rot, 0, 40), 4),
  };
  const ex = s.ex || {};
  p.ex = { D: roundTo(num(ex.D, d.ex.D, 0.05, 40), 4), eps: roundTo(num(ex.eps, d.ex.eps, 0.01, 0.4), 4), cur: roundTo(num(ex.cur, d.ex.cur, 0, 1.6), 4), rate: roundTo(num(ex.rate, d.ex.rate, 0.5, 40), 4) };
  const fpu = s.fp || {};
  p.fp = { alpha: roundTo(num(fpu.alpha, d.fp.alpha, 0, 1), 4), rate: roundTo(num(fpu.rate, d.fp.rate, 20, 3000), 3) };
  const tr = s.tr || {};
  p.tr = { density: roundTo(num(tr.density, d.tr.density, 0.02, 0.9), 4), brake: roundTo(num(tr.brake, d.tr.brake, 0, 0.8), 4), rate: roundTo(num(tr.rate, d.tr.rate, 1, 60), 3) };
  Object.assign(p, sanitizeWaveExtra(s));
  if (!nested) p.compose = sanitizeWaveCompose(s.compose, (m) => sanitizeWaveParams(m, true));
  const so = s.sonify || {};
  p.sonify = {
    mode: pick(so.mode, WAVE_SONIFY_MODES, d.sonify.mode),
    source: pick(so.source, WAVE_SOURCES, d.sonify.source),
    ampPower: roundTo(num(so.ampPower, d.sonify.ampPower, 0.25, 4), 3),
    gain: roundTo(num(so.gain, d.sonify.gain, 0, 4), 3),
    floor: num(so.floor, d.sonify.floor, 0, 0.5),
    stereo: roundTo(num(so.stereo, d.sonify.stereo, 0, 1), 3),
    engine: pick(so.engine, WAVE_ENGINES, d.sonify.engine),
    peakThresh: roundTo(num(so.peakThresh, d.sonify.peakThresh, 0.01, 0.95), 3),
    maxTracks: Math.round(num(so.maxTracks, d.sonify.maxTracks, 1, WAVE_MAX_TRACKS)),
    maxJump: roundTo(num(so.maxJump, d.sonify.maxJump, 0.1, 12), 3),
    maxGap: roundTo(num(so.maxGap, d.sonify.maxGap, 0, 2), 3),
  };
  p.timbre = {};
  for (const w of WAVE_TIMBRE_WAVES) p.timbre[w] = roundTo(num(s.timbre?.[w], d.timbre[w], 0, 1), 3);
  Object.assign(p.timbre, timbreSpecExtras(s.timbre)); // Mix | ƒ(x) (shared timbre synthesis) / 믹스 | ƒ(x)
  p.seed = Math.round(num(s.seed, d.seed, 0, 4294967295));
  // stack links this document receives (core/stack-config.js): moving sources, shared medium / 이 문서가 받는 스택 연결
  const stackIn = normalizeStackIn(s.stackIn, 'wave');
  if (stackIn.length) p.stackIn = stackIn;
  p.tremolo = normalizeTremolo(s.tremolo); // studio output tremolo (sound only, never re-bakes) / 스튜디오 출력 트레몰로
  p.voiceMod = normalizeVoiceMod(s.voiceMod); // per-voice tremolo / vibrato (sound only) / 보이스별 변조
  const vw = s.view || {};
  p.view = {
    tMin: num(vw.tMin, d.view.tMin, -30, 300),
    tMax: num(vw.tMax, d.view.tMax, -29, 301),
    midiMin: num(vw.midiMin, d.view.midiMin, -12, 140),
    midiMax: num(vw.midiMax, d.view.midiMax, -11, 141),
    color: pick(vw.color, WAVE_COLORS, d.view.color),
    showRidges: vw.showRidges !== false,
    showGrid: vw.showGrid !== false,
  };
  if (p.view.tMax < p.view.tMin + 0.25) p.view.tMax = p.view.tMin + 0.25;
  if (p.view.midiMax < p.view.midiMin + 2) p.view.midiMax = p.view.midiMin + 2;
  return p;
}

/** The fields that decide the simulation (cache signature). Sound / view fields are excluded. */
export function wavePhysics(p) {
  return {
    eq: p.eq, Nx: p.Nx, pLo: p.pLo, pHi: p.pHi, length: p.length, bakeRate: p.bakeRate, simSpeed: p.simSpeed,
    speed: p.speed, cfl: p.cfl, c: p.c.customPoints.map((q) => (q.handles?.length ? [q.x, q.y, q.handles.map((h) => [h.u, h.y])] : [q.x, q.y])), cLo: p.cLo, cHi: p.cHi,
    damping: p.damping, dispersion: p.dispersion, mass: p.mass, boundary: p.boundary,
    stack: p.stackIn ? stackSig(p.stackIn) : '', // what the stack links carry (core/stack-port.js) / 스택 연결이 실어 오는 것
    init: p.init, drivers: p.drivers, gs: p.gs, qm: p.qm, dif: p.dif, nl: p.nl, ex: p.ex, fp: p.fp, tr: p.tr, seed: p.seed,
    x: waveExtraPhysics(p),
    compose: waveComposePhysics(p),
  };
}

export const waveSignature = (p) => JSON.stringify(wavePhysics(p));

// ==========================================================================
// 1b. Range over time: moving lowest / highest pitch / 시간에 따른 음역 경계
// ==========================================================================
//
// The simulation always runs on the string as it is at rest (Lowest … Highest pitch). A moving edge does not
// change the physics: at every frame the baked string is spread over [lo(t), hi(t)], like a rubber band that is
// stretched while the wave rides on it. So it is not a moving wall — nothing reflects off the motion and there
// is no Doppler shift — and it costs no re-simulation. The result is laid on one fixed pitch grid that covers
// the whole excursion, so every reader of a bake (bank, ridges, canvas, Manager) works unchanged.
// 시뮬레이션은 늘 정지 상태의 줄 위에서 돈다. 움직이는 경계는 물리를 바꾸지 않고, 프레임마다 베이킹된 줄을
// [lo(t), hi(t)]에 다시 펼친다 (고무줄을 늘이는 것과 같음 — 움직이는 벽이 아니므로 반사·도플러 없음, 재시뮬레이션 없음).

/** Deterministic value in [−1, 1] for an integer node (no generator state). / 정수 노드의 결정적 난수 */
function edgeNoise(seed, k) {
  let a = (Math.imul(k | 0, 0x9e3779b1) ^ seed) >>> 0;
  a = Math.imul(a ^ (a >>> 15), 1 | a);
  a = (a + Math.imul(a ^ (a >>> 7), 61 | a)) ^ a;
  return ((a ^ (a >>> 14)) >>> 0) / 2147483648 - 1;
}

function edgeEnv(mod, x) {
  if (mod.env === 'off') return 0;
  const pts = mod.pts;
  let k = 0;
  while (k < pts.length - 2 && x >= pts[k + 1].x) k++;
  const a = pts[k];
  const b = pts[k + 1];
  if (mod.env === 'step') return x >= b.x ? b.d : a.d;
  let u = clamp((x - a.x) / Math.max(1e-9, b.x - a.x), 0, 1);
  if (mod.env === 'smooth') u = u * u * (3 - 2 * u);
  return a.d + (b.d - a.d) * u;
}

function edgeShake(mod, sec, x, seed) {
  if (mod.shake === 'off' || !(mod.depth > 0)) return 0;
  const ph = sec * mod.rate + mod.phase;
  const k = Math.floor(ph);
  const fr = ph - k;
  let v;
  if (mod.shake === 'tri') v = fr < 0.25 ? 4 * fr : fr < 0.75 ? 2 - 4 * fr : 4 * fr - 4;
  else if (mod.shake === 'square') v = fr < 0.5 ? 1 : -1;
  else if (mod.shake === 'random') v = lerp(edgeNoise(seed, k), edgeNoise(seed, k + 1), fr * fr * (3 - 2 * fr));
  else if (mod.shake === 'steps') v = edgeNoise(seed, k);
  else v = Math.sin(2 * Math.PI * ph);
  return mod.depth * (mod.fade === 'in' ? x : mod.fade === 'out' ? 1 - x : 1) * v;
}

const edgeModActive = (mod) => (mod.env !== 'off' && mod.pts.some((q) => q.d !== 0)) || (mod.shake !== 'off' && mod.depth > 0);

/** Does either edge of the range move? / 음역의 가장자리가 움직이는가 */
export function waveEdgeActive(p) {
  const e = p?.edge;
  return !!e && (edgeModActive(e.lo) || (e.link === 'off' && edgeModActive(e.hi)));
}

/** Offsets [st] of the two edges at a piece time (before the pitch limits). / 두 가장자리의 오프셋 */
export function waveEdgeOffsets(p, sec) {
  const e = p.edge;
  const s = clamp(sec, 0, p.length);
  const x = s / Math.max(1e-9, p.length);
  const lo = edgeEnv(e.lo, x) + edgeShake(e.lo, s, x, (p.seed ^ 0x51ed270b) >>> 0);
  const hi = e.link === 'parallel' ? lo : e.link === 'mirror' ? -lo : edgeEnv(e.hi, x) + edgeShake(e.hi, s, x, (p.seed ^ 0xa3c59ac3) >>> 0);
  return { lo, hi };
}

/**
 * Lowest / highest pitch at a piece time: lo(t) = pLo + envelope + shake, hi(t) likewise (or tied to the
 * lowest: 'parallel' moves the range as a whole, 'mirror' makes it breathe). Kept inside 0 … 127 and at least
 * WAVE_EDGE_MIN_SPAN apart.
 * 곡 시각의 최저·최고 음고 (연결: parallel = 음역 전체 이동, mirror = 음역이 숨쉬듯 넓어졌다 좁아짐).
 */
export function waveEdgeAt(p, sec) {
  if (!waveEdgeActive(p)) return { lo: p.pLo, hi: p.pHi };
  const o = waveEdgeOffsets(p, sec);
  const lo = clamp(p.pLo + o.lo, WAVE_EDGE_PITCH.lo, WAVE_EDGE_PITCH.hi - WAVE_EDGE_MIN_SPAN);
  return { lo, hi: clamp(p.pHi + o.hi, lo + WAVE_EDGE_MIN_SPAN, WAVE_EDGE_PITCH.hi) };
}

/** Frame grid of a bake without simulating (same rule as simulateWave). / 시뮬레이션 없이 프레임 격자 */
function waveFrameGrid(p) {
  const maxFrames = Math.max(2, Math.floor(WAVE_MAX_CELLS / p.Nx));
  const frames = Math.round(p.length * p.bakeRate) + 1;
  return frames > maxFrames ? { frames: maxFrames, rate: (maxFrames - 1) / p.length } : { frames, rate: p.bakeRate };
}

const edgeExtentMemo = new WeakMap(); // params → { lo, hi }

/** The lowest and highest pitch the range reaches over the whole piece. / 곡 전체에서 음역이 닿는 범위 */
export function waveEdgeExtent(p) {
  if (!waveEdgeActive(p)) return { lo: p.pLo, hi: p.pHi };
  let hit = edgeExtentMemo.get(p);
  if (!hit) {
    const { frames, rate } = waveFrameGrid(p);
    let lo = Infinity;
    let hi = -Infinity;
    for (let f = 0; f < frames; f++) {
      const r = waveEdgeAt(p, f / rate);
      if (r.lo < lo) lo = r.lo;
      if (r.hi > hi) hi = r.hi;
    }
    hit = { lo, hi };
    edgeExtentMemo.set(p, hit);
  }
  return hit;
}

const edgeCache = new WeakMap(); // raw bake → Map(edge key → spread bake)
const EDGE_CACHE_SIZE = 3;

/**
 * Spread a baked field over the moving range. Returns `raw` itself when no edge moves; otherwise a bake of
 * the same shape on the grid [min lo(t), max hi(t)] (same bin count) with `edge = { lo, hi }` (per frame).
 * A frame reads the string at s = (m − lo)/(hi − lo); when the string is squeezed below the bin spacing the
 * strongest value under the bin is kept (so a fine pattern does not cancel to silence). Outside the range: 0.
 * Cached per raw bake + edge settings; the simulation is never run again.
 * 베이킹된 장을 움직이는 음역에 펼침. 경계가 안 움직이면 raw 그대로. 줄이 빈 간격보다 촘촘히 눌리면 빈 아래의
 * 가장 센 값을 남김 (촘촘한 무늬가 상쇄되어 무음이 되지 않게). 음역 밖은 0. 시뮬레이션은 다시 돌지 않음.
 */
export function applyWaveEdge(raw, p) {
  if (!waveEdgeActive(p)) return raw;
  const key = `${JSON.stringify(p.edge)}|${p.pLo}|${p.pHi}|${p.length}|${p.seed}`;
  let per = edgeCache.get(raw);
  if (!per) edgeCache.set(raw, per = new Map());
  const hit = per.get(key);
  if (hit) {
    per.delete(key);
    per.set(key, hit);
    return hit;
  }
  const { N, frames, rate } = raw;
  const lo = new Float32Array(frames);
  const hi = new Float32Array(frames);
  let gLo = Infinity;
  let gHi = -Infinity;
  for (let f = 0; f < frames; f++) {
    const r = waveEdgeAt(p, f / rate);
    lo[f] = r.lo;
    hi[f] = r.hi;
    if (lo[f] < gLo) gLo = lo[f];
    if (hi[f] > gHi) gHi = hi[f];
  }
  const dp = (gHi - gLo) / (N - 1);
  const U = new Float32Array(frames * N);
  const W = new Float32Array(frames * N);
  const top = N - 1;
  for (let f = 0; f < frames; f++) {
    const row = f * N;
    const k = top / (hi[f] - lo[f]); // string cells per semitone / 반음당 줄 격자 수
    const r = dp * k; // string cells under one output bin / 출력 빈 하나에 들어가는 줄 격자 수
    const half = 0.5 * r;
    for (let o = 0; o < N; o++) {
      const s = (gLo + o * dp - lo[f]) * k;
      if (s < -1e-6 || s > top + 1e-6) continue;
      const sc = s < 0 ? 0 : s > top ? top : s;
      const i = sc >= top ? top - 1 : Math.floor(sc);
      const a = sc - i;
      let u = raw.U[row + i] + (raw.U[row + i + 1] - raw.U[row + i]) * a;
      let w = raw.W[row + i] + (raw.W[row + i + 1] - raw.W[row + i]) * a;
      if (r > 1.25) {
        const j1 = Math.min(top, Math.floor(sc + half));
        for (let j = Math.max(0, Math.ceil(sc - half)); j <= j1; j++) {
          const uj = raw.U[row + j];
          if ((uj < 0 ? -uj : uj) > (u < 0 ? -u : u)) u = uj;
          if (raw.W[row + j] > w) w = raw.W[row + j];
        }
      }
      U[row + o] = u;
      W[row + o] = w;
    }
  }
  const out = { ...raw, sig: `${raw.sig}|edge:${key}`, pLo: gLo, pHi: gHi, dp, U, W, edge: { lo, hi } };
  per.set(key, out);
  while (per.size > EDGE_CACHE_SIZE) per.delete(per.keys().next().value);
  return out;
}

// ==========================================================================
// 2. Medium and initial state / 매질과 초기 상태
// ==========================================================================

/** c(x) per grid point in st / model second. / 격자점별 파속 */
export function mediumProfile(p, N = p.Nx) {
  const c = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const y = clamp(evaluateCurveObjectY(p.c, N > 1 ? i / (N - 1) : 0, { raw: true }), 0, 1);
    c[i] = Math.max(0.05, p.speed * lerp(p.cLo, p.cHi, y));
  }
  return c;
}

function smoothNoise(N, sigmaBins, rng, out) {
  const raw = new Float64Array(N);
  for (let i = 0; i < N; i++) raw[i] = rng() * 2 - 1;
  const s = Math.max(0.5, sigmaBins);
  const K = Math.min(N, Math.ceil(3 * s));
  let peak = 1e-12;
  for (let i = 0; i < N; i++) {
    let acc = 0;
    let wsum = 0;
    for (let j = -K; j <= K; j++) {
      const q = i + j;
      if (q < 0 || q >= N) continue;
      const w = Math.exp(-0.5 * (j / s) * (j / s));
      acc += w * raw[q];
      wsum += w;
    }
    out[i] = acc / wsum;
    if (Math.abs(out[i]) > peak) peak = Math.abs(out[i]);
  }
  for (let i = 0; i < N; i++) out[i] /= peak;
}

/** Shape of one initial-condition item on the grid (amplitude included). / 초기 조건 한 항목 */
function initShape(it, p, N, dx, c, rng, f) {
  const L = (N - 1) * dx;
  const x0 = it.x * L;
  const w = Math.max(0.25, it.width);
  const A = it.amp;
  const i0 = clamp(Math.round(it.x * (N - 1)), 0, N - 1);
  if (it.kind === 'noise') {
    smoothNoise(N, w / dx, rng, f);
    for (let i = 0; i < N; i++) f[i] *= A;
    return 0;
  }
  let vel = clamp(it.velocity, -1, 1);
  let wk = w;
  if (it.kind === 'kink') {
    vel = clamp(it.velocity, -0.95, 0.95);
    if (p.eq === 'sg' && p.mass > 1e-6) wk = Math.max(dx, (c[i0] / p.mass) * Math.sqrt(1 - vel * vel));
    if (p.eq === 'phi4' && p.mass > 1e-6) wk = Math.max(dx, ((2 * c[i0]) / p.mass) * Math.sqrt(1 - vel * vel));
  }
  for (let i = 0; i < N; i++) {
    const x = i * dx;
    const r = x - x0;
    let v = 0;
    switch (it.kind) {
      case 'tri': v = A * Math.max(0, 1 - Math.abs(r) / w); break;
      case 'box': {
        const e = Math.max(dx, 0.3);
        v = A * 0.5 * (Math.tanh((r + w) / e) - Math.tanh((r - w) / e));
        break;
      }
      case 'standing': {
        const xi = N > 1 ? i / (N - 1) : 0;
        if (p.boundary === 'free') v = A * Math.cos(it.mode * Math.PI * xi);
        else if (p.boundary === 'periodic') v = A * Math.sin((2 * Math.PI * it.mode * i) / N);
        else v = A * Math.sin(it.mode * Math.PI * xi);
        break;
      }
      case 'kink': {
        const a = 4 * Math.atan(Math.exp(clamp(r / wk, -40, 40)));
        v = p.eq === 'sg' ? Math.sign(A || 1) * a : (A * a) / (2 * Math.PI);
        break;
      }
      default: v = A * Math.exp(-0.5 * (r / w) * (r / w));
    }
    f[i] = v;
  }
  return it.kind === 'standing' ? 0 : vel;
}

/**
 * Initial displacement u₀ and velocity v₀ (one-way launch: v₀ = −vel·c·∂f/∂x). For Gray–Scott:
 * the shapes seed the activator, v = ¼|f|, u = 1 − ½|f|.
 * 초기 변위·속도 (한 방향 발사: v₀ = −vel·c·f′). Gray–Scott은 활성자 씨앗으로 사용.
 */
export function buildInitialState(p, N, dx, c) {
  const rng = createSeededRandom(p.seed);
  const u0 = new Float64Array(N);
  const v0 = new Float64Array(N);
  const f = new Float64Array(N);
  const gs = p.eq === 'gs';
  if (gs) u0.fill(1);
  if (p.eq === 'phi4') {
    // φ⁴: the field rests in the vacuum −1. Kinks are walls between the two vacua, so they multiply:
    // u = s·Π tanh((x − xᵢ − vᵢcᵢt)/wᵢ); the first one (lowest) decides which way the walls alternate.
    // φ⁴: 장은 진공 −1에 놓임. 킨크는 두 진공 사이의 벽이므로 곱으로 합성 (가장 낮은 킨크가 방향을 정함).
    const kinks = p.init.filter((it) => it.kind === 'kink').sort((a, b) => a.x - b.x);
    const L = (N - 1) * dx;
    const field = (t, out) => {
      const s = kinks.length ? (kinks[0].amp < 0 ? 1 : -1) * (kinks.length % 2 ? -1 : 1) : -1;
      for (let i = 0; i < N; i++) {
        let v = s;
        for (const it of kinks) {
          const ci = c[clamp(Math.round(it.x * (N - 1)), 0, N - 1)];
          const vel = clamp(it.velocity, -0.95, 0.95);
          const w = Math.max(dx, ((2 * ci) / Math.max(1e-6, p.mass)) * Math.sqrt(1 - vel * vel));
          v *= Math.tanh(clamp((i * dx - it.x * L - vel * ci * t) / w, -40, 40));
        }
        out[i] = v;
      }
    };
    const eps = 1e-4;
    const back = new Float64Array(N);
    field(0, u0);
    field(-eps, back);
    for (let i = 0; i < N; i++) v0[i] = (u0[i] - back[i]) / eps;
  }
  for (const it of p.init) {
    if (p.eq === 'phi4' && it.kind === 'kink') continue;
    const vel = initShape(it, p, N, dx, c, rng, f);
    if (gs) {
      for (let i = 0; i < N; i++) {
        const a = Math.min(1, Math.abs(f[i]));
        v0[i] = Math.min(1, v0[i] + 0.25 * a);
        u0[i] = Math.max(0, u0[i] - 0.5 * a);
      }
      continue;
    }
    for (let i = 0; i < N; i++) {
      u0[i] += f[i];
      if (vel !== 0) {
        const l = i > 0 ? f[i - 1] : f[i];
        const r = i < N - 1 ? f[i + 1] : f[i];
        const span = (i > 0 ? 1 : 0) + (i < N - 1 ? 1 : 0);
        v0[i] -= (vel * c[i] * (r - l)) / Math.max(1, span) / dx;
      }
    }
  }
  return { u0, v0 };
}

function driverEnv(t, d) {
  const s = t - d.t0;
  if (s < 0) return 0;
  let e = s < d.ramp ? 0.5 - 0.5 * Math.cos((Math.PI * s) / d.ramp) : 1;
  if (d.dur > 0) {
    const r = d.t0 + d.dur - t;
    if (r <= 0) return 0;
    if (r < d.ramp) e *= 0.5 - 0.5 * Math.cos((Math.PI * r) / d.ramp);
  }
  return e;
}

/** Drivers in grid form: bin weights, angular frequency, model-time window. / 구동 지점 전처리 */
function prepareDrivers(drivers, N, dx = 1) {
  return (drivers || []).map((d) => {
    const pos = clamp(d.x, 0, 1) * (N - 1);
    const i0 = Math.min(N - 2, Math.floor(pos));
    const dur = Math.max(0, d.dur || 0);
    // vel: the source moves [st / model second → cells per second] / 음원 이동 속도 (격자/초)
    // path (stack link): the source follows a pitch line; { pts, pLo, rate } with rate = model seconds per document second
    // path (스택 연결): 음원이 음고 선을 따라감
    return { i0, w1: pos - i0, w0: 1 - (pos - i0), pos0: pos, vel: (Number(d.vel) || 0) / dx, dx, path: d.path || null, omega: 2 * Math.PI * d.hz, amp: d.amp, t0: d.t0 || 0, dur, ramp: dur > 0 ? Math.min(0.1, dur / 4) : 0.1 };
  });
}

/** Put a moving driver at its place for time t; false when it has left the string. / 움직이는 구동원의 현재 위치 */
function placeDriver(d, t, N) {
  if (!d.vel && !d.path) return true;
  let pos;
  if (d.path) {
    const m = lineAt(d.path.pts, t / d.path.rate);
    if (!Number.isFinite(m)) return false; // before / after the line, or at a break / 선의 앞뒤·끊김
    pos = (m - d.path.pLo) / d.dx;
  } else pos = d.pos0 + d.vel * Math.max(0, t - d.t0);
  if (pos < 0 || pos > N - 1) return false;
  d.i0 = Math.min(N - 2, Math.floor(pos));
  d.w1 = pos - d.i0;
  d.w0 = 1 - d.w1;
  return true;
}

// ==========================================================================
// 3. Solvers / 풀이기
// ==========================================================================

/**
 * Leapfrog solver for wave / kg / sg. Arrays are padded with 2 ghost cells per side
 * (index = bin + sim.G). `u` is the level at time t, `up` the level at t − dt.
 * wave/kg/sg용 leapfrog 풀이기 (양쪽 고스트 2칸). u = 시각 t, up = t − dt.
 * @param {{ eq?: string, N: number, dx: number, c: Float64Array, boundary?: string, cfl?: number,
 *   damping?: number, dispersion?: number, mass?: number, u0: Float64Array, v0?: Float64Array,
 *   drivers?: Array<{x:number,hz:number,amp:number,t0:number,dur:number}> }} cfg  (times in model seconds)
 */
export function createWaveSim(cfg) {
  const N = cfg.N;
  const dx = cfg.dx;
  const eq = cfg.eq || 'wave';
  const boundary = cfg.boundary || 'fixed';
  const periodic = boundary === 'periodic';
  const c = cfg.c;
  const cc = new Float64Array(N);
  let cmax = 1e-9;
  for (let i = 0; i < N; i++) {
    cc[i] = c[i] * c[i];
    if (c[i] > cmax) cmax = c[i];
  }
  const disp = eq === 'wave' ? Math.max(0, cfg.dispersion || 0) : 0;
  const m2 = eq === 'kg' || eq === 'sg' || eq === 'phi4' ? (cfg.mass || 0) * (cfg.mass || 0) : 0;
  const sg = eq === 'sg';
  const phi4 = eq === 'phi4'; // u_tt = c²u_xx + ½m²(u − u³): vacua ±1, small waves around them have mass m / 진공 ±1
  // Kirchhoff string: c² × (1 + β·∫u_x²dx). Pump: c² × (1 + depth·sin ωt). Both scale the whole medium at once.
  // 키르히호프 현 · 펌프: 둘 다 매질 전체의 c²에 곱해지는 배율
  const beta = eq === 'kirchhoff' ? Math.max(0, cfg.kirchhoff || 0) : 0;
  const pumpDepth = clamp(cfg.pump?.depth || 0, 0, 0.95);
  const pumpW = 2 * Math.PI * (cfg.pump?.hz || 0);
  let stretchMax = 1;
  if (beta > 0) {
    // the stretch S = ∫u_x²dx is largest when all the energy is in it: βS²/2 + S = Q / 늘어남의 상한
    let S0 = 0;
    let K0 = 0;
    for (let i = 0; i < N - 1; i++) { const d = cfg.u0[i + 1] - cfg.u0[i]; S0 += (d * d) / dx; }
    if (cfg.v0) for (let i = 0; i < N; i++) K0 += ((cfg.v0[i] * cfg.v0[i]) / (c[i] * c[i])) * dx;
    const Q = K0 + S0 + 0.5 * beta * S0 * S0;
    stretchMax = (1 + (-1 + Math.sqrt(1 + 2 * beta * Q))) * 1.5 + ((cfg.drivers || []).length ? 1 : 0);
  }
  // mod (composition): per-cell multipliers that may change between steps — ccMul × c², selfW × the own mass term,
  // k = extra linear spring, f = extra force, nl = [{ w, m2, kind }] mass terms of other media. ccMax / kMax bound them.
  // mod (합성): 스텝 사이에 바뀔 수 있는 칸별 계수 — c² 배율, 자기 질량항 가중치, 추가 용수철, 추가 힘, 다른 매질의 질량항
  const mod = cfg.mod || null;
  const scMax = stretchMax * (1 + pumpDepth) * (mod ? Math.max(1, mod.ccMax || 1) : 1);
  let sc = 1; // present multiplier of c² / c²의 현재 배율
  const gamma = Math.max(0, cfg.damping || 0);
  const idx2 = 1 / (dx * dx);
  const idx4 = idx2 * idx2;

  // Stability: Δt ≤ 2/ω_max, ω_max² = 4c²/dx²·(1 + 4D/dx²) + m². With D = m = 0 this is CFL ≤ 1.
  // 안정 조건: Δt ≤ 2/ω_max. D = m = 0이면 CFL ≤ 1.
  const wmax2 = 4 * cmax * cmax * scMax * idx2 * (1 + 4 * disp * idx2) + m2 + (mod ? mod.kMax || 0 : 0);
  const dtLimit = (2 / Math.sqrt(wmax2)) * (disp > 0 || m2 > 0 || mod ? 0.98 : 1);
  const cflReq = Number.isFinite(cfg.cfl) ? cfg.cfl : 0.9;
  const cEff = cmax * Math.sqrt(scMax);
  const dtReq = (Math.max(0.02, cflReq) * dx) / cEff;
  const dt = Math.min(dtReq, dtLimit, (1 * dx) / cEff);
  const clamped = dtReq > dt * (1 + 1e-9);
  const dt2 = dt * dt;
  const g = (gamma * dt) / 2;
  const ig = 1 / (1 + g);
  const gm = 1 - g;

  let u = new Float64Array(N + 2 * G);
  let up = new Float64Array(N + 2 * G);
  let un = new Float64Array(N + 2 * G);
  const drv = prepareDrivers(cfg.drivers, N, dx);
  const b0 = cfg.u0[0];
  const b1 = cfg.u0[N - 1];
  const kL = (c[0] * dt - dx) / (c[0] * dt + dx);
  const kR = (c[N - 1] * dt - dx) / (c[N - 1] * dt + dx);

  function ghosts(a) {
    const e = N + G - 1; // last real index
    if (boundary === 'free') {
      a[1] = a[3]; a[0] = a[4]; a[e + 1] = a[e - 1]; a[e + 2] = a[e - 2];
    } else if (periodic) {
      a[1] = a[e]; a[0] = a[e - 1]; a[e + 1] = a[G]; a[e + 2] = a[G + 1];
    } else if (boundary === 'absorbing') {
      a[1] = 2 * a[2] - a[3]; a[0] = 2 * a[1] - a[2]; a[e + 1] = 2 * a[e] - a[e - 1]; a[e + 2] = 2 * a[e + 1] - a[e];
    } else {
      a[1] = 2 * a[2] - a[3]; a[0] = 2 * a[2] - a[4]; a[e + 1] = 2 * a[e] - a[e - 1]; a[e + 2] = 2 * a[e] - a[e - 2];
    }
  }

  /** Right-hand side F(u) at bin i (ghosts must be current). / 우변 F(u) */
  function force(a, i) {
    const k = i + G;
    const c2 = mod ? sc * cc[i] * mod.ccMul[i] : sc * cc[i];
    let F = c2 * (a[k - 1] - 2 * a[k] + a[k + 1]) * idx2;
    if (disp > 0) F -= c2 * disp * (a[k - 2] - 4 * a[k - 1] + 6 * a[k] - 4 * a[k + 1] + a[k + 2]) * idx4;
    if (m2 > 0) F -= (mod ? mod.selfW[i] : 1) * (phi4 ? 0.5 * m2 * (a[k] * a[k] * a[k] - a[k]) : m2 * (sg ? Math.sin(a[k]) : a[k]));
    if (mod) {
      const x = a[k];
      F += mod.f[i] - mod.k[i] * x;
      for (let n = 0; n < mod.nl.length; n++) {
        const tm = mod.nl[n];
        if (tm.w[i] > 0) F -= tm.w[i] * (tm.kind === 'phi4' ? 0.5 * tm.m2 * (x * x * x - x) : tm.m2 * (tm.kind === 'sg' ? Math.sin(x) : x));
      }
    }
    return F;
  }

  /** Multiplier of c² for level `a` at time t (ghost cells not needed). / 시각 t의 c² 배율 */
  function scaleAt(a, t) {
    let s = 1;
    if (beta > 0) {
      let S = 0;
      for (let i = 0; i < N - 1; i++) { const d = a[i + G + 1] - a[i + G]; S += d * d; }
      s = Math.min(1 + (beta * S) / dx, stretchMax);
    }
    return pumpDepth > 0 ? s * (1 + pumpDepth * Math.sin(pumpW * t)) : s;
  }

  // Level 0 and the Taylor back-step u(−dt) = u₀ − dt·v₀ + ½dt²·(F(u₀) − γv₀). / 첫 스텝
  for (let i = 0; i < N; i++) u[i + G] = cfg.u0[i];
  ghosts(u);
  sc = scaleAt(u, 0);
  for (let i = 0; i < N; i++) {
    const v = cfg.v0 ? cfg.v0[i] : 0;
    up[i + G] = u[i + G] - dt * v + 0.5 * dt2 * (force(u, i) - gamma * v);
  }
  const hold = boundary === 'fixed';
  if (hold) { up[G] = b0; up[N + G - 1] = b1; }

  const sim = {
    N, dx, dt, G, clamped,
    /** Courant number c_max·Δt/dx actually used. / 실제 쿠랑 수 */
    cfl: (cEff * dt) / dx,
    /** Present multiplier of c² (Kirchhoff stretch × pump). / c²의 현재 배율 */
    get scale() { return sc; },
    t: 0,
    steps: 0,
    get u() { return u; },
    get up() { return up; },
    step() {
      ghosts(u);
      if (beta > 0 || pumpDepth > 0) sc = scaleAt(u, sim.t);
      const lo = hold || boundary === 'absorbing' ? 1 : 0;
      const hi = hold || boundary === 'absorbing' ? N - 2 : N - 1;
      for (let i = lo; i <= hi; i++) {
        const k = i + G;
        un[k] = (2 * u[k] - gm * up[k] + dt2 * force(u, i)) * ig;
      }
      for (let j = 0; j < drv.length; j++) {
        const d = drv[j];
        const e = driverEnv(sim.t, d);
        if (e === 0 || !placeDriver(d, sim.t, N)) continue;
        // point source s(t)·δ(x − x₀): radiates amplitude S/(2cω) → S = amp·2cω / 점 파원
        const S = (d.amp * 2 * c[d.i0] * d.omega * e * Math.cos(d.omega * (sim.t - d.t0)) * dt2 * ig) / dx;
        if (d.i0 >= lo && d.i0 <= hi) un[d.i0 + G] += S * d.w0;
        if (d.i0 + 1 >= lo && d.i0 + 1 <= hi) un[d.i0 + 1 + G] += S * d.w1;
      }
      if (hold) {
        un[G] = b0;
        un[N + G - 1] = b1;
      } else if (boundary === 'absorbing') {
        // Mur 1st-order absorbing boundary / Mur 1차 흡수 경계
        un[G] = u[G + 1] + kL * (un[G + 1] - u[G]);
        un[N + G - 1] = u[N + G - 2] + kR * (un[N + G - 2] - u[N + G - 1]);
      }
      const tmp = up;
      up = u;
      u = un;
      un = tmp;
      sim.t += dt;
      sim.steps++;
    },
    /**
     * Discrete energy of the staggered pair (up, u) in the weighted norm Σ u_t²/c² + u_x²
     * (exactly conserved by the scheme for the linear, undamped, undriven problem).
     * 엇갈린 쌍 (up, u)의 이산 에너지 — 선형·무감쇠·무구동 문제에서 스킴이 정확히 보존.
     */
    energy() {
      ghosts(u);
      ghosts(up);
      let e = 0;
      for (let i = 0; i < N; i++) {
        const k = i + G;
        const wk = periodic || (i > 0 && i < N - 1) ? 1 : 0.5;
        const v = (u[k] - up[k]) / dt;
        e += (0.5 * wk * v * v) / cc[i];
        if (m2 > 0 && phi4) { const q = 0.25 * (u[k] + up[k]) * (u[k] + up[k]) - 1; e += (0.125 * wk * m2 * q * q) / cc[i]; } else
        if (m2 > 0) e += sg ? (wk * m2 * (1 - Math.cos(0.5 * (u[k] + up[k])))) / cc[i] : (0.5 * wk * m2 * u[k] * up[k]) / cc[i];
        if (disp > 0) e += 0.5 * wk * disp * (u[k - 1] - 2 * u[k] + u[k + 1]) * (up[k - 1] - 2 * up[k] + up[k + 1]) * idx4;
        if (i < N - 1 || periodic) e += 0.5 * (u[k + 1] - u[k]) * (up[k + 1] - up[k]) * idx2;
      }
      return e * dx;
    },
  };
  return sim;
}

/**
 * Gray–Scott explicit-Euler solver (time in t.u.). `dtReq` is the frame step; it is split into
 * sub-steps so that D_max·Δt/dx² ≤ 0.45 and Δt ≤ 1. Fixed / absorbing = Dirichlet (u = 1, v = 0),
 * free = no flux, periodic = wrap. / Gray–Scott 양해 오일러 풀이기 (안정 조건 자동 클램프).
 */
export function createGsSim(cfg) {
  const { N, dx, Du, Dv, F, k } = cfg;
  const boundary = cfg.boundary || 'free';
  const Dmax = Math.max(Du, Dv, 1e-9);
  const dtReq = Math.max(1e-6, cfg.dtReq || 1);
  const dtLimit = Math.min(1, (0.45 * dx * dx) / Dmax);
  const sub = Math.max(1, Math.ceil(dtReq / dtLimit - 1e-9));
  const dt = dtReq / sub;
  let u = Float64Array.from(cfg.u0);
  let v = Float64Array.from(cfg.v0);
  let un = new Float64Array(N);
  let vn = new Float64Array(N);
  const drv = prepareDrivers(cfg.drivers, N, dx);
  const idx2 = 1 / (dx * dx);
  const dirichlet = boundary === 'fixed' || boundary === 'absorbing';
  const periodic = boundary === 'periodic';
  const sim = {
    N, dx, dt, sub,
    /** Diffusion number D_max·Δt/dx². / 확산 수 */
    cfl: (Dmax * dt) / (dx * dx),
    clamped: sub > 1,
    t: 0,
    steps: 0,
    get u() { return u; },
    get v() { return v; },
    step() {
      for (let i = 0; i < N; i++) {
        const l = i > 0 ? i - 1 : periodic ? N - 1 : 1;
        const r = i < N - 1 ? i + 1 : periodic ? 0 : N - 2;
        const uvv = u[i] * v[i] * v[i];
        let a = u[i] + dt * (Du * (u[l] - 2 * u[i] + u[r]) * idx2 - uvv + F * (1 - u[i]));
        let b = v[i] + dt * (Dv * (v[l] - 2 * v[i] + v[r]) * idx2 + uvv - (F + k) * v[i]);
        if (!(a >= 0)) a = 0; else if (a > 1.1) a = 1.1;
        if (!(b >= 0)) b = 0; else if (b > 1.1) b = 1.1;
        un[i] = a;
        vn[i] = b;
      }
      for (let j = 0; j < drv.length; j++) {
        const d = drv[j];
        const e = driverEnv(sim.t, d);
        if (e === 0 || !placeDriver(d, sim.t, N)) continue;
        const s = dt * 0.05 * Math.abs(d.amp) * e * (0.5 + 0.5 * Math.cos(d.omega * (sim.t - d.t0)));
        vn[d.i0] = Math.min(1.1, vn[d.i0] + s * d.w0);
        vn[d.i0 + 1] = Math.min(1.1, vn[d.i0 + 1] + s * d.w1);
      }
      if (dirichlet) { un[0] = 1; un[N - 1] = 1; vn[0] = 0; vn[N - 1] = 0; }
      let tmp = u; u = un; un = tmp;
      tmp = v; v = vn; vn = tmp;
      sim.t += dt;
      sim.steps++;
    },
  };
  return sim;
}

// ==========================================================================
// 3b. Schrödinger and diffusion solvers / 슈뢰딩거·확산 풀이기
// ==========================================================================

/** Hermite function H_n(ξ)·e^(−ξ²/2) by the stable three-term recurrence (unnormalised). / 에르미트 함수 */
export function hermiteFunction(n, xi) {
  let a = 1;
  let b = 2 * xi;
  if (n === 0) return a * Math.exp(-0.5 * xi * xi);
  for (let k = 1; k < n; k++) {
    const c = 2 * xi * b - 2 * k * a;
    a = b;
    b = c;
  }
  // rescale by √(2ⁿ n!) so that all modes have a comparable peak (≈ 1) / 모드 크기 정규화
  let norm = 1;
  for (let k = 1; k <= n; k++) norm *= Math.sqrt(2 * k);
  return (b / norm) * Math.exp(-0.5 * xi * xi);
}

/** Harmonic ground-state length ℓ = √(2D/Ω) (st) — a Gaussian of this width is a coherent state. / 조화 진동자 길이 */
export const harmonicLength = (qm) => Math.sqrt((2 * qm.D) / Math.max(1e-9, qm.omega));

/** Potential V(x) [1/s] on the grid. / 격자 위 퍼텐셜 */
export function potentialProfile(p, N, dx) {
  const V = new Float64Array(N);
  const L = (N - 1) * dx;
  const qm = p.qm;
  if (qm.V === 'harmonic') {
    const kappa = (qm.omega * qm.omega) / (4 * qm.D);
    for (let i = 0; i < N; i++) { const r = i * dx - 0.5 * L; V[i] = kappa * r * r; }
  } else if (qm.V === 'barrier') {
    const xb = qm.vx * L;
    const hw = 0.5 * qm.vw * L;
    const e = Math.max(dx, 0.15);
    for (let i = 0; i < N; i++) { const r = i * dx - xb; V[i] = qm.V0 * 0.5 * (Math.tanh((r + hw) / e) - Math.tanh((r - hw) / e)); }
  } else if (qm.V === 'curve') {
    for (let i = 0; i < N; i++) V[i] = qm.V0 * clamp(evaluateCurveObjectY(p.c, N > 1 ? i / (N - 1) : 0, { raw: true }), 0, 1);
  } else if (qm.V === 'lattice' || qm.V === 'bloch') {
    // a row of wells one period apart; 'bloch' adds a steady slope F — the packet then swings instead of sliding
    // 한 주기 간격의 우물 줄; 'bloch'는 일정한 기울기 F를 더함 — 파속이 미끄러지지 않고 왕복
    const F = qm.V === 'bloch' ? qm.F : 0;
    for (let i = 0; i < N; i++) { const r = i * dx - 0.5 * L; const s = Math.sin((Math.PI * r) / qm.a); V[i] = qm.V0 * s * s + F * r; }
  } else if (qm.V === 'double') {
    // two wells at ±b from the chosen place, a hump of height V₀ between them / ±b에 우물 둘, 사이에 높이 V₀의 둔덕
    const xb = qm.vx * L;
    const bb = Math.max(dx, qm.vw * L);
    for (let i = 0; i < N; i++) { const q = ((i * dx - xb) / bb) ** 2 - 1; V[i] = qm.V0 * Math.min(4, q * q); }
  }
  return V;
}

/** Initial ψ₀ = Σ items (envelope · e^(i·k·(x − x₀)), k = velocity·vmax/2D). Returns {re, im}. / 초기 파동함수 */
export function buildSchrodInitial(p, N, dx) {
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const rng = createSeededRandom(p.seed);
  const f = new Float64Array(N);
  const c = new Float64Array(N).fill(1);
  const L = (N - 1) * dx;
  for (const it of p.init) {
    let vel = 0;
    if (it.kind === 'standing' && p.qm.V === 'harmonic') {
      const ell = harmonicLength(p.qm);
      for (let i = 0; i < N; i++) f[i] = it.amp * hermiteFunction(Math.max(0, it.mode - 1), (i * dx - 0.5 * L) / ell);
    } else {
      vel = initShape(it, { ...p, eq: 'schrod' }, N, dx, c, rng, f);
    }
    // Lattice-exact momentum: the 3-point Laplacian has group velocity (2D/dx)·sin(k·dx), so pick k that
    // gives the requested velocity on the grid. / 격자 군속도 (2D/dx)·sin(k·dx)가 요청 속도가 되는 k
    const vg = clamp(vel, -1, 1) * p.qm.vmax;
    const k = Math.sign(vg) * Math.asin(clamp((Math.abs(vg) * dx) / (2 * p.qm.D), 0, 0.98)) / dx;
    const x0 = it.x * L;
    for (let i = 0; i < N; i++) {
      const ph = k * (i * dx - x0);
      re[i] += f[i] * Math.cos(ph);
      im[i] += f[i] * Math.sin(ph);
    }
  }
  return { re, im };
}

/**
 * Crank–Nicolson Schrödinger solver  i·ψ_t = (−D∂ₓₓ + V − iΓ)ψ  (unitary for Γ = 0, unconditionally stable).
 * fixed = Dirichlet ψ = 0 (infinite well), free = Neumann, absorbing = complex absorbing potential Γ at both
 * ends, periodic → treated as fixed. `dtReq` is split into sub-steps (≤ 16) for phase accuracy.
 * CN 슈뢰딩거 풀이기: 놓인 경계(fixed)=무한 우물, absorbing=복소 흡수 퍼텐셜. periodic은 fixed로 처리.
 */
export function createSchrodSim(cfg) {
  const { N, dx, D, V } = cfg;
  const boundary = cfg.boundary === 'periodic' ? 'fixed' : cfg.boundary || 'fixed';
  const idx2 = 1 / (dx * dx);
  const gam = new Float64Array(N);
  if (boundary === 'absorbing') {
    const nAbs = Math.max(4, Math.round(0.12 * N));
    const gmax = (60 * D) / ((nAbs * dx) * (nAbs * dx));
    for (let i = 0; i < nAbs; i++) {
      const q = ((nAbs - i) / nAbs) ** 2;
      gam[i] = gmax * q;
      gam[N - 1 - i] = gmax * q;
    }
  }
  let vmaxAbs = 0;
  for (let i = 0; i < N; i++) vmaxAbs = Math.max(vmaxAbs, Math.abs(V[i]));
  const eChar = vmaxAbs + D * Math.min(4 * idx2, 36);
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const sub = clamp(Math.ceil((dtReq * eChar) / 0.5), 1, 16);
  const dt = dtReq / sub;
  const hd = 0.5 * dt;
  // H as tridiagonal (lo, di = hr + i·hi, up); A = I + (i dt/2)H, B = I − (i dt/2)H.
  const aLoR = new Float64Array(N), aLoI = new Float64Array(N), aUpR = new Float64Array(N), aUpI = new Float64Array(N);
  const bLoR = new Float64Array(N), bLoI = new Float64Array(N), bUpR = new Float64Array(N), bUpI = new Float64Array(N);
  const aDiR = new Float64Array(N), aDiI = new Float64Array(N), bDiR = new Float64Array(N), bDiI = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const edge = i === 0 || i === N - 1;
    if (edge && boundary !== 'free') { aDiR[i] = 1; bDiR[i] = 0; continue; } // Dirichlet row: ψ stays 0
    const lo = -D * idx2 * (i === N - 1 && boundary === 'free' ? 2 : 1);
    const up = -D * idx2 * (i === 0 && boundary === 'free' ? 2 : 1);
    const hr = 2 * D * idx2 + V[i];
    const hi = -gam[i];
    // i·(dt/2)·z = (−hd·zi) + i·(hd·zr)
    if (i > 0) { aLoR[i] = 0; aLoI[i] = hd * lo; bLoR[i] = 0; bLoI[i] = -hd * lo; }
    if (i < N - 1) { aUpR[i] = 0; aUpI[i] = hd * up; bUpR[i] = 0; bUpI[i] = -hd * up; }
    aDiR[i] = 1 - hd * hi; aDiI[i] = hd * hr;
    bDiR[i] = 1 + hd * hi; bDiI[i] = -hd * hr;
  }
  // Thomas forward elimination (constant matrix): c'_i = up_i/den_i, den_i = di_i − lo_i·c'_{i−1}
  const cpR = new Float64Array(N), cpI = new Float64Array(N), idR = new Float64Array(N), idI = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let dR = aDiR[i], dI = aDiI[i];
    if (i > 0) {
      dR -= aLoR[i] * cpR[i - 1] - aLoI[i] * cpI[i - 1];
      dI -= aLoR[i] * cpI[i - 1] + aLoI[i] * cpR[i - 1];
    }
    const m = dR * dR + dI * dI;
    idR[i] = dR / m; idI[i] = -dI / m;
    cpR[i] = aUpR[i] * idR[i] - aUpI[i] * idI[i];
    cpI[i] = aUpR[i] * idI[i] + aUpI[i] * idR[i];
  }
  const re = Float64Array.from(cfg.re0);
  const im = Float64Array.from(cfg.im0);
  if (boundary !== 'free') { re[0] = im[0] = re[N - 1] = im[N - 1] = 0; }
  const rR = new Float64Array(N), rI = new Float64Array(N), dpR = new Float64Array(N), dpI = new Float64Array(N);
  const sim = {
    N, dx, dt, sub,
    /** Phase accuracy number dt·E_char (≤ 1 is accurate). / 위상 정확도 지표 */
    cfl: dt * eChar,
    clamped: sub >= 16 && (dtReq / 16) * eChar > 0.5,
    t: 0,
    steps: 0,
    get re() { return re; },
    get im() { return im; },
    /** ∫|ψ|² dx. / 전체 확률 */
    norm() {
      let s = 0;
      for (let i = 0; i < N; i++) s += re[i] * re[i] + im[i] * im[i];
      return s * dx;
    },
    step() {
      for (let i = 0; i < N; i++) {
        let xr = bDiR[i] * re[i] - bDiI[i] * im[i];
        let xi = bDiR[i] * im[i] + bDiI[i] * re[i];
        if (i > 0) { xr += bLoR[i] * re[i - 1] - bLoI[i] * im[i - 1]; xi += bLoR[i] * im[i - 1] + bLoI[i] * re[i - 1]; }
        if (i < N - 1) { xr += bUpR[i] * re[i + 1] - bUpI[i] * im[i + 1]; xi += bUpR[i] * im[i + 1] + bUpI[i] * re[i + 1]; }
        rR[i] = xr; rI[i] = xi;
      }
      for (let i = 0; i < N; i++) {
        let tr = rR[i], ti = rI[i];
        if (i > 0) {
          tr -= aLoR[i] * dpR[i - 1] - aLoI[i] * dpI[i - 1];
          ti -= aLoR[i] * dpI[i - 1] + aLoI[i] * dpR[i - 1];
        }
        dpR[i] = tr * idR[i] - ti * idI[i];
        dpI[i] = tr * idI[i] + ti * idR[i];
      }
      re[N - 1] = dpR[N - 1]; im[N - 1] = dpI[N - 1];
      for (let i = N - 2; i >= 0; i--) {
        re[i] = dpR[i] - (cpR[i] * re[i + 1] - cpI[i] * im[i + 1]);
        im[i] = dpI[i] - (cpR[i] * im[i + 1] + cpI[i] * re[i + 1]);
      }
      sim.t += dt;
      sim.steps++;
    },
  };
  return sim;
}

/**
 * Diffusion solver  u_t = ν·u_xx + G  (explicit Euler, ν·Δt/dx² ≤ 0.45).
 * The left end is the oscillating wall u(0,t) = A·cos 2πft (Stokes' 2nd problem) for fixed / absorbing;
 * the right end is u = 0 (fixed) or outflow (absorbing). free = no flux, periodic = wrap (wall ignored).
 * 확산 풀이기: 왼쪽 끝이 진동하는 벽(스톡스 제2문제), G는 압력 구배(푸아죄유 시동).
 */
export function createDiffSim(cfg) {
  const { N, dx, nu, boundary } = cfg;
  const G = cfg.force || 0;
  const wallAmp = cfg.wallAmp || 0;
  const w = 2 * Math.PI * (cfg.wallHz || 0);
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  const dtLimit = (0.45 * dx * dx) / Math.max(nu, 1e-9);
  const sub = Math.max(1, Math.ceil(dtReq / dtLimit - 1e-9));
  const dt = dtReq / sub;
  const periodic = boundary === 'periodic';
  const driven = boundary === 'fixed' || boundary === 'absorbing';
  const r = (nu * dt) / (dx * dx);
  let u = Float64Array.from(cfg.u0);
  let un = new Float64Array(N);
  const wall = (t) => wallAmp * Math.cos(w * t);
  if (driven) u[0] = wall(0);
  if (boundary === 'fixed') u[N - 1] = 0;
  const sim = {
    N, dx, dt, sub,
    cfl: r,
    clamped: sub > 1,
    t: 0,
    steps: 0,
    get u() { return u; },
    step() {
      for (let i = 0; i < N; i++) {
        const l = i > 0 ? i - 1 : periodic ? N - 1 : 1;
        const rr = i < N - 1 ? i + 1 : periodic ? 0 : N - 2;
        un[i] = u[i] + r * (u[l] - 2 * u[i] + u[rr]) + dt * G;
      }
      sim.t += dt;
      if (driven) un[0] = wall(sim.t);
      if (boundary === 'fixed') un[N - 1] = 0;
      else if (boundary === 'absorbing') un[N - 1] = un[N - 2];
      const tmp = u; u = un; un = tmp;
      sim.steps++;
    },
  };
  return sim;
}

// ==========================================================================
// 3c. Nonlinear transport: Burgers (shocks) and KdV (solitons) / 비선형 수송: 버거스(충격파) · KdV(솔리톤)
// ==========================================================================

/**
 * Viscous Burgers  u_t + a·u·u_x = ν·u_xx.  A smooth hill steepens on its front until viscosity holds it:
 * a shock. Conservative Rusanov flux (no overshoot at the shock) + explicit diffusion, sub-stepped.
 * Boundaries: periodic, fixed (u = 0 at both ends) or open (free / absorbing: the profile leaves).
 * 점성 버거스 방정식. 매끄러운 언덕의 앞면이 가팔라져 점성과 균형을 이루면 충격파. 보존형 루사노프 유속 + 양해 확산.
 */
export function createBurgersSim(cfg) {
  const { N, dx, boundary } = cfg;
  const a = cfg.adv;
  const nu = Math.max(0, cfg.nu || 0);
  const periodic = boundary === 'periodic';
  const fixed = boundary === 'fixed';
  let u = Float64Array.from(cfg.u0);
  let un = new Float64Array(N);
  const flux = new Float64Array(N + 1); // flux[i] = between cell i − 1 and i / 셀 i − 1과 i 사이
  let peak = 1e-6;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(u[i]));
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  // the maximum principle keeps |u| ≤ its first peak, so one limit serves the whole run / 최대 원리: |u|는 처음 최대값을 넘지 않음
  const dtLimit = 0.4 / (Math.abs(a) * peak / dx + (2 * nu) / (dx * dx) + 1e-12);
  const sub = Math.max(1, Math.ceil(dtReq / dtLimit - 1e-9));
  const dt = dtReq / sub;
  const f = (v) => 0.5 * a * v * v;
  const sim = {
    N, dx, dt, sub,
    cfl: dt / dtLimit, // share of the stability limit in use (≤ 1) / 안정 한계 대비 사용 비율
    clamped: sub > 1,
    t: 0,
    steps: 0,
    get u() { return u; },
    mass() { let m = 0; for (let i = 0; i < N; i++) m += u[i]; return m * dx; },
    step() {
      for (let i = 0; i <= N; i++) {
        const li = i > 0 ? i - 1 : periodic ? N - 1 : 0;
        const ri = i < N ? i : periodic ? 0 : N - 1;
        const ul = u[li];
        const ur = u[ri];
        const al = Math.abs(a) * Math.max(Math.abs(ul), Math.abs(ur));
        flux[i] = 0.5 * (f(ul) + f(ur)) - 0.5 * al * (ur - ul) - (nu * (ur - ul)) / dx;
      }
      const k = dt / dx;
      for (let i = 0; i < N; i++) un[i] = u[i] - k * (flux[i + 1] - flux[i]);
      if (fixed) { un[0] = 0; un[N - 1] = 0; }
      const tmp = u; u = un; un = tmp;
      sim.t += dt;
      sim.steps++;
    },
  };
  return sim;
}

/**
 * Korteweg–de Vries  u_t + a·u·u_x + b·u_xxx = 0.  Steepening and dispersion balance exactly in a soliton
 * u = A·sech²(√(aA/12b)·(x − aA/3·t)): taller = narrower = faster, and two of them pass through each other.
 * Zabusky–Kruskal space differences (they conserve mass and, to second order, energy), RK4 in time.
 * Always periodic — a soliton that leaves at the top comes back at the bottom.
 * KdV 방정식. 가팔라짐과 분산이 정확히 균형을 이룬 솔리톤: 높을수록 좁고 빠르며, 둘이 서로를 통과한다.
 * 자부스키–크러스컬 공간 차분 + RK4. 항상 주기 경계.
 */
export function createKdvSim(cfg) {
  const { N, dx } = cfg;
  const a = cfg.adv;
  const b = Math.max(1e-9, cfg.disp);
  let u = Float64Array.from(cfg.u0);
  const k1 = new Float64Array(N);
  const k2 = new Float64Array(N);
  const k3 = new Float64Array(N);
  const k4 = new Float64Array(N);
  const tmp = new Float64Array(N);
  let peak = 1e-6;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(u[i]));
  const dtReq = Math.max(1e-6, cfg.dtReq || 0.01);
  // RK4 is stable for |λ|·dt ≲ 2.8; λ ≈ a·u/dx + 2.6·b/dx³; pulses may grow to about twice the first peak when they merge
  // RK4 안정 한계; 펄스가 합쳐질 때 처음 최대값의 두 배쯤까지 커질 수 있음
  const dtLimit = 1.4 / ((Math.abs(a) * 2.5 * peak) / dx + (2.6 * b) / (dx * dx * dx));
  const sub = Math.max(1, Math.ceil(dtReq / dtLimit - 1e-9));
  const dt = dtReq / sub;
  const c1 = a / (6 * dx);
  const c3 = b / (2 * dx * dx * dx);
  const rhs = (v, out) => {
    for (let i = 0; i < N; i++) {
      const m1 = v[i > 0 ? i - 1 : N - 1];
      const p1 = v[i < N - 1 ? i + 1 : 0];
      const m2 = v[i > 1 ? i - 2 : i - 2 + N];
      const p2 = v[i < N - 2 ? i + 2 : i + 2 - N];
      out[i] = -c1 * (p1 + v[i] + m1) * (p1 - m1) - c3 * (p2 - 2 * p1 + 2 * m1 - m2);
    }
  };
  const sim = {
    N, dx, dt, sub,
    cfl: dt / dtLimit, // share of the stability limit in use (≤ 1) / 안정 한계 대비 사용 비율
    clamped: sub > 1,
    t: 0,
    steps: 0,
    get u() { return u; },
    mass() { let m = 0; for (let i = 0; i < N; i++) m += u[i]; return m * dx; },
    step() {
      rhs(u, k1);
      for (let i = 0; i < N; i++) tmp[i] = u[i] + 0.5 * dt * k1[i];
      rhs(tmp, k2);
      for (let i = 0; i < N; i++) tmp[i] = u[i] + 0.5 * dt * k2[i];
      rhs(tmp, k3);
      for (let i = 0; i < N; i++) tmp[i] = u[i] + dt * k3[i];
      rhs(tmp, k4);
      for (let i = 0; i < N; i++) u[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      sim.t += dt;
      sim.steps++;
    },
  };
  return sim;
}

/** Width (semitones) and speed (st/s) of the KdV soliton of height A. / 높이 A인 KdV 솔리톤의 폭과 속도 */
export function kdvSoliton(nl, A = 1) {
  return { width: Math.sqrt((12 * nl.disp) / Math.max(1e-9, Math.abs(nl.adv * A))), speed: (nl.adv * A) / 3 };
}

// ==========================================================================
// 4. Edit-time bake + signature cache / 에디팅 시점 베이킹과 시그니처 캐시
// ==========================================================================

const bakeCache = new Map(); // signature → result (insertion order = LRU)
const BAKE_CACHE_SIZE = 4;
let bakeCount = 0;

/** Number of real simulations so far (cache hits do not count). / 실제 베이킹 횟수 */
export function getWaveBakeCount() {
  return bakeCount;
}

export function clearWaveBakeCache() {
  bakeCache.clear();
}

/**
 * Run fn with a scratch cache and counter, then restore both (self-checks must not evict the
 * document on screen or change the bake badge). / 자가진단용: 캐시·횟수를 임시로 바꿨다가 복원
 */
export function withIsolatedWaveCache(fn) {
  const saved = [...bakeCache.entries()];
  const count = bakeCount;
  bakeCache.clear();
  try {
    return fn();
  } finally {
    bakeCache.clear();
    for (const [k, v] of saved) bakeCache.set(k, v);
    bakeCount = count;
  }
}

/**
 * Simulate the document (or return the cached result for the same physics signature).
 * 문서를 시뮬레이션 (같은 물리 시그니처면 캐시 반환).
 * @returns {ReturnType<typeof simulateWave>}
 */
export function bakeWave(p) {
  const sig = waveSignature(p);
  const hit = bakeCache.get(sig);
  if (hit) {
    bakeCache.delete(sig);
    bakeCache.set(sig, hit);
    return applyWaveEdge(hit, p);
  }
  const result = simulateWave(p, sig);
  bakeCount++;
  bakeCache.set(sig, result);
  while (bakeCache.size > BAKE_CACHE_SIZE) bakeCache.delete(bakeCache.keys().next().value);
  return applyWaveEdge(result, p); // moving range: spread, not simulated again / 움직이는 음역: 다시 펼칠 뿐
}

/**
 * Run the simulation without touching the cache or the bake counter (self-checks use this).
 * The field of the string at rest: a moving range (p.edge) is applied afterwards by applyWaveEdge.
 * 캐시·베이킹 횟수를 건드리지 않고 시뮬레이션 실행 (자가진단용).
 * @returns {{ sig:string, eq:string, boundary:string, N:number, frames:number, rate:number, length:number,
 *   pLo:number, pHi:number, dp:number, U:Float32Array, W:Float32Array, uMax:number, wMax:number,
 *   c:Float64Array, cfl:number, dt:number, steps:number, clamped:boolean, rateClamped:boolean,
 *   energyErr:number|null, finite:boolean, ms:number }}
 */
export function simulateWave(p, sig = waveSignature(p)) {
  if (waveComposeActive(p)) return composeWave(p, sig, { simulate: simulateMedium, mediumProfile, initialState: buildInitialState, now });
  return simulateMedium(p, sig, stackExt(p));
}

/** ln n of a stack-link field of value 1 at amount 1 — the same as a Field lens (field-layers.js LENS_GAIN), so one
 * field bends Field's paths and slows Wave's waves by the same index. / 스택 연결 장의 ln n (필드 렌즈와 같은 값) */
export const WAVE_STACK_LN = 1.5;
export const WAVE_STACK_DRIVERS = 16;

/**
 * What the stack links of this document (core/stack-config.js) add to the simulation, as an `ext` of simulateMedium:
 *   driver — every line of the sender is a point source that follows the line (frequency = the document's first
 *            driver, else 1 Hz; amplitude 0.5 · amount) while the line lasts;
 *   medium — c(x, t) = c₀(x) · exp(−amount · WAVE_STACK_LN · field(t, x)): where the sender's field is large the wave
 *            is slower (amount < 0: faster). Second-order waves only (the string solver has space–time coefficients).
 * Not applied to composed media (wave-compose.js) yet. null = nothing to add.
 * 이 문서의 스택 연결이 시뮬레이션에 더하는 것. driver = 보내는 쪽의 선마다 선을 따라가는 점 파원,
 * medium = c(x, t) = c₀ · exp(−amount · 1.5 · 장) (2계 파동만). 합성 매질에는 아직 적용하지 않음.
 */
export function stackExt(p) {
  const ports = p.stackIn ? stackPorts(p.stackIn) : [];
  if (!ports.length) return null;
  const N = p.Nx;
  const dx = (p.pHi - p.pLo) / (N - 1);
  const maxFrames = Math.max(2, Math.floor(WAVE_MAX_CELLS / N));
  let frames = Math.round(p.length * p.bakeRate) + 1;
  let rate = p.bakeRate;
  if (frames > maxFrames) { frames = maxFrames; rate = (frames - 1) / p.length; }
  const ext = {};
  const drivers = [];
  const hz = Number(p.drivers?.[0]?.hz) > 0 ? Number(p.drivers[0].hz) : 1;
  for (const q of ports) {
    if (q.use !== 'driver' || !q.lines || !q.amount) continue;
    for (const ln of q.lines) {
      if (drivers.length >= WAVE_STACK_DRIVERS) break;
      const pts = (ln.pts || []).filter((pt) => Number.isFinite(pt.t));
      if (pts.length < 2) continue;
      const a = pts[0].t;
      const b = pts[pts.length - 1].t;
      if (!(b > a) || a >= p.length) continue;
      drivers.push({ x: 0.5, hz, amp: 0.5 * q.amount, vel: 0, t0: Math.max(0, a) * p.simSpeed, dur: (b - Math.max(0, a)) * p.simSpeed, path: { pts, pLo: p.pLo, rate: p.simSpeed } });
    }
  }
  if (drivers.length) ext.drivers = drivers;
  const med = ports.filter((q) => q.use === 'medium' && q.grid && q.amount);
  if (med.length && isWaveSecondOrderEq(p.eq) && p.eq !== 'polar' && p.eq !== 'coupled') {
    const mod = { ccMul: new Float64Array(N).fill(1), selfW: new Float64Array(N).fill(1), k: new Float64Array(N), f: new Float64Array(N), nl: [], ccMax: 1, kMax: 0 };
    for (const q of med) {
      const d = q.grid.data;
      let lo = 0;
      let hi = 0;
      for (let i = 0; i < d.length; i++) { if (d[i] < lo) lo = d[i]; else if (d[i] > hi) hi = d[i]; }
      mod.ccMax *= Math.max(1, Math.exp(-2 * q.amount * WAVE_STACK_LN * lo), Math.exp(-2 * q.amount * WAVE_STACK_LN * hi));
    }
    const fill = (sec) => {
      for (let i = 0; i < N; i++) {
        let ln = 0;
        const m = p.pLo + i * dx;
        for (const q of med) ln += q.amount * WAVE_STACK_LN * gridAt(q.grid, sec, m);
        mod.ccMul[i] = Math.exp(-2 * ln);
      }
    };
    fill(0);
    ext.mod = mod;
    ext.frame = (f) => fill(f / rate);
  }
  return ext.drivers || ext.mod ? ext : null;
}

/**
 * One medium. `ext` (composition only): { u0, v0 } replace the initial condition; frame(f, sim) is called before
 * the solver advances to frame f; mod = space–time coefficients of the string solver (see createWaveSim).
 * 매질 하나. ext (합성 전용): 초기 조건 대체, 프레임마다 부르는 훅, 현 풀이기의 시공간 계수.
 */
function simulateMedium(p, sig, ext = null) {
  const t0 = now();
  const N = p.Nx;
  const dx = (p.pHi - p.pLo) / (N - 1);
  const maxFrames = Math.max(2, Math.floor(WAVE_MAX_CELLS / N));
  let frames = Math.round(p.length * p.bakeRate) + 1;
  let rate = p.bakeRate;
  const rateClamped = frames > maxFrames;
  if (rateClamped) {
    frames = maxFrames;
    rate = (frames - 1) / p.length;
  }
  const U = new Float32Array(frames * N);
  const W = new Float32Array(frames * N);
  const c = mediumProfile(p, N);
  const quantum = p.eq === 'schrod';
  const extra = isWaveExtraEq(p.eq);
  const pump = isWaveSecondOrderEq(p.eq) && p.pump.depth > 0 ? p.pump : null;
  const diffusion = p.eq === 'diffusion';
  const transport = isWaveTransportEq(p.eq);
  const model = isWaveModelEq(p.eq);
  const { u0, v0 } = quantum || diffusion || transport || model || extra ? { u0: new Float64Array(N), v0: new Float64Array(N) } : ext?.u0 ? { u0: Float64Array.from(ext.u0), v0: Float64Array.from(ext.v0 || new Float64Array(N)) } : buildInitialState(p, N, dx, c);
  const given = !!ext?.u0 && (quantum || diffusion || transport || model || extra); // the start is handed in / 시작 상태가 주어짐
  if (given) u0.set(ext.u0);
  const hook = ext?.frame || null;
  const dtau = p.simSpeed / rate; // model seconds per frame / 프레임당 모델 시간
  const drivers = [...p.drivers.map((d) => ({ ...d, t0: d.t0 * p.simSpeed, dur: d.dur * p.simSpeed })), ...(ext?.drivers || [])];
  let uMax = 1e-12;
  let wMax = 1e-12;
  let energyErr = null;
  let finite = true;
  let sim;

  if (extra) {
    // media of wave-extra.js: they get the summed shapes, each shape with its direction, V(x) and ψ₀
    // wave-extra.js의 매질: 합친 초기 모양, 모양별 방향, V(x), ψ₀를 넘겨줌
    const rng = createSeededRandom(p.seed);
    const ones = new Float64Array(N).fill(1);
    const shapes = given ? [{ f: Float64Array.from(u0), vel: 0, it: p.init[0] || createWaveInit() }] : p.init.map((it) => {
      const f0 = new Float64Array(N);
      const vel = initShape(it, { ...p, eq: 'diffusion' }, N, dx, ones, rng, f0);
      for (let i = 0; i < N; i++) u0[i] += f0[i];
      return { f: f0, vel, it };
    });
    const startPsi = () => (given ? { re: Float64Array.from(u0, (x) => Math.sqrt(Math.max(0, x))), im: new Float64Array(N) } : buildSchrodInitial(p, N, dx));
    const quantumLike = isWaveQuantumEq(p.eq);
    const res = simulateWaveExtra(p, {
      N, dx, frames, dtau, U, W, sum: u0, shapes,
      V: quantumLike ? potentialProfile(p, N, dx) : null,
      psi0: p.eq === 'nls' ? startPsi() : null,
    });
    sim = res;
    uMax = res.uMax;
    wMax = res.wMax;
    finite = res.finite;
  } else if (quantum) {
    // a given start is a level, not a wave function: ψ = √level, no phase / 주어진 시작은 위상 없는 √레벨
    const psi0 = given ? { re: Float64Array.from(u0, (x) => Math.sqrt(Math.max(0, x))), im: new Float64Array(N) } : buildSchrodInitial(p, N, dx);
    sim = createSchrodSim({ N, dx, D: p.qm.D, V: potentialProfile(p, N, dx), boundary: p.boundary, re0: psi0.re, im0: psi0.im, dtReq: dtau });
    for (let f = 0; f < frames; f++) {
      if (hook && f > 0) hook(f, sim);
      if (f > 0) for (let s2 = 0; s2 < sim.sub; s2++) sim.step();
      const row = f * N;
      for (let i = 0; i < N; i++) {
        const w = sim.re[i] * sim.re[i] + sim.im[i] * sim.im[i];
        U[row + i] = w;
        W[row + i] = w;
        if (w > uMax) uMax = w;
      }
    }
    wMax = uMax;
  } else if (diffusion) {
    if (p.init.length && !given) {
      const rng = createSeededRandom(p.seed);
      const f0 = new Float64Array(N);
      for (const it of p.init) {
        initShape(it, { ...p, eq: 'diffusion' }, N, dx, c, rng, f0);
        for (let i = 0; i < N; i++) u0[i] += f0[i];
      }
    }
    sim = createDiffSim({ N, dx, nu: p.dif.nu, boundary: p.boundary, wallHz: p.dif.wallHz, wallAmp: p.dif.wallAmp, force: p.dif.force, u0, dtReq: dtau });
    for (let f = 0; f < frames; f++) {
      if (hook && f > 0) hook(f, sim);
      if (f > 0) for (let s2 = 0; s2 < sim.sub; s2++) sim.step();
      const row = f * N;
      for (let i = 0; i < N; i++) {
        const val = sim.u[i];
        U[row + i] = val;
        const w = val * val;
        W[row + i] = w;
        const av = val < 0 ? -val : val;
        if (av > uMax) uMax = av;
        if (w > wMax) wMax = w;
      }
    }
  } else if (model) {
    if (p.init.length && !given) {
      const rng = createSeededRandom(p.seed);
      const f0 = new Float64Array(N);
      for (const it of p.init) {
        initShape(it, { ...p, eq: 'diffusion' }, N, dx, c, rng, f0);
        for (let i = 0; i < N; i++) u0[i] += f0[i];
      }
    }
    if (p.eq === 'fhn') {
      // a push of height 1 lifts the cell well over its threshold / 높이 1의 자극은 문턱을 넉넉히 넘김
      const fh = createFhnSim({ N, dx, D: p.ex.D, eps: p.ex.eps, cur: p.ex.cur, rate: p.ex.rate, boundary: p.boundary, u0: Float64Array.from(u0, (x) => 2 * x), dtReq: dtau });
      sim = fh;
      for (let f = 0; f < frames; f++) {
        if (hook && f > 0) hook(f, fh);
        if (f > 0) for (let s2 = 0; s2 < fh.sub; s2++) fh.step();
        const row = f * N;
        for (let i = 0; i < N; i++) {
          const val = fh.u[i] - fh.rest.v;
          U[row + i] = val;
          W[row + i] = val * val;
          const av = val < 0 ? -val : val;
          if (av > uMax) uMax = av;
          if (val * val > wMax) wMax = val * val;
        }
      }
    } else if (p.eq === 'fput') {
      // the pitch axis is the MODE number: mode k fills a band of bins, lowest mode at the bottom / 음고 축 = 모드 번호
      const fp = createFputSim({ alpha: p.fp.alpha, shape: (x) => u0[Math.min(N - 1, Math.round(x * (N - 1)))] });
      const band = Math.max(1, Math.floor(N / FPUT_MODES));
      const E = new Float64Array(FPUT_MODES);
      let e0 = 0;
      fp.modeEnergies(E);
      for (let k2 = 0; k2 < FPUT_MODES; k2++) e0 += E[k2];
      e0 = e0 || 1;
      for (let f = 0; f < frames; f++) {
        if (f > 0) fp.advance(dtau * p.fp.rate);
        fp.modeEnergies(E);
        const row = f * N;
        for (let i = 0; i < N; i++) {
          const k2 = Math.floor(i / band);
          const w = k2 < FPUT_MODES ? E[k2] / e0 : 0;
          const val = Math.sqrt(w);
          U[row + i] = val;
          W[row + i] = w;
          if (val > uMax) uMax = val;
          if (w > wMax) wMax = w;
        }
      }
      sim = { cfl: fp.dt, dt: fp.dt, steps: fp.steps, clamped: false };
    } else {
      const tr = createTrafficSim({ N, density: p.tr.density, brake: p.tr.brake, seed: p.seed });
      const occ = new Float64Array(N);
      for (let f = 0; f < frames; f++) {
        const target = f * dtau * p.tr.rate;
        while (tr.t < target - 1e-9) tr.step();
        tr.occupancy(occ);
        const row = f * N;
        for (let i = 0; i < N; i++) {
          const val = 0.25 * occ[(i + N - 1) % N] + 0.5 * occ[i] + 0.25 * occ[(i + 1) % N];
          U[row + i] = val;
          W[row + i] = val * val;
          if (val > uMax) uMax = val;
          if (val * val > wMax) wMax = val * val;
        }
      }
      sim = { cfl: 1, dt: 1 / p.tr.rate, steps: tr.steps, clamped: false };
    }
  } else if (transport) {
    if (p.init.length && !given) {
      const rng = createSeededRandom(p.seed);
      const f0 = new Float64Array(N);
      for (const it of p.init) {
        initShape(it, { ...p, eq: 'diffusion' }, N, dx, c, rng, f0);
        for (let i = 0; i < N; i++) u0[i] += f0[i];
      }
    }
    sim = p.eq === 'kdv'
      ? createKdvSim({ N, dx, adv: p.nl.adv, disp: p.nl.disp, u0, dtReq: dtau })
      : createBurgersSim({ N, dx, adv: p.nl.adv, nu: p.nl.nu, boundary: p.boundary, u0, dtReq: dtau });
    for (let f = 0; f < frames && finite; f++) {
      if (hook && f > 0) hook(f, sim);
      if (f > 0) for (let s2 = 0; s2 < sim.sub; s2++) sim.step();
      const row = f * N;
      for (let i = 0; i < N; i++) {
        const val = sim.u[i];
        if (!Number.isFinite(val)) { finite = false; break; }
        U[row + i] = val;
        const w = val * val;
        W[row + i] = w;
        const av = val < 0 ? -val : val;
        if (av > uMax) uMax = av;
        if (w > wMax) wMax = w;
      }
    }
  } else if (p.eq === 'gs') {
    const tu = GS_TU_PER_SEC;
    sim = createGsSim({
      N, dx, boundary: p.boundary, Du: p.gs.Du, Dv: p.gs.Dv, F: p.gs.F, k: p.gs.k, dtReq: dtau * tu, u0, v0,
      drivers: drivers.map((d) => ({ ...d, hz: d.hz / tu, t0: d.t0 * tu, dur: d.dur * tu })),
    });
    for (let f = 0; f < frames; f++) {
      if (hook && f > 0) hook(f, sim);
      if (f > 0) for (let s = 0; s < sim.sub; s++) sim.step();
      const row = f * N;
      const su = sim.u;
      const sv = sim.v;
      for (let i = 0; i < N; i++) {
        const val = sv[i];
        const w = su[i] * val * val;
        U[row + i] = val;
        W[row + i] = w;
        if (val > uMax) uMax = val;
        if (w > wMax) wMax = w;
      }
    }
  } else if (p.eq === 'polar') {
    // ψ = u + i·v = e^(−iΩt)·φ, where the two parts of φ are Klein–Gordon waves of mass Ω:
    // φ(0) = (u₀, 0), φ_t(0) = (v₀, Ω·u₀). The heard field is u; the weight is the whole intensity |ψ|².
    // φ의 두 성분은 질량 Ω인 클라인–고든 파동. 들리는 장은 u, 가중치는 전체 세기 |ψ|².
    const Om = p.nl.rot;
    const common = { eq: 'kg', N, dx, c, boundary: p.boundary, cfl: p.cfl, damping: p.damping, mass: Om, pump };
    const simA = createWaveSim({ ...common, u0, v0, drivers });
    const simB = createWaveSim({ ...common, u0: new Float64Array(N), v0: Float64Array.from(u0, (x) => Om * x), drivers: [] });
    sim = simA;
    for (let f = 0; f < frames; f++) {
      const tau = f * dtau;
      while (simA.t < tau - 1e-12) { simA.step(); simB.step(); }
      const k = clamp(1 - (simA.t - tau) / simA.dt, 0, 1);
      const cs = Math.cos(Om * tau);
      const sn = Math.sin(Om * tau);
      const row = f * N;
      for (let i = 0; i < N; i++) {
        const A = simA.up[i + G] + (simA.u[i + G] - simA.up[i + G]) * k;
        const B = simB.up[i + G] + (simB.u[i + G] - simB.up[i + G]) * k;
        const val = cs * A + sn * B;
        const w = A * A + B * B;
        U[row + i] = val;
        W[row + i] = w;
        const av = val < 0 ? -val : val;
        if (av > uMax) uMax = av;
        if (w > wMax) wMax = w;
      }
    }
  } else if (p.eq === 'coupled') {
    // Two equal strings joined along their length: u_tt = c²u_xx − κ(u − v), v likewise. Their sum is a plain
    // wave and their difference a Klein–Gordon wave of mass √(2κ) = the trading rate, so two linear sims give
    // the exact answer: u = S + D is heard, v = S − D is the string you do not hear.
    // 길이를 따라 이어진 같은 현 둘: 합은 보통 파동, 차는 질량 √(2κ)의 클라인–고든 파동 → u = S + D가 들림.
    const half = (a) => Float64Array.from(a, (x) => 0.5 * x);
    const common = { N, dx, c, boundary: p.boundary, cfl: p.cfl, damping: p.damping, pump, u0: half(u0), v0: half(v0), drivers: drivers.map((d) => ({ ...d, amp: 0.5 * d.amp })) };
    const simS = createWaveSim({ ...common, eq: 'wave' });
    const simD = createWaveSim({ ...common, eq: 'kg', mass: p.cp.k });
    sim = simS;
    const periodic = p.boundary === 'periodic';
    for (let f = 0; f < frames; f++) {
      const tau = f * dtau;
      while (simS.t < tau - 1e-12) simS.step();
      while (simD.t < tau - 1e-12) simD.step();
      const kS = clamp(1 - (simS.t - tau) / simS.dt, 0, 1);
      const kD = clamp(1 - (simD.t - tau) / simD.dt, 0, 1);
      const row = f * N;
      for (let i = 0; i < N; i++) U[row + i] = simS.up[i + G] + (simS.u[i + G] - simS.up[i + G]) * kS + simD.up[i + G] + (simD.u[i + G] - simD.up[i + G]) * kD;
      for (let i = 0; i < N; i++) {
        const val = U[row + i];
        const il = i > 0 ? i - 1 : periodic ? N - 1 : 0;
        const ir = i < N - 1 ? i + 1 : periodic ? 0 : N - 1;
        const span = (i > 0 && i < N - 1) || periodic ? 2 : 1;
        const ux = (U[row + ir] - U[row + il]) / (span * dx);
        const v = (simS.u[i + G] - simS.up[i + G]) / simS.dt + (simD.u[i + G] - simD.up[i + G]) / simD.dt;
        const w = 0.5 * (v * v + c[i] * c[i] * ux * ux);
        W[row + i] = w;
        const av = val < 0 ? -val : val;
        if (av > uMax) uMax = av;
        if (w > wMax) wMax = w;
      }
    }
  } else {
    sim = createWaveSim({ eq: p.eq, N, dx, c, boundary: p.boundary, cfl: p.cfl, damping: p.damping, dispersion: p.dispersion, mass: p.mass, kirchhoff: p.kir.beta, pump, u0, v0, drivers, mod: ext?.mod || null });
    const conservative = p.damping === 0 && !drivers.length && p.boundary !== 'absorbing' && !pump && p.eq !== 'kirchhoff' && !ext?.mod;
    const e0 = conservative ? sim.energy() : 0;
    let lastSteps = -1;
    const m2 = p.eq === 'kg' || p.eq === 'sg' || p.eq === 'phi4' ? p.mass * p.mass : 0;
    const phi4 = p.eq === 'phi4';
    const periodic = p.boundary === 'periodic';
    for (let f = 0; f < frames; f++) {
      const tau = f * dtau;
      if (hook && f > 0) hook(f, sim);
      while (sim.t < tau - 1e-12) sim.step();
      const u = sim.u;
      const up = sim.up;
      const a = clamp(1 - (sim.t - tau) / sim.dt, 0, 1);
      const row = f * N;
      for (let i = 0; i < N; i++) U[row + i] = up[i + G] + (u[i + G] - up[i + G]) * a;
      for (let i = 0; i < N; i++) {
        const val = U[row + i];
        const il = i > 0 ? i - 1 : periodic ? N - 1 : 0;
        const ir = i < N - 1 ? i + 1 : periodic ? 0 : N - 1;
        const span = i > 0 && i < N - 1 ? 2 : periodic ? 2 : 1;
        const ux = (U[row + ir] - U[row + il]) / (span * dx);
        const v = (u[i + G] - up[i + G]) / sim.dt;
        let w = 0.5 * (v * v + c[i] * c[i] * ux * ux);
        if (phi4) w += 0.125 * m2 * (val * val - 1) * (val * val - 1);
        else if (m2 > 0) w += p.eq === 'sg' ? m2 * (1 - Math.cos(val)) : 0.5 * m2 * val * val;
        W[row + i] = w;
        const av = phi4 ? Math.abs(0.5 * (val + 1)) : val < 0 ? -val : val;
        if (av > uMax) uMax = av;
        if (w > wMax) wMax = w;
      }
      // φ⁴ is shown and heard from its resting vacuum: 0 = vacuum −1, 1 = the other vacuum / φ⁴는 진공 −1을 0으로
      if (phi4) for (let i = 0; i < N; i++) U[row + i] = 0.5 * (U[row + i] + 1);
      if (conservative && e0 > 0 && sim.steps !== lastSteps) {
        lastSteps = sim.steps;
        const err = Math.abs(sim.energy() - e0) / e0;
        if (energyErr === null || err > energyErr) energyErr = err;
      }
    }
  }
  if (!Number.isFinite(uMax) || !Number.isFinite(wMax)) {
    // Should never happen (stability clamps); keep the app alive. / 발생하면 안 됨 — 안전 처리
    finite = false;
    uMax = 1;
    wMax = 1;
    for (let j = 0; j < U.length; j++) {
      if (!Number.isFinite(U[j])) U[j] = 0;
      if (!Number.isFinite(W[j])) W[j] = 0;
    }
  }
  return {
    sig, eq: p.eq, boundary: p.boundary, N, frames, rate, length: (frames - 1) / rate, pLo: p.pLo, pHi: p.pHi, dp: dx,
    U, W, uMax, wMax, c, cfl: sim.cfl, dt: sim.dt, steps: sim.steps, clamped: sim.clamped, rateClamped,
    energyErr, finite, ms: now() - t0,
  };
}

/**
 * Length of the baked timeline in seconds without simulating (same rule as simulateWave).
 * 시뮬레이션 없이 베이킹 타임라인 길이 계산 (simulateWave와 같은 규칙).
 */
export function waveTimelineEnd(p) {
  const maxFrames = Math.max(2, Math.floor(WAVE_MAX_CELLS / p.Nx));
  const frames = Math.round(p.length * p.bakeRate) + 1;
  return frames > maxFrames ? p.length : (frames - 1) / p.bakeRate;
}

const detachedCache = new Map(); // signature → result, for documents that are not on screen
const DETACHED_CACHE_SIZE = 6;

/**
 * Bake for a document that is NOT the one in the editor (Manager instances): reuses the editor
 * cache when it already holds the signature, otherwise simulates into a separate small cache and
 * never touches the editor's bake counter. / 에디터에 없는 문서(매니저 인스턴스)용 베이킹 —
 * 에디터 캐시에 있으면 재사용, 없으면 별도 캐시에 시뮬레이션하며 베이킹 횟수는 건드리지 않음.
 */
export function bakeWaveDetached(p) {
  const sig = waveSignature(p);
  const hit = bakeCache.get(sig) || detachedCache.get(sig);
  if (hit) {
    if (detachedCache.has(sig)) {
      detachedCache.delete(sig);
      detachedCache.set(sig, hit);
    }
    return applyWaveEdge(hit, p);
  }
  const result = simulateWave(p, sig);
  detachedCache.set(sig, result);
  while (detachedCache.size > DETACHED_CACHE_SIZE) detachedCache.delete(detachedCache.keys().next().value);
  return applyWaveEdge(result, p);
}

/**
 * The same baked field read at another speed: rate × faster, length / rate, identical pitches
 * (the matrix is shared, only the frame rate changes). This is the Tempo Manager's
 * pitch-preserving time scaling for Wave — no re-simulation.
 * 같은 베이킹 장을 다른 속도로 읽음: 행렬은 공유, 프레임 레이트만 변경 (음고 유지 템포, 재시뮬레이션 없음).
 */
export function retimeWaveBake(bake, rate) {
  const r = Number.isFinite(rate) && rate > 0 ? rate : 1;
  if (Math.abs(r - 1) < 1e-9) return bake;
  return { ...bake, rate: bake.rate * r, length: bake.length / r, sig: `${bake.sig}@x${Math.round(r * 1e6) / 1e6}` };
}

/** Frame index for a piece time. / 곡 시각의 프레임 인덱스 */
export function waveFrameAt(bake, sec) {
  return clamp(Math.round(sec * bake.rate), 0, bake.frames - 1);
}

/** Normalised sonification source in [0, 1]: |u|/max or √(W/max). / 정규화된 음향화 원천 */
export function sourceValue(bake, source, j) {
  if (source === 'energy') return Math.sqrt(bake.W[j] / bake.wMax);
  const v = bake.U[j] / bake.uMax;
  return v < 0 ? -v : v;
}

// ==========================================================================
// 5. Spectral amplitude matrix / 스펙트럴 진폭 행렬
// ==========================================================================

const ampCache = new WeakMap(); // bake → { key, result }

/**
 * Amplitude matrix for the additive bank: a = clamp(gain·s^ampPower, 0, 1), 0 below `floor`.
 * `scale` = WAVE_MASTER / √max(1, max_t Σ_i ā²) (ā at gain 1) keeps the level independent of
 * how many bins sound. Cached per bake + sound parameters (never re-bakes).
 * 가산 뱅크용 진폭 행렬. scale은 발음 빈 수와 무관하게 레벨을 유지. 물리 재베이킹 없음.
 */
export function buildAmplitude(bake, sonify) {
  const key = `${sonify.source}|${sonify.ampPower}|${sonify.gain}|${sonify.floor}`;
  const hit = ampCache.get(bake);
  if (hit && hit.key === key) return hit.result;
  const { N, frames } = bake;
  const A = new Float32Array(frames * N);
  const pow = sonify.ampPower;
  const gain = sonify.gain;
  const floor = sonify.floor;
  let maxSumSq = 0;
  for (let f = 0; f < frames; f++) {
    const row = f * N;
    let ss = 0;
    for (let i = 0; i < N; i++) {
      let s = sourceValue(bake, sonify.source, row + i);
      if (pow !== 1) s = Math.pow(s, pow);
      if (s < floor) continue;
      ss += s * s;
      const a = gain * s;
      A[row + i] = a > 1 ? 1 : a;
    }
    if (ss > maxSumSq) maxSumSq = ss;
  }
  const result = { key, A, bins: N, frames, rate: bake.rate, scale: WAVE_MASTER / Math.sqrt(Math.max(1, maxSumSq)) };
  ampCache.set(bake, { key, result });
  return result;
}

// ==========================================================================
// 6. Ridge tracking / 리지(극대점) 추적
// ==========================================================================

const ridgeCache = new WeakMap(); // bake → { key, result }

function median(arr) {
  if (!arr.length) return 0;
  const s = Array.from(arr).sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

/**
 * Follow the local maxima of the sonification source through time.
 *   peaks      s[i] > s[i−1], s[i] ≥ s[i+1], s[i] ≥ peakThresh; position refined by a parabola
 *   matching   greedy nearest pairs between predicted track positions and peaks, |Δ| ≤ maxJump
 *              semitones. Prediction: last + velocity; while coasting: position one history
 *              window (0.3 s) earlier + median velocity·elapsed, mirrored at non-periodic walls
 *   gaps       an unmatched track coasts for up to maxGap seconds (frames spent hidden behind a
 *              peak that another track owns are not counted, up to 0.75 s); when it finds a peak
 *              again the hole is filled linearly, otherwise the track ends at its last real point
 *   crossing   POLICY: two ridges that merge and separate again within maxGap keep their count
 *              (2 before → 2 after; identities follow the predicted motion). A longer overlap ends
 *              the coasting track and a fresh one starts after the crossing.
 *   selection  tracks shorter than 60 ms are dropped; the maxTracks strongest (Σ amplitude) remain.
 * 리지 추적: 예측 위치 기반 최근접 매칭, maxGap 이내의 공백은 선형 보간, 교차 후에도 트랙 수 유지(정책).
 * @returns {{ key:string, tracks: Array<{ f0:number, pitch:Float32Array, amp:Float32Array, score:number }>, scale:number, found:number }}
 */
export function extractRidges(bake, sonify) {
  const key = `${sonify.source}|${sonify.ampPower}|${sonify.peakThresh}|${sonify.maxTracks}|${sonify.maxJump}|${sonify.maxGap}`;
  const hit = ridgeCache.get(bake);
  if (hit && hit.key === key) return hit.result;
  const { N, frames, rate, dp } = bake;
  const src = sonify.source;
  const thr = clamp(sonify.peakThresh, 0.005, 0.95);
  const jump = Math.max(0.05, sonify.maxJump) / dp; // bins per frame
  const gapFrames = Math.max(0, Math.round(sonify.maxGap * rate));
  const periodic = bake.boundary === 'periodic' && !bake.edge; // a spread field has its ends inside the grid / 펼친 장의 끝은 격자 안쪽
  const pow = sonify.ampPower;
  const MAX_ACTIVE = 32;
  const histLen = Math.max(4, Math.round(0.3 * rate));
  const hiddenCap = Math.round(0.75 * rate);
  const active = [];
  const done = [];
  const peaks = [];
  const pairs = [];
  const val = (row, i) => sourceValue(bake, src, row + i);

  for (let f = 0; f < frames; f++) {
    const row = f * N;
    peaks.length = 0;
    for (let i = 0; i < N; i++) {
      const s = val(row, i);
      if (s < thr) continue;
      const l = i > 0 ? val(row, i - 1) : periodic ? val(row, N - 1) : -1;
      const r = i < N - 1 ? val(row, i + 1) : periodic ? val(row, 0) : -1;
      if (!(s > l && s >= r)) continue;
      let pos = i;
      let h = s;
      if (l >= 0 && r >= 0) {
        const den = l - 2 * s + r;
        if (den < 0) {
          const d = clamp((0.5 * (l - r)) / den, -0.5, 0.5);
          pos = i + d;
          h = s - 0.25 * (l - r) * d;
        }
      }
      peaks.push({ pos, h, used: false });
    }
    if (peaks.length > MAX_ACTIVE) {
      peaks.sort((a, b) => b.h - a.h);
      peaks.length = MAX_ACTIVE;
    }
    pairs.length = 0;
    for (let ti = 0; ti < active.length; ti++) {
      const tr = active[ti];
      const k = f - tr.lastF;
      // Coasting starts: freeze a robust velocity (median of the recent per-frame steps), so the
      // short acceleration of a peak just before two ridges merge does not throw the prediction off.
      // 공백 시작 시 최근 속도의 중앙값으로 고정 (병합 직전의 순간 가속에 흔들리지 않게).
      // The extrapolation starts from the position one history window earlier: just before a merge
      // the visible peak leaves the true pulse centre, so the last point itself is a poor anchor.
      // 외삽은 히스토리 한 구간 전의 위치에서 시작 (병합 직전의 피크는 실제 펄스 중심에서 벗어남).
      if (k === 2) {
        tr.coast = median(tr.hist);
        tr.back = Math.min(tr.hist.length, tr.pos.length - 1);
        tr.anchor = tr.pos[tr.pos.length - 1 - tr.back];
      }
      let pred = k > 1 ? tr.anchor + tr.coast * (k + tr.back) : tr.lastPos + tr.vel;
      tr.flip = false;
      if (!periodic) {
        if (pred < 0) { pred = -pred; tr.flip = true; }
        else if (pred > N - 1) { pred = 2 * (N - 1) - pred; tr.flip = true; }
        pred = clamp(pred, 0, N - 1);
      }
      tr.matched = false;
      tr.pred = pred;
      for (let pi = 0; pi < peaks.length; pi++) {
        const d = Math.abs(peaks[pi].pos - pred);
        if (d <= jump) pairs.push({ d, ti, pi });
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    for (let q = 0; q < pairs.length; q++) {
      const tr = active[pairs[q].ti];
      const pk = peaks[pairs[q].pi];
      if (tr.matched || pk.used) continue;
      tr.matched = true;
      pk.used = true;
      const k = f - tr.lastF;
      const lastAmp = tr.amp[tr.amp.length - 1];
      for (let j = 1; j < k; j++) {
        const a = j / k;
        tr.pos.push(tr.lastPos + (pk.pos - tr.lastPos) * a);
        tr.amp.push(lastAmp + (pk.h - lastAmp) * a);
      }
      tr.pos.push(pk.pos);
      tr.amp.push(pk.h);
      if (k > 1) {
        // back from a gap: keep the coasting velocity (mirrored if the prediction hit a wall)
        tr.vel = tr.flip ? -tr.coast : tr.coast;
        tr.hist.length = 0;
        tr.hist.push(tr.vel);
      } else {
        const nv = pk.pos - tr.lastPos;
        tr.vel = tr.hist.length ? 0.6 * tr.vel + 0.4 * nv : nv;
        tr.hist.push(nv);
        if (tr.hist.length > histLen) tr.hist.shift();
      }
      tr.lastPos = pk.pos;
      tr.lastF = f;
      tr.hidden = 0;
    }
    for (let ti = active.length - 1; ti >= 0; ti--) {
      const tr = active[ti];
      if (tr.matched) continue;
      // A coasting track whose prediction sits on a peak owned by another track is hidden behind
      // that ridge (two ridges merged): those frames do not use up the gap allowance.
      // 다른 트랙이 차지한 피크 위에 예측 위치가 있으면(두 리지가 합쳐짐) 공백 허용치를 쓰지 않음.
      for (let pi = 0; pi < peaks.length; pi++) {
        if (peaks[pi].used && Math.abs(peaks[pi].pos - tr.pred) <= jump) { tr.hidden++; break; }
      }
      if (f - tr.lastF - Math.min(tr.hidden, hiddenCap) > gapFrames) {
        done.push(tr);
        active.splice(ti, 1);
      }
    }
    for (let pi = 0; pi < peaks.length && active.length < MAX_ACTIVE; pi++) {
      const pk = peaks[pi];
      if (pk.used) continue;
      active.push({ f0: f, pos: [pk.pos], amp: [pk.h], lastPos: pk.pos, lastF: f, vel: 0, coast: 0, back: 0, anchor: pk.pos, hist: [], hidden: 0, pred: pk.pos, matched: true, flip: false });
    }
  }
  done.push(...active);

  const minFrames = Math.max(3, Math.round(0.06 * rate));
  let tracks = [];
  for (const tr of done) {
    if (tr.pos.length < minFrames) continue;
    const n = tr.pos.length;
    const pitch = new Float32Array(n);
    const amp = new Float32Array(n);
    let score = 0;
    for (let j = 0; j < n; j++) {
      pitch[j] = bake.pLo + tr.pos[j] * dp;
      const a = clamp(pow !== 1 ? Math.pow(Math.max(0, tr.amp[j]), pow) : tr.amp[j], 0, 1);
      amp[j] = a;
      score += a;
    }
    tracks.push({ f0: tr.f0, pitch, amp, score });
  }
  const found = tracks.length;
  tracks.sort((a, b) => b.score - a.score);
  tracks = tracks.slice(0, clamp(Math.round(sonify.maxTracks), 1, WAVE_MAX_TRACKS));
  tracks.sort((a, b) => a.f0 - b.f0 || a.pitch[0] - b.pitch[0]);

  // Level normalisation: loudest simultaneous Σ amp² / 동시 발음 Σ amp² 최댓값으로 정규화
  const sumSq = new Float32Array(frames);
  for (const tr of tracks) for (let j = 0; j < tr.amp.length; j++) sumSq[tr.f0 + j] += tr.amp[j] * tr.amp[j];
  let maxSumSq = 0;
  for (let f = 0; f < frames; f++) if (sumSq[f] > maxSumSq) maxSumSq = sumSq[f];
  const result = { key, tracks, found, scale: WAVE_MASTER / Math.sqrt(Math.max(1, maxSumSq)) };
  ridgeCache.set(bake, { key, result });
  return result;
}

/** Linear lookup of a track at a piece time (null outside the track). / 트랙 시각 조회 */
export function sampleTrack(tr, bake, sec) {
  const pos = sec * bake.rate - tr.f0;
  const n = tr.pitch.length;
  if (pos < 0 || pos > n - 1) return null;
  const i = Math.min(n - 2, Math.floor(pos));
  const a = pos - i;
  return { pitch: tr.pitch[i] + (tr.pitch[i + 1] - tr.pitch[i]) * a, amp: tr.amp[i] + (tr.amp[i + 1] - tr.amp[i]) * a };
}
