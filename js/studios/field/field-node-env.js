/**
 * Flexatone — studios/field/field-node-env.js
 * Layer 2 (studios, pure): **envelopes of a force node** — its strength, radius and position (time X, pitch Y)
 * drawn over the time of the piece, so a node can swell, shrink and travel while the music plays.
 * 계층 2 (studios, 순수): **힘 노드의 엔벨로프** — 세기·반경·위치(시간 X, 음고 Y)를 곡 시간 위의 곡선으로.
 * 노드가 음악이 흐르는 동안 커지고 작아지고 움직인다. DOM·Web Audio 없음.
 *
 * Data / 데이터
 *   node.env = { strength?, radius?, sec?, midi? }, each a lane of ui/envelope-window.js:
 *   { on, dom: null | [a, b] (s), min, max, scale: 'lin', curve } — x = seconds of the piece
 *   (dom null = 0 … the end of the last particle), y = curve(x) ∈ [0, 1] mapped onto [min, max].
 *   A lane that is off (or missing) leaves the node's own number in force.
 *   레인이 꺼져 있으면 노드 자체의 값이 그대로 쓰인다.
 *
 * Meaning / 의미
 *   The field at the moment τ uses the node as it is at τ: node(τ) = (sec(τ), midi(τ), strength(τ), radius(τ)).
 *   A node is felt near its own time coordinate, so a node that should act all through the piece lets its time
 *   coordinate follow the clock (sec(τ) = τ + offset — "Follow time" in the panel).
 *   시각 τ의 장은 τ 순간의 노드를 쓴다. 노드는 자기 시간 좌표 근처에서 작용하므로, 곡 전체에서 작용하려면
 *   시간 좌표가 시계를 따라가게 한다 (sec(τ) = τ + 오프셋, 패널의 "시간 따라가기").
 *
 * Imports: core/*, modules/curve-engine.js, studios/space/space-lanes.js (pure lane maths).
 */

import { clamp, deepClone } from '../../core/math-utils.js';
import { createDefaultCurveParams } from '../../core/state.js';
import { captureCurveToCustomPoints } from '../../modules/curve-engine.js';
import { compileLane, laneValue, laneNorm } from '../space/space-lanes.js';
import { widenLoHi, isWide } from '../../core/wide-range.js';

export const NODE_ENV_KEYS = Object.freeze(['strength', 'radius', 'sec', 'midi']);
/** Hard limits of each lane's value range. / 레인 값 범위의 한계 */
export const NODE_ENV_DEFS = Object.freeze({
  strength: { lo: 0, hi: 8, unit: '' },
  radius: { lo: 0.02, hi: 2, unit: '' },
  sec: { lo: 0, hi: 600, unit: 's' },
  midi: { lo: 0, hi: 127, unit: 'MIDI' },
  amount: { lo: -1, hi: 3, unit: '' }, // a layer's strength (layer.env.amount) / 레이어 세기
  field: { lo: 0, hi: 2, unit: '' }, // strength of the whole vector field (doc.fieldEnv.amount) / 벡터장 전체 세기
});
/**
 * ×15 range (core/wide-range.js) of a quantity. The flag lives on the owner of the number: node.wide[key],
 * layer.wide.amount, doc.wide.field. `hard` = values the quantity can never take.
 * 양의 ×15 범위. 플래그는 값의 주인에: node.wide[key], layer.wide.amount, doc.wide.field.
 */
const NODE_HARD = Object.freeze({ radius: [0.001, Infinity], sec: [0, Infinity], midi: [-24, 160] });
export function nodeEnvDef(key, wide = false) {
  const def = NODE_ENV_DEFS[key] || NODE_ENV_DEFS.strength;
  return wide ? widenLoHi({ ...def, hard: NODE_HARD[key] }, true) : def;
}
/** Strength of a layer at `sec` (its envelope when on, else its number). / sec 순간의 레이어 세기 */
export function layerAmountAt(L, sec, fallback = 1) {
  const lane = L.env?.amount;
  const def = nodeEnvDef('amount', isWide(L, 'amount'));
  return lane?.on ? laneFn('amount', lane, def)(sec) : clamp(L.amount ?? fallback, def.lo, def.hi);
}
/**
 * Strength of the whole vector field at `sec`: 0 = no field (the particle rides its guiding curve), 1 = the field as
 * set. / sec 순간의 벡터장 전체 세기: 0 = 장 없음 (가이드 곡선을 그대로 탐), 1 = 설정한 장 그대로
 */
