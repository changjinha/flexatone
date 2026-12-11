/**
 * Flexatone — ui/view-scroll.js
 * Layer 4 (ui): axis bar of a 3-D monitor — under the monitor, per world axis (X / Y / Z), a slider that moves
 * the point the view looks at along the axis (↔ scroll) and a slider that turns the view about the axis (⟳ turn,
 * a fixed angle added to the Timeline ⟳ view rotation, core/view-rotation.js). View only, never the sound.
 * Shared by every studio with a 3-D view (Space: the perspective view; Chaos: the portrait); a new one should use it.
 *   drag a slider = scroll / turn · double-click = back to its home value (ui/slider-reset.js)
 *   bar.toggle: a ▸ / ▾ button that hides / shows the bar (remembered per studio in this browser); the caller puts
 *   it in a row it already has, so a closed bar takes no height. / bar.toggle: 바 접기·펼치기 버튼 (스튜디오별 기억)
 *   An axis that cannot be scrolled now stays in place, switched off, with the reason as its tooltip.
 * 계층 4 (ui): 3D 모니터의 축 바 — 모니터 아래에서 세계 축(X / Y / Z)마다 뷰가 바라보는 점을 축을 따라 옮기는
 * 슬라이더(↔ 스크롤)와 축을 중심으로 뷰를 돌리는 슬라이더(⟳ 회전, 타임라인 ⟳ 시점 회전에 더해지는 고정 각도). 보기 전용. 3D 뷰가 있는 모든 스튜디오가 공유. 드래그 = 그 축을 따라 스크롤, 더블클릭 = 기준값으로.
 * 지금 스크롤할 수 없는 축은 꺼진 채 이유를 툴팁으로 표시.
 */

import { t, I18N } from '../core/i18n.js';
import { VIEW_COLORS } from '../core/view-rotation.js';
import { HELP_DB } from './option-inspector.js';
import { setSliderDefault } from './slider-reset.js';

