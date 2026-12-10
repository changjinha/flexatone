/**
 * Flexatone — ui/shell.js
 * Layer 4 (ui): the app shell around the studios — the one-row top bar (menus, folded Loudness Manager,
 * level switch) and the studio rail. Markup is in index.html, looks in shell.css; this file only adds the
 * behaviour the other modules do not own. Element ids of the old header are unchanged, so main.js and the
 * other ui modules keep binding to them.
 * 계층 4 (ui): 스튜디오를 감싸는 앱 셸 — 한 줄 상단 바(메뉴, 접힌 라우드니스 매니저, 표시 단계)와 스튜디오 레일.
 * 마크업은 index.html, 모양은 shell.css. 기존 헤더의 요소 id는 그대로라 main.js와 다른 ui 모듈의 연결은 바뀌지 않음.
 *
 *   - Menus: a button with data-pop="<menu id>" opens that .fx-menu; a click outside or Esc closes it.
 *     (The Export menu keeps its own handler in main.js.)  메뉴: data-pop 버튼이 .fx-menu를 엶.
 *   - Output: the Loudness Manager strip (#outputStrip) is folded behind the Output button; the open state is a
 *     view preference (localStorage).  출력: 라우드니스 매니저 스트립을 출력 버튼 뒤로 접음 (보기 설정).
 *   - Tools: buttons other modules add next to the Manager button (Keys, MIDI, Sends) move into the ⋯ menu.
 *     도구: 다른 모듈이 매니저 버튼 옆에 넣는 버튼(단축키·MIDI·보내기)을 ⋯ 메뉴로 옮김.
 *   - Level: Basic / Extended / All — which toolboxes and which rows (data-lvl) are shown (ui/rack-layout.js).
 *     표시 단계: 기본 / 확장 / 전체 — 보이는 툴박스와 줄(data-lvl)을 정함.
 *
 *   - Theme: Dark / Light / Navy in the View menu (Grey: Settings only) — data-fx-theme on <html>, a view preference (shell.css mirrors the scales).
 *     테마: 보기 메뉴의 어둡게 / 밝게 (보기 설정).
 *
 *   - Rail: only the studios in use are listed (Glissando, the one open now, any studio that has a document or
 *     its own Manager track, and the ones added in this session); "Add studio" unfolds the full list below it,
 *     divided into Trajectory design · Law / Distribution · Space design · Stage. Every tab stays in the DOM
 *     (hidden), so `#studioTabs [data-studio="…"]` still works for the other modules.
 *     레일: 쓰는 스튜디오만 표시. “스튜디오 추가”가 전체 목록을 아래로 펼침 (궤적 설계 · 법칙 / 분포 · 공간 설계 · 무대).
 *
 *   - Render status: while the Manager renders tracks the top bar shows ready / all (audio/manager-mixer.js).
 *     렌더 상태: 매니저가 트랙을 렌더하는 동안 상단 바에 준비 / 전체 표시.
 *
 * Imports: core/*, audio/manager-mixer.js, studios/registry.js, ui/rack-layout.js, ui/option-inspector.js.
 */

import { I18N } from '../core/i18n.js';
import { getViewLevel, setViewLevel } from './rack-layout.js';
import { HELP_DB } from './option-inspector.js';
import { t } from '../core/i18n.js';
import { getRenderStatus, onRenderStatus } from '../audio/manager-mixer.js';
import { appState, subscribe, dispatch } from '../core/state.js';
import { listInstances, getInstance, addInstance, removeInstance, focusInstance, isFocused, setInstance, BASE_MANAGER_STUDIOS } from '../core/manager-state.js';
import { StudioRegistry } from '../studios/registry.js';
import { stackOf } from '../core/studio-stack.js';

