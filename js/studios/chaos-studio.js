/**
 * Flexatone — studios/chaos-studio.js
 * Layer 2 (studios): Chaos Studio plugin — sonified trajectories of chaotic dynamical systems.
 * 계층 2 (studios): 카오스 스튜디오 플러그인 — 카오스 동역학계 궤적의 글리산도 소리화.
 *
 * N voices start a hair apart (spread) on the same attractor; the "butterfly effect" is heard as
 * they drift out of unison and seen in the divergence graph. The document lives in
 * appState.studioParams.chaos (saved, undoable). Integration + baking is in
 * studios/chaos/chaos-engine.js (pure); UI / audio tiers live in studios/chaos/chaos-*.js and are
 * mounted by ui/studio-host.js — this file stays DOM- and audio-free.
 * 문서는 appState.studioParams.chaos (저장·실행 취소). 이 파일은 DOM·오디오 의존 없음.
 *
 * Bake to Glissando Voices: each chaos voice → 1..k standard Voices (engine 'custom', log pitch
 * lo→hi, gain points). Long chaotic curves are split into back-to-back time segments so each
 * spline keeps ≤ ~40 extrema; hold-mode steps are written as exact linear anchors. Lost in the
 * bake: stereo width (pan) and the Bright → low-pass modulation.
 * Imports: core/*, modules/*, studios/registry.js, studios/chaos/*.
 */

import { clamp, roundTo, deepClone, rk4Step } from '../core/math-utils.js';
import { midiToFreq } from '../core/units.js';
import { appState, registerSelfCheck, withIsolatedState } from '../core/state.js';
import { captureCurveToCustomPoints, evaluateCurveObjectY } from '../modules/curve-engine.js';
import { StudioRegistry, MAX_GENERATED_VOICES } from './registry.js';
import './chaos/chaos-zeta.js'; // registers the Riemann zeta system / 리만 제타 시스템 등록
import './chaos/chaos-knot.js'; // registers the torus knot (p, q) curve / 토러스 매듭 (p, q) 곡선 등록
import './chaos/chaos-systems-ext.js'; // Van der Pol, Chua, Kuramoto, predator–prey, circle map / 법칙 다섯 개 추가
import './chaos/chaos-systems-phys.js'; // neuron, stick–slip, three bodies, laser, Rikitake dynamo / 뉴런 · 스틱–슬립 · 삼체 · 레이저 · 발전기
import { isChaosUserId, normalizeChaosUser, ensureChaosUserSystem, applyChaosUser, syncChaosUserVars, CHAOS_USER_TEMPLATE } from './chaos/chaos-user.js'; // your own equations (registers the template) / 사용자 식 (틀 등록)
import { chaosFinalEquation } from './chaos/chaos-formula.js';
import './chaos/chaos-i18n.js'; // merges EN/KO strings before the tabs are drawn / 탭 표시 전 문자열 병합
import {
  CHAOS_SYSTEMS,
  CHAOS_FAMILIES,
  chaosFamilyOf,
  chaosSystemsByFamily,
  BAKE_RATE,
  MAX_CHAOS_VOICES,
  getChaosSystem,
  systemSources,
  defaultSystemParams,
  resolveSystemParams,
  createRK4,
  bakeChaos,
  bakeChaosTrajectories,
  resolveRun,
  createEnvLane,
  frozenOrbit,
  getBakeCount,
  getMapCount,
  defaultChaosAxes,
  resolveAxes,
  defaultAxesGroup,
  resolveAxesGroup,
  transformAxesGroup,
  axesMotion,
  axisEnvDef,
  axisDirection,
  assignAxisChannel,
} from './chaos/chaos-engine.js';
import { timbreSpecToVoiceFields } from '../modules/timbre-spec.js';
import { normalizeSampleSpec, timbreSampleSpec } from '../modules/sample-source.js';
import { normalizeWideMap } from '../core/wide-range.js';

export const CHAOS_ID = 'chaos';
export const CHAOS_COLORS = Object.freeze([
  '#38bdf8', '#f472b6', '#a3e635', '#fbbf24', '#c084fc', '#34d399', '#fb7185', '#60a5fa',
  '#facc15', '#2dd4bf', '#f97316', '#e879f9', '#4ade80', '#93c5fd', '#fda4af', '#d9f99d',
]);
export const PRESET_IDS = Object.freeze(['butterfly', 'twoScrolls', 'drivenBell', 'bifurcation', 'dpendPair', 'limitCycle', 'syncOnset', 'predatorPrey', 'modeLock', 'chuaScroll', 'resonanceSweep', 'shapiroSteps', 'magneticBottle', 'neuronOnset', 'earthquakes', 'figureEight', 'laserSpikes', 'poleReversals']);

/** Default document (Butterfly preset). / 기본 문서 */
export function createDefaultChaosParams() {
  return {
    preset: 'butterfly',
    system: 'lorenz',
    params: { sigma: 10, rho: 28, beta: 8 / 3 },
    seed: 1,
    voices: 8,
    spread: 1e-6,
    dt: 0.005,
    transient: 20,
    simTime: 60,
    duration: 30,
    map: {
      pitch: { source: 'x', lo: 36, hi: 84, curve: 'linear', invert: false, quantize: 'off', scale: 'major', root: 0, slewMs: 0, quantAmt: 1, sens: 1 },
      gain: { source: 'z', lo: 0.15, hi: 0.9, curve: 'linear', invert: false },
      bright: { source: 'speed', lo: 0, hi: 1, curve: 'linear', invert: false },
    },
    discrete: { mode: 'hold', rate: 8, glideMs: 40 },
    sweep: { on: false, param: 'rho', from: 20, to: 30 },
    // envelope of a system parameter over the piece: env[paramId] = lane (chaos-engine.js normalizeEnvLane)
    // 시스템 파라미터의 곡 길이 엔벨로프: env[파라미터 id] = 레인
    env: {},
    // Sampler (0.146): timbre.mode = 'sample' plays timbre.sample in every voice (the shared sample);
    // timbre.voiceSamples[i] = a sample spec of voice i's own (missing = the shared one).
    // 샘플러: timbre.mode = 'sample'이면 모든 보이스가 timbre.sample(공용)을 재생, timbre.voiceSamples[i] = 보이스 i만의 샘플
    timbre: { sine: 0.7, tri: 0.3, saw: 0.12, sqr: 0, rich: 0.1, baseGain: 0.8, width: 0.6, brightAmt: 0.5, morph: normalizeTimbreMorph(null) },
    normalize: 'reference',
    view: { proj: 'xz', yaw: 0.6, tilt: 0.35, trailSec: 2.5, axesEdit: false, followParams: true, livePortrait: true }, // followParams: sliders of moving parameters show the value at the playhead / 움직이는 파라미터 슬라이더가 재생 위치 값을 표시
    // 3-D mapping axes (A/B/C): target channel, direction, centre, length — see chaos-engine.js.
    // 3D 매핑 축: 대상 채널·방향·중심·길이
    axes: defaultChaosAxes(),
    // readout of the "All axes" sliders (turn about x / y / z, length along x / y / z) / "전체 축" 슬라이더 값
    axesGroup: defaultAxesGroup(),
    // envelopes of the axis settings over the piece: axisEnv[key] = lane (chaos-engine.js axesMotion) / 축 설정의 엔벨로프
    axisEnv: {},
  };
}

const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);

/**
 * Timbre morph: timbre.morph = { on, lo, hi } — two wave timbres (Mix / ƒ(x) / Pulse specs), the sound at Bright =
 * 0 and at Bright = 1; in between the two waves are mixed linearly (chaos-audio.js). Off = the studio timbre.
 * 음색 보간: 밝기 0과 1에서의 두 파형 음색, 그 사이는 두 파형을 선형으로 섞음. 끄면 스튜디오 음색.
 */
const MORPH_ENDS = Object.freeze({ lo: { sine: 1, tri: 0, saw: 0, sqr: 0, rich: 0 }, hi: { sine: 0.2, tri: 0, saw: 1, sqr: 0, rich: 0.3 } });
const morphEnd = (raw, d) => {
  const o = isObj(raw) ? deepClone(raw) : { ...d };
  for (const k of ['sine', 'tri', 'saw', 'sqr', 'rich']) o[k] = Math.max(0, Math.min(1, Number.isFinite(Number(o[k])) ? Number(o[k]) : 0));
  o.mode = o.mode === 'func' || o.mode === 'pulse' ? o.mode : 'mix'; // an end is always a wave / 끝점은 항상 파형
  delete o.sample; delete o.voiceSamples; delete o.morph; delete o.adsr;
  return o;
};
export function normalizeTimbreMorph(raw) {
  // _set: the ends were set once (the first switch-on copies the studio timbre to the lowest point) / 끝점이 한 번 정해짐
  return { on: !!raw?.on, _set: !!raw?._set, lo: morphEnd(raw?.lo, MORPH_ENDS.lo), hi: morphEnd(raw?.hi, MORPH_ENDS.hi) };
}

