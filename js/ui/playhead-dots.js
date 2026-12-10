/**
 * Flexatone — ui/playhead-dots.js
 * Layer 4 (ui): the one "playhead meets the line" highlight every studio draws. Where the playhead crosses a
 * sounding line, a dot sits on the line and moves with the playhead (while playing and while scrubbing).
 * The look is a preference of this browser (Settings → Playback): on / off, size, and colour (the line's own
 * colour or one colour for all).
 * 계층 4 (ui): 플레이헤드와 선이 만나는 점 하이라이트 (모든 스튜디오 공용). 소리 나는 선 위에 점을 찍고
 * 재생·스크럽할 때 플레이헤드와 함께 움직임. 모양은 이 브라우저의 설정 (켜기·크기·색 = 선 색 또는 한 가지 색).
 *
 * Two ways for a studio to feed it:
 *   1. it knows the value at the playhead: `dots.add(y, color)` (Chaos, Cloud, Wave, Fractal …);
 *   2. it strokes a polyline in pixels: `dots.line(pts, color)` (or `dots.feed(color).pt(x, y)` inside the
 *      stroke loop) — every crossing of the vertical line x = playhead is found (linear in between).
 * Then `dots.draw(ctx)` after the playhead line. A collector made while the dots are off draws nothing and
 * its feeds are no-ops, so callers do not have to check.
 *
 * Imports: core/state.js (self-check only).
 */

import { registerSelfCheck } from '../core/state.js';

const KEY = 'flexatone.playheadDots.v1';
export const PLAYHEAD_DOT_DEFAULTS = Object.freeze({ on: true, size: 4, follow: true, color: '#ffffff' });
export const PLAYHEAD_DOT_SIZE = Object.freeze({ min: 1.5, max: 12, step: 0.5 });

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const HEX = /^#[0-9a-f]{6}$/i;

function sanitize(o) {
  const d = PLAYHEAD_DOT_DEFAULTS;
  const size = Number(o?.size);
  return {
    on: typeof o?.on === 'boolean' ? o.on : d.on,
    size: Number.isFinite(size) ? clamp(size, PLAYHEAD_DOT_SIZE.min, PLAYHEAD_DOT_SIZE.max) : d.size,
    follow: typeof o?.follow === 'boolean' ? o.follow : d.follow,
    color: HEX.test(o?.color || '') ? o.color.toLowerCase() : d.color,
  };
}

