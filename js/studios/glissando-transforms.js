/**
 * Flexatone — studios/glissando-transforms.js
 * Layer 2 (studios, pure): operations on several Glissando voices at once, and bindings between voices.
 * 계층 2 (studios, 순수): 여러 글리산도 보이스에 한 번에 적용하는 연산과 보이스 사이의 묶기.
 *
 * Transforms (in place on the voices given) / 변환
 *   retrograde   the group played backwards: each line runs from its end to its start, and the group's order in
 *                time is turned round too
 *   invert       every pitch mirrored around an axis
 *   scaleTime    starts and lengths stretched from the group's first start
 *   scaleInterval  pitches moved away from (or toward) an axis
 *   alignVoices  starts, ends or end pitches set to those of a reference voice
 *   snapToChord  start and / or end pitch moved to the nearest tone of a chord (any octave)
 *   interpolate  new voices between two voices (returned, not inserted)
 *
 * Bindings (voice.bind = { type, to, … }; applyBindings keeps them true) / 묶기
 *   parallel  this voice is the source moved by `interval` semitones: same shape, same time
 *   chain     this voice starts where and when the source ends
 *   meet      this voice's end pitch is set so that it passes through the source's pitch at time `at`
 */

import { clamp, deepClone, uid } from '../core/math-utils.js';
import { getVoiceMidi, getVoiceEnd, setVoicePitch, createDefaultCurveConfig, MIN_DURATION, MAX_TIME } from '../core/state.js';
import { getVoiceMidiAtNormT, evaluateCurveObjectY, PARAM_SCHEMAS } from '../modules/curve-engine.js';

const setMidi = (v, side, midi) => setVoicePitch(v, side, { midi: clamp(midi, 0, 127), fine: 0 });

/** First start and last end of a group. / 묶음의 첫 시작과 마지막 끝 */
export function groupSpan(voices) {
  let t0 = Infinity;
  let t1 = -Infinity;
  for (const v of voices) { t0 = Math.min(t0, v.startTime); t1 = Math.max(t1, getVoiceEnd(v)); }
  return { t0: Number.isFinite(t0) ? t0 : 0, t1: Number.isFinite(t1) ? t1 : 0 };
}

/** Middle of the pitch range the group's end points cover (the default axis). / 묶음의 음고 범위 중앙 (기본 축) */
export function groupAxis(voices) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of voices) for (const side of ['f0', 'f1']) { const m = getVoiceMidi(v, side); lo = Math.min(lo, m); hi = Math.max(hi, m); }
  return Number.isFinite(lo) ? (lo + hi) / 2 : 60;
}

/**
 * Retrograde. Pitch at time t becomes the pitch at (t0 + t1 − t). For one line that is: swap F₀ and F₁, and
 * turn the curve round in time and in value (reverse + inverse) — then f0′ + y′(u)(f1′ − f0′) = old pitch at 1 − u.
 * Local regions, the gain shape and tremolo are not turned round.
 * 역행: 시각 t의 음고가 (t0 + t1 − t)의 음고가 됨. 한 선에서는 F₀ · F₁ 교환 + 곡선의 시간 · 값 반전.
 */
export function retrograde(voices) {
  const { t0, t1 } = groupSpan(voices);
  for (const v of voices) {
    const a = getVoiceMidi(v, 'f0');
    const b = getVoiceMidi(v, 'f1');
    setMidi(v, 'f0', b);
    setMidi(v, 'f1', a);
    v.reverse = !v.reverse;
    v.inverse = !v.inverse;
    v.startTime = clamp(t0 + t1 - getVoiceEnd(v), 0, MAX_TIME);
  }
  return voices;
}

/** Inversion around `axis` (default: the middle of the group's range). / 축에 대한 반행 */
export function invert(voices, axis = groupAxis(voices)) {
  for (const v of voices) {
    const a = getVoiceMidi(v, 'f0');
    const b = getVoiceMidi(v, 'f1');
    setMidi(v, 'f0', 2 * axis - a);
    setMidi(v, 'f1', 2 * axis - b);
  }
  return voices;
}

/** Augmentation / diminution in time, from the group's first start. / 시간 확대 · 축소 */
export function scaleTime(voices, k) {
  const f = clamp(Number(k) || 1, 0.05, 20);
  const { t0 } = groupSpan(voices);
  for (const v of voices) {
    v.startTime = clamp(t0 + (v.startTime - t0) * f, 0, MAX_TIME);
    v.duration = clamp(v.duration * f, MIN_DURATION, MAX_TIME);
  }
  return voices;
}

