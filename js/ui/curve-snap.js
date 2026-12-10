/**
 * Flexatone — ui/curve-snap.js
 * Layer 4 (ui): what curve snap snaps to, shared by the Glissando canvas (ui/canvases.js) and the Locate tool of
 * the other studios (ui/locate-tool.js), so both behave the same.
 *   - Reach: how close (screen px) a dragged point must come before it snaps (appState.curveSnapPx).
 *   - Local min / max: besides the start and end of the other lines, their local highest / lowest points
 *     (appState.curveSnapExtrema). A point is one when it is the highest (lowest) of its neighbourhood: the part of
 *     the line within ± "local range" of it, a share of the line's own length (appState.curveSnapLocal, 1 … 50 %).
 *     A small range finds every bump (sensitive); a large one only the main peaks and valleys.
 * 계층 4 (ui): 곡선 스냅이 붙는 점 — 글리산도 캔버스와 다른 스튜디오의 이동 도구가 함께 씀.
 *   - 거리: 끄는 점이 몇 px 안에 오면 붙는지.
 *   - 로컬 최소·최대: 다른 선의 시작·끝 외에 국소적으로 가장 높은 / 낮은 점. 그 점 주변 ±(로컬 범위 = 선 길이의 1 … 50 %)
 *     안에서 가장 높으면(낮으면) 극값. 범위가 작으면 작은 굴곡까지(민감), 크면 큰 봉우리·골짜기만.
 *
 * Imports: core/state.js.
 */

import { appState } from '../core/state.js';

export const CURVE_SNAP_PX = Object.freeze({ min: 4, max: 40, def: 12 });
export const CURVE_SNAP_LOCAL = Object.freeze({ min: 0.01, max: 0.5, def: 0.1 });
/** A peak must stand out of its neighbourhood by this much (screen px), so flat lines give none. / 최소 돌출 */
const MIN_PROMINENCE_PX = 0.75;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const num = (x, d) => (Number.isFinite(Number(x)) ? Number(x) : d);

/** Current curve-snap settings (clamped). / 지금 곡선 스냅 설정 */
export function curveSnapPrefs(s = appState) {
  return {
    px: clamp(num(s.curveSnapPx, CURVE_SNAP_PX.def), CURVE_SNAP_PX.min, CURVE_SNAP_PX.max),
    extrema: s.curveSnapExtrema !== false,
    local: clamp(num(s.curveSnapLocal, CURVE_SNAP_LOCAL.def), CURVE_SNAP_LOCAL.min, CURVE_SNAP_LOCAL.max),
  };
}

/**
 * Local highest / lowest points of one screen polyline [{x, y}] (y grows downwards). The neighbourhood is ± `frac`
 * of the polyline's x extent; the first and last points are left out (they are the line's ends). On a flat top
 * the first point counts. / 화면 폴리라인의 국소 최고·최저점 (양 끝 제외, 평평한 꼭대기는 첫 점).
 * @returns {{x:number, y:number, kind:'max'|'min'}[]} 'max' = highest on screen (highest pitch)
 */
export function localExtrema(pts, frac = CURVE_SNAP_LOCAL.def) {
  const P = (pts || []).filter((q) => q && Number.isFinite(q.x) && Number.isFinite(q.y));
  if (P.length < 3) return [];
  for (let i = 1; i < P.length; i++) if (P[i].x < P[i - 1].x) { P.sort((a, b) => a.x - b.x); break; }
  const n = P.length;
  const W = Math.max(1, frac * (P[n - 1].x - P[0].x));
  const out = [];
  let lo = 0;
  let hi = 0;
  for (let i = 1; i < n - 1; i++) {
    while (P[i].x - P[lo].x > W) lo++;
    if (hi < i) hi = i;
    while (hi + 1 < n && P[hi + 1].x - P[i].x <= W) hi++;
    const y = P[i].y;
    let top = true; // nothing in the window is higher (smaller y), and nothing before it is as high / 창 안에 더 높은 점이 없음
    let bot = true;
    let yMin = y;
    let yMax = y;
    for (let j = lo; j <= hi && (top || bot); j++) {
      if (j === i) continue;
      const yj = P[j].y;
      if (yj < y || (j < i && yj === y)) top = false;
      if (yj > y || (j < i && yj === y)) bot = false;
      if (yj < yMin) yMin = yj;
      if (yj > yMax) yMax = yj;
    }
    if (top && yMax - y >= MIN_PROMINENCE_PX) out.push({ x: P[i].x, y, kind: 'max' });
    else if (bot && y - yMin >= MIN_PROMINENCE_PX) out.push({ x: P[i].x, y, kind: 'min' });
  }
  return out;
}

/** Extrema of a polyline given as [{x, y}], [[x, y]] or pieces [[{x, y}], …]. / 여러 형태의 폴리라인 극값 */
export function polylineExtrema(poly, frac) {
  if (!Array.isArray(poly) || !poly.length) return [];
  const asPt = (q) => (Array.isArray(q) ? { x: q[0], y: q[1] } : q);
  const pieces = Array.isArray(poly[0]) && (Array.isArray(poly[0][0]) || typeof poly[0][0] === 'object') ? poly : [poly];
  return pieces.flatMap((pl) => localExtrema(pl.map(asPt), frac));
}
