/**
 * Flexatone — ui/output-panel.js
 * UI tier: output-stage strip under the header (visible in every studio).
 * UI 계층: 헤더 아래 출력 단계 스트립 (모든 스튜디오 공통).
 *
 *   [Output] [Amp | dB | Sone Lock] [fader ──●──] [−6.0 dB] [Taper A|B] [dB min] [τ ms]
 *     (Sone mode: slider + box = Loudness-Lock target in sone, log scale; taper hidden)
 *   [Peak/RMS meter, dB-linear ticks] [Loudness 3.2 sone · 56.8 phon] [Analyzer] [Bands ▾]
 *   Bands panel: 24 Bark bars (specific loudness) + excitation line + dashed masking threshold
 *   + Total Sone history + calibration.
 *   [EQ ON|OFF] [▾] → EQ panel (same body host): response curve 20 Hz–20 kHz / ±18 dB over the live
 *   spectrum, five draggable band handles (wheel on Mid = Q, double-click = reset band) + number boxes.
 * Every number input works with ui/number-scrub.js; every control has data-help.
 * Imports: core/*, modules/*, audio/output-bus.js.
 */

import { t, I18N } from '../core/i18n.js';

Object.assign(I18N.en, { 'out.foldTip': 'Double-click the line to fold / unfold the output controls' });
Object.assign(I18N.ko, { 'out.foldTip': '줄을 더블클릭하면 출력 컨트롤이 접히고 열립니다' });
import { appState, setPref, normalizeOutputConfig } from '../core/state.js';
import { clamp } from '../core/math-utils.js';
import { createDbTaper } from '../core/units.js';
import { faderDb, faderNormForDb, formatDb, soneToPhonValue, ampDb } from '../modules/output-stage.js';
import { applyOutputConfig, onLoudnessFrame, getLoudnessFrame, getLoudnessStatus, getLockDb, getLimiterReductionDb, getMasterTap } from '../audio/output-bus.js';
import { eqResponseDb, EQ_BAND_KEYS } from '../modules/output-eq.js';

const BAND_EDGES = [0, 100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270, 1480, 1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400, 7700, 9500, 12000, 15500];
const HISTORY = 240; // ~8 s at 30 fps

let ui = null;
let lastCfg = null;
let expanded = false;
let eqOpen = false;
let frameDirty = true;
let peakHold = 0;
let peakHoldT = 0;
let rafId = 0;
const soneHist = new Float32Array(HISTORY);
let histPos = 0;

const cls = {
  btn: 'px-1.5 py-0.5 rounded text-[10px] font-medium transition',
  seg: 'flex items-center rounded-md bg-slate-950 border border-slate-800 p-0.5',
  num: 'w-12 px-1 py-0.5 rounded bg-slate-900 border border-slate-700 text-right font-mono text-[10px]',
  lbl: 'text-[10px] text-slate-400 whitespace-nowrap',
};

function el(tag, props = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else if (k === 'data') for (const [dk, dv] of Object.entries(v)) n.dataset[dk] = dv;
    else n.setAttribute(k, v);
  }
  for (const c of kids) if (c) n.append(c);
  return n;
}

const cfg = () => normalizeOutputConfig(appState.output);

// Sone target slider: log scale 0.1 … 200 sone / 목표 Sone 슬라이더 (로그 스케일)
const TARGET_MIN = 0.1;
const TARGET_MAX = 200;
const TARGET_DEFAULT = 8;
const targetToNorm = (s) => Math.log(clamp(s, TARGET_MIN, TARGET_MAX) / TARGET_MIN) / Math.log(TARGET_MAX / TARGET_MIN);
const normToTarget = (n) => TARGET_MIN * Math.pow(TARGET_MAX / TARGET_MIN, clamp(n, 0, 1));
const roundTarget = (s) => Math.round(s * 100) / 100;

function setOutput(patch) {
  const next = normalizeOutputConfig({ ...cfg(), ...patch });
  setPref('output', next, ['output']);
  applyOutputConfig(next);
}

function segBtn(text, onClick, help) {
  return el('button', { class: cls.btn, type: 'button', text, data: { help }, on: { click: onClick } });
}

