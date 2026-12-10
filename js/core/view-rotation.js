/**
 * Flexatone — core/view-rotation.js
 * Layer 0 (core): view rotation — the 3-D view of a studio turns over time about the world X / Y / Z axes.
 * View only: it never changes the sound. Pure data + maths (no DOM, no audio).
 * 계층 0 (core): 시점 회전 — 스튜디오의 3D 뷰가 시간에 따라 세계 X / Y / Z 축을 중심으로 회전. 보기 전용(소리는
 * 바뀌지 않음). 순수 데이터·수학.
 *
 * Data / 데이터: three automation lanes (core/automation.js) with tool = VIEW_TOOL and pid = 'rx' | 'ry' | 'rz',
 *   values in degrees, stored with the other lanes in studioParams._automation[studio].lanes. They are edited in
 *   the shared Timeline (ui/view-rotation.js) with the lane gestures of the automation.
 * Rotation / 회전: p′ = c + R·(p − c),  R = Rz(γ)·Ry(β)·Rx(α)  (X first, then Y, then Z; right-handed, degrees),
 *   c = the centre the view looks at. It is applied before the studio's own camera (orbit drag stays as it is).
 * Extent / 범위: settings next to the lanes, studioParams._automation[key].view = { mode, period, preset }
 *   mode 'timeline' — the lanes are read at the time itself (the rotation runs once over the whole timeline);
 *   mode 'loop'     — the first `period` seconds of the lanes repeat: τ = t mod period.
 *   전체 타임라인에 한 번 / period초 단위로 반복.
 * Listener / 청취자: view = { …, lock, follow } for studios with a listener (registerView3d listener: true)
 *   lock 'off' | 'yaw' | 'full' — the scene is turned about the listener by the inverse of its yaw (or yaw, pitch
 *   and roll), so the listener's front keeps one direction on screen; follow — the view looks at the listener.
 *   Applied before the lanes' rotation. 청취자 고정: 요(또는 요·피치·롤)의 역회전을 청취자 중심으로 적용, follow = 뷰 중심이 청취자.
 * Axis tour / 축 정렬 순회: view = { …, tour: { on, stops: [{ id, hold }], move, hold, end } } — the view goes from one
 *   axis-aligned position to the next: it rests `hold` seconds at each stop and turns to the next one in `move`
 *   seconds (smooth start and stop, shortest turn). Stops: 'home' (the view as set), 'xy' / 'xz' / 'yz' (that plane
 *   flat on screen) and the planes a studio offers (registerView3d planes(): Chaos — its mapping axes). While it
 *   is on it replaces the lanes and the sliders' static turn. 축 정렬 순회: 각 정지점에서 hold초 머물고 move초 동안
 *   다음 정지점으로 부드럽게 회전. 켜져 있으면 레인과 고정 회전을 대신함.
 * Key / 키: a studio may keep separate lanes per document it shows (registerView3d key(): the Space Studio uses
 *   'space' for its own document and 'space@master' for the Space Master).
 * Studios with a 3-D view register here (registerView3d) and read viewRotationAt(studio, sec) when they draw.
 */

import { appState, registerSelfCheck } from './state.js';
import { AUTOMATION_KEY, normalizeLane, valueAt } from './automation.js';
import { uid } from './math-utils.js';

export const VIEW_TOOL = '@view';
export const VIEW_MOD = '@view';
export const VIEW_AXES = Object.freeze(['rx', 'ry', 'rz']);
export const VIEW_RANGES = Object.freeze([30, 90, 180, 360, 720, 1440, 3600]); // ± degrees a lane spans / 레인 범위 (±도)
export const VIEW_COLORS = Object.freeze({ rx: '#f87171', ry: '#4ade80', rz: '#60a5fa' });

export const isViewLane = (lane) => lane?.tool === VIEW_TOOL;

// --------------------------------------------------------------------------
// Studios that have a 3-D view / 3D 뷰가 있는 스튜디오
// --------------------------------------------------------------------------

const studios = new Map();
/**
 * @param {string} studio
 * @param {{ hidden?: () => boolean, reveal?: () => void, key?: () => string, length?: () => number, listener?: boolean,
 *   camera?: () => { right: number[], up: number[] }, turn?: () => number[], planes?: () => { id: string, label: string, right?: number[], up?: number[] }[] }} [o]
 *   camera: screen right / up of the view as set (before any rotation), in the studio's world axes — needed for the
 *   axis tour; turn: the sliders' static turn [x, y, z]; planes: extra tour stops (axes the studio maps parameters to).
 *   camera: 회전 전 화면의 오른쪽·위쪽 (세계 축 기준, 축 정렬 순회에 필요), turn: 슬라이더 고정 회전, planes: 추가 정지점
 *   hidden: the 3-D view is not on screen now; reveal: put it on screen (view setting of the studio);
 *   key: where the lanes of the document on screen are kept (default: the studio id); length: seconds of that document.
 *   hidden: 지금 3D 뷰가 안 보임, reveal: 보이게 함, key: 화면 문서의 레인 저장 키, length: 그 문서의 길이(초)
 */
