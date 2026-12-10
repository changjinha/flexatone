/**
 * Flexatone — studios/fractal/fractal-engine.js
 * Layer 2 (studios, pure): Fractal Studio algorithms, edit-time bake and cache.
 * 계층 2 (studios, 순수): 프랙탈 스튜디오 알고리즘, 에디팅 시점 베이킹과 캐시.
 *
 * Six self-similar generators, every one a pure, seed-deterministic function:
 *   fif         Barnsley fractal interpolation function (deterministic Read–Bajraktarević iteration)
 *   fbm         fractional Brownian motion (spectral synthesis or midpoint displacement)
 *   weierstrass Weierstrass Σ aᵏ cos(bᵏπx)  /  Takagi–Landsberg Σ wᵏ s(2ᵏx)
 *   cantor      generalised devil's staircase (m-adic, removal ratio gap)
 *   lsystem     string rewriting → pitch turtle, one voice per branch
 *   canon       Nørgård infinity series as a scale (prolation) canon, one voice per layer
 *   seedSum     self-similar sum Σ aᵏ·g(bᵏx) of any Curve Engine curve g (Weierstrass: g = cos, Takagi: g = a straight line)
 *
 * bakeFractal(params) turns the document into dense MIDI / gain arrays at `bake.bakeRate`
 * points per second. The result is memoised by a signature of every shape-affecting field,
 * so playback and redraws only read the cache (getFractalBakeCount() exposes misses).
 * bakeFractal은 문서를 조밀한 MIDI/게인 배열로 굽고 시그니처로 캐시 — 재생·그리기는 조회만.
 *
 * Generators are a registry (registerFractalGenerator): the bake, the lens, the signature and the racks ask the
 * definition instead of branching on the mode, so a new generator is one registration.
 * 생성기는 레지스트리 — 베이킹·렌즈·시그니처·랙이 모드 분기 대신 정의에 물어봄. 새 생성기 = 등록 한 번.
 *
 * Parameter envelopes: doc.env[id] is a lane of ui/envelope-window.js (the same lane as Chaos). A moving parameter
 * θ(x) is read pointwise — y(x) = f(x; θ(x)) — with x the position along the line (0 … length s); the level
 * envelope runs on the time of the piece.
 * 파라미터 엔벨로프: doc.env[id] = 엔벨로프 레인 (카오스와 같은 레인). 움직이는 파라미터는 점마다 읽음 — y(x) = f(x; θ(x)).
 *
 * No DOM, no Web Audio, no ui/* or audio/* imports.
 */

import { clamp, createSeededRandom, rdpSimplify, roundTo, deepClone } from '../../core/math-utils.js';
import { createDefaultCurveParams } from '../../core/state.js';
import { evaluateCurveObjectY } from '../../modules/curve-engine.js';
import { compileLane } from '../space/space-lanes.js'; // pure lane maths (curve → value) / 레인 계산 (순수)
import { snapEdo, sanitizeEdo } from '../../modules/pitch-grid.js'; // N-TET (1–72 steps per octave) / N평균율
import { widenDef, isWide, normalizeWideMap } from '../../core/wide-range.js'; // ×15 range / ×15 범위
import { normalizeEnvLane, createEnvLane } from '../chaos/chaos-engine.js'; // the shared parameter-envelope lane / 공용 파라미터 엔벨로프 레인

// Filled by registerFractalGenerator (live lists: a generator registered later appears in them).
// registerFractalGenerator가 채움 (나중에 등록한 생성기도 나타남)
export const FRACTAL_MODES = [];
export const CURVE_MODES = [];
export const QUANTIZE_MODES = Object.freeze(['off', '12tet', 'edo', 'scale']); // edo = N-TET, `edo` steps per octave / N평균율
export const SCALES = Object.freeze({
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonic: [0, 2, 4, 7, 9],
  whole: [0, 2, 4, 6, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
});
export const GAIN_SOURCES = Object.freeze(['fixed', 'slope']);
export const FBM_METHODS = Object.freeze(['spectral', 'midpoint']);
export const SEED_WRAPS = Object.freeze(['mirror', 'repeat']);
export const FIF_BASES = Object.freeze(['points', 'curve']);

export const MAX_LSYS_LENGTH = 200000; // symbols / 기호 수 상한
export const MAX_LSYS_ITER = 8;
export const MAX_REFINE_VOICES = 12;
export const MAX_FRACTAL_VOICES = 64;
export const MAX_VOICE_SAMPLES = 24000;
export const MAX_TOTAL_SAMPLES = 400000;
export const MAX_CANON_NOTES = 4096;
export const STEP_GLIDE_SEC = 0.005; // plateau / note boundary glide / 계단 경계 글라이드
export const FIF_MAX_POINTS = 9;

// --------------------------------------------------------------------------
// Document defaults & normalisation / 문서 기본값과 정규화
// --------------------------------------------------------------------------

export function createDefaultFractalParams() {
  return {
    mode: 'fif',
    preset: 'barnsley',
    seed: 1,
    length: 30,
    lo: 36,
    hi: 84,
    quantize: 'off',
    edo: 24, // steps per octave when quantize = 'edo' (1–72) / 옥타브당 음 수
    scale: 'major',
    scaleRoot: 0,
    fif: {
      points: [{ x: 0, y: 0.2 }, { x: 0.3, y: 0.78 }, { x: 0.55, y: 0.35 }, { x: 0.8, y: 0.88 }, { x: 1, y: 0.45 }],
      d: [0.5, -0.4, 0.45, -0.35],
      depth: 6,
      // base line: 'points' = the polyline through the points; 'curve' = the curve below, made fractal between the
      // points' x positions (the default curve is the same polyline) / 기준선: 점들의 꺾은선, 또는 아래 곡선
      base: 'points',
      curve: { engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y: 0.2, handles: [] }, { x: 0.3, y: 0.78, handles: [] }, { x: 0.55, y: 0.35, handles: [] }, { x: 0.8, y: 0.88, handles: [] }, { x: 1, y: 0.45, handles: [] }] },
    },
    fbm: { H: 0.5, octaves: 8, method: 'spectral' },
    weier: { a: 0.5, b: 3, terms: 10, takagi: false },
    cantor: { div: 3, gap: 1 / 3, depth: 6 },
    lsys: { axiom: 'F', rules: [{ from: 'F', to: 'F[+F]F[-F]F' }], iterations: 3, angleSemitones: 3, stepSec: 0.6, glide: true, startNote: 60 },
    canon: { layers: 5, ratio: 0.5, subject: 'norgard', customIntervals: [0, 2, -1, 3, 1], baseNote: 55, stepSemitones: 2, noteSec: 1.6, layerTranspose: 12 },
    refine: { enabled: false, levels: [0, 2, 4, 6], staggerSec: 1.5 },
    gain: { source: 'fixed', level: 0.7, slopeAmount: 0.6 },
    timbre: { sine: 0.7, tri: 0.3, saw: 0.1, sqr: 0, rich: 0.15 },
    voicesMax: 16,
    bake: { bakeRate: 200, tolerance: 0.004 },
    // envelope of a parameter along the line: env[id] = lane (see fractalEnvDefs) / 파라미터 엔벨로프
    env: {},
    ...Object.fromEntries([...FRACTAL_GENERATORS.values()].filter((g) => g.defaults).map((g) => [g.section, g.defaults()])),
  };
}

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const pick = (v, list, d) => (list.includes(v) ? v : d);

/**
 * Deep-merge a saved document over the defaults and clamp every field (old / hand-edited
 * projects stay valid). / 저장된 문서를 기본값 위에 깊게 병합하고 범위 고정
 */
