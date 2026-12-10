/**
 * Flexatone — modules/output-eq.js
 * Layer 1 (modules): the Loudness Manager's basic EQ — five fixed bands, as Web Audio biquads.
 * 계층 1 (modules): 라우드니스 매니저 기본 EQ — 고정 5밴드 (Web Audio 바이쿼드).
 *
 *   fader → [Low cut (HPF 12 dB/oct) → Low shelf → Mid (peaking) → High shelf → High cut (LPF 12 dB/oct)]
 *         → limiter → destination
 *   A band that is off becomes an exact pass-through biquad (cut: f = 0 / Nyquist, shelf / peak: 0 dB),
 *   so the chain never has to be rebuilt; the whole EQ also has a bypass (audio/output-bus.js).
 *   eqResponseDb() mirrors the Web Audio spec formulas (RBJ cookbook; cut Q in dB, shelf S = 1), so the
 *   drawn curve is what you hear.
 *
 * Imports: core/*. No DOM / Audio APIs (except the self-check, which compares with a real BiquadFilterNode).
 */

import { registerSelfCheck, normalizeOutputEq, createDefaultOutputEq } from '../core/state.js';

/** Butterworth Q for the cut filters, in dB as Web Audio wants it (20·log10(1/√2)). / 버터워스 Q (dB) */
export const EQ_CUT_Q_DB = -3.0103;
export const EQ_BAND_KEYS = Object.freeze(['lowCut', 'low', 'mid', 'high', 'highCut']);

/**
 * Biquad settings of the five bands for a config (band off → pass-through values).
 * @returns {{ key: string, type: BiquadFilterType, frequency: number, Q: number, gain: number }[]}
 */
export function eqBiquads(eq, sampleRate = 48000) {
  const e = normalizeOutputEq(eq);
  const ny = sampleRate / 2;
  return [
    { key: 'lowCut', type: 'highpass', frequency: e.lowCut.on ? Math.min(e.lowCut.f, ny) : 0, Q: EQ_CUT_Q_DB, gain: 0 },
    { key: 'low', type: 'lowshelf', frequency: Math.min(e.low.f, ny), Q: 1, gain: e.low.g },
    { key: 'mid', type: 'peaking', frequency: Math.min(e.mid.f, ny), Q: e.mid.q, gain: e.mid.g },
    { key: 'high', type: 'highshelf', frequency: Math.min(e.high.f, ny), Q: 1, gain: e.high.g },
    { key: 'highCut', type: 'lowpass', frequency: e.highCut.on ? Math.min(e.highCut.f, ny) : ny, Q: EQ_CUT_Q_DB, gain: 0 },
  ];
}

