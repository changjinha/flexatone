/**
 * Flexatone — studios/cloud/cloud-engine.js
 * Layer 2 (studios, pure): Cloud Studio engine — Xenakis-style stochastic glissando clouds.
 * 계층 2 (순수): 클라우드 스튜디오 엔진 — 크세나키스식 확률 글리산도 구름.
 *
 * An event is a short glissando grain { t0, dur, p0, p1 (MIDI), gain, pan }. The whole event
 * list is generated ONCE per document signature (seeded PRNG, fully deterministic) and cached
 * as struct-of-arrays Float32Arrays; playback, drawing and baking only read the cache.
 * 이벤트 목록은 문서 시그니처당 한 번만 생성(시드 PRNG, 결정적)되어 SoA 배열로 캐시되며,
 * 재생·그리기·베이킹은 캐시만 읽음.
 *
 * Pipeline / 처리 순서
 *   λ(t) table → inhomogeneous Poisson times (cumulative-intensity inversion)
 *   → pitch p0 ~ dist(center(t), width(t)·(1 − collapse(t))) → sieve → duration → glide p1
 *   → gain (+ equal-loudness) → polyphony cap (drop quietest, then oldest) → SoA cache.
 * Third axis (doc.third): every grain also gets a third coordinate z ∈ [0, 1] ~ dist(third centre(t),
 * third width(t)), drawn from its own sub-stream (the other attributes never move). What z means:
 *   'timbre'    brightness of the grain: z = ½ is the studio timbre, below darker, above brighter
 *   'space'     where the grain sits around the listener: z → azimuth, at a drawn distance (it stays there)
 *   'physical'  the grains are particles in a room: z → left–right position x, a drawn depth y, and a
 *               horizontal velocity; the height is the pitch (p0 → p1 as before). The listener hears the
 *               direction, the distance (level) and the Doppler shift of each particle.
 * With width 0 and centre ½ in 'timbre' mode (the defaults) nothing changes: old documents sound the same.
 * 세 번째 축: 그레인마다 세 번째 좌표 z를 자체 난수열로 뽑음. 음색(기본) = 밝기, 공간 = 청취자 주위의 방위·거리,
 * 물리 = 방 안의 입자 (좌우 위치·깊이·수평 속도, 높이가 음고; 방향·거리·도플러가 들림). 기본값에서는 변화 없음.
 * Bake to Glissando: greedy interval colouring into lanes (≤ 64 voices) and an EXACT
 * piecewise-linear MIDI representation per lane (log-Hz glide = straight line in MIDI).
 *
 * Imports: core/*, modules/* only (no DOM, no audio). / DOM·오디오 의존 없음.
 */

import { clamp, createSeededRandom, deepClone, roundTo, createLinearSplinePoints, evalPiecewiseBezierPoints } from '../../core/math-utils.js';
import { midiToFreq, freqToMidi } from '../../core/units.js';
import { evaluateCurveObjectY } from '../../modules/curve-engine.js';
import { avalancheTimes, isingLattice, isingRows, ISING_ROWS } from './cloud-models.js';
import { slotEngineIds } from '../../modules/engine-traits.js';
import { timbreSpecMode, timbreSpecFunc } from '../../modules/timbre-spec.js';

// ==========================================================================
// Constants / 상수
// ==========================================================================

export const CLOUD_DISTS = Object.freeze(['uniform', 'gauss', 'cauchy', 'logistic', 'levy', 'brownian', 'markov', 'ising', 'pink', 'ou', 'custom']);
/** Pitch laws with memory: the next pitch depends on the one before. / 기억이 있는 음고 법칙 */
export const isWalkDist = (dist) => dist === 'brownian' || dist === 'markov' || dist === 'pink' || dist === 'ou';
/** Laws without an upper or lower end: under a tendency mask their scale is half the half-height. / 끝이 없는 법칙 */
const isUnboundedDist = (dist) => dist === 'gauss' || dist === 'cauchy' || dist === 'logistic' || dist === 'levy';
export const DUR_DISTS = Object.freeze(['exp', 'lognormal', 'uniform']);
export const ENVELOPES = Object.freeze(['hann', 'tukey', 'expdecay', 'curve']);
export const GLIDE_MODES = Object.freeze(['slope', 'target']);
export const PITCH_COMPS = Object.freeze(['off', 'equalLoud']);
export const SIEVE_OPS = Object.freeze(['union', 'inter']);
export const SIEVE_GRIDS = Object.freeze({ semitone: 1, quarter: 0.5, eighth: 0.25 });
/** Curve engines offered for the time curves ('custom' = editable breakpoints). / 시간 곡선 엔진 */
export const CURVE_ENGINES = Object.freeze(slotEngineIds('cloud.curve')); // the shared list of the slot (modules/engine-traits.js) / 슬롯 공용 목록
export const CURVE_KEYS = Object.freeze(['density', 'center', 'width', 'collapse', 'third', 'thirdW']);
/**
 * Numbers that may become time curves. The number stays where it was (holder.field); a curve, when there is one,
 * sits beside it as holder[field + 'Curve'] and is then what the generator reads. No curve = the number, bit for bit.
 * 시간 곡선이 될 수 있는 숫자들. 숫자는 제자리에, 곡선은 그 옆 holder[field + 'Curve']에 두며 있으면 곡선을 읽음.
 */
export const EXTRA_CURVES = Object.freeze({
  timeShape: Object.freeze({ at: ['timing', 'shape'], min: 0.1, max: 50, step: 0.05, unit: '' }),
  burstAmount: Object.freeze({ at: ['burst', 'amount'], min: 0, max: 0.9, step: 0.01, unit: '' }),
  plasmaAmount: Object.freeze({ at: ['plasma', 'amount'], min: 0, max: 24, step: 0.05, unit: 'st' }),
  levyAlpha: Object.freeze({ at: ['pitch', 'levyAlpha'], min: 1, max: 2, step: 0.01, unit: '' }),
  brownStep: Object.freeze({ at: ['pitch', 'brownStep'], min: 0, max: 12, step: 0.05, unit: 'st' }),
  markovStep: Object.freeze({ at: ['pitch', 'markovStep'], min: 0.05, max: 12, step: 0.05, unit: 'st' }),
  markovStay: Object.freeze({ at: ['pitch', 'markovStay'], min: 0, max: 1, step: 0.01, unit: '' }),
  ouPull: Object.freeze({ at: ['pitch', 'ouPull'], min: 0, max: 1, step: 0.01, unit: '' }),
  ouStep: Object.freeze({ at: ['pitch', 'ouStep'], min: 0, max: 12, step: 0.05, unit: 'st' }),
  slopeMean: Object.freeze({ at: ['glide', 'slopeMean'], min: 0, max: 48, step: 0.1, unit: 'st/s' }),
  slopeSpread: Object.freeze({ at: ['glide', 'slopeSpread'], min: 0, max: 48, step: 0.1, unit: 'st/s' }),
  upBias: Object.freeze({ at: ['glide', 'upBias'], min: 0, max: 1, step: 0.01, unit: '' }),
  durMean: Object.freeze({ at: ['duration', 'mean'], min: 0.02, max: 8, step: 0.01, unit: 's' }),
  gainBase: Object.freeze({ at: ['gain', 'base'], min: 0, max: 1, step: 0.01, unit: '' }),
  gainSpread: Object.freeze({ at: ['gain', 'spread'], min: 0, max: 1, step: 0.01, unit: '' }),
});
export const EXTRA_CURVE_KEYS = Object.freeze(Object.keys(EXTRA_CURVES));
/** Tendency mask: the lower and the upper boundary of the cloud over time. / 경향 마스크: 구름의 아래·위 경계 */
export const MASK_KEYS = Object.freeze(['maskLo', 'maskHi']);
/**
 * Shapes drawn in the same editor whose x axis is NOT the time of the piece: 'pdf' / 'pdfEnd' = the drawn pitch
 * distribution over the band (bottom … top), 'grain' = the path of one grain over its life, 'env' = its envelope.
 * 같은 편집기에서 그리지만 가로축이 곡의 시간이 아닌 모양: 그린 음고 분포 (띠 아래…위), 그레인 한 개의 궤적, 그 엔벌로프
 */
export const SHAPE_KEYS = Object.freeze(['pdf', 'pdfEnd', 'grain', 'env']);
export const isShapeKey = (key) => SHAPE_KEYS.includes(key);
export const ALL_CURVE_KEYS = Object.freeze([...CURVE_KEYS, ...MASK_KEYS, ...EXTRA_CURVE_KEYS, ...SHAPE_KEYS]);
/** What the third coordinate of a grain is. / 그레인의 세 번째 좌표가 뜻하는 것 */
export const THIRD_MODES = Object.freeze(['timbre', 'space', 'physical']);
export const THIRD_DISTS = Object.freeze(['uniform', 'gauss', 'cauchy', 'logistic']);
/** Speed of sound (m/s) for the Doppler shift of the physical cloud. / 음속 */
export const SOUND_SPEED = 343;
/** Nearest distance a particle is heard at (m): level and direction stop changing inside it. / 최소 청취 거리 */
export const NEAR_DIST = 0.5;
/** Value range of each time curve (lo/hi are clamped into it). / 시간 곡선 값 범위 */
export const CURVE_RANGES = Object.freeze({
  density: Object.freeze({ min: 0.2, max: 200, step: 0.1, unit: 'ev/s' }),
  center: Object.freeze({ min: 12, max: 120, step: 0.5, unit: 'MIDI' }),
  width: Object.freeze({ min: 0, max: 48, step: 0.1, unit: 'st' }),
  collapse: Object.freeze({ min: 0, max: 1, step: 0.01, unit: '' }),
  third: Object.freeze({ min: 0, max: 1, step: 0.01, unit: '' }),
  thirdW: Object.freeze({ min: 0, max: 1, step: 0.01, unit: '' }),
  maskLo: Object.freeze({ min: 12, max: 120, step: 0.5, unit: 'MIDI' }),
  maskHi: Object.freeze({ min: 12, max: 120, step: 0.5, unit: 'MIDI' }),
  ...Object.fromEntries(Object.entries(EXTRA_CURVES).map(([k, x]) => [k, Object.freeze({ min: x.min, max: x.max, step: x.step, unit: x.unit })])),
  pdf: Object.freeze({ min: 0, max: 1, step: 0.01, unit: '' }),
  pdfEnd: Object.freeze({ min: 0, max: 1, step: 0.01, unit: '' }),
  grain: Object.freeze({ min: -1, max: 2, step: 0.01, unit: '' }),
  env: Object.freeze({ min: 0, max: 1, step: 0.01, unit: '' }),
});
export const MAX_EVENTS_LIMIT = 20000;
export const MAX_POLY_LIMIT = 256;
export const MAX_LENGTH_SEC = 600;
/** Silent gap kept between consecutive events of one baked lane (pitch jumps happen here). */
export const LANE_GAP_SEC = 0.02;
export const MAX_BAKE_VOICES = 64;
/** Pitch jump time inside the silent gap (< LANE_GAP_SEC). / 무음 구간 내 음고 점프 시간 */
const JUMP_SEC = 0.01;
/** Envelope sample positions written as gain points per event (ends are 0). / 포락선 기준점 */
const ENV_POINTS = Object.freeze({
  hann: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1],
  tukey: null, // depends on the attack fraction / 어택 비율에 따라 달라짐
  expdecay: null,
});
const TABLE_N = 2048;
const SHAPE_N = 65; // samples of a grain path / 그레인 궤적 표본 수
const ENV_N = 129; // samples of a drawn envelope / 그린 엔벌로프 표본 수
const PDF_N = 256; // cells of a drawn distribution / 그린 분포의 칸 수
export const tentPoints = (a, b, c) => [{ x: 0, y: a, handles: [] }, { x: 0.5, y: b, handles: [] }, { x: 1, y: c, handles: [] }];