Object.assign(I18N.en, {
  'shell.g.traj': 'Trajectory design',
  'shell.g.law': 'Law / Distribution',
  'shell.g.space': 'Space design',
  'shell.g.stage': 'Stage',
  'shell.addStudio': 'Add studio',
  'shell.addStudio.shown': 'In the rail — adds another instance of this studio',
  'shell.delStudio': 'Delete studio',
  'shell.delStudio.confirm': (name) => `Delete ${name}? Click again`,
  'shell.delStudio.done': (name) => `${name} deleted — Undo brings it back`,
  'shell.delStudio.last': 'The only Glissando stays: the editor always needs one',
  'shell.dupStudio': 'Duplicate studio',
  'shell.dupStudio.done': (name) => `Duplicated as ${name} — Undo removes it`,
  'shell.renStudio': 'Rename studio',
  'shell.renStudio.hint': 'Enter keeps the name, Esc cancels, empty brings the default back',
  'shell.renStudio.done': (name) => `Renamed to ${name}`,
  'shell.output': 'Output',
  'shell.level.basic': 'Basic',
  'shell.level.ext': 'Extended',
  'shell.level.all': 'All',
  'shell.file': 'File',
  'shell.tools': 'Tools',
  'shell.view': 'View',
  'shell.zoom': 'Zoom',
  'shell.theme': 'Theme',
  'shell.error': (msg) => `Something went wrong: ${msg} — details are in the browser console.`,
  'shell.theme.dark': 'Dark',
  'shell.theme.light': 'Light',
  'shell.theme.gray': 'Grey',
  'shell.theme.navy': 'Navy',
  'shell.render': (ready, total) => `Rendering ${ready}/${total}`,
  'shell.renderWin': (ready, total, done, of) => `Rendering ${ready}/${total} · ${done}/${of} windows`,
});
Object.assign(I18N.ko, {
  'shell.g.traj': '궤적 설계',
  'shell.g.law': '법칙 / 분포',
  'shell.g.space': '공간 설계',
  'shell.g.stage': '무대',
  'shell.addStudio': '스튜디오 추가',
  'shell.addStudio.shown': '레일에 있음 — 이 스튜디오의 인스턴스를 하나 더 추가',
  'shell.delStudio': '스튜디오 삭제',
  'shell.delStudio.confirm': (name) => `${name} 삭제? 한 번 더 누르기`,
  'shell.delStudio.done': (name) => `${name} 삭제됨 — 실행 취소로 되돌릴 수 있음`,
  'shell.delStudio.last': '하나뿐인 글리산도는 남습니다: 에디터에 항상 하나가 필요',
  'shell.dupStudio': '스튜디오 복제',
  'shell.dupStudio.done': (name) => `${name}(으)로 복제됨 — 실행 취소로 지울 수 있음`,
  'shell.renStudio': '스튜디오 이름 변경',
  'shell.renStudio.hint': 'Enter로 저장, Esc로 취소, 비우면 기본 이름으로',
  'shell.renStudio.done': (name) => `${name}(으)로 이름 변경됨`,
  'shell.output': '출력',
  'shell.level.basic': '기본',
  'shell.level.ext': '확장',
  'shell.level.all': '전체',
  'shell.file': '파일',
  'shell.tools': '도구',
  'shell.view': '보기',
  'shell.zoom': '배율',
  'shell.theme': '테마',
  'shell.error': (msg) => `문제가 생겼습니다: ${msg} — 자세한 내용은 브라우저 콘솔에 있습니다.`,
  'shell.theme.dark': '어둡게',
  'shell.theme.light': '밝게',
  'shell.theme.gray': '회색',
  'shell.theme.navy': '네이비',
  'shell.render': (ready, total) => `렌더 중 ${ready}/${total}`,
  'shell.renderWin': (ready, total, done, of) => `렌더 중 ${ready}/${total} · 구간 ${done}/${of}`,
});

const OUT_KEY = 'flexatone.shell.outputOpen';
const $ = (id) => document.getElementById(id);

function closeMenus(except = null) {
  for (const btn of document.querySelectorAll('[data-pop]')) {
    const menu = $(btn.dataset.pop);
    if (!menu || menu === except) continue;
    menu.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
  }
}

function initMenus() {
  for (const btn of document.querySelectorAll('[data-pop]')) {
    const menu = $(btn.dataset.pop);
    if (!menu) continue;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.classList.contains('hidden');
      closeMenus(menu);
      menu.classList.toggle('hidden', !open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
  document.addEventListener('click', (e) => {
    // a click inside a menu keeps it open only for controls that are adjusted, not chosen (zoom, toggles stay) / 메뉴 안의 조절 컨트롤은 열어 둠
    const inMenu = e.target.closest?.('.fx-menu');
    if (inMenu && e.target.closest('.fx-menu-row, #viewPrefsBar')) return;
    closeMenus();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });
}

function setOutputOpen(open) {
  $('outputPop')?.classList.toggle('hidden', !open);
  $('btnOutputPop')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  try { globalThis.localStorage?.setItem(OUT_KEY, open ? '1' : '0'); } catch { /* session only */ }
  globalThis.dispatchEvent(new Event('resize')); // the header height changed / 헤더 높이 변경
}

function initOutput() {
  let open = false;
  try { open = globalThis.localStorage?.getItem(OUT_KEY) === '1'; } catch { /* default */ }
  setOutputOpen(open);
  $('btnOutputPop')?.addEventListener('click', () => setOutputOpen($('outputPop')?.classList.contains('hidden')));
}

/** Move the buttons other modules added to the header into the Tools group of the ⋯ menu. / 도구 버튼을 ⋯ 메뉴로 */
function adoptTools() {
  const host = $('shellTools');
  if (!host) return;
  for (const id of ['btnSends', 'btnMidi', 'btnShortcuts']) {
    const b = $(id);
    if (b && b.parentElement !== host) host.appendChild(b);
  }
}

HELP_DB['app.viewLevel'] = {
  en: { title: 'View level', summary: 'How much of every studio is shown: Basic, Extended or All.', detail: 'Basic shows the first Generate toolbox and the controls needed to make a line and hear it. Extended adds every Generate and Process toolbox and the common options. All shows everything. Nothing is switched off in the sound: a hidden control keeps its value. Choosing a level puts the toolboxes of the studio on screen back to that level; a toolbox can still be switched by hand in the module tray.', formula: '' },
  ko: { title: '표시 단계', summary: '모든 스튜디오에서 얼마나 보일지: 기본, 확장, 전체.', detail: '기본은 첫 생성 툴박스와, 선을 만들고 듣는 데 필요한 컨트롤만 보입니다. 확장은 생성·처리 툴박스 전부와 자주 쓰는 옵션을 더합니다. 전체는 모두 보입니다. 소리에서 꺼지는 것은 없습니다. 숨은 컨트롤도 값을 유지합니다. 단계를 고르면 화면의 스튜디오 툴박스가 그 단계로 돌아가고, 모듈 트레이에서 툴박스를 따로 켜고 끌 수 있습니다.', formula: '' },
};

function renderLevel() {
  const lv = String(getViewLevel());
  for (const b of document.querySelectorAll('#shellLevel [data-level]')) b.setAttribute('aria-pressed', b.dataset.level === lv ? 'true' : 'false');
}

function initLevel() {
  $('shellLevel')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-level]');
    if (!b) return;
    setViewLevel(Number(b.dataset.level));
    renderLevel();
  });
  renderLevel();
}

