/**
 * ui/curve-target.js
 * "Where the Curve Engine works": a button that names the parameter the Curve Engine controls now; pressed, it lists
 * the curves you work on (the studio's own ones first, then every place that is in use) and, at the bottom, **+ Add**:
 * choose a module of the studio, then one of its parameters that can follow a curve (ui/curve-places.js). The chosen
 * place is edited here with the shared envelope window and the shared curve slot (engine list, operators, recipes).
 *   Glissando: the button replaces the Pitch / Amplitude switch of the Curve Engine rack (mountGlissandoCurveTarget).
 *   Other studios: a ④ Utility toolbox "Curve Engine" (buildCurveToolbox, placed by ui/studio-monitors.js).
 * “곡선 엔진이 작업하는 곳”: 지금 곡선 엔진이 제어하는 파라미터를 보여 주는 버튼. 누르면 작업 중인 곡선 목록과 맨 아래
 * + 추가(모듈 → 곡선을 따를 수 있는 파라미터). 고른 자리는 여기서 공용 엔벨로프 창과 공용 곡선 슬롯으로 편집.
 */

import { I18N, t, getLang } from '../core/i18n.js';
import { appState, subscribe, createDefaultCurveParams } from '../core/state.js';
import { evaluateCurveObjectY } from '../modules/curve-engine.js';
import { sizeCanvas2d } from './canvas-size.js';
import { StudioRegistry } from '../studios/registry.js';
import { listCurveModules, listCurvePlaces, findCurvePlace, getCurveTarget, setCurveTarget } from './curve-places.js';
import { createEnvelopeWindow, envelopePoints } from './envelope-window.js';
import { createCurveSlot } from './curve-slot.js';
import { el, commitGesture } from './panels.js';
import { HELP_DB } from './option-inspector.js';
import { STUDIO_BTN as BTN } from './studio-controls.js';

Object.assign(I18N.en, {
  'ctgt.title': 'Curve Engine',
  'ctgt.now': 'Controls',
  'ctgt.inUse': 'Curves you work on',
  'ctgt.own': 'This studio',
  'ctgt.none': 'No curve yet — add one below.',
  'ctgt.add': '+ Add',
  'ctgt.pickModule': 'Which module?',
  'ctgt.pickParam': 'Which parameter?',
  'ctgt.back': '← Modules',
  'ctgt.cancel': 'Cancel',
  'ctgt.off': 'Switch off',
  'ctgt.offTip': 'Switch this parameter\'s curve off (the shape is kept)',
  'ctgt.noPlaces': 'Nothing in this studio can be sent to the Curve Engine yet.',
  'ctgt.empty': 'Press the button above and pick or add a parameter.',
  'ctgt.gone': 'That curve is switched off or no longer exists.',
  'ctgt.choose': 'choose…',
  'ctgt.range': 'Range',
});
Object.assign(I18N.ko, {
  'ctgt.title': '곡선 엔진',
  'ctgt.now': '제어 중',
  'ctgt.inUse': '작업 중인 곡선',
  'ctgt.own': '이 스튜디오',
  'ctgt.none': '아직 곡선이 없습니다 — 아래에서 추가하세요.',
  'ctgt.add': '+ 추가',
  'ctgt.pickModule': '어느 모듈?',
  'ctgt.pickParam': '어느 파라미터?',
  'ctgt.back': '← 모듈',
  'ctgt.cancel': '취소',
  'ctgt.off': '끄기',
  'ctgt.offTip': '이 파라미터의 곡선을 끕니다 (모양은 보존)',
  'ctgt.noPlaces': '이 스튜디오에는 아직 곡선 엔진으로 보낼 수 있는 파라미터가 없습니다.',
  'ctgt.empty': '위의 버튼을 눌러 파라미터를 고르거나 추가하세요.',
  'ctgt.gone': '그 곡선은 꺼졌거나 더 이상 없습니다.',
  'ctgt.choose': '고르기…',
  'ctgt.range': '범위',
});