// ==========================================================================
// Document / 문서
// ==========================================================================

/** A time curve = curve-engine object + value range [lo, hi]. / 시간 곡선 객체 */
export function makeCurve(lo, hi = lo, engine = 'custom', extra = {}) {
  return { engine, lo, hi, reverse: false, inverse: false, customPoints: createLinearSplinePoints(0, 1), ...extra };
}

export function createDefaultCloudParams() {
  return {
    seed: 1,
    length: 30,
    density: makeCurve(30),
    pitch: {
      center: makeCurve(60),
      width: makeCurve(7),
      dist: 'gauss',
      brownStep: 2.0,
      brownDrift: 0,
      levyAlpha: 1.5,
      // Markov walk: step size [st] and the chance that the next move repeats the last one (up / stay / down)
      // 마르코프 보행: 보폭 [st], 다음 움직임이 직전 움직임을 되풀이할 확률
      markovStep: 2,
      markovStay: 0.7,
      // Phase separation (Ising): temperature at the start and at the end of the piece, and the share of pitch cells that are on
      // 상분리 (이징): 곡의 시작과 끝의 온도, 켜진 음고 칸의 비율
      isingTemp: 1.2,
      isingTempEnd: 1.2,
      isingFill: 0.3,
      // Ornstein–Uhlenbeck walk: pull back to the centre per grain (0 = free walk, 1 = no memory) and step [st]
      // 오른슈타인–울렌벡 보행: 그레인마다 중심으로 끌리는 정도, 보폭 [st]
      ouPull: 0.15,
      ouStep: 2,
      // Drawn distribution ('custom'): the curve is read as a density over the band, x = 0 bottom … 1 top.
      // pdfMorph: the cloud goes from `pdf` at the start to `pdfEnd` at the end (a crossfade of the two).
      // 그린 분포: 곡선을 띠 위의 밀도로 읽음 (x = 0 아래 … 1 위). pdfMorph: 시작의 pdf에서 끝의 pdfEnd로 (두 분포의 크로스페이드)
      pdf: makeCurve(0, 1, 'custom', { customPoints: tentPoints(0, 1, 0) }),
      pdfEnd: makeCurve(0, 1, 'custom', { customPoints: tentPoints(1, 0, 1) }),
      pdfMorph: false,
      // Tendency mask: when on, the cloud lives between these two lines instead of centre ± width
      // 경향 마스크: 켜면 구름이 중심 ± 폭 대신 이 두 선 사이에 놓임
      mask: { enabled: false, lo: makeCurve(48), hi: makeCurve(72) },
      min: 24,
      max: 108,
      sieve: { enabled: false, terms: [{ mod: 12, residues: [0, 2, 4, 5, 7, 9, 11], shift: 0 }], op: 'union', grid: 'semitone' },
      snapSieve: true,
    },
    // shape: the path of a grain from its start pitch to its end pitch (off / a straight line = the glide of before)
    // shape: 그레인이 시작 음고에서 끝 음고로 가는 길 (끔·직선 = 예전 글라이드)
    glide: { mode: 'slope', slopeMean: 0, slopeSpread: 6, upBias: 0.5, clusterCollapse: makeCurve(0), shapeOn: false, shape: makeCurve(0, 1, 'custom') },
    duration: { dist: 'exp', mean: 0.8, min: 0.05, max: 4 },
    gain: { base: 0.5, spread: 0.3, pitchComp: 'off', envelope: 'hann', attack: 0.02, autoLevel: true, envCurve: makeCurve(0, 1, 'custom', { customPoints: tentPoints(0, 1, 0) }) },
    timbre: { sine: 0.8, tri: 0.3, saw: 0.05, sqr: 0, rich: 0.1, stereo: 0.6 },
    // Third axis: mode, the centre / width curves of z (0 … 1) and the numbers each mode reads / 세 번째 축
    third: {
      mode: 'timbre',
      center: makeCurve(0.5),
      width: makeCurve(0),
      dist: 'gauss',
      brightDb: 18, // timbre: shelf gain at z = 0 / 1 (∓ dB above the 2nd harmonic) / 음색: z 끝에서의 셸프 이득
      azRange: 180, // space: degrees covered by z = 0 … 1 (180 = left … right, 360 = all around) / 공간: z가 덮는 각도
      distance: 3, // space: mean distance (m) / 공간: 평균 거리
      distSpread: 0.5, // space: ± share of the distance / 공간: 거리의 ± 비율
      room: 20, // physical: width of the room (m) that z = 0 … 1 spans / 물리: z가 덮는 방의 너비
      depth: 4, // physical: mean depth in front of the listener (m; negative = behind) / 물리: 청취자 앞 평균 깊이
      depthSpread: 4, // physical: ± metres / 물리: ± 미터
      speed: 6, // physical: horizontal speed of a particle (m/s) / 물리: 입자의 수평 속력
      doppler: 1, // physical: × the physical Doppler shift (0 = off) / 물리: 도플러 배율
    },
    maxEvents: 4000,
    // Timing: shape of the gaps between grains (a Gamma renewal process). 1 = independent grains (Poisson, the cloud
    // of before), above 1 = more and more regular (a pulse), below 1 = clumped. The density curve still sets the count.
    // 타이밍: 그레인 사이 간격의 모양 (감마 갱신 과정). 1 = 독립 (포아송), 1보다 크면 규칙적, 작으면 뭉침. 개수는 밀도 곡선이 정함.
    // exact: grain times are placed exactly. Documents made before 0.140 keep exact = false: there every grain starts
    // on a grid of length / 2047 (15 ms in a 30 s cloud, 0.23 s in an 8 min one) — how those clouds have always sounded.
    // exact: 그레인 시각을 정확히 놓음. 0.140 이전 문서는 exact = false: 그레인이 길이 / 2047 격자에서 시작 (그 구름들이 늘 내던 소리)
    timing: { shape: 1, exact: true },
    // Bursts (a self-exciting, Hawkes-type process): each grain triggers on average `amount` more, about `decay` s later
    // 버스트 (자기 흥분 호크스 과정): 그레인 하나가 평균 amount개를 약 decay초 뒤에 더 일으킴
    burst: { amount: 0, decay: 0.12 },
    // Plasma oscillation: the whole cloud swings in pitch like the electrons of a plasma — every grain gives it a small
    // push, it rings at a frequency that rises with the density (∝ √density), and each grain is displaced by the swing.
    // amount = RMS swing [st]; rate = ringing frequency [Hz] at 10 grains/s; damp = how fast the ringing dies (0…1)
    // 플라스마 진동: 구름 전체가 플라스마의 전자처럼 음고로 출렁임 — 그레인마다 작게 밀고, 밀도가 높을수록 빨리 울리며 (∝ √밀도),
    // 각 그레인이 그 출렁임만큼 옮겨짐
    plasma: { amount: 0, rate: 1.5, damp: 0.15 },
    // Avalanches (sandpile): amount = how much of each avalanche becomes grains (0 = off), spacing = time between the
    // grains of one avalanche [s], spread = pitch step from grain to grain inside an avalanche [st] (0 = the pitch law decides)
    // 사태 (모래더미): amount = 사태가 그레인이 되는 정도, spacing = 한 사태 안 그레인 간격, spread = 사태 안에서 그레인마다의 음고 걸음
    avalanche: { amount: 0, spacing: 0.04, spread: 0.7 },
    maxPolyphony: 128,
    sched: { lookahead: 0.5, interval: 25 },
    view: { tMin: 0, tMax: 30, midiMin: 24, midiMax: 108, curveTab: 'density', histWin: 4 },
    // multi-module (studios/cloud/cloud-modules.js): [] = the classic single cloud / 다중 모듈 ([] = 단일 구름)
    modules: [],
    activeModule: 0,
  };
}

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
function deepMerge(base, over) {
  if (!isObj(over)) return base;
  for (const [k, v] of Object.entries(over)) {
    if (isObj(v) && isObj(base[k])) deepMerge(base[k], v);
    else if (v !== undefined) base[k] = deepClone(v);
  }
  return base;
}

