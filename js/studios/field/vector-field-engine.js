/**
 * Flexatone — studios/field/vector-field-engine.js
 * Layer 2 (studios): Field Studio physics core — vector field + 2nd-order particle integrator.
 * 계층 2 (studios): 필드 스튜디오 물리 코어 — 벡터장과 2차 입자 적분기.
 *
 * Pure: no DOM, no Web Audio. Imports core/* and modules/* only.
 * 순수 모듈: DOM·Web Audio 없음. core/*, modules/*만 import.
 *
 * Edit-time baking / 에디팅 시점 베이킹
 *   `bakeFieldVoices(params)` integrates every particle once and memoises the result by a
 *   signature of the physics inputs. Playback and WAV export only read `bakedPoints`; they
 *   never evaluate the field. / 재생·렌더링은 베이킹된 배열만 읽음.
 *
 * Physics / 물리
 *   The integrator runs in each particle's normalized frame (t: start → end, y: F₀ → F₁), but the
 *   spatial field lives on the ABSOLUTE pitch × time plane (field-layers.js), shared by every
 *   particle. midi = F₀ + y·(F₁ − F₀) and sec = start + t·dur are linear, so a field-unit vector
 *   (du, dw) becomes (du·T_REF/dur, dw·P_REF/(F₁ − F₀)) in the particle frame.
 *   적분은 입자 정규화 좌표에서, 공간 장은 절대 음고 × 시간 평면(모든 입자가 공유)에서 계산.
 *   field  F = 1·t̂ + guide pull (per particle) + layer stack (nodes / turbulence / flow, ordered,
 *              add · multiply · replace, each inside its own range) + region push
 *              + pitch-well force + N-body coupling + swarm forces;  ODE mode pins F_t = 1.
 *   Swarm (params.swarm.on): the particles are each other's field. At the same absolute time every particle
 *   feels all the others — cohesion (towards the mean pitch of the neighbours within `radius` semitones),
 *   separation (away from neighbours closer than `spacing` semitones), alignment (takes on the neighbours'
 *   mean pitch velocity). Solved by relaxation: one pass without the forces, then SWARM_PASSES passes in which
 *   every particle is integrated against the others' trajectories of the pass before (Jacobi iteration), so
 *   the order of the particles does not matter. swarm.solve = 'exact' integrates all particles at once on one
 *   clock instead (bakeSwarmExact) — slower, the reference. Without swarm, coupling stays one-way.
 *   스웜: 입자들이 서로의 장이 됨. 같은 절대 시각에 모든 입자가 나머지를 느낌 — 응집·분리·정렬. 완화법으로 풂:
 *   힘 없이 한 번, 그다음 앞 회차의 다른 입자 궤적을 상대로 SWARM_PASSES회 적분 (입자 순서와 무관).
 *   Particles bounce / clamp at the absolute pitch bounds FIELD_PITCH_MIN … FIELD_PITCH_MAX.
 *   particle  a = (F − v)·(γ/m)   (drag-relaxed 2nd order), midpoint (RK2) step, dt = 1/220.
 *   boundary  Elastic Bounce (restitution e) · Soft Clamp · Octave Wrap.
 * Guiding curves reuse modules/curve-engine.js (9 engines, Multi-Morph & Custom excluded).
 */

import { extendSampled } from '../../core/line-clip.js';
import { clamp } from '../../core/math-utils.js';
import { midiToFreq, freqToMidi } from '../../core/units.js';
import { snapEdo, sanitizeEdo } from '../../modules/pitch-grid.js'; // N-TET wells (1–72 steps per octave) / N평균율 우물
import { createDefaultCurveParams } from '../../core/state.js';
import { createDefaultTremolo } from '../../core/tremolo-config.js';
import { evaluateCurveObjectY } from '../../modules/curve-engine.js';
import { slotEngineIds } from '../../modules/engine-traits.js';
import { regionModulation } from './field-regions.js';
import { T_REF, P_REF, NODE_TYPES, createForceNode, createFieldLayer, layerStack, magnetStack, indexStack, MAG_TURNS, LENS_GAIN } from './field-layers.js';
import { stackPorts, stackSig, gridGrad } from '../../core/stack-port.js';
import { setFieldEnvSpan, fieldTimeSpan, fieldAmountAt } from './field-node-env.js';

export { NODE_TYPES, createForceNode, createFieldLayer };
/** Absolute pitch bounds of the field world (particles bounce here). / 장 세계의 음고 경계 */
export const FIELD_PITCH_MIN = 12;
export const FIELD_PITCH_MAX = 120;
export const MAIN_LAYER_ID = 'fl_main';

export const FIELD_STEPS = 220;
/** Pull of a stack-link field of gradient 1 per field unit (a force node of strength 1 pulls about 1). / 스택 연결 장의 끌림 세기 */
export const PORT_FORCE = 0.12;
const NO_PORTS = Object.freeze([]);
const PORT_TMP = { v: 0, dt: 0, dm: 0 };
/** Relaxation passes of the swarm solve. / 스웜 완화 회차 */
export const SWARM_PASSES = 3;
export const SWARM_SOLVERS = Object.freeze(['relax', 'exact']);
export const SWARM_DEFAULTS = Object.freeze({ on: false, solve: 'relax', cohesion: 0.6, separation: 0.8, alignment: 0.4, radius: 12, spacing: 2 });

/** Swarm settings of a Field document, every field valid. / 필드 문서의 스웜 설정 (정규화) */
export const SWARM_DELAY_MAX = 0.5;
export function swarmOf(params) {
  const w = params?.swarm || {};
  const n = (x, lo, hi, d) => (Number.isFinite(Number(x)) ? clamp(Number(x), lo, hi) : d);
  return {
    on: !!w.on,
    solve: SWARM_SOLVERS.includes(w.solve) ? w.solve : 'relax',
    cohesion: n(w.cohesion, 0, 3, SWARM_DEFAULTS.cohesion),
    separation: n(w.separation, 0, 3, SWARM_DEFAULTS.separation),
    alignment: n(w.alignment, 0, 1, SWARM_DEFAULTS.alignment),
    radius: n(w.radius, 1, 60, SWARM_DEFAULTS.radius),
    spacing: n(w.spacing, 0.1, 24, SWARM_DEFAULTS.spacing),
    // Delay of what a particle knows of another: seconds per semitone of distance (0 = it sees the others as they are now).
    // Like a signal of finite speed — each reacts to where the other WAS (a retarded interaction).
    // 다른 입자에 대해 아는 것의 지연: 거리 1반음당 초 (0 = 지금 모습 그대로). 유한한 속도의 신호처럼 상대의 과거 위치에 반응.
    delay: n(w.delay, 0, SWARM_DELAY_MAX, 0),
  };
}
/** Guiding engines offered by the Field Studio (Multi-Morph and Custom excluded). */
export const GUIDING_ENGINES = Object.freeze(slotEngineIds('field.guiding')); // the shared list of the slot (modules/engine-traits.js) / 슬롯 공용 목록
export const WELL_GRIDS = Object.freeze(['none', '12tet', '24tet', 'edo', 'pentatonic', 'overtone']); // edo = N-TET, `wellEdo` steps per octave / N평균율
export const BOUNDARY_MODES = Object.freeze(['bounce', 'clamp', 'wrap']);
export const RETRO_MODES = Object.freeze(['unfold', 'mirror', 'monotonic']);

