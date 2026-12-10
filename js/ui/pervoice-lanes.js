/**
 * ui/pervoice-lanes.js
 * Shared editor of per-voice lanes: a setting that is one number per voice (or per gap between neighbours) given as
 * a typed list, a drawn envelope, or a curve-engine function over the voices (the shared curve slot). Used by the
 * Glissando generator ("Advanced · per voice", ui/glissando-pervoice.js) and the Tempo Studio ("Voices together").
 * Data and maths: studios/glissando-pervoice.js (a target may be a key of its table or a definition object).
 * 보이스별 레인의 공용 편집기: 보이스마다(또는 이웃 사이 간격마다) 하나인 값을 목록 · 엔벨로프 · 곡선 엔진 함수로.
 * 글리산도 생성기(고급 · 보이스별)와 템포 스튜디오(보이스 함께)가 함께 씀.
 */

import { roundTo } from '../core/math-utils.js';
import { I18N, t } from '../core/i18n.js';
import { PER_VOICE_MODES, laneActive, resolvePerVoice, voiceLetter } from '../studios/glissando-pervoice.js';
import { el } from './panels.js';
import { createEnvelopeWindow } from './envelope-window.js';
import { createCurveSlot } from './curve-slot.js';
import { STUDIO_BTN as BTN } from './studio-controls.js';

Object.assign(I18N.en, {
  'gpv.mode.uniform': 'Uniform',
  'gpv.mode.list': 'List',
  'gpv.mode.env': 'Envelope',
  'gpv.mode.curve': 'Curve engine',
  'gpv.list.gap': 'Values A→B, B→C, … — the last one repeats.',
  'gpv.list.voice': 'Values for A, B, C, … — the last one repeats.',
  'gpv.range': 'Range',
  'gpv.reset': 'Back to uniform',
  'gpv.curveHint': 'x = first … last place, y 0 … 1 = the range above.',
  'gpv.envTitle': (name) => `${name} over the voices`,
});
Object.assign(I18N.ko, {
  'gpv.mode.uniform': '균등',
  'gpv.mode.list': '목록',
  'gpv.mode.env': '엔벨로프',
  'gpv.mode.curve': '곡선 엔진',
  'gpv.list.gap': 'A→B, B→C, … 값 — 마지막 값이 반복됩니다.',
  'gpv.list.voice': 'A, B, C, … 값 — 마지막 값이 반복됩니다.',
  'gpv.range': '범위',
  'gpv.reset': '균등으로 되돌리기',
  'gpv.curveHint': 'x = 첫 … 마지막 자리, y 0 … 1 = 위의 범위.',
  'gpv.envTitle': (name) => `보이스에 걸친 ${name}`,
});

const SEG_OFF = 'px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-white';
const INPUT = 'px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 font-mono text-[11px] text-sky-200';

const fmtVal = (v, unit) => `${roundTo(v, unit === 'dB' || unit === 'ct' ? 1 : unit === 's' || unit === 'st' ? 3 : 4)}${unit ? ` ${unit}` : ''}`;

/**
 * @param {object} o
 * @param {string[]} o.keys                       targets, in tab order
 * @param {(key: string) => object} o.def         target definition { per, unit, lo, hi, step }
 * @param {(key: string) => string} o.label       tab label of a target
 * @param {(key: string) => object|null} o.lane   the stored lane (null = none yet)
 * @param {(key: string, fn: (lane: object) => void, coalesceKey?: string|null) => void} o.editLane  edit a lane (the caller makes it first when missing)
 * @param {(key: string) => number} o.count       places (voices or gaps) the target has now
 * @param {(key: string) => number[]} o.values    the values the places get now (lane or not)
 * @param {(key: string) => string} o.uniformText what "Uniform" means here, as one sentence
 * @param {(key: string) => string|null} [o.listSeed]  text for the "list from current values" button (null = no button)
 * @param {string} [o.listSeedLabel]              label of that button
 * @param {(key: string) => string|null} [o.note] a warning under the modes (null = none)
 * @param {(key: string, i: number, n: number) => string} [o.name]  name of place i
 * @param {string} o.help                         help key
 * @param {string} o.slot                         curve slot of the Curve engine mode (modules/engine-traits.js)
 * @param {string} o.id                           prefix of element ids / undo keys (one per editor)
 * @param {string} [o.on]                         classes of the chosen tab
 * @param {string} [o.bar]                        classes of a value bar
 * @param {string} [o.color]                      envelope colour
 * @param {string} [o.accent]                     slider accent class of the curve slot
 * @returns {{ root: HTMLElement, sync: () => void, destroy: () => void }}
 */