/** Defaults deep-merged with a saved document (old / partial files load safely). / 정규화 */
export function normalizeCloudParams(raw) {
  // a document saved before 0.140 (it has a pitch section, but no tendency mask in it) keeps the grain times it had
  // 0.140 이전에 저장된 문서 (음고 항목은 있는데 경향 마스크가 없음)는 예전 그레인 시각을 유지
  const before140 = isObj(raw) && isObj(raw.pitch) && raw.pitch.mask === undefined;
  const d = deepMerge(createDefaultCloudParams(), raw);
  d.seed = Math.max(0, Math.floor(Number(d.seed) || 0)) >>> 0;
  d.length = clamp(Number(d.length) || 30, 1, MAX_LENGTH_SEC);
  d.maxEvents = clamp(Math.round(Number(d.maxEvents) || 4000), 1, MAX_EVENTS_LIMIT);
  d.maxPolyphony = clamp(Math.round(Number(d.maxPolyphony) || 128), 1, MAX_POLY_LIMIT);
  if (!CLOUD_DISTS.includes(d.pitch.dist)) d.pitch.dist = 'gauss';
  d.pitch.markovStep = Number.isFinite(Number(d.pitch.markovStep)) ? clamp(Number(d.pitch.markovStep), 0.05, 24) : 2;
  d.pitch.markovStay = Number.isFinite(Number(d.pitch.markovStay)) ? clamp(Number(d.pitch.markovStay), 0, 1) : 0.7;
  const bu = d.burst && typeof d.burst === 'object' ? d.burst : {};
  const pl = d.plasma && typeof d.plasma === 'object' ? d.plasma : {};
  const fin = (v, lo, hi, fb) => (Number.isFinite(Number(v)) ? clamp(Number(v), lo, hi) : fb);
  const avl = d.avalanche && typeof d.avalanche === 'object' ? d.avalanche : {};
  const tm = d.timing && typeof d.timing === 'object' ? d.timing : {};
  const keepCurve = (to, from, field) => { if (isObj(from[`${field}Curve`])) to[`${field}Curve`] = from[`${field}Curve`]; return to; };
  d.timing = keepCurve({ shape: fin(tm.shape, 0.1, 50, 1), exact: before140 ? false : tm.exact !== false }, tm, 'shape');
  d.avalanche = { amount: fin(avl.amount, 0, 1, 0), spacing: fin(avl.spacing, 0.005, 1, 0.04), spread: fin(avl.spread, 0, 12, 0.7) };
  d.pitch.ouPull = fin(d.pitch.ouPull, 0, 1, 0.15);
  d.pitch.ouStep = fin(d.pitch.ouStep, 0, 12, 2);
  d.pitch.pdfMorph = d.pitch.pdfMorph === true;
  d.glide.shapeOn = d.glide.shapeOn === true;
  // a broken shape goes back to its default (the defaults are only built when one is needed) / 깨진 모양은 기본값으로
  let dflt = null;
  const fix = (holder, field, pick) => { if (!isObj(holder[field])) holder[field] = pick(dflt || (dflt = createDefaultCloudParams())); };
  fix(d.pitch, 'mask', (x) => x.pitch.mask);
  d.pitch.mask.enabled = d.pitch.mask.enabled === true;
  fix(d.pitch.mask, 'lo', (x) => x.pitch.mask.lo);
  fix(d.pitch.mask, 'hi', (x) => x.pitch.mask.hi);
  fix(d.pitch, 'pdf', (x) => x.pitch.pdf);
  fix(d.pitch, 'pdfEnd', (x) => x.pitch.pdfEnd);
  fix(d.glide, 'shape', (x) => x.glide.shape);
  fix(d.gain, 'envCurve', (x) => x.gain.envCurve);
  d.pitch.isingTemp = fin(d.pitch.isingTemp, 0.1, 8, 1.2);
  d.pitch.isingTempEnd = fin(d.pitch.isingTempEnd, 0.1, 8, 1.2);
  d.pitch.isingFill = fin(d.pitch.isingFill, 0.05, 0.9, 0.3);
  d.plasma = keepCurve({ amount: fin(pl.amount, 0, 24, 0), rate: fin(pl.rate, 0.05, 20, 1.5), damp: fin(pl.damp, 0.01, 0.95, 0.15) }, pl, 'amount');
  d.burst = keepCurve({ amount: Number.isFinite(Number(bu.amount)) ? clamp(Number(bu.amount), 0, BURST_MAX) : 0, decay: Number.isFinite(Number(bu.decay)) ? clamp(Number(bu.decay), 0.005, 5) : 0.12 }, bu, 'amount');
  if (!DUR_DISTS.includes(d.duration.dist)) d.duration.dist = 'exp';
  if (!ENVELOPES.includes(d.gain.envelope)) d.gain.envelope = 'hann';
  if (!GLIDE_MODES.includes(d.glide.mode)) d.glide.mode = 'slope';
  if (!PITCH_COMPS.includes(d.gain.pitchComp)) d.gain.pitchComp = 'off';
  if (!SIEVE_OPS.includes(d.pitch.sieve.op)) d.pitch.sieve.op = 'union';
  if (!(d.pitch.sieve.grid in SIEVE_GRIDS)) d.pitch.sieve.grid = 'semitone';
  if (!Array.isArray(d.pitch.sieve.terms)) d.pitch.sieve.terms = [];
  const th = d.third;
  if (!THIRD_MODES.includes(th.mode)) th.mode = 'timbre';
  if (!THIRD_DISTS.includes(th.dist)) th.dist = 'gauss';
  const nn = (v, lo, hi, fb) => (Number.isFinite(Number(v)) ? clamp(Number(v), lo, hi) : fb);
  th.brightDb = nn(th.brightDb, 0, 36, 18);
  th.azRange = nn(th.azRange, 10, 360, 180);
  th.distance = nn(th.distance, NEAR_DIST, 100, 3);
  th.distSpread = nn(th.distSpread, 0, 0.95, 0.5);
  th.room = nn(th.room, 1, 400, 20);
  th.depth = nn(th.depth, -200, 200, 4);
  th.depthSpread = nn(th.depthSpread, 0, 200, 4);
  th.speed = nn(th.speed, 0, 100, 6);
  th.doppler = nn(th.doppler, 0, 4, 1);
  if (d.pitch.min > d.pitch.max) [d.pitch.min, d.pitch.max] = [d.pitch.max, d.pitch.min];
  for (const k of ALL_CURVE_KEYS) {
    const c = storedCurve(d, k);
    if (c === undefined) continue; // a number with no curve / 곡선 없는 숫자
    if (!isObj(c)) { const x = EXTRA_CURVES[k]; if (x) delete d[x.at[0]][`${x.at[1]}Curve`]; continue; }
    if (!CURVE_ENGINES.includes(c.engine)) c.engine = 'custom';
    if (!Array.isArray(c.customPoints) || c.customPoints.length < 2) c.customPoints = createLinearSplinePoints(0, 1);
    if (isShapeKey(k)) { c.lo = 0; c.hi = 1; } // a shape is read as it is drawn / 모양은 그린 그대로 읽음
    const x = EXTRA_CURVES[k];
    if (x) {
      // a flat curve and its number say the same thing / 평평한 곡선과 숫자는 같은 값
      c.lo = fin(c.lo, x.min, x.max, d[x.at[0]][x.at[1]]);
      c.hi = fin(c.hi, x.min, x.max, c.lo);
      if (c.lo === c.hi) d[x.at[0]][x.at[1]] = c.lo;
    }
  }
  return d;
}

/** The curve object stored at a curve key. / 곡선 키의 곡선 객체 */
export function getCurve(doc, key) {
  const x = EXTRA_CURVES[key];
  if (x) {
    // a number: its curve is made on first use, flat at the number (so nothing changes until it is bent)
    // 숫자: 처음 쓸 때 그 숫자 높이의 평평한 곡선을 만듦 (휘기 전에는 달라지는 것이 없음)
    const holder = doc[x.at[0]];
    const f = `${x.at[1]}Curve`;
    if (!isObj(holder[f])) holder[f] = makeCurve(clamp(Number(holder[x.at[1]]) || 0, x.min, x.max));
    return holder[f];
  }
  return storedCurve(doc, key);
}

/** The curve as stored: undefined for a number that has no curve yet (never creates one). / 저장된 곡선 (만들지 않음) */
export function storedCurve(doc, key) {
  const x = EXTRA_CURVES[key];
  if (x) return doc?.[x.at[0]]?.[`${x.at[1]}Curve`];
  if (key === 'density') return doc.density;
  if (key === 'center') return doc.pitch.center;
  if (key === 'width') return doc.pitch.width;
  if (key === 'third') return doc.third.center;
  if (key === 'thirdW') return doc.third.width;
  if (key === 'maskLo') return doc.pitch.mask?.lo;
  if (key === 'maskHi') return doc.pitch.mask?.hi;
  if (key === 'pdf') return doc.pitch.pdf;
  if (key === 'pdfEnd') return doc.pitch.pdfEnd;
  if (key === 'grain') return doc.glide.shape;
  if (key === 'env') return doc.gain.envCurve;
  return doc.glide.clusterCollapse;
}

/** True when a number is driven by a curve that moves (lo ≠ hi). / 숫자가 움직이는 곡선을 따르는가 */
export function curveMoves(doc, key) {
  const c = storedCurve(doc, key);
  return isObj(c) && Number(c.lo) !== Number(c.hi);
}

/** Drop the curve of a number: the number alone counts again. / 숫자의 곡선을 없앰 */
export function dropCurve(doc, key) {
  const x = EXTRA_CURVES[key];
  if (x && doc?.[x.at[0]]) delete doc[x.at[0]][`${x.at[1]}Curve`];
}

/**
 * The band of the cloud at normalized time tn: { c, w, lo, hi } — centre, effective half-width, and the hard ends.
 * Without a mask: centre ± width·(1 − collapse) inside Lowest … Highest. With the tendency mask: the two boundary
 * lines are the ends, the centre is their middle and collapse squeezes towards it.
 * 시각 tn에서 구름의 띠. 마스크 없음: 중심 ± 폭·(1 − 수렴). 경향 마스크: 두 경계선이 끝, 가운데가 중심.
 */
export function cloudBandAt(doc, tn) {
  const k = clamp(evalCloudCurve(doc.glide.clusterCollapse, tn, 'collapse'), 0, 1);
  const m = doc.pitch.mask;
  if (!m?.enabled) return { c: evalCloudCurve(doc.pitch.center, tn, 'center'), w: evalCloudCurve(doc.pitch.width, tn, 'width') * (1 - k), lo: doc.pitch.min, hi: doc.pitch.max, mask: false };
  const a = evalCloudCurve(m.lo, tn, 'maskLo');
  const b = evalCloudCurve(m.hi, tn, 'maskHi');
  const lo = clamp(Math.min(a, b), doc.pitch.min, doc.pitch.max);
  const hi = clamp(Math.max(a, b), doc.pitch.min, doc.pitch.max);
  return { c: 0.5 * (lo + hi), w: 0.5 * (hi - lo) * (1 - k), lo, hi, mask: true };
}

/** Value of a time curve at normalized time tn ∈ [0, 1]. / 시간 곡선 값 */
export function evalCloudCurve(curve, tn, key) {
  const r = CURVE_RANGES[key];
  const lo = Number(curve?.lo);
  const hi = Number(curve?.hi);
  const a = Number.isFinite(lo) ? lo : r.min;
  const b = Number.isFinite(hi) ? hi : a;
  if (a === b) return clamp(a, r.min, r.max);
  return clamp(a + (b - a) * evaluateCurveObjectY(curve, tn, { regions: false }), r.min, r.max);
}

/** Dense lookup table of a curve (index i ↔ tn = i/(n−1)). / 곡선 조회 테이블 */
export function curveTable(curve, key, n = TABLE_N) {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = evalCloudCurve(curve, i / (n - 1), key);
  return out;
}

function lookupTable(tab, tn) {
  const x = clamp(tn, 0, 1) * (tab.length - 1);
  const i = Math.min(tab.length - 2, Math.floor(x));
  const f = x - i;
  return tab[i] + (tab[i + 1] - tab[i]) * f;
}

/** Parameters that change the event list (timbre, view, scheduler do not). / 시그니처 */
export function cloudSignature(doc) {
  const { seed, length, density, pitch, glide, duration, gain, maxEvents, maxPolyphony, third, burst, plasma, avalanche, timing } = doc;
  return JSON.stringify({ seed, length, density, pitch, glide, duration, gain, maxEvents, maxPolyphony, third, burst, plasma, avalanche, timing });
}

// ==========================================================================
// Seeded samplers (pure; each takes the PRNG) / 시드 샘플러
// ==========================================================================

