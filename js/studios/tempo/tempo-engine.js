/**
 * Flexatone — studios/tempo/tempo-engine.js
 * Layer 2 (studios, pure): Tempo Studio maths — tempo canons / phasing.
 * 계층 2 (순수): 템포 스튜디오 수학 — 템포 캐논 / 페이징.
 *
 * One subject S(τ), τ ∈ [0, L), is played by several voices at different tempo curves r_i(u):
 *   score position   s_i(u) = s0_i + ∫₀ᵘ r_i(x) dx          (u = piece time 0…T, r = ×speed)
 *   sound            pitch_i(u) = S(s_i(u) mod L)  (loop)  ·  silent while s_i < 0 (not entered yet)
 * `rate` has the same meaning as core/tempo.js `tempoRate` (2 = twice as fast). The Tempo Manager
 * (master × instance) would multiply on top of this: effective = managerRate × r_i(u).
 *
 * Integration: trapezoid on N = 2000 steps per voice, cached as Float64Array; inside a step the
 * rate is linear, so s(u) is the exact quadratic and the inverse (score → time) is closed-form
 * after a binary search. Constant rates take the analytic path s = s0 + r·u.
 * Everything is computed once per *timing signature* (bakeTempo) — playback only reads arrays.
 * 시그니처가 바뀔 때만 한 번 계산하고, 재생은 배열 조회만 함.
 *
 * No DOM / Audio / appState here. / DOM·오디오·appState 사용 안 함.
 */

import { clamp, roundTo, createSeededRandom, rdpSimplify } from '../../core/math-utils.js';
import { evaluateCurveObjectY, PARAM_SCHEMAS } from '../../modules/curve-engine.js';
import { slotEngineIds } from '../../modules/engine-traits.js';
import { RATE_MIN, RATE_MAX, PROPER_BETA_MAX, clampRate, getTempoLaw, hasTempoLaw, tempoLawIds, normalizeLawParams, convergeRatio, properRate, meetPoints } from './tempo-laws.js';
import { normalizeVoiceSet, applyVoiceSet } from './tempo-voiceset.js';
import { normalizeFnSubject, normalizeVoiceSubject, normalizeVoicePitch, isPlainVoiceSubject, isPlainVoicePitch, transformSubject, voicePitchFn } from './tempo-subject.js';

export { RATE_MIN, RATE_MAX, PROPER_BETA_MAX, convergeRatio, properRate };
export const INTEGRATION_STEPS = 2000;
export const BAKE_RATE = 400; // audio curve points per second / 오디오 곡선 샘플 속도
export const MAX_TEMPO_VOICES = 16;
export const MAX_SUBJECT_NOTES = 48;
export const LENGTH_MIN = 2;
export const LENGTH_MAX = 300;
export const ATTACK_SEC = 0.01; // note attack ramp (real seconds) / 어택 램프
export const RELEASE_SEC = 0.008; // note release ramp / 릴리즈 램프
export const STEP_RAMP_SEC = 0.01; // 'steps' bake: pitch ramp at a re-attack
export const LEGATO_RAMP_SEC = 0.06; // 'continuous' bake: glide that joins a re-attack
export const MAX_BEATS_PER_VOICE = 20000;
/** The tempo laws (tempo-laws.js: one registerTempoLaw() call each). / 빠르기 법칙 목록 */
export const TEMPO_MODES = Object.freeze(tempoLawIds());
export const TEMPO_SCALES = Object.freeze(['lin', 'log']);
export const BAKE_MODES = Object.freeze(['continuous', 'steps']);
export const PULSE_KINDS = Object.freeze(['click', 'tick']);
export const SUBJECT_SOURCES = Object.freeze(['editor', 'function', 'glissandoVoice', 'curve']); // function = a curve engine · curve = a received line (trajectory send) / 함수 = 곡선 엔진 · curve = 받은 선
/** Engines of a tempo curve: the shared list of the slot (modules/engine-traits.js). / 템포 곡선의 엔진 = 슬롯 공용 목록 */
export const CURVE_ENGINES = Object.freeze(slotEngineIds('tempo.curve'));
export const PRESET_IDS = Object.freeze(['nancarrow', 'reich', 'fan', 'golden', 'stagger', 'twins', 'accel', 'swarm', 'meet', 'mirror', 'sweep']);
export const PHI = (1 + Math.sqrt(5)) / 2;

const COLORS = ['#38bdf8', '#f59e0b', '#a78bfa', '#34d399', '#f472b6', '#facc15', '#fb7185', '#22d3ee'];
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

// ==========================================================================
// Document factories / 문서 팩토리
// ==========================================================================

/**
 * A stored tempo curve can be used: an engine of the slot, and drawn points (custom, edited in an envelope window)
 * only with at least two of them. / 쓸 수 있는 템포 곡선: 슬롯의 엔진, 그린 점(custom)은 두 개 이상일 때만
 */
export const okTempoCurve = (engine, c) => CURVE_ENGINES.includes(engine) && (engine !== 'custom' || (Array.isArray(c?.customPoints) && c.customPoints.length >= 2));

/** Compact curve object for a tempo curve (engine + only its own params). / 템포 곡선 객체 */
export function createTempoCurve(engine = 'expo', over = {}) {
  const c = { engine: CURVE_ENGINES.includes(engine) ? engine : 'expo', reverse: false, inverse: false };
  for (const s of PARAM_SCHEMAS[c.engine] || []) if ('default' in s) c[s.key] = s.default;
  if (c.engine === 'expo') Object.assign(c, { expMode: 'exp', expK: 3 });
  if (c.engine === 'harmonic') Object.assign(c, { alpha: 57.5, x1: 0.25, x2: 0.75, symLock: true });
  if (c.engine === 'bezier') Object.assign(c, { bezX1: 0.15, bezY1: 0.85, bezX2: 0.85, bezY2: 0.15 });
  if (c.engine === 'plateau') Object.assign(c, { platTm: 0.5, platYm: 0.5, platW: 0.25 });
  if (c.engine === 'trig') Object.assign(c, { trigFn: 'sin', trigX0: 0, trigX1: 0.5, trigNorm: true, trigAmp: 1, trigBias: 0 });
  if (c.engine === 'damped') Object.assign(c, { dampC1: true, dampT0: 0.35, dampA: 0.35, dampN: 4, dampK: 2.5 });
  return Object.assign(c, over);
}

export function createTempoVoice(index = 0, over = {}) {
  const { tempo, timbre, ...rest } = over;
  return {
    id: `tv${index + 1}`,
    name: `Voice ${index + 1}`,
    color: COLORS[index % COLORS.length],
    muted: false,
    solo: false,
    start: 0,
    transpose: 0,
    octaveShift: 0,
    tempo: { mode: 'const', ratio: 1, curve: createTempoCurve('expo'), lo: 0.5, hi: 2, scale: 'log', ...(tempo || {}) },
    loop: true,
    timbre: { sine: 0.7, tri: 0.3, saw: 0.08, sqr: 0, rich: 0.1, ...(timbre || {}) },
    baseGain: 0.7,
    ...rest,
  };
}

