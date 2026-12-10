/**
 * Flexatone — studios/wave/wave-panels.js
 * Wave Studio UI tier: the workspace DOM (status strip, toolbar, canvas, equation / medium /
 * initial-condition / driver / sonification racks). Mounted by ui/studio-host.js when the Wave
 * tab is active (registered in ui/workspaces.js).
 * 웨이브 스튜디오 작업 공간 DOM (상태 스트립, 툴바, 캔버스, 방정식·매질·초기 조건·구동·음향화 랙).
 *
 * Every control carries data-help="wave.…" for the Option(Alt) inspector (entries registered
 * below from wave-i18n.js), and every number input is picked up by ui/number-scrub.js.
 * 모든 컨트롤에 data-help가 있고(아래에서 도움말 등록), 숫자 입력은 number-scrub이 처리.
 */

import { createLineMixRack } from '../../ui/line-mix-rack.js';
import { clamp } from '../../core/math-utils.js';
import { midiToNoteName, noteNameToMidi } from '../../core/units.js';
import { t, getLang } from '../../core/i18n.js';
import { endHistoryGesture } from '../../core/state.js';
import { StudioRegistry } from '../registry.js';
import { el, num } from '../../ui/panels.js';
import { createStudioControls, STUDIO_BTN as BTN, STUDIO_SELECT, lvl } from '../../ui/studio-controls.js';
import { createLocateButtons } from '../../ui/locate-tool.js';
import { createStudioTremoloRack } from '../../ui/studio-tremolo.js';
import { createLegatoRack } from '../../ui/legato-rack.js'; // Legato Join toolbox (① Generate) / 레가토 연결 툴박스
import { createZoomBar, zoomViewPitch, zoomViewTime } from '../../ui/view-nav.js';
import { WAVE_VIEW_LIMITS } from './wave-canvases.js';
import { createTimbreEditor } from '../../ui/timbre-editor.js';
import { HELP_DB } from '../../ui/option-inspector.js';
import { createSendButton, createReceiveUnavailable } from '../../ui/trajectory-ui.js';
import {
  WAVE_EQS, WAVE_FAMILIES, WAVE_EQ_FAMILY, waveEqsByFamily, createWavePreset, WAVE_POTENTIALS, harmonicLength, kdvSoliton, waveHasVelocityInit, WAVE_BOUNDARIES, WAVE_INIT_KINDS, WAVE_SOURCES, WAVE_COLORS, WAVE_ENGINES, WAVE_NX, WAVE_PRESET_IDS, WAVE_MAX_INIT, WAVE_MAX_DRIVERS, WAVE_MAX_TRACKS, createWaveInit, createWaveDriver, getWaveBakeCount,
  WAVE_EDGE_ENVS, WAVE_EDGE_SHAKES, WAVE_EDGE_FADES, WAVE_EDGE_LINKS, waveEdgeActive, waveEdgeExtent,
  isWaveKinkEq, isWaveQuantumEq, isWaveSecondOrderEq, WAVE_C_MAX_POINTS,
} from './wave-engine.js';
import {
  WAVE_COMPOSE_OPS, WAVE_COMPOSE_FEEDS, WAVE_COMPOSE_WHERE, WAVE_COMPOSE_NAMES, WAVE_COMPOSE_MAX, WAVE_WARP_ST, WAVE_WARP_SEC,
  addWaveMedium, removeWaveMedium, selectWaveMedium, waveMediumEqs, waveFeedOk, waveTermsOk, waveComposeActive,
} from './wave-compose.js';
import { WAVE_EXTRA_RANGES, blochPeriod, nlsSolitonWidth, pumpMode } from './wave-extra.js';
import { fisherSpeed, brusselatorInfo } from './wave-media.js';
import { waveSpeedRange } from './wave-formula.js';
import { WAVE_ID, getWaveParams, editWave, getWaveBake, getWaveRidges, fitWaveView, applyWavePreset } from '../wave-studio.js';
import { WAVE_HELP } from './wave-i18n.js';
import { WAVE_EQ_FORMULA, waveFinalLines } from './wave-formula.js';
import '../../ui/curve-slot.js'; // the "Final function" labels and help / "최종 함수" 문구와 도움말
import { createEnvelopeWindow } from '../../ui/envelope-window.js';
import { createWaveCanvases } from './wave-canvases.js';
import { exportWaveJson, exportWaveWav, isWavePlaying, getWaveEngineKind } from './wave-audio.js';

// Register the help entries once (HELP_DB is a plain mutable object). / 도움말 등록
for (const [key, entry] of Object.entries(WAVE_HELP)) {
  const mk = ([title, summary, detail, formula]) => ({ title, summary, detail: detail || summary, formula: formula || '' });
  if (!HELP_DB[key]) HELP_DB[key] = { en: mk(entry.en), ko: mk(entry.ko) };
}

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
const BADGE = 'px-2 py-0.5 rounded-full border text-[11px] font-mono whitespace-nowrap';
const H3 = 'text-xs font-bold uppercase tracking-wider';

/** Presets grouped by the family of the equation they use (worked out once). / 프리셋을 그 방정식의 패밀리로 묶음 */
let presetFamily = null;
function wavePresetGroups() {
  if (!presetFamily) {
    presetFamily = new Map();
    for (const id of WAVE_PRESET_IDS) { const d = createWavePreset(id); presetFamily.set(id, d.compose.media.length > 1 ? 'compose' : WAVE_EQ_FAMILY[d.eq] || 'wave'); }
  }
  return [...WAVE_FAMILIES, 'compose'].map((family) => ({ group: t(`wave.family.${family}`), options: WAVE_PRESET_IDS.filter((id) => presetFamily.get(id) === family).map((id) => [id, t(`wave.preset.${id}`)]) })).filter((g) => g.options.length);
}

/**
 * Mount the Wave workspace into `root`. / 웨이브 작업 공간 마운트
 * @returns {{ render: (scopes: Set<string>) => void, destroy: () => void, fit: () => void }}
 */