/** Independent deterministic sub-streams so e.g. a pitch edit never moves event times. */
export function subStream(seed, k) {
  return createSeededRandom((Math.imul((seed >>> 0) ^ 0x5bd1e995, 0x9e3779b1) + Math.imul(k + 1, 0x85ebca77)) >>> 0);
}
const open01 = (rng) => { const u = rng(); return u <= 0 ? 1e-12 : u >= 1 ? 1 - 1e-12 : u; };

export const sampleUniform = (rng) => 2 * rng() - 1; // U(−1, 1)
/** Box–Muller standard normal (one value per call). / 표준 정규 */
export function sampleGauss(rng) {
  const u1 = open01(rng);
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
export const sampleCauchy = (rng) => Math.tan(Math.PI * (open01(rng) - 0.5));
export const sampleLogistic = (rng) => { const u = open01(rng); return Math.log(u / (1 - u)); };
/**
 * Symmetric α-stable S_α(1, 0, 0) by Chambers–Mallows–Stuck. α = 2 → N(0, 2) (σ√2 Gaussian),
 * α = 1 → Cauchy. / 대칭 α-안정 분포 (CMS)
 */
export function sampleLevy(rng, alpha) {
  const a = clamp(alpha, 0.5, 2);
  const V = Math.PI * (open01(rng) - 0.5);
  const W = -Math.log(open01(rng));
  const cosV = Math.cos(V);
  return (Math.sin(a * V) / Math.pow(cosV, 1 / a)) * Math.pow(Math.cos(V - a * V) / W, (1 - a) / a);
}
/**
 * Gamma(k, 1) by Marsaglia–Tsang (k < 1: the k + 1 draw times U^(1/k)). Mean k, variance k.
 * 감마(k, 1) 표본 (마르살리아–창).
 */
export function sampleGamma(rng, k) {
  if (k < 1) return sampleGamma(rng, k + 1) * Math.pow(open01(rng), 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x;
    let v;
    do { x = sampleGauss(rng); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    if (Math.log(open01(rng)) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}

/** Rows of the 1/f generator (one octave of memory each). / 1/f 생성기의 줄 수 */
export const PINK_ROWS = 7;
/**
 * 1/f ("pink") sequence by Voss–McCartney: PINK_ROWS values, row j redrawn every 2^(j+1) steps, plus one fresh value
 * per step. `next()` → about −1 … 1 (clipped): neither white (no memory) nor a walk (all memory) — it wanders at
 * every time scale at once. / 1/f 수열 (보스–매카트니): 모든 시간 규모에서 한꺼번에 떠도는 값
 */
export function createPinkSource(rng) {
  const rows = Array.from({ length: PINK_ROWS }, () => sampleUniform(rng));
  let n = 0;
  return {
    next() {
      n = (n + 1) >>> 0;
      let j = 0;
      while (j < PINK_ROWS - 1 && !((n >>> j) & 1)) j++;
      rows[j] = sampleUniform(rng);
      let sum = sampleUniform(rng);
      for (let i = 0; i < PINK_ROWS; i++) sum += rows[i];
      return clamp((2.5 * sum) / (PINK_ROWS + 1), -1, 1);
    },
  };
}

/**
 * A drawn distribution as an inverse-CDF sampler over x ∈ [0, 1]: PDF_N cells, density = the curve (negative = 0),
 * uniform inside a cell. An all-zero curve = uniform. → { draw(u), pdf(x), cdf }
 * 그린 분포의 역누적분포 표본기. 모두 0인 곡선 = 균등.
 */
export function buildPdfSampler(curve, n = PDF_N) {
  const f = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) { const v = evalCloudCurve(curve, (i + 0.5) / n, 'pdf'); f[i] = Number.isFinite(v) && v > 0 ? v : 0; total += f[i]; }
  if (!(total > 1e-12)) { f.fill(1); total = n; }
  const cdf = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cdf[i + 1] = cdf[i] + f[i] / total;
  cdf[n] = 1;
  return {
    cdf,
    /** x for a uniform u ∈ [0, 1). */
    draw(u) {
      let lo = 0;
      let hi = n;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cdf[mid] <= u) lo = mid; else hi = mid; }
      const span = cdf[lo + 1] - cdf[lo];
      return (lo + (span > 0 ? (u - cdf[lo]) / span : 0.5)) / n;
    },
    /** Density at x (integrates to 1 over 0 … 1). */
    pdf(x) { return x < 0 || x > 1 ? 0 : (f[Math.min(n - 1, Math.floor(x * n))] / total) * n; },
  };
}

/**
 * The path of a grain as SHAPE_N samples s(u): 0 at the start pitch, 1 at the end pitch. The curve is read from
 * its own first value to its last; a curve that ends where it began ("there and back") leaves the start pitch by
 * up to the glide and returns to it. → null when the path is the straight line.
 * 그레인의 궤적 s(u): 시작 음고에서 0, 끝 음고에서 1. 끝이 시작과 같은 곡선은 글라이드만큼 벗어났다 돌아옴. 직선이면 null.
 */
export function grainShapeTable(curve, n = SHAPE_N) {
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) { const v = evaluateCurveObjectY(curve, i / (n - 1), { regions: false }); y[i] = Number.isFinite(v) ? v : 0; }
  const y0 = y[0];
  const den = y[n - 1] - y0;
  const out = new Float32Array(n);
  let off = 0;
  for (let i = 0; i < n; i++) { out[i] = clamp(Math.abs(den) > 1e-6 ? (y[i] - y0) / den : y[i] - y0, -4, 4); off = Math.max(off, Math.abs(out[i] - i / (n - 1))); }
  return off < 1e-6 ? null : out;
}

/** A drawn envelope as ENV_N samples in 0 … 1 (null unless the envelope is 'curve'). / 그린 엔벌로프 표본 */
export function envelopeTableOf(gain) {
  if (gain?.envelope !== 'curve' || !isObj(gain.envCurve)) return null;
  const out = new Float32Array(ENV_N);
  for (let i = 0; i < ENV_N; i++) { const v = evaluateCurveObjectY(gain.envCurve, i / (ENV_N - 1), { regions: false }); out[i] = Number.isFinite(v) ? clamp(v, 0, 1) : 0; }
  return out;
}

const tableAt = (tab, x) => {
  const q = clamp(x, 0, 1) * (tab.length - 1);
  const i = Math.min(tab.length - 2, Math.floor(q));
  return tab[i] + (tab[i + 1] - tab[i]) * (q - i);
};

/** One Brownian increment (Gaussian, RMS = step) plus a drift. / 브라운 증분 */
export const brownianStep = (rng, step, drift = 0) => drift + step * sampleGauss(rng);

/** Grain density at which `plasma.rate` is the ringing frequency. / plasma.rate가 울림 진동수가 되는 그레인 밀도 */
export const PLASMA_REF_DENSITY = 10;

/**
 * The collective swing of the cloud (a damped oscillator driven by the grains themselves). `at(t, density)`
 * advances it exactly to time t, returns the displacement (RMS ≈ 1 in the steady state) and then gives the
 * push of this grain. ω = 2π·rate·√(density / 10), damping ratio = damp.
 * 구름의 집단 출렁임 (그레인들이 스스로 구동하는 감쇠 진동자). at(t, 밀도)는 시각 t까지 정확히 전진시켜 변위를 돌려준 뒤
 * 이 그레인의 밀침을 더한다.
 */
export function createPlasmaSwing({ rate, damp }, rng) {
  let x = 0;
  let v = 0;
  let tPrev = 0;
  const zeta = clamp(damp, 0.01, 0.95);
  return {
    at(t, density) {
      const lam = Math.max(0.05, density);
      const w = 2 * Math.PI * rate * Math.sqrt(lam / PLASMA_REF_DENSITY);
      const dt = Math.max(0, t - tPrev);
      if (dt > 0) { // exact step of ẍ + 2ζω·ẋ + ω²x = 0 / 정확한 한 스텝
        const wd = w * Math.sqrt(1 - zeta * zeta);
        const e = Math.exp(-zeta * w * dt);
        const c = Math.cos(wd * dt);
        const sn = Math.sin(wd * dt);
        const b = (v + zeta * w * x) / wd;
        const x1 = e * (x * c + b * sn);
        v = e * (v * c - (x * wd + zeta * w * b) * sn);
        x = x1;
        tPrev = t;
      }
      const seen = x;
      // push size for a steady RMS swing of 1: var(x) = λσ² / (4ζω³) / 정상 상태 RMS 1이 되는 밀침 크기
      v += Math.sqrt((4 * zeta * w * w * w) / lam) * sampleGauss(rng);
      return seen;
    },
  };
}

/** Largest branching ratio of the burst process (1 would never end). / 버스트 분기 비율의 상한 */
export const BURST_MAX = 0.9;

/**
 * Persistent (Markov) walk: the move is −1, 0 or +1 step; with probability `stay` it repeats the last move,
 * otherwise it is one of the other two. stay = 1/3 is a plain random walk, high = long runs up or down,
 * low = restless alternation. → the new move.
 * 지속(마르코프) 보행: 움직임은 −1, 0, +1 보폭. stay 확률로 직전 움직임을 되풀이, 아니면 나머지 둘 중 하나.
 */
export function markovMove(rng, last, stay) {
  if (rng() < stay) return last;
  const others = last === 0 ? [-1, 1] : last === 1 ? [-1, 0] : [0, 1];
  return others[rng() < 0.5 ? 0 : 1];
}

/**
 * Bursts: turn arrival times into a self-exciting (Hawkes) process by its cluster form. Each arrival has
 * Poisson(amount) children at exponential delays (mean `decay`), and so have they. The parents are thinned
 * by (1 − amount) first, so the average density stays what the density curve says.
 * 버스트: 도착 시각을 군집 형태의 자기 흥분(호크스) 과정으로. 도착마다 Poisson(amount)개의 자식이 지수 지연으로 생기고
 * 자식도 마찬가지. 부모를 먼저 (1 − amount)로 솎아 평균 밀도는 밀도 곡선 그대로.
 */
export function burstTimes(times, { amount, decay }, T, rng, maxEvents = Infinity) {
  // amount: a number, or (seconds) → number where the amount is a time curve / amount: 숫자 또는 시간의 함수
  const fn = typeof amount === 'function' ? amount : null;
  const n0 = fn ? 0 : clamp(amount, 0, BURST_MAX);
  if (!fn && !(n0 > 0)) return { times, truncated: false };
  const nAt = fn ? (t) => clamp(fn(t), 0, BURST_MAX) : () => n0;
  const out = [];
  const queue = [];
  for (const t of times) if (rng() >= nAt(t)) queue.push(t);
  let truncated = false;
  for (let qi = 0; qi < queue.length; qi++) {
    if (out.length >= maxEvents) { truncated = true; break; }
    const t = queue[qi];
    out.push(t);
    const L = Math.exp(-nAt(t));
    let k = 0; // Poisson(n) by Knuth's product method / 포아송 표본
    for (let p = rng(); p > L; p *= rng()) k++;
    for (let j = 0; j < k; j++) {
      const child = t - decay * Math.log(Math.max(1e-12, 1 - rng()));
      if (child < T && queue.length < 4 * maxEvents) queue.push(child);
    }
  }
  out.sort((x, y) => x - y);
  return { times: out, truncated };
}

