/**
 * Flexatone — ui/legato-overlay.js
 * Layer 4 (ui): the Legato block's points on the studio's MAIN monitor. A studio registers how its main
 * monitor maps time and pitch (`registerLegatoMonitor(studio, () => ({ canvas, timeToX, midiToY }) | null)`,
 * CSS pixels of that canvas); `openLegatoOverlay` lays a see-through canvas over it (pointer-events: none),
 * draws the points with the block's own painter and takes the clicks that land on a point first
 * (window capture phase), so every other click still edits the monitor.
 * 계층 4 (ui): 레가토 블록의 점을 스튜디오 메인 모니터에. 스튜디오는 메인 모니터의 시간·음고 좌표를 등록하고,
 * 오버레이는 그 위에 투명 캔버스를 덮어 점을 그리며, 점에 맞은 클릭만 먼저 가로챔 (나머지는 원래대로).
 */

const MONITORS = new Map();

/** @param {string} studio @param {() => ({ canvas: HTMLCanvasElement, timeToX: (s:number)=>number, midiToY: (m:number)=>number } | null)} fn */
export function registerLegatoMonitor(studio, fn) {
  MONITORS.set(studio, fn);
}
export const legatoMonitorOf = (studio) => MONITORS.get(studio) || null;

const live = new Set();

/**
 * @param {string} studio
 * @param {{ paint(g, X, Y): void, hoverAt(X, Y, x, y): boolean, clickAt(X, Y, x, y): boolean }} rack
 * @returns {{ redraw(): void, close(): void } | null}  null when the studio has no main monitor map / 없으면 null
 */
export function openLegatoOverlay(studio, rack) {
  const mapOf = MONITORS.get(studio);
  if (!mapOf) return null;
  const ov = document.createElement('canvas');
  ov.className = 'fx-legato-overlay';
  ov.style.cssText = 'position:fixed;pointer-events:none;z-index:25;left:0;top:0;width:0;height:0';
  document.body.append(ov);
  let map = null;
  let rect = null;
  const read = () => {
    try { map = mapOf(); } catch (err) { console.error('[Flexatone] legato monitor map failed:', err); map = null; }
    const r = map?.canvas?.getBoundingClientRect();
    rect = r && r.width > 4 && r.height > 4 && map.canvas.isConnected ? r : null;
    return rect;
  };
  // canvas CSS px → client px (the canvas may be scaled by CSS) / 캔버스 CSS px → 화면 px
  const scaleX = () => rect.width / Math.max(1, map.canvas.clientWidth || rect.width);
  const scaleY = () => rect.height / Math.max(1, map.canvas.clientHeight || rect.height);
  const X = (s) => map.timeToX(s) * scaleX();
  const Y = (m) => map.midiToY(m) * scaleY();
  const draw = () => {
    const dpr = globalThis.devicePixelRatio || 1;
    if (!read()) { ov.style.display = 'none'; return; }
    ov.style.display = '';
    Object.assign(ov.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    const W = Math.round(rect.width * dpr);
    const Hh = Math.round(rect.height * dpr);
    if (ov.width !== W) ov.width = W;
    if (ov.height !== Hh) ov.height = Hh;
    const g = ov.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, rect.width, rect.height);
    g.save();
    g.beginPath();
    g.rect(0, 0, rect.width, rect.height);
    g.clip();
    rack.paint(g, X, Y);
    g.restore();
  };
  // follow the monitor (it scrolls, resizes, pans) — cheap: the points are cached by the rack / 모니터를 따라감
  let raf = 0;
  let connected = false;
  const loop = () => {
    // the block went away (studio removed / panel rebuilt) → stop / 블록이 사라지면 끝
    if (rack.alive) { const a = rack.alive(); if (a) connected = true; else if (connected) { api.close(); return; } }
    draw();
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  const inside = (e) => rect && e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
  const local = (e) => [e.clientX - rect.left, e.clientY - rect.top];
  let swallowClick = false;
  const onDown = (e) => {
    swallowClick = false;
    if (e.button !== 0 || !inside(e) || !read()) return;
    if (rack.clickAt(X, Y, ...local(e))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      swallowClick = true;
    }
  };
  const onUpClick = (e) => { if (swallowClick) { e.preventDefault(); e.stopImmediatePropagation(); if (e.type === 'click') swallowClick = false; } };
  const onMove = (e) => {
    if (!rect || !map?.canvas) return;
    const over = inside(e) && rack.hoverAt(X, Y, ...local(e));
    map.canvas.style.cursor = over ? 'pointer' : '';
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('mousedown', onUpClick, true);
  window.addEventListener('pointerup', onUpClick, true);
  window.addEventListener('mouseup', onUpClick, true);
  window.addEventListener('click', onUpClick, true);
  window.addEventListener('pointermove', onMove, true);
  const api = {
    redraw: draw,
    close: () => {
      cancelAnimationFrame(raf);
      for (const [type, fn] of [['pointerdown', onDown], ['mousedown', onUpClick], ['pointerup', onUpClick], ['mouseup', onUpClick], ['click', onUpClick], ['pointermove', onMove]]) window.removeEventListener(type, fn, true);
      if (map?.canvas) map.canvas.style.cursor = '';
      ov.remove();
      live.delete(api);
      rack.onClose?.();
    },
  };
  live.add(api);
  return api;
}
