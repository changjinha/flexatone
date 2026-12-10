/**
 * Flexatone — ui/view-nav.js
 * Layer 4 (ui): one way to move around a time × pitch canvas, for every studio.
 * 계층 4 (ui): 시간 × 음고 캔버스를 둘러보는 방법을 모든 스튜디오에서 하나로 통일.
 *
 * The grammar is the Glissando editor's / 글리산도 에디터와 같은 문법:
 *   wheel                 scroll the pitch axis            휠 = 음고 스크롤
 *   Shift + wheel, ⇄      scroll the time axis             Shift+휠·가로 휠 = 시간 스크롤
 *   Ctrl / ⌘ + wheel      zoom both axes at the pointer    Ctrl/⌘+휠(핀치) = 포인터 기준 줌
 *   toolbar               Pitch − +, Time − +, X+Y − +, Fit All (F)
 * A view is a plain `{ tMin, tMax, midiMin, midiMax }` (seconds, MIDI). The helpers mutate it in
 * place, so a studio can keep it in its document (history: false) or as local UI state.
 * 뷰는 `{ tMin, tMax, midiMin, midiMax }` 객체이며 헬퍼가 직접 수정 — 문서(history: false)나 UI 지역 상태 어디에 두어도 됨.
 */

import { t, I18N } from '../core/i18n.js';
import { HELP_DB } from './option-inspector.js';
import { el } from './panels.js';

Object.assign(I18N.en, { 'view.navHint': 'wheel = pitch · ⇧ = time · ⌘/Ctrl = zoom · double-click = cue' });
Object.assign(I18N.ko, { 'view.navHint': '휠 = 음고 · ⇧ = 시간 · ⌘/Ctrl = 줌 · 더블클릭 = 큐' });

HELP_DB['app.viewNav'] = {
  en: { title: 'Zoom & scroll', summary: 'Pitch (Y), time (X) and proportional (X+Y) zoom. Fit All shows everything (F).', detail: 'On the canvas: the wheel scrolls the pitch axis, Shift + wheel (or a sideways swipe) scrolls time, Ctrl/⌘ + wheel (pinch) zooms both axes around the pointer. The same in every studio. View changes are never recorded in undo.', formula: '' },
  ko: { title: '줌과 스크롤', summary: '음고(Y)·시간(X)·비례(X+Y) 줌입니다. 전체 맞춤(F)은 모두 보이게 합니다.', detail: '캔버스 위에서: 휠은 음고 축 스크롤, Shift+휠(또는 가로 스와이프)은 시간 스크롤, Ctrl/⌘+휠(핀치)은 포인터를 중심으로 두 축을 함께 줌합니다. 모든 스튜디오에서 같습니다. 보기 변경은 실행 취소에 기록되지 않습니다.', formula: '' },
};
// The Glissando toolbar shares the same text (its old entry described a different wheel behaviour).
// 글리산도 툴바도 같은 설명을 사용 (예전 항목은 실제와 다른 휠 동작을 설명했음).
HELP_DB['gliss.zoom'] = HELP_DB['app.viewNav'];

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// --------------------------------------------------------------------------
// Follow the playhead (Settings window) / 플레이헤드 따라가기 (설정 창)
// --------------------------------------------------------------------------
// When the time axis is zoomed in and the playhead leaves the visible window, the main window of every studio
// can move with it: 'page' jumps one window ahead (the playhead starts again near the left edge), 'scroll'
// keeps the playhead at a set place in the window (anchor 0…1, default the centre), 'off' leaves the view where it is. A view preference of this browser.
// 시간축을 확대한 채 재생할 때 플레이헤드가 창을 벗어나면: 'page' = 한 화면씩 넘김, 'scroll' = 플레이헤드를 가운데 고정,
// 'off' = 그대로 둠. 이 브라우저의 보기 설정.
const FOLLOW_KEY = 'flexatone.followPlayhead.v1';
export const FOLLOW_MODES = Object.freeze(['page', 'scroll', 'off']);
let followMode = (() => {
  try { const v = globalThis.localStorage?.getItem(FOLLOW_KEY); return FOLLOW_MODES.includes(v) ? v : 'page'; } catch { return 'page'; }
})();

// Scroll: where the playhead stays, as a fraction of the window width (0 = left edge, 1 = right edge).
// 스크롤: 플레이헤드가 머무는 위치 (창 폭의 비율, 0 = 왼쪽 끝, 1 = 오른쪽 끝)
const ANCHOR_KEY = 'flexatone.followAnchor.v1';
let followAnchor = (() => {
  try { const v = Number(globalThis.localStorage?.getItem(ANCHOR_KEY)); return globalThis.localStorage?.getItem(ANCHOR_KEY) != null && Number.isFinite(v) ? clamp(v, 0, 1) : 0.5; } catch { return 0.5; }
})();

/** Scroll anchor 0…1 (default 0.5). / 스크롤 고정 위치 0…1 */
export function getFollowAnchor() { return followAnchor; }