Object.assign(I18N.en, {
  'vs.title': 'Scroll',
  'vs.axisTip': (a) => `Scroll the view along the ${a} axis (double-click: back to the middle)`,
  'vs.turn': 'Turn',
  'vs.turnTip': (a) => `Turn the view about the ${a} axis, in degrees (double-click: 0°). Added to the Timeline ⟳ view rotation.`,
  'vs.turnOff': 'Only the 3D projection can be turned — choose 3D.',
  'vs.off': 'This axis points into the screen in this view — scrolling along it changes nothing.',
  'vs.toggle': 'Scroll · turn',
  'vs.toggleTip': 'Show or hide the X / Y / Z scroll and turn controls under the view (hidden = more room for the view)',
});
Object.assign(I18N.ko, {
  'vs.title': '스크롤',
  'vs.axisTip': (a) => `${a}축을 따라 뷰를 스크롤 (더블클릭: 가운데로)`,
  'vs.turn': '회전',
  'vs.turnTip': (a) => `${a}축을 중심으로 뷰를 회전, 단위 도 (더블클릭: 0°). 타임라인 ⟳ 시점 회전에 더해집니다.`,
  'vs.turnOff': '3D 투영에서만 회전할 수 있습니다 — 3D를 고르세요.',
  'vs.off': '이 보기에서는 이 축이 화면 안쪽을 향하므로 스크롤해도 달라지지 않습니다.',
  'vs.toggle': '스크롤 · 회전',
  'vs.toggleTip': '뷰 아래의 X / Y / Z 스크롤·회전 컨트롤 보이기 / 숨기기 (숨기면 뷰가 넓어짐)',
});
HELP_DB['app.viewScroll'] = {
  en: { title: 'Axis scroll and turn', summary: 'The sliders under a 3-D monitor move the view along the X, Y and Z axes (↔) and turn it about them (⟳). View only — the sound does not change.', detail: '⟳ row: each slider turns the scene about one world axis by a fixed angle (−180…180°), X first, then Y, then Z, about the middle of the view; it is added to the Timeline ⟳ view rotation, so a rotation over time starts from this angle. Double-click = 0°. Chaos Studio: every projection (xz / xy / yz / 3D) has its own turn. ↔ row: Each slider sets where the middle of the view is along one world axis, so the scene slides the other way on screen; the view angle (drag) and the view rotation (Timeline ⟳) stay as they are, and the scene turns about the new middle. Double-click a slider to put that axis back. Fit All puts all three back. Space Studio: the perspective view of the quad layout, in metres — with every view checked the four views share one centre, so the top / front / side views follow; otherwise the perspective view moves alone. Chaos Studio: the portrait, in units of the normalised state space (−1…1 = the reference range); each projection keeps its own size, scroll and turn, and Reset next to Fit All puts back the selected projection only; in a flat projection the axis that points into the screen shows once the view is turned. The position is used in the video export too.' },
  ko: { title: '축 스크롤·회전', summary: '3D 모니터 아래의 슬라이더가 뷰를 X·Y·Z 축을 따라 옮기고(↔) 각 축을 중심으로 돌립니다(⟳). 보기 전용 — 소리는 바뀌지 않습니다.', detail: '⟳ 줄: 각 슬라이더가 장면을 한 세계 축을 중심으로 고정 각도(−180…180°)만큼 돌립니다 — X, Y, Z 순서, 뷰의 가운데 기준. 타임라인 ⟳ 시점 회전에 더해지므로 시간에 따른 회전은 이 각도에서 시작합니다. 더블클릭 = 0°. 카오스 스튜디오: 모든 투영(xz / xy / yz / 3D)이 각자의 회전을 가집니다. ↔ 줄: 각 슬라이더는 뷰의 가운데가 한 세계 축에서 어디에 있는지를 정하므로, 화면에서는 장면이 반대쪽으로 밀립니다. 드래그로 정한 시점 각도와 시점 회전(타임라인 ⟳)은 그대로이고, 장면은 새 가운데를 중심으로 회전합니다. 슬라이더를 더블클릭하면 그 축이 원래대로, 전체 맞춤은 세 축 모두 원래대로. 스페이스 스튜디오: quad 배치의 원근 뷰, 단위는 미터 — 네 뷰를 모두 체크하면 중심을 공유하므로 상단·정면·측면 뷰도 함께 움직이고, 아니면 원근 뷰만 움직입니다. 카오스 스튜디오: 위상 초상, 단위는 정규화 상태 공간(−1…1 = 기준 범위)이며, 투영마다 크기·스크롤·회전을 따로 가지며 전체 맞춤 옆의 리셋은 선택된 투영만 되돌립니다. 평면 투영에서 화면 안쪽을 향하는 축은 뷰를 돌리면 보입니다. 이 위치는 동영상 내보내기에도 적용됩니다.' },
};

const AXES = ['x', 'y', 'z'];

/**
 * @typedef {{ value: number, min: number, max: number, step?: number, home?: number, off?: boolean }} AxisState
 *   off: true = this axis cannot be used now (the slider stays, switched off, with `offTip` as its tooltip)
 * @param {{
 *   read: () => ({ x: AxisState, y: AxisState, z: AxisState } | null),   ↔ scroll row (null = switched off)
 *   set: (axis: 'x' | 'y' | 'z', value: number) => void,
 *   unit?: string, digits?: number, offTip?: () => string, studio?: string,
 *   turn?: { read: () => object | null, set: (axis, degrees) => void, offTip?: () => string },   ⟳ turn row, degrees
 *   open?: boolean   shown at first, until the user toggles it (then remembered per studio)
 * }} o
 * @returns {HTMLElement & { sync: () => void, toggle: HTMLButtonElement }}
 * 축별 { value, min, max, step, home, off }를 읽고 set(axis, value)로 씀. turn = 회전 줄(도). sync()는 렌더마다 호출.
 */