/** Fill every nested field from the defaults (saved docs may be partial). / 중첩 필드 기본값 채우기 */
export function normalizeChaosDoc(raw) {
  const d = createDefaultChaosParams();
  const r = isObj(raw) ? raw : {};
  const out = { ...d, ...deepClone(r) };
  // user system: its definition registers its system first (chaos-user.js) / 사용자 시스템: 정의를 먼저 등록
  if (isObj(r.custom) || isChaosUserId(out.system)) out.custom = normalizeChaosUser(r.custom);
  else delete out.custom;
  if (isChaosUserId(out.system)) out.system = ensureChaosUserSystem(out.custom);
  const sys = getChaosSystem(out.system);
  out.system = sys.id;
  out.params = { ...defaultSystemParams(sys), ...(isObj(r.params) ? r.params : {}) };
  out.map = {};
  for (const k of ['pitch', 'gain', 'bright']) out.map[k] = { ...d.map[k], ...(isObj(r.map?.[k]) ? r.map[k] : {}) };
  for (const k of ['discrete', 'sweep', 'timbre', 'view']) out[k] = { ...d[k], ...(isObj(r[k]) ? r[k] : {}) };
  out.timbre.morph = normalizeTimbreMorph(out.timbre.morph);
  if (!isObj(out.timbre.voiceSamples)) delete out.timbre.voiceSamples;
  else out.timbre.voiceSamples = deepClone(out.timbre.voiceSamples); // never shared with the saved document / 저장 문서와 공유하지 않음
  out.env = isObj(r.env) ? deepClone(r.env) : {};
  out.axes = resolveAxes(out);
  out.axesGroup = resolveAxesGroup(out);
  out.axisEnv = isObj(r.axisEnv) ? deepClone(r.axisEnv) : {};
  // ×15 ranges (core/wide-range.js): wide[paramId | axis key] = true / ×15 범위
  const wide = normalizeWideMap(r.wide);
  if (Object.keys(wide).length) out.wide = wide; else delete out.wide;
  return out;
}

/** Voice i has a sample of its own (else it plays the shared one). / 보이스 i가 자기 샘플을 가짐 */
export function chaosVoiceHasOwnSample(doc, i) {
  return isObj(doc?.timbre?.voiceSamples?.[i]);
}

/**
 * Timbre spec of voice i: the studio timbre, with the voice's own sample in place of the shared one
 * when it has one. / 보이스 i의 음색 스펙: 스튜디오 음색 + (있으면) 보이스 자신의 샘플
 */
export function chaosVoiceTimbre(doc, i) {
  const tm = isObj(doc?.timbre) ? doc.timbre : {};
  return chaosVoiceHasOwnSample(doc, i) ? { ...tm, sample: tm.voiceSamples[i] } : tm;
}

/** Sample spec voice i plays, or null when the studio timbre is not Sample. / 보이스 i가 재생하는 샘플 스펙 (샘플 모드가 아니면 null) */
export function chaosVoiceSample(doc, i) {
  return timbreSampleSpec(chaosVoiceTimbre(doc, i));
}

/**
 * Edit the sample of one voice (i = null: the shared sample). `fn` gets a { mode, sample } view, like the
 * timbre editor's edits. A voice gets a sample of its own only once the edit makes it differ from the
 * shared one. / 보이스 하나의 샘플 편집 (i = null: 공용). 공용과 달라질 때에만 보이스 자신의 샘플이 생김.
 */
export function editChaosSample(d, i, fn) {
  if (i === null || i === undefined) { fn(d.timbre); return; }
  const own = chaosVoiceHasOwnSample(d, i);
  const view = { mode: d.timbre.mode, sample: { ...(own ? d.timbre.voiceSamples[i] : d.timbre.sample) } };
  fn(view);
  d.timbre.mode = view.mode;
  if (own || JSON.stringify(normalizeSampleSpec(view.sample)) !== JSON.stringify(normalizeSampleSpec(d.timbre.sample))) {
    d.timbre.voiceSamples = { ...(isObj(d.timbre.voiceSamples) ? d.timbre.voiceSamples : {}), [i]: normalizeSampleSpec(view.sample) };
  }
}

/** Voice i goes back to the shared sample. / 보이스 i를 공용 샘플로 되돌림 */
export function clearChaosVoiceSample(d, i) {
  if (!isObj(d.timbre.voiceSamples)) return;
  delete d.timbre.voiceSamples[i];
  if (!Object.keys(d.timbre.voiceSamples).length) delete d.timbre.voiceSamples;
}

/** Chaos document = defaults overlaid with the saved params. / 카오스 문서 */
export function getChaosParams() {
  return normalizeChaosDoc(StudioRegistry.has(CHAOS_ID) ? StudioRegistry.getParams(CHAOS_ID) : null);
}

/**
 * Apply an edit: `fn(draft)` mutates a copy. View-only edits pass { history: false }.
 * 문서 편집 (보기 전용 변경은 history:false).
 */
export function editChaos(fn, { history = true, coalesceKey = null } = {}) {
  const draft = getChaosParams();
  fn(draft);
  return StudioRegistry.setParams(CHAOS_ID, draft, { history, coalesceKey });
}

/** Baked result for the current document (two-stage memoised). / 현재 베이킹 결과 */
export function getChaosBake(doc = getChaosParams()) {
  return bakeChaos(doc);
}

/**
 * Switch the system of a draft: its params, run defaults, sources and projection follow.
 * 시스템 전환: 파라미터·실행 기본값·소스·투영이 함께 바뀜.
 */
export function setChaosSystem(d, id) {
  if (isChaosUserId(id)) { d.custom = normalizeChaosUser(d.custom); id = ensureChaosUserSystem(d.custom); } // the document's own equations (kept when you switch away and back) / 문서 자신의 식
  const sys = getChaosSystem(id);
  d.system = sys.id;
  d.params = defaultSystemParams(sys);
  d.env = {}; // envelopes belong to the parameters of the system that is left / 엔벨로프는 떠나는 시스템의 파라미터 것
  Object.assign(d, sys.docDefaults);
  const ids = systemSources(sys);
  for (const k of ['pitch', 'gain', 'bright']) if (!ids.includes(d.map[k].source)) d.map[k].source = sys.defaultMap[k];
  d.map.pitch.source = sys.defaultMap.pitch;
  const p0 = sys.params[0];
  if (!sys.params.some((p) => p.id === d.sweep.param)) d.sweep = { on: false, param: p0.id, from: p0.min, to: p0.max };
  d.view.proj = sys.defaultView;
  return d;
}

