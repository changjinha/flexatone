/**
 * Flexatone — studios/space/space-scene3d.js
 * Space Studio UI tier: (1) the node editor shared by every orthographic view (select / drag
 * nodes and handles, insert on the curve, append), (2) the three extra views of the quad layout —
 * front (XZ), side (YZ) and the orbit-camera perspective view.
 * 스페이스 스튜디오 UI: (1) 모든 정사영 뷰가 공유하는 노드 편집기 (노드·핸들 선택/드래그, 곡선 위 삽입,
 * 끝에 추가), (2) quad 배치의 추가 뷰 셋 — 정면(XZ)·측면(YZ)·궤도 카메라 원근 뷰.
 *
 * Layer note / 계층 메모: UI-tier file inside the studio folder; only space-panels.js and
 * space-canvases.js import it. The view mathematics is in the pure space-views.js.
 * Editing happens in the orthographic views only (each changes the two coordinates of its plane);
 * the perspective view is for looking: drag = orbit, wheel = size of the checked views, click a node = select.
 * 편집은 정사영 뷰에서만 (각 뷰는 자기 평면의 두 좌표만 바꿈). 원근 뷰는 보기 전용.
 */

import { roomOf } from './space-room.js';
import { frameSkips } from '../../ui/frame-mask.js';
import { clamp, roundTo } from '../../core/math-utils.js';
import { t } from '../../core/i18n.js';
import { endHistoryGesture, appState } from '../../core/state.js';
import { getKinematics, trajectoryPolyline, wavefrontRings, sampleBake, effectiveC, MAX_RINGS, listenerStateAt, getListenerMotion, listenerFrame } from './space-engine.js';
import { getSpaceParams, editSpace, getActiveSource, isSourceAudible, getSpaceBake, getSpaceDocTarget } from './space-doc.js'; // the document on screen: studio or Space Master / 화면의 문서
import { orthoView, perspView, worldNodes, splineClosed, handlePoints, hitNode, hitHandle, nearestOnSpline, moveNode, offsetNodes, moveHandle, insertNode, appendNode, deleteNodes, liftForZ, VIEW_PLANES, viewSpanOf, viewZoomOf, zoomCheckedViews, viewOffsetOf, viewsLinked, setViewOffset, orthoCentre, perspOffsetOf, setPerspOffset } from './space-views.js';
import { sizeCanvas2d } from '../../ui/canvas-size.js';
import { sourceLooks, GHOST, getNodeScale } from './space-emphasis.js';
import { monitorBg } from '../../ui/monitor-bg.js';
import { registerView3d, viewRotationAt, viewSettingsOf, viewKeyOf, addViewTurn, viewPoseOf } from '../../core/view-rotation.js';

// View rotation (Timeline ⟳, core/view-rotation.js): the perspective view turns over time; it shows in the quad layout.
// 시점 회전: 원근 뷰가 시간에 따라 회전 — quad 배치에서 보임.
registerView3d('space', {
  // the Space Master (Manager) keeps its own lanes / 스페이스 마스터는 자체 레인을 가짐
  key: () => (getSpaceDocTarget() === 'master' ? 'space@master' : 'space'),
  length: () => Number(getSpaceParams().length) || 0,
  hidden: () => getSpaceParams().view3d?.layout !== 'quad',
  reveal: () => editSpace((d) => { d.view3d.layout = 'quad'; }, { history: false }),
  listener: true, // the view can be locked to the listener / 청취자 고정 가능
  // axis tour: screen right / up of the orbit camera (see perspView), and the sliders' static turn
  // 축 정렬 순회: 궤도 카메라의 화면 오른쪽·위쪽 (perspView 참고), 슬라이더 고정 회전
  camera: () => {
    const v = getSpaceParams().view3d || {};
    const az = (Number(v.az) || 0) * Math.PI / 180;
    const el = clamp(Number(v.el) || 0, -89, 89) * Math.PI / 180;
    return { right: [Math.cos(az), -Math.sin(az), 0], up: [Math.sin(az) * Math.sin(el), Math.cos(az) * Math.sin(el), Math.cos(el)] };
  },
  turn: () => getSpaceParams().view3d?.vr,
});

/**
 * Listener lock of the perspective view (View rotation settings: lock / follow) for the listener state L:
 * { c, lock } — c = the point the view looks at (the listener when it follows), lock = { m, pivot } for perspView
 * (m rows = the listener's right / front / up: its front keeps the +y direction of the view), or null.
 * 원근 뷰의 청취자 고정: c = 뷰 중심 (따라가기면 청취자), lock = perspView용 { m, pivot }
 */