function paintSeg(btn, on, color = 'sky') {
  btn.classList.toggle(`bg-${color}-600`, on);
  btn.classList.toggle('text-white', on);
  btn.classList.toggle('text-slate-400', !on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function numInput(min, max, step, help, onChange) {
  return el('input', { type: 'number', min, max, step, class: cls.num, data: { help }, on: { change: (e) => onChange(Number(e.target.value)) } });
}

function sync(input, value) {
  if (document.activeElement === input || input.dataset.scrubbing) return;
  const s = String(value);
  if (input.value !== s) input.value = s;
}

/** Build the strip once. / 스트립 생성 */
export function initOutputPanel() {
  const host = document.getElementById('outputStrip');
  if (!host || ui) return;
  const u = {};
  u.title = el('span', { class: 'text-[10px] font-bold uppercase tracking-wider text-sky-300' });
  u.modeAmp = segBtn('Amp', () => setOutput({ mode: 'amp' }), 'out.amp');
  u.modeDb = segBtn('dB', () => setOutput({ mode: 'db' }), 'out.fader');
  u.modeSone = segBtn('Sone', () => setOutput({ mode: 'sone' }), 'out.lock');
  u.fader = el('input', {
    type: 'range', min: 0, max: 1, step: 0.001, class: 'w-28 sm:w-36 accent-sky-500', 'aria-label': 'Output fader', data: { help: 'out.fader', noScrub: '', noReset: '' }, // keeps its own double-click (unit-aware) / 자체 더블클릭 유지
    on: {
      input: (e) => {
        const m = cfg().mode;
        const v = Number(e.target.value);
        setOutput(m === 'amp' ? { ampLevel: v } : m === 'sone' ? { soneTarget: roundTarget(normToTarget(v)) } : { faderNorm: v });
      },
      dblclick: () => {
        const m = cfg().mode;
        setOutput(m === 'amp' ? { ampLevel: 1 } : m === 'sone' ? { soneTarget: TARGET_DEFAULT } : { faderNorm: faderNormForDb(cfg(), 0) });
      },
    },
  });
  u.dbIn = el('input', {
    type: 'number', min: -120, max: 12, step: 0.1, class: `${cls.num} w-14`, data: { help: 'out.fader' },
    on: {
      change: (e) => {
        const v = e.target.value.trim();
        if (cfg().mode === 'amp') setOutput({ ampLevel: v === '' ? 0 : clamp(Number(v) || 0, 0, 1) });
        else if (cfg().mode === 'sone') setOutput({ soneTarget: v === '' ? TARGET_DEFAULT : clamp(Number(v) || TARGET_DEFAULT, TARGET_MIN, TARGET_MAX) });
        else setOutput({ faderNorm: v === '' || /inf/i.test(v) ? 0 : faderNormForDb(cfg(), Number(v)) });
      },
    },
  });
  u.dbUnit = el('span', { class: `${cls.lbl} min-w-[16px]`, text: 'dB' });
  u.taperA = segBtn('A', () => setOutput({ taper: 'linear' }), 'out.taper');
  u.taperB = segBtn('B', () => setOutput({ taper: 'daw' }), 'out.taper');
  u.dbMinLbl = el('span', { class: cls.lbl });
  u.dbMin = numInput(-120, -12, 1, 'out.taper', (v) => setOutput({ dbMin: v }));
  u.smoothLbl = el('span', { class: cls.lbl });
  u.smooth = numInput(5, 10, 0.5, 'out.fader', (v) => setOutput({ smoothMs: v }));
  u.meter = el('canvas', { class: 'w-40 sm:w-52 h-[22px] rounded border border-slate-800 bg-slate-950 block', data: { help: 'out.meter' } });
  u.soneLbl = el('span', { class: cls.lbl });
  u.soneVal = el('span', { class: 'min-w-[150px] text-[11px] font-mono tabular-nums text-amber-300 whitespace-nowrap', data: { help: 'out.sone' } });
  u.analyzer = el('button', { class: `${cls.btn} bg-slate-800 border border-slate-700 text-slate-200`, type: 'button', data: { help: 'out.sone' }, on: { click: () => setOutput({ analyzer: !cfg().analyzer }) } });
  u.expand = el('button', { class: `${cls.btn} bg-slate-800 border border-slate-700 text-slate-200`, type: 'button', data: { help: 'out.sone' }, on: { click: () => { expanded = !expanded; frameDirty = true; renderOutputPanel(new Set(['output'])); } } });

  u.bands = el('canvas', { class: 'w-full h-[150px] rounded border border-slate-800 bg-slate-950 block', data: { help: 'out.sone' } });
  u.calibLbl = el('span', { class: cls.lbl });
  u.calib = numInput(60, 130, 1, 'out.calib', (v) => setOutput({ fullScaleDbSpl: v }));
  u.calibUnit = el('span', { class: cls.lbl });
  u.legend = el('span', { class: 'text-[10px] text-slate-500' });
  u.lockInfo = el('span', { class: 'text-[10px] font-mono text-sky-300' });
  u.limiter = el('button', { class: `${cls.btn} bg-slate-800 border border-slate-700 text-slate-200`, type: 'button', 'aria-pressed': 'false', data: { help: 'out.limiter' }, on: { click: () => setOutput({ limiter: !cfg().limiter }) } });
  u.limGr = el('span', { class: 'min-w-[44px] text-[10px] font-mono tabular-nums text-rose-300', data: { help: 'out.limiter' } });
  u.limCeil = numInput(-12, 0, 0.5, 'out.limiter', (v) => setOutput({ limiterCeilDb: v }));
  u.limCeilLbl = el('span', { class: cls.lbl });
  u.limCeilWrap = el('span', { class: 'flex items-center gap-1' }, [u.limCeilLbl, u.limCeil]);
  u.eqBtn = el('button', { class: `${cls.btn} bg-slate-800 border border-slate-700 text-slate-200`, type: 'button', 'aria-pressed': 'false', data: { help: 'out.eq' }, on: { click: () => setEq({ on: !cfg().eq.on }) } });
  u.eqOpenBtn = el('button', { class: `${cls.btn} bg-slate-800 border border-slate-700 text-slate-200`, type: 'button', data: { help: 'out.eq' }, on: { click: () => { eqOpen = !eqOpen; renderOutputPanel(new Set(['output'])); } } });
  buildEqPanel(u);
  u.panel = el('div', { class: 'hidden mt-1.5 flex flex-col gap-1' }, [
    u.bands,
    el('div', { class: 'flex flex-wrap items-center gap-2' }, [el('span', { class: 'flex items-center gap-1' }, [u.calibLbl, u.calib, u.calibUnit]), u.lockInfo, u.legend]),
  ]);

  const row = el('div', { class: 'flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1 rounded-lg bg-slate-950/70 border border-slate-800' }, [
    u.title,
    el('div', { class: cls.seg }, [u.modeAmp, u.modeDb, u.modeSone]),
    u.fader,
    el('span', { class: 'flex items-center gap-0.5' }, [u.dbIn, u.dbUnit]),
    (u.taperSeg = el('div', { class: cls.seg, title: '' }, [u.taperA, u.taperB])),
    el('span', { class: 'flex items-center gap-1' }, [u.dbMinLbl, u.dbMin]),
    el('span', { class: 'flex items-center gap-1' }, [u.smoothLbl, u.smooth]),
    u.meter,
    el('span', { class: 'flex items-center gap-1' }, [u.soneLbl, u.soneVal]),
    u.analyzer,
    u.expand,
    el('span', { class: 'flex items-center gap-0.5' }, [u.eqBtn, u.eqOpenBtn]),
    u.limCeilWrap,
    u.limGr,
    u.limiter,
  ]);
  host.append(row);
  // Double-click the line (not a control) folds it to the title and the meter; remembered in this browser
  // 줄(컨트롤 아닌 곳)을 더블클릭하면 제목과 미터만 남기고 접힘 (이 브라우저에 기억)
  const FOLD_KEY = 'flexatone.outFolded.v1';
  try { host.classList.toggle('fx-out-folded', globalThis.localStorage?.getItem(FOLD_KEY) === '1'); } catch { /* private mode */ }
  row.title = t('out.foldTip');
  row.addEventListener('dblclick', (e) => {
    if (e.target.closest('input, button, select, textarea')) return;
    const on = !host.classList.contains('fx-out-folded');
    host.classList.toggle('fx-out-folded', on);
    try { globalThis.localStorage?.setItem(FOLD_KEY, on ? '1' : '0'); } catch { /* session only */ }
    globalThis.dispatchEvent(new Event('resize'));
  });
  // The band view lives in the page body so the sticky header stays compact. / 대역 뷰는 본문에
  const bandsHost = document.getElementById('outputBandsHost');
  if (bandsHost) {
    u.panel.className = 'hidden flex flex-col gap-1 bg-slate-900/90 border border-slate-800 rounded-xl p-2';
    u.eqPanel.className = 'hidden flex flex-col gap-1 bg-slate-900/90 border border-slate-800 rounded-xl p-2';
    bandsHost.append(u.panel, u.eqPanel);
    bandsHost.classList.add('flex', 'flex-col', 'gap-1.5');
    u.bandsHost = bandsHost;
  } else host.append(u.panel, u.eqPanel);
  ui = u;
  onLoudnessFrame((f) => {
    soneHist[histPos] = f.totalSone;
    histPos = (histPos + 1) % HISTORY;
    frameDirty = true;
  });
  applyOutputConfig();
  renderOutputPanel(new Set(['all']));
  const loop = () => {
    rafId = requestAnimationFrame(loop);
    if (!document.hidden) {
      drawMeters();
      if (eqOpen) drawEq();
    }
  };
  rafId = requestAnimationFrame(loop);
}

/** Sync controls with appState.output (and push config changes to the audio graph). */
export function renderOutputPanel(scopes) {
  if (!ui) return;
  const c = cfg();
  if (appState.output !== lastCfg) {
    if (lastCfg) applyOutputConfig(c); // e.g. project load / 불러오기 등 외부 변경
    lastCfg = appState.output;
  }
  if (!(scopes.has('all') || scopes.has('lang') || scopes.has('output') || scopes.has('view'))) return;
  ui.title.textContent = t('out.title');
  ui.modeSone.textContent = t('out.mode.sone');
  ui.modeAmp.textContent = t('out.mode.amp');
  paintSeg(ui.modeAmp, c.mode === 'amp', 'violet');
  paintSeg(ui.modeDb, c.mode === 'db');
  paintSeg(ui.modeSone, c.mode === 'sone', 'amber');
  paintSeg(ui.taperA, c.taper === 'linear', 'emerald');
  paintSeg(ui.taperB, c.taper === 'daw', 'emerald');
  ui.taperA.title = ui.taperB.title = t('out.taper.title');
  ui.fader.disabled = false;
  ui.fader.classList.remove('opacity-40');
  ui.fader.setAttribute('aria-label', c.mode === 'sone' ? 'Sone target' : 'Output fader');
  const isAmp = c.mode === 'amp';
  ui.fader.dataset.help = isAmp ? 'out.amp' : c.mode === 'sone' ? 'out.lock' : 'out.fader';
  ui.dbIn.dataset.help = ui.fader.dataset.help;
  ui.taperSeg.classList.toggle('hidden', isAmp || c.mode === 'sone');
  if (isAmp) {
    // Amp: fader = amplitude, box = amplitude, label = its dB equivalent / 진폭 모드
    ui.dbIn.min = '0';
    ui.dbIn.max = '1';
    ui.dbIn.step = '0.01';
    ui.dbIn.placeholder = '0';
    sync(ui.fader, c.ampLevel);
    sync(ui.dbIn, Math.round(c.ampLevel * 1000) / 1000);
    ui.dbUnit.textContent = `× (${formatDb(ampDb(c.ampLevel))} dB)`;
  } else if (c.mode === 'sone') {
    // Sone: slider = Loudness-Lock target (log), box = target in sone / Sone 모드: 목표 슬라이더
    ui.dbIn.min = String(TARGET_MIN);
    ui.dbIn.max = String(TARGET_MAX);
    ui.dbIn.step = '0.1';
    ui.dbIn.placeholder = String(TARGET_DEFAULT);
    ui.dbUnit.textContent = `sone ${t('out.target')}`;
    sync(ui.fader, targetToNorm(c.soneTarget));
    sync(ui.dbIn, roundTarget(c.soneTarget));
  } else {
    ui.dbIn.min = '-120';
    ui.dbIn.max = '12';
    ui.dbIn.step = '0.1';
    ui.dbIn.placeholder = '−∞';
    ui.dbUnit.textContent = 'dB';
    if (c.mode === 'db') {
      sync(ui.fader, c.faderNorm);
      const d = faderDb(c);
      sync(ui.dbIn, Number.isFinite(d) ? Math.round(d * 10) / 10 : '');
    }
  }
  ui.dbIn.disabled = false;
  ui.dbMinLbl.textContent = t('out.dbMin');
  sync(ui.dbMin, c.dbMin);
  ui.smoothLbl.textContent = t('out.smooth');
  sync(ui.smooth, c.smoothMs);
  ui.soneLbl.textContent = t('out.sone');
  ui.limiter.textContent = `${t('out.limiter')} ${c.limiter ? 'ON' : 'OFF'}`;
  ui.limiter.setAttribute('aria-pressed', c.limiter ? 'true' : 'false');
  ui.limiter.classList.toggle('bg-rose-600', c.limiter);
  ui.limiter.classList.toggle('text-white', c.limiter);
  ui.limCeilLbl.textContent = t('out.limiterCeil');
  sync(ui.limCeil, c.limiterCeilDb);
  ui.limCeilWrap.classList.toggle('hidden', !c.limiter);
  ui.analyzer.textContent = `${t('out.analyzer')} ${c.analyzer ? 'ON' : 'OFF'}`;
  ui.analyzer.classList.toggle('text-emerald-300', c.analyzer);
  ui.expand.textContent = `${t('out.expand')} ${expanded ? '▴' : '▾'}`;
  ui.panel.classList.toggle('hidden', !expanded);
  ui.bandsHost?.classList.toggle('hidden', !expanded && !eqOpen);
  ui.eqBtn.textContent = `${t('out.eq')} ${c.eq.on ? 'ON' : 'OFF'}`;
  ui.eqBtn.setAttribute('aria-pressed', c.eq.on ? 'true' : 'false');
  ui.eqBtn.classList.toggle('bg-teal-600', c.eq.on);
  ui.eqBtn.classList.toggle('text-white', c.eq.on);
  ui.eqOpenBtn.textContent = eqOpen ? '▴' : '▾';
  ui.eqOpenBtn.title = t('out.eq.open');
  ui.eqPanel.classList.toggle('hidden', !eqOpen);
  renderEqControls(c.eq);
  ui.calibLbl.textContent = t('out.calib');
  ui.calibUnit.textContent = t('out.calibUnit');
  sync(ui.calib, c.fullScaleDbSpl);
  ui.legend.textContent = t('out.legend');
  frameDirty = true;
}

/** The band-view canvas (a monitor the studio video can record), or null. / 대역 뷰 캔버스 */
export function outputBandsCanvas() {
  return ui?.bands || null;
}

/**
 * Video render: start with an empty Sone history (as live playback from silence) / draw now, without
 * waiting for the next animation frame. / 동영상 렌더: 기록 비우기 · 지금 그리기
 */
export function resetOutputHistory() {
  soneHist.fill(0);
  histPos = 0;
  peakHold = 0;
  frameDirty = true;
}
export function drawOutputMetersNow() {
  frameDirty = true;
  drawMeters();
}

function sizeCanvas(cv) {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = Math.max(10, cv.clientWidth);
  const h = Math.max(10, cv.clientHeight);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}

function drawMeters() {
  if (!ui || !frameDirty) return;
  frameDirty = false;
  const c = cfg();
  const f = getLoudnessFrame();
  const status = getLoudnessStatus();
  // ---- level meter (always dB-linear: −60 … 0 equally spaced) / 레벨 미터
  const meterTaper = createDbTaper({ dbMin: c.dbMin, dbMax: 0, mode: 'linear' });
  const { g, w, h } = sizeCanvas(ui.meter);
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b0d11';
  g.fillRect(0, 0, w, h);
  const peak = f ? f.peak : 0;
  const rms = f ? f.rms : 0;
  const now = performance.now();
  if (peak >= peakHold || now - peakHoldT > 1500) {
    peakHold = peak;
    peakHoldT = now;
  }
  const xp = meterTaper.meterNorm(peak) * w;
  const xr = meterTaper.meterNorm(rms) * w;
  const grad = g.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, '#059669');
  grad.addColorStop(0.75, '#84cc16');
  grad.addColorStop(0.9, '#f59e0b');
  grad.addColorStop(1, '#ef4444');
  g.fillStyle = grad;
  g.globalAlpha = 0.45;
  g.fillRect(0, 3, xp, h - 12);
  g.globalAlpha = 1;
  g.fillRect(0, 6, xr, h - 18);
  const xh = meterTaper.meterNorm(peakHold) * w;
  if (xh > 0) {
    g.fillStyle = peakHold >= 1 ? '#ef4444' : '#d6dae1';
    g.fillRect(Math.min(w - 2, xh), 2, 2, h - 10);
  }
  g.fillStyle = '#6b7482';
  g.font = '8px ui-monospace, monospace';
  g.textBaseline = 'bottom';
  for (const tk of meterTaper.meterTicks(15)) {
    const x = tk.x * w;
    g.fillRect(Math.round(x), h - 8, 1, 3);
    g.textAlign = tk.x <= 0 ? 'left' : tk.x >= 1 ? 'right' : 'center';
    g.fillText(String(Math.round(tk.db)), x, h);
  }
  // ---- limiter gain reduction / 리미터 게인 감소
  const gr = getLimiterReductionDb();
  ui.limGr.textContent = c.limiter ? `${gr < -0.05 ? gr.toFixed(1) : '0.0'} dB` : '';
  // ---- Sone readout / Sone 수치
  if (f) {
    const ph = soneToPhonValue(f.totalSone);
    ui.soneVal.textContent = `${f.totalSone.toFixed(2)} sone · ${Number.isFinite(ph) && f.totalSone > 0.01 ? ph.toFixed(1) : '—'} phon`;
  } else {
    ui.soneVal.textContent = t(`out.status.${status === 'ready' ? 'idle' : status}`);
  }
  if (c.mode === 'sone') {
    const lockDb = getLockDb();
    ui.lockInfo.textContent = `${t('out.lockGain')}: ${formatDb(lockDb)} dB`;
  } else ui.lockInfo.textContent = '';
  if (expanded) drawBands(f, c);
}

function drawBands(f, c) {
  const { g, w, h } = sizeCanvas(ui.bands);
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#0b0d11';
  g.fillRect(0, 0, w, h);
  const padL = 30;
  const padR = 96;
  const padB = 14;
  const plotW = w - padL - padR;
  const plotH = h - padB - 6;
  const B = 24;
  const bw = plotW / B;
  const dbLo = 0;
  const dbHi = 110;
  const yDb = (db) => 6 + plotH * (1 - clamp((db - dbLo) / (dbHi - dbLo), 0, 1));
  g.font = '9px ui-monospace, monospace';
  g.fillStyle = '#4a5361';
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  for (let db = 0; db <= dbHi; db += 20) {
    const y = yDb(db);
    g.fillRect(padL, y, plotW, 1);
    g.fillText(String(db), padL - 3, y);
  }
  g.textAlign = 'center';
  g.textBaseline = 'bottom';
  for (let b = 0; b < B; b += 3) {
    const fc = (BAND_EDGES[b] + BAND_EDGES[b + 1]) / 2;
    g.fillText(fc >= 1000 ? `${(fc / 1000).toFixed(1)}k` : `${Math.round(fc)}`, padL + (b + 0.5) * bw, h);
  }
  if (f) {
    let maxSpec = 0.05;
    for (let b = 0; b < B; b++) maxSpec = Math.max(maxSpec, f.specific[b]);
    for (let b = 0; b < B; b++) {
      const hh = (f.specific[b] / maxSpec) * plotH;
      g.fillStyle = 'rgba(245, 158, 11, 0.55)';
      g.fillRect(padL + b * bw + 1, 6 + plotH - hh, bw - 2, hh);
    }
    const line = (arr, color, dash) => {
      g.strokeStyle = color;
      g.setLineDash(dash);
      g.lineWidth = 1.5;
      g.beginPath();
      for (let b = 0; b < B; b++) {
        const x = padL + (b + 0.5) * bw;
        const y = yDb(arr[b]);
        if (b === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.setLineDash([]);
    };
    line(f.excDb, '#38bdf8', []);
    line(f.maskDb, '#f472b6', [4, 3]);
  }
  // Total Sone history sparkline / Total Sone 기록
  const hx = w - padR + 8;
  const hw = padR - 12;
  g.strokeStyle = '#1e232b';
  g.strokeRect(hx, 6, hw, plotH);
  let maxS = Math.max(1, c.mode === 'sone' ? c.soneTarget * 1.5 : 0);
  for (let i = 0; i < HISTORY; i++) maxS = Math.max(maxS, soneHist[i]);
  g.strokeStyle = '#fbbf24';
  g.lineWidth = 1.2;
  g.beginPath();
  for (let i = 0; i < HISTORY; i++) {
    const v = soneHist[(histPos + i) % HISTORY];
    const x = hx + (i / (HISTORY - 1)) * hw;
    const y = 6 + plotH * (1 - v / maxS);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
  if (c.mode === 'sone') {
    g.strokeStyle = '#38bdf8';
    g.setLineDash([3, 3]);
    const y = 6 + plotH * (1 - c.soneTarget / maxS);
    g.beginPath();
    g.moveTo(hx, y);
    g.lineTo(hx + hw, y);
    g.stroke();
    g.setLineDash([]);
  }
  g.fillStyle = '#939ba8';
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.fillText(`${maxS.toFixed(1)} sone`, hx + 2, 7);
}


// ==========================================================================
// EQ panel / EQ 패널
// ==========================================================================

const EQ_F_MIN = 20;
const EQ_F_MAX = 20000;
const EQ_DB = 18;
const EQ_N = 240;
const eqFreqs = new Float32Array(EQ_N).map((_, i) => EQ_F_MIN * Math.pow(EQ_F_MAX / EQ_F_MIN, i / (EQ_N - 1)));
const eqCurve = new Float32Array(EQ_N);
let spec = null; // Float32Array for the master tap / 마스터 탭 스펙트럼
const EQ_COLORS = { lowCut: '#94a3b8', low: '#f59e0b', mid: '#2dd4bf', high: '#a78bfa', highCut: '#94a3b8' };
const isCut = (k) => k === 'lowCut' || k === 'highCut';
let eqDrag = null; // { key }
let eqHover = null;

function setEq(patch) {
  const e = cfg().eq;
  const next = { ...e };
  for (const [k, v] of Object.entries(patch)) next[k] = v && typeof v === 'object' ? { ...e[k], ...v } : v;
  setOutput({ eq: next });
}

const fToX = (f, w) => (Math.log(f / EQ_F_MIN) / Math.log(EQ_F_MAX / EQ_F_MIN)) * w;
const xToF = (x, w) => EQ_F_MIN * Math.pow(EQ_F_MAX / EQ_F_MIN, clamp(x / w, 0, 1));
const dbToY = (db, h) => h / 2 - (clamp(db, -EQ_DB - 6, EQ_DB + 6) / EQ_DB) * (h / 2 - 8);
const yToDb = (y, h) => -((y - h / 2) / (h / 2 - 8)) * EQ_DB;
const fmtHz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 1 : 2)}k` : `${Math.round(f)}`);

function bandPoint(e, k) {
  const b = e[k];
  return { f: b.f, db: isCut(k) ? 0 : b.g };
}

function buildEqPanel(u) {
  u.eqCanvas = el('canvas', { class: 'w-full h-[160px] rounded border border-slate-800 bg-slate-950 block touch-none cursor-crosshair', data: { help: 'out.eq' } });
  const cv = u.eqCanvas;
  const pick = (ev) => {
    const r = cv.getBoundingClientRect();
    const x = ev.clientX - r.left, y = ev.clientY - r.top;
    const e = cfg().eq;
    let best = null, bd = 14 * 14;
    for (const k of EQ_BAND_KEYS) {
      const p = bandPoint(e, k);
      const dx = fToX(p.f, r.width) - x, dy = dbToY(p.db, r.height) - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bd) { bd = d2; best = k; }
    }
    return { key: best, x, y, w: r.width, h: r.height };
  };
  const moveTo = (key, x, y, w, h) => {
    const f = Math.round(xToF(x, w));
    if (isCut(key)) setEq({ on: true, [key]: { on: true, f } });
    else setEq({ on: true, [key]: { f, g: Math.round(clamp(yToDb(y, h), -EQ_DB, EQ_DB) * 10) / 10 } });
  };
  cv.addEventListener('pointerdown', (ev) => {
    const p = pick(ev);
    if (!p.key) return;
    eqDrag = { key: p.key };
    cv.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  });
  cv.addEventListener('pointermove', (ev) => {
    if (eqDrag) {
      const r = cv.getBoundingClientRect();
      moveTo(eqDrag.key, ev.clientX - r.left, ev.clientY - r.top, r.width, r.height);
    } else {
      const k = pick(ev).key;
      if (k !== eqHover) { eqHover = k; cv.style.cursor = k ? 'grab' : 'crosshair'; }
    }
  });
  const end = () => { eqDrag = null; };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('dblclick', (ev) => {
    const k = pick(ev).key;
    if (!k) return;
    const d = normalizeOutputConfig({}).eq[k];
    setEq({ [k]: isCut(k) ? { on: false } : { g: 0, ...(k === 'mid' ? { q: d.q } : {}) } });
  });
  cv.addEventListener('wheel', (ev) => {
    const k = pick(ev).key;
    if (k !== 'mid') return;
    ev.preventDefault();
    const q = cfg().eq.mid.q * Math.pow(1.1, ev.deltaY < 0 ? 1 : -1);
    setEq({ mid: { q: Math.round(clamp(q, 0.3, 8) * 100) / 100 } });
  }, { passive: false });

  // number boxes per band / 밴드별 숫자 칸
  u.eqCtl = {};
  const box = (min, max, step, onChange) => numInput(min, max, step, 'out.eq', onChange);
  const group = [];
  for (const k of EQ_BAND_KEYS) {
    const c = { name: el('span', { class: 'text-[10px] font-semibold', style: `color:${EQ_COLORS[k]}` }) };
    if (isCut(k)) {
      c.on = el('button', { class: `${cls.btn} bg-slate-800 border border-slate-700 text-slate-200`, type: 'button', data: { help: 'out.eq' }, on: { click: () => setEq({ on: true, [k]: { on: !cfg().eq[k].on } }) } });
      c.f = box(k === 'lowCut' ? 20 : 1000, k === 'lowCut' ? 1000 : 20000, 1, (v) => setEq({ [k]: { f: v } }));
    } else {
      const fr = { low: [20, 2000], mid: [40, 16000], high: [500, 20000] }[k];
      c.f = box(fr[0], fr[1], 1, (v) => setEq({ [k]: { f: v } }));
      c.g = box(-EQ_DB, EQ_DB, 0.1, (v) => setEq({ [k]: { g: v } }));
      if (k === 'mid') c.q = box(0.3, 8, 0.05, (v) => setEq({ mid: { q: v } }));
    }
    c.f.classList.add('w-14');
    u.eqCtl[k] = c;
    group.push(el('span', { class: 'flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/60 border border-slate-800' }, [
      c.name, c.on, c.f, el('span', { class: cls.lbl, text: 'Hz' }),
      c.g, c.g && el('span', { class: cls.lbl, text: 'dB' }),
      c.q, c.q && el('span', { class: cls.lbl, text: 'Q' }),
    ]));
  }
  u.eqReset = el('button', { class: `${cls.btn} bg-slate-800 border border-slate-700 text-slate-300`, type: 'button', data: { help: 'out.eq' }, on: { click: () => setOutput({ eq: { ...normalizeOutputConfig({}).eq, on: cfg().eq.on } }) } });
  u.eqTitle = el('span', { class: 'text-[10px] font-bold uppercase tracking-wider text-teal-300' });
  u.eqHint = el('span', { class: 'text-[10px] text-slate-500' });
  u.eqPanel = el('div', { class: 'hidden mt-1.5 flex flex-col gap-1' }, [
    el('div', { class: 'flex flex-wrap items-center gap-2' }, [u.eqTitle, u.eqHint]),
    cv,
    el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [...group, u.eqReset]),
  ]);
}

function renderEqControls(e) {
  const u = ui;
  u.eqTitle.textContent = t('out.eq.title');
  u.eqHint.textContent = t('out.eq.hint');
  u.eqReset.textContent = t('out.eq.reset');
  for (const k of EQ_BAND_KEYS) {
    const c = u.eqCtl[k];
    c.name.textContent = t(`out.eq.${k}`);
    sync(c.f, Math.round(e[k].f));
    if (c.on) {
      c.on.textContent = e[k].on ? 'ON' : 'OFF';
      c.on.classList.toggle('bg-teal-700', e[k].on);
      c.on.classList.toggle('text-white', e[k].on);
      c.f.classList.toggle('opacity-50', !e[k].on);
    }
    if (c.g) sync(c.g, e[k].g);
    if (c.q) sync(c.q, e[k].q);
  }
  ui.eqPanel.classList.toggle('opacity-80', !e.on);
}

function drawEq() {
  const { g, w, h } = sizeCanvas(ui.eqCanvas);
  const e = cfg().eq;
  g.fillStyle = '#0b0d11';
  g.fillRect(0, 0, w, h);
  // grid / 격자
  g.font = '9px ui-monospace, monospace';
  g.textBaseline = 'bottom';
  g.textAlign = 'center';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const x = Math.round(fToX(f, w));
    g.fillStyle = '#1e232b';
    g.fillRect(x, 0, 1, h);
    g.fillStyle = '#4a5361';
    g.fillText(fmtHz(f), x, h - 1);
  }
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  for (const db of [-12, -6, 0, 6, 12]) {
    const y = Math.round(dbToY(db, h));
    g.fillStyle = db === 0 ? '#334155' : '#1a1f27';
    g.fillRect(0, y, w, 1);
    g.fillStyle = '#4a5361';
    g.fillText(`${db > 0 ? '+' : ''}${db}`, 2, y - 5);
  }
  // live spectrum (post EQ / limiter) / 실시간 스펙트럼
  const tap = getMasterTap();
  if (tap) {
    if (!spec || spec.length !== tap.frequencyBinCount) spec = new Float32Array(tap.frequencyBinCount);
    tap.getFloatFrequencyData(spec);
    const sr = tap.context.sampleRate;
    const binHz = sr / tap.fftSize;
    g.beginPath();
    g.moveTo(0, h);
    for (let i = 0; i < EQ_N; i++) {
      const bin = Math.min(spec.length - 1, Math.round(eqFreqs[i] / binHz));
      const v = clamp((spec[bin] + 100) / 90, 0, 1); // −100 … −10 dBFS → 0 … 1
      g.lineTo(fToX(eqFreqs[i], w), h - v * h);
    }
    g.lineTo(w, h);
    g.closePath();
    g.fillStyle = 'rgba(56, 189, 248, 0.12)';
    g.fill();
  }
  // response curve / 응답 곡선
  eqResponseDb({ ...e, on: true }, eqFreqs, tap?.context.sampleRate || 48000, eqCurve);
  g.beginPath();
  for (let i = 0; i < EQ_N; i++) {
    const x = fToX(eqFreqs[i], w), y = dbToY(eqCurve[i], h);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.strokeStyle = e.on ? '#2dd4bf' : '#64748b';
  g.lineWidth = 2;
  if (!e.on) g.setLineDash([5, 4]);
  g.stroke();
  g.setLineDash([]);
  // handles / 핸들
  for (const k of EQ_BAND_KEYS) {
    const p = bandPoint(e, k);
    const x = fToX(p.f, w), y = dbToY(p.db, h);
    const active = isCut(k) ? e[k].on : true;
    g.beginPath();
    g.arc(x, y, k === eqDrag?.key || k === eqHover ? 7 : 5.5, 0, Math.PI * 2);
    g.fillStyle = active ? EQ_COLORS[k] : '#0b0d11';
    g.globalAlpha = e.on ? 1 : 0.6;
    g.fill();
    g.strokeStyle = EQ_COLORS[k];
    g.lineWidth = 1.5;
    g.stroke();
    g.globalAlpha = 1;
    if (k === eqDrag?.key || k === eqHover) {
      g.fillStyle = '#d6dae1';
      g.textAlign = x > w - 90 ? 'right' : 'left';
      g.textBaseline = 'bottom';
      const label = isCut(k) ? `${fmtHz(p.f)} Hz${e[k].on ? '' : ' (off)'}` : `${fmtHz(p.f)} Hz ${p.db > 0 ? '+' : ''}${p.db.toFixed(1)} dB${k === 'mid' ? ` Q ${e.mid.q}` : ''}`;
      g.fillText(label, x + (g.textAlign === 'left' ? 9 : -9), y - 6);
    }
  }
}