const PRESETS = {
  butterfly(d) {
    setChaosSystem(d, 'lorenz');
    Object.assign(d, { voices: 8, spread: 1e-6, seed: 1, simTime: 60, duration: 30, normalize: 'reference' });
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 36, hi: 84, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'z', lo: 0.15, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'speed', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.7, tri: 0.3, saw: 0.12, sqr: 0, rich: 0.1, width: 0.6, brightAmt: 0.5 };
  },
  twoScrolls(d) {
    setChaosSystem(d, 'rossler');
    Object.assign(d, { voices: 3, spread: 1e-2, seed: 2, simTime: 300, duration: 40 });
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 40, hi: 76, curve: 'linear', quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'radius', lo: 0.25, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'z', lo: 0, hi: 1, curve: 'log' };
    d.timbre = { ...d.timbre, sine: 0.5, tri: 0.5, saw: 0.25, sqr: 0, rich: 0.15, width: 0.8 };
  },
  drivenBell(d) {
    setChaosSystem(d, 'duffing');
    d.params.gamma = 0.5; // γ = 0.37 (system default) is periodic here; 0.5 is chaotic / 0.37은 주기적, 0.5는 카오스
    Object.assign(d, { voices: 4, spread: 1e-4, seed: 3, simTime: 200, duration: 30 });
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 48, hi: 79, curve: 'linear', quantize: '12tet', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'speed', lo: 0.1, hi: 0.85, curve: 'smooth' };
    d.map.bright = { ...d.map.bright, source: 'speed', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.9, tri: 0, saw: 0, sqr: 0, rich: 0.55, width: 0.5, brightAmt: 0.7 };
  },
  bifurcation(d) {
    setChaosSystem(d, 'logistic');
    Object.assign(d, { voices: 2, spread: 1e-6, seed: 4, transient: 200, duration: 40 });
    d.sweep = { on: true, param: 'r', from: 2.8, to: 3.99 };
    d.discrete = { mode: 'hold', rate: 8, glideMs: 40 };
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 48, hi: 84, curve: 'linear', quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'speed', lo: 0.35, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'x', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.6, tri: 0.4, saw: 0.2, sqr: 0, rich: 0.05, width: 0.7 };
  },
  dpendPair(d) {
    setChaosSystem(d, 'dpend');
    Object.assign(d, { voices: 2, spread: 1e-5, seed: 5, simTime: 40, duration: 30 });
    d.map.pitch = { ...d.map.pitch, source: 'theta2u', lo: 40, hi: 84, curve: 'linear', quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'angspeed', lo: 0.2, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'speed', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.6, tri: 0.3, saw: 0.3, sqr: 0, rich: 0.1, width: 1 };
  },
  // --- entry level: six different starts are drawn onto one stable cycle / 입문형: 여섯 출발점이 하나의 안정 궤도로
  limitCycle(d) {
    setChaosSystem(d, 'vanderpol');
    Object.assign(d, { voices: 6, spread: 0.5, seed: 6, simTime: 40, duration: 30 });
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 48, hi: 72, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'speed', lo: 0.25, hi: 0.85 };
    d.map.bright = { ...d.map.bright, source: 'speed', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.8, tri: 0.3, saw: 0.05, sqr: 0, rich: 0.1, width: 0.7 };
  },
  // --- coupling K rises 0 → 3: drifting oscillators fall into step / 결합 K가 오르며 진동자들이 발을 맞춤
  syncOnset(d) {
    setChaosSystem(d, 'kuramoto');
    Object.assign(d, { voices: 3, spread: 0.3, seed: 7, simTime: 80, duration: 40 });
    d.sweep = { on: true, param: 'K', from: 0, to: 3 };
    d.map.pitch = { ...d.map.pitch, source: 'kgap', lo: 43, hi: 79, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'kr', lo: 0.25, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'kr', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.6, tri: 0.4, saw: 0.15, sqr: 0, rich: 0.15, width: 0.8 };
  },
  // --- nested closed cycles, one per voice: a canon of rises and collapses / 보이스마다 하나씩 겹친 닫힌 궤도
  predatorPrey(d) {
    setChaosSystem(d, 'lotka');
    Object.assign(d, { voices: 5, spread: 0.35, seed: 8, simTime: 60, duration: 36 });
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 45, hi: 81, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'y', lo: 0.15, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'speed', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.7, tri: 0.35, saw: 0.1, sqr: 0, rich: 0.1, width: 0.9 };
  },
  // --- Ω sweeps 0 → 1 at K = 1: the rhythm snaps from one simple ratio to the next / 리듬이 단순 비율에서 다음 비율로 잠김
  modeLock(d) {
    setChaosSystem(d, 'circle');
    Object.assign(d, { voices: 2, spread: 1e-3, seed: 9, transient: 100, duration: 40 });
    d.sweep = { on: true, param: 'Omega', from: 0.02, to: 0.98 };
    d.discrete = { mode: 'hold', rate: 8, glideMs: 30 };
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 48, hi: 84, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'speed', lo: 0.35, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'x', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.6, tri: 0.4, saw: 0.2, sqr: 0, rich: 0.05, width: 0.7 };
  },
  chuaScroll(d) {
    setChaosSystem(d, 'chua');
    Object.assign(d, { voices: 4, spread: 1e-4, seed: 10, simTime: 80, duration: 30 });
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 40, hi: 80, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'radius', lo: 0.2, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'speed', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.5, tri: 0.3, saw: 0.3, sqr: 0.05, rich: 0.2, width: 0.8 };
  },
  // --- electromagnetism / 전자기
  // the drive frequency rises through the natural one: the swing swells, peaks and dies away / 구동 진동수가 고유 진동수를 지나감
  resonanceSweep(d) {
    setChaosSystem(d, 'rlc');
    Object.assign(d, { voices: 3, spread: 0.2, seed: 11, simTime: 160, duration: 36 });
    d.sweep = { on: true, param: 'Omega', from: 0.5, to: 1.6 };
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 48, hi: 84, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'swing', lo: 0.1, hi: 0.95 };
    d.map.bright = { ...d.map.bright, source: 'swing', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.85, tri: 0.2, saw: 0.05, sqr: 0, rich: 0.1, width: 0.6 };
  },
  // the current rises: the phase runs faster in steps, each locked to the drive (Shapiro steps) / 전류가 오르며 위상이 계단식으로 빨라짐
  shapiroSteps(d) {
    setChaosSystem(d, 'josephson');
    d.params.damp = 1;
    d.params.iac = 0.9;
    Object.assign(d, { voices: 2, spread: 1e-3, seed: 12, simTime: 400, duration: 40 });
    d.sweep = { on: true, param: 'idc', from: 0.2, to: 2.2 };
    d.map.pitch = { ...d.map.pitch, source: 'phiu', lo: 40, hi: 88, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'speed', lo: 0.3, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'volt', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.6, tri: 0.4, saw: 0.15, sqr: 0, rich: 0.1, width: 0.5 };
  },
  // fast gyration, slow bounce between the mirrors, slower drift around the axis / 빠른 회전 · 느린 왕복 · 더 느린 표류
  magneticBottle(d) {
    setChaosSystem(d, 'bottle');
    Object.assign(d, { voices: 4, spread: 0.08, seed: 13, simTime: 60, duration: 36 });
    d.map.pitch = { ...d.map.pitch, source: 'z', lo: 43, hi: 84, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'vperp', lo: 0.2, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'vperp', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.6, tri: 0.35, saw: 0.2, sqr: 0, rich: 0.15, width: 0.9 };
  },
  // --- other physics / 다른 물리
  // the current rises: silence, then single spikes, then a faster and faster train / 전류가 오르며: 정적 → 스파이크 → 점점 빠른 열
  neuronOnset(d) {
    setChaosSystem(d, 'fhn');
    Object.assign(d, { voices: 3, spread: 0.05, seed: 14, simTime: 400, duration: 36 });
    d.sweep = { on: true, param: 'cur', from: 0.1, to: 1.2 };
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 43, hi: 79, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'speed', lo: 0.15, hi: 0.95 };
    d.map.bright = { ...d.map.bright, source: 'speed', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.7, tri: 0.2, saw: 0.2, sqr: 0, rich: 0.15, width: 0.6 };
  },
  // strain climbs slowly and drops in sudden slips of every size / 변형이 천천히 쌓이다 크고 작은 미끄러짐으로 떨어짐
  earthquakes(d) {
    setChaosSystem(d, 'stickslip');
    Object.assign(d, { voices: 3, spread: 0.05, seed: 15, simTime: 240, duration: 40 });
    d.map.pitch = { ...d.map.pitch, source: 'strain', lo: 40, hi: 76, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'slip', lo: 0.25, hi: 1 };
    d.map.bright = { ...d.map.bright, source: 'slip', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.5, tri: 0.3, saw: 0.35, sqr: 0.05, rich: 0.2, width: 0.7 };
  },
  // four copies of the figure eight a hair apart: together for a long while, then each goes its own way / 8자 궤도 네 개가 한참 함께 가다 흩어짐
  figureEight(d) {
    setChaosSystem(d, 'threebody');
    Object.assign(d, { voices: 4, spread: 2e-3, seed: 16, simTime: 60, duration: 40 });
    d.map.pitch = { ...d.map.pitch, source: 'y', lo: 45, hi: 81, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'speed', lo: 0.3, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'near', lo: 0, hi: 1, invert: true };
    d.timbre = { ...d.timbre, sine: 0.7, tri: 0.3, saw: 0.1, sqr: 0, rich: 0.1, width: 0.9 };
  },
  // a modulated pump: giant pulses at irregular heights / 변조된 펌프: 높이가 불규칙한 거대 펄스
  laserSpikes(d) {
    setChaosSystem(d, 'laser');
    d.params.mod = 0.45;
    Object.assign(d, { voices: 3, spread: 1e-3, seed: 17, simTime: 60, duration: 30 });
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 48, hi: 90, curve: 'log', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'x', lo: 0.1, hi: 0.95 };
    d.map.bright = { ...d.map.bright, source: 'x', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.6, tri: 0.2, saw: 0.3, sqr: 0, rich: 0.25, width: 0.5 };
  },
  // long stays high or low, sudden irregular crossings / 높거나 낮은 쪽에 오래 머물다 불규칙하게 건너감
  poleReversals(d) {
    setChaosSystem(d, 'rikitake');
    Object.assign(d, { voices: 3, spread: 1e-3, seed: 18, simTime: 300, duration: 40 });
    d.map.pitch = { ...d.map.pitch, source: 'x', lo: 40, hi: 84, curve: 'linear', invert: false, quantize: 'off', slewMs: 0, quantAmt: 1, sens: 1 };
    d.map.gain = { ...d.map.gain, source: 'speed', lo: 0.25, hi: 0.9 };
    d.map.bright = { ...d.map.bright, source: 'z', lo: 0, hi: 1 };
    d.timbre = { ...d.timbre, sine: 0.6, tri: 0.35, saw: 0.2, sqr: 0, rich: 0.15, width: 0.8 };
  },
};

/** Apply a preset to a draft. / 프리셋 적용 */
export function applyChaosPreset(d, id) {
  const fn = PRESETS[id];
  if (!fn) return d;
  d.axes = defaultChaosAxes();
  d.axesGroup = defaultAxesGroup();
  d.axisEnv = {};
  fn(d);
  d.preset = id;
  return d;
}

// ==========================================================================
// Bake to Glissando / 글리산도 보이스로 베이킹
// ==========================================================================

function countExtrema(ys, a, b) {
  let n = 0;
  let prev = 0;
  for (let j = a + 1; j <= b; j++) {
    const d = ys[j] - ys[j - 1];
    const s = d > 1e-6 ? 1 : d < -1e-6 ? -1 : 0;
    if (s && prev && s !== prev) n++;
    if (s) prev = s;
  }
  return n;
}

const STEP_ANCHORS_PER_SEG = 240;
const EXTREMA_PER_SEG = 36;

/** Linear anchors for a stepped curve on samples [a, b]. / 계단 곡선의 선형 기준점 */
function stepAnchors(ys, a, b) {
  const pts = [{ j: a, y: ys[a] }];
  for (let j = a + 1; j <= b; j++) {
    if (Math.abs(ys[j] - ys[j - 1]) > 1e-7) {
      if (pts[pts.length - 1].j !== j - 1) pts.push({ j: j - 1, y: ys[j - 1] });
      pts.push({ j, y: ys[j] });
    }
  }
  if (pts[pts.length - 1].j !== b) pts.push({ j: b, y: ys[b] });
  const span = Math.max(1, b - a);
  return pts.map((p) => ({ x: roundTo((p.j - a) / span, 6), y: roundTo(p.y, 5), handles: [] }));
}

