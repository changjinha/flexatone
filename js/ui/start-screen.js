/**
 * Flexatone — ui/start-screen.js
 * Layer 4 (ui): the start screen — shown once, the first time the app opens in a browser (and again from
 * ⋯ → Start screen). It says in three lines what the app is, and offers three ways in: start with the default
 * Glissando line, open one of the example projects, or open a file. Nothing here changes the project by
 * itself: an example goes through the normal Load dialog.
 * 계층 4 (ui): 시작 화면 — 브라우저에서 앱을 처음 열 때 한 번(그리고 ⋯ → 시작 화면에서 다시). 앱이 무엇인지 세 줄로 말하고
 * 세 가지 시작 방법을 제시: 기본 글리산도 선으로 시작, 예제 프로젝트 열기, 파일 열기. 예제는 평소의 불러오기 창을 거침.
 *
 * Imports: core/i18n.js, ui/option-inspector.js.
 */

import { I18N, t } from '../core/i18n.js';
import { HELP_DB } from './option-inspector.js';

const SEEN_KEY = 'flexatone.startSeen.v1';
const EXAMPLES = [
  ['manager_01_parallel_risset_trio.json', 'ex1'],
  ['manager_02_serial_suite.json', 'ex2'],
  ['manager_06_convergence_canon.json', 'ex3'],
  ['manager_07_warped_chorale.json', 'ex4'],
  ['islands_1.json', 'ex5'],
];

Object.assign(I18N.en, {
  'start.title': 'Flexatone',
  'start.lead': 'A lab for designing the space pitches live in, and the paths they take through it.',
  'start.p1': 'A studio makes pitch lines — written by hand, produced by a law, or drawn from a distribution.',
  'start.p2': 'Other studios change the space the lines live in: a circle of pitch, a bent grid, tempo, a room.',
  'start.p3': 'The Manager puts studios on a timeline as tracks, and renders what you hear.',
  'start.begin': 'Start with one line',
  'start.beginSub': 'The Glissando Studio with a single voice. Press Play.',
  'start.open': 'Open a file…',
  'start.openSub': 'A project you saved (.json).',
  'start.examples': 'Open an example',
  'start.ex1': 'Three Risset fields in parallel', 'start.ex2': 'A suite of studios in series', 'start.ex3': 'Convergence canon', 'start.ex4': 'Warped chorale',
  'start.ex5': 'Islands 1 (a whole piece, 6 MB)',
  'start.level': 'The app opens at the Basic view level: only what is needed to make a line and hear it. Extended and All (top right) show more.',
  'start.loading': (name) => `Loading ${name}…`,
  'start.failed': (name) => `Could not load ${name} (examples need the app's example folder).`,
  'start.menu': 'Start screen',
  'start.close': 'Close',
});
Object.assign(I18N.ko, {
  'start.title': 'Flexatone',
  'start.lead': '음고가 활동하는 공간과, 그 안에서 음고가 지나는 궤적을 설계하는 실험실.',
  'start.p1': '스튜디오는 음고 선을 만듭니다 — 손으로 쓰거나, 법칙이 낳거나, 분포에서 뽑습니다.',
  'start.p2': '다른 스튜디오는 선이 놓인 공간을 바꿉니다: 음고의 원, 휘어진 격자, 템포, 방.',
  'start.p3': '매니저는 스튜디오를 트랙으로 타임라인에 놓고, 들리는 소리를 렌더합니다.',
  'start.begin': '선 하나로 시작',
  'start.beginSub': '보이스 하나가 있는 글리산도 스튜디오. Play를 누르세요.',
  'start.open': '파일 열기…',
  'start.openSub': '저장해 둔 프로젝트(.json).',
  'start.examples': '예제 열기',
  'start.ex1': '나란히 놓인 리세 장 셋', 'start.ex2': '스튜디오를 이어 붙인 모음', 'start.ex3': '수렴 캐논', 'start.ex4': '휘어진 코랄',
  'start.ex5': 'Islands 1 (곡 전체, 6 MB)',
  'start.level': '앱은 기본 표시 단계로 열립니다: 선을 만들고 듣는 데 필요한 것만 보입니다. 오른쪽 위의 확장·전체에서 더 볼 수 있습니다.',
  'start.loading': (name) => `${name} 불러오는 중…`,
  'start.failed': (name) => `${name}을(를) 불러오지 못했습니다(예제는 앱의 example 폴더가 있어야 합니다).`,
  'start.menu': '시작 화면',
  'start.close': '닫기',
});
HELP_DB['app.startScreen'] = {
  en: { title: 'Start screen', summary: 'What the app is, and three ways to begin: one line, an example, or a file.', detail: 'Shown the first time the app opens in this browser; open it again from the ⋯ menu. An example is fetched from the app\'s example folder and goes through the normal Load dialog, where you choose to add it to the current work or replace it.', formula: '' },
  ko: { title: '시작 화면', summary: '앱이 무엇인지, 그리고 세 가지 시작 방법: 선 하나, 예제, 파일.', detail: '이 브라우저에서 앱을 처음 열 때 보이며 ⋯ 메뉴에서 다시 열 수 있습니다. 예제는 앱의 example 폴더에서 가져와 평소의 불러오기 창을 거치므로, 현재 작업에 더할지 바꿀지 고를 수 있습니다.', formula: '' },
};

