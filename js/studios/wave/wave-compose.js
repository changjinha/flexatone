/**
 * Flexatone — studios/wave/wave-compose.js
 * Composing media (0.136): a Wave document can hold up to four media A, B, C, D. A is the base; every later
 * medium is joined to the result so far by a LINK that answers three questions:
 *
 *   feed   what the result so far does to this medium while it is being solved (cascade)
 *            none · speed (c² follows the field) · potential · source (the field pushes it) ·
 *            state (it starts from the field: time concatenation)
 *   op     how its baked field is laid over the result (field algebra)
 *            add · sub · mul · max · min · replace · warpX · warpT, or
 *            terms — no second bake: its right-hand side is mixed into the base equation (one simulation)
 *   where  everywhere, or a REGION of the time × pitch plane with feathered edges; the feather is the overlap,
 *          and the op / feed is what happens inside it.
 *
 * This file has no import from wave-engine.js (the engine imports it and hands its own functions in).
 * 매질 합성: 문서 하나에 매질 A~D. A가 바탕, 뒤의 매질은 링크(먹임 · 연산 · 영역)로 지금까지의 결과에 이어짐.
 */

import { clamp, roundTo } from '../../core/math-utils.js';
import { createWaveExtraDefaults } from './wave-extra.js';

export const WAVE_COMPOSE_MAX = 4;
export const WAVE_COMPOSE_OPS = Object.freeze(['add', 'sub', 'mul', 'max', 'min', 'replace', 'warpX', 'warpT', 'terms']);
export const WAVE_COMPOSE_FEEDS = Object.freeze(['none', 'speed', 'potential', 'source', 'state']);
export const WAVE_COMPOSE_WHERE = Object.freeze(['all', 'region']);
export const WAVE_COMPOSE_NAMES = Object.freeze(['A', 'B', 'C', 'D']);

/** Largest shifts of the two warps at amount 1 (× the other field at full level). / 휘기의 최대 이동량 */
export const WAVE_WARP_ST = 12;
export const WAVE_WARP_SEC = 1;
/** Feed strengths at amount 1. / 먹임 세기 (양 1 기준) */
const FEED_K = 6; // potential on a string: local mass (FEED_K·amt)·√|Â| [rad/s]
const FEED_V = 10; // potential of a quantum medium [1/s]
const FEED_F = 89; // source on a string [1/s²] ≈ (2π·1.5 Hz)²
const FEED_R = 5; // source on a first-order field [1/s]

/** The keys that make one medium (everything else — grid, range, length, sound, view — is shared). / 매질 하나를 이루는 키 */
export const WAVE_MEDIUM_KEYS = Object.freeze([
  'eq', 'speed', 'cfl', 'c', 'cLo', 'cHi', 'damping', 'dispersion', 'mass', 'boundary', 'init', 'drivers',
  'gs', 'qm', 'dif', 'nl', 'ex', 'fp', 'tr', 'seed', ...Object.keys(createWaveExtraDefaults()),
]);

const TERM_EQS = ['wave', 'kg', 'sg', 'phi4'];
const STRING_EQS = ['wave', 'kg', 'sg', 'phi4', 'kirchhoff'];
const FLOW_EQS = ['diffusion', 'burgers', 'kdv', 'fhn', 'gs'];

/** Can medium `eq` take this feed? / 이 매질이 이 먹임을 받을 수 있는가 */
export function waveFeedOk(eq, feed) {
  if (feed === 'none' || feed === 'state') return true;
  if (feed === 'speed') return STRING_EQS.includes(eq);
  if (feed === 'potential') return STRING_EQS.includes(eq) || eq === 'schrod';
  if (feed === 'source') return STRING_EQS.includes(eq) || FLOW_EQS.includes(eq);
  return false;
}

/** Can the right-hand sides of these two media be mixed in one simulation? / 두 매질의 우변을 한 시뮬레이션에서 섞을 수 있는가 */
export const waveTermsOk = (baseEq, eq) => (TERM_EQS.includes(baseEq) || baseEq === 'kirchhoff') && TERM_EQS.includes(eq);

export function createWaveLink(over = {}) {
  return { on: true, op: 'add', amount: 1, feed: 'none', feedAmt: 1, where: 'all', x0: 0.5, x1: 1, t0: 0, t1: 1, fx: 2, ft: 0, ...over };
}

