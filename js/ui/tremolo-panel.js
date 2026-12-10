/**
 * Flexatone — ui/tremolo-panel.js
 * Layer 4 (ui): the tremolo rack. Studio-agnostic: `mountTremolo` builds the controls for any
 * `{ get, edit, duration }` binding, so Field / Risset / Manager can reuse it later; the Glissando
 * Studio binds it to the target voices (honours Group Apply, undo and history coalescing).
 * 계층 4 (ui): 트레몰로 랙. 어떤 바인딩({ get, edit, duration })에도 쓸 수 있어 다른 스튜디오가
 * 재사용할 수 있고, 글리산도 스튜디오는 대상 보이스(그룹 적용·실행 취소 지원)에 연결합니다.
 */

import { t, getLang } from '../core/i18n.js';
import { getActiveVoice, updateVoices } from '../core/state.js';
import { createDefaultTremolo,
  TREMOLO_SHAPES,
  TREMOLO_SYNCS,
  TREMOLO_RATE_ENGINES,
  normalizeTremolo,
  isTremoloOn,
  createTremoloEnv,
  normalizeTremoloEnv,
  tremoloRateLimits,
  TREMOLO_RATE_SLIDER,
  TREMOLO_DB_SLIDER,
  TREMOLO_DB_MAX,
} from '../core/tremolo-config.js';
import { createEnvelopeWindow } from './envelope-window.js';
import { wideCheckbox, applySliderLimits } from './wide-toggle.js';
import { isWide, toggleWide, wideLimits } from '../core/wide-range.js';
import { sampleTremoloPreview } from '../modules/tremolo.js';
import { evaluateVoiceGainAtNormT } from '../modules/gain-bus.js';
import { createVoiceModRack } from './voice-mod-rack.js';
import { StudioRegistry } from '../studios/registry.js';
import { slotEngines } from '../modules/engine-traits.js';
import { getEngineLabel } from '../modules/curve-engine.js';
import { el, rangeRow, syncValue, commitGesture, num, setRegionTremoloBuilder } from './panels.js';

const $ = (id) => document.getElementById(id);
const SCOPE = ['gain', 'tremolo', 'canvas'];

// --------------------------------------------------------------------------
// Reusable mount / 재사용 가능한 마운트
// --------------------------------------------------------------------------

/**
 * Build the tremolo controls into `root`.
 * @param {HTMLElement} root
 * @param {{
 *   get: () => object,                                  current tremolo config (may be unnormalized)
 *   edit: (fn: (cfg: object) => void, key?: string|null) => void,   mutate through the host's history
 *   duration: () => number,                             seconds shown in the preview
 *   envelope?: () => ((u:number) => number) | null,     optional envelope drawn under the preview
 *   hintKey?: string                                    i18n key of the header hint (default 'trem.hint')
 *   features?: { sweep?: boolean, fade?: boolean, sync?: boolean }   hide rows a backend can't honour (default all on)
 * }} binding
 * @returns {{ sync: () => void }}
 */
