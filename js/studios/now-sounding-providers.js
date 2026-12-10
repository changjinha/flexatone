/**
 * Flexatone — studios/now-sounding-providers.js
 * What the "Now sounding" window (ui/now-formula.js) lists for the Cloud, Tempo, Field, Risset and Space studios:
 * the function each line plays at a time, with the document's values put in (modules/curve-final-formula.js).
 * Glissando, Chaos and Wave register theirs next to their monitors (ui/canvases.js, chaos-canvases.js,
 * wave-canvases.js).
 *   - Cloud: the six time curves (density, centre, width, collapse, third, third width), t = time / length.
 *   - Tempo: one row per heard voice — its rate r(t): constant, curve (lin / log between lo and hi) or proper time.
 *   - Field: one row per heard particle — the guiding curve it follows (pure guide) or is pulled toward (field on).
 *   - Risset: the shaped time F(τ) of the trajectory and the shape s(u) within one period.
 *   - Space: two rows per heard source — its pitch and its speed (constant, curve, envelope or track).
 *   - Draw: one row per heard piece — the Bézier segment of its spline under the playhead, in semitones.
 *   - Grid: one row per sounding line (its warped pitch), then one row per warp stage of the space with its values.
 *   - Fractal: the pitch mapping, then per sounding voice its generator with values (Weierstrass / Takagi
 *     sum, fBm, devil's staircase, FIF — its maps one per row, the one under the playhead bright —, L-system
 *     rules, canon layers).
 * 클라우드·템포·필드·리세·스페이스의 "지금 지나가는 함수" 공급자: 그 시각에 각 선이 따르는 함수(문서 값 대입).
 */

import { clamp } from '../core/math-utils.js';
import { t, I18N, pickLocalized } from '../core/i18n.js';
import { registerSelfCheck } from '../core/state.js';
import { registerNowSounding, maxConcurrent, oneRow } from '../ui/now-formula.js';
import { finalCurveLines, mappedCurveLines, fmtNum, sum } from '../modules/curve-final-formula.js';
import { CURVE_KEYS, CURVE_RANGES, getCurve, EXTRA_CURVE_KEYS, MASK_KEYS, storedCurve, curveMoves } from './cloud/cloud-engine.js';
import { getCloudParams } from './cloud-studio.js';
import { getTempoParams } from './tempo-studio.js';
import { voiceLineIndex, voicePhase } from './tempo/tempo-engine.js';
import { getTempoLaw } from './tempo/tempo-laws.js';
import { getFieldParams } from './field-studio.js';
import { getRissetParams } from './risset-studio.js';
import { getSpaceParams } from './space-studio.js';
import { getDrawParams } from './draw-studio.js';
import { processDoc } from './draw/draw-engine.js';
import { getGridParams, getGridBake } from './grid-studio.js';
import { SpaceWarpRegistry } from '../modules/space-warp.js';
import { getFractalParams, getFractalBake } from './fractal-studio.js';
import { fifMaps, fractalMotion, fractalParamsAt } from './fractal/fractal-engine.js';