const n = (midi, dur = 1, glide = 0) => ({ midi, dur, glide });

/** Original 12-note subject used by the canon presets (not a quotation). / 캐논용 주제 */
const CANON_SUBJECT = [n(60, 1), n(63, 0.5), n(67, 0.5), n(65, 1), n(70, 1, 0.4), n(68, 0.5), n(67, 0.5), n(63, 1), n(62, 0.5, 0.3), n(60, 0.5), n(67, 1), n(55, 2, 0.25)];
const PHASE_SUBJECT = [n(64, 0.5), n(66, 0.5), n(71, 0.5), n(73, 0.5), n(74, 0.5), n(66, 0.5), n(64, 0.5), n(73, 0.5), n(71, 0.5), n(66, 0.5), n(74, 0.5), n(73, 0.5)];
const FAN_SUBJECT = [n(57, 1), n(60, 1), n(64, 1, 0.5), n(62, 1), n(59, 1), n(55, 1, 0.5), n(57, 2)];

function baseDoc(over) {
  return {
    seed: 1,
    subject: { notes: CANON_SUBJECT.map((x) => ({ ...x })), source: 'editor', voiceIndex: 0, bpmRef: 120 },
    length: 40,
    voices: [],
    activeVoiceId: 'tv1',
    converge: { enabled: false, Tc: 30, sc: 0, ratios: [3, 4, 5], r0: 0.25, preset: 'custom' },
    phasing: { enabled: false, epsilon: 0.01 },
    pulse: { audible: true, kind: 'click', accentFirst: true, level: 0.5 },
    quantizeBake: 'continuous',
    preset: 'custom',
    ...over,
  };
}

/** The presets. / 프리셋 */
export const TEMPO_PRESETS = Object.freeze({
  nancarrow: () => baseDoc({
    preset: 'nancarrow',
    length: 40,
    // sc = 5·L (L = 5 s): every voice hits its accented loop start together at Tc / Tc에서 모든 루프 시작이 일치
    converge: { enabled: true, Tc: 30, sc: 25, ratios: [3, 4, 5], r0: 0.25, preset: 'nancarrow' },
    voices: [-12, 0, 12].map((tr, i) => createTempoVoice(i, { name: `${[3, 4, 5][i]}`, transpose: tr, tempo: { mode: 'converge' } })),
  }),
  reich: () => baseDoc({
    preset: 'reich',
    length: 45, // 2 voices × 30 loops ≤ 64 baked voices / 베이킹 64개 이내
    subject: { notes: PHASE_SUBJECT.map((x) => ({ ...x })), source: 'editor', voiceIndex: 0, bpmRef: 240 },
    phasing: { enabled: true, epsilon: 0.01 },
    pulse: { audible: true, kind: 'tick', accentFirst: true, level: 0.35 },
    voices: [0, 1].map((i) => createTempoVoice(i, { name: i ? '1+ε' : '1', timbre: { sine: 0.4, tri: 0.6, saw: 0.05, sqr: 0.05, rich: 0.25 } })),
  }),
  fan: () => baseDoc({
    preset: 'fan',
    length: 30,
    subject: { notes: FAN_SUBJECT.map((x) => ({ ...x })), source: 'editor', voiceIndex: 0, bpmRef: 120 },
    voices: [[1, 0.5, 'exp', 2], [1, 1, 'exp', 3], [1, 1.6, 'log', 3], [1, 2.4, 'exp', 5]].map(([lo, hi, mode, k], i) => createTempoVoice(i, {
      name: `→${hi}×`, transpose: [-12, 0, 7, 12][i],
      tempo: { mode: 'curve', lo, hi, scale: 'log', curve: createTempoCurve('expo', { expMode: mode, expK: k }) },
    })),
  }),
  golden: () => baseDoc({
    preset: 'golden',
    length: 30,
    subject: { notes: FAN_SUBJECT.map((x) => ({ ...x })), source: 'editor', voiceIndex: 0, bpmRef: 90 },
    voices: [1, PHI, PHI * PHI].map((r, i) => createTempoVoice(i, { name: ['1', 'φ', 'φ²'][i], transpose: [-12, 0, 12][i], tempo: { mode: 'const', ratio: roundTo(r, 6) } })),
  }),
  // The twin paradox as a canon: one voice stays home, the others travel out and back at 60 %, 80 % and 95 % of the
  // speed of light. They are back in the same place together — and each traveller has fallen behind by a different amount.
  // 쌍둥이 역설 카논: 한 성부는 집에 머물고 나머지는 광속의 60 · 80 · 95 %로 다녀옴. 같은 자리로 돌아오지만 저마다 다르게 뒤처짐.
  twins: () => baseDoc({
    preset: 'twins',
    length: 32,
    subject: { notes: CANON_SUBJECT.map((x) => ({ ...x })), source: 'editor', voiceIndex: 0, bpmRef: 132 },
    voices: [0, 0.6, 0.8, 0.95].map((beta, i) => createTempoVoice(i, {
      name: beta ? `β ${beta}` : 'home', transpose: [0, 7, 12, -12][i],
      tempo: beta ? { mode: 'proper', ratio: 1, beta, trips: 1, well: 0 } : { mode: 'const', ratio: 1 },
    })),
  }),
  stagger: () => baseDoc({
    preset: 'stagger',
    length: 24,
    voices: [0, -2, -4, -6].map((s0, i) => createTempoVoice(i, { name: `+${-s0}s`, start: s0, transpose: [0, 7, 12, -12][i] })),
  }),
  // Acceleration canon: the same start, each voice speeds up a little more than the one before — the acceleration
  // of the voices is one list in "Voices together". / 가속 캐논: 같은 출발, 보이스마다 조금씩 더 가속 (가속은 “보이스 함께”의 목록 하나)
  accel: () => baseDoc({
    preset: 'accel',
    length: 36,
    voices: [0, 1, 2, 3, 4].map((i) => createTempoVoice(i, { name: `a${i + 1}`, transpose: [-12, 0, 7, 12, 19][i], baseGain: 0.6, tempo: { mode: 'accel', ratio: 0.6, accel: 0, accelKind: 'geo' } })),
    voiceSet: { accel: { mode: 'list', list: '0 0.01 0.02 0.03 0.04', min: 0, max: 0.04, scale: 'lin' } },
  }),
  // Coupled voices: five slightly different tempos that hear one another and fall into step.
  // 결합 보이스: 조금씩 다른 다섯 템포가 서로를 듣고 발을 맞춤
  swarm: () => baseDoc({
    preset: 'swarm',
    length: 40,
    subject: { notes: PHASE_SUBJECT.map((x) => ({ ...x })), source: 'editor', voiceIndex: 0, bpmRef: 240 },
    pulse: { audible: true, kind: 'tick', accentFirst: true, level: 0.35 },
    voices: [0, 1, 2, 3, 4].map((i) => createTempoVoice(i, { name: `k${i + 1}`, transpose: [0, 0, 12, -12, 7][i], baseGain: 0.55, tempo: { mode: 'kuramoto', ratio: 1, couple: 0.1 }, timbre: { sine: 0.4, tri: 0.6, saw: 0.05, sqr: 0.05, rich: 0.25 } })),
    voiceSet: {
      ratio: { mode: 'list', list: '0.95 0.975 1 1.025 1.05', min: 0.95, max: 1.05, scale: 'log' },
      start: { mode: 'list', list: '0 -0.3 -0.6 -0.9 -1.2', min: -1.2, max: 0, scale: 'lin' },
    },
  }),
  // Meeting points: four voices are at the same place of the score at 8, 16, 24 and 32 s (each a loop start) and go
  // their own way in between. / 만남점: 네 보이스가 8 · 16 · 24 · 32초에 악보의 같은 자리(루프 시작)에 있고 그 사이는 제각각
  meet: () => baseDoc({
    preset: 'meet',
    length: 36,
    meet: { points: [{ T: 8, s: 5 }, { T: 16, s: 10 }, { T: 24, s: 20 }, { T: 32, s: 25 }] },
    voices: [0, 1, 2, 3].map((i) => createTempoVoice(i, { name: `m${i + 1}`, transpose: [-12, 0, 7, 12][i], tempo: { mode: 'meet', ratio: 1, swing: 0 } })),
    voiceSet: { swing: { mode: 'list', list: '-0.6 -0.2 0.2 0.6', min: -0.6, max: 0.6, scale: 'lin' } },
  }),
  // Mirror canon: the subject, its inversion, its retrograde and the retrograde inversion, entering one after another.
  // 거울 캐논: 주제 · 전위 · 역행 · 역행 전위가 차례로 진입
  mirror: () => baseDoc({
    preset: 'mirror',
    length: 30,
    voices: [[false, 1], [false, -1], [true, 1], [true, -1]].map(([retro, scale], i) => createTempoVoice(i, {
      name: ['P', 'I', 'R', 'RI'][i], start: -2.5 * i, transpose: [0, 0, 12, -12][i], subj: { retro, scale, axis: 0 },
    })),
  }),
  // Function subject + tape: the subject is a curve-engine line, and each voice's pitch follows its own tempo like a tape.
  // 함수 주제 + 테이프: 주제는 곡선 엔진의 선, 보이스의 음고는 테이프처럼 자기 템포를 따름
  sweep: () => baseDoc({
    preset: 'sweep',
    length: 32,
    subject: { notes: FAN_SUBJECT.map((x) => ({ ...x })), source: 'function', voiceIndex: 0, bpmRef: 120, fn: { curve: createTempoCurve('trig'), lo: 57, hi: 69, len: 4, steps: 0, snap: true } },
    voices: [0, 1, 2].map((i) => createTempoVoice(i, { name: ['tape ↗', 'steady', 'tape ↘'][i], transpose: [0, -12, 12][i], tempo: [{ mode: 'accel', ratio: 0.5, accel: 0.04, accelKind: 'geo' }, { mode: 'const', ratio: 1 }, { mode: 'accel', ratio: 2, accel: -0.04, accelKind: 'geo' }][i], pitch: i === 1 ? undefined : { on: false, lo: 0, hi: 12, tape: 1 } })),
  }),
});

