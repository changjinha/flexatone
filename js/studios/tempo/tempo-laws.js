/**
 * Flexatone — studios/tempo/tempo-laws.js
 * Layer 2 (studios, pure): the tempo laws of the Tempo Studio — how the rate r(u) of one voice is made.
 * 계층 2 (studios, 순수): 템포 스튜디오의 빠르기 법칙 — 한 보이스의 배속 r(u)를 만드는 방법.
 *
 * A law is one registerTempoLaw() call. The engine (tempo-engine.js) only asks a law for its rate; integration,
 * the inverse, the bake and playback are the same for every law. The panel draws a law's `params` as sliders,
 * the voice card shows `strip`, the "Now sounding" window shows `text`.
 * 법칙 하나 = registerTempoLaw() 한 번. 엔진은 법칙에 배속만 묻고, 적분 · 역변환 · 베이킹 · 재생은 모든 법칙이 같음.
 *
 *   id        name stored in voice.tempo.mode (label `tempo.mode.<id>`, help `tempo.law.<id>` or `help`)
 *   params    [{ key, min, max, step, def, unit?, level?, type?: 'select' | 'text', options? }] — stored flat in voice.tempo
 *             (label `tempo.<key>`); only the active law's parameters get defaults, others are kept as they are
 *   rate      (tp, ctx) → { constRate } | { fn(u) } [+ anchor { u, s }] [+ breaks: times at which the rate jumps]   ctx = { doc, i, li, T }
 *             constRate takes the analytic path s = s0 + r·u. `anchor` fixes the score position at one time
 *             (the law solves its own start; the voice's Score offset and Convergence are not used).
 *   coupled   (tp, ctx, s, others, L) → rate — the rate depends on where the other voices are (solved together
 *             by the engine; `others` = score positions of the other lines at the same time — all of them, or
 *             the ones `hears(tp)` names: a list of 1-based line numbers, null = all)
 *   phase     false = the phasing drift is not multiplied in (it would break what the law promises)
 *   strip     (tp, ctx) → short text for the voice card
 *   text      (tp, ctx, { fmt, ph }) → the rate function as text ("Now sounding")
 *
 * No DOM / Audio / appState. / DOM · 오디오 · appState 사용 안 함.
 */

import { clamp, roundTo } from '../../core/math-utils.js';
import { evaluateCurveObjectY } from '../../modules/curve-engine.js';

export const RATE_MIN = 0.01;
export const RATE_MAX = 16;
export const PROPER_BETA_MAX = 0.995;
export const MAX_MEET_POINTS = 8;

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
export const clampRate = (r) => clamp(Number.isFinite(r) ? r : 1, RATE_MIN, RATE_MAX);
const fx = (r) => `×${roundTo(r, 3)}`;
const TAU = 2 * Math.PI;

const LAWS = new Map();

/** Add a tempo law (see the file header). Returns its id. / 빠르기 법칙 등록 */
export function registerTempoLaw(def) {
  if (!def || typeof def.id !== 'string' || typeof def.rate !== 'function') throw new Error('registerTempoLaw: id and rate are required');
  LAWS.set(def.id, Object.freeze({ params: Object.freeze([]), phase: true, ...def }));
  return def.id;
}
export const getTempoLaw = (id) => LAWS.get(id) || LAWS.get('const');
export const hasTempoLaw = (id) => LAWS.has(id);
export const tempoLawIds = () => [...LAWS.keys()];

/** Clean the parameters of the voice's active law in place (missing → default, numbers clamped). / 활성 법칙의 파라미터 정리 */
export function normalizeLawParams(tp) {
  for (const p of getTempoLaw(tp.mode).params) {
    if (p.type === 'select') tp[p.key] = p.options.includes(tp[p.key]) ? tp[p.key] : p.def;
    else if (p.type === 'text') tp[p.key] = typeof tp[p.key] === 'string' ? tp[p.key].slice(0, 80) : p.def;
    else tp[p.key] = clamp(num(tp[p.key], p.def), p.min, p.max);
  }
  return tp;
}

// ==========================================================================
// Shared maths / 공용 수학
// ==========================================================================

/** ρ_i of the convergence canon (ratios cycle when there are more voices). / 수렴 캐논의 ρ_i */
export function convergeRatio(doc, i) {
  const rs = doc.converge?.ratios || [1];
  return num(rs[i % rs.length], 1);
}

