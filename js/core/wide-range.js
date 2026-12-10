/**
 * Flexatone — core/wide-range.js
 * Layer 1 (core, shared): the **×15 range** of a parameter. A parameter whose "×15" box is ticked may go outside its
 * slider: the range becomes 15 times as wide, centred on the original one (0…1 → −7…8). Slider, envelope window and
 * engine all read the range from here, so the three always agree.
 * 계층 1 (core, 공용): 파라미터의 **×15 범위**. "×15"를 체크하면 슬라이더 범위의 폭이 15배가 되고 가운데는 그대로
 * (0…1 → −7…8). 슬라이더·엔벨로프 창·엔진이 모두 여기서 범위를 읽음.
 *
 * Hard limits / 물리 한계: a definition may carry `hard: [lo, hi]` (e.g. a gain never below 0, a frequency above 0).
 * The ×15 range never crosses it; either end may be ±Infinity. / `hard`는 ×15에서도 넘지 않는 한계.
 *
 * No imports: core modules (tremolo-config.js …) use it without a cycle; its self-check is in ui/wide-toggle.js.
 * 의존성 없음 (순환 없이 core에서 사용); 셀프체크는 ui/wide-toggle.js.
 *
 * Storage / 저장: each studio keeps a map `wide: { [key]: true }` (only ticked keys). Old documents have none → every
 * parameter keeps its slider range. / 체크한 키만 담는 맵. 예전 문서에는 없음 → 원래 범위.
 */

export const WIDE_FACTOR = 15;

/**
 * [lo, hi] of a parameter, widened when `on`. / 범위 (on이면 15배)
 * @param {number} lo  slider minimum
 * @param {number} hi  slider maximum
 * @param {boolean} on
 * @param {[number, number]} [hard]
 * @returns {[number, number]}
 */
export function wideLimits(lo, hi, on, hard) {
  if (!on || !Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [lo, hi];
  const c = (lo + hi) / 2;
  const h = ((hi - lo) * WIDE_FACTOR) / 2;
  let a = c - h;
  let b = c + h;
  if (Array.isArray(hard)) {
    if (Number.isFinite(hard[0])) a = Math.max(a, Math.min(hard[0], lo));
    if (Number.isFinite(hard[1])) b = Math.min(b, Math.max(hard[1], hi));
  }
  return [a, b];
}

/** A copy of a definition { min, max, hard? } with the widened range (the same object when off). / 넓힌 정의 */
export function widenDef(def, on) {
  if (!on || !def) return def;
  const [min, max] = wideLimits(def.min, def.max, true, def.hard);
  return { ...def, min, max };
}

/** Same for an envelope `def` { unit, lo, hi, hard? }. / 엔벨로프 정의용 */
export function widenLoHi(def, on) {
  if (!on || !def) return def;
  const [lo, hi] = wideLimits(def.lo, def.hi, true, def.hard);
  return { ...def, lo, hi };
}

/** The stored map, cleaned: only `true` entries with string keys. / 저장 맵 정리 */
export function normalizeWideMap(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const k of Object.keys(raw)) if (raw[k] === true) out[k] = true;
  return out;
}

/** Is `key` widened in `doc.wide`? / 확장 여부 */
export const isWide = (doc, key) => doc?.wide?.[key] === true;

/** Toggle `key` in a draft's map (removes the key when off; the map disappears when empty). / 토글 */
export function toggleWide(draft, key) {
  const m = normalizeWideMap(draft.wide);
  if (m[key]) delete m[key]; else m[key] = true;
  if (Object.keys(m).length) draft.wide = m; else delete draft.wide;
}