Object.assign(I18N.en, {
  'nowf.fieldPull': 'ẏ is pulled toward f(t) through the field',
  'nowf.pitchEnv': 'f_s: pitch envelope (lane)',
  'nowf.speedEnv': 'v: speed envelope (lane)',
  'nowf.track': 'v: from the track',
  'nowf.rankine': (g, c) => `v = Rankine vortex, Γ = ${g}, core ${c} m`,
  'nowf.segment': (i, n) => `segment ${i}/${n}`,
  'nowf.extended': 'extended along the end tangent',
  'nowf.warped': 'warped pitch',
  'nowf.noWarp': 'W = identity (no warp stage on)',
  'nowf.map': (lo, hi, len) => `m = ${lo} + ${hi}·ŷ(x),  x = (t − t₀) / ${len},  ŷ = y scaled to [0, 1]`,
  'nowf.quant': (q) => `, then quantised (${q})`,
  'nowf.staircase': (m, g, L) => `y(x) = F(x): ${m}-adic devil's staircase, gap ${g}, depth ${L}`,
  'nowf.fbmMid': (H, L) => `y(x) = midpoint displacement, H = ${H}, ${L} levels (σ × 2^(−H) per level)`,
  'nowf.fif': (L) => `y = attractor of the maps wₖ below, depth ${L}`,
  'nowf.fifCurve': (L) => `y(x) = f(x) + dₖ·(y − b)(u),  u = (x − xₖ₋₁) / (xₖ − xₖ₋₁),  f = the base curve, b = its chord, depth ${L}`,
  'nowf.seedMirror': 'g = the seed, there and back',
  'nowf.seedRepeat': 'g = the seed, repeated',
  'nowf.axiom': (a, n) => `axiom ${a},  ${n} iterations`,
  'nowf.turtle': (st, a, m) => `F = step ${st} s,  + / − = ±${a} st,  start ${m}`,
  'nowf.branches': (names) => `sounding: ${names}`,
  'nowf.series': (s) => `s(n) = ${s}`,
});
Object.assign(I18N.ko, {
  'nowf.fieldPull': 'ẏ는 장을 거쳐 f(t) 쪽으로 끌림',
  'nowf.pitchEnv': 'f_s: 음고 엔벨로프 (레인)',
  'nowf.speedEnv': 'v: 속도 엔벨로프 (레인)',
  'nowf.track': 'v: 트랙에서',
  'nowf.rankine': (g, c) => `v = 랭킨 소용돌이, Γ = ${g}, 중심 ${c} m`,
  'nowf.segment': (i, n) => `구간 ${i}/${n}`,
  'nowf.extended': '끝 접선 방향으로 연장',
  'nowf.warped': '변형된 음고',
  'nowf.noWarp': 'W = 항등 (켜진 변형 단계 없음)',
  'nowf.map': (lo, hi, len) => `m = ${lo} + ${hi}·ŷ(x),  x = (t − t₀) / ${len},  ŷ = y를 [0, 1]로 맞춤`,
  'nowf.quant': (q) => `, 이어서 양자화 (${q})`,
  'nowf.staircase': (m, g, L) => `y(x) = F(x): ${m}진 악마의 계단, 간격 ${g}, 깊이 ${L}`,
  'nowf.fbmMid': (H, L) => `y(x) = 중점 변위, H = ${H}, ${L}단계 (단계마다 σ × 2^(−H))`,
  'nowf.fif': (L) => `y = 아래 사상 wₖ의 끌개, 깊이 ${L}`,
  'nowf.fifCurve': (L) => `y(x) = f(x) + dₖ·(y − b)(u),  u = (x − xₖ₋₁) / (xₖ − xₖ₋₁),  f = 기준 곡선, b = 그 현, 깊이 ${L}`,
  'nowf.seedMirror': 'g = 씨앗, 갔다가 되돌아옴',
  'nowf.seedRepeat': 'g = 씨앗, 반복',
  'nowf.axiom': (a, n) => `공리 ${a},  반복 ${n}회`,
  'nowf.turtle': (st, a, m) => `F = 한 걸음 ${st} s,  + / − = ±${a} st,  시작 ${m}`,
  'nowf.branches': (names) => `소리 나는 가지: ${names}`,
  'nowf.series': (s) => `s(n) = ${s}`,
});

const num = (x, d = 0) => (Number.isFinite(Number(x)) ? Number(x) : d);
const heardOf = (list) => {
  const all = (list || []).filter(Boolean);
  const anySolo = all.some((v) => v.solo);
  return all.filter((v) => !v.muted && (!anySolo || v.solo));
};

// ---------------------------------------------------------------- Cloud

const CLOUD_SYM = { density: 'λ', center: 'c', width: 'w', collapse: 'κ', third: 'z', thirdW: 'w_z', maskLo: 'lo', maskHi: 'hi', timeShape: 'k', burstAmount: 'n', plasmaAmount: 'A', levyAlpha: 'α', brownStep: 's', markovStep: 's', markovStay: 'q', ouPull: 'θ', ouStep: 's', slopeMean: 'v', slopeSpread: 'σ_v', upBias: 'p↑', durMean: 'd', gainBase: 'g', gainSpread: 'σ_g' };
const CLOUD_COLORS = { density: '#38bdf8', center: '#a78bfa', width: '#f472b6', collapse: '#fbbf24', third: '#34d399', thirdW: '#fb923c' };

