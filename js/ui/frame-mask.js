/**
 * ui/frame-mask.js
 * Video render (ui/studio-video.js, offline): only the monitors chosen as tiles are drawn. The other on-screen
 * monitor canvases of the studio are "masked" for the length of the render:
 *   - every 2-D drawing call on a masked canvas returns at once (CanvasRenderingContext2D methods are wrapped
 *     while a mask is set, so this holds in every studio without code of its own);
 *   - sizeCanvas (ui/canvas-size.js) keeps a masked canvas's backing store (no resize to the raised pixel ratio);
 *   - a draw function may ask `frameSkips(canvas)` first and skip its own work too (Space does).
 * Only the canvases named in the mask are skipped: off-screen layers and caches that a chosen monitor copies from
 * stay as they are. The mask is cleared before the studio is drawn again in full at the end.
 * 동영상 렌더 동안 타일로 고르지 않은 화면 모니터 캔버스는 그리지 않음 (그리기 호출 무시, 크기 유지, 조기 반환).
 */

let skip = null; // WeakSet of masked canvases, or null / 가려진 캔버스
let saved = null; // the original context methods while wrapped / 감싸기 전 원래 메서드

// drawing and path calls; measureText / getImageData / save / restore / transforms stay real
// 그리기·경로 호출만 (measureText, getImageData, save/restore, 변환은 그대로)
const METHODS = ['fill', 'stroke', 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'strokeText', 'drawImage', 'putImageData',
  'beginPath', 'closePath', 'moveTo', 'lineTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'bezierCurveTo', 'quadraticCurveTo', 'clip'];

function wrap() {
  const P = globalThis.CanvasRenderingContext2D?.prototype;
  if (!P || saved) return;
  saved = new Map();
  for (const name of METHODS) {
    const orig = P[name];
    if (typeof orig !== 'function') continue;
    saved.set(name, orig);
    P[name] = function masked(...args) {
      if (skip && skip.has(this.canvas)) return undefined;
      return orig.apply(this, args);
    };
  }
}

function unwrap() {
  const P = globalThis.CanvasRenderingContext2D?.prototype;
  if (!P || !saved) return;
  for (const [name, orig] of saved) P[name] = orig;
  saved = null;
}

/**
 * Mask these canvases (null / empty = no mask). / 이 캔버스들을 가림 (null = 해제)
 * @param {Iterable<HTMLCanvasElement>|null} canvases
 */
export function setFrameMask(canvases) {
  const list = canvases ? [...canvases].filter(Boolean) : [];
  if (!list.length) { skip = null; unwrap(); return; }
  skip = new WeakSet(list);
  wrap();
}

/** Is a mask set (a video render is drawing only its tiles)? / 가림이 켜져 있나 */
export const frameMasked = () => !!skip;

/** True when this canvas is masked: its draw can be skipped. / 이 캔버스는 그리지 않아도 됨 */
export const frameSkips = (canvas) => !!(skip && canvas && skip.has(canvas));
