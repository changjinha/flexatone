/**
 * Flexatone — modules/line-filter.js
 * Layer 1 (modules, pure): the **Filter** drive of a silent source track — its lines are read as places
 * that are CUT out of the other tracks ("a moving filter") instead of places that sound.
 * 계층 1 (modules, 순수): 무음 출처 트랙의 **필터** 구동 — 선을 "소리 나는 자리"가 아니라 다른 트랙에서
 * "지워지는 자리"로 읽음 (움직이는 필터).
 *
 * Two source kinds / 출처 두 종류
 *   tracks  lines { pts: [{ t, m, a?, w? }] } laid out per time row: at every row the pitches that are present,
 *           their slope (so a notch glides inside a row), amplitude a (0…1) and — optionally — an own width w
 *           (semitones; Cloud's band). Breaks (non-finite t / m) cut a line.
 *   map     a field on the (time, pitch) plane, 0…1 (Wave's energy): the strength is read from it directly.
 *
 * Strength s(t, m) ∈ 0…1 = max over the lines (and their harmonics k = 1…H at m + 12·log₂k) of
 *   a · exp(−ln2 · (2d / width)²)       d = distance in semitones, width = full width at half strength
 * Gain:  cancel → c = 10^(−depth · s / 20)      keep → 1 − c      (several sources multiply)
 * Cancel and Keep are complements: Keep lets through exactly what Cancel removes, so the two results of the
 * same filter add up to the unfiltered sound (per line in 'lines', per bin in 'signal'). Away from the lines
 * Keep is silent whatever the depth; on a line it passes 1 − 10^(−depth / 20) (24 dB → −0.6 dB).
 * 세기 s = 선(과 배음)까지의 거리로 정한 종 모양. 캔슬 이득 c = 10^(−깊이·s/20), 유지 이득 = 1 − c.
 * 캔슬과 유지는 서로 보수: 유지는 캔슬이 없앤 것만 통과시키므로 둘을 더하면 원래 소리가 됨.
 *
 * Stage-1 backend: the gain is applied through the render gain hook (ampMask), i.e. per line / partial the
 * target's engine knows — not on the summed signal. A timbre's overtones follow their fundamental.
 * 1단계: 렌더 게인 훅(부분음·선 단위)으로 적용 — 합쳐진 신호가 아님. 음색의 배음은 기음을 따라감.
 *
 * Imports: core only. No DOM, no audio.
 */

import { clamp } from '../core/math-utils.js';
import { registerSelfCheck } from '../core/state.js';

export const FILTER_RATE = 50; // rows per second / 초당 행
export const FILTER_MAX_SLOTS = 64; // simultaneous notches per row / 행마다 동시 노치 수
export const FILTER_MAX_ROWS = 30001; // 600 s
const LN2 = Math.LN2;
const HARM = Array.from({ length: 17 }, (_, k) => (k > 0 ? 12 * Math.log2(k) : 0));

/** Walk the finite segments of a line: fn(p, q) with p.t < q.t. / 선의 유한 구간 순회 */
function eachSegment(line, fn) {
  const pts = line?.pts || [];
  for (let i = 1; i < pts.length; i++) {
    let p = pts[i - 1];
    let q = pts[i];
    if (!Number.isFinite(p.t) || !Number.isFinite(p.m) || !Number.isFinite(q.t) || !Number.isFinite(q.m)) continue;
    if (p.t === q.t) continue;
    if (p.t > q.t) { const x = p; p = q; q = x; } // a reversed piece is the same notch / 역행 구간도 같은 노치
    fn(p, q);
  }
}

/**
 * Lines → notch tracks over `duration` seconds of the source's own (document) time.
 * @param {Array<{pts: Array<{t:number,m:number,a?:number,w?:number}>}>} lines
 * @returns {{ kind: 'tracks', rate, rows, slots, M: Float32Array, S: Float32Array, A: Float32Array, W: Float32Array|null, dropped: number }}
 */