/** Intervals widened or narrowed around `axis`. / 음정 확대 · 축소 */
export function scaleInterval(voices, k, axis = groupAxis(voices)) {
  const f = clamp(Number(k) || 1, -8, 8);
  for (const v of voices) {
    const a = getVoiceMidi(v, 'f0');
    const b = getVoiceMidi(v, 'f1');
    setMidi(v, 'f0', axis + (a - axis) * f);
    setMidi(v, 'f1', axis + (b - axis) * f);
  }
  return voices;
}

export const ALIGN_MODES = Object.freeze(['start', 'end', 'endPitch', 'startPitch']);

/** Set starts, ends or an end-point pitch of the voices to the reference voice's. / 기준 보이스에 맞춤 */
export function alignVoices(voices, ref, mode) {
  for (const v of voices) {
    if (v === ref) continue;
    if (mode === 'start') v.startTime = ref.startTime;
    else if (mode === 'end') {
      // keep the length when the line can still start at 0 or later, else shorten it / 길이를 유지하되 0 이전이면 줄임
      const end = getVoiceEnd(ref);
      const start = end - v.duration;
      if (start >= 0) v.startTime = start; else { v.startTime = 0; v.duration = clamp(end, MIN_DURATION, MAX_TIME); }
    } else if (mode === 'endPitch') setMidi(v, 'f1', getVoiceMidi(ref, 'f1'));
    else if (mode === 'startPitch') setMidi(v, 'f0', getVoiceMidi(ref, 'f0'));
  }
  return voices;
}

/** Nearest pitch to `m` among the chord's tones in every octave. / 모든 옥타브의 화음 구성음 중 가장 가까운 음 */
export function nearestChordTone(m, chord) {
  if (!chord.length) return m;
  let best = m;
  let dist = Infinity;
  for (const c of chord) {
    const pc = ((c % 12) + 12) % 12;
    const base = Math.round((m - pc) / 12) * 12 + pc;
    for (const cand of [base - 12, base, base + 12]) {
      const d = Math.abs(cand - m);
      if (d < dist - 1e-9) { dist = d; best = cand; }
    }
  }
  return clamp(best, 0, 127);
}

/** Move start and / or end pitches onto chord tones. `sides`: 'f0', 'f1' or both. / 시작음 · 도착음을 화음 구성음으로 */
export function snapToChord(voices, chord, sides = ['f0', 'f1']) {
  for (const v of voices) for (const side of sides) setMidi(v, side, nearestChordTone(getVoiceMidi(v, side), chord));
  return voices;
}

const CURVE_KEYS = Object.keys(createDefaultCurveConfig());

/**
 * `n` new voices between A and B: start, length, both pitches and the base gain go in equal steps; with the
 * same engine on both sides its numeric parameters go in steps too, otherwise each new voice takes the curve
 * of the nearer side. Everything else is A's. The copies have new ids and no bindings or links.
 * A와 B 사이의 새 보이스 n개: 시작 · 길이 · 두 음고 · 기본 게인이 같은 걸음으로. 엔진이 같으면 숫자 파라미터도, 다르면 가까운 쪽의 곡선.
 */
export function interpolate(a, b, n) {
  const count = clamp(Math.round(Number(n) || 1), 1, 30);
  const out = [];
  const lerp = (x, y, k) => x + (y - x) * k;
  const numericKeys = a.engine === b.engine ? (PARAM_SCHEMAS[a.engine] || []).filter((s) => s.type === 'range').map((s) => [s.key, s.integer]) : [];
  for (let i = 1; i <= count; i++) {
    const k = i / (count + 1);
    const v = deepClone(a);
    if (a.engine !== b.engine && k > 0.5) for (const key of CURVE_KEYS) if (b[key] !== undefined) v[key] = deepClone(b[key]);
    for (const [key, integer] of numericKeys) {
      const x = Number(a[key]);
      const y = Number(b[key]);
      if (Number.isFinite(x) && Number.isFinite(y)) v[key] = integer ? Math.round(lerp(x, y, k)) : Math.round(lerp(x, y, k) * 10000) / 10000;
    }
    v.id = uid('v_', 7);
    v.name = `${a.name} ~ ${i}`;
    v.solo = false;
    delete v.link;
    delete v.bind;
    for (const node of v.morphNodes || []) node.id = uid('mn_', 6);
    for (const node of v.gainEngineObj?.morphNodes || []) node.id = uid('mn_', 6);
    v.startTime = clamp(lerp(a.startTime, b.startTime, k), 0, MAX_TIME);
    v.duration = clamp(lerp(a.duration, b.duration, k), MIN_DURATION, MAX_TIME);
    setMidi(v, 'f0', lerp(getVoiceMidi(a, 'f0'), getVoiceMidi(b, 'f0'), k));
    setMidi(v, 'f1', lerp(getVoiceMidi(a, 'f1'), getVoiceMidi(b, 'f1'), k));
    if (Number.isFinite(a.baseGain) && Number.isFinite(b.baseGain)) v.baseGain = Math.round(lerp(a.baseGain, b.baseGain, k) * 1000) / 1000;
    out.push(v);
  }
  return out;
}

