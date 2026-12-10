/**
 * Flexatone — ui/command-palette.js
 * Layer 4 (ui): the command palette (⌘K / Ctrl+K). One search field over the things the app can do from its
 * chrome: go to a studio or the Manager, switch the view level or theme, File and Export items, the tools of
 * the ⋯ menu, and the toolboxes of the studio on screen. It owns no commands: every entry is a control that
 * already exists, found in the DOM when the palette opens and clicked when chosen — so it cannot drift from
 * what the buttons do.
 * 계층 4 (ui): 명령 팔레트(⌘K / Ctrl+K). 스튜디오·매니저 이동, 표시 단계·테마, 파일·내보내기, ⋯ 메뉴 도구, 화면 스튜디오의
 * 툴박스를 한 검색창에서. 자체 명령은 없고, 이미 있는 컨트롤을 열 때마다 DOM에서 찾아 선택하면 클릭함.
 *
 * Imports: core/i18n.js, ui/option-inspector.js.
 */

import { I18N, t } from '../core/i18n.js';
import { HELP_DB } from './option-inspector.js';

Object.assign(I18N.en, {
  'cmd.placeholder': 'Go to, switch, open…',
  'cmd.none': 'Nothing matches.',
  'cmd.hint': '↑ ↓ choose · Enter run · Esc close',
  'cmd.g.go': 'Go to', 'cmd.g.view': 'View', 'cmd.g.file': 'File', 'cmd.g.export': 'Export', 'cmd.g.tools': 'Tools', 'cmd.g.box': 'Toolbox', 'cmd.g.play': 'Transport',
  'cmd.menu': 'Commands…',
});
Object.assign(I18N.ko, {
  'cmd.placeholder': '이동, 전환, 열기…',
  'cmd.none': '일치하는 항목이 없습니다.',
  'cmd.hint': '↑ ↓ 선택 · Enter 실행 · Esc 닫기',
  'cmd.g.go': '이동', 'cmd.g.view': '보기', 'cmd.g.file': '파일', 'cmd.g.export': '내보내기', 'cmd.g.tools': '도구', 'cmd.g.box': '툴박스', 'cmd.g.play': '재생',
  'cmd.menu': '명령…',
});
HELP_DB['app.commands'] = {
  en: { title: 'Command palette', summary: 'Press ⌘K (Ctrl+K) and type: go to a studio, switch the view level, open a file, jump to a toolbox.', detail: 'The palette lists controls that already exist in the top bar, the menus, the studio list and the module tray of the studio on screen. Choosing an entry does exactly what a click on that control does. Type a few letters of the name; ↑ ↓ move, Enter runs, Esc closes.', formula: '' },
  ko: { title: '명령 팔레트', summary: '⌘K(Ctrl+K)를 누르고 입력: 스튜디오 이동, 표시 단계 전환, 파일 열기, 툴박스로 이동.', detail: '상단 바, 메뉴, 스튜디오 목록, 화면 스튜디오의 모듈 트레이에 이미 있는 컨트롤을 나열합니다. 항목을 고르면 그 컨트롤을 누른 것과 같습니다. 이름 몇 글자를 입력하고 ↑ ↓로 고른 뒤 Enter, 닫으려면 Esc.', formula: '' },
};

const SOURCES = [
  ['go', '#studioTabs [data-studio], #btnManager'],
  ['play', '#btnPlay, #btnStop, #btnLoop'],
  ['view', '#shellLevel [data-level], #shellTheme [data-theme], #btnHelpMode, #btnStartScreen'],
  ['file', '#fileMenu button'],
  ['export', '#exportMenu button'],
  ['tools', '#shellTools button'],
  ['box', '#fxNav .fx-nav-chip, nav.fx-tray:not(#fxMgrTray) .fx-nav-chip'],
];

let root = null;
let items = [];
let shown = [];
let sel = 0;

const labelOf = (el) => (el.textContent || el.title || el.getAttribute('aria-label') || '').replace(/[×▾]/g, '').replace(/\s+/g, ' ').trim();

function collect() {
  const out = [];
  const seen = new Set();
  for (const [group, sel2] of SOURCES) {
    for (const el of document.querySelectorAll(sel2)) {
      if (seen.has(el) || el.disabled || el.closest('#cmdPalette')) continue;
      const label = labelOf(el);
      if (!label) continue;
      seen.add(el);
      const prefix = group === 'view' && el.dataset.level ? `${t('shell.view')}: ` : group === 'view' && el.dataset.theme ? `${t('shell.theme')}: ` : '';
      out.push({ el, group, label: prefix + label, key: (prefix + label).toLowerCase() });
    }
  }
  return out;
}

/** Every typed word must occur; earlier and word-start matches rank higher. / 입력한 낱말이 모두 들어 있어야 함 */
function score(key, words) {
  let s = 0;
  for (const w of words) {
    const i = key.indexOf(w);
    if (i < 0) return -1;
    s += i === 0 ? 0 : key[i - 1] === ' ' ? 1 : 2 + i * 0.01;
  }
  return s;
}

function render() {
  const list = root.querySelector('.fx-cmd-list');
  list.replaceChildren();
  if (!shown.length) { list.append(Object.assign(document.createElement('div'), { className: 'fx-cmd-none', textContent: t('cmd.none') })); return; }
  shown.forEach((it, i) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `fx-cmd-row${i === sel ? ' is-sel' : ''}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', i === sel ? 'true' : 'false');
    row.append(Object.assign(document.createElement('span'), { className: 'fx-cmd-g', textContent: t(`cmd.g.${it.group}`) }), Object.assign(document.createElement('span'), { className: 'fx-cmd-l', textContent: it.label }));
    row.addEventListener('click', () => run(i));
    row.addEventListener('mousemove', () => { if (sel !== i) { sel = i; render(); } });
    list.append(row);
  });
  list.children[sel]?.scrollIntoView({ block: 'nearest' });
}

function filter(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  shown = (words.length ? items.map((it) => ({ it, s: score(it.key, words) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s).map((x) => x.it) : items).slice(0, 60);
  sel = 0;
  render();
}

function run(i) {
  const it = shown[i];
  closeCommandPalette();
  if (it?.el?.isConnected) it.el.click();
}

export function closeCommandPalette() {
  root?.remove();
  root = null;
}

export function openCommandPalette() {
  if (root) { closeCommandPalette(); return; }
  items = collect();
  root = document.createElement('div');
  root.id = 'cmdPalette';
  root.className = 'fx-cmd';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  const box = document.createElement('div');
  box.className = 'fx-cmd-box';
  const input = document.createElement('input');
  Object.assign(input, { type: 'text', className: 'fx-cmd-input', placeholder: t('cmd.placeholder'), autocomplete: 'off', spellcheck: false });
  input.setAttribute('aria-label', t('cmd.placeholder'));
  const list = document.createElement('div');
  list.className = 'fx-cmd-list';
  list.setAttribute('role', 'listbox');
  box.append(input, list, Object.assign(document.createElement('div'), { className: 'fx-cmd-hint', textContent: t('cmd.hint') }));
  root.append(box);
  root.addEventListener('mousedown', (e) => { if (e.target === root) closeCommandPalette(); });
  input.addEventListener('input', () => filter(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCommandPalette(); }
  });
  document.body.append(root);
  filter('');
  input.focus();
}

export function initCommandPalette() {
  // capture: works while a field has focus too, and before the app's own key handler / 입력 중에도 동작
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); e.stopPropagation(); openCommandPalette(); }
  }, true);
  document.getElementById('btnCommands')?.addEventListener('click', () => openCommandPalette());
}
