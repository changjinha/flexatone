/**
 * Flexatone — modules/spectral-mask.js
 * Layer 1 (modules, pure): a time-varying gain on the (time, pitch) plane applied to a SIGNAL — the stage-2
 * backend of the Filter drive (modules/line-filter.js). Short-time Fourier transform, every bin of every
 * frame multiplied by the gain read at (frame centre, bin pitch), overlap-added back.
 * 계층 1 (modules, 순수): (시간, 음고) 평면의 이득을 **신호**에 적용 — 필터 구동의 2단계. STFT의 프레임·빈마다
 * 이득을 곱하고 겹쳐 더함.
 *
 *   window  Hann, size N (4096 above 32 kHz, else 2048), hop N / 4; analysis and synthesis window, normalised by
 *           the summed squared windows, so a gain of 0 dB everywhere gives the input back.
 *   gain    gainDbAt(sec, midi) → dB (≤ 0 cuts). Low bins are read one by one; where bins lie closer than
 *           ¼ semitone the gain is read on a ¼-semitone grid and interpolated.
 *   frames in which nothing is cut skip the transform (their windowed input is added as it is).
 *
 * Resolution (what a filter narrower than this cannot do): in pitch about 4 bins (≈ 47 Hz at 48 kHz — more
 * than a semitone below ≈ 800 Hz), in time about N samples (85 ms). A cut is exact for content that stays in
 * the cut region for a window; narrow low notches cut less than their depth.
 * 해상도: 음고 약 4빈(48 kHz에서 ≈ 47 Hz — 약 800 Hz 아래에서는 반음보다 넓음), 시간 약 85 ms.
 *
 * Imports: core only. No DOM, no Web Audio.
 */

import { registerSelfCheck } from '../core/state.js';

const tables = new Map(); // N → { cos, sin, rev, win }

function tableOf(N) {
  let tb = tables.get(N);
  if (tb) return tb;
  const cos = new Float64Array(N / 2);
  const sin = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = Math.sin((2 * Math.PI * i) / N); }
  const rev = new Uint32Array(N);
  const bits = Math.log2(N);
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); // periodic Hann / 주기 한
  tb = { cos, sin, rev, win };
  tables.set(N, tb);
  return tb;
}

/** In-place complex FFT (radix 2). inverse = true leaves the 1/N to the caller. / 제자리 복소 FFT */
export function fftInPlace(re, im, inverse = false) {
  const N = re.length;
  const { cos, sin, rev } = tableOf(N);
  for (let i = 0; i < N; i++) {
    const j = rev[i];
    if (j > i) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; }
  }
  const sgn = inverse ? 1 : -1;
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1;
    const step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cos[k];
        const wi = sgn * sin[k];
        const a = i + j;
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

const tick = () => new Promise((r) => { const mc = new MessageChannel(); mc.port1.onmessage = () => { mc.port1.close(); r(); }; mc.port2.postMessage(0); });

/** Window size for a sample rate. / 표본율별 창 크기 */
export const maskWindowSize = (sampleRate) => (sampleRate > 32000 ? 4096 : 2048);

/**
 * Apply gainDbAt to the channels (same gain for every channel). Returns new arrays of the same length.
 * Yields to the event loop every `yieldMs` milliseconds (0 = never: synchronous work inside one task).
 * @param {Float32Array[]} channels
 * @param {number} sampleRate
 * @param {(sec:number, midi:number) => number} gainDbAt
 * @returns {Promise<{ channels: Float32Array[], frames: number, masked: number }>} masked = frames that were transformed
 */