export function createWaveCompose() {
  return { on: false, slot: 0, media: [null], links: [null] };
}

/** Copy of the medium keys of a params object. / 파라미터에서 매질 키만 복사 */
export function pickWaveMedium(p) {
  const m = {};
  for (const k of WAVE_MEDIUM_KEYS) if (p[k] !== undefined) m[k] = JSON.parse(JSON.stringify(p[k]));
  return m;
}

/**
 * @param {*} raw  stored compose block
 * @param {(doc:object)=>object} sanitizeMedium  full sanitize of one medium (the engine's own, without compose)
 */
export function sanitizeWaveCompose(raw, sanitizeMedium) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const n = clamp(Array.isArray(s.media) ? s.media.length : 1, 1, WAVE_COMPOSE_MAX);
  const slot = Math.round(clamp(Number(s.slot) || 0, 0, n - 1));
  const media = [];
  const links = [];
  const pick = (v, list, d) => (list.includes(v) ? v : d);
  const nm = (v, d, lo, hi, dec = 4) => roundTo(clamp(Number.isFinite(Number(v)) ? Number(v) : d, lo, hi), dec);
  for (let i = 0; i < n; i++) {
    media.push(i === slot ? null : pickWaveMedium(sanitizeMedium(s.media[i] || {})));
    if (i === 0) { links.push(null); continue; }
    const l = s.links?.[i] || {};
    const d = createWaveLink();
    const link = {
      on: l.on !== false,
      op: pick(l.op, WAVE_COMPOSE_OPS, d.op),
      amount: nm(l.amount, d.amount, 0, 2),
      feed: pick(l.feed, WAVE_COMPOSE_FEEDS, d.feed),
      feedAmt: nm(l.feedAmt, d.feedAmt, -2, 2),
      where: pick(l.where, WAVE_COMPOSE_WHERE, d.where),
      x0: nm(l.x0, d.x0, 0, 1), x1: nm(l.x1, d.x1, 0, 1), t0: nm(l.t0, d.t0, 0, 1), t1: nm(l.t1, d.t1, 0, 1),
      fx: nm(l.fx, d.fx, 0, 24, 3), ft: nm(l.ft, d.ft, 0, 30, 3),
    };
    if (link.x1 < link.x0) [link.x0, link.x1] = [link.x1, link.x0];
    if (link.t1 < link.t0) [link.t0, link.t1] = [link.t1, link.t0];
    links.push(link);
  }
  return { on: !!s.on, slot, media, links };
}

/** Composition is baked when it is switched on and there is a second medium. / 합성이 실제로 베이킹되는가 */
export const waveComposeActive = (p) => !!p.compose?.on && p.compose.media.length > 1;

/** The part of the composition that decides the bake (null when off). / 베이킹을 정하는 부분 */
export function waveComposePhysics(p) {
  return waveComposeActive(p) ? { slot: p.compose.slot, media: p.compose.media, links: p.compose.links } : null;
}

// ---------------------------------------------------------------- editing (mutate a draft) / 편집

/** Make medium `slot` the one the panels edit (its keys are swapped into the document). / 편집 대상 매질 바꾸기 */
export function selectWaveMedium(d, slot) {
  const c = d.compose;
  if (slot === c.slot || slot < 0 || slot >= c.media.length) return;
  c.media[c.slot] = pickWaveMedium(d);
  Object.assign(d, c.media[slot]);
  c.media[slot] = null;
  c.slot = slot;
}

/** Add a medium (a copy of the one being edited) and select it. / 매질 추가 (편집 중인 매질의 사본) */
export function addWaveMedium(d, link = {}) {
  const c = d.compose;
  if (c.media.length >= WAVE_COMPOSE_MAX) return false;
  c.media.push(pickWaveMedium(d));
  c.links.push(createWaveLink(link));
  c.on = true;
  selectWaveMedium(d, c.media.length - 1);
  return true;
}

/** Remove medium i ≥ 1 (the base A stays). / 매질 제거 (바탕 A는 남음) */
export function removeWaveMedium(d, i) {
  const c = d.compose;
  if (i < 1 || i >= c.media.length) return;
  if (c.slot === i) selectWaveMedium(d, 0);
  c.media.splice(i, 1);
  c.links.splice(i, 1);
  if (c.slot > i) c.slot--;
}

