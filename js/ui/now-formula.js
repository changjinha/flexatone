/**
 * Flexatone — ui/now-formula.js
 * Layer 4 (ui): the "Now sounding" function window — its own small window outside the monitors, and a monitor
 * the Export video dialog can choose. It lists the final function (ui/curve-slot.js "Final function",
 * modules/curve-final-formula.js) of every line sounding at the playhead (at the cue while stopped), one
 * function per row, each with its line's colour, name and local time t.
 *   - Studios feed it with `registerNowSounding(studioId, provider)`; a provider returns
 *     `{ rows: [{ color, name?, t?, text }], capacity, all? }` for a time in seconds.
 *   - Size: as many rows as lines ever sound together in the piece (`maxConcurrent`), so it does not jump while
 *     lines come and go; its width is that of the longest function that can show (capped; longer rows end in "…").
 *   - Window: Settings → Playback (open / closed, kept in this browser); drag its title bar, × closes it.
 *   - Video: ui/studio-video.js lists "Now sounding" among the monitors (off until ticked) and draws
 *     `nowSoundingCanvas()` into its tile every frame.
 * 계층 4 (ui): "지금 지나가는 함수" 창 — 모니터 밖의 별도 작은 창이자, 동영상 내보내기에서 고를 수 있는 모니터.
 * 플레이헤드(멈춤 상태면 큐) 위치에서 소리 나는 모든 선의 최종 함수를 한 줄씩(색·이름·국소 t). 줄 수는 곡에서
 * 동시에 소리 나는 최대 선 수로 고정. 설정 → 재생에서 열고 닫음. 동영상 내보내기 모니터 목록에 항상 나옴(기본 해제).
 *
 * Imports: core/state.js, core/i18n.js, studios/registry.js.
 */

import { appState, registerSelfCheck } from '../core/state.js';
import { t, I18N } from '../core/i18n.js';
import { StudioRegistry } from '../studios/registry.js';

Object.assign(I18N.en, {
  'nowf.title': 'Now sounding',
  'nowf.none': '—',
  'nowf.close': 'Close',
  'nowf.noStudio': 'This studio has no function lines.',
  'nowf.smaller': 'Smaller text',
  'nowf.larger': 'Larger text',
});
Object.assign(I18N.ko, {
  'nowf.title': '지금 지나가는 함수',
  'nowf.none': '—',
  'nowf.close': '닫기',
  'nowf.noStudio': '이 스튜디오에는 함수 선이 없습니다.',
  'nowf.smaller': '글씨 작게',
  'nowf.larger': '글씨 크게',
});

// ---------------------------------------------------------------- setting / 설정

const KEY = 'flexatone.nowFormula.v2';
export const NOW_FORMULA_DEFAULTS = Object.freeze({ open: false, x: null, y: null, fs: 12 });
/** Font size range (CSS px; in a video, px of a 1080-line frame). / 글꼴 크기 범위 */
export const NOW_FORMULA_FS = Object.freeze({ min: 8, max: 36, step: 1 });

function sanitize(o) {
  const n = (v) => (Number.isFinite(Number(v)) && v !== null ? Number(v) : null);
  const fs = n(o?.fs);
  return { open: typeof o?.open === 'boolean' ? o.open : NOW_FORMULA_DEFAULTS.open, x: n(o?.x), y: n(o?.y), fs: fs === null ? NOW_FORMULA_DEFAULTS.fs : Math.round(Math.min(NOW_FORMULA_FS.max, Math.max(NOW_FORMULA_FS.min, fs))) };
}

let cfg = (() => {
  try { return sanitize(JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null')); } catch { return sanitize(null); }
})();

/** Current settings `{ open, x, y }`. / 현재 설정 */
export function getNowFormula() { return { ...cfg }; }

/** Change some settings (saved in this browser); opens / closes the window. / 설정 바꾸기 (창 열고 닫기) */
export function setNowFormula(patch = {}) {
  cfg = sanitize({ ...cfg, ...patch });
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(cfg)); } catch { /* session only */ }
  syncWindow();
  for (const fn of listeners) { try { fn(getNowFormula()); } catch (err) { console.error(err); } }
  return getNowFormula();
}

const listeners = new Set();
/** Called after every change of the settings. Returns an unsubscribe function. / 설정 변경 알림 */
export function onNowFormulaChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// ---------------------------------------------------------------- providers / 공급자

const providers = new Map();

/** A studio tells what sounds at a time: `provider(sec) → { rows, capacity, all? } | null`. / 스튜디오 등록 */
export function registerNowSounding(studioId, provider) { providers.set(studioId, provider); }

