/**
 * Flexatone — ui/theme-colors.js
 * Layer 4 (ui): custom colours of the shell, per theme (Settings → Colors). A view preference of this browser:
 * nothing in the project changes. Each theme keeps its own set; switching the theme applies that theme's set.
 *   - page      → --fx-page            (the ground behind the toolboxes)
 *   - rack      → --fx-rack-bg         (inside of every toolbox)
 *   - line      → --fx-rack-line       (toolbox border)
 *   - sel       → --fx-rack-sel        (border + ring of the selected toolbox)
 *   - text      → --n-50 … --n-200 (main text); --n-300 / --n-400 (secondary text) are mixed toward the toolbox
 *   - accent    → --a-50 … --a-950     (the accent scale, generated from one colour; mirrored in the light theme)
 * Stored as { [theme]: { colors: { field: '#rrggbb' }, vars: { '--var': value } } } — `vars` lets index.html apply
 * the set before the first paint. Canvases keep their own colours.
 * 계층 4 (ui): 테마별 셸 색 사용자 지정 (설정 → 색). 이 브라우저의 보기 설정이며 프로젝트는 바뀌지 않음.
 * 테마마다 따로 저장되고, 테마를 바꾸면 그 테마의 색이 적용됨. `vars`는 첫 화면 전에 index.html이 바로 적용.
 *
 * Imports: none.
 */

export const THEME_COLORS_KEY = 'flexatone.themeColors.v1';

/** field → how to read its current (resolved) colour / 필드 → 현재 색을 읽는 CSS */
export const COLOR_FIELDS = Object.freeze([
  ['page', 'var(--fx-page)'],
  ['rack', 'var(--fx-rack-bg)'],
  ['line', 'var(--fx-rack-line)'],
  ['sel', 'var(--fx-rack-sel)'],
  ['text', 'rgb(var(--n-100))'],
  ['accent', 'rgb(var(--a-400))'],
]);
const FIELD_IDS = COLOR_FIELDS.map(([f]) => f);
/** each theme's own toolbox colour (shell.css --fx-rack-bg) / 테마 기본 툴박스 색 */
const THEME_RACK = { dark: '#12151b', light: '#f1e9d5', gray: '#2d2e31', navy: '#050c1a' };
const A_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

const root = () => document.documentElement;
export const currentTheme = () => (['light', 'gray', 'navy'].includes(root().dataset.fxTheme) ? root().dataset.fxTheme : 'dark');

function readAll() {
  try {
    const o = JSON.parse(globalThis.localStorage?.getItem(THEME_COLORS_KEY) || 'null');
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
}
function writeAll(o) {
  try { globalThis.localStorage?.setItem(THEME_COLORS_KEY, JSON.stringify(o)); } catch { /* session only */ }
}

const isHex = (h) => typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h);
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbHex = (c) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const trip = (c) => c.map((v) => Math.round(v)).join(' ');

/** The accent scale from one colour: --a-400 is the colour; light theme mirrors the direction. / 강조색 단계 생성 */
function accentScale(hex, theme) {
  const base = hexRgb(hex);
  const up = theme === 'light' ? [0, 0, 0] : [255, 255, 255]; // toward --a-50 / --a-50 쪽
  const down = theme === 'light' ? [255, 255, 255] : [0, 0, 0]; // toward --a-950 / --a-950 쪽
  const tUp = { 300: 0.3, 200: 0.55, 100: 0.75, 50: 0.88 };
  const tDown = { 500: 0.12, 600: 0.25, 700: 0.4, 800: 0.55, 900: 0.7, 950: 0.8 };
  const out = {};
  for (const k of A_STEPS) out[`--a-${k}`] = trip(k === 400 ? base : k < 400 ? mix(base, up, tUp[k]) : mix(base, down, tDown[k]));
  return out;
}