export function mountWaveWorkspace(root, hooks) {
  // Two syncer lists: the static part (strip, canvas, sonification) is built once per language;
  // the racks that depend on the document structure are rebuilt on their own, so the canvas
  // element survives while a pulse is being dragged into existence.
  // 정적 부분은 언어당 1회 생성, 구조 의존 랙만 따로 재생성 (드래그 중 캔버스 유지).
  let staticSync = [];
  let rackSync = [];
  let sink = staticSync;
  let hosts = null; // { init, driver, eq, compose }
  let langKey = '';
  let rackKey = '';
  let canvases = null;
  let cWin = null; // envelope window of the medium c(x) / 매질 c(x)의 엔벨로프 창
  const commit = () => endHistoryGesture();

  const { slider, toggle, select, labelled, segment: sharedSegment } = createStudioControls({ push: (fn) => sink.push(fn), commit, keyOf: (label, help, opts) => `wave:${opts.id ?? label}`, narrow: true });

  /** Segmented buttons. options: [value, label, helpKey]. / 세그먼트 버튼 */
  const segment = (options, get, set, color) => sharedSegment(null, options, get, set, color);
  const stacked = (labelKey, control, help) => el('label', { class: 'flex flex-col gap-0.5 text-[11px] text-slate-300 min-w-0', dataset: { help } }, [el('span', { class: 'truncate', text: t(labelKey) }), control]);

  const P = () => getWaveParams();
  const docNum = (k) => () => num(P()[k]);
  const setDocNum = (k) => (val, ck) => editWave((d) => { d[k] = val; }, { coalesceKey: ck });
  const sonNum = (k) => () => num(P().sonify[k]);
  const setSonNum = (k) => (val, ck) => editWave((d) => { d.sonify[k] = val; }, { coalesceKey: ck });
  const setView = (fn) => editWave((d) => fn(d.view, d), { history: false });

  // ------------------------------------------------------------------ status strip
  function buildStrip() {
    const bake = el('span', { class: `${BADGE} bg-emerald-500/15 text-emerald-300 border-emerald-500/30`, dataset: { help: 'wave.bake' } });
    const cfl = el('span', { class: BADGE, dataset: { help: 'wave.cfl' } });
    const energy = el('span', { class: `${BADGE} bg-slate-800 text-slate-300 border-slate-700`, dataset: { help: 'wave.energy' } });
    const engine = el('span', { class: `${BADGE} bg-slate-800 text-slate-300 border-slate-700`, dataset: { help: 'wave.engine' } });
    const tracks = el('span', { class: `${BADGE} bg-slate-800 text-slate-300 border-slate-700`, dataset: { help: 'wave.ridgeBadge' } });
    sink.push(() => {
      const p = P();
      const b = getWaveBake(p);
      bake.textContent = t('wave.bakeStatus', b.frames, b.N, getWaveBakeCount(), b.ms.toFixed(0));
      const warn = b.clamped || b.rateClamped;
      cfl.className = `${BADGE} ${warn ? 'bg-amber-500/15 text-amber-300 border-amber-500/40' : 'bg-slate-800 text-slate-300 border-slate-700'}`;
      cfl.textContent = [
        t(p.eq === 'gs' ? 'wave.lambdaBadge' : 'wave.cflBadge', b.cfl.toFixed(2)),
        b.clamped ? t('wave.clampedBadge') : '',
        b.rateClamped ? t('wave.rateClamped', b.rate.toFixed(1)) : '',
      ].filter(Boolean).join(' · ');
      energy.textContent = b.energyErr === null ? t('wave.energyNA') : t('wave.energyBadge', (b.energyErr * 100).toFixed(b.energyErr < 1e-4 ? 4 : 2));
      const kind = isWavePlaying() ? getWaveEngineKind() : null;
      engine.textContent = t(`wave.engineBadge.${kind || 'idle'}`);
      engine.className = `${BADGE} ${kind ? 'bg-sky-500/15 text-sky-300 border-sky-500/40' : 'bg-slate-800 text-slate-300 border-slate-700'}`;
      tracks.textContent = t('wave.tracksBadge', getWaveRidges(p).tracks.length);
    });

    const bakeTo = (mode) => {
      const p = P();
      const res = StudioRegistry.bakeVoices(WAVE_ID, { mode });
      const n = Array.isArray(res.result) ? res.result.length : 0;
      if (!n) { hooks.showToast(t('wave.bakedNone'), 'error'); return; }
      hooks.showToast(t(p.sonify.mode === 'spectral' ? 'wave.bakedSpectral' : 'wave.bakedToGliss', n));
    };
    const preset = select('wave.preset', wavePresetGroups(), () => P().preset, (id) => {
      applyWavePreset(id);
      hooks.showToast(t('wave.presetApplied', t(`wave.preset.${id}`)));
    });
    const seed = el('input', { type: 'number', min: 0, max: 999999, step: 1, class: 'w-20 px-1 py-0.5 rounded bg-slate-950 border border-slate-700 text-right font-mono text-[11px] text-sky-200', dataset: { help: 'wave.seed' } });
    seed.addEventListener('change', () => { editWave((d) => { d.seed = Math.round(clamp(num(seed.value, d.seed), 0, 999999)); }); commit(); });
    sink.push(() => { if (document.activeElement !== seed) seed.value = String(P().seed); });

    return el('section', { class: SECTION }, [
      el('div', { class: 'flex flex-wrap items-center justify-between gap-2' }, [
        el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
          el('h2', { class: `${H3} text-sky-300 mr-1`, text: t('wave.title') }),
          bake, cfl, energy, tracks, engine,
        ]),
        el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
          createReceiveUnavailable('traj.na.wave'),
          createSendButton('wave'), // this studio's ridges → another studio / Master / 보내기
          el('label', { class: 'flex items-center gap-1 text-[11px] text-slate-300', dataset: { help: 'wave.preset' } }, [t('wave.preset'), preset]),
          el('label', { class: 'flex items-center gap-1 text-[11px] text-slate-300', dataset: { help: 'wave.seed' } }, [t('wave.seed'), seed]),
          el('button', { class: BTN, text: `🎲 ${t('wave.reseed')}`, dataset: { help: 'wave.seed' }, on: { click: () => {
            const s = Math.floor(Math.random() * 999999) + 1;
            editWave((d) => { d.seed = s; });
            commit();
            hooks.showToast(t('wave.reseeded', s));
          } } }),
          el('button', { class: 'px-2.5 py-1 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-[11px] font-semibold', text: `⇪ ${t('wave.bakeGliss')}`, dataset: { help: 'wave.bakeGliss' }, on: { click: () => bakeTo('replace') } }),
          el('button', { class: BTN, text: t('wave.bakeAppend'), dataset: { help: 'wave.bakeGliss' }, on: { click: () => bakeTo('append') } }),
          el('button', { class: BTN, text: `⤓ ${t('wave.exportJson')}`, dataset: { help: 'wave.exportJson' }, on: { click: () => { exportWaveJson(); hooks.showToast(t('wave.jsonDone')); } } }),
          el('button', { class: BTN, text: `⤓ ${t('wave.exportWav')}`, dataset: { help: 'wave.exportWav' }, on: { click: async () => {
            hooks.showToast(t('toast.wavStart'));
            try {
              const res = await exportWaveWav();
              hooks.showToast(res.ok ? t('toast.wavDone', res.filename) : res.message, res.ok ? 'info' : 'error');
            } catch (err) {
              console.error(err);
              hooks.showToast(String(err.message || err), 'error');
            }
          } } }),
        ]),
      ]),
    ]);
  }

  // ------------------------------------------------------------------ canvas column
  function buildCanvasCol() {
    const hud = {
      time: el('span', { class: 'text-sky-300', text: '—' }),
      note: el('span', { class: 'text-emerald-300', text: '—' }),
      hz: el('span', { class: 'text-amber-300', text: '—' }),
      val: el('span', { class: 'text-violet-300', text: '—' }),
    };
    const main = el('canvas', { class: 'w-full h-[460px] rounded-lg bg-slate-950 block touch-none', dataset: { help: 'wave.canvas' } });
    const toolbar = el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
      segment(WAVE_COLORS.map((c) => [c, t(`wave.color.${c}`), 'wave.color']), () => P().view.color, (c) => setView((vw) => { vw.color = c; })),
      lvl(2, toggle('wave.showRidges', 'wave.showRidges', () => P().view.showRidges, () => setView((vw) => { vw.showRidges = !vw.showRidges; }))),
      lvl(3, toggle('wave.showGrid', 'wave.showGrid', () => P().view.showGrid, () => setView((vw) => { vw.showGrid = !vw.showGrid; }))),
      ...createLocateButtons({ unavailable: 'locate.na.wave' }), // pulses / drivers are dragged directly / 펄스·구동원은 직접 드래그
      // Shared zoom toolbar (ui/view-nav.js) / 공용 줌 툴바
      createZoomBar({ onPitch: (f) => setView((vw) => zoomViewPitch(vw, f, null, WAVE_VIEW_LIMITS)), onTime: (f) => setView((vw) => zoomViewTime(vw, f, null, WAVE_VIEW_LIMITS)), onBoth: (f) => setView((vw) => { zoomViewTime(vw, f, null, WAVE_VIEW_LIMITS); zoomViewPitch(vw, f, null, WAVE_VIEW_LIMITS); }), onFit: () => fitWave() }),
    ]);
    const hudRow = el('div', { class: 'flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-400', dataset: { help: 'wave.hud' } }, [
      el('span', {}, ['t ', hud.time]), el('span', {}, ['♪ ', hud.note]), el('span', {}, [hud.hz]), el('span', {}, ['u ', hud.val]),
      el('span', { class: 'ml-auto text-[11px] text-slate-500', text: t('wave.canvasHint') }),
    ]);
    canvases = createWaveCanvases({ main, hud }, { requestRender: hooks.requestRender, showToast: hooks.showToast });
    return el('div', { class: 'lg:col-span-7 flex flex-col gap-3 min-w-0' }, [
      el('section', { class: SECTION }, [toolbar, hudRow, main]),
      el('div', { class: 'grid grid-cols-1 md:grid-cols-2 gap-3 items-start' }, [hosts.init, hosts.driver]),
    ]);
  }

  function fitWave() {
    setView((vw, d) => { Object.assign(vw, fitWaveView(d)); });
  }

  // ------------------------------------------------------------------ equation + grid + medium
  function noteInput(k, lo, hi) {
    const inp = el('input', { type: 'text', class: 'w-full min-w-[3.5rem] px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-center font-mono text-[11px] text-sky-200' });
    inp.addEventListener('keydown', (e) => e.stopPropagation());
    inp.addEventListener('change', () => {
      const raw = inp.value.trim();
      const m = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : noteNameToMidi(raw);
      if (m === null || !Number.isFinite(m)) { hooks.showToast(t('pitch.invalidNote', inp.value), 'error'); return; }
      editWave((d) => { d[k] = clamp(m, lo, hi); });
      commit();
    });
    sink.push(() => { if (document.activeElement !== inp) inp.value = midiToNoteName(P()[k]); });
    return inp;
  }

  /** General form of the chosen medium, and the final form with the values put in. / 일반식과 값을 넣은 최종식 */
  function equationText(p) {
    const body = el('code', { class: 'block font-mono text-[11px] leading-snug text-sky-200 whitespace-pre-wrap break-words', dataset: { finalFormula: '1' } });
    const general = el('div', { class: 'text-[11px] font-mono text-slate-300 bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 break-words', text: WAVE_EQ_FORMULA[p.eq] || '', dataset: { help: `wave.eq.${p.eq}` } });
    let last = null;
    sink.push(() => {
      const d = P();
      general.textContent = WAVE_EQ_FORMULA[d.eq] || '';
      general.dataset.help = `wave.eq.${d.eq}`;
      const txt = waveFinalLines(d).join('\n');
      if (txt !== last) { last = txt; body.textContent = txt; }
    });
    return el('div', { class: 'flex flex-col gap-1 min-w-0' }, [
      general,
      el('div', { class: 'flex flex-col gap-0.5 rounded border border-sky-900/60 bg-slate-950/70 px-2 py-1 min-w-0', title: t('final.tip'), dataset: { help: 'slot.final' } }, [
        el('span', { class: 'text-[9px] uppercase tracking-wider text-sky-400/80', text: t('final.title') }),
        body,
      ]),
    ]);
  }

  function buildEquationRack(p) {
    const gs = p.eq === 'gs';
    const sub = (grp, k, label, min, max, step, unit, accent) =>
      slider(`wave.${grp}.${k}`, `wave.${grp}.${k}`, () => num(P()[grp][k]), (val, ck) => editWave((d) => { d[grp][k] = val; }, { coalesceKey: ck }), { min, max, step, unit, accent });
    // a slider of a group of wave-extra.js: range from WAVE_EXTRA_RANGES / wave-extra.js 그룹의 슬라이더
    const xs = (grp, k, step, unit = '', accent = 'accent-rose', level = 1) => {
      const [, min, max] = WAVE_EXTRA_RANGES[grp][k];
      return slider(`wave.${grp}.${k}`, `wave.${grp}.${k}`, () => num(P()[grp][k]), (val, ck) => editWave((d) => { d[grp][k] = val; }, { coalesceKey: ck }), { min, max, step, unit, accent, level });
    };
    const note = (help, text) => el('div', { class: 'text-[10px] font-mono text-slate-400', dataset: { help }, text });
    const V = p.qm.V;
    const dirac = p.eq === 'dirac';
    const quantum = () => [
      el('h3', { class: `${H3} text-fuchsia-300 pt-1`, text: t(p.eq === 'schrod' ? 'wave.qmTitle' : `wave.xTitle.${p.eq}`) }),
      ...(p.eq === 'nls' ? [
        xs('nls', 'g', 0.05, '', 'accent-fuchsia'),
        xs('nls', 'bg', 0.01, '', 'accent-fuchsia'),
        note('wave.nls.g', p.nls.g > 0 ? t('wave.nls.soliton', nlsSolitonWidth(p.qm.D, p.nls.g, 1).toFixed(2), p.nls.bg > 0 ? (p.nls.g * p.nls.bg * p.nls.bg).toFixed(2) : '0') : t('wave.nls.dark')),
      ] : []),
      ...(dirac ? [
        xs('dirac', 'c', 0.5, 'st/s', 'accent-fuchsia'),
        xs('dirac', 'mu', 0.05, 'rad/s', 'accent-fuchsia'),
        note('wave.dirac.mu', t('wave.dirac.compton', p.dirac.mu > 0 ? (p.dirac.c / p.dirac.mu).toFixed(2) : '∞', (p.dirac.mu / Math.PI).toFixed(2))),
      ] : []),
      labelled('wave.qm.V', select('wave.qm.V', WAVE_POTENTIALS.map((v) => [v, t(`wave.qm.V.${v}`)]), () => P().qm.V, (val) => editWave((d) => { d.qm.V = val; })), 'wave.qm.V'),
      dirac ? null : sub('qm', 'D', '', 0.05, 400, 0.05, 'st²/s', 'accent-fuchsia'),
      dirac ? null : sub('qm', 'vmax', '', 0.5, 20, 0.5, 'st/s', 'accent-fuchsia'),
      V === 'harmonic' ? sub('qm', 'omega', '', 0.05, 20, 0.05, 'rad/s', 'accent-fuchsia') : null,
      V === 'harmonic' && !dirac ? el('div', { class: 'text-[10px] font-mono text-slate-400', dataset: { help: 'wave.qm.omega' }, text: t('wave.qm.ell', harmonicLength(p.qm).toFixed(2)) }) : null,
      V !== 'zero' && V !== 'harmonic' ? sub('qm', 'V0', '', 0, 60, 0.05, '1/s', 'accent-fuchsia') : null,
      V === 'barrier' || V === 'double' ? sub('qm', 'vx', '', 0, 1, 0.005, '', 'accent-fuchsia') : null,
      V === 'barrier' || V === 'double' ? sub('qm', 'vw', '', 0.005, 0.6, 0.005, '', 'accent-fuchsia') : null,
      V === 'lattice' || V === 'bloch' ? sub('qm', 'a', '', 0.5, 24, 0.05, 'st', 'accent-fuchsia') : null,
      V === 'bloch' ? sub('qm', 'F', '', -5, 5, 0.01, '1/(s·st)', 'accent-fuchsia') : null,
      V === 'bloch' && Math.abs(p.qm.F) > 1e-6 ? note('wave.qm.F', t('wave.qm.bloch', blochPeriod(p.qm).toFixed(2))) : null,
    ];
    // media of wave-extra.js: title + sliders [group, key, step, unit] + a read-out / wave-extra.js 매질: 제목 + 슬라이더 + 판독값
    const br = brusselatorInfo(p.br);
    const EXTRA = {
      sh: [[['sh', 'r', 0.01], ['sh', 'space', 0.1, 'st'], ['sh', 'rate', 0.1, '1/s']], () => t('wave.sh.note', p.sh.space.toFixed(2), (2 * p.sh.space).toFixed(2))],
      allen: [[['ps', 'eps', 0.05, 'st'], ['ps', 'rate', 0.1, '1/s'], ['ps', 'mean', 0.01]], null],
      cahn: [[['ps', 'eps', 0.05, 'st'], ['ps', 'rate', 0.1, '1/s'], ['ps', 'mean', 0.01]], () => t('wave.ps.note', (50 * (1 + p.ps.mean)).toFixed(0), (2 * Math.PI * Math.SQRT2 * p.ps.eps).toFixed(2))],
      ks: [[['ks', 'scale', 0.05, 'st'], ['ks', 'rate', 0.1, '1/s']], () => t('wave.ks.note', (2 * Math.PI * Math.SQRT2 * p.ks.scale).toFixed(1), ((p.Nx * (p.pHi - p.pLo)) / (p.Nx - 1) / (2 * Math.PI * Math.SQRT2 * p.ks.scale)).toFixed(1))],
      cgl: [[['cgl', 'b', 0.05], ['cgl', 'c', 0.05], ['cgl', 'scale', 0.05, 'st'], ['cgl', 'rate', 0.1, '1/s']], () => t(1 + p.cgl.b * p.cgl.c < 0 ? 'wave.cgl.turbulent' : 'wave.cgl.stable', (1 + p.cgl.b * p.cgl.c).toFixed(2))],
      camassa: [[['cam', 'alpha', 0.05, 'st'], ['cam', 'v', 0.5, 'st/s']], null],
      fisher: [[['fk', 'D', 0.05, 'st²/s'], ['fk', 'r', 0.05, '1/s']], () => t('wave.fk.note', fisherSpeed(p.fk).toFixed(2), Math.sqrt(p.fk.D / p.fk.r).toFixed(2))],
      brus: [[['br', 'a', 0.05], ['br', 'b', 0.05], ['br', 'Du', 0.05, 'st²'], ['br', 'Dv', 0.05, 'st²'], ['br', 'rate', 0.05, '1/s']], () => t('wave.br.note', br.bTuring.toFixed(2), br.bHopf.toFixed(2), br.wavelength.toFixed(1))],
      porous: [[['pm', 'D', 0.1, 'st²/s'], ['pm', 'm', 0.05]], null],
      toda: [[['td', 'rate', 0.5, '1/s'], ['td', 'kick', 0.05]], null],
      hertz: [[['hc', 'rate', 0.5, '1/s'], ['hc', 'kick', 0.05], ['hc', 'pre', 0.01]], null],
      kuramoto: [[['ku', 'K', 0.05, '1/s'], ['ku', 'w0', 0.05, 'Hz'], ['ku', 'grad', 0.05, 'Hz'], ['ku', 'spread', 0.05, 'Hz']], null],
      cml: [[['cm', 'r', 0.005], ['cm', 'eps', 0.01], ['cm', 'rate', 0.5, '1/s']], null],
      eca: [[['ca', 'rule', 1], ['ca', 'rate', 0.5, '1/s']], () => t('wave.ca.note', p.ca.rule, p.ca.rule.toString(2).padStart(8, '0'))],
      sandpile: [[['sp', 'rate', 1, '1/s']], null],
    }[p.eq];
    const extra = EXTRA ? [
      el('h3', { class: `${H3} text-rose-300 pt-1`, text: t(`wave.xTitle.${p.eq}`), dataset: { help: `wave.eq.${p.eq}` } }),
      ...EXTRA[0].map(([g, k, step, unit]) => xs(g, k, step, unit || '')),
      EXTRA[1] ? note(`wave.eq.${p.eq}`, EXTRA[1]()) : null,
    ] : null;
    const cRange = waveSpeedRange(p);
    const physics = extra || (isWaveQuantumEq(p.eq) ? quantum() : p.eq === 'diffusion' ? [
      el('h3', { class: `${H3} text-cyan-300 pt-1`, text: t('wave.difTitle') }),
      sub('dif', 'nu', '', 0.05, 400, 0.05, 'st²/s', 'accent-cyan'),
      sub('dif', 'wallHz', '', 0.05, 20, 0.05, 'Hz', 'accent-cyan'),
      sub('dif', 'wallAmp', '', 0, 1, 0.01, '', 'accent-cyan'),
      sub('dif', 'force', '', -0.5, 0.5, 0.001, '1/s', 'accent-cyan'),
    ] : p.eq === 'fhn' ? [
      el('h3', { class: `${H3} text-emerald-300 pt-1`, text: t('wave.exTitle') }),
      sub('ex', 'D', '', 0.05, 20, 0.05, 'st²/s', 'accent-emerald'),
      sub('ex', 'rate', '', 0.5, 40, 0.5, '1/s', 'accent-emerald'),
      sub('ex', 'eps', '', 0.01, 0.4, 0.005, '', 'accent-emerald'),
      sub('ex', 'cur', '', 0, 1.6, 0.01, '', 'accent-emerald'),
    ] : p.eq === 'fput' ? [
      el('h3', { class: `${H3} text-emerald-300 pt-1`, text: t('wave.fpTitle') }),
      sub('fp', 'alpha', '', 0, 1, 0.01, '', 'accent-emerald'),
      sub('fp', 'rate', '', 20, 3000, 10, '1/s', 'accent-emerald'),
    ] : p.eq === 'traffic' ? [
      el('h3', { class: `${H3} text-emerald-300 pt-1`, text: t('wave.trTitle') }),
      sub('tr', 'density', '', 0.02, 0.9, 0.01, '', 'accent-emerald'),
      sub('tr', 'brake', '', 0, 0.8, 0.01, '', 'accent-emerald'),
      sub('tr', 'rate', '', 1, 60, 1, '1/s', 'accent-emerald'),
    ] : p.eq === 'polar' ? [
      el('h3', { class: `${H3} text-amber-300 pt-1`, text: t('wave.polarTitle') }),
      sub('nl', 'rot', '', 0, 20, 0.05, 'rad/s', 'accent-amber'),
    ] : p.eq === 'burgers' || p.eq === 'kdv' ? [
      el('h3', { class: `${H3} text-amber-300 pt-1`, text: t('wave.nlTitle') }),
      sub('nl', 'adv', '', 0.5, 80, 0.5, 'st/s', 'accent-amber'),
      p.eq === 'burgers' ? sub('nl', 'nu', '', 0.02, 20, 0.02, 'st²/s', 'accent-amber') : sub('nl', 'disp', '', 0.05, 40, 0.05, 'st³/s', 'accent-amber'),
      p.eq === 'kdv' ? el('div', { class: 'text-[10px] font-mono text-slate-400', dataset: { help: 'wave.nl.disp' }, text: t('wave.nl.soliton', kdvSoliton(p.nl).width.toFixed(2), kdvSoliton(p.nl).speed.toFixed(1)) }) : null,
    ] : gs ? [
      el('h3', { class: `${H3} text-rose-300 pt-1`, text: t('wave.gsTitle') }),
      ...[['Du', 'wave.gs.diff', 0.002, 0.2, 0.001], ['Dv', 'wave.gs.diff', 0.002, 0.2, 0.001], ['F', 'wave.gs.F', 0.005, 0.08, 0.0005], ['k', 'wave.gs.k', 0.03, 0.075, 0.0005]].map(([k, help, min, max, step]) =>
        slider(`wave.gs.${k}`, help, () => num(P().gs[k]), (val, ck) => editWave((d) => { d.gs[k] = val; }, { coalesceKey: ck }), { min, max, step, accent: 'accent-rose' })),
    ] : [
      el('div', { class: 'flex items-center justify-between gap-2 pt-1' }, [
        el('h3', { class: `${H3} text-amber-300`, text: t('wave.mediumTitle') }),
        el('button', { class: BTN, text: t('wave.cReset'), dataset: { help: 'wave.cRange' }, on: { click: () => { editWave((d) => { d.c.customPoints = [{ x: 0, y: 0.5, handles: [] }, { x: 1, y: 0.5, handles: [] }]; d.cLo = 0.5; d.cHi = 1.5; }); commit(); } } }),
      ]),
      slider('wave.speed', 'wave.speed', docNum('speed'), setDocNum('speed'), { min: 0.5, max: 60, step: 0.5, unit: 'st/s', accent: 'accent-amber' }),
      el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
        slider('wave.cLo', 'wave.cRange', docNum('cLo'), setDocNum('cLo'), { level: 2, min: 0.1, max: 4, step: 0.05, unit: '×', accent: 'accent-amber' }),
        slider('wave.cHi', 'wave.cRange', docNum('cHi'), setDocNum('cHi'), { level: 2, min: 0.1, max: 4, step: 0.05, unit: '×', accent: 'accent-amber' }),
      ]),
      mediumWindow(),
      slider('wave.cflParam', 'wave.cflParam', docNum('cfl'), setDocNum('cfl'), { level: 3, min: 0.05, max: 2, step: 0.05 }),
      slider('wave.damping', 'wave.damping', docNum('damping'), setDocNum('damping'), { min: 0, max: 3, step: 0.01, unit: '1/s' }),
      p.eq === 'wave' ? slider('wave.dispersion', 'wave.dispersion', docNum('dispersion'), setDocNum('dispersion'), { level: 2, min: 0, max: 4, step: 0.05, unit: 'st²' }) : null,
      p.eq === 'kg' || p.eq === 'sg' || p.eq === 'phi4' ? slider('wave.mass', 'wave.mass', docNum('mass'), setDocNum('mass'), { level: 2, min: 0, max: 20, step: 0.1, unit: '1/s' }) : null,
      p.eq === 'kirchhoff' ? xs('kir', 'beta', 0.05, '', 'accent-amber') : null,
      p.eq === 'coupled' ? xs('cp', 'k', 0.05, 'rad/s', 'accent-amber') : null,
      p.eq === 'coupled' && p.cp.k > 0 ? note('wave.cp.k', t('wave.cp.note', ((2 * Math.PI) / p.cp.k).toFixed(2))) : null,
      // pump: the tension of the whole medium swings (parametric resonance) / 펌프: 매질 전체의 장력을 흔듦
      xs('pump', 'depth', 0.01, '', 'accent-amber', 2),
      p.pump.depth > 0 ? xs('pump', 'hz', 0.01, 'Hz', 'accent-amber', 2) : null,
      p.pump.depth > 0 ? lvl(2, note('wave.pump.hz', cRange.uniform ? t('wave.pump.note', pumpMode(p.pump.hz, p.pHi - p.pLo, cRange.lo).toFixed(2)) : t('wave.pump.noteVar'))) : null,
    ]);
    return el('section', { class: SECTION }, [
      el('h3', { class: `${H3} text-sky-300`, text: t('wave.eqTitle') }),
      // equations by family: a small heading beside each row / 패밀리별: 줄마다 작은 제목
      el('div', { class: 'flex flex-col gap-1', dataset: { waveFamilies: '1' } }, waveEqsByFamily().map((g) => el('div', { class: 'flex items-center gap-2', dataset: { family: g.family } }, [
        el('span', { class: `w-24 shrink-0 text-[10px] uppercase tracking-wider ${g.eqs.includes(p.eq) ? 'text-violet-300' : 'text-slate-500'}`, text: t(`wave.family.${g.family}`), title: t(`wave.familyTip.${g.family}`) }),
        el('div', { class: 'min-w-0 flex-1' }, [segment(g.eqs.map((id) => [id, t(`wave.eq.${id}`), `wave.eq.${id}`]), () => P().eq, (id) => editWave((d) => { d.eq = id; }), 'violet')]),
      ]))),
      equationText(p),
      lvl(2, labelled('wave.boundary', select('wave.boundary', WAVE_BOUNDARIES.map((b) => [b, t(`wave.boundary.${b}`)]), () => P().boundary, (val) => editWave((d) => { d.boundary = val; })), 'wave.boundary')),
      el('div', { class: 'grid grid-cols-3 gap-2' }, [
        stacked('wave.nx', select('wave.nx', WAVE_NX.map((n) => [String(n), String(n)]), () => P().Nx, (val) => editWave((d) => { d.Nx = Number(val); })), 'wave.nx'),
        stacked('wave.pLo', noteInput('pLo', 0, 116), 'wave.pitchRange'),
        stacked('wave.pHi', noteInput('pHi', 4, 124), 'wave.pitchRange'),
      ]),
      buildEdgeBlock(p),
      slider('wave.length', 'wave.length', docNum('length'), (val, ck) => editWave((d) => { d.length = val; Object.assign(d.view, fitWaveView(d)); }, { coalesceKey: ck }), { min: 1, max: 120, step: 0.5, unit: 's' }),
      el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
        slider('wave.bakeRate', 'wave.bakeRate', docNum('bakeRate'), setDocNum('bakeRate'), { level: 3, min: 10, max: 200, step: 5, unit: 'Hz' }),
        slider('wave.simSpeed', 'wave.simSpeed', docNum('simSpeed'), setDocNum('simSpeed'), { level: 3, min: 0.05, max: 8, step: 0.05, unit: '×' }),
      ]),
      ...physics,
    ]);
  }

  // ------------------------------------------------------------------ range over time (moving lowest / highest pitch)
  function buildEdgeBlock(p) {
    const CARD = 'flex flex-col gap-1 bg-slate-950 border border-slate-800 rounded-lg p-1.5';
    const reach = el('span', { class: 'ml-auto font-mono text-[10px] text-slate-400' });
    sink.push(() => {
      const d = P();
      const r = waveEdgeExtent(d);
      reach.textContent = waveEdgeActive(d) ? t('wave.edge.reach', midiToNoteName(r.lo), midiToNoteName(r.hi)) : t('wave.edge.still');
    });
    const one = (k) => {
      const name = el('span', { class: `font-bold text-[11px] ${k === 'lo' ? 'text-teal-300' : 'text-pink-300'}`, text: t(k === 'lo' ? 'wave.pLo' : 'wave.pHi') });
      // the highest pitch tied to the lowest has no motion of its own: its controls give way to the reason
      // 최저음에 묶인 최고 음고는 자기 움직임이 없음 — 컨트롤 대신 이유를 보여줌
      if (k === 'hi' && p.edge.link !== 'off') return el('div', { class: CARD, dataset: { help: 'wave.edge.link' } }, [name, el('span', { class: 'text-[11px] text-slate-500', text: t(`wave.edge.tied.${p.edge.link}`) })]);
      const mod = p.edge[k];
      const getE = (key) => () => num(P().edge[k][key]);
      const setE = (key) => (val, ck) => editWave((d) => { d.edge[k][key] = val; }, { coalesceKey: ck });
      const count = el('span', { class: 'text-[10px] text-slate-500 min-w-0', dataset: { help: 'wave.edge.env' } });
      sink.push(() => { count.textContent = t('wave.edge.envHint', P().edge[k].pts.length); });
      const env = select('wave.edge.env', WAVE_EDGE_ENVS.map((v) => [v, t(`wave.edge.env.${v}`)]), () => P().edge[k].env, (val) => editWave((d) => {
        const e = d.edge[k];
        e.env = val;
        // a fresh envelope starts as a visible glide (an octave towards the middle), not a flat line / 새 엔벨로프는 눈에 보이는 글라이드로 시작
        if (val !== 'off' && e.pts.every((q) => q.d === 0)) e.pts[e.pts.length - 1].d = k === 'lo' ? 12 : -12;
      }));
      const shake = select('wave.edge.shake', WAVE_EDGE_SHAKES.map((v) => [v, t(`wave.edge.shake.${v}`)]), () => P().edge[k].shake, (val) => editWave((d) => { d.edge[k].shake = val; }));
      const sl = (key, min, max, step, unit, level = 1) => slider(`wave.edge.${key}`, 'wave.edge.shake', getE(key), setE(key), { min, max, step, unit, level, accent: k === 'lo' ? 'accent-teal' : 'accent-rose', id: `edge.${k}.${key}`, compact: true });
      return el('div', { class: CARD, dataset: { help: 'wave.edge' } }, [
        name,
        el('div', { class: 'grid grid-cols-2 gap-2' }, [stacked('wave.edge.env', env, 'wave.edge.env'), stacked('wave.edge.shake', shake, 'wave.edge.shake')]),
        mod.env !== 'off' ? el('div', { class: 'flex items-center gap-1.5' }, [
          count,
          el('button', { class: `${BTN} ml-auto shrink-0`, text: t('wave.edge.flat'), dataset: { help: 'wave.edge.env' }, on: { click: () => { editWave((d) => { d.edge[k].pts = [{ x: 0, d: 0 }, { x: 1, d: 0 }]; }); commit(); } } }),
        ]) : null,
        mod.shake !== 'off' ? el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
          sl('depth', 0, 24, 0.1, 'st'),
          sl('rate', 0.02, 20, 0.01, 'Hz'),
          sl('phase', 0, 1, 0.01, '', 2),
          lvl(2, stacked('wave.edge.fade', select('wave.edge.fade', WAVE_EDGE_FADES.map((v) => [v, t(`wave.edge.fade.${v}`)]), () => P().edge[k].fade, (val) => editWave((d) => { d.edge[k].fade = val; })), 'wave.edge.shake')),
        ]) : null,
      ]);
    };
    return el('div', { class: 'flex flex-col gap-1.5', dataset: { waveEdge: '1' } }, [
      el('div', { class: 'flex items-center gap-2 pt-1' }, [el('h3', { class: `${H3} text-teal-300`, text: t('wave.edge.title'), dataset: { help: 'wave.edge' } }), reach]),
      one('lo'),
      one('hi'),
      labelled('wave.edge.link', select('wave.edge.link', WAVE_EDGE_LINKS.map((v) => [v, t(`wave.edge.link.${v}`)]), () => P().edge.link, (val) => editWave((d) => { d.edge.link = val; })), 'wave.edge.link'),
    ]);
  }

  // ------------------------------------------------------------------ initial conditions
  function buildInitRack() {
    const p = P();
    const getI = (idx) => P().init[idx];
    const setI = (idx, k) => (val, ck) => editWave((d) => { if (d.init[idx]) d.init[idx][k] = val; }, { coalesceKey: ck });
    let addKind = isWaveKinkEq(p.eq) ? 'kink' : 'gauss';
    const kindSel = el('select', { class: STUDIO_SELECT, dataset: { help: 'wave.init' }, on: { change: (e) => { addKind = e.target.value; } } },
      WAVE_INIT_KINDS.map((k) => el('option', { value: k, text: t(`wave.kind.${k}`), selected: k === addKind })));
    const cards = p.init.map((it, idx) => {
      const sl = (k, help, min, max, step, unit = '') => slider(`wave.init.${k}`, help, () => num(getI(idx)?.[k]), setI(idx, k), { min, max, step, unit, accent: 'accent-emerald', id: `init.${k}.${idx}`, compact: true });
      const body = [];
      if (it.kind === 'standing') body.push(sl('mode', 'wave.init.mode', 1, 32, 1), sl('amp', 'wave.init.amp', -1, 1, 0.01));
      else if (it.kind === 'noise') body.push(sl('width', 'wave.init.width', 0.25, 24, 0.25, 'st'), sl('amp', 'wave.init.amp', -1, 1, 0.01));
      else {
        body.push(sl('x', 'wave.init.x', 0, 1, 0.005));
        if (!(it.kind === 'kink' && isWaveKinkEq(p.eq))) body.push(sl('width', 'wave.init.width', 0.25, 24, 0.25, 'st'));
        body.push(sl('amp', 'wave.init.amp', -1, 1, 0.01));
        if (waveHasVelocityInit(p.eq)) body.push(sl('velocity', 'wave.init.velocity', -1, 1, 0.05));
      }
      return el('div', { class: 'flex flex-col gap-1 bg-slate-950 border border-slate-800 rounded-lg p-1.5', dataset: { help: 'wave.init' } }, [
        el('div', { class: 'flex items-center justify-between gap-2 text-[11px]' }, [
          el('span', { class: 'font-mono font-bold text-emerald-300', text: `${idx + 1}` }),
          select('wave.init', WAVE_INIT_KINDS.map((k) => [k, t(`wave.kind.${k}`)]), () => getI(idx)?.kind || 'gauss', (val) => editWave((d) => { if (d.init[idx]) d.init[idx].kind = val; })),
          el('button', { class: 'ml-auto text-slate-500 hover:text-rose-400 font-bold px-1', text: '✕', dataset: { help: 'wave.init' }, on: { click: () => { editWave((d) => { d.init.splice(idx, 1); }); commit(); } } }),
        ]),
        el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, body),
      ]);
    });
    return el('section', { class: SECTION }, [
      el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
        el('h3', { class: `${H3} text-emerald-300 mr-auto`, text: t('wave.initTitle'), dataset: { help: 'wave.init' } }),
        kindSel,
        el('button', { class: BTN, text: `+ ${t('wave.init.add')}`, dataset: { help: 'wave.init' }, on: { click: () => {
          if (P().init.length >= WAVE_MAX_INIT) { hooks.showToast(t('wave.maxInit', WAVE_MAX_INIT), 'error'); return; }
          editWave((d) => { d.init.push(createWaveInit(addKind, { x: Number((0.25 + 0.5 * Math.random()).toFixed(3)), velocity: addKind === 'kink' ? 0.4 : 0 })); });
          commit();
        } } }),
      ]),
      cards.length ? null : el('span', { class: 'text-[11px] text-slate-500', text: t('wave.initEmpty') }),
      ...cards,
    ]);
  }

  // ------------------------------------------------------------------ drivers
  function buildDriverRack() {
    const p = P();
    const getD = (idx) => P().drivers[idx];
    const setD = (idx, k) => (val, ck) => editWave((d) => { if (d.drivers[idx]) d.drivers[idx][k] = val; }, { coalesceKey: ck });
    const cards = p.drivers.map((_, idx) => {
      const sl = (k, help, min, max, step, unit = '') => slider(`wave.driver.${k}`, help, () => num(getD(idx)?.[k]), setD(idx, k), { min, max, step, unit, accent: 'accent-amber', id: `driver.${k}.${idx}`, compact: true });
      return el('div', { class: 'flex flex-col gap-1 bg-slate-950 border border-slate-800 rounded-lg p-1.5', dataset: { help: 'wave.drivers' } }, [
        el('div', { class: 'flex items-center justify-between gap-2 text-[11px]' }, [
          el('span', { class: 'font-mono font-bold text-amber-300', text: t('wave.driver.n', idx + 1) }),
          el('button', { class: 'text-slate-500 hover:text-rose-400 font-bold px-1', text: '✕', dataset: { help: 'wave.drivers' }, on: { click: () => { editWave((d) => { d.drivers.splice(idx, 1); }); commit(); } } }),
        ]),
        el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
          sl('x', 'wave.drivers', 0, 1, 0.005),
          sl('hz', 'wave.driver.hz', 0.05, 12, 0.05, 'Hz'),
          sl('amp', 'wave.drivers', -1, 1, 0.01),
          sl('t0', 'wave.driver.time', 0, 120, 0.1, 's'),
          sl('dur', 'wave.driver.time', 0, 120, 0.1, 's'),
          sl('vel', 'wave.driver.vel', -60, 60, 0.5, 'st/s'),
        ]),
      ]);
    });
    return el('section', { class: SECTION }, [
      el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
        el('h3', { class: `${H3} text-amber-300 mr-auto`, text: t('wave.driversTitle'), dataset: { help: 'wave.drivers' } }),
        el('button', { class: BTN, text: `+ ${t('wave.driver.add')}`, dataset: { help: 'wave.drivers' }, on: { click: () => {
          if (P().drivers.length >= WAVE_MAX_DRIVERS) { hooks.showToast(t('wave.maxDrivers', WAVE_MAX_DRIVERS), 'error'); return; }
          editWave((d) => { d.drivers.push(createWaveDriver({ x: Number((0.3 + 0.4 * Math.random()).toFixed(3)), dur: Math.min(4, d.length) })); });
          commit();
        } } }),
      ]),
      cards.length ? null : el('span', { class: 'text-[11px] text-slate-500', text: t('wave.driversEmpty') }),
      ...cards,
    ]);
  }

  // ------------------------------------------------------------------ composing media (wave-compose.js)
  function buildComposeRack() {
    const p = P();
    const c = p.compose;
    const eqs = waveMediumEqs(p);
    const many = c.media.length > 1;
    const L = (i) => P().compose.links[i];
    const setL = (i, k) => (val, ck) => editWave((d) => { if (d.compose.links[i]) d.compose.links[i][k] = val; }, { coalesceKey: ck });
    const note = (text, tone = 'text-slate-400', help = 'wave.cmp') => el('div', { class: `text-[10px] font-mono ${tone}`, dataset: { help }, text });
    const cards = c.media.map((_, i) => {
      const name = WAVE_COMPOSE_NAMES[i];
      const editing = i === c.slot;
      const head = el('div', { class: 'flex flex-wrap items-center gap-1.5 text-[11px]' }, [
        el('button', {
          class: `px-2 py-0.5 rounded-lg border font-mono font-bold ${editing ? 'bg-cyan-600 border-cyan-400 text-white' : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'}`,
          text: `${editing ? '✎ ' : ''}${name} · ${t(`wave.eq.${eqs[i]}`)}`, dataset: { help: 'wave.cmp.edit' },
          on: { click: () => { editWave((d) => selectWaveMedium(d, i)); commit(); } },
        }),
        i === 0 ? el('span', { class: 'text-slate-500', text: t('wave.cmp.base') }) : toggle('wave.cmp.linkOn', 'wave.cmp.linkOn', () => !!L(i)?.on, () => { editWave((d) => { d.compose.links[i].on = !d.compose.links[i].on; }); commit(); }),
        i === 0 ? null : el('button', { class: 'ml-auto text-slate-500 hover:text-rose-400 font-bold px-1', text: '✕', dataset: { help: 'wave.cmp' }, on: { click: () => { editWave((d) => removeWaveMedium(d, i)); commit(); } } }),
      ]);
      if (i === 0) return el('div', { class: 'flex flex-col gap-1 bg-slate-950 border border-slate-800 rounded-lg p-1.5' }, [head]);
      const l = c.links[i];
      const sl = (k, help, min, max, step, unit = '') => slider(`wave.cmp.${k}`, help, () => num(L(i)?.[k]), setL(i, k), { min, max, step, unit, accent: 'accent-cyan', id: `cmp.${k}.${i}`, compact: true });
      const sel = (k, list, help) => labelled(`wave.cmp.${k}`, select(help, list.map((v) => [v, t(`wave.cmp.${k}.${v}`)]), () => L(i)?.[k], (val) => editWave((d) => { d.compose.links[i][k] = val; })), help);
      const terms = l.op === 'terms';
      const feedOk = waveFeedOk(eqs[i], l.feed);
      const body = [
        el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
          sel('op', WAVE_COMPOSE_OPS, 'wave.cmp.op'),
          sl('amount', 'wave.cmp.amount', 0, 2, 0.01),
          terms ? null : sel('feed', WAVE_COMPOSE_FEEDS, 'wave.cmp.feed'),
          terms || l.feed === 'none' ? null : sl('feedAmt', 'wave.cmp.feedAmt', -2, 2, 0.01),
          sel('where', WAVE_COMPOSE_WHERE, 'wave.cmp.where'),
        ]),
      ];
      if (terms && !waveTermsOk(eqs[0], eqs[i])) body.push(note(t('wave.cmp.note.terms'), 'text-amber-300', 'wave.cmp.op'));
      else if (terms) body.push(note(t('wave.cmp.note.oneSim'), 'text-slate-400', 'wave.cmp.op'));
      if (l.op === 'warpX') body.push(note(t('wave.cmp.note.warpX', WAVE_WARP_ST), 'text-slate-400', 'wave.cmp.op'));
      if (l.op === 'warpT') body.push(note(t('wave.cmp.note.warpT', WAVE_WARP_SEC), 'text-slate-400', 'wave.cmp.op'));
      if (!terms && !feedOk) body.push(note(t('wave.cmp.note.feed', t(`wave.cmp.feed.${l.feed}`), t(`wave.eq.${eqs[i]}`)), 'text-amber-300', 'wave.cmp.feed'));
      if (l.where === 'region') {
        body.push(el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1', dataset: { help: 'wave.cmp.where' } }, [
          sl('x0', 'wave.cmp.region', 0, 1, 0.01), sl('x1', 'wave.cmp.region', 0, 1, 0.01),
          sl('t0', 'wave.cmp.region', 0, 1, 0.01), sl('t1', 'wave.cmp.region', 0, 1, 0.01),
          sl('fx', 'wave.cmp.feather', 0, 24, 0.25, 'st'), sl('ft', 'wave.cmp.feather', 0, 30, 0.1, 's'),
        ]));
        const span = p.pHi - p.pLo;
        const rd = el('div', { class: 'text-[10px] font-mono text-slate-400', dataset: { help: 'wave.cmp.region' } });
        sink.push(() => {
          const k = L(i);
          const d = P();
          if (k) rd.textContent = `${midiToNoteName(d.pLo + k.x0 * span)} – ${midiToNoteName(d.pLo + k.x1 * span)} · ${(k.t0 * d.length).toFixed(1)} – ${(k.t1 * d.length).toFixed(1)} s`;
        });
        body.push(rd);
      }
      return el('div', { class: `flex flex-col gap-1 bg-slate-950 border rounded-lg p-1.5 ${editing ? 'border-cyan-700' : 'border-slate-800'}` }, [head, ...body]);
    });
    return el('section', { class: SECTION, dataset: { help: 'wave.cmp' } }, [
      el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
        el('h3', { class: `${H3} text-cyan-300 mr-auto`, text: t('wave.cmp.title'), dataset: { help: 'wave.cmp' } }),
        many ? toggle('wave.cmp.on', 'wave.cmp.on', () => !!P().compose.on, () => { editWave((d) => { d.compose.on = !d.compose.on; }); commit(); }) : null,
        el('button', { class: BTN, text: `+ ${t('wave.cmp.add')}`, dataset: { help: 'wave.cmp.add' }, on: { click: () => {
          if (P().compose.media.length >= WAVE_COMPOSE_MAX) { hooks.showToast(t('wave.cmp.max', WAVE_COMPOSE_MAX), 'error'); return; }
          editWave((d) => { addWaveMedium(d); });
          commit();
          hooks.showToast(t('wave.cmp.added', WAVE_COMPOSE_NAMES[P().compose.slot]));
        } } }),
      ]),
      many ? null : el('span', { class: 'text-[11px] text-slate-500', text: t('wave.cmp.empty') }),
      ...(many ? cards : []),
      many ? note(waveComposeActive(p) ? t('wave.cmp.editing', WAVE_COMPOSE_NAMES[c.slot]) : t('wave.cmp.solo', WAVE_COMPOSE_NAMES[c.slot]), waveComposeActive(p) ? 'text-cyan-300/80' : 'text-amber-300') : null,
    ]);
  }

  // ------------------------------------------------------------------ sonification
  function buildSonifyRack() {
    const note = el('span', { class: 'text-[11px] text-slate-400' });
    sink.push(() => { note.textContent = t(`wave.modeNote.${P().sonify.mode}`); });
    // Shared timbre synthesis editor: Mix | ƒ(x), same as the Glissando Studio (ui/timbre-editor.js).
    // 공용 음색 합성 편집기: 믹스 | ƒ(x) — 글리산도 스튜디오와 동일
    const timbreEd = createTimbreEditor({ get: () => P().timbre, edit: (fn, k) => editWave((d) => { fn(d.timbre); }, { coalesceKey: k }), idPrefix: 'wave-timbre' });
    sink.push(timbreEd.sync);
    const timbre = el('div', { class: 'min-w-0', dataset: { help: 'wave.timbre' } }, [timbreEd.root]);
    return el('section', { class: SECTION }, [
      el('h3', { class: `${H3} text-violet-300`, text: t('wave.sonifyTitle') }),
      segment([['spectral', t('wave.mode.spectral'), 'wave.mode.spectral'], ['ridge', t('wave.mode.ridge'), 'wave.mode.ridge']], () => P().sonify.mode, (mode) => editWave((d) => { d.sonify.mode = mode; }), 'violet'),
      note,
      el('div', { class: 'grid grid-cols-2 gap-2' }, [
        lvl(2, labelled('wave.source', select('wave.source', WAVE_SOURCES.map((s) => [s, t(`wave.source.${s}`)]), () => P().sonify.source, (val) => editWave((d) => { d.sonify.source = val; })), 'wave.source')),
        lvl(3, labelled('wave.engineSel', select('wave.engineSel', WAVE_ENGINES.map((s) => [s, t(`wave.engine.${s}`)]), () => P().sonify.engine, (val) => editWave((d) => { d.sonify.engine = val; })), 'wave.engineSel')),
      ]),
      el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
        slider('wave.gain', 'wave.gain', sonNum('gain'), setSonNum('gain'), { min: 0, max: 4, step: 0.05, accent: 'accent-violet' }),
        slider('wave.ampPower', 'wave.ampPower', sonNum('ampPower'), setSonNum('ampPower'), { level: 2, min: 0.25, max: 4, step: 0.05, accent: 'accent-violet' }),
        slider('wave.floor', 'wave.floor', sonNum('floor'), setSonNum('floor'), { level: 3, min: 0, max: 0.2, step: 0.001, accent: 'accent-violet' }),
        slider('wave.stereo', 'wave.stereo', sonNum('stereo'), setSonNum('stereo'), { level: 2, min: 0, max: 1, step: 0.05, accent: 'accent-violet' }),
      ]),
      el('h3', { class: `${H3} text-slate-300 pt-1`, text: t('wave.ridgeTitle') }),
      el('div', { class: 'grid grid-cols-2 gap-x-3 gap-y-1' }, [
        slider('wave.peakThresh', 'wave.peakThresh', sonNum('peakThresh'), setSonNum('peakThresh'), { level: 2, min: 0.01, max: 0.95, step: 0.01 }),
        slider('wave.maxTracks', 'wave.maxTracks', sonNum('maxTracks'), (val, ck) => editWave((d) => { d.sonify.maxTracks = Math.round(val); }, { coalesceKey: ck }), { level: 2, min: 1, max: WAVE_MAX_TRACKS, step: 1 }),
        slider('wave.maxJump', 'wave.maxJump', sonNum('maxJump'), setSonNum('maxJump'), { level: 3, min: 0.1, max: 12, step: 0.1, unit: 'st' }),
        slider('wave.maxGap', 'wave.maxGap', sonNum('maxGap'), setSonNum('maxGap'), { level: 3, min: 0, max: 2, step: 0.05, unit: 's' }),
      ]),
      el('h3', { class: `${H3} text-slate-300 pt-1`, text: t('wave.timbreTitle'), dataset: { help: 'wave.timbre' } }),
      timbre,
    ]);
  }

  // ------------------------------------------------------------------ build / render
  function buildStatic() {
    staticSync = [];
    sink = staticSync;
    canvases?.destroy();
    hosts = { init: el('div', { class: 'min-w-0' }), driver: el('div', { class: 'min-w-0' }), eq: el('div', { class: 'min-w-0' }), compose: el('div', { class: 'min-w-0' }) };
    root.replaceChildren(
      buildStrip(),
      el('div', { class: 'grid grid-cols-1 lg:grid-cols-12 gap-3' }, [
        buildCanvasCol(),
        el('div', { class: 'lg:col-span-5 flex flex-col gap-3 min-w-0' }, [hosts.compose, hosts.eq, buildSonifyRack(), ((r) => { sink.push(r.sync); return r.root; })(createStudioTremoloRack({ get: getWaveParams, edit: editWave, studio: 'wave' })), ((r) => { sink.push(r.sync); return r.root; })(createLegatoRack({ get: getWaveParams, edit: editWave, studio: 'wave' })), ((r) => { sink.push(r.sync); return r.root; })(createLineMixRack({ studio: 'wave', get: getWaveParams, edit: editWave }))]),
      ]),
    );
  }

  /**
   * The medium c(x) as an envelope window (x = place on the string, lowest … highest pitch; y = cLo … cHi): the same
   * points as the handles on the canvas, plus curvature handles, shapes, reverse / invert, copy / paste.
   * 매질 c(x)의 엔벨로프 창 (x = 줄 위의 자리, y = cLo … cHi): 캔버스의 점과 같은 점 + 곡률 핸들 · 모양 · 반전 · 복사.
   */
  function mediumWindow() {
    cWin?.destroy();
    cWin = createEnvelopeWindow({
      title: t('wave.cEnv'), color: '#fbbf24', def: { unit: '×', lo: 0.1, hi: 4 }, toggle: false, domains: null, id: 'wave-c',
      get: () => { const p = P(); return p?.c ? { on: true, domain: null, dom: null, min: p.cLo, max: p.cHi, scale: 'lin', curve: p.c } : null; },
      edit: (fn, ck) => editWave((d) => {
        const v = { on: true, domain: null, dom: null, min: d.cLo, max: d.cHi, scale: 'lin', curve: d.c };
        fn(v);
        const pts = v.curve?.engine === 'custom' && Array.isArray(v.curve.customPoints) ? v.curve.customPoints : null;
        if (pts) d.c = { engine: 'custom', customPoints: pts.length > WAVE_C_MAX_POINTS ? [...pts.slice(0, WAVE_C_MAX_POINTS - 1), pts[pts.length - 1]] : pts };
        d.cLo = Math.min(4, Math.max(0.1, v.min));
        d.cHi = Math.min(4, Math.max(0.1, v.max));
      }, { coalesceKey: ck }),
      commit, info: () => ({ range: [0, 1] }), toast: (m) => hooks.showToast?.(m),
    });
    // x is the place on the string (0 … 1): no x-range boxes / x는 줄 위의 자리 (0 … 1): x 범위 칸 없음
    for (const n of cWin.root.querySelectorAll('input[data-help="env.xrange"]')) { n.hidden = true; if (n.nextElementSibling?.textContent === '…') n.nextElementSibling.hidden = true; }
    sink.push(cWin.sync);
    return el('div', { class: 'rounded-lg border border-amber-900/40 bg-slate-950/50 p-1.5', dataset: { help: 'wave.cEnv' } }, [cWin.root]);
  }

  function buildRacks() {
    rackSync = [];
    sink = rackSync;
    hosts.init.replaceChildren(buildInitRack());
    hosts.driver.replaceChildren(buildDriverRack());
    hosts.eq.replaceChildren(buildEquationRack(P()));
    hosts.compose.replaceChildren(buildComposeRack());
  }

  const structureKey = () => {
    const p = P();
    const e = p.edge;
    const cm = p.compose;
    const cmKey = [cm.on, cm.slot, waveMediumEqs(p).join(','), cm.links.map((l) => (l ? `${l.op}${l.feed}${l.where}` : '')).join(',')].join('/');
    return [p.eq, p.qm?.V, p.init.map((it) => it.kind).join(','), p.drivers.length, e.link, e.lo.env, e.lo.shake, e.hi.env, e.hi.shake, cmKey].join('|');
  };

  return {
    render() {
      const lang = getLang();
      const k = structureKey();
      if (lang !== langKey || !hosts) { langKey = lang; rackKey = ''; buildStatic(); }
      if (k !== rackKey) { rackKey = k; buildRacks(); }
      for (const fn of staticSync) fn();
      for (const fn of rackSync) fn();
      canvases?.render();
    },
    fit: fitWave,
    destroy() {
      canvases?.destroy();
      canvases = null;
      cWin?.destroy();
      cWin = null;
      hosts = null;
      root.replaceChildren();
      langKey = '';
      rackKey = '';
    },
  };
}