export function fieldAmountAt(doc, sec) {
  const lane = doc?.fieldEnv?.amount;
  const def = nodeEnvDef('field', isWide(doc, 'field'));
  if (lane?.on) return laneFn('field', lane, def)(sec);
  const v = Number(doc?.fieldAmount);
  return Number.isFinite(v) ? clamp(v, def.lo, def.hi) : 1;
}
/** Fade-in lane: 0 at the start → `to` at `atSec` (then held). / 페이드인 레인: 0 → to */
export function fadeInLane(key, to, atSec, span = ENV_SPAN) {
  const s = Math.max(1, span);
  const def = NODE_ENV_DEFS[key];
  const max = clamp(Math.max(1, to), def.lo, def.hi);
  const xe = clamp(atSec / s, 0.02, 1);
  const ye = clamp(to / max, 0, 1);
  const pts = [{ x: 0, y: 0, handles: [] }, { x: Number(xe.toFixed(4)), y: ye, handles: [] }];
  if (xe < 1) pts.push({ x: 1, y: ye, handles: [] });
  return normalizeNodeLane(key, { on: true, min: 0, max, curve: { engine: 'custom', reverse: false, inverse: false, customPoints: pts } });
}

// x range of a lane whose dom is null: 0 … the end of the last particle (set by the studio before reading)
// dom이 null인 레인의 x 범위: 0 … 마지막 입자의 끝 (스튜디오가 읽기 전에 설정)
let ENV_SPAN = 20;
export function setFieldEnvSpan(sec) { if (Number.isFinite(sec) && sec > 0) ENV_SPAN = sec; }
export function fieldEnvSpan() { return ENV_SPAN; }
/** End of the last particle of a Field document (≥ 1 s). / 마지막 입자의 끝 */
export function fieldTimeSpan(params) {
  let end = 1;
  for (const v of params?.voices || []) end = Math.max(end, (Number(v.startTime) || 0) + (Number(v.duration) || 0));
  return end;
}

const flat = (y) => [{ x: 0, y, handles: [] }, { x: 1, y, handles: [] }];

/** Fill / clamp a saved lane (new object); `wide` = the ×15 range. / 저장된 레인 보정 (wide = ×15 범위) */
export function normalizeNodeLane(key, raw, wide = false) {
  const def = nodeEnvDef(key, wide);
  const r = raw && typeof raw === 'object' ? raw : {};
  const fin = (v, d) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
  const pts = r.curve?.customPoints;
  return {
    on: !!r.on,
    dom: Array.isArray(r.dom) && r.dom.length === 2 && Number.isFinite(Number(r.dom[0])) && Number(r.dom[1]) - Number(r.dom[0]) > 1e-6 ? [Number(r.dom[0]), Number(r.dom[1])] : null,
    min: clamp(fin(r.min, def.lo), def.lo, def.hi),
    max: clamp(fin(r.max, def.hi), def.lo, def.hi),
    scale: 'lin',
    curve: r.curve && typeof r.curve === 'object' && (r.curve.engine !== 'custom' || (Array.isArray(pts) && pts.length >= 2))
      ? { ...r.curve }
      : { engine: 'custom', reverse: false, inverse: false, customPoints: flat(0.5) },
  };
}

/**
 * A new lane that holds the node's current value (switching it on changes nothing yet). The value range
 * starts around the useful span of the quantity. / 노드의 현재 값을 그대로 유지하는 새 레인
 */
export function createNodeLane(key, value, { span = ENV_SPAN, midiRange = [36, 96], wide = false } = {}) {
  const v = Number(value) || 0;
  const range = {
    strength: [0, Math.max(3, v * 1.5)],
    radius: [0.05, Math.max(0.8, v * 1.5)],
    sec: [0, Math.max(span, v * 1.25, 1)],
    midi: [Math.min(midiRange[0], v - 6), Math.max(midiRange[1], v + 6)],
    amount: [0, Math.max(1, v)],
    field: [0, Math.max(1, v)],
  }[key] || [0, 1];
  const def = nodeEnvDef(key, wide);
  const min = clamp(Math.min(range[0], v), def.lo, def.hi);
  const max = clamp(Math.max(range[1], v), def.lo, def.hi);
  const y = clamp((v - min) / Math.max(1e-12, max - min), 0, 1);
  return normalizeNodeLane(key, { on: true, min, max, curve: { engine: 'custom', reverse: false, inverse: false, customPoints: flat(y) } }, wide);
}

/** A time lane that follows the clock: sec(τ) = τ over 0 … span. / 시계를 따라가는 시간 레인 */
export function followTimeLane(span = ENV_SPAN) {
  const s = Math.max(1, span);
  return normalizeNodeLane('sec', { on: true, dom: [0, s], min: 0, max: s, curve: { engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y: 0, handles: [] }, { x: 1, y: 1, handles: [] }] } });
}