/** Adaptive spline fit of samples [a, b] (Field-style captureCurveToCustomPoints). / 적응형 스플라인 */
function smoothAnchors(ys, a, b) {
  const n = Math.max(1, b - a);
  const count = Math.min(480, n);
  const dense = [];
  for (let i = 0; i <= count; i++) {
    const f = a + (i / count) * n;
    const j = Math.floor(f);
    const y = j >= b ? ys[b] : ys[j] + (f - j) * (ys[j + 1] - ys[j]);
    dense.push({ x: roundTo(i / count, 6), y: roundTo(y, 5), handles: [] });
  }
  return captureCurveToCustomPoints({ engine: 'custom', customPoints: dense, reverse: false, inverse: false }, { tolerance: 0.002, maxAnchors: 64, samples: 480, includeTransforms: true });
}

/**
 * Plan the segments of one voice: [{ a, b }] sample ranges. / 보이스 하나의 구간 계획
 */
export function planSegments(ys, stepMode, maxSeg) {
  const M = ys.length;
  let segs = 1;
  if (stepMode) segs = Math.ceil(stepAnchors(ys, 0, M - 1).length / STEP_ANCHORS_PER_SEG);
  else segs = Math.ceil(countExtrema(ys, 0, M - 1) / EXTREMA_PER_SEG);
  segs = clamp(segs, 1, maxSeg);
  const out = [];
  for (let k = 0; k < segs; k++) out.push({ a: Math.round((k * (M - 1)) / segs), b: Math.round(((k + 1) * (M - 1)) / segs) });
  return out;
}

/**
 * Convert the baked ensemble to Glissando Voices (≤ MAX_GENERATED_VOICES).
 * 베이킹된 앙상블 → 글리산도 보이스 (최대 64개).
 */
export function chaosToGlissandoVoices(B, doc, helpers) {
  const A = B.A;
  const sys = getChaosSystem(A.sysId);
  const mp = B.mapping.pitch;
  const lo = Math.min(mp.lo, mp.hi);
  const hi = Math.max(mp.lo, mp.hi, lo + 0.01);
  const span = hi - lo;
  const maxSeg = Math.max(1, Math.floor(MAX_GENERATED_VOICES / A.N));
  const out = [];
  const sysName = sys.name.en;
  B.voices.forEach((v, i) => {
    const ys = new Float64Array(B.M);
    for (let j = 0; j < B.M; j++) ys[j] = clamp((v.pitch[j] - lo) / span, 0, 1);
    const segs = planSegments(ys, B.stepMode, maxSeg);
    segs.forEach(({ a, b }, k) => {
      const customPoints = B.stepMode ? stepAnchors(ys, a, b) : smoothAnchors(ys, a, b);
      const gainPoints = [];
      for (let g = 0; g <= 32; g++) {
        const j = Math.round(a + ((b - a) * g) / 32);
        gainPoints.push({ x: roundTo(g / 32, 4), y: roundTo(clamp(v.gain[j], 0, 1), 4), handles: [] });
      }
      out.push(helpers.createDefaultVoice(helpers.startIndex + out.length, {
        name: `${sysName} ${i + 1}${segs.length > 1 ? ` · ${k + 1}/${segs.length}` : ''}`,
        color: CHAOS_COLORS[i % CHAOS_COLORS.length],
        startTime: roundTo(a / BAKE_RATE, 4),
        duration: roundTo(Math.max(0.05, (b - a) / BAKE_RATE), 4),
        baseGain: clamp(Number(doc.timbre?.baseGain) || 0.8, 0, 1.5),
        f0Hz: roundTo(midiToFreq(lo), 2),
        f1Hz: roundTo(midiToFreq(hi), 2),
        f0Fine: 0,
        f1Fine: 0,
        logScale: true,
        ...timbreSpecToVoiceFields(chaosVoiceTimbre(doc, i)), // Mix, ƒ(x) or the voice's sample carried into the baked voice / 믹스·ƒ(x)·보이스의 샘플을 베이킹 보이스에 그대로
        engine: 'custom',
        lastNonCustomEngine: 'harmonic',
        customPoints,
        gainMode: 'points',
        gainPoints,
        ...(helpers.debugSegments ? { chaosSegment: { voice: i, a, b } } : {}), // self-check only / 자가진단 전용
      }));
    });
  });
  return out.slice(0, MAX_GENERATED_VOICES);
}

export const ChaosStudio = {
  id: CHAOS_ID,
  name: { en: 'Chaos Studio', ko: '카오스 스튜디오' },
  description: { en: 'Chaotic attractors (Lorenz, Rössler, …) sonified as diverging glissandi', ko: '카오스 끌개(로렌츠, 뢰슬러 …)를 갈라지는 글리산도로 소리화' },
  order: 50,
  status: 'ready',
  usesVoiceEditor: false,
  schema: [],
  workspace: 'chaos',
  defaultParams: createDefaultChaosParams,
  generateVoices(params, helpers) {
    const doc = normalizeChaosDoc(params);
    return chaosToGlissandoVoices(bakeChaos(doc), doc, helpers);
  },
};

StudioRegistry.register(ChaosStudio);

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

const small = (over = {}) => ({ ...createDefaultChaosParams(), voices: 4, simTime: 20, duration: 5, ...over });

registerSelfCheck('Chaos: every system and every preset belongs to a family; the families cover the whole list once', (a) => {
  const groups = chaosSystemsByFamily();
  const listed = groups.flatMap((g) => g.systems.map((s) => s.id));
  a.equal(listed.length, CHAOS_SYSTEMS.size, 'every system is listed');
  a.equal(new Set(listed).size, listed.length, 'none twice');
  for (const sys of CHAOS_SYSTEMS.values()) a.ok(CHAOS_FAMILIES.includes(chaosFamilyOf(sys)), `${sys.id} has a family`);
  for (const sys of CHAOS_SYSTEMS.values()) if (sys.kind === 'map') a.equal(chaosFamilyOf(sys), 'map', `${sys.id}: a map is listed with the maps`);
  a.equal(chaosFamilyOf('lorenz'), 'attractor', 'Lorenz');
  a.equal(chaosFamilyOf('kuramoto'), 'collective', 'Kuramoto');
  for (const id of PRESET_IDS) a.ok(CHAOS_SYSTEMS.has(applyChaosPreset(createDefaultChaosParams(), id).system), `preset ${id} uses a known system`);
}, { group: 'studio' });

registerSelfCheck('Chaos: RK4 convergence order (ẍ = −x) & parity with core rk4Step', (a) => {
  const osc = (s, p, t, out) => { out[0] = s[1]; out[1] = -s[0]; return out; };
  const err = (h) => {
    const rk = createRK4(2);
    const s = Float64Array.of(1, 0);
    const n = Math.round(10 / h);
    for (let k = 0; k < n; k++) rk(osc, s, null, k * h, h, s);
    return Math.hypot(s[0] - Math.cos(10), s[1] + Math.sin(10));
  };
  const ratio = err(0.1) / err(0.05);
  a.ok(ratio > 16 * 0.7 && ratio < 16 * 1.3, `halving dt divides the global error by ≈16 (got ${ratio.toFixed(2)})`);
  const lor = getChaosSystem('lorenz');
  const p = defaultSystemParams(lor);
  const y0 = [1.2, -0.7, 20.5];
  const ref = rk4Step((t, y) => Array.from(lor.deriv(y, p, t, new Float64Array(3))), 0, y0, 0.005);
  const mine = createRK4(3)(lor.deriv, Float64Array.from(y0), p, 0, 0.005, new Float64Array(3));
  a.ok(ref.every((v, i) => Math.abs(v - mine[i]) < 1e-12), 'same step as core rk4Step');
}, { group: 'studio' });

registerSelfCheck('Chaos: determinism (same signature → identical arrays, other seed → different)', (a) => {
  const doc = small();
  const A1 = bakeChaosTrajectories(doc, { noCache: true });
  const A2 = bakeChaosTrajectories(doc, { noCache: true });
  let same = true;
  for (let i = 0; i < A1.N; i++) {
    for (const id of A1.srcIds) {
      const x = A1.voices[i].src[id];
      const y = A2.voices[i].src[id];
      for (let j = 0; j < x.length; j++) if (!Object.is(x[j], y[j])) { same = false; break; }
    }
  }
  a.ok(same, 'bit-identical re-bake');
  a.equal(A1.lyapunov, A2.lyapunov, 'same λ');
  const A3 = bakeChaosTrajectories(small({ seed: 2 }), { noCache: true });
  let diff = false;
  const x1 = A1.voices[0].src.x;
  const x3 = A3.voices[0].src.x;
  for (let j = 0; j < x1.length; j++) if (x1[j] !== x3[j]) { diff = true; break; }
  a.ok(diff, 'different seed → different trajectory');
}, { group: 'studio' });

registerSelfCheck('Chaos: Lorenz boundedness over 60 sim-s', (a) => {
  const A = bakeChaosTrajectories(small({ voices: 1, simTime: 60, duration: 30 }), { noCache: true });
  const { x, y, z } = A.voices[0].src;
  let ok = true;
  for (let j = 0; j < x.length; j++) {
    if (!(Math.abs(x[j]) < 60 && Math.abs(y[j]) < 80 && z[j] > 0 && z[j] < 70)) { ok = false; break; }
  }
  a.ok(ok && !A.anyDiverged, '|x| < 60, |y| < 80, 0 < z < 70 and finite');
}, { group: 'studio' });

