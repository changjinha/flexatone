/**
 * Flexatone — studios/fractal-studio.js
 * Layer 2 (studios): Fractal Studio plugin — self-similar glissando trajectories and voice trees.
 * 계층 2 (studios): 프랙탈 스튜디오 플러그인 — 자기유사 글리산도 궤적과 보이스 트리.
 *
 * The whole document lives in appState.studioParams.fractal (saved, loaded, undoable). The
 * algorithms and the edit-time bake cache are in studios/fractal/fractal-engine.js; the
 * workspace UI and audio (fractal-panels / fractal-canvases / fractal-audio) are mounted by
 * ui/studio-host.js — this file stays DOM- and audio-free (architecture DAG).
 * 문서는 appState.studioParams.fractal에 저장. 알고리즘·캐시는 fractal-engine.js, UI·오디오는
 * ui/studio-host.js가 마운트 — 이 파일은 DOM·오디오에 의존하지 않음.
 *
 * Bake to Glissando Voices: each baked voice (curve, refinement level, L-system branch or canon
 * layer) is reduced with RDP to its meaningful extrema and fitted to a ≤ 64-anchor custom
 * spline. Fine fBm / Weierstrass detail is lost in that fit; the loss is measured and shown.
 * 글리산도 베이킹: RDP로 극값만 남긴 뒤 64 앵커 이하 스플라인으로 근사 — 손실을 측정해 표시.
 *
 * Imports: core/*, modules/*, studios/registry.js, studios/fractal/*.js (pure only).
 */

import { clamp, roundTo, deepClone } from '../core/math-utils.js';
import { midiToFreq } from '../core/units.js';
import { appState, registerSelfCheck, withIsolatedState } from '../core/state.js';
import { captureCurveToCustomPoints, evaluateCurveObjectY } from '../modules/curve-engine.js';
import { StudioRegistry, MAX_GENERATED_VOICES } from './registry.js';
import './fractal/fractal-i18n.js'; // merges EN/KO strings before the tabs are drawn / 탭 그리기 전 문자열 병합
import {
  createDefaultFractalParams,
  normalizeFractalParams,
  bakeFractal,
  getFractalBakeCount,
  simplifyVoiceForBake,
  fifMaps,
  fifEval,
  fbmSpectralLevels,
  fbmMidpointLevels,
  estimateHurst,
  weierLevels,
  cantorF,
  expandLSystem,
  bracketsBalanced,
  interpretLSystem,
  norgardSeries,
  boxCountDimension,
  rmsDiff,
  sampleCurveLevels,
  retimeFractalBake,
  MAX_LSYS_LENGTH,
  FRACTAL_MODES,
  CURVE_MODES,
  FRACTAL_GENERATORS,
  seedLevels,
  seedPeriodic,
  seedTable,
  weierLevels as weierLevelsRef,
  fifCurveEval,
  fifBaseFn,
  registerFractalGenerator,
  unregisterFractalGenerator,
  fractalEnvDefs,
  findFractalEnvDef,
  createFractalEnvLane,
  fractalParamsAt,
  fractalSignature,
} from './fractal/fractal-engine.js';
import { timbreSpecToVoiceFields } from '../modules/timbre-spec.js';

export const FRACTAL_ID = 'fractal';

/** Fractal document (defaults deep-merged, clamped). / 프랙탈 문서 */
export function getFractalParams() {
  return normalizeFractalParams(StudioRegistry.has(FRACTAL_ID) ? StudioRegistry.getParams(FRACTAL_ID) : createDefaultFractalParams());
}

/**
 * Apply an edit: `fn(draft)` mutates a normalised copy. Undoable unless { history: false }.
 * 프랙탈 문서 편집 (드래그 1회 = coalesceKey로 1단계).
 */
export function editFractal(fn, { history = true, coalesceKey = null } = {}) {
  const draft = getFractalParams();
  fn(draft);
  return StudioRegistry.setParams(FRACTAL_ID, normalizeFractalParams(draft), { history, coalesceKey });
}

/** Baked voices of the current document (memoised). / 현재 베이킹 결과 */
export function getFractalBake(params = getFractalParams()) {
  return bakeFractal(params);
}

// --------------------------------------------------------------------------
// Presets / 프리셋
// --------------------------------------------------------------------------

const D = createDefaultFractalParams();

/** Six presets; each replaces the mode section with defaults + patch. / 프리셋 6종 */
import { quantizeMidi, thueMorseSeries, rulerSeries, CANON_SUBJECTS, buildCanonLayers as buildCanonLayersCheck } from './fractal/fractal-engine.js';
export const FRACTAL_PRESETS = Object.freeze({
  coastline: { mode: 'fbm', fbm: { H: 0.3, octaves: 9, method: 'spectral' }, refine: { ...D.refine, enabled: false }, gain: { ...D.gain, source: 'slope' }, length: 30, lo: 40, hi: 84, quantize: 'off' },
  smoothDrift: { mode: 'fbm', fbm: { H: 0.8, octaves: 7, method: 'spectral' }, refine: { ...D.refine, enabled: false }, gain: { ...D.gain, source: 'fixed' }, length: 40, lo: 43, hi: 79, quantize: 'off' },
  barnsley: { mode: 'fif', fif: deepClone(D.fif), refine: { ...D.refine, enabled: false }, length: 30, lo: 36, hi: 84, quantize: 'off' },
  devilsStair: { mode: 'cantor', cantor: { div: 3, gap: 1 / 3, depth: 6 }, refine: { ...D.refine, enabled: false }, length: 24, lo: 45, hi: 81, quantize: 'off' },
  binaryTree: { mode: 'lsystem', lsys: { axiom: 'X', rules: [{ from: 'X', to: 'F[+FX][-FX]' }, { from: 'F', to: 'FF' }], iterations: 4, angleSemitones: 2, stepSec: 0.6, glide: true, startNote: 60 }, voicesMax: 32, lo: 36, hi: 88, quantize: 'off' },
  infinityCanon: { mode: 'canon', canon: { ...deepClone(D.canon), layers: 5, ratio: 0.5, subject: 'norgard' }, voicesMax: 16, length: 32, lo: 36, hi: 96, quantize: 'off' },
  // Weierstrass had no preset of its own; the two self-similar canons use the new subjects / 바이어슈트라스 프리셋, 자기유사 캐논 둘
  weierstrass: { mode: 'weierstrass', weier: { a: 0.5, b: 3, terms: 10, takagi: false }, refine: { ...D.refine, enabled: false }, gain: { ...D.gain, source: 'slope' }, length: 30, lo: 40, hi: 84, quantize: 'off' },
  blancmange: { mode: 'weierstrass', weier: { a: 0.5, b: 2, terms: 10, takagi: true }, refine: { ...D.refine, enabled: true, levels: [0, 1, 3, 6], staggerSec: 1.5 }, length: 30, lo: 43, hi: 79, quantize: 'off' },
  thueMorseCanon: { mode: 'canon', canon: { ...deepClone(D.canon), layers: 4, ratio: 0.5, subject: 'thueMorse', noteSec: 1.6, stepSemitones: 2, layerTranspose: 7 }, voicesMax: 16, length: 32, lo: 36, hi: 96, quantize: 'off' },
  // any curve as the seed of a self-similar sum (the default skewed bump) / 임의 곡선을 씨앗으로 한 자기닮음 합
  seedSum: { mode: 'seedSum', seedSum: deepClone(D.seedSum), refine: { ...D.refine, enabled: false }, gain: { ...D.gain, source: 'slope' }, length: 30, lo: 40, hi: 84, quantize: 'off' },
  rulerCanon: { mode: 'canon', canon: { ...deepClone(D.canon), layers: 4, ratio: 0.5, subject: 'ruler', noteSec: 1.2, stepSemitones: 3, layerTranspose: 12 }, voicesMax: 16, length: 32, lo: 36, hi: 96, quantize: 'off' },
});
export const PRESET_IDS = Object.freeze(Object.keys(FRACTAL_PRESETS));

