/**
 * Flexatone — ui/settings-window.js
 * Layer 4 (ui): the Settings window. "Settings…" at the bottom of the ⋯ menu opens it as a popup in the middle of the
 * screen, over a dimmed page; the topics are listed on its left (Display · Colors · Playback · Monitors · Editing ·
 * System) and the chosen one is shown on the right. It gathers the preferences of this browser in one place:
 *   - Display: language, theme, UI zoom, layout (landscape / portrait), view level (Basic / Extended / All),
 *     controls (knobs — the default — or sliders, ui/knob.js)
 *   - Playback: follow the playhead in the main windows (Page / Scroll / Off, ui/view-nav.js); playhead dots
 *     where the playhead meets the lines (on / size / colour, ui/playhead-dots.js)
 *   - Colors: custom colours of the theme on screen (ui/theme-colors.js) — page, toolbox, border, selection, text, accent
 *   - Editing: 🧲 Snap on / off, grid or curve snap; curve snap reach and local min / max with its local range (ui/curve-snap.js)
 *   - Start: show the start screen every time the app opens
 *   - Render cache: the Manager's disk cache of rendered tracks — on / off, size cap, used size, clear
 *   - Reset: default block layout (positions only)
 * Every control drives the same code path as the existing control (the View group of the ⋯ menu, the level switch
 * of the top bar), so both stay in step; nothing here changes the project.
 * 계층 4 (ui): 설정 창. ⋯ 메뉴 맨 아래 “설정…”이 화면 가운데 팝업으로 엶 (왼쪽 주제 목록: 화면·색·재생·모니터·편집·시스템). 이 브라우저의 설정을 한곳에:
 * 화면(언어·테마·확대·가로/세로·표시 단계·컨트롤 노브/슬라이더), 시작(시작 화면 매번 보기), 렌더 캐시(켜기·용량·사용량·비우기), 초기화(기본 배치).
 * 각 컨트롤은 기존 컨트롤과 같은 경로를 써서 서로 맞춰짐. 프로젝트는 바뀌지 않음.
 *
 * Imports: core/i18n.js, core/state.js, audio/manager-mixer.js, ui/rack-layout.js, ui/option-inspector.js, ui/start-screen.js, ui/theme-colors.js, ui/playhead-dots.js, ui/knob.js.
 */

import { I18N, t, LANGUAGES } from '../core/i18n.js';
import { appState, subscribe, setLanguage, setPref, setUiZoom } from '../core/state.js';
import { getRenderStatus, setTrackCache, clearTrackCache } from '../audio/manager-mixer.js';
import { getViewLevel, resetRackLayout } from './rack-layout.js';
import { HELP_DB } from './option-inspector.js';
import { getFollowMode, setFollowMode, getFollowAnchor, setFollowAnchor } from './view-nav.js';
import { getNowFormula, setNowFormula, initNowSoundingWindow, NOW_FORMULA_FS } from './now-formula.js';
import { getPlayheadDots, setPlayheadDots, resetPlayheadDots, onPlayheadDotsChange, PLAYHEAD_DOT_SIZE } from './playhead-dots.js';
import { getStartAlways, setStartAlways } from './start-screen.js';
import { setTheme } from './shell.js';
import { COLOR_FIELDS, getColor, getCustomColors, setColor, resetColors, initThemeColors, applyThemeColors } from './theme-colors.js';
import { curveSnapPrefs, CURVE_SNAP_PX, CURVE_SNAP_LOCAL } from './curve-snap.js';
import { knobsOn, setKnobsOn } from './knob.js';

