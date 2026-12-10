/**
 * Length scale — stretch / shrink the lengths of the selected lines by one factor (×1.5, ×0.5 …).
 * Shared by the Glissando timing rack and the Field particle rack (any studio with per-line start / duration
 * can mount it). Default: only the lengths change, every start stays; "Start gaps too" also scales the starts
 * from the earliest selected start, so the whole passage is stretched in time.
 * 길이 배율 — 선택된 선들의 길이를 한 배율로 늘리고 줄임. 글리산도 타이밍 랙 · 필드 입자 랙 공용.
 * 기본: 길이만 바뀌고 시작은 그대로. "시작 간격도"를 켜면 가장 이른 시작을 기준으로 시작도 같은 배율 → 구간 전체가 늘어남.
 */
import { t } from '../core/i18n.js';
import { registerSelfCheck } from '../core/state.js';

/**
 * New start / duration of each item for `factor`. items: [{ id, start, duration }].
 * starts = also scale the starts from the earliest one. Durations are clamped to [min, max], starts to ≥ 0.
 * 배율 적용 결과 (id → { start, duration }). starts = 가장 이른 시작 기준으로 시작도 배율.
 * @returns {Map<string, { start: number, duration: number }>}
 */
export function scaleLengths(items, factor, { starts = false, min = 0.05, max = 600 } = {}) {
  const out = new Map();
  const f = Number(factor);
  if (!Number.isFinite(f) || f <= 0 || !items.length) return out;
  const anchor = Math.min(...items.map((x) => x.start));
  const r = (x) => Number(x.toFixed(4));
  for (const x of items) {
    const duration = r(Math.min(max, Math.max(min, x.duration * f)));
    const start = starts ? r(Math.max(0, anchor + (x.start - anchor) * f)) : x.start;
    out.set(x.id, { start, duration });
  }
  return out;
}

export const LENGTH_SCALE_MIN = 0.05;
export const LENGTH_SCALE_MAX = 20;
const opts = { factor: 1.5, starts: false }; // remembered for the session, shared by every studio / 세션 동안 유지 (스튜디오 공용)

function mk(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/**
 * The control row. count() = how many lines the next apply reaches; apply(factor, { starts }) does the edit
 * (one undo step). Returns { root, sync }.
 * 컨트롤 줄. count() = 적용 대상 개수, apply(factor, { starts }) = 편집 (실행 취소 한 단계).
 */
export function createLengthScale({ count, apply }) {
  const BTN = 'px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 transition';
  const root = mk('div', 'flex flex-wrap items-center gap-1.5 text-[11px]');
  root.dataset.help = 'app.lengthScale';
  const label = mk('span', 'text-slate-400', t('lenScale.label'));
  const input = mk('input', 'w-14 px-1 py-0.5 rounded bg-slate-900 border border-slate-700 text-right font-mono text-[11px]');
  Object.assign(input, { type: 'number', min: String(LENGTH_SCALE_MIN), max: String(LENGTH_SCALE_MAX), step: '0.05', value: String(opts.factor) });
  input.setAttribute('aria-label', t('lenScale.label'));
  const read = () => {
    const f = Number(input.value);
    return Number.isFinite(f) && f > 0 ? Math.min(LENGTH_SCALE_MAX, Math.max(LENGTH_SCALE_MIN, f)) : null;
  };
  input.addEventListener('change', () => { const f = read(); if (f) opts.factor = f; input.value = String(opts.factor); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.dispatchEvent(new Event('change')); go(opts.factor); } });
  const go = (f) => { if (count() > 0 && f && f !== 1) apply(f, { starts: opts.starts }); };
  const quick = (f, text) => { const b = mk('button', BTN, text); b.type = 'button'; b.title = t('lenScale.tip.quick', f); b.addEventListener('click', () => go(f)); return b; };
  const applyBtn = mk('button', 'px-2 py-0.5 rounded bg-amber-600/90 hover:bg-amber-500 text-white text-[11px] font-semibold transition', t('lenScale.apply'));
  applyBtn.type = 'button';
  applyBtn.addEventListener('click', () => { const f = read(); if (f) { opts.factor = f; go(f); } });
  const startsBox = mk('input', 'accent-amber-500 w-3 h-3 cursor-pointer');
  startsBox.type = 'checkbox';
  startsBox.checked = opts.starts;
  startsBox.addEventListener('change', () => { opts.starts = startsBox.checked; });
  const startsLbl = mk('label', 'inline-flex items-center gap-1 text-slate-400 cursor-pointer select-none');
  startsLbl.title = t('lenScale.tip.starts');
  const startsTxt = mk('span', '', t('lenScale.starts'));
  startsLbl.append(startsBox, startsTxt);
  const target = mk('span', 'text-slate-500 font-mono');
  root.append(label, quick(0.5, '×½'), input, applyBtn, quick(2, '×2'), startsLbl, target);
  function sync() {
    const n = count();
    // texts follow a language switch (Glissando's row is built once) / 언어 전환 반영
    label.textContent = t('lenScale.label');
    applyBtn.textContent = t('lenScale.apply');
    startsTxt.textContent = t('lenScale.starts');
    startsLbl.title = t('lenScale.tip.starts');
    target.textContent = t('lenScale.count', n);
    applyBtn.title = t('lenScale.tip.apply', n);
    if (document.activeElement !== input) input.value = String(opts.factor);
    startsBox.checked = opts.starts;
    for (const b of root.querySelectorAll('button')) { b.disabled = n < 1; b.style.opacity = n < 1 ? '0.45' : ''; }
  }
  sync();
  return { root, sync };
}

registerSelfCheck('Length scale: lengths × factor, starts optional', (a) => {
  const items = [{ id: 'a', start: 1, duration: 2 }, { id: 'b', start: 3, duration: 4 }];
  const only = scaleLengths(items, 1.5);
  a.near(only.get('a').duration, 3, 1e-9, 'a length × 1.5');
  a.near(only.get('b').duration, 6, 1e-9, 'b length × 1.5');
  a.near(only.get('b').start, 3, 1e-9, 'starts stay by default');
  const both = scaleLengths(items, 2, { starts: true });
  a.near(both.get('a').start, 1, 1e-9, 'earliest start is the anchor');
  a.near(both.get('b').start, 5, 1e-9, 'start gap × 2');
  a.near(scaleLengths(items, 0.001, { min: 0.1 }).get('a').duration, 0.1, 1e-9, 'clamped to min');
  a.equal(scaleLengths(items, -1).size, 0, 'bad factor = no change');
}, { group: 'ui' });
