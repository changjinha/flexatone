/**
 * Flexatone — core/tremolo-config.js
 * Layer 0 (core): the tremolo configuration object shared by every studio (pure data, no DOM/audio).
 * 계층 0 (core): 모든 스튜디오가 공유하는 트레몰로 설정 객체 (순수 데이터).
 *
 * A tremolo is a periodic amplitude modulation g(t) ∈ [1 − depth, 1]; it never boosts, so it can
 * not clip. The evaluator lives in modules/tremolo.js. Voices carry it as `voice.tremolo`;
 * other studios can store the same object in their own params.
 * 트레몰로는 g(t) ∈ [1 − depth, 1]인 주기적 진폭 변조이며 증폭하지 않으므로 클리핑이 없습니다.
 * 평가기는 modules/tremolo.js에 있고, 보이스는 `voice.tremolo`로 보관합니다.
 *
 * Envelopes / 엔벨로프 (optional, kept once used): `rateEnv` and `depthEnv` = { on, min, max, scale, curve } — the lane
 * of ui/envelope-window.js over the voice (x = 0 … 1 of its span). rateEnv on replaces the sweep rate → rateEnd
 * (values in the rate unit: Hz, or cycles per beat); depthEnv on replaces depth / depthDb (values in the depth unit).
 * rateEnv가 켜지면 rate → rateEnd 스윕을 대신하고 (속도 단위 값), depthEnv가 켜지면 깊이를 대신함 (깊이 단위 값).
 */

import { clamp } from './math-utils.js';
import { wideLimits, isWide, normalizeWideMap } from './wide-range.js';

export const TREMOLO_SHAPES = Object.freeze(['sine', 'tri', 'square', 'saw', 'random', 'formula']);
/** Phase origin: 'voice' restarts at the voice start, 'global' follows the timeline. */
export const TREMOLO_SYNCS = Object.freeze(['voice', 'global']);
export const TREMOLO_UNITS = Object.freeze(['amp', 'db']);
/** Easing used when the rate sweeps rate → rateEnd across the voice. / 속도 스윕 이징 */
/** 'linear' + every curve engine that works with its default parameters — the slot 'tremolo.rate' of
 *  modules/engine-traits.js (a self-check there keeps the two lists equal). / 직선 + 기본 파라미터로 쓸 수 있는 모든 곡선 엔진 */
export const TREMOLO_RATE_ENGINES = Object.freeze(['linear', 'harmonic', 'damped', 'anticipation', 'ratchet', 'chirp', 'bounce', 'bezier', 'plateau', 'polynomial', 'expo', 'trig', 'formula', 'flow']);

export const TREMOLO_RATE_UNITS = Object.freeze(['hz', 'beat']);
export const TREMOLO_BPM_MIN = 10;
export const TREMOLO_BPM_MAX = 960;
export const TREMOLO_RATE_MIN = 0.05;
export const TREMOLO_RATE_MAX = 40;
export const TREMOLO_DB_MAX = 60;
export const TREMOLO_FADE_MAX = 60;
export const TREMOLO_FORMULA_MAX = 240;

export function createDefaultTremolo() {
  return {
    on: false,
    shape: 'sine',
    rateUnit: 'hz', // 'hz' | 'beat': tempo sync — rate is then cycles per beat / 템포 동기: 속도 = 박당 주기 수
    bpm: 120, // beats per minute of the document's own time (used when rateUnit = 'beat') / 문서 시간 기준 BPM
    rate: 5, // Hz (or cycles / beat) at the start / 시작 속도
    rateEnd: 5, // at the end (≠ rate → accelerando / ritardando) / 끝 속도
    rateEngine: 'linear',
    depthUnit: 'amp',
    depth: 0.5, // amp unit: 0 … 1 (g ∈ [1 − depth, 1])
    depthDb: 12, // dB unit: dips down to −depthDb
    fadeIn: 0, // s: depth ramps 0 → full over this time / 깊이 페이드인 시간
    phase: 0, // cycles 0 … 1 / 시작 위상
    sync: 'voice',
    smooth: 0.3, // 0 hard … 1 soft edges (square / saw) / 모서리 부드러움
    seed: 1, // random shape / 랜덤 파형 시드
    formula: 'sin(2*pi*x)', // formula shape, x = cycle position 0…1 / 수식 파형
  };
}

const finite = (v, fb) => (Number.isFinite(Number(v)) ? Number(v) : fb);

/** Value limits of the two envelopes. / 두 엔벨로프의 값 한계 */
export const TREMOLO_ENV_LIMITS = Object.freeze({ rateEnv: [TREMOLO_RATE_MIN, TREMOLO_RATE_MAX], depthEnv: [0, TREMOLO_DB_MAX] });
/** The rate slider's range (×15 is taken from it). / 속도 슬라이더 범위 (×15의 기준) */
export const TREMOLO_RATE_SLIDER = Object.freeze([0.05, 20]);
/** The depth (dB) slider's range. / 깊이(dB) 슬라이더 범위 */
export const TREMOLO_DB_SLIDER = Object.freeze([0, 36]);
/** Rates the ×15 range never crosses (an audio-rate tremolo stays below 160 Hz). / ×15에서도 넘지 않는 속도 */
export const TREMOLO_WIDE_RATE_HARD = Object.freeze([0.01, 160]);
/**
 * Limits of the rate (rate, rateEnd, rateEnv) — ×15 of the slider when cfg.wide.rate (core/wide-range.js).
 * The depth has no ×15 beyond its own limits: a tremolo never boosts (amp ≤ 1, dB ≤ TREMOLO_DB_MAX).
 * 속도 한계 — cfg.wide.rate이면 슬라이더의 ×15. 깊이는 자체 한계를 넘지 않음 (트레몰로는 증폭하지 않음).
 */