HELP_DB['app.theme'] = {
  en: { title: 'Theme', summary: 'Dark (default), light, grey or navy surroundings.', detail: 'A view preference of this browser; nothing in the project changes. The light theme mirrors the grey and accent scales of the dark one; the grey theme lays the same accent and meaning colours on a dark-grey ground; the navy theme has a black ground, deep-navy toolboxes with a blue line, white text and a navy accent. Settings → Colors changes any of them. Every toolbox has its own framed surface in all three. Canvases keep their dark ground in every theme, so lines and voice colours look the same; the Screenshot themes are separate.', formula: '' },
  ko: { title: '테마', summary: '어두운(기본), 밝은, 회색, 네이비 화면.', detail: '이 브라우저의 보기 설정이며 프로젝트는 바뀌지 않습니다. 밝은 테마는 어두운 테마의 회색·강조색 단계를 뒤집은 것이고, 회색 테마는 같은 강조·의미 색을 어두운 회색 바탕에 놓고, 네이비 테마는 검정 바탕에 짙은 남색 툴박스·파란 테두리·흰 글씨·남색 강조색입니다. 설정 → 색에서 어느 것이든 바꿀 수 있습니다. 세 테마 모두 툴박스마다 테두리가 있는 면을 가집니다. 캔버스는 모든 테마에서 어두운 바탕이라 선과 보이스 색이 같게 보입니다. 스크린샷 테마는 별개입니다.', formula: '' },
};

const THEME_KEY = 'flexatone.theme.v1';
const THEMES = ['dark', 'light', 'gray', 'navy']; // 'dark' = no attribute / 'dark'는 속성 없음
function paintTheme() {
  const cur = THEMES.includes(document.documentElement.dataset.fxTheme) ? document.documentElement.dataset.fxTheme : 'dark';
  for (const b of document.querySelectorAll('#shellTheme [data-theme]')) b.setAttribute('aria-pressed', b.dataset.theme === cur ? 'true' : 'false');
}
/** Switch the theme (⋯ menu, Settings). Grey has no button in the ⋯ menu: Settings only.
 *  테마 전환 (⋯ 메뉴, 설정). 회색은 ⋯ 메뉴에 버튼이 없고 설정에서만. */
export function setTheme(theme) {
  const root = document.documentElement;
  const next = THEMES.includes(theme) ? theme : 'dark';
  if (next === 'dark') delete root.dataset.fxTheme; else root.dataset.fxTheme = next;
  try { globalThis.localStorage?.setItem(THEME_KEY, next); } catch { /* session only */ }
  paintTheme();
  globalThis.dispatchEvent(new Event('resize')); // canvases redraw / 캔버스 다시 그림
}
function initTheme() {
  $('shellTheme')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme]');
    if (b) setTheme(b.dataset.theme);
  });
  paintTheme();
}

// --------------------------------------------------------------------------
// Rail: studios in use + "Add studio" / 레일: 쓰는 스튜디오 + “스튜디오 추가”
// --------------------------------------------------------------------------

HELP_DB['app.addStudio'] = {
  en: { title: 'Add studio', summary: 'The rail lists only the studios in use; this unfolds all of them.', detail: 'A studio is in the rail when it is open, has a document in this project, has its own track in the Manager, or was added here in this session (Glissando always). The list is divided by what a studio designs: Trajectory design (the line itself), Law / Distribution (a rule or a distribution makes the lines), Space design (the space the lines lie in), Stage (the Manager, where instances play together). Choosing a studio that is not in the rail opens it and puts it there. Choosing one that already is adds another instance of it: a new Manager track with a fresh document, shown in the editor (every instance of a studio is its own entry in the rail; clicking one shows that instance). Nothing is removed from the project when a studio is not listed.', formula: '' },
  ko: { title: '스튜디오 추가', summary: '레일에는 쓰는 스튜디오만 나오고, 이 버튼이 전체 목록을 펼칩니다.', detail: '열려 있거나, 이 프로젝트에 문서가 있거나, 매니저에 자기 트랙이 있거나, 이번 세션에서 여기서 추가한 스튜디오가 레일에 나옵니다 (글리산도는 항상). 목록은 스튜디오가 설계하는 것으로 나뉩니다: 궤적 설계(선 자체), 법칙 / 분포(규칙이나 분포가 선을 만듦), 공간 설계(선이 놓인 공간), 무대(인스턴스가 함께 연주되는 매니저). 레일에 없는 스튜디오를 고르면 열리고 레일에 들어갑니다. 이미 있는 스튜디오를 고르면 인스턴스가 하나 더 추가됩니다: 새 문서를 가진 매니저 트랙이 생기고 에디터에 표시됩니다 (한 스튜디오의 인스턴스마다 레일에 항목이 하나씩 생기고, 누르면 그 인스턴스가 표시됨). 목록에 없다고 프로젝트에서 지워지는 것은 없습니다.', formula: '' },
};