export function normalizeFractalParams(raw = {}) {
  const d = createDefaultFractalParams();
  const src = raw && typeof raw === 'object' ? raw : {};
  const sec = (k) => ({ ...d[k], ...(src[k] && typeof src[k] === 'object' ? deepClone(src[k]) : {}) });
  const p = { ...d, ...src, fif: sec('fif'), fbm: sec('fbm'), weier: sec('weier'), cantor: sec('cantor'), lsys: sec('lsys'), canon: sec('canon'), refine: sec('refine'), gain: sec('gain'), timbre: sec('timbre'), bake: sec('bake') };
  p.mode = pick(p.mode, FRACTAL_MODES, 'fif');
  p.preset = typeof p.preset === 'string' ? p.preset : '';
  p.seed = Math.round(clamp(num(p.seed, 1), 0, 2 ** 31 - 1));
  p.length = clamp(num(p.length, 30), 1, 240);
  p.lo = clamp(num(p.lo, 36), 12, 115);
  p.hi = clamp(num(p.hi, 84), p.lo + 1, 120);
  p.quantize = pick(p.quantize, QUANTIZE_MODES, 'off');
  p.edo = sanitizeEdo(p.edo, 24);
  p.scale = Object.prototype.hasOwnProperty.call(SCALES, p.scale) ? p.scale : 'major';
  p.scaleRoot = Math.round(clamp(num(p.scaleRoot, 0), 0, 11));

  // FIF: x strictly increasing with x0 = 0, xN = 1, |d| < 1 / x 단조, |d| < 1
  let pts = (Array.isArray(p.fif.points) ? p.fif.points : d.fif.points).map((q) => ({ x: clamp(num(q?.x, 0), 0, 1), y: clamp(num(q?.y, 0.5), -0.5, 1.5) }));
  if (pts.length < 2) pts = deepClone(d.fif.points);
  pts = pts.slice(0, FIF_MAX_POINTS).sort((a, b) => a.x - b.x);
  pts[0].x = 0;
  pts[pts.length - 1].x = 1;
  for (let i = 1; i < pts.length - 1; i++) pts[i].x = clamp(pts[i].x, pts[i - 1].x + 0.01, 1 - 0.01 * (pts.length - 1 - i));
  p.fif.points = pts;
  const dd = Array.isArray(p.fif.d) ? p.fif.d : [];
  p.fif.d = Array.from({ length: pts.length - 1 }, (_, i) => clamp(num(dd[i], 0), -0.95, 0.95));
  p.fif.depth = Math.round(clamp(num(p.fif.depth, 6), 0, 14));
  p.fif.base = pick(p.fif.base, FIF_BASES, 'points');
  const fc = p.fif.curve;
  if (!(fc && typeof fc === 'object' && typeof fc.engine === 'string' && (fc.engine !== 'custom' || (Array.isArray(fc.customPoints) && fc.customPoints.length >= 2)))) p.fif.curve = deepClone(d.fif.curve);

  p.fbm.H = clamp(num(p.fbm.H, 0.5), 0.05, 0.95);
  p.fbm.octaves = Math.round(clamp(num(p.fbm.octaves, 8), 1, 12));
  p.fbm.method = pick(p.fbm.method, FBM_METHODS, 'spectral');

  p.weier.a = clamp(num(p.weier.a, 0.5), 0.05, 0.95);
  p.weier.b = clamp(num(p.weier.b, 3), 1.1, 9);
  p.weier.terms = Math.round(clamp(num(p.weier.terms, 10), 1, 24));
  p.weier.takagi = !!p.weier.takagi;

  let div = Math.round(clamp(num(p.cantor.div, 3), 3, 9));
  if (div % 2 === 0) div += 1;
  p.cantor.div = div;
  p.cantor.gap = clamp(num(p.cantor.gap, 1 / 3), 0.02, 0.9);
  p.cantor.depth = Math.round(clamp(num(p.cantor.depth, 6), 0, 12));

  p.lsys.axiom = String(p.lsys.axiom ?? 'F').slice(0, 64) || 'F';
  p.lsys.rules = (Array.isArray(p.lsys.rules) ? p.lsys.rules : [])
    .map((r) => ({ from: String(r?.from ?? '').slice(0, 1), to: String(r?.to ?? '').slice(0, 64) }))
    .filter((r) => r.from && r.from !== '[' && r.from !== ']')
    .slice(0, 8);
  p.lsys.iterations = Math.round(clamp(num(p.lsys.iterations, 3), 0, MAX_LSYS_ITER));
  p.lsys.angleSemitones = clamp(num(p.lsys.angleSemitones, 3), -12, 12);
  p.lsys.stepSec = clamp(num(p.lsys.stepSec, 0.6), 0.02, 4);
  p.lsys.glide = p.lsys.glide !== false;
  p.lsys.startNote = clamp(num(p.lsys.startNote, 60), 12, 120);

  p.canon.layers = Math.round(clamp(num(p.canon.layers, 5), 1, 8));
  p.canon.ratio = clamp(num(p.canon.ratio, 0.5), 0.2, 0.95);
  p.canon.subject = pick(p.canon.subject, CANON_SUBJECTS, 'norgard');
  p.canon.customIntervals = (Array.isArray(p.canon.customIntervals) ? p.canon.customIntervals : [0]).map((x) => clamp(num(x, 0), -24, 24)).slice(0, 64);
  if (!p.canon.customIntervals.length) p.canon.customIntervals = [0];
  p.canon.baseNote = clamp(num(p.canon.baseNote, 55), 12, 115);
  p.canon.stepSemitones = clamp(num(p.canon.stepSemitones, 2), 0.1, 12);
  p.canon.noteSec = clamp(num(p.canon.noteSec, 1.6), 0.05, 8);
  p.canon.layerTranspose = clamp(num(p.canon.layerTranspose, 12), -24, 24);

  p.refine.enabled = !!p.refine.enabled;
  const lv = Array.isArray(p.refine.levels) ? p.refine.levels : [];
  p.refine.levels = [...new Set(lv.map((x) => Math.round(clamp(num(x, 0), 0, 24))))].sort((a, b) => a - b).slice(0, MAX_REFINE_VOICES);
  if (!p.refine.levels.length) p.refine.levels = [0];
  p.refine.staggerSec = clamp(num(p.refine.staggerSec, 1.5), 0, 20);

  p.gain.source = pick(p.gain.source, GAIN_SOURCES, 'fixed');
  p.gain.level = clamp(num(p.gain.level, 0.7), 0, 1.5);
  p.gain.slopeAmount = clamp(num(p.gain.slopeAmount, 0.6), 0, 1);
  for (const w of ['sine', 'tri', 'saw', 'sqr', 'rich']) p.timbre[w] = clamp(num(p.timbre[w], 0), 0, 1);
  p.voicesMax = Math.round(clamp(num(p.voicesMax, 16), 1, MAX_FRACTAL_VOICES));
  p.bake.bakeRate = Math.round(clamp(num(p.bake.bakeRate, 200), 50, 800));
  p.bake.tolerance = clamp(num(p.bake.tolerance, 0.004), 0.0005, 0.05);
  // generators that bring their own part of the document / 문서의 자기 부분을 가져오는 생성기
  for (const g of FRACTAL_GENERATORS.values()) {
    if (!g.defaults) continue;
    const merged = { ...g.defaults(), ...(src[g.section] && typeof src[g.section] === 'object' ? deepClone(src[g.section]) : {}) };
    p[g.section] = g.normalize ? g.normalize(merged) : merged;
  }
  // ×15 ranges: a ticked parameter takes its stored value back within the wide range (the clamps above use the
  // slider's range) / ×15: 체크한 파라미터는 저장 값을 넓은 범위 안에서 되찾음 (위의 정리는 슬라이더 범위)
  const wide = normalizeWideMap(src.wide);
  if (Object.keys(wide).length) p.wide = wide; else delete p.wide;
  if (p.wide) {
    for (const def of fractalEnvDefs(p)) {
      if (!p.wide[def.id]) continue;
      let v = src;
      for (const k of def.path) v = v?.[k];
      if (v !== null && v !== '' && Number.isFinite(Number(v))) setParamValue(p, def, clamp(Number(v), def.min, def.max));
    }
  }
  // parameter envelopes: only lanes of parameters that exist are kept / 존재하는 파라미터의 레인만 유지
  const env = {};
  if (src.env && typeof src.env === 'object') {
    for (const def of allEnvDefs(p)) {
      const raw = src.env[def.id];
      if (raw && typeof raw === 'object') env[def.id] = normalizeEnvLane(def, raw);
    }
  }
  p.env = env;
  return p;
}

// --------------------------------------------------------------------------
// 1. Fractal interpolation function (Barnsley) / 프랙탈 보간 함수
// --------------------------------------------------------------------------

/**
 * Affine maps wₖ(x, y) = (aₖx + eₖ, cₖx + dₖy + fₖ) fixed by the end-point conditions
 * wₖ(x₀, y₀) = (xₖ₋₁, yₖ₋₁), wₖ(x_N, y_N) = (xₖ, yₖ). / 끝점 조건으로 정해지는 어파인 사상
 */
export function fifMaps(points, d) {
  const N = points.length - 1;
  const x0 = points[0].x;
  const xN = points[N].x;
  const y0 = points[0].y;
  const yN = points[N].y;
  const L = xN - x0 || 1;
  const maps = [];
  for (let k = 1; k <= N; k++) {
    const xa = points[k - 1].x;
    const xb = points[k].x;
    const ya = points[k - 1].y;
    const yb = points[k].y;
    const dk = d[k - 1] || 0;
    maps.push({
      xa, xb, d: dk,
      a: (xb - xa) / L,
      e: (xN * xa - x0 * xb) / L,
      c: (yb - ya - dk * (yN - y0)) / L,
      f: (xN * ya - x0 * yb - dk * (xN * y0 - x0 * yN)) / L,
    });
  }
  return maps;
}

function linearThrough(points, x) {
  if (x <= points[0].x) return points[0].y;
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i].x) {
      const a = points[i - 1];
      const b = points[i];
      return a.y + ((x - a.x) / Math.max(1e-12, b.x - a.x)) * (b.y - a.y);
    }
  }
  return points[points.length - 1].y;
}

/**
 * f_n(x) = (T f_{n−1})(x), f₀ = polyline through the points. Every iterate interpolates the
 * points exactly; f_n → FIF as n → ∞ (|dₖ| < 1). / 매 반복이 보간점을 정확히 통과
 */
export function fifEval(points, maps, x, depth) {
  if (depth <= 0) return linearThrough(points, x);
  let k = maps.length - 1;
  for (let i = 0; i < maps.length; i++) if (x <= maps[i].xb) { k = i; break; }
  const m = maps[k];
  const u = clamp((x - m.e) / m.a, points[0].x, points[points.length - 1].x);
  return m.c * u + m.d * fifEval(points, maps, u, depth - 1) + m.f;
}

/**
 * FIF on a base curve (the α-fractal function of f): between the nodes xs the curve f is perturbed by scaled copies
 * of the whole line minus the chord b through f's two ends,
 *   g_n(x) = f(x) + dₖ·(g_{n−1}(u) − b(u)),  u = (x − x_{k−1}) / (x_k − x_{k−1}),  g₀ = f.
 * Every iterate meets f at the nodes; d = 0 is f itself; with f = the polyline through the points this is fifEval.
 * 기준 곡선 위의 FIF (f의 α-프랙탈 함수): 노드 사이에서 f에 전체 선(현 b를 뺀 것)의 축소 사본을 더함. 노드에서는 항상 f와 만남.
 * @param {(x: number) => number} f  base curve on [0, 1]
 * @param {number[]} xs  nodes, xs[0] = 0 … xs[N] = 1
 * @param {number[]} d   vertical factors, |dₖ| < 1
 * @param {number} f0    f(0)
 * @param {number} f1    f(1)
 */
export function fifCurveEval(f, xs, d, x, depth, f0 = f(0), f1 = f(1)) {
  if (depth <= 0) return f(x);
  const N = xs.length - 1;
  let k = N - 1;
  for (let i = 0; i < N; i++) if (x <= xs[i + 1]) { k = i; break; }
  const u = clamp((x - xs[k]) / Math.max(1e-12, xs[k + 1] - xs[k]), 0, 1);
  return f(x) + (d[k] || 0) * (fifCurveEval(f, xs, d, u, depth - 1, f0, f1) - (f0 + u * (f1 - f0)));
}

let baseMemo = { key: '', fn: null };
/** The FIF base curve of a document as f(x), x ∈ [0, 1] (tabulated; the last one is remembered). / 문서의 FIF 기준 곡선 */
export function fifBaseFn(p) {
  const key = JSON.stringify(p.fif.curve);
  if (baseMemo.key !== key) {
    const tab = seedTable(p.fif.curve);
    const N = tab.length - 1;
    baseMemo = { key, fn: (x) => { const s = clamp(x, 0, 1) * N; const i = Math.min(N - 1, Math.floor(s)); return tab[i] + (tab[i + 1] - tab[i]) * (s - i); } };
  }
  return baseMemo.fn;
}