export function tremoloRateLimits(cfg) {
  return isWide(cfg, 'rate') ? wideLimits(TREMOLO_RATE_SLIDER[0], TREMOLO_RATE_SLIDER[1], true, TREMOLO_WIDE_RATE_HARD) : [TREMOLO_RATE_MIN, TREMOLO_RATE_MAX];
}

/** A stored envelope of a tremolo, or null; `cfg` = the tremolo it belongs to (its ×15 flags). / 저장된 트레몰로 엔벨로프 */
export function normalizeTremoloEnv(raw, key, cfg = null) {
  if (!raw || typeof raw !== 'object' || !raw.curve || typeof raw.curve !== 'object') return null;
  const [lo, hi] = key === 'rateEnv' ? tremoloRateLimits(cfg) : TREMOLO_ENV_LIMITS[key] || [0, 1];
  return {
    on: raw.on === true,
    min: clamp(finite(raw.min, lo), lo, hi),
    max: clamp(finite(raw.max, hi), lo, hi),
    scale: raw.scale === 'log' && key === 'rateEnv' ? 'log' : 'lin',
    curve: JSON.parse(JSON.stringify(raw.curve)),
  };
}

/**
 * A new envelope that holds `value` (switching it on changes nothing yet); the range suits the unit.
 * 값을 그대로 유지하는 새 엔벨로프 (켜도 아직 변화 없음), 범위는 단위에 맞춤
 */
export function createTremoloEnv(key, value, range) {
  const [lo, hi] = range || TREMOLO_ENV_LIMITS[key];
  const v = clamp(finite(value, lo), lo, hi);
  const y = hi > lo ? (v - lo) / (hi - lo) : 0;
  return { on: true, min: lo, max: hi, scale: 'lin', curve: { engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y, handles: [] }, { x: 1, y, handles: [] }] } };
}

/** Fill defaults and clamp every field (unknown / missing → default). / 정규화 */
export function normalizeTremolo(raw) {
  const d = createDefaultTremolo();
  const s = raw && typeof raw === 'object' ? raw : {};
  const wide = normalizeWideMap(s.wide); // ×15 flags: rate, depth / ×15 플래그
  const [rLo, rHi] = tremoloRateLimits(s);
  return {
    on: s.on === true,
    shape: TREMOLO_SHAPES.includes(s.shape) ? s.shape : d.shape,
    rate: clamp(finite(s.rate, d.rate), rLo, rHi),
    rateEnd: clamp(finite(s.rateEnd, finite(s.rate, d.rateEnd)), rLo, rHi),
    rateEngine: TREMOLO_RATE_ENGINES.includes(s.rateEngine) ? s.rateEngine : d.rateEngine,
    rateUnit: TREMOLO_RATE_UNITS.includes(s.rateUnit) ? s.rateUnit : d.rateUnit,
    bpm: clamp(finite(s.bpm, d.bpm), TREMOLO_BPM_MIN, TREMOLO_BPM_MAX),
    depthUnit: TREMOLO_UNITS.includes(s.depthUnit) ? s.depthUnit : d.depthUnit,
    depth: clamp(finite(s.depth, d.depth), 0, 1),
    depthDb: clamp(finite(s.depthDb, d.depthDb), 0, TREMOLO_DB_MAX),
    fadeIn: clamp(finite(s.fadeIn, d.fadeIn), 0, TREMOLO_FADE_MAX),
    phase: ((finite(s.phase, d.phase) % 1) + 1) % 1,
    sync: TREMOLO_SYNCS.includes(s.sync) ? s.sync : d.sync,
    smooth: clamp(finite(s.smooth, d.smooth), 0, 1),
    seed: Math.round(clamp(finite(s.seed, d.seed), 0, 99999)),
    formula: typeof s.formula === 'string' && s.formula.trim() ? s.formula.slice(0, TREMOLO_FORMULA_MAX) : d.formula,
    ...envOf(s, 'rateEnv'),
    ...envOf(s, 'depthEnv'),
    ...(Object.keys(wide).length ? { wide } : {}),
  };
}
function envOf(s, key) {
  const e = normalizeTremoloEnv(s[key], key, s);
  return e ? { [key]: e } : {};
}

/** True when the config exists, is switched on and actually modulates. / 실제로 변조하는지 */
export function isTremoloOn(cfg) {
  if (!cfg || cfg.on !== true) return false;
  const de = cfg.depthEnv;
  if (de?.on && de.curve) return Math.max(Number(de.min) || 0, Number(de.max) || 0) > 0; // the depth follows its envelope / 깊이가 엔벨로프를 따름
  return cfg.depthUnit === 'db' ? Number(cfg.depthDb) > 0 : Number(cfg.depth) > 0;
}

/**
 * Effective LFO rate in Hz of a (normalized) config: `rate` itself, or cycles-per-beat × bpm / 60
 * when tempo-synced. `which` picks the start ('rate') or end ('rateEnd') value. Clamped to the
 * supported range. / 실효 속도(Hz): 템포 동기 시 박당 주기 × bpm / 60
 */
export function tremoloHz(cfg, which = 'rate') {
  const v = Number(cfg?.[which]);
  const base = Number.isFinite(v) ? v : 5;
  const hz = cfg?.rateUnit === 'beat' ? (base * (Number(cfg.bpm) || 120)) / 60 : base;
  const [lo, hi] = tremoloRateLimits(cfg);
  return clamp(hz, lo, hi);
}