export function registerView3d(studio, o = {}) { studios.set(studio, o); }
export const view3dOf = (studio) => studios.get(studio) || null;
/** Storage key of the view lanes of the document the studio shows now. / 지금 보이는 문서의 시점 레인 키 */
export function viewKeyOf(studio) {
  try { return studios.get(studio)?.key?.() || studio; } catch { return studio; }
}

export const VIEW_MODES = Object.freeze(['timeline', 'loop']);
export const VIEW_PERIOD = Object.freeze({ min: 0.5, max: 600, def: 20 });
export const VIEW_LOCKS = Object.freeze(['off', 'yaw', 'full']); // listener lock / 청취자 고정
/** Settings of a key: { mode, period, preset, lock, follow }. / 설정 */
export function viewSettingsOf(key, state = appState) {
  const raw = state.studioParams?.[AUTOMATION_KEY]?.[key]?.view;
  const period = Number(raw?.period);
  return {
    mode: raw?.mode === 'loop' ? 'loop' : 'timeline',
    period: Number.isFinite(period) && period > 0 ? Math.min(VIEW_PERIOD.max, Math.max(VIEW_PERIOD.min, period)) : VIEW_PERIOD.def,
    preset: typeof raw?.preset === 'string' ? raw.preset : '',
    lock: VIEW_LOCKS.includes(raw?.lock) ? raw.lock : 'off',
    follow: raw?.follow === true,
    tour: normalizeTour(raw?.tour),
  };
}
/** The time the lanes are read at for scene time `sec`. / 장면 시각 sec에서 레인을 읽는 시각 */
export function viewLaneTime(settings, sec) {
  const s = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  return settings?.mode === 'loop' ? s % settings.period : s;
}

// --------------------------------------------------------------------------
// Reading / 읽기
// --------------------------------------------------------------------------

const cache = new WeakMap();
/** The view lanes of a key by axis: { rx?, ry?, rz? } (normalized, cached per stored array). / 축별 시점 레인 */
export function viewLanesOf(key, state = appState) {
  const raw = state.studioParams?.[AUTOMATION_KEY]?.[key]?.lanes;
  if (!Array.isArray(raw)) return {};
  let hit = cache.get(raw);
  if (!hit) {
    hit = {};
    for (const r of raw) if (r?.tool === VIEW_TOOL && VIEW_AXES.includes(r.pid)) { const l = normalizeLane(r); if (l) hit[l.pid] = l; }
    cache.set(raw, hit);
  }
  return hit;
}

/** Rotation in degrees at `sec`, or null when no lane turns the view. / sec에서의 회전(도), 없으면 null */
export function viewRotationAt(studio, sec, state = appState) {
  const key = viewKeyOf(studio);
  const lanes = viewLanesOf(key, state);
  const settings = viewSettingsOf(key, state);
  if (settings.tour.on) { const r = tourRotationAt(studio, sec, settings.tour); if (r) return r; } // axis tour replaces the lanes / 축 정렬 순회가 레인을 대신함
  const at = viewLaneTime(settings, sec);
  let any = false;
  const out = { x: 0, y: 0, z: 0 };
  for (const k of VIEW_AXES) {
    const l = lanes[k];
    if (!l || !l.on || !l.nodes.length) continue;
    const v = valueAt(l.nodes, at);
    if (v) { out[k[1]] = v; any = true; }
  }
  return any ? out : null;
}

/** Static turn of a view (axis sliders under the monitor, ui/view-scroll.js): [x, y, z] degrees, ±VIEW_TURN. / 뷰의 고정 회전 */
export const VIEW_TURN = 180;
export const viewTurnOf = (raw) => [0, 1, 2].map((i) => { const v = Number(raw?.[i]); return Number.isFinite(v) ? Math.max(-VIEW_TURN, Math.min(VIEW_TURN, v)) : 0; });
/** Lane rotation `rot` (or null) plus the static turn [x, y, z]; null when nothing turns. / 레인 회전 + 고정 회전 */
export function addViewTurn(rot, turn) {
  if (rot?.abs) return rot; // axis tour: the whole orientation / 축 정렬 순회: 방향 전체
  const [x, y, z] = viewTurnOf(turn);
  if (!x && !y && !z) return rot || null;
  return { x: (rot?.x || 0) + x, y: (rot?.y || 0) + y, z: (rot?.z || 0) + z };
}

// --------------------------------------------------------------------------
// Maths / 수학
// --------------------------------------------------------------------------