/** Does this studio feed the window? / 이 스튜디오가 창을 채우는지 */
export const hasNowSounding = (studioId) => providers.has(studioId);

const currentStudio = () => { try { return StudioRegistry.resolveStudioId(); } catch { return appState.studio; } };

/** The time shown: the playhead while it runs or stands on a scrub position, else the cue. / 표시 시각 */
export function nowSec() {
  const tr = appState.transport;
  return tr.playheadSec >= 0 ? tr.playheadSec : Math.max(0, Number(tr.cueSec) || 0);
}

/** What the studio sounds at `sec` (null = no provider). / 그 시각에 소리 나는 함수 */
export function nowSoundingData(studioId = currentStudio(), sec = nowSec()) {
  const p = providers.get(studioId);
  if (!p) return null;
  try { return p(sec) || null; } catch (err) { console.error('[Flexatone] now sounding:', err); return null; }
}

/**
 * The most spans `[start, end]` that overlap at one time (touching ends count as overlapping).
 * 동시에 겹치는 구간의 최대 개수.
 */
export function maxConcurrent(spans) {
  const ev = [];
  for (const s of spans || []) {
    const a = Number(s?.[0]);
    const b = Number(s?.[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) continue;
    ev.push([a, 1], [b, -1]);
  }
  ev.sort((p, q) => p[0] - q[0] || q[1] - p[1]); // starts before ends at the same time / 같은 시각엔 시작 먼저
  let n = 0;
  let best = 0;
  for (const [, d] of ev) { n += d; if (n > best) best = n; }
  return best;
}

/** A function of several lines (f, F₁, …, y) as one row. / 여러 줄 함수를 한 줄로 */
export const oneRow = (lines) => (Array.isArray(lines) ? lines : [lines]).filter(Boolean).join('  ;  ');

// ---------------------------------------------------------------- drawing / 그리기

const FONT = (px) => `${px}px ui-monospace, SFMono-Regular, Menlo, monospace`;
const MAX_CHARS = 96; // a window row wraps past about this many characters / 창의 한 줄 최대 글자 수 (넘으면 줄바꿈)

const label = (r) => `${r.name ? `${r.name}  ` : ''}${Number.isFinite(r.t) ? `t=${r.t.toFixed(2)}  ` : ''}`;
let measureCtx = null;
const mctx = () => (measureCtx ||= document.createElement('canvas').getContext('2d'));

/** Metrics of a font size: line height, padding, swatch. / 글꼴 크기별 치수 */
function metrics(fs) {
  return { fs, lh: Math.round(fs * 1.42), pad: Math.round(fs * 0.75), sw: Math.max(5, Math.round(fs * 0.75)), gap: Math.round(fs * 0.6) };
}

/**
 * Break `text` into lines: the first `w0` px wide, the next ones `w1` px. Breaks at spaces; a word longer
 * than a line is cut by characters. / 줄바꿈: 첫 줄 w0, 다음 줄 w1, 공백에서 끊고 긴 낱말은 글자 단위로
 */
export function wrapText(ctx, text, w0, w1 = w0) {
  const words = String(text).split(/(\s+)/).filter((x) => x !== '');
  const out = [];
  let cur = '';
  const width = () => (out.length ? w1 : w0);
  const push = () => { out.push(cur.replace(/\s+$/, '')); cur = ''; };
  for (const wd of words) {
    if (/^\s+$/.test(wd)) { if (cur) cur += wd; continue; }
    if (ctx.measureText(cur + wd).width <= width()) { cur += wd; continue; }
    if (cur.trim()) push();
    let rest = wd;
    while (ctx.measureText(rest).width > width() && rest.length > 1) {
      let k = rest.length - 1;
      while (k > 1 && ctx.measureText(rest.slice(0, k)).width > width()) k--;
      cur = rest.slice(0, k);
      push();
      rest = rest.slice(k);
    }
    cur = rest;
  }
  if (cur.trim() || !out.length) push();
  return out;
}

/**
 * Layout of `data` at font size `fs` within `maxInner` px of text width: wrapped rows and the height
 * (in lines) the box keeps — the most lines the rows that can sound together may take.
 * 배치: 줄바꿈된 행과 상자가 유지할 높이(줄 수).
 */
export function layoutNowSounding(data, fs, maxInner) {
  const M = metrics(fs);
  const ctx = mctx();
  ctx.font = FONT(fs);
  const rows = data?.rows || [];
  const pool = data?.all?.length ? data.all : rows;
  const cap = Math.max(1, data?.capacity || rows.length || 1);
  const lw = (r) => ctx.measureText(label({ ...r, t: Number.isFinite(r.t) ? 0 : r.t })).width;
  const natural = Math.max(fs * 12, ...[...pool, ...rows].map((r) => lw(r) + ctx.measureText(r.text).width));
  const inner = Math.max(fs * 8, Math.min(maxInner, natural));
  const wrap = (r) => {
    const l = lw(r);
    // a narrow box: the name / t take their own line and the function starts below it, from the left
    // 좁은 상자: 이름·t를 한 줄에 두고 함수는 그 아래 왼쪽부터
    if (inner - l < Math.max(fs * 8, inner * 0.4)) {
      const ind = Math.min(fs, inner * 0.1);
      return { r, lab: label(r), lw: l, ind, lines: ['', ...wrapText(ctx, r.text, inner - ind, inner - ind)] };
    }
    const ind = Math.min(l, inner * 0.35);
    return { r, lab: label(r), lw: l, ind, lines: wrapText(ctx, r.text, inner - l, inner - ind) };
  };
  const shown = rows.slice(0, cap).map(wrap);
  // the box keeps the height of the `cap` tallest rows that can show / 보일 수 있는 행 중 가장 긴 cap개의 높이
  const counts = pool.map((r) => wrap(r).lines.length).sort((a, b) => b - a);
  let keep = 0;
  for (let i = 0; i < cap; i++) keep += counts[i] ?? 1;
  const now = shown.reduce((n, x) => n + x.lines.length, 0);
  const lines = Math.max(keep, now, 1);
  return { M, inner, shown, lines, w: Math.ceil(inner + M.pad * 2 + M.sw + M.gap), h: Math.ceil(M.lh * lines + M.pad * 2) };
}

/** Paint a layout at (0, 0) in CSS / frame units (ctx already scaled). / 배치 그리기 */
function paint(ctx, L, data, W, H) {
  const { M } = L;
  ctx.fillStyle = '#0b0d11';
  ctx.fillRect(0, 0, W, H);
  ctx.font = FONT(M.fs);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const x0 = M.pad + M.sw + M.gap;
  if (!data) {
    ctx.fillStyle = 'rgba(148,163,184,0.75)';
    ctx.fillText(t('nowf.noStudio'), M.pad, M.pad + M.lh / 2);
    return;
  }
  if (!L.shown.length) {
    ctx.fillStyle = 'rgba(148,163,184,0.7)';
    ctx.fillText(t('nowf.none'), x0, M.pad + M.lh / 2);
  }
  let line = 0;
  for (const x of L.shown) {
    const cy = M.pad + M.lh * (line + 0.5);
    ctx.fillStyle = x.r.color || '#d6dae1';
    ctx.fillRect(M.pad, Math.round(cy - M.sw / 2), M.sw, M.sw);
    ctx.fillText(x.lab, x0, cy);
    ctx.fillStyle = x.r.dim ? 'rgba(148,163,184,0.75)' : '#e2e8f0';
    x.lines.forEach((txt, i) => ctx.fillText(txt, x0 + (i === 0 ? x.lw : x.ind), M.pad + M.lh * (line + i + 0.5)));
    line += x.lines.length;
  }
}

/** CSS size of the window's content for `data` (font size of the settings). / 창 내용 크기 */
export function nowSoundingSize(data, maxW = Infinity, fs = cfg.fs) {
  const M = metrics(fs);
  const ctx = mctx();
  ctx.font = FONT(fs);
  const charW = ctx.measureText('0').width;
  const maxInner = Math.min(MAX_CHARS * charW, maxW - M.pad * 2 - M.sw - M.gap);
  return layoutNowSounding(data, fs, maxInner);
}

/**
 * Draw `data` into canvas `cv` at pixel ratio `k` (the canvas is sized to the content). / 캔버스에 그리기
 */
export function drawNowSounding(cv, data, k = globalThis.devicePixelRatio || 1, maxW = Infinity) {
  const L = nowSoundingSize(data, maxW);
  const W = Math.round(L.w * k);
  const H = Math.round(L.h * k);
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  paint(ctx, L, data, L.w, L.h);
  return L;
}

/**
 * Fill a box of W × H px: the font size of the settings × `k` (frame px per 1080-line px), wrapped to the
 * box width, made smaller when the rows would not fit the height — nothing is cut.
 * W × H 상자 채우기: 설정 글꼴 × k, 상자 폭에 줄바꿈, 높이에 안 맞으면 글꼴을 줄임 (잘리지 않음).
 */
export function layoutToBox(data, W, H, k = 1) {
  let fs = Math.max(4, cfg.fs * k);
  let L = null;
  for (let it = 0; it < 6; it++) {
    const M = metrics(fs);
    L = layoutNowSounding(data, fs, Math.max(fs * 8, W - M.pad * 2 - M.sw - M.gap));
    if (L.h <= H || fs <= 4) break;
    fs = Math.max(4, fs * Math.max(0.5, Math.min(0.95, Math.sqrt(H / L.h))));
  }
  return L;
}

// ---------------------------------------------------------------- video monitor / 동영상 모니터

let videoCanvas = null;

/**
 * The canvas the Export video dialog records for "Now sounding" (not on screen), redrawn for the time shown.
 * With `box` = { w, h, k, top } it is drawn to fill that tile (w × h px, font × k, `top` px left free for the
 * monitor name); otherwise at its own size.
 * 동영상 내보내기가 녹화하는 캔버스 (화면 밖). box가 있으면 그 타일 크기에 맞춰 그림.
 */
export function nowSoundingCanvas(studioId = currentStudio(), box = null) {
  videoCanvas ||= document.createElement('canvas');
  const data = nowSoundingData(studioId);
  if (!box) { drawNowSounding(videoCanvas, data, 2); return videoCanvas; }
  const W = Math.max(16, Math.round(box.w));
  const H = Math.max(16, Math.round(box.h));
  if (videoCanvas.width !== W) videoCanvas.width = W;
  if (videoCanvas.height !== H) videoCanvas.height = H;
  const ctx = videoCanvas.getContext('2d');
  const top = Math.max(0, Math.min(H / 2, Math.round(box.top || 0))); // room for the monitor name / 모니터 이름 자리
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b0d11';
  ctx.fillRect(0, 0, W, H);
  ctx.translate(0, top);
  paint(ctx, layoutToBox(data, W, H - top, box.k || 1), data, W, H - top);
  return videoCanvas;
}

// ---------------------------------------------------------------- window / 창

let win = null;
let winCanvas = null;
let raf = 0;
let lastSig = '';
let lastTick = 0;

function buildWindow() {
  win = document.createElement('div');
  win.className = 'fx-nowf-win';
  win.dataset.help = 'app.nowFormula';
  win.style.cssText = 'position:fixed;z-index:60;background:#0b0d11;border:1px solid rgba(56,189,248,.45);border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.45);overflow:hidden;max-width:calc(100vw - 16px)';
  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:3px 6px 3px 9px;cursor:move;user-select:none;font:10px ui-monospace,Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:rgba(125,211,252,.9);border-bottom:1px solid rgba(56,189,248,.2)';
  const title = document.createElement('span');
  title.textContent = t('nowf.title');
  const x = document.createElement('button');
  x.type = 'button';
  x.textContent = '×';
  x.title = t('nowf.close');
  x.setAttribute('aria-label', t('nowf.close'));
  x.style.cssText = 'background:none;border:0;color:#94a3b8;font-size:14px;line-height:1;cursor:pointer;padding:0 2px';
  x.addEventListener('click', () => setNowFormula({ open: false }));
  const fsBtn = (txt, d, tip) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = txt;
    b.title = tip;
    b.setAttribute('aria-label', tip);
    b.style.cssText = 'background:none;border:0;color:#94a3b8;font:11px ui-monospace,Menlo,monospace;cursor:pointer;padding:0 3px';
    b.addEventListener('click', () => setNowFormula({ fs: cfg.fs + d }));
    return b;
  };
  const tools = document.createElement('span');
  tools.style.cssText = 'display:flex;align-items:center;gap:2px';
  tools.append(fsBtn('A−', -1, t('nowf.smaller')), fsBtn('A+', 1, t('nowf.larger')), x);
  head.append(title, tools);
  winCanvas = document.createElement('canvas');
  winCanvas.style.cssText = 'display:block';
  win.append(head, winCanvas);
  // drag by the title bar / 제목 막대로 끌기
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = win.getBoundingClientRect();
    const ox = e.clientX - r.left;
    const oy = e.clientY - r.top;
    head.setPointerCapture(e.pointerId);
    const move = (ev) => place(ev.clientX - ox, ev.clientY - oy);
    const up = () => {
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', up);
      const q = win.getBoundingClientRect();
      setNowFormula({ x: Math.round(q.left), y: Math.round(q.top) });
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
  });
  document.body.append(win);
}