/** Rows of a Cloud document at `sec`. / 클라우드 줄 */
export function cloudRows(d, sec) {
  const T = Math.max(0.05, num(d.length, 30));
  const tn = clamp(sec / T, 0, 1);
  // the six main curves (centre and width give way to the two mask lines when the mask is on), then every number
  // that follows a moving curve / 주 곡선 여섯 개 (마스크가 켜지면 중심·폭 대신 두 선), 그리고 움직이는 곡선을 따르는 숫자
  const masked = !!d.pitch?.mask?.enabled;
  const keys = [...CURVE_KEYS.filter((k) => !(masked && (k === 'center' || k === 'width'))), ...(masked ? MASK_KEYS : []), ...EXTRA_CURVE_KEYS.filter((k) => curveMoves(d, k))];
  return keys.map((k) => {
    const c = CURVE_KEYS.includes(k) ? getCurve(d, k) : storedCurve(d, k);
    if (!c) return null;
    const r = CURVE_RANGES[k];
    const lo = num(c.lo, r.min);
    const hi = num(c.hi, lo);
    return { color: CLOUD_COLORS[k] || '#7dd3fc', name: t(`cloud.curve.${k}`), t: tn, text: oneRow(mappedCurveLines(`${CLOUD_SYM[k] || k}(t)`, c, lo, hi, { unit: r.unit })) };
  }).filter(Boolean);
}

registerNowSounding('cloud', (sec) => {
  const d = getCloudParams();
  if (!d) return null;
  const rows = sec <= num(d.length, 30) ? cloudRows(d, sec) : [];
  const all = cloudRows(d, 0);
  return { rows, capacity: all.length, all };
});

// ---------------------------------------------------------------- Tempo

/** The rate function of tempo voice `i` as text. / 템포 보이스의 빠르기 함수 */
export function tempoRateText(doc, i) {
  const v = doc.voices[i];
  const tp = v.tempo || {};
  const li = voiceLineIndex(doc, i);
  const law = getTempoLaw(tp.mode);
  const phase = voicePhase(doc, i); // Phasing, or the voice's own drift from Voices together / 페이징 또는 보이스 함께의 어긋남
  const ph = law.phase !== false && Math.abs(phase - 1) > 1e-12 ? `·(1 + ${fmtNum(phase - 1, 4)})` : '';
  if (tp.mode === 'curve') {
    const lines = mappedCurveLines('r(t)', tp.curve, num(tp.lo, 0.5), num(tp.hi, 2), { log: tp.scale === 'log', unit: '×' });
    if (ph) lines[0] = lines[0].replace(' ×', `${ph} ×`);
    return oneRow(lines);
  }
  // every other law writes its own rate function (tempo-laws.js `text`) / 다른 법칙은 자기 배속 함수를 직접 씀
  if (law.text) return law.text(tp, { doc, i, li, T: num(doc.length, 40) }, { fmt: fmtNum, ph, phase });
  return `r = ${fmtNum(num(tp.ratio, 1), 4)}${ph} ×`;
}

registerNowSounding('tempo', (sec) => {
  const d = getTempoParams();
  if (!d?.voices) return null;
  const T = Math.max(0.05, num(d.length, 40));
  const heard = heardOf(d.voices);
  const rowOf = (v, tn) => ({ color: v.color, name: v.name, t: tn, text: tempoRateText(d, d.voices.indexOf(v)) });
  const rows = heard.filter((v) => sec >= num(v.start, 0) && sec <= T).map((v) => rowOf(v, clamp(sec / T, 0, 1)));
  return { rows, capacity: maxConcurrent(heard.map((v) => [num(v.start, 0), T])), all: heard.map((v) => rowOf(v, 0)) };
});

// ---------------------------------------------------------------- Field

/** The guiding function a particle follows. / 입자가 따르는 가이드 함수 */
export function fieldGuideText(d) {
  const g = finalCurveLines(d.guiding, { flags: false });
  return d.fieldEnabled === false ? oneRow(['y(t) = f(t)', ...g]) : oneRow([t('nowf.fieldPull'), ...g]);
}