/** Equation of every medium, in order. / 매질별 방정식 */
export const waveMediumEqs = (p) => p.compose.media.map((m, i) => (i === p.compose.slot ? p.eq : m.eq));

// ---------------------------------------------------------------- region mask / 영역 마스크

const smooth = (x) => x * x * (3 - 2 * x);
function edge(d, f) {
  if (f <= 0) return d >= 0 ? 1 : 0;
  return smooth(clamp(d / f + 0.5, 0, 1));
}

/**
 * Weights of a link over pitch and time: w(i, f) = wx[i]·wt[f]. An edge that sits on the border of the plane
 * is open (no fade). / 링크의 음고·시간 가중치. 평면 가장자리에 붙은 변은 열려 있음 (페이드 없음).
 */
export function waveLinkMask(link, N, frames, pLo, pHi, length) {
  const wx = new Float32Array(N).fill(1);
  const wt = new Float32Array(frames).fill(1);
  if (link.where !== 'region') return { wx, wt, f0: 0, flat: true };
  const span = pHi - pLo;
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * span;
    let w = 1;
    if (link.x0 > 0) w *= edge(x - link.x0 * span, link.fx);
    if (link.x1 < 1) w *= edge(link.x1 * span - x, link.fx);
    wx[i] = w;
  }
  for (let f = 0; f < frames; f++) {
    const s = (f / (frames - 1)) * length;
    let w = 1;
    if (link.t0 > 0) w *= edge(s - link.t0 * length, link.ft);
    if (link.t1 < 1) w *= edge(link.t1 * length - s, link.ft);
    wt[f] = w;
  }
  return { wx, wt, f0: Math.round(link.t0 * (frames - 1)), flat: false };
}

// ---------------------------------------------------------------- field algebra / 장 대수

/**
 * Lay field B over the result R in place. R and B are { U, W, uMax, wMax }; mask from waveLinkMask.
 * Levels are matched first (peak of B → peak of R), so "amount 1" means "as loud as the result" — except
 * after a state feed, where B carries on in the units of the result.
 * B를 결과 R 위에 얹음 (제자리). 먼저 최대 레벨을 맞추므로 양 1 = 결과와 같은 크기.
 */
export function combineWaveFields(R, B, link, mask, geo, keepLevel = false) {
  const { N, frames, dx, rate } = geo;
  const a = link.amount;
  const silent = R.uMax < 1e-6;
  // keepLevel: B continues the result (state feed), so it keeps its own units / B가 결과를 이어받는 경우 단위 유지
  const k = keepLevel ? 1 : silent ? 1 / B.uMax : R.uMax / B.uMax;
  const kW = keepLevel ? R.wMax / Math.max(1e-12, R.uMax * R.uMax) : R.wMax < 1e-9 ? 1 / B.wMax : R.wMax / B.wMax;
  const ib = 1 / B.uMax;
  const iw = 1 / B.wMax;
  const { wx, wt } = mask;
  const op = link.op;
  if (op === 'warpX' || op === 'warpT') {
    const srcU = Float32Array.from(R.U);
    const srcW = Float32Array.from(R.W);
    const reach = op === 'warpX' ? (a * WAVE_WARP_ST) / dx : a * WAVE_WARP_SEC * rate;
    for (let f = 0; f < frames; f++) {
      const row = f * N;
      for (let i = 0; i < N; i++) {
        const d = reach * wx[i] * wt[f] * B.U[row + i] * ib;
        if (d === 0) continue;
        let j0;
        let j1;
        let q;
        if (op === 'warpX') {
          const x = clamp(i + d, 0, N - 1);
          const i0 = Math.min(N - 2, Math.floor(x));
          q = x - i0;
          j0 = row + i0;
          j1 = j0 + 1;
        } else {
          const y = clamp(f + d, 0, frames - 1);
          const f1 = Math.min(frames - 2, Math.floor(y));
          q = y - f1;
          j0 = f1 * N + i;
          j1 = j0 + N;
        }
        R.U[row + i] = srcU[j0] + (srcU[j1] - srcU[j0]) * q;
        R.W[row + i] = srcW[j0] + (srcW[j1] - srcW[j0]) * q;
      }
    }
    return;
  }
  const ar = clamp(a, 0, 1);
  for (let f = 0; f < frames; f++) {
    const row = f * N;
    const mt = wt[f];
    if (mt === 0) continue;
    for (let i = 0; i < N; i++) {
      const m = mt * wx[i];
      if (m === 0) continue;
      const j = row + i;
      const r = R.U[j];
      const b = B.U[j] * k;
      const rw = R.W[j];
      const bw = B.W[j] * kW;
      if (op === 'add') { R.U[j] = r + m * a * b; R.W[j] = rw + m * a * bw; }
      else if (op === 'sub') { R.U[j] = r - m * a * b; R.W[j] = rw + m * a * bw; }
      else if (op === 'mul') { R.U[j] = r * (1 + m * ar * (B.U[j] * ib - 1)); R.W[j] = rw * (1 + m * ar * (B.W[j] * iw - 1)); }
      else if (op === 'max' || op === 'min') {
        const take = op === 'max' ? a * b > r : a * b < r;
        if (take) { R.U[j] = r + m * (a * b - r); R.W[j] = rw + m * (a * bw - rw); }
      } else { R.U[j] = r + m * ar * (b - r); R.W[j] = rw + m * ar * (bw - rw); } // replace
    }
  }
}

