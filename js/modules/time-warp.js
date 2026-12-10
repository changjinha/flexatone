/**
 * Flexatone — modules/time-warp.js
 * Layer 1 (modules, pure): the time axis of a Warp — a monotone time map built from a playback
 * rate r(u) > 0 and the two ways of applying it to rendered sample arrays. No DOM, no Web Audio
 * (arrays in, arrays out; the mixer wraps them in AudioBuffers).
 * 계층 1 (순수): 곡률의 시간축 — 재생 속도 r(u)로 만든 단조 시간 사상과, 렌더된 샘플 배열에 적용하는 두 방식.
 *
 *   Φ(u) = ∫₀ᵘ r(u′) du′      real seconds u → content seconds Φ(u)   (r > 0 ⇒ never runs backwards)
 *   tape  out(u) = in(Φ(u))   resampling: speed and pitch change together (pitch × r)
 *   keep  WSOLA (waveform-similarity overlap-add): grains of the input taken at Φ(u), aligned by
 *         cross-correlation and overlap-added at u — the speed changes, the pitch stays
 */

import { clamp } from '../core/math-utils.js';
import { registerSelfCheck } from '../core/state.js';

export const MAP_RATE = 200; // map samples per real second / 사상 샘플 속도
export const RATE_MIN = 0.125;
export const RATE_MAX = 8;

/**
 * Time map over [0, U] real seconds: { U, dt, phi: Float64Array, toContent(u), toReal(s), rateAt(u) }.
 * Past U the last rate continues. / 시간 사상 (U 이후는 마지막 속도로 연장)
 */
export function buildTimeMap(rateAt, U, { rate = MAP_RATE } = {}) {
  const n = Math.max(2, Math.ceil(Math.max(0.01, U) * rate) + 1);
  const dt = Math.max(0.01, U) / (n - 1);
  const phi = new Float64Array(n);
  const r = new Float64Array(n);
  for (let k = 0; k < n; k++) r[k] = clamp(Number(rateAt(k * dt)) || 1, RATE_MIN, RATE_MAX);
  for (let k = 1; k < n; k++) phi[k] = phi[k - 1] + 0.5 * (r[k - 1] + r[k]) * dt;
  const last = n - 1;
  const toContent = (u) => {
    if (!(u > 0)) return u * r[0];
    const x = u / dt;
    if (x >= last) return phi[last] + (u - last * dt) * r[last];
    const k = Math.floor(x);
    const f = x - k;
    return phi[k] + (phi[k + 1] - phi[k]) * f;
  };
  const toReal = (s) => {
    if (!(s > 0)) return s / r[0];
    if (s >= phi[last]) return last * dt + (s - phi[last]) / r[last];
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (phi[mid] <= s) lo = mid; else hi = mid; }
    const span = phi[hi] - phi[lo];
    return (lo + (span > 0 ? (s - phi[lo]) / span : 0)) * dt;
  };
  const rateAtU = (u) => r[clamp(Math.round(u / dt), 0, last)];
  return { U: (n - 1) * dt, dt, phi, toContent, toReal, rateAt: rateAtU };
}

/**
 * Tape: out[n] = in(Φ(n / sr)) with linear interpolation. `scale` converts real seconds of the
 * map to sample positions of the arrays (sample rate × varispeed). / 테이프 재샘플링
 */
export function resampleTape(inputs, map, outLen, sampleRate) {
  const outs = inputs.map(() => new Float32Array(outLen));
  resampleTapeRange(inputs, map, outs, 0, outLen, sampleRate);
  return outs;
}

/**
 * The frames [n0, n1) of resampleTape, written into `outs`: every output frame reads two input frames at
 * Φ(n / sr), so a part of the output needs only the part of the input it maps to (`tapeInputRange`).
 * resampleTape의 [n0, n1) 프레임만 계산 — 출력 프레임마다 입력 두 프레임만 읽으므로 구간별로 계산할 수 있음.
 */
export function resampleTapeRange(inputs, map, outs, n0, n1, sampleRate) {
  for (let c = 0; c < inputs.length; c++) {
    const x = inputs[c];
    const out = outs[c];
    for (let n = n0; n < n1; n++) {
      const p = map.toContent(n / sampleRate) * sampleRate;
      const i = Math.floor(p);
      if (i < 0 || i >= x.length - 1) continue;
      out[n] = x[i] + (x[i + 1] - x[i]) * (p - i);
    }
  }
}