registerNowSounding('field', (sec) => {
  const d = getFieldParams();
  if (!d?.voices) return null;
  const heard = heardOf(d.voices);
  const text = fieldGuideText(d);
  const end = (v) => num(v.startTime, 0) + Math.max(0.05, num(v.duration, 1));
  const rowOf = (v, tn) => ({ color: v.color, name: v.name, t: tn, text });
  const rows = heard.filter((v) => sec >= num(v.startTime, 0) && sec <= end(v)).map((v) => rowOf(v, clamp((sec - num(v.startTime, 0)) / Math.max(0.05, num(v.duration, 1)), 0, 1)));
  return { rows, capacity: maxConcurrent(heard.map((v) => [num(v.startTime, 0), end(v)])), all: heard.map((v) => rowOf(v, 0)) };
});

// ---------------------------------------------------------------- Risset

/** Shaped time and shape of a Risset document. / 리세 셰이핑 */
export function rissetLines(p) {
  const P = num(p.shapePeriodSec, 4);
  const v = num(p.rateHz, 0);
  const disp = `y(τ) = ${fmtNum(v, 4)}·F(τ) oct`;
  switch (p.shapeKind) {
    case 'sine': return [disp, `F(τ) = ${sum([[1, 'τ'], [(num(p.shapeAmount, 0) * P) / (2 * Math.PI), `sin(2πτ/${fmtNum(P)})`]])}`];
    case 'cosine': return [disp, `F(τ) = ${fmtNum(P)}·(k + s(u − k)),  u = τ/${fmtNum(P)}`, 's(u) = 0.5·(1 − cos πu)'];
    case 'polynomial': return [disp, `F(τ) = ${fmtNum(P)}·(k + s(u − k)),  u = τ/${fmtNum(P)}`, `s(u) = u^${fmtNum(num(p.shapePower, 2))}`];
    case 'engine': return [disp, `F(τ) = ${fmtNum(P)}·(k + f(u − k)),  u = τ/${fmtNum(P)}`, oneRow(finalCurveLines(p.shapeEngine, { flags: false }))];
    default: return [disp, 'F(τ) = τ'];
  }
}

registerNowSounding('risset', (sec) => {
  const p = getRissetParams();
  if (!p) return null;
  const P = Math.max(0.05, num(p.shapePeriodSec, 4));
  const u = sec / P;
  const color = '#34d399';
  const rows = rissetLines(p).map((text, i) => ({ color, t: i === 0 ? undefined : u - Math.floor(u), text }));
  return { rows, capacity: rows.length, all: rows };
});

// ---------------------------------------------------------------- Space

/** Pitch and speed of a Space source — two functions, two rows. / 스페이스 소스의 음고·속도 (두 줄) */
export function spaceSourceLines(s) {
  const f = s.f || {};
  const sp = s.speed || {};
  const pitch = f.mode === 'curve'
    ? oneRow(mappedCurveLines('f_s(t)', f.curve, num(f.hz0, 330), num(f.hz1, 660), { log: true, unit: 'Hz' }))
    : f.mode === 'env' ? t('nowf.pitchEnv') : `f_s = ${fmtNum(num(f.hz, 440), 2)} Hz`;
  let speed;
  if (sp.mode === 'curve') speed = oneRow(mappedCurveLines('v(t)', sp.curve, num(sp.from, 5), num(sp.to, 30), { unit: 'm/s' }));
  else if (sp.mode === 'env') speed = t('nowf.speedEnv');
  else if (sp.mode === 'rankine') speed = t('nowf.rankine', fmtNum(num(sp.gamma, 3500)), fmtNum(num(sp.core, 14)));
  else if (sp.mode === 'track') speed = t('nowf.track');
  else speed = `v = ${fmtNum(num(sp.value, 20), 2)} m/s`;
  return [pitch, speed];
}