/**
 * Magnetic (Lorentz) turn of a velocity (a, b): an exact rotation by ω·dt / mass. The force is always
 * perpendicular to the velocity, so the speed is unchanged whatever the field strength or the step size.
 * A heavier particle turns more slowly (ω ∝ 1/m, the cyclotron law).
 * 자기(로런츠) 회전: 속도 (a, b)를 ω·dt / 질량만큼 정확히 회전. 힘이 항상 속도에 수직이라 장의 세기나 스텝 크기와
 * 무관하게 속력이 보존된다. 무거운 입자는 더 천천히 돈다 (ω ∝ 1/m, 사이클로트론 법칙).
 */
const IDX_TMP = { ln: 0, gu: 0, gw: 0 };

/**
 * Refraction turn. A path in a medium of index n bends toward the slower side: its direction turns at the rate
 * v × ∇ln n (Fermat's principle), again a pure rotation — the speed is not changed. In 1D Flow time runs
 * straight (vt = 1), so only the pitch velocity is deflected. Returns the new { a: vt, b: vy }.
 * 굴절 회전: 경로는 느린 쪽으로 휜다. 방향이 v × ∇ln n의 빠르기로 돌며 속력은 변하지 않는다. 1D 흐름에서는 음고 속도만 꺾임.
 */
export function refract(vt, vy, gt, gy, dt, ode) {
  if (!gt && !gy) return { a: vt, b: vy };
  if (ode) return { a: vt, b: vy + (gy - vy * gt) * dt };
  return gyrate(vt, vy, vt * gy - vy * gt, dt, 1);
}

export function gyrate(a, b, om, dt, mass = 1) {
  if (!om) return { a, b };
  const th = (om * dt) / mass;
  const c = Math.cos(th);
  const sn = Math.sin(th);
  return { a: c * a - sn * b, b: sn * a + c * b };
}

/** Guiding curve y(t) through the shared curve engine. / 공용 곡선 엔진으로 가이드 곡선 평가 */
export function evalGuidingCurve(t, guiding) {
  // 'custom' = a guide imported from a Glissando trajectory (breakpoints in guiding.customPoints) / 글리산도 궤적에서 불러온 가이드
  const imported = guiding?.engine === 'custom' && Array.isArray(guiding.customPoints) && guiding.customPoints.length >= 2;
  const engine = imported || GUIDING_ENGINES.includes(guiding?.engine) ? guiding.engine : 'harmonic';
  return evaluateCurveObjectY({ ...guiding, engine, reverse: false, inverse: false }, clamp(t, 0, 1));
}

/** ln(f1 / f0) with its sign, never smaller in size than 1e-4 (a falling particle has a negative span). / 부호를 지킨 ln(f1 / f0), 크기 하한 1e-4 */
export function logSpan(f0, f1) {
  const L = Math.log(f1 / f0);
  return Math.abs(L) < 1e-4 ? (L < 0 ? -1e-4 : 1e-4) : L;
}

/** Linear map between a particle's normalized frame and absolute (sec, MIDI). / 입자 좌표 ↔ 절대 좌표 */
export function particleFrame(voice) {
  const dur = Math.max(0.05, voice?.duration || 1);
  const m0 = voice?.f0Midi ?? 60;
  let span = (voice?.f1Midi ?? 72) - m0;
  if (Math.abs(span) < 1e-3) span = span < 0 ? -1e-3 : 1e-3;
  return { start: voice?.startTime || 0, dur, m0, span };
}

const PARTICLE_COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb923c'];

/** A particle voice (JSON-safe; bakedPoints are never stored here). / 입자 보이스 */
export function createParticleVoice(idx = 0, id = `pv_${Math.random().toString(36).slice(2, 8)}`) {
  const pairs = [[48, 72], [60, 43], [55, 79], [64, 50]];
  const [m0, m1] = pairs[idx % pairs.length];
  return {
    id,
    name: `Particle ${idx + 1}`,
    color: PARTICLE_COLORS[idx % PARTICLE_COLORS.length],
    solo: false,
    muted: false,
    f0Midi: m0,
    f1Midi: m1,
    startTime: Number((idx * 0.35).toFixed(2)),
    duration: 3.2,
    baseGain: 0.85,
    mass: Number((1.0 + idx * 0.6).toFixed(2)),
    drag: 3.8,
    launchAngle: idx % 2 === 0 ? 15 : -15,
    launchSpeed: 1.0,
    restitution: 0.75,
    boundaryMode: 'bounce',
    coupling: idx === 0 ? 0 : -0.35,
    speedToGain: 0.45,
    curvToBright: 0.6,
    retroMode: 'unfold',
    timbre: { sine: 0.7, tri: 0.25, saw: 0.15, sqr: 0.05, rich: 0.25 },
    tremolo: createDefaultTremolo(), // sonification only; not part of the bake signature / 음향화 전용
  };
}