/** Box dimension of a FIF graph: D solves Σ|dₖ|aₖ^(D−1) = 1 when Σ|dₖ| > 1, else 1. */
export function fifTheoryDimension(points, d) {
  const maps = fifMaps(points, d);
  const s = maps.reduce((acc, m) => acc + Math.abs(m.d), 0);
  if (s <= 1) return 1;
  const g = (D) => maps.reduce((acc, m) => acc + Math.abs(m.d) * Math.pow(m.a, D - 1), 0) - 1;
  let lo = 1;
  let hi = 2;
  if (g(hi) > 0) return 2;
  for (let i = 0; i < 50; i++) {
    const mid = 0.5 * (lo + hi);
    if (g(mid) > 0) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// --------------------------------------------------------------------------
// 2. fBm / 분수 브라운 운동
// --------------------------------------------------------------------------

function gaussian(rng) {
  const u = Math.max(1e-12, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Spectral fBm, cumulative by octave: level j adds harmonics k ∈ [2^j, 2^(j+1)).
 * Aₖ = k^−(H+½), random phase φₖ from the seed (the phase of k never depends on the octave
 * count, so lower levels are exact prefixes of higher ones).
 * 옥타브 누적 스펙트럼 합성: 레벨 j는 k ∈ [2^j, 2^(j+1)) 배음을 더함.
 * @returns {Float64Array[]} one array (n samples over x ∈ [0, 1]) per level 0..levels−1
 */
export function fbmSpectralLevels(H, levels, seed, n, x0 = 0, x1 = 1) {
  const rng = createSeededRandom((seed * 2654435761) >>> 0 || 1);
  const kMax = 2 ** levels - 1;
  const phase = new Float64Array(kMax + 1);
  for (let k = 1; k <= kMax; k++) phase[k] = 2 * Math.PI * rng();
  const acc = new Float64Array(n);
  const out = [];
  for (let j = 0; j < levels; j++) {
    for (let k = 2 ** j; k < 2 ** (j + 1); k++) {
      const A = Math.pow(k, -(H + 0.5));
      const w = 2 * Math.PI * k;
      // rotation recurrence instead of Math.cos per sample (≈10× faster) / 회전 점화식
      const dth = (w * (x1 - x0)) / (n - 1);
      const cd = Math.cos(dth);
      const sd = Math.sin(dth);
      let c = Math.cos(w * x0 + phase[k]);
      let s = Math.sin(w * x0 + phase[k]);
      for (let i = 0; i < n; i++) {
        acc[i] += A * c;
        const c2 = c * cd - s * sd;
        s = s * cd + c * sd;
        c = c2;
      }
    }
    out.push(Float64Array.from(acc));
  }
  return out;
}

/**
 * Spectral fBm with a Hurst exponent that moves along the line (multifractional): the same phases as
 * fbmSpectralLevels, the amplitude of harmonic k read pointwise, Aₖ(x) = k^−(H(x)+½). The amplitude is worked
 * out at ≤ 513 knots and joined by straight lines (H(x) is an envelope: it has no finer detail).
 * 선을 따라 움직이는 H (다중 분수): 위상은 같고, 배음 k의 진폭을 점마다 Aₖ(x) = k^−(H(x)+½)로.
 * @param {(x: number) => number} Hfn  H at x ∈ [0, 1]
 */
export function fbmSpectralLevelsVar(Hfn, levels, seed, n, x0 = 0, x1 = 1) {
  const rng = createSeededRandom((seed * 2654435761) >>> 0 || 1);
  const kMax = 2 ** levels - 1;
  const phase = new Float64Array(kMax + 1);
  for (let k = 1; k <= kMax; k++) phase[k] = 2 * Math.PI * rng();
  const K = Math.min(n, 513);
  const Hk = new Float64Array(K);
  for (let q = 0; q < K; q++) Hk[q] = Hfn(x0 + ((x1 - x0) * q) / (K - 1));
  const idx = new Int32Array(n);
  const fr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * (K - 1);
    const q = Math.min(K - 2, Math.floor(u));
    idx[i] = q;
    fr[i] = u - q;
  }
  const Ak = new Float64Array(K);
  const acc = new Float64Array(n);
  const out = [];
  for (let j = 0; j < levels; j++) {
    for (let k = 2 ** j; k < 2 ** (j + 1); k++) {
      const lk = Math.log(k);
      for (let q = 0; q < K; q++) Ak[q] = Math.exp(-(Hk[q] + 0.5) * lk);
      const w = 2 * Math.PI * k;
      const dth = (w * (x1 - x0)) / (n - 1);
      const cd = Math.cos(dth);
      const sd = Math.sin(dth);
      let c = Math.cos(w * x0 + phase[k]);
      let s = Math.sin(w * x0 + phase[k]);
      for (let i = 0; i < n; i++) {
        const q = idx[i];
        acc[i] += (Ak[q] + fr[i] * (Ak[q + 1] - Ak[q])) * c;
        const c2 = c * cd - s * sd;
        s = s * cd + c * sd;
        c = c2;
      }
    }
    out.push(Float64Array.from(acc));
  }
  return out;
}

/**
 * Midpoint displacement fBm: level j has 2^(j+1) + 1 knots, each new midpoint displaced by
 * σⱼ = 2^(−(j+1)H)·√(1 − 2^(2H−2)). The gaussian stream is consumed in order, so level j+1
 * keeps every knot of level j. / 중점 변위: 레벨 j+1은 레벨 j의 모든 매듭을 유지
 * `Hfn` (optional): H at x ∈ [0, 1] — each midpoint is displaced with the H of its own place.
 * The arrays cover x ∈ [x0, x1] of the line. / Hfn: 중점마다 그 자리의 H로 변위. 배열은 선의 [x0, x1] 구간.
 */
export function fbmMidpointLevels(H, levels, seed, n, x0 = 0, x1 = 1, Hfn = null) {
  const rng = createSeededRandom((seed * 2246822519) >>> 0 || 1);
  let knots = [0, gaussian(rng)];
  const out = [];
  const scale = Math.sqrt(Math.max(1e-9, 1 - Math.pow(2, 2 * H - 2)));
  for (let j = 0; j < levels; j++) {
    const sigma = Math.pow(2, -(j + 1) * H) * scale;
    const next = new Array(knots.length * 2 - 1);
    for (let i = 0; i < knots.length - 1; i++) {
      next[2 * i] = knots[i];
      let sg = sigma;
      if (Hfn) { const h = Hfn((2 * i + 1) / (next.length - 1)); sg = Math.pow(2, -(j + 1) * h) * Math.sqrt(Math.max(1e-9, 1 - Math.pow(2, 2 * h - 2))); }
      next[2 * i + 1] = 0.5 * (knots[i] + knots[i + 1]) + sg * gaussian(rng);
    }
    next[next.length - 1] = knots[knots.length - 1];
    knots = next;
    const arr = new Float64Array(n);
    const segs = knots.length - 1;
    for (let i = 0; i < n; i++) {
      const u = (x0 + ((x1 - x0) * i) / (n - 1)) * segs;
      const s = Math.min(segs - 1, Math.floor(u));
      arr[i] = knots[s] + (u - s) * (knots[s + 1] - knots[s]);
    }
    out.push(arr);
  }
  return out;
}

/**
 * Hurst exponent from the increment variance: Var[y(x+δ) − y(x)] ∝ δ^(2H).
 * 증분 분산 스케일링으로 H 추정.
 */
export function estimateHurst(y, lags = [8, 16, 32, 64, 128]) {
  const xs = [];
  const ys = [];
  for (const L of lags) {
    if (L >= y.length / 2) continue;
    let s = 0;
    for (let i = 0; i + L < y.length; i++) s += (y[i + L] - y[i]) ** 2;
    xs.push(Math.log(L));
    ys.push(Math.log(s / (y.length - L)));
  }
  return 0.5 * slope(xs, ys);
}

function slope(xs, ys) {
  const n = xs.length;
  if (n < 2) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
  }
  return sxx > 0 ? sxy / sxx : NaN;
}

// --------------------------------------------------------------------------
// 3. Weierstrass / Takagi / 바이어슈트라스 · 다카기
// --------------------------------------------------------------------------

const tri = (x) => Math.abs(x - Math.round(x)); // distance to the nearest integer / 최근접 정수까지 거리

/** k-th term of the Weierstrass (aᵏcos(bᵏπx)) or Takagi–Landsberg (aᵏ s(2ᵏx)) sum. */
export function weierTerm(k, x, a, b, takagi) {
  return takagi ? Math.pow(a, k) * tri(Math.pow(2, k) * x) : Math.pow(a, k) * Math.cos(Math.pow(b, k) * Math.PI * x);
}

/** Largest usable term count so the finest term still has ≥ 3 samples per half-cycle. */
export function weierUsableTerms(terms, b, takagi, samplesPerUnit) {
  const base = takagi ? 2 : b;
  let k = 0;
  while (k < terms && Math.pow(base, k) <= samplesPerUnit / 3) k++;
  return Math.max(1, k);
}

/** Cumulative partial sums, one Float64Array per level (term count 1..levels). */
export function weierLevels(a, b, takagi, levels, n, x0 = 0, x1 = 1) {
  const acc = new Float64Array(n);
  const out = [];
  for (let k = 0; k < levels; k++) {
    for (let i = 0; i < n; i++) acc[i] += weierTerm(k, x0 + ((x1 - x0) * i) / (n - 1), a, b, takagi);
    out.push(Float64Array.from(acc));
  }
  return out;
}

/** The same partial sums with a and b read pointwise (one value per sample). / a, b를 표본마다 읽는 부분합 */
export function weierLevelsVar(aArr, bArr, takagi, levels, n, x0 = 0, x1 = 1) {
  const acc = new Float64Array(n);
  const out = [];
  for (let k = 0; k < levels; k++) {
    for (let i = 0; i < n; i++) acc[i] += weierTerm(k, x0 + ((x1 - x0) * i) / (n - 1), aArr[i], bArr[i], takagi);
    out.push(Float64Array.from(acc));
  }
  return out;
}

export function weierTheoryDimension(a, b, takagi) {
  const base = takagi ? 2 : b;
  return a * base > 1 ? 2 + Math.log(a) / Math.log(base) : 1;
}

// --------------------------------------------------------------------------
// 4. Devil's staircase / 악마의 계단
// --------------------------------------------------------------------------

/**
 * Generalised Cantor function: each interval is split into `div` (odd) pieces — (div+1)/2 kept
 * pieces separated by gaps of total width `gap`. F is constant on every gap and the value
 * range is shared equally by the kept pieces. Below `depth`, F is linear (finite stage).
 * 일반화 칸토어 함수: 홀수 div 조각 중 (div+1)/2개 유지, 간격 총폭 gap, 간격에서 상수.
 */
export function cantorF(x, div = 3, gap = 1 / 3, depth = 6) {
  const K = (div + 1) / 2;
  const G = K - 1;
  const w = (1 - gap) / K;
  const gw = G > 0 ? gap / G : 0;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let u = x;
  let base = 0;
  let scale = 1;
  for (let level = 0; level < depth; level++) {
    let found = false;
    for (let i = 0; i < K; i++) {
      const start = i * (w + gw);
      const end = start + w;
      if (u <= end || i === K - 1) {
        if (u < start) return base + (scale * i) / K; // inside the gap before piece i / 간격 안
        base += (scale * i) / K;
        scale /= K;
        u = clamp((u - start) / w, 0, 1);
        found = true;
        break;
      }
    }
    if (!found) break;
  }
  return base + scale * u;
}

// --------------------------------------------------------------------------
// 5. L-system / L-시스템
// --------------------------------------------------------------------------

/**
 * Rewrite `axiom` `iterations` times. The length of the next string is counted before it is
 * built; if it would exceed maxLen the expansion stops at the last complete (balanced)
 * iteration and `truncated` is set. / 길이 상한 초과 시 직전 완성 반복에서 안전하게 중단
 */
export function expandLSystem(axiom, rules, iterations, maxLen = MAX_LSYS_LENGTH) {
  const map = new Map();
  for (const r of rules || []) if (r && r.from) map.set(r.from, r.to ?? '');
  let s = String(axiom || '');
  const lengths = [s.length];
  let done = 0;
  let truncated = false;
  for (let it = 0; it < iterations; it++) {
    let len = 0;
    for (const ch of s) len += map.has(ch) ? map.get(ch).length : 1;
    if (len > maxLen) { truncated = true; break; }
    let next = '';
    const parts = [];
    for (const ch of s) parts.push(map.has(ch) ? map.get(ch) : ch);
    next = parts.join('');
    s = next;
    lengths.push(s.length);
    done++;
  }
  return { str: s, lengths, iterationsDone: done, truncated };
}

/** True when every ']' closes an earlier '[' and nothing is left open. / 대괄호 균형 */
export function bracketsBalanced(str) {
  let depth = 0;
  for (const ch of str) {
    if (ch === '[') depth++;
    else if (ch === ']' && --depth < 0) return false;
  }
  return depth === 0;
}

const isForward = (ch) => ch >= 'A' && ch <= 'W'; // X, Y, Z are silent variables / X·Y·Z는 무음 변수

/** Reflect a pitch into [lo, hi] (keeps contours continuous). / 음역 안으로 반사 */
export function reflectInto(m, lo, hi) {
  const span = hi - lo;
  if (span <= 0) return lo;
  let u = (m - lo) / span;
  u = ((u % 2) + 2) % 2;
  return lo + (u <= 1 ? u : 2 - u) * span;
}

/**
 * Pitch turtle. Forward letters (A–W) advance time by stepSec and move pitch by the heading h
 * (glide = linear, else a 5 ms jump then hold); '+'/'-' change h by ±angle; '|' reverses h;
 * '[' pushes the state and starts a new voice at the branch point; ']' ends it and restores.
 * Voices beyond `cap` are counted (branches) but not recorded.
 * 음고 거북이: 전진 문자는 시간 전진·음고 이동, +/−는 기울기 변경, [ ]는 분기 → 새 보이스.
 */
export function interpretLSystem(str, { stepSec = 0.6, angle = 3, glide = true, startNote = 60, lo = 36, hi = 84, cap = MAX_FRACTAL_VOICES, at = null } = {}) {
  // `at` (optional): { step, angle, lo, hi } — each null or (t in s) => value, a setting that follows an envelope over
  // the piece; read at the turtle's time when it moves / turns. / 엔벨로프를 따르는 설정: 거북이의 시각에서 읽음
  const val = (fn, c, tt) => (fn ? fn(tt) : c);
  const voices = [{ pts: [{ t: 0, m: startNote }], depth: 0, forward: 0 }];
  const branchPoints = [];
  let st = { t: 0, m: startNote, h: 0, v: 0 };
  const stack = [];
  let branches = 0;
  let maxT = 0;
  const rec = (vi) => vi >= 0 && vi < cap;
  for (const ch of str) {
    if (isForward(ch)) {
      const step = val(at?.step, stepSec, st.t);
      const target = reflectInto(st.m + st.h, val(at?.lo, lo, st.t), val(at?.hi, hi, st.t));
      const t1 = st.t + step;
      if (rec(st.v)) {
        const pts = voices[st.v].pts;
        if (!glide) pts.push({ t: st.t + Math.min(STEP_GLIDE_SEC, step * 0.5), m: target });
        pts.push({ t: t1, m: target });
        voices[st.v].forward++;
      }
      st.t = t1;
      st.m = target;
      if (t1 > maxT) maxT = t1;
    } else if (ch === '+') st.h += val(at?.angle, angle, st.t);
    else if (ch === '-') st.h -= val(at?.angle, angle, st.t);
    else if (ch === '|') st.h = -st.h;
    else if (ch === '[') {
      stack.push(st);
      branches++;
      const vi = voices.length < cap ? voices.length : -1;
      if (vi >= 0) {
        voices.push({ pts: [{ t: st.t, m: st.m }], depth: stack.length, forward: 0 });
        if (branchPoints.length < 4096) branchPoints.push({ t: st.t, m: st.m });
      }
      st = { ...st, v: vi };
    } else if (ch === ']') {
      if (stack.length) st = stack.pop();
    }
  }
  return { voices, branches, voiceCount: branches + 1, branchPoints, endSec: maxT, recorded: voices.length };
}

// --------------------------------------------------------------------------
// 6. Nørgård infinity series & scale canon / 노르고르 무한 급수 · 스케일 캐논
// --------------------------------------------------------------------------

/** a(0)=0, a(2n) = −a(n), a(2n+1) = a(n) + 1 → 0, 1, −1, 2, 1, 0, −2, 3, … */
export function norgardSeries(count) {
  const a = new Array(Math.max(0, count)).fill(0);
  for (let i = 1; i < count; i++) a[i] = i % 2 === 0 ? 0 - a[i / 2] : a[(i - 1) / 2] + 1; // 0 − x avoids −0 / −0 방지
  return a;
}

/**
 * Layer k plays the subject with durations ×r^k and intervals ×r^k (prolation canon),
 * transposed by k·layerTranspose. Each layer fills `length` seconds.
 * 층 k: 시간 ×r^k, 음정 ×r^k, k·layerTranspose 이조. 각 층은 length초를 채움.
 */
export const CANON_SUBJECTS = Object.freeze(['norgard', 'thueMorse', 'ruler', 'custom']);

/** Thue–Morse: t(n) = parity of the 1-bits of n → 0, 1, 1, 0, 1, 0, 0, 1, … (every 2nd term is the series itself). / 투에–모스 */
export function thueMorseSeries(count) {
  const a = new Array(Math.max(0, count)).fill(0);
  for (let i = 1; i < count; i++) a[i] = a[i >> 1] ^ (i & 1);
  return a;
}

/** Ruler series: how often n + 1 divides by 2 → 0, 1, 0, 2, 0, 1, 0, 3, … (every 2nd term is the series + 1). / 눈금자 급수 */
export function rulerSeries(count) {
  const a = new Array(Math.max(0, count)).fill(0);
  for (let i = 0; i < count; i++) { let n = i + 1; let v = 0; while (n % 2 === 0) { n /= 2; v++; } a[i] = v; }
  return a;
}

/** The interval series of a canon subject. / 캐논 주제의 음정 급수 */
export function canonSeries(c, count) {
  if (c.subject === 'custom') return Array.from({ length: count }, (_, i) => c.customIntervals[i % c.customIntervals.length]);
  if (c.subject === 'thueMorse') return thueMorseSeries(count).map((v) => v * 2); // two steps apart, so the layers stay audible / 층이 들리도록 두 단계
  if (c.subject === 'ruler') return rulerSeries(count);
  return norgardSeries(count);
}

export function buildCanonLayers(c, length, at = null) {
  if (at && Object.values(at).some(Boolean)) return buildMovingCanonLayers(c, length, at);
  const layers = [];
  for (let k = 0; k < c.layers; k++) {
    const rk = Math.pow(c.ratio, k);
    const dur = c.noteSec * rk;
    const count = Math.max(1, Math.min(MAX_CANON_NOTES, Math.ceil(length / dur)));
    const series = canonSeries(c, count);
    const base = c.baseNote + k * c.layerTranspose;
    const pts = [];
    for (let i = 0; i < count; i++) {
      const t0 = i * dur;
      const t1 = Math.min(length, (i + 1) * dur);
      const m = base + c.stepSemitones * rk * series[i];
      if (i === 0) pts.push({ t: 0, m });
      else pts.push({ t: Math.min(t1, t0 + Math.min(STEP_GLIDE_SEC, dur * 0.25)), m });
      pts.push({ t: t1, m });
      if (t1 >= length) break;
    }
    layers.push({ pts, layer: k, notes: count, noteSec: dur });
  }
  return layers;
}

/**
 * The canon with settings that follow envelopes over the piece: `at` = { ratio, baseNote, step, noteSec, transpose },
 * each null or (t in s) => value. Note i of layer k starts at t₀ and reads every setting there:
 * dur = noteSec(t₀)·ratio(t₀)^k, m = baseNote(t₀) + k·transpose(t₀) + step(t₀)·ratio(t₀)^k·series[i].
 * 엔벨로프를 따르는 캐논: 층 k의 음 i는 시작 시각 t₀에서 모든 설정을 읽음.
 */
function buildMovingCanonLayers(c, length, at) {
  const v = (fn, d, tt) => (fn ? fn(tt) : d);
  const layers = [];
  for (let k = 0; k < c.layers; k++) {
    const series = canonSeries(c, MAX_CANON_NOTES);
    const pts = [];
    let t0 = 0;
    let i = 0;
    let durSum = 0;
    while (i < MAX_CANON_NOTES && t0 < length - 1e-9) {
      const rk = Math.pow(v(at.ratio, c.ratio, t0), k);
      const dur = Math.max(0.005, v(at.noteSec, c.noteSec, t0) * rk);
      const t1 = Math.min(length, t0 + dur);
      const m = v(at.baseNote, c.baseNote, t0) + k * v(at.transpose, c.layerTranspose, t0) + v(at.step, c.stepSemitones, t0) * rk * series[i];
      if (i === 0) pts.push({ t: 0, m });
      else pts.push({ t: Math.min(t1, t0 + Math.min(STEP_GLIDE_SEC, dur * 0.25)), m });
      pts.push({ t: t1, m });
      durSum += t1 - t0;
      t0 = t1;
      i++;
    }
    layers.push({ pts, layer: k, notes: i, noteSec: i ? durSum / i : c.noteSec });
  }
  return layers;
}

// --------------------------------------------------------------------------
// Pitch / gain mapping & analysis / 음고·게인 매핑과 분석
// --------------------------------------------------------------------------

/** Nearest pitch for the quantizer. / 양자화 */
export function quantizeMidi(m, mode, scale = 'major', root = 0, edo = 24) {
  if (mode === '12tet') return Math.round(m);
  if (mode === 'edo') return snapEdo(m, edo, root); // N-TET from the root / 으뜸음 기준 N평균율
  if (mode !== 'scale') return m;
  const pcs = SCALES[scale] || SCALES.major;
  let best = Math.round(m);
  let bestD = Infinity;
  for (let c = Math.floor(m) - 6; c <= Math.ceil(m) + 6; c++) {
    const pc = (((c - root) % 12) + 12) % 12;
    if (!pcs.includes(pc)) continue;
    const dd = Math.abs(c - m);
    if (dd < bestD) { bestD = dd; best = c; }
  }
  return best;
}

/**
 * Box-counting dimension of a sampled graph y(x), x ∈ [0,1] (y rescaled to [0,1]).
 * For ε = 2^−j: N(ε) = Σ columns (⌊max/ε⌋ − ⌊min/ε⌋ + 1); D = slope of log N vs log 1/ε.
 * 박스 카운팅 차원 (그래프를 단위 정사각형으로 정규화).
 */
export function boxCountDimension(y, { jMin = 2, jMax = null } = {}) {
  const n = y.length;
  if (n < 16) return { D: NaN, pts: [] };
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) { if (y[i] < lo) lo = y[i]; if (y[i] > hi) hi = y[i]; }
  const span = hi - lo || 1;
  const J = Math.min(jMax ?? 99, Math.floor(Math.log2(n / 4)));
  const xs = [];
  const ys = [];
  for (let j = jMin; j <= J; j++) {
    const cols = 2 ** j;
    const eps = 1 / cols;
    let N = 0;
    for (let c = 0; c < cols; c++) {
      const i0 = Math.floor((c * (n - 1)) / cols);
      const i1 = Math.min(n - 1, Math.ceil(((c + 1) * (n - 1)) / cols));
      let mn = Infinity;
      let mx = -Infinity;
      for (let i = i0; i <= i1; i++) {
        const v = (y[i] - lo) / span;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      N += Math.floor(Math.min(mx, 1 - 1e-12) / eps) - Math.floor(Math.min(mn, 1 - 1e-12) / eps) + 1;
    }
    xs.push(Math.log(cols));
    ys.push(Math.log(N));
  }
  return { D: slope(xs, ys), pts: xs.map((x, i) => ({ x, y: ys[i] })) };
}

/** Root-mean-square difference of two equal-length arrays. */
export function rmsDiff(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s / Math.max(1, n));
}

/** Maximum refinement level of the current mode (fif depth, fBm octaves−1, terms−1, cantor depth). */
export function maxLevelFor(p) {
  const g = FRACTAL_GENERATORS.get(p.mode);
  return g?.kind === 'curve' ? g.maxLevel(p) : 0;
}

/** Refinement levels actually used (clamped, unique, ≤ 12, ≤ voicesMax). / 실제 사용 레벨 */
export function activeLevels(p) {
  const maxL = maxLevelFor(p);
  if (!CURVE_MODES.includes(p.mode) || !p.refine.enabled) return [maxL];
  const lv = [...new Set(p.refine.levels.map((l) => clamp(l, 0, maxL)))].sort((a, b) => a - b);
  return lv.slice(0, Math.min(MAX_REFINE_VOICES, p.voicesMax));
}

/** Colour for level i of n (cool outline → warm detail). / 레벨 색 그라데이션 */
export function levelColor(i, n) {
  const u = n <= 1 ? 1 : i / (n - 1);
  const hue = 205 - 175 * u;
  return hslHex(hue, 0.85, 0.6);
}

function hslHex(h, s, l) {
  const k = (nn) => (nn + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (nn) => l - a * Math.max(-1, Math.min(k(nn) - 3, Math.min(9 - k(nn), 1)));
  const hex = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

const VOICE_PALETTE = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#f87171', '#22d3ee', '#a3e635'];

// --------------------------------------------------------------------------
// Generator registry / 생성기 레지스트리 — adding a generator = one registerFractalGenerator() call
// --------------------------------------------------------------------------

/**
 * @typedef {object} FractalGenerator
 * @property {string} id            mode id (document field `mode`)
 * @property {'curve'|'voices'} kind  curve: one function y(x) with refinement levels; voices: builds its own voices
 * @property {string} section       key of its part of the document (p[section])
 * @property {string} short         short voice name
 * @property {(p) => Array<{id, min, max, step}>} params  continuous parameters that can follow an envelope
 *                                  (id = dotted path into the document, e.g. 'fbm.H')
 * curve:  maxLevel(p), sample(p, levels, n, x0, x1, at) → { arrays, used } (raw values; at(id) → null | (x) => value),
 *         norm: 'range' (scaled by the full curve's lowest / highest) | 'unit' (already 0 … 1),
 *         theoryDimension(p) → number | null, optional boxJMax(p, used), analyse(p, yFull, used, n, analysis)
 * voices: bake(p, ctx) → { branchPoints? } (pushes ctx.voices; ctx = { info, voices, analysis, rate0, finishMidi, at };
 *         at(id) → null | (x ∈ [0, 1] of the length) => value, as for the curves), optional usesRange: true = the
 *         pitch range (lo / hi) shapes its voices, so it can follow an envelope too
 * optional: defaults() / normalize(section) for a generator that brings its own part of the document.
 */
export const FRACTAL_GENERATORS = new Map();
const RESERVED_SECTIONS = new Set(['mode', 'preset', 'seed', 'length', 'lo', 'hi', 'quantize', 'edo', 'scale', 'scaleRoot', 'fif', 'fbm', 'weier', 'cantor', 'lsys', 'canon', 'refine', 'gain', 'timbre', 'voicesMax', 'bake', 'env']);

export function registerFractalGenerator(def) {
  const errs = [];
  if (!def || typeof def.id !== 'string' || !def.id) errs.push('id');
  if (!['curve', 'voices'].includes(def?.kind)) errs.push('kind');
  if (typeof def?.section !== 'string') errs.push('section');
  if (typeof def?.params !== 'function') errs.push('params');
  if (def?.kind === 'curve' && (typeof def.sample !== 'function' || typeof def.maxLevel !== 'function')) errs.push('sample / maxLevel');
  if (def?.kind === 'voices' && typeof def.bake !== 'function') errs.push('bake');
  // its own part of the document must not take the name of a shared field (seed, length, gain …) / 문서의 공용 필드 이름은 쓸 수 없음
  if (def?.defaults && RESERVED_SECTIONS.has(def.section)) errs.push(`section "${def.section}" (reserved)`);
  if (errs.length) throw new TypeError(`registerFractalGenerator: invalid ${errs.join(', ')}`);
  const fresh = !FRACTAL_GENERATORS.has(def.id);
  FRACTAL_GENERATORS.set(def.id, Object.freeze({ short: def.id, norm: 'unit', theoryDimension: () => null, ...def }));
  if (fresh) {
    FRACTAL_MODES.push(def.id);
    if (def.kind === 'curve') CURVE_MODES.push(def.id);
  }
  return def.id;
}

export const getFractalGenerator = (id) => FRACTAL_GENERATORS.get(id) || null;

/** Take a generator out again (documents that name it fall back to the first mode). / 생성기 등록 해제 */
export function unregisterFractalGenerator(id) {
  if (!FRACTAL_GENERATORS.delete(id)) return false;
  for (const list of [FRACTAL_MODES, CURVE_MODES]) { const i = list.indexOf(id); if (i >= 0) list.splice(i, 1); }
  return true;
}

/** x of sample i of n over [x0, x1]. / 표본 i의 x */
const xAt = (i, n, x0, x1) => x0 + ((x1 - x0) * i) / (n - 1);
/** A parameter per sample: the envelope's value, or the constant. / 표본마다의 파라미터 값 */
function perSample(fn, constant, n, x0, x1) {
  const a = new Float64Array(n);
  if (!fn) { a.fill(constant); return a; }
  for (let i = 0; i < n; i++) a[i] = fn(xAt(i, n, x0, x1));
  return a;
}

registerFractalGenerator({
  id: 'fif', kind: 'curve', section: 'fif', short: 'FIF', norm: 'unit',
  params: (p) => p.fif.d.map((_, i) => ({ id: `fif.d.${i}`, min: -0.95, max: 0.95, step: 0.01 })),
  maxLevel: (p) => p.fif.depth,
  sample(p, levels, n, x0, x1, at) {
    const pts = p.fif.points;
    const dFns = p.fif.d.map((_, k) => at(`fif.d.${k}`));
    const arrays = levels.map(() => new Float64Array(n));
    if (p.fif.base === 'curve') {
      // the curve made fractal between the points' x positions (their heights are not used) / 점의 x 위치 사이에서 곡선을 프랙탈화 (점 높이는 쓰지 않음)
      const f = fifBaseFn(p);
      const xs = pts.map((q) => q.x);
      const f0 = f(0);
      const f1 = f(1);
      const d = p.fif.d.slice();
      const moving = dFns.some(Boolean);
      for (let i = 0; i < n; i++) {
        const x = xAt(i, n, x0, x1);
        if (moving) for (let k = 0; k < d.length; k++) if (dFns[k]) d[k] = dFns[k](x);
        for (let q = 0; q < levels.length; q++) arrays[q][i] = fifCurveEval(f, xs, d, x, levels[q], f0, f1);
      }
    } else if (!dFns.some(Boolean)) {
      const maps = fifMaps(pts, p.fif.d);
      levels.forEach((L, q) => { const a = arrays[q]; for (let i = 0; i < n; i++) a[i] = fifEval(pts, maps, xAt(i, n, x0, x1), L); });
    } else {
      // the maps of the vertical factors at this x / 이 x에서의 수직 축척으로 만든 사상
      const d = p.fif.d.slice();
      for (let i = 0; i < n; i++) {
        const x = xAt(i, n, x0, x1);
        for (let k = 0; k < d.length; k++) if (dFns[k]) d[k] = dFns[k](x);
        const maps = fifMaps(pts, d);
        for (let q = 0; q < levels.length; q++) arrays[q][i] = fifEval(pts, maps, x, levels[q]);
      }
    }
    return { arrays, used: Math.max(...levels) + 1 };
  },
  theoryDimension: (p) => fifTheoryDimension(p.fif.points, p.fif.d),
});

registerFractalGenerator({
  id: 'fbm', kind: 'curve', section: 'fbm', short: 'fBm', norm: 'range',
  params: () => [{ id: 'fbm.H', min: 0.05, max: 0.95, step: 0.01 }],
  maxLevel: (p) => p.fbm.octaves - 1,
  sample(p, levels, n, x0, x1, at) {
    const maxLevel = Math.max(...levels);
    const Hfn = at('fbm.H');
    if (p.fbm.method === 'midpoint') {
      const all = fbmMidpointLevels(p.fbm.H, maxLevel + 1, p.seed, n, x0, x1, Hfn);
      return { arrays: levels.map((L) => all[L]), used: maxLevel + 1 };
    }
    // highest harmonic 2^(L+1) − 1 must fit the resolution / 최고 배음은 해상도 안에
    const spu = (n - 1) / Math.max(1e-9, x1 - x0);
    let usable = maxLevel + 1;
    while (usable > 1 && 2 ** usable > spu / 3) usable--;
    const all = Hfn ? fbmSpectralLevelsVar(Hfn, usable, p.seed, n, x0, x1) : fbmSpectralLevels(p.fbm.H, usable, p.seed, n, x0, x1);
    return { arrays: levels.map((L) => all[Math.min(L, usable - 1)]), used: usable };
  },
  theoryDimension: (p) => 2 - p.fbm.H,
  boxJMax: (p, used) => used + 1,
  analyse(p, yFull, used, n, analysis) { analysis.H = estimateHurst(yFull, [2, 4, 8, 16].map((k) => Math.max(1, Math.round((k * (n - 1)) / 2 ** (used + 2))))); },
  resolutionWarning: true,
});

registerFractalGenerator({
  id: 'weierstrass', kind: 'curve', section: 'weier', short: 'Weierstrass', norm: 'range',
  params: () => [{ id: 'weier.a', min: 0.05, max: 0.95, step: 0.01 }, { id: 'weier.b', min: 1.1, max: 9, step: 0.1 }],
  maxLevel: (p) => p.weier.terms - 1,
  sample(p, levels, n, x0, x1, at) {
    const maxLevel = Math.max(...levels);
    const spu = (n - 1) / Math.max(1e-9, x1 - x0);
    const aFn = at('weier.a');
    const bFn = p.weier.takagi ? null : at('weier.b'); // the Takagi sum has no b / 다카기 합에는 b가 없음
    if (!aFn && !bFn) {
      const usable = weierUsableTerms(maxLevel + 1, p.weier.b, p.weier.takagi, spu);
      const all = weierLevels(p.weier.a, p.weier.b, p.weier.takagi, usable, n, x0, x1);
      return { arrays: levels.map((L) => all[Math.min(L, usable - 1)]), used: usable };
    }
    const aArr = perSample(aFn, p.weier.a, n, x0, x1);
    const bArr = perSample(bFn, p.weier.b, n, x0, x1);
    let bMax = 0;
    for (const v of bArr) if (v > bMax) bMax = v;
    const usable = weierUsableTerms(maxLevel + 1, bMax, p.weier.takagi, spu); // the fastest b sets the limit / 가장 빠른 b가 한계
    const all = weierLevelsVar(aArr, bArr, p.weier.takagi, usable, n, x0, x1);
    return { arrays: levels.map((L) => all[Math.min(L, usable - 1)]), used: usable };
  },
  theoryDimension: (p) => weierTheoryDimension(p.weier.a, p.weier.b, p.weier.takagi),
  boxJMax: (p, used) => Math.ceil(Math.log2(Math.pow(p.weier.takagi ? 2 : p.weier.b, used))) + 1,
  resolutionWarning: true,
});

registerFractalGenerator({
  id: 'cantor', kind: 'curve', section: 'cantor', short: 'Cantor', norm: 'unit',
  params: () => [{ id: 'cantor.gap', min: 0.02, max: 0.9, step: 0.01 }],
  maxLevel: (p) => p.cantor.depth,
  sample(p, levels, n, x0, x1, at) {
    const gFn = at('cantor.gap');
    const arrays = levels.map((L) => {
      const a = new Float64Array(n);
      for (let i = 0; i < n; i++) { const x = xAt(i, n, x0, x1); a[i] = cantorF(x, p.cantor.div, gFn ? gFn(x) : p.cantor.gap, L); }
      return a;
    });
    return { arrays, used: Math.max(...levels) + 1 };
  },
  theoryDimension: () => 1,
});

// --------------------------------------------------------------------------
// Seed sum / 씨앗 합: y(x) = Σₖ aᵏ·g(bᵏx), g = any Curve Engine curve on [0, 1] made periodic
// --------------------------------------------------------------------------

const SEED_N = 4096;
const CURVE_DEFAULTS = createDefaultCurveParams();

/** The default seed: a skewed bump (up fast, down slowly). / 기본 씨앗: 기울어진 봉우리 */
const defaultSeedCurve = () => ({ engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y: 0, handles: [] }, { x: 0.3, y: 1, handles: [] }, { x: 1, y: 0.15, handles: [] }] });

/** g(u), u ∈ [0, 1], of a curve-engine object as a table of SEED_N + 1 values. / 곡선 엔진 객체의 g(u) 표 */
export function seedTable(curve) {
  const obj = { ...CURVE_DEFAULTS, engine: 'custom', reverse: false, inverse: false, ...(curve || {}) };
  const tab = new Float64Array(SEED_N + 1);
  for (let i = 0; i <= SEED_N; i++) {
    const y = evaluateCurveObjectY(obj, i / SEED_N, { regions: false });
    tab[i] = Number.isFinite(y) ? y : 0;
  }
  return tab;
}

/**
 * The seed made periodic. 'repeat': g runs once per unit of u and starts again (a jump where g(1) ≠ g(0)).
 * 'mirror': forward over one unit, backward over the next (period 2) — continuous for every g.
 * 씨앗의 주기화. repeat: 단위마다 처음부터 (g(1) ≠ g(0)이면 도약). mirror: 한 단위 앞으로, 다음 단위 뒤로 (주기 2) — 항상 연속.
 * @param {(v: number) => number} g  the seed on [0, 1]
 */
export function seedPeriodic(g, wrap) {
  if (wrap === 'repeat') return (u) => g(u - Math.floor(u));
  return (u) => { const w = u - 2 * Math.floor(u / 2); return g(w <= 1 ? w : 2 - w); };
}

/**
 * Cumulative partial sums Σₖ₌₀^L a(x)ᵏ·G(b(x)ᵏ·x), one Float64Array per level; G = the periodic seed.
 * aArr / bArr hold one value per sample (constant, or read from an envelope).
 * 누적 부분합 (레벨마다 배열 하나). aArr / bArr = 표본마다의 값.
 */
export function seedLevels(G, aArr, bArr, levels, n, x0 = 0, x1 = 1) {
  const acc = new Float64Array(n);
  const out = [];
  for (let k = 0; k < levels; k++) {
    for (let i = 0; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / (n - 1);
      acc[i] += Math.pow(aArr[i], k) * G(Math.pow(bArr[i], k) * x);
    }
    out.push(Float64Array.from(acc));
  }
  return out;
}

registerFractalGenerator({
  id: 'seedSum', kind: 'curve', section: 'seedSum', short: 'Seed', norm: 'range',
  defaults: () => ({ a: 0.6, b: 2, terms: 10, wrap: 'mirror', curve: defaultSeedCurve() }), // a·b > 1: a rough line (D ≈ 1.26) / 거친 선
  normalize(sec) {
    const c = sec.curve && typeof sec.curve === 'object' && typeof sec.curve.engine === 'string' && (sec.curve.engine !== 'custom' || (Array.isArray(sec.curve.customPoints) && sec.curve.customPoints.length >= 2)) ? sec.curve : defaultSeedCurve();
    return {
      a: clamp(num(sec.a, 0.6), 0.05, 0.95),
      b: clamp(num(sec.b, 2), 1.1, 9),
      terms: Math.round(clamp(num(sec.terms, 10), 1, 24)),
      wrap: pick(sec.wrap, SEED_WRAPS, 'mirror'),
      curve: c,
    };
  },
  params: () => [{ id: 'seedSum.a', min: 0.05, max: 0.95, step: 0.01 }, { id: 'seedSum.b', min: 1.1, max: 9, step: 0.1 }],
  maxLevel: (p) => p.seedSum.terms - 1,
  sample(p, levels, n, x0, x1, at) {
    const maxLevel = Math.max(...levels);
    const spu = (n - 1) / Math.max(1e-9, x1 - x0);
    const aArr = perSample(at('seedSum.a'), p.seedSum.a, n, x0, x1);
    const bArr = perSample(at('seedSum.b'), p.seedSum.b, n, x0, x1);
    let bMax = 0;
    for (const v of bArr) if (v > bMax) bMax = v;
    const usable = weierUsableTerms(maxLevel + 1, bMax, false, spu); // the finest copy of g still has ≥ 3 samples per unit / 가장 가는 사본도 단위당 3표본 이상
    const tab = seedTable(p.seedSum.curve);
    const g = (v) => { const s = v * SEED_N; const i = Math.min(SEED_N - 1, Math.floor(s)); return tab[i] + (tab[i + 1] - tab[i]) * (s - i); };
    const all = seedLevels(seedPeriodic(g, p.seedSum.wrap), aArr, bArr, usable, n, x0, x1);
    return { arrays: levels.map((L) => all[Math.min(L, usable - 1)]), used: usable };
  },
  // the Weierstrass-type value: holds for a typical seed that is not flat / 바이어슈트라스형 값: 평평하지 않은 보통의 씨앗에서 성립
  theoryDimension: (p) => weierTheoryDimension(p.seedSum.a, p.seedSum.b, false),
  boxJMax: (p, used) => Math.ceil(Math.log2(Math.pow(p.seedSum.b, used))) + 1,
  resolutionWarning: true,
});

registerFractalGenerator({
  id: 'lsystem', kind: 'voices', section: 'lsys', short: 'L-system', usesRange: true, // lo / hi reflect the turtle / 음역이 거북이를 반사
  // the turn and the step follow envelopes over the piece (read at the turtle's time) / 회전·보폭은 곡 시간의 엔벨로프를 따름
  params: () => [{ id: 'lsys.angleSemitones', min: -12, max: 12, step: 0.5 }, { id: 'lsys.stepSec', min: 0.02, max: 2, step: 0.01, unit: 's' }],
  bake(p, { info, voices, analysis, rate0, finishMidi, at }) {
    const L = p.lsys;
    const ex = expandLSystem(L.axiom, L.rules, L.iterations);
    info.stringLength = ex.str.length;
    info.iterationsDone = ex.iterationsDone;
    info.balanced = bracketsBalanced(ex.str);
    if (ex.truncated) info.warnings.push({ key: 'fractal.warn.lsysLength', args: [ex.iterationsDone, MAX_LSYS_LENGTH] });
    if (!info.balanced) info.warnings.push({ key: 'fractal.warn.brackets', args: [] });
    const cap = p.voicesMax;
    const onTime = (id) => { const f = at?.(id); return f ? (tt) => f(tt / p.length) : null; }; // x = seconds / length / x = 초 / 길이
    const tur = interpretLSystem(ex.str, { stepSec: L.stepSec, angle: L.angleSemitones, glide: L.glide, startNote: L.startNote, lo: p.lo, hi: p.hi, cap,
      at: { step: onTime('lsys.stepSec'), angle: onTime('lsys.angleSemitones'), lo: onTime('map.lo'), hi: onTime('map.hi') } });
    info.branches = tur.branches;
    info.voiceCount = tur.voiceCount;
    if (tur.voiceCount > cap) info.warnings.push({ key: tur.voiceCount > MAX_FRACTAL_VOICES ? 'fractal.warn.lsysVoices64' : 'fractal.warn.lsysVoices', args: [tur.voiceCount, cap] });
    const sounding = tur.voices.filter((v) => v.forward > 0);
    info.sounding = sounding.length;
    const totalDur = sounding.reduce((s, v) => s + (v.pts[v.pts.length - 1].t - v.pts[0].t), 0);
    const rate = Math.min(rate0, MAX_TOTAL_SAMPLES / Math.max(1, totalDur));
    info.rate = rate;
    sounding.forEach((v, i) => {
      const startSec = v.pts[0].t;
      const rs = resamplePolyline(v.pts, rate, startSec);
      const fin = finishMidi(rs.midi, p);
      voices.push({ name: i === 0 ? 'Trunk' : `B${i}`, level: v.depth, color: levelColor(Math.min(v.depth, 6), 7), startSec, durSec: rs.dur, rate: (rs.midi.length - 1) / Math.max(1e-9, rs.dur), ...fin, gainRate: rate });
    });
    if (voices[0]) analysis.D = boxCountDimension(voices[0].midi).D;
    return { branchPoints: tur.branchPoints };
  },
});

registerFractalGenerator({
  id: 'canon', kind: 'voices', section: 'canon', short: 'Canon',
  // every continuous setting follows an envelope over the piece (read at each note's start) / 연속 설정 모두 곡 시간 엔벨로프 (음 시작에서 읽음)
  params: () => [
    { id: 'canon.ratio', min: 0.2, max: 0.95, step: 0.01 },
    { id: 'canon.baseNote', min: 24, max: 100, step: 1, unit: 'MIDI' },
    { id: 'canon.stepSemitones', min: 0.1, max: 12, step: 0.1, unit: 'st' },
    { id: 'canon.noteSec', min: 0.05, max: 8, step: 0.05, unit: 's' },
    { id: 'canon.layerTranspose', min: -24, max: 24, step: 1, unit: 'st' },
  ],
  bake(p, { info, voices, analysis, rate0, finishMidi, at }) {
    const onTime = (id) => { const f = at?.(id); return f ? (tt) => f(tt / p.length) : null; };
    const layers = buildCanonLayers(p.canon, p.length, { ratio: onTime('canon.ratio'), baseNote: onTime('canon.baseNote'), step: onTime('canon.stepSemitones'), noteSec: onTime('canon.noteSec'), transpose: onTime('canon.layerTranspose') }).slice(0, p.voicesMax);
    info.layers = layers.length;
    const rate = Math.min(rate0, MAX_TOTAL_SAMPLES / Math.max(1, layers.length * p.length));
    info.rate = rate;
    layers.forEach((ly, i) => {
      const rs = resamplePolyline(ly.pts, rate, 0);
      const fin = finishMidi(rs.midi, p);
      voices.push({ name: `Layer ${i + 1}`, level: i, color: levelColor(i, layers.length), startSec: 0, durSec: rs.dur, rate: (rs.midi.length - 1) / Math.max(1e-9, rs.dur), notes: ly.notes, noteSec: ly.noteSec, ...fin, gainRate: rate });
    });
    if (voices[0]) analysis.D = boxCountDimension(voices[0].midi).D;
    return {};
  },
});

// --------------------------------------------------------------------------
// Parameter envelopes / 파라미터 엔벨로프
// --------------------------------------------------------------------------

// Mapping and level: 'map.lo' / 'map.hi' are the pitch range of the curve generators, 'gain.level' the level.
// 사상과 레벨: 'map.lo' / 'map.hi' = 곡선 생성기의 음역, 'gain.level' = 레벨
const MAP_DEFS = Object.freeze([
  Object.freeze({ id: 'map.lo', group: 'map', path: ['lo'], min: 12, max: 115, step: 1, unit: 'MIDI' }),
  Object.freeze({ id: 'map.hi', group: 'map', path: ['hi'], min: 13, max: 120, step: 1, unit: 'MIDI' }),
]);
const GAIN_DEF = Object.freeze({ id: 'gain.level', group: 'gain', path: ['gain', 'level'], min: 0, max: 1.5, step: 0.01, unit: '' });

const withPath = (d) => ({ group: 'gen', unit: '', path: d.id.split('.'), ...d });
/**
 * Limits the ×15 range (core/wide-range.js) never crosses: values a parameter cannot take.
 * ×15 범위에서도 넘지 않는 한계: 파라미터가 가질 수 없는 값.
 */
const FRACTAL_HARD = Object.freeze({
  'cantor.gap': [0.001, 0.999], 'lsys.stepSec': [0.005, Infinity], 'canon.noteSec': [0.01, Infinity], 'canon.ratio': [0.01, Infinity],
  'map.lo': [0, 140], 'map.hi': [1, 141], 'gain.level': [0, Infinity],
});
/** A definition with its ×15 range when p.wide[id] is on. / p.wide[id]이면 ×15 범위의 정의 */
const widen = (p) => (d) => widenDef(FRACTAL_HARD[d.id] ? { ...d, hard: FRACTAL_HARD[d.id] } : d, isWide(p, d.id));

/**
 * The parameters of the document that can follow an envelope now: the generator's own, the pitch range (curve
 * generators) and the level. Each: { id, group: 'gen' | 'map' | 'gain', path, min, max, step, unit }.
 * 지금 엔벨로프를 따를 수 있는 파라미터: 생성기 자체, 음역(곡선 생성기), 레벨.
 */
export function fractalEnvDefs(p) {
  const g = FRACTAL_GENERATORS.get(p.mode);
  if (!g) return [widen(p)(GAIN_DEF)];
  return [...g.params(p).map(withPath), ...(g.kind === 'curve' || g.usesRange ? MAP_DEFS : []), GAIN_DEF].map(widen(p));
}

/** Every definition a stored lane may belong to (all generators, not only the chosen one). / 저장된 레인이 속할 수 있는 모든 정의 */
function allEnvDefs(p) {
  const out = [];
  for (const g of FRACTAL_GENERATORS.values()) out.push(...g.params(p).map(withPath));
  out.push(...MAP_DEFS, GAIN_DEF);
  return out.map(widen(p));
}

export const findFractalEnvDef = (p, id) => fractalEnvDefs(p).find((d) => d.id === id) || null;

/** The fixed value of a parameter (the slider). / 파라미터의 고정 값 (슬라이더) */
export function fractalParamValue(p, def) {
  let v = p;
  for (const k of def.path) v = v?.[k];
  return Number(v);
}
function setParamValue(p, def, value) {
  let o = p;
  for (let i = 0; i < def.path.length - 1; i++) o = o[def.path[i]];
  o[def.path[def.path.length - 1]] = value;
}

/** A new lane that holds the parameter's value (switching it on changes nothing yet). / 값을 그대로 유지하는 새 레인 */
export const createFractalEnvLane = (p, def) => createEnvLane(def, fractalParamValue(p, def));

/**
 * What moves over the line. → { ids, key, at(id) → null | (x ∈ [0, 1]) => value, level(endSec) → null | (sec) => level }
 * `key` (JSON, or null when nothing moves) goes into the bake signature.
 * 선을 따라 움직이는 것. key는 베이킹 시그니처에 들어감.
 */
export function fractalMotion(p) {
  const lanes = fractalEnvDefs(p).filter((d) => p.env?.[d.id]?.on).map((d) => [d, p.env[d.id]]);
  const fns = new Map();
  const at = (id) => {
    if (fns.has(id)) return fns.get(id);
    const hit = lanes.find(([d]) => d.id === id && d.group !== 'gain');
    let fn = null;
    if (hit) {
      const [def, lane] = hit;
      const f = compileLane(lane, [0, p.length]); // x of the lane = seconds along the line / 레인의 x = 선을 따른 초
      fn = (x) => clamp(f(clamp(x, 0, 1) * p.length), def.min, def.max);
    }
    fns.set(id, fn);
    return fn;
  };
  const gainLane = lanes.find(([d]) => d.group === 'gain');
  const level = (endSec) => {
    if (!gainLane) return null;
    const f = compileLane(gainLane[1], [0, Math.max(1e-6, endSec)]); // x = time of the piece / x = 곡 시간
    const gd = gainLane[0]; // GAIN_DEF, ×15 when ticked / 체크하면 ×15
    return (sec) => clamp(f(sec), gd.min, gd.max);
  };
  return { ids: lanes.map(([d]) => d.id), key: lanes.length ? JSON.stringify(lanes.map(([d, l]) => [d.id, l])) : null, at, level };
}

/**
 * The document with every moving shape / range parameter set to its value at x ∈ [0, 1] of the line (the level
 * envelope runs on piece time and is not applied). Returns `p` itself when nothing moves.
 * 선의 x에서의 값으로 채운 문서 (레벨 엔벨로프는 곡 시간이라 제외). 움직이는 것이 없으면 p 그대로.
 */
export function fractalParamsAt(p, x, motion = fractalMotion(p)) {
  const defs = fractalEnvDefs(p).filter((d) => d.group !== 'gain' && motion.ids.includes(d.id));
  if (!defs.length) return p;
  const g = FRACTAL_GENERATORS.get(p.mode);
  const q = { ...p, [g.section]: deepClone(p[g.section]) };
  for (const d of defs) setParamValue(q, d, motion.at(d.id)(x));
  return q;
}

// --------------------------------------------------------------------------
// Curve sampling (shared by bake and the zoom lens) / 곡선 샘플링 (베이킹·줌 렌즈 공용)
// --------------------------------------------------------------------------

/**
 * Raw curve values (before normalisation) of `levels` over x ∈ [x0, x1], n samples each. The generator caps its
 * detail to what the resolution can show; moving parameters are read at each x.
 * @returns {{ arrays: Float64Array[], used: number }}
 */
export function sampleCurveLevels(p, levels, n, x0 = 0, x1 = 1, motion = fractalMotion(p)) {
  const g = FRACTAL_GENERATORS.get(p.mode);
  if (!g || g.kind !== 'curve') throw new TypeError(`sampleCurveLevels: "${p.mode}" is not a curve generator`);
  return g.sample(p, levels, n, x0, x1, motion.at);
}

/**
 * Pitch of normalised curve values: (i, y) → MIDI for sample i of n over x ∈ [x0, x1] — lo + y·(hi − lo), with the
 * range read at each x when it follows an envelope. / 정규화 값 → 음고 (음역이 엔벨로프를 따르면 x마다 읽음)
 */
export function curveMidiMapper(p, n, x0 = 0, x1 = 1, motion = fractalMotion(p)) {
  const loFn = motion.at('map.lo');
  const hiFn = motion.at('map.hi');
  if (!loFn && !hiFn) return (i, y) => p.lo + y * (p.hi - p.lo);
  const lo = perSample(loFn, p.lo, n, x0, x1);
  const hi = perSample(hiFn, p.hi, n, x0, x1);
  return (i, y) => lo[i] + y * (hi[i] - lo[i]);
}

// --------------------------------------------------------------------------
// Bake / 베이킹
// --------------------------------------------------------------------------

/** Every field that changes what is baked (timbre and bake tolerance excluded). / 베이킹 시그니처 */
export function fractalSignature(p) {
  const g = FRACTAL_GENERATORS.get(p.mode);
  const base = [p.mode, p.seed, p.length, p.lo, p.hi, p.quantize, p.edo, p.scale, p.scaleRoot, g ? p[g.section] : null, g?.kind === 'curve' ? p.refine : null, p.gain, p.voicesMax, p.bake.bakeRate];
  const mk = fractalMotion(p).key;
  if (mk) base.push(mk); // nothing moving → the signature of before / 움직이는 것이 없으면 이전과 같은 시그니처
  return JSON.stringify(base);
}

function resamplePolyline(pts, rate, startT) {
  const endT = pts[pts.length - 1].t;
  const dur = Math.max(0, endT - startT);
  const n = Math.max(2, Math.round(dur * rate) + 1);
  const out = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const tt = startT + (dur * i) / (n - 1);
    while (j < pts.length - 2 && pts[j + 1].t < tt) j++;
    const a = pts[j];
    const b = pts[Math.min(pts.length - 1, j + 1)];
    const span = b.t - a.t;
    out[i] = span > 1e-12 ? a.m + clamp((tt - a.t) / span, 0, 1) * (b.m - a.m) : b.m;
  }
  return { midi: out, dur };
}