Object.assign(I18N.en, {
  'set.menu': 'Settings…',
  'set.title': 'Settings',
  'set.close': 'Close',
  'set.display': 'Display',
  'set.lang': 'Language',
  'set.theme': 'Theme',
  'set.zoom': 'UI zoom',
  'set.layout': 'Layout',
  'set.layout.land': 'Landscape',
  'set.layout.port': 'Portrait',
  'set.level': 'View level',
  'set.controls': 'Controls',
  'set.controls.knobs': 'Knobs',
  'set.controls.sliders': 'Sliders',
  'set.playback': 'Playback',
  'set.dots': 'Playhead dots',
  'set.dots.on': 'Mark where the playhead meets each sounding line',
  'set.dots.size': 'Dot size',
  'set.dots.color': 'Dot colour',
  'set.dots.follow': 'Line colour',
  'set.dots.custom': 'One colour',
  'set.dots.reset': 'Default dots',
  'set.nowf.on': 'Now-sounding function window',
  'set.nowf.fs': 'Function text size',
  'set.follow': 'Follow playhead',
  'set.follow.page': 'Page',
  'set.follow.scroll': 'Scroll',
  'set.follow.off': 'Off',
  'set.followAnchor': 'Playhead position',
  'set.followAnchor.tip': '0 = left edge · 0.5 = centre · 1 = right edge',
  'set.start': 'Start',
  'set.startAlways': 'Show the start screen every time the app opens',
  'set.cache': 'Render cache',
  'set.cacheOn': 'Keep rendered Manager tracks on disk',
  'set.cacheCap': 'Size limit',
  'set.cacheUsed': 'Used',
  'set.cacheUnknown': '—',
  'set.cacheClear': 'Clear cache',
  'set.cacheCleared': (n) => `Render cache cleared (${n} files)`,
  'set.reset': 'Reset',
  'set.layoutReset': 'Default block layout',
  'set.note': 'Settings of this browser — the project is not changed.',
  'set.colors': (theme) => `Colors — ${theme} theme`,
  'set.col.page': 'Background',
  'set.col.rack': 'Toolbox',
  'set.col.line': 'Toolbox border',
  'set.col.sel': 'Selected toolbox',
  'set.col.text': 'Text',
  'set.col.accent': 'Accent',
  'set.col.undo': 'Back to the theme colour',
  'set.col.reset': 'Reset colours of this theme',
  'set.topic.display': 'Display',
  'set.nowf': 'Function window',
  'set.topic.colors': 'Colors',
  'set.topic.playback': 'Playback',
  'set.topic.monitors': 'Monitors',
  'set.topic.editing': 'Editing',
  'set.topic.system': 'System',
  'set.snap': 'Snap',
  'set.snap.on': 'Snap dragged positions (🧲)',
  'set.snap.mode': 'Snap mode',
  'set.curve': 'Curve snap',
  'set.curve.px': 'Reach',
  'set.curve.px.tip': 'How close (screen px) a dragged point must come before it snaps',
  'set.curve.ext': 'Also snap to local min / max of the other lines',
  'set.curve.local': 'Local range',
  'set.curve.local.tip': 'Small: every bump is a min / max (sensitive) · large: only the main peaks and valleys',
  'set.curve.local.unit': '% of the line',
});
Object.assign(I18N.ko, {
  'set.menu': '설정…',
  'set.title': '설정',
  'set.close': '닫기',
  'set.display': '화면',
  'set.lang': '언어',
  'set.theme': '테마',
  'set.zoom': 'UI 확대',
  'set.layout': '배치',
  'set.layout.land': '가로',
  'set.layout.port': '세로',
  'set.level': '표시 단계',
  'set.controls': '컨트롤',
  'set.controls.knobs': '노브',
  'set.controls.sliders': '슬라이더',
  'set.playback': '재생',
  'set.dots': '플레이헤드 점',
  'set.dots.on': '플레이헤드가 소리 나는 선과 만나는 점 표시',
  'set.dots.size': '점 크기',
  'set.dots.color': '점 색',
  'set.dots.follow': '선 색',
  'set.dots.custom': '한 가지 색',
  'set.dots.reset': '점 기본값',
  'set.nowf.on': '지금 지나가는 함수 창',
  'set.nowf.fs': '함수 글씨 크기',
  'set.follow': '플레이헤드 따라가기',
  'set.follow.page': '페이지',
  'set.follow.scroll': '스크롤',
  'set.follow.off': '끔',
  'set.followAnchor': '플레이헤드 위치',
  'set.followAnchor.tip': '0 = 왼쪽 끝 · 0.5 = 가운데 · 1 = 오른쪽 끝',
  'set.start': '시작',
  'set.startAlways': '앱을 열 때마다 시작 화면 보기',
  'set.cache': '렌더 캐시',
  'set.cacheOn': '렌더된 매니저 트랙을 디스크에 보관',
  'set.cacheCap': '용량 상한',
  'set.cacheUsed': '사용 중',
  'set.cacheUnknown': '—',
  'set.cacheClear': '캐시 비우기',
  'set.cacheCleared': (n) => `렌더 캐시를 비웠습니다 (파일 ${n}개)`,
  'set.reset': '초기화',
  'set.layoutReset': '기본 블록 배치',
  'set.note': '이 브라우저의 설정입니다 — 프로젝트는 바뀌지 않습니다.',
  'set.colors': (theme) => `색 — ${theme} 테마`,
  'set.col.page': '배경',
  'set.col.rack': '툴박스',
  'set.col.line': '툴박스 테두리',
  'set.col.sel': '선택된 툴박스',
  'set.col.text': '글씨',
  'set.col.accent': '강조색',
  'set.col.undo': '테마 기본 색으로',
  'set.col.reset': '이 테마의 색 초기화',
  'set.topic.display': '화면',
  'set.nowf': '함수 창',
  'set.topic.colors': '색',
  'set.topic.playback': '재생',
  'set.topic.monitors': '모니터',
  'set.topic.editing': '편집',
  'set.topic.system': '시스템',
  'set.snap': '스냅',
  'set.snap.on': '드래그 위치 스냅 (🧲)',
  'set.snap.mode': '스냅 종류',
  'set.curve': '곡선 스냅',
  'set.curve.px': '거리',
  'set.curve.px.tip': '끄는 점이 화면에서 몇 px 안에 와야 붙는지',
  'set.curve.ext': '다른 선의 로컬 최소·최대에도 스냅',
  'set.curve.local': '로컬 범위',
  'set.curve.local.tip': '작게: 작은 굴곡까지 최소·최대로 봄 (민감) · 크게: 큰 봉우리·골짜기만',
  'set.curve.local.unit': '% (선 길이)',
});

HELP_DB['app.settings'] = {
  en: { title: 'Settings', summary: 'The preferences of this browser in one window, below the ⋯ button.', detail: 'Display: language, theme, UI zoom, landscape / portrait and the view level — the same settings as the View group of the ⋯ menu and the level switch of the top bar, kept in step with them. Start: open the start screen every time the app opens (otherwise only the first time). Render cache: the Manager keeps rendered tracks on disk so a reopened project plays without rendering again; switch it off, change its size limit (the oldest files go first) or clear it. Reset: put every moved block back. Nothing here changes the project. Esc or a click outside closes the window.', formula: '' },
  ko: { title: '설정', summary: '이 브라우저의 설정을 ⋯ 버튼 아래 한 창에 모음.', detail: '화면: 언어, 테마, UI 확대, 가로 / 세로, 표시 단계 — ⋯ 메뉴의 보기 묶음과 상단 바의 표시 단계와 같은 설정이며 서로 맞춰집니다. 시작: 앱을 열 때마다 시작 화면을 엶 (아니면 처음 한 번만). 렌더 캐시: 매니저가 렌더한 트랙을 디스크에 보관해 다시 연 프로젝트가 렌더 없이 재생됩니다. 끄거나, 용량 상한을 바꾸거나(오래된 파일부터 지움), 비울 수 있습니다. 초기화: 옮긴 블록을 모두 제자리로. 프로젝트는 바뀌지 않습니다. Esc나 바깥 클릭으로 닫힙니다.', formula: '' },
};

