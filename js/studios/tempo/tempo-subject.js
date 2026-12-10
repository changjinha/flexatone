/**
 * Flexatone — studios/tempo/tempo-subject.js
 * Layer 2 (studios, pure): the subject of the Tempo Studio as a function — a subject made from a curve engine,
 * what each voice does to the subject (backwards, intervals scaled / mirrored), and a voice's pitch as a function
 * of time (a transposition curve, pitch that follows the tempo like a tape).
 * 계층 2 (studios, 순수): 함수로서의 주제 — 곡선 엔진으로 만든 주제, 보이스가 주제에 하는 일(역행, 음정 배율 · 전위),
 * 시간의 함수인 보이스 음고(조옮김 곡선, 테이프처럼 템포를 따르는 음고).
 *
 * Subject shapes are the engine's: { kind: 'notes', L, beat, notes: [{ s0, s1, midi, glide }], attacks } or
 * { kind: 'curve', L, beat, pts: [{ s, midi }], attacks: [0] }.
 * No DOM / Audio / appState. / DOM · 오디오 · appState 사용 안 함.
 */

import { clamp } from '../../core/math-utils.js';
import { evaluateCurveObjectY } from '../../modules/curve-engine.js';

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

export const FN_SUBJECT_SAMPLES = 128;
export const FN_STEPS_MAX = 48;

/** Stored function subject, cleaned. `curve` is made by the caller's factory when missing. / 함수 주제 정리 */
export function normalizeFnSubject(raw, makeCurve, okEngine) {
  const o = raw && typeof raw === 'object' ? raw : {};
  return {
    curve: o.curve && typeof o.curve === 'object' && okEngine(o.curve.engine, o.curve) ? o.curve : makeCurve(),
    lo: clamp(num(o.lo, 55), 12, 120),
    hi: clamp(num(o.hi, 79), 12, 120),
    len: clamp(num(o.len, 6), 0.25, 300),
    steps: clamp(Math.round(num(o.steps, 0)), 0, FN_STEPS_MAX),
    snap: o.snap !== false,
  };
}

/**
 * Subject from a function: pitch(τ) = lo + (hi − lo)·f(τ / len). steps = 0 → one continuous line (one attack per
 * loop); steps = n → n notes of equal length, each at the function's value in the middle of its step (snap = to the
 * nearest semitone). / 함수 → 주제. steps 0 = 이어진 선, n = 같은 길이의 음 n개 (각 칸 가운데의 함수값, snap = 반음에 맞춤)
 */
export function buildSubjectFromFunction(fn, bpmRef = 120) {
  const beat = 60 / clamp(num(bpmRef, 120), 1, 2000);
  const L = Math.max(0.05, num(fn?.len, 6));
  const lo = num(fn?.lo, 55);
  const hi = num(fn?.hi, 79);
  const at = (x) => { const y = evaluateCurveObjectY(fn.curve, clamp(x, 0, 1)); return lo + (hi - lo) * (Number.isFinite(y) ? y : 0); };
  const n = Math.round(num(fn?.steps, 0));
  if (n > 0) {
    const notes = [];
    for (let k = 0; k < n; k++) {
      const m = at((k + 0.5) / n);
      notes.push({ s0: (k * L) / n, s1: ((k + 1) * L) / n, midi: clamp(fn.snap !== false ? Math.round(m) : m, 0, 132), glide: 0 });
    }
    return { kind: 'notes', L, beat, notes, attacks: notes.map((x) => x.s0) };
  }
  const pts = [];
  for (let k = 0; k <= FN_SUBJECT_SAMPLES; k++) pts.push({ s: (k * L) / FN_SUBJECT_SAMPLES, midi: clamp(at(k / FN_SUBJECT_SAMPLES), 0, 132) });
  return { kind: 'curve', L, beat, pts, attacks: [0] };
}

// ==========================================================================
// What a voice does to the subject / 보이스가 주제에 하는 일
// ==========================================================================