export function mountTremolo(root, binding) {
  const syncers = [];
  const cfg = () => normalizeTremolo(binding.get());
  const set = (patch, key = null) => binding.edit((c) => Object.assign(c, patch), key);
  const toggle = (labelKey, getOn, onClick) => {
    const b = el('button', { class: 'fx-toggle px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 text-xs font-medium transition', text: t(labelKey), on: { click: onClick } });
    syncers.push(() => { b.classList.toggle('is-active', getOn()); b.setAttribute('aria-pressed', getOn() ? 'true' : 'false'); });
    return b;
  };
  const select = (labelKey, key, options, helpKey) => {
    const sel = el('select', { class: 'bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px]', on: { change: (e) => { set({ [key]: e.target.value }); commitGesture(); } } }, options.map((o) => el('option', { value: o.value, text: o.label })));
    syncers.push(() => syncValue(sel, cfg()[key]));
    return el('label', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300', 'data-help': helpKey }, [t(labelKey), sel]);
  };
  const range = (labelKey, key, min, max, step, helpKey, mapKey = key) => {
    const row = rangeRow({ label: t(labelKey), value: num(cfg()[key]), min, max, step, compact: true, def: createDefaultTremolo()[key], key: `trem:${key}`, onInput: (val, k) => {
      // While not sweeping (rate = end rate) the two move together, so editing the rate never
      // creates an accidental accelerando. / 스윕이 아닌 동안은 두 속도가 함께 움직임
      const c = cfg();
      if (key === 'rate' && c.rate === c.rateEnd) set({ rate: val, rateEnd: val }, k);
      else set({ [mapKey]: val }, k);
    } });
    syncers.push(() => row.sync(num(cfg()[key])));
    row.root.dataset.help = helpKey;
    return row.root;
  };

  const c0 = cfg();
  const feat = { sweep: true, fade: true, sync: true, ...(binding.features || {}) };
  // envelope windows of the last build on this root are released first / 이 루트의 이전 엔벨로프 창 해제
  (root._tremWins || []).forEach((w) => w.destroy());
  root._tremWins = [];
  const rows = [];
  const wide = []; // envelope windows: full width under the grid / 엔벨로프 창: 격자 아래 전체 폭
  /**
   * "Envelope" checkbox of the rate or the depth; ticked, its window (x = the voice, y = the value in the unit).
   * 속도·깊이의 엔벨로프 체크박스; 체크하면 그 창 (x = 보이스, y = 단위 값).
   */
  const envBox = (key) => {
    const on = () => !!cfg()[key]?.on;
    const box = el('input', { type: 'checkbox', class: 'accent-fuchsia-500', dataset: { tremEnv: key }, on: { change: () => {
      binding.edit((c) => {
        const n = normalizeTremolo(c);
        const old = c[key];
        if (old) { c[key] = { ...old, on: !old.on }; return; }
        // a new envelope holds the slider value: nothing changes yet / 새 엔벨로프는 슬라이더 값 유지
        if (key === 'rateEnv') c[key] = createTremoloEnv(key, n.rate, [Math.min(0.05, n.rate), Math.max(20, n.rate)]);
        else c[key] = n.depthUnit === 'db' ? createTremoloEnv(key, n.depthDb, [0, Math.max(36, n.depthDb)]) : createTremoloEnv(key, n.depth, [0, 1]);
      });
      commitGesture();
    } } });
    syncers.push(() => { box.checked = on(); });
    return el('label', { class: 'flex items-center gap-1 text-[10px] text-slate-400 cursor-pointer shrink-0', 'data-help': 'trem.env' }, [box, el('span', { text: t('trem.env') })]);
  };
  const envWindow = (key) => {
    if (!c0[key]?.on) return;
    const db = c0.depthUnit === 'db';
    const def = key === 'rateEnv' ? { unit: c0.rateUnit === 'beat' ? '/beat' : 'Hz', lo: 0.05, hi: 40 } : { unit: db ? 'dB' : '', lo: 0, hi: db ? 60 : 1 };
    const w = createEnvelopeWindow({
      title: t(key === 'rateEnv' ? 'trem.rateEnv' : 'trem.depthEnv'), color: '#f472b6', def, toggle: false, domains: null, id: `trem-${key}`,
      limits: key === 'rateEnv' ? () => tremoloRateLimits(cfg()) : null, // ×15 of the rate / 속도 ×15
      get: () => { const e = cfg()[key]; return e?.on ? { domain: null, dom: null, ...e } : null; },
      edit: (fn, ck) => binding.edit((c) => { const l = { domain: null, dom: null, ...(normalizeTremoloEnv(c[key], key, c) || createTremoloEnv(key, 0)) }; fn(l); const { domain, dom, ...rest } = l; c[key] = normalizeTremoloEnv({ ...rest, on: true }, key, c); }, ck),
      commit: commitGesture,
      info: () => ({ range: [0, Math.max(0.05, binding.duration())] }),
    });
    // x is the voice itself: no x-range boxes / x는 보이스 자체: x 범위 칸 없음
    for (const n of w.root.querySelectorAll('input[data-help="env.xrange"]')) { n.hidden = true; if (n.nextElementSibling?.textContent === '…') n.nextElementSibling.hidden = true; }
    if (key === 'depthEnv') for (const n of w.root.querySelectorAll('button[data-help="env.range"]')) n.hidden = true; // depth: linear only / 깊이는 선형만
    syncers.push(w.sync);
    root._tremWins.push(w);
    wide.push(el('div', { class: 'rounded-lg border border-fuchsia-900/50 bg-slate-950/50 p-1.5', 'data-help': 'trem.env' }, [w.root]));
  };
  /** A slider that an envelope can replace: dimmed and locked while it is on. / 엔벨로프가 대신하면 잠기는 슬라이더 */
  const withEnv = (node, key) => {
    if (!feat.sweep) return node;
    const inputs = [...node.querySelectorAll('input')];
    syncers.push(() => { const mv = !!cfg()[key]?.on; for (const n of inputs) n.disabled = mv; node.classList.toggle('opacity-60', mv); node.title = mv ? t('trem.envMoving') : ''; });
    node.classList.add('flex-1', 'min-w-0');
    // ×15: the rate (Hz or per beat), the depth in dB (up to its 60 dB limit; the amp depth is 0 … 1 by nature)
    // ×15: 속도, dB 깊이 (60 dB 한계까지; 진폭 깊이는 본래 0 … 1)
    const wKey = key === 'rateEnv' ? 'rate' : c0.depthUnit === 'db' ? 'depth' : null;
    const wide = wKey ? wideCheckbox({ get: () => isWide(cfg(), wKey), toggle: () => { binding.edit((c) => { toggleWide(c, wKey); }); commitGesture(); }, push: (fn) => syncers.push(fn), dataset: { tremWide: wKey } }) : null;
    return el('div', { class: 'flex items-end gap-2 min-w-0' }, [node, envBox(key), wide].filter(Boolean));
  };
  /** Slider limits that follow the ×15 flag. / ×15 플래그를 따르는 슬라이더 한계 */
  const wideRange = (node, lim) => { syncers.unshift(() => applySliderLimits(node, lim())); return node; };
  const rateLim = () => (isWide(cfg(), 'rate') ? tremoloRateLimits(cfg()) : TREMOLO_RATE_SLIDER);
  rows.push(select('trem.shape', 'shape', TREMOLO_SHAPES.map((s) => ({ value: s, label: t(`trem.shape.${s}`) })), 'trem.shape'));
  // Rate unit: Hz, or tempo-synced (cycles per beat at a BPM) / 속도 단위: Hz 또는 템포 동기
  const unitToggle = (u) => toggle(`trem.rateUnit.${u}`, () => cfg().rateUnit === u, () => { set({ rateUnit: u }); commitGesture(); });
  rows.push(el('div', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300', 'data-help': 'trem.rateUnit' }, [t('trem.rateUnit'), el('div', { class: 'flex gap-1' }, [unitToggle('hz'), unitToggle('beat')])]));
  const beat = c0.rateUnit === 'beat';
  if (beat) {
    rows.push(range('trem.bpm', 'bpm', 20, 300, 1, 'trem.bpm'));
    // Common divisions = cycles per beat; anything else shows as Custom / 흔한 음표 단위 = 박당 주기
    const DIVS = [[0.5, 'half'], [1, 'quarter'], [2, 'eighth'], [3, 'eighthT'], [4, 'sixteenth'], [6, 'sixteenthT'], [8, 'thirtySecond']];
    const sel = el('select', { class: 'bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px]', on: { change: (e) => {
      if (e.target.value === '') return;
      const v = Number(e.target.value);
      set({ rate: v, rateEnd: v });
      commitGesture();
    } } }, [...DIVS.map(([v, k]) => el('option', { value: String(v), text: t(`trem.div.${k}`) })), el('option', { value: '', text: t('trem.div.custom') })]);
    syncers.push(() => { const c = cfg(); const hit = DIVS.find(([v]) => v === c.rate && v === c.rateEnd); syncValue(sel, hit ? String(hit[0]) : ''); });
    rows.push(el('label', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300', 'data-help': 'trem.division' }, [t('trem.division'), sel]));
  }
  rows.push(withEnv(wideRange(range(beat ? 'trem.rateBeat' : 'trem.rate', 'rate', 0.05, 20, 0.05, 'trem.rate'), rateLim), 'rateEnv'));
  // a drawn rate replaces the sweep: End rate and its easing are not shown then / 그린 속도가 스윕을 대신함
  const sweepShown = feat.sweep && !c0.rateEnv?.on;
  if (sweepShown) rows.push(wideRange(range(beat ? 'trem.rateEndBeat' : 'trem.rateEnd', 'rateEnd', 0.05, 20, 0.05, 'trem.rateEnd'), rateLim));
  if (sweepShown) {
    // 'linear' + the shared function list; an engine that cannot be used stays in the list, switched off, with the reason
    // 직선 + 공용 함수 목록; 쓸 수 없는 엔진은 사유와 함께 꺼진 채 목록에 남음
    const sel = el('select', { class: 'bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px] min-w-0 max-w-[60%]', on: { change: (e) => { set({ rateEngine: e.target.value }); commitGesture(); } } }, [
      el('option', { value: 'linear', text: t('trem.ease.linear') }),
      ...slotEngines('tremolo.rate').map((e) => {
        const o = el('option', { value: e.id, text: e.ok ? getEngineLabel(e.id) : `${getEngineLabel(e.id)} — ${t(e.reasonKey)}` });
        if (!e.ok) o.disabled = true;
        return o;
      }),
    ]);
    syncers.push(() => syncValue(sel, cfg().rateEngine));
    rows.push(el('label', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300 min-w-0', 'data-help': 'trem.rateEngine' }, [t('trem.rateEngine'), sel]));
  }

  // Depth: amp 0 … 1 or dB 0 … 60 / 깊이: 진폭 또는 dB
  const unitBtn = (u) => toggle(`trem.unit.${u}`, () => cfg().depthUnit === u, () => { set({ depthUnit: u }); commitGesture(); });
  rows.push(el('div', { class: 'flex flex-col gap-1', 'data-help': 'trem.depth' }, [
    el('div', { class: 'flex items-center justify-between gap-2 text-[11px] text-slate-300' }, [t('trem.depth'), el('div', { class: 'flex gap-1' }, [unitBtn('amp'), unitBtn('db')])]),
    withEnv(c0.depthUnit === 'db' ? wideRange(range('trem.depthDb', 'depthDb', 0, 36, 0.5, 'trem.depth'), () => wideLimits(TREMOLO_DB_SLIDER[0], TREMOLO_DB_SLIDER[1], isWide(cfg(), 'depth'), [0, TREMOLO_DB_MAX])) : range('trem.depthAmp', 'depth', 0, 1, 0.01, 'trem.depth'), 'depthEnv'),
  ]));
  if (feat.sweep) { envWindow('rateEnv'); envWindow('depthEnv'); }
  if (feat.fade) rows.push(range('trem.fadeIn', 'fadeIn', 0, 10, 0.05, 'trem.fadeIn'));
  rows.push(range('trem.phase', 'phase', 0, 1, 0.01, 'trem.phase'));
  if (feat.sync) rows.push(select('trem.sync', 'sync', TREMOLO_SYNCS.map((s) => ({ value: s, label: t(`trem.sync.${s}`) })), 'trem.sync'));
  if (c0.shape === 'square' || c0.shape === 'saw') rows.push(range('trem.smooth', 'smooth', 0, 1, 0.01, 'trem.smooth'));
  if (c0.shape === 'random') rows.push(range('trem.seed', 'seed', 0, 999, 1, 'trem.seed'));
  if (c0.shape === 'formula') {
    const inp = el('input', { type: 'text', spellcheck: 'false', class: 'w-full px-1.5 py-1 rounded bg-slate-900 border border-slate-700 font-mono text-[11px]', on: {
      keydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); },
      change: (e) => { set({ formula: e.target.value }); commitGesture(); },
    } });
    syncers.push(() => syncValue(inp, cfg().formula));
    rows.push(el('label', { class: 'flex flex-col gap-1 text-[11px] text-slate-300 sm:col-span-2', 'data-help': 'trem.formula' }, [t('trem.formula'), inp]));
  }

  const canvas = el('canvas', { class: 'w-full h-full block' });
  const draw = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const c = cfg();
    const dur = Math.max(0.05, binding.duration());
    const pad = 4;
    const Y = (g) => pad + (1 - g) * (h - 2 * pad);
    const X = (i, n) => pad + (i / (n - 1)) * (w - 2 * pad);
    const n = Math.max(120, Math.min(1200, Math.round(w)));
    ctx.strokeStyle = 'rgba(147,155,168,0.18)';
    ctx.lineWidth = 1;
    for (const g of [0, 0.5, 1]) { ctx.beginPath(); ctx.moveTo(pad, Y(g)); ctx.lineTo(w - pad, Y(g)); ctx.stroke(); }
    const tr = sampleTremoloPreview(c, dur, n);
    const env = binding.envelope?.();
    if (env) {
      ctx.strokeStyle = 'rgba(52,211,153,0.45)';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < n; i++) { const x = X(i, n); const y = Y(env(i / (n - 1))); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = isTremoloOn(c) ? '#f472b6' : 'rgba(147,155,168,0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const g = tr[i] * (env ? env(i / (n - 1)) : 1);
      const x = X(i, n);
      if (i) ctx.lineTo(x, Y(g)); else ctx.moveTo(x, Y(g));
    }
    ctx.stroke();
  };

  const onBtn = toggle('trem.toggle', () => cfg().on, () => { set({ on: !cfg().on }); commitGesture(); });
  onBtn.dataset.help = 'trem.toggle';
  root.replaceChildren(
    el('div', { class: 'flex items-center justify-between gap-2' }, [
      el('div', { class: 'flex items-center gap-2' }, [el('span', { class: 'text-xs font-bold text-pink-400', text: t('trem.title') }), onBtn]),
      el('span', { class: 'text-[10px] text-slate-500 hidden sm:block', text: t(binding.hintKey || 'trem.hint') }),
    ]),
    el('div', { class: 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2' }, rows),
    ...wide,
    el('div', { class: 'w-full h-[64px] rounded-lg overflow-hidden border border-slate-800 bg-slate-950', 'data-help': 'trem.preview' }, [canvas]),
  );
  return {
    sync() { syncers.forEach((fn) => fn()); draw(); },
  };
}

/**
 * Keyed host around `mountTremolo`: rebuilds only when the layout-relevant settings change
 * (language, shape, depth unit) and otherwise just syncs values. Any studio can use it.
 * 레이아웃에 영향을 주는 설정(언어·파형·깊이 단위)이 바뀔 때만 다시 만들고, 아니면 값만 동기화.
 * @returns {{ sync: () => void }}
 */
export function createTremoloHost(root, binding) {
  let mounted = null;
  let key = '';
  return {
    sync() {
      const c = normalizeTremolo(binding.get());
      const k = `${getLang()}|${c.shape}|${c.depthUnit}|${c.rateUnit}|${c.rateEnv?.on ? 1 : 0}|${c.depthEnv?.on ? 1 : 0}`;
      if (!mounted || k !== key) {
        key = k;
        mounted = mountTremolo(root, binding);
      }
      mounted.sync();
    },
  };
}

// --------------------------------------------------------------------------
// Glissando Studio binding / 글리산도 스튜디오 연결
// --------------------------------------------------------------------------

let host = null;

/** Render the Glissando tremolo rack for the active voice. / 활성 보이스의 트레몰로 랙 갱신 */
export function renderTremoloPanel() {
  const root = $('tremoloMount');
  if (!root) return;
  const v = getActiveVoice();
  root.classList.toggle('hidden', !v);
  if (!v) return;
  if (!host) {
    const active = () => getActiveVoice();
    host = createTremoloHost(root, {
      get: () => active()?.tremolo,
      // Group Apply: updateVoices targets every selected voice; each one is normalized first so a
      // voice without a tremolo block still receives the edit. / 그룹 적용 시 선택 보이스 모두에 반영
      edit: (fn, k) => updateVoices((voice) => { voice.tremolo = normalizeTremolo(voice.tremolo); fn(voice.tremolo); voice.tremolo = normalizeTremolo(voice.tremolo); }, { coalesceKey: k, scope: SCOPE }),
      duration: () => active()?.duration ?? 1,
      envelope: () => {
        const av = active();
        return av ? (u) => evaluateVoiceGainAtNormT(av, u) : null;
      },
    });
    // Studio-wide per-voice tremolo / vibrato (randomized per voice), stored in the Glissando params
    // 스튜디오 전체 보이스별 트레몰로·비브라토 (보이스마다 랜덤), 글리산도 파라미터에 저장
    vmodRack = createVoiceModRack({
      studio: 'glissando',
      get: () => StudioRegistry.getParams('glissando'),
      edit: (fn, { coalesceKey } = {}) => { const d = StudioRegistry.getParams('glissando'); fn(d); StudioRegistry.setParams('glissando', { voiceMod: d.voiceMod }, { coalesceKey }); },
    });
    vmodRack.root.classList.add('mt-1');
    root.after(vmodRack.root);
  }
  host.sync();
  vmodRack?.sync();
}
let vmodRack = null;

// --------------------------------------------------------------------------
// Region tremolo (Select tool) / 구간 트레몰로
// --------------------------------------------------------------------------

// The region panel (panels.js) asks for this block; registered here to keep panels.js free of a
// circular import. / 구간 패널이 요청하는 블록 — 순환 import를 피하려고 여기서 등록
setRegionTremoloBuilder(({ getR, editR, syncers }) => {
  const section = el('div', { class: 'flex flex-col gap-2 rounded-lg border border-pink-500/30 bg-pink-500/5 p-2' });
  const host = createTremoloHost(section, {
    get: () => getR()?.tremolo,
    edit: (fn, k) => editR((x) => { x.tremolo = normalizeTremolo(x.tremolo); fn(x.tremolo); x.tremolo = normalizeTremolo(x.tremolo); }, k),
    duration: () => {
      const vv = getActiveVoice();
      const x = getR();
      return vv && x ? Math.max(0.05, (x.t1 - x.t0) * vv.duration) : 1;
    },
    envelope: () => null,
    hintKey: 'trem.hintRegion',
  });
  syncers.push(() => host.sync());
  return section;
});