/** L-system rule presets (rack buttons). / L-시스템 규칙 프리셋 */
export const LSYS_PRESETS = Object.freeze({
  algae: { axiom: 'A', rules: [{ from: 'A', to: 'A+B' }, { from: 'B', to: 'A-' }], iterations: 7, angleSemitones: 2, stepSec: 0.25, glide: false },
  koch: { axiom: 'F', rules: [{ from: 'F', to: 'F+F-F-F+F' }], iterations: 3, angleSemitones: 3, stepSec: 0.12, glide: true },
  binary: { axiom: 'X', rules: [{ from: 'X', to: 'F[+FX][-FX]' }, { from: 'F', to: 'FF' }], iterations: 4, angleSemitones: 2, stepSec: 0.6, glide: true },
  dragon: { axiom: 'FX', rules: [{ from: 'X', to: 'X+YF+' }, { from: 'Y', to: '-FX-Y' }], iterations: 7, angleSemitones: 2, stepSec: 0.2, glide: true },
  arrowhead: { axiom: 'A', rules: [{ from: 'A', to: 'B-A-B' }, { from: 'B', to: 'A+B+A' }], iterations: 4, angleSemitones: 1, stepSec: 0.3, glide: true },
});

export function applyPresetTo(draft, id) {
  const patch = FRACTAL_PRESETS[id];
  if (!patch) return draft;
  Object.assign(draft, deepClone(patch));
  // a preset is its own sound: every parameter envelope is switched off (the drawings stay) / 프리셋은 그 소리 그대로: 엔벨로프는 모두 끔 (그림은 남음)
  if (draft.env) draft.env = Object.fromEntries(Object.entries(draft.env).map(([k, l]) => [k, { ...l, on: false }]));
  draft.preset = id;
  return draft;
}

// --------------------------------------------------------------------------
// Bake → Glissando / 글리산도 보이스로 변환
// --------------------------------------------------------------------------

const customObj = (pts) => ({ engine: 'custom', customPoints: pts, reverse: false, inverse: false });

/**
 * Fit one baked voice to a ≤ 64-anchor custom spline and measure the loss in semitones.
 * 베이킹 보이스 하나를 64 앵커 이하 스플라인으로 근사하고 손실(반음)을 측정.
 */
export function fitBakedVoice(v, tolerance) {
  const s = simplifyVoiceForBake(v, tolerance, 48);
  let customPoints = captureCurveToCustomPoints(customObj(s.pts.map((q) => ({ x: q.x, y: q.y, handles: [] }))), { tolerance, maxAnchors: 64, includeTransforms: true });
  if (customPoints.length > MAX_GENERATED_VOICES) customPoints = s.pts.map((q) => ({ x: q.x, y: q.y, handles: [] })); // safety net / 안전망
  const n = v.midi.length;
  const stride = Math.max(1, Math.floor(n / 2000));
  const span = s.m1 - s.m0;
  const obj = customObj(customPoints);
  let maxErr = 0;
  let sq = 0;
  let cnt = 0;
  for (let i = 0; i < n; i += stride) {
    const x = i / (n - 1);
    const e = Math.abs(evaluateCurveObjectY(obj, x, { raw: true }) * span + s.m0 - v.midi[i]);
    if (e > maxErr) maxErr = e;
    sq += e * e;
    cnt++;
  }
  return { customPoints, m0: s.m0, m1: s.m1, anchors: customPoints.length, maxErrSt: maxErr, rmsErrSt: Math.sqrt(sq / Math.max(1, cnt)) };
}

const lossCache = new Map();

/** Bake-to-Glissando loss summary for the current document (memoised). / 근사 손실 요약 */
export function getBakeLoss(params = getFractalParams()) {
  const p = normalizeFractalParams(params);
  const bake = bakeFractal(p);
  const key = `${bake.sig}|${p.bake.tolerance}`;
  if (lossCache.has(key)) return lossCache.get(key);
  const fits = bake.voices.slice(0, MAX_GENERATED_VOICES).map((v) => fitBakedVoice(v, p.bake.tolerance));
  const res = {
    voices: fits.length,
    anchorsMax: fits.reduce((m, f) => Math.max(m, f.anchors), 0),
    maxErrSt: fits.reduce((m, f) => Math.max(m, f.maxErrSt), 0),
    rmsErrSt: fits.length ? Math.sqrt(fits.reduce((s, f) => s + f.rmsErrSt ** 2, 0) / fits.length) : 0,
  };
  lossCache.set(key, res);
  if (lossCache.size > 8) lossCache.delete(lossCache.keys().next().value);
  return res;
}

/** One baked fractal voice → Glissando Voice (custom spline + gain points). / 글리산도 보이스 변환 */
export function fractalVoiceToGlissando(v, p, bake, helpers, index) {
  const fit = fitBakedVoice(v, p.bake.tolerance);
  const n = v.gain.length;
  const gMax = Math.max(1e-6, ...v.gain);
  const gainPoints = [];
  for (let i = 0; i <= 24; i++) {
    const x = i / 24;
    gainPoints.push({ x: roundTo(x, 4), y: roundTo(clamp(v.gain[Math.round(x * (n - 1))] / gMax, 0, 1), 4), handles: [] });
  }
  return helpers.createDefaultVoice(index, {
    name: `Fractal ${v.name}`,
    color: v.color,
    startTime: roundTo(v.startSec, 4),
    duration: Math.max(0.05, roundTo(v.durSec, 4)),
    baseGain: roundTo(clamp((gMax * 0.85) / Math.sqrt(bake.maxConcurrent), 0.02, 1.5), 3),
    f0Hz: roundTo(midiToFreq(fit.m0), 4),
    f1Hz: roundTo(midiToFreq(fit.m1), 4),
    f0Fine: 0,
    f1Fine: 0,
    logScale: true,
    ...timbreSpecToVoiceFields(p.timbre), // Mix or ƒ(x) carried into the baked voice / 믹스·ƒ(x)를 베이킹 보이스에 그대로
    engine: 'custom',
    lastNonCustomEngine: 'harmonic',
    customPoints: fit.customPoints,
    gainMode: 'points',
    gainPoints,
  });
}