const RAD = Math.PI / 180;
/** R = Rz·Ry·Rx as rows [r00, r01, r02, r10, …] (degrees). / 회전 행렬 (행 우선) */
export function rotationMatrix(rot) {
  const a = (Number(rot?.x) || 0) * RAD;
  const b = (Number(rot?.y) || 0) * RAD;
  const g = (Number(rot?.z) || 0) * RAD;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  return [
    cg * cb, cg * sb * sa - sg * ca, cg * sb * ca + sg * sa,
    sg * cb, sg * sb * sa + cg * ca, sg * sb * ca - cg * sa,
    -sb, cb * sa, cb * ca,
  ];
}
/** R·v / 행렬 × 벡터 */
export const rotate = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
/** Rᵀ·v (the inverse turn). / 역회전 */
export const rotateInv = (m, x, y, z) => [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];

/** Angles { x, y, z } (degrees) with rotationMatrix(angles) = m. / 행렬 → 각도 */
export function eulerOf(m) {
  const sb = Math.max(-1, Math.min(1, -m[6]));
  const y = Math.asin(sb);
  if (Math.abs(sb) > 1 - 1e-9) return { x: Math.atan2(-m[5], m[4]) / RAD, y: y / RAD, z: 0 }; // straight up / down: Z folded into X / 짐벌 잠김
  return { x: Math.atan2(m[7], m[8]) / RAD, y: y / RAD, z: Math.atan2(m[3], m[0]) / RAD };
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => { const n = Math.hypot(v[0], v[1], v[2]); return n > 1e-9 ? [v[0] / n, v[1] / n, v[2] / n] : null; };
/** Orthonormal rows (right, up, right × up) from two directions; a missing or parallel one is taken from `fb`. / 직교 기준 */
function frameOf(right, up, fb = null) {
  let r = right ? unit(right) : null;
  let u = up ? unit(up) : null;
  if (!r && !u) return null;
  if (r) {
    // up made perpendicular to right (Gram–Schmidt) / up을 right에 수직으로
    for (const c of [u, fb?.[1], fb?.[0], [0, 0, 1], [0, 1, 0]]) { if (!c) continue; const d = dot(c, r); u = unit([c[0] - d * r[0], c[1] - d * r[1], c[2] - d * r[2]]); if (u) break; }
  } else {
    for (const c of [fb?.[0], fb?.[1], [1, 0, 0], [0, 1, 0]]) { if (!c) continue; const d = dot(c, u); r = unit([c[0] - d * u[0], c[1] - d * u[1], c[2] - d * u[2]]); if (r) break; }
  }
  if (!r || !u) return null;
  return [r, u, cross(r, u)];
}
/** Quaternion [w, x, y, z] of a rotation matrix (rows). / 회전 행렬 → 사원수 */
function quatOf(m) {
  const tr = m[0] + m[4] + m[8];
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [s / 4, (m[7] - m[5]) / s, (m[2] - m[6]) / s, (m[3] - m[1]) / s]; }
  else if (m[0] > m[4] && m[0] > m[8]) { const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2; q = [(m[7] - m[5]) / s, s / 4, (m[1] + m[3]) / s, (m[2] + m[6]) / s]; }
  else if (m[4] > m[8]) { const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2; q = [(m[2] - m[6]) / s, (m[1] + m[3]) / s, s / 4, (m[5] + m[7]) / s]; }
  else { const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2; q = [(m[3] - m[1]) / s, (m[2] + m[6]) / s, (m[5] + m[7]) / s, s / 4]; }
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return q.map((v) => v / n);
}
function matOfQuat([w, x, y, z]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}
/** Shortest turn from a to b, f = 0…1. / 최단 회전 보간 */
function slerp(a, b0, f) {
  let d = a[0] * b0[0] + a[1] * b0[1] + a[2] * b0[2] + a[3] * b0[3];
  const b = d < 0 ? b0.map((v) => -v) : b0;
  d = Math.abs(d);
  if (d > 1 - 1e-9) return b;
  const th = Math.acos(d);
  const sa = Math.sin((1 - f) * th) / Math.sin(th);
  const sb = Math.sin(f * th) / Math.sin(th);
  return a.map((v, i) => v * sa + b[i] * sb);
}

// --------------------------------------------------------------------------
// Pose keys: turn the view by hand, then write it as nodes at a time / 포즈 키: 손으로 돌린 뒤 그 시각의 노드로 기록
// --------------------------------------------------------------------------

/** Rotation matrix (rows) of `deg` degrees about the unit axis k (right-handed). / 축 k를 중심으로 deg도 회전 */
export function axisMatrix(k, deg) {
  const [x, y, z] = unit(k) || [0, 0, 1];
  const a = deg * RAD, c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  return [
    c + x * x * C, x * y * C - z * s, x * z * C + y * s,
    y * x * C + z * s, c + y * y * C, y * z * C - x * s,
    z * x * C - y * s, z * y * C + x * s, c + z * z * C,
  ];
}
const mul3 = (a, b) => { const m = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]; return m; };
/**
 * A pose turned by a drag on screen: `dx` degrees about screen up (the front moves right), `dy` degrees about
 * screen right (the front moves down); right / up = screen axes of the camera in world axes. Returns angles.
 * 화면 드래그로 포즈 회전: dx도 = 화면 위쪽 축 중심(앞면이 오른쪽으로), dy도 = 화면 오른쪽 축 중심(앞면이 아래로)
 */