export function createDefaultTempoParams() {
  return TEMPO_PRESETS.nancarrow();
}

const SCALE_STEPS = [0, 2, 3, 5, 7, 8, 10, 12];

/** Seeded random subject (deterministic per seed). / 시드 기반 무작위 주제 */
export function randomSubjectNotes(seed = 1, count = 10) {
  const rnd = createSeededRandom(seed);
  const durs = [0.5, 0.5, 1, 1, 1, 1.5, 2];
  const out = [];
  let deg = 0;
  for (let i = 0; i < count; i++) {
    deg = clamp(deg + Math.round((rnd() - 0.5) * 5), -4, 9);
    const oct = Math.floor(deg / 7);
    const midi = 60 + 12 * oct + SCALE_STEPS[((deg % 7) + 7) % 7];
    out.push({ midi, dur: durs[Math.floor(rnd() * durs.length)], glide: rnd() < 0.25 ? roundTo(0.2 + rnd() * 0.5, 2) : 0 });
  }
  return out;
}

/** Validate a document (missing / bad fields → defaults, numbers clamped). / 문서 검증 */
export function normalizeTempoDoc(raw) {
  const d = createDefaultTempoParams();
  const o = raw && typeof raw === 'object' ? raw : {};
  const subj = { ...d.subject, ...(o.subject || {}) };
  const notes = (Array.isArray(subj.notes) ? subj.notes : d.subject.notes).slice(0, MAX_SUBJECT_NOTES).map((x) => ({
    midi: clamp(num(x?.midi, 60), 12, 120),
    dur: clamp(num(x?.dur, 1), 0.0625, 32),
    glide: clamp(num(x?.glide, 0), 0, 1),
  }));
  const voicesSrc = Array.isArray(o.voices) && o.voices.length ? o.voices : d.voices;
  const voices = voicesSrc.slice(0, MAX_TEMPO_VOICES).map((v, i) => {
    const base = createTempoVoice(i);
    const tp = { ...base.tempo, ...(v?.tempo || {}) };
    return {
      ...base,
      ...v,
      id: typeof v?.id === 'string' && v.id ? v.id : base.id,
      start: clamp(num(v?.start, 0), -LENGTH_MAX, LENGTH_MAX),
      transpose: clamp(num(v?.transpose, 0), -48, 48),
      octaveShift: clamp(Math.round(num(v?.octaveShift, 0)), -4, 4),
      baseGain: clamp(num(v?.baseGain, 0.7), 0, 1.5),
      loop: v?.loop !== false,
      muted: !!v?.muted,
      solo: !!v?.solo,
      timbre: { ...base.timbre, ...(v?.timbre || {}) },
      // what the voice does to the subject / its pitch over time — kept only once used (tempo-subject.js)
      // 보이스가 주제에 하는 일 / 시간에 따른 음고 — 쓴 적이 있을 때만 보관
      ...(v?.subj && typeof v.subj === 'object' ? { subj: normalizeVoiceSubject(v.subj) } : {}),
      ...(v?.pitch && typeof v.pitch === 'object' ? { pitch: normalizeVoicePitch(v.pitch, () => createTempoCurve('expo'), okTempoCurve) } : {}),
      tempo: cleanTempo({
        ...tp,
        mode: hasTempoLaw(tp.mode) ? tp.mode : 'const',
        ratio: clampRate(num(tp.ratio, 1)),
        lo: clampRate(num(tp.lo, 0.5)),
        hi: clampRate(num(tp.hi, 2)),
        scale: TEMPO_SCALES.includes(tp.scale) ? tp.scale : 'log',
        // proper time: top speed as a share of c, number of round trips over the piece, depth of the gravity well at the far point
        // 고유 시간: 광속 대비 최고 속력, 곡 전체의 왕복 횟수, 먼 지점의 중력 우물 깊이
        beta: clamp(num(tp.beta, 0.8), 0, PROPER_BETA_MAX),
        trips: clamp(num(tp.trips, 1), 0.25, 16),
        well: clamp(num(tp.well, 0), 0, 0.95),
        curve: tp.curve && typeof tp.curve === 'object' && okTempoCurve(tp.curve.engine, tp.curve) ? tp.curve : createTempoCurve('expo'),
      }),
    };
  });
  const cv = { ...d.converge, ...(o.converge || {}) };
  const ratios = (Array.isArray(cv.ratios) && cv.ratios.length ? cv.ratios : [3, 4, 5]).slice(0, MAX_TEMPO_VOICES).map((r) => clamp(num(r, 1), 0.01, 64));
  const length = clamp(num(o.length, d.length), LENGTH_MIN, LENGTH_MAX);
  const voiceSet = normalizeVoiceSet(o.voiceSet);
  const { voiceSet: _vs, meet: _meet, ...oRest } = o;
  const out = {
    ...d,
    ...oRest,
    seed: Math.max(1, Math.round(num(o.seed, 1))) >>> 0,
    subject: {
      notes: notes.length ? notes : d.subject.notes,
      source: SUBJECT_SOURCES.includes(subj.source) ? subj.source : 'editor',
      voiceIndex: Math.max(0, Math.round(num(subj.voiceIndex, 0))),
      bpmRef: clamp(num(subj.bpmRef, 120), 20, 480),
      curve: Array.isArray(subj.curve) ? subj.curve.filter((p) => p && Number.isFinite(Number(p.s)) && Number.isFinite(Number(p.midi))).slice(0, 512).map((p) => ({ s: Number(p.s), midi: Number(p.midi) })) : [],
      curveLen: clamp(num(subj.curveLen, 0), 0, LENGTH_MAX),
      // the source in use before the Curve Engine switched the function subject on (ui/curve-places.js) / 곡선 엔진이 함수 주제를 켜기 전의 소스
      ...(SUBJECT_SOURCES.includes(subj.before) && subj.source === 'function' ? { before: subj.before } : {}),
      // function subject (tempo-subject.js), kept once it exists / 함수 주제 (생긴 뒤에만 보관)
      ...(subj.fn || subj.source === 'function' ? { fn: normalizeFnSubject(subj.fn, () => createTempoCurve('harmonic'), okTempoCurve) } : {}),
    },
    length,
    voices,
    activeVoiceId: voices.some((v) => v.id === o.activeVoiceId) ? o.activeVoiceId : voices[0].id,
    converge: { ...cv, enabled: !!cv.enabled, Tc: clamp(num(cv.Tc, 30), 0, length), sc: clamp(num(cv.sc, 0), -LENGTH_MAX * 4, LENGTH_MAX * 4), r0: clamp(num(cv.r0, 0.25), 0.001, 16), ratios },
    phasing: { enabled: !!o.phasing?.enabled, epsilon: clamp(num(o.phasing?.epsilon, 0.01), -0.2, 0.2) },
    pulse: { ...d.pulse, ...(o.pulse || {}), kind: PULSE_KINDS.includes(o.pulse?.kind) ? o.pulse.kind : d.pulse.kind, level: clamp(num(o.pulse?.level, d.pulse.level), 0, 1.5) },
    quantizeBake: BAKE_MODES.includes(o.quantizeBake) ? o.quantizeBake : 'continuous',
  };
  // meeting points of the 'meet' law, kept once they exist / 만남점 (생긴 뒤에만 보관)
  if (o.meet && typeof o.meet === 'object') out.meet = { points: meetPoints({ length, meet: o.meet }) };
  // "Voices together": one function over the voices instead of a value per voice (tempo-voiceset.js) / 보이스 함께
  if (Object.keys(voiceSet).length) out.voiceSet = voiceSet;
  return applyVoiceSet(out);
}