export function createViewScrollBar({ read, set, done = null, unit = '', digits = 1, offTip = () => t('vs.off'), studio = '', turn = null, open = true }) {
  const bar = document.createElement('div');
  bar.className = 'flex flex-col gap-0.5 select-none';
  bar.dataset.help = 'app.viewScroll';
  bar.dataset.viewScroll = studio || '1';
  const syncs = [];
  const addLine = (kind, icon, titleKey, tipKey, cfg) => {
    const line = document.createElement('div');
    line.className = 'flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] font-mono text-slate-400';
    line.dataset.viewScrollRow = kind;
    const title = document.createElement('span');
    title.className = 'w-3 text-center text-slate-500 font-sans';
    title.textContent = icon;
    title.title = t(titleKey);
    line.append(title);
    let state = null;
    const rows = AXES.map((a) => {
      const name = a.toUpperCase();
      const color = VIEW_COLORS[`r${a}`];
      const row = document.createElement('label');
      row.className = 'flex items-center gap-1.5 flex-1 min-w-[96px]';
      const tag = document.createElement('span');
      tag.className = 'font-semibold';
      tag.style.color = color;
      tag.textContent = name;
      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'flex-1 min-w-0 h-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40';
      range.style.accentColor = color;
      range.dataset.help = 'app.viewScroll';
      range.dataset.viewScrollAxis = a;
      setSliderDefault(range, () => state?.[a]?.home ?? null); // double-click → home / 더블클릭 → 기준값
      const out = document.createElement('span');
      out.className = 'min-w-[3rem] text-right tabular-nums whitespace-nowrap';
      const row0 = { a, name, range, out, held: false };
      // the readout follows at once: a live view frame (ui/live-view.js) does not sync the panels / 표시값은 즉시 (라이브 프레임은 패널을 동기화하지 않음)
      range.addEventListener('input', () => { cfg.set(a, Number(range.value)); out.textContent = `${Number(range.value).toFixed(cfg.digits)}${cfg.unit}`; });
      range.addEventListener('change', () => { cfg.done?.(); }); // released: write the view once / 놓음: 보기를 한 번 기록
      // while held the slider is not re-synced from the document / 잡고 있는 동안은 문서 값으로 되돌리지 않음
      range.addEventListener('pointerdown', (e) => { row0.held = true; e.stopPropagation(); }); // not a drag of the monitor block / 모니터 블록 드래그가 아님
      for (const ev of ['pointerup', 'pointercancel', 'change', 'blur']) range.addEventListener(ev, () => { row0.held = false; });
      row.append(tag, range, out);
      line.append(row);
      return row0;
    });
    syncs.push(() => {
      try { state = cfg.read(); } catch { state = null; }
      for (const row of rows) {
        const { a, name, range, out } = row;
        const s = state?.[a];
        const off = !s || !!s.off || !(s.max > s.min);
        range.disabled = off;
        range.title = off ? cfg.offTip() : t(tipKey, name);
        if (!s) { out.textContent = '—'; continue; }
        const step = s.step || (s.max - s.min) / 400 || 1;
        if (range.min !== String(s.min)) range.min = String(s.min);
        if (range.max !== String(s.max)) range.max = String(s.max);
        if (range.step !== String(step)) range.step = String(step);
        if (!row.held) range.value = String(s.value);
        out.textContent = off ? '—' : `${Number(s.value).toFixed(cfg.digits)}${cfg.unit}`;
      }
    });
    bar.append(line);
  };
  addLine('scroll', '↔', 'vs.title', 'vs.axisTip', { read, set, done, offTip, digits, unit: unit ? ` ${unit}` : '' });
  if (turn) addLine('turn', '⟳', 'vs.turn', 'vs.turnTip', { read: turn.read, set: turn.set, done, offTip: turn.offTip || (() => t('vs.turnOff')), digits: 0, unit: '°' });
  // ▸ / ▾ open / close, a browser preference per studio (not in the project) / 접기·펼치기, 스튜디오별 브라우저 설정
  const KEY = `flexatone.viewScroll.open.${studio || 'any'}`;
  let shown = open;
  try { const v = globalThis.localStorage?.getItem(KEY); if (v === '1' || v === '0') shown = v === '1'; } catch { /* default */ }
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-slate-300 whitespace-nowrap';
  toggle.title = t('vs.toggleTip');
  toggle.dataset.help = 'app.viewScroll';
  toggle.dataset.viewScrollToggle = studio || '1';
  const apply = () => {
    bar.classList.toggle('hidden', !shown);
    toggle.textContent = `${shown ? '▾' : '▸'} ↔⟳ ${t('vs.toggle')}`;
    toggle.setAttribute('aria-expanded', String(shown));
  };
  toggle.addEventListener('click', () => {
    shown = !shown;
    try { globalThis.localStorage?.setItem(KEY, shown ? '1' : '0'); } catch { /* session only */ }
    apply();
  });
  apply();
  bar.toggle = toggle;
  bar.sync = () => { for (const fn of syncs) fn(); };
  bar.sync();
  return bar;
}