export const FractalStudio = {
  id: FRACTAL_ID,
  name: { en: 'Fractal Studio', ko: '프랙탈 스튜디오' },
  description: { en: 'Self-similar glissandi: FIF, fBm, Weierstrass, Cantor, L-system trees, Nørgård canon', ko: '자기유사 글리산도: FIF, fBm, 바이어슈트라스, 칸토어, L-시스템 트리, 노르고르 캐논' },
  order: 90,
  status: 'ready',
  usesVoiceEditor: false,
  schema: [],
  workspace: 'fractal',
  defaultParams: createDefaultFractalParams,
  generateVoices(params, helpers) {
    const p = normalizeFractalParams(params);
    const bake = bakeFractal(p);
    return bake.voices.slice(0, MAX_GENERATED_VOICES).map((v, i) => fractalVoiceToGlissando(v, p, bake, helpers, helpers.startIndex + i));
  },
};

StudioRegistry.register(FractalStudio);

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

registerSelfCheck('Fractal: Thue–Morse and Ruler series are self-similar; canon subjects build', (a) => {
  const tm = thueMorseSeries(64);
  const ru = rulerSeries(64);
  a.equal(tm.slice(0, 8).join(''), '01101001', 'Thue–Morse starts 0110 1001');
  a.equal(ru.slice(0, 8).join(''), '01020103', 'Ruler starts 0102 0103');
  for (let n = 0; n < 32; n++) {
    a.equal(tm[2 * n], tm[n], `Thue–Morse: every 2nd term is the series (${n})`);
    a.equal(ru[2 * n + 1], ru[n] + 1, `Ruler: every 2nd term is the series + 1 (${n})`);
  }
  for (const subject of CANON_SUBJECTS) {
    const layers = buildCanonLayersCheck({ ...createDefaultFractalParams().canon, subject, layers: 3 }, 12);
    a.ok(layers.length === 3 && layers.every((l) => l.pts.every((q) => Number.isFinite(q.m) && Number.isFinite(q.t))), `${subject}: three finite layers`);
  }
}, { group: 'studio' });

registerSelfCheck('Fractal: L-system and Canon settings follow envelopes (a flat lane changes nothing, a ramp does)', (a) => {
  const ramp = (lane) => { lane.curve = { ...lane.curve, customPoints: [{ x: 0, y: 0, handles: [] }, { x: 1, y: 1, handles: [] }] }; return lane; };
  for (const [mode, ids] of [['lsystem', ['lsys.angleSemitones', 'lsys.stepSec', 'map.lo', 'map.hi']], ['canon', ['canon.ratio', 'canon.baseNote', 'canon.stepSemitones', 'canon.noteSec', 'canon.layerTranspose']]]) {
    const p = { ...createDefaultFractalParams(), mode, length: 12, env: {} };
    const plain = bakeFractal(p);
    for (const id of ids) {
      const def = findFractalEnvDef(p, id);
      a.ok(!!def, `${mode}: ${id} can follow an envelope`);
      if (!def) continue;
      const flat = bakeFractal({ ...p, env: { [id]: createFractalEnvLane(p, def) } });
      a.equal(flat.voices.length, plain.voices.length, `${mode} · ${id}: flat lane keeps the voices`);
      a.ok(flat.voices.every((v, i) => v.midi.length === plain.voices[i].midi.length && v.midi.every((m, j) => Math.abs(m - plain.voices[i].midi[j]) < 1e-4)), `${mode} · ${id}: flat lane = the slider value`);
      if (id === 'map.lo' || id === 'map.hi') continue; // the default turtle may stay inside the range / 기본 거북이는 음역 안에 머물 수 있음
      const moved = bakeFractal({ ...p, env: { [id]: ramp(createFractalEnvLane(p, def)) } });
      a.ok(moved.voices.some((v, i) => !plain.voices[i] || v.midi.length !== plain.voices[i].midi.length || v.midi.some((m, j) => Math.abs(m - plain.voices[i].midi[j]) > 1e-4)), `${mode} · ${id}: a ramp changes the voices`);
    }
  }
}, { group: 'studio' });

registerSelfCheck('Fractal: FIF interpolates its points; d = 0 is the polyline', (a) => {
  const p = createDefaultFractalParams();
  const pts = p.fif.points;
  const maps = fifMaps(pts, p.fif.d);
  for (const depth of [1, 4, 8]) for (const q of pts) a.near(fifEval(pts, maps, q.x, depth), q.y, 1e-9, `depth ${depth} at x=${q.x}`);
  const flat = fifMaps(pts, pts.slice(1).map(() => 0));
  for (let i = 0; i <= 50; i++) {
    const x = i / 50;
    let lin = pts[0].y;
    for (let k = 1; k < pts.length; k++) if (x <= pts[k].x) { lin = pts[k - 1].y + ((x - pts[k - 1].x) / (pts[k].x - pts[k - 1].x)) * (pts[k].y - pts[k - 1].y); break; }
    a.near(fifEval(pts, flat, x, 7), lin, 1e-9, `d=0 piecewise linear at ${x}`);
  }
}, { group: 'studio' });

registerSelfCheck('Fractal: fBm deterministic, Hurst from increment variance ≈ H', (a) => {
  const A = fbmSpectralLevels(0.5, 6, 7, 1025);
  const B = fbmSpectralLevels(0.5, 6, 7, 1025);
  a.equal(rmsDiff(A[5], B[5]), 0, 'same seed/H → identical');
  a.ok(rmsDiff(A[5], fbmSpectralLevels(0.5, 6, 8, 1025)[5]) > 1e-3, 'other seed differs');
  for (const H of [0.3, 0.5, 0.8]) {
    const y = fbmSpectralLevels(H, 10, 3, 8193)[9];
    const est = estimateHurst(y, [8, 16, 32, 64, 128]);
    a.near(est, H, 0.1, `spectral H=${H}`);
  }
  const m = fbmMidpointLevels(0.5, 8, 3, 513);
  a.equal(rmsDiff(m[7], fbmMidpointLevels(0.5, 8, 3, 513)[7]), 0, 'midpoint deterministic');
}, { group: 'studio' });