/** Default Field Studio document (stored in appState.studioParams.field). / 기본 필드 문서 */
export function createDefaultFieldParams() {
  // Fixed ids keep the default document (and its bake signature) identical on every call.
  // 고정 id로 기본 문서(와 베이킹 서명)가 매번 동일하게 유지됨.
  const v0 = createParticleVoice(0, 'pv_default_1');
  const v1 = createParticleVoice(1, 'pv_default_2');
  return {
    flowMode: '2d',
    fieldEnabled: true, // false = pure guiding-curve glissando (no physics) / false = 순수 가이드 곡선
    fieldCoord: 2, // absolute pitch × time layers / 절대 음고 × 시간 레이어
    guideAttraction: 1.6,
    wellGrid: '12tet',
    wellStrength: 0.25,
    wellEdo: 24, // steps per octave when wellGrid = 'edo' (1–72) / 옥타브당 음 수
    // Ordered bottom → top. The main field covers the full pitch / time range by default.
    // 아래 → 위 순서. 메인 장은 기본적으로 음고·시간 전체 범위.
    layers: [createFieldLayer({
      id: MAIN_LAYER_ID,
      name: 'Main field',
      turbulence: 0.35,
      turbFreq: 3.5,
      nodes: [
        { id: 'fn_1', type: 'vortex', sec: 1.44, midi: 61.2, strength: 1.35, radius: 0.28 },
        { id: 'fn_2', type: 'attractor', sec: 2.62, midi: 69.1, strength: 1.1, radius: 0.32 },
      ],
    })],
    activeLayerId: MAIN_LAYER_ID,
    regions: [],
    activeRegionId: '',
    guiding: {
      ...createDefaultCurveParams(),
      engine: 'harmonic',
      alpha: 50, x1: 0.25, x2: 0.75,
      dampA: 0.4, ratN: 6, ratSig: 0.35, chirpA: 0.15, chirpF1: 12, bounceP: 1.5,
      bezX1: 0.25, bezY1: 0, bezX2: 0.75, bezY2: 1,
      polyPoints: [{ x: 0, y: 0 }, { x: 0.5, y: 0.65 }, { x: 1, y: 1 }],
    },
    voices: [v0, v1],
    activeVoiceId: v0.id,
    view: { viewMode: 'piano', showArrows: true, showWells: true, showGuide: true, showRegions: true, showLayers: true, arrowDensity: 34, arrowSize: 1, arrowWidth: 1.1, tMin: 0, tMax: 4, midiMin: 40, midiMax: 80 },
    cueSec: 0,
  };
}