export function setFollowAnchor(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return followAnchor;
  followAnchor = clamp(n, 0, 1);
  try { globalThis.localStorage?.setItem(ANCHOR_KEY, String(followAnchor)); } catch { /* session only */ }
  return followAnchor;
}

/** Current follow mode: 'page' (default) | 'scroll' | 'off'. / 현재 따라가기 방식 */
export function getFollowMode() { return followMode; }

export function setFollowMode(mode) {
  if (!FOLLOW_MODES.includes(mode)) return followMode;
  followMode = mode;
  try { globalThis.localStorage?.setItem(FOLLOW_KEY, mode); } catch { /* session only */ }
  return followMode;
}

/**
 * Where a time window [lo, hi] should move so the playhead `sec` stays in view, or null when it stays.
 * `sec` = null / negative when nothing plays. The span is kept; the window stays inside [floor, ceil].
 * 플레이헤드 `sec`가 보이도록 시간 창 [lo, hi]를 옮길 위치 (그대로면 null). 폭은 유지.
 */
export function followTimeWindow(lo, hi, sec, { mode = followMode, floor = 0, ceil = Infinity, anchor = followAnchor } = {}) {
  if (mode === 'off' || !Number.isFinite(sec) || sec < 0 || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const span = hi - lo;
  if (!(span > 0)) return null;
  let next;
  if (mode === 'scroll') {
    next = Math.max(floor, sec - span * anchor);
    if (Math.abs(next - lo) < span * 1e-4) return null;
  } else {
    if (sec >= lo && sec <= hi) return null;
    next = Math.max(floor, sec - span * 0.02); // a little room on the left / 왼쪽에 약간 여유
  }
  if (next + span > ceil) next = Math.max(floor, ceil - span); // not past the end / 끝을 넘지 않음
  if (Math.abs(next - lo) < span * 1e-4) return null;
  return [next, next + span];
}

/**
 * Same, for a `{ tMin, tMax }` view: moves it in place and returns true when it moved. Callers that keep the
 * view in a document should call it outside their render (e.g. queueMicrotask) through their own edit function.
 * `{ tMin, tMax }` 뷰를 직접 옮김 (옮겼으면 true).
 */
export function followView(vw, sec, opts) {
  if (!vw) return false;
  const f = followTimeWindow(vw.tMin, vw.tMax, sec, opts);
  if (!f) return false;
  [vw.tMin, vw.tMax] = f;
  followCount++;
  return true;
}

/**
 * Run `apply` once after the current render when the window [lo, hi] has to move for `sec`. One pending call
 * per key, so a render loop never stacks them. / 렌더 뒤에 한 번 적용 (키마다 하나만 대기)
 */
const followPending = new Set();
let followCount = 0;
/** Grows each time a view follows the playhead (the video render draws a frame again then). / 따라가기 횟수 */
export function followEpoch() { return followCount; }

export function scheduleFollow(key, lo, hi, sec, apply, opts) {
  if (followPending.has(key) || !followTimeWindow(lo, hi, sec, opts)) return;
  followPending.add(key);
  queueMicrotask(() => {
    followPending.delete(key);
    followCount++;
    apply();
  });
}

export const DEFAULT_VIEW_LIMITS = Object.freeze({
  tLo: 0, // earliest visible time / 가장 이른 시각
  tHi: Infinity, // latest visible time / 가장 늦은 시각
  minTimeSpan: 0.25,
  maxTimeSpan: 600,
  pLo: 0,
  pHi: 127,
  minPitchSpan: 3,
  maxPitchSpan: 127,
});

const lim = (limits) => ({ ...DEFAULT_VIEW_LIMITS, ...(limits || {}) });

/** Zoom the time axis by `factor` (< 1 = in) around `anchor` seconds (default: centre). / 시간 줌 */
export function zoomViewTime(vw, factor, anchor = null, limits = null) {
  const L = lim(limits);
  const old = Math.max(1e-6, vw.tMax - vw.tMin);
  const c = anchor ?? 0.5 * (vw.tMin + vw.tMax);
  const span = clamp(old * factor, L.minTimeSpan, Math.min(L.maxTimeSpan, Number.isFinite(L.tHi) ? Math.max(L.minTimeSpan, L.tHi - L.tLo) : L.maxTimeSpan));
  let lo = c - (c - vw.tMin) * (span / old);
  lo = Math.max(L.tLo, lo);
  if (Number.isFinite(L.tHi)) lo = Math.min(lo, Math.max(L.tLo, L.tHi - span));
  vw.tMin = lo;
  vw.tMax = lo + span;
}

/** Zoom the pitch axis by `factor` around `anchor` MIDI (default: centre). / 음고 줌 */
export function zoomViewPitch(vw, factor, anchor = null, limits = null) {
  const L = lim(limits);
  const old = Math.max(1e-6, vw.midiMax - vw.midiMin);
  const c = anchor ?? 0.5 * (vw.midiMin + vw.midiMax);
  const span = clamp(old * factor, L.minPitchSpan, Math.min(L.maxPitchSpan, L.pHi - L.pLo));
  let lo = c - (c - vw.midiMin) * (span / old);
  lo = clamp(lo, L.pLo, L.pHi - span);
  vw.midiMin = lo;
  vw.midiMax = lo + span;
}

/** Scroll the time axis by `dSec`. / 시간 스크롤 */
export function panViewTime(vw, dSec, limits = null) {
  const L = lim(limits);
  const span = vw.tMax - vw.tMin;
  let lo = Math.max(L.tLo, vw.tMin + dSec);
  if (Number.isFinite(L.tHi)) lo = Math.min(lo, Math.max(L.tLo, L.tHi - span));
  vw.tMin = lo;
  vw.tMax = lo + span;
}

/** Scroll the pitch axis by `dMidi`. / 음고 스크롤 */
export function panViewPitch(vw, dMidi, limits = null) {
  const L = lim(limits);
  const span = vw.midiMax - vw.midiMin;
  const lo = clamp(vw.midiMin + dMidi, L.pLo, Math.max(L.pLo, L.pHi - span));
  vw.midiMin = lo;
  vw.midiMax = lo + span;
}

/**
 * Apply a wheel event to a view (the caller has already called preventDefault and decides how the
 * change is stored). `m` supplies the plot size and the pointer → value maps.
 * 휠 이벤트를 뷰에 적용 (preventDefault와 저장 방식은 호출자 담당).
 * @param {WheelEvent} e
 * @param {{tMin:number,tMax:number,midiMin?:number,midiMax?:number}} vw
 * @param {{ plotW:number, plotH:number, xToTime:(px:number)=>number, yToMidi?:(py:number)=>number }} m
 * @param {{x:number,y:number}} p pointer in canvas pixels
 * @param {object} [limits] see DEFAULT_VIEW_LIMITS; `pitch: false` for a canvas without a pitch axis
 */
export function wheelNavigate(e, vw, m, p, limits = null) {
  const hasPitch = limits?.pitch !== false && typeof m.yToMidi === 'function' && Number.isFinite(vw.midiMin);
  const dy = e.deltaY;
  if (e.ctrlKey || e.metaKey) {
    const f = dy > 0 ? 1.12 : 1 / 1.12;
    zoomViewTime(vw, f, m.xToTime(p.x), limits);
    if (hasPitch) zoomViewPitch(vw, f, m.yToMidi(p.y), limits);
  } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(dy) || !hasPitch) {
    panViewTime(vw, ((e.deltaX || dy) / Math.max(1, m.plotW)) * (vw.tMax - vw.tMin), limits);
  } else {
    panViewPitch(vw, -(dy / Math.max(1, m.plotH)) * (vw.midiMax - vw.midiMin), limits);
  }
}