const CURVE_DEFAULTS = createDefaultCurveParams();

const H = (en, ko) => ({ en: { title: en[0], summary: en[1], detail: en[2] }, ko: { title: ko[0], summary: ko[1], detail: ko[2] } });
Object.assign(HELP_DB, {
  curveTarget: H(
    ['Curve Engine target', 'The parameter the Curve Engine controls now. Press it to pick another curve or add one.',
      'The list holds the studio\'s own curves (Glissando: pitch and amplitude of the active voice) and every parameter that already follows a curve — an envelope or a curve-engine function — in any module of this studio. + Add: pick a module, then one of its parameters that can follow a curve; it is switched on (holding its present value, so nothing changes yet) and opened here. The curve is edited with the envelope window (draw points) and the curve engine list below it (pick a function, operators, recipes) — the same object the module itself uses, so its own panel shows the change too. Switch off ends the curve without losing its shape.'],
    ['곡선 엔진 대상', '지금 곡선 엔진이 제어하는 파라미터. 누르면 다른 곡선을 고르거나 추가합니다.',
      '목록에는 스튜디오 자체 곡선(글리산도: 활성 보이스의 음고 · 진폭)과, 이 스튜디오의 어느 모듈에서든 이미 곡선(엔벨로프 또는 곡선 엔진 함수)을 따르는 파라미터가 모두 있습니다. + 추가: 모듈을 고르고, 그 모듈에서 곡선을 따를 수 있는 파라미터를 고르면 켜져서(지금 값을 유지하므로 아직 아무것도 바뀌지 않음) 여기에 열립니다. 곡선은 엔벨로프 창(점 그리기)과 그 아래 곡선 엔진 목록(함수 · 연산자 · 레시피)으로 편집하며, 모듈이 쓰는 바로 그 객체이므로 모듈 자체 패널에도 반영됩니다. 끄기는 모양을 잃지 않고 곡선을 끝냅니다.'],
  ),
});

const ROW = 'flex items-center gap-1 rounded-md border px-1.5 py-1 text-[11px] text-left transition min-w-0';
const ROW_ON = `${ROW} border-sky-500 bg-sky-600/20 text-white font-semibold`;
const ROW_OFF = `${ROW} border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600`;

const placeTitle = (p) => `${p.module.label} · ${p.label}`;

/**
 * @param {object} o
 * @param {() => string} o.studio                         studio id
 * @param {() => Array<{ key: string, label: string }>} [o.natives]   the studio's own curves (edited by its own rack)
 * @param {() => string} [o.nativeCurrent]                key of the own curve shown now
 * @param {(key: string) => void} [o.selectNative]        switch the rack to an own curve
 * @param {(text: string, kind?: string) => void} [o.toast]
 * @param {(foreign: object|null) => void} [o.after]  called at the end of every sync (the host shows / hides its own rack) / 매 동기화 끝에 호출
 * @returns {{ bar: HTMLElement, list: HTMLElement, editor: HTMLElement, sync: () => void, foreign: () => object|null }}
 */