registerSelfCheck('Fractal: Weierstrass bounded |y| ≤ 1/(1−a) and continuous', (a) => {
  for (const [aa, b] of [[0.5, 3], [0.7, 2], [0.9, 1.5]]) {
    const y = weierLevels(aa, b, false, 12, 4097)[11];
    const bound = 1 / (1 - aa);
    let maxAbs = 0;
    let maxStep = 0;
    for (let i = 0; i < y.length; i++) {
      maxAbs = Math.max(maxAbs, Math.abs(y[i]));
      if (i) maxStep = Math.max(maxStep, Math.abs(y[i] - y[i - 1]));
      a.ok(Number.isFinite(y[i]), 'finite');
    }
    a.ok(maxAbs <= bound + 1e-9, `bounded a=${aa}`);
    a.ok(maxStep < 2 * bound, `finite adjacent differences (${maxStep.toFixed(3)})`);
  }
  const tk = weierLevels(0.5, 2, true, 14, 2049)[13];
  a.ok(Math.max(...tk) <= 2 / 3 + 1e-9 && Math.min(...tk) >= -1e-12, 'Takagi in [0, 2/3]');
}, { group: 'studio' });

registerSelfCheck("Fractal: devil's staircase F(0)=0, F(1)=1, monotone, plateau 1/2", (a) => {
  a.equal(cantorF(0, 3, 1 / 3, 8), 0, 'F(0)');
  a.equal(cantorF(1, 3, 1 / 3, 8), 1, 'F(1)');
  a.near(cantorF(0.5, 3, 1 / 3, 8), 0.5, 1e-12, 'F(1/2)');
  for (let i = 0; i <= 20; i++) a.near(cantorF(1 / 3 + (i / 20) / 3, 3, 1 / 3, 8), 0.5, 1e-9, 'constant on [1/3, 2/3]');
  for (const [div, gap] of [[3, 1 / 3], [5, 0.5], [7, 0.2]]) {
    let prev = -1;
    for (let i = 0; i <= 2000; i++) {
      const v = cantorF(i / 2000, div, gap, 6);
      a.ok(v >= prev - 1e-12, `monotone div=${div}`);
      prev = v;
    }
  }
}, { group: 'studio' });

registerSelfCheck('Fractal: L-system Fibonacci lengths, brackets, voices = branches + 1, length guard', (a) => {
  const algae = [{ from: 'A', to: 'AB' }, { from: 'B', to: 'A' }];
  a.equal([0, 1, 2, 3, 4, 5].map((i) => expandLSystem('A', algae, i).str.length).join(), '1,2,3,5,8,13', 'Fibonacci');
  const tree = expandLSystem('F', [{ from: 'F', to: 'F[+F]F[-F]F' }], 3);
  a.ok(bracketsBalanced(tree.str), 'balanced');
  a.ok(!bracketsBalanced('F]F[') && !bracketsBalanced('[F'), 'unbalanced detected');
  const branches = [...tree.str].filter((c) => c === '[').length;
  const tur = interpretLSystem(tree.str, { cap: 999 });
  a.equal(tur.voiceCount, branches + 1, 'voice count');
  a.equal(tur.recorded, branches + 1, 'all branches recorded');
  const big = expandLSystem('F', [{ from: 'F', to: 'FFFFFFFFFF' }], 8);
  a.ok(big.truncated && big.str.length <= MAX_LSYS_LENGTH && big.iterationsDone === 5, `length guard (${big.str.length})`);
  const capped = interpretLSystem(tree.str, { cap: 64 });
  a.ok(capped.recorded <= 64, 'voice cap');
}, { group: 'studio' });

registerSelfCheck('Fractal: Nørgård infinity series a(0..7)', (a) => {
  a.equal(norgardSeries(8).join(), '0,1,-1,2,1,0,-2,3');
  const s = norgardSeries(64);
  for (let n = 1; n < 32; n++) a.ok(s[2 * n] + s[n] === 0, `a(2n) = −a(n) at ${n}`);
  for (let n = 0; n < 31; n++) a.equal(s[2 * n + 1], s[n] + 1, `a(2n+1) = a(n) + 1 at ${n}`);
}, { group: 'studio' });

registerSelfCheck('Fractal: box-counting D (line ≈ 1, higher H → lower D)', (a) => {
  const line = Float64Array.from({ length: 4097 }, (_, i) => 0.2 + (0.6 * i) / 4096);
  a.near(boxCountDimension(line).D, 1, 0.05, 'straight line');
  const dLow = boxCountDimension(fbmSpectralLevels(0.2, 10, 5, 8193)[9], { jMax: 11 }).D;
  const dHigh = boxCountDimension(fbmSpectralLevels(0.8, 10, 5, 8193)[9], { jMax: 11 }).D;
  a.ok(dLow > dHigh + 0.15, `D(H=0.2)=${dLow.toFixed(3)} > D(H=0.8)=${dHigh.toFixed(3)}`);
}, { group: 'studio' });

registerSelfCheck('Fractal: progressive refinement — RMS(level k+1 − k) decreases', (a) => {
  for (const mode of ['fbm', 'weierstrass', 'fif']) {
    const p = normalizeFractalParams({ mode, fbm: { H: 0.5, octaves: 8 }, weier: { a: 0.6, b: 2.5, terms: 8 }, fif: { ...createDefaultFractalParams().fif, depth: 7 } });
    const levels = [0, 1, 2, 3, 4, 5, 6, 7];
    const { arrays } = sampleCurveLevels(p, levels, 4097);
    const r = arrays.slice(1).map((arr, i) => rmsDiff(arr, arrays[i]));
    for (let i = 1; i < r.length; i++) a.ok(r[i] < r[i - 1], `${mode}: ${r.map((x) => x.toFixed(4)).join(' > ')}`);
  }
}, { group: 'studio' });

registerSelfCheck('Fractal: bake cache, Glissando conversion (≤ 64 voices/anchors), state untouched', (a) => {
  a.ok(StudioRegistry.has(FRACTAL_ID), 'registered');
  const p = createDefaultFractalParams();
  const before = getFractalBakeCount();
  const b1 = bakeFractal(p);
  const b2 = bakeFractal(deepClone(p));
  a.ok(b1 === b2, 'same document → cached');
  a.ok(getFractalBakeCount() - before <= 1, 'baked at most once');
  a.ok(bakeFractal({ ...deepClone(p), timbre: { ...p.timbre, saw: 1 }, bake: { ...p.bake, tolerance: 0.02 } }) === b1, 'timbre / tolerance keep the cache');
  a.ok(bakeFractal({ ...deepClone(p), seed: 2, mode: 'fbm' }) !== b1, 'shape change re-bakes');
  withIsolatedState(() => {
    const snap = JSON.stringify(appState.voices);
    for (const id of PRESET_IDS) {
      const doc = applyPresetTo(createDefaultFractalParams(), id);
      const voices = StudioRegistry.generateVoices(FRACTAL_ID, doc);
      a.ok(voices.length >= 1 && voices.length <= MAX_GENERATED_VOICES, `${id}: ${voices.length} voices`);
      a.ok(voices.every((v) => v.engine === 'custom' && v.customPoints.length >= 2 && v.customPoints.length <= 64), `${id}: ≤ 64 anchors`);
      a.ok(voices.every((v) => v.customPoints.every((q, i, arr) => !i || q.x > arr[i - 1].x)), `${id}: monotone x`);
    }
    const tree = StudioRegistry.generateVoices(FRACTAL_ID, applyPresetTo(createDefaultFractalParams(), 'binaryTree'));
    a.ok(tree.length > 16 && tree.length <= 32, `binary tree: every branch sounds, ≤ 32 voices (${tree.length})`);
    a.equal(JSON.stringify(appState.voices), snap, 'generateVoices leaves state alone');
  });
}, { group: 'studio' });