/** Normalised biquad coefficients [b0, b1, b2, a1, a2] (a0 = 1) per the Web Audio spec. / 계수 */
export function biquadCoefs(b, sampleRate) {
  const ny = sampleRate / 2;
  const f = Math.max(0, Math.min(b.frequency, ny)) / ny; // 0 … 1
  const A = Math.pow(10, b.gain / 40);
  const w0 = Math.PI * f;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  let b0, b1, b2, a0, a1, a2;
  if (b.type === 'lowpass' || b.type === 'highpass') {
    const lp = b.type === 'lowpass';
    if (f >= 1) return lp ? [1, 0, 0, 0, 0] : [0, 0, 0, 0, 0];
    if (f <= 0) return lp ? [0, 0, 0, 0, 0] : [1, 0, 0, 0, 0];
    const alpha = sw / (2 * Math.pow(10, b.Q / 20));
    if (lp) { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; }
    else { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; }
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (b.type === 'peaking') {
    if (f <= 0 || f >= 1) return [1, 0, 0, 0, 0];
    if (b.Q <= 0) return [A * A, 0, 0, 0, 0];
    const alpha = sw / (2 * b.Q);
    b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
  } else {
    // shelves, S = 1 / 셸빙 (S = 1)
    const low = b.type === 'lowshelf';
    if (f >= 1) return low ? [A * A, 0, 0, 0, 0] : [1, 0, 0, 0, 0];
    if (f <= 0) return low ? [1, 0, 0, 0, 0] : [A * A, 0, 0, 0, 0];
    const alpha = (sw / 2) * Math.SQRT2;
    const k = 2 * Math.sqrt(A) * alpha;
    if (low) {
      b0 = A * ((A + 1) - (A - 1) * cw + k); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - k);
      a0 = (A + 1) + (A - 1) * cw + k; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - k;
    } else {
      b0 = A * ((A + 1) + (A - 1) * cw + k); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - k);
      a0 = (A + 1) - (A - 1) * cw + k; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - k;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** |H(f)| of one biquad in dB. / 한 바이쿼드의 크기 응답 (dB) */
export function biquadMagDb(c, freq, sampleRate) {
  const w = (2 * Math.PI * freq) / sampleRate;
  const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = c[0] + c[1] * c1 + c[2] * c2, ni = -(c[1] * s1 + c[2] * s2);
  const dr = 1 + c[3] * c1 + c[4] * c2, di = -(c[3] * s1 + c[4] * s2);
  const m2 = (nr * nr + ni * ni) / Math.max(1e-300, dr * dr + di * di);
  return 10 * Math.log10(Math.max(1e-30, m2));
}

/**
 * Total EQ response in dB at each frequency (bypassed EQ → 0 dB everywhere). / 전체 EQ 응답 (dB)
 * @param {object} eq output EQ config
 * @param {ArrayLike<number>} freqs Hz
 * @param {number} [sampleRate]
 * @param {Float32Array|number[]} [out]
 */
export function eqResponseDb(eq, freqs, sampleRate = 48000, out = new Float32Array(freqs.length)) {
  const e = normalizeOutputEq(eq);
  out.fill(0);
  if (!e.on) return out;
  for (const b of eqBiquads(e, sampleRate)) {
    const c = biquadCoefs(b, sampleRate);
    if (c[0] === 1 && c[1] === 0 && c[2] === 0 && c[3] === 0 && c[4] === 0) continue;
    for (let i = 0; i < freqs.length; i++) out[i] += biquadMagDb(c, freqs[i], sampleRate);
  }
  return out;
}

/** True when the EQ is on and some band changes the sound. / EQ가 소리를 바꾸는지 */
export function eqIsActive(eq) {
  const e = normalizeOutputEq(eq);
  return e.on && (e.lowCut.on || e.highCut.on || e.low.g !== 0 || e.mid.g !== 0 || e.high.g !== 0);
}

registerSelfCheck('Output: EQ bands, pass-through when off, response matches BiquadFilterNode', (a) => {
  const sr = 48000;
  const d = createDefaultOutputEq();
  a.equal(d.on, false, 'EQ off by default');
  a.equal(eqIsActive({ ...d, on: true }), false, 'flat defaults change nothing');
  const n = normalizeOutputEq({ on: true, low: { f: 5, g: 99 }, mid: { q: -1 }, highCut: { on: true, f: 1e6 } });
  a.equal(n.low.f, 20, 'shelf f clamped');
  a.equal(n.low.g, 18, 'gain clamped to ±18');
  a.ok(n.mid.q >= 0.3, 'Q clamped');
  a.equal(n.highCut.f, 20000, 'cut f clamped');
  // off bands are exact identity / 꺼진 밴드 = 항등
  for (const b of eqBiquads({ ...d, on: true }, sr)) {
    const c = biquadCoefs(b, sr);
    a.near(biquadMagDb(c, 1000, sr), 0, 1e-9, `${b.key} flat`);
  }
  const eq = { on: true, lowCut: { on: true, f: 80 }, low: { f: 150, g: 4 }, mid: { f: 1200, g: -6, q: 2 }, high: { f: 6000, g: 3 }, highCut: { on: true, f: 15000 } };
  const freqs = [30, 80, 150, 500, 1200, 3000, 6000, 12000, 15000, 20000];
  const r = eqResponseDb(eq, freqs, sr);
  a.near(eqResponseDb({ on: true, lowCut: { on: true, f: 80 } }, [80], sr)[0], -3.01, 0.05, 'low cut −3 dB at its frequency');
  a.near(eqResponseDb({ on: true, highCut: { on: true, f: 15000 } }, [15000], sr)[0], -3.01, 0.05, 'high cut −3 dB at its frequency');
  a.near(eqResponseDb({ on: true, mid: { f: 1000, g: -6, q: 2 } }, [1000], sr)[0], -6, 1e-6, 'peak gain at its frequency');
  a.near(eqResponseDb({ ...eq, on: false }, [1000], sr)[0], 0, 0, 'EQ off → flat');
  a.ok(r[4] < -4.5, 'mid dip at 1.2 kHz');
  a.ok(r[0] < -12, 'low cut slope');
  // the drawn curve = Web Audio's own response / 그린 곡선 = Web Audio 응답
  const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (OAC) {
    const ctx = new OAC(1, 128, sr);
    const f32 = new Float32Array(freqs);
    const mag = new Float32Array(freqs.length);
    const ph = new Float32Array(freqs.length);
    const tot = new Float32Array(freqs.length);
    for (const b of eqBiquads(eq, sr)) {
      const node = ctx.createBiquadFilter();
      node.type = b.type;
      node.frequency.value = b.frequency;
      node.Q.value = b.Q;
      node.gain.value = b.gain;
      node.getFrequencyResponse(f32, mag, ph);
      for (let i = 0; i < freqs.length; i++) tot[i] += 20 * Math.log10(Math.max(1e-15, mag[i]));
    }
    for (let i = 0; i < freqs.length; i++) a.near(r[i], tot[i], 0.05, `matches BiquadFilterNode at ${freqs[i]} Hz`);
  }
});