/** CSS variables of one theme's colours. / 한 테마 색의 CSS 변수 */
function varsOf(colors, theme, ground) {
  const v = {};
  if (isHex(colors.page)) v['--fx-page'] = colors.page;
  if (isHex(colors.rack)) v['--fx-rack-bg'] = colors.rack;
  if (isHex(colors.line)) v['--fx-rack-line'] = colors.line;
  if (isHex(colors.sel)) v['--fx-rack-sel'] = colors.sel;
  if (isHex(colors.text)) {
    const c = hexRgb(colors.text);
    const g = hexRgb(isHex(colors.rack) ? colors.rack : isHex(ground) ? ground : colors.text);
    v['--n-50'] = trip(c); v['--n-100'] = trip(c); v['--n-200'] = trip(mix(c, g, 0.1));
    v['--n-300'] = trip(mix(c, g, 0.22)); v['--n-400'] = trip(mix(c, g, 0.36)); // secondary text / 보조 글씨
  }
  if (isHex(colors.accent)) Object.assign(v, accentScale(colors.accent, theme));
  return v;
}

let applied = []; // variables this module set on <html> / 이 모듈이 <html>에 넣은 변수
/** Apply the colours of the theme on screen (clears the others first). / 화면 테마의 색 적용 */
export function applyThemeColors() {
  const st = root().style;
  for (const k of applied) st.removeProperty(k);
  // the boot script of index.html may have set any of them / index.html 부트 스크립트가 넣은 것도 지움
  for (const k of ['--fx-page', '--fx-rack-bg', '--fx-rack-line', '--fx-rack-sel', '--n-50', '--n-100', '--n-200', '--n-300', '--n-400', ...A_STEPS.map((s) => `--a-${s}`)]) st.removeProperty(k);
  const theme = currentTheme();
  const vars = readAll()[theme]?.vars || {};
  for (const [k, val] of Object.entries(vars)) st.setProperty(k, val);
  applied = Object.keys(vars);
  globalThis.dispatchEvent(new Event('resize')); // canvases that read the tokens redraw / 토큰을 읽는 캔버스 다시 그림
}

/** The custom colours of the theme on screen ({ field: hex }, only those set). / 사용자 지정 색 */
export function getCustomColors() { return { ...(readAll()[currentTheme()]?.colors || {}) }; }

/** The colour in use for a field (custom or the theme's own), as #rrggbb. / 필드의 현재 색 */
export function getColor(field) {
  const own = getCustomColors()[field];
  if (isHex(own)) return own;
  const css = COLOR_FIELDS.find(([f]) => f === field)?.[1];
  if (!css) return '#000000';
  const probe = document.createElement('span');
  probe.style.cssText = `position:absolute;visibility:hidden;color:${css}`;
  document.body.appendChild(probe);
  const m = getComputedStyle(probe).color.match(/[\d.]+/g) || [0, 0, 0];
  probe.remove();
  return rgbHex(m.slice(0, 3).map(Number));
}

/** Set (hex) or clear (null) one colour of the theme on screen; `save: false` previews only. / 색 설정·해제 */
export function setColor(field, hex, { save = true } = {}) {
  if (!FIELD_IDS.includes(field)) return;
  const theme = currentTheme();
  const all = readAll();
  const colors = { ...(all[theme]?.colors || {}) };
  const ground = THEME_RACK[theme]; // the theme's own toolbox colour, for secondary text / 보조 글씨용

  if (isHex(hex)) colors[field] = hex.toLowerCase(); else delete colors[field];
  if (save) {
    if (Object.keys(colors).length) all[theme] = { colors, vars: varsOf(colors, theme, ground) }; else delete all[theme];
    writeAll(all);
    applyThemeColors();
  } else {
    const vars = varsOf(colors, theme, ground);
    for (const [k, val] of Object.entries(vars)) root().style.setProperty(k, val);
  }
}

/** Back to the theme's own colours. / 테마 기본 색으로 */
export function resetColors() {
  const all = readAll();
  delete all[currentTheme()];
  writeAll(all);
  applyThemeColors();
}

/** Call once at start: applies the set and follows theme changes. / 시작할 때 한 번 */
export function initThemeColors() {
  applyThemeColors();
  new MutationObserver(applyThemeColors).observe(root(), { attributes: true, attributeFilter: ['data-fx-theme'] });
}