let cfg = (() => {
  try { return sanitize(JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null')); } catch { return sanitize(null); }
})();
const listeners = new Set();

/** Current settings `{ on, size, follow, color }`. / 현재 설정 */
export function getPlayheadDots() { return { ...cfg }; }

/**
 * Change some settings; `save: false` = live preview only (e.g. while a colour picker moves).
 * 설정 바꾸기 (save: false = 저장 없이 미리보기)
 */
export function setPlayheadDots(patch = {}, { save = true } = {}) {
  cfg = sanitize({ ...cfg, ...patch });
  if (save) { try { globalThis.localStorage?.setItem(KEY, JSON.stringify(cfg)); } catch { /* session only */ } }
  for (const fn of listeners) { try { fn(getPlayheadDots()); } catch (err) { console.error(err); } }
  return getPlayheadDots();
}

/** Back to the defaults. / 기본값으로 */
export function resetPlayheadDots() {
  try { globalThis.localStorage?.removeItem(KEY); } catch { /* ignore */ }
  return setPlayheadDots({ ...PLAYHEAD_DOT_DEFAULTS }, { save: false });
}

/** Called after every change (the app redraws every monitor). Returns an unsubscribe function. / 변경 알림 */
export function onPlayheadDotsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

const px = (q) => (Array.isArray(q) ? q[0] : q.x ?? q.px);
const py = (q) => (Array.isArray(q) ? q[1] : q.y ?? q.py);

/**
 * Every y where the polyline `pts` crosses the vertical line at pixel `x` ([x, y] pairs or {x, y} / {px, py}
 * objects). A vertical run that lies on x counts once (its middle); touching end points count once.
 * 폴리라인이 세로선 x와 만나는 모든 y.
 */
export function crossingsAt(pts, x) {
  const out = [];
  if (!pts || pts.length < 1 || !Number.isFinite(x)) return out;
  if (pts.length === 1) {
    if (Math.abs(px(pts[0]) - x) <= 0.5) out.push(py(pts[0]));
    return out;
  }
  let x0 = px(pts[0]);
  let y0 = py(pts[0]);
  for (let i = 1; i < pts.length; i++) {
    const x1 = px(pts[i]);
    const y1 = py(pts[i]);
    if (Number.isFinite(x0) && Number.isFinite(x1) && Number.isFinite(y0) && Number.isFinite(y1)) {
      const lo = Math.min(x0, x1);
      const hi = Math.max(x0, x1);
      // half-open on the far end so a shared vertex is not counted twice / 공유 꼭짓점은 한 번만
      const last = i === pts.length - 1;
      if (x >= lo && (x < hi || (last && x <= hi) || (x === hi && x0 === x1))) {
        const y = hi - lo < 1e-9 ? (y0 + y1) / 2 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
        const prev = out[out.length - 1];
        if (prev === undefined || Math.abs(prev - y) > 0.5) out.push(y);
      }
    }
    x0 = x1;
    y0 = y1;
  }
  return out;
}

/**
 * A collector for one monitor and one frame. `x` = playhead pixel (null / not finite = no playhead: nothing
 * is collected). `top` / `bottom` (optional) clip the dots to the plot.
 * 모니터 한 장·한 프레임의 점 모음. x = 플레이헤드 픽셀.
 */
export function playheadDots(x, { top = -Infinity, bottom = Infinity, left = -Infinity, right = Infinity } = {}) {
  const live = cfg.on && Number.isFinite(x) && x >= left - 0.5 && x <= right + 0.5;
  const dots = [];
  const add = (y, color) => {
    if (!live || !Number.isFinite(y) || y < top - 0.5 || y > bottom + 0.5) return;
    dots.push({ y, color: color || PLAYHEAD_DOT_DEFAULTS.color });
  };
  const c = {
    /** On? (lets a caller skip computing values) / 켜져 있는지 */
    get on() { return live; },
    x,
    add(y, color) { add(y, color); return c; },
    /** a whole polyline in pixels / 픽셀 폴리라인 전체 */
    line(pts, color) { if (live) for (const y of crossingsAt(pts, x)) add(y, color); return c; },
    /** feed points one by one while stroking: `const f = dots.feed(col); … f.pt(x, y)`; `f.gap()` breaks the line. */
    feed(color) {
      let ax = NaN;
      let ay = NaN;
      return {
        pt(bx, by) {
          if (!live) return;
          if (Number.isFinite(ax) && Number.isFinite(bx)) {
            const lo = Math.min(ax, bx);
            const hi = Math.max(ax, bx);
            if (x >= lo && x < hi) add(ay + ((x - ax) / (bx - ax)) * (by - ay), color);
          } else if (Number.isFinite(bx) && Math.abs(bx - x) < 0.5) add(by, color);
          ax = bx;
          ay = by;
        },
        gap() { ax = NaN; ay = NaN; },
      };
    },
    get count() { return dots.length; },
    /** draw the collected dots (after the playhead line) / 모은 점 그리기 */
    draw(ctx) { if (live && dots.length) drawPlayheadDots(ctx, x, dots); return c; },
  };
  return c;
}

/**
 * Draw dots at pixel x: `dots` = [{ y, color }]. Colour = the line's (Follow line colour) or the set colour;
 * a dark rim keeps them readable on bright lines and heat maps.
 * x 위치에 점 그리기 (선 색 따르기 또는 지정 색, 어두운 테두리).
 */
export function drawPlayheadDots(ctx, x, dots) {
  if (!cfg.on || !Number.isFinite(x) || !dots?.length) return;
  const r = cfg.size;
  ctx.save();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  for (const d of dots) {
    if (!Number.isFinite(d.y)) continue;
    const col = cfg.follow ? (d.color || cfg.color) : cfg.color;
    ctx.beginPath();
    ctx.arc(x, d.y, r + Math.max(1, r * 0.35), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(11,13,17,0.6)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, d.y, r, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    if (r >= 3) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(245,246,248,0.85)';
      ctx.stroke();
    }
  }
  ctx.restore();
}

registerSelfCheck('Playhead dots: crossings of a polyline with the playhead, streamed feed', (a) => {
  // rising line 0→100 px over x 0→100, then back down (a loop): two crossings at x = 25
  const pts = [[0, 0], [50, 50], [100, 0]];
  const ys = crossingsAt(pts, 25);
  a.equal(ys.length, 1, `one crossing on a rising run (${ys.length})`);
  a.near(ys[0], 25, 1e-9, 'interpolated y');
  const loop = [{ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 100 }];
  a.equal(crossingsAt(loop, 25).length, 2, 'a retrograde loop is crossed twice');
  a.equal(crossingsAt(pts, 150).length, 0, 'outside the line: no dot');
  a.equal(crossingsAt(pts, 50).length, 1, 'a shared vertex counts once');
  a.near(crossingsAt([[10, 5], [20, 7]], 20)[0], 7, 1e-9, 'the last end point counts');
  // the streamed feed agrees with the whole-line search (when dots are on) / 스트림 입력도 같은 결과
  const c = playheadDots(25);
  if (c.on) {
    const f = c.feed('#123456');
    for (const q of loop) f.pt(q.x, q.y);
    a.equal(c.count, 2, `feed finds both crossings (${c.count})`);
    const g = playheadDots(25).feed('#000000');
    g.pt(0, 0); g.gap(); g.pt(50, 50);
  }
  a.ok(!playheadDots(NaN).on, 'no playhead: nothing collected');
}, { group: 'ui' });
