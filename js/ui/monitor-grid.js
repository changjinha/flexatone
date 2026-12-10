/**
 * Flexatone — ui/monitor-grid.js
 * Layer 4 (ui): the ⊞ Grid button of every monitor — each grid a monitor draws (octave lines, semitone lines,
 * key rows, time lines, subdivisions, the track's pitch grid, the Space room grid …) can be switched on / off
 * there, monitor by monitor.
 *   gridOn(ctx, kind) — a monitor's draw code asks before drawing a grid. The call also tells the button which
 *                       grids the monitor has, so the checklist only lists those (nothing to register up front).
 *   ensureGridBtn(node, key) — rack-layout.js puts the button on each monitor (key = studio + rack key).
 * View preference only: stored in localStorage, not in the project, not in undo. Canvases outside a monitor
 * (offscreen renders, the Manager) always draw every grid.
 * 계층 4 (ui): 모든 모니터의 ⊞ 격자 버튼 — 모니터가 그리는 격자(옥타브 선·반음 선·건반 줄·시간 선·분할선·트랙 음고 격자·
 * 공간 격자 …)를 모니터마다 켜고 끔. 그리기 코드가 gridOn(ctx, kind)로 묻고, 그 호출로 버튼이 그 모니터의 격자 목록을 앎.
 * 보기 설정일 뿐 (localStorage, 프로젝트·실행 취소와 무관). 모니터 밖 캔버스(오프스크린, 매니저)는 항상 모두 그림.
 *
 * Imports: core/state.js (self-check), core/i18n.js.
 */

import { registerSelfCheck } from '../core/state.js';
import { t, I18N } from '../core/i18n.js';

/** Grid kinds, in checklist order. / 격자 종류 (목록 순서) */
export const GRID_KINDS = Object.freeze(['octave', 'semi', 'keys', 'value', 'time', 'sub', 'scale', 'room']);

Object.assign(I18N.en, {
  'mgrid.btn': 'Grids of this monitor — tick to show, untick to hide',
  'mgrid.title': 'Grids',
  'mgrid.all': 'All',
  'mgrid.none': 'This monitor draws no grid.',
  'mgrid.k.octave': 'Octave lines (C)',
  'mgrid.k.semi': 'Semitone lines',
  'mgrid.k.keys': 'Key rows (black keys)',
  'mgrid.k.value': 'Value lines',
  'mgrid.k.time': 'Time lines',
  'mgrid.k.sub': 'Subdivisions',
  'mgrid.k.scale': 'Track pitch grid (Discretize)',
  'mgrid.k.room': 'Room grid (m)',
});
Object.assign(I18N.ko, {
  'mgrid.btn': '이 모니터의 격자 — 체크하면 보이고, 해제하면 숨김',
  'mgrid.title': '격자',
  'mgrid.all': '전체',
  'mgrid.none': '이 모니터는 격자를 그리지 않습니다.',
  'mgrid.k.octave': '옥타브 선 (C)',
  'mgrid.k.semi': '반음 선',
  'mgrid.k.keys': '건반 줄 (검은 건반)',
  'mgrid.k.value': '값 선',
  'mgrid.k.time': '시간 선',
  'mgrid.k.sub': '분할선',
  'mgrid.k.scale': '트랙 음고 격자 (이산화)',
  'mgrid.k.room': '공간 격자 (m)',
});

const STORE_KEY = 'flexatone.monGrid.v1'; // { [monKey]: { [kind]: false } } — only the hidden ones / 숨긴 것만
let store = {};
try { const o = JSON.parse(globalThis.localStorage?.getItem(STORE_KEY) || '{}'); store = o && typeof o === 'object' ? o : {}; } catch { store = {}; }
const save = () => { try { globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* session only */ } };

let redraw = () => {};
/** How to redraw the monitors after a change (js/main.js). / 변경 후 다시 그리는 방법 */
export function setGridRedraw(fn) { if (typeof fn === 'function') redraw = fn; }