HELP_DB['app.curveSnap'] = {
  en: { title: 'Curve snap', summary: 'What a dragged point snaps to in Curve snap, and from how far.', detail: 'Curve snap (🧲 Snap set to Curve snap) moves a dragged point onto the nearest snap point of another line when it comes within Reach (screen px, 4 … 40, default 12): its start, its end, the anchors of a drawn spline (Glissando) and — when "local min / max" is on — its local highest and lowest points. A point is a local max (min) when no part of the line within ± Local range of it is higher (lower); Local range is a share of that line\'s own length (1 … 50 %, default 10 %). A small range is sensitive: every bump counts. A large one keeps only the main peaks and valleys. A flat line has none. The same settings apply in Glissando and in the Locate tool of Field, Draw, Tempo and Space. A view preference of this browser; the project is not changed.', formula: '' },
  ko: { title: '곡선 스냅', summary: '곡선 스냅에서 끄는 점이 어디에, 얼마나 가까이서 붙는지.', detail: '곡선 스냅(🧲 스냅 종류 = 곡선 스냅)은 끄는 점이 거리(화면 px, 4 … 40, 기본 12) 안에 들어오면 다른 선의 가장 가까운 스냅 점으로 옮깁니다: 시작, 끝, 그린 스플라인의 점(글리산도), 그리고 "로컬 최소·최대"가 켜져 있으면 국소적으로 가장 높고 낮은 점. 그 점 주변 ±로컬 범위 안에 더 높은(낮은) 곳이 없으면 로컬 최대(최소)입니다. 로컬 범위는 그 선 길이의 비율(1 … 50 %, 기본 10 %)이며, 작으면 작은 굴곡까지 잡고(민감) 크면 큰 봉우리·골짜기만 남습니다. 평평한 선에는 없습니다. 글리산도와 필드·드로·템포·스페이스의 이동 도구에 같이 적용됩니다. 이 브라우저의 보기 설정이며 프로젝트는 바뀌지 않습니다.', formula: '' },
};

HELP_DB['app.themeColors'] = {
  en: { title: 'Colors', summary: 'Your own colours for the theme on screen.', detail: 'Background (the ground behind the toolboxes), Toolbox (inside of every toolbox), Toolbox border, Selected toolbox (border and ring of the toolbox last clicked), Text (main text) and Accent (selection, primary buttons; the lighter and darker steps are made from it). Each theme keeps its own colours: switch the theme first, then pick. ↺ returns one colour to the theme’s own; Reset returns all of them. A view preference of this browser — the project and the canvases are not changed.', formula: '' },
  ko: { title: '색', summary: '지금 테마의 색을 직접 고릅니다.', detail: '배경(툴박스 뒤 바탕), 툴박스(툴박스 안쪽 면), 툴박스 테두리, 선택된 툴박스(마지막으로 클릭한 툴박스의 테두리와 고리), 글씨(본문 글씨), 강조색(선택·주 버튼; 더 밝고 어두운 단계는 이 색에서 만들어짐). 테마마다 따로 저장되므로 테마를 먼저 바꾼 뒤 고르세요. ↺는 그 색만, 초기화는 전부 테마 기본 색으로 되돌립니다. 이 브라우저의 보기 설정이며 프로젝트와 캔버스는 바뀌지 않습니다.', formula: '' },
};