export async function applySpectralMask(channels, sampleRate, gainDbAt, { size = maskWindowSize(sampleRate), yieldMs = 30 } = {}) {
  const N = size;
  const hop = N >> 2;
  const half = N >> 1;
  const len = channels[0]?.length || 0;
  const out = channels.map(() => new Float32Array(len));
  if (!len) return { channels: out, frames: 0, masked: 0 };
  const { win } = tableOf(N);
  // where each bin reads its gain / 빈마다 이득을 읽는 자리
  const binMidi = new Float64Array(half + 1);
  for (let k = 1; k <= half; k++) binMidi[k] = 69 + 12 * Math.log2((k * sampleRate) / N / 440);
  const STEP = 0.25;
  let K0 = half + 1; // first bin read from the grid / 격자로 읽는 첫 빈
  for (let k = 2; k <= half; k++) if (binMidi[k] - binMidi[k - 1] < STEP) { K0 = k; break; }
  const gN = K0 <= half ? Math.ceil((binMidi[half] - binMidi[K0]) / STEP) + 2 : 0;
  const grid = new Float64Array(gN);
  const gains = new Float64Array(half + 1);
  const norm = new Float32Array(len);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let frames = 0;
  let masked = 0;
  let last = typeof performance !== 'undefined' ? performance.now() : 0;
  for (let pos = -(N - hop); pos < len; pos += hop) {
    frames++;
    const sec = (pos + half) / sampleRate;
    let any = false;
    gains[0] = 1;
    for (let k = 1; k < K0 && k <= half; k++) { const db = gainDbAt(sec, binMidi[k]); if (db < -0.01) { any = true; gains[k] = 10 ** (db / 20); } else gains[k] = 1; }
    for (let g = 0; g < gN; g++) { const db = gainDbAt(sec, binMidi[K0] + g * STEP); grid[g] = db < 0 ? db : 0; if (db < -0.01) any = true; }
    const i0 = Math.max(0, pos);
    const i1 = Math.min(len, pos + N);
    for (let i = i0; i < i1; i++) { const w = win[i - pos]; norm[i] += w * w; }
    if (!any) {
      for (let c = 0; c < channels.length; c++) { const x = channels[c]; const y = out[c]; for (let i = i0; i < i1; i++) { const w = win[i - pos]; y[i] += w * w * x[i]; } }
    } else {
      masked++;
      for (let k = K0; k <= half; k++) { const u = (binMidi[k] - binMidi[K0]) / STEP; const g0 = Math.floor(u); const db = grid[g0] + (grid[Math.min(gN - 1, g0 + 1)] - grid[g0]) * (u - g0); gains[k] = db < -0.01 ? 10 ** (db / 20) : 1; }
      for (let c = 0; c < channels.length; c++) {
        const x = channels[c];
        const y = out[c];
        re.fill(0); im.fill(0);
        for (let i = i0; i < i1; i++) re[i - pos] = x[i] * win[i - pos];
        fftInPlace(re, im, false);
        for (let k = 0; k <= half; k++) { const g = gains[k]; if (g === 1) continue; re[k] *= g; im[k] *= g; if (k > 0 && k < half) { re[N - k] *= g; im[N - k] *= g; } }
        fftInPlace(re, im, true);
        for (let i = i0; i < i1; i++) y[i] += (re[i - pos] / N) * win[i - pos];
      }
    }
    if (yieldMs > 0 && (frames & 15) === 0 && typeof performance !== 'undefined' && performance.now() - last > yieldMs) { await tick(); last = performance.now(); }
  }
  for (let c = 0; c < out.length; c++) { const y = out[c]; for (let i = 0; i < len; i++) if (norm[i] > 1e-9) y[i] /= norm[i]; }
  return { channels: out, frames, masked };
}

registerSelfCheck('Spectral mask: 0 dB gives the input back, a notch cuts the tone on it and leaves the tone beside it, a moving notch follows', async (a) => {
  const sr = 24000;
  const n = sr * 2;
  const tone = (hz) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / sr); return x; };
  const midiOf = (hz) => 69 + 12 * Math.log2(hz / 440);
  const rmsDb = (x, t0, t1) => { let s = 0; const i0 = Math.round(t0 * sr); const i1 = Math.round(t1 * sr); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (i1 - i0) + 1e-20); };
  const mix = new Float32Array(n);
  const lo = tone(1000);
  const hi = tone(3000);
  for (let i = 0; i < n; i++) mix[i] = lo[i] + hi[i];
  const same = await applySpectralMask([mix], sr, () => 0, { yieldMs: 0 });
  let d = 0;
  for (let i = 0; i < n; i++) d = Math.max(d, Math.abs(same.channels[0][i] - mix[i]));
  a.ok(d < 1e-5 && same.masked === 0, `0 dB: the input comes back (max difference ${d.toExponential(1)}), no frame transformed`);
  // a 2-semitone notch, 48 dB deep, on 1 kHz / 1 kHz 위의 2반음 노치
  const notch = (centre) => (sec, m) => { const x = (2 * (m - (typeof centre === 'function' ? centre(sec) : centre))) / 2; return -48 * Math.exp(-Math.LN2 * x * x); };
  const cutLo = (await applySpectralMask([lo], sr, notch(midiOf(1000)), { yieldMs: 0 })).channels[0];
  a.ok(rmsDb(cutLo, 0.5, 1.5) - rmsDb(lo, 0.5, 1.5) < -30, `the tone on the notch is cut (${(rmsDb(cutLo, 0.5, 1.5) - rmsDb(lo, 0.5, 1.5)).toFixed(1)} dB)`);
  const cutHi = (await applySpectralMask([hi], sr, notch(midiOf(1000)), { yieldMs: 0 })).channels[0];
  a.ok(Math.abs(rmsDb(cutHi, 0.5, 1.5) - rmsDb(hi, 0.5, 1.5)) < 0.1, 'the tone beside it is untouched');
  // the notch jumps from 1 kHz to 3 kHz after one second / 1초 뒤 노치가 3 kHz로 옮김
  const moved = (await applySpectralMask([mix], sr, notch((sec) => (sec < 1 ? midiOf(1000) : midiOf(3000))), { yieldMs: 0 })).channels[0];
  const half = 20 * Math.log10(0.5 / Math.SQRT2); // one tone left / 한 음만 남음
  a.near(rmsDb(moved, 0.2, 0.8), half, 0.3, 'first second: one of the two tones is left');
  a.near(rmsDb(moved, 1.2, 1.8), half, 0.3, 'second second: again one tone is left (the other one)');
  const re = new Float64Array(8); const im = new Float64Array(8);
  re[1] = 1;
  fftInPlace(re, im, false); fftInPlace(re, im, true);
  a.near(re[1] / 8, 1, 1e-12, 'FFT round trip');
}, { group: 'modules' });