export function turnPose(rot, right, up, dx, dy) {
  const M = mul3(axisMatrix(right, dy), mul3(axisMatrix(up, dx), rotationMatrix(rot)));
  return eulerOf(M);
}
const wrapNear = (v, ref) => v + 360 * Math.round((ref - v) / 360);
/**
 * The angles of the same orientation nearest to `ref` (so a written key continues the lanes instead of jumping
 * a full turn): both Euler solutions, each axis moved by whole turns. 같은 방향을 나타내는 각도 중 ref에 가장 가까운 것
 */
export function nearestEuler(rot, ref = { x: 0, y: 0, z: 0 }) {
  const r = { x: Number(ref?.x) || 0, y: Number(ref?.y) || 0, z: Number(ref?.z) || 0 };
  const cands = [rot, { x: rot.x + 180, y: 180 - rot.y, z: rot.z + 180 }].map((c) => ({ x: wrapNear(c.x, r.x), y: wrapNear(c.y, r.y), z: wrapNear(c.z, r.z) }));
  const dist = (c) => Math.abs(c.x - r.x) + Math.abs(c.y - r.y) + Math.abs(c.z - r.z);
  const best = dist(cands[1]) < dist(cands[0]) - 1e-9 ? cands[1] : cands[0];
  const r2 = (v) => Math.round(v * 100) / 100;
  return { x: r2(best.x), y: r2(best.y), z: r2(best.z) };
}
/**
 * The pose being turned by hand on screen (not yet written), per studio: { x, y, z } degrees, or none.
 * A studio draws it in place of the lanes while it is set; it is never stored and never used by an export.
 * 손으로 돌리는 중인(아직 기록 안 한) 포즈. 설정돼 있는 동안 화면에서 레인 대신 그려짐. 저장·내보내기에는 쓰지 않음.
 */
const poses = new Map();
export const viewPoseOf = (studio) => poses.get(studio) || null;
export function setViewPose(studio, rot) { if (rot) poses.set(studio, { x: rot.x, y: rot.y, z: rot.z }); else poses.delete(studio); }
/** Lane rotation at `sec` without the tour or the static turn (0 when no lane turns). / 레인만의 회전 */
export function laneRotationAt(studio, sec, state = appState) {
  const key = viewKeyOf(studio);
  const lanes = viewLanesOf(key, state);
  const at = viewLaneTime(viewSettingsOf(key, state), sec);
  const out = { x: 0, y: 0, z: 0 };
  for (const k of VIEW_AXES) { const l = lanes[k]; if (l?.on && l.nodes.length) out[k[1]] = valueAt(l.nodes, at); }
  return out;
}
/** Nodes with `v` at time `t` (a node within 1 ms is replaced; the new node keeps that node's curve). / t에 v 노드 넣기 */
export function putNode(nodes, t, v) {
  const out = (nodes || []).map((n) => ({ ...n }));
  const i = out.findIndex((n) => Math.abs(n.t - t) < 1e-3);
  if (i >= 0) out[i].v = v; else out.push({ t: Math.round(t * 1000) / 1000, v, c: 0 });
  return out.sort((a, b) => a.t - b.t);
}

// --------------------------------------------------------------------------
// Axis tour: rest at axis-aligned views, turn smoothly between them / 축 정렬 순회
// --------------------------------------------------------------------------