export class VectorFieldPluginEngine {
  static hash2(x, y) {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  static smoothNoise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = this.hash2(ix, iy);
    const b = this.hash2(ix + 1, iy);
    const c = this.hash2(ix, iy + 1);
    const d = this.hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  /** Divergence-free turbulence: v = (∂N/∂y, −∂N/∂x). / 발산 없는 컬 노이즈 */
  static curlNoise(t, y, freq, phase) {
    const eps = 0.01;
    const nx = t * freq + phase;
    const ny = y * freq - phase * 0.7;
    const dNdy = (this.smoothNoise(nx, ny + eps) - this.smoothNoise(nx, ny - eps)) / (2 * eps);
    const dNdx = (this.smoothNoise(nx + eps, ny) - this.smoothNoise(nx - eps, ny)) / (2 * eps);
    return { vt: dNdy, vy: -dNdx };
  }

  /** Target pitch of the nearest well for a given grid (MIDI). / 가장 가까운 음정 우물 */
  static wellTargetMidi(midi, hz, gridType, f0, f1, edo = 24) {
    if (gridType === '12tet') return Math.round(midi);
    if (gridType === 'edo') return snapEdo(midi, edo);
    if (gridType === '24tet') return Math.round(midi * 2) / 2;
    if (gridType === 'pentatonic') {
      const PENTA = [0, 2, 4, 7, 9];
      const oct = Math.floor(midi / 12);
      const pc = ((midi % 12) + 12) % 12;
      let best = 0;
      let bestD = 99;
      for (const p of PENTA) {
        const d = Math.abs(pc - p);
        if (d < bestD) { bestD = d; best = p; }
      }
      return oct * 12 + best;
    }
    if (gridType === 'overtone') {
      const fund = Math.min(f0, f1);
      return freqToMidi(fund * Math.max(1, Math.round(hz / fund)));
    }
    return midi;
  }

  /** Gaussian-windowed restoring force toward the nearest pitch well. / 음정 우물 복원력 */
  static evalPitchWellForce(yNorm, voice, fieldCfg, scale = 1) {
    const strength = (fieldCfg.wellStrength || 0) * scale;
    const gridType = fieldCfg.wellGrid || 'none';
    if (strength <= 1e-4 || gridType === 'none') return 0;
    const f0 = midiToFreq(voice.f0Midi);
    const f1 = midiToFreq(voice.f1Midi);
    const hz = clamp(f0 * Math.pow(f1 / f0, yNorm), 20, 20000);
    const midi = freqToMidi(hz);
    const targetHz = midiToFreq(this.wellTargetMidi(midi, hz, gridType, f0, f1, sanitizeEdo(fieldCfg.wellEdo, 24)));
    // ln(f1 / f0) is negative for a falling particle: keep its sign (a floor on the size only), or the wells
    // never act on it / 하행 입자는 ln(f1 / f0)가 음수 — 부호를 지켜야 우물이 작용함 (크기에만 하한)
    const targetY = Math.log(targetHz / f0) / logSpan(f0, f1);
    const dy = targetY - yNorm;
    const width = 0.035;
    return strength * 12.0 * dy * Math.exp(-(dy * dy) / (2 * width * width));
  }

  /** Field velocity (vt, vy) at normalized (t, y) for one voice. / 정규화 좌표의 장 속도 */
  static evaluateFieldAt(t, y, voice, fieldCfg, guidingCfg, allBakedVoices = []) {
    if (fieldCfg?.fieldEnabled === false) return { vt: 1, vy: 0, om: 0, gt: 0, gy: 0 };
    let vt = 1.0;
    let vy = 0.0;
    const fr = particleFrame(voice);
    const sec = fr.start + t * fr.dur;
    const midi = fr.m0 + y * fr.span;
    const mod = regionModulation(fieldCfg.regions, sec, midi);
    // Strength of the whole vector field now (0 = none: the particle rides its guiding curve, see bakeVoice)
    // 지금의 벡터장 전체 세기 (0 = 없음: 입자가 가이드 곡선을 탐, bakeVoice 참고)
    const fk = fieldAmountAt(fieldCfg, sec);

    // Guide pull: toward this particle's own glissando shape / 가이드 인력: 입자 자신의 글리산도 모양
    const guidePull = (fieldCfg.guideAttraction ?? 1.8) * mod.guide;
    if (guidePull > 0) {
      const yTarget = evalGuidingCurve(t, guidingCfg);
      const eps = 1e-3;
      const dYdt = (evalGuidingCurve(Math.min(1, t + eps), guidingCfg) - evalGuidingCurve(Math.max(0, t - eps), guidingCfg)) / (2 * eps);
      vy += dYdt * Math.min(1, guidePull * 0.5) + guidePull * 3.5 * (yTarget - y);
    }

    // Shared absolute field (layers + region push), field units → particle frame
    // 공유 절대 장 (레이어 + 영역 흐름), 필드 단위 → 입자 좌표
    const L = layerStack(fieldCfg.layers, sec, midi, mod);
    // Stack links (core/stack-config.js): a baked field of another studio acts on this one. mask — the layers act
    // only where that field is; force — a pull toward where it is large (amount < 0: away); index — below.
    // 스택 연결: 다른 스튜디오의 구운 장이 작용. mask = 그 장이 있는 곳에서만 레이어 작용, force = 큰 쪽으로 끌림 (음수는 밀림).
    const ports = fieldCfg.stackIn ? stackPorts(fieldCfg.stackIn) : NO_PORTS;
    let lnPort = 0;
    let guPort = 0;
    let gwPort = 0;
    if (ports.length) {
      let mask = 1;
      for (const pt of ports) {
        if (!pt.grid) continue;
        const g = gridGrad(pt.grid, sec, midi, PORT_TMP);
        if (pt.use === 'mask') {
          const a = Math.abs(pt.amount);
          const w = Math.min(1, Math.abs(g.v));
          mask *= 1 - a + a * (pt.amount < 0 ? 1 - w : w);
        } else if (pt.use === 'force') {
          L.vt += pt.amount * PORT_FORCE * g.dt * T_REF;
          L.vy += pt.amount * PORT_FORCE * g.dm * P_REF;
        } else if (pt.use === 'index') {
          lnPort += pt.amount * LENS_GAIN * g.v;
          guPort += pt.amount * LENS_GAIN * g.dt * T_REF;
          gwPort += pt.amount * LENS_GAIN * g.dm * P_REF;
        }
      }
      if (mask !== 1) { L.vt *= mask; L.vy *= mask; }
    }
    vt += fk * (L.vt + mod.pushT) * (T_REF / fr.dur);
    vy += fk * (L.vy + mod.pushY) * (P_REF / fr.span);

    vy += fk * this.evalPitchWellForce(y, voice, fieldCfg, mod.wells);

    const coupling = voice.coupling || 0;
    if (Math.abs(coupling) > 1e-3 && allBakedVoices.length > 0) {
      for (const other of allBakedVoices) {
        if (other.id === voice.id || !other.bakedPoints || other.bakedPoints.length === 0) continue;
        const idx = Math.min(other.bakedPoints.length - 1, Math.max(0, Math.round(t * (other.bakedPoints.length - 1))));
        const dy = other.bakedPoints[idx].y - y;
        const dist = Math.abs(dy) + 0.04;
        vy += (coupling * 1.4 * Math.sign(dy)) / (dist * 4.0);
      }
    }

    // Swarm: the other particles at the same absolute time (semitones, semitones / s), into this particle's frame
    // 스웜: 같은 절대 시각의 다른 입자들 (반음, 반음/초) → 이 입자의 좌표
    const sw = fieldCfg.swarm?.on ? swarmOf(fieldCfg) : null;
    if (sw && allBakedVoices.length > 0) {
      let n = 0;
      let dmSum = 0;
      let velSum = 0;
      let push = 0;
      for (const other of allBakedVoices) {
        const op = other.bakedPoints;
        if (other.id === voice.id || !other.fr || (!other.at && (!op || op.length < 2))) continue;
        let q;
        if (other.at) { q = other.at(); if (!q) continue; } else { // exact solve: the other's state at this very step / 정확 풀이: 이 단계의 상대 상태
          const u = (sec - other.fr.start) / other.fr.dur;
          if (u < 0 || u > 1) continue; // not sounding now / 지금 울리지 않음
          q = op[Math.min(op.length - 1, Math.round(u * (op.length - 1)))];
        }
        if (sw.delay > 0) {
          // Retarded view: the news of the other travels sw.delay s per semitone, so this particle reacts to
          // where the other was that long ago (one step of the light-cone equation, from today's distance).
          // 지연된 시야: 소식이 1반음당 sw.delay초로 전해지므로 그만큼 전의 상대 위치에 반응.
          const lag = Math.abs(other.fr.m0 + q.y * other.fr.span - midi) * sw.delay;
          if (other.past) q = other.past(lag);
          else {
            const u = (sec - lag - other.fr.start) / other.fr.dur;
            q = u < 0 || u > 1 ? null : op[Math.min(op.length - 1, Math.round(u * (op.length - 1)))];
          }
          if (!q) continue; // it had not started yet, as far as this particle can know / 이 입자가 알기로는 아직 시작 전
        }
        const dm = other.fr.m0 + q.y * other.fr.span - midi;
        const ad = Math.abs(dm);
        if (ad < sw.spacing) push -= (dm === 0 ? (other.id < voice.id ? 1 : -1) : Math.sign(dm)) * (1 - ad / sw.spacing);
        if (ad > sw.radius) continue;
        n += 1;
        dmSum += dm;
        velSum += (q.vy * other.fr.span) / other.fr.dur;
      }
      const k = fr.dur / fr.span; // semitones / s → normalized y per normalized t / 반음/초 → 정규화 속도
      if (n) vy += (sw.cohesion * (dmSum / n) + sw.alignment * (velSum / n)) * k;
      vy += sw.separation * 4 * sw.spacing * push * k;
    }

    if (fieldCfg.flowMode === 'ode') vt = 1.0;
    else vt = clamp(vt, -1.6, 2.4);
    // Magnetic field → gyration rate in this particle's own time (radians per unit of normalized time)
    // 자기장 → 이 입자 자신의 시간으로 본 회전 빠르기
    const B = fk * magnetStack(fieldCfg.layers, sec, midi, mod);
    const om = B ? B * 2 * Math.PI * MAG_TURNS * (fr.dur / T_REF) : 0;
    // Refraction: gradient of ln n in this particle's own coordinates (per unit of normalized time / pitch)
    // 굴절: 이 입자 자신의 좌표로 본 ln n의 기울기
    const ix = indexStack(fieldCfg.layers, sec, midi, mod, IDX_TMP);
    return { vt, vy, om, gt: fk * (ix.gu + guPort) * (fr.dur / T_REF), gy: fk * (ix.gw + gwPort) * (fr.span / P_REF), ln: fk * (ix.ln + lnPort), fk };
  }

  /**
   * Integrate one particle (midpoint / RK2, 220 steps) and return its baked points
   * { s, t, y, vt, vy, speed, curv, normSpeed, normCurv }. Does not mutate `voice`.
   * 입자 하나를 적분해 베이킹된 점 배열을 반환 (voice는 변경하지 않음).
   */
  static bakeVoice(voice, fieldCfg, guidingCfg, otherVoices = []) {
    if (fieldCfg?.fieldEnabled === false) return this.bakePureGuide(guidingCfg);
    const steps = FIELD_STEPS;
    const dt = 1.0 / steps;
    const mass = clamp(voice.mass || 1.0, 0.1, 8.0);
    const drag = clamp(voice.drag || 3.5, 0.2, 15.0);
    const restitution = clamp(voice.restitution ?? 0.75, 0, 1.0);
    const bMode = voice.boundaryMode || 'bounce';

    let t = 0.0;
    let y = 0.0;
    const rad = ((voice.launchAngle || 0) * Math.PI) / 180;
    const v0 = voice.launchSpeed || 1.0;
    let vt = Math.cos(rad) * v0;
    let vy = Math.sin(rad) * v0 * 2.0;
    let hv = 0; // hidden sideways velocity: the second axis of the gyration while time runs straight (1D Flow) / 숨은 가로 속도
    const ode1 = fieldCfg?.flowMode === 'ode';

    // Absolute pitch bounds of the field world, in this particle's y / 장 세계 음고 경계 (입자 y 기준)
    const fr = particleFrame(voice);
    const ya = (FIELD_PITCH_MIN - fr.m0) / fr.span;
    const yb = (FIELD_PITCH_MAX - fr.m0) / fr.span;
    const yMinBound = Math.min(ya, yb);
    const yMaxBound = Math.max(ya, yb);

    const pts = [];
    let maxSpeed = 1e-4;
    let maxCurv = 1e-4;

    for (let i = 0; i <= steps; i++) {
      const field = this.evaluateFieldAt(t, y, voice, fieldCfg, guidingCfg, otherVoices);
      const speed = Math.hypot(vt, vy);
      if (speed > maxSpeed) maxSpeed = speed;
      pts.push({ s: i / steps, t, y, vt, vy, speed, curv: 0 });
      if (i === steps) break;

      const accelScale = drag / mass;
      // Magnetic (Lorentz) force: perpendicular to the velocity, so it turns the motion and gives it no energy.
      // 2D Flow turns (vt, vy); 1D Flow turns (hv, vy), time running straight. / 자기력: 속도에 수직 — 방향만 돌림
      const at = (field.vt - vt) * accelScale;
      const ay = (field.vy - vy) * accelScale;
      let vtMid = vt + 0.5 * at * dt;
      let vyMid = vy + 0.5 * ay * dt;
      let hvMid = hv * (1 - 0.5 * accelScale * dt);
      if (field.om) { // half a turn's worth up to the midpoint / 중점까지 절반만큼 회전
        const g = gyrate(ode1 ? hvMid : vtMid, vyMid, field.om, 0.5 * dt, mass);
        if (ode1) hvMid = g.a; else vtMid = g.a;
        vyMid = g.b;
      }
      const tMid = t + 0.5 * vt * dt;
      const yMid = y + 0.5 * vy * dt;
      const fieldMid = this.evaluateFieldAt(tMid, yMid, voice, fieldCfg, guidingCfg, otherVoices);
      const atMid = (fieldMid.vt - vtMid) * accelScale;
      const ayMid = (fieldMid.vy - vyMid) * accelScale;

      vt += atMid * dt;
      vy += ayMid * dt;
      hv -= hvMid * accelScale * dt;
      if (fieldMid.om) { // the whole turn of this step, with the field at the midpoint / 이 스텝의 회전 (중점의 장으로)
        const g = gyrate(ode1 ? hv : vt, vy, fieldMid.om, dt, mass);
        if (ode1) hv = g.a; else vt = g.a;
        vy = g.b;
      }
      if (fieldMid.gt || fieldMid.gy) { // refraction: bend toward the slower side / 굴절: 느린 쪽으로 휨
        const g = refract(ode1 ? 1 : vt, vy, fieldMid.gt, fieldMid.gy, dt, ode1);
        if (!ode1) vt = g.a;
        vy = g.b;
      }
      if (fieldCfg.flowMode === 'ode') {
        vt = 1.0;
        t = (i + 1) * dt;
      } else {
        t = clamp(t + vtMid * dt, 0, 1.25);
      }
      y += vyMid * dt;
      // Field strength below 1: the particle is held toward its guiding curve by (1 − strength), so with no field
      // it rides the curve exactly and the field takes over smoothly as the strength rises.
      // 장 세기 < 1: (1 − 세기)만큼 가이드 곡선 쪽으로 붙잡힘 — 장이 없으면 곡선을 그대로 타고, 세기가 오르면 장이 서서히 넘겨받음
      const fkEnd = fieldAmountAt(fieldCfg, fr.start + clamp(t, 0, 1) * fr.dur);
      if (fkEnd < 1) {
        const hold = 1 - clamp(fkEnd, 0, 1);
        const tg = clamp(t, 0, 1);
        const gy = evalGuidingCurve(tg, guidingCfg);
        const gv = (evalGuidingCurve(Math.min(1, tg + 1e-3), guidingCfg) - evalGuidingCurve(Math.max(0, tg - 1e-3), guidingCfg)) / 2e-3;
        y += hold * (gy - y);
        vy += hold * (gv - vy);
        if (fieldCfg.flowMode !== 'ode') vt += hold * (1 - vt);
      }

      if (bMode === 'bounce') {
        if (y > yMaxBound) {
          y = yMaxBound - (y - yMaxBound) * restitution;
          vy = -Math.abs(vy) * restitution;
        } else if (y < yMinBound) {
          y = yMinBound + (yMinBound - y) * restitution;
          vy = Math.abs(vy) * restitution;
        }
      } else if (bMode === 'wrap') {
        if (y > 1.0) y -= 1.0;
        else if (y < 0.0) y += 1.0;
      } else {
        y = clamp(y, yMinBound, yMaxBound);
      }
    }

    return this.finishPoints(pts, dt, maxSpeed, maxCurv);
  }

  /**
   * Vector field OFF: the trajectory is the guiding curve itself, y = g(t), t = s.
   * Same point shape as the physics bake, so playback / export / Bake-to-Glissando are unchanged.
   * 벡터장 OFF: 궤적 = 가이드 곡선 그대로 (물리 없음). 점 형식은 동일.
   */
  static bakePureGuide(guidingCfg) {
    const steps = FIELD_STEPS;
    const dt = 1.0 / steps;
    const pts = [];
    let maxSpeed = 1e-4;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const y = evalGuidingCurve(t, guidingCfg);
      const vy = (evalGuidingCurve(Math.min(1, t + dt), guidingCfg) - evalGuidingCurve(Math.max(0, t - dt), guidingCfg)) / ((Math.min(1, t + dt) - Math.max(0, t - dt)) || dt);
      const speed = Math.hypot(1, vy);
      if (speed > maxSpeed) maxSpeed = speed;
      pts.push({ s: t, t, y, vt: 1, vy, speed, curv: 0 });
    }
    return this.finishPoints(pts, dt, maxSpeed, 1e-4);
  }

