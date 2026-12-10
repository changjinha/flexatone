/**
 * ui/studio-controls.js
 * Shared control builders for the studio racks: labelled slider + number box, toggle button,
 * select, segmented buttons, labelled row. One implementation, so the controls look and behave the same in
 * every studio (one drag = one undo step, values not overwritten while being edited).
 * 스튜디오 랙 공용 컨트롤 (슬라이더 + 숫자, 토글, 선택, 라벨 행). 모든 스튜디오가 같은 구현을 사용.
 */

import { clamp, roundTo } from '../core/math-utils.js';
import { t } from '../core/i18n.js';
import { el, setToggle, num } from './panels.js';
import { setSliderDefault, probeStudioDefault } from './slider-reset.js';

/** Neutral rack button. / 랙 기본 버튼 */
export const STUDIO_BTN = 'px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 transition';
export const STUDIO_SELECT = 'bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-slate-200';
const SEG_BTN = 'px-2 py-0.5 rounded text-[11px]';

// Colour rules (the same in every studio) / 색 규칙 (모든 스튜디오 공통)
//   slider   — the app accent (sky) unless a slider names its own accent to mark a group
//   select   — slate-200 text
//   segment  — the chosen button is sky unless the call names a colour that carries a meaning
//   슬라이더 = 앱 강조색(하늘), 선택 상자 = slate-200, 세그먼트 = 하늘 (의미가 있을 때만 다른 색 지정)

/**
 * View level of a control (the shell's Basic / Extended / All switch, ui/rack-layout.js setViewLevel):
 * `lvl(2, node)` shows the node from Extended on, `lvl(3, node)` only in All; level 1 (or none) is always shown.
 * Sliders also take `opts.level`. A hidden control keeps its value and its effect. Rule of thumb: 1 = needed to
 * make a line and hear it, 2 = common options, 3 = fine tuning, view styling, rarely used modes.
 * 컨트롤의 표시 단계: lvl(2, node)는 확장부터, lvl(3, node)는 전체에서만 보임. 슬라이더는 opts.level도 받음.
 * 기준: 1 = 선을 만들고 듣는 데 필요, 2 = 자주 쓰는 옵션, 3 = 미세 조정·보기 꾸밈·드문 모드.
 * @template {HTMLElement} T
 * @param {1|2|3} n
 * @param {T} node
 * @returns {T}
 */
export function lvl(n, node) {
  if (node && n > 1) node.dataset.lvl = String(n);
  return node;
}

/**
 * @param {object} o
 * @param {(fn: () => void) => void} o.push   registers a "sync from the document" callback / 동기화 콜백 등록
 * @param {() => void} o.commit               closes the undo gesture / 실행 취소 제스처 종료
 * @param {(label: string, help: string, opts: object) => string} o.keyOf  coalesce key of a slider / 슬라이더 병합 키
 * @param {string} [o.accent]        default range accent class / 기본 슬라이더 색
 * @param {string} [o.selectClass]
 * @param {boolean} [o.narrow]       controls may shrink inside narrow cards / 좁은 카드에서 줄어듦
 * @param {(get: () => number) => number|null} [o.probe] value of a slider's getter on the default document
 *   (double-click → default, ui/slider-reset.js); a studio whose getters read a local copy of its document
 *   passes its own. Default: probeStudioDefault. / 기본 문서에서의 값 (더블클릭 → 기본값)
 * @param {Record<string, 2|3>} [o.levels] view level by label key, for a studio that keeps its levels in one table
 *   instead of at each call (slider, toggle, labelled). / 라벨 키별 표시 단계 표 (호출마다 적는 대신)
 */
