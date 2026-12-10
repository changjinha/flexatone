/**
 * Flexatone — studios/glissando-layouts.js
 * Layer 2 (studios, pure): many-voice layouts of the Glissando generator and the per-voice variation.
 * 계층 2 (studios, 순수): 글리산도 생성기의 다성부 배치와 보이스별 변주.
 *
 * A layout is a list of { f0, f1, start, dur? } (fractional MIDI, seconds); the generator turns each into a voice.
 *   cluster    spread start pitches → one target
 *   canon      the same contour, transposed, entering one after another
 *   mirror     pairs reflected around the centre pitch
 *   fan        one pitch → a spread (the cluster turned round)
 *   wedge      the upper voices rise, the lower ones fall (opening), or the reverse (closing)
 *   chords     a chord → another chord, each voice to the nearest free tone
 *   ruled      lines leaving one pitch one after another and ending together, each with its own slope — together they
 *              draw a curve none of them follows (a ruled surface, as in Xenakis)
 *   harmonics  partials 1 … N of one fundamental → the same partials of another
 *   shepard    octave layers rising together; each fades in at the bottom and out at the top
 *   prolation  the same contour at different lengths (1 : r : r² …), starting together
 * 배치 = { f0, f1, start, dur? } 목록. 부채꼴 · 쐐기 · 화음→화음 · 선직면 · 배음렬 · 셰퍼드 층 · 프롤레이션 카논 추가.
 */

import { clamp, createSeededRandom } from '../core/math-utils.js';
import { noteNameToMidi } from '../core/units.js';
import { resolvePerVoice, cumulate, laneActive } from './glissando-pervoice.js';

export const GLISSANDO_LAYOUTS = Object.freeze(['cluster', 'canon', 'mirror', 'fan', 'wedge', 'chords', 'ruled', 'harmonics', 'shepard', 'prolation']);
export const MAX_LAYOUT_VOICES = 32;

/**
 * "C3 E3 G3 B3" (or commas) → MIDI numbers; unknown names are skipped. / 음 이름 목록 → MIDI
 * @returns {number[]}
 */
export function parseChord(text) {
  return String(text ?? '').split(/[\s,;]+/).map((s) => noteNameToMidi(s.trim())).filter((m) => m !== null && Number.isFinite(m));
}

/**
 * Lead the voices of chord A to chord B: every tone of A goes to a tone of B so that the total movement is
 * small and no tone of B is left out when there are enough voices. Chords are sorted low → high; with unequal
 * sizes the smaller chord's tones are shared out evenly (neighbours double a tone).
 * 화음 A의 각 음을 화음 B의 음으로: 전체 이동이 작게, 보이스가 충분하면 B의 음을 빠뜨리지 않게.
 * @returns {Array<[number, number]>} [from, to] pairs, as many as the larger chord
 */
export function leadVoices(a, b) {
  const A = [...a].sort((x, y) => x - y);
  const B = [...b].sort((x, y) => x - y);
  if (!A.length || !B.length) return [];
  const n = Math.max(A.length, B.length);
  const pick = (list, i) => list[n === 1 ? 0 : Math.round((i * (list.length - 1)) / (n - 1))];
  return Array.from({ length: n }, (_, i) => [pick(A, i), pick(B, i)]);
}

const midiClamp = (m) => clamp(m, 0, 127);

/**
 * How many values each per-voice target needs for a layout, and the value the plain slider gives
 * (glissando-pervoice.js). Gaps = entries − 1 (Mirror enters and spreads in pairs).
 * 보이스별 대상마다 필요한 값의 개수와 슬라이더가 주는 균등값. 간격 = 진입 수 − 1 (거울 쌍은 쌍 단위).
 * @returns {{ voices: number, entries: number, slots: number, uniform: { stagger: number, interval: number, duration: number, level: number, detune: number } }}
 */
export function perVoicePlan(r) {
  const N = r.preset === 'chords'
    ? Math.min(MAX_LAYOUT_VOICES, Math.max((r.startChord?.length || 1), (r.endChord?.length || 1)))
    : r.voiceCount;
  const pairs = Math.ceil(N / 2);
  const entries = r.preset === 'mirror' ? pairs : N;
  const slots = r.preset === 'mirror' ? pairs : N;
  const stagger = r.preset === 'ruled' && !r.stagger ? (0.8 * r.duration) / Math.max(1, N) : r.stagger;
  const interval = slots > 1 ? r.spread / (slots - 1) : 0;
  return { voices: N, entries, slots, uniform: { stagger, interval, duration: r.duration, level: 0, detune: 0 } };
}

/**
 * @param {object} r resolved generator params: { preset, voiceCount, center, target, spread, stagger, duration,
 *   startChord:number[], endChord:number[], ratio, perVoice? }
 *   perVoice: { stagger?, interval?, duration?, level?, detune? } lanes (glissando-pervoice.js); missing / uniform = the sliders
 * @returns {Array<{ f0: number, f1: number, start: number, dur?: number, fade?: number, gainDb?: number }>}
 */