export function perspListenerLock(doc, L) {
  const s = viewSettingsOf(viewKeyOf('space'));
  const pivot = { x: L.x, y: L.y, z: Number(L.z) || 0 };
  const base = s.follow ? pivot : viewCentre(doc);
  const [ox, oy, oz] = perspOffsetOf(doc); // axis scroll (ui/view-scroll.js) / 축 스크롤
  const c = { x: base.x + ox, y: base.y + oy, z: base.z + oz };
  if (s.lock === 'off') return { c, lock: null };
  const full = s.lock === 'full';
  const fr = listenerFrame(Number(L.headingDeg) || 0, full ? Number(L.pitchDeg) || 0 : 0, full ? Number(L.rollDeg) || 0 : 0);
  return { c, lock: { m: [...fr.r, ...fr.f, ...fr.u], pivot } };
}

// --------------------------------------------------------------------------
// Axis scroll of the perspective view (sliders under it: ui/view-scroll.js) / 원근 뷰의 축 스크롤
// --------------------------------------------------------------------------

const boundsMemo = new WeakMap();
/** Box of the listener and every trajectory, per document. / 청취자와 모든 궤적의 상자 */
function sceneBounds(doc) {
  let b = boundsMemo.get(doc);
  if (b) return b;
  const z0 = Number(doc.listener.z) || 0;
  b = { x: [doc.listener.x, doc.listener.x], y: [doc.listener.y, doc.listener.y], z: [Math.min(0, z0), Math.max(0, z0)] };
  for (const s of doc.sources) for (const q of trajectoryPolyline(s, doc)) for (const a of ['x', 'y', 'z']) {
    const v = Number(q[a]) || 0;
    if (v < b[a][0]) b[a][0] = v;
    if (v > b[a][1]) b[a][1] = v;
  }
  boundsMemo.set(doc, b);
  return b;
}
/** Rotation of the perspective view at scene time T: the Timeline ⟳ lanes plus the static turn of the sliders. / 원근 뷰의 회전: 레인 + 슬라이더 고정 회전 */
// A pose being turned with ◆ Key (ui/view-rotation.js) shows only while stopped: playback and video frames follow the lanes.
// ◆ 키로 돌리는 중인 포즈는 정지 중에만 보임 — 재생·동영상 프레임은 레인을 따름
const playingNow = () => { const tr = appState.transport; return !!tr.playing && tr.playheadSec >= 0; };
export const perspRotation = (doc, T) => addViewTurn((playingNow() ? null : viewPoseOf('space')) || viewRotationAt('space', T), doc.view3d?.vr);
/** Does the slider move the shared centre (every view linked, not centred on the listener)? / 공용 중심을 옮기는가 */
const perspScrollShared = (doc) => viewsLinked(doc) && !viewSettingsOf(viewKeyOf('space')).follow;
/**
 * Slider state per axis for the listener state L: value = where the perspective view looks (metres), range = the
 * scene's box plus half a view width, home = the middle of the box (shared centre) or no own offset.
 * 축별 슬라이더 상태: 값 = 원근 뷰가 바라보는 점 (m), 범위 = 장면 상자 + 뷰 폭의 절반, 기준 = 상자 가운데 / 자체 오프셋 없음
 */
export function perspScrollState(doc, L) {
  const { c } = perspListenerLock(doc, L);
  const off = perspOffsetOf(doc);
  const shared = perspScrollShared(doc);
  const b = sceneBounds(doc);
  const pad = Math.max(5, 0.5 * (Number(doc.view.span) || 0));
  const out = {};
  ['x', 'y', 'z'].forEach((a, i) => {
    const mid = 0.5 * (b[a][0] + b[a][1]);
    out[a] = { value: roundTo(c[a], 2), min: roundTo(Math.min(b[a][0] - pad, c[a]), 2), max: roundTo(Math.max(b[a][1] + pad, c[a]), 2), step: 0.1, home: roundTo(shared ? mid + off[i] : c[a] - off[i], 2) };
  });
  return out;
}
/**
 * Put the perspective view's centre at `value` along `axis` on a document draft. Every view checked (and the view
 * not centred on the listener): the shared centre moves, so the other views follow; otherwise the perspective
 * view's own offset. / 원근 뷰 중심을 axis 축에서 value로: 모두 체크(청취자 중심 아님) = 공용 중심, 아니면 원근 뷰 자체 오프셋
 */
export function setPerspScroll(d, L, axis, value) {
  const i = { x: 0, y: 1, z: 2 }[axis];
  const off = perspOffsetOf(d);
  const { c } = perspListenerLock(d, L);
  if (perspScrollShared(d)) {
    const v = roundTo(value - off[i], 2);
    if (axis === 'x') d.view.cx = v; else if (axis === 'y') d.view.cy = v; else d.view3d.cz = v;
    return;
  }
  off[i] += value - c[axis];
  setPerspOffset(d, off);
}