HELP_DB['app.followPlayhead'] = {
  en: { title: 'Follow playhead', summary: 'Whether the main window of a studio moves with the playhead when the time axis is zoomed in.', detail: 'Page (default): when the playhead runs past the right edge (or jumps outside, e.g. a loop), the window turns to the next page with the playhead near its left edge. Scroll: the window moves continuously and keeps the playhead at a set place — Playhead position 0…1 (0 = left edge, 0.5 = centre, the default, 1 = right edge) (it redraws the window every frame, which costs more in heavy studios). Off: the window stays where it is and the playhead runs out of view. The span (zoom) is kept, and the window does not run past the end of the piece. Applies to the main window of every studio and to the Manager (timeline and Master View).', formula: '' },
  ko: { title: '플레이헤드 따라가기', summary: '시간축을 확대했을 때 스튜디오의 메인 윈도우가 플레이헤드와 함께 움직일지.', detail: '페이지(기본): 플레이헤드가 오른쪽 끝을 넘으면(또는 반복 재생처럼 바깥으로 뛰면) 창이 다음 페이지로 넘어가 플레이헤드가 왼쪽 가까이에 옵니다. 스크롤: 창이 계속 움직이며 플레이헤드를 정한 위치에 둡니다 — 플레이헤드 위치 0…1 (0 = 왼쪽 끝, 0.5 = 가운데(기본), 1 = 오른쪽 끝) (매 프레임 창을 다시 그려 무거운 스튜디오에서는 부담이 큽니다). 끔: 창은 그대로이고 플레이헤드는 화면 밖으로 나갑니다. 폭(확대)은 유지되고 곡의 끝을 넘지 않습니다. 모든 스튜디오의 메인 윈도우와 매니저(타임라인·마스터 뷰)에 적용됩니다.', formula: '' },
};
HELP_DB['app.playheadDots'] = {
  en: { title: 'Playhead dots', summary: 'A dot on every sounding line where the playhead crosses it, moving with the playhead while playing and while scrubbing.', detail: 'On by default. Dot size sets the radius in pixels (1.5 … 12, default 4). Dot colour: Line colour (default) paints each dot in the colour of its line; One colour uses the colour you pick for every dot. Muted lines (and lines silenced by solo) get no dot. Shown in every studio monitor that has a playhead over lines — Glissando, Draw, Field, Grid (both windows), Space (observed pitch), Tempo (timeline and score graph), Cloud (main and curve strip), Chaos, Fractal (main and lens), Wave (ridges) — and in the Timeline monitor of every studio, so also in exported videos of those monitors. A view preference of this browser; the project is not changed.', formula: '' },
  ko: { title: '플레이헤드 점', summary: '플레이헤드가 소리 나는 선과 만나는 곳마다 점을 찍고, 재생·스크럽할 때 플레이헤드와 함께 움직입니다.', detail: '기본으로 켜져 있습니다. 점 크기는 반지름(픽셀, 1.5 … 12, 기본 4). 점 색: 선 색(기본)은 각 점을 그 선의 색으로, 한 가지 색은 고른 색 하나로 모든 점을 칠합니다. 음소거된 선(솔로로 꺼진 선 포함)에는 점이 없습니다. 플레이헤드가 선 위를 지나는 모든 스튜디오 모니터(글리산도, 드로우, 필드, 그리드 두 창, 스페이스 관측 음고, 템포 타임라인·스코어 그래프, 클라우드 메인·곡선 띠, 카오스, 프랙탈 메인·렌즈, 웨이브 능선)와 모든 스튜디오의 타임라인 모니터에 보이며, 그 모니터를 담는 내보낸 동영상에도 나옵니다. 이 브라우저의 보기 설정이며 프로젝트는 바뀌지 않습니다.', formula: '' },
};

HELP_DB['app.nowFormula'] = {
  en: { title: 'Now-sounding function window', summary: 'A small window of its own (outside the monitors) that lists the final function of every line sounding at the playhead, one function per row; also a monitor you can choose in Export video.', detail: 'Each row: the line\'s colour and name, its own time t (0 = its start, 1 = its end) and its final function — the curve engine with the current values put in, then each operator as a step and reverse / inverse (the same text as the Final function box of the toolbox). While stopped it shows what sounds at the cue. The window has as many rows as lines ever sound together in the piece, so it keeps its size while lines come and go; a row longer than the window ends in "…". Glissando: one row per heard voice (muted / solo-silenced voices are left out). Chaos: the system\'s equation, one part per row; a swept parameter shows its value at that time. Wave: the medium\'s equation with its values. Open it here; drag it by its title bar; × closes it. Export video lists "Now sounding" among the monitors (off until you tick it) whether the window is open or not, and records it as its own tile. A view preference of this browser; the project is not changed.', formula: '' },
  ko: { title: '지금 지나가는 함수 창', summary: '모니터 밖의 별도 작은 창. 플레이헤드에서 소리 나는 모든 선의 최종 함수를 한 줄씩 보여 주며, 동영상 내보내기에서 모니터로 고를 수도 있습니다.', detail: '각 줄: 선의 색과 이름, 그 선의 시간 t (0 = 시작, 1 = 끝), 최종 함수 — 지금 값을 넣은 곡선 엔진, 연산자 단계, 뒤집기 / 반전 (툴박스의 최종 함수 칸과 같은 글). 멈춘 동안에는 큐 위치의 함수를 보여 줍니다. 줄 수는 곡에서 동시에 소리 나는 최대 선 수라서 선이 생기고 사라져도 크기가 그대로이고, 창보다 긴 줄은 "…"로 끝납니다. 글리산도: 들리는 보이스마다 한 줄 (음소거·솔로로 꺼진 보이스 제외). 카오스: 시스템 방정식을 부분마다 한 줄, 스윕 매개변수는 그 순간 값. 웨이브: 값을 넣은 매질 방정식. 여기서 열고, 제목 막대로 끌어 옮기고, ×로 닫습니다. 동영상 내보내기의 모니터 목록에는 창을 열지 않아도 "지금 지나가는 함수"가 나오며(기본 해제), 고르면 별도 타일로 녹화됩니다. 이 브라우저의 보기 설정이며 프로젝트는 바뀌지 않습니다.', formula: '' },
};

const CACHE_KEY = 'flexatone.trackCacheSettings.v1'; // { on: bool, gb: number }
const CACHE_CAPS_GB = [0.5, 1.5, 3, 6];
const THEMES = [['dark', 'shell.theme.dark'], ['light', 'shell.theme.light'], ['gray', 'shell.theme.gray'], ['navy', 'shell.theme.navy']];
const LEVELS = [[1, 'shell.level.basic'], [2, 'shell.level.ext'], [3, 'shell.level.all']];

const $ = (id) => document.getElementById(id);
const TOPICS = ['display', 'colors', 'playback', 'monitors', 'editing', 'system'];
let topic = 'display'; // the topic on screen (kept while the app runs) / 보이는 주제
let back = null; // the dimmed layer the popup sits on / 팝업 뒤의 어두운 층
let win = null;
const isOpen = () => !!back && !back.classList.contains('hidden');
let hooks = { showToast: () => {} };