export function layoutVoices(r) {
  const plan = perVoicePlan(r);
  const PV = r.perVoice || {};
  const N = r.voiceCount;
  // entry times: running sums of the stagger gaps (all equal = i · stagger) / 진입 시각 = 시차 간격의 누적
  const starts = laneActive(PV.stagger)
    ? cumulate(resolvePerVoice('stagger', PV.stagger, plan.entries - 1, plan.uniform.stagger), plan.entries)
    : Array.from({ length: plan.entries }, (_, i) => i * plan.uniform.stagger);
  // negative gaps: a voice enters before the one listed ahead of it; the earliest entry is moved to 0 s
  // 음수 간격: 뒤 보이스가 앞 보이스보다 먼저 진입. 가장 이른 진입을 0초로 옮김
  const first = Math.min(0, ...starts);
  if (first < 0) for (let k = 0; k < starts.length; k++) starts[k] -= first;
  const at = (i) => starts[Math.min(i, starts.length - 1)] ?? 0;
  // pitch places: running sums of the interval gaps; total = the spread when they are all equal / 음 자리 = 음 간격의 누적
  const pos = laneActive(PV.interval)
    ? cumulate(resolvePerVoice('interval', PV.interval, plan.slots - 1, plan.uniform.interval), plan.slots)
    : Array.from({ length: plan.slots }, (_, i) => (plan.slots === 1 ? 0 : r.spread * (i / (plan.slots - 1))));
  const total = pos[pos.length - 1] || 0;
  const place = (i) => pos[Math.min(i, pos.length - 1)] ?? 0;
  const offset = (i) => (N === 1 ? 0 : place(i) - total / 2); // around the centre / 중심 기준
  const durs = resolvePerVoice('duration', PV.duration, plan.voices, r.duration);
  const D = (i) => durs[Math.min(i, durs.length - 1)] ?? r.duration;
  const out = [];
  switch (r.preset) {
    case 'cluster':
      for (let i = 0; i < N; i++) out.push({ f0: r.center + offset(i), f1: r.target, start: 0 });
      break;
    case 'canon':
      for (let i = 0; i < N; i++) {
        const tr = N === 1 ? 0 : place(i);
        out.push({ f0: r.center + tr, f1: r.target + tr, start: at(i) });
      }
      break;
    case 'fan':
      for (let i = 0; i < N; i++) out.push({ f0: r.center, f1: r.target + offset(i), start: at(i) });
      break;
    case 'wedge': {
      // centre → target is the opening of the wedge: |target − centre| semitones on each side, scaled by the voice's
      // place. target above centre = opening, below = closing (the voices start apart and come in).
      // 중심 → 목표가 쐐기의 벌어짐. 목표가 위면 벌어지고, 아래면 조여 옴.
      const open = r.target - r.center;
      for (let i = 0; i < N; i++) {
        const side = N === 1 ? 1 : total !== 0 ? (2 * place(i)) / total - 1 : 2 * (i / (N - 1)) - 1; // −1 … 1
        const rest = N === 1 ? r.spread * 0.5 : offset(i);
        const wide = rest + side * Math.abs(open);
        out.push(open >= 0 ? { f0: r.center + rest, f1: r.center + wide, start: at(i) } : { f0: r.center + wide, f1: r.center + rest, start: at(i) });
      }
      break;
    }
    case 'chords': {
      const pairs = leadVoices(r.startChord.length ? r.startChord : [r.center], r.endChord.length ? r.endChord : [r.target]);
      pairs.slice(0, MAX_LAYOUT_VOICES).forEach(([a, b], i) => out.push({ f0: a, f1: b, start: at(i) }));
      break;
    }
    case 'ruled': {
      // String art in time × pitch: every line leaves the same pitch, one after another, and all end together —
      // the first to leave ends lowest, the last ends highest, so each later line overtakes the earlier ones. Each line has its own slope and neighbours cross at
      // different places, so the bundle draws a curve (a parabola) that no single line follows: a ruled surface.
      // 시간 × 음고의 실 그림: 모든 선이 같은 음에서 차례로 출발해 함께 끝남 — 먼저 떠난 선이 가장 낮게, 마지막이 가장 높이 끝나 뒤의 선이 앞의 선들을 앞지름.
      // 기울기가 모두 다르고 이웃끼리 서로 다른 곳에서 교차해, 다발이 어느 선도 따르지 않는 곡선(포물선)을 그림.
      for (let i = 0; i < N; i++) {
        const start = at(i);
        out.push({ f0: r.center, f1: r.target + offset(i), start, dur: Math.max(0.1 * D(i), D(i) - start) });
      }
      break;
    }
    case 'harmonics':
      for (let i = 0; i < N; i++) {
        const p = 12 * Math.log2(i + 1); // partial i + 1 above the fundamental / 기음 위의 배음
        out.push({ f0: r.center + p, f1: r.target + p, start: at(i) });
      }
      break;
    case 'shepard': {
      // N layers an octave apart, all moving by (target − centre) per pass. Layer i starts i octaves above the
      // lowest; the edge layers are quiet (fade), the middle ones full: the ear hears one endless motion.
      // 옥타브 간격의 N개 층이 함께 이동. 가장자리 층은 조용하고 가운데는 큼 — 끝없는 움직임으로 들림.
      const lowest = r.center - 12 * ((N - 1) / 2);
      for (let i = 0; i < N; i++) out.push({ f0: lowest + 12 * i, f1: lowest + 12 * i + (r.target - r.center), start: 0, fade: N === 1 ? 1 : Math.sin(Math.PI * (i + 0.5) / N) ** 2 });
      break;
    }
    case 'prolation': {
      const ratio = clamp(r.ratio || 1.5, 1.01, 4);
      for (let i = 0; i < N; i++) {
        const tr = N === 1 ? 0 : place(i);
        out.push({ f0: r.center + tr, f1: r.target + tr, start: at(i), dur: D(i) * ratio ** i });
      }
      break;
    }
    default: { // mirror
      const pairs = Math.ceil(N / 2);
      for (let k = 0; k < pairs; k++) {
        const tr = pairs === 1 ? 0 : place(k) / 2;
        out.push({ f0: r.center + tr, f1: r.target + tr, start: at(k) });
        if (out.length < N) out.push({ f0: r.center - tr, f1: 2 * r.center - r.target - tr, start: at(k) });
      }
    }
  }
  // per-voice length, level and detune (after the layout: they apply to every layout) / 보이스별 길이 · 레벨 · 디튠
  const n = out.length;
  const durOn = laneActive(PV.duration);
  const lv = laneActive(PV.level) ? resolvePerVoice('level', PV.level, n, 0) : null;
  const dt = laneActive(PV.detune) ? resolvePerVoice('detune', PV.detune, n, 0) : null;
  return out.map((o, i) => {
    const v = { ...o };
    if (durOn && v.dur === undefined) v.dur = D(i);
    if (lv && lv[i]) v.gainDb = lv[i];
    if (dt && dt[i]) { v.f0 += dt[i] / 100; v.f1 += dt[i] / 100; }
    v.f0 = midiClamp(v.f0);
    v.f1 = midiClamp(v.f1);
    return v;
  });
}