registerSelfCheck('Chaos: largest Lyapunov exponent of Lorenz ≈ 0.9 (Benettin)', (a) => {
  const A = bakeChaosTrajectories(small({ voices: 1, simTime: 100, duration: 10 }), { noCache: true });
  a.ok(A.lyapunov > 0.6 && A.lyapunov < 1.2, `λ = ${A.lyapunov.toFixed(3)} ∈ [0.6, 1.2]`);
}, { group: 'studio' });

registerSelfCheck('Chaos: spread sets d(0), then d grows (log slope > 0)', (a) => {
  const A = bakeChaosTrajectories(small({ voices: 4, spread: 1e-6, simTime: 40, duration: 20 }), { noCache: true });
  const d0 = A.voices[1].logd[0];
  a.ok(Math.abs(d0 - -6) < 1, `log10 d₁(0) = ${d0.toFixed(2)} ≈ log10(spread) = −6`);
  a.ok(A.fitSlope > 0, `fitted ln-slope ${A.fitSlope?.toFixed?.(3)} > 0`);
  a.ok(A.meanLogd[A.Ms - 1] > A.meanLogd[0] + 3, 'distance grew by > 3 decades');
  a.ok(A.divergeSim !== null && A.divergeSim > 5 && A.divergeSim < 30, `divergence at ${A.divergeSim?.toFixed?.(1)} sim-s`);
}, { group: 'studio' });

registerSelfCheck('Chaos: logistic map period-2 at r = 3.2, chaos in [0,1] at r = 3.99', (a) => {
  const base = applyChaosPreset(createDefaultChaosParams(), 'bifurcation');
  const p2 = bakeChaosTrajectories({ ...base, sweep: { ...base.sweep, on: false }, params: { r: 3.2 }, transient: 500, duration: 2, voices: 1 }, { noCache: true });
  const x = p2.voices[0].src.x;
  const n = x.length;
  a.ok(Math.abs(x[n - 1] - x[n - 3]) < 1e-5 && Math.abs(x[n - 2] - x[n - 4]) < 1e-5 && Math.abs(x[n - 1] - x[n - 2]) > 0.1, `last 4: ${Array.from(x.slice(n - 4)).map((v) => v.toFixed(4)).join(', ')}`);
  const c = bakeChaosTrajectories({ ...base, sweep: { ...base.sweep, on: false }, params: { r: 3.99 }, duration: 20, voices: 1 }, { noCache: true });
  a.ok(c.voices[0].src.x.every((v) => v >= 0 && v <= 1), 'values stay in [0, 1]');
  a.ok(c.lyapunov > 0.2, `λ = ${c.lyapunov.toFixed(3)} > 0 (chaotic)`);
}, { group: 'studio' });

registerSelfCheck('Chaos: parameter sweep = a linear ramp over the piece (Lorenz ρ, logistic r); an end at 0 stays 0', (a) => {
  const base = { ...createDefaultChaosParams(), system: 'lorenz', voices: 1, simTime: 60, duration: 30 };
  const at = (arr, u) => arr[Math.round(u * (arr.length - 1))];
  const mean = (arr, i) => { const s = Math.floor((i * arr.length) / 4); const e = Math.floor(((i + 1) * arr.length) / 4); let m = 0; for (let j = s; j < e; j++) m += arr[j]; return m / (e - s); };
  const A = bakeChaosTrajectories({ ...base, sweep: { on: true, param: 'rho', from: 20, to: 120 } }, { noCache: true });
  a.ok([0, 0.25, 0.5, 0.75, 1].every((u) => Math.abs(at(A.sweepVals, u) - (20 + 100 * u)) < 0.1), `ρ at 0, ¼, ½, ¾, 1 of the piece: ${[0, 0.25, 0.5, 0.75, 1].map((u) => at(A.sweepVals, u).toFixed(1)).join(', ')}`);
  const zq = [0, 1, 2, 3].map((i) => mean(A.voices[0].src.z, i));
  a.ok(zq[0] < zq[1] && zq[1] < zq[2] && zq[2] < zq[3] && zq[3] > zq[0] + 40, `mean z per quarter follows ρ: ${zq.map((v) => v.toFixed(1)).join(', ')}`);
  const L = bakeChaosTrajectories({ ...applyChaosPreset(createDefaultChaosParams(), 'bifurcation'), voices: 1 }, { noCache: true });
  a.ok(Math.abs(L.sweepVals[0] - 2.8) < 1e-6 && Math.abs(L.sweepVals[L.Ms - 1] - 3.99) < 1e-6, `logistic r ${L.sweepVals[0].toFixed(3)} → ${L.sweepVals[L.Ms - 1].toFixed(3)}`);
  const d0 = resolveRun({ ...base, system: 'duffing', params: {}, sweep: { on: true, param: 'alpha', from: 0, to: 1 } }).sweep;
  const d1 = resolveRun({ ...base, system: 'duffing', params: {}, sweep: { on: true, param: 'alpha', from: -1, to: 0 } }).sweep;
  a.ok(d0.from === 0 && d0.to === 1 && d1.from === -1 && d1.to === 0, `Duffing α 0 → 1 gives ${d0.from} → ${d0.to}; −1 → 0 gives ${d1.from} → ${d1.to}`);
}, { group: 'studio' });

registerSelfCheck('Chaos: parameter envelopes (flat = no change, a ramp = the sweep, several at once, replaces the sweep)', (a) => {
  const base = { ...createDefaultChaosParams(), system: 'lorenz', voices: 1, simTime: 60, duration: 30 };
  const defs = Object.fromEntries(getChaosSystem('lorenz').params.map((p) => [p.id, p]));
  const lane = (id, y0, y1, over = {}) => ({ ...createEnvLane(defs[id], 0), curve: { engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y: y0, handles: [] }, { x: 1, y: y1, handles: [] }] }, ...over });
  const same = (x, y, tol) => { let m = 0; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - y[i])); return m <= tol; };
  const plain = bakeChaosTrajectories(base, { noCache: true });
  const flat = bakeChaosTrajectories({ ...base, env: { rho: createEnvLane(defs.rho, 28) } }, { noCache: true });
  a.ok(Math.abs(flat.paramVals.rho[0] - 28) < 0.01 && same(flat.voices[0].src.z.subarray(0, 400), plain.voices[0].src.z.subarray(0, 400), 0.05), `a new envelope holds the slider value: ρ = ${flat.paramVals.rho[0].toFixed(3)}, the start of z is unchanged`);
  // ρ 20 → 120 as an envelope (min 20, max 120, y 0 → 1) against the same sweep / 같은 스윕과 비교
  const env = bakeChaosTrajectories({ ...base, sweep: { on: true, param: 'rho', from: 1, to: 2 }, env: { rho: lane('rho', 0, 1, { min: 20, max: 120 }) } }, { noCache: true });
  const sw = bakeChaosTrajectories({ ...base, sweep: { on: true, param: 'rho', from: 20, to: 120 } }, { noCache: true });
  a.ok(env.sweep === null && same(env.paramVals.rho, sw.sweepVals, 0.02), 'a straight envelope gives the values of the sweep, and replaces a sweep of the same parameter');
  a.ok(same(env.voices[0].src.z.subarray(0, 600), sw.voices[0].src.z.subarray(0, 600), 0.5), 'and the same trajectory at the start');
  const two = bakeChaosTrajectories({ ...base, sweep: { on: true, param: 'beta', from: 1, to: 3 }, env: { rho: lane('rho', 0, 1, { min: 20, max: 120 }), sigma: lane('sigma', 1, 0, { min: 5, max: 15, dom: [10, 20] }) } }, { noCache: true });
  const at = (arr, sec) => arr[Math.round((sec / 30) * (arr.length - 1))];
  a.ok(Object.keys(two.paramVals).sort().join() === 'beta,rho,sigma', `sweep + two envelopes move ${Object.keys(two.paramVals).join(', ')}`);
  a.ok(Math.abs(at(two.paramVals.sigma, 5) - 15) < 0.02 && Math.abs(at(two.paramVals.sigma, 15) - 10) < 0.05 && Math.abs(at(two.paramVals.sigma, 25) - 5) < 0.02, `σ with the time range 10 … 20 s: ${[5, 15, 25].map((s) => at(two.paramVals.sigma, s).toFixed(2)).join(', ')} at 5, 15, 25 s (held outside)`);
  a.ok(Math.abs(at(two.paramVals.beta, 15) - 2) < 0.01, `the sweep of β still runs: ${at(two.paramVals.beta, 15).toFixed(3)} at 15 s`);
  const off = bakeChaosTrajectories({ ...base, env: { rho: { ...lane('rho', 0, 1), on: false } } }, { noCache: true });
  a.ok(off.paramVals === null, 'an unticked envelope does nothing');
  const sys2 = setChaosSystem({ ...normalizeChaosDoc({ ...base, env: { rho: lane('rho', 0, 1) } }) }, 'rossler');
  a.ok(Object.keys(sys2.env).length === 0, 'another system starts without envelopes');
}, { group: 'studio' });