function peaks(F) {
  let u = 1e-12;
  let w = 1e-12;
  let finite = true;
  for (let j = 0; j < F.U.length; j++) {
    const x = F.U[j];
    const y = F.W[j];
    if (!Number.isFinite(x) || !Number.isFinite(y)) { finite = false; F.U[j] = 0; F.W[j] = 0; continue; }
    const ax = x < 0 ? -x : x;
    if (ax > u) u = ax;
    if (y > w) w = y;
  }
  F.uMax = u;
  F.wMax = w;
  return finite;
}

// ---------------------------------------------------------------- the composer / 합성기

/**
 * Bake a composed document.
 * @param {object} p     sanitised params with p.compose active
 * @param {string} sig
 * @param {{ simulate:(doc:object, sig:string, ext?:object)=>object, mediumProfile:(doc:object, N:number)=>Float64Array,
 *   initialState:(doc:object, N:number, dx:number, c:Float64Array)=>{u0:Float64Array, v0:Float64Array}, now:()=>number }} eng
 */
export function composeWave(p, sig, eng) {
  const t0 = eng.now();
  const c = p.compose;
  const docs = c.media.map((m, i) => (i === c.slot ? p : { ...p, ...m }));
  const base = docs[0];
  const N = p.Nx;
  const dx = (p.pHi - p.pLo) / (N - 1);
  const parts = [];
  const live = (i) => i > 0 && c.links[i].on;
  const isTerm = (i) => live(i) && c.links[i].op === 'terms' && waveTermsOk(base.eq, docs[i].eq);
  const terms = docs.map((_, i) => i).filter(isTerm);

  // 1. the base, with the right-hand sides of the "terms" media mixed in / 바탕 (+ 항 합성)
  let R;
  if (terms.length) {
    R = simulateTerms(p, base, terms.map((i) => ({ doc: docs[i], link: c.links[i] })), eng);
    for (const i of terms) parts.push({ i, eq: docs[i].eq, how: 'terms' });
  } else {
    R = eng.simulate(base, '');
  }
  const frames = R.frames;
  const rate = R.rate;
  const dtau = p.simSpeed / rate;
  const geo = { N, frames, dx, rate };
  let finite = R.finite;
  let steps = R.steps;
  let clamped = R.clamped;

  // 2. every other medium, in order / 나머지 매질을 순서대로
  for (let i = 1; i < docs.length; i++) {
    if (!live(i) || terms.includes(i)) continue;
    const link = c.links[i];
    if (link.op === 'terms') { parts.push({ i, eq: docs[i].eq, how: 'skipped' }); continue; } // not compatible / 호환 안 됨
    const doc = docs[i];
    const mask = waveLinkMask(link, N, frames, p.pLo, p.pHi, R.length);
    const feed = waveFeedOk(doc.eq, link.feed) ? link.feed : 'none';
    const ext = feed === 'none' ? null : buildFeed(feed, R, doc, link, mask, { N, frames, rate, dtau, simSpeed: p.simSpeed });
    let B = eng.simulate(doc, '', ext);
    if (feed === 'state' && mask.f0 > 0) B = delayField(B, mask.f0, N, frames);
    finite = peaks(B) && finite && B.finite;
    combineWaveFields(R, B, link, mask, geo, feed === 'state');
    finite = peaks(R) && finite;
    steps += B.steps;
    clamped = clamped || B.clamped;
    parts.push({ i, eq: doc.eq, how: link.op, feed, ms: B.ms });
  }
  finite = peaks(R) && finite;
  return {
    ...R, sig, eq: p.eq, boundary: base.boundary, c: eng.mediumProfile(p, N), steps, clamped, finite,
    energyErr: null, parts, ms: eng.now() - t0,
  };
}