/**
 * How fast a traveller's own clock runs (1 = the clock at home), at x ∈ [0, 1] of the piece. The traveller goes
 * out and back `trips` times with speed β·sin(2π·trips·x) (as a share of the speed of light): moving clocks run
 * slow by √(1 − v²). `well` adds gravity: at the far point the clock is slower by √(1 − well).
 * 여행자의 시계가 가는 빠르기 (1 = 집의 시계). 속력 β·sin(2π·trips·x)로 trips번 왕복: 움직이는 시계는 √(1 − v²)만큼 느리다.
 * well은 중력: 먼 지점에서 시계가 √(1 − well)만큼 더 느리다.
 */
export function properRate(x, beta, trips, well = 0) {
  const ph = TAU * trips * x;
  const v = clamp(beta, 0, PROPER_BETA_MAX) * Math.sin(ph);
  const far = 0.5 * (1 - Math.cos(ph)); // 0 at home, 1 at the far point / 집 0, 먼 지점 1
  return Math.sqrt(1 - v * v) * Math.sqrt(1 - clamp(well, 0, 0.95) * far);
}

/**
 * Meeting points of the document, cleaned: sorted by time, score position strictly rising (a point that would
 * need the music to stand still or run backwards is dropped). / 만남점 정리: 시각순, 악보 위치는 반드시 증가
 * @returns {{ T: number, s: number }[]}
 */
export function meetPoints(doc) {
  const T = num(doc?.length, 40);
  const raw = (Array.isArray(doc?.meet?.points) ? doc.meet.points : [])
    .map((p) => ({ T: clamp(num(p?.T, NaN), 0, T), s: num(p?.s, NaN) }))
    .filter((p) => Number.isFinite(p.T) && Number.isFinite(p.s))
    .sort((a, b) => a.T - b.T);
  const out = [];
  for (const p of raw) {
    const last = out[out.length - 1];
    if (last && (p.T - last.T < 1e-3 || p.s - last.s < 1e-3)) continue;
    out.push(p);
    if (out.length >= MAX_MEET_POINTS) break;
  }
  return out;
}

/** "10:5, 20:12.5" → [{ T: 10, s: 5 }, { T: 20, s: 12.5 }]. / 글 → 만남점 */
export function parseMeetPoints(text) {
  return String(text ?? '').split(/[,;\n]+/).map((w) => w.trim().split(/[:\s]+/).map(Number)).filter((a) => a.length >= 2 && Number.isFinite(a[0]) && Number.isFinite(a[1])).map(([T, s]) => ({ T, s }));
}
/** "1 3, 4" → [1, 3, 4] (whole numbers ≥ 1, each once). / 보이스 번호 목록 */
export function parseVoiceNumbers(text) {
  return [...new Set(String(text ?? '').split(/[\s,;]+/).map(Number).filter((x) => Number.isInteger(x) && x >= 1))];
}
export const formatMeetPoints = (pts) => (pts || []).map((p) => `${roundTo(p.T, 3)}:${roundTo(p.s, 3)}`).join(', ');

// ==========================================================================
// The laws / 법칙
// ==========================================================================

const RATIO = Object.freeze({ key: 'ratio', min: RATE_MIN, max: RATE_MAX, step: 0.001, def: 1, unit: '×', uiMax: 4, help: 'tempo.ratio' });

registerTempoLaw({
  id: 'const',
  params: [RATIO],
  rate: (tp) => ({ constRate: num(tp.ratio, 1) }),
  strip: (tp) => fx(tp.ratio),
  text: (tp, ctx, { fmt, ph }) => `r = ${fmt(num(tp.ratio, 1), 4)}${ph} ×`,
});

registerTempoLaw({
  id: 'curve',
  custom: true, // the panel draws lo / hi / scale and the shared curve slot / 패널이 직접 그림
  rate: (tp, { T }) => {
    const lo = clampRate(tp.lo);
    const hi = clampRate(tp.hi);
    const curve = tp.curve;
    const log = tp.scale === 'log';
    return { fn: (u) => { const c = evaluateCurveObjectY(curve, clamp(u / T, 0, 1)); return log ? lo * Math.pow(hi / lo, c) : lo + (hi - lo) * c; } };
  },
  strip: (tp) => `${fx(tp.lo)}→${fx(tp.hi)}`,
});

registerTempoLaw({
  id: 'converge',
  custom: true,
  rate: (tp, { doc, li }) => ({ constRate: convergeRatio(doc, li) * num(doc.converge?.r0, 0.25) }),
  strip: (tp, { doc, li }) => `${convergeRatio(doc, li)}·r₀ = ${fx(convergeRatio(doc, li) * doc.converge.r0)}`,
  text: (tp, { doc, li }, { fmt, ph, phase }) => { const rho = convergeRatio(doc, li); const r0 = num(doc.converge?.r0, 0.25); return `r = ${fmt(rho)}·${fmt(r0)}${ph} = ${fmt(rho * r0 * phase, 4)} ×`; },
});