const BOX = 'flex items-center rounded-lg bg-slate-950 border border-slate-800 px-1.5 py-0.5 gap-1';
const SQ = 'w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 font-bold leading-none transition text-slate-200';

/**
 * The zoom toolbar (same look and order as the Glissando editor): Pitch − +, Time − +, X+Y − +, Fit All.
 * Handlers get a factor (1.25 = out, 0.8 = in). Leave `onPitch` out for a canvas without a pitch axis.
 * 줌 툴바 (글리산도 에디터와 같은 모양·순서). 핸들러는 배율을 받음 (1.25 = 축소, 0.8 = 확대).
 * @param {{ onPitch?: (f:number)=>void, onTime?: (f:number)=>void, onBoth?: (f:number)=>void, onFit?: ()=>void, onReset?: ()=>void, resetTip?: ()=>string }} h
 */
export function createZoomBar(h) {
  const group = (labelKey, color, fn) => el('div', { class: BOX, dataset: { help: 'app.viewNav' } }, [
    el('span', { class: `text-[10px] font-semibold ${color}`, text: t(labelKey) }),
    el('button', { class: SQ, text: '−', title: `${t(labelKey)} −`, on: { click: () => fn(1.25) } }),
    el('button', { class: SQ, text: '+', title: `${t(labelKey)} +`, on: { click: () => fn(0.8) } }),
  ]);
  return el('div', { class: 'flex flex-wrap items-center gap-1.5 text-xs' }, [
    h.onPitch ? group('zoom.pitch', 'text-sky-400', h.onPitch) : null,
    h.onTime ? group('zoom.time', 'text-emerald-400', h.onTime) : null,
    h.onBoth ? group('zoom.both', 'text-violet-400', h.onBoth) : null,
    h.onFit ? el('button', { class: 'px-2.5 py-1 rounded-lg bg-sky-600/20 hover:bg-sky-600/40 text-sky-300 border border-sky-500/30 font-semibold transition', text: t('zoom.fit'), title: 'F', dataset: { help: 'app.viewNav' }, on: { click: () => h.onFit() } }) : null,
    // optional Reset next to Fit All: the whole view of this monitor back to its start / 전체 맞춤 옆 리셋 (선택)
    h.onReset ? el('button', { class: 'px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold transition', text: t('zoom.reset'), title: h.resetTip ? h.resetTip() : t('zoom.reset'), dataset: { help: 'app.viewNav' }, on: { click: () => h.onReset() } }) : null,
  ]);
}