/** Reflect x into [lo, hi] (repeated folding). / 반사 경계 */
export function reflectInto(x, lo, hi) {
  if (!(hi > lo)) return lo;
  const span = hi - lo;
  let y = (x - lo) % (2 * span);
  if (y < 0) y += 2 * span;
  return lo + (y > span ? 2 * span - y : y);
}

/** Standardized draw for a (non-Brownian) distribution. / 표준화 표본 */
function sampleStd(dist, rng, alpha) {
  switch (dist) {
    case 'uniform': return sampleUniform(rng);
    case 'cauchy': return sampleCauchy(rng);
    case 'logistic': return sampleLogistic(rng);
    case 'levy': return sampleLevy(rng, alpha);
    default: return sampleGauss(rng);
  }
}

/**
 * Theoretical PDF of p for the non-Brownian distributions (null when no closed form).
 * width = half-width (uniform), σ (gauss), γ (cauchy), s (logistic), scale (lévy).
 * 이론 확률밀도 (닫힌 형태가 없으면 null).
 */
export function distributionPdf(dist, x, c, w, alpha = 1.5) {
  const s = Math.max(1e-6, w);
  const z = (x - c) / s;
  switch (dist) {
    case 'uniform': return Math.abs(z) <= 1 ? 1 / (2 * s) : 0;
    case 'gauss': return Math.exp(-0.5 * z * z) / (s * Math.sqrt(2 * Math.PI));
    case 'cauchy': return 1 / (Math.PI * s * (1 + z * z));
    case 'logistic': { const e = Math.exp(-Math.abs(z)); return e / (s * (1 + e) * (1 + e)); }
    case 'levy': return levyPdfStd(z, alpha) / s;
    case 'custom': return alpha && typeof alpha.pdf === 'function' ? alpha.pdf((x - (c - s)) / (2 * s)) / (2 * s) : null; // alpha = the sampler / alpha 자리에 표본기
    default: return null;
  }
}

const levyPdfCache = new Map();
/** Numerical standard α-stable PDF (inverse Fourier of e^(−|k|^α)), cached per α. */
function levyPdfStd(z, alpha) {
  const a = roundTo(clamp(alpha, 0.5, 2), 3);
  let tab = levyPdfCache.get(a);
  if (!tab) {
    // f(z) = (1/π) ∫₀^∞ cos(kz) e^(−k^α) dk on z ∈ [−20, 20] / 수치 적분
    const N = 801;
    const zs = new Float64Array(N);
    const K = 2000;
    const kMax = 40;
    const dk = kMax / K;
    for (let i = 0; i < N; i++) {
      const zz = -20 + (40 * i) / (N - 1);
      let sum = 0;
      for (let j = 0; j <= K; j++) {
        const k = j * dk;
        const w = j === 0 || j === K ? 0.5 : 1;
        sum += w * Math.cos(k * zz) * Math.exp(-Math.pow(k, a));
      }
      zs[i] = Math.max(0, (sum * dk) / Math.PI);
    }
    tab = zs;
    if (levyPdfCache.size > 16) levyPdfCache.clear();
    levyPdfCache.set(a, tab);
  }
  if (Math.abs(z) >= 20) return 0;
  const x = ((z + 20) / 40) * (tab.length - 1);
  const i = Math.min(tab.length - 2, Math.floor(x));
  return tab[i] + (tab[i + 1] - tab[i]) * (x - i);
}

// ==========================================================================
// Sieves (Xenakis) / 체
// ==========================================================================

/** True when grid index k passes one term { mod, residues[], shift }. / 항 판정 */
export function sieveTermHas(term, k) {
  const m = Math.max(1, Math.round(Number(term?.mod) || 1));
  const r = (((k - Math.round(Number(term?.shift) || 0)) % m) + m) % m;
  return Array.isArray(term?.residues) && term.residues.some((x) => ((Math.round(x) % m) + m) % m === r);
}

/**
 * Sorted allowed pitches of a sieve within [lo, hi]. Moduli count grid steps (semitone,
 * ¼-tone or ⅛-tone). No terms → every grid point. / 체의 허용 음고 집합 (정렬)
 */
export function buildSieveSet(sieve, lo, hi, termsOverride = null) {
  const g = SIEVE_GRIDS[sieve?.grid] || 1;
  const terms = termsOverride || (Array.isArray(sieve?.terms) ? sieve.terms : []);
  const inter = sieve?.op === 'inter';
  const out = [];
  for (let k = Math.ceil(lo / g - 1e-9); k * g <= hi + 1e-9; k++) {
    const ok = !terms.length || (inter ? terms.every((t) => sieveTermHas(t, k)) : terms.some((t) => sieveTermHas(t, k)));
    if (ok) out.push(roundTo(k * g, 6));
  }
  return Float64Array.from(out);
}

/** Nearest element of a sorted set (the value itself when the set is empty). / 가장 가까운 원소 */
export function snapToSet(set, p) {
  const n = set.length;
  if (!n) return p;
  if (p <= set[0]) return set[0];
  if (p >= set[n - 1]) return set[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (set[mid] <= p) lo = mid;
    else hi = mid;
  }
  return p - set[lo] <= set[hi] - p ? set[lo] : set[hi];
}

// ==========================================================================
// Envelopes / 포락선
// ==========================================================================

/** Envelope value at x ∈ [0, 1]; always 0 at both ends (click-free). / 포락선 (양끝 0) */
export function envelopeAt(type, x, dur, attack, table = null) {
  if (x <= 0 || x >= 1) return 0;
  if (type === 'curve') {
    // the drawn shape, with cosine tapers of length Attack so both ends are 0 / 그린 모양 × 어택 길이의 코사인 테이퍼 (양끝 0)
    const a = clamp(attack / Math.max(1e-4, dur), 0.002, 0.5);
    const edge = x < a ? 0.5 * (1 - Math.cos((Math.PI * x) / a)) : x > 1 - a ? 0.5 * (1 - Math.cos((Math.PI * (1 - x)) / a)) : 1;
    return edge * (table ? tableAt(table, x) : 1);
  }
  if (type === 'tukey') {
    const a = clamp(attack / Math.max(1e-4, dur), 0.002, 0.5);
    if (x < a) return 0.5 * (1 - Math.cos((Math.PI * x) / a));
    if (x > 1 - a) return 0.5 * (1 - Math.cos((Math.PI * (1 - x)) / a));
    return 1;
  }
  if (type === 'expdecay') {
    const a = clamp(attack / Math.max(1e-4, dur), 0.005, 0.5);
    if (x < a) return 0.5 * (1 - Math.cos((Math.PI * x) / a));
    const tail = Math.min(1, (1 - x) / 0.05);
    return Math.exp((-6.9 * (x - a)) / (1 - a)) * tail;
  }
  const s = Math.sin(Math.PI * x);
  return s * s;
}

/** Envelope as n samples (Float32Array, first and last 0). / 포락선 샘플 배열 */
export function envelopeCurve(type, dur, attack, n = 48, out = null, table = null) {
  const arr = out && out.length === n ? out : new Float32Array(n);
  for (let i = 0; i < n; i++) arr[i] = envelopeAt(type, i / (n - 1), dur, attack, table);
  arr[0] = 0;
  arr[n - 1] = 0;
  return arr;
}

/** Gain-point positions per event for the bake (exact breakpoints for tukey/expdecay). */
function envelopeKnots(type, dur, attack) {
  if (type === 'hann') return ENV_POINTS.hann;
  const a = clamp(attack / Math.max(1e-4, dur), type === 'tukey' ? 0.002 : 0.005, 0.5);
  if (type === 'tukey') return [0, a / 2, a, 1 - a, 1 - a / 2, 1];
  if (type === 'curve') return [0, a / 2, a, ...[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].filter((u) => u > a + 0.01 && u < 1 - a - 0.01), 1 - a, 1 - a / 2, 1].filter((u, i, arr) => !i || u > arr[i - 1] + 1e-6);
  return [0, a / 2, a, a + (1 - a) * 0.2, a + (1 - a) * 0.5, 0.95, 1];
}

/** Gentle equal-loudness compensation (half of the inverse A-weighting, −6…+12 dB). */
export function equalLoudGain(midi) {
  const f = midiToFreq(midi);
  const f2 = f * f;
  const ra = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  const aDb = 20 * Math.log10(Math.max(1e-9, ra)) + 2.0;
  return Math.pow(10, clamp(-0.5 * aDb, -6, 12) / 20);
}

// ==========================================================================
// Event generation (the bake) / 이벤트 생성 (베이킹)
// ==========================================================================

let bakeCount = 0;
const cache = new Map(); // signature → result (LRU, 6 entries)
export const getBakeCount = () => bakeCount;

/**
 * Event list for a document — memoised by signature, so the same input returns the same
 * (identical) object and never re-generates during playback.
 * 문서의 이벤트 목록 (시그니처 캐시: 같은 입력이면 같은 객체).
 */
export function bakeCloudEvents(rawDoc) {
  const doc = normalizeCloudParams(rawDoc);
  const sig = cloudSignature(doc);
  const hit = cache.get(sig);
  if (hit) {
    cache.delete(sig);
    cache.set(sig, hit);
    return hit;
  }
  const res = generateCloudEvents(doc);
  res.sig = sig;
  bakeCount++;
  cache.set(sig, res);
  while (cache.size > 16) cache.delete(cache.keys().next().value); // room for every module / 모듈마다 하나
  return res;
}