function readCacheSettings() {
  try {
    const o = JSON.parse(globalThis.localStorage?.getItem(CACHE_KEY) || 'null');
    if (o && typeof o === 'object') return { on: o.on !== false, gb: CACHE_CAPS_GB.includes(o.gb) ? o.gb : 1.5 };
  } catch { /* default */ }
  return { on: true, gb: 1.5 };
}
function writeCacheSettings(s) {
  try { globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify(s)); } catch { /* session only */ }
  setTrackCache({ on: s.on, maxBytes: s.gb * 1e9 });
}

function fmtBytes(b) {
  if (!Number.isFinite(b)) return t('set.cacheUnknown');
  if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  return `${Math.round(b / 1e3)} kB`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const seg = (name, items, cur) => `<span class="fx-seg" data-set="${name}">${items.map(([v, label]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${String(v) === String(cur)}">${esc(label)}</button>`).join('')}</span>`;
const row = (label, ctl, extra = '') => `<div class="fx-menu-row"${extra}><span>${esc(label)}</span>${ctl}</div>`;

function colorRows() {
  const own = getCustomColors();
  return COLOR_FIELDS.map(([f]) => {
    const hex = getColor(f);
    return row(t(`set.col.${f}`), `<span class="fx-set-color"><code>${esc(hex)}</code><input type="color" data-col="${f}" value="${esc(hex)}" aria-label="${esc(t(`set.col.${f}`))}" /><button type="button" class="fx-set-undo" data-act="colUndo" data-f="${f}" title="${esc(t('set.col.undo'))}"${own[f] ? '' : ' disabled'}>↺</button></span>`, ' data-help="app.themeColors"');
  }).join('');
}

function dotRows() {
  const d = getPlayheadDots();
  const S = PLAYHEAD_DOT_SIZE;
  const help = ' data-help="app.playheadDots"';
  return `<label class="fx-menu-row fx-set-check"${help}><input type="checkbox" data-set="dotsOn"${d.on ? ' checked' : ''} /><span>${esc(t('set.dots.on'))}</span></label>`
    + (d.on ? row(t('set.dots.size'), `<span class="fx-set-anchor"><input data-set="dotSizeRange" type="range" min="${S.min}" max="${S.max}" step="${S.step}" value="${d.size}" aria-label="${esc(t('set.dots.size'))}" /><input data-set="dotSize" type="number" min="${S.min}" max="${S.max}" step="${S.step}" value="${d.size}" aria-label="${esc(t('set.dots.size'))}" /></span>`, help)
      + row(t('set.dots.color'), `<span class="fx-set-color">${seg('dotColor', [['line', t('set.dots.follow')], ['one', t('set.dots.custom')]], d.follow ? 'line' : 'one')}<input type="color" data-dotcol="1" value="${esc(d.color)}" aria-label="${esc(t('set.dots.color'))}"${d.follow ? ' disabled' : ''} /></span>`, help)
      + `<div class="fx-set-actions"${help}><button type="button" class="fx-btn" data-act="dotsReset">${esc(t('set.dots.reset'))}</button></div>` : '');
}

function nowFormulaRows() {
  const d = getNowFormula();
  const F = NOW_FORMULA_FS;
  const help = ' data-help="app.nowFormula"';
  return `<label class="fx-menu-row fx-set-check"${help}><input type="checkbox" data-set="nowfOn"${d.open ? ' checked' : ''} /><span>${esc(t('set.nowf.on'))}</span></label>`
    + row(t('set.nowf.fs'), `<span class="fx-set-anchor"><input data-set="nowfFsRange" type="range" min="${F.min}" max="${F.max}" step="${F.step}" value="${d.fs}" aria-label="${esc(t('set.nowf.fs'))}" /><input data-set="nowfFs" type="number" min="${F.min}" max="${F.max}" step="${F.step}" value="${d.fs}" aria-label="${esc(t('set.nowf.fs'))}" /></span>`, help);
}

function snapRows() {
  const c = curveSnapPrefs();
  const help = ' data-help="app.curveSnap"';
  const curve = appState.locateSnapMode === 'curve';
  const pct = Math.round(c.local * 100);
  return `<label class="fx-menu-row fx-set-check" data-help="gliss.snap"><input type="checkbox" data-set="snapOn"${appState.locateSnap ? ' checked' : ''} /><span>${esc(t('set.snap.on'))}</span></label>`
    + row(t('set.snap.mode'), seg('snapMode', [['grid', t('view.snap.grid')], ['curve', t('view.snap.curve')]], curve ? 'curve' : 'grid'), ' data-help="gliss.snapMode"')
    + `<div class="fx-menu-line"></div><span class="fx-menu-h"${help}>${esc(t('set.curve'))}</span>`
    + row(t('set.curve.px'), `<span class="fx-set-anchor" title="${esc(t('set.curve.px.tip'))}"><input data-set="snapPxRange" type="range" min="${CURVE_SNAP_PX.min}" max="${CURVE_SNAP_PX.max}" step="1" value="${c.px}" aria-label="${esc(t('set.curve.px'))}" /><input data-set="snapPx" type="number" min="${CURVE_SNAP_PX.min}" max="${CURVE_SNAP_PX.max}" step="1" value="${c.px}" aria-label="${esc(t('set.curve.px'))}" /> px</span>`, help)
    + `<label class="fx-menu-row fx-set-check"${help}><input type="checkbox" data-set="snapExt"${c.extrema ? ' checked' : ''} /><span>${esc(t('set.curve.ext'))}</span></label>`
    + row(t('set.curve.local'), `<span class="fx-set-anchor" title="${esc(t('set.curve.local.tip'))}"><input data-set="snapLocalRange" type="range" min="${CURVE_SNAP_LOCAL.min * 100}" max="${CURVE_SNAP_LOCAL.max * 100}" step="1" value="${pct}" aria-label="${esc(t('set.curve.local'))}"${c.extrema ? '' : ' disabled'} /><input data-set="snapLocal" type="number" min="${CURVE_SNAP_LOCAL.min * 100}" max="${CURVE_SNAP_LOCAL.max * 100}" step="1" value="${pct}" aria-label="${esc(t('set.curve.local'))}"${c.extrema ? '' : ' disabled'} /> ${esc(t('set.curve.local.unit'))}</span>`, help)
    + `<p class="fx-set-note">${esc(t('set.curve.local.tip'))}</p>`;
}

function topicBody(theme) {
  const cache = readCacheSettings();
  const used = getRenderStatus()?.cache?.bytes;
  switch (topic) {
    case 'colors': return `
    <span class="fx-menu-h" data-help="app.themeColors">${esc(t('set.colors', t(THEMES.find(([v]) => v === theme)?.[1] || 'shell.theme.dark')))}</span>
    ${colorRows()}
    <div class="fx-set-actions"><button type="button" class="fx-btn" data-act="colorsReset"${Object.keys(getCustomColors()).length ? '' : ' disabled'}>${esc(t('set.col.reset'))}</button></div>`;
    case 'playback': return `
    ${row(t('set.follow'), seg('follow', [['page', t('set.follow.page')], ['scroll', t('set.follow.scroll')], ['off', t('set.follow.off')]], getFollowMode()), ' data-help="app.followPlayhead"')}
    ${getFollowMode() === 'scroll' ? row(t('set.followAnchor'), `<span class="fx-set-anchor" title="${esc(t('set.followAnchor.tip'))}"><input data-set="anchorRange" type="range" min="0" max="1" step="0.01" value="${getFollowAnchor()}" aria-label="${esc(t('set.followAnchor'))}" /><input data-set="anchor" type="number" min="0" max="1" step="0.05" value="${+getFollowAnchor().toFixed(2)}" aria-label="${esc(t('set.followAnchor'))}" /></span>`, ' data-help="app.followPlayhead"') : ''}`;
    case 'monitors': return `
    <span class="fx-menu-h" data-help="app.playheadDots">${esc(t('set.dots'))}</span>
    ${dotRows()}
    <div class="fx-menu-line"></div>
    <span class="fx-menu-h" data-help="app.nowFormula">${esc(t('set.nowf'))}</span>
    ${nowFormulaRows()}`;
    case 'editing': return `
    <span class="fx-menu-h" data-help="gliss.snap">${esc(t('set.snap'))}</span>
    ${snapRows()}`;
    case 'system': return `
    <span class="fx-menu-h">${esc(t('set.start'))}</span>
    <label class="fx-menu-row fx-set-check" data-help="app.startScreen"><input type="checkbox" data-set="startAlways"${getStartAlways() ? ' checked' : ''} /><span>${esc(t('set.startAlways'))}</span></label>
    <div class="fx-menu-line"></div>
    <span class="fx-menu-h">${esc(t('set.cache'))}</span>
    <label class="fx-menu-row fx-set-check"><input type="checkbox" data-set="cacheOn"${cache.on ? ' checked' : ''} /><span>${esc(t('set.cacheOn'))}</span></label>
    ${row(t('set.cacheCap'), seg('cacheGb', CACHE_CAPS_GB.map((g) => [g, `${g} GB`]), cache.gb))}
    ${row(t('set.cacheUsed'), `<span class="fx-mono">${esc(fmtBytes(used))}</span>`)}
    <div class="fx-set-actions"><button type="button" class="fx-btn" data-act="cacheClear">${esc(t('set.cacheClear'))}</button></div>
    <div class="fx-menu-line"></div>
    <span class="fx-menu-h">${esc(t('set.reset'))}</span>
    <div class="fx-set-actions"><button type="button" class="fx-btn" data-act="layoutReset" data-help="app.layoutReset">${esc(t('set.layoutReset'))}</button></div>`;
    default: return `
    ${row(t('set.lang'), seg('lang', Object.values(LANGUAGES).map((l) => [l.code, l.nativeName]), appState.lang))}
    ${row(t('set.theme'), seg('theme', THEMES.map(([v, k]) => [v, t(k)]), theme), ' data-help="app.theme"')}
    ${row(t('set.zoom'), `<span class="fx-zoom"><button type="button" data-act="zoomOut" aria-label="UI zoom out">−</button><input data-set="zoom" type="number" min="40" max="200" step="10" value="${appState.uiZoom}" aria-label="UI zoom percent" /><button type="button" data-act="zoomIn" aria-label="UI zoom in">+</button></span>`)}
    ${row(t('set.layout'), seg('layout', [['landscape', t('set.layout.land')], ['portrait', t('set.layout.port')]], appState.layout === 'portrait' ? 'portrait' : 'landscape'))}
    ${row(t('set.level'), seg('level', LEVELS.map(([v, k]) => [v, t(k)]), getViewLevel()), ' data-help="app.viewLevel"')}
    ${row(t('set.controls'), seg('controls', [['knobs', t('set.controls.knobs')], ['sliders', t('set.controls.sliders')]], knobsOn() ? 'knobs' : 'sliders'), ' data-help="app.knobs"')}`;
  }
}

function paint() {
  if (!isOpen() || picking) return;
  const theme = document.documentElement.dataset.fxTheme || 'dark';
  const scroll = win.querySelector('.fx-set-body')?.scrollTop || 0;
  win.innerHTML = `
    <div class="fx-set-head"><span>${esc(t('set.title'))}</span><button type="button" class="fx-set-x" data-act="close" aria-label="${esc(t('set.close'))}">×</button></div>
    <div class="fx-set-main">
      <nav class="fx-set-nav" role="tablist" aria-label="${esc(t('set.title'))}">${TOPICS.map((k) => `<button type="button" role="tab" data-topic="${k}" aria-selected="${k === topic}">${esc(t(`set.topic.${k}`))}</button>`).join('')}</nav>
      <div class="fx-set-body" role="tabpanel">
        <div class="fx-set-title">${esc(t(`set.topic.${topic}`))}</div>
        ${topicBody(theme)}
        <p class="fx-set-note">${esc(t('set.note'))}</p>
      </div>
    </div>`;
  const body = win.querySelector('.fx-set-body');
  if (body) body.scrollTop = scroll;
}

let picking = false; // a colour picker is open: the window must not be rebuilt under it / 색 선택기가 열린 동안 다시 그리지 않음

function onClick(e) {
  // a click on a colour swatch opens the native picker on that very element — rebuilding the window here would
  // detach it and the chosen colour would go nowhere / 색 칸 클릭은 그 요소에 선택기를 엶 — 여기서 다시 그리면 선택이 사라짐
  if (e.target.closest('[data-col], [data-dotcol]')) { picking = true; return; }
  const tb = e.target.closest('[data-topic]');
  if (tb) { topic = TOPICS.includes(tb.dataset.topic) ? tb.dataset.topic : 'display'; const body = win.querySelector('.fx-set-body'); if (body) body.scrollTop = 0; paint(); win.querySelector(`[data-topic="${topic}"]`)?.focus(); return; }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'close') return closeSettings();
  if (act === 'zoomOut') setUiZoom(appState.uiZoom - 10);
  else if (act === 'zoomIn') setUiZoom(appState.uiZoom + 10);
  else if (act === 'colUndo') setColor(e.target.closest('[data-f]').dataset.f, null);
  else if (act === 'colorsReset') resetColors();
  else if (act === 'dotsReset') resetPlayheadDots();
  else if (act === 'layoutReset') hooks.showToast(t('toast.layoutReset', resetRackLayout()));
  else if (act === 'cacheClear') {
    clearTrackCache().then((n) => { hooks.showToast(t('set.cacheCleared', n)); paint(); });
  }
  const b = e.target.closest('.fx-seg[data-set] > button[data-v]');
  if (b) {
    const v = b.dataset.v;
    switch (b.parentElement.dataset.set) {
      case 'lang': if (v !== appState.lang) setLanguage(v); break;
      // theme and level: the top-bar controls own the state (shell.js) / 테마·단계는 상단 바 컨트롤이 소유
      case 'theme': setTheme(v); applyThemeColors(); break; // before the repaint reads the colours / 다시 그리기 전에
      case 'level': document.querySelector(`#shellLevel [data-level="${v}"]`)?.click(); break;
      case 'layout': if (v !== appState.layout) setPref('layout', v, ['layout', 'canvas']); break;
      case 'controls': setKnobsOn(v === 'knobs'); break;
      case 'follow': setFollowMode(v); break;
      case 'dotColor': setPlayheadDots({ follow: v === 'line' }); break;
      case 'cacheGb': writeCacheSettings({ ...readCacheSettings(), gb: Number(v) }); break;
      case 'snapMode': setPref('locateSnapMode', v === 'curve' ? 'curve' : 'grid', ['view']); break;
      default: break;
    }
  }
  if (act || b) paint();
}