// Compiled lanes, cached per lane object and x range (a lane is read thousands of times per bake)
// 레인 컴파일 캐시 (레인 객체 + x 범위별; 베이킹 한 번에 수천 번 읽힘)
const cache = new WeakMap();
function laneFn(key, lane, def = NODE_ENV_DEFS[key]) {
  const hit = cache.get(lane);
  if (hit && hit.span === ENV_SPAN && hit.def === def.lo + ':' + def.hi) return hit.fn;
  const wide = def !== NODE_ENV_DEFS[key];
  const f = compileLane(normalizeNodeLane(key, lane, wide), [0, ENV_SPAN]);
  const fn = (x) => clamp(f(x), def.lo, def.hi);
  cache.set(lane, { span: ENV_SPAN, def: def.lo + ':' + def.hi, fn });
  return fn;
}

/** True when the node has a lane switched on (optionally among `keys`). / 켜진 레인이 있는지 */
export function nodeHasEnv(node, keys = NODE_ENV_KEYS) {
  const e = node?.env;
  return !!e && keys.some((k) => e[k]?.on);
}

/** The node as it is at `sec` of the piece (the node itself when nothing is enveloped). / sec 순간의 노드 */
export function nodeAt(node, sec) {
  const e = node.env;
  if (!e || !(e.strength?.on || e.radius?.on || e.sec?.on || e.midi?.on)) return node;
  const out = { ...node };
  for (const k of NODE_ENV_KEYS) if (e[k]?.on) out[k] = laneFn(k, e[k], nodeEnvDef(k, isWide(node, k)))(sec);
  return out;
}

/**
 * Write `value` into a lane at `xSec` (the moving node on the monitor is recorded as points). `fromSec` = the
 * time written by the previous step of the same drag: the points between are replaced, so a drag during playback
 * records the path. The value range widens when the value lies outside it (the old points keep their values).
 * Mutates and returns the lane. / 레인의 xSec에 값 기록 (드래그 중 이전 시각부터의 점은 대체; 범위 밖이면 범위 확장)
 */
export function writeLanePoint(key, lane, xSec, value, fromSec = null) {
  const def = NODE_ENV_DEFS[key];
  const d = lane.dom || [0, ENV_SPAN];
  const span = Math.max(1e-9, d[1] - d[0]);
  const v = clamp(value, def.lo, def.hi);
  let pts = lane.curve?.engine === 'custom' && Array.isArray(lane.curve.customPoints) && lane.curve.customPoints.length >= 2
    ? deepClone(lane.curve.customPoints)
    : captureCurveToCustomPoints({ ...createDefaultCurveParams(), ...(lane.curve || {}) }, { tolerance: 0.002, maxAnchors: 24, includeTransforms: true });
  // widen the range, keeping the old values / 범위 넓히기 (기존 값 유지)
  if (v < lane.min || v > lane.max) {
    const old = { ...lane };
    const nMin = Math.min(lane.min, v);
    const nMax = Math.max(lane.max, v);
    const re = (y) => laneNorm({ min: nMin, max: nMax, scale: 'lin' }, laneValue(old, y));
    for (const p of pts) { p.y = re(p.y); for (const h of p.handles || []) h.y = re(h.y); }
    lane.min = nMin;
    lane.max = nMax;
  }
  const y = Number(laneNorm(lane, v).toFixed(5));
  const xn = clamp((xSec - d[0]) / span, 0, 1);
  const x0 = fromSec === null ? xn : clamp((fromSec - d[0]) / span, 0, 1);
  const eps = 0.004;
  const a = Math.min(x0, xn) - eps;
  const b = Math.max(x0, xn) + eps;
  const last = pts.length - 1;
  pts = pts.filter((p, i) => i === 0 || i === last || p.x < a || p.x > b);
  if (xn <= eps) pts[0] = { x: 0, y, handles: [] };
  else if (xn >= 1 - eps) pts[pts.length - 1] = { x: 1, y, handles: [] };
  else pts.push({ x: Number(xn.toFixed(5)), y, handles: [] });
  pts.sort((p, q) => p.x - q.x);
  lane.curve = { engine: 'custom', reverse: false, inverse: false, customPoints: pts };
  return lane;
}

/**
 * The field document frozen at `sec`: every envelope replaced by its value at that moment (nodes stay where they are
 * now, layers and the whole field keep today's strength). Used by the monitor's live view to draw the field of the
 * current moment; the bake never uses it. / sec 순간으로 고정한 필드 문서 (모든 엔벨로프 → 그 순간의 값). 모니터의 '지금' 보기용
 */
export function freezeFieldAt(doc, sec) {
  const layers = (doc.layers || []).map((L) => {
    const moving = L.env?.amount?.on || (L.nodes || []).some((n) => n.env);
    if (!moving) return L;
    const out = { ...L, nodes: (L.nodes || []).map((n) => { if (!n.env) return n; const q = { ...nodeAt(n, sec) }; delete q.env; return q; }) };
    if (L.env?.amount?.on) { out.amount = layerAmountAt(L, sec); out.env = undefined; }
    return out;
  });
  return { ...doc, layers, fieldAmount: fieldAmountAt(doc, sec), fieldEnv: null };
}