/** B(x, t − t₀): the field starts at frame f0 (silence before). / f0 프레임부터 시작하는 장 */
function delayField(B, f0, N, frames) {
  const U = new Float32Array(frames * N);
  const W = new Float32Array(frames * N);
  U.set(B.U.subarray(0, (frames - f0) * N), f0 * N);
  W.set(B.W.subarray(0, (frames - f0) * N), f0 * N);
  return { ...B, U, W };
}

/**
 * What the result so far does to the next medium: the `ext` handed to the engine's simulate().
 * 지금까지의 결과가 다음 매질에 하는 일.
 */
function buildFeed(feed, R, doc, link, mask, g) {
  const { N, frames, dtau } = g;
  const { wx, wt, f0 } = mask;
  const iu = 1 / R.uMax;
  if (feed === 'state') {
    // time concatenation: the row at the start of the region is the initial level; its rate of change the velocity
    // 시간 이어붙이기: 영역이 시작하는 순간의 행이 초기 모양, 그 변화율이 초기 속도
    const row = f0 * N;
    const u0 = new Float64Array(N);
    const v0 = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      u0[i] = R.U[row + i] * link.feedAmt;
      if (f0 > 0) v0[i] = ((R.U[row + i] - R.U[row - N + i]) * link.feedAmt) / dtau;
    }
    return { u0, v0 };
  }
  const amt = link.feedAmt;
  const shift = 0; // a medium that starts late still reads the field of its own frame / 프레임은 그대로
  const at = (f, i) => R.U[Math.min(frames - 1, f + shift) * N + i] * iu * wx[i] * wt[Math.min(frames - 1, f + shift)];
  if (STRING_EQS.includes(doc.eq)) {
    const mod = { ccMul: new Float64Array(N).fill(1), selfW: new Float64Array(N).fill(1), k: new Float64Array(N), f: new Float64Array(N), nl: [], ccMax: 1, kMax: 0 };
    if (feed === 'speed') mod.ccMax = 1 + Math.abs(amt);
    if (feed === 'potential') mod.kMax = FEED_K * FEED_K * amt * amt;
    return {
      mod,
      frame(f) {
        for (let i = 0; i < N; i++) {
          const a = at(f, i);
          if (feed === 'speed') mod.ccMul[i] = clamp(1 + amt * a, 0.05, 1 + Math.abs(amt));
          else if (feed === 'potential') mod.k[i] = FEED_K * FEED_K * amt * amt * Math.abs(a);
          else mod.f[i] = FEED_F * amt * a;
        }
      },
    };
  }
  if (doc.eq === 'schrod') {
    // a potential that changes in time, as a phase kick once per frame: ψ ← ψ·e^(−i·V·Δτ) (keeps the norm)
    // 시간에 따라 바뀌는 퍼텐셜: 프레임마다 위상을 돌림 (노름 보존)
    return {
      frame(f, sim) {
        const re = sim.re;
        const im = sim.im;
        for (let i = 0; i < N; i++) {
          const th = -FEED_V * amt * at(f, i) * dtau;
          const cs = Math.cos(th);
          const sn = Math.sin(th);
          const r = re[i];
          re[i] = r * cs - im[i] * sn;
          im[i] = r * sn + im[i] * cs;
        }
      },
    };
  }
  // first-order fields: the result is a source term / 1계 장: 결과가 원천항
  const key = doc.eq === 'gs' ? 'v' : 'u';
  return {
    frame(f, sim) {
      const u = sim[key];
      if (!u) return;
      for (let i = 0; i < N; i++) u[i] += FEED_R * amt * at(f, i) * dtau;
    },
  };
}