/** Input frames [lo, hi) that output frames [n0, n1) of resampleTape read (the map is monotone). */
export function tapeInputRange(map, n0, n1, sampleRate) {
  const lo = Math.floor(map.toContent(n0 / sampleRate) * sampleRate);
  const hi = Math.floor(map.toContent((n1 - 1) / sampleRate) * sampleRate) + 2;
  return [lo, hi];
}

/**
 * Pitch-preserving time map (WSOLA). Frame N = 2048 (at 48 kHz, scaled with the rate), output hop
 * N/4, search ±N/5 around Φ(u) for the best continuation of the previous grain (correlation on every
 * 4th sample of channel 0), Hann overlap-add, normalised by the summed window.
 * 음고 유지 시간 사상 (WSOLA): 이전 그레인과 가장 잘 이어지는 위치를 Φ(u) 주변에서 찾아 겹쳐 더함.
 */
export function wsolaStretch(inputs, map, outLen, sampleRate) {
  const w = createWsola(inputs, map, outLen, sampleRate);
  while (w.step()) { /* every grain / 모든 그레인 */ }
  w.normalize(outLen);
  return w.outs.map((y) => y.slice(0, outLen));
}

/**
 * WSOLA one grain at a time (wsolaStretch = every step, then normalize). Each grain continues the one before
 * it, so the grains run in order from the start; a caller whose input arrives in pieces asks `peek()` for the
 * input frames the next grain reads and steps when it has them.
 *   peek()        { lo, hi } input frames the next grain reads, or null when no grain is left
 *   step(known)   place the next grain; false when none is left. `known` (≥ 0) = the position this grain
 *                 took in an earlier run: the caller vouches that the frames of `peek()` and the grain before
 *                 are the same as then, and the search is skipped (the result is the same position)
 *   finalTo()     output frames below this are not touched by later grains
 *   normalize(n)  divide the frames up to n (not yet normalized) by the summed window, in place
 *   outs          output arrays (outLen + N frames; the first outLen are the result), pos = position per grain
 * A grain whose "continuation" frames are all zero takes the first valid candidate without correlating: every
 * correlation is 0 there, which is what the search would pick.
 * 그레인 하나씩 진행하는 WSOLA. 각 그레인은 앞 그레인을 이어받으므로 처음부터 순서대로 진행. 입력이 조각으로
 * 도착하면 peek()으로 다음 그레인이 읽는 입력 구간을 확인한 뒤 step(). known = 이전 실행에서의 위치(탐색 생략).
 */
export function createWsola(inputs, map, outLen, sampleRate) {
  const N = Math.max(256, Math.round((2048 * sampleRate) / 48000 / 2) * 2);
  const hop = N >> 2;
  const tol = Math.round(N / 5);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const outs = inputs.map(() => new Float32Array(outLen + N));
  const wsum = new Float32Array(outLen + N);
  const x0 = inputs[0];
  const len = x0.length;
  const pos = new Int32Array(Math.max(1, Math.ceil(outLen / hop))).fill(-1);
  let prev = -1;
  let o = 0;
  let g = 0;
  let ended = false;
  let normTo = 0;
  let searched = 0;
  const centreOf = () => Math.round(map.toContent((o + N / 2) / sampleRate) * sampleRate);
  const peek = () => {
    if (ended || o >= outLen) return null;
    const p = centreOf() - N / 2;
    if (p >= len) return null;
    const lo = Math.min(p - tol, prev >= 0 ? prev + hop : Infinity);
    const hi = Math.max(p + tol + N, prev >= 0 ? prev + hop + N / 2 : -Infinity);
    return { lo: Math.max(0, lo), hi: Math.min(len, hi) };
  };
  const step = (known = -1) => {
    if (ended) return false;
    if (o >= outLen) { ended = true; return false; }
    let p0 = centreOf() - N / 2;
    if (p0 >= len) { ended = true; return false; }
    if (prev >= 0 && known >= 0) p0 = known;
    else if (prev >= 0) {
      const nat = prev + hop; // natural continuation of the previous grain / 이전 그레인의 자연스러운 이음
      let silent = true;
      for (let i = 0; i < N / 2; i += 4) if (x0[nat + i]) { silent = false; break; }
      let best = p0;
      let bestC = -Infinity;
      for (let d = -tol; d <= tol; d += 2) {
        const p = p0 + d;
        if (p < 0 || p + N >= len) continue;
        if (silent) { best = p; break; } // every correlation is 0: the first candidate stays / 상관이 모두 0
        let c = 0;
        for (let i = 0; i < N / 2; i += 4) c += x0[nat + i] * x0[p + i] || 0;
        if (c > bestC) { bestC = c; best = p; }
      }
      if (!silent) searched++;
      p0 = best;
    }
    p0 = clamp(p0, 0, Math.max(0, len - 1));
    for (let ch = 0; ch < inputs.length; ch++) {
      const x = inputs[ch];
      const y = outs[ch];
      for (let i = 0; i < N && p0 + i < len; i++) y[o + i] += x[p0 + i] * win[i];
    }
    for (let i = 0; i < N; i++) wsum[o + i] += win[i];
    prev = p0;
    pos[g++] = p0;
    o += hop;
    return true;
  };
  const finalTo = () => (ended || o >= outLen || peek() === null ? outLen : o);
  const normalize = (to = finalTo()) => {
    const end = Math.min(outLen, to);
    for (const y of outs) for (let n = normTo; n < end; n++) y[n] = wsum[n] > 1e-3 ? y[n] / wsum[n] : 0;
    normTo = Math.max(normTo, end);
  };
  return { N, hop, tol, outs, pos, peek, step, finalTo, normalize, grains: () => g, searched: () => searched, total: pos.length };
}

