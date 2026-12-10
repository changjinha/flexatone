/**
 * Flexatone — ui/point-lock-rack.js
 * Layer 4 (ui): the "End-point lock" toolbox (doc.locks, core/point-lock.js) in studios whose lines move
 * after they are placed (Field: the vector field). Lock how (Bend / Shift), "Lock touching ends" (found as
 * placed, before the field moves them), "Unlock all". Single points are locked in the Legato block (🔒 mode),
 * on its small monitor or on the main monitor.
 * 계층 4 (ui): "끝점 잠금" 툴박스 (벡터장처럼 선을 움직이는 스튜디오). 방식(휘기/옮기기), 맞닿은 점 모두 잠금, 모두 풀기.
 * 점 하나씩은 레가토 블록의 🔒 모드에서 잠금.
 */

import { t, I18N } from '../core/i18n.js';
import { endHistoryGesture } from '../core/state.js';
import { sanitizeLocks, lockFinderOf, LOCK_MODES } from '../core/point-lock.js';
import { el } from './panels.js';
import { STUDIO_BTN } from './studio-controls.js';

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
const SMALL = `${STUDIO_BTN} !text-[10.5px] !px-1.5 !py-0.5`;

Object.assign(I18N.en, {
  'plock.title': 'End-point lock',
  'plock.hint': 'Keeps the start of a later line on the end of the earlier one when the vector field moves them apart. The earlier line leads.',
  'plock.mode': 'How the later line follows',
  'plock.mode.bend': 'Bend — the start follows, the end stays',
  'plock.mode.shift': 'Shift — the whole line moves',
  'plock.all': '🔒 Lock touching ends',
  'plock.none': '🔓 Unlock all',
  'plock.count': '{0} locked',
  'plock.found': 'Locked {0} touching ends (found without the vector field).',
  'plock.foundNone': 'No touching ends found (without the vector field).',
  'plock.single': 'Single points: Legato Join → 🔒 Lock.',
});
Object.assign(I18N.ko, {
  'plock.title': '끝점 잠금',
  'plock.hint': '벡터장이 선을 벌려 놓아도 뒤 선의 시작을 앞 선의 끝에 붙여 둡니다. 앞 선이 기준.',
  'plock.mode': '뒤 선이 따라가는 방식',
  'plock.mode.bend': '휘기 — 시작만 따라가고 끝은 그대로',
  'plock.mode.shift': '옮기기 — 선 전체가 이동',
  'plock.all': '🔒 맞닿은 점 모두 잠금',
  'plock.none': '🔓 모두 풀기',
  'plock.count': '잠금 {0}',
  'plock.found': '맞닿은 끝 {0}곳을 잠갔습니다 (벡터장 없이 찾음).',
  'plock.foundNone': '맞닿은 끝이 없습니다 (벡터장 없이 찾음).',
  'plock.single': '점 하나씩: 레가토 연결 → 🔒 잠금.',
});

/**
 * @param {{ get: () => object, edit: (fn: (doc: object) => void, opts: { coalesceKey: string|null }) => void, studio: string }} binding
 */
export function createPointLockRack(binding) {
  const syncers = [];
  const Lk = () => sanitizeLocks(binding.get()?.locks);
  const edit = (fn) => { binding.edit((d) => { const lk = sanitizeLocks(d.locks); fn(lk); d.locks = lk; }, { coalesceKey: null }); endHistoryGesture(); };
  const msg = el('p', { class: 'text-[10.5px] text-slate-400 leading-snug min-h-[1.2em]' });
  const count = el('span', { class: 'font-mono text-[10px] text-slate-400' });
  const sel = el('select', { class: 'bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200', dataset: { help: 'plock' }, on: { change: (e) => edit((lk) => { lk.mode = e.target.value; }) } },
    LOCK_MODES.map((m) => el('option', { value: m, text: t(`plock.mode.${m}`) })));
  const allBtn = el('button', { class: SMALL, text: t('plock.all'), dataset: { help: 'plock' }, on: { click: () => {
    const find = lockFinderOf(binding.studio);
    const ids = find ? find(binding.get()) : [];
    if (!ids.length) { msg.textContent = t('plock.foundNone'); return; }
    edit((lk) => { lk.ids = [...new Set([...lk.ids, ...ids])]; });
    msg.textContent = t('plock.found', ids.length);
  } } });
  const noneBtn = el('button', { class: SMALL, text: t('plock.none'), dataset: { help: 'plock' }, on: { click: () => { edit((lk) => { lk.ids = []; }); msg.textContent = ''; } } });
  syncers.push(() => {
    const lk = Lk();
    if (document.activeElement !== sel) sel.value = lk.mode;
    count.textContent = t('plock.count', lk.ids.length);
    noneBtn.disabled = !lk.ids.length;
  });
  const root = el('section', { class: SECTION, dataset: { rack: 'plock', help: 'plock', toolCat: 'gen' } }, [
    el('div', { class: 'flex items-center justify-between gap-2' }, [el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-slate-200', text: t('plock.title') }), count]),
    el('p', { class: 'text-[10.5px] text-slate-400 leading-snug', text: t('plock.hint') }),
    el('label', { class: 'flex items-center gap-2 text-[11px] text-slate-300' }, [el('span', { text: t('plock.mode') }), sel]),
    el('div', { class: 'flex flex-wrap items-center gap-1' }, [allBtn, noneBtn]),
    msg,
    el('p', { class: 'text-[10px] text-slate-500', text: t('plock.single') }),
  ]);
  return { root, sync: () => syncers.forEach((fn) => fn()) };
}