registerNowSounding('space', (sec) => {
  const d = getSpaceParams();
  if (!d?.sources) return null;
  const heard = heardOf(d.sources);
  const span = (s) => [num(s.start, 0), num(s.start, 0) + Math.max(0.05, num(s.duration, 15))];
  const rowsOf = (s, tn) => spaceSourceLines(s).map((text, i) => ({ color: s.color, name: i === 0 ? s.name : '', t: i === 0 ? tn : undefined, text }));
  const rows = heard.filter((s) => { const [a, b] = span(s); return sec >= a && sec <= b; })
    .flatMap((s) => { const [a, b] = span(s); return rowsOf(s, clamp((sec - a) / (b - a), 0, 1)); });
  return { rows, capacity: 2 * maxConcurrent(heard.map(span)), all: heard.flatMap((s) => rowsOf(s, 0)) };
});

// ---------------------------------------------------------------- Draw

const SUPN = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const sup = (n) => (n === 1 ? '' : String(n).split('').map((c) => SUPN[c]).join(''));
const binom = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; };

/**
 * A Bézier segment in Bernstein form with numbers: Σ C(n,k)·Pₖ·(1−s)^(n−k)·s^k. / 베른슈타인 꼴 베지어
 */
export function bernsteinText(sym, P, s = 's') {
  const n = P.length - 1;
  if (n === 1) return `${sym} = ${sum([[P[0], ''], [P[1] - P[0], s]])}`;
  const terms = P.map((v, k) => {
    const a = n - k > 0 ? `(1 − ${s})${sup(n - k)}` : '';
    const b = k > 0 ? `${s}${sup(k)}` : '';
    return [binom(n, k) * v, [a, b].filter(Boolean).join('·')];
  });
  return `${sym} = ${sum(terms)}`;
}

/** The segment of a Draw piece under time `sec`, as text. / 드로잉 조각의 현재 구간 */
export function drawPieceText(pc, sec) {
  const base = pc.full || { t0: pc.t0, dur: pc.dur };
  const D = Math.max(1e-9, base.dur);
  const x = (sec - base.t0) / D;
  const pts = pc.customPoints || [];
  if (pts.length < 2) return '—';
  const xc = clamp(x, 0, 1);
  let i = 0;
  while (i < pts.length - 2 && xc >= pts[i + 1].x) i++;
  const a = pts[i];
  const b = pts[i + 1];
  const hs = Array.isArray(a.handles) ? a.handles : [];
  const ys = [a.y, ...hs.map((h) => Number(h.y) || 0), b.y];
  const us = [0, ...hs.map((h) => clamp(Number(h.u) || 0.5, 0.005, 0.995)), 1];
  const P = ys.map((y) => pc.pA + (pc.pB - pc.pA) * y);
  const T = us.map((u) => base.t0 + D * (a.x + (b.x - a.x) * u));
  const n = us.length - 1;
  const even = us.every((u, k) => Math.abs(u - k / n) < 1e-3);
  const time = even
    ? `s = (t − ${fmtNum(T[0], 3)}) / ${fmtNum(T[n] - T[0], 3)}`
    : bernsteinText('t(s)', T);
  const out = [bernsteinText('p(s)', P), time, t('nowf.segment', i + 1, pts.length - 1)];
  if (x < 0 || x > 1) out.push(t('nowf.extended'));
  return out.join('  ;  ');
}

registerNowSounding('draw', (sec) => {
  const d = getDrawParams();
  if (!d?.strokes) return null;
  const map = processDoc(d);
  const heard = heardOf(d.strokes);
  const spans = [];
  const rows = [];
  const all = [];
  for (const st of heard) {
    for (const pc of map.get(st.id)?.pieces || []) {
      spans.push([pc.t0, pc.t0 + pc.dur]);
      all.push({ color: st.color, name: st.name, t: 0, text: drawPieceText(pc, pc.t0 + pc.dur * 0.5) });
      if (sec >= pc.t0 && sec <= pc.t0 + pc.dur) rows.push({ color: st.color, name: st.name, t: clamp((sec - pc.t0) / Math.max(1e-9, pc.dur), 0, 1), text: drawPieceText(pc, sec) });
    }
  }
  return { rows, capacity: maxConcurrent(spans), all };
});

// ---------------------------------------------------------------- Grid

const SUBN = '₀₁₂₃₄₅₆₇₈₉';
const subN = (n) => String(n).split('').map((c) => SUBN[c] || c).join('');