/** Numeric curve parameters a variation may move, with their ranges (a subset that is safe everywhere). / 변주가 움직일 수 있는 곡선 파라미터 */
const VARY_KEYS = Object.freeze({
  harmonic: [['alpha', 20, 80]],
  damped: [['dampN', 1, 12], ['dampA', 0.1, 0.9]],
  anticipation: [['antD', 0.05, 0.8], ['antP', 1, 5]],
  ratchet: [['ratN', 2, 24]],
  chirp: [['chirpF1', 2, 24], ['chirpA', 0.02, 0.3]],
  bounce: [['bounceN', 1, 10]],
  bezier: [['bezY1', 0, 1.2], ['bezY2', -0.2, 1]],
  plateau: [['platTm', 0.2, 0.8], ['platW', 0.05, 0.5]],
  expo: [['expK', 0.5, 9]],
  trig: [['trigX1', 0.3, 6]],
});

/**
 * Per-voice variation, in place on generated voices.
 *   gradient 0 … 1  the first voice keeps the curve parameters, the last gets the far end of each range; in between, in steps
 *   jitter   0 … 1  seeded random nudges of start time, length and end pitch (and of the curve parameters)
 * 보이스별 변주: gradient = 첫 보이스에서 마지막 보이스까지 곡선 파라미터를 점진적으로, jitter = 시드 기반 무작위 흔들기.
 * @param {object[]} voices  voices with { engine, startTime, duration, … }
 * @param {{ gradient?: number, jitter?: number, seed?: number }} v
 * @param {{ setEndPitch: (voice: object, deltaSemitones: number) => void }} tools
 */
export function varyVoices(voices, v, tools) {
  const gradient = clamp(Number(v?.gradient) || 0, 0, 1);
  const jitter = clamp(Number(v?.jitter) || 0, 0, 1);
  if (!(gradient > 0) && !(jitter > 0)) return voices;
  const rng = createSeededRandom(((Number(v?.seed) || 1) >>> 0) ^ 0x51ed270b);
  const n = voices.length;
  voices.forEach((voice, i) => {
    const keys = VARY_KEYS[voice.engine] || [];
    const x = n === 1 ? 0 : i / (n - 1);
    for (const [key, lo, hi] of keys) {
      const cur = Number(voice[key]);
      if (!Number.isFinite(cur)) continue;
      let val = cur;
      if (gradient > 0) val = cur + gradient * x * (hi - cur);
      if (jitter > 0) val += jitter * 0.25 * (hi - lo) * (2 * rng() - 1);
      val = clamp(val, Math.min(lo, cur), Math.max(hi, cur));
      voice[key] = key === 'ratN' || key === 'bounceN' ? Math.max(1, Math.round(val)) : Math.round(val * 1000) / 1000;
    }
    if (jitter > 0) {
      const dur = voice.duration;
      voice.startTime = Math.max(0, voice.startTime + jitter * 0.15 * dur * (2 * rng() - 1));
      voice.duration = Math.max(0.05, dur * (1 + jitter * 0.3 * (2 * rng() - 1)));
      tools.setEndPitch(voice, jitter * 2 * (2 * rng() - 1));
    }
  });
  return voices;
}
