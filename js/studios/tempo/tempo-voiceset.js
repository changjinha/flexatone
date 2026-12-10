/**
 * Flexatone — studios/tempo/tempo-voiceset.js
 * Layer 2 (studios, pure): "Voices together" of the Tempo Studio — a setting of every voice given as one function
 * over the voices (first … last), instead of a slider per voice. The lanes are the Glissando per-voice lanes
 * (studios/glissando-pervoice.js: uniform · list · envelope · curve engine) with Tempo's own targets.
 * 계층 2 (studios, 순수): 템포 스튜디오의 “보이스 함께” — 보이스마다 슬라이더 대신, 보이스들에 걸친 함수 하나로 값을 줌.
 * 레인은 글리산도 보이스별 레인(균등 · 목록 · 엔벨로프 · 곡선 엔진)을 템포의 대상으로 그대로 씀.
 *
 *   doc.voiceSet[target] = lane   (absent or mode 'uniform' = every voice keeps its own value)
 *
 * While a lane is on, its values are written into the voices when the document is normalised (the voice's own
 * value is kept in voice.own[target] and comes back when the lane is switched off). Everything downstream — the
 * bake, playback, the Glissando bake, exports — reads the voices as before.
 * 레인이 켜져 있으면 문서를 정리할 때 그 값을 보이스에 써 넣음 (보이스 자신의 값은 voice.own에 보관, 레인을 끄면 돌아옴).
 * 그 뒤의 모든 것(베이킹 · 재생 · 내보내기)은 이전처럼 보이스를 읽음.
 *
 * Places are lines, not list rows: linked pieces (🔗) of one voice are one place. / 자리 = 줄 (링크된 조각은 한 자리)
 */

import { clamp } from '../../core/math-utils.js';
import { normalizeLane, laneActive, resolvePerVoice, seedLane } from '../glissando-pervoice.js';

const T = (o) => Object.freeze({ per: 'voice', ...o, seed: Object.freeze(o.seed) });

/** get / set read and write the voice; `law` = the tempo laws that read the value (others ignore it). */
export const VOICE_SET_TARGETS = Object.freeze({
  ratio: T({ unit: '×', lo: 0.01, hi: 16, step: 0.001, seed: { min: 0.5, max: 2, scale: 'log' }, get: (v) => v.tempo.ratio, set: (v, x) => { v.tempo.ratio = x; }, laws: ['const', 'proper', 'accel', 'rubato', 'kuramoto'] }),
  accel: T({ unit: '/s', lo: -0.2, hi: 0.2, step: 0.001, seed: { min: -0.03, max: 0.03 }, get: (v) => v.tempo.accel, set: (v, x) => { v.tempo.accel = x; }, laws: ['accel'] }),
  swing: T({ unit: '', lo: -0.95, hi: 0.95, step: 0.005, seed: { min: -0.5, max: 0.5 }, get: (v) => v.tempo.swing, set: (v, x) => { v.tempo.swing = x; }, laws: ['meet'] }),
  couple: T({ unit: '×', lo: -2, hi: 2, step: 0.005, seed: { min: 0, max: 0.6 }, get: (v) => v.tempo.couple, set: (v, x) => { v.tempo.couple = x; }, laws: ['kuramoto'] }),
  eps: T({ unit: '', lo: -0.2, hi: 0.2, step: 0.0005, seed: { min: 0, max: 0.03 }, get: (v) => v.tempo.eps, set: (v, x) => { v.tempo.eps = x; }, clear: (v) => { delete v.tempo.eps; } }),
  start: T({ unit: 's', lo: -300, hi: 300, step: 0.01, seed: { min: -6, max: 0 }, get: (v) => v.start, set: (v, x) => { v.start = x; } }),
  transpose: T({ unit: 'st', lo: -48, hi: 48, step: 0.01, seed: { min: -12, max: 12 }, get: (v) => v.transpose, set: (v, x) => { v.transpose = x; } }),
  gain: T({ unit: '', lo: 0, hi: 1.5, step: 0.01, seed: { min: 0.2, max: 0.9 }, get: (v) => v.baseGain, set: (v, x) => { v.baseGain = x; } }),
});
export const VOICE_SET_KEYS = Object.freeze(Object.keys(VOICE_SET_TARGETS));

/** Line number of every voice and the number of lines (linked pieces of one voice count once). / 보이스별 줄 번호, 줄 수 */
export function voiceLines(voices) {
  const seen = new Map();
  const line = [];
  let n = 0;
  for (const v of voices) {
    const l = v?.link;
    if (l?.on && seen.has(l.id)) { line.push(seen.get(l.id)); continue; }
    if (l?.on) seen.set(l.id, n);
    line.push(n++);
  }
  return { line, count: n };
}

/** Stored lanes, cleaned (unknown targets dropped). / 저장된 레인 정리 */
export function normalizeVoiceSet(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of VOICE_SET_KEYS) {
    const lane = normalizeLane(VOICE_SET_TARGETS[k], raw[k]);
    if (lane) out[k] = lane;
  }
  return out;
}

/** The voice's own value of a target (what it has when no lane drives it). / 보이스 자신의 값 */
export function ownValue(v, key) {
  const def = VOICE_SET_TARGETS[key];
  if (v.own && Number.isFinite(v.own[key])) return v.own[key];
  const x = def.get(v);
  return Number.isFinite(x) ? x : key === 'eps' ? 0 : clamp(0, def.lo, def.hi);
}

/** A fresh lane that changes nothing when switched on: the list holds the voices' own values. / 켜도 아무것도 안 바뀌는 새 레인 */
export function seedVoiceSetLane(doc, key) {
  const def = VOICE_SET_TARGETS[key];
  const { line, count } = voiceLines(doc.voices);
  const vals = Array.from({ length: count }, (_, k) => ownValue(doc.voices[line.indexOf(k)], key));
  const lane = seedLane(def, vals[0] ?? 0, count);
  lane.list = vals.map((x) => Number(x.toFixed(6))).join(' ');
  return lane;
}

/** The values a target gives to each line (null when its lane is off). / 줄마다 주는 값 (레인이 꺼져 있으면 null) */
export function voiceSetValues(doc, key) {
  const lane = doc.voiceSet?.[key];
  if (!laneActive(lane)) return null;
  const { count } = voiceLines(doc.voices);
  return resolvePerVoice(VOICE_SET_TARGETS[key], lane, count, 0);
}

/**
 * Write the active lanes into the voices (in place), keep / restore the voices' own values.
 * 켜진 레인의 값을 보이스에 써 넣고, 보이스 자신의 값을 보관 / 복원 (제자리 수정).
 */
export function applyVoiceSet(doc) {
  const { line } = voiceLines(doc.voices);
  for (const key of VOICE_SET_KEYS) {
    const def = VOICE_SET_TARGETS[key];
    const vals = voiceSetValues(doc, key);
    doc.voices.forEach((v, i) => {
      if (vals) {
        if (!v.own || !(key in v.own)) { const x = def.get(v); v.own = { ...(v.own || {}), [key]: Number.isFinite(x) ? x : null }; }
        def.set(v, clamp(vals[line[i]], def.lo, def.hi));
      } else if (v.own && key in v.own) {
        const x = v.own[key];
        if (Number.isFinite(x)) def.set(v, x);
        else if (def.clear) def.clear(v);
        const { [key]: _drop, ...rest } = v.own;
        if (Object.keys(rest).length) v.own = rest; else delete v.own;
      }
    });
  }
  return doc;
}
