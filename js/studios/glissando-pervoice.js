/**
 * Flexatone — studios/glissando-pervoice.js
 * Layer 2 (studios, pure): per-voice settings of the Glissando generator (Advanced · per voice).
 * 계층 2 (studios, 순수): 글리산도 생성기의 보이스별 설정 (고급 · 보이스별).
 *
 * A generator setting is normally one number for every voice (Stagger 0.5 s → every entry 0.5 s after the one before).
 * Here each such setting may instead get its own value per voice, or per gap between neighbouring voices:
 *   uniform   the generator slider, as before (default)
 *   list      typed values "0.5 0.4 0.3" — A→B 0.5, B→C 0.4, C→D 0.3, the last one repeats
 *   env       a drawn envelope over the voices (x = first … last voice / gap, y = min … max)
 *   curve     a curve-engine function over the voices (the shared engine list + operators), y = min … max
 * Targets: stagger (time between entries, per gap), interval (pitch between neighbours, per gap),
 * duration, level (dB) and detune (cents) per voice.
 * 생성기 설정은 보통 모든 보이스에 하나의 값. 여기서는 보이스별(또는 이웃 보이스 사이 간격별)로 다른 값을 줄 수 있음:
 * 균등(기본) · 목록 · 엔벨로프 · 곡선 엔진. 대상 = 시차 · 음 간격(간격별), 길이 · 레벨 · 디튠(보이스별).
 *
 * Lane (params.perVoice[target]) / 레인:
 *   { mode: 'uniform'|'list'|'env'|'curve', list: string, min: number, max: number, scale: 'lin'|'log',
 *     env: { engine: 'custom', customPoints }, fn: curve-engine object }
 * Every mode keeps its own data, so switching back and forth loses nothing. / 모드마다 자료를 따로 보관
 *
 * Imports: core/*, modules/curve-engine.js.
 */

import { clamp, roundTo, deepClone, evalPiecewiseBezierPoints, normalizeSplinePoints } from '../core/math-utils.js';
import { createDefaultCurveConfig, createDefaultCurveParams } from '../core/state.js';
import { evaluateCurveObjectY } from '../modules/curve-engine.js';

const CURVE_DEFAULTS = Object.freeze(createDefaultCurveParams());

export const PER_VOICE_MODES = Object.freeze(['uniform', 'list', 'env', 'curve']);

/** per: 'gap' = one value between each pair of neighbours (n − 1), 'voice' = one per voice. lo / hi = hard limits. */
export const PER_VOICE_TARGETS = Object.freeze({
  stagger: Object.freeze({ per: 'gap', unit: 's', lo: -30, hi: 30, step: 0.01 }),
  interval: Object.freeze({ per: 'gap', unit: 'st', lo: -48, hi: 48, step: 0.01 }),
  duration: Object.freeze({ per: 'voice', unit: 's', lo: 0.05, hi: 300, step: 0.01 }),
  level: Object.freeze({ per: 'voice', unit: 'dB', lo: -60, hi: 12, step: 0.1 }),
  detune: Object.freeze({ per: 'voice', unit: 'ct', lo: -100, hi: 100, step: 0.1 }),
});
export const PER_VOICE_KEYS = Object.freeze(Object.keys(PER_VOICE_TARGETS));

/**
 * A target is named by its key in PER_VOICE_TARGETS, or given as its own definition { per, unit, lo, hi, step,
 * seed?: { min, max, scale? } } — so another studio uses the same lanes with its own targets (Tempo: tempo-voiceset.js).
 * 대상은 PER_VOICE_TARGETS의 키, 또는 자체 정의 객체 — 다른 스튜디오가 같은 레인을 자기 대상으로 씀.
 */
const defOf = (key) => (key && typeof key === 'object' ? key : PER_VOICE_TARGETS[key]);

/** Numbers of a typed list ("0.5 0.4, 0.3"); words that are not numbers are skipped. / 목록 숫자 */
export function parseValueList(text) {
  return String(text ?? '').split(/[\s,;]+/).filter((s) => s !== '').map(Number).filter(Number.isFinite);
}

/** y 0 … 1 → value in the lane's range (lin or log). / 0 … 1 → 범위 안의 값 */
export function laneValueOf(lane, y) {
  const lo = Number(lane.min);
  const hi = Number(lane.max);
  if (lane.scale === 'log' && lo > 0 && hi > 0) return lo * Math.pow(hi / lo, y);
  return lo + (hi - lo) * y;
}

/** value → y 0 … 1 (inverse of laneValueOf). / 값 → 0 … 1 */
export function laneYOf(lane, v) {
  const lo = Number(lane.min);
  const hi = Number(lane.max);
  if (lane.scale === 'log' && lo > 0 && hi > 0 && v > 0) return Math.log(v / lo) / Math.log(hi / lo);
  return hi === lo ? 0.5 : (v - lo) / (hi - lo);
}

/** A flat point envelope at y. / 평평한 점 엔벨로프 */
const flatEnv = (y) => ({ engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y, handles: [] }, { x: 1, y, handles: [] }] });

/**
 * A fresh lane for a target, made so that turning it on changes nothing yet: the list repeats the uniform value
 * and the envelope is flat at it. / 켜도 아직 아무것도 바뀌지 않게 만든 새 레인 (목록 = 균등값 반복, 엔벨로프 = 균등값에서 평평)
 * @param {string} key target / 대상
 * @param {number} uniform the value the generator slider gives now / 지금 슬라이더가 주는 값
 * @param {number} count values (gaps or voices) / 값 개수
 */