/** Law parameters of a voice's tempo, cleaned; a per-voice drift ε stays only as a number. / 법칙 파라미터 정리 */
function cleanTempo(tp) {
  if ('eps' in tp) { if (tp.eps !== null && Number.isFinite(Number(tp.eps))) tp.eps = clamp(Number(tp.eps), -0.2, 0.2); else delete tp.eps; }
  return normalizeLawParams(tp);
}

// ==========================================================================
// Subject / 주제 선율
// ==========================================================================

/**
 * Subject from the note editor. dur is in beats at bpmRef; glide = fraction of the note spent
 * gliding from the previous pitch (0 = re-attack). / 노트 열 → 주제
 * @returns {{ kind:'notes', L:number, beat:number, notes:Array, attacks:number[] }}
 */
export function buildSubjectFromNotes(notes, bpmRef = 120) {
  const beat = 60 / clamp(num(bpmRef, 120), 1, 2000);
  let s = 0;
  const out = [];
  for (const x of notes || []) {
    const d = Math.max(1e-3, num(x.dur, 1) * beat);
    out.push({ s0: s, s1: s + d, midi: num(x.midi, 60), glide: clamp(num(x.glide, 0), 0, 1) });
    s += d;
  }
  if (!out.length) out.push({ s0: 0, s1: beat, midi: 60, glide: 0 });
  const L = out[out.length - 1].s1;
  // Attack onsets in a looped context (note 0 glides from the last note when glide > 0)
  const attacks = out.filter((x) => x.glide <= 0).map((x) => x.s0);
  return { kind: 'notes', L, beat, notes: out, attacks };
}

/**
 * Subject from sampled pitch points (e.g. a Glissando voice). One attack per loop at τ = 0.
 * pts: [{ s, midi }] with s ∈ [0, L]. / 샘플 곡선 → 주제
 */
export function buildSubjectFromCurve(pts, L, bpmRef = 120) {
  const beat = 60 / clamp(num(bpmRef, 120), 1, 2000);
  const len = Math.max(0.05, num(L, 1));
  const clean = (pts || []).filter((p) => Number.isFinite(p.s) && Number.isFinite(p.midi)).sort((a, b) => a.s - b.s);
  if (clean.length < 2) clean.splice(0, clean.length, { s: 0, midi: 60 }, { s: len, midi: 60 });
  return { kind: 'curve', L: len, beat, pts: clean, attacks: [0] };
}

/** MIDI of the subject at τ ∈ [0, L). `firstLoop` = no glide from a previous loop. / 주제 음고 */
export function subjectMidiAt(sub, tau, firstLoop = true) {
  if (sub.kind === 'curve') {
    const p = sub.pts;
    if (tau <= p[0].s) return p[0].midi;
    if (tau >= p[p.length - 1].s) return p[p.length - 1].midi;
    let lo = 0;
    let hi = p.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[m].s <= tau) lo = m; else hi = m; }
    const f = (tau - p[lo].s) / Math.max(1e-12, p[hi].s - p[lo].s);
    return p[lo].midi + f * (p[hi].midi - p[lo].midi);
  }
  const ns = sub.notes;
  const j = noteIndexAt(sub, tau);
  const nt = ns[j];
  const hasPrev = j > 0 || !firstLoop;
  if (!hasPrev || nt.glide <= 0) return nt.midi;
  const prev = j > 0 ? ns[j - 1].midi : ns[ns.length - 1].midi;
  const gl = nt.glide * (nt.s1 - nt.s0);
  const into = tau - nt.s0;
  return into >= gl ? nt.midi : prev + (into / gl) * (nt.midi - prev);
}