export function createCurveTargetUI({ studio, natives = () => [], nativeCurrent = () => '', selectNative = () => {}, toast = null, after = null }) {
  let open = false;
  let adding = false;
  let addModule = null;
  let listSig = '';
  let edSig = '';
  let edSync = [];
  let edDestroy = [];

  const current = () => {
    const p = findCurvePlace(studio(), getCurveTarget(studio()));
    return p && p.active() ? p : null;
  };
  const label = el('span', { class: 'truncate' });
  const bar = el('button', {
    class: 'flex items-center gap-1 max-w-full min-w-0 px-2 py-0.5 rounded-lg bg-slate-950 border border-sky-700 text-[11px] text-sky-100 hover:border-sky-400 transition',
    dataset: { help: 'curveTarget', curveTargetBtn: '1' },
    on: { click: () => { open = !open; adding = false; addModule = null; sync(); } },
  }, [el('span', { class: 'text-slate-400 shrink-0', text: `${t('ctgt.now')}:` }), label, el('span', { class: 'text-slate-500 shrink-0', text: '▾' })]);
  const list = el('div', { class: 'hidden flex-col gap-1.5 rounded-lg border border-sky-900/60 bg-slate-950/70 p-2', dataset: { help: 'curveTarget', curveTargetList: '1' } });
  const editor = el('div', { class: 'hidden flex-col gap-1.5 min-w-0', dataset: { curveTargetEditor: '1' } });

  const pick = (key) => {
    const own = natives().find((n) => n.key === key);
    if (own) { setCurveTarget(studio(), ''); selectNative(key); } else setCurveTarget(studio(), key);
    open = false;
    sync();
  };

  function buildList() {
    const st = studio();
    const own = natives();
    const used = listCurvePlaces(st).filter((p) => p.active());
    const sel = current()?.key || nativeCurrent();
    const kids = [el('span', { class: 'text-[10px] uppercase tracking-wider text-slate-500', text: t('ctgt.inUse') })];
    const rowOf = (key, text, off) => el('div', { class: 'flex items-center gap-1 min-w-0' }, [
      el('button', { class: `${key === sel ? ROW_ON : ROW_OFF} flex-1`, text, title: text, dataset: { curvePlace: key }, on: { click: () => pick(key) } }),
      off ? el('button', { class: `${BTN} !px-1.5 !py-0.5`, text: '×', title: t('ctgt.offTip'), on: { click: () => { off(); commitGesture(); if (getCurveTarget(st) === key) setCurveTarget(st, ''); sync(); } } }) : null,
    ]);
    if (own.length) kids.push(...own.map((n) => rowOf(n.key, `${t('ctgt.own')} · ${n.label}`, null)));
    kids.push(...used.map((p) => rowOf(p.key, placeTitle(p), p.disable || null)));
    if (!own.length && !used.length) kids.push(el('p', { class: 'text-[11px] text-slate-500', text: t('ctgt.none') }));
    // + Add: module → parameter / 모듈 → 파라미터
    const mods = listCurveModules(st);
    if (!adding) {
      kids.push(el('button', { class: `${BTN} self-start`, text: t('ctgt.add'), dataset: { help: 'curveTarget', curveAdd: '1' }, on: { click: () => { adding = true; addModule = mods.length === 1 ? mods[0].id : null; sync(); } } }));
    } else if (!mods.length) {
      kids.push(el('p', { class: 'text-[11px] text-amber-300', text: t('ctgt.noPlaces') }), el('button', { class: `${BTN} self-start`, text: t('ctgt.cancel'), on: { click: () => { adding = false; sync(); } } }));
    } else {
      const m = mods.find((x) => x.id === addModule);
      const box = el('div', { class: 'flex flex-col gap-1 rounded-md border border-slate-800 p-1.5', dataset: { curveAddBox: '1' } });
      if (!m) {
        box.append(el('span', { class: 'text-[11px] text-slate-400', text: t('ctgt.pickModule') }),
          ...mods.map((x) => el('button', { class: ROW_OFF, text: x.label, dataset: { curveModule: x.id }, on: { click: () => { addModule = x.id; sync(); } } })));
      } else {
        box.append(el('div', { class: 'flex items-center gap-1.5' }, [
          mods.length > 1 ? el('button', { class: `${BTN} !py-0.5`, text: t('ctgt.back'), on: { click: () => { addModule = null; sync(); } } }) : null,
          el('span', { class: 'text-[11px] text-slate-400 truncate', text: `${m.label} — ${t('ctgt.pickParam')}` }),
        ]), el('div', { class: 'grid grid-cols-2 sm:grid-cols-3 gap-1' }, m.places.map((p) => el('button', {
          class: p.active() ? ROW_ON : ROW_OFF, text: `${p.active() ? '✓ ' : ''}${p.label}`, dataset: { curveParam: p.key },
          on: { click: () => { if (!p.active()) { p.enable(); commitGesture(); } setCurveTarget(st, p.key); adding = false; addModule = null; open = false; sync(); } },
        }))));
      }
      box.append(el('button', { class: `${BTN} self-start`, text: t('ctgt.cancel'), on: { click: () => { adding = false; addModule = null; sync(); } } }));
      kids.push(box);
    }
    list.replaceChildren(...kids);
  }

  function buildEditor(p) {
    edDestroy.forEach((fn) => fn());
    edDestroy = [];
    edSync = [];
    if (!p) return [];
    const st = studio();
    const key = p.key;
    const live = () => findCurvePlace(st, key);
    const slotSync = [];
    const slot = createCurveSlot({
      slot: p.slot || 'curve.place', key: `ctgt:${key}`, help: 'curveTarget', accent: 'accent-cyan',
      get: () => live()?.get()?.curve || null,
      edit: (fn, ck) => live()?.edit((l) => { l.curve = { ...(l.curve || {}) }; fn(l.curve); }, ck),
      onEngine: p.onEngine || ((c, id) => { if (id === 'custom') { const pts = envelopePoints(c); c.engine = 'custom'; c.customPoints = pts; } else c.engine = id; }),
      commit: commitGesture, push: (fn) => slotSync.push(fn),
    });
    edSync.push(() => slotSync.forEach((fn) => fn()));
    const offBtn = p.disable ? el('button', { class: BTN, text: t('ctgt.off'), title: t('ctgt.offTip'), on: { click: () => { live()?.disable?.(); commitGesture(); setCurveTarget(st, ''); sync(); } } }) : null;
    const tail = offBtn ? el('div', { class: 'flex justify-end' }, [offBtn]) : null;
    // a function-only place (its module has no point editor): a preview and the value range, then the function list
    // 함수 전용 자리 (모듈에 점 편집기가 없음): 미리보기와 값 범위, 그 아래 함수 목록
    if (p.points === false) return [buildPreview(p, live), slot, tail].filter(Boolean);
    const w = createEnvelopeWindow({
      title: placeTitle(p), color: '#38bdf8', toggle: false, domains: null, id: `ctgt-${key}`, def: p.def,
      limits: () => { const q = live(); return q?.limits ? q.limits() : [q?.def?.lo ?? p.def.lo, q?.def?.hi ?? p.def.hi]; }, // ×15 range / ×15 범위
      get: () => live()?.get() || null,
      edit: (fn, ck) => live()?.edit(fn, ck),
      commit: commitGesture,
      info: () => live()?.info?.() || { range: [0, 1] },
      toast,
    });
    // the x range is the module's own (it has its own boxes where it has one) / x 범위는 모듈 자체의 것
    for (const n of w.root.querySelectorAll('input[data-help="env.xrange"]')) { n.hidden = true; if (n.nextElementSibling?.textContent === '…') n.nextElementSibling.hidden = true; }
    // a fixed value range (set by the module itself, e.g. ± around a knob): no min / max / scale boxes
    // 모듈이 정하는 고정 값 범위 (예: 노브 주변 ±): 최소·최대·스케일 칸 없음
    if (p.range === false) for (const n of w.root.querySelectorAll('[data-help="env.range"]')) n.hidden = true;
    edDestroy.push(() => w.destroy());
    edSync.push(w.sync);
    return [w.root, slot, tail].filter(Boolean);
  }

  /** Preview of a function-only place: the curve over its x range, with min / max boxes. / 함수 전용 자리 미리보기 */
  function buildPreview(p, live) {
    const canvas = el('canvas', { class: 'w-full h-[80px] rounded-lg bg-slate-950 block', dataset: { help: 'curveTarget' } });
    const box = (getV, setV) => {
      const n = el('input', { type: 'number', step: 0.01, class: 'w-16 px-1 py-0.5 rounded bg-slate-950 border border-slate-700 text-right font-mono text-[11px] text-sky-200', dataset: { help: 'env.range' } });
      n.addEventListener('change', () => { const v = Number(n.value); if (n.value !== '' && Number.isFinite(v)) { live()?.edit((l) => setV(l, Math.min(p.def.hi, Math.max(p.def.lo, v)))); commitGesture(); } });
      n.sync = () => { if (document.activeElement !== n) { const v = getV(); n.value = Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : ''; } };
      return n;
    };
    const minBox = box(() => live()?.get()?.min, (l, v) => { l.min = v; });
    const maxBox = box(() => live()?.get()?.max, (l, v) => { l.max = v; });
    const unit = el('span', { class: 'text-[10px] text-slate-500' });
    const rangeRow = p.range === false ? null : el('div', { class: 'flex items-center gap-1 text-[11px] text-slate-400' }, [t('ctgt.range'), minBox, '…', maxBox, unit]);
    const draw = () => {
      const l = live()?.get();
      const { ctx, w, h } = sizeCanvas2d(canvas, 100, 60);
      ctx.clearRect(0, 0, w, h);
      if (!l?.curve) return;
      const pad = 6;
      const ys = [];
      for (let i = 0; i <= 120; i++) { const y = evaluateCurveObjectY({ ...CURVE_DEFAULTS, ...l.curve }, i / 120); ys.push(Number.isFinite(y) ? y : 0); }
      const lo = Math.min(0, ...ys);
      const hi = Math.max(1, ...ys);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      for (const g of [0, 1]) { const yy = h - pad - ((g - lo) / (hi - lo)) * (h - 2 * pad); ctx.beginPath(); ctx.moveTo(pad, yy); ctx.lineTo(w - pad, yy); ctx.stroke(); }
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ys.forEach((y, i) => { const x = pad + (i / 120) * (w - 2 * pad); const yy = h - pad - ((y - lo) / (hi - lo)) * (h - 2 * pad); if (i) ctx.lineTo(x, yy); else ctx.moveTo(x, yy); });
      ctx.stroke();
    };
    edSync.push(() => { minBox.sync(); maxBox.sync(); unit.textContent = p.def.unit || ''; draw(); });
    return el('div', { class: 'flex flex-col gap-1.5' }, [
      el('span', { class: 'text-[11px] font-semibold text-sky-300', text: placeTitle(p) }),
      canvas, rangeRow,
    ].filter(Boolean));
  }

  function sync() {
    const st = studio();
    const p = current();
    const own = natives();
    const nat = own.find((n) => n.key === nativeCurrent());
    label.textContent = p ? placeTitle(p) : nat ? nat.label : t('ctgt.choose');
    // list / 목록
    list.classList.toggle('hidden', !open);
    list.classList.toggle('flex', open);
    if (open) {
      const sig = [st, getLang(), p?.key || nativeCurrent(), adding, addModule, listCurvePlaces(st).map((x) => `${x.key}:${x.active() ? 1 : 0}`).join(','), own.map((n) => n.key).join(',')].join('|');
      if (sig !== listSig) { listSig = sig; buildList(); }
    } else listSig = '';
    // editor / 편집기
    const show = !!p || !own.length;
    editor.classList.toggle('hidden', !show);
    editor.classList.toggle('flex', show);
    const eSig = [st, getLang(), p?.key || ''].join('|');
    if (eSig !== edSig) {
      edSig = eSig;
      const stale = !p && getCurveTarget(st);
      editor.replaceChildren(...(p ? buildEditor(p) : (buildEditor(null), [el('p', { class: 'text-[11px] text-slate-500', text: stale ? t('ctgt.gone') : t('ctgt.empty') })])));
    }
    edSync.forEach((fn) => fn());
    after?.(p);
  }

  return { bar, list, editor, sync, foreign: current };
}