/** Uncached generation (pure, deterministic). / 캐시 없는 생성 */
export function generateCloudEvents(rawDoc) {
  const doc = normalizeCloudParams(rawDoc);
  const T = doc.length;
  const { pitch, glide, duration, gain } = doc;
  const rT = subStream(doc.seed, 0);
  const rP = subStream(doc.seed, 1);
  const rG = subStream(doc.seed, 2);
  const rD = subStream(doc.seed, 3);
  const rA = subStream(doc.seed, 4);
  const rZ = subStream(doc.seed, 5); // third axis: its own stream, so the cloud of before is untouched / 세 번째 축 전용 난수열
  const third = doc.third;
  const tabs = {};
  for (const k of CURVE_KEYS) tabs[k] = curveTable(getCurve(doc, k), k);
  // Numbers that have a time curve: read from its table; the others stay the plain number (same arithmetic as before)
  // 시간 곡선이 있는 숫자는 표에서, 나머지는 숫자 그대로 (예전과 같은 계산)
  const xT = {};
  for (const k of EXTRA_CURVE_KEYS) { const c = storedCurve(doc, k); if (c) xT[k] = curveTable(c, k); }
  const xv = (k, tn, fb) => (xT[k] ? lookupTable(xT[k], tn) : fb);
  const masked = !!pitch.mask.enabled;
  if (masked) { tabs.maskLo = curveTable(pitch.mask.lo, 'maskLo'); tabs.maskHi = curveTable(pitch.mask.hi, 'maskHi'); }

  // 1. Inhomogeneous Poisson by inversion of Λ(t) (λ piecewise-constant per cell).
  //    Unit-rate arrivals E_k = Σ Exp(1) are mapped through Λ⁻¹. / 누적 강도 역변환
  const N = TABLE_N - 1;
  const dt = T / N;
  const cum = new Float64Array(N + 1);
  const lam = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    lam[i] = 0.5 * (tabs.density[i] + tabs.density[i + 1]);
    cum[i + 1] = cum[i] + lam[i] * dt;
  }
  const total = cum[N];
  const times = [];
  // Gap between unit-rate arrivals: Exp(1) (Poisson), or Gamma(k) / k — mean 1, so Λ still sets the count; k = 1 takes
  // the very draw of before. / 단위율 도착 간격: Exp(1) 또는 Gamma(k) / k (평균 1 → 개수는 Λ가 정함)
  const gap = (tn) => {
    const k = xT.timeShape ? lookupTable(xT.timeShape, tn) : doc.timing.shape;
    return k === 1 ? -Math.log(open01(rT)) : sampleGamma(rT, k) / k;
  };
  // exact: the place inside the table cell is (E − Λ_cell) / (λ·dt). Without it (documents from before 0.140) the
  // division by dt is left out as it always was, which puts every grain within dt² of the cell's start — a time grid.
  // A regularity other than 1 needs exact times. / 정확: 칸 안의 위치 = (E − Λ_칸) / (λ·dt). 예전 문서는 dt 나눗셈이 빠진 채로 유지 (시간 격자)
  const exact = doc.timing.exact || doc.timing.shape !== 1 || !!xT.timeShape;
  let E = gap(0);
  let cell = 0;
  let truncated = false;
  while (E < total) {
    if (times.length >= doc.maxEvents) { truncated = true; break; }
    while (cell < N - 1 && cum[cell + 1] <= E) cell++;
    const at = Math.min(T, (cell + (E - cum[cell]) / (exact ? lam[cell] * dt : lam[cell])) * dt);
    times.push(at);
    E += gap(at / T);
  }

  // 1b. Bursts on their own random stream (amount 0 = the cloud of before, bit for bit) / 버스트 전용 난수열
  let burstTruncated = false;
  if (doc.burst.amount > 0 || xT.burstAmount) {
    const b = burstTimes(times, xT.burstAmount ? { amount: (sec) => lookupTable(xT.burstAmount, sec / T), decay: doc.burst.decay } : doc.burst, T, subStream(doc.seed, 6), doc.maxEvents);
    times.length = 0;
    for (const x of b.times) times.push(x);
    burstTruncated = b.truncated;
  }
  truncated = truncated || burstTruncated;

  // 1c. Avalanches on their own random streams (amount 0 = the cloud of before) / 사태 전용 난수열
  let avRoot = null;
  let avOrder = null;
  if (doc.avalanche.amount > 0) {
    const av = avalancheTimes(times, doc.avalanche, T, subStream(doc.seed, 8), subStream(doc.seed, 9), doc.maxEvents);
    times.length = 0;
    for (const x of av.times) times.push(x);
    avRoot = av.root;
    avOrder = av.order;
    truncated = truncated || av.truncated;
  }
  const runPitch = avRoot ? new Float64Array(times.length).fill(NaN) : null; // pitch of the grain that started each run / 열을 시작한 그레인의 음고
  const runDir = avRoot ? new Int8Array(times.length) : null;
  const rRun = avRoot ? subStream(doc.seed, 11) : null;
  let isingLat = null; // built on first use, on its own random stream / 처음 쓸 때 전용 난수열로 생성
  const isingOn = [];

  // 2. Attributes / 속성
  const sieveSet = pitch.sieve.enabled ? buildSieveSet(pitch.sieve, pitch.min, pitch.max) : null;
  const useSieve = !!(sieveSet && sieveSet.length);
  const g = SIEVE_GRIDS[pitch.sieve.grid] || 1;
  const inSet = (p) => { const s = snapToSet(sieveSet, p); return Math.abs(s - p) < 1e-6; };
  const ev = { t0: [], dur: [], p0: [], p1: [], gain: [], pan: [], z: [], x0: [], y0: [], vx: [], vy: [] };
  let droppedSieve = 0;
  let prev = NaN;
  let move = 0; // last move of the Markov walk / 마르코프 보행의 직전 움직임
  // The band at tn: centre bc, half-width bw, hard ends bLo … bHi (the pitch range, or the tendency mask)
  // tn에서의 띠: 중심 bc, 반폭 bw, 끝 bLo … bHi (음고 범위 또는 경향 마스크)
  let bc = 0; let bw = 0; let bLo = pitch.min; let bHi = pitch.max;
  const band = (tn) => {
    const k = clamp(lookupTable(tabs.collapse, tn), 0, 1);
    if (!masked) { bc = lookupTable(tabs.center, tn); bw = lookupTable(tabs.width, tn) * (1 - k); return; }
    const a = lookupTable(tabs.maskLo, tn);
    const b = lookupTable(tabs.maskHi, tn);
    bLo = clamp(Math.min(a, b), pitch.min, pitch.max);
    bHi = clamp(Math.max(a, b), pitch.min, pitch.max);
    bc = 0.5 * (bLo + bHi);
    bw = 0.5 * (bHi - bLo) * (1 - k);
  };
  let pink = null; // 1/f source, made on first use / 처음 쓸 때 만듦
  const pdfA = pitch.dist === 'custom' ? buildPdfSampler(pitch.pdf) : null;
  const pdfB = pdfA && pitch.pdfMorph ? buildPdfSampler(pitch.pdfEnd) : null;
  const drawPitch = (tn) => {
    band(tn);
    const c = bc;
    const w = bw;
    if (pitch.dist === 'brownian') {
      if (!Number.isFinite(prev)) prev = c;
      const lo = Math.max(bLo, c - w);
      const hi = Math.min(bHi, c + w);
      prev = hi > lo ? reflectInto(prev + brownianStep(rP, xv('brownStep', tn, pitch.brownStep), pitch.brownDrift), lo, hi) : clamp(c, bLo, bHi);
      return prev;
    }
    if (pitch.dist === 'ou') {
      // pulled back to the centre, pushed by a Gaussian step, kept inside the band / 중심으로 끌리고 가우스 보폭으로 밀리며 띠 안에 머묾
      if (!Number.isFinite(prev)) prev = c;
      const lo = Math.max(bLo, c - w);
      const hi = Math.min(bHi, c + w);
      prev = hi > lo ? reflectInto(prev + clamp(xv('ouPull', tn, pitch.ouPull), 0, 1) * (c - prev) + xv('ouStep', tn, pitch.ouStep) * sampleGauss(rP), lo, hi) : clamp(c, bLo, bHi);
      return prev;
    }
    if (pitch.dist === 'pink') {
      if (!pink) pink = createPinkSource(rP);
      return clamp(c + w * pink.next(), bLo, bHi);
    }
    if (pitch.dist === 'custom') {
      // the drawn density over c − w … c + w; with the morph on, the end shape is taken with probability tn
      // 그린 밀도 (c − w … c + w); 모프가 켜져 있으면 확률 tn으로 끝 모양에서 뽑음
      const smp = pdfB && rP() < tn ? pdfB : pdfA;
      return clamp(c - w + 2 * w * smp.draw(rP()), bLo, bHi);
    }
    if (pitch.dist === 'ising') {
      if (!isingLat) isingLat = isingLattice({ temp: pitch.isingTemp, tempEnd: pitch.isingTempEnd, fill: pitch.isingFill }, subStream(doc.seed, 10));
      const rows = isingRows(isingLat, tn, isingOn);
      const row = rows.length ? rows[Math.min(rows.length - 1, Math.floor(rP() * rows.length))] : Math.floor(rP() * ISING_ROWS);
      return clamp(c - w + ((row + rP()) / ISING_ROWS) * 2 * w, bLo, bHi);
    }
    if (pitch.dist === 'markov') {
      if (!Number.isFinite(prev)) { prev = c; move = rP() < 0.5 ? -1 : 1; }
      const lo = Math.max(bLo, c - w);
      const hi = Math.min(bHi, c + w);
      move = markovMove(rP, move, xv('markovStay', tn, pitch.markovStay));
      const next = prev + move * xv('markovStep', tn, pitch.markovStep);
      if (hi > lo && (next < lo || next > hi)) move = -move; // a wall turns the walk round / 벽에서 방향 전환
      prev = hi > lo ? reflectInto(next, lo, hi) : clamp(c, bLo, bHi);
      return prev;
    }
    // under a mask a law without ends takes half the half-height as its scale, so most grains fall inside
    // 마스크 아래에서 끝이 없는 법칙은 반폭의 절반을 척도로 써서 대부분이 안에 들어옴
    const sw = masked && isUnboundedDist(pitch.dist) ? 0.5 * w : w;
    const al = xT.levyAlpha ? lookupTable(xT.levyAlpha, tn) : pitch.levyAlpha;
    let p = c + sw * sampleStd(pitch.dist, rP, al);
    for (let k = 0; k < 8 && (p < bLo || p > bHi); k++) p = c + sw * sampleStd(pitch.dist, rP, al);
    return clamp(p, bLo, bHi);
  };
  const drawDur = (tn) => {
    const { min, max } = duration;
    const mean = xv('durMean', tn, duration.mean);
    let d;
    if (duration.dist === 'uniform') d = min + (max - min) * rD();
    else if (duration.dist === 'lognormal') { const sg = 0.6; d = Math.exp(Math.log(Math.max(1e-3, mean)) - 0.5 * sg * sg + sg * sampleGauss(rD)); }
    else d = -Math.log(open01(rD)) * mean;
    return clamp(d, Math.min(min, max), Math.max(min, max));
  };

  // Plasma swing on its own random stream (amount 0 = the cloud of before, bit for bit) / 플라스마 출렁임 전용 난수열
  const swing = doc.plasma.amount > 0 || xT.plasmaAmount ? createPlasmaSwing(doc.plasma, subStream(doc.seed, 7)) : null;

  for (let ti = 0; ti < times.length; ti++) {
    const t0 = times[ti];
    const tn = t0 / T;
    let p0 = drawPitch(tn);
    const lo0 = bLo; // the mask at the start of the grain / 그레인 시작 시각의 마스크
    const hi0 = bHi;
    if (avRoot) {
      // inside an avalanche the grains step away from the one that started it / 사태 안에서는 시작 그레인에서 한 걸음씩 멀어짐
      const r0 = avRoot[ti];
      if (avOrder[ti] === 0) { runPitch[ti] = p0; runDir[ti] = rRun() < 0.5 ? -1 : 1; } else if (doc.avalanche.spread > 0 && Number.isFinite(runPitch[r0])) p0 = clamp(runPitch[r0] + runDir[r0] * avOrder[ti] * doc.avalanche.spread, pitch.min, pitch.max);
    }
    if (swing) p0 = clamp(p0 + xv('plasmaAmount', tn, doc.plasma.amount) * swing.at(t0, lookupTable(tabs.density, tn)), pitch.min, pitch.max);
    let d = drawDur(tn);
    const up = rG() < clamp(xv('upBias', tn, glide.upBias), 0, 1);
    const mag = Math.abs(xv('slopeMean', tn, glide.slopeMean) + xv('slopeSpread', tn, glide.slopeSpread) * sampleGauss(rG));
    const gRaw = xv('gainBase', tn, gain.base) * (1 + xv('gainSpread', tn, gain.spread) * sampleUniform(rA));
    const pan = sampleUniform(rA);
    // third coordinate and what the mode reads from the same stream (always 4 draws per grain)
    // 세 번째 좌표와 모드별 값 (그레인마다 항상 4번 뽑음)
    const zc = lookupTable(tabs.third, tn);
    const zw = lookupTable(tabs.thirdW, tn);
    const z = clamp(zc + 0.5 * zw * clamp(sampleStd(third.dist, rZ, 1.5), -4, 4), 0, 1);
    const u1 = sampleUniform(rZ);
    const ang = 2 * Math.PI * rZ();
    let x0 = 0; let y0 = 0; let vx = 0; let vy = 0;
    if (third.mode === 'space') {
      const az = ((z - 0.5) * third.azRange * Math.PI) / 180;
      const dd = Math.max(NEAR_DIST, third.distance * (1 + third.distSpread * u1));
      x0 = dd * Math.sin(az); y0 = dd * Math.cos(az);
    } else if (third.mode === 'physical') {
      x0 = (z - 0.5) * third.room; y0 = third.depth + third.depthSpread * u1;
      vx = third.speed * Math.cos(ang); vy = third.speed * Math.sin(ang);
    }
    d = Math.min(d, T - t0);
    if (d < 0.03) continue; // too close to the end / 끝에 너무 가까움
    let p1;
    if (glide.mode === 'target') {
      p1 = drawPitch(Math.min(1, (t0 + d) / T));
      if ((p1 > p0) !== up && p1 !== p0) [p0, p1] = [p1, p0];
    } else {
      p1 = p0 + (up ? 1 : -1) * mag * d;
    }
    p1 = clamp(p1, pitch.min, pitch.max);
    if (masked) {
      // the whole grain stays between the two lines: its start at its start time, its end at its end time
      // 그레인 전체가 두 선 사이에: 시작은 시작 시각의, 끝은 끝 시각의 경계 안
      p0 = clamp(p0, lo0, hi0);
      band(Math.min(1, (t0 + d) / T));
      p1 = clamp(p1, bLo, bHi);
    }
    if (useSieve) {
      if (!pitch.snapSieve) {
        const r0 = Math.round(p0 / g) * g;
        if (!inSet(r0)) { droppedSieve++; continue; }
        p0 = r0;
      } else p0 = snapToSet(sieveSet, p0);
      p1 = snapToSet(sieveSet, p1);
    }
    let gv = gRaw;
    if (gain.pitchComp === 'equalLoud') gv *= equalLoudGain(0.5 * (p0 + p1));
    ev.t0.push(t0); ev.dur.push(d); ev.p0.push(p0); ev.p1.push(p1); ev.gain.push(clamp(gv, 0, 1)); ev.pan.push(pan);
    ev.z.push(z); ev.x0.push(x0); ev.y0.push(y0); ev.vx.push(vx); ev.vy.push(vy);
  }

  // 3. Polyphony cap: drop the quietest (then oldest, then lowest index). / 폴리포니 제한
  const n0 = ev.t0.length;
  const keep = new Uint8Array(n0).fill(1);
  const active = [];
  const maxPoly = doc.maxPolyphony;
  let droppedPoly = 0;
  for (let i = 0; i < n0; i++) {
    for (let k = active.length - 1; k >= 0; k--) if (ev.t0[active[k]] + ev.dur[active[k]] <= ev.t0[i]) active.splice(k, 1);
    if (active.length < maxPoly) { active.push(i); continue; }
    let victim = i;
    for (const j of active) {
      const a = ev.gain[j];
      const b = ev.gain[victim];
      if (a < b || (a === b && (ev.t0[j] < ev.t0[victim] || (ev.t0[j] === ev.t0[victim] && j < victim)))) victim = j;
    }
    keep[victim] = 0;
    droppedPoly++;
    if (victim !== i) { active.splice(active.indexOf(victim), 1); active.push(i); }
  }

  // 4. Struct-of-arrays / SoA 배열
  let n = 0;
  for (let i = 0; i < n0; i++) n += keep[i];
  const out = { n, t0: new Float32Array(n), dur: new Float32Array(n), p0: new Float32Array(n), p1: new Float32Array(n), gain: new Float32Array(n), pan: new Float32Array(n), z: new Float32Array(n), x0: new Float32Array(n), y0: new Float32Array(n), vx: new Float32Array(n), vy: new Float32Array(n) };
  let maxDur = 0;
  let sumDur = 0;
  for (let i = 0, j = 0; i < n0; i++) {
    if (!keep[i]) continue;
    out.t0[j] = ev.t0[i]; out.dur[j] = ev.dur[i]; out.p0[j] = ev.p0[i]; out.p1[j] = ev.p1[i]; out.gain[j] = ev.gain[i]; out.pan[j] = ev.pan[i];
    out.z[j] = ev.z[i]; out.x0[j] = ev.x0[i]; out.y0[j] = ev.y0[i]; out.vx[j] = ev.vx[i]; out.vy[j] = ev.vy[i];
    maxDur = Math.max(maxDur, out.dur[j]);
    sumDur += out.dur[j];
    j++;
  }
  out.maxDur = maxDur;
  out.length = T;
  out.envelope = gain.envelope;
  out.attack = gain.attack;
  out.envTable = envelopeTableOf(gain);
  // grain path: shapes[k − 1] is the table of the grains with shapeIx = k (0 = straight) / 그레인 궤적 표
  const shape = glide.shapeOn ? grainShapeTable(glide.shape) : null;
  out.shapes = shape ? [shape] : [];
  out.shapeIx = shape ? new Uint8Array(n).fill(1) : null;
  Object.assign(out, thirdFlags(third, out));
  out.stats = {
    generated: times.length,
    expected: total,
    truncated,
    droppedSieve,
    droppedPoly,
    timeGrid: exact ? 0 : dt, // seconds between possible grain starts (0 = exact) / 그레인 시작 격자 (0 = 정확)
    events: n,
    maxOverlap: maxOverlap(out),
    meanOverlap: sumDur / T,
    sieveSize: sieveSet ? sieveSet.length : 0,
  };
  out.levelScale = gain.autoLevel ? 1 / Math.sqrt(Math.max(1, out.stats.meanOverlap)) : 1;
  return out;
}