export function noteIndexAt(sub, tau) {
  const ns = sub.notes;
  let lo = 0;
  let hi = ns.length - 1;
  if (tau >= ns[hi].s0) return hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ns[m].s0 <= tau) lo = m; else hi = m; }
  return tau < ns[lo].s0 ? 0 : lo;
}

/**
 * Score distance from the last attack onset and to the next one around absolute score s.
 * loop:false → the subject end counts as the next "onset" (release). / 직전·다음 어택까지의 거리
 */
export function attackDistances(sub, s, loop) {
  const L = sub.L;
  const k = Math.floor(s / L);
  const tau = s - k * L;
  const at = sub.attacks;
  // In the first loop note 0 is always an attack (the entry). / 첫 루프의 0번 음 = 진입 어택
  const here = k === 0 && at[0] !== 0 ? [0, ...at] : at;
  let since = Infinity;
  for (let i = here.length - 1; i >= 0; i--) if (here[i] <= tau + 1e-12) { since = tau - here[i]; break; }
  if (!(since < Infinity) && at.length) since = tau + L - at[at.length - 1]; // previous loop's last attack
  let to = Infinity;
  for (let i = 0; i < here.length; i++) if (here[i] > tau + 1e-12) { to = here[i] - tau; break; }
  if (!(to < Infinity)) to = loop ? (at.length ? L + at[0] - tau : Infinity) : L - tau;
  return { since, to };
}

// ==========================================================================
// Tempo tracks: s(u) and its inverse / 악보 위치 s(u)와 역변환
// ==========================================================================

/**
 * Position of voice i among the lines of the document: linked pieces (🔗, core/line-clip.js) of one voice
 * count once, so cutting a voice changes neither its own tempo nor the phasing / convergence of the
 * others. / 줄 번호: 링크된 조각은 한 번만 세므로 자르기가 템포·위상·수렴을 바꾸지 않음
 */
export function voiceLineIndex(doc, i) {
  const seen = new Map();
  let n = -1;
  for (let j = 0; j <= i && j < doc.voices.length; j++) {
    const l = doc.voices[j]?.link;
    if (l?.on && seen.has(l.id)) { if (j === i) return seen.get(l.id); continue; }
    n++;
    if (l?.on) seen.set(l.id, n);
  }
  return Math.max(0, n);
}

/** Phasing factor of voice i: (1 + ε) from "Voices together", else (1 + line·ε) when Phasing is on. / 페이징 배수 */
export function voicePhase(doc, i) {
  const tp = doc.voices[i].tempo;
  if (getTempoLaw(tp.mode).phase === false) return 1;
  if (Number.isFinite(tp.eps)) return 1 + tp.eps;
  return doc.phasing?.enabled ? 1 + voiceLineIndex(doc, i) * num(doc.phasing.epsilon, 0) : 1;
}

const lawContext = (doc, i) => ({ doc, i, li: voiceLineIndex(doc, i), T: doc.length });

/**
 * Rate function of one voice (×speed, clamped ≥ RATE_MIN), from its tempo law (tempo-laws.js).
 * `anchor` { u, s } = the law fixes the score position at one time itself.
 * 보이스 i의 배속 함수 r_i(u) — 그 보이스의 빠르기 법칙에서. anchor = 법칙이 한 시각의 악보 위치를 스스로 정함
 */
export function voiceRateFn(doc, i) {
  const tp = doc.voices[i].tempo;
  const phase = voicePhase(doc, i);
  const out = getTempoLaw(tp.mode).rate(tp, lawContext(doc, i));
  if (out.constRate !== null && out.constRate !== undefined) { const r = clampRate(out.constRate * phase); return { constRate: r, fn: () => r, anchor: out.anchor || null, breaks: null }; }
  return { constRate: null, fn: (u) => clampRate(out.fn(u) * phase), anchor: out.anchor || null, breaks: out.breaks || null };
}

/**
 * Integrate a rate function over [0, T] (trapezoid, N steps). cum[k] = ∫₀^{u_k} r.
 * 사다리꼴 적분.
 */
export function integrateRate(rateFn, T, N = INTEGRATION_STEPS, breaks = null) {
  const h = T / N;
  const r = new Float64Array(N + 1);
  const cum = new Float64Array(N + 1);
  for (let k = 0; k <= N; k++) r[k] = clampRate(rateFn(k * h));
  // `breaks` = times at which the rate jumps (a law says so). The step that holds one is kept as two straight parts
  // (brk: step → { into, rL, rR, cum at the break }), so position, rate and the inverse stay exact through the jump.
  // breaks = 배속이 뛰는 시각. 그 칸은 직선 두 조각으로 보관 → 위치 · 배속 · 역변환이 뜀을 지나도 정확
  let brk = null;
  for (const b of breaks || []) {
    if (!(b > 0 && b < T)) continue;
    const k = Math.min(N - 1, Math.floor(b / h));
    const into = b - k * h;
    if (into < 1e-9 * T || h - into < 1e-9 * T || brk?.has(k)) continue;
    const eps = 1e-9 * T;
    (brk || (brk = new Map())).set(k, { into, rL: clampRate(rateFn(b - eps)), rR: clampRate(rateFn(b + eps)), cum: 0 });
  }
  for (let k = 0; k < N; k++) {
    const q = brk?.get(k);
    if (q) { q.cum = cum[k] + 0.5 * q.into * (r[k] + q.rL); cum[k + 1] = q.cum + 0.5 * (h - q.into) * (q.rR + r[k + 1]); }
    else cum[k + 1] = cum[k] + 0.5 * h * (r[k] + r[k + 1]);
  }
  return brk ? { T, N, h, r, cum, brk } : { T, N, h, r, cum };
}

/** Where a track starts: fixed by the law's anchor, else by Convergence, else the voice's Score offset. / 트랙의 s0 */
function solveStart(doc, i, tr, anchor) {
  const cv = doc.converge;
  const at = anchor || (cv?.enabled ? { u: cv.Tc, s: cv.sc } : null);
  // s_i(at.u) = at.s  ⇒  s0_i = at.s − ∫₀^at.u r_i   (analytic for constant r)
  return at ? at.s - integralAt(tr, at.u) : num(doc.voices[i].start, 0);
}

function buildSingle(doc, i, numeric = false) {
  const { constRate, fn, anchor, breaks } = voiceRateFn(doc, i);
  const tr = integrateRate(fn, doc.length, INTEGRATION_STEPS, breaks);
  tr.constRate = constRate;
  tr.s0 = 0;
  tr.s0 = solveStart(doc, i, tr, anchor);
  if (numeric) tr.constRate = null; // numeric: force the integrated path (self-check)
  return tr;
}

/** Loop length of the note editor's subject (used when a coupled law is asked for one track without a subject). */
const editorLength = (doc) => buildSubjectFromNotes(doc.subject?.notes, doc.subject?.bpmRef).L;