registerSelfCheck('Fractal: presets bake finite pitches inside the MIDI range', (a) => {
  for (const id of PRESET_IDS) {
    const b = bakeFractal(applyPresetTo(createDefaultFractalParams(), id));
    a.ok(b.voices.length >= 1, `${id} has voices`);
    a.ok(b.voices.every((v) => v.midi.every((m) => Number.isFinite(m) && m >= 0 && m <= 127) && v.gain.every((g) => g >= 0 && g <= 1.5)), `${id} finite`);
    a.ok(b.endSec > 0.5 && Number.isFinite(b.analysis.D), `${id} timeline & D`);
  }
}, { group: 'studio' });

registerSelfCheck('Fractal: Tempo Manager retime keeps pitch, divides every time by the rate', (a) => {
  for (const id of ['coastline', 'binaryTree', 'infinityCanon']) {
    const b = bakeFractal(applyPresetTo(createDefaultFractalParams(), id));
    const f = retimeFractalBake(b, 2);
    a.near(f.endSec, b.endSec / 2, 1e-9, `${id}: length ÷ 2`);
    a.equal(f.voices.length, b.voices.length, `${id}: same voices`);
    a.ok(f.voices.every((v, i) => v.hz === b.voices[i].hz && v.gain === b.voices[i].gain), `${id}: Hz / gain arrays shared (pitch kept)`);
    a.ok(f.voices.every((v, i) => Math.abs(v.startSec - b.voices[i].startSec / 2) < 1e-9 && Math.abs(v.rate - b.voices[i].rate * 2) < 1e-6), `${id}: start ÷ 2, sample rate × 2`);
    a.near(retimeFractalBake(b, 0.5).endSec, b.endSec * 2, 1e-9, `${id}: half speed doubles the length`);
    a.equal(f.maxConcurrent, b.maxConcurrent, `${id}: same polyphony (same mix gain)`);
    a.ok(retimeFractalBake(b, 1) === b && retimeFractalBake(b, NaN) === b, `${id}: rate 1 / bad rate → the bake itself`);
    a.ok(f.sig !== b.sig, `${id}: retimed signature differs`);
  }
}, { group: 'studio' });

registerSelfCheck('Fractal: generator registry (order, kinds, a new generator is one registration)', (a) => {
  a.equal(FRACTAL_MODES.join(), 'fif,fbm,weierstrass,cantor,seedSum,lsystem,canon', 'the seven generators, in tab order');
  a.equal(CURVE_MODES.join(), 'fif,fbm,weierstrass,cantor,seedSum', 'curve generators');
  let clash = false;
  try { registerFractalGenerator({ id: 'clash', kind: 'curve', section: 'seed', defaults: () => ({}), params: () => [], maxLevel: () => 0, sample: () => ({ arrays: [], used: 1 }) }); } catch (err) { clash = err instanceof TypeError; }
  a.ok(clash && !FRACTAL_GENERATORS.has('clash'), 'a generator may not take a shared field of the document (seed, length …) as its own part');
  let threw = false;
  try { registerFractalGenerator({ id: 'broken' }); } catch (err) { threw = err instanceof TypeError; }
  a.ok(threw && !FRACTAL_GENERATORS.has('broken'), 'an incomplete definition is refused');
  // a generator with its own part of the document: y(x) = Σ sin(2π·3ᵏ·x) / 2ᵏ, one moving parameter
  registerFractalGenerator({
    id: 'zzTest', kind: 'curve', section: 'zz', short: 'ZZ', norm: 'range',
    defaults: () => ({ terms: 4, tilt: 0 }),
    normalize: (sec) => ({ terms: Math.round(clamp(Number(sec.terms) || 4, 1, 8)), tilt: clamp(Number(sec.tilt) || 0, -1, 1) }),
    params: () => [{ id: 'zz.tilt', min: -1, max: 1, step: 0.01 }],
    maxLevel: (p) => p.zz.terms - 1,
    sample(p, levels, n, x0, x1, at) {
      const tilt = at('zz.tilt');
      return { used: Math.max(...levels) + 1, arrays: levels.map((L) => Float64Array.from({ length: n }, (_, i) => { const x = x0 + ((x1 - x0) * i) / (n - 1); let y = (tilt ? tilt(x) : p.zz.tilt) * x; for (let k = 0; k <= L; k++) y += Math.sin(2 * Math.PI * 3 ** k * x) / 2 ** k; return y; })) };
    },
  });
  try {
    a.ok(FRACTAL_MODES.includes('zzTest') && CURVE_MODES.includes('zzTest'), 'listed after registration');
    const doc = normalizeFractalParams({ mode: 'zzTest', zz: { terms: 99 } });
    a.equal(doc.mode, 'zzTest', 'the document may name it');
    a.equal(doc.zz.terms, 8, 'its part of the document is merged over its defaults and normalised');
    a.ok(createDefaultFractalParams().zz?.terms === 4, 'the default document carries its defaults');
    const b = bakeFractal(doc);
    a.ok(b.voices.length === 1 && b.voices[0].name === 'ZZ' && b.voices[0].midi.every((m) => m >= doc.lo - 1e-6 && m <= doc.hi + 1e-6), 'it bakes one line inside the pitch range');
    a.ok(fractalEnvDefs(doc).map((d) => d.id).join() === 'zz.tilt,map.lo,map.hi,gain.level', 'its parameter, the range and the level can follow an envelope');
    const def = findFractalEnvDef(doc, 'zz.tilt');
    const moving = normalizeFractalParams({ ...doc, env: { 'zz.tilt': { ...createFractalEnvLane(doc, def), curve: { engine: 'custom', customPoints: [{ x: 0, y: 0.5, handles: [] }, { x: 1, y: 1, handles: [] }] } } } });
    a.ok(rmsDiff(bakeFractal(moving).voices[0].y, b.voices[0].y) > 1e-3, 'its envelope changes the line');
  } finally {
    unregisterFractalGenerator('zzTest');
  }
  a.ok(!FRACTAL_MODES.includes('zzTest') && normalizeFractalParams({ mode: 'zzTest' }).mode === 'fif', 'unregistered: the mode falls back');
}, { group: 'studio' });