export function createPerVoiceLanes(o) {
  const { keys, def, label, lane, editLane, count, values, uniformText, help, slot, id, commit, toast } = o;
  const SEG_ON = o.on || 'px-2 py-0.5 rounded text-[11px] bg-fuchsia-600 text-white font-semibold';
  const BAR = o.bar || 'bg-fuchsia-400/70';
  const nameOf = o.name || ((key, i, n) => (def(key).per === 'gap' ? `${voiceLetter(i, n + 1)}→${voiceLetter(i + 1, n + 1)}` : voiceLetter(i, n)));
  let target = keys[0];
  let bodyKey = '';
  let bodySync = [];
  let destroy = [];
  const modeOf = (key) => (laneActive(lane(key)) ? lane(key).mode : 'uniform');

  // --- target tabs (a dot marks the ones that are not uniform) / 대상 탭 (균등이 아니면 점)
  const tabs = el('div', { class: 'flex flex-wrap gap-0.5 rounded-lg bg-slate-950 border border-slate-800 p-0.5', dataset: { help } }, keys.map((k) => el('button', {
    class: SEG_OFF, dataset: { help, target: k },
    on: { click: () => { target = k; sync(); } },
  })));
  // --- mode / 모드
  const modes = el('div', { class: 'flex flex-wrap gap-0.5 rounded-lg bg-slate-950 border border-slate-800 p-0.5', dataset: { help } }, PER_VOICE_MODES.map((m) => el('button', {
    class: SEG_OFF, text: t(`gpv.mode.${m}`), dataset: { help, mode: m },
    on: { click: () => { editLane(target, (l) => { l.mode = m; }); commit(); } },
  })));
  const note = el('p', { class: 'text-[10px] text-amber-300 hidden' });
  const body = el('div', { class: 'flex flex-col gap-1.5 min-w-0' });
  // the values each place gets, as bars and text / 자리마다 받는 값 (막대 + 글)
  const bars = el('div', { class: 'flex items-end gap-px h-8 rounded bg-slate-950 border border-slate-800 px-1 pt-1', dataset: { help } });
  const readout = el('p', { class: 'text-[10px] font-mono text-slate-400 break-words', dataset: { help } });

  function buildBody(key, mode) {
    destroy.forEach((fn) => fn());
    destroy = [];
    bodySync = [];
    const d = def(key);
    const name = label(key);
    if (mode === 'uniform') {
      const p = el('p', { class: 'text-[11px] text-slate-500' });
      bodySync.push(() => { p.textContent = uniformText(key); });
      return [p];
    }
    if (mode === 'list') {
      const inp = el('input', { type: 'text', spellcheck: false, class: `${INPUT} w-full`, dataset: { help } });
      inp.addEventListener('keydown', (e) => e.stopPropagation());
      inp.addEventListener('input', () => editLane(key, (l) => { l.list = inp.value; }, `${id}:list:${key}`));
      inp.addEventListener('change', commit);
      bodySync.push(() => { if (document.activeElement !== inp) inp.value = lane(key)?.list ?? ''; });
      const fromNow = o.listSeed ? el('button', { class: BTN, text: o.listSeedLabel || '', dataset: { help }, on: { click: () => {
        const text = o.listSeed(key);
        if (text == null) return;
        editLane(key, (l) => { l.list = text; });
        commit();
      } } }) : null;
      return [
        el('div', { class: 'flex items-center gap-1.5' }, [el('span', { class: 'text-[11px] text-slate-400 shrink-0', text: d.unit }), inp]),
        el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [el('span', { class: 'text-[10px] text-slate-500', text: t(d.per === 'gap' ? 'gpv.list.gap' : 'gpv.list.voice') }), fromNow]),
      ];
    }
    if (mode === 'env') {
      const w = createEnvelopeWindow({
        title: t('gpv.envTitle', name), color: o.color || '#e879f9', toggle: false, domains: null, id: `${id}-env-${key}`,
        def: { unit: d.unit, lo: d.lo, hi: d.hi },
        get: () => { const l = lane(key); return l ? { on: true, domain: null, dom: null, min: l.min, max: l.max, scale: l.scale, curve: l.env } : null; },
        edit: (fn, ck) => editLane(key, (l) => {
          const view = { on: true, domain: null, dom: null, min: l.min, max: l.max, scale: l.scale, curve: l.env };
          fn(view);
          Object.assign(l, { min: view.min, max: view.max, scale: view.scale, env: view.curve });
        }, ck),
        commit,
        info: () => { const n = Math.max(1, count(key)); return { range: [1, Math.max(1.001, n)], markers: Array.from({ length: n }, (_, i) => i + 1) }; },
        toast,
      });
      // the x axis is the voices (gaps) themselves: its own range boxes have nothing to do here / x축은 보이스(간격) 자체라 범위 칸은 숨김
      for (const n of w.root.querySelectorAll('input[data-help="env.xrange"]')) { n.hidden = true; if (n.nextElementSibling?.textContent === '…') n.nextElementSibling.hidden = true; }
      destroy.push(() => w.destroy());
      bodySync.push(w.sync);
      return [w.root];
    }
    // curve engine: range + the shared curve slot / 곡선 엔진: 범위 + 공용 곡선 슬롯
    const box = (field) => {
      const n = el('input', { type: 'number', step: 'any', class: `${INPUT} w-16 text-right`, dataset: { help } });
      n.addEventListener('keydown', (e) => e.stopPropagation());
      n.addEventListener('change', () => { const v = Number(n.value); if (Number.isFinite(v)) { editLane(key, (l) => { l[field] = Math.min(d.hi, Math.max(d.lo, v)); }); commit(); } });
      bodySync.push(() => { if (document.activeElement !== n) n.value = String(lane(key)?.[field] ?? ''); });
      return n;
    };
    const slotSync = [];
    const slotEl = createCurveSlot({
      slot, key: `${id}:curve:${key}`, help, accent: o.accent || 'accent-violet',
      get: () => lane(key)?.fn || null,
      edit: (fn, ck) => editLane(key, (l) => fn(l.fn), ck),
      commit, push: (fn) => slotSync.push(fn),
    });
    bodySync.push(() => slotSync.forEach((fn) => fn()));
    return [
      el('div', { class: 'flex flex-wrap items-center gap-1.5', dataset: { help } }, [
        el('span', { class: 'text-[11px] text-slate-400', text: `${t('gpv.range')}${d.unit ? ` (${d.unit})` : ''}` }), box('min'), el('span', { class: 'text-[11px] text-slate-600', text: '…' }), box('max'),
      ]),
      el('p', { class: 'text-[10px] text-slate-500', text: t('gpv.curveHint') }),
      slotEl,
    ];
  }

  function sync() {
    if (!keys.includes(target)) target = keys[0];
    const mode = modeOf(target);
    for (const b of tabs.children) {
      const k = b.dataset.target;
      b.className = k === target ? SEG_ON : SEG_OFF;
      b.textContent = `${label(k)}${laneActive(lane(k)) ? ' •' : ''}`;
    }
    for (const b of modes.children) b.className = b.dataset.mode === mode ? SEG_ON : SEG_OFF;
    const key = `${target}|${mode}`;
    if (key !== bodyKey) { bodyKey = key; body.replaceChildren(...buildBody(target, mode)); }
    bodySync.forEach((fn) => fn());
    // values / 값
    const d = def(target);
    const vals = values(target);
    const n = vals.length;
    const lo = Math.min(0, ...vals);
    const hi = Math.max(1e-9, ...vals);
    bars.replaceChildren(...vals.map((v) => el('div', { class: `flex-1 min-w-[2px] rounded-t ${BAR}`, style: `height:${Math.max(4, Math.round((100 * (v - lo)) / Math.max(1e-9, hi - lo)))}%`, title: fmtVal(v, d.unit) })));
    readout.textContent = n ? vals.map((v, i) => `${nameOf(target, i, n)} ${fmtVal(v, d.unit)}`).join(' · ') : '—';
    const warn = o.note ? o.note(target) : null;
    note.textContent = warn || '';
    note.classList.toggle('hidden', !warn);
  }

  const reset = el('button', { class: BTN, text: t('gpv.reset'), dataset: { help }, on: { click: () => { editLane(target, (l) => { l.mode = 'uniform'; }); commit(); } } });
  const root = el('div', { class: 'flex flex-col gap-1.5 min-w-0' }, [tabs, el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [modes, reset]), note, body, bars, readout]);
  return { root, sync, destroy: () => { destroy.forEach((fn) => fn()); destroy = []; } };
}