/**
 * Build a track { s0, constRate, T, N, h, r, cum } for voice i (s0 solved for convergence). A voice of a coupled
 * law needs every voice: its track comes out of buildTracks (L = loop length; default: the note editor's subject).
 */
export function buildTrack(doc, i, { numeric = false, L = null } = {}) {
  if (getTempoLaw(doc.voices[i].tempo.mode).coupled) return buildTracks(doc, L ?? editorLength(doc))[i];
  return buildSingle(doc, i, numeric);
}

/**
 * Tracks of every voice. Voices of a coupled law (their rate depends on where the other voices are in the loop of
 * length L) are solved together: Heun steps on the integration grid, forward and backward from the time at which
 * their positions are known (u = 0 with each voice's Score offset, or the convergence point when Convergence is on —
 * snapped to the nearest grid step for the coupling, exact for the position). Linked pieces of one voice are one
 * oscillator. / 모든 보이스의 트랙. 결합 법칙의 보이스는 함께 풂 (Heun, 위치를 아는 시각에서 앞뒤로). 링크된 조각은 진동자 하나
 */
export function buildTracks(doc, L) {
  const n = doc.voices.length;
  const tracks = new Array(n);
  const lineOf = doc.voices.map((_, i) => voiceLineIndex(doc, i));
  const first = new Map();
  lineOf.forEach((li, i) => { if (!first.has(li)) first.set(li, i); });
  const reps = [];
  for (let i = 0; i < n; i++) {
    const coupled = L > 0 && !!getTempoLaw(doc.voices[i].tempo.mode).coupled;
    if (!coupled) tracks[i] = buildSingle(doc, i);
    else if (first.get(lineOf[i]) === i) reps.push(i);
  }
  if (!reps.length) return tracks;
  const T = doc.length;
  const N = INTEGRATION_STEPS;
  const h = T / N;
  const cv = doc.converge;
  const anchor = cv?.enabled ? { u: cv.Tc, s: cv.sc } : null;
  const kA = anchor ? clamp(Math.round(anchor.u / h), 0, N) : 0;
  const fixed = [...first.values()].filter((i) => !reps.includes(i));
  const m = reps.length;
  const tps = reps.map((i) => doc.voices[i].tempo);
  const laws = tps.map((tp) => getTempoLaw(tp.mode));
  const ctxs = reps.map((i) => lawContext(doc, i));
  const phases = reps.map((i) => voicePhase(doc, i));
  const R = reps.map(() => new Float64Array(N + 1));
  const sA = reps.map((i) => (anchor ? anchor.s : num(doc.voices[i].start, 0)));
  // which lines each coupled voice listens to (null = all): 1-based line numbers from the law / 듣는 줄 (null = 전부)
  const hears = laws.map((law, a) => { const list = law.hears ? law.hears(tps[a]) : null; return list ? new Set(list.map((x) => x - 1)) : null; });
  const fixedLine = fixed.map((j) => lineOf[j]);
  const repLine = reps.map((i) => lineOf[i]);
  const deriv = (u, S) => {
    const base = fixed.map((j) => evalS(tracks[j], u));
    return S.map((sa, a) => {
      const h = hears[a];
      const others = [];
      for (let j = 0; j < base.length; j++) if (!h || h.has(fixedLine[j])) others.push(base[j]);
      for (let b = 0; b < m; b++) if (b !== a && (!h || h.has(repLine[b]))) others.push(S[b]);
      return clampRate(laws[a].coupled(tps[a], ctxs[a], sa, others, L) * phases[a]);
    });
  };
  const rA = deriv(kA * h, sA);
  rA.forEach((r, a) => { R[a][kA] = r; });
  const march = (dir) => {
    const S = sA.slice();
    let r = rA;
    for (let k = kA; dir > 0 ? k < N : k > 0; k += dir) {
      const u1 = (k + dir) * h;
      const r1 = deriv(u1, S.map((x, a) => x + dir * h * r[a]));
      for (let a = 0; a < m; a++) S[a] += dir * h * 0.5 * (r[a] + r1[a]);
      r = deriv(u1, S);
      for (let a = 0; a < m; a++) R[a][k + dir] = r[a];
    }
  };
  march(1);
  march(-1);
  reps.forEach((i, a) => {
    const r = R[a];
    const cum = new Float64Array(N + 1);
    for (let k = 0; k < N; k++) cum[k + 1] = cum[k] + 0.5 * h * (r[k] + r[k + 1]);
    const tr = { T, N, h, r, cum, constRate: null, s0: 0 };
    tr.s0 = solveStart(doc, i, tr, null);
    tracks[i] = tr;
  });
  for (let i = 0; i < n; i++) if (!tracks[i]) tracks[i] = tracks[first.get(lineOf[i])];
  return tracks;
}

/** ∫₀ᵘ r for a numeric track (exact for the piecewise-linear rate). / 구간 내 정확한 2차식 */
export function integralAt(tr, u) {
  if (tr.constRate !== null && tr.constRate !== undefined) return tr.constRate * u;
  const { N, h, r, cum } = tr;
  if (u <= 0) return u * r[0];
  if (u >= tr.T) return cum[N] + (u - tr.T) * r[N];
  const k = Math.min(N - 1, Math.floor(u / h));
  const tau = u - k * h;
  const q = tr.brk?.get(k);
  if (q) { // a step with a rate jump: two straight parts / 배속이 뛰는 칸
    if (tau <= q.into) return cum[k] + tau * r[k] + (tau * tau * (q.rL - r[k])) / (2 * q.into);
    const t2 = tau - q.into;
    return q.cum + t2 * q.rR + (t2 * t2 * (r[k + 1] - q.rR)) / (2 * (h - q.into));
  }
  return cum[k] + tau * r[k] + (tau * tau * (r[k + 1] - r[k])) / (2 * h);
}

/** Score position s(u). / 악보 위치 */
export function evalS(tr, u) {
  return tr.s0 + integralAt(tr, u);
}

/** Rate at u. / u에서의 배속 */
export function rateAt(tr, u) {
  if (tr.constRate !== null && tr.constRate !== undefined) return tr.constRate;
  const { N, h, r } = tr;
  if (u <= 0) return r[0];
  if (u >= tr.T) return r[N];
  const k = Math.min(N - 1, Math.floor(u / h));
  const q = tr.brk?.get(k);
  if (q) { const tau = u - k * h; return tau <= q.into ? r[k] + (tau / q.into) * (q.rL - r[k]) : q.rR + ((tau - q.into) / (h - q.into)) * (r[k + 1] - q.rR); }
  return r[k] + ((u - k * h) / h) * (r[k + 1] - r[k]);
}