// ==========================================================================
// Bindings / 묶기
// ==========================================================================

export const BIND_TYPES = Object.freeze(['parallel', 'chain', 'meet']);

/** Pitch (fractional MIDI) of a voice at absolute time `sec`, or null outside it. / 절대 시각의 음고 */
export function voiceMidiAtSec(v, sec) {
  const u = (sec - v.startTime) / v.duration;
  if (!(u >= -1e-9 && u <= 1 + 1e-9)) return null;
  return getVoiceMidiAtNormT(v, clamp(u, 0, 1));
}

/** A clean binding or null. / 정리된 묶기 또는 null */
export function normalizeBind(raw) {
  if (!raw || typeof raw !== 'object' || !BIND_TYPES.includes(raw.type) || typeof raw.to !== 'string' || !raw.to) return null;
  const b = { type: raw.type, to: raw.to };
  if (raw.type === 'parallel') b.interval = clamp(Number(raw.interval) || 0, -96, 96);
  if (raw.type === 'meet') b.at = clamp(Number(raw.at) || 0, 0, MAX_TIME);
  return b;
}

const SHAPE_KEYS = [...CURVE_KEYS, 'ops', 'lineY', 'lineRef', 'lineFit', 'lineFollow', 'logScale'];

/**
 * Make every binding true again, sources before the voices bound to them. Returns the ids of the voices that
 * changed; a binding whose source is gone (or that closes a loop) is dropped.
 * 모든 묶기를 다시 참이 되게 (원본 먼저). 바뀐 보이스의 id를 돌려줌. 원본이 없거나 고리를 만드는 묶기는 제거.
 */
export function applyBindings(voices) {
  const byId = new Map(voices.map((v) => [v.id, v]));
  const changed = new Set();
  const state = new Map(); // id → 'doing' | 'done'
  const visit = (v) => {
    if (state.get(v.id) === 'done') return;
    if (state.get(v.id) === 'doing') { delete v.bind; changed.add(v.id); return; } // a loop: cut it here / 고리는 여기서 끊음
    state.set(v.id, 'doing');
    const b = normalizeBind(v.bind);
    const src = b ? byId.get(b.to) : null;
    if (v.bind && (!b || !src || src === v)) { delete v.bind; changed.add(v.id); } else if (b && src) {
      visit(src);
      if (v.bind) { // not cut while visiting the source / 원본을 방문하는 동안 끊기지 않았다면
        const before = JSON.stringify([v.startTime, v.duration, v.f0Hz, v.f0Fine, v.f1Hz, v.f1Fine, ...SHAPE_KEYS.map((k) => v[k])]);
        if (b.type === 'parallel') {
          for (const k of SHAPE_KEYS) { if (src[k] === undefined) delete v[k]; else v[k] = deepClone(src[k]); }
          for (const node of v.morphNodes || []) node.id = `${node.id.split('~')[0]}~${v.id}`; // ids stay unique per voice / 노드 id는 보이스마다 고유
          v.startTime = src.startTime;
          v.duration = src.duration;
          setMidi(v, 'f0', getVoiceMidi(src, 'f0') + b.interval);
          setMidi(v, 'f1', getVoiceMidi(src, 'f1') + b.interval);
        } else if (b.type === 'chain') {
          const move = getVoiceMidi(v, 'f1') - getVoiceMidi(v, 'f0');
          v.startTime = clamp(getVoiceEnd(src), 0, MAX_TIME);
          const from = getVoiceMidiAtNormT(src, 1);
          setMidi(v, 'f0', from);
          setMidi(v, 'f1', from + move); // it keeps its own interval / 자신의 음정은 유지
        } else {
          const want = voiceMidiAtSec(src, b.at);
          const u = (b.at - v.startTime) / v.duration;
          if (want !== null && u > 0 && u <= 1) {
            const y = evaluateCurveObjectY(v, u);
            const f0 = getVoiceMidi(v, 'f0');
            if (Math.abs(y) > 0.05 && v.logScale !== false) setMidi(v, 'f1', f0 + (want - f0) / y);
          }
        }
        const after = JSON.stringify([v.startTime, v.duration, v.f0Hz, v.f0Fine, v.f1Hz, v.f1Fine, ...SHAPE_KEYS.map((k) => v[k])]);
        if (after !== before) changed.add(v.id);
      }
    }
    state.set(v.id, 'done');
  };
  for (const v of voices) visit(v);
  return [...changed];
}

/** Voices bound to `id` (directly). / id에 직접 묶인 보이스 */
export const boundTo = (voices, id) => voices.filter((v) => v.bind?.to === id);