const FONT = '11px ui-monospace, Menlo, monospace';

/**
 * Source-name label next to a source dot; size from doc.view3d.nameSize (0 = hidden, 0.5 = 11 px, 1 = 22 px).
 * Shared by the top view (space-canvases.js) and the front / side / perspective views; the video export
 * (ui/studio-video.js) changes nameSize for the recording only.
 * 음원 점 옆의 이름 라벨. 크기 = view3d.nameSize (0 끔 · 0.5 = 11px · 1 = 22px).
 */
export function drawSourceName(ctx, doc, name, x, y) {
  const k = clamp(Number(doc?.view3d?.nameSize ?? 0.5), 0, 1);
  if (!(k > 0.001) || !name) return;
  const px = Math.max(4, 22 * k);
  const f = px / 11;
  const prev = ctx.font;
  ctx.font = `${px.toFixed(1)}px ui-monospace, Menlo, monospace`;
  ctx.fillStyle = '#d6dae1';
  ctx.fillText(name, x + 9 * Math.max(1, f * 0.8), y - 8 * f);
  ctx.font = prev;
}

function alpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
function niceStep(pxPerUnit, minPx) {
  for (const s of [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) if (s * pxPerUnit >= minPx) return s;
  return 2000;
}

/** Vertical centre of the front / side views: stored, or the middle of everything. / z 중심 */
export function viewCentre(doc) {
  let cz = typeof doc.view3d?.cz === 'number' ? doc.view3d.cz : NaN;
  if (!Number.isFinite(cz)) {
    let lo = Math.min(0, Number(doc.listener.z) || 0);
    let hi = Math.max(0, Number(doc.listener.z) || 0);
    for (const s of doc.sources) for (const q of trajectoryPolyline(s, doc)) { lo = Math.min(lo, q.z || 0); hi = Math.max(hi, q.z || 0); }
    cz = 0.5 * (lo + hi);
  }
  return { x: doc.view.cx, y: doc.view.cy, z: cz };
}

/** The box of the room (its 12 edges) when box reflections are on. `toPx(point) → {x, y}`. / 방의 상자 (모서리 12개) */
export function drawRoomBox(ctx, doc, toPx) {
  const q = doc.room?.quality;
  if (q !== 'first' && q !== 'second') return;
  const r = roomOf(doc);
  const X = [r.cx - r.w / 2, r.cx + r.w / 2], Y = [r.cy - r.d / 2, r.cy + r.d / 2], Z = [r.floorZ, r.floorZ + r.h];
  ctx.save();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([]);
  const edge = (a, b) => { const p = toPx(a); const s = toPx(b); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(s.x, s.y); ctx.stroke(); };
  for (const i of [0, 1]) for (const j of [0, 1]) {
    edge({ x: X[0], y: Y[i], z: Z[j] }, { x: X[1], y: Y[i], z: Z[j] });
    edge({ x: X[i], y: Y[0], z: Z[j] }, { x: X[i], y: Y[1], z: Z[j] });
    edge({ x: X[i], y: Y[j], z: Z[0] }, { x: X[i], y: Y[j], z: Z[1] });
  }
  ctx.restore();
}

/** The listener's path (dashed) when the listener moves. `toPx(point) → {x, y}`. / 청취자 경로 (점선) */
export function drawListenerPath(ctx, doc, toPx) {
  const lm = getListenerMotion(doc);
  if (!lm) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(214, 218, 225, 0.7)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  for (let i = 0; i <= 160; i++) {
    const st = lm.kin.stateAt((i / 160) * lm.kin.dur);
    const p = toPx(st);
    if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.restore();
}

// ==========================================================================
// Node editor (one per workspace) / 노드 편집기 (작업 공간당 하나)
// ==========================================================================

/**
 * @param {{ requestRender: (scopes: string[]) => void, sceneTime: () => number }} o
 */
export function createNodeEditor({ requestRender }) {
  let sel = []; // selected node ids of the active source / 활성 음원의 선택된 노드 id
  let drag = null;
  let target = 'source'; // 'source' = the active source's path, 'listener' = the listener's path / 편집 대상
  const listeners = new Set();
  const changed = () => { for (const fn of listeners) fn(); requestRender(['space']); };
  const activeSpline = (doc = getSpaceParams()) => {
    if (target === 'listener') { // the listener's path as a pseudo-source / 청취자 경로를 유사 음원으로
      const mv = doc.listener.move;
      return mv?.on && mv.path.type === 'spline' ? { id: 'listener', color: '#d6dae1', path: mv.path } : null;
    }
    const s = getActiveSource(doc);
    return s && s.path.type === 'spline' ? s : null;
  };
  const cleanSel = (src) => { const ids = new Set((src?.path.spline.nodes || []).map((n) => n.id)); sel = sel.filter((id) => ids.has(id)); return sel; };
  const editSpline = (fn, ck) => editSpace((d) => {
    if (target === 'listener') { const p = d.listener.move?.path; if (p?.type === 'spline') fn(p.spline, p, d); return; }
    const s = getActiveSource(d);
    if (s?.path.type === 'spline') fn(s.path.spline, s.path, d);
  }, { coalesceKey: ck });

  return {
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Which path the views edit: 'source' (active source) or 'listener'. / 뷰가 편집하는 경로 */
    target: () => target,
    setTarget(v) { target = v === 'listener' ? 'listener' : 'source'; sel = []; changed(); },
    activePath: () => activeSpline()?.path || null,
    selection() { return cleanSel(activeSpline()).slice(); },
    select(ids) { sel = ids.slice(); changed(); },
    isDragging: () => !!drag,
    /** Delete the selected nodes; false when nothing was selected. / 선택 노드 삭제 */
    deleteSelection() {
      const src = activeSpline();
      if (!src || !cleanSel(src).length) return false;
      const ids = sel.slice();
      editSpline((sp) => { deleteNodes(sp, ids); });
      endHistoryGesture();
      sel = [];
      changed();
      return true;
    },

    /** Draw nodes, the control polygon and the handles of selected nodes on an ortho / persp view. */
    draw(ctx, view) {
      const src = activeSpline();
      const k = getNodeScale(); // 0 = hidden (video export) / 0이면 숨김
      if (!src || k <= 0) return;
      const nodes = worldNodes(src.path);
      const closed = splineClosed(src.path.spline);
      cleanSel(src);
      ctx.save();
      ctx.font = k === 1 ? FONT : `${Math.max(4, Math.round(11 * k))}px ui-monospace, Menlo, monospace`;
      nodes.forEach((n, i) => {
        const q = view.toPx(n);
        const on = sel.includes(n.id);
        if (on) {
          const hp = handlePoints(nodes, closed, i);
          for (const side of ['in', 'out']) {
            const e = view.toPx(hp[side]);
            if (Math.hypot(e.x - q.x, e.y - q.y) < 1) continue;
            ctx.strokeStyle = 'rgba(248, 250, 252, 0.6)';
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(e.x, e.y); ctx.stroke();
            ctx.fillStyle = n.tangent === 'free' ? '#fbbf24' : '#939ba8';
            ctx.beginPath(); ctx.arc(e.x, e.y, 4 * k, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.fillStyle = on ? src.color : '#12151b';
        ctx.strokeStyle = on ? '#f5f6f8' : src.color;
        ctx.lineWidth = Math.max(0.75, 2 * k);
        ctx.fillRect(q.x - 5 * k, q.y - 5 * k, 10 * k, 10 * k);
        ctx.strokeRect(q.x - 5 * k, q.y - 5 * k, 10 * k, 10 * k);
        ctx.fillStyle = '#b9c0ca';
        ctx.fillText(String(i + 1), q.x + 8 * k, q.y - 7 * k);
      });
      ctx.restore();
    },

    /** Pointer down on an orthographic view. Returns true when the node editor took the gesture. */
    down(e, view, p, tool) {
      const doc = getSpaceParams();
      const src = activeSpline(doc);
      if (!src) return false;
      const nodes = worldNodes(src.path);
      const closed = splineClosed(src.path.spline);
      cleanSel(src);
      const w = view.fromPx(p.x, p.y);
      if (tool === 'node') { // append after the last node; the third coordinate follows it / 끝에 추가
        const last = nodes[nodes.length - 1] || { x: 0, y: 0, z: 0 };
        const pt = { x: last.x, y: last.y, z: last.z, ...w };
        let made = null;
        editSpline((sp, path) => { if (view.plane !== 'top') liftForZ(path, pt.z); made = appendNode(sp, pt); });
        endHistoryGesture();
        if (made) sel = [made];
        changed();
        return true;
      }
      for (const id of sel) { // handles of the selected nodes first / 선택 노드의 핸들 먼저
        const i = nodes.findIndex((n) => n.id === id);
        const side = hitHandle(nodes, closed, i, view, p.x, p.y);
        if (side) { drag = { type: 'handle', id, side, plane: view.plane }; return true; }
      }
      const hit = hitNode(nodes, view, p.x, p.y);
      if (hit < 0) return false;
      const id = nodes[hit].id;
      if (e.shiftKey) sel = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
      else if (!sel.includes(id)) sel = [id];
      const origin = Object.fromEntries(nodes.map((n) => [n.id, { x: n.x, y: n.y, z: n.z }])); // world z (2-D: h) / 세계 z
      drag = { type: 'node', id, plane: view.plane, start: w, origin, moved: false };
      changed();
      return true;
    },
    move(e, view, p) {
      if (!drag) return false;
      const w = view.fromPx(p.x, p.y);
      const [a, b] = VIEW_PLANES[drag.plane];
      if (drag.type === 'node') {
        const ids = sel.includes(drag.id) ? sel.slice() : [drag.id];
        const da = w[a] - drag.start[a];
        const db = w[b] - drag.start[b];
        const origin = drag.origin;
        const plane = drag.plane;
        drag.moved = true;
        editSpline((sp, path) => {
          if (b === 'z' && Math.abs(db) > 1e-6) liftForZ(path, origin[ids[0]].z + db); // vertical drag on a 2-D path → 3-D / 수직 드래그 → 3D
          if (ids.length === 1) moveNode(sp, ids[0], plane, origin[ids[0]][a] + da, origin[ids[0]][b] + db); else offsetNodes(sp, ids, plane, da, db, origin);
        }, 'space-node-drag');
      } else {
        const { id, side, plane } = drag;
        editSpline((sp) => { moveHandle(sp, id, side, plane, w[a], w[b], { broken: e.shiftKey }); }, 'space-handle-drag');
      }
      return true;
    },
    up() {
      if (!drag) return false;
      if (drag.type !== 'node' || drag.moved) endHistoryGesture();
      drag = null;
      return true;
    },
    /** Double-click: insert a node on the curve under the pointer. / 더블클릭: 곡선 위에 노드 삽입 */
    dbl(view, p) {
      const src = activeSpline();
      if (!src) return false;
      const nodes = worldNodes(src.path);
      if (hitNode(nodes, view, p.x, p.y) >= 0) return true;
      const near = nearestOnSpline(nodes, splineClosed(src.path.spline), view, p.x, p.y);
      if (near.seg < 0 || near.dist > 10) return false;
      let made = null;
      editSpline((sp) => { made = insertNode(sp, near.seg, near.f); });
      endHistoryGesture();
      if (made) sel = [made];
      changed();
      return true;
    },
  };
}

// ==========================================================================
// Extra views of the quad layout / quad 배치의 추가 뷰
// ==========================================================================

/**
 * @param {{ front: HTMLCanvasElement, side: HTMLCanvasElement, persp: HTMLCanvasElement }} els
 * @param {{ requestRender, nodeEditor, sceneTime: () => number }} o
 */
/**
 * @param {{ requestRender: Function, nodeEditor: object, sceneTime: () => number,
 *   pose?: { active: () => boolean, drag: (dx: number, dy: number) => void } }} o
 *   pose: ◆ Key mode of the perspective view — while active, a drag turns the pose instead of the orbit camera.
 *   pose: 원근 뷰의 ◆ 키 모드 — 켜져 있으면 드래그가 궤도 카메라 대신 포즈를 돌림
 */
export function createExtraViews(els, { requestRender, nodeEditor, sceneTime, pose = null, liveView }) {
  let drag = null;
  const pos = (e, c) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const setView = (fn, opts) => liveView.set(fn, opts); // written when the drag ends (ui/live-view.js) / 끌기가 끝날 때 기록

  function sourcesAt(doc, T) {
    const out = [];
    const looks = sourceLooks(doc, T);
    for (const s of doc.sources) {
      if (!isSourceAudible(s, doc) || !looks.get(s.id).lit) continue;
      const kin = getKinematics(s, doc);
      const tau = T - kin.start;
      if (tau < 0 || tau > kin.dur) continue;
      out.push({ s, st: kin.stateAt(tau), a: looks.get(s.id).a });
    }
    return out;
  }
  // Emphasis (video export): silent sources as faint rings where they are / 강조: 조용한 음원은 흐린 고리
  function drawGhosts(ctx, doc, T, toPx, r = 5) {
    const looks = sourceLooks(doc, T);
    ctx.globalAlpha = GHOST * 1.6;
    ctx.lineWidth = 1.2;
    for (const s of doc.sources) {
      if (looks.get(s.id).lit) continue;
      const kin = getKinematics(s, doc);
      const p = toPx(kin.stateAt(clamp(T - kin.start, 0, kin.dur)));
      ctx.strokeStyle = s.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  const heardAt = (doc, bake, s, T) => {
    const b = bake.sources.get(s.id);
    const x = sampleBake(b, 'x', T);
    return Number.isFinite(x) ? { x, y: sampleBake(b, 'y', T), z: sampleBake(b, 'z', T) } : null;
  };

  function renderOrtho(canvas, plane) {
    const { ctx, w, h } = sizeCanvas2d(canvas);
    const doc = getSpaceParams();
    const bake = getSpaceBake(doc);
    const c = orthoCentre(doc, plane, viewCentre(doc)); // the view's own centre / 뷰 자체 중심
    const v = orthoView(plane, w, h, c, viewSpanOf(doc, plane)); // the view's own size / 뷰 자체 크기
    const [a, b] = VIEW_PLANES[plane];
    const T = sceneTime();
    const L = listenerStateAt(doc, T); // where the listener is now / 지금의 청취자 위치
    ctx.fillStyle = monitorBg();
    ctx.fillRect(0, 0, w, h);
    ctx.font = FONT;
    const step = niceStep(v.k, 46);
    const w0 = v.fromPx(0, h);
    const w1 = v.fromPx(w, 0);
    ctx.lineWidth = 1;
    for (let x = Math.floor(w0[a] / step) * step; x <= w1[a]; x += step) {
      const px = v.toPx({ [a]: x, [b]: 0 }).x;
      ctx.strokeStyle = 'rgba(47, 54, 65, 0.35)';
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
      ctx.fillStyle = '#6b7482';
      ctx.fillText(`${roundTo(x, 1)}`, px + 3, h - 5);
    }
    for (let z = Math.floor(w0[b] / step) * step; z <= w1[b]; z += step) {
      const py = v.toPx({ [a]: 0, [b]: z }).y;
      ctx.strokeStyle = Math.abs(z) < 1e-9 ? 'rgba(45, 212, 191, 0.55)' : 'rgba(47, 54, 65, 0.35)'; // ground z = 0 / 지면
      ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(w, py); ctx.stroke();
      ctx.fillStyle = '#6b7482';
      ctx.fillText(`${roundTo(z, 1)}`, 4, py - 3);
    }
    ctx.fillStyle = '#939ba8';
    ctx.fillText(t(`space.view.${plane}`), 24, 14); // after the view's checkbox / 체크박스 뒤
    const active = getActiveSource(doc);
    const looks = sourceLooks(doc, T, bake);
    for (const s of doc.sources) {
      const poly = trajectoryPolyline(s, doc);
      const on = s.id === active?.id;
      const aud = isSourceAudible(s, doc);
      ctx.globalAlpha = looks.get(s.id).a;
      ctx.strokeStyle = alpha(s.color, aud ? (on ? 0.85 : 0.45) : 0.18);
      ctx.lineWidth = on ? 2 : 1.2;
      ctx.beginPath();
      poly.forEach((q, i) => { const p = v.toPx(q); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    drawGhosts(ctx, doc, T, (q) => v.toPx(q), 4.5);
    const cEff = effectiveC(doc);
    const ringDt = Math.max(0.01, doc.view.span / cEff / 14);
    const third = plane === 'front' ? 'y' : 'x'; // coordinate normal to the view plane / 뷰 평면에 수직인 좌표
    const showRings = doc.view3d?.rings !== false; // ◎ toggle in the monitor toolbar / 모니터 툴바의 ◎ 토글
    for (const { s, st, a } of sourcesAt(doc, T)) {
      ctx.globalAlpha = a;
      if (showRings) for (const ring of wavefrontRings(s, doc, T, ringDt, MAX_RINGS)) {
        // cross-section of the sphere with the view plane through the listener / 청취자를 지나는 뷰 평면과 구의 단면
        const d = ring[third] - L[third];
        const rr = ring.radius * ring.radius - d * d;
        if (rr <= 0) continue;
        const p = v.toPx(ring);
        ctx.strokeStyle = alpha(s.color, 0.45 * (1 - ring.k / (MAX_RINGS + 1)));
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.sqrt(rr) * v.k, 0, Math.PI * 2); ctx.stroke();
      }
      const p = v.toPx(st);
      ctx.fillStyle = s.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, s.id === active?.id ? 6 : 4.5, 0, Math.PI * 2); ctx.fill();
      const hp = heardAt(doc, bake, s, T);
      if (hp) {
        const q = v.toPx(hp);
        const l = v.toPx(L);
        ctx.strokeStyle = alpha(s.color, 0.5);
        ctx.setLineDash([2, 4]);
        ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(l.x, l.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    drawRoomBox(ctx, doc, (q) => v.toPx(q));
    drawListenerPath(ctx, doc, (q) => v.toPx(q));
    const l = v.toPx(L);
    ctx.fillStyle = '#d6dae1';
    ctx.beginPath(); ctx.arc(l.x, l.y, 7, 0, Math.PI * 2); ctx.fill();
    nodeEditor.draw(ctx, v);
    return v;
  }

  function renderPersp() {
    const { ctx, w, h } = sizeCanvas2d(els.persp);
    const doc = getSpaceParams();
    const bake = getSpaceBake(doc);
    const T = sceneTime();
    const L = listenerStateAt(doc, T);
    const { c, lock } = perspListenerLock(doc, L); // locked to / centred on the listener (view rotation settings) / 청취자 고정·따라가기
    const v = perspView(w, h, c, doc.view.span, doc.view3d, perspRotation(doc, T), viewZoomOf(doc, 'persp'), lock);
    ctx.fillStyle = monitorBg();
    ctx.fillRect(0, 0, w, h);
    ctx.font = FONT;
    const line = (p, q) => { const a = v.project(p); const b = v.project(q); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
    // ground grid (z = 0) / 바닥 격자
    const half = doc.view.span * 0.6;
    const step = niceStep(v.k, 40);
    ctx.lineWidth = 1;
    for (let g = Math.ceil((c.x - half) / step) * step; g <= c.x + half; g += step) {
      ctx.strokeStyle = Math.abs(g) < 1e-9 ? 'rgba(56, 189, 248, 0.3)' : 'rgba(47, 54, 65, 0.3)';
      line({ x: g, y: c.y - half, z: 0 }, { x: g, y: c.y + half, z: 0 });
    }
    for (let g = Math.ceil((c.y - half) / step) * step; g <= c.y + half; g += step) {
      ctx.strokeStyle = Math.abs(g) < 1e-9 ? 'rgba(56, 189, 248, 0.3)' : 'rgba(47, 54, 65, 0.3)';
      line({ x: c.x - half, y: g, z: 0 }, { x: c.x + half, y: g, z: 0 });
    }
    ctx.fillStyle = '#939ba8';
    ctx.fillText(t('space.view.persp'), 24, 14);
    const active = getActiveSource(doc);
    const looks = sourceLooks(doc, T, bake);
    for (const s of doc.sources) {
      const poly = trajectoryPolyline(s, doc);
      const on = s.id === active?.id;
      const aud = isSourceAudible(s, doc);
      ctx.globalAlpha = looks.get(s.id).a;
      // shadow on the ground and drop lines give the depth / 바닥 그림자와 수직 낙하선으로 깊이 표시
      ctx.strokeStyle = alpha(s.color, 0.16);
      ctx.lineWidth = 1;
      ctx.beginPath();
      poly.forEach((q, i) => { const p = v.project({ x: q.x, y: q.y, z: 0 }); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.stroke();
      const drops = s.path.type === 'spline' ? worldNodes(s.path) : poly.filter((_, i) => i % 30 === 0);
      ctx.strokeStyle = alpha(s.color, 0.3);
      ctx.setLineDash([2, 3]);
      for (const q of drops) if (Math.abs(q.z || 0) > 1e-6) line(q, { x: q.x, y: q.y, z: 0 });
      ctx.setLineDash([]);
      ctx.strokeStyle = alpha(s.color, aud ? (on ? 0.9 : 0.5) : 0.2);
      ctx.lineWidth = on ? 2 : 1.2;
      ctx.beginPath();
      poly.forEach((q, i) => { const p = v.project(q); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    drawGhosts(ctx, doc, T, (q) => v.project(q), 5);
    for (const { s, st, a } of sourcesAt(doc, T)) {
      ctx.globalAlpha = a;
      const p = v.project(st);
      ctx.strokeStyle = alpha(s.color, 0.5);
      ctx.lineWidth = 1;
      line(st, { x: st.x, y: st.y, z: 0 });
      const sc = Math.min(1, 60 / Math.max(1e-6, st.speed * v.k));
      const tip = v.project({ x: st.x + st.vx * sc, y: st.y + st.vy * sc, z: st.z + st.vz * sc });
      ctx.strokeStyle = '#d6dae1';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
      ctx.fillStyle = s.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, (s.id === active?.id ? 7 : 5.5) * clamp(p.scale, 0.6, 1.6), 0, Math.PI * 2); ctx.fill();
      drawSourceName(ctx, doc, s.name, p.x, p.y);
      const hp = heardAt(doc, bake, s, T);
      if (hp) {
        const q = v.project(hp);
        const l = v.project(L);
        ctx.strokeStyle = alpha(s.color, 0.55);
        ctx.setLineDash([2, 4]);
        ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(l.x, l.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(q.x, q.y, 6, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    // listener with its facing direction / 청취자와 정면 방향
    drawRoomBox(ctx, doc, (q) => v.project(q));
    drawListenerPath(ctx, doc, (q) => v.project(q));
    const hd = (L.headingDeg * Math.PI) / 180;
    const pt = (L.pitchDeg * Math.PI) / 180;
    const nl = 4 * (doc.view.span / 120);
    const nose = { x: L.x + nl * Math.sin(hd) * Math.cos(pt), y: L.y + nl * Math.cos(hd) * Math.cos(pt), z: L.z + nl * Math.sin(pt) };
    const l = v.project(L);
    const nz = v.project(nose);
    ctx.strokeStyle = '#d6dae1';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(nz.x, nz.y); ctx.stroke();
    if (Math.abs(L.z) > 1e-6) { ctx.lineWidth = 1; ctx.setLineDash([2, 3]); line(L, { x: L.x, y: L.y, z: 0 }); ctx.setLineDash([]); }
    ctx.fillStyle = '#d6dae1';
    ctx.beginPath(); ctx.arc(l.x, l.y, 7, 0, Math.PI * 2); ctx.fill();
    nodeEditor.draw(ctx, v);
    return v;
  }

  const views = {};
  const wire = (canvas, plane) => {
    const down = (e) => {
      if (e.button !== 0 || e.altKey) return;
      const doc = getSpaceParams();
      const v = views[plane];
      if (!v) return;
      const p = pos(e, canvas);
      try { canvas.setPointerCapture?.(e.pointerId); } catch { /* synthetic pointer */ }
      if (plane !== 'persp') {
        if (nodeEditor.down(e, v, p, doc.tool)) { drag = { type: 'node' }; return; }
        drag = { type: 'pan', x: p.x, y: p.y, centre: viewCentre(doc), k: v.k, vo: viewOffsetOf(doc, plane), linked: viewsLinked(doc) };
        return;
      }
      const src = getActiveSource(doc);
      if (src?.path.type === 'spline') {
        const hit = hitNode(worldNodes(src.path), v, p.x, p.y);
        if (hit >= 0) { nodeEditor.select([src.path.spline.nodes[hit].id]); return; }
      }
      drag = pose?.active() ? { type: 'pose', x: p.x, y: p.y } : { type: 'orbit', x: p.x, y: p.y, az: doc.view3d.az, el: doc.view3d.el };
    };
    const move = (e) => {
      if (!drag) return;
      const p = pos(e, canvas);
      if (drag.type === 'node') nodeEditor.move(e, views[plane], p);
      else if (drag.type === 'pan') {
        const [a, b] = VIEW_PLANES[plane];
        const da = -(p.x - drag.x) / drag.k;
        const db = (p.y - drag.y) / drag.k;
        // not linked (some view unchecked): this view alone / 연동 아님: 이 뷰만 이동
        if (!drag.linked) { setView((d) => setViewOffset(d, plane, drag.vo[0] + da, drag.vo[1] + db)); return; }
        setView((d) => {
          const set = (axis, val) => { if (axis === 'x') d.view.cx = roundTo(val, 2); else if (axis === 'y') d.view.cy = roundTo(val, 2); else d.view3d.cz = roundTo(val, 2); };
          set(a, drag.centre[a] + da);
          set(b, drag.centre[b] + db);
        });
      } else if (drag.type === 'pose') {
        pose.drag(p.x - drag.x, p.y - drag.y); // ◆ Key: turn the scene itself / 장면 자체를 회전
        drag.x = p.x; drag.y = p.y;
      } else if (drag.type === 'orbit') {
        setView((d) => { d.view3d.az = roundTo(drag.az + (p.x - drag.x) * 0.5, 1); d.view3d.el = clamp(roundTo(drag.el + (p.y - drag.y) * 0.4, 1), -5, 89); });
      }
    };
    const up = (e) => {
      if (drag?.type === 'node') nodeEditor.up();
      const viewDrag = drag?.type === 'pan' || drag?.type === 'orbit';
      drag = null;
      try { canvas.releasePointerCapture?.(e.pointerId); } catch { /* not captured */ }
      if (viewDrag) liveView.end(); // one write, which renders in full / 한 번 기록 (전체 렌더)
      else requestRender(['space']);
    };
    const wheel = (e) => {
      e.preventDefault();
      const f = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      setView((d) => { zoomCheckedViews(d, f); }, { settle: true }); // the checked views, like the toolbar's − / + / 툴바 − / + 처럼 체크한 뷰만
    };
    const dbl = (e) => { if (plane !== 'persp' && !e.altKey && views[plane]) nodeEditor.dbl(views[plane], pos(e, canvas)); };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('dblclick', dbl);
  };
  wire(els.front, 'front');
  wire(els.side, 'side');
  wire(els.persp, 'persp');
  const ro = globalThis.ResizeObserver ? new ResizeObserver(() => requestRender(['space'])) : null;
  for (const c of [els.front, els.side, els.persp]) ro?.observe(c);

  return {
    render() {
      if (!els.front.isConnected || els.front.clientWidth < 4) return;
      // a view left out of a video render is not drawn (ui/frame-mask.js) / 동영상 렌더에서 빠진 뷰는 건너뜀
      if (!frameSkips(els.front)) views.front = renderOrtho(els.front, 'front');
      if (!frameSkips(els.side)) views.side = renderOrtho(els.side, 'side');
      if (!frameSkips(els.persp)) views.persp = renderPersp();
    },
    destroy() { ro?.disconnect(); },
  };
}