/** Inverse: time u at which s(u) = s (monotone, r > 0). Extrapolates outside [0, T]. / 역변환 */
export function invertS(tr, s) {
  const c = s - tr.s0;
  if (tr.constRate !== null && tr.constRate !== undefined) return c / tr.constRate;
  const { N, h, r, cum } = tr;
  if (c <= 0) return c / r[0];
  if (c >= cum[N]) return tr.T + (c - cum[N]) / r[N];
  let lo = 0;
  let hi = N;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= c) lo = m; else hi = m; }
  // a τ² + b τ − rem = 0, stable root / 안정적인 근
  const root = (a, b, rem) => (Math.abs(a) < 1e-15 ? rem / b : (2 * rem) / (b + Math.sqrt(Math.max(0, b * b + 4 * a * rem))));
  const q = tr.brk?.get(lo);
  if (q) return c <= q.cum ? lo * h + root((q.rL - r[lo]) / (2 * q.into), r[lo], c - cum[lo]) : lo * h + q.into + root((r[lo + 1] - q.rR) / (2 * (h - q.into)), q.rR, c - q.cum);
  return lo * h + root((r[lo + 1] - r[lo]) / (2 * h), r[lo], c - cum[lo]);
}

/** Times u ∈ [uFrom, uTo] where s(u) = k·step (k integer, s ≥ sMin). / s(u) = k·step 가 되는 시각 */
export function gridCrossings(tr, step, uFrom, uTo, { sMin = 0, sMax = Infinity, limit = MAX_BEATS_PER_VOICE } = {}) {
  const out = [];
  if (!(step > 0)) return out;
  const s0 = Math.max(sMin, evalS(tr, uFrom));
  const s1 = Math.min(sMax, evalS(tr, uTo));
  for (let k = Math.ceil(s0 / step - 1e-9); k * step <= s1 + 1e-9 && out.length < limit; k++) {
    const u = invertS(tr, k * step);
    if (u >= uFrom - 1e-9 && u <= uTo + 1e-9) out.push({ u, k });
  }
  return out;
}

// ==========================================================================
// Edit-time bake (cached by timing signature) / 에디팅 시점 베이킹 (시그니처 캐시)
// ==========================================================================

const TIMING_KEYS = ['id', 'start', 'loop'];
let cache = { key: '', result: null, count: 0, ms: 0 };

function subjectSignature(sub) {
  return sub.kind === 'curve'
    ? ['c', roundTo(sub.L, 6), sub.beat, sub.pts.map((p) => [roundTo(p.s, 5), roundTo(p.midi, 4)])]
    : ['n', sub.beat, sub.notes.map((x) => [roundTo(x.s0, 9), roundTo(x.s1, 9), x.midi, x.glide])];
}

/** Signature of every input the bake reads (timbre / gain / mute / pulse / transpose excluded). */
export function tempoSignature(doc, sub) {
  return JSON.stringify([
    doc.length, subjectSignature(sub), doc.converge, doc.phasing, doc.meet || 0,
    doc.voices.map((v) => [...TIMING_KEYS.map((k) => v[k]), v.tempo, v.clip || 0, isPlainVoiceSubject(v.subj) ? 0 : v.subj, isPlainVoicePitch(v.pitch) ? 0 : v.pitch, v.link?.on ? v.link.id : 0]),
  ]);
}

/**
 * Bake every voice: track, audible window, loop segments, beat / loop-start times and the audio
 * curves (MIDI without transpose, gain envelope 0…1) at BAKE_RATE over [0, T].
 * 모든 보이스 베이킹 (재생은 이 배열만 읽음).
 * @param {object} doc normalized document
 * @param {object} sub subject from buildSubjectFrom*
 */
export function bakeTempo(doc, sub) {
  const key = tempoSignature(doc, sub);
  if (key === cache.key && cache.result) return cache.result;
  const t0 = (globalThis.performance || Date).now();
  const T = doc.length;
  const L = sub.L;
  const nS = Math.ceil(T * BAKE_RATE) + 1;
  const tracks = buildTracks(doc, L);
  // the subject as each voice plays it (backwards / intervals scaled): one copy per distinct setting / 보이스가 연주하는 주제
  const subCache = new Map();
  const subOf = (sj) => {
    if (isPlainVoiceSubject(sj)) return sub;
    const k = JSON.stringify(sj);
    if (!subCache.has(k)) subCache.set(k, transformSubject(sub, sj));
    return subCache.get(k);
  };
  const voices = doc.voices.map((v, i) => {
    const tr = tracks[i];
    const subV = subOf(v.subj);
    const pitchFn = voicePitchFn(v.pitch, T, (u) => rateAt(tr, u)); // transposition curve + tape / 조옮김 곡선 + 테이프
    // audible window: s ≥ 0 and (loop or s < L), u ∈ [0, T] / 발음 구간
    const uOn0 = clamp(invertS(tr, 0), 0, T);
    const uOff0 = v.loop ? T : clamp(invertS(tr, L), 0, T);
    // Play range (core/line-clip.js): a part of the audible window, trim only / 재생 구간 (줄이기만)
    const cu0 = clamp(Number.isFinite(v.clip?.u0) ? v.clip.u0 : 0, 0, 1);
    const cu1 = clamp(Number.isFinite(v.clip?.u1) ? v.clip.u1 : 1, cu0, 1);
    const clipped = !!v.clip && (cu0 > 1e-9 || cu1 < 1 - 1e-9);
    const uOn = uOn0 + cu0 * (uOff0 - uOn0);
    const uOff = uOn0 + cu1 * (uOff0 - uOn0);
    const sOn = evalS(tr, uOn0);
    const sOff = evalS(tr, uOff0);
    const has = uOff - uOn > 1e-4 && sOff > 0;
    const segments = [];
    if (has) {
      for (let k = Math.max(0, Math.floor(sOn / L)); k * L < sOff - 1e-9; k++) {
        const a = Math.max(uOn0, invertS(tr, k * L));
        const b = Math.min(uOff0, invertS(tr, (k + 1) * L));
        if (b - a > 1e-6) segments.push({ k, u0: a, u1: b });
        if (!v.loop) break;
      }
    }
    const loopStarts = has ? gridCrossings(tr, L, uOn, uOff, { sMin: 0, sMax: v.loop ? Infinity : L - 1e-9 }).map((c) => c.u) : [];
    const beatCross = has ? gridCrossings(tr, sub.beat, uOn, uOff, { sMin: 0, sMax: v.loop ? Infinity : L - 1e-9 }) : [];
    const beats = new Float64Array(beatCross.length);
    const accents = new Uint8Array(beatCross.length);
    beatCross.forEach((c, j) => {
      beats[j] = c.u;
      const sc = c.k * sub.beat;
      const m = sc / L;
      accents[j] = Math.abs(m - Math.round(m)) * L < 1e-6 ? 1 : 0;
    });
    // audio curves / 오디오 곡선
    const midi = new Float32Array(nS);
    const gain = new Float32Array(nS);
    const gainAll = clipped ? new Float32Array(nS) : gain; // whole window, for the faint drawing / 연한 그리기용 전체
    let first = -1;
    for (let j = 0; j < nS; j++) {
      const u = Math.min(T, j / BAKE_RATE);
      const s = evalS(tr, u);
      if (!has || u < uOn0 - 1e-9 || u > uOff0 + 1e-9 || s < 0) { gain[j] = 0; midi[j] = NaN; continue; }
      const k = Math.floor(s / L);
      const tau = s - k * L;
      midi[j] = subjectMidiAt(subV, tau, k === 0) + (pitchFn ? pitchFn(u) : 0);
      const r = rateAt(tr, u);
      const { since, to } = attackDistances(subV, s, v.loop);
      const g = Math.min(1, since / r / ATTACK_SEC) * Math.min(1, to / r / RELEASE_SEC);
      gainAll[j] = clamp(g, 0, 1);
      gain[j] = u < uOn - 1e-9 || u > uOff + 1e-9 ? 0 : gainAll[j];
      if (first < 0) first = j;
    }
    // hold pitch where silent (no glide into an entry) / 무음 구간은 음고 유지
    let last = first >= 0 ? midi[first] : 60;
    for (let j = 0; j < nS; j++) { if (Number.isNaN(midi[j])) midi[j] = last; else last = midi[j]; }
    if (first > 0) for (let j = 0; j < first; j++) midi[j] = midi[first];
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = 0; j < nS; j++) if (gainAll[j] > 0) { lo = Math.min(lo, midi[j]); hi = Math.max(hi, midi[j]); }
    return { id: v.id, index: i, track: tr, sub: subV, pitchFn, uOn, uOff, uOn0, uOff0, clipped, has, segments, loopStarts, beats, accents, midi, gain, gainAll, midiLo: lo, midiHi: hi };
  });
  const result = { key, T, L, beat: sub.beat, rate: BAKE_RATE, samples: nS, voices, subject: sub, map: new Map(voices.map((b) => [b.id, b])) };
  cache = { key, result, count: cache.count + 1, ms: (globalThis.performance || Date).now() - t0 };
  return result;
}