function place(x, y) {
  const r = win.getBoundingClientRect();
  const W = globalThis.innerWidth || 1200;
  const H = globalThis.innerHeight || 800;
  const px = Math.min(Math.max(0, x), Math.max(0, W - Math.min(r.width, W)));
  const py = Math.min(Math.max(0, y), Math.max(0, H - 24));
  win.style.left = `${px}px`;
  win.style.top = `${py}px`;
}

function tick(now) {
  raf = 0;
  if (!win || !cfg.open) return;
  const studio = currentStudio();
  const sec = nowSec();
  // redraw when the time or studio changes, and a few times a second for edits / 시각·스튜디오가 바뀌거나 주기적으로
  const sig = `${studio}|${sec.toFixed(3)}|${appState.lang}|${cfg.fs}|${globalThis.innerWidth}`;
  if (sig !== lastSig || now - lastTick > 250) {
    lastSig = sig;
    lastTick = now;
    const size = drawNowSounding(winCanvas, nowSoundingData(studio, sec), globalThis.devicePixelRatio || 1, (globalThis.innerWidth || 1200) - 24);
    winCanvas.style.width = `${size.w}px`;
    winCanvas.style.height = `${size.h}px`;
    const r = win.getBoundingClientRect();
    if (r.right > (globalThis.innerWidth || 1200)) place(r.left, r.top); // keep it on screen / 화면 안에
  }
  raf = requestAnimationFrame(tick);
}