export function seedLane(key, uniform, count) {
  const def = defOf(key);
  const u = Number.isFinite(uniform) ? uniform : 0;
  let min = 0;
  let max = Math.max(1, roundTo(2 * Math.abs(u), 3));
  if (key === 'interval' || key === 'stagger') { min = Math.min(0, roundTo(2 * u, 3)); max = Math.max(1, roundTo(2 * u, 3)); }
  if (key === 'duration') { min = def.lo; max = Math.max(1, roundTo(2 * u, 3)); }
  if (key === 'level') { min = -24; max = 6; }
  if (key === 'detune') { min = -50; max = 50; }
  if (def.seed) { min = def.seed.min; max = def.seed.max; }
  const lane = { mode: 'uniform', list: Array.from({ length: Math.max(1, count) }, () => roundTo(u, 3)).join(' '), min, max, scale: def.seed?.scale === 'log' ? 'log' : 'lin', env: null, fn: null };
  lane.env = flatEnv(roundTo(clamp(laneYOf(lane, u), 0, 1), 8));
  lane.fn = createDefaultCurveConfig('harmonic');
  return lane;
}

/** Clean a stored lane (bad fields → defaults). / 저장된 레인 정리 */
export function normalizeLane(key, raw) {
  const def = defOf(key);
  if (!def || !raw || typeof raw !== 'object') return null;
  const base = seedLane(key, def.seed ? def.seed.min : key === 'level' || key === 'detune' ? 0 : 1, 1);
  const num = (v, d) => (Number.isFinite(Number(v)) ? clamp(Number(v), def.lo, def.hi) : d);
  const lane = {
    mode: PER_VOICE_MODES.includes(raw.mode) ? raw.mode : 'uniform',
    list: typeof raw.list === 'string' ? raw.list : base.list,
    min: num(raw.min, base.min),
    max: num(raw.max, base.max),
    scale: raw.scale === 'log' ? 'log' : 'lin',
    env: raw.env && raw.env.engine && raw.env.engine !== 'custom' ? deepClone(raw.env) // an engine given in the Curve Engine / 곡선 엔진에서 준 엔진
      : raw.env && Array.isArray(raw.env.customPoints) && raw.env.customPoints.length >= 2 ? { engine: 'custom', reverse: false, inverse: false, customPoints: normalizeSplinePoints(deepClone(raw.env.customPoints)) } : base.env,
    fn: raw.fn && typeof raw.fn === 'object' && raw.fn.engine ? { ...createDefaultCurveConfig(raw.fn.engine), ...deepClone(raw.fn) } : base.fn,
  };
  return lane;
}

/** Is the lane active (anything but uniform)? / 레인이 켜져 있나 */
export const laneActive = (lane) => !!lane && PER_VOICE_MODES.includes(lane.mode) && lane.mode !== 'uniform';

/** y 0 … 1 of an envelope / curve lane at x. / 엔벨로프 · 곡선 레인의 y */
function laneY(lane, x) {
  if (lane.mode === 'env') {
    // drawn points, or an engine picked for the envelope in the Curve Engine (ui/curve-target.js) / 그린 점, 또는 곡선 엔진에서 고른 엔진
    const pts = lane.env?.customPoints;
    if (lane.env && lane.env.engine && lane.env.engine !== 'custom') return evaluateCurveObjectY({ ...CURVE_DEFAULTS, ...lane.env }, x);
    return Array.isArray(pts) && pts.length >= 2 ? evalPiecewiseBezierPoints(pts, x) : 0.5;
  }
  return evaluateCurveObjectY(lane.fn, x);
}

/**
 * The values of a target for `count` places (gaps or voices). Uniform (or no lane) → `uniform` everywhere.
 * x of place k = k / (count − 1) (0 for a single place), so the envelope's start is the first gap / voice and
 * its end the last. Results stay inside the target's hard limits.
 * 대상의 값 count개. 균등이면 모두 uniform. 자리 k의 x = k / (count − 1). 결과는 대상의 한계 안.
 * @returns {number[]}
 */
export function resolvePerVoice(key, lane, count, uniform) {
  const n = Math.max(0, Math.round(count));
  const def = defOf(key);
  if (!def || !laneActive(lane)) return Array.from({ length: n }, () => uniform);
  if (lane.mode === 'list') {
    const vals = parseValueList(lane.list);
    if (!vals.length) return Array.from({ length: n }, () => uniform);
    return Array.from({ length: n }, (_, k) => clamp(vals[Math.min(k, vals.length - 1)], def.lo, def.hi));
  }
  return Array.from({ length: n }, (_, k) => {
    const x = n <= 1 ? 0 : k / (n - 1);
    let y = laneY(lane, x);
    if (!Number.isFinite(y)) y = 0;
    return roundTo(clamp(laneValueOf(lane, y), def.lo, def.hi), 6);
  });
}

/** Running sums of gaps: [0, g0, g0 + g1, …] (n entries). / 간격의 누적 합 */
export function cumulate(gaps, n) {
  const out = [0];
  for (let k = 1; k < n; k++) out.push(out[k - 1] + (Number(gaps[k - 1]) || 0));
  return out.slice(0, Math.max(0, n));
}

/** Voice letters A, B, … Z, then numbers. / 보이스 글자 */
export const voiceLetter = (i, n = 26) => (n <= 26 ? String.fromCharCode(65 + i) : String(i + 1));