/** Gain array of a voice. `levelAt(i)` (optional) = the level at sample i when it follows an envelope. */
function buildGain(midi, rate, g, levelAt = null) {
  const n = midi.length;
  const out = new Float32Array(n);
  if (g.source !== 'slope' || n < 3) {
    if (levelAt) for (let i = 0; i < n; i++) out[i] = levelAt(i);
    else out.fill(g.level);
    return out;
  }
  const sl = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) sl[i] = Math.abs(midi[i + 1] - midi[i - 1]) * 0.5 * rate;
  sl[0] = sl[1];
  sl[n - 1] = sl[n - 2];
  const sorted = Float64Array.from(sl).sort();
  const ref = Math.max(1e-6, sorted[Math.floor(0.95 * (n - 1))]);
  const win = Math.max(1, Math.round(rate * 0.04)); // 40 ms smoothing / 평활
  let acc = 0;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { acc += Math.min(1, sl[i] / ref); pre[i + 1] = acc; }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - win);
    const b = Math.min(n, i + win + 1);
    const s = (pre[b] - pre[a]) / (b - a);
    out[i] = (levelAt ? levelAt(i) : g.level) * (1 - g.slopeAmount + g.slopeAmount * s);
  }
  return out;
}

let bakeCount = 0;
const cache = new Map(); // sig → result (LRU, 6 entries)