export const TOUR_TIME = Object.freeze({ min: 0, max: 120, move: 3, hold: 2 });
export const TOUR_ENDS = Object.freeze(['repeat', 'stay']);
export const TOUR_MAX_STOPS = 12;
/** Built-in stops: the view as set, and the three coordinate planes flat on screen (right, up). / 기본 정지점 */
export const TOUR_PLANES = Object.freeze({ home: null, xy: [[1, 0, 0], [0, 1, 0]], xz: [[1, 0, 0], [0, 0, 1]], yz: [[0, 1, 0], [0, 0, 1]] });
const tourSec = (v, def) => { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.max(TOUR_TIME.min, Math.min(TOUR_TIME.max, n)) * 100) / 100 : def; };
/** Stored tour → { on, stops: [{ id, hold: number | null }], move, hold, end }. / 저장값 정규화 */
export function normalizeTour(raw) {
  const stops = (Array.isArray(raw?.stops) ? raw.stops : ['home', 'xy', 'xz', 'yz']).slice(0, TOUR_MAX_STOPS)
    .map((s) => (typeof s === 'string' ? { id: s, hold: null } : { id: String(s?.id || ''), hold: s?.hold === null || s?.hold === undefined || s?.hold === '' ? null : tourSec(s.hold, null) }))
    .filter((s) => s.id);
  return { on: raw?.on === true, stops, move: tourSec(raw?.move, TOUR_TIME.move), hold: tourSec(raw?.hold, TOUR_TIME.hold), end: TOUR_ENDS.includes(raw?.end) ? raw.end : 'repeat' };
}
/** Stops a studio offers: the built-in ones, then its own planes. [{ id, label?, right?, up? }] / 스튜디오가 제공하는 정지점 */
export function tourPlanesOf(studio) {
  let own = [];
  try { own = studios.get(studio)?.planes?.() || []; } catch { own = []; }
  return [...Object.keys(TOUR_PLANES).map((id) => ({ id, right: TOUR_PLANES[id]?.[0], up: TOUR_PLANES[id]?.[1] })), ...own.filter((p) => p?.id && !(p.id in TOUR_PLANES))];
}
/**
 * Scene rotation (matrix rows) that puts a stop flat on screen for the camera frame C (rows right, up, right × up):
 * C·M = T, so M = Cᵀ·T with T = the stop's frame. 'home' = the sliders' static turn. null = the stop cannot be used.
 * 정지점을 화면에 평평하게 놓는 장면 회전: M = Cᵀ·T
 */
function stopMatrix(plane, C, turn) {
  if (plane.id === 'home') return rotationMatrix({ x: turn[0], y: turn[1], z: turn[2] });
  const T = frameOf(plane.right, plane.up, C);
  if (!T) return null;
  const m = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] = C[0][i] * T[0][j] + C[1][i] * T[1][j] + C[2][i] * T[2][j];
  return m;
}
/** Seconds one pass of the tour takes (repeat: back to the first stop included). / 순회 한 번의 길이(초) */
export function tourLength(tour) {
  const n = tour.stops.length;
  const holds = tour.stops.reduce((a, s) => a + (s.hold ?? tour.hold), 0);
  return holds + tour.move * (tour.end === 'repeat' ? n : Math.max(0, n - 1));
}
/**
 * Where the tour is at `sec`: { i, j, f } — resting at stop i (f = 0) or f = 0…1 of the way from stop i to stop j
 * (already eased: smooth start and stop). / sec에서 순회 위치: 정지점 i에 머무름(f = 0) 또는 i → j로 f만큼 (가감속 적용)
 */
export function tourPhaseAt(tour, sec) {
  const n = tour.stops.length;
  if (!n) return null;
  const total = tourLength(tour);
  let s = Math.max(0, Number(sec) || 0);
  if (n === 1 || !(total > 0)) return { i: 0, j: 0, f: 0 };
  if (tour.end === 'repeat') s %= total; else if (s >= total) return { i: n - 1, j: n - 1, f: 0 };
  for (let i = 0; i < n; i++) {
    const h = tour.stops[i].hold ?? tour.hold;
    if (s < h) return { i, j: i, f: 0 };
    s -= h;
    const last = i === n - 1;
    if (last && tour.end !== 'repeat') return { i, j: i, f: 0 };
    if (s < tour.move) { const u = s / tour.move; return { i, j: last ? 0 : i + 1, f: u * u * (3 - 2 * u) }; }
    s -= tour.move;
  }
  return { i: 0, j: 0, f: 0 };
}
/** Rotation of the axis tour at `sec`: { x, y, z, abs: true } (degrees), or null when it cannot run. / 축 정렬 순회의 회전 */
export function tourRotationAt(studio, sec, tour) {
  const reg = studios.get(studio);
  let cam = null;
  try { cam = reg?.camera?.() || null; } catch { cam = null; }
  const C = cam ? frameOf(cam.right, cam.up) : null;
  if (!C) return null;
  let turn = [0, 0, 0];
  try { turn = viewTurnOf(reg.turn?.()); } catch { turn = [0, 0, 0]; }
  const planes = tourPlanesOf(studio);
  // stops whose plane is gone (an axis no longer mapped) are passed over / 없어진 평면의 정지점은 건너뜀
  const stops = [];
  for (const s of tour.stops) { const p = planes.find((q) => q.id === s.id); const m = p ? stopMatrix(p, C, turn) : null; if (m) stops.push({ ...s, m }); }
  const ph = tourPhaseAt({ ...tour, stops }, sec);
  if (!ph) return null;
  const m = ph.f > 0 ? matOfQuat(slerp(quatOf(stops[ph.i].m), quatOf(stops[ph.j].m), ph.f)) : stops[ph.i].m;
  return { ...eulerOf(m), abs: true };
}

// --------------------------------------------------------------------------
// Presets: node lists per axis for a timeline of T seconds / 프리셋
// --------------------------------------------------------------------------

