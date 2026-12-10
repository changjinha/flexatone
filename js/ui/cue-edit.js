/**
 * Flexatone — ui/cue-edit.js
 * Header cue chip (the "0.00s" next to Play / Stop / Loop): a click still resets the cue to 0; a two-finger click
 * (right click) opens a small box to type the play start position in seconds. Enter / ✓ moves the cue there (a
 * playing studio goes on from there, studio-host seekCue); Esc or a click outside closes it.
 * 헤더 큐 칩("0.00s"): 클릭 = 0으로, 두 손가락 클릭(우클릭) = 재생 시작 위치(초) 입력 상자. Enter/✓ = 이동, Esc·바깥 클릭 = 닫기.
 */

import { t, I18N } from '../core/i18n.js';
import { appState } from '../core/state.js';
import { seekCue } from './studio-host.js';
import { el } from './panels.js';

Object.assign(I18N.en, {
  'cueEdit.title': 'Play start position',
  'cueEdit.sec': 'seconds',
  'cueEdit.apply': 'Go',
  'cueEdit.hint': 'Enter = move · Esc = close. Click the chip = back to 0.',
});
Object.assign(I18N.ko, {
  'cueEdit.title': '재생 시작 위치',
  'cueEdit.sec': '초',
  'cueEdit.apply': '이동',
  'cueEdit.hint': 'Enter = 이동 · Esc = 닫기. 칩을 클릭하면 0으로.',
});

let panel = null;
let anchor = null;

function close() {
  panel?.remove();
  panel = null;
}

function open() {
  close();
  const input = el('input', {
    type: 'number', min: '0', max: '600', step: '0.01', class: 'fx-stempo-num',
    value: String(Number((appState.transport?.cueSec || 0).toFixed(2))),
  });
  const apply = () => {
    const v = Number(input.value);
    if (!Number.isFinite(v)) { input.focus(); return; }
    seekCue(Math.min(600, Math.max(0, v)));
    close();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); apply(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    e.stopPropagation(); // keep Space / L etc. for typing / 입력 중 단축키 막기
  });
  panel = el('div', { class: 'fx-stempo-panel', dataset: { help: 'app.cue' } }, [
    el('div', { class: 'flex items-center justify-between gap-2' }, [
      el('span', { class: 'text-xs font-bold text-amber-200', text: `⏵ ${t('cueEdit.title')}` }),
      el('button', { class: 'text-slate-400 hover:text-white', text: '×', on: { click: close } }),
    ]),
    el('div', { class: 'fx-stempo-row' }, [
      input, el('span', { text: t('cueEdit.sec') }),
      el('button', { class: 'fx-traj-btn', text: `✓ ${t('cueEdit.apply')}`, on: { click: apply } }),
    ]),
    el('p', { class: 'fx-stempo-note', text: t('cueEdit.hint') }),
  ]);
  panel.style.width = '220px';
  document.body.append(panel);
  const r = anchor.getBoundingClientRect();
  panel.style.left = `${Math.max(8, Math.min(window.innerWidth - 230, r.left))}px`;
  panel.style.top = `${r.bottom + 6}px`;
  input.focus();
  input.select();
}

/** Wire the two-finger click on the header cue chip. / 헤더 큐 칩의 두 손가락 클릭 연결 */
export function initCueEdit() {
  anchor = document.getElementById('btnCueReset');
  if (!anchor) return;
  anchor.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (panel) close(); else open();
  });
  document.addEventListener('pointerdown', (e) => {
    if (panel && !panel.contains(e.target) && !anchor.contains(e.target)) close();
  });
}
