/**
 * Flexatone — ui/persist-opts.js
 * Layer 4 (ui): keeps the settings of a render / export dialog across reloads (localStorage). A browser
 * preference like the view settings — not part of the project file.
 *   - restoreOpts(key, target): merges the stored values into `target` (an options object with its defaults).
 *     Only keys the defaults have are taken, and only with the same type (a nested plain object is merged the
 *     same way, one level deep for each), so an old or damaged entry can never break a dialog.
 *   - persistOpts(key, get): returns save(); also saves on pagehide (a reload while the dialog is open).
 * 계층 4 (ui): 렌더·내보내기 창의 설정을 새로고침 후에도 유지 (localStorage). 보기 설정처럼 브라우저 설정이며 프로젝트와 무관.
 * 기본값에 있는 키만, 같은 타입일 때만 받아들여 오래되거나 깨진 값이 창을 망가뜨리지 않음.
 */

const PREFIX = 'flexatone.render.';
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

function mergeTyped(target, src) {
  if (!isObj(src)) return;
  for (const k of Object.keys(target)) {
    if (!(k in src)) continue;
    const d = target[k];
    const v = src[k];
    if (isObj(d)) { mergeTyped(d, v); continue; }
    if (d === null) { if (v === null || typeof v === 'string' || typeof v === 'number') target[k] = v; continue; }
    if (typeof v === typeof d && (typeof v !== 'number' || Number.isFinite(v))) target[k] = v;
  }
}

/** Read the stored settings into `target` (typed merge); returns the raw stored object. / 저장된 설정을 target에 */
export function restoreOpts(key, target) {
  let raw = null;
  try { raw = JSON.parse(globalThis.localStorage?.getItem(PREFIX + key) || 'null'); } catch { raw = null; }
  if (target) mergeTyped(target, raw);
  return raw;
}

/** A save() for these settings; also saves when the page goes away. / 저장 함수 (페이지를 떠날 때도 저장) */
export function persistOpts(key, get) {
  const save = () => {
    try { globalThis.localStorage?.setItem(PREFIX + key, JSON.stringify(get())); } catch { /* session only */ }
  };
  try { globalThis.addEventListener?.('pagehide', save); } catch { /* no window */ }
  return save;
}
