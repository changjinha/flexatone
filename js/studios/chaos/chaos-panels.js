/**
 * Flexatone — studios/chaos/chaos-panels.js
 * Chaos Studio UI tier: workspace DOM (header / actions, canvases, system · ensemble · mapping ·
 * discrete · sound racks). Mounted by ui/studio-host.js when the Chaos tab is active.
 * 카오스 스튜디오 작업 공간 DOM (헤더·액션, 캔버스, 시스템·앙상블·매핑·이산·음색 랙).
 *
 * Every control carries data-help="chaos.…" (Alt-hover inspector; entries registered into
 * HELP_DB below), and every number input is picked up by ui/number-scrub.js.
 * 모든 컨트롤에 data-help가 있으며 숫자 입력은 number-scrub이 처리.
 */

import { createLineMixRack } from '../../ui/line-mix-rack.js';
import { clamp, roundTo } from '../../core/math-utils.js';
import { t, getLang, pickLocalized } from '../../core/i18n.js';
import { endHistoryGesture, registerSelfCheck } from '../../core/state.js';
import { StudioRegistry } from '../registry.js';
import { el, num } from '../../ui/panels.js';
import { createStudioControls, STUDIO_BTN as BTN, STUDIO_SELECT, lvl } from '../../ui/studio-controls.js';
import { createLocateButtons } from '../../ui/locate-tool.js';
import { withStudioDefaults } from '../../ui/slider-reset.js';
import { createStudioTremoloRack } from '../../ui/studio-tremolo.js';
import { createLegatoRack } from '../../ui/legato-rack.js'; // Legato Join toolbox (① Generate) / 레가토 연결 툴박스
import { createZoomBar } from '../../ui/view-nav.js';
import { createTimbreEditor } from '../../ui/timbre-editor.js';
import { HELP_DB } from '../../ui/option-inspector.js';
import { chaosFinalEquation, chaosSymOf } from './chaos-formula.js';
import '../../ui/curve-slot.js'; // the "Final function" labels and help / "최종 함수" 문구와 도움말
import { createSendButton, createReceiveUnavailable } from '../../ui/trajectory-ui.js';
import {
  CHAOS_SYSTEMS, CHAOS_FAMILIES, chaosFamilyOf, chaosSystemsByFamily, MAX_CHAOS_VOICES, PITCH_CURVES, QUANTIZE_MODES, SCALES, DISCRETE_MODES, NORMALIZE_MODES, PROJECTIONS,
  getChaosSystem, systemSources, getBakeCount, getMapCount, normalizeEnvLane, createEnvLane, chaosParamDef, axisEnvDefOf,
  AXIS_IDS, AXIS_TARGETS, axisTargets, assignAxisChannel, axisDirection, axisAngles, dirFromAngles, defaultChaosAxes, AXIS_CENTER_RANGE, AXIS_LEN_RANGE,
  AXES_GROUP_ROT, AXES_GROUP_LEN, defaultAxesGroup, resolveAxesGroup, transformAxesGroup, axisEnvDef, axisEnvStatic,
} from './chaos-engine.js';
import { registerVideoVariants } from '../../ui/studio-video.js';
import { CHAOS_USER_TEMPLATE, CHAOS_USER_KEYS, CHAOS_USER_KINDS, isChaosUserId, normalizeChaosUser, syncChaosUserVars, compileChaosUserEq, applyChaosUser } from './chaos-user.js';
import { sameFormulaVarNames } from '../../core/formula.js';
import { createFormulaInput, formulaVarRange, formulaErrorText } from '../../ui/formula-input.js';
import { CHAOS_ID, CHAOS_COLORS, PRESET_IDS, getChaosParams, editChaos, getChaosBake, setChaosSystem, applyChaosPreset, createDefaultChaosParams, chaosVoiceTimbre, chaosVoiceHasOwnSample, editChaosSample, clearChaosVoiceSample } from '../chaos-studio.js';
import { createEnvelopeWindow } from '../../ui/envelope-window.js';
import { wideCheckbox } from '../../ui/wide-toggle.js';
import { isWide, toggleWide } from '../../core/wide-range.js';
import { createChaosCanvases, chaosParamsAt, chaosShownSec, AXIS_COLORS, PORTRAIT_ZOOM, PORTRAIT_PAN, portraitZoomOf, portraitPanOf, portraitTurnOf, editPortraitView } from './chaos-canvases.js';
import { createViewScrollBar } from '../../ui/view-scroll.js';
import { VIEW_TURN, view3dOf, viewSettingsOf, viewKeyOf } from '../../core/view-rotation.js';
import { createViewKeyBar } from '../../ui/view-rotation.js';
import { createLiveView, LIVE_VIEW } from '../../ui/live-view.js';
import { isChaosPlaying, refreshChaosLive, exportChaosJson, exportChaosWav, restartChaosAudio } from './chaos-audio.js';
import { CHAOS_HELP, CHAOS_HELP_KEYS } from './chaos-i18n.js';

// Help entries → the shared inspector DB (ui tier). / 도움말을 공용 DB에 등록
for (const [k, v] of Object.entries(CHAOS_HELP)) HELP_DB[k] = v;

registerSelfCheck('Chaos: every help key has EN/KO help, every label has EN/KO text', (a) => {
  const missing = CHAOS_HELP_KEYS.filter((k) => !HELP_DB[k]?.en?.title || !HELP_DB[k]?.ko?.title);
  a.ok(!missing.length, `missing help: ${missing.join(', ')}`);
}, { group: 'studio' });

// The portrait's projections, for the video export: each time range of the monitor can show another one
// (x–z / x–y / y–z / 3D), switched or faded. / 동영상 내보내기: 초상 모니터의 구간마다 다른 투영 (전환 또는 페이드)
let liveCanvases = null;
registerVideoVariants(CHAOS_ID, () => (liveCanvases ? [{
  canvas: liveCanvases.portrait,
  id: 'proj',
  options: PROJECTIONS.map((p) => [p, t(`chaos.proj.${p}`)]),
  draw: (v) => liveCanvases?.drawPortraitAs(v),
}] : []));

const SECTION = 'bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col gap-2';
const symOf = chaosSymOf; // shared table: chaos-formula.js / 공용 기호표
/** Help key of a system (every user system shares one). / 시스템 도움말 키 */
const sysHelp = (s) => `chaos.sys.${s?.user ? CHAOS_USER_TEMPLATE : s?.id}`;

/** Presets grouped by the family of the system they use (worked out once). / 프리셋을 그 시스템의 패밀리로 묶음 */
let presetFamilies = null;
function presetGroups() {
  if (!presetFamilies) {
    presetFamilies = new Map();
    for (const id of PRESET_IDS) presetFamilies.set(id, chaosFamilyOf(applyChaosPreset(createDefaultChaosParams(), id).system));
  }
  return CHAOS_FAMILIES.map((family) => ({ group: t(`chaos.family.${family}`), options: PRESET_IDS.filter((id) => presetFamilies.get(id) === family).map((id) => [id, t(`chaos.preset.${id}`)]) })).filter((g) => g.options.length);
}

/**
 * Mount the Chaos workspace into `root`. / 카오스 작업 공간 마운트
 * @returns {{ render: (scopes: Set<string>) => void, destroy: () => void, fit: () => void }}
 */