registerTempoLaw({
  id: 'proper',
  help: 'tempo.proper',
  params: [
    RATIO,
    { key: 'beta', min: 0, max: PROPER_BETA_MAX, step: 0.005, def: 0.8, unit: 'c', label: 'tempo.proper.beta' },
    { key: 'trips', min: 0.25, max: 16, step: 0.25, def: 1, uiMax: 8, label: 'tempo.proper.trips' },
    { key: 'well', min: 0, max: 0.95, step: 0.01, def: 0, level: 2, label: 'tempo.proper.well' },
  ],
  rate: (tp, { T }) => {
    const home = clampRate(num(tp.ratio, 1));
    const beta = num(tp.beta, 0.8);
    const trips = num(tp.trips, 1);
    const well = num(tp.well, 0);
    if (!(beta > 0) && !(well > 0)) return { constRate: home }; // never left home / 집을 떠나지 않음
    return { fn: (u) => home * properRate(clamp(u / T, 0, 1), beta, trips, well) };
  },
  strip: (tp) => `β ${roundTo(tp.beta, 2)} · ${fx(tp.ratio)}`,
  text: (tp, ctx, { fmt, ph }) => {
    const k = num(tp.trips, 1);
    const w = num(tp.well, 0);
    const arg = `2π·${fmt(k)}·t`;
    const well = w > 0 ? `·√(1 − ${fmt(w / 2)}·(1 − cos ${arg}))` : '';
    return `r(t) = ${fmt(num(tp.ratio, 1))}${ph}·√(1 − (${fmt(num(tp.beta, 0.8))}·sin ${arg})²)${well} ×`;
  },
});

// Acceleration canon: the rate grows (or falls) by a fixed amount per second — geometric (a fixed ratio per second,
// equal steps to the ear) or arithmetic (a fixed difference). Voices with different accelerations fan out from one start.
// 가속 캐논: 배속이 초마다 일정하게 변함 — 기하(초당 같은 비율) 또는 산술(초당 같은 차이).
registerTempoLaw({
  id: 'accel',
  params: [
    RATIO,
    { key: 'accel', min: -0.2, max: 0.2, step: 0.001, def: 0.02, unit: '/s' },
    { key: 'accelKind', type: 'select', options: ['geo', 'arith'], def: 'geo' },
  ],
  rate: (tp) => {
    const r0 = clampRate(num(tp.ratio, 1));
    const k = num(tp.accel, 0);
    if (!k) return { constRate: r0 };
    return tp.accelKind === 'arith' ? { fn: (u) => r0 + k * u } : { fn: (u) => r0 * Math.exp(k * u) };
  },
  strip: (tp, { T }) => { const k = num(tp.accel, 0); const r0 = clampRate(num(tp.ratio, 1)); return `${fx(r0)}→${fx(clampRate(tp.accelKind === 'arith' ? r0 + k * T : r0 * Math.exp(k * T)))}`; },
  text: (tp, ctx, { fmt, ph }) => (tp.accelKind === 'arith'
    ? `r(u) = (${fmt(num(tp.ratio, 1))} + ${fmt(num(tp.accel, 0), 4)}·u)${ph} ×`
    : `r(u) = ${fmt(num(tp.ratio, 1))}${ph}·e^(${fmt(num(tp.accel, 0), 4)}·u) ×`),
});

// Rubato: the rate swings around its own value; over each whole cycle nothing is gained or lost, so the voice is
// back in step with a steady voice of the same rate at the end of every cycle.
// 루바토: 배속이 자기 값 둘레로 흔들림. 한 주기마다 얻고 잃는 것이 없어, 같은 배속의 고정 보이스와 주기 끝마다 다시 맞음.
registerTempoLaw({
  id: 'rubato',
  params: [
    RATIO,
    { key: 'depth', min: 0, max: 0.95, step: 0.005, def: 0.3 },
    { key: 'cycles', min: 0.25, max: 64, step: 0.25, def: 4, uiMax: 16 },
    { key: 'rphase', min: 0, max: 1, step: 0.01, def: 0, level: 2 },
  ],
  rate: (tp, { T }) => {
    const r0 = clampRate(num(tp.ratio, 1));
    const d = num(tp.depth, 0);
    if (!(d > 0)) return { constRate: r0 };
    const c = num(tp.cycles, 4);
    const p = num(tp.rphase, 0);
    return { fn: (u) => r0 * (1 + d * Math.sin(TAU * (c * (u / T) + p))) };
  },
  strip: (tp) => `${fx(tp.ratio)} ± ${roundTo(100 * num(tp.depth, 0), 1)} %`,
  text: (tp, ctx, { fmt, ph }) => `r(t) = ${fmt(num(tp.ratio, 1))}${ph}·(1 + ${fmt(num(tp.depth, 0))}·sin 2π(${fmt(num(tp.cycles, 4))}·t${num(tp.rphase, 0) ? ` + ${fmt(tp.rphase)}` : ''})) ×`,
});