registerSelfCheck('Chaos: frozen orbit (the portrait of a moving parameter) follows the parameter values', (a) => {
  const sys = getChaosSystem('lorenz');
  const mean = (o) => { let m = 0; for (let i = 0; i < o.n; i++) m += o.z[i]; return m / o.n; };
  const lo = frozenOrbit(sys, { sigma: 10, rho: 28, beta: 8 / 3 }, 0.005, 60);
  const hi = frozenOrbit(sys, { sigma: 10, rho: 90, beta: 8 / 3 }, 0.005, 60);
  a.ok(lo.finite && hi.finite && lo.n > 1000, `${lo.n} points, finite`);
  a.ok(Math.abs(mean(lo) - 23.5) < 3 && mean(hi) > mean(lo) + 40, `mean z ${mean(lo).toFixed(1)} at ρ = 28, ${mean(hi).toFixed(1)} at ρ = 90`);
  a.ok(frozenOrbit(sys, { sigma: 10, rho: 28, beta: 8 / 3 }, 0.005, 60) === lo, 'the same values give the cached orbit');
  const lg = getChaosSystem('logistic');
  const p2 = frozenOrbit(lg, { r: 3.2 });
  const distinct = new Set(Array.from(p2.x.subarray(0, p2.n)).map((v) => v.toFixed(4))).size;
  a.ok(distinct === 2, `logistic r = 3.2: ${distinct} distinct values (period 2)`);
}, { group: 'studio' });

registerSelfCheck('Chaos: signature cache (timbre 0 bakes, mapping = stage B only, params 1 bake)', (a) => {
  const doc = small({ seed: 77 });
  const B0 = bakeChaos(doc);
  const c0 = getBakeCount();
  const m0 = getMapCount();
  const t = deepClone(doc);
  t.timbre = { ...t.timbre, saw: 1, baseGain: 0.2, width: 0 };
  t.view = { ...t.view, proj: 'yz' };
  a.ok(bakeChaos(t) === B0 && getBakeCount() === c0 && getMapCount() === m0, 'timbre / gain / view → 0 recomputations');
  const m = deepClone(doc);
  m.map.pitch.hi = 72;
  const B1 = bakeChaos(m);
  a.ok(B1 !== B0 && B1.A === B0.A && getBakeCount() === c0 && getMapCount() === m0 + 1, 'mapping change → stage B only');
  const q = deepClone(doc);
  q.params.rho = 30;
  bakeChaos(q);
  a.equal(getBakeCount() - c0, 1, 'params change → exactly one integration');
}, { group: 'studio' });

registerSelfCheck('Chaos: 3-D axis along x = source x; turning / shortening the axis changes the mapping', (a) => {
  const doc = small({ seed: 5 });
  doc.map.pitch.source = 'x';
  const B0 = bakeChaos(doc);
  const ax = deepClone(doc);
  ax.map.pitch.source = 'y';
  ax.axes[0] = { target: 'pitch', az: 0, el: 0, len: 1, c: [0, 0, 0] };
  const B1 = bakeChaos(ax);
  a.equal(B1.mapping.pitch.source, 'axA', 'pitch reads axis A');
  const d01 = B0.voices[0].pitch.reduce((m, v, j) => Math.max(m, Math.abs(v - B1.voices[0].pitch[j])), 0);
  a.ok(d01 < 1e-3, `axis A on x reproduces source x (max Δ ${d01.toExponential(2)})`);
  const tw = deepClone(ax);
  tw.axes[0].az = 60;
  const B2 = bakeChaos(tw);
  const d02 = B0.voices[0].pitch.reduce((m, v, j) => Math.max(m, Math.abs(v - B2.voices[0].pitch[j])), 0);
  a.ok(d02 > 1, `turned axis → different pitch (max Δ ${d02.toFixed(2)})`);
  const sh = deepClone(ax);
  sh.axes[0].len = 0.5;
  const sd = (B) => { const p = B.voices[0].pitch; const m = p.reduce((s, v) => s + v, 0) / p.length; return Math.sqrt(p.reduce((s, v) => s + (v - m) ** 2, 0) / p.length); };
  a.ok(sd(bakeChaos(sh)) > sd(B1), 'shorter axis → wider pitch motion');
}, { group: 'studio' });

registerSelfCheck('Chaos: all axes as one — turn about x / y / z, stretch along x / y / z', (a) => {
  const ax = defaultChaosAxes();
  const near = (u, v) => u.every((q, k) => Math.abs(q - v[k]) < 1e-3);
  const z90 = transformAxesGroup(ax, 'rot', 2, 90);
  a.ok(near(z90[0].u, [0, 1, 0]) && near(z90[1].u, [-1, 0, 0]) && near(z90[2].u, [0, 0, 1]), 'turn 90° about z: A → y, B → −x, C stays');
  const back = transformAxesGroup(z90, 'rot', 2, -90);
  a.ok(back.every((b, i) => near(b.u, ax[i].u) && b.len === 1), 'turning back restores the axes');
  const x2 = transformAxesGroup(ax, 'len', 0, 2);
  a.ok(x2[0].len === 2 && x2[1].len === 1 && x2[2].len === 1, 'length x × 2 lengthens only the axis lying on x');
  const moved = ax.map((b, i) => ({ ...b, c: [i === 0 ? 1 : 0, 0, 0] }));
  const mz = transformAxesGroup(moved, 'rot', 2, 180);
  a.ok(Math.abs(mz[0].c[0] + 1 / 3) < 1e-3, 'origins turn about their common centre');
  a.ok(normalizeChaosDoc({ axesGroup: { rot: [999, 0, 0], len: [0, 1, 1] } }).axesGroup.rot[0] === 180, 'group readout is clamped');
}, { group: 'studio' });

registerSelfCheck('Chaos: auto fit — the source range of a channel fills Low … High; timbre morph normalises', (a) => {
  const doc = small({ seed: 5 });
  doc.axes[0] = { target: 'pitch', u: [0.6, 0.3, 0.2], len: 3, c: [0.2, 0, 0] };
  doc.map.pitch = { ...doc.map.pitch, lo: 40, hi: 80, fit: true };
  doc.map.gain = { ...doc.map.gain, lo: 0.2, hi: 0.9, fit: true };
  doc.map.bright = { ...doc.map.bright, lo: 0, hi: 1, fit: true };
  const B = bakeChaos(doc);
  const ext = (c) => { let lo = Infinity; let hi = -Infinity; for (const v of B.voices) for (const x of v[c]) { if (x < lo) lo = x; if (x > hi) hi = x; } return [lo, hi]; };
  const [p0, p1] = ext('pitch');
  a.ok(Math.abs(p0 - 40) < 0.5 && Math.abs(p1 - 80) < 0.5, `a long (weak) pitch axis still fills 40 … 80: ${p0.toFixed(2)} … ${p1.toFixed(2)}`);
  const [g0, g1] = ext('gain');
  a.ok(Math.abs(g0 - 0.2) < 0.01 && Math.abs(g1 - 0.9) < 0.01, `gain fills 0.2 … 0.9: ${g0.toFixed(3)} … ${g1.toFixed(3)}`);
  const [b0, b1] = ext('bright');
  a.ok(b0 < 0.01 && b1 > 0.99, `bright fills 0 … 1: ${b0.toFixed(3)} … ${b1.toFixed(3)}`);
  const off = deepClone(doc); off.map.pitch.fit = false;
  const Bo = bakeChaos(off);
  let q0 = Infinity; let q1 = -Infinity; for (const v of Bo.voices) for (const x of v.pitch) { if (x < q0) q0 = x; if (x > q1) q1 = x; }
  a.ok(q1 - q0 < p1 - p0 - 5, `without auto fit the same axis covers less (${(q1 - q0).toFixed(1)} of 40 st)`);
  const m = normalizeChaosDoc({ timbre: { morph: { on: true, lo: { sine: 1, mode: 'sample' } } } }).timbre.morph;
  a.ok(m.on && m.lo.sine === 1 && m.lo.mode === 'mix' && m.hi.saw > 0, 'timbre morph: both ends are wave timbres (a Sample end becomes Mix), a missing end gets a default');
}, { group: 'studio' });

registerSelfCheck('Chaos: one axis drives several variables (+ variable)', (a) => {
  const doc = small({ seed: 5 });
  doc.axes[0] = { target: 'pitch', more: ['gain'], u: [1, 0, 0], len: 1, c: [0, 0, 0] };
  doc.map.gain = { ...doc.map.gain, source: 'y', curve: doc.map.pitch.curve, invert: false, fit: false, sens: 1 };
  doc.map.pitch = { ...doc.map.pitch, quantize: 'off', invert: false, fit: false, sens: 1, slewMs: 0 };
  const B = bakeChaos(doc);
  a.ok(B.mapping.pitch.source === 'axA' && B.mapping.gain.source === 'axA', 'pitch and gain both read axis A');
  // both channels follow the same projection: their normalised values match sample by sample
  const n = (c, lo, hi) => Array.from(B.voices[0].notes ? B.voices[0].notes[c] : B.voices[0][c], (x) => (x - lo) / (hi - lo));
  const P = n('pitch', B.mapping.pitch.lo, B.mapping.pitch.hi); const G = n('gain', B.mapping.gain.lo, B.mapping.gain.hi);
  let corr = 0; for (let j = 0; j < P.length; j++) corr = Math.max(corr, Math.abs(P[j] - G[j]));
  a.ok(corr < 1e-3, `same projection for both channels (max diff ${corr.toFixed(4)})`);
  const r = resolveAxes({ axes: [{ target: 'none', more: ['gain', 'gain', 'bogus', 'bright'] }, { target: 'gain' }] });
  a.ok(r[0].target === 'gain' && r[0].more.join() === 'bright', 'an axis with no main target promotes its first added variable; duplicates / unknown names drop');
  const axes = resolveAxes({ axes: [{ target: 'pitch', more: ['gain'] }, { target: 'bright' }] });
  assignAxisChannel(axes, 1, 'gain', 'add');
  a.ok(axes[0].more.length === 0 && axes[1].more.join() === 'gain', 'adding a channel to another axis takes it off the first');
  assignAxisChannel(axes, 1, 'bright', 'none');
  a.ok(axes[1].target === 'gain' && axes[1].more.length === 0, 'removing the main target promotes the next variable');
}, { group: 'studio' });