export const getFractalBakeCount = () => bakeCount;

/**
 * Bake the document into playable voices (memoised by signature).
 * 문서를 재생 가능한 보이스로 베이킹 (시그니처 캐시).
 * @returns {{ sig, mode, voices: Array<{name, level, color, startSec, durSec, rate, midi: Float32Array, gain: Float32Array, y?: Float64Array, minMidi, maxMidi}>,
 *            endSec, info: object, analysis: { D, Dtheory, DtheoryRange?, H? }, branchPoints: Array }}
 */
export function bakeFractal(raw) {
  const p = normalizeFractalParams(raw);
  const sig = fractalSignature(p);
  const hit = cache.get(sig);
  if (hit) {
    cache.delete(sig);
    cache.set(sig, hit);
    return hit;
  }
  bakeCount++;
  const res = computeBake(p, sig);
  cache.set(sig, res);
  while (cache.size > 6) cache.delete(cache.keys().next().value);
  return res;
}

function finishMidi(arr, p) {
  const out = new Float32Array(arr.length);
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const m = clamp(quantizeMidi(arr[i], p.quantize, p.scale, p.scaleRoot, p.edo), 0, 127);
    out[i] = m;
    if (m < mn) mn = m;
    if (m > mx) mx = m;
  }
  return { midi: out, minMidi: mn, maxMidi: mx };
}