const r3 = (v) => Math.round(v * 1000) / 1000;
const SINE_C = 1.76; // segment curvature whose half-way point matches a quarter sine (0.707) / 사인 1/4 주기에 맞는 곡률
/** 0 → `deg` in a straight line (c bends it: > 0 starts slowly). / 0에서 deg까지 */
const ramp = (T, deg, c = 0) => [{ t: 0, v: 0, c }, { t: r3(T), v: deg, c: 0 }];
/** Sine-like swing ±amp, `cycles` periods in T; phase 0 starts at 0, phase 0.25 starts at +amp. / 사인형 흔들림 */
function swing(T, amp, cycles, phase = 0) {
  const q = T / (cycles * 4);
  const out = [];
  const k0 = Math.round(phase * 4);
  for (let i = 0; i <= cycles * 4; i++) {
    const k = (((i + k0) % 4) + 4) % 4; // 0: zero rising, 1: +amp, 2: zero falling, 3: −amp
    const v = k === 1 ? amp : k === 3 ? -amp : 0;
    out.push({ t: r3(i * q), v, c: k === 0 || k === 2 ? -SINE_C : SINE_C }); // away from 0: fast then slow / 0에서 멀어질 때 빠르게 시작
  }
  return out;
}
const cyclesFor = (T, period) => Math.max(1, Math.min(24, Math.round(T / period)));

export const VIEW_PRESETS = Object.freeze([
  { id: 'drift', build: (T) => ({ rz: ramp(T, 45) }) },
  { id: 'turntable', build: (T) => ({ rz: ramp(T, 360) }) },
  { id: 'sway', build: (T) => ({ rz: swing(T, 20, cyclesFor(T, 16)) }) },
  { id: 'orbitNod', build: (T) => ({ rz: ramp(T, 360), rx: swing(T, 12, cyclesFor(T, 12)) }) },
  { id: 'wobble', build: (T) => ({ rx: swing(T, 8, cyclesFor(T, 10)), ry: swing(T, 8, cyclesFor(T, 10), 0.25), rz: swing(T, 15, cyclesFor(T, 20)) }) },
  { id: 'accel', build: (T) => ({ rz: ramp(T, 720, 3) }) },
  { id: 'tumble', build: (T) => ({ rx: ramp(T, 360), ry: ramp(T, 180), rz: ramp(T, -360) }) },
]);

/** Smallest lane range (± degrees) that holds every node. / 모든 노드가 들어가는 가장 작은 범위 */
export function rangeFor(nodes, atLeast = 30) {
  const peak = Math.max(0, ...(nodes || []).map((n) => Math.abs(Number(n.v) || 0)));
  return VIEW_RANGES.find((r) => r >= Math.max(peak, atLeast)) || VIEW_RANGES[VIEW_RANGES.length - 1];
}

/** A stored view lane. / 저장용 시점 레인 */
export function makeViewLane(axis, { range = 360, nodes = [], id } = {}) {
  return { id: id || uid('view'), mod: VIEW_MOD, tool: VIEW_TOOL, toolTitle: 'View', pid: axis, label: axis[1].toUpperCase(), min: -range, max: range, step: 0.1, on: true, show: true, path: null, nodes };
}