/** How many times the bake actually ran / last bake time (ms). / 베이킹 횟수·시간 */
export function getTempoBakeCount() { return cache.count; }
export function getLastBakeMs() { return cache.ms; }

/** Linear read of a baked curve at time u. / 베이킹 곡선 선형 조회 */
export function readCurve(arr, u, rate = BAKE_RATE) {
  const x = clamp(u * rate, 0, arr.length - 1);
  const i = Math.min(arr.length - 2, Math.floor(x));
  if (i < 0) return arr[0];
  return arr[i] + (x - i) * (arr[i + 1] - arr[i]);
}

/** Pairwise phase (s_i − s_j) mod L / L ∈ [0, 1) at time u. / 위상차 */
export function phaseMatrix(bake, u) {
  const L = bake.L;
  const s = bake.voices.map((b) => evalS(b.track, u));
  return s.map((si) => s.map((sj) => { const d = (si - sj) / L; return d - Math.floor(d); }));
}

/** Circular distance of a phase to sync (0 … 0.5). / 동기까지의 원형 거리 */
export const syncDistance = (p) => Math.min(p, 1 - p);

// ==========================================================================
// Bake → Glissando voices (one per loop segment) / 루프 구간당 글리산도 보이스 하나
// ==========================================================================

/**
 * Pitch used for the Glissando conversion: 'steps' joins a re-attack with a 10 ms ramp, 'continuous'
 * with a 60 ms glide (no gap). Score ramps are converted from real seconds by the local rate.
 */
function bakeMidiAt(sub, tr, u, s, mode) {
  const L = sub.L;
  const k = Math.floor(s / L);
  const tau = s - k * L;
  const m = subjectMidiAt(sub, tau, k === 0);
  if (sub.kind !== 'notes') return m;
  const j = noteIndexAt(sub, tau);
  const nt = sub.notes[j];
  if (nt.glide > 0 || (j === 0 && k === 0)) return m;
  const prev = j > 0 ? sub.notes[j - 1].midi : sub.notes[sub.notes.length - 1].midi;
  const rampScore = (mode === 'steps' ? STEP_RAMP_SEC : LEGATO_RAMP_SEC) * rateAt(tr, u);
  const ramp = Math.min(rampScore, 0.5 * (nt.s1 - nt.s0));
  const into = tau - nt.s0;
  return into >= ramp ? m : prev + (into / Math.max(1e-9, ramp)) * (m - prev);
}

function simplifyTo(points, maxN) {
  let eps = 0.0008;
  let out = rdpSimplify(points, eps);
  while (out.length > maxN && eps < 0.5) { eps *= 1.6; out = rdpSimplify(points, eps); }
  return out;
}

/**
 * Curves of one loop segment as Glissando spline data (piecewise linear, ≤ 64 anchors).
 * @returns {{ u0, u1, mLo, mHi, customPoints, gainPoints }}
 */
export function segmentToVoiceCurves(bake, bv, seg, mode = 'continuous') {
  const sub = bv.sub || bake.subject;
  const tr = bv.track;
  const dur = seg.u1 - seg.u0;
  const n = clamp(Math.ceil(dur * 1000), 64, 20000);
  const raw = [];
  let mLo = Infinity;
  let mHi = -Infinity;
  for (let j = 0; j <= n; j++) {
    const u = seg.u0 + (j / n) * dur;
    const s = Math.max(seg.k * bake.L, Math.min((seg.k + 1) * bake.L - 1e-9, evalS(tr, u)));
    const m = bakeMidiAt(sub, tr, u, s, mode) + (bv.pitchFn ? bv.pitchFn(u) : 0);
    raw.push({ x: j / n, m, s, u });
    mLo = Math.min(mLo, m);
    mHi = Math.max(mHi, m);
  }
  if (mHi - mLo < 0.5) { mHi = mLo + 1; }
  const span = mHi - mLo;
  const pitch = simplifyTo(raw.map((p) => ({ x: p.x, y: (p.m - mLo) / span })), 64);
  const customPoints = pitch.map((p) => ({ x: roundTo(p.x, 6), y: roundTo(p.y, 6), handles: [] }));
  let gainPoints;
  if (mode === 'steps' && sub.kind === 'notes') {
    const g = raw.map((p) => {
      const { since, to } = attackDistances(sub, p.s, true);
      const r = rateAt(tr, p.u);
      const atSegStart = p.u - seg.u0 < ATTACK_SEC; // the Glissando engine fades voice edges itself
      const gg = (atSegStart ? 1 : Math.min(1, since / r / ATTACK_SEC)) * (seg.u1 - p.u < RELEASE_SEC ? 1 : Math.min(1, to / r / RELEASE_SEC));
      return { x: p.x, y: clamp(gg, 0, 1) };
    });
    gainPoints = simplifyTo(g, 64).map((p) => ({ x: roundTo(p.x, 6), y: roundTo(p.y, 4), handles: [] }));
  } else {
    gainPoints = [{ x: 0, y: 1, handles: [] }, { x: 1, y: 1, handles: [] }];
  }
  return { u0: seg.u0, u1: seg.u1, mLo, mHi, customPoints, gainPoints };
}

/** All loop segments of all voices, in time order. / 모든 루프 구간 (시간순) */
export function listBakeSegments(bake, doc) {
  const out = [];
  for (const bv of bake.voices) for (const seg of bv.segments) if (seg.u1 - seg.u0 >= 0.05) out.push({ bv, seg, voice: doc.voices[bv.index] });
  out.sort((a, b) => a.seg.u0 - b.seg.u0 || a.bv.index - b.bv.index);
  return out;
}