/** One warp stage with its values. / 변형 단계 한 줄 */
export function warpStageText(st, i) {
  const def = SpaceWarpRegistry.get(st.type);
  const name = def ? pickLocalized(def.name) : st.type;
  const vals = (def?.params || []).map((q) => {
    const v = st.params?.[q.key];
    if (q.type === 'toggle') return v ? q.key : null;
    if (q.type === 'select') return `${q.key} = ${v}`;
    return Number.isFinite(v) ? `${q.key} = ${fmtNum(v)}` : null;
  }).filter(Boolean);
  if (Array.isArray(st.params?.ops)) vals.push(`${st.params.ops.length} ops`);
  const mix = st.mix < 1 ? `,  mix ${fmtNum(st.mix)}` : '';
  return `S${subN(i)} = ${name}(${vals.join(', ')})${mix}`;
}

/** Pitch of a run at time `sec` (null outside). / 조각의 그 시각 음고 */
function runPitchAt(pts, sec) {
  if (!pts?.length || sec < pts[0].t || sec > pts[pts.length - 1].t) return null;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].t >= sec) {
      const a = pts[i - 1];
      const b = pts[i];
      return b.t - a.t > 1e-9 ? a.m + ((sec - a.t) / (b.t - a.t)) * (b.m - a.m) : b.m;
    }
  }
  return pts[pts.length - 1].m;
}

registerNowSounding('grid', (sec) => {
  const p = getGridParams();
  if (!p) return null;
  const bake = getGridBake(p);
  const on = (p.space || []).filter((st) => st.on && (st.mix !== 0 || st.mixEnv?.on));
  const chain = on.length ? `W = ${on.map((_, i) => `S${subN(on.length - i)}`).join(' ∘ ')}` : t('nowf.noWarp');
  const stageRows = on.map((st, i) => ({ color: '#64748b', text: warpStageText(st, i + 1) }));
  const runs = bake?.runs || [];
  const rows = [];
  for (const r of runs) {
    const m = runPitchAt(r.pts, sec);
    if (m === null) continue;
    rows.push({ color: r.color || '#22d3ee', name: r.name, text: `(t, m) ↦ W(t, m),  ${t('nowf.warped')} m′ = ${fmtNum(m, 2)} st` });
  }
  const spans = runs.filter((r) => r.pts?.length).map((r) => [r.pts[0].t, r.pts[r.pts.length - 1].t]);
  const head = { color: '#22d3ee', text: chain };
  const all = [head, ...runs.slice(0, 64).map((r) => ({ color: r.color, name: r.name, text: `(t, m) ↦ W(t, m),  ${t('nowf.warped')} m′ = 00.00 st` })), ...stageRows];
  return { rows: [head, ...rows, ...stageRows], capacity: 1 + maxConcurrent(spans) + stageRows.length, all };
});

// ---------------------------------------------------------------- Fractal

/** The generator of a curve-mode level as text. / 곡선 모드 생성식 */
export function fractalCurveText(p, L) {
  switch (p.mode) {
    case 'weierstrass': {
      const w = p.weier;
      return w.takagi
        ? `y(x) = Σₖ₌₀^${L} ${fmtNum(w.a)}^k·s(2^k·x),  s = distance to the nearest integer`
        : `y(x) = Σₖ₌₀^${L} ${fmtNum(w.a)}^k·cos(${fmtNum(w.b)}^k·πx)`;
    }
    case 'fbm': {
      const H = fmtNum(p.fbm.H);
      if (p.fbm.method === 'midpoint') return t('nowf.fbmMid', H, L + 1);
      return `y(x) = Σₖ₌₁^${2 ** (L + 1) - 1} k^(−${fmtNum(p.fbm.H + 0.5)})·(aₖ cos 2πkx + bₖ sin 2πkx),  aₖ, bₖ ~ N(0, 1), seed ${p.seed}`;
    }
    case 'cantor': return t('nowf.staircase', p.cantor.div, fmtNum(p.cantor.gap), L);
    case 'seedSum': return `y(x) = Σₖ₌₀^${L} ${fmtNum(p.seedSum.a)}^k·g(${fmtNum(p.seedSum.b)}^k·x),  ${t(p.seedSum.wrap === 'repeat' ? 'nowf.seedRepeat' : 'nowf.seedMirror')}`;
    default: return p.fif?.base === 'curve' ? t('nowf.fifCurve', L) : t('nowf.fif', L);
  }
}