// Coupled oscillators (Kuramoto): the voice has its own rate and is pulled toward the place in the loop where the
// other voices are. Strong pull → the voices lock together; weak pull → they keep drifting; negative → they avoid
// each other. The only law in which voices listen to one another.
// 결합 진동자 (구라모토): 자기 배속을 갖되, 다른 보이스들이 루프 안에 있는 자리 쪽으로 끌림. 세게 끌면 서로 맞물리고,
// 약하면 계속 어긋나고, 음수면 서로 피함. 보이스끼리 서로를 듣는 유일한 법칙.
registerTempoLaw({
  id: 'kuramoto',
  params: [
    RATIO,
    { key: 'couple', min: -2, max: 2, step: 0.005, def: 0.3, unit: '×' },
    { key: 'hear', type: 'text', def: '', level: 2 },
  ],
  hears: (tp) => { const list = parseVoiceNumbers(tp.hear); return list.length ? list : null; },
  rate: (tp) => ({ constRate: num(tp.ratio, 1) }), // alone (no loop length known): its own rate / 혼자일 때: 자기 배속
  coupled: (tp, ctx, s, others, L) => {
    const w = num(tp.ratio, 1);
    const K = num(tp.couple, 0);
    if (!K || !others.length || !(L > 0)) return w;
    let pull = 0;
    for (const sj of others) pull += Math.sin((TAU * (sj - s)) / L);
    return w + (K * pull) / others.length;
  },
  strip: (tp) => `${fx(tp.ratio)} · K ${roundTo(num(tp.couple, 0), 3)}`,
  text: (tp, ctx, { fmt, ph }) => `r = (${fmt(num(tp.ratio, 1), 4)} + ${fmt(num(tp.couple, 0), 3)}·mean sin 2π(sⱼ − s)/L)${ph} ×${parseVoiceNumbers(tp.hear).length ? `, j ∈ {${parseVoiceNumbers(tp.hear).join(', ')}}` : ''}`,
});

// Meeting points: every voice of this law is at the same place of the score at each listed time. Between two points
// all of them cover the same distance, but each in its own way — ahead first and waiting later, or the reverse.
// 만남점: 이 법칙의 모든 보이스가 적어 둔 시각마다 악보의 같은 자리에 있음. 두 점 사이에서 모두 같은 거리를 가지만
// 가는 방식이 다름 — 먼저 앞서고 나중에 기다리거나, 그 반대.
registerTempoLaw({
  id: 'meet',
  phase: false,
  params: [
    RATIO,
    { key: 'swing', min: -0.95, max: 0.95, step: 0.005, def: 0.3 },
  ],
  rate: (tp, { doc }) => {
    const pts = meetPoints(doc);
    const r0 = num(tp.ratio, 1);
    if (!pts.length) return { constRate: r0 };
    const anchor = { u: pts[0].T, s: pts[0].s };
    if (pts.length < 2) return { constRate: r0, anchor };
    const d = num(tp.swing, 0);
    const mean = pts.slice(1).map((p, k) => (p.s - pts[k].s) / (p.T - pts[k].T));
    const last = pts.length - 1;
    return { anchor, breaks: pts.map((p) => p.T), fn: (u) => {
      if (u <= pts[0].T) return mean[0];
      if (u >= pts[last].T) return mean[last - 1];
      let k = 0;
      while (k < last - 1 && u >= pts[k + 1].T) k++;
      return mean[k] * (1 + d * Math.sin((TAU * (u - pts[k].T)) / (pts[k + 1].T - pts[k].T)));
    } };
  },
  strip: (tp, { doc }) => `◆ ${meetPoints(doc).length} · ${num(tp.swing, 0) >= 0 ? '+' : '−'}${roundTo(Math.abs(num(tp.swing, 0)), 2)}`,
  text: (tp, ctx, { fmt }) => `r(u) = r̄ₖ·(1 + ${fmt(num(tp.swing, 0), 3)}·sin 2π·xₖ) ×`,
});