/**
 * Term composition: ONE string whose equation changes from place to place (and over time):
 *   u_tt = c²(x,t)·u_xx − (1 − W)·F_A(u) − Σ W_k·F_k(u),   c² = (1 − W)·c_A² + Σ W_k·c_k²,   W_k = amount·w_k(x,t)
 * A wave really crosses the border: it is refracted, partly reflected, and changes character on the way.
 * 항 합성: 위치(와 시간)에 따라 방정식이 바뀌는 하나의 현. 파동이 경계를 실제로 넘어감 (굴절·부분 반사).
 */
function simulateTerms(p, base, list, eng) {
  const N = p.Nx;
  const dx = (p.pHi - p.pLo) / (N - 1);
  const cA = eng.mediumProfile(base, N);
  const maxFrames = Math.max(2, Math.floor(2400000 / N));
  const frames = Math.min(maxFrames, Math.round(p.length * p.bakeRate) + 1);
  const mod = { ccMul: new Float64Array(N).fill(1), selfW: new Float64Array(N).fill(1), k: new Float64Array(N), f: new Float64Array(N), nl: [], ccMax: 1, kMax: 0 };
  const st = eng.initialState(base, N, dx, cA);
  const u0 = Float64Array.from(st.u0);
  const v0 = Float64Array.from(st.v0);
  const drivers = [...base.drivers];
  const items = list.map(({ doc, link }) => {
    const mask = waveLinkMask(link, N, frames, p.pLo, p.pHi, p.length);
    const cB = eng.mediumProfile(doc, N);
    const ratio = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      ratio[i] = (cB[i] * cB[i]) / (cA[i] * cA[i]);
      if (ratio[i] > mod.ccMax) mod.ccMax = ratio[i];
    }
    const a = clamp(link.amount, 0, 1);
    const m2 = doc.eq === 'wave' ? 0 : doc.mass * doc.mass;
    mod.kMax += doc.eq === 'phi4' ? m2 : m2; // |F′| ≤ m² near the vacua / 진공 근처에서 |F′| ≤ m²
    const term = { w: new Float64Array(N), m2, kind: doc.eq };
    if (m2 > 0) mod.nl.push(term);
    // the pulses of the medium appear where it lives / 매질의 펄스는 그 매질이 사는 곳에 나타남
    const sb = eng.initialState(doc, N, dx, cB);
    for (let i = 0; i < N; i++) {
      const w = a * mask.wx[i] * mask.wt[0];
      u0[i] += w * sb.u0[i];
      v0[i] += w * sb.v0[i];
    }
    for (const d of doc.drivers) if (drivers.length < 12) drivers.push(d);
    return { a, mask, ratio, term };
  });
  const frame = (f) => {
    for (let i = 0; i < N; i++) {
      let rest = 1;
      let cc = 0;
      for (const it of items) {
        const w = Math.min(rest, it.a * it.mask.wx[i] * it.mask.wt[f]);
        it.term.w[i] = w;
        cc += w * it.ratio[i];
        rest -= w;
      }
      mod.selfW[i] = rest;
      mod.ccMul[i] = rest + cc;
    }
  };
  frame(0);
  return eng.simulate({ ...base, drivers }, '', { u0, v0, mod, frame });
}

/** One line per link for the "Final function" box. / 최종 함수 상자에 넣을 링크별 한 줄 */
export function waveComposeLines(p, eqName) {
  if (!waveComposeActive(p)) return [];
  const eqs = waveMediumEqs(p);
  const out = [`u = A: ${eqName(eqs[0])}`];
  const sym = { add: '+', sub: '−', mul: '×', max: 'max', min: 'min', replace: '→', warpX: '∘x', warpT: '∘t', terms: '⊕' };
  for (let i = 1; i < eqs.length; i++) {
    const l = p.compose.links[i];
    if (!l.on) continue;
    const nm = WAVE_COMPOSE_NAMES[i];
    const where = l.where === 'region' ? `  on x ${Math.round(l.x0 * 100)}–${Math.round(l.x1 * 100)}%, t ${Math.round(l.t0 * 100)}–${Math.round(l.t1 * 100)}%` : '';
    const feed = l.feed !== 'none' && waveFeedOk(eqs[i], l.feed) && l.op !== 'terms' ? `  [u → ${l.feed} of ${nm}${l.feed === 'state' ? '' : ` × ${l.feedAmt}`}]` : '';
    out.push(`  ${sym[l.op]} ${l.amount}·${nm}: ${eqName(eqs[i])}${feed}${where}`);
  }
  return out;
}