registerSelfCheck('Time warp: map is monotone and invertible, tape doubles pitch, WSOLA keeps it', (a) => {
  const map = buildTimeMap((u) => (u < 1 ? 1 : 2), 3);
  a.near(map.toContent(1), 1, 1e-2, 'Φ(1) = 1 at rate 1');
  a.near(map.toContent(2), 3, 2e-2, 'Φ(2) = 3 (rate 2 after 1 s)');
  a.near(map.toReal(map.toContent(2.4)), 2.4, 1e-6, 'inverse');
  const sr = 8000;
  const tone = Float32Array.from({ length: sr * 3 }, (_, n) => Math.sin((2 * Math.PI * 200 * n) / sr));
  const freq = (x, t) => { let z = 0; let f = -1; let l = -1; for (let i = Math.floor(t * sr) + 1; i < Math.floor((t + 0.25) * sr); i++) if (x[i - 1] <= 0 && x[i] > 0) { if (f < 0) f = i; l = i; z++; } return ((z - 1) * sr) / (l - f); };
  const fast = buildTimeMap(() => 2, 1.4);
  const [tp] = resampleTape([tone], fast, Math.round(1.4 * sr), sr);
  a.near(freq(tp, 0.5), 400, 4, 'tape at ×2: an octave up');
  const [ks] = wsolaStretch([tone], fast, Math.round(1.4 * sr), sr);
  a.near(freq(ks, 0.5), 200, 4, 'keep at ×2: same pitch');
}, { group: 'math' });