registerSelfCheck('Fractal: parameter envelopes (off = as before, flat = no change, a ramp moves the parameter along the line)', (a) => {
  const ramp = (def, v0, v1) => ({ on: true, min: def.min, max: def.max, curve: { engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y: (v0 - def.min) / (def.max - def.min), handles: [] }, { x: 1, y: (v1 - def.min) / (def.max - def.min), handles: [] }] } });
  const withEnv = (doc, env) => normalizeFractalParams({ ...deepClone(doc), env });
  const rough = (y, from, to) => { let s = 0; const i0 = Math.floor(from * (y.length - 1)); const i1 = Math.floor(to * (y.length - 1)); for (let i = i0 + 1; i <= i1; i++) s += Math.abs(y[i] - y[i - 1]); return s / Math.max(1, i1 - i0); };
  const maxDiff = (x, y) => { let m = 0; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - y[i])); return m; };
  const cases = [
    ['fbm', { fbm: { H: 0.5, octaves: 8, method: 'spectral' } }, 'fbm.H'],
    ['fbm', { fbm: { H: 0.5, octaves: 8, method: 'midpoint' } }, 'fbm.H'],
    ['weierstrass', { weier: { a: 0.5, b: 3, terms: 8, takagi: false } }, 'weier.a'],
    ['weierstrass', { weier: { a: 0.5, b: 3, terms: 8, takagi: false } }, 'weier.b'],
    ['cantor', {}, 'cantor.gap'],
    ['fif', {}, 'fif.d.1'],
  ];
  for (const [mode, patch, id] of cases) {
    const doc = normalizeFractalParams({ mode, ...patch });
    const tag = `${mode}${patch.fbm ? ` ${patch.fbm.method}` : ''} · ${id}`;
    const def = findFractalEnvDef(doc, id);
    a.ok(!!def, `${tag}: can follow an envelope`);
    const plain = bakeFractal(doc);
    const flatLane = createFractalEnvLane(doc, def);
    const off = withEnv(doc, { [id]: { ...flatLane, on: false } });
    a.ok(fractalSignature(off) === fractalSignature(doc) && bakeFractal(off) === plain, `${tag}: a lane that is off leaves the signature and the bake as they were`);
    const flat = bakeFractal(withEnv(doc, { [id]: flatLane }));
    a.ok(flat.sig !== plain.sig && maxDiff(flat.voices[0].midi, plain.voices[0].midi) < 1e-3, `${tag}: a new envelope holds the slider value (max difference ${maxDiff(flat.voices[0].midi, plain.voices[0].midi).toExponential(1)} st)`);
    const moved = bakeFractal(withEnv(doc, { [id]: ramp(def, def.min + 0.1 * (def.max - def.min), def.max - 0.1 * (def.max - def.min)) }));
    a.ok(maxDiff(moved.voices[0].midi, plain.voices[0].midi) > 0.05 && moved.voices[0].midi.every((m) => Number.isFinite(m)), `${tag}: a ramp changes the line, every pitch finite`);
    a.ok(moved.info.moving.join() === id, `${tag}: the bake names what moves`);
  }
  // H falling from 0.9 to 0.1: the end of the line is rougher than its start / H가 0.9 → 0.1: 끝이 시작보다 거칠다
  const fbm = normalizeFractalParams({ mode: 'fbm', length: 30, fbm: { H: 0.5, octaves: 9, method: 'spectral' } });
  const hDef = findFractalEnvDef(fbm, 'fbm.H');
  const falling = withEnv(fbm, { 'fbm.H': ramp(hDef, 0.9, 0.1) });
  const fb = bakeFractal(falling);
  const r0 = rough(fb.voices[0].y, 0, 0.25);
  const r1 = rough(fb.voices[0].y, 0.75, 1);
  a.ok(r1 > 3 * r0, `fBm H 0.9 → 0.1: roughness of the last quarter ${r1.toExponential(2)} > 3 × the first ${r0.toExponential(2)}`);
  a.near(fractalParamsAt(falling, 0.5).fbm.H, 0.5, 0.01, 'the parameters at the middle of the line: H = 0.5');
  a.ok(fractalParamsAt(fbm, 0.5) === fbm, 'nothing moving: the document itself');
  a.ok(fb.analysis.DtheoryRange && Math.abs(fb.analysis.DtheoryRange[0] - 1.1) < 0.02 && Math.abs(fb.analysis.DtheoryRange[1] - 1.9) < 0.02, `theory D is given as lowest … highest (${fb.analysis.DtheoryRange?.map((d) => d.toFixed(2)).join(' … ')})`);
  a.ok(!bakeFractal(fbm).analysis.DtheoryRange, 'a fixed H has one theory D');
  // refinement levels read the same H(x) / 정밀화 단계는 같은 H(x)를 읽음
  const ref = bakeFractal(withEnv({ ...fbm, refine: { enabled: true, levels: [2, 8], staggerSec: 1 } }, { 'fbm.H': ramp(hDef, 0.9, 0.1) }));
  a.ok(ref.voices.length === 2 && rough(ref.voices[1].y, 0.75, 1) > 3 * rough(ref.voices[1].y, 0, 0.25), 'with refinement on, the finest level is rougher at its end too');
  // pitch range: the low edge rising from 40 to 70 lifts the end of the line / 음역 하한 40 → 70
  const cantor = normalizeFractalParams({ mode: 'cantor', lo: 40, hi: 80 });
  const loDef = findFractalEnvDef(cantor, 'map.lo');
  const lifted = bakeFractal(withEnv(cantor, { 'map.lo': ramp(loDef, 40, 70) }));
  a.near(lifted.voices[0].midi[0], 40, 0.05, 'range envelope: the line starts at the low edge of x = 0');
  const mid = Math.floor(lifted.voices[0].midi.length / 2);
  a.near(lifted.voices[0].midi[mid], 55 + 0.5 * (80 - 55), 0.2, 'range envelope: the plateau at the middle sits half-way up the range of the middle (55 … 80)');
  a.ok(!findFractalEnvDef(normalizeFractalParams({ mode: 'canon' }), 'map.lo') && !!findFractalEnvDef(normalizeFractalParams({ mode: 'canon' }), 'gain.level'), 'canon / L-system: the level only');
  // level: on the time of the piece, also for an L-system / 레벨: 곡 시간 기준, L-시스템에서도
  for (const id of ['coastline', 'binaryTree', 'infinityCanon']) {
    const doc = applyPresetTo(createDefaultFractalParams(), id);
    const gDef = findFractalEnvDef(doc, 'gain.level');
    const plain = bakeFractal(doc);
    const fade = bakeFractal(withEnv({ ...doc, gain: { ...doc.gain, source: 'fixed' } }, { 'gain.level': ramp(gDef, 0, 1) }));
    const ok = fade.voices.every((v) => { const n = v.gain.length; const at = (i) => (v.startSec + i / v.rate) / fade.endSec; return Math.abs(v.gain[0] - at(0)) < 0.02 && Math.abs(v.gain[n - 1] - at(n - 1)) < 0.02; });
    a.ok(ok && fade.endSec === plain.endSec, `${id}: a level ramp 0 → 1 over the piece is each voice's gain at its own time`);
    a.ok(fade.voices.every((v, i) => maxDiff(v.midi, plain.voices[i].midi) === 0), `${id}: the level envelope leaves the pitches alone`);
  }
  // the document keeps lanes of parameters that exist; a preset switches them off / 존재하는 파라미터의 레인만 유지, 프리셋은 끔
  const fif = normalizeFractalParams({ mode: 'fif', env: { 'fif.d.1': { on: true }, 'fif.d.7': { on: true }, 'fbm.H': { on: true }, nope: { on: true } } });
  a.equal(Object.keys(fif.env).sort().join(), 'fbm.H,fif.d.1', 'lanes of missing parameters are dropped, another generator\'s lane is kept');
  a.equal(bakeFractal(fif).info.moving.join(), 'fif.d.1', 'only the chosen generator\'s lanes move the line');
  const preset = applyPresetTo(deepClone(fif), 'barnsley');
  a.ok(Object.values(preset.env).every((l) => !l.on) && preset.env['fif.d.1'].curve, 'a preset switches every envelope off and keeps the drawings');
}, { group: 'studio' });