function computeBake(p, sig) {
  const info = { warnings: [], rate: p.bake.bakeRate };
  const voices = [];
  let branchPoints = [];
  const analysis = { D: NaN, Dtheory: null };
  const rate0 = p.bake.bakeRate;
  const gen = FRACTAL_GENERATORS.get(p.mode);
  const motion = fractalMotion(p);
  info.moving = motion.ids;

  if (gen.kind === 'curve') {
    const levels = activeLevels(p);
    const maxL = maxLevelFor(p);
    const totalDur = levels.length * p.length;
    const rate = Math.min(rate0, MAX_TOTAL_SAMPLES / Math.max(1, totalDur), (MAX_VOICE_SAMPLES - 1) / p.length);
    const n = Math.max(64, Math.round(p.length * rate) + 1);
    info.rate = (n - 1) / p.length;
    // the full-detail curve sets the shared normalisation / 전체 세부 곡선으로 공통 정규화
    const want = [...new Set([...levels, maxL])].sort((a, b) => a - b);
    const { arrays, used } = sampleCurveLevels(p, want, n, 0, 1, motion);
    const full = arrays[want.indexOf(maxL)];
    let lo = 0;
    let hi = 1;
    if (gen.norm === 'range') {
      lo = Infinity; hi = -Infinity;
      for (const v of full) { if (v < lo) lo = v; if (v > hi) hi = v; }
      if (!(hi > lo)) { lo -= 0.5; hi += 0.5; }
    }
    info.norm = { lo, hi };
    info.levelsUsed = used;
    info.maxLevel = maxL;
    if (gen.resolutionWarning && used < maxL + 1) info.warnings.push({ key: 'fractal.warn.resolution', args: [used, maxL + 1] });
    const toMidi = curveMidiMapper(p, n, 0, 1, motion);
    levels.forEach((L, idx) => {
      const raw = arrays[want.indexOf(L)];
      const y = new Float64Array(n);
      const mm = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        y[i] = (raw[i] - lo) / (hi - lo);
        mm[i] = toMidi(i, y[i]);
      }
      const fin = finishMidi(mm, p);
      const refine = p.refine.enabled;
      voices.push({
        name: refine ? `L${L}` : gen.short,
        level: L,
        color: refine ? levelColor(idx, levels.length) : VOICE_PALETTE[0],
        startSec: refine ? idx * p.refine.staggerSec : 0,
        durSec: p.length,
        rate: info.rate,
        y,
        ...fin,
        gainRate: info.rate,
      });
    });
    const yFull = new Float64Array(n);
    for (let i = 0; i < n; i++) yFull[i] = (full[i] - lo) / (hi - lo);
    const jMax = gen.boxJMax ? gen.boxJMax(p, used) : null;
    analysis.D = boxCountDimension(yFull, { jMax: jMax ? Math.max(4, jMax) : null }).D;
    gen.analyse?.(p, yFull, used, n, analysis);
    analysis.Dtheory = gen.theoryDimension(p);
    // moving shape parameters: the dimension is a value per place — lowest … highest over the line
    // 움직이는 모양 파라미터: 차원은 자리마다의 값 — 선 전체에서 최저 … 최고
    if (analysis.Dtheory != null && fractalEnvDefs(p).some((d) => d.group === 'gen' && motion.ids.includes(d.id))) {
      let dLo = Infinity;
      let dHi = -Infinity;
      for (let k = 0; k <= 32; k++) { const D = gen.theoryDimension(fractalParamsAt(p, k / 32, motion)); if (D < dLo) dLo = D; if (D > dHi) dHi = D; }
      analysis.DtheoryRange = [dLo, dHi];
    }
  } else {
    branchPoints = gen.bake(p, { info, voices, analysis, rate0, finishMidi, at: motion.at }).branchPoints || [];
  }

  const endSec = voices.reduce((m, v) => Math.max(m, v.startSec + v.durSec), 0);
  const levelFn = motion.level(endSec);
  for (const v of voices) {
    v.gain = buildGain(v.midi, v.gainRate, p.gain, levelFn ? (i) => levelFn(v.startSec + i / v.rate) : null);
    delete v.gainRate;
    const hz = new Float32Array(v.midi.length);
    for (let i = 0; i < hz.length; i++) hz[i] = 440 * Math.pow(2, (v.midi[i] - 69) / 12);
    v.hz = hz;
  }
  const maxConcurrent = maxOverlap(voices);
  let gainMax = 0;
  for (const v of voices) for (let i = 0; i < v.gain.length; i++) if (v.gain[i] > gainMax) gainMax = v.gain[i];
  return Object.freeze({ sig, mode: p.mode, voices, endSec, info, analysis, branchPoints, maxConcurrent, gainMax });
}