const SERIES_NAME = { norgard: 'Nørgård infinity series', thueMorse: '2·Thue–Morse', ruler: 'ruler sequence' };

registerNowSounding('fractal', (sec) => {
  const p = getFractalParams();
  if (!p) return null;
  const bake = getFractalBake(p);
  const voices = bake?.voices || [];
  const span = (v) => [num(v.startSec, 0), num(v.startSec, 0) + num(v.durSec, p.length)];
  const on = (v) => { const [a, b] = span(v); return sec >= a && sec <= b; };
  const dim = '#64748b';
  if (p.mode === 'lsystem') {
    const L = p.lsys;
    const head = [{ color: dim, text: t('nowf.axiom', L.axiom, L.iterations) }, ...(L.rules || []).map((r) => ({ color: dim, text: `${r.from} → ${r.to}` })), { color: dim, text: t('nowf.turtle', fmtNum(L.stepSec), fmtNum(L.angleSemitones), fmtNum(L.startNote)) }];
    const names = voices.filter(on).map((v) => v.name);
    const br = { color: voices[0]?.color || '#a78bfa', text: t('nowf.branches', names.length ? names.join(', ') : '—') };
    return { rows: [...head, br], capacity: head.length + 1, all: [...head, { ...br, text: t('nowf.branches', voices.map((v) => v.name).join(', ')) }] };
  }
  if (p.mode === 'canon') {
    const c = p.canon;
    const series = c.subject === 'custom' ? `(${c.customIntervals.join(', ')}) repeated` : SERIES_NAME[c.subject] || c.subject;
    const head = { color: dim, text: t('nowf.series', series) };
    const layerText = (v) => {
      const k = v.level;
      const rk = Math.pow(c.ratio, k);
      const nsec = c.noteSec * rk;
      return `m(t) = ${sum([[c.baseNote + k * c.layerTranspose, ''], [c.stepSemitones * rk, `s(⌊t / ${fmtNum(nsec)}⌋)`]])},  n = ${Math.floor(Math.max(0, sec) / nsec)}`;
    };
    const rows = voices.filter(on).map((v) => ({ color: v.color, name: v.name, text: layerText(v) }));
    return { rows: [head, ...rows], capacity: 1 + maxConcurrent(voices.map(span)), all: [head, ...voices.map((v) => ({ color: v.color, name: v.name, text: layerText(v) }))] };
  }
  // curve modes: mapping, one row per sounding level, FIF maps / 곡선 모드
  const q = p.quantize !== 'off' ? t('nowf.quant', p.quantize === 'scale' ? p.scale : p.quantize === 'edo' ? `${p.edo}-TET` : '12-TET') : '';
  // parameters that follow an envelope are shown with their value at the place being read / 엔벨로프를 따르는 파라미터는 읽는 자리의 값으로
  const motion = fractalMotion(p);
  const pAt = (x) => (motion.ids.length ? fractalParamsAt(p, clamp(x, 0, 1), motion) : p);
  const rowOf = (v, x) => ({ color: v.color, name: v.name, t: x, text: fractalCurveText(pAt(x), v.level) });
  const rows = voices.filter(on).map((v) => rowOf(v, clamp((sec - span(v)[0]) / Math.max(1e-9, num(v.durSec, p.length)), 0, 1)));
  const ph = pAt(rows.length ? rows[0].t : 0);
  const head = { color: dim, text: `${t('nowf.map', fmtNum(ph.lo), fmtNum(ph.hi - ph.lo), fmtNum(p.length))}${q}` };
  let maps = [];
  if (p.mode === 'fif' && p.fif.base === 'curve') {
    // on a base curve: one row per segment with its factor, the one under the playhead bright / 곡선 기준선: 구간마다 축척, 플레이헤드 아래 구간을 밝게
    const x = rows.length ? rows[0].t : -1;
    const pts = ph.fif.points;
    maps = ph.fif.d.map((dk, k) => { const here = x >= pts[k].x && x <= pts[k + 1].x; return { color: here ? '#fbbf24' : dim, dim: !here, text: `d${subN(k + 1)} = ${fmtNum(dk)},  x ∈ [${fmtNum(pts[k].x)}, ${fmtNum(pts[k + 1].x)}]` }; });
  } else if (p.mode === 'fif') {
    const x = rows.length ? rows[0].t : -1;
    maps = fifMaps(ph.fif.points, ph.fif.d).map((w, k) => ({
      color: x >= w.xa && x <= w.xb ? '#fbbf24' : dim,
      dim: !(x >= w.xa && x <= w.xb),
      text: `w${subN(k + 1)}(x, y) = (${sum([[w.a, 'x'], [w.e, '']])},  ${sum([[w.c, 'x'], [w.d, 'y'], [w.f, '']])})`,
    }));
  }
  return { rows: [head, ...rows, ...maps], capacity: 1 + maxConcurrent(voices.map(span)) + maps.length, all: [head, ...voices.map((v) => rowOf(v, 0)), ...maps] };
});