/** Run `fn` once per frame after any document change (and now). / 문서가 바뀔 때마다 프레임당 한 번 실행 */
function onChange(fn) {
  let queued = false;
  const run = () => { queued = false; try { fn(); } catch (err) { console.error(err); } };
  subscribe(() => { if (!queued) { queued = true; requestAnimationFrame(run); } });
  run();
}

// ==========================================================================
// Glissando: in the Curve Engine rack / 글리산도: 곡선 엔진 랙 안
// ==========================================================================

let gliss = null;

if (typeof document !== 'undefined' && !document.getElementById('fx-ctgt-style')) {
  const st = document.createElement('style');
  st.id = 'fx-ctgt-style';
  st.textContent = '.fx-ctgt-away{display:none !important}';
  document.head.append(st);
}

/**
 * Put the target button where the Pitch / Amplitude switch is (the switch stays as the engine of the choice, hidden).
 * Called after each header render (ui/panels.js); the first call builds. / 음고 · 진폭 스위치 자리에 대상 버튼
 */
export function mountGlissandoCurveTarget() {
  const curveBtn = document.getElementById('btnTargetCurve');
  const section = document.getElementById('engineRackSection');
  if (!curveBtn || !section) return;
  if (!gliss) {
    const ui = makeGlissUI();
    const group = curveBtn.parentElement;
    group.classList.add('hidden');
    group.after(ui.bar);
    [...section.children].find((c) => c.contains(group))?.after(ui.list); // under the header row (the rack's grip may come first) / 머리 줄 아래
    document.getElementById('paramRack')?.after(ui.editor);
    gliss = { ui, lang: getLang() };
    onChange(() => syncGliss());
  }
  syncGliss();
}