  /** Curvature + normalisation shared by both bakes. / 곡률·정규화 (공용) */
  static finishPoints(pts, dt, maxSpeed, maxCurv) {
    for (let i = 1; i < pts.length - 1; i++) {
      const d1x = pts[i].t - pts[i - 1].t;
      const d1y = pts[i].y - pts[i - 1].y;
      const d2x = pts[i + 1].t - pts[i].t;
      const d2y = pts[i + 1].y - pts[i].y;
      const angleDiff = Math.abs(Math.atan2(d2y, d2x) - Math.atan2(d1y, d1x));
      const curv = Math.min(Math.PI, angleDiff) / dt;
      pts[i].curv = curv;
      if (curv > maxCurv) maxCurv = curv;
    }
    for (const p of pts) {
      p.normSpeed = clamp(p.speed / maxSpeed, 0, 1);
      p.normCurv = clamp(p.curv / maxCurv, 0, 1);
    }
    return pts;
  }
}

// --------------------------------------------------------------------------
// Edit-time bake cache / 에디팅 시점 베이크 캐시
// --------------------------------------------------------------------------

const PHYSICS_KEYS = ['id', 'f0Midi', 'f1Midi', 'startTime', 'duration', 'mass', 'drag', 'launchAngle', 'launchSpeed', 'restitution', 'boundaryMode', 'coupling'];
let bakeCache = { key: '', map: new Map(), bakeCount: 0 };

