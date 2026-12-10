/**
 * Flexatone — ui/wide-toggle.js
 * Layer 4 (ui, shared): the **×15** checkbox that sits next to a parameter's "Envelope" checkbox. Ticked, the slider,
 * the envelope window's min / max and the engine use the range of core/wide-range.js (15 times as wide, same centre).
 * 계층 4 (ui, 공용): 파라미터의 "엔벨로프" 체크박스 옆 **×15** 체크박스. 체크하면 슬라이더·엔벨로프 창 최소/최대·엔진이
 * core/wide-range.js의 범위(폭 15배, 같은 가운데)를 사용.
 *
 * Imports: core/i18n.js, ui/panels.js, ui/option-inspector.js.
 */

import { I18N, t } from '../core/i18n.js';
import { WIDE_FACTOR, wideLimits, toggleWide } from '../core/wide-range.js';
import { registerSelfCheck } from '../core/state.js';
import { el } from './panels.js';
import { HELP_DB } from './option-inspector.js';

Object.assign(I18N.en, { 'wide.label': `×${WIDE_FACTOR}`, 'wide.title': `Range ×${WIDE_FACTOR}: go outside the slider (15 times as wide, same centre)` });
Object.assign(I18N.ko, { 'wide.label': `×${WIDE_FACTOR}`, 'wide.title': `범위 ×${WIDE_FACTOR}: 슬라이더 밖으로 (폭 15배, 가운데 그대로)` });

if (!HELP_DB['wide.range']) {
  HELP_DB['wide.range'] = {
    en: {
      title: `Range ×${WIDE_FACTOR}`,
      summary: 'Lets this parameter go outside its slider.',
      detail: 'Ticked, the range becomes 15 times as wide around the same centre — a slider of 0…1 runs −7…8, −2…2 runs −30…30. The slider, the number box, the envelope\'s min / max and the sound all use the wide range. Values a parameter can never take (a gain below 0, a frequency at or below 0) stay out. Unticking brings the values that lie outside back to the slider\'s ends.',
      formula: 'centre ± 7.5 · (max − min)',
    },
    ko: {
      title: `범위 ×${WIDE_FACTOR}`,
      summary: '이 파라미터가 슬라이더 범위 밖으로 나갈 수 있게 합니다.',
      detail: '체크하면 범위의 폭이 같은 가운데를 중심으로 15배가 됩니다 — 0…1 슬라이더는 −7…8, −2…2는 −30…30. 슬라이더·숫자 칸·엔벨로프의 최소 / 최대·소리 모두 넓은 범위를 씁니다. 파라미터가 가질 수 없는 값(0 미만의 게인, 0 이하의 주파수)은 여전히 막힙니다. 체크를 풀면 범위 밖의 값은 슬라이더 끝으로 돌아옵니다.',
      formula: '가운데 ± 7.5 · (최대 − 최소)',
    },
  };
}

/**
 * The checkbox with its label. / 라벨 포함 체크박스
 * @param {object} o
 * @param {() => boolean} o.get
 * @param {() => void} o.toggle       flips the stored flag (one undo step, the caller commits) / 저장 플래그 뒤집기
 * @param {(fn: () => void) => void} o.push   registers a sync callback / 동기화 콜백 등록
 * @param {string} [o.accent]         checkbox accent class / 체크박스 색
 * @param {Record<string, string>} [o.dataset]  extra data attributes (tests) / 추가 data 속성
 * @returns {HTMLElement}
 */
export function wideCheckbox({ get, toggle, push, accent = 'accent-amber-500', dataset = {} }) {
  const box = el('input', { type: 'checkbox', class: `${accent} cursor-pointer`, dataset: { wide: '1', ...dataset }, on: { change: () => toggle() } });
  push(() => { box.checked = !!get(); });
  box.checked = !!get();
  return el('label', { class: 'flex items-center gap-1 pb-0.5 text-[10px] text-amber-300/80 cursor-pointer shrink-0', title: t('wide.title'), dataset: { help: 'wide.range' } }, [box, el('span', { text: t('wide.label') })]);
}

/**
 * Give the range / number inputs inside a slider box new limits (the slider of ui/studio-controls.js reads its
 * limits from the elements, so this is all a panel needs). The range input is re-set from the number box, which
 * the browser never clamped. / 슬라이더 상자 안 입력의 한계를 바꿈 (범위 입력은 숫자 칸 값으로 다시 맞춤)
 * @param {HTMLElement} box
 * @param {[number, number]} lim
 */
export function applySliderLimits(box, [lo, hi]) {
  const range = box.querySelector('input[type="range"]');
  const number = box.querySelector('input[type="number"]');
  if (!range || (range.min === String(lo) && range.max === String(hi))) return;
  for (const n of [range, number]) if (n) { n.min = String(lo); n.max = String(hi); }
  if (number && number.value !== '' && document.activeElement !== range) range.value = number.value;
}

registerSelfCheck('×15 range: 15 times as wide, same centre, hard limits kept', (a) => {
  const [l, h] = wideLimits(0, 1, true);
  a.ok(l === -7 && h === 8, `0…1 → ${l}…${h} (−7…8)`);
  const [l2, h2] = wideLimits(-2, 2, true);
  a.ok(l2 === -30 && h2 === 30, `−2…2 → ${l2}…${h2}`);
  a.ok(wideLimits(0, 1, false).join() === '0,1', 'off → unchanged');
  const [l3, h3] = wideLimits(0, 2, true, [0, Infinity]);
  a.ok(l3 === 0 && h3 === 16, `gain 0…2 with hard ≥ 0 → ${l3}…${h3}`);
  const [l4] = wideLimits(20, 200, true, [1, Infinity]);
  a.ok(l4 === 1, `20…200 Hz with hard ≥ 1 → lower end ${l4}`);
  const d = { wide: {} };
  toggleWide(d, 'k');
  a.ok(d.wide.k === true, 'toggle on');
  toggleWide(d, 'k');
  a.ok(!('wide' in d), 'toggle off removes the empty map');
}, { group: 'state' });