registerSelfCheck('Fractal: seed sum Σ aᵏ·g(bᵏx) — g = cosine is Weierstrass, a straight line there and back is Takagi, any curve is a seed', (a) => {
  const n = 2049;
  const fill = (v) => new Float64Array(n).fill(v);
  const maxDiff = (x, y) => { let m = 0; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - y[i])); return m; };
  // g(v) = cos(πv), there and back (period 2) = cos(πu) for every u → the Weierstrass partial sums
  const wei = seedLevels(seedPeriodic((v) => Math.cos(Math.PI * v), 'mirror'), fill(0.5), fill(3), 7, n);
  a.ok(maxDiff(wei[6], weierLevelsRef(0.5, 3, false, 7, n)[6]) < 1e-9, 'g = cos(πv), there and back: the Weierstrass sum');
  // g(v) = v / 2, there and back = the distance to the nearest integer of u / 2 → Takagi read at x / 2
  const tak = seedLevels(seedPeriodic((v) => v / 2, 'mirror'), fill(0.5), fill(2), 8, n, 0, 2);
  a.ok(maxDiff(tak[7], weierLevelsRef(0.5, 2, true, 8, n, 0, 1)[7]) < 1e-9, 'g = a straight line, there and back, b = 2: the Takagi (blancmange) sum');
  // repeat: g(v) = v gives the sawtooth sum, with a jump at every integer of bᵏx
  const saw = seedLevels(seedPeriodic((v) => v, 'repeat'), fill(0.5), fill(2), 1, n, 0, 2)[0];
  a.ok(Math.abs(saw[1023] - 1) < 2e-3 && saw[1024] === 0, 'from the start: g(v) = v jumps back at u = 1');
  // the seed table follows the curve object: a straight custom line, reversed
  const tab = seedTable({ engine: 'custom', customPoints: [{ x: 0, y: 0, handles: [] }, { x: 1, y: 1, handles: [] }] });
  a.ok(Math.abs(tab[0]) < 1e-9 && Math.abs(tab[2048] - 0.5) < 1e-6 && Math.abs(tab[4096] - 1) < 1e-9, 'seed table of a straight line');
  // the document: default seed bakes, the curve changes the line, the random seed stays a number
  const doc = applyPresetTo(createDefaultFractalParams(), 'seedSum');
  a.ok(typeof doc.seed === 'number' && normalizeFractalParams(doc).seed === 1 && normalizeFractalParams(doc).seedSum.wrap === 'mirror', 'the random seed and the seed sum are separate parts of the document');
  const b = bakeFractal(doc);
  a.ok(b.voices.length === 1 && b.voices[0].name === 'Seed' && b.voices[0].midi.every((m) => Number.isFinite(m) && m >= 39.99 && m <= 84.01), 'the preset bakes one finite line inside its range');
  a.near(bakeFractal({ ...deepClone(doc), seedSum: { ...doc.seedSum, a: 0.5, b: 2 } }).analysis.Dtheory, 1, 1e-9, 'a·b = 1: theory D = 1');
  a.near(bakeFractal({ ...deepClone(doc), seedSum: { ...doc.seedSum, a: 0.7, b: 3 } }).analysis.Dtheory, 2 + Math.log(0.7) / Math.log(3), 1e-9, 'a·b > 1: D = 2 + ln a / ln b');
  const line = bakeFractal({ ...deepClone(doc), seedSum: { ...doc.seedSum, curve: { engine: 'custom', customPoints: [{ x: 0, y: 0, handles: [] }, { x: 1, y: 1, handles: [] }] } } });
  a.ok(rmsDiff(line.voices[0].y, b.voices[0].y) > 0.02, 'another seed curve gives another line');
  const takagi = bakeFractal({ ...deepClone(doc), mode: 'weierstrass', weier: { a: 0.5, b: 2, terms: 10, takagi: true } });
  // straight seed, there and back, b = 2 over a 30 s line = Takagi over x / 2: compare with the first half of a Takagi line twice as long in x
  const y2 = sampleCurveLevels(normalizeFractalParams({ mode: 'weierstrass', weier: { a: 0.5, b: 2, terms: 6, takagi: true } }), [5], 1025, 0, 0.5).arrays[0];
  const ys = sampleCurveLevels(normalizeFractalParams({ mode: 'seedSum', seedSum: { a: 0.5, b: 2, terms: 6, wrap: 'mirror', curve: { engine: 'custom', customPoints: [{ x: 0, y: 0, handles: [] }, { x: 1, y: 1, handles: [] }] } } }), [5], 1025, 0, 1).arrays[0];
  a.ok(maxDiff(Float64Array.from(ys, (v) => v / 2), y2) < 1e-6 && takagi.voices.length === 1, 'through the document: the straight seed is the Takagi curve (× 2, read at x / 2)');
  const rep = bakeFractal({ ...deepClone(doc), seedSum: { ...doc.seedSum, wrap: 'repeat' } });
  a.ok(rep.sig !== b.sig && rmsDiff(rep.voices[0].y, b.voices[0].y) > 0.01, '"From the start" is another line');
  // envelopes and refinement work as for the other curve generators
  a.equal(fractalEnvDefs(doc).map((d) => d.id).join(), 'seedSum.a,seedSum.b,map.lo,map.hi,gain.level', 'a and b can follow envelopes');
  const ref = bakeFractal({ ...deepClone(doc), refine: { enabled: true, levels: [0, 3, 9], staggerSec: 1 } });
  a.equal(ref.voices.map((v) => v.name).join(), 'L0,L3,L9', 'refinement levels = terms 0 … k');
}, { group: 'studio' });