/** Signature of every input the integrator reads (sonification params excluded). */
export function fieldPhysicsSignature(params) {
  const p = params || {};
  if (p.fieldEnabled === false) return JSON.stringify(['pure', p.guiding, (p.voices || []).map((v) => v.id)]);
  return JSON.stringify([
    p.flowMode, p.guideAttraction, p.wellGrid, p.wellGrid === 'edo' ? sanitizeEdo(p.wellEdo, 24) : 0, p.wellStrength, p.fieldAmount ?? 1, p.fieldEnv || null,
    p.layers || [], p.guiding, p.regions || [], p.swarm?.on ? swarmOf(p) : 0,
    (p.voices || []).map((v) => [...PHYSICS_KEYS.map((k) => v[k]), v.link?.on ? v.link.id : 0]),
    p.stackIn ? stackSig(p.stackIn) : '', // stack links: what the other studios send (core/stack-port.js) / 스택 연결
  ]);
}

/**
 * Bake all particle voices in order (each later voice feels the earlier ones through
 * N-body coupling). Memoised: re-integrates only when the physics signature changes.
 * 모든 입자를 순서대로 베이킹 (물리 서명이 바뀔 때만 다시 적분).
 * @returns {Map<string, object[]>} voice id → baked points
 */
export function bakeFieldVoices(params) {
  params = migrateFieldDoc(params);
  setFieldEnvSpan(fieldTimeSpan(params)); // node envelopes read over 0 … the last particle's end / 노드 엔벨로프 x 범위
  const key = fieldPhysicsSignature(params);
  if (key === bakeCache.key) return bakeCache.map;
  if (params.swarm?.on && params.fieldEnabled !== false) {
    const map = swarmOf(params).solve === 'exact' ? bakeSwarmExact(params) : bakeSwarm(params);
    bakeCache = { key, map, bakeCount: bakeCache.bakeCount + 1 };
    return map;
  }
  const map = new Map();
  const bakedSoFar = [];
  const linkBake = new Map(); // link id → baked points: linked pieces are one trajectory (core/line-clip.js) / 링크 조각 = 같은 궤적
  for (const v of params.voices || []) {
    const shared = v.link?.on ? linkBake.get(v.link.id) : null;
    if (shared) { map.set(v.id, shared); continue; } // not integrated again, not felt twice by coupling / 다시 적분하지 않음
    const pts = VectorFieldPluginEngine.bakeVoice(v, params, params.guiding, bakedSoFar);
    map.set(v.id, pts);
    if (v.link?.on) linkBake.set(v.link.id, pts);
    bakedSoFar.push({ id: v.id, bakedPoints: pts });
  }
  bakeCache = { key, map, bakeCount: bakeCache.bakeCount + 1 };
  return map;
}

/**
 * Swarm bake: pass 0 without the others, then SWARM_PASSES passes against the trajectories of the pass before.
 * Linked pieces (one trajectory, core/line-clip.js) are integrated once and felt once.
 * 스웜 베이킹: 0회차는 서로 없이, 그 뒤 앞 회차 궤적을 상대로 SWARM_PASSES회. 링크 조각은 한 번만 적분·한 번만 작용.
 */
function bakeSwarm(params) {
  const owners = [];
  const seen = new Map(); // link id → owner voice / 링크 id → 대표 보이스
  for (const v of params.voices || []) {
    if (v.link?.on) { if (seen.has(v.link.id)) continue; seen.set(v.link.id, v); }
    owners.push(v);
  }
  let prev = owners.map((v) => ({ id: v.id, fr: particleFrame(v), bakedPoints: VectorFieldPluginEngine.bakeVoice(v, params, params.guiding, []) }));
  for (let pass = 0; pass < SWARM_PASSES; pass++) {
    prev = owners.map((v) => ({ id: v.id, fr: particleFrame(v), bakedPoints: VectorFieldPluginEngine.bakeVoice(v, params, params.guiding, prev) }));
  }
  const byId = new Map(prev.map((r) => [r.id, r.bakedPoints]));
  const map = new Map();
  for (const v of params.voices || []) map.set(v.id, byId.get(v.link?.on ? seen.get(v.link.id).id : v.id));
  return map;
}

/**
 * Swarm bake, exact: every particle is integrated at once on one clock (midpoint / RK2 for the whole system —
 * the fields of all particles are evaluated from the same instant, then from the same half step). A particle
 * is on the clock from its start for its duration; the others feel it only then. Slower than the relaxation
 * (about steps × n² field evaluations on the finest particle's step) and the reference for it. The one-way
 * N-body coupling of single particles is not applied here — in a swarm every pair already interacts.
 * 스웜 베이킹(정확): 모든 입자를 한 시계에서 동시에 적분 (계 전체에 중점법). 입자는 시작부터 길이만큼 시계 위에 있고 그동안만
 * 다른 입자에 작용. 완화법보다 느리며 그 기준이 됨. 입자별 단방향 N체 결합은 여기서 적용하지 않음.
 */