/** voice.subj, cleaned: retro = backwards, scale = interval factor (−1 = mirrored), axis = semitones from the first pitch. */
export function normalizeVoiceSubject(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  return { retro: !!o.retro, scale: clamp(num(o.scale, 1), -4, 4), axis: clamp(num(o.axis, 0), -48, 48) };
}

export const isPlainVoiceSubject = (sj) => !sj || (!sj.retro && Math.abs(num(sj.scale, 1) - 1) < 1e-9);

/** First pitch of a subject (the centre the intervals are measured from). / 주제의 첫 음고 */
export const subjectFirstMidi = (sub) => (sub.kind === 'curve' ? sub.pts[0].midi : sub.notes[0].midi);

/**
 * The subject as one voice plays it. Intervals are scaled around (first pitch + axis): scale −1 turns every rise
 * into an equal fall (inversion), 2 doubles every interval, 0 leaves one held pitch. Backwards: the last note first;
 * a note's glide then slides in from the note that now comes before it. The length L never changes, so loop starts,
 * convergence and phasing are untouched. / 한 보이스가 연주하는 주제. 음정은 (첫 음 + axis) 둘레로 배율: −1 = 전위,
 * 2 = 음정 두 배. 역행: 마지막 음부터. 길이 L은 변하지 않으므로 루프 · 수렴 · 페이징은 그대로.
 */
export function transformSubject(sub, sj) {
  if (isPlainVoiceSubject(sj)) return sub;
  const k = num(sj.scale, 1);
  const a = subjectFirstMidi(sub) + num(sj.axis, 0);
  const map = (m) => clamp(a + k * (m - a), 0, 132);
  const L = sub.L;
  if (sub.kind === 'curve') {
    const pts = sub.pts.map((p) => ({ s: sj.retro ? L - p.s : p.s, midi: map(p.midi) }));
    if (sj.retro) pts.reverse();
    return { ...sub, pts };
  }
  const notes = sub.notes.map((x) => ({ ...x, s0: sj.retro ? L - x.s1 : x.s0, s1: sj.retro ? L - x.s0 : x.s1, midi: map(x.midi) }));
  if (sj.retro) notes.reverse();
  return { ...sub, notes, attacks: notes.filter((x) => x.glide <= 0).map((x) => x.s0) };
}

// ==========================================================================
// Pitch as a function of time / 시간의 함수인 음고
// ==========================================================================

/** voice.pitch, cleaned: a transposition curve over the piece and "tape" (pitch follows the rate). / 조옮김 곡선 · 테이프 */
export function normalizeVoicePitch(raw, makeCurve, okEngine) {
  const o = raw && typeof raw === 'object' ? raw : {};
  return {
    on: !!o.on,
    lo: clamp(num(o.lo, 0), -48, 48),
    hi: clamp(num(o.hi, 12), -48, 48),
    curve: o.curve && typeof o.curve === 'object' && okEngine(o.curve.engine, o.curve) ? o.curve : makeCurve(),
    tape: clamp(num(o.tape, 0), -1, 1),
  };
}

export const isPlainVoicePitch = (p) => !p || (!p.on && !num(p.tape, 0));

/**
 * Semitones added to a voice at piece time u: the transposition curve lo → hi over [0, T], plus tape · 12·log₂(rate)
 * (tape 1 = a tape or record: twice as fast sounds an octave higher; rate 1 adds nothing).
 * 곡 시간 u에서 보이스에 더하는 반음: 조옮김 곡선 + tape · 12·log₂(배속) (tape 1 = 테이프: 두 배 빠르면 한 옥타브 위).
 * @param {(u: number) => number} rateAtU the voice's rate at u
 * @returns {((u: number) => number) | null} null = nothing is added
 */
export function voicePitchFn(p, T, rateAtU) {
  if (isPlainVoicePitch(p)) return null;
  const tape = num(p.tape, 0);
  return (u) => {
    let st = 0;
    if (p.on) { const y = evaluateCurveObjectY(p.curve, clamp(u / T, 0, 1)); st += p.lo + (p.hi - p.lo) * (Number.isFinite(y) ? y : 0); }
    if (tape) st += tape * 12 * Math.log2(Math.max(1e-6, rateAtU(u)));
    return st;
  };
}