export function buildFilterTracks(lines, { duration, rate = FILTER_RATE, maxSlots = FILTER_MAX_SLOTS } = {}) {
  const rows = clamp(Math.ceil((Number(duration) || 0) * rate) + 1, 2, FILTER_MAX_ROWS);
  const count = new Uint16Array(rows);
  const span = (p, q) => [Math.max(0, Math.ceil(p.t * rate - 1e-9)), Math.min(rows - 1, Math.ceil(q.t * rate - 1e-9) - 1)];
  let own = false;
  for (const line of lines || []) eachSegment(line, (p, q) => {
    const [r0, r1] = span(p, q);
    for (let r = r0; r <= r1; r++) count[r]++;
    if (p.w > 0 || q.w > 0) own = true;
  });
  let slots = 0;
  for (let r = 0; r < rows; r++) if (count[r] > slots) slots = count[r];
  slots = Math.min(maxSlots, slots);
  const M = new Float32Array(rows * Math.max(1, slots)).fill(NaN);
  const S = new Float32Array(M.length);
  const A = new Float32Array(M.length);
  const W = own ? new Float32Array(M.length) : null;
  const used = new Uint16Array(rows);
  let dropped = 0;
  if (slots > 0) for (const line of lines || []) eachSegment(line, (p, q) => {
    const [r0, r1] = span(p, q);
    const dt = q.t - p.t;
    const slope = (q.m - p.m) / dt;
    const pa = Number.isFinite(p.a) ? p.a : 1;
    const qa = Number.isFinite(q.a) ? q.a : 1;
    for (let r = r0; r <= r1; r++) {
      if (used[r] >= slots) { dropped++; continue; }
      const u = (r / rate - p.t) / dt;
      const i = r * slots + used[r]++;
      M[i] = p.m + (q.m - p.m) * u;
      S[i] = slope;
      A[i] = clamp(pa + (qa - pa) * u, 0, 1);
      if (W) W[i] = Math.max(0, (Number(p.w) || 0) + ((Number(q.w) || 0) - (Number(p.w) || 0)) * u);
    }
  });
  return { kind: 'tracks', rate, rows, slots, M, S, A, W, dropped };
}

/**
 * A field value(f, i) ≥ 0 on frames × N pitch bins → a 0…1 strength map (divided by its largest value).
 * 장 → 0…1 세기 지도 (최댓값으로 나눔).
 */
export function buildFilterMap({ frames, frameRate, N, pLo, dp, value }) {
  const V = new Float32Array(Math.max(1, frames * N));
  let max = 0;
  for (let f = 0; f < frames; f++) for (let i = 0; i < N; i++) { const v = Math.abs(Number(value(f, i)) || 0); V[f * N + i] = v; if (v > max) max = v; }
  if (max > 0) for (let k = 0; k < V.length; k++) V[k] /= max;
  return { kind: 'map', frames, rate: frameRate, N, pLo, dp, V };
}

/** Bytes a source holds (for caches). / 출처가 차지하는 바이트 */
export function filterSourceBytes(src) {
  if (!src) return 0;
  return src.kind === 'map' ? src.V.byteLength : src.M.byteLength * (src.W ? 4 : 3);
}

/**
 * Strength 0…1 of a source at (t seconds of its own time, midi).
 * @param {object} src buildFilterTracks / buildFilterMap result
 * @param {{ width?: number, harmonics?: number, follow?: boolean }} opts
 */