function bakeSwarmExact(params) {
  const E = VectorFieldPluginEngine;
  const ode = params.flowMode === 'ode';
  const owners = [];
  const seen = new Map();
  for (const v of params.voices || []) {
    if (v.link?.on) { if (seen.has(v.link.id)) continue; seen.set(v.link.id, v); }
    owners.push(v);
  }
  const P = owners.map((v) => {
    const fr = particleFrame(v);
    const rad = ((v.launchAngle || 0) * Math.PI) / 180;
    const v0 = v.launchSpeed || 1.0;
    const ya = (FIELD_PITCH_MIN - fr.m0) / fr.span;
    const yb = (FIELD_PITCH_MAX - fr.m0) / fr.span;
    return {
      voice: v, fr, k: clamp(v.drag || 3.5, 0.2, 15.0) / clamp(v.mass || 1.0, 0.1, 8.0), rest: clamp(v.restitution ?? 0.75, 0, 1.0), bMode: v.boundaryMode || 'bounce',
      yLo: Math.min(ya, yb), yHi: Math.max(ya, yb), s: 0, active: false, dn: 0,
      mass: clamp(v.mass || 1.0, 0.1, 8.0),
      st: { t: 0, y: 0, vt: Math.cos(rad) * v0, vy: Math.sin(rad) * v0 * 2.0, hv: 0 }, mid: null, next: null, trace: [],
    };
  });
  if (!P.length) return new Map();
  let tauNow = 0; // the shared clock, for the delayed view / 공유 시계 (지연된 시야용)
  // the state of a particle `lag` seconds ago, from its own trace (one entry per step of the shared clock) / 자신의 자취에서 읽는 lag초 전 상태
  const pastOf = (p) => (lag) => {
    const idx = Math.round((tauNow - lag - p.fr.start) / h);
    return idx >= 0 && idx < p.trace.length ? p.trace[idx] : null;
  };
  const others = (key) => P.map((p) => ({ id: p.voice.id, fr: p.fr, at: () => (p.active ? p[key] : null), past: pastOf(p) }));
  const now = others('st');
  const half = others('mid');
  const tMin = Math.min(...P.map((p) => p.fr.start));
  const tMax = Math.max(...P.map((p) => p.fr.start + p.fr.dur));
  const h = Math.max(Math.min(...P.map((p) => p.fr.dur)) / FIELD_STEPS, (tMax - tMin) / 40000);
  for (let n = 0, tau = tMin; n < 60000; n++, tau = tMin + n * h) {
    let any = false;
    tauNow = tau;
    for (const p of P) { p.active = tau >= p.fr.start - 1e-9 && p.s < 1 - 1e-12; any = any || p.active || tau < p.fr.start; }
    if (!any) break;
    for (const p of P) {
      if (!p.active) continue;
      p.trace.push({ s: p.s, ...p.st });
      p.dn = Math.min(h / p.fr.dur, 1 - p.s);
      const f = E.evaluateFieldAt(p.st.t, p.st.y, p.voice, params, params.guiding, now);
      const at = (f.vt - p.st.vt) * p.k;
      const ay = (f.vy - p.st.vy) * p.k;
      p.mid = { t: p.st.t + 0.5 * p.st.vt * p.dn, y: p.st.y + 0.5 * p.st.vy * p.dn, vt: p.st.vt + 0.5 * at * p.dn, vy: p.st.vy + 0.5 * ay * p.dn, hv: p.st.hv * (1 - 0.5 * p.k * p.dn) };
      if (f.om) {
        const g = gyrate(ode ? p.mid.hv : p.mid.vt, p.mid.vy, f.om, 0.5 * p.dn, p.mass);
        if (ode) p.mid.hv = g.a; else p.mid.vt = g.a;
        p.mid.vy = g.b;
      }
    }
    for (const p of P) {
      if (!p.active) continue;
      const f = E.evaluateFieldAt(p.mid.t, p.mid.y, p.voice, params, params.guiding, half);
      let vt = p.st.vt + (f.vt - p.mid.vt) * p.k * p.dn;
      let vy = p.st.vy + (f.vy - p.mid.vy) * p.k * p.dn;
      let hv = p.st.hv - p.mid.hv * p.k * p.dn;
      if (f.om) {
        const g = gyrate(ode ? hv : vt, vy, f.om, p.dn, p.mass);
        if (ode) hv = g.a; else vt = g.a;
        vy = g.b;
      }
      if (f.gt || f.gy) {
        const g = refract(ode ? 1 : vt, vy, f.gt, f.gy, p.dn, ode);
        if (!ode) vt = g.a;
        vy = g.b;
      }
      let t = ode ? p.s + p.dn : clamp(p.st.t + p.mid.vt * p.dn, 0, 1.25);
      if (ode) vt = 1.0;
      let y = p.st.y + p.mid.vy * p.dn;
      if (p.bMode === 'bounce') {
        if (y > p.yHi) { y = p.yHi - (y - p.yHi) * p.rest; vy = -Math.abs(vy) * p.rest; } else if (y < p.yLo) { y = p.yLo + (p.yLo - y) * p.rest; vy = Math.abs(vy) * p.rest; }
      } else if (p.bMode === 'wrap') { if (y > 1.0) y -= 1.0; else if (y < 0.0) y += 1.0; } else y = clamp(y, p.yLo, p.yHi);
      p.next = { t, y, vt, vy, hv };
    }
    for (const p of P) { if (p.active) { p.st = p.next; p.s = Math.min(1, p.s + p.dn); } }
  }
  const byId = new Map();
  for (const p of P) {
    p.trace.push({ s: 1, ...p.st });
    // the trace on the particle's own step grid (FIELD_STEPS + 1 points), like bakeVoice / 입자 자신의 단계 격자로
    const pts = [];
    let maxSpeed = 1e-4;
    let j = 0;
    for (let i = 0; i <= FIELD_STEPS; i++) {
      const sq = i / FIELD_STEPS;
      while (j < p.trace.length - 2 && p.trace[j + 1].s < sq) j++;
      const a = p.trace[j];
      const b = p.trace[Math.min(p.trace.length - 1, j + 1)];
      const u = b.s > a.s ? clamp((sq - a.s) / (b.s - a.s), 0, 1) : 0;
      const wrapJump = p.bMode === 'wrap' && Math.abs(b.y - a.y) > 0.5; // do not blend across an octave wrap / 감싸기 경계는 보간하지 않음
      const q = { s: sq, t: a.t + (b.t - a.t) * u, y: wrapJump ? (u < 0.5 ? a.y : b.y) : a.y + (b.y - a.y) * u, vt: a.vt + (b.vt - a.vt) * u, vy: a.vy + (b.vy - a.vy) * u, curv: 0 };
      q.speed = Math.hypot(q.vt, q.vy);
      if (q.speed > maxSpeed) maxSpeed = q.speed;
      pts.push(q);
    }
    byId.set(p.voice.id, E.finishPoints(pts, 1 / FIELD_STEPS, maxSpeed, 1e-4));
  }
  const map = new Map();
  for (const v of params.voices || []) map.set(v.id, byId.get(v.link?.on ? seen.get(v.link.id).id : v.id));
  return map;
}

/** How many times the integrator actually ran (for diagnostics / self-check). */
export function getBakeCount() {
  return bakeCache.bakeCount;
}

/**
 * Read a baked trajectory at fraction `frac` of the voice's duration.
 *  unfold   : parametric — the s-axis is time, so retrograde loops are heard in order.
 *  mirror   : retrograde about the reversal start — wherever time runs backwards the path is reflected
 *             (t' = 2·T₀ − t, T₀ = time where the reversal began), so the whole path is heard forwards on the
 *             time axis; the output time is the cumulative Σ|Δt|, clipped at the voice's end.
 *  monotonic: first sample whose field time t ≥ frac (loops are skipped).
 * Pure array lookup (no field math). / 베이킹 배열 조회 (벡터장 연산 없음)
 * @returns {{ y: number, gainMod: number, curv: number }}
 */