function syncWindow() {
  if (typeof document === 'undefined') return;
  if (!cfg.open) {
    if (win) win.style.display = 'none';
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    return;
  }
  if (!win) buildWindow();
  win.style.display = '';
  win.querySelector('span').textContent = t('nowf.title');
  place(cfg.x ?? Math.max(8, (globalThis.innerWidth || 1200) - 520), cfg.y ?? 70);
  lastSig = '';
  if (!raf) raf = requestAnimationFrame(tick);
}

/** Call once at start-up: opens the window if it was open. / 시작할 때 한 번 */
export function initNowSoundingWindow() { syncWindow(); }

registerSelfCheck('Now-sounding window: box rows = most lines sounding together', (a) => {
  a.equal(maxConcurrent([]), 0, 'nothing');
  a.equal(maxConcurrent([[0, 2]]), 1, 'one line');
  a.equal(maxConcurrent([[0, 2], [1, 3], [2.5, 4]]), 2, 'two at most');
  a.equal(maxConcurrent([[0, 1], [1, 2]]), 2, 'touching ends overlap (both sound at the joint)');
  a.equal(maxConcurrent([[0, 5], [1, 2], [1.5, 3], [4, 6]]), 3, 'three at 1.5–2');
  a.equal(maxConcurrent([[0, NaN], [3, 1]]), 0, 'bad spans ignored');
  a.equal(oneRow(['f(t) = t', 'y(t) = f(1 − t)']), 'f(t) = t  ;  y(t) = f(1 − t)', 'a chain becomes one row');
  if (typeof document !== 'undefined') {
    const one = layoutNowSounding({ rows: [{ text: 'f(t) = t' }], capacity: 3 }, 12, 600);
    const three = layoutNowSounding({ rows: [{ text: 'a' }, { text: 'b' }, { text: 'c' }], capacity: 3, all: [{ text: 'f(t) = t' }] }, 12, 600);
    a.equal(one.h, three.h, 'the height follows the capacity, not the rows sounding now');
    // a long function wraps instead of being cut / 긴 함수는 잘리지 않고 줄바꿈
    const long = 'f(t) = ' + Array.from({ length: 40 }, (_, i) => `${i + 1}·sin(${i + 1}πt)`).join(' + ');
    const L = layoutNowSounding({ rows: [{ text: long }], capacity: 1 }, 12, 300);
    a.ok(L.shown[0].lines.length > 3, `wrapped over ${L.shown[0].lines.length} lines`);
    a.equal(L.shown[0].lines.join(' ').replace(/\s+/g, ' '), long.replace(/\s+/g, ' '), 'no character lost');
    const ctx = mctx();
    ctx.font = FONT(12);
    a.ok(L.shown[0].lines.every((x) => ctx.measureText(x).width <= 300 + 0.5), 'every line fits the width');
    const big = layoutToBox({ rows: [{ text: long }], capacity: 1 }, 400, 60, 1);
    a.ok(big.h <= 60 && big.M.fs < 12, `a box too small shrinks the font (${big.M.fs.toFixed(1)} px) instead of cutting`);
  }
}, { group: 'ui' });