export function createStudioControls({ push, commit, keyOf, accent: defaultAccent = '', selectClass = STUDIO_SELECT, narrow = false, probe = probeStudioDefault, levels = {} }) {
  /**
   * Labelled slider + number box bound to a getter / editor. `set(value, coalesceKey)`.
   * opts: min, max, step, unit, accent, raw (label is text, not an i18n key), integer, compact, level (view level, see lvl),
   * def (default value for double-click; otherwise read from the default document),
   * limits (() => [min, max]: a range that can change, e.g. the ×15 range of ui/wide-toggle.js; read on every sync).
   * 슬라이더 + 숫자 입력. limits = 바뀔 수 있는 범위 (×15 등, 동기화마다 읽음).
   */
  function slider(label, help, get, set, opts) {
    const { step, unit = '', accent = defaultAccent, raw = false, integer = false, compact = false, def, level = levels[label] || 1, limits = null } = opts;
    let { min, max } = opts;
    if (limits) [min, max] = limits();
    const number = el('input', { type: 'number', min, max, step, class: `w-16${narrow ? ' shrink-0' : ''} px-1 py-0.5 rounded bg-slate-950 border border-slate-700 text-right font-mono text-[11px] text-sky-200` });
    const range = el('input', { type: 'range', min, max, step, class: `w-full${narrow ? ' min-w-0' : ''} ${accent}` });
    setSliderDefault(range, def !== undefined ? def : () => probe(get));
    const ckey = keyOf(label, help, opts);
    const fix = (v) => (integer ? Math.round(v) : v);
    range.addEventListener('input', () => { number.value = range.value; set(fix(Number(range.value)), ckey); });
    range.addEventListener('change', commit);
    // the limits are read from the element: a caller may widen them (ui/wide-toggle.js applySliderLimits) / 한계는 요소에서 읽음
    const lim = (v) => clamp(v, Number(range.min), Number(range.max));
    number.addEventListener('input', () => { if (number.dataset.scrubbing) set(fix(lim(num(number.value, get()))), ckey); });
    number.addEventListener('change', () => { set(fix(lim(num(number.value, get()))), number.dataset.scrubbing ? ckey : null); commit(); });
    push(() => {
      if (limits) {
        const [a, b] = limits();
        if (a !== min || b !== max) { min = a; max = b; for (const n of [range, number]) { n.min = String(a); n.max = String(b); } }
      }
      const v = get();
      if (document.activeElement !== range) range.value = String(v);
      if (document.activeElement !== number) number.value = String(roundTo(v, 4));
    });
    const caption = el('span', { class: 'text-[11px] text-slate-300 truncate', text: `${raw ? label : t(label)}${unit ? ` (${unit})` : ''}` });
    const box = `flex flex-col gap-0.5${narrow ? ' min-w-0' : ''}`;
    // compact: label on its own line, then range + number (narrow cards) / 좁은 카드용 배치
    if (compact) return lvl(level, el('div', { class: box, dataset: { help } }, [caption, el('div', { class: 'flex items-center gap-1.5' }, [range, number])]));
    return lvl(level, el('div', { class: box, dataset: { help } }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [caption, number]),
      range,
    ]));
  }

  /** Toggle button that follows `get()`. / 토글 버튼 */
  function toggle(labelKey, help, get, onClick) {
    const b = el('button', { class: `fx-toggle ${STUDIO_BTN}`, text: t(labelKey), dataset: { help }, on: { click: onClick } });
    push(() => setToggle(b, get()));
    return lvl(levels[labelKey] || 1, b);
  }

  /**
   * Select; options: [value, label text], or a group { group: 'heading', options: [[value, label], …] }
   * (shown as an indented block under its heading). / 선택 상자 — 항목 또는 묶음 { group, options }
   */
  function select(help, options, get, set) {
    const opt = ([value, label]) => el('option', { value, text: label });
    const s = el('select', { class: selectClass, dataset: { help }, on: { change: (e) => { set(e.target.value); commit(); } } },
      options.map((o) => (Array.isArray(o) ? opt(o) : el('optgroup', { label: o.group }, o.options.map(opt)))));
    s.addEventListener('keydown', (e) => e.stopPropagation()); // keys typed in a select never reach the app shortcuts / 선택 상자의 키 입력은 앱 단축키로 가지 않음
    push(() => { if (document.activeElement !== s) s.value = String(get()); });
    return s;
  }

  /**
   * Segmented buttons (one of several). options: [value, label text, help key?]; the row wraps
   * in a narrow card. `color` = Tailwind colour name of the chosen button.
   * 세그먼트 버튼 (여러 개 중 하나). 좁은 카드에서는 줄바꿈.
   */
  function segment(help, options, get, set, color = 'sky') {
    return el('div', { class: 'flex flex-wrap gap-0.5 rounded-lg bg-slate-950 border border-slate-800 p-0.5', dataset: help ? { help } : undefined }, options.map(([value, label, itemHelp]) => {
      const h = itemHelp || help;
      const b = el('button', { class: SEG_BTN, text: label, dataset: h ? { help: h } : undefined, on: { click: () => { set(value); commit(); } } });
      push(() => { b.className = `${SEG_BTN} ${get() === value ? `bg-${color || 'sky'}-600 text-white font-semibold` : 'text-slate-400 hover:text-white'}`; });
      return b;
    }));
  }

  /** Label on the left, control on the right. / 왼쪽 라벨, 오른쪽 컨트롤 */
  const labelled = (labelKey, control, help) => lvl(levels[labelKey] || 1, el('label', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300', dataset: { help } }, [t(labelKey), control]));

  return { slider, toggle, select, segment, labelled };
}