/**
 * lookupBakedSample that also reads past the trajectory's ends (an extended particle, core/line-clip.js):
 * pitch goes on with the end tangent, speed / curvature hold their end values. / 끝 너머까지 읽기 (접선 연장)
 */
export function lookupBakedSampleExt(v, pts, frac) {
  if (frac >= 0 && frac <= 1) return lookupBakedSample(v, pts, frac);
  const edge = lookupBakedSample(v, pts, frac < 0 ? 0 : 1);
  return { ...edge, y: extendSampled((f) => lookupBakedSample(v, pts, f).y, frac) };
}

export function lookupBakedSample(v, pts, frac) {
  if (!pts || pts.length === 0) return { y: frac, gainMod: 1, curv: 0 };
  const s2g = v.speedToGain ?? 0;
  if (v.retroMode === 'mirror') {
    // Output time τ_i = t₀ + Σ|Δt|: a backwards stretch is reflected about the point where it began.
    // 출력 시간 τ = t₀ + Σ|Δt| — 역행이 시작된 점을 기준으로 뒤로 가는 구간을 반사
    let tau = pts[0].t;
    let i1 = 0;
    for (let i = 1; i < pts.length; i++) {
      const nt = tau + Math.abs(pts[i].t - pts[i - 1].t);
      if (nt >= frac) {
        const span = nt - tau;
        const a = span > 1e-9 ? (frac - tau) / span : 0;
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const spd = p0.normSpeed + a * (p1.normSpeed - p0.normSpeed);
        return { y: p0.y + a * (p1.y - p0.y), gainMod: clamp(1 - s2g * 0.65 + s2g * spd, 0.05, 1.4), curv: p0.normCurv + a * (p1.normCurv - p0.normCurv) };
      }
      tau = nt;
      i1 = i;
    }
    const last = pts[i1];
    return { y: last.y, gainMod: clamp(1 - s2g * 0.65 + s2g * last.normSpeed, 0.05, 1.4), curv: last.normCurv };
  }
  if (v.retroMode !== 'monotonic') {
    const idxFloat = clamp(frac, 0, 1) * (pts.length - 1);
    const i0 = Math.floor(idxFloat);
    const i1 = Math.min(pts.length - 1, i0 + 1);
    const a = idxFloat - i0;
    const p0 = pts[i0];
    const p1 = pts[i1];
    const y = p0.y + a * (p1.y - p0.y);
    const spd = p0.normSpeed + a * (p1.normSpeed - p0.normSpeed);
    const curv = p0.normCurv + a * (p1.normCurv - p0.normCurv);
    return { y, gainMod: clamp(1 - s2g * 0.65 + s2g * spd, 0.05, 1.4), curv };
  }
  let best = pts[0];
  for (let i = 0; i < pts.length; i++) {
    best = pts[i];
    if (pts[i].t >= frac) break;
  }
  return { y: best.y, gainMod: clamp(1 - s2g * 0.65 + s2g * best.normSpeed, 0.05, 1.4), curv: best.normCurv };
}

/**
 * The heard trajectory of a particle with its Retrograde / Inverse switches (v.reverse, v.inverse), the same
 * transforms as the curve engine: retrograde = the path played backwards in the particle's window
 * (t → 1 − t, sample order reversed), inverse = pitch mirrored inside the f0 … f1 frame (y → 1 − y, so the
 * particle starts at f1 and ends at f0). The physics bake is not redone: this maps the cached points.
 * 입자의 역행 / 반전 스위치 적용 (곡선 엔진과 같은 정의): 역행 = 창 안에서 거꾸로 재생 (t → 1 − t, 순서 뒤집기),
 * 반전 = f0 … f1 안에서 음고 거울 (y → 1 − y). 물리 베이크는 다시 하지 않고 캐시된 점을 변환.
 */
export function transformBakedPoints(v, pts) {
  const rev = !!v?.reverse;
  const inv = !!v?.inverse;
  if ((!rev && !inv) || !Array.isArray(pts)) return pts;
  const src = rev ? pts.slice().reverse() : pts;
  return src.map((p) => ({
    ...p,
    s: rev && Number.isFinite(p.s) ? 1 - p.s : p.s,
    t: rev ? 1 - p.t : p.t,
    y: inv ? 1 - p.y : p.y,
    vy: Number.isFinite(p.vy) && rev !== inv ? -p.vy : p.vy, // one mirror flips the slope, both cancel / 거울 하나 = 기울기 부호 반전
  }));
}

/** True when a baked trajectory moves backwards in time anywhere (2D flow loops). */
export function hasRetrograde(pts) {
  for (let i = 1; i < (pts?.length || 0); i++) if (pts[i].t < pts[i - 1].t - 1e-5) return true;
  return false;
}

/**
 * One-time conversion of a pre-layer document (per-particle normalized nodes / regions,
 * top-level turbulence) to absolute layers, mapped through the active particle.
 * Pure and deterministic, so an unedited old document converts identically on every read.
 * 레이어 이전 문서(입자 정규화 좌표)를 활성 입자 기준으로 절대 좌표 레이어로 변환 (결정적).
 */
export function migrateFieldDoc(p) {
  if (!p || !Array.isArray(p.nodes)) return p;
  const v = (p.voices || []).find((x) => x.id === p.activeVoiceId) || (p.voices || [])[0];
  const fr = particleFrame(v);
  const toSec = (x) => Number((fr.start + x * fr.dur).toFixed(3));
  const toMidi = (y) => Number((fr.m0 + y * fr.span).toFixed(2));
  const main = createFieldLayer({
    id: MAIN_LAYER_ID,
    name: 'Main field',
    turbulence: p.turbulence ?? 0,
    turbFreq: p.turbFreq ?? 3.5,
    fieldPhase: p.fieldPhase ?? 0,
    nodes: p.nodes.map((n) => ({ id: n.id, type: n.type, sec: toSec(n.x), midi: toMidi(n.y), strength: n.strength, radius: n.radius })),
  });
  const regions = (p.regions || []).map((r) => ({
    ...r,
    x: toSec(r.x),
    y: toMidi(r.y),
    w: Number((r.w * fr.dur).toFixed(3)),
    h: Number(Math.abs(r.h * fr.span).toFixed(2)),
  }));
  return { ...p, fieldCoord: 2, layers: [main], activeLayerId: MAIN_LAYER_ID, regions, nodes: null, turbulence: null, turbFreq: null, fieldPhase: null };
}