HELP_DB['app.delStudio'] = {
  en: { title: 'Delete studio', summary: 'Unfolds what is in the rail; choosing an entry twice deletes it.', detail: 'The list shows every entry of the rail, in the same divisions as Add studio: one line per instance when a studio has several. The first click asks, the second deletes. Deleting an instance removes its Manager track and its document; the other instances of the studio stay. Deleting the last one of a studio also clears the studio\'s document, so the studio leaves the rail (Risset and Field keep their one basic Manager track, reset to defaults). If the deleted studio is on screen, Glissando opens. The only Glissando cannot be deleted. One step of Undo brings a deleted entry back. Sends and Warp settings that named a deleted instance show it as away.', formula: '' },
  ko: { title: '스튜디오 삭제', summary: '레일에 있는 것을 펼치고, 항목을 두 번 고르면 삭제합니다.', detail: '목록에는 레일의 모든 항목이 스튜디오 추가와 같은 칸으로 나옵니다: 한 스튜디오에 인스턴스가 여럿이면 인스턴스마다 한 줄. 첫 클릭은 확인, 두 번째 클릭이 삭제입니다. 인스턴스를 삭제하면 그 매니저 트랙과 문서가 사라지고 같은 스튜디오의 다른 인스턴스는 남습니다. 스튜디오의 마지막 하나를 삭제하면 스튜디오 문서도 비워져 레일에서 빠집니다 (리세·필드는 기본 매니저 트랙 하나가 기본값으로 남음). 삭제한 스튜디오가 화면에 있으면 글리산도가 열립니다. 하나뿐인 글리산도는 삭제할 수 없습니다. 실행 취소 한 번으로 되돌아옵니다. 삭제된 인스턴스를 가리키던 보내기·곡률 설정은 그 인스턴스를 없음으로 표시합니다.', formula: '' },
};

HELP_DB['app.dupStudio'] = {
  en: { title: 'Duplicate studio', summary: 'Unfolds what is in the rail; choosing an entry adds a copy of it.', detail: 'The list shows every entry of the rail, in the same divisions as Delete studio: one line per instance when a studio has several. Choosing one adds a new instance of that studio with a copy of its document and its Manager settings (level, place, length, loop, fades, tempo, Warp), right after it in the Manager. The copy is shown in the editor and gets its own entry in the rail; the original stays as it is. A studio that had no Manager track yet first gets one for the document in the editor. Undo removes the copy (first the step that showed it, then the copy).', formula: '' },
  ko: { title: '스튜디오 복제', summary: '레일에 있는 것을 펼치고, 항목을 고르면 그 복사본을 추가합니다.', detail: '목록에는 레일의 모든 항목이 스튜디오 삭제와 같은 칸으로 나옵니다: 한 스튜디오에 인스턴스가 여럿이면 인스턴스마다 한 줄. 하나를 고르면 그 문서와 매니저 설정(레벨, 위치, 길이, 반복, 페이드, 템포, 곡률)을 복사한 새 인스턴스가 매니저에서 바로 뒤에 추가됩니다. 복사본이 에디터에 표시되고 레일에 자기 항목이 생기며, 원본은 그대로 남습니다. 아직 매니저 트랙이 없던 스튜디오는 먼저 에디터의 문서로 트랙 하나가 만들어집니다. 실행 취소로 복사본이 사라집니다 (먼저 표시 단계, 그다음 복사본).', formula: '' },
};

HELP_DB['app.renStudio'] = {
  en: { title: 'Rename studio', summary: 'Unfolds what is in the rail; choosing an entry lets you type its name.', detail: 'The list shows every entry of the rail, one line per instance. Choosing one turns it into a text field: Enter keeps the new name, Esc or clicking elsewhere cancels, and an empty name brings the default back (e.g. "Gliss 1"). The name is the instance\'s Manager track name, so the Manager shows it too, and renaming a track in the Manager renames its rail entry. A studio with one instance shows its name in the rail once it is not the default one. A studio without a Manager track first gets one for the document in the editor.', formula: '' },
  ko: { title: '스튜디오 이름 변경', summary: '레일에 있는 것을 펼치고, 항목을 고르면 이름을 입력할 수 있습니다.', detail: '목록에는 레일의 모든 항목이 인스턴스마다 한 줄로 나옵니다. 하나를 고르면 입력칸이 됩니다: Enter로 새 이름 저장, Esc나 다른 곳 클릭은 취소, 비우면 기본 이름(예: "Gliss 1")으로 돌아갑니다. 이름은 그 인스턴스의 매니저 트랙 이름이라 매니저에도 같이 나오고, 매니저에서 트랙 이름을 바꾸면 레일 항목도 바뀝니다. 인스턴스가 하나인 스튜디오는 이름이 기본 이름이 아닐 때 레일에 그 이름이 나옵니다. 아직 매니저 트랙이 없던 스튜디오는 먼저 에디터의 문서로 트랙 하나가 만들어집니다.', formula: '' },
};

