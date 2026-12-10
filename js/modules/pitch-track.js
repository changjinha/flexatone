/**
 * Flexatone — modules/pitch-track.js
 * Layer 1 (modules, pure): pitch tracking of a monophonic recording — the YIN estimator (de Cheveigné &
 * Kawahara 2002: difference function, cumulative mean normalisation, first dip under a threshold, parabolic
 * interpolation), then the voiced frames joined into pitch LINES. Used by Import (ui/line-import.js) to turn
 * a recording into strokes of the Draw Studio.
 * 계층 1 (순수): 단선율 녹음의 음고 추적 — YIN 추정기, 그 뒤 유성 구간을 음고 선으로 이음. 가져오기에서 녹음을
 * 드로잉 스튜디오의 획으로 바꾸는 데 씀.
 *
 * Limits / 한계: one pitch at a time (a chord gives one unreliable line or none); octave errors are possible
 * on weak fundamentals; noise and consonants are left out as unvoiced.
 *
 * Imports core/* only. No DOM, no audio API (the caller decodes the file and passes the samples).
 */

import { clamp } from '../core/math-utils.js';
import { freqToMidi } from '../core/units.js';
import { registerSelfCheck } from '../core/state.js';

export const TRACK_MAX_SECONDS = 180;
const WORK_RATE = 11025;

/** Mono samples at about WORK_RATE (box-filtered decimation). / 약 11 kHz 모노로 줄임 */
function decimate(samples, sampleRate) {
  const k = Math.max(1, Math.floor(sampleRate / WORK_RATE));
  if (k === 1) return { x: samples, rate: sampleRate };
  const n = Math.floor(samples.length / k);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < k; j++) s += samples[i * k + j];
    x[i] = s / k;
  }
  return { x, rate: sampleRate / k };
}

/**
 * Pitch frames of a mono signal. / 모노 신호의 음고 프레임
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @returns {{ t:number, hz:number|null, rms:number, clarity:number }[]}  hz = null when unvoiced
 */
export function trackPitch(samples, sampleRate, { fmin = 60, fmax = 1200, hop = 0.01, threshold = 0.15, gate = 0.01 } = {}) {
  const { x, rate } = decimate(samples.subarray(0, Math.min(samples.length, Math.floor(TRACK_MAX_SECONDS * sampleRate))), sampleRate);
  const tauMin = Math.max(2, Math.floor(rate / fmax));
  const tauMax = Math.min(Math.floor(rate / fmin), 2000);
  const W = tauMax; // integration window / 적분 창
  const step = Math.max(1, Math.round(hop * rate));
  const d = new Float32Array(tauMax + 1);
  const frames = [];
  for (let s = 0; s + W + tauMax < x.length; s += step) {
    let e = 0;
    for (let j = 0; j < W; j++) e += x[s + j] * x[s + j];
    const rms = Math.sqrt(e / W);
    const t = (s + W / 2) / rate;
    if (rms < gate) { frames.push({ t, hz: null, rms, clarity: 0 }); continue; }
    let run = 0;
    let pick = -1;
    d[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let j = 0; j < W; j++) { const q = x[s + j] - x[s + j + tau]; sum += q * q; }
      run += sum;
      d[tau] = run > 0 ? (sum * tau) / run : 1; // cumulative mean normalised difference / 누적 평균 정규화 차이
    }
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (d[tau] < threshold) {
        while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++;
        pick = tau;
        break;
      }
    }
    if (pick < 0) { frames.push({ t, hz: null, rms, clarity: 0 }); continue; }
    const a = d[pick - 1];
    const b = d[pick];
    const c = d[pick + 1];
    const den = a - 2 * b + c;
    const tau = pick + (Math.abs(den) > 1e-12 ? clamp((0.5 * (a - c)) / den, -1, 1) : 0); // parabolic refinement / 포물선 보정
    frames.push({ t, hz: rate / tau, rms, clarity: 1 - b });
  }
  return frames;
}

/**
 * Voiced frames → lines { pts: [{ t, m, w }] } (w = level 0…1, relative to the loudest frame). A line ends at
 * an unvoiced gap longer than `maxGap` or at a jump larger than `maxJump` semitones between two frames; a
 * 5-frame median removes single octave slips; lines shorter than `minDur` are dropped.
 * 유성 프레임 → 선. 무성 간격이나 큰 도약에서 끊고, 5프레임 중앙값으로 한 프레임짜리 옥타브 오류 제거, 짧은 선은 버림.
 */
export function pitchFramesToLines(frames, { maxGap = 0.06, maxJump = 7, minDur = 0.08 } = {}) {
  const peak = frames.reduce((p, f) => Math.max(p, f.rms), 1e-9);
  const midi = frames.map((f) => (f.hz ? freqToMidi(f.hz) : NaN));
  const med = midi.map((m, i) => {
    if (!Number.isFinite(m)) return NaN;
    const win = [];
    for (let k = -2; k <= 2; k++) { const v = midi[i + k]; if (Number.isFinite(v)) win.push(v); }
    win.sort((p, q) => p - q);
    return win[win.length >> 1];
  });
  const lines = [];
  let cur = null;
  let lastT = -Infinity;
  const close = () => {
    if (cur && cur.pts.length >= 2 && cur.pts[cur.pts.length - 1].t - cur.pts[0].t >= minDur) lines.push(cur);
    cur = null;
  };
  frames.forEach((f, i) => {
    const m = med[i];
    if (!Number.isFinite(m)) { if (cur && f.t - lastT > maxGap) close(); return; }
    if (cur && (f.t - lastT > maxGap || Math.abs(m - cur.pts[cur.pts.length - 1].m) > maxJump)) close();
    if (!cur) cur = { pts: [] };
    cur.pts.push({ t: f.t, m, w: clamp(Math.sqrt(f.rms / peak), 0.05, 1) });
    lastT = f.t;
  });
  close();
  return lines;
}

registerSelfCheck('Pitch track (YIN): a sine glide is followed, silence is unvoiced, lines split at a gap', (a) => {
  const sr = 22050;
  const n = sr * 2;
  const x = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const hz = 220 * 2 ** (t / 2); // 220 → 440 Hz in 2 s
    ph += (2 * Math.PI * hz) / sr;
    x[i] = t > 0.9 && t < 1.1 ? 0 : 0.5 * Math.sin(ph) + 0.15 * Math.sin(2 * ph);
  }
  const frames = trackPitch(x, sr);
  a.ok(frames.length > 150, 'about 100 frames per second');
  const at = (sec) => frames.reduce((p, f) => (Math.abs(f.t - sec) < Math.abs(p.t - sec) ? f : p));
  a.near(at(0.5).hz, 220 * 2 ** 0.25, 3, 'pitch at 0.5 s');
  a.near(at(1.6).hz, 220 * 2 ** 0.8, 5, 'pitch at 1.6 s');
  a.equal(at(1.0).hz, null, 'silence is unvoiced');
  const lines = pitchFramesToLines(frames);
  a.equal(lines.length, 2, 'two lines around the gap');
  a.ok(lines[0].pts[lines[0].pts.length - 1].m > lines[0].pts[0].m + 4, 'the first line rises');
});