const seen = new WeakMap(); // monitor node → Set(kind) / 모니터가 그린 격자 종류
const bound = new WeakMap(); // offscreen layer canvas → the monitor canvas it is copied to / 오프스크린 → 모니터 캔버스
let epoch = 0; // +1 on every change, for cached layers / 변경마다 +1 (캐시된 레이어용)

/**
 * A cached offscreen layer that is copied onto monitor canvas `onscreen` asks that monitor's grids.
 * 모니터 캔버스에 복사되는 오프스크린 레이어가 그 모니터의 격자 설정을 따르게 함
 */
export function bindGridCanvas(offscreen, onscreen) { if (offscreen && onscreen) bound.set(offscreen, onscreen); }
/** Put this in the key of a cached layer that draws grids. / 격자를 그리는 캐시 레이어의 키에 넣을 값 */
export function gridEpoch() { return epoch; }

/** Is grid `kind` shown for monitor key `monKey`? / 이 모니터에서 격자가 보이나 */
export function isGridShown(monKey, kind) { return !(monKey && store[monKey]?.[kind] === false); }

/** Show / hide grid `kind` on monitor `monKey`. / 격자 켜기·끄기 */
export function setGridShown(monKey, kind, on) {
  if (!monKey) return;
  const s = { ...(store[monKey] || {}) };
  if (on) delete s[kind]; else s[kind] = false;
  if (Object.keys(s).length) store[monKey] = s; else delete store[monKey];
  epoch++;
  save();
}

/**
 * Ask before drawing grid `kind` on `ctx` (a 2D context of a monitor canvas, or the canvas itself).
 * 격자를 그리기 전에 물음 (모니터 캔버스의 2D 컨텍스트 또는 캔버스)
 */
export function gridOn(ctx, kind) {
  let cv = ctx?.canvas || ctx;
  if (cv && bound.has(cv)) cv = bound.get(cv);
  const node = cv?.isConnected && typeof cv.closest === 'function' ? cv.closest('[data-mon-grid]') : null;
  if (!node) return true;
  let set = seen.get(node);
  if (!set) { set = new Set(); seen.set(node, set); }
  if (!set.has(kind)) { set.add(kind); paintBtn(node); }
  return isGridShown(node.dataset.monGrid, kind);
}

// --------------------------------------------------------------------------
// The button and its checklist / 버튼과 체크 목록
// --------------------------------------------------------------------------

const ICON = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1"/><path d="M6 2v12M10 2v12M2 6h12M2 10h12"/></svg>';
let pop = null; // { el, node } / 열린 목록

function btnOf(node) {
  for (const c of node.children) if (c.classList?.contains('fx-mon-grid')) return c;
  return null;
}

function paintBtn(node) {
  const btn = btnOf(node);
  if (!btn) return;
  const kinds = [...(seen.get(node) || [])];
  const key = node.dataset.monGrid;
  const off = kinds.filter((k) => !isGridShown(key, k)).length;
  btn.hidden = !kinds.length; // a monitor without grids has no button / 격자 없는 모니터는 버튼 없음
  btn.classList.toggle('part', off > 0 && off < kinds.length);
  btn.classList.toggle('off', kinds.length > 0 && off === kinds.length);
  btn.title = t('mgrid.btn');
  btn.setAttribute('aria-label', btn.title);
  if (pop?.node === node) fillPop();
}

function closePop() {
  if (!pop) return;
  pop.el.remove();
  btnOf(pop.node)?.setAttribute('aria-expanded', 'false');
  pop = null;
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onKey, true);
}
function onOutside(e) {
  if (!pop) return;
  if (pop.el.contains(e.target) || btnOf(pop.node)?.contains(e.target)) return;
  closePop();
}
function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } }

function fillPop() {
  const { el, node } = pop;
  const key = node.dataset.monGrid;
  const kinds = GRID_KINDS.filter((k) => seen.get(node)?.has(k));
  const sig = kinds.join(',');
  if (el.dataset.sig === sig && kinds.length) { syncPop(); return; } // same list: tick in place, focus stays / 같은 목록이면 체크만 갱신
  el.dataset.sig = sig;
  el.textContent = '';
  const head = document.createElement('div');
  head.className = 'fx-mgrid-head';
  head.textContent = t('mgrid.title');
  el.append(head);
  if (!kinds.length) {
    const p = document.createElement('div');
    p.className = 'fx-mgrid-empty';
    p.textContent = t('mgrid.none');
    el.append(p);
    return;
  }
  const row = (label, checked, indeterminate, onChange, cls = '') => {
    const lab = document.createElement('label');
    lab.className = `fx-mgrid-row ${cls}`;
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.indeterminate = indeterminate;
    cb.addEventListener('change', () => onChange(cb.checked));
    const sp = document.createElement('span');
    sp.textContent = label;
    lab.append(cb, sp);
    el.append(lab);
  };
  const on = kinds.filter((k) => isGridShown(key, k)).length;
  const apply = () => { paintBtn(node); redraw(); };
  if (kinds.length > 1) {
    row(t('mgrid.all'), on === kinds.length, on > 0 && on < kinds.length, (c) => { for (const k of kinds) setGridShown(key, k, c); apply(); }, 'fx-mgrid-all');
  }
  for (const k of kinds) row(t(`mgrid.k.${k}`), isGridShown(key, k), false, (c) => { setGridShown(key, k, c); apply(); });
  for (const [i, cb] of [...el.querySelectorAll('input')].entries()) cb.dataset.kind = kinds.length > 1 && i === 0 ? '*' : kinds[kinds.length > 1 ? i - 1 : i];
}

/** Re-tick the open list from the store. / 열린 목록의 체크 갱신 */
function syncPop() {
  const { el, node } = pop;
  const key = node.dataset.monGrid;
  const kinds = GRID_KINDS.filter((k) => seen.get(node)?.has(k));
  const on = kinds.filter((k) => isGridShown(key, k)).length;
  for (const cb of el.querySelectorAll('input')) {
    if (cb.dataset.kind === '*') { cb.checked = on === kinds.length; cb.indeterminate = on > 0 && on < kinds.length; } else cb.checked = isGridShown(key, cb.dataset.kind);
  }
}

function openPop(node) {
  closePop();
  const el = document.createElement('div');
  el.className = 'fx-mgrid-pop';
  el.dataset.noFs = '1';
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('dblclick', (e) => e.stopPropagation());
  node.append(el);
  pop = { el, node };
  fillPop();
  btnOf(node)?.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
}

/**
 * Put the ⊞ button on monitor `node` (`monKey` = studio scope + rack key), or take it away (`monKey` null).
 * 모니터에 ⊞ 버튼 달기 (monKey null = 제거)
 */
export function ensureGridBtn(node, monKey) {
  let btn = btnOf(node);
  if (!monKey) {
    btn?.remove();
    if (pop?.node === node) closePop();
    delete node.dataset.monGrid;
    return;
  }
  if (node.dataset.monGrid !== monKey) { node.dataset.monGrid = monKey; seen.delete(node); redraw(); } // new key: draw again so the list fills / 새 키: 다시 그려 목록 채움
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fx-mon-grid';
    btn.dataset.help = 'app.monGrid';
    btn.innerHTML = ICON;
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('dblclick', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => { e.stopPropagation(); if (pop?.node === node) closePop(); else openPop(node); });
    node.append(btn);
  }
  paintBtn(node);
}

registerSelfCheck('Monitor grids: hide / show per monitor, unknown canvas draws all', (a) => {
  const k = '__selfcheck__:mon';
  const before = store[k];
  a.ok(isGridShown(k, 'time'), 'shown by default');
  setGridShown(k, 'time', false);
  a.ok(!isGridShown(k, 'time') && isGridShown(k, 'semi'), 'only that grid hidden');
  a.ok(isGridShown('__other__', 'time'), 'other monitors unchanged');
  setGridShown(k, 'time', true);
  a.ok(isGridShown(k, 'time') && !(k in store), 'shown again, nothing stored');
  a.ok(gridOn({ canvas: { isConnected: false } }, 'time'), 'offscreen canvas draws every grid');
  if (before) store[k] = before;
  save();
});