// live preview while the colour picker moves; saved on change / 고르는 동안 미리보기, change에서 저장
function onInput(e) {
  // Scroll anchor slider: live, without rebuilding the window (keeps the drag) / 스크롤 위치 슬라이더: 창을 다시 그리지 않음
  if (e.target.dataset?.set === 'anchorRange') {
    const v = setFollowAnchor(e.target.value);
    const box = win.querySelector('input[data-set="anchor"]');
    if (box) box.value = String(+v.toFixed(2));
    return;
  }
  // Dot size slider / colour picker: live, without rebuilding the window / 점 크기·색: 창을 다시 그리지 않고 바로
  if (e.target.dataset?.set === 'dotSizeRange') {
    const v = setPlayheadDots({ size: e.target.value }, { save: false });
    const box = win.querySelector('input[data-set="dotSize"]');
    if (box) box.value = String(v.size);
    return;
  }
  if (e.target.dataset?.dotcol) { picking = true; setPlayheadDots({ color: e.target.value }, { save: false }); return; }
  if (e.target.dataset?.set === 'snapPxRange' || e.target.dataset?.set === 'snapLocalRange') { // curve snap: live / 곡선 스냅: 바로
    const px = e.target.dataset.set === 'snapPxRange';
    setPref(px ? 'curveSnapPx' : 'curveSnapLocal', px ? Number(e.target.value) : Number(e.target.value) / 100, ['view']);
    const box = win.querySelector(`input[data-set="${px ? 'snapPx' : 'snapLocal'}"]`);
    if (box) box.value = e.target.value;
    return;
  }
  if (e.target.dataset?.set === 'nowfFsRange') { // function text size: live, without rebuilding the window / 함수 글씨 크기
    const v = setNowFormula({ fs: e.target.value });
    const box = win.querySelector('input[data-set="nowfFs"]');
    if (box) box.value = String(v.fs);
    return;
  }
  const f = e.target.dataset?.col;
  if (!f) return;
  picking = true;
  setColor(f, e.target.value, { save: false });
  const code = e.target.parentElement?.querySelector('code');
  if (code) code.textContent = e.target.value;
}