export function filterStrength(src, t, m, { width = 1, harmonics = 1, follow = true } = {}) {
  if (!src || !(t >= 0)) return 0;
  if (src.kind === 'map') {
    const x = t * src.rate;
    const y = (m - src.pLo) / src.dp;
    if (!(x <= src.frames - 1) || !(y >= 0 && y <= src.N - 1)) return 0;
    const f0 = Math.floor(x);
    const f1 = Math.min(src.frames - 1, f0 + 1);
    const i0 = Math.floor(y);
    const i1 = Math.min(src.N - 1, i0 + 1);
    const fx = x - f0;
    const fy = y - i0;
    const V = src.V;
    const a = V[f0 * src.N + i0] * (1 - fy) + V[f0 * src.N + i1] * fy;
    const b = V[f1 * src.N + i0] * (1 - fy) + V[f1 * src.N + i1] * fy;
    return clamp(a * (1 - fx) + b * fx, 0, 1);
  }
  const r = Math.floor(t * src.rate + 1e-9);
  if (r >= src.rows || !src.slots) return 0;
  const local = t - r / src.rate;
  const H = clamp(Math.round(harmonics) || 1, 1, 16);
  let best = 0;
  for (let k = 0, i = r * src.slots; k < src.slots; k++, i++) {
    const mm = src.M[i];
    if (mm !== mm) break; // slots fill from the left / 왼쪽부터 채워짐
    const a = follow ? src.A[i] : 1;
    if (a <= best) continue;
    const w = src.W && src.W[i] > 0 ? src.W[i] : width;
    const centre = mm + src.S[i] * local;
    for (let h = 1; h <= H; h++) {
      const d = Math.abs(m - centre - HARM[h]);
      if (d > 1.5 * w) continue;
      const x = (2 * d) / w;
      const s = a * Math.exp(-LN2 * x * x);
      if (s > best) best = s;
    }
  }
  return best;
}

/** dB (≤ 0, floor −96) of one source at strength s; keep = the complement of cancel (amplitudes add up to 1). / 세기 s에서의 이득 (유지 = 캔슬의 보수) */
export function filterGainDb(s, shape, depth) {
  const db = -depth * s;
  if (shape !== 'keep') return db;
  const k = 1 - 10 ** (db / 20);
  return k > 1.6e-5 ? 20 * Math.log10(k) : -96;
}

function gateAt(local, length, fadeIn, fadeOut) {
  const fi = clamp(Number(fadeIn) || 0, 0, length / 2);
  const fo = clamp(Number(fadeOut) || 0, 0, length / 2);
  if (fi > 0 && local < fi) return local / fi;
  if (fo > 0 && local > length - fo) return Math.max(0, (length - local) / fo);
  return 1;
}

/**
 * Filter of a target from its source stages (the same clip model as modules/pitch-warp.js stages):
 *   { source, start, length, rate, loopLen, fadeIn, fadeOut, shape, depth, width, harmonics, follow }
 * → (cycleSec, midi) → dB ≤ 0, or null without stages. A stage works only while its clip plays; the clip's
 * fades fade the cut. / 대상의 필터: (사이클 초, MIDI) → dB. 클립이 재생되는 동안만 작용, 페이드를 따름.
 */
export function createLineFilter(stages) {
  const list = (stages || []).filter((s) => s && s.source && s.length > 0 && s.depth > 0);
  if (!list.length) return null;
  return (T, midi) => {
    let db = 0;
    for (const s of list) {
      const local = T - s.start;
      if (!(local >= 0 && local < s.length)) continue;
      let tau = local * (s.rate || 1);
      if (s.loopLen > 0) tau %= s.loopLen;
      const g = gateAt(local, s.length, s.fadeIn, s.fadeOut);
      if (!(g > 0)) continue;
      db += g * filterGainDb(filterStrength(s.source, tau, midi, s), s.shape, s.depth);
    }
    return db < -96 ? -96 : db;
  };
}