/**
 * Tempo Manager (pitch-preserving): the same bake read `rate`× faster. Every voice's start,
 * length and sample spacing are divided by the rate; the Hz / gain arrays are shared, not copied,
 * so pitch and shape stay exactly the same. `timeScale` lets the player keep per-voice vibrato /
 * tremolo on document time. Rate 1 returns the bake itself.
 * 템포 매니저 (음고 유지): 같은 베이크를 rate배 빠르게 읽기 — 시간만 1/rate, Hz·게인 배열은 공유.
 */
export function retimeFractalBake(bake, rate) {
  const r = Number.isFinite(rate) && rate > 0 ? rate : 1;
  if (Math.abs(r - 1) < 1e-9) return bake;
  return Object.freeze({
    ...bake,
    sig: `${bake.sig}@x${Math.round(r * 1e6) / 1e6}`,
    endSec: bake.endSec / r,
    timeScale: r,
    voices: bake.voices.map((v) => ({ ...v, startSec: v.startSec / r, durSec: v.durSec / r, rate: v.rate * r, timeScale: r })),
  });
}

/** Largest number of simultaneously sounding voices. / 최대 동시 발음 수 */
export function maxOverlap(voices) {
  const ev = [];
  for (const v of voices) { ev.push([v.startSec, 1]); ev.push([v.startSec + v.durSec, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let c = 0;
  let m = 0;
  for (const [, d] of ev) { c += d; if (c > m) m = c; }
  return Math.max(1, m);
}

// --------------------------------------------------------------------------
// Bake → Glissando conversion helpers / 글리산도 변환 헬퍼
// --------------------------------------------------------------------------

/**
 * Reduce a baked voice to ≤ maxPts meaningful extrema with RDP (epsilon grows until it fits),
 * so the adaptive spline fit stays within the 64-anchor budget.
 * RDP로 의미 있는 극값만 남겨(점 수 ≤ maxPts) 64 앵커 예산 안에서 근사.
 * @returns {{ pts: Array<{x,y}>, epsilon: number, m0: number, m1: number }}
 */
export function simplifyVoiceForBake(v, tolerance = 0.004, maxPts = 48) {
  const n = v.midi.length;
  const m0 = v.minMidi;
  const m1 = v.maxMidi > m0 + 1e-6 ? v.maxMidi : m0 + 1;
  const raw = new Array(n);
  for (let i = 0; i < n; i++) raw[i] = { x: i / (n - 1), y: (v.midi[i] - m0) / (m1 - m0) };
  let eps = tolerance;
  let pts = rdpSimplify(raw, eps);
  for (let guard = 0; pts.length > maxPts && guard < 40; guard++) {
    eps *= 1.35;
    pts = rdpSimplify(raw, eps);
  }
  return { pts: pts.map((q) => ({ x: roundTo(q.x, 6), y: roundTo(q.y, 6) })), epsilon: eps, m0, m1 };
}