/** Is an instance name the default one ("<short name> <n>", in any language)? / 기본 이름인가 */
function isDefaultName(studio, name) {
  const shorts = [I18N.en?.[`mgr.short.${studio}`], I18N.ko?.[`mgr.short.${studio}`]].filter((s) => typeof s === 'string');
  return shorts.some((s) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`).test(String(name)));
}

/** The divisions of the "Add studio" list. / “스튜디오 추가” 목록의 칸 */
export const RAIL_GROUPS = Object.freeze([
  ['traj', ['glissando', 'draw']],
  ['law', ['field', 'chaos', 'wave', 'fractal', 'cloud']],
  ['space', ['risset', 'grid', 'tempo', 'space']],
  ['stage', ['manager']],
]);
let railToast = () => {};
const railAdded = new Set(); // added from the list in this session / 이번 세션에 목록에서 추가한 스튜디오

/** Is a studio listed in the rail? (see the header) / 레일에 나오는 스튜디오인가 */
export function studioInRail(id, active = StudioRegistry.resolveStudioId()) {
  if (id === 'glissando' || id === active || railAdded.has(id)) return true;
  const doc = appState.studioParams?.[id];
  if (doc && typeof doc === 'object' && Object.keys(doc).length) return true;
  const mine = listInstances().filter((i) => i.studio === id);
  // Risset and Field always have one Manager track; an untouched one does not count / 리세·필드의 손대지 않은 기본 트랙은 제외
  return BASE_MANAGER_STUDIOS.includes(id) ? mine.length > 1 || mine.some((i) => i.doc != null) : mine.length > 0;
}

function initRail() {
  const rail = $('studioTabs');
  const btn = $('btnAddStudio');
  const list = $('railAddList');
  if (!rail || !btn || !list) return;
  const tabOf = (id) => (id === 'manager' ? $('btnManager') : rail.querySelector(`:scope > [data-studio="${id}"]`));
  const items = new Map();
  for (const [group, ids] of RAIL_GROUPS) {
    const head = document.createElement('span');
    head.className = 'fx-rail-h';
    head.dataset.i18n = `shell.g.${group}`;
    head.textContent = t(`shell.g.${group}`);
    list.append(head);
    for (const id of ids) {
      const tab = tabOf(id);
      if (!tab) continue;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'studio-tab';
      item.setAttribute('role', 'menuitem');
      item.dataset.add = id; // not data-studio: the tab itself stays the one the other modules bind / 탭 자체는 그대로
      const icon = tab.querySelector('svg')?.cloneNode(true);
      const label = document.createElement('span');
      label.dataset.i18n = id === 'manager' ? 'mgr.button' : `studio.${id}`;
      label.textContent = t(label.dataset.i18n);
      if (icon) item.append(icon);
      item.append(label);
      list.append(item);
      items.set(id, item);
    }
  }
  const setOpen = (on) => {
    list.hidden = !on;
    btn.setAttribute('aria-expanded', on ? 'true' : 'false');
  };
  // A studio with several instances shows one entry per instance instead of its tab (the tab stays in the DOM,
  // hidden: the other modules bind it). Clicking an entry shows that instance in the editor and opens the studio.
  // 인스턴스가 여럿인 스튜디오는 탭 대신 인스턴스마다 항목 하나 (탭은 숨긴 채 DOM에 유지). 누르면 그 인스턴스가 에디터에 표시됨.
  const railInstances = (id) => listInstances().filter((i) => i.studio === id && !i.take?.on);
  const rowKeys = new Map();
  const syncRows = (id, tab, shown, active) => {
    // members of a Studio Stack are listed under their stack (ui/studio-stack.js), not here / 스택 멤버는 스택 밑에 나옴
    const all = shown ? railInstances(id) : [];
    const mine = all.filter((i) => !stackOf(i.id));
    const inStack = all.length - mine.length;
    const many = mine.length > 1 || (mine.length === 1 && inStack > 0);
    const key = many ? mine.map((i) => `${i.id}:${i.name}`).join('|') : '';
    if (rowKeys.get(id) !== key) {
      rowKeys.set(id, key);
      for (const old of rail.querySelectorAll(`:scope > [data-inst-of="${id}"]`)) old.remove();
      let after = tab;
      for (const inst of many ? mine : []) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'studio-tab fx-rail-inst';
        row.setAttribute('role', 'tab');
        row.dataset.inst = inst.id;
        row.dataset.instOf = id;
        row.title = `${t(`studio.${id}`)} — ${inst.name}`;
        const icon = tab.querySelector('svg')?.cloneNode(true);
        const label = document.createElement('span');
        label.textContent = inst.name;
        if (icon) row.append(icon);
        row.append(label);
        after.after(row);
        after = row;
      }
    }
    tab.hidden = !shown || many || (inStack > 0 && mine.length === 0);
    // one instance with a name of its own: the tab shows that name / 인스턴스 하나에 자기 이름이 있으면 탭에 그 이름
    const label = tab.querySelector('span[data-i18n], span[data-rail-name]');
    if (label) {
      const own = !many && mine.length === 1 && !isDefaultName(id, mine[0].name) ? mine[0].name : null;
      if (own) {
        if (label.dataset.i18n) { label.dataset.railName = label.dataset.i18n; delete label.dataset.i18n; }
        if (label.textContent !== own) label.textContent = own;
        tab.title = `${t(`studio.${id}`)} — ${own}`;
      } else if (label.dataset.railName) {
        label.dataset.i18n = label.dataset.railName;
        delete label.dataset.railName;
        label.textContent = t(label.dataset.i18n);
        tab.removeAttribute('title');
      }
    }
    // the tab's own instance badge (ui/manager-panel.js) is redrawn late: drop it as soon as one instance is left / 인스턴스가 하나 남으면 탭의 배지를 바로 제거
    if (listInstances().filter((i) => i.studio === id).length <= 1) tab.querySelector('.fx-inst-badge')?.remove();
    for (const row of rail.querySelectorAll(`:scope > [data-inst-of="${id}"]`)) {
      const on = active === id && isFocused(getInstance(row.dataset.inst));
      row.classList.toggle('is-active', on);
      row.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  };
  rail.addEventListener('click', (e) => {
    const row = e.target.closest('[data-inst]');
    if (!row || !rail.contains(row) || row.closest('.fx-rail-addlist')) return;
    focusInstance(row.dataset.inst);
    tabOf(row.dataset.instOf)?.click();
    sync();
  });
  const sync = () => {
    const active = StudioRegistry.resolveStudioId();
    for (const [, ids] of RAIL_GROUPS) for (const id of ids) {
      if (id === 'manager') continue;
      const shown = studioInRail(id, active);
      const tab = tabOf(id);
      if (tab) syncRows(id, tab, shown, active);
      const item = items.get(id);
      if (item) { item.classList.toggle('is-shown', shown); item.title = shown ? t('shell.addStudio.shown') : ''; }
    }
  };
  btn.addEventListener('click', () => { setDelOpen(false); setDupOpen(false); setRenOpen(false); setOpen(list.hidden); });
  list.addEventListener('click', (e) => {
    const id = e.target.closest('[data-add]')?.dataset.add;
    if (!id) return;
    setOpen(false);
    if (id === 'manager') { tabOf(id)?.click(); return; }
    // A studio that is already in the rail gets ANOTHER instance (a new Manager track with a fresh document,
    // shown in the editor); the one that was there keeps its document as its own track.
    // 이미 레일에 있는 스튜디오는 인스턴스를 하나 더 추가 (새 문서, 에디터에 표시). 있던 것은 자기 트랙으로 남음.
    if (studioInRail(id)) {
      if (!listInstances().some((i) => i.studio === id)) addInstance(id); // the editor's document becomes the first track / 에디터 문서가 첫 트랙이 됨
      const inst = addInstance(id);
      if (inst) { focusInstance(inst.id); railToast(t('mgr.added', inst.name)); }
    }
    railAdded.add(id);
    sync();
    tabOf(id)?.click();
  });
  rail.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!list.hidden) { setOpen(false); btn.focus(); }
    if (delList && !delList.hidden) { setDelOpen(false); delBtn.focus(); }
    if (dupList && !dupList.hidden) { setDupOpen(false); dupBtn.focus(); }
    if (renList && !renList.hidden && !e.target.closest('input')) { setRenOpen(false); renBtn.focus(); }
  });

  // "Delete studio": what is in the rail, one line per instance; first click asks, second deletes.
  // “스튜디오 삭제”: 레일에 있는 것을 인스턴스마다 한 줄로; 첫 클릭은 확인, 두 번째가 삭제.
  const delBtn = $('btnDelStudio');
  const delList = $('railDelList');
  let armed = null;
  function setDelOpen(on) {
    if (!delBtn || !delList) return;
    delList.hidden = !on;
    delBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
    armed = null;
    if (on) buildDelList();
  }
  function buildDelList() {
    delList.textContent = '';
    for (const [group, ids] of RAIL_GROUPS) {
      const rows = [];
      for (const id of ids) {
        if (id === 'manager' || !studioInRail(id)) continue;
        const tab = tabOf(id);
        const mine = railInstances(id);
        const entries = mine.length ? mine.map((i) => ({ inst: i.id, name: i.name })) : [{ inst: '', name: t(`studio.${id}`) }];
        for (const en of entries) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'studio-tab';
          item.setAttribute('role', 'menuitem');
          item.dataset.del = id;
          item.dataset.delInst = en.inst;
          item.dataset.name = en.name;
          const locked = id === 'glissando' && mine.length <= 1; // the editor always needs one / 에디터에 항상 하나 필요
          if (locked) { item.setAttribute('aria-disabled', 'true'); item.title = t('shell.delStudio.last'); }
          const icon = tab?.querySelector('svg')?.cloneNode(true);
          const label = document.createElement('span');
          label.textContent = armed === `${id}@${en.inst}` ? t('shell.delStudio.confirm', en.name) : en.name;
          if (armed === `${id}@${en.inst}`) { item.classList.add('is-armed'); item.title = label.textContent; }
          if (icon) item.append(icon);
          item.append(label);
          rows.push(item);
        }
      }
      if (!rows.length) continue;
      const head = document.createElement('span');
      head.className = 'fx-rail-h';
      head.textContent = t(`shell.g.${group}`);
      delList.append(head, ...rows);
    }
  }
  const deleteEntry = (id, instId) => {
    const all = listInstances().filter((i) => i.studio === id);
    const inst = all.find((i) => i.id === instId) || null;
    if (inst && all.length > 1) return removeInstance(inst.id); // the others stay; a focused one hands the editor on / 나머지는 유지
    if (id === 'glissando') return false;
    // The last one of the studio: the studio leaves the rail / 스튜디오의 마지막 하나: 레일에서 빠짐
    if (StudioRegistry.resolveStudioId() === id) tabOf('glissando')?.click();
    const base = BASE_MANAGER_STUDIOS.includes(id);
    dispatch({
      type: 'rail/deleteStudio',
      history: true,
      scope: ['all', 'manager'],
      mutate: (s) => {
        const m = s.manager;
        if (inst && !base) {
          m.instances = m.instances.filter((i) => i.id !== inst.id);
          if (m.focus[id] === inst.id) delete m.focus[id];
        } else if (inst) inst.doc = null; // the basic track of Risset / Field stays, at defaults / 리세·필드의 기본 트랙은 기본값으로 유지
        const sp = { ...(s.studioParams || {}) };
        delete sp[id];
        s.studioParams = sp;
      },
    });
    railAdded.delete(id);
    return true;
  };
  delBtn?.addEventListener('click', () => { setOpen(false); setDupOpen(false); setRenOpen(false); setDelOpen(delList.hidden); });
  delList?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-del]');
    if (!item) return;
    if (item.getAttribute('aria-disabled') === 'true') { railToast(t('shell.delStudio.last')); return; }
    const key = `${item.dataset.del}@${item.dataset.delInst}`;
    if (armed !== key) { armed = key; buildDelList(); return; }
    const name = item.dataset.name;
    armed = null;
    if (deleteEntry(item.dataset.del, item.dataset.delInst)) railToast(t('shell.delStudio.done', name));
    sync();
    buildDelList();
    if (!delList.querySelector('[data-del]:not([aria-disabled])')) setDelOpen(false);
  });

  // "Duplicate studio": what is in the rail, one line per instance; one click adds a copy and shows it.
  // “스튜디오 복제”: 레일에 있는 것을 인스턴스마다 한 줄로; 한 번 누르면 복사본을 추가하고 에디터에 표시.
  const dupBtn = $('btnDupStudio');
  const dupList = $('railDupList');
  function setDupOpen(on) {
    if (!dupBtn || !dupList) return;
    dupList.hidden = !on;
    dupBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on) buildDupList();
  }
  function buildDupList() {
    dupList.textContent = '';
    for (const [group, ids] of RAIL_GROUPS) {
      const rows = [];
      for (const id of ids) {
        if (id === 'manager' || !studioInRail(id)) continue;
        const tab = tabOf(id);
        const mine = railInstances(id);
        const entries = mine.length ? mine.map((i) => ({ inst: i.id, name: i.name })) : [{ inst: '', name: t(`studio.${id}`) }];
        for (const en of entries) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'studio-tab';
          item.setAttribute('role', 'menuitem');
          item.dataset.dup = id;
          item.dataset.dupInst = en.inst;
          const icon = tab?.querySelector('svg')?.cloneNode(true);
          const label = document.createElement('span');
          label.textContent = en.name;
          if (icon) item.append(icon);
          item.append(label);
          rows.push(item);
        }
      }
      if (!rows.length) continue;
      const head = document.createElement('span');
      head.className = 'fx-rail-h';
      head.textContent = t(`shell.g.${group}`);
      dupList.append(head, ...rows);
    }
  }
  const duplicateEntry = (id, instId) => {
    let src = instId ? getInstance(instId) : null;
    // no Manager track yet: the editor's document becomes the first one / 매니저 트랙이 없으면 에디터 문서로 첫 트랙을 만듦
    if (!src) src = listInstances().find((i) => i.studio === id) || addInstance(id);
    if (!src) return null;
    const copy = addInstance(id, { from: src.id });
    if (!copy) return null;
    focusInstance(copy.id);
    railAdded.add(id);
    return copy;
  };
  dupBtn?.addEventListener('click', () => { setOpen(false); setDelOpen(false); setRenOpen(false); setDupOpen(dupList.hidden); });
  dupList?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-dup]');
    if (!item) return;
    const id = item.dataset.dup;
    const copy = duplicateEntry(id, item.dataset.dupInst);
    setDupOpen(false);
    if (copy) railToast(t('shell.dupStudio.done', copy.name));
    sync();
    if (StudioRegistry.resolveStudioId() !== id) tabOf(id)?.click();
  });

  // "Rename studio": what is in the rail, one line per instance; choosing one turns it into a text field.
  // “스튜디오 이름 변경”: 레일에 있는 것을 인스턴스마다 한 줄로; 고르면 입력칸이 됨.
  const renBtn = $('btnRenStudio');
  const renList = $('railRenList');
  function setRenOpen(on) {
    if (!renBtn || !renList) return;
    renList.hidden = !on;
    renBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on) buildRenList();
  }
  function buildRenList() {
    renList.textContent = '';
    for (const [group, ids] of RAIL_GROUPS) {
      const rows = [];
      for (const id of ids) {
        if (id === 'manager' || !studioInRail(id)) continue;
        const tab = tabOf(id);
        const mine = railInstances(id);
        const entries = mine.length ? mine.map((i) => ({ inst: i.id, name: i.name })) : [{ inst: '', name: t(`studio.${id}`) }];
        for (const en of entries) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'studio-tab';
          item.setAttribute('role', 'menuitem');
          item.dataset.ren = id;
          item.dataset.renInst = en.inst;
          item.dataset.name = en.name;
          const icon = tab?.querySelector('svg')?.cloneNode(true);
          const label = document.createElement('span');
          label.textContent = en.name;
          if (icon) item.append(icon);
          item.append(label);
          rows.push(item);
        }
      }
      if (!rows.length) continue;
      const head = document.createElement('span');
      head.className = 'fx-rail-h';
      head.textContent = t(`shell.g.${group}`);
      renList.append(head, ...rows);
    }
  }
  const renameEntry = (id, instId, name) => {
    let inst = instId ? getInstance(instId) : null;
    if (!inst) inst = listInstances().find((i) => i.studio === id && !i.take?.on) || addInstance(id);
    if (!inst) return null;
    const others = listInstances().filter((i) => i.id !== inst.id).map((i) => i.name);
    let next = name.trim().slice(0, 40);
    if (!next) { // empty: the default name back / 비우면 기본 이름
      const base = t(`mgr.short.${id}`);
      let n = 1;
      while (others.includes(`${base} ${n}`)) n++;
      next = `${base} ${n}`;
    }
    if (next !== inst.name) setInstance(inst.id, { name: next });
    railAdded.add(id);
    return next;
  };
  renBtn?.addEventListener('click', () => { setOpen(false); setDelOpen(false); setDupOpen(false); setRenOpen(renList.hidden); });
  renList?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-ren]');
    if (!item || item.querySelector('input')) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'fx-rail-rename';
    input.value = item.dataset.name;
    input.maxLength = 40;
    input.title = t('shell.renStudio.hint');
    input.setAttribute('aria-label', t('shell.renStudio'));
    const label = item.querySelector('span');
    label.hidden = true;
    item.append(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      if (save) {
        const name = renameEntry(item.dataset.ren, item.dataset.renInst, input.value);
        if (name) railToast(t('shell.renStudio.done', name));
        sync();
        setRenOpen(false);
      } else { input.remove(); label.hidden = false; }
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation(); // typing must not reach the app's shortcuts / 입력이 단축키로 가지 않게
      if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
    });
    input.addEventListener('keyup', (ev) => ev.stopPropagation());
    input.addEventListener('click', (ev) => ev.stopPropagation());
    input.addEventListener('blur', () => finish(false));
  });
  subscribe(sync);
  sync();
}

/** Top bar readout while the Manager renders tracks: ready / all, and windows of chunked renders. / 매니저 렌더 중 표시 */
function renderStatus() {
  const node = $('shellRender');
  if (!node) return;
  const st = getRenderStatus();
  node.classList.toggle('hidden', !st.pending);
  if (!st.pending) return;
  node.textContent = st.windows.total ? t('shell.renderWin', st.ready, st.tracks, st.windows.done, st.windows.total) : t('shell.render', st.ready, st.tracks);
}

/**
 * Errors nobody caught (a render that threw, a rejected promise) used to end in the console only. They now also
 * show as a toast — the same message at most once in 8 s, and never more than one toast per 2 s — so a silent
 * failure is visible. Errors of browser extensions and cross-origin scripts ("Script error.") are left out.
 * 잡히지 않은 오류(실패한 렌더, 거부된 프라미스)를 콘솔에만 남기지 않고 토스트로도 알림 (같은 문구는 8초에 한 번, 2초에 하나).
 */
export function initErrorSurface({ showToast }) {
  const last = new Map();
  let lastAt = 0;
  const report = (msg) => {
    const text = String(msg || '').replace(/^Uncaught\s+/, '').slice(0, 160);
    const now = Date.now();
    if (!text || text === 'Script error.' || /ResizeObserver loop/.test(text)) return;
    if (now - lastAt < 2000 || now - (last.get(text) || 0) < 8000) return;
    last.set(text, now);
    lastAt = now;
    try { showToast(t('shell.error', text), 'error'); } catch { /* the toast itself failed: the console has it / 콘솔에 있음 */ }
  };
  globalThis.addEventListener('error', (e) => { if (!e.filename || e.filename.startsWith(globalThis.location.origin)) report(e.message); });
  globalThis.addEventListener('unhandledrejection', (e) => report(e.reason?.message || e.reason));
}

/** Call once, after the modules that add header buttons. / 헤더 버튼을 넣는 모듈들 뒤에 한 번 호출 */
export function initShell({ showToast } = {}) {
  if (!$('appHeader')) return;
  if (typeof showToast === 'function') railToast = showToast;
  adoptTools();
  initMenus();
  initOutput();
  initLevel();
  initTheme();
  initRail();
  onRenderStatus(renderStatus);
  renderStatus();
}