registerSelfCheck('Line filter: a gliding line cuts where it is, keeps elsewhere; keep is the inverse; harmonics, own width, map', (a) => {
  const glide = buildFilterTracks([{ pts: [{ t: 0, m: 48 }, { t: 4, m: 72 }] }], { duration: 4 });
  a.near(filterStrength(glide, 2, 60), 1, 1e-3, 'on the line: full strength');
  a.near(filterStrength(glide, 2.013, 60 + 6 * 0.013), 1, 1e-3, 'between rows the notch glides with the line');
  a.near(filterStrength(glide, 2, 60.5, { width: 1 }), 0.5, 1e-3, 'half strength at half the width');
  a.near(filterStrength(glide, 2, 66), 0, 1e-6, 'far from the line: nothing');
  a.near(filterStrength(glide, 2, 72, { harmonics: 2 }), 1, 1e-3, '2nd harmonic of the line cuts an octave above');
  const amp = buildFilterTracks([{ pts: [{ t: 0, m: 60, a: 0 }, { t: 2, m: 60, a: 1 }] }], { duration: 2 });
  a.near(filterStrength(amp, 1, 60), 0.5, 1e-3, 'the line amplitude is the strength');
  a.near(filterStrength(amp, 1, 60, { follow: false }), 1, 1e-3, 'follow off: full strength');
  const cut = buildFilterTracks([{ pts: [{ t: 0, m: 60 }, { t: 1, m: 60 }, { t: 1, m: NaN }, { t: 2, m: 70 }, { t: 3, m: 70 }] }], { duration: 3 });
  a.near(filterStrength(cut, 1.5, 65), 0, 1e-6, 'a break is not bridged');
  a.near(filterStrength(cut, 2.5, 70), 1, 1e-3, 'the piece after the break');
  const band = buildFilterTracks([{ pts: [{ t: 0, m: 60, w: 12 }, { t: 2, m: 60, w: 12 }] }], { duration: 2 });
  a.near(filterStrength(band, 1, 66, { width: 1 }), 0.5, 1e-3, 'a line with its own width ignores the common width');
  const two = buildFilterTracks([{ pts: [{ t: 0, m: 50 }, { t: 1, m: 50 }] }, { pts: [{ t: 0, m: 60 }, { t: 1, m: 60 }] }], { duration: 1, maxSlots: 1 });
  a.ok(two.slots === 1 && two.dropped > 0, 'more lines than slots: counted as dropped');
  const stage = { source: glide, start: 10, length: 4, rate: 1, loopLen: 0, fadeIn: 0, fadeOut: 0, shape: 'cancel', depth: 24, width: 1, harmonics: 1, follow: true };
  const f = createLineFilter([stage]);
  a.near(f(12, 60), -24, 0.05, 'cancel: −depth on the line (cycle time = clip start + source time)');
  a.near(f(12, 66), 0, 1e-6, 'cancel: untouched away from the line');
  a.near(f(9, 48), 0, 1e-6, 'before the clip: nothing');
  const k = createLineFilter([{ ...stage, shape: 'keep' }]);
  a.near(k(12, 60), 20 * Math.log10(1 - 10 ** (-24 / 20)), 1e-6, 'keep: the line passes (what cancel removes: −0.6 dB at 24 dB)');
  a.near(k(12, 66), -96, 1e-6, 'keep: everything else is silent');
  for (const m of [60, 60.3, 60.5, 61, 66]) a.near(10 ** (f(12, m) / 20) + 10 ** (k(12, m) / 20), 1, 2e-5, `cancel + keep = the unfiltered sound (at ${m})`);
  a.near(createLineFilter([stage, stage])(12, 60), -48, 0.1, 'two sources add up in dB');
  a.near(createLineFilter([{ ...stage, fadeIn: 2 }])(11, 54), -12, 0.1, 'the clip fade fades the cut');
  a.ok(createLineFilter([{ ...stage, depth: 0 }]) === null, 'depth 0: no filter');
  const map = buildFilterMap({ frames: 3, frameRate: 1, N: 3, pLo: 60, dp: 1, value: (fr, i) => (fr === 1 && i === 1 ? 4 : 0) });
  a.near(filterStrength(map, 1, 61), 1, 1e-6, 'map: the largest value is 1');
  a.near(filterStrength(map, 1.5, 61), 0.5, 1e-6, 'map: interpolated in time');
  a.near(filterStrength(map, 1, 70), 0, 1e-6, 'map: outside its pitch range nothing');
}, { group: 'modules' });