registerSelfCheck('Fractal: the curve operator "fractalize" is the FIF on a base curve with equal pieces', (a) => {
  const curve = { engine: 'harmonic' };
  const f = (x) => evaluateCurveObjectY(curve, x);
  for (const [n, d, depth, sign] of [[2, 0.5, 6, 'same'], [3, -0.4, 5, 'same'], [4, 0.45, 7, 'alternate']]) {
    const xs = Array.from({ length: n + 1 }, (_, i) => i / n);
    const ds = Array.from({ length: n }, (_, i) => (sign === 'alternate' && i % 2 ? -d : d));
    const op = { ...curve, ops: [{ type: 'fractalize', on: true, copies: n, scale: d, depth, sign }] };
    let worst = 0;
    for (let i = 0; i <= 200; i++) { const x = i / 200; worst = Math.max(worst, Math.abs(evaluateCurveObjectY(op, x) - fifCurveEval(f, xs, ds, x, depth))); }
    a.ok(worst < 1e-9, `${n} copies, d ${d}, depth ${depth}, ${sign}: same line (worst ${worst.toExponential(1)})`);
  }
}, { group: 'studio' });

registerSelfCheck('Fractal: FIF on a base curve — meets the curve at the points, d = 0 is the curve, the polyline curve is the classic FIF', (a) => {
  const D0 = createDefaultFractalParams();
  const pts = D0.fif.points;
  const xs = pts.map((q) => q.x);
  const d = D0.fif.d;
  const maps = fifMaps(pts, d);
  // f = the polyline through the points → the classic FIF, at every depth / f = 점들의 꺾은선 → 고전 FIF
  const poly = (x) => { for (let k = 1; k < pts.length; k++) if (x <= pts[k].x) return pts[k - 1].y + ((x - pts[k - 1].x) / (pts[k].x - pts[k - 1].x)) * (pts[k].y - pts[k - 1].y); return pts[pts.length - 1].y; };
  let worst = 0;
  for (const depth of [0, 1, 3, 6]) for (let i = 0; i <= 400; i++) worst = Math.max(worst, Math.abs(fifCurveEval(poly, xs, d, i / 400, depth) - fifEval(pts, maps, i / 400, depth)));
  a.ok(worst < 1e-9, `the polyline as the base curve is the classic FIF (max difference ${worst.toExponential(1)})`);
  // a smooth curve: every iterate meets it at the nodes; d = 0 gives the curve / 매끄러운 곡선: 노드에서 항상 만남, d = 0이면 곡선 그대로
  const f = (x) => 0.5 + 0.4 * Math.sin(5 * x) * (1 - 0.5 * x);
  for (const depth of [1, 4, 8]) for (const x of xs) a.near(fifCurveEval(f, xs, d, x, depth), f(x), 1e-9, `depth ${depth}: meets the curve at x = ${x}`);
  for (let i = 0; i <= 50; i++) a.near(fifCurveEval(f, xs, d.map(() => 0), i / 50, 6), f(i / 50), 1e-12, 'd = 0 is the curve');
  let dev = 0;
  for (let i = 0; i <= 400; i++) dev = Math.max(dev, Math.abs(fifCurveEval(f, xs, d, i / 400, 6) - f(i / 400)));
  a.ok(dev > 0.02, `with d ≠ 0 the line leaves the curve between the points (${dev.toFixed(3)})`);
  // the document: default curve = the default polyline, so Base line → Curve leaves the default line as it is
  const pointsDoc = normalizeFractalParams({ mode: 'fif' });
  const curveDoc = normalizeFractalParams({ mode: 'fif', fif: { ...D0.fif, base: 'curve' } });
  const bp = bakeFractal(pointsDoc);
  const bc = bakeFractal(curveDoc);
  let md = 0;
  for (let i = 0; i < bp.voices[0].midi.length; i++) md = Math.max(md, Math.abs(bp.voices[0].midi[i] - bc.voices[0].midi[i]));
  a.ok(bc.sig !== bp.sig && md < 0.02, `default document: Curve gives the line of Points (max ${md.toExponential(1)} st — the curve is read from a table)`);
  // another curve: the baked line meets it at the nodes and is rougher than it / 다른 곡선: 노드에서 만나고 곡선보다 거침
  const sCurve = { engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y: 0.1, handles: [] }, { x: 0.5, y: 0.9, handles: [] }, { x: 1, y: 0.3, handles: [] }] };
  const doc = normalizeFractalParams({ mode: 'fif', lo: 40, hi: 80, fif: { ...D0.fif, base: 'curve', curve: sCurve } });
  const b = bakeFractal(doc);
  const fb = fifBaseFn(doc);
  const n = b.voices[0].midi.length;
  for (const x of doc.fif.points.map((q) => q.x)) a.near(b.voices[0].midi[Math.round(x * (n - 1))], 40 + fb(x) * 40, 0.25, `baked line meets the base curve at x = ${x}`);
  a.ok(rmsDiff(b.voices[0].y, bc.voices[0].y) > 0.02, 'another base curve gives another line');
  const flat = bakeFractal({ ...deepClone(doc), fif: { ...doc.fif, d: doc.fif.d.map(() => 0) } });
  let off = 0;
  for (let i = 0; i < n; i++) off = Math.max(off, Math.abs(flat.voices[0].midi[i] - (40 + fb(i / (n - 1)) * 40)));
  a.ok(off < 0.01, 'all d = 0: the baked line is the base curve');
  // envelopes of d and refinement work on a base curve too
  const def = findFractalEnvDef(doc, 'fif.d.1');
  const env = bakeFractal(normalizeFractalParams({ ...deepClone(doc), env: { 'fif.d.1': { on: true, min: def.min, max: def.max, curve: { engine: 'custom', customPoints: [{ x: 0, y: 0.5, handles: [] }, { x: 1, y: 1, handles: [] }] } } } }));
  a.ok(env.info.moving.join() === 'fif.d.1' && rmsDiff(env.voices[0].y, b.voices[0].y) > 1e-3 && env.voices[0].midi.every((m) => Number.isFinite(m)), 'a factor envelope moves the line on a base curve');
  const ref = bakeFractal({ ...deepClone(doc), refine: { enabled: true, levels: [0, 2, 6], staggerSec: 1 } });
  let l0 = 0;
  for (let i = 0; i < n; i++) l0 = Math.max(l0, Math.abs(ref.voices[0].midi[i] - (40 + fb(i / (n - 1)) * 40)));
  a.ok(ref.voices.length === 3 && l0 < 0.01, 'refinement level 0 is the base curve itself');
}, { group: 'studio' });

registerSelfCheck('Fractal: N-TET quantize (24 = quarter tones, 72 = sixth tones, from the root)', (a) => {
  a.near(quantizeMidi(60.2, 'edo', 'major', 0, 24), 60, 1e-9, '24-TET');
  a.near(quantizeMidi(60.1, 'edo', 'major', 0, 72), 60 + 1 / 6, 1e-9, '72-TET');
  a.near(quantizeMidi(60.4, 'edo', 'major', 1, 2), 61, 1e-9, '2-TET from C♯');
  a.equal(normalizeFractalParams({ quantize: 'edo', edo: 99 }).edo, 72, 'capped at 72');
});