registerSelfCheck('Chaos: axis envelopes — each axis setting and the all-axes sliders move over the piece', (a) => {
  const doc = small({ seed: 5 });
  doc.axes[0] = { target: 'pitch', u: [1, 0, 0], len: 1, c: [0, 0, 0] };
  const B0 = bakeChaos(doc);
  const lane = (key, v0, v1) => { const d = axisEnvDef(key); const y = (v) => (v - d.min) / (d.max - d.min); return { ...createEnvLane(d, v0), curve: { engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y: y(v0), handles: [] }, { x: 1, y: y(v1), handles: [] }] } }; };
  const dmax = (B) => B0.voices[0].pitch.reduce((m, v, j) => Math.max(m, Math.abs(v - B.voices[0].pitch[j])), 0);
  const hold = deepClone(doc);
  hold.axisEnv = { 'a0.c0': createEnvLane(axisEnvDef('a0.c0'), 0), 'a0.str': createEnvLane(axisEnvDef('a0.str'), 1), 'g.rot2': createEnvLane(axisEnvDef('g.rot2'), 0), 'g.len0': createEnvLane(axisEnvDef('g.len0'), 1) };
  a.ok(dmax(bakeChaos(hold)) < 1e-3, `new envelopes hold the slider values: same pitch (max Δ ${dmax(bakeChaos(hold)).toExponential(2)})`);
  const turn = deepClone(doc);
  turn.axisEnv = { 'g.rot2': lane('g.rot2', 0, 90) };
  const m = axesMotion(turn, turn.duration);
  const d0 = m.at(0)[0].u; const d1 = m.at(1)[0].u;
  a.ok(Math.abs(d0[0] - 1) < 1e-6 && Math.abs(d1[1] - 1) < 1e-3 && Math.abs(d1[0]) < 1e-3, 'all axes 0 → 90° about z: axis A goes from x to y');
  const Bt = bakeChaos(turn);
  a.ok(dmax(Bt) > 1 && Math.abs(B0.voices[0].pitch[0] - Bt.voices[0].pitch[0]) < 0.05, `the turn changes the pitch later (max Δ ${dmax(Bt).toFixed(2)}), not at the start`);
  const one = deepClone(doc);
  one.axisEnv = { 'a0.az': lane('a0.az', 0, 90), 'a1.str': lane('a1.str', 1, 4) };
  const m1 = axesMotion(one, one.duration).at(1);
  a.ok(Math.abs(m1[0].u[1] - 1) < 1e-3 && Math.abs(m1[1].len - 0.25) < 1e-3 && m1[2].u[2] === 1, 'azimuth of A and strength of B move alone; C stays');
  const off = deepClone(turn);
  off.axisEnv['g.rot2'].on = false;
  a.ok(axesMotion(off, off.duration) === null && dmax(bakeChaos(off)) < 1e-6, 'an unticked axis envelope does nothing');
}, { group: 'studio' });

registerSelfCheck('Chaos: axis origin xyz + direction vector xyz (unit-normalised; legacy az/el migrates)', (a) => {
  const legacy = resolveAxes({ axes: [{ target: 'pitch', az: 90, el: 0, len: 1, c: [0, 0, 0] }] })[0];
  a.ok(Math.abs(legacy.u[0]) < 1e-3 && Math.abs(legacy.u[1] - 1) < 1e-3 && Math.abs(legacy.u[2]) < 1e-3, `az 90 → u ≈ (0,1,0) (${legacy.u.join(',')})`);
  const d = axisDirection({ u: [1, 0, 1] });
  a.ok(Math.abs(d[0] - Math.SQRT1_2) < 1e-9 && Math.abs(d[2] - Math.SQRT1_2) < 1e-9 && Math.abs(Math.hypot(...d) - 1) < 1e-12, 'u (1,0,1) used as unit vector');
  a.ok(resolveAxes({ axes: [{ u: [0, 0, 0] }] })[0].u[0] === 1, 'zero vector falls back to default direction');
  const doc = small({ seed: 5 });
  doc.axes[0] = { target: 'pitch', u: [2 / 3, 0, 0], len: 1, c: [0, 0, 0] };
  const B0 = bakeChaos(doc);
  const ax = deepClone(doc);
  ax.axes[0].u = [1, 0, 0];
  const dU = B0.voices[0].pitch.reduce((m, v, j) => Math.max(m, Math.abs(v - bakeChaos(ax).voices[0].pitch[j])), 0);
  a.ok(dU < 1e-6, `direction magnitude does not matter (max Δ ${dU.toExponential(2)})`);
  const side = deepClone(doc);
  side.axes[0].c = [0, 0.7, -0.4];
  const dS = B0.voices[0].pitch.reduce((m, v, j) => Math.max(m, Math.abs(v - bakeChaos(side).voices[0].pitch[j])), 0);
  a.ok(dS < 1e-6, `origin moved sideways (y, z) → same sound (max Δ ${dS.toExponential(2)})`);
  const along = deepClone(doc);
  along.axes[0].c = [0.5, 0, 0];
  const dA = B0.voices[0].pitch.reduce((m, v, j) => Math.max(m, Math.abs(v - bakeChaos(along).voices[0].pitch[j])), 0);
  a.ok(dA > 0.5, `origin moved along x → different pitch (max Δ ${dA.toFixed(2)})`);
}, { group: 'studio' });

registerSelfCheck('Chaos: mapping clamps to lo..hi, divergent voices never throw', (a) => {
  const doc = small();
  doc.map.pitch = { ...doc.map.pitch, lo: 70, hi: 40, curve: 'expo', quantize: 'scale', scale: 'penta', root: 2, slewMs: 30 };
  doc.normalize = 'perVoice';
  const B = bakeChaos(doc);
  a.ok(B.voices.every((v) => v.pitch.every((m) => m >= 40 && m <= 70)), 'pitch within [40, 70]');
  a.ok(B.voices.every((v) => v.gain.every((g) => g >= Math.min(doc.map.gain.lo, doc.map.gain.hi) - 1e-6 && g <= Math.max(doc.map.gain.lo, doc.map.gain.hi) + 1e-6)), 'gain within range');
  const blow = { ...getChaosSystem('lorenz'), id: 'blowup', deriv: (s, p, t, out) => { out[0] = s[0] * s[0] + 1; out[1] = 0; out[2] = 0; return out; }, defaultIC: [1, 0, 0] };
  let res = null;
  let threw = false;
  try { res = bakeChaos({ ...small(), simTime: 10 }, { system: blow }); } catch (err) { threw = String(err); }
  a.ok(!threw, `no throw ${threw || ''}`);
  a.ok(res && res.A.anyDiverged, 'divergence flagged');
  a.ok(res.voices.every((v) => v.pitch.every(Number.isFinite) && v.gain.every(Number.isFinite)), 'last finite value held');
}, { group: 'studio' });

registerSelfCheck('Chaos: bake to Glissando voices (count ≤ 64, monotone x, state untouched, curve match)', (a) => {
  a.ok(StudioRegistry.has(CHAOS_ID), 'registered');
  a.ok(CHAOS_SYSTEMS.size >= 8 && [...CHAOS_SYSTEMS.values()].every((s) => s.params.every((p) => p.default >= p.min && p.default <= p.max)), 'systems valid');
  withIsolatedState(() => {
    const before = JSON.stringify(appState.voices);
    for (const id of ['butterfly', 'bifurcation', 'drivenBell']) {
      const doc = applyChaosPreset(createDefaultChaosParams(), id);
      const B = bakeChaos(doc);
      const voices = StudioRegistry.generateVoices(CHAOS_ID, doc);
      a.ok(voices.length >= B.A.N && voices.length <= MAX_GENERATED_VOICES, `${id}: ${voices.length} voices`);
      a.ok(voices.every((v) => v.engine === 'custom' && v.customPoints.length >= 2 && v.customPoints[0].x === 0 && v.customPoints[v.customPoints.length - 1].x === 1 && v.customPoints.every((p, i, arr) => i === 0 || p.x > arr[i - 1].x)), `${id}: x strictly increasing 0 → 1`);
      // compare the spline with the baked curve / 스플라인과 베이킹 곡선 비교
      const raw = chaosToGlissandoVoices(B, doc, { createDefaultVoice: (i, o) => o, startIndex: 0, debugSegments: true });
      const lo = Math.min(B.mapping.pitch.lo, B.mapping.pitch.hi);
      const span = Math.max(B.mapping.pitch.lo, B.mapping.pitch.hi, lo + 0.01) - lo;
      let sum = 0;
      let n = 0;
      for (const v of raw) {
        const { voice, a: s0, b: s1 } = v.chaosSegment;
        for (let k = 1; k < 64; k++) {
          const x = k / 64;
          const y = evaluateCurveObjectY({ engine: 'custom', customPoints: v.customPoints, reverse: false, inverse: false }, x, { raw: true, regions: false });
          const j = Math.round(s0 + x * (s1 - s0));
          sum += Math.abs(y - (B.voices[voice].pitch[j] - lo) / span);
          n++;
        }
      }
      a.ok(sum / n < 0.02, `${id}: mean |spline − baked| = ${(sum / n).toFixed(4)} < 0.02`);
    }
    a.equal(JSON.stringify(appState.voices), before, 'generateVoices leaves the document alone');
  });
}, { group: 'studio' });