registerSelfCheck('View rotation: matrix order, inverse, lanes → angles, presets', (a) => {
  const near3 = (v, w, msg) => a.ok(v.every((x, i) => Math.abs(x - w[i]) < 1e-9), `${msg} (${v.map((x) => x.toFixed(3)).join(', ')})`);
  near3(rotate(rotationMatrix({ z: 90 }), 1, 0, 0), [0, 1, 0], 'Z +90° turns +x to +y');
  near3(rotate(rotationMatrix({ x: 90 }), 0, 1, 0), [0, 0, 1], 'X +90° turns +y to +z');
  near3(rotate(rotationMatrix({ y: 90 }), 0, 0, 1), [1, 0, 0], 'Y +90° turns +z to +x');
  near3(rotate(rotationMatrix({ x: 90, z: 90 }), 0, 1, 0), [0, 0, 1], 'X is applied before Z');
  const m = rotationMatrix({ x: 33, y: -71, z: 205 });
  near3(rotateInv(m, ...rotate(m, 0.3, -2, 5)), [0.3, -2, 5], 'inverse turn restores the point');
  const st = { studioParams: { [AUTOMATION_KEY]: { s: { lanes: [makeViewLane('rz', { nodes: [{ t: 0, v: 0, c: 0 }, { t: 10, v: 360, c: 0 }] }), { ...makeViewLane('rx', { nodes: [{ t: 0, v: 40, c: 0 }] }), on: false }, { id: 'p', mod: 'm', tool: 'rack', pid: '0|x', nodes: [{ t: 0, v: 1 }] }] } } } };
  const r = viewRotationAt('s', 2.5, st);
  a.ok(r && Math.abs(r.z - 90) < 1e-9 && r.x === 0, 'lane value at the time; a lane that is off does not turn');
  a.equal(viewRotationAt('none', 1, st), null, 'no lanes = no rotation');
  a.equal(addViewTurn(null, [0, 0, 0]), null, 'no static turn and no lanes = no rotation');
  a.ok(addViewTurn(r, [10, 0, -400]).x === 10 && Math.abs(addViewTurn(r, [10, 0, -400]).z - (90 - 180)) < 1e-9, 'static turn is added to the lanes (clamped to ±180°)');
  st.studioParams[AUTOMATION_KEY].s.view = { mode: 'loop', period: 4 };
  a.ok(Math.abs(viewRotationAt('s', 9, st).z - 36) < 1e-9, 'loop: the first period repeats (9 s → 1 s of a 4 s period)');
  a.equal(viewSettingsOf('s', { studioParams: {} }).mode, 'timeline', 'default extent = the whole timeline');
  a.ok(viewSettingsOf('s', st).lock === 'off' && viewSettingsOf('s', st).follow === false, 'listener lock is off by default');
  a.equal(viewSettingsOf('s', { studioParams: { [AUTOMATION_KEY]: { s: { view: { lock: 'yaw', follow: true } } } } }).lock, 'yaw', 'listener lock is read from the settings');
  delete st.studioParams[AUTOMATION_KEY].s.view;
  a.equal(Object.keys(viewLanesOf('s', st)).sort().join(), 'rx,rz', 'parameter lanes are not view lanes');
  for (const p of VIEW_PRESETS) {
    const b = p.build(30);
    const ok = Object.entries(b).every(([k, ns]) => VIEW_AXES.includes(k) && ns.length >= 2 && ns.every((n, i) => Number.isFinite(n.v) && (i === 0 || n.t >= ns[i - 1].t)) && ns[ns.length - 1].t <= 30 + 1e-9);
    a.ok(ok, `preset ${p.id}: nodes in order inside the timeline`);
  }
  const sw = VIEW_PRESETS.find((p) => p.id === 'sway').build(16).rz;
  a.ok(Math.abs(valueAt(sw, 2) - 20 * Math.sin(Math.PI / 4)) < 0.2, 'swing follows a sine between its nodes');
  a.equal(rangeFor([{ v: -700 }]), 720, 'range holds the largest angle');
  a.equal(rangeFor([{ v: 12 }, { v: -12 }]), 30, 'a small swing gets a narrow lane');
  // axis tour / 축 정렬 순회
  for (const e of [{ x: 33, y: -71, z: 205 }, { x: 10, y: 90, z: 0 }, { x: -120, y: 15, z: -60 }]) {
    const m0 = rotationMatrix(e);
    const m1 = rotationMatrix(eulerOf(m0));
    a.ok(m0.every((v, i) => Math.abs(v - m1[i]) < 1e-9), `angles of a matrix give the matrix back (${e.x}, ${e.y}, ${e.z})`);
  }
  const mq = rotationMatrix({ x: 33, y: -71, z: 205 });
  a.ok(matOfQuat(quatOf(mq)).every((v, i) => Math.abs(v - mq[i]) < 1e-9), 'matrix → quaternion → matrix');
  const tour = normalizeTour({ on: true, stops: ['home', { id: 'xy', hold: 4 }, 'yz'], move: 3, hold: 2, end: 'repeat' });
  a.equal(tourLength(tour), 2 + 4 + 2 + 3 * 3, 'tour length = rests + moves (repeat: back to the first stop)');
  a.equal(tourLength({ ...tour, end: 'stay' }), 2 + 4 + 2 + 2 * 3, 'tour that stays at the last stop has one move less');
  a.ok(tourPhaseAt(tour, 1).i === 0 && tourPhaseAt(tour, 1).f === 0, 'tour rests at the first stop first');
  a.ok(tourPhaseAt(tour, 3.5).i === 0 && tourPhaseAt(tour, 3.5).j === 1 && Math.abs(tourPhaseAt(tour, 3.5).f - 0.5) < 1e-9, 'half-way through a move = half the turn (eased)');
  a.ok(tourPhaseAt(tour, 2.3).f < 0.1 * 0.5, 'a move starts slowly');
  a.ok(tourPhaseAt(tour, 6).i === 1 && tourPhaseAt(tour, 8.9).f === 0, 'a stop\'s own rest time is used');
  a.ok(tourPhaseAt(tour, 16).j === 0 && tourPhaseAt(tour, 17 + 1).i === 0, 'repeat: the last stop turns back to the first');
  a.ok(tourPhaseAt({ ...tour, end: 'stay' }, 500).i === 2, 'stay: the view rests at the last stop');
  const keep = studios.get('tourcheck');
  const az = 35 * RAD, el = 28 * RAD;
  registerView3d('tourcheck', { camera: () => ({ right: [Math.cos(az), -Math.sin(az), 0], up: [Math.sin(az) * Math.sin(el), Math.cos(az) * Math.sin(el), Math.cos(el)] }), planes: () => [{ id: 'ax:0-1', right: [1, 1, 0], up: [1, 0.2, 1] }] });
  const seen = (rot, v) => { const C = frameOf([Math.cos(az), -Math.sin(az), 0], [Math.sin(az) * Math.sin(el), Math.cos(az) * Math.sin(el), Math.cos(el)]); const p = rotate(rotationMatrix(rot), v[0], v[1], v[2]); return [dot(C[0], p), dot(C[1], p)]; };
  const t2 = normalizeTour({ on: true, stops: ['xy', 'xz', 'ax:0-1', 'gone'], move: 2, hold: 1 });
  const r0 = tourRotationAt('tourcheck', 0.5, t2);
  near3([...seen(r0, [1, 0, 0]), ...seen(r0, [0, 1, 0])].slice(0, 3), [1, 0, 0], 'x–y stop: +x points right on screen');
  a.ok(Math.abs(seen(r0, [0, 1, 0])[1] - 1) < 1e-9 && Math.hypot(...seen(r0, [0, 0, 1])) < 1e-9, 'x–y stop: +y points up, z points at the viewer');
  const r1 = tourRotationAt('tourcheck', 3.5, t2);
  a.ok(Math.abs(seen(r1, [0, 0, 1])[1] - 1) < 1e-9 && Math.abs(seen(r1, [1, 0, 0])[0] - 1) < 1e-9, 'x–z stop: +x right, +z up');
  const r2 = tourRotationAt('tourcheck', 6.5, t2);
  const s2 = seen(r2, [Math.SQRT1_2, Math.SQRT1_2, 0]);
  a.ok(Math.abs(s2[0] - 1) < 1e-9 && Math.abs(s2[1]) < 1e-9 && Math.abs(seen(r2, [1, 0.2, 1])[1]) > 0.5, 'mapped axes: the first lies along screen right, the second in the screen plane above it');
  a.ok(r2.abs && addViewTurn(r2, [50, 0, 0]) === r2, 'the tour is the whole orientation (the static turn is not added)');
  a.equal(tourLength({ ...t2, stops: t2.stops.slice(0, 3) }), 9, 'three usable stops');
  a.ok(tourPhaseAt({ ...t2, stops: t2.stops.slice(0, 3) }, 8.5).j === 0, 'a stop whose plane is gone is passed over');
  // pose keys / 포즈 키
  const front = [0, 0, 1], R0 = [1, 0, 0], U0 = [0, 1, 0]; // camera looking down −z: front of the scene = +z / 카메라
  const p1 = turnPose({ x: 0, y: 0, z: 0 }, R0, U0, 30, 0);
  const f1 = rotate(rotationMatrix(p1), ...front);
  a.ok(f1[0] > 0.49 && Math.abs(f1[1]) < 1e-9, 'drag right: the front of the scene moves right');
  const f2 = rotate(rotationMatrix(turnPose({ x: 0, y: 0, z: 0 }, R0, U0, 0, 30)), ...front);
  a.ok(f2[1] < -0.49 && Math.abs(f2[0]) < 1e-9, 'drag down: the front of the scene moves down');
  const base = { x: 20, y: -10, z: 50 };
  const tp = turnPose(base, R0, U0, 0, 0);
  a.ok(rotationMatrix(tp).every((v, i) => Math.abs(v - rotationMatrix(base)[i]) < 1e-9), 'no drag = the same pose');
  const ne = nearestEuler({ x: 10, y: 0, z: -170 }, { x: 0, y: 0, z: 350 });
  a.ok(ne.z === 190 && ne.x === 10, 'a key continues a lane past a full turn instead of jumping back');
  const ne2 = nearestEuler({ x: -170, y: 20, z: -170 }, { x: 0, y: 160, z: 0 });
  a.ok(rotationMatrix(ne2).every((v, i) => Math.abs(v - rotationMatrix({ x: -170, y: 20, z: -170 })[i]) < 1e-6) && Math.abs(ne2.y - 160) < 1e-6, 'the other Euler solution is taken when it is nearer (same orientation)');
  const pn = putNode([{ t: 0, v: 0, c: 0 }, { t: 4, v: 90, c: 2 }], 4.0004, 45);
  a.ok(pn.length === 2 && pn[1].v === 45 && pn[1].c === 2, 'a key at an existing node replaces its value');
  a.ok(putNode(pn, 2, 10).map((n) => n.t).join() === '0,2,4', 'a new key is put in time order');
  const mid = tourRotationAt('tourcheck', 2, t2);
  a.ok(seen(mid, [0, 1, 0])[1] > 0.3 && seen(mid, [0, 0, 1])[1] > 0.3, 'between two stops the view is part-way');
  if (keep) studios.set('tourcheck', keep); else studios.delete('tourcheck');
});