registerSelfCheck('Now sounding: rows of Cloud, Tempo, Field, Risset, Space, Draw, Grid and Fractal', (a) => {
  const curve = { engine: 'expo', params: {} };
  const lin = mappedCurveLines('v(t)', curve, 5, 30, { unit: 'm/s' });
  a.ok(lin[0] === 'v(t) = 5 + 25·f(t) m/s', `linear mapping: ${lin[0]}`);
  a.ok(mappedCurveLines('f_s(t)', curve, 330, 660, { log: true, unit: 'Hz' })[0] === 'f_s(t) = 330·2^f(t) Hz', 'log mapping');
  a.equal(mappedCurveLines('c(t)', curve, 60, 60, { unit: 'MIDI' }).join(), 'c(t) = 60 MIDI', 'equal ends = one constant line');
  const doc = { voices: [{ tempo: { mode: 'const', ratio: 1.5 } }, { tempo: { mode: 'proper', ratio: 1, beta: 0.6, trips: 2, well: 0 } }], phasing: { enabled: false } };
  a.equal(tempoRateText(doc, 0), 'r = 1.5 ×', 'constant tempo');
  a.ok(tempoRateText(doc, 1).startsWith('r(t) = 1·√(1 − (0.6·sin 2π·2·t)²)'), `proper time: ${tempoRateText(doc, 1)}`);
  a.equal(rissetLines({ shapeKind: 'linear', rateHz: 0.03, shapePeriodSec: 4 }).join(' | '), 'y(τ) = 0.03·F(τ) oct | F(τ) = τ', 'Risset linear');
  a.equal(spaceSourceLines({ f: { mode: 'const', hz: 440 }, speed: { mode: 'const', value: 20 } }).join(' | '), 'f_s = 440 Hz | v = 20 m/s', 'Space: pitch and speed, two rows');
  a.equal(bernsteinText('p(s)', [60, 61, 63, 64]), 'p(s) = 60·(1 − s)³ + 183·(1 − s)²·s + 189·(1 − s)·s² + 64·s³', 'Draw: cubic Bézier segment in Bernstein form');
  a.equal(bernsteinText('p(s)', [60, 64]), 'p(s) = 60 + 4·s', 'Draw: a straight segment');
  const pc = { t0: 1, dur: 2, pA: 60, pB: 72, customPoints: [{ x: 0, y: 0, handles: [{ u: 1 / 3, y: 0.25 }, { u: 2 / 3, y: 0.75 }] }, { x: 1, y: 1, handles: [] }] };
  a.ok(drawPieceText(pc, 2).startsWith('p(s) = 60·(1 − s)³ + 189·(1 − s)²·s + 207·(1 − s)·s² + 72·s³  ;  s = (t − 1) / 2'), `Draw piece: ${drawPieceText(pc, 2)}`);
  a.equal(fractalCurveText({ mode: 'weierstrass', weier: { a: 0.5, b: 3, takagi: false } }, 9), 'y(x) = Σₖ₌₀^9 0.5^k·cos(3^k·πx)', 'Fractal: Weierstrass sum');
}, { group: 'studio' });