const makeGlissUI = () => createCurveTargetUI({
  studio: () => 'glissando',
  natives: () => [{ key: 'curve', label: t('engine.targetCurve') }, { key: 'amp', label: t('engine.targetAmp') }],
  nativeCurrent: () => (appState.engineTarget === 'amp' ? 'amp' : 'curve'),
  selectNative: (key) => document.getElementById(key === 'amp' ? 'btnTargetAmp' : 'btnTargetCurve')?.click(),
  // another module's curve: the rack's own engine list, parameters, range and ⇄ ⇅ step aside (a class of its own:
  // other code shows / hides these with 'hidden') / 다른 모듈의 곡선이면 랙 자체 편집기를 비킴 (자체 클래스)
  after: (p) => {
    const away = !!p;
    for (const n of [document.getElementById('engineTabs'), document.getElementById('paramRack'), document.getElementById('ampRangeControls'), document.getElementById('btnReverse')?.parentElement]) n?.classList.toggle('fx-ctgt-away', away);
  },
});

function syncGliss() {
  if (!gliss) return;
  if (gliss.lang !== getLang()) { // fixed words: rebuilt with the language / 언어가 바뀌면 다시 만듦
    const old = gliss.ui;
    const ui = makeGlissUI();
    old.bar.replaceWith(ui.bar);
    old.list.replaceWith(ui.list);
    old.editor.replaceWith(ui.editor);
    gliss.ui = ui;
    gliss.lang = getLang();
  }
  gliss.ui.sync();
}

// ==========================================================================
// Other studios: ④ Utility toolbox / 다른 스튜디오: ④ 유틸리티 툴박스
// ==========================================================================

/** The Curve Engine toolbox of a studio without its own (placed by ui/studio-monitors.js). / 유틸리티 곡선 엔진 툴박스 */
export function buildCurveToolbox() {
  const ui = createCurveTargetUI({ studio: () => StudioRegistry.resolveStudioId() });
  const s = el('section', { class: 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2', dataset: { rack: 'tool-curve', toolCat: 'util', help: 'curveTarget' } }, [
    el('div', { class: 'flex flex-wrap items-center gap-2 min-w-0' }, [
      el('span', { class: 'text-xs font-bold uppercase tracking-wider text-sky-400', text: t('ctgt.title'), dataset: { help: 'curveTarget' } }),
      ui.bar,
    ]),
    ui.list,
    ui.editor,
  ]);
  onChange(() => ui.sync()); // also while detached, so it is right when it is put back / 떼어져 있어도 동기화
  return s;
}