function onChange(e) {
  if (e.target.dataset?.col) { picking = false; setColor(e.target.dataset.col, e.target.value); paint(); return; }
  if (e.target.dataset?.dotcol) { picking = false; setPlayheadDots({ color: e.target.value }); paint(); return; }
  const k = e.target.dataset.set;
  if (k === 'zoom') setUiZoom(e.target.value);
  else if (k === 'anchor' || k === 'anchorRange') setFollowAnchor(e.target.value);
  else if (k === 'startAlways') setStartAlways(e.target.checked);
  else if (k === 'dotsOn') setPlayheadDots({ on: e.target.checked });
  else if (k === 'nowfOn') setNowFormula({ open: e.target.checked });
  else if (k === 'nowfFs' || k === 'nowfFsRange') setNowFormula({ fs: e.target.value });
  else if (k === 'dotSize' || k === 'dotSizeRange') setPlayheadDots({ size: e.target.value });
  else if (k === 'cacheOn') writeCacheSettings({ ...readCacheSettings(), on: e.target.checked });
  else if (k === 'snapOn') setPref('locateSnap', e.target.checked, ['view']);
  else if (k === 'snapExt') setPref('curveSnapExtrema', e.target.checked, ['view']);
  else if (k === 'snapPx' || k === 'snapPxRange') setPref('curveSnapPx', Math.round(Math.min(CURVE_SNAP_PX.max, Math.max(CURVE_SNAP_PX.min, Number(e.target.value) || CURVE_SNAP_PX.def))), ['view']);
  else if (k === 'snapLocal' || k === 'snapLocalRange') setPref('curveSnapLocal', Math.min(CURVE_SNAP_LOCAL.max, Math.max(CURVE_SNAP_LOCAL.min, (Number(e.target.value) || CURVE_SNAP_LOCAL.def * 100) / 100)), ['view']);
  paint();
}