let root = null;
let hooks = { showToast: () => {} };

// First run = nothing of Flexatone stored in this browser yet. Read when the module loads, before the other
// modules store their own preferences; an existing user is not interrupted. / 첫 실행 = 이 브라우저에 저장된 것이 아직 없음
const FIRST_RUN = (() => {
  try {
    const ls = globalThis.localStorage;
    if (!ls || ls.getItem(SEEN_KEY) === '1') return false;
    const known = Object.keys(ls).some((k) => /^flexatone[._]/i.test(k));
    if (known) ls.setItem(SEEN_KEY, '1');
    return !known;
  } catch { return false; }
})();

const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

export function closeStartScreen() {
  root?.remove();
  root = null;
  try { globalThis.localStorage?.setItem(SEEN_KEY, '1'); } catch { /* session only */ }
}

async function openExample(file, label) {
  hooks.showToast(t('start.loading', label));
  try {
    const res = await fetch(`example/${file}`);
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const input = document.getElementById('fileLoadProject');
    const dt = new DataTransfer();
    dt.items.add(new File([blob], file, { type: 'application/json' }));
    input.files = dt.files;
    closeStartScreen();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } catch (err) {
    console.error(err);
    hooks.showToast(t('start.failed', label), 'error');
  }
}

function card(title, sub, onClick, primary = false) {
  const b = mk('button', `fx-start-card${primary ? ' is-primary' : ''}`);
  b.type = 'button';
  b.append(mk('span', 'fx-start-card-t', title), mk('span', 'fx-start-card-s', sub));
  b.addEventListener('click', onClick);
  return b;
}

export function openStartScreen() {
  if (root) return;
  root = mk('div', 'fx-start');
  root.id = 'startScreen';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', t('start.menu'));
  const box = mk('div', 'fx-start-box');
  const x = mk('button', 'fx-btn is-quiet fx-start-x', t('start.close'));
  x.type = 'button';
  x.addEventListener('click', closeStartScreen);
  const intro = mk('div', 'fx-start-intro');
  intro.append(mk('h2', 'fx-start-h', t('start.title')), mk('p', 'fx-start-lead', t('start.lead')));
  const ol = mk('ol', 'fx-start-steps');
  for (const k of ['p1', 'p2', 'p3']) ol.append(mk('li', '', t(`start.${k}`)));
  intro.append(ol);
  const ways = mk('div', 'fx-start-ways');
  ways.append(
    card(t('start.begin'), t('start.beginSub'), () => { closeStartScreen(); document.querySelector('#studioTabs [data-studio="glissando"]')?.click(); }, true),
    card(t('start.open'), t('start.openSub'), () => { closeStartScreen(); document.getElementById('btnLoadProject')?.click(); }),
  );
  const ex = mk('div', 'fx-start-ex');
  ex.append(mk('span', 'fx-start-ex-h', t('start.examples')));
  for (const [file, key] of EXAMPLES) {
    const b = mk('button', 'fx-start-ex-b', t(`start.${key}`));
    b.type = 'button';
    b.addEventListener('click', () => openExample(file, t(`start.${key}`)));
    ex.append(b);
  }
  box.append(x, intro, ways, ex, mk('p', 'fx-start-note', t('start.level')));
  root.append(box);
  root.addEventListener('mousedown', (e) => { if (e.target === root) closeStartScreen(); });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeStartScreen(); } });
  document.body.append(root);
  ways.firstChild.focus();
}

const ALWAYS_KEY = 'flexatone.startAlways.v1';
/** Whether the start screen opens every time the app opens (Settings window). / 매번 시작 화면 열기 (설정 창) */
export function getStartAlways() {
  try { return globalThis.localStorage?.getItem(ALWAYS_KEY) === '1'; } catch { return false; }
}
export function setStartAlways(on) {
  try { globalThis.localStorage?.setItem(ALWAYS_KEY, on ? '1' : '0'); } catch { /* session only */ }
}

/** Call once at start: shows the screen the first time (or every time, if set), and binds the ⋯ menu entry. / 시작 시 한 번 호출 */
export function initStartScreen(h) {
  hooks = { ...hooks, ...h };
  document.getElementById('btnStartScreen')?.addEventListener('click', () => openStartScreen());
  if ((FIRST_RUN || getStartAlways()) && !new URLSearchParams(globalThis.location?.search || '').has('new')) openStartScreen();
}