registerSelfCheck('WSOLA by grains = the one-pass algorithm (bit for bit), with input in pieces, silence, and known positions', (a) => {
  // The algorithm as it was written in one loop, kept here as the reference / 한 루프로 쓴 원래 알고리즘 (기준)
  const reference = (inputs, map, outLen, sampleRate) => {
    const N = Math.max(256, Math.round((2048 * sampleRate) / 48000 / 2) * 2);
    const hop = N >> 2;
    const tol = Math.round(N / 5);
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    const outs = inputs.map(() => new Float32Array(outLen + N));
    const wsum = new Float32Array(outLen + N);
    const x0 = inputs[0];
    const len = x0.length;
    let prev = -1;
    for (let o = 0; o < outLen; o += hop) {
      const centre = Math.round(map.toContent((o + N / 2) / sampleRate) * sampleRate);
      let pos = centre - N / 2;
      if (pos >= len) break;
      if (prev >= 0) {
        const nat = prev + hop;
        let best = pos;
        let bestC = -Infinity;
        for (let d = -tol; d <= tol; d += 2) {
          const p = pos + d;
          if (p < 0 || p + N >= len) continue;
          let c = 0;
          for (let i = 0; i < N / 2; i += 4) c += x0[nat + i] * x0[p + i] || 0;
          if (c > bestC) { bestC = c; best = p; }
        }
        pos = best;
      }
      pos = clamp(pos, 0, Math.max(0, len - 1));
      for (let ch = 0; ch < inputs.length; ch++) { const x = inputs[ch]; const y = outs[ch]; for (let i = 0; i < N && pos + i < len; i++) y[o + i] += x[pos + i] * win[i]; }
      for (let i = 0; i < N; i++) wsum[o + i] += win[i];
      prev = pos;
    }
    return outs.map((y) => { const out = new Float32Array(outLen); for (let n = 0; n < outLen; n++) out[n] = wsum[n] > 1e-3 ? y[n] / wsum[n] : 0; return out; });
  };
  const differ = (p, q) => { let m = p.length === q.length ? 0 : Infinity; for (let i = 0; i < p.length && m < Infinity; i++) m = Math.max(m, Math.abs(p[i] - q[i])); return m; };
  const sr = 8000;
  const L = sr * 6;
  // two tones with a silent stretch between them, a second channel / 사이에 무음이 있는 두 음, 두 번째 채널
  const x0 = Float32Array.from({ length: L }, (_, n) => (n < sr * 2 ? Math.sin((2 * Math.PI * 180 * n) / sr) * (0.4 + 0.3 * Math.sin(n / 900)) : n < sr * 3.5 ? 0 : Math.sin((2 * Math.PI * 311 * n) / sr + Math.sin(n / 300)) * 0.5));
  const x1 = Float32Array.from(x0, (v, n) => v * 0.6 + 0.1 * Math.sin((2 * Math.PI * 97 * n) / sr));
  const map = buildTimeMap((u) => 1 + 0.6 * Math.sin(u * 1.7), 7);
  const outLen = Math.round(5.5 * sr);
  const ref = reference([x0, x1], map, outLen, sr);
  const one = wsolaStretch([x0, x1], map, outLen, sr);
  a.equal(Math.max(differ(ref[0], one[0]), differ(ref[1], one[1])), 0, 'wsolaStretch = reference');
  // input that arrives in 1 s pieces: step only when peek() is covered, normalize as frames become final
  // 1초 조각으로 도착하는 입력: peek() 구간이 채워졌을 때만 step, 확정된 프레임부터 정규화
  const y0 = new Float32Array(L);
  const y1 = new Float32Array(L);
  const w = createWsola([y0, y1], map, outLen, sr);
  let have = 0;
  let stalls = 0;
  for (;;) {
    const need = w.peek();
    if (!need) { w.step(); break; }
    if (need.hi > have) { y0.set(x0.subarray(have, have + sr), have); y1.set(x1.subarray(have, have + sr), have); have += sr; stalls++; continue; }
    w.step();
    w.normalize();
  }
  w.normalize(outLen);
  a.equal(Math.max(differ(ref[0], w.outs[0].subarray(0, outLen)), differ(ref[1], w.outs[1].subarray(0, outLen))), 0, `input in pieces = reference (${stalls} pieces)`);
  a.ok(w.searched() < w.grains(), `silent grains skip the search (${w.searched()} of ${w.grains()} searched)`);
  // known positions from that run: no search, the same output / 이전 실행의 위치를 알려 주면 탐색 없이 같은 출력
  const k = createWsola([x0, x1], map, outLen, sr);
  for (let g = 0; k.step(w.pos[g]); g++) { /* all grains */ }
  k.normalize(outLen);
  a.equal(differ(ref[0], k.outs[0].subarray(0, outLen)), 0, 'known positions = reference');
  a.equal(k.searched(), 0, 'no search with known positions');
  // tape in ranges = tape in one go / 구간별 테이프 = 한 번에 한 테이프
  const tp = resampleTape([x0, x1], map, outLen, sr);
  const parts = [new Float32Array(outLen), new Float32Array(outLen)];
  for (let n0 = 0; n0 < outLen; n0 += 3000) {
    const n1 = Math.min(outLen, n0 + 3000);
    const [lo, hi] = tapeInputRange(map, n0, n1, sr);
    const cut = [x0, x1].map((x) => { const z = new Float32Array(L); z.set(x.subarray(Math.max(0, lo), Math.min(L, hi)), Math.max(0, lo)); return z; }); // only the frames it may read / 읽을 수 있는 프레임만
    resampleTapeRange(cut, map, parts, n0, n1, sr);
  }
  a.equal(Math.max(differ(tp[0], parts[0]), differ(tp[1], parts[1])), 0, 'tape by ranges, each given only its input range = tape whole');
}, { group: 'math' });