export function openSettings() {
  if (!win) return;
  for (const m of document.querySelectorAll('.fx-menu:not(.fx-settings)')) m.classList.add('hidden');
  for (const b of document.querySelectorAll('[data-pop]')) b.setAttribute('aria-expanded', 'false');
  back.classList.remove('hidden');
  $('btnSettings')?.setAttribute('aria-expanded', 'true');
  paint();
  win.querySelector('[data-act="close"]')?.focus();
}

export function closeSettings() {
  if (!isOpen()) return;
  back.classList.add('hidden');
  picking = false;
  $('btnSettings')?.setAttribute('aria-expanded', 'false');
}

/** Call once after initShell (needs the ⋯ menu). / initShell 뒤에 한 번 */
export function initSettingsWindow(h = {}) {
  hooks = { ...hooks, ...h };
  // a dot setting redraws every monitor (the playhead may be standing still) / 점 설정이 바뀌면 모든 모니터 다시 그리기
  onPlayheadDotsChange(() => hooks.requestRender?.(['all']));
  initNowSoundingWindow(); // reopen the window if it was open / 열려 있던 창 다시 열기
  writeCacheSettings(readCacheSettings()); // the stored cache settings apply from the start / 저장된 캐시 설정 적용
  initThemeColors(); // custom colours of the theme on screen / 테마별 사용자 색
  const btn = $('btnSettings');
  if (!btn) return;
  // A popup in the middle of the screen over a dimmed page; a click on the dimmed part closes it.
  // 화면 가운데 팝업, 뒤는 어둡게; 어두운 부분을 누르면 닫힘.
  back = document.createElement('div');
  back.className = 'fx-set-backdrop hidden';
  win = document.createElement('div');
  win.id = 'settingsWin';
  win.className = 'fx-settings fx-set-dialog';
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-modal', 'true');
  win.setAttribute('aria-label', 'Settings');
  back.appendChild(win);
  document.body.appendChild(back);
  win.addEventListener('click', onClick);
  win.addEventListener('change', onChange);
  win.addEventListener('input', onInput);
  // picker closed without a change (Esc / same colour) / 바꾸지 않고 닫은 선택기
  win.addEventListener('focusout', (e) => { if (e.target.dataset?.col || e.target.dataset?.dotcol) setTimeout(() => { picking = false; }, 0); });
  btn.addEventListener('click', (e) => { e.stopPropagation(); openSettings(); });
  // A real click outside closes it; the clicks this window forwards to the top-bar controls are not real.
  // 바깥의 실제 클릭으로 닫힘. 이 창이 상단 바 컨트롤에 넘기는 클릭은 실제 클릭이 아님.
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || e.composedPath().some((n) => n === win || n === btn)) return; // the path survives a repaint / 다시 그려도 경로는 남음
    closeSettings();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSettings(); });
  // ↑ / ↓ on the topic list moves between topics / 주제 목록에서 ↑·↓로 이동
  win.addEventListener('keydown', (e) => {
    const tb = e.target.closest?.('[data-topic]');
    if (!tb || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const i = TOPICS.indexOf(topic) + (e.key === 'ArrowDown' ? 1 : -1);
    win.querySelector(`[data-topic="${TOPICS[(i + TOPICS.length) % TOPICS.length]}"]`)?.click();
  });
  // not while a number is being typed in the window / 창에서 숫자를 입력하는 동안은 다시 그리지 않음
  subscribe(() => { if (!win.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') paint(); });
}