registerSelfCheck('Chaos: user system — typed equations, variables as parameters, same content = same system', (a) => {
  const d = setChaosSystem(createDefaultChaosParams(), CHAOS_USER_TEMPLATE);
  const sys = getChaosSystem(d.system);
  a.ok(sys.user && sys.id !== CHAOS_USER_TEMPLATE && d.custom, 'the template makes the document its own system');
  a.equal(sys.params.map((p) => p.id).join(','), 'a,b,c', 'variables are the parameters');
  const lor = getChaosSystem('lorenz');
  const s0 = [1.2, -0.7, 20];
  const u = sys.deriv(s0, { a: 10, b: 28, c: 8 / 3 }, 0, new Float64Array(3));
  const l = lor.deriv(s0, { sigma: 10, rho: 28, beta: 8 / 3 }, 0, new Float64Array(3));
  a.ok([0, 1, 2].every((i) => Math.abs(u[i] - l[i]) < 1e-9), 'the default equations are the Lorenz system');
  a.equal(ensureChaosUserSystem(d.custom), d.system, 'same definition → same id (cache kept)');
  const e = normalizeChaosDoc(JSON.parse(JSON.stringify(d)));
  a.equal(e.system, d.system, 'a saved document registers its system again');
  e.custom.fz = 'x*y - c*z + k';
  e.custom.vars = syncChaosUserVars(e.custom);
  applyChaosUser(e);
  a.ok(e.system !== d.system && e.params.k === 1 && e.params.a === d.params.a, 'a new letter → new parameter (value 1), the others keep theirs');
  a.ok(chaosFinalEquation(getChaosSystem(e.system), e).includes('ż = x·y'), 'final equation with values');
  e.custom.kind = 'map'; e.custom.fx = 'r*x*(1 - x)'; e.custom.fy = 'x'; e.custom.fz = '0';
  e.custom.vars = syncChaosUserVars(e.custom, true);
  applyChaosUser(e);
  a.equal(Object.keys(e.params).join(','), 'r', 'map: unused variables dropped on commit');
  const B = bakeChaos({ ...setChaosSystem(e, e.system), voices: 2, duration: 4 });
  a.ok(B.voices.every((v) => v.pitch.every(Number.isFinite)), 'user map bakes finite');
  const hidden = chaosSystemsByFamily().flatMap((g) => g.systems).filter((x) => x.user);
  a.equal(hidden.map((x) => x.id).join(','), CHAOS_USER_TEMPLATE, 'the list shows only the template');
}, { group: 'studio' });

registerSelfCheck('Chaos: default bake time & every system bakes finite', (a) => {
  const t0 = (globalThis.performance || Date).now();
  const A = bakeChaosTrajectories(createDefaultChaosParams(), { noCache: true });
  const ms = (globalThis.performance || Date).now() - t0;
  a.ok(ms < 1000, `default Lorenz N=8 bake ${ms.toFixed(0)} ms`);
  a.ok(A.N === 8 && A.Ms === 30 * BAKE_RATE + 1, 'sample count');
  for (const sys of CHAOS_SYSTEMS.values()) {
    const d = setChaosSystem(createDefaultChaosParams(), sys.id);
    const B = bakeChaos({ ...d, voices: 2, duration: 4, simTime: Math.min(d.simTime, 20) });
    a.ok(B.voices.every((v) => v.pitch.every(Number.isFinite)), `${sys.id} finite`);
  }
  a.ok(MAX_CHAOS_VOICES * Math.floor(MAX_GENERATED_VOICES / MAX_CHAOS_VOICES) <= MAX_GENERATED_VOICES, 'voice budget');
  a.ok(resolveSystemParams(getChaosSystem('lorenz'), { rho: 1e9 }).rho === 120, 'params clamped');
}, { group: 'studio' });

registerSelfCheck('Chaos: quantize amount & pitch sensitivity', (a) => {
  const base = small({ seed: 9 });
  base.map.pitch = { ...base.map.pitch, quantize: '12tet', slewMs: 0 };
  const at = (amt, sens = 1) => { const d = deepClone(base); d.map.pitch.quantAmt = amt; d.map.pitch.sens = sens; return bakeChaos(d); };
  const off = (() => { const d = deepClone(base); d.map.pitch.quantize = 'off'; return bakeChaos(d); })();
  const full = at(1);
  const half = at(0.5);
  a.ok(full.voices[0].pitch.every((m) => Math.abs(m - Math.round(m)) < 1e-4), '100 % → whole semitones');
  a.ok(full.stepMode && !half.stepMode, 'only 100 % is baked as steps');
  const p0 = off.voices[0].pitch;
  a.ok(half.voices[0].pitch.every((m, j) => Math.abs(m - (p0[j] + 0.5 * (Math.round(p0[j]) - p0[j]))) < 1e-3), '50 % → halfway to the grid');
  a.ok(at(0).voices[0].pitch.every((m, j) => Math.abs(m - p0[j]) < 1e-6), '0 % = continuous');
  const edo = (n) => { const d = deepClone(base); d.map.pitch.quantize = 'edo'; d.map.pitch.edo = n; d.map.pitch.quantAmt = 1; return bakeChaos(d); };
  a.ok(edo(24).voices[0].pitch.every((m) => Math.abs(m * 2 - Math.round(m * 2)) < 1e-4), 'N-TET 24 → quarter tones');
  a.ok(edo(72).voices[0].pitch.every((m) => Math.abs(m * 6 - Math.round(m * 6)) < 1e-3), 'N-TET 72 → sixth tones');
  const spread = (B) => { const p = B.voices[0].pitch; let lo = Infinity; let hi = -Infinity; for (const m of p) { lo = Math.min(lo, m); hi = Math.max(hi, m); } return hi - lo; };
  a.ok(spread(at(0, 0.5)) < spread(at(0, 1)) && spread(at(0, 0)) < 1e-6, 'lower sensitivity → narrower pitch motion, 0 = constant');
  a.ok(at(0, 3).voices[0].pitch.every((m) => m >= 36 && m <= 84), 'high sensitivity stays clamped to Low..High');
}, { group: 'studio' });

registerSelfCheck('Chaos: Sampler — shared sample by default, a voice may have its own', (a) => {
  const d = normalizeChaosDoc({ voices: 3, timbre: { mode: 'sample', sample: { id: 'shared', root: 57 } } });
  a.ok(chaosVoiceSample(d, 0).id === 'shared' && chaosVoiceSample(d, 2).root === 57, 'every voice plays the shared sample');
  a.ok(chaosVoiceSample(normalizeChaosDoc({ timbre: { sample: { id: 'x' } } }), 0) === null, 'Mix mode: no sample');
  editChaosSample(d, 1, (s) => { s.mode = 'sample'; s.sample = normalizeSampleSpec(s.sample); });
  a.ok(!chaosVoiceHasOwnSample(d, 1), 'opening the Sample tab on a voice makes no sample of its own');
  editChaosSample(d, 1, (s) => { s.sample.id = 'own'; s.sample.root = 64; });
  a.ok(chaosVoiceHasOwnSample(d, 1) && chaosVoiceSample(d, 1).id === 'own' && chaosVoiceSample(d, 1).root === 64, 'voice 2 has its own');
  a.ok(chaosVoiceSample(d, 0).id === 'shared' && d.timbre.sample.id === 'shared', 'the shared sample is untouched');
  editChaosSample(d, null, (s) => { s.sample.root = 48; });
  a.ok(chaosVoiceSample(d, 0).root === 48 && chaosVoiceSample(d, 1).root === 64, 'a shared edit leaves the own sample alone');
  const again = normalizeChaosDoc(JSON.parse(JSON.stringify(d)));
  a.ok(chaosVoiceSample(again, 1).id === 'own', 'survives save / load');
  const B = bakeChaos({ ...again, duration: 2, simTime: 10 });
  const vs = chaosToGlissandoVoices(B, again, { createDefaultVoice: (i, o) => ({ index: i, ...o }), startIndex: 0 });
  const of = (name) => vs.find((v) => v.name.split(' · ')[0].endsWith(` ${name}`));
  a.ok(of(1).timbreMode === 'sample' && of(1).timbreSample.id === 'shared' && of(2).timbreSample.id === 'own', 'bake to Glissando keeps each voice\'s sample');
  clearChaosVoiceSample(again, 1);
  a.ok(!chaosVoiceHasOwnSample(again, 1) && chaosVoiceSample(again, 1).id === 'shared' && !('voiceSamples' in again.timbre), 'Use shared');
}, { group: 'studio' });