/** Maximum number of simultaneously sounding events (extended by `pad` seconds). / 최대 중첩 */
export function maxOverlap(ev, pad = 0, mask = null) {
  const pts = [];
  for (let i = 0; i < ev.n; i++) {
    if (mask && !mask[i]) continue;
    pts.push([ev.t0[i], 1], [ev.t0[i] + ev.dur[i] + pad, -1]);
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // ends before starts at equal times / 같은 시각엔 끝 먼저
  let cur = 0;
  let best = 0;
  for (const [, d] of pts) { cur += d; if (cur > best) best = cur; }
  return best;
}

/** First event index whose t0 ≥ sec (events are sorted by t0). / 이분 탐색 */
export function lowerBound(t0, n, sec) {
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t0[mid] < sec) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** MIDI of event i at absolute time sec (straight line in MIDI = exponential in Hz). */
export const eventMidiAt = (ev, i, sec) => eventMidiU(ev, i, clamp((sec - ev.t0[i]) / ev.dur[i], 0, 1));

/** How the event list reads the third axis: { third, spatial, doppler, brightDb, shelf }. / 세 번째 축을 읽는 방식 */
export function thirdFlags(third, ev) {
  const spatial = third.mode !== 'timbre';
  let shelf = false;
  if (!spatial && third.brightDb > 0) for (let i = 0; i < ev.n && !shelf; i++) shelf = Math.abs(ev.z[i] - 0.5) > 1e-6;
  return { third: third.mode, spatial, doppler: third.mode === 'physical' && third.speed > 0 ? third.doppler : 0, brightDb: third.brightDb, shelf };
}

/** Position of a grain (m; x right, y front) and its distance at u ∈ [0, 1] of its life. / 그레인의 위치와 거리 */
export function eventPosU(ev, i, u, out = { x: 0, y: 0, d: 0 }) {
  const s = u * ev.dur[i];
  out.x = ev.x0[i] + ev.vx[i] * s;
  out.y = ev.y0[i] + ev.vy[i] * s;
  out.d = Math.max(NEAR_DIST, Math.hypot(out.x, out.y));
  return out;
}

/** Doppler shift of a grain in semitones at u (0 unless the cloud is physical and moves). / 도플러 이동 (반음) */
export function eventDopplerU(ev, i, u) {
  if (!(ev.doppler > 0)) return 0;
  const s = u * ev.dur[i];
  const x = ev.x0[i] + ev.vx[i] * s;
  const y = ev.y0[i] + ev.vy[i] * s;
  const d = Math.hypot(x, y);
  if (d < 1e-6) return 0;
  const vr = (x * ev.vx[i] + y * ev.vy[i]) / d; // radial speed, + = moving away / 시선 속도 (+ = 멀어짐)
  return 12 * Math.log2(SOUND_SPEED / (SOUND_SPEED + clamp(vr, -0.9 * SOUND_SPEED, 10 * SOUND_SPEED))) * ev.doppler;
}

/** How far a grain is on its way from p0 to p1 at u: u itself on a straight glide, else its path s(u). / 그레인이 간 정도 */
export function eventShapeU(ev, i, u) {
  const ix = ev.shapeIx ? ev.shapeIx[i] : 0;
  return ix ? tableAt(ev.shapes[ix - 1], u) : u;
}

/** True when the pitch line of grain i is not straight (a drawn path, or Doppler). / 음고 선이 직선이 아닌가 */
export const eventBent = (ev, i) => ev.doppler > 0 || !!(ev.shapeIx && ev.shapeIx[i]);

/** True when some grain of the list may be bent. / 휜 그레인이 있을 수 있는가 */
export const eventsBent = (ev) => ev.doppler > 0 || !!(ev.shapeIx && ev.shapes?.length);

/** Heard pitch of a grain at u ∈ [0, 1]: its glide (straight, or along its path) plus the Doppler shift. / 그레인의 들리는 음고 */
export const eventMidiU = (ev, i, u) => ev.p0[i] + (ev.p1[i] - ev.p0[i]) * eventShapeU(ev, i, u) + (ev.doppler > 0 ? eventDopplerU(ev, i, u) : 0);

/** Level (0 … 1) and stereo position (−1 … 1) of a grain at u, from its place around the listener. / 위치에서 얻는 레벨·팬 */
export function eventSpaceU(ev, i, u, out = { gain: 1, pan: 0 }) {
  const s = u * ev.dur[i];
  const x = ev.x0[i] + ev.vx[i] * s;
  const y = ev.y0[i] + ev.vy[i] * s;
  const d = Math.max(NEAR_DIST, Math.hypot(x, y));
  out.gain = Math.min(1, 1 / d); // 1/d from 1 m; nearer than 1 m it does not get louder / 1 m 기준 1/d
  out.pan = clamp(x / d, -1, 1);
  return out;
}

/** Points [{ u, m }] of a grain's pitch line: its two ends, plus inner points when Doppler bends it. / 음고 선의 점들 */
export function eventPitchPoints(ev, i, inner = 7) {
  if (!eventBent(ev, i)) return [{ u: 0, m: ev.p0[i] }, { u: 1, m: ev.p1[i] }];
  if (ev.shapeIx && ev.shapeIx[i]) inner = Math.max(inner, 15); // a drawn path needs more points / 그린 궤적은 점이 더 필요
  const out = [];
  for (let k = 0; k <= inner + 1; k++) { const u = k / (inner + 1); out.push({ u, m: eventMidiU(ev, i, u) }); }
  return out;
}

/** Pitch histogram of event onsets within [tA, tB). / 구간 피치 히스토그램 */
export function pitchHistogram(ev, tA, tB, lo, hi, binW = 0.5) {
  const bins = Math.max(1, Math.ceil((hi - lo) / binW));
  const counts = new Float64Array(bins);
  let total = 0;
  for (let i = lowerBound(ev.t0, ev.n, tA); i < ev.n && ev.t0[i] < tB; i++) {
    const b = Math.floor((ev.p0[i] - lo) / binW);
    if (b >= 0 && b < bins) counts[b]++;
    total++;
  }
  return { counts, total, bins, binW };
}

// ==========================================================================
// Lanes (interval-graph colouring) & Glissando voices / 레인 할당 · 글리산도 보이스
// ==========================================================================

/**
 * Greedy colouring in start order: each event goes to the lowest lane that is free (previous
 * end + gap ≤ t0). The lane count equals the maximum overlap of the gap-extended intervals.
 * 시작 순 그리디: 가장 앞의 빈 레인에 배치 → 레인 수 = 최대 중첩.
 */
export function assignLanes(ev, { gap = LANE_GAP_SEC, mask = null } = {}) {
  const lane = new Int32Array(ev.n).fill(-1);
  const free = [];
  for (let i = 0; i < ev.n; i++) {
    if (mask && !mask[i]) continue;
    let l = 0;
    while (l < free.length && free[l] > ev.t0[i] + 1e-9) l++;
    if (l === free.length) free.push(0);
    free[l] = ev.t0[i] + ev.dur[i] + gap;
    lane[i] = l;
  }
  return { lane, laneCount: free.length };
}

/**
 * Keep events so that at most maxLanes lanes are needed: loudest first, accepted only if the
 * binned coverage stays below maxLanes (conservative → never exceeds). / 레인 상한 맞추기
 */
export function selectForLanes(ev, maxLanes = MAX_BAKE_VOICES, gap = LANE_GAP_SEC) {
  const all = new Uint8Array(ev.n).fill(1);
  if (maxOverlap(ev, gap) <= maxLanes) return { mask: all, dropped: 0 };
  const BIN = 0.005;
  const bins = new Uint16Array(Math.ceil((ev.length + gap + 1) / BIN) + 2);
  const order = Array.from({ length: ev.n }, (_, i) => i).sort((a, b) => ev.gain[b] - ev.gain[a] || ev.t0[a] - ev.t0[b] || a - b);
  const mask = new Uint8Array(ev.n);
  let dropped = 0;
  for (const i of order) {
    const a = Math.floor(ev.t0[i] / BIN);
    const b = Math.floor((ev.t0[i] + ev.dur[i] + gap) / BIN);
    let ok = true;
    for (let k = a; k <= b; k++) if (bins[k] >= maxLanes) { ok = false; break; }
    if (!ok) { dropped++; continue; }
    for (let k = a; k <= b; k++) bins[k]++;
    mask[i] = 1;
  }
  return { mask, dropped };
}

/**
 * Convert the cached events into ≤ maxVoices Glissando voices (one lane or lane chunk each).
 * Pitch is EXACT: log-Hz glides are straight lines in MIDI, and the voice maps y linearly to
 * MIDI between F0 and F1 (logScale). Envelopes become gain points; pan and phase are lost.
 * 이벤트 → 글리산도 보이스 (음고는 정확, 포락선은 게인 포인트 근사, pan·위상 손실).
 * @returns {{ voices: object[], report: object }}
 */
export function cloudEventsToVoices(ev, helpers, { maxVoices = MAX_BAKE_VOICES, anchorBudget = 128, timbre = {}, gap = LANE_GAP_SEC } = {}) {
  const { mask, dropped } = selectForLanes(ev, maxVoices, gap);
  const { lane, laneCount } = assignLanes(ev, { gap, mask });
  const lanes = Array.from({ length: laneCount }, () => []);
  for (let i = 0; i < ev.n; i++) if (lane[i] >= 0) lanes[lane[i]].push(i);
  const knots = (i) => envelopeKnots(ev.envelope, ev.dur[i], ev.attack);
  const perEvent = Math.max(2, (ev.n ? knots(0).length : 0) || 7, ev.shapeIx && ev.shapes?.length ? 17 : 0); // a drawn grain path: 17 pitch points per grain / 그린 궤적: 그레인당 음고 점 17개
  let budget = Math.max(16, anchorBudget);
  const chunksFor = (b) => lanes.reduce((s, L) => s + Math.max(1, Math.ceil(L.length / Math.max(1, Math.floor(b / perEvent)))), 0);
  while (chunksFor(budget) > maxVoices && budget < 4096) budget *= 2;
  const perChunk = Math.max(1, Math.floor(budget / perEvent));
  const wave = { sine: 0.8, tri: 0.3, saw: 0.05, sqr: 0, rich: 0.1 };
  for (const k of Object.keys(wave)) if (Number.isFinite(timbre[k])) wave[k] = clamp(timbre[k], 0, 1);

  const voices = [];
  let maxPts = 0;
  lanes.forEach((L, li) => {
    for (let c = 0; c * perChunk < L.length && voices.length < maxVoices; c++) {
      const idx = L.slice(c * perChunk, (c + 1) * perChunk);
      const first = idx[0];
      const last = idx[idx.length - 1];
      const start = ev.t0[first];
      const end = ev.t0[last] + ev.dur[last];
      const dur = Math.max(0.05, end - start);
      let lo = Infinity;
      let hi = -Infinity;
      let gMax = 0;
      for (const i of idx) {
        for (const q of eventPitchPoints(ev, i)) { lo = Math.min(lo, q.m); hi = Math.max(hi, q.m); }
        gMax = Math.max(gMax, ev.gain[i]);
      }
      if (hi - lo < 0.01) hi = lo + 1;
      const f0Hz = roundTo(midiToFreq(lo), 3);
      const f1Hz = roundTo(midiToFreq(hi), 3);
      const loM = freqToMidi(f0Hz);
      const hiM = freqToMidi(f1Hz);
      const yOf = (m) => roundTo((m - loM) / (hiM - loM), 6);
      const xOf = (sec) => clamp((sec - start) / dur, 0, 1);
      const customPoints = [];
      const gainPoints = [];
      const push = (arr, x, y) => {
        const px = arr.length ? Math.max(roundTo(x, 7), arr[arr.length - 1].x + 1e-7) : 0;
        arr.push({ x: Math.min(1, px), y, handles: [] });
      };
      let prevEnd = -Infinity;
      let prevY = 0;
      for (const i of idx) {
        // Hold the previous end pitch through the silence, jump in the last JUMP_SEC before the
        // onset (gain is 0 there). / 무음 구간에서는 직전 끝음 유지, 시작 직전 JUMP_SEC에서 점프
        const holdAt = ev.t0[i] - JUMP_SEC;
        if (holdAt > prevEnd + 1e-4) push(customPoints, xOf(holdAt), prevY);
        // the grain's line: two ends, or more points where Doppler bends it (physical cloud) / 도플러로 휘면 점을 더 둠
        const line = eventPitchPoints(ev, i);
        for (const q of line) push(customPoints, xOf(ev.t0[i] + q.u * ev.dur[i]), yOf(q.m));
        prevEnd = ev.t0[i] + ev.dur[i];
        prevY = yOf(line[line.length - 1].m);
        const g = gMax > 0 ? ev.gain[i] / gMax : 0;
        for (const u of knots(i)) push(gainPoints, xOf(ev.t0[i] + u * ev.dur[i]), roundTo(g * envelopeAt(ev.envelope, u, ev.dur[i], ev.attack, ev.envTable), 5));
      }
      customPoints[customPoints.length - 1].x = 1;
      gainPoints[gainPoints.length - 1].x = 1;
      maxPts = Math.max(maxPts, customPoints.length, gainPoints.length);
      const part = L.length > perChunk ? `·${c + 1}` : '';
      voices.push(helpers.createDefaultVoice(helpers.startIndex + voices.length, {
        name: `Cloud L${li + 1}${part}`,
        startTime: roundTo(start, 6),
        duration: roundTo(dur, 6),
        baseGain: roundTo(clamp(gMax * ev.levelScale * 1.4, 0, 1.5), 4),
        f0Hz, f1Hz, f0Fine: 0, f1Fine: 0,
        logScale: true,
        timbreMode: timbreSpecMode(timbre), // Mix or ƒ(x) carried into the baked voice / 믹스·ƒ(x)를 베이킹 보이스에 그대로
        timbreFunc: timbreSpecFunc(timbre),
        timbre: { ...wave },
        engine: 'custom',
        lastNonCustomEngine: 'harmonic',
        customPoints,
        gainMode: 'points',
        gainUnit: 'amp',
        gainPoints,
      }));
    }
  });
  const kept = mask.reduce((s, x) => s + x, 0);
  return { voices, report: { lanes: laneCount, voices: voices.length, kept, dropped, anchorBudget: budget, maxPoints: maxPts } };
}

/** MIDI of a baked voice at absolute time sec (reads its custom points). / 보이스 음고 */
export function voiceMidiAt(v, sec) {
  const y = evalPiecewiseBezierPoints(v.customPoints, (sec - v.startTime) / v.duration);
  const lo = freqToMidi(v.f0Hz);
  const hi = freqToMidi(v.f1Hz);
  return lo + y * (hi - lo);
}