export function mountChaosWorkspace(root, hooks) {
  let syncers = [];
  const envWindows = []; // envelope windows of the system parameters (destroyed on rebuild) / 파라미터 엔벨로프 창
  let key = '';
  let canvases = null;
  let cur = getChaosParams(); // document of the current render / 현재 렌더의 문서
  let sampleTarget = null; // Sampler panel: null = shared sample, i = voice i's own / 샘플러 패널 대상
  let bake = null;
  // Portrait turn / scroll: monitors only while moving, one write at the end (ui/live-view.js) / 초상 회전·스크롤: 움직이는 동안 모니터만, 끝에 한 번 기록
  const liveView = createLiveView({ keys: ['view'], doc: () => cur, commit: (fn) => editChaos(fn, { history: false }), redraw: () => hooks.requestRender([LIVE_VIEW]) });
  const commit = () => endHistoryGesture();

  // Getters read `cur` (the document of the current render): the default probe swaps it for the default document
  // 게터가 cur를 읽으므로 기본값 조회 시 cur를 기본 문서로 잠시 교체
  const probe = (get) => { const keep = cur; try { cur = withStudioDefaults(() => getChaosParams(), CHAOS_ID); const v = Number(get()); return Number.isFinite(v) ? v : null; } catch { return null; } finally { cur = keep; } };
  const { slider, toggle, select, segment, labelled } = createStudioControls({ push: (fn) => syncers.push(fn), commit, probe, keyOf: (label, help) => `chaos:${label}:${help}`, selectClass: `${STUDIO_SELECT} min-w-0` });
  const showIf = (node, pred) => { syncers.push(() => node.classList.toggle('hidden', !pred())); return node; };

  const setTop = (k, opt = {}) => (val, ck) => editChaos((d) => { d[k] = val; d.preset = ''; }, { coalesceKey: ck, ...opt });
  /** Edit the user system's definition; the document follows to its system (chaos-user.js). / 사용자 시스템 정의 편집 */
  const editUser = (fn, ck = null) => editChaos((d) => { d.custom = normalizeChaosUser(d.custom); fn(d.custom); applyChaosUser(d); d.preset = ''; }, { coalesceKey: ck });
  const getTop = (k) => () => num(cur[k]);

  // ------------------------------------------------------------------ header
  function buildHeader() {
    const status = el('span', { class: 'px-2 py-0.5 rounded-full border text-[11px] font-mono', dataset: { help: 'chaos.status' } });
    const budget = el('span', { class: 'px-2 py-0.5 rounded-full bg-slate-800 text-[11px] text-slate-300 font-mono', dataset: { help: 'chaos.budget' } });
    syncers.push(() => {
      const A = bake.A;
      const bad = A.voices.map((v, i) => (v.diverged ? i + 1 : 0)).filter(Boolean);
      if (bad.length) {
        status.className = 'px-2 py-0.5 rounded-full border text-[11px] font-mono bg-rose-500/15 text-rose-300 border-rose-500/40';
        status.textContent = t('chaos.statusDiverged', bad.join(', '));
      } else {
        status.className = 'px-2 py-0.5 rounded-full border text-[11px] font-mono bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
        status.textContent = t('chaos.statusBaked', A.N, bake.M, A.bakeMs.toFixed(0), getBakeCount(), getMapCount());
      }
      budget.textContent = `${t('chaos.budgetLine', (A.steps / 1e6).toFixed(2), ((A.N * bake.M) / 1e3).toFixed(0))}${A.dtClamped ? ` · ${t('chaos.dtClamped', A.dt.toPrecision(3))}` : ''}`;
    });
    const presetSel = select('chaos.preset', [['', t('chaos.preset.custom')], ...presetGroups()], () => cur.preset || '', (id) => {
      if (!id) return;
      editChaos((d) => applyChaosPreset(d, id));
      hooks.showToast(t('chaos.presetApplied', t(`chaos.preset.${id}`)));
    });
    const bakeTo = (mode) => {
      const res = StudioRegistry.bakeVoices(CHAOS_ID, { mode });
      hooks.showToast(t('chaos.bakedToGliss', res.result?.length || 0, bake.A.N), 'info');
    };
    return el('section', { class: SECTION }, [
      el('div', { class: 'flex flex-wrap items-center justify-between gap-2' }, [
        el('div', { class: 'flex flex-wrap items-center gap-2 min-w-0' }, [
          el('h2', { class: 'text-xs font-bold uppercase tracking-wider text-fuchsia-300', text: t('studio.chaos'), dataset: { help: 'chaos.header' } }),
          el('span', { class: 'px-2 py-0.5 rounded-full bg-slate-800 text-[11px] text-slate-200', text: `${pickLocalized(getChaosSystem(cur.system).name)} · ${t('chaos.voiceCount', cur.voices)}` }),
          status,
          budget,
        ]),
        el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
          createReceiveUnavailable('traj.na.chaos'),
          createSendButton('chaos'), // this studio's lines → another studio / Master / 보내기
          labelled('chaos.presetLabel', presetSel, 'chaos.preset'),
          el('button', { class: BTN, text: `🎲 ${t('chaos.reseed')}`, dataset: { help: 'chaos.seedRoll' }, on: { click: () => { editChaos((d) => { d.seed = 1 + Math.floor(Math.random() * 9999); d.preset = ''; }); commit(); } } }),
          el('button', { class: 'px-2.5 py-1 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-[11px] font-semibold', text: `⇪ ${t('chaos.bakeGliss')}`, dataset: { help: 'chaos.bakeGliss' }, on: { click: () => bakeTo('replace') } }),
          el('button', { class: BTN, text: t('chaos.bakeAppend'), dataset: { help: 'chaos.bakeGliss' }, on: { click: () => bakeTo('append') } }),
          el('button', { class: BTN, text: `⤓ ${t('chaos.exportJson')}`, dataset: { help: 'chaos.exportJson' }, on: { click: () => { exportChaosJson(); hooks.showToast(t('chaos.jsonDone')); } } }),
          el('button', { class: BTN, text: `⤓ ${t('chaos.exportWav')}`, dataset: { help: 'chaos.exportWav' }, on: { click: async () => {
            hooks.showToast(t('toast.wavStart'));
            try { const r = await exportChaosWav(); hooks.showToast(r.ok ? t('toast.wavDone', r.filename) : r.message, r.ok ? 'info' : 'error'); } catch (err) { console.error(err); hooks.showToast(String(err.message || err), 'error'); }
          } } }),
        ]),
      ]),
    ]);
  }

  // ------------------------------------------------------------------ canvases
  function buildCanvasCol(sys) {
    const portrait = el('canvas', { class: 'w-full h-[320px] rounded-lg bg-slate-950 block touch-none', dataset: { help: 'chaos.portrait' } });
    const pitch = el('canvas', { class: 'w-full h-[230px] rounded-lg bg-slate-950 block', dataset: { help: 'chaos.pitchCanvas' } });
    const diverge = el('canvas', { class: 'w-full h-[170px] rounded-lg bg-slate-950 block', dataset: { help: 'chaos.divergeCanvas' } });
    const bif = el('canvas', { class: 'w-full h-[140px] rounded-lg bg-slate-950 block', dataset: { help: 'chaos.bif' } });
    const analysis = el('span', { class: 'text-[11px] font-mono text-amber-200', dataset: { help: 'chaos.analysis' } });
    syncers.push(() => {
      const A = bake.A;
      const unit = A.kind === 'map' ? t('chaos.perIter') : t('chaos.perSec');
      const l = Number.isFinite(A.lyapunov) ? A.lyapunov.toFixed(3) : '—';
      const f = Number.isFinite(A.fitSlope) ? A.fitSlope.toFixed(3) : '—';
      const dv = A.divergeSec !== null ? t('chaos.divergeAt', A.divergeSec.toFixed(2), A.divergeSim.toFixed(1)) : t('chaos.noDiverge');
      analysis.textContent = `λmax ≈ ${l} ${unit} · ${t('chaos.fitSlope')} ${f} · ${dv}`;
    });
    let rot = null;
    // ◆ Key: drag turns the scene, ✓ Set writes the pose as Timeline ⟳ view-rotation nodes at the playhead (ui/view-rotation.js)
    // ◆ 키: 드래그가 장면을 돌리고 ✓ 확정이 재생 위치에 시점 회전 노드로 기록
    const keyBar = createViewKeyBar('chaos', {
      sec: () => (bake?.A ? chaosShownSec(bake.A) : 0),
      camera: () => view3dOf('chaos').camera(),
      usable: () => (cur.view.proj !== '3d' ? t('vk.only3d') : viewSettingsOf(viewKeyOf('chaos')).tour.on ? t('vk.tour') : ''),
      redraw: () => hooks.requestRender(['chaos']),
      liveRedraw: () => hooks.requestRender([LIVE_VIEW]), // pose drag: monitors only / 포즈 끌기: 모니터만
      toast: (m) => hooks.showToast(m),
    });
    syncers.push(keyBar.sync);
    canvases = liveCanvases = createChaosCanvases({ portrait, pitch, diverge, bif }, {
      requestRender: hooks.requestRender,
      liveRedraw: () => hooks.requestRender([LIVE_VIEW]),
      onRotate: (dy, dt, done) => {
        if (keyBar.active()) { if (!done) keyBar.drag(dy * 100, dt * 100); return; } // ◆ Key mode: turn the pose / 포즈 회전
        if (done) { rot = null; liveView.end(); return; } // one write per drag / 끌기마다 한 번 기록
        rot = rot || { yaw: num(cur.view.yaw), tilt: num(cur.view.tilt) };
        rot.yaw += dy;
        rot.tilt = clamp(rot.tilt + dt, -1.5, 1.5);
        liveView.set((d) => { d.view.yaw = roundTo(rot.yaw, 4); d.view.tilt = roundTo(rot.tilt, 4); }); // monitors only while turning / 도는 동안 모니터만
      },
      // Dragging an axis handle edits the document (one undo step per drag). / 축 핸들 드래그 = 문서 편집
      onAxis: (i, patch, done) => {
        if (done) { commit(); return; }
        editChaos((d) => { Object.assign(d.axes[i], patch); d.preset = ''; }, { coalesceKey: `chaos:axisDrag:${i}` });
      },
    });
    const axisEditBtn = toggle('chaos.axisEdit', 'chaos.axisEdit', () => !!cur.view.axesEdit, () => editChaos((d) => { d.view.axesEdit = !d.view.axesEdit; }, { history: false }));
    axisEditBtn.textContent = `✥ ${t('chaos.axisEdit')}`;
    const projSeg = segment('chaos.proj', PROJECTIONS.map((p) => [p, t(`chaos.proj.${p}`)]), () => cur.view.proj, (p) => editChaos((d) => { d.view.proj = p; }, { history: false }), 'sky');
    const trail = slider('chaos.trail', 'chaos.trail', () => num(cur.view.trailSec, 2.5), (v) => editChaos((d) => { d.view.trailSec = v; }, { history: false }), { min: 0.2, max: 10, step: 0.1, unit: 's', accent: 'accent-sky' });
    // Portrait: zoom − / + , Fit All (size 1, scroll back to the middle) and Reset (also turn 0°; in 3D the dragged
    // angle too), X / Y / Z scroll and turn sliders under it. All of it belongs to the selected projection only.
    // 초상: 확대 − / + , 전체 맞춤 (크기 1, 스크롤 가운데로), 리셋 (회전 0°까지, 3D는 끌어 돌린 각도도), 아래에
    // X / Y / Z 스크롤·회전 슬라이더 (ui/view-scroll.js). 모두 선택된 투영에만 적용.
    const viewEdit = (fn) => editChaos((d) => editPortraitView(d.view, fn), { history: false });
    const XYZ = { x: 0, y: 1, z: 2 };
    const portraitZoom = createZoomBar({
      onBoth: (f) => viewEdit((v) => { v.zoom = roundTo(clamp(v.zoom / f, PORTRAIT_ZOOM.min, PORTRAIT_ZOOM.max), 4); }),
      onFit: () => viewEdit((v) => { v.zoom = 1; v.pan = [0, 0, 0]; }),
      onReset: () => editChaos((d) => {
        editPortraitView(d.view, (v) => { v.zoom = 1; v.pan = [0, 0, 0]; v.turn = [0, 0, 0]; });
        if (d.view.proj === '3d') { const v0 = createDefaultChaosParams().view; d.view.yaw = v0.yaw; d.view.tilt = v0.tilt; }
      }, { history: false }),
      resetTip: () => t('chaos.viewReset.tip'),
    });
    const scrollBar = createViewScrollBar({
      studio: 'chaos', digits: 2,
      read: () => {
        const pan = portraitPanOf(cur.view);
        return Object.fromEntries(['x', 'y', 'z'].map((a, i) => [a, { value: pan[i], min: -PORTRAIT_PAN, max: PORTRAIT_PAN, step: 0.01, home: 0 }]));
      },
      // live while held, one write on release (ui/live-view.js) / 잡고 있는 동안 라이브, 놓을 때 한 번 기록
      set: (axis, val) => liveView.set((d) => editPortraitView(d.view, (v) => { v.pan[XYZ[axis]] = roundTo(val, 3); }), { settle: true }),
      done: () => liveView.end(),
      // static turn about X / Y / Z, in every projection / 축별 고정 회전 (모든 투영)
      turn: {
        read: () => { const r = portraitTurnOf(cur.view); return Object.fromEntries(['x', 'y', 'z'].map((a, i) => [a, { value: r[i], min: -VIEW_TURN, max: VIEW_TURN, step: 1, home: 0 }])); },
        set: (axis, val) => liveView.set((d) => editPortraitView(d.view, (v) => { v.turn[XYZ[axis]] = Math.round(val); }), { settle: true }),
      },
    });
    syncers.push(scrollBar.sync);
    const legend = el('div', { class: 'flex flex-wrap gap-1.5' }, Array.from({ length: cur.voices }, (_, i) => el('span', { class: 'flex items-center gap-1 text-[11px] text-slate-400 font-mono' }, [el('span', { class: 'w-2.5 h-2.5 rounded-full', style: `background:${CHAOS_COLORS[i % CHAOS_COLORS.length]}` }), String(i + 1)])));
    return el('div', { class: 'lg:col-span-7 flex flex-col gap-3 min-w-0' }, [
      el('section', { class: SECTION }, [
        el('div', { class: 'flex flex-wrap items-center justify-between gap-2' }, [
          el('h3', { class: 'text-xs font-semibold text-sky-300', text: t('chaos.portraitTitle'), dataset: { help: 'chaos.portrait' } }),
          projSeg,
          axisEditBtn,
          keyBar.btn,
          scrollBar.toggle,
          portraitZoom,
          el('div', { class: 'w-40' }, [trail]),
        ]),
        keyBar.bar,
        portrait,
        scrollBar,
        legend,
      ]),
      el('section', { class: SECTION }, [
        el('div', { class: 'flex flex-wrap items-center justify-between gap-2' }, [
          el('h3', { class: 'text-xs font-semibold text-emerald-300', text: t('chaos.pitchTitle'), dataset: { help: 'chaos.pitchCanvas' } }),
          el('span', { class: 'text-[11px] text-slate-500', text: t('view.navHint') }),
        ]),
        // Shared zoom toolbar (ui/view-nav.js) / 공용 줌 툴바
        el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [...createLocateButtons({ unavailable: 'locate.na.generated' }), createZoomBar({ onPitch: (f) => canvases?.zoomPitchCanvas('pitch', f), onTime: (f) => canvases?.zoomPitchCanvas('time', f), onBoth: (f) => canvases?.zoomPitchCanvas('both', f), onFit: () => canvases?.fit() })]), // Locate has nothing to move here: off, with the reason / 이동 도구: 꺼진 채 이유 표시
        pitch,
      ]),
      el('section', { class: SECTION }, [
        el('div', { class: 'flex flex-wrap items-center justify-between gap-2' }, [
          el('h3', { class: 'text-xs font-semibold text-rose-300', text: t('chaos.divergeTitle'), dataset: { help: 'chaos.divergeCanvas' } }),
          analysis,
        ]),
        // Shared zoom toolbar, time only (ui/view-nav.js) / 공용 줌 툴바, 시간 축만
        el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [createZoomBar({ onTime: (f) => canvases?.zoomDivergeTime(f), onFit: () => canvases?.fitDiverge() }), el('span', { class: 'text-[11px] text-slate-500', text: t('view.navHint') })]),
        diverge,
      ]),
      sys.kind === 'map' ? el('section', { class: SECTION }, [
        el('div', { class: 'flex flex-wrap items-center justify-between gap-2' }, [
          el('h3', { class: 'text-xs font-semibold text-violet-300', text: t('chaos.bifTitle'), dataset: { help: 'chaos.bif' } }),
          // zoom about the middle, drag the zoomed diagram to move it / 가운데 기준 확대, 확대한 뒤 드래그로 이동
          createZoomBar({ onBoth: (f) => canvases?.zoomBif(f), onFit: () => canvases?.fitBif() }),
        ]),
        bif,
      ]) : null,
    ]);
  }

  // ------------------------------------------------------------------ racks
  /** The equation with the values it runs with now (a swept parameter shows its range). / 지금 값을 넣은 방정식 */
  function finalEquation(sys) {
    const body = el('code', { class: 'block font-mono text-[11px] leading-snug text-sky-200 whitespace-pre-wrap break-words', dataset: { finalFormula: '1' } });
    let last = null;
    syncers.push(() => {
      const live = sys.user ? getChaosSystem(cur.system) : sys; // a user system changes with every typed letter / 사용자 시스템은 입력마다 바뀜
      const txt = chaosFinalEquation(live, cur, { now: liveParams(), ranges: paramRanges() });
      if (txt !== last) { last = txt; body.textContent = txt; }
    });
    return el('div', { class: 'flex flex-col gap-0.5 rounded border border-sky-900/60 bg-slate-950/70 px-2 py-1 min-w-0', title: t('final.tip'), dataset: { help: 'slot.final' } }, [
      el('span', { class: 'text-[9px] uppercase tracking-wider text-sky-400/80', text: t('final.title') }),
      body,
    ]);
  }

  // Moving parameters (sweep / envelope): value at the shown time, and the range each covers over the piece
  // 움직이는 파라미터(스윕·엔벨로프): 지금 보이는 시각의 값, 곡 동안 지나가는 범위
  const liveParams = () => (cur.view.followParams !== false && bake?.A?.paramVals ? chaosParamsAt(bake.A, chaosShownSec(bake.A)) : null);
  let rangeMemo = { id: -1, r: null };
  function paramRanges() {
    const A = bake?.A;
    if (!A?.paramVals) return null;
    if (rangeMemo.id !== A.bakeId) {
      const r = {};
      for (const id in A.paramVals) { let lo = Infinity; let hi = -Infinity; for (const v of A.paramVals[id]) { if (v < lo) lo = v; if (v > hi) hi = v; } r[id] = [lo, hi]; }
      rangeMemo = { id: A.bakeId, r };
    }
    return rangeMemo.r;
  }

  /**
   * One system parameter: slider, "Envelope" checkbox and — when checked — the envelope window (x = time of the
   * piece, y = the parameter). While the parameter moves, its slider is not a control: it shows the value at the
   * playhead (or the fixed value, with "follow" off).
   * 시스템 파라미터 하나: 슬라이더, 엔벨로프 체크박스, 체크하면 엔벨로프 창 (x = 곡 시간, y = 파라미터 값).
   */
  function paramRow(sys, p0) {
    const moving = () => !!bake?.A?.paramVals?.[p0.id];
    const pd = () => chaosParamDef(sys, cur, p0.id) || p0; // ×15 range when ticked / 체크하면 ×15 범위
    const p = pd();
    const sl = slider(symOf(p.id), sysHelp(sys), () => { const v = liveParams()?.[p.id]; return Number.isFinite(v) ? v : num(cur.params[p.id], p.default); }, (v, ck) => editChaos((d) => { d.params[p.id] = v; d.preset = ''; }, { coalesceKey: ck }), { min: p.min, max: p.max, step: p.step, raw: true, accent: 'accent-fuchsia', def: p.default, limits: () => { const q = pd(); return [q.min, q.max]; } });
    sl.classList.add('flex-1', 'min-w-0');
    const inputs = [...sl.querySelectorAll('input')];
    syncers.push(() => {
      const mv = moving();
      for (const n of inputs) n.disabled = mv;
      sl.classList.toggle('opacity-70', mv);
      sl.title = mv ? t('chaos.paramMoving') : '';
    });
    const envOn = () => !!cur.env?.[p.id]?.on;
    const box = el('input', { type: 'checkbox', class: 'accent-fuchsia-500', dataset: { chaosEnv: p.id }, on: { change: () => {
      editChaos((d) => {
        const old = d.env?.[p.id];
        d.env = { ...(d.env || {}), [p.id]: old ? { ...old, on: !old.on } : createEnvLane(chaosParamDef(sys, d, p.id) || p0, num(d.params[p.id], p.default)) };
        d.preset = '';
      });
      commit();
    } } });
    syncers.push(() => { box.checked = envOn(); });
    const wide = wideCheckbox({ get: () => isWide(cur, p.id), toggle: () => { editChaos((d) => { toggleWide(d, p.id); d.preset = ''; }); commit(); }, push: (fn) => syncers.push(fn), dataset: { chaosWide: p.id } });
    const head = el('div', { class: 'flex items-end gap-2' }, [
      sl,
      el('label', { class: 'flex items-center gap-1 pb-0.5 text-[10px] text-slate-400 cursor-pointer shrink-0', dataset: { help: 'chaos.env' } }, [box, el('span', { text: t('chaos.env') })]),
      wide,
    ]);
    // user system: the variable's min / max under its slider / 사용자 시스템: 슬라이더 아래 최소 / 최대
    const range = sys.user ? formulaVarRange({
      get: () => (cur.custom?.vars || []).find((v) => v.name === p.id),
      edit: (fn) => editUser((c) => { const v = c.vars.find((x) => x.name === p.id); if (v) fn(v); }),
      commit, push: (fn) => syncers.push(fn),
    }) : null;
    if (!envOn()) return range ? el('div', { class: 'flex flex-col gap-0.5' }, [head, range]) : head;
    const w = createEnvelopeWindow({
      title: `${symOf(p.id)} — ${t('chaos.env')}`, color: '#e879f9', def: { unit: '', lo: p.min, hi: p.max }, limits: () => { const q = pd(); return [q.min, q.max]; }, toggle: false, domains: null,
      get: () => (cur.env?.[p.id]?.on ? normalizeEnvLane(pd(), cur.env[p.id]) : null),
      edit: (fn, ck) => editChaos((d) => { const l = normalizeEnvLane(chaosParamDef(sys, d, p.id) || p0, d.env?.[p.id]); fn(l); d.env = { ...(d.env || {}), [p.id]: l }; d.preset = ''; }, { coalesceKey: ck }),
      commit, info: () => ({ range: [0, Math.max(1, num(cur.duration, 30))], marker: bake?.A ? chaosShownSec(bake.A) : 0 }), toast: (m) => hooks.showToast(m), id: `chaos-env-${p.id}`,
    });
    syncers.push(w.sync);
    envWindows.push(w);
    return el('div', { class: 'flex flex-col gap-1.5' }, [head, range, el('div', { class: 'rounded-lg border border-fuchsia-900/50 bg-slate-950/50 p-1.5', dataset: { help: 'chaos.env' } }, [w.root])].filter(Boolean));
  }

  /**
   * The equations of the user system: flow / map, three typed equations of x, y, z, t, the start point. The variables
   * are found in the text and become the system's parameters (sliders above the sweep, chaos-user.js).
   * 사용자 시스템의 식: 흐름 / 사상, x y z t의 세 식, 시작점. 변수는 식에서 자동 인식 → 시스템 파라미터 (슬라이더).
   */
  function userSystemBlock() {
    const help = 'chaos.sys.custom';
    const def = () => cur.custom || normalizeChaosUser(null);
    const map = () => def().kind === 'map';
    const names = () => (map() ? ["x′ =", "y′ =", "z′ ="] : ['ẋ =', 'ẏ =', 'ż =']);
    const inputs = CHAOS_USER_KEYS.map((k, i) => createFormulaInput({
      key: `chaos:user:${k}`,
      label: names()[i],
      help,
      status: false,
      get: () => def()[k] ?? '',
      set: (text, ck) => editUser((c) => { c[k] = text; c.vars = syncChaosUserVars(c); }, ck),
      commit: () => { const c = def(); const next = syncChaosUserVars(c, true); if (!sameFormulaVarNames(next, c.vars)) editUser((x) => { x.vars = syncChaosUserVars(x, true); }); commit(); },
      check: () => compileChaosUserEq(def(), k),
      push: (fn) => syncers.push(fn),
    }));
    const status = el('div', { class: 'text-[10px] font-mono' });
    syncers.push(() => {
      const bad = CHAOS_USER_KEYS.map((k) => compileChaosUserEq(def(), k)).find((r) => !r.ok);
      status.textContent = formulaErrorText(bad?.error || null);
      status.className = `text-[10px] font-mono ${bad ? 'text-rose-400' : 'text-emerald-400'}`;
      inputs.forEach((fi, i) => { const lab = fi.root.querySelector('span'); if (lab) lab.textContent = names()[i]; });
    });
    const kindSeg = segment(help, CHAOS_USER_KINDS.map((k) => [k, t(`chaos.user.kind.${k}`)]), () => def().kind, (v) => editUser((c) => { c.kind = v; }), 'fuchsia');
    const ic = ['x', 'y', 'z'].map((ax, i) => slider(`${ax}₀`, help, () => num(def().ic?.[i]), (v, ck) => editUser((c) => { c.ic[i] = v; }, ck), { min: -20, max: 20, step: 0.01, raw: true, accent: 'accent-fuchsia', def: [0.1, 0, 0][i], compact: true }));
    return el('div', { class: 'flex flex-col gap-1.5 rounded-lg border border-fuchsia-900/50 bg-slate-950/40 p-2', dataset: { help } }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [el('span', { class: 'text-[11px] text-slate-300', text: t('chaos.user.title') }), kindSeg]),
      ...inputs.map((fi) => fi.root),
      status,
      el('p', { class: 'text-[10px] text-slate-500', text: t('chaos.user.hint') }),
      lvl(2, el('div', { class: 'grid grid-cols-3 gap-2' }, ic)),
      (cur.custom?.vars || []).length ? null : el('p', { class: 'text-[10px] text-amber-300', text: t('formula.noVars') }),
    ].filter(Boolean));
  }

  function buildSystemRack(sys) {
    // systems by family: a small heading, then its systems / 패밀리별: 작은 제목과 그 시스템들
    const sysBtn = (s) => el('button', {
      class: `px-1.5 py-1 rounded-md border text-[11px] truncate transition ${s.id === sys.id || (s.user && sys.user) ? 'bg-fuchsia-600 border-fuchsia-400 text-white font-semibold' : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'}`,
      text: pickLocalized(s.name),
      title: pickLocalized(s.name),
      dataset: { help: sysHelp(s) },
      on: { click: () => { if (s.id !== cur.system && !(s.user && sys.user)) { editChaos((d) => { setChaosSystem(d, s.id); d.preset = ''; }); commit(); } } },
    });
    const tabs = el('div', { class: 'flex flex-col gap-1.5', dataset: { chaosFamilies: '1' } }, chaosSystemsByFamily().map((g) => el('div', { class: 'flex flex-col gap-0.5', dataset: { family: g.family } }, [
      el('span', { class: `text-[10px] uppercase tracking-wider ${g.systems.some((s) => s.id === sys.id || (s.user && sys.user)) ? 'text-fuchsia-300' : 'text-slate-500'}`, text: t(`chaos.family.${g.family}`), title: t(`chaos.familyTip.${g.family}`) }),
      el('div', { class: 'grid grid-cols-3 gap-1' }, g.systems.map(sysBtn)),
    ])));
    const params = sys.params.map((p) => paramRow(sys, p));
    const followBox = el('input', { type: 'checkbox', class: 'accent-fuchsia-500', on: { change: () => editChaos((d) => { d.view.followParams = followBox.checked; }, { history: false }) } });
    syncers.push(() => { followBox.checked = cur.view.followParams !== false; });
    const liveBox = el('input', { type: 'checkbox', class: 'accent-fuchsia-500', on: { change: () => editChaos((d) => { d.view.livePortrait = liveBox.checked; }, { history: false }) } });
    syncers.push(() => { liveBox.checked = cur.view.livePortrait !== false; });
    const liveRow = el('label', { class: 'flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer', dataset: { help: 'chaos.livePortrait' } }, [liveBox, el('span', { text: t('chaos.livePortrait') })]);
    const followRow = el('label', { class: 'flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer', dataset: { help: 'chaos.followParams' } }, [followBox, el('span', { text: t('chaos.followParams') })]);
    const sw = () => cur.sweep;
    const sweepBody = el('div', { class: 'flex flex-col gap-1.5' }, [
      lvl(2, labelled('chaos.sweepParam', select('chaos.sweep', sys.params.map((p) => [p.id, symOf(p.id)]), () => sw().param, (v) => editChaos((d) => { const def = sys.params.find((q) => q.id === v); d.sweep = { ...d.sweep, param: v, from: def.min, to: def.max }; d.preset = ''; })), 'chaos.sweep')),
      ...['from', 'to'].map((k) => slider(`chaos.sweep.${k}`, 'chaos.sweep', () => num(sw()[k]), (v, ck) => editChaos((d) => { d.sweep[k] = v; d.preset = ''; }, { coalesceKey: ck }), (() => { const def = sys.params.find((q) => q.id === cur.sweep.param) || sys.params[0]; return { min: def.min, max: def.max, step: def.step, accent: 'accent-fuchsia' }; })())),
    ]);
    showIf(sweepBody, () => !!cur.sweep.on && sys.params.some((p) => p.id === cur.sweep.param));
    return el('section', { class: SECTION }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-fuchsia-300', text: t('chaos.systemTitle'), dataset: { help: 'chaos.system' } }),
        el('span', { class: 'text-[11px] text-slate-500', text: t(sys.kind === 'map' ? 'chaos.kind.map' : 'chaos.kind.flow') }),
      ]),
      tabs,
      sys.user ? userSystemBlock() : el('div', { class: 'text-[11px] font-mono text-slate-300 bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 break-words', text: sys.equation, dataset: { help: sysHelp(sys) } }),
      sys.equation && sys.params.length ? finalEquation(sys) : null,
      ...params,
      followRow,
      liveRow,
      el('div', { class: 'border-t border-slate-800 pt-2 flex flex-col gap-1.5' }, [
        el('div', { class: 'flex items-center justify-between gap-2' }, [
          el('span', { class: 'text-[11px] text-slate-300', text: t('chaos.sweepTitle'), dataset: { help: 'chaos.sweep' } }),
          toggle('chaos.sweepOn', 'chaos.sweep', () => !!cur.sweep.on, () => { editChaos((d) => { d.sweep.on = !d.sweep.on; if (!sys.params.some((p) => p.id === d.sweep.param)) { const p0 = sys.params[0]; Object.assign(d.sweep, { param: p0.id, from: p0.min, to: p0.max }); } d.preset = ''; }); commit(); }),
        ]),
        sweepBody,
      ]),
    ]);
  }

  function buildEnsembleRack(sys) {
    const flow = sys.kind === 'flow';
    return el('section', { class: SECTION }, [
      el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-sky-300', text: t('chaos.ensembleTitle'), dataset: { help: 'chaos.voices' } }),
      slider('chaos.voices', 'chaos.voices', getTop('voices'), setTop('voices'), { min: 1, max: MAX_CHAOS_VOICES, step: 1, integer: true }),
      slider('chaos.spread', 'chaos.spread', () => roundTo(Math.log10(num(cur.spread, 1e-6)), 2), (v, ck) => editChaos((d) => { d.spread = Number((10 ** v).toPrecision(4)); d.preset = ''; }, { coalesceKey: ck }), { min: -12, max: -1, step: 0.1, unit: 'log₁₀' }),
      slider('chaos.seed', 'chaos.seed', getTop('seed'), setTop('seed'), { level: 2, min: 0, max: 9999, step: 1, integer: true }),
      flow ? slider('chaos.dt', 'chaos.dt', getTop('dt'), setTop('dt'), { level: 3, min: 0.0005, max: 0.05, step: 0.0005 }) : null,
      slider(flow ? 'chaos.transient' : 'chaos.transientIter', 'chaos.transient', getTop('transient'), setTop('transient'), { level: 3, min: 0, max: flow ? 200 : 2000, step: flow ? 1 : 10 }),
      flow ? slider('chaos.simTime', 'chaos.simTime', getTop('simTime'), setTop('simTime'), { level: 3, min: 5, max: 1000, step: 1 }) : null,
      slider('chaos.duration', 'chaos.duration', getTop('duration'), setTop('duration'), { min: 2, max: 120, step: 0.5, unit: 's' }),
    ]);
  }

  function channelBlock(ch, sys, accent) {
    const g = () => cur.map[ch];
    const set = (k) => (v, ck) => editChaos((d) => { d.map[ch][k] = v; d.preset = ''; }, { coalesceKey: ck });
    const pitch = ch === 'pitch';
    const sources = [...systemSources(sys), ...AXIS_IDS].map((id) => [id, t(`chaos.src.${id}`)]);
    // A channel assigned to a 3-D axis shows that axis as its source. / 3D 축에 할당되면 소스 = 축
    // An axis can drive several channels: picking an axis here adds this channel to it. / 축 하나가 여러 채널을 움직일 수 있음: 여기서 축을 고르면 이 채널이 그 축에 추가됨
    const getSource = () => { const k = cur.axes.findIndex((a) => axisTargets(a).includes(ch)); return k >= 0 ? AXIS_IDS[k] : g().source; };
    const setSource = (v) => editChaos((d) => {
      const k = AXIS_IDS.indexOf(v);
      assignAxisChannel(d.axes, k, ch, k >= 0 ? 'add' : 'none');
      if (k < 0) d.map[ch].source = v;
      d.preset = '';
    });
    const rangeOpt = pitch ? { min: 12, max: 120, step: 1, unit: 'MIDI' } : { min: 0, max: 1, step: 0.01 };
    const rows = [
      el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [
        el('span', { class: `text-[11px] font-semibold ${accent} w-14`, text: t(`chaos.ch.${ch}`), dataset: { help: `chaos.map.${ch}` } }),
        select('chaos.map.source', sources, getSource, setSource),
        select('chaos.map.curve', PITCH_CURVES.map((c) => [c, t(`chaos.curve.${c}`)]), () => g().curve, (v) => editChaos((d) => { d.map[ch].curve = v; d.preset = ''; })),
        lvl(2, toggle('chaos.invert', 'chaos.map.invert', () => !!g().invert, () => { editChaos((d) => { d.map[ch].invert = !d.map[ch].invert; d.preset = ''; }); commit(); })),
        // auto fit: smallest … largest source value over the piece = Low … High / 자동 맞춤
        toggle('chaos.fit', 'chaos.map.fit', () => !!g().fit, () => { editChaos((d) => { d.map[ch].fit = !d.map[ch].fit; d.preset = ''; }); commit(); }),
      ]),
      el('div', { class: 'grid grid-cols-2 gap-x-3' }, [
        slider('chaos.lo', 'chaos.map.range', () => num(g().lo), set('lo'), rangeOpt),
        slider('chaos.hi', 'chaos.map.range', () => num(g().hi), set('hi'), rangeOpt),
      ]),
    ];
    if (pitch) {
      const scaleRow = el('div', { class: 'grid grid-cols-2 gap-2' }, [
        lvl(2, labelled('chaos.scale', select('chaos.map.quantize', Object.keys(SCALES).map((s) => [s, t(`chaos.scale.${s}`)]), () => g().scale, (v) => editChaos((d) => { d.map.pitch.scale = v; d.preset = ''; })), 'chaos.map.quantize')),
        lvl(2, labelled('chaos.root', select('chaos.map.quantize', ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'].map((n, i) => [String(i), n]), () => String(g().root ?? 0), (v) => editChaos((d) => { d.map.pitch.root = Number(v); d.preset = ''; })), 'chaos.map.quantize')),
      ]);
      showIf(scaleRow, () => cur.map.pitch.quantize === 'scale');
      // N-TET: steps per octave 1–72 (24 = quarter tones), anchored on the root / N평균율: 옥타브당 음 수, 으뜸음 기준
      const edoRow = el('div', { class: 'grid grid-cols-2 gap-2' }, [
        slider('chaos.edo', 'chaos.map.quantize', () => num(g().edo, 24), (v, ck) => editChaos((d) => { d.map.pitch.edo = Math.round(v); d.preset = ''; }, { coalesceKey: ck }), { min: 1, max: 72, step: 1, accent: 'accent-emerald' }),
        lvl(2, labelled('chaos.root', select('chaos.map.quantize', ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'].map((n, i) => [String(i), n]), () => String(g().root ?? 0), (v) => editChaos((d) => { d.map.pitch.root = Number(v); d.preset = ''; })), 'chaos.map.quantize')),
      ]);
      showIf(edoRow, () => cur.map.pitch.quantize === 'edo');
      const quantAmt = slider('chaos.quantAmt', 'chaos.map.quantAmt', () => roundTo(num(g().quantAmt, 1) * 100, 1), (v, ck) => editChaos((d) => { d.map.pitch.quantAmt = roundTo(v / 100, 4); d.preset = ''; }, { coalesceKey: ck }), { min: 0, max: 100, step: 1, unit: '%', accent: 'accent-emerald' });
      showIf(quantAmt, () => cur.map.pitch.quantize !== 'off');
      rows.push(
        slider('chaos.sens', 'chaos.map.sens', () => num(g().sens, 1), set('sens'), { level: 2, min: 0, max: 4, step: 0.05, unit: '×', accent: 'accent-emerald' }),
        labelled('chaos.quantize', segment('chaos.map.quantize', QUANTIZE_MODES.map((q) => [q, t(`chaos.quant.${q}`)]), () => g().quantize, (v) => editChaos((d) => { d.map.pitch.quantize = v; d.preset = ''; }), 'emerald'), 'chaos.map.quantize'),
        quantAmt,
        edoRow,
        scaleRow,
        sys.kind === 'flow' ? slider('chaos.slew', 'chaos.map.slew', () => num(g().slewMs), set('slewMs'), { level: 3, min: 0, max: 500, step: 1, unit: 'ms', accent: 'accent-emerald' }) : null,
      );
    }
    return el('div', { class: 'flex flex-col gap-1.5 bg-slate-950 border border-slate-800 rounded-lg p-2', dataset: { help: `chaos.map.${ch}` } }, rows);
  }

  function buildMappingRack(sys) {
    return el('section', { class: SECTION }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-emerald-300', text: t('chaos.mapTitle'), dataset: { help: 'chaos.map.source' } }),
        lvl(3, labelled('chaos.normalize', select('chaos.normalize', NORMALIZE_MODES.map((n) => [n, t(`chaos.norm.${n}`)]), () => cur.normalize, (v) => editChaos((d) => { d.normalize = v; d.preset = ''; })), 'chaos.normalize')),
      ]),
      channelBlock('pitch', sys, 'text-emerald-300'),
      channelBlock('gain', sys, 'text-amber-300'),
      channelBlock('bright', sys, 'text-rose-300'),
    ]);
  }

  // Axis envelopes (doc.axisEnv, chaos-engine.js axesMotion): value of every moving axis setting at the shown time
  // 축 엔벨로프: 지금 보이는 시각의, 움직이는 축 설정 값
  let axisLiveMemo = { sig: null, sec: -1, v: null };
  const axisLive = () => {
    const m = bake?.motion;
    if (!m || cur.view.followParams === false) return null;
    const sec = chaosShownSec(bake.A);
    if (axisLiveMemo.sig !== bake.sig || axisLiveMemo.sec !== sec) axisLiveMemo = { sig: bake.sig, sec, v: m.values(sec / Math.max(1e-9, bake.A.duration)) };
    return axisLiveMemo.v;
  };
  /** Slider getter: the lane's value at the shown time while its envelope is on, else the fixed value. / 슬라이더 값 */
  const axisShown = (key, fixed, digits) => () => { const v = cur.axisEnv?.[key]?.on ? axisLive()?.[key] : undefined; return Number.isFinite(v) ? roundTo(v, digits) : fixed(); };
  /**
   * Put the envelope checkbox on an axis slider (compact slider box). Ticked: the slider only shows the value, and
   * the envelope window (x = time of the piece, y = the setting) is added to `wins`.
   * 축 슬라이더에 엔벨로프 체크박스를 닮. 체크하면 슬라이더는 값만 보여 주고, 엔벨로프 창이 `wins`에 추가됨.
   */
  function axisEnvelope(key, box, title, wins) {
    const def = axisEnvDef(key);
    const dd = (doc = cur) => axisEnvDefOf(doc, key); // ×15 range when ticked / 체크하면 ×15
    const on = () => !!cur.axisEnv?.[key]?.on;
    const inputs = [...box.querySelectorAll('input')];
    syncers.push(() => {
      const mv = on();
      for (const n of inputs) n.disabled = mv;
      box.classList.toggle('opacity-70', mv);
      box.title = mv ? t('chaos.axis.envMoving') : '';
    });
    const chk = el('input', { type: 'checkbox', class: 'accent-sky-500 shrink-0 cursor-pointer', title: `${t('chaos.env')} — ${title}`, dataset: { chaosAxisEnv: key, help: 'chaos.axis.env' }, on: { change: () => {
      editChaos((d) => {
        const old = d.axisEnv?.[key];
        d.axisEnv = { ...(d.axisEnv || {}), [key]: old ? { ...old, on: !old.on } : createEnvLane(dd(d), axisEnvStatic(d, key)) };
        d.preset = '';
      });
      commit();
    } } });
    syncers.push(() => { chk.checked = on(); });
    inputs[0]?.parentElement.append(chk);
    // ×15 of an axis setting: only for its envelope (the slider of a moving setting only shows the value)
    // 축 설정의 ×15: 엔벨로프용 (움직이는 설정의 슬라이더는 값 표시만)
    if (on() && !def.noWide) {
      inputs[0]?.parentElement.append(wideCheckbox({ get: () => isWide(cur, key), toggle: () => { editChaos((d) => { toggleWide(d, key); d.preset = ''; }); commit(); }, push: (fn) => syncers.push(fn), dataset: { chaosAxisWide: key } }));
    }
    if (on()) {
      const w = createEnvelopeWindow({
        title: `${title} — ${t('chaos.env')}`, color: '#38bdf8', def: { unit: '', lo: def.min, hi: def.max }, limits: () => { const q = dd(); return [q.min, q.max]; }, toggle: false, domains: null,
        get: () => (cur.axisEnv?.[key]?.on ? normalizeEnvLane(dd(), cur.axisEnv[key]) : null),
        edit: (fn, ck) => editChaos((d) => { const l = normalizeEnvLane(dd(d), d.axisEnv?.[key]); fn(l); d.axisEnv = { ...(d.axisEnv || {}), [key]: l }; d.preset = ''; }, { coalesceKey: ck }),
        commit, info: () => ({ range: [0, Math.max(1, num(cur.duration, 30))], marker: bake?.A ? chaosShownSec(bake.A) : 0 }), toast: (m) => hooks.showToast(m), id: `chaos-axenv-${key}`,
      });
      syncers.push(w.sync);
      envWindows.push(w);
      wins.append(el('div', { class: 'rounded-lg border border-sky-900/50 bg-slate-950/50 p-1.5', dataset: { help: 'chaos.axis.env' } }, [w.root]));
    }
    return box;
  }

  /**
   * 3-D mapping axes: for each axis choose the sound channel it drives, then set its origin
   * (x / y / z), its direction vector (x / y / z, used as a unit vector; azimuth / elevation
   * as an alternative) and its strength (1 / length). The same edits are
   * available by dragging the handles in the portrait (✥ Edit axes).
   * 3D 매핑 축: 축마다 구동할 채널을 고르고 영점 xyz·방향 벡터 xyz(단위벡터로 사용, 각도로도 가능)·강도(1/길이)를 바꿈. 위상 초상에서 핸들로도 편집.
   */
  function buildAxesRack() {
    const ax = (i) => cur.axes[i];
    const edit = (i, fn, ck = null) => editChaos((d) => { fn(d.axes[i], d); d.preset = ''; }, { coalesceKey: ck });
    const blocks = AXIS_IDS.map((id, i) => {
      const letter = 'ABC'[i];
      const chip = el('span', { class: 'w-5 h-5 rounded-md text-[11px] font-bold flex items-center justify-center text-slate-950', text: letter });
      syncers.push(() => { chip.style.background = AXIS_COLORS[ax(i).target] || AXIS_COLORS.none; });
      const target = segment('chaos.axis.target', AXIS_TARGETS.map((v) => [v, v === 'none' ? t('chaos.axis.none') : t(`chaos.ch.${v}`)]), () => ax(i).target, (v) => editChaos((d) => {
        if (v === 'none') { d.axes[i].target = 'none'; d.axes[i].more = []; } else assignAxisChannel(d.axes, i, v, 'main');
        d.preset = '';
      }), 'emerald');
      // further variables on the same axis: one row each (channel · ×) + the "+ variable" button
      // 같은 축의 추가 변수: 줄마다 (채널 · ×) + "+ 변수" 버튼
      const moreOf = () => ax(i).more || [];
      const freeFor = (keep) => AXIS_TARGETS.filter((v) => v !== 'none' && v !== ax(i).target && (v === keep || !moreOf().includes(v)));
      // rows are built once: a change of the axis assignments rebuilds the panel (structureKey) / 배정이 바뀌면 패널 재구성
      const moreRows = el('div', { class: 'flex flex-col gap-1 empty:hidden', dataset: { help: 'chaos.axis.more' } }, moreOf().map((v, k) => el('div', { class: 'flex flex-wrap items-center gap-1.5 pl-1' }, [
          el('span', { class: 'w-3.5 h-3.5 rounded-sm shrink-0', style: `background:${AXIS_COLORS[v] || AXIS_COLORS.none}` }),
          el('span', { class: 'text-[10px] text-slate-400', text: '+' }),
          segment('chaos.axis.more', freeFor(v).map((q) => [q, t(`chaos.ch.${q}`)]), () => moreOf()[k], (q) => editChaos((d) => {
            assignAxisChannel(d.axes, i, v, 'none');
            assignAxisChannel(d.axes, i, q, 'add');
            const m = d.axes[i].more; const at = m.indexOf(q); // keep the row in place / 줄 위치 유지
            if (at >= 0 && at !== k) { m.splice(at, 1); m.splice(Math.min(k, m.length), 0, q); }
            d.preset = '';
          }), 'emerald'),
          el('button', { class: 'px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] text-slate-400 hover:text-rose-300', text: '×', title: t('chaos.axis.removeVar'), dataset: { help: 'chaos.axis.more' }, on: { click: () => { editChaos((d) => { assignAxisChannel(d.axes, i, v, 'none'); d.preset = ''; }); commit(); } } }),
        ])));
      // adds the first channel not yet on this axis (taking it from another axis if needed) / 이 축에 없는 첫 채널을 추가 (다른 축에 있으면 옮겨 옴)
      const addVar = el('button', {
        class: 'px-1.5 py-0.5 rounded bg-slate-900 border border-emerald-800 text-[10px] text-emerald-300 hover:text-white',
        text: `+ ${t('chaos.axis.addVar')}`,
        title: t('chaos.axis.addVar.title'),
        dataset: { help: 'chaos.axis.more', chaosAxisAdd: String(i) },
        on: { click: () => {
          const pool = freeFor(null);
          const pick = pool.find((v) => !cur.axes.some((a) => axisTargets(a).includes(v))) || pool[0];
          if (!pick) return;
          editChaos((d) => { assignAxisChannel(d.axes, i, pick, 'add'); d.preset = ''; });
          commit();
        } },
      });
      showIf(addVar, () => ax(i).target !== 'none' && freeFor(null).length > 0);
      const align = el('div', { class: 'flex gap-0.5', dataset: { help: 'chaos.axis.dir' } }, [['x', [1, 0, 0]], ['y', [0, 1, 0]], ['z', [0, 0, 1]]].map(([n, u]) => el('button', {
        class: 'px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] text-slate-300 hover:text-white font-mono',
        text: n,
        title: t('chaos.axis.alignTo', n),
        on: { click: () => { edit(i, (a) => { a.u = [...u]; }); commit(); } },
      })));
      const weights = el('span', { class: 'text-[10px] font-mono text-slate-400', dataset: { help: 'chaos.axis.dir' } });
      syncers.push(() => {
        const d = axisDirection(ax(i));
        weights.textContent = `${t('chaos.axis.unit')} ${['x', 'y', 'z'].map((n, k) => `${n} ${d[k] >= 0 ? '+' : '−'}${Math.abs(d[k]).toFixed(2)}`).join(' · ')}`;
      });
      // one x / y / z slider row (origin or direction); coalesce key per axis + component
      // x / y / z 슬라이더 한 줄 (영점 또는 방향). 축·성분마다 별도 병합 키
      // every slider carries an envelope checkbox (☑ at its right end); the windows of this axis collect in `wins`
      // 슬라이더마다 엔벨로프 체크박스 (오른쪽 끝), 이 축의 엔벨로프 창은 `wins`에 모임
      const wins = el('div', { class: 'flex flex-col gap-1.5 empty:hidden' });
      const xyzRow = (titleKey, help, kind, get, set, opts) => el('div', { class: 'flex flex-col gap-0.5', dataset: { help } }, [
        el('span', { class: 'text-[10px] font-bold uppercase tracking-wider text-slate-400', text: t(titleKey) }),
        ...[0, 1, 2].map((k) => {
          // compact slider, caption pulled onto the range row: "x [────●──] [0.00] ☑" / 한 줄 배치
          const key = `a${i}.${kind}${k}`;
          const box = slider('xyz'[k], help, axisShown(key, () => get(k), 4), (v, ck) => set(k, v, ck && `${ck}:${i}:${k}`), { ...opts, raw: true, compact: true });
          const [cap, row] = box.children;
          if (cap && row) { cap.classList.add('w-3', 'shrink-0', 'font-mono'); row.prepend(cap); }
          return axisEnvelope(key, box, `${letter} · ${t(titleKey)} ${'xyz'[k]}`, wins);
        }),
      ]);
      const one = (kind, labelKey, box) => axisEnvelope(`a${i}.${kind}`, box, `${letter} · ${t(labelKey)}`, wins);
      const origin = xyzRow('chaos.axis.origin', 'chaos.axis.origin', 'c', (k) => ax(i).c[k], (k, v, ck) => edit(i, (a) => {
        a.c = [...a.c];
        a.c[k] = roundTo(clamp(v, -AXIS_CENTER_RANGE, AXIS_CENTER_RANGE), 4);
      }, ck), { level: 1, min: -2, max: 2, step: 0.01, accent: 'accent-amber' });
      const dir = xyzRow('chaos.axis.dirTitle', 'chaos.axis.dir', 'u', (k) => roundTo(ax(i).u[k], 4), (k, v, ck) => edit(i, (a) => {
        const u = [...a.u];
        u[k] = roundTo(clamp(v, -1, 1), 4);
        // never the zero vector: keep the last direction if all three reach 0 / 영벡터 방지
        if (Math.hypot(u[0], u[1], u[2]) > 1e-6) a.u = u;
      }, ck), { level: 1, min: -1, max: 1, step: 0.01, accent: 'accent-sky' });
      const setAngle = (a, az, elv) => { a.u = dirFromAngles(az, elv).map((q) => roundTo(q, 4)); };
      const body = el('div', { class: 'flex flex-col gap-1.5' }, [
        origin,
        dir,
        el('div', { class: 'flex items-center justify-between gap-2' }, [weights, align]),
        // sensitivity = 1 / length of the axis, whatever its direction (always shown) / 민감도 = 1 / 축 길이, 방향과 무관 (항상 표시)
        one('str', 'chaos.axis.strength', slider('chaos.axis.strength', 'chaos.axis.strength', axisShown(`a${i}.str`, () => roundTo(1 / ax(i).len, 2), 2), (v, ck) => edit(i, (a) => { a.len = roundTo(clamp(1 / Math.max(0.01, v), AXIS_LEN_RANGE[0], AXIS_LEN_RANGE[1]), 4); }, ck && `${ck}:${i}`), { level: 1, min: 0.25, max: 10, step: 0.05, unit: '×', accent: 'accent-emerald', compact: true })),
        el('div', { class: 'grid grid-cols-2 gap-x-3' }, [
          one('az', 'chaos.axis.az', slider('chaos.axis.az', 'chaos.axis.angle', axisShown(`a${i}.az`, () => roundTo(axisAngles(ax(i)).az, 1), 1), (v, ck) => edit(i, (a) => setAngle(a, v, axisAngles(a).el), ck && `${ck}:${i}`), { level: 3, min: -180, max: 180, step: 1, unit: '°', accent: 'accent-sky', compact: true })),
          one('el', 'chaos.axis.el', slider('chaos.axis.el', 'chaos.axis.angle', axisShown(`a${i}.el`, () => roundTo(axisAngles(ax(i)).el, 1), 1), (v, ck) => edit(i, (a) => setAngle(a, axisAngles(a).az, v), ck && `${ck}:${i}`), { level: 3, min: -90, max: 90, step: 1, unit: '°', accent: 'accent-sky', compact: true })),
        ]),
        wins,
      ]);
      // auto sensitivity of the channel this axis drives (the same switch as "Auto fit" in Mapping); the fitted
      // range of the projection is shown next to it. / 이 축이 움직이는 채널의 자동 민감도 (매핑의 "자동 맞춤"과 같은 스위치)
      const fitOn = () => { const tg = ax(i).target; return tg !== 'none' && !!cur.map[tg]?.fit; };
      const fitBtn = toggle('chaos.axis.fit', 'chaos.map.fit', fitOn, () => { const tg = ax(i).target; if (tg === 'none') return; editChaos((d) => { d.map[tg].fit = !d.map[tg].fit; d.preset = ''; }); commit(); });
      const fitNote = el('span', { class: 'text-[10px] font-mono text-slate-400', dataset: { help: 'chaos.map.fit' } });
      syncers.push(() => {
        const tg = ax(i).target;
        const r = fitOn() ? bake?.ranges?.[tg] : null;
        fitNote.textContent = r ? t('chaos.axis.fitNote', r[0].toFixed(2), r[1].toFixed(2), tg === 'pitch' ? `${num(cur.map[tg].lo)} … ${num(cur.map[tg].hi)} MIDI` : `${num(cur.map[tg].lo)} … ${num(cur.map[tg].hi)}`) : '';
      });
      body.append(showIf(el('div', { class: 'flex flex-wrap items-center gap-2' }, [fitBtn, fitNote]), () => ax(i).target !== 'none'));
      showIf(body, () => ax(i).target !== 'none' || !!cur.view.axesEdit);
      return el('div', { class: 'flex flex-col gap-1.5 bg-slate-950 border border-slate-800 rounded-lg p-2', dataset: { help: 'chaos.axes' } }, [
        el('div', { class: 'flex flex-wrap items-center gap-1.5' }, [chip, target, addVar]),
        moreRows,
        body,
      ]);
    });
    const editBtn = toggle('chaos.axisEdit', 'chaos.axisEdit', () => !!cur.view.axesEdit, () => editChaos((d) => { d.view.axesEdit = !d.view.axesEdit; }, { history: false }));
    editBtn.textContent = `✥ ${t('chaos.axisEdit')}`;
    // All axes as one (shown with ✥ Edit axes): turn about x / y / z, length along x / y / z. Each
    // step rewrites the axes A / B / C, so their own sliders and the portrait follow at once.
    // A drag is computed from the axes at its start, so rounding and the length limits do not pile up.
    // 전체 축 (축 편집을 켜면 보임): x / y / z 둘레 회전, x / y / z 방향 길이. 매 단계가 A / B / C 축을
    // 다시 쓰므로 각 축 슬라이더와 초상이 바로 따라옴. 드래그는 시작 시점의 축에서 계산 → 반올림 누적 없음.
    const grp = () => resolveAxesGroup(cur);
    const sigOf = (axes, g) => JSON.stringify([axes.map((a) => [a.u, a.len, a.c]), g.rot, g.len]);
    let hold = null; // { id, sig, axes, from } — the gesture in progress / 진행 중인 드래그
    const groupSet = (kind, k, v, ck) => {
      const id = `${kind}${k}`;
      const g0 = grp();
      if (!hold || hold.id !== id || hold.sig !== sigOf(cur.axes, g0)) {
        hold = { id, axes: cur.axes.map((a) => ({ ...a, u: [...a.u], c: [...a.c] })), from: g0[kind][k] };
      }
      const g = { rot: [...g0.rot], len: [...g0.len] };
      g[kind][k] = v;
      const axes = transformAxesGroup(hold.axes, kind, k, kind === 'rot' ? v - hold.from : v / hold.from);
      hold.sig = sigOf(axes, g);
      editChaos((d) => { d.axes = axes; d.axesGroup = g; d.preset = ''; }, { coalesceKey: ck });
    };
    const groupWins = el('div', { class: 'flex flex-col gap-1.5 empty:hidden' });
    const groupRow = (kind, titleKey, opts) => el('div', { class: 'flex flex-col gap-0.5', dataset: { help: `chaos.axis.group.${kind}` } }, [
      el('span', { class: 'text-[10px] font-bold uppercase tracking-wider text-slate-400', text: t(titleKey) }),
      ...[0, 1, 2].map((k) => {
        const key = `g.${kind}${k}`;
        const box = slider('xyz'[k], `chaos.axis.group.${kind}`, axisShown(key, () => grp()[kind][k], 2), (v, ck) => groupSet(kind, k, v, ck && `${ck}:${k}`), { ...opts, raw: true, compact: true });
        const [cap, row] = box.children;
        if (cap && row) { cap.classList.add('w-3', 'shrink-0', 'font-mono'); row.prepend(cap); }
        return axisEnvelope(key, box, `${t('chaos.axis.group.short')} · ${t(titleKey)} ${'xyz'[k]}`, groupWins);
      }),
    ]);
    const group = el('div', { class: 'flex flex-col gap-1.5 bg-slate-950 border border-sky-900 rounded-lg p-2', dataset: { help: 'chaos.axis.group' } }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('span', { class: 'text-[11px] font-bold text-sky-300', text: t('chaos.axis.group') }),
        el('button', { class: BTN, text: t('chaos.axis.group.zero'), dataset: { help: 'chaos.axis.group.zero' }, on: { click: () => { hold = null; editChaos((d) => { d.axesGroup = defaultAxesGroup(); }); commit(); } } }),
      ]),
      el('div', { class: 'grid grid-cols-2 gap-x-3' }, [
        groupRow('rot', 'chaos.axis.group.rot', { level: 1, min: -AXES_GROUP_ROT, max: AXES_GROUP_ROT, step: 1, unit: '°', def: 0, accent: 'accent-sky' }),
        groupRow('len', 'chaos.axis.group.len', { level: 1, min: AXES_GROUP_LEN[0], max: AXES_GROUP_LEN[1], step: 0.01, unit: '×', def: 1, accent: 'accent-emerald' }),
      ]),
      groupWins,
    ]);
    showIf(group, () => !!cur.view.axesEdit);
    return el('section', { class: SECTION }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-sky-300', text: t('chaos.axesTitle'), dataset: { help: 'chaos.axes' } }),
        el('div', { class: 'flex gap-1' }, [
          editBtn,
          el('button', { class: BTN, text: t('chaos.axis.reset'), dataset: { help: 'chaos.axis.reset' }, on: { click: () => { editChaos((d) => { d.axes = defaultChaosAxes(); d.axesGroup = defaultAxesGroup(); d.axisEnv = {}; d.preset = ''; }); commit(); } } }),
        ]),
      ]),
      el('span', { class: 'text-[11px] text-slate-500', text: t('chaos.axesNote') }),
      group,
      ...blocks,
    ]);
  }

  function buildDiscreteRack() {
    const dget = (k) => () => num(cur.discrete[k]);
    const dset = (k) => (v, ck) => editChaos((d) => { d.discrete[k] = v; d.preset = ''; }, { coalesceKey: ck });
    const glide = slider('chaos.glideMs', 'chaos.discrete.glide', dget('glideMs'), dset('glideMs'), { min: 5, max: 500, step: 1, unit: 'ms' });
    showIf(glide, () => cur.discrete.mode === 'glide');
    return el('section', { class: SECTION }, [
      el('div', { class: 'flex items-center justify-between gap-2' }, [
        el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-violet-300', text: t('chaos.discreteTitle'), dataset: { help: 'chaos.discrete.mode' } }),
        segment('chaos.discrete.mode', DISCRETE_MODES.map((m) => [m, t(`chaos.disc.${m}`)]), () => cur.discrete.mode, (v) => editChaos((d) => { d.discrete.mode = v; d.preset = ''; })),
      ]),
      slider('chaos.rate', 'chaos.discrete.rate', dget('rate'), dset('rate'), { min: 0.5, max: 32, step: 0.5, unit: t('chaos.notesPerSec') }),
      glide,
    ]);
  }

  function buildSoundRack() {
    const tget = (k) => () => num(cur.timbre[k]);
    const tset = (k) => (v, ck) => editChaos((d) => { d.timbre[k] = v; }, { coalesceKey: ck });
    // Sampler target: null = the shared sample (default), i = voice i's own sample. Panel state, not saved.
    // 샘플러 대상: null = 공용 샘플 (기본), i = 보이스 i 자신의 샘플. 패널 상태 (저장하지 않음)
    if (sampleTarget !== null && sampleTarget >= cur.voices) sampleTarget = null;
    const selTarget = el('select', { class: `${STUDIO_SELECT} min-w-0`, dataset: { help: 'chaos.sample' }, on: { change: (e) => { sampleTarget = e.target.value === '' ? null : Number(e.target.value); syncers.forEach((fn) => fn()); } } }); // no document edit → sync now / 문서 변경이 없으므로 바로 동기화
    const btnShared = el('button', { class: BTN, text: t('chaos.sample.useShared'), dataset: { help: 'chaos.sample' }, on: { click: () => { const i = sampleTarget; if (i === null) return; editChaos((d) => clearChaosVoiceSample(d, i)); commit(); restartChaosAudio(); } } });
    const targetNote = el('span', { class: 'text-[11px] text-slate-500' });
    const sampleExtra = el('div', { class: 'flex flex-col gap-1 bg-slate-950 border border-slate-800 rounded-lg p-2' }, [
      el('div', { class: 'flex flex-wrap items-center gap-2' }, [
        el('span', { class: 'text-[11px] text-slate-400', text: t('chaos.sample.target') }), selTarget, btnShared,
      ]),
      targetNote,
    ]);
    let targetOpts = '';
    syncers.push(() => {
      const own = Array.from({ length: cur.voices }, (_, i) => chaosVoiceHasOwnSample(cur, i));
      const key = `${getLang()}|${own.map((o) => (o ? 1 : 0)).join('')}`;
      if (key !== targetOpts) {
        targetOpts = key;
        selTarget.replaceChildren(
          el('option', { value: '', text: t('chaos.sample.shared') }),
          ...own.map((o, i) => el('option', { value: String(i), text: o ? t('chaos.sample.voiceOwn', i + 1) : t('chaos.sample.voice', i + 1) })),
        );
      }
      const v = sampleTarget === null ? '' : String(sampleTarget);
      if (selTarget.value !== v) selTarget.value = v;
      const isOwn = sampleTarget !== null && own[sampleTarget];
      btnShared.classList.toggle('hidden', !isOwn);
      const n = own.filter(Boolean).length;
      targetNote.textContent = sampleTarget === null
        ? (n ? t('chaos.sample.noteSharedSome', n) : t('chaos.sample.noteShared'))
        : (isOwn ? t('chaos.sample.noteOwn', sampleTarget + 1) : t('chaos.sample.noteFollows', sampleTarget + 1));
    });
    // Shared timbre synthesis editor: Mix | ƒ(x) | Sample, same as the Glissando Studio (ui/timbre-editor.js).
    // 공용 음색 합성 편집기: 믹스 | ƒ(x) | 샘플 — 글리산도 스튜디오와 동일
    const timbreEd = createTimbreEditor({
      probe,
      get: () => (sampleTarget === null ? cur.timbre : chaosVoiceTimbre(cur, sampleTarget)),
      edit: (fn, k) => editChaos((d) => { fn(d.timbre); }, { coalesceKey: k }),
      sample: true,
      sampleEdit: (fn, k) => editChaos((d) => editChaosSample(d, sampleTarget, fn), { coalesceKey: k }),
      sampleExtra,
      sampleHintKey: 'chaos.sample.hint',
      idPrefix: 'chaos-timbre',
    });
    syncers.push(timbreEd.sync);
    const waves = el('div', { class: 'min-w-0', dataset: { help: 'chaos.timbre' } }, [timbreEd.root]);
    // Timbre morph: a timbre at the lowest and at the highest Bright, mixed in between (timbre.morph, chaos-audio.js)
    // 음색 보간: 밝기 최소점·최대점의 음색을 정하면 그 사이를 자동으로 섞음
    const morphOn = () => !!cur.timbre.morph?.on;
    const morphBtn = toggle('chaos.morph', 'chaos.morph', morphOn, () => {
      editChaos((d) => {
        const first = !d.timbre.morph?._set;
        d.timbre.morph = { ...d.timbre.morph, on: !d.timbre.morph?.on, _set: true };
        // first time: the lowest point starts as the current timbre / 처음 켤 때 최소점 = 현재 음색
        if (first && d.timbre.morph.on && d.timbre.mode !== 'sample') { const { baseGain, width, brightAmt, morph, sample, voiceSamples, adsr, ...wave } = d.timbre; d.timbre.morph.lo = JSON.parse(JSON.stringify(wave)); }
      });
      commit();
      restartChaosAudio();
    });
    const morphEnd = (end) => {
      const ed = createTimbreEditor({
        probe,
        get: () => cur.timbre.morph?.[end],
        edit: (fn, k) => editChaos((d) => { fn(d.timbre.morph[end]); }, { coalesceKey: k }),
        idPrefix: `chaos-morph-${end}`,
      });
      ed.root.querySelector('[data-help="gliss.adsr"]')?.classList.add('hidden'); // an end is a wave only; the ADSR is the studio timbre's / 끝점은 파형만
      syncers.push(ed.sync);
      return el('div', { class: 'flex flex-col gap-1 bg-slate-950 border border-rose-900/50 rounded-lg p-2 min-w-0', dataset: { help: 'chaos.morph' } }, [
        el('span', { class: 'text-[11px] font-semibold text-rose-300', text: t(`chaos.morph.${end}`) }),
        ed.root,
      ]);
    };
    const morphEnds = showIf(el('div', { class: 'flex flex-col gap-2' }, [morphEnd('lo'), morphEnd('hi')]), () => morphOn() && cur.timbre.mode !== 'sample');
    const morphNote = el('span', { class: 'text-[11px] text-slate-500', dataset: { help: 'chaos.morph' } });
    syncers.push(() => { morphNote.textContent = !morphOn() ? '' : cur.timbre.mode === 'sample' ? t('chaos.morph.noSample') : t('chaos.morph.note'); });
    return el('section', { class: SECTION }, [
      el('h3', { class: 'text-xs font-bold uppercase tracking-wider text-amber-300', text: t('chaos.soundTitle'), dataset: { help: 'chaos.timbre' } }),
      waves,
      slider('chaos.baseGain', 'chaos.baseGain', tget('baseGain'), tset('baseGain'), { min: 0, max: 1.5, step: 0.01, accent: 'accent-amber' }),
      slider('chaos.width', 'chaos.width', tget('width'), tset('width'), { level: 2, min: 0, max: 1, step: 0.01, accent: 'accent-amber' }),
      slider('chaos.brightAmt', 'chaos.brightAmt', tget('brightAmt'), tset('brightAmt'), { level: 2, min: 0, max: 1, step: 0.01, accent: 'accent-rose' }),
      el('div', { class: 'flex flex-wrap items-center gap-2' }, [morphBtn, morphNote]),
      morphEnds,
      el('span', { class: 'text-[11px] text-slate-500', text: t('chaos.bakeLossNote'), dataset: { help: 'chaos.bakeGliss' } }),
    ]);
  }

  // ------------------------------------------------------------------ build / render
  function build() {
    const sys = getChaosSystem(cur.system);
    syncers = [];
    envWindows.splice(0).forEach((w) => w.destroy());
    canvases?.destroy();
    root.replaceChildren(
      buildHeader(),
      el('div', { class: 'grid grid-cols-1 lg:grid-cols-12 gap-3' }, [
        buildCanvasCol(sys),
        el('div', { class: 'lg:col-span-5 flex flex-col gap-3 min-w-0' }, [
          buildSystemRack(sys),
          buildEnsembleRack(sys),
          buildMappingRack(sys),
          buildAxesRack(),
          sys.kind === 'map' ? buildDiscreteRack() : null,
          buildSoundRack(),
          ((r) => { syncers.push(r.sync); return r.root; })(createStudioTremoloRack({ get: getChaosParams, edit: editChaos, studio: 'chaos' })), ((r) => { syncers.push(r.sync); return r.root; })(createLegatoRack({ get: getChaosParams, edit: editChaos, studio: 'chaos' })),
          ((r) => { syncers.push(r.sync); return r.root; })(createLineMixRack({ studio: 'chaos', get: getChaosParams, edit: editChaos, onChange: restartChaosAudio })), // S / M / gain per voice / 보이스별 S·M·게인
        ]),
      ]),
    );
  }
  // a user system keeps its rack while you type: only its kind and variables (names, ranges) rebuild it
  // 사용자 시스템은 입력 중 랙을 유지: 종류와 변수(이름·범위)가 바뀔 때만 재구성
  const systemKey = () => (isChaosUserId(cur.system) ? `usr:${cur.custom?.kind}:${(cur.custom?.vars || []).map((v) => `${v.name}${v.min}~${v.max}`).join(',')}` : cur.system);
  const structureKey = () => [getLang(), systemKey(), cur.voices, cur.sweep.param, Object.keys(cur.env || {}).filter((id) => cur.env[id]?.on).join(','), Object.keys(cur.axisEnv || {}).filter((id) => cur.axisEnv[id]?.on).join(','), (cur.axes || []).map((a) => `${a.target}+${(a.more || []).join('+')}`).join(',')].join('|');

  return {
    render() {
      cur = liveView.reapply(getChaosParams()); // a full render during a view drag keeps the dragged view / 보기 끌기 중에도 끌던 보기 유지
      bake = getChaosBake(cur); // edit-time bake; cached on every frame / 편집 시 1회, 이후 캐시
      const k = structureKey();
      if (k !== key) { key = k; build(); }
      syncers.forEach((fn) => fn());
      canvases?.render(cur, bake);
      if (isChaosPlaying()) refreshChaosLive(bake);
    },
    /** A live view frame (ui/live-view.js): the monitors only, with the last bake. / 라이브 보기 프레임: 모니터만 */
    renderLive() {
      if (!cur || !bake) return;
      canvases?.render(cur, bake);
    },
    fit() { canvases?.fit(); },
    destroy() {
      liveView.end(); // a slider step still waiting is written / 대기 중인 단계 기록
      canvases?.destroy();
      if (liveCanvases === canvases) liveCanvases = null;
      canvases = null;
      root.replaceChildren();
      key = '';
    },
  };
}

