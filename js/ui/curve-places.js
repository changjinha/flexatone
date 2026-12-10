/**
 * ui/curve-places.js
 * Curve places: every parameter of a studio that can be driven by a curve (an envelope lane or a curve-engine
 * function), collected in one list so the Curve Engine can work on any of them. A studio registers a provider
 * that lists its modules and their places; the Curve Engine (Glissando's rack, or the ④ Utility toolbox of the
 * other studios — ui/curve-target.js) picks one and edits it there.
 * 곡선 자리: 곡선(엔벨로프 레인 또는 곡선 엔진 함수)으로 움직일 수 있는 스튜디오의 모든 파라미터를 한 목록으로 모아,
 * 곡선 엔진이 그중 어느 것이든 편집할 수 있게 함. 스튜디오는 자기 모듈과 자리를 나열하는 제공자를 등록.
 *
 * Place / 자리:
 *   { key, label, def: { unit, lo, hi }, active(): boolean, enable(), disable(),
 *     get(): lane | null, edit(fn: (lane) => void, coalesceKey?), info?(): { range, marker? } }
 *   lane = { on, domain?, dom?, min, max, scale, curve } — the shape of the shared envelope window; curve is a
 *   curve-engine object (custom points or any engine), y 0 … 1 mapped onto min … max.
 *   optional: slot (curve slot id, default 'curve.place'); points: false = function only (the module has no point
 *   editor: no envelope window); range: false = the value range is fixed by the module (no min / max boxes);
 *   onEngine(curve, id) = how a chosen engine is written (see ui/curve-slot.js).
 *   선택: slot (곡선 슬롯, 기본 'curve.place'), points: false = 함수 전용 (엔벨로프 창 없음), range: false = 값 범위 고정,
 *   onEngine = 고른 엔진을 쓰는 방법.
 * Module / 모듈: { id, label, places: Place[] }
 */

import { deepClone } from '../core/math-utils.js';
import { registerSelfCheck, createDefaultCurveParams, withIsolatedState } from '../core/state.js';
import { I18N, t, pickLocalized } from '../core/i18n.js';
import { captureCurveToCustomPoints } from '../modules/curve-engine.js';
import { StudioRegistry } from '../studios/registry.js';
import { resolveGlissandoParams } from '../studios/glissando-studio.js';
import { perVoicePlan } from '../studios/glissando-layouts.js';
import { PER_VOICE_KEYS, PER_VOICE_TARGETS, seedLane, laneActive } from '../studios/glissando-pervoice.js';
import { getChaosParams, editChaos } from '../studios/chaos-studio.js';
import { getChaosSystem, normalizeEnvLane, createEnvLane, chaosParamDef, resolveSystemParams } from '../studios/chaos/chaos-engine.js';
import { chaosSymOf } from '../studios/chaos/chaos-formula.js';
import { getSpaceParams, editSpace } from '../studios/space-studio.js';
import { LANE_DEFS, SOURCE_LANES, createLane, normalizeLane as normalizeSpaceLane } from '../studios/space/space-lanes.js';
import { getCloudParams, editCloud } from '../studios/cloud-studio.js';
import { CURVE_KEYS, CURVE_RANGES, getCurve, EXTRA_CURVE_KEYS, MASK_KEYS, storedCurve, dropCurve } from '../studios/cloud/cloud-engine.js';
import { getTempoParams, editTempo, resolveSubject, getTempoBake } from '../studios/tempo-studio.js';
import { createTempoCurve, convergeRatio, TEMPO_PRESETS, tempoSignature } from '../studios/tempo/tempo-engine.js';
import { hasTempoLaw } from '../studios/tempo/tempo-laws.js';
import { VOICE_SET_TARGETS, VOICE_SET_KEYS, voiceLines, seedVoiceSetLane } from '../studios/tempo/tempo-voiceset.js';
import { getRissetParams, editRisset } from '../studios/risset-studio.js';
import { AUTOMATABLE_PARAMS, AUTO_DEPTH, createFlatLane, normalizeLane as normalizeRissetLane } from '../studios/risset/loop-automation.js';
import { getFieldParams, editField } from '../studios/field-studio.js';
import { getWaveParams, editWave } from '../studios/wave-studio.js';
import { WAVE_C_MAX_POINTS } from '../studios/wave/wave-engine.js';
import { getFractalParams, editFractal, getFractalBake } from '../studios/fractal-studio.js';
import { fractalEnvDefs, findFractalEnvDef, createFractalEnvLane, getFractalGenerator, normalizeFractalParams } from '../studios/fractal/fractal-engine.js';
import { layerAmountAt } from '../studios/field/field-node-env.js';
import { normalizeTremolo, tremoloHz } from '../core/tremolo-config.js';
import { wideLimits } from '../core/wide-range.js';
import { getGridParams, editGrid, getGridLines } from '../studios/grid-studio.js';
import { gridDomain } from '../studios/grid/grid-engine.js';
import { getDrawParams, editDraw, getActiveStroke } from '../studios/draw-studio.js';
import { strokeWarpEnv, applyTransform } from '../studios/draw/draw-engine.js';
import { SpaceWarpRegistry, createMixEnv, sanitizeMixEnv, warpMixLimits, sanitizeWarpStack } from '../modules/space-warp.js';

Object.assign(I18N.en, { 'cplace.shapeFn': 'Shape function', 'cplace.mediumC': 'Medium c(x)' });
Object.assign(I18N.ko, { 'cplace.shapeFn': '셰이핑 함수', 'cplace.mediumC': '매질 c(x)' });

const PROVIDERS = new Map();

/** A studio's provider: () => Module[]. / 스튜디오의 제공자 등록 */
export function registerCurvePlaces(studio, provider) { PROVIDERS.set(studio, provider); }

/** Modules (with places) of a studio; [] when it has none. / 스튜디오의 모듈 목록 */
export function listCurveModules(studio) {
  const fn = PROVIDERS.get(studio);
  if (!fn) return [];
  try { return (fn() || []).filter((m) => m && m.places?.length); } catch (err) { console.error(err); return []; }
}

/** Every place of a studio, with its module. / 모든 자리 (모듈 포함) */
export function listCurvePlaces(studio) {
  return listCurveModules(studio).flatMap((m) => m.places.map((p) => ({ ...p, module: m })));
}

export const findCurvePlace = (studio, key) => (key ? listCurvePlaces(studio).find((p) => p.key === key) || null : null);

// the place the Curve Engine works on, per studio ('' = the studio's own curve: Glissando pitch / amplitude)
// 스튜디오별로 곡선 엔진이 작업하는 자리 ('' = 스튜디오 자체 곡선)
const CURRENT = new Map();
export const getCurveTarget = (studio) => CURRENT.get(studio) || '';
export function setCurveTarget(studio, key) { if (key) CURRENT.set(studio, key); else CURRENT.delete(studio); }

// ==========================================================================
// Glissando: Generate · per voice / 글리산도: 생성 · 보이스별
// ==========================================================================

registerCurvePlaces('glissando', () => {
  const params = () => StudioRegistry.getParams('glissando') || {};
  const plan = () => perVoicePlan(resolveGlissandoParams(params()));
  const countOf = (k, p) => (PER_VOICE_TARGETS[k].per === 'gap' ? Math.max(0, (k === 'stagger' ? p.entries : p.slots) - 1) : p.voices);
  const editLane = (k, fn, ck = null) => {
    const all = deepClone(params().perVoice || {});
    if (!all[k]) { const p = plan(); all[k] = seedLane(k, p.uniform[k], countOf(k, p)); }
    fn(all[k]);
    StudioRegistry.setParams('glissando', { perVoice: all }, { coalesceKey: ck });
  };
  // the curve the lane uses now: the drawn envelope in Envelope mode, else the function / 지금 쓰는 곡선
  const which = (l) => (l.mode === 'env' ? 'env' : 'fn');
  return [{
    id: 'gen.perVoice',
    label: `${t('studio.generate')} · ${t('gpv.title')}`,
    places: PER_VOICE_KEYS.map((k) => {
      const def = PER_VOICE_TARGETS[k];
      return {
        key: `glissando:perVoice.${k}`,
        label: t(`gpv.target.${k}`),
        def: { unit: def.unit, lo: def.lo, hi: def.hi },
        active: () => { const l = params().perVoice?.[k]; return laneActive(l) && (l.mode === 'env' || l.mode === 'curve'); },
        enable: () => editLane(k, (l) => { if (l.mode !== 'curve') l.mode = 'env'; }), // the envelope starts flat at the slider value: nothing changes yet / 엔벨로프는 슬라이더 값에서 평평 — 아직 변화 없음
        disable: () => editLane(k, (l) => { l.mode = 'uniform'; }),
        get: () => { const l = params().perVoice?.[k]; return l ? { on: true, domain: null, dom: null, min: l.min, max: l.max, scale: l.scale, curve: l[which(l)] } : null; },
        edit: (fn, ck) => editLane(k, (l) => {
          const w = which(l);
          const view = { on: true, domain: null, dom: null, min: l.min, max: l.max, scale: l.scale, curve: l[w] };
          fn(view);
          Object.assign(l, { min: view.min, max: view.max, scale: view.scale, [w]: view.curve });
        }, ck),
        info: () => { const n = Math.max(1, countOf(k, plan())); return { range: [1, Math.max(1.001, n)], markers: Array.from({ length: n }, (_, i) => i + 1) }; },
      };
    }),
  }];
});

// ==========================================================================
// Chaos: System parameters / 카오스: 시스템 파라미터
// ==========================================================================

registerCurvePlaces('chaos', () => {
  const doc = getChaosParams();
  const sys = getChaosSystem(doc?.system);
  if (!sys) return [];
  const length = () => Math.max(1, Number(getChaosParams().duration) || 30);
  return [{
    id: 'chaos.system',
    label: `${t('chaos.systemTitle')} · ${pickLocalized(sys.name) || sys.id}`,
    places: sys.params.map((p0) => { const pd = (d = getChaosParams()) => chaosParamDef(sys, d, p0.id) || p0; const p = pd(); return {
      key: `chaos:env.${sys.id}.${p.id}`,
      label: chaosSymOf(p.id),
      def: { unit: '', lo: p.min, hi: p.max },
      limits: () => { const q = pd(); return [q.min, q.max]; }, // ×15 range (core/wide-range.js) / ×15 범위
      active: () => !!getChaosParams().env?.[p.id]?.on,
      enable: () => editChaos((d) => {
        const old = d.env?.[p.id];
        d.env = { ...(d.env || {}), [p.id]: old ? { ...old, on: true } : createEnvLane(pd(d), Number.isFinite(Number(d.params[p.id])) ? Number(d.params[p.id]) : p.default) };
        d.preset = '';
      }),
      disable: () => editChaos((d) => { if (d.env?.[p.id]) d.env = { ...d.env, [p.id]: { ...d.env[p.id], on: false } }; }),
      get: () => { const l = getChaosParams().env?.[p.id]; return l?.on ? normalizeEnvLane(pd(), l) : null; },
      edit: (fn, ck) => editChaos((d) => { const l = normalizeEnvLane(pd(d), d.env?.[p.id]); fn(l); d.env = { ...(d.env || {}), [p.id]: l }; d.preset = ''; }, { coalesceKey: ck }),
      info: () => ({ range: [0, length()] }),
    }; }),
  }];
});

// ==========================================================================
// Space: the document's speed of sound and each source's lanes / 스페이스: 음속 · 음원 레인
// ==========================================================================

registerCurvePlaces('space', () => {
  const doc = getSpaceParams();
  if (!doc) return [];
  const length = () => Math.max(1, Number(getSpaceParams().length) || 30);
  const rangeOf = (l) => (l?.dom ? l.dom : l?.domain === 'path' ? [0, 1] : l?.domain === 'distance' ? [0, 100] : [0, length()]);
  const mods = [{
    id: 'space.scene',
    label: t('space.cEnv'),
    places: [{
      key: 'space:cEnv',
      label: t('space.cEnv'),
      def: { unit: LANE_DEFS.cscale.unit, lo: LANE_DEFS.cscale.lo, hi: LANE_DEFS.cscale.hi },
      active: () => !!getSpaceParams().cEnv?.on,
      enable: () => editSpace((d) => { d.cEnv = { ...(d.cEnv || createLane('cscale')), on: true }; }),
      disable: () => editSpace((d) => { if (d.cEnv) d.cEnv = { ...d.cEnv, on: false }; }),
      get: () => { const l = getSpaceParams().cEnv; return l?.on ? normalizeSpaceLane('cscale', l) : null; },
      edit: (fn, ck) => editSpace((d) => { const l = normalizeSpaceLane('cscale', d.cEnv); fn(l); d.cEnv = l; }, { coalesceKey: ck }),
      info: () => ({ range: rangeOf(getSpaceParams().cEnv) }),
    }],
  }];
  for (const s of doc.sources || []) {
    const id = s.id;
    const src = () => getSpaceParams().sources.find((x) => x.id === id);
    const edSrc = (fn, ck = null) => editSpace((d) => { const x = d.sources.find((y) => y.id === id); if (x) fn(x); }, { coalesceKey: ck });
    mods.push({
      id: `space.source.${id}`,
      label: `${t('space.lanesTitle')} · ${s.name || id}`,
      places: SOURCE_LANES.map((k) => ({
        key: `space:lane.${id}.${k}`,
        label: t(`space.lane.${k}`),
        def: { unit: LANE_DEFS[k].unit, lo: LANE_DEFS[k].lo, hi: LANE_DEFS[k].hi },
        active: () => !!src()?.lanes?.[k]?.on,
        enable: () => edSrc((x) => { x.lanes[k] = { ...(x.lanes[k] || createLane(k)), on: true }; }),
        disable: () => edSrc((x) => { if (x.lanes[k]) x.lanes[k] = { ...x.lanes[k], on: false }; }),
        get: () => { const l = src()?.lanes?.[k]; return l?.on ? normalizeSpaceLane(k, l) : null; },
        edit: (fn, ck) => edSrc((x) => { const l = normalizeSpaceLane(k, x.lanes[k]); fn(l); x.lanes[k] = l; }, ck),
        info: () => ({ range: rangeOf(src()?.lanes?.[k]) }),
      })),
    });
  }
  return mods;
});

// ==========================================================================
// Cloud: the time curves (always in use — each is a curve with a range) / 클라우드: 시간 곡선
// ==========================================================================

const cloudLane = (c) => ({ on: true, domain: null, dom: null, min: c.lo, max: c.hi, scale: 'lin', curve: c });
/** A Cloud curve that can be on or off: the tendency mask lines, and the numbers that may follow a time curve. / 켜고 끌 수 있는 클라우드 곡선 */
const cloudOptionalPlace = (k, { active, enable, disable }) => {
  const R = CURVE_RANGES[k];
  return {
    key: `cloud:curve.${k}`,
    label: t(`cloud.curve.${k}`),
    def: { unit: R.unit, lo: R.min, hi: R.max },
    active: () => active(getCloudParams()),
    enable: () => editCloud(enable),
    disable: () => editCloud(disable),
    get: () => { const d = getCloudParams(); const c = active(d) ? storedCurve(d, k) : null; return c ? cloudLane(c) : null; },
    edit: (fn, ck) => editCloud((d) => {
      const c = getCurve(d, k);
      if (!c) return;
      const view = cloudLane({ ...c });
      fn(view);
      const { lo: _lo, hi: _hi, ...rest } = view.curve || {};
      Object.assign(c, rest, { lo: view.min, hi: view.max });
    }, { coalesceKey: ck }),
    info: () => ({ range: [0, Math.max(1, Number(getCloudParams().length) || 30)] }),
  };
};

registerCurvePlaces('cloud', () => [{
  id: 'cloud.curves',
  label: t('cloud.curvesTitle'),
  places: CURVE_KEYS.map((k) => {
    const R = CURVE_RANGES[k];
    const asLane = cloudLane;
    return {
      key: `cloud:curve.${k}`,
      label: t(`cloud.curve.${k}`),
      def: { unit: R.unit, lo: R.min, hi: R.max },
      active: () => true,
      enable: () => {},
      disable: null, // a time curve cannot be switched off / 시간 곡선은 끌 수 없음
      get: () => { const c = getCurve(getCloudParams(), k); return c ? asLane(c) : null; },
      edit: (fn, ck) => editCloud((d) => {
        const c = getCurve(d, k);
        if (!c) return;
        const view = asLane({ ...c });
        fn(view);
        const { lo: _lo, hi: _hi, ...rest } = view.curve || {};
        Object.assign(c, rest, { lo: view.min, hi: view.max });
      }, { coalesceKey: ck }),
      info: () => ({ range: [0, Math.max(1, Number(getCloudParams().length) || 30)] }),
    };
  }),
}, {
  // the two lines of the tendency mask: on with the mask / 경향 마스크의 두 선: 마스크와 함께 켜짐
  id: 'cloud.mask',
  label: t('cloud.curveGroup.mask'),
  places: MASK_KEYS.map((k) => cloudOptionalPlace(k, { active: (d) => !!d.pitch.mask.enabled, enable: (d) => { d.pitch.mask.enabled = true; }, disable: (d) => { d.pitch.mask.enabled = false; } })),
}, {
  // numbers that may follow a time curve: on = the number has a curve (flat at first, so nothing changes yet)
  // 시간 곡선을 따를 수 있는 숫자: 켬 = 곡선이 생김 (처음엔 평평해서 아직 변화 없음)
  id: 'cloud.numbers',
  label: t('cloud.curveGroup.num'),
  places: EXTRA_CURVE_KEYS.map((k) => cloudOptionalPlace(k, { active: (d) => !!storedCurve(d, k), enable: (d) => { getCurve(d, k); }, disable: (d) => { dropCurve(d, k); } })),
}]);

/** A curve as spline points (any engine is captured), at most `max` anchors. / 곡선을 스플라인 점으로 (엔진은 포착) */
function asPoints(curve, max = 32) {
  if (curve?.engine === 'custom' && Array.isArray(curve.customPoints) && curve.customPoints.length >= 2) return deepClone(curve.customPoints);
  return captureCurveToCustomPoints({ ...CURVE_DEFAULTS, ...(curve || {}), engine: curve?.engine || 'harmonic' }, { tolerance: 0.002, maxAnchors: max, includeTransforms: true });
}
const CURVE_DEFAULTS = createDefaultCurveParams();

// ==========================================================================
// Tempo: each voice's tempo curve / 템포: 보이스별 템포 곡선
// ==========================================================================

registerCurvePlaces('tempo', () => {
  const doc = getTempoParams();
  if (!doc?.voices?.length) return [];
  const length = () => Math.max(1, Number(getTempoParams().length) || 30);
  // Breakpoints (custom) start from the shape the curve has now / 꺾은선은 지금 모양에서 시작
  const swapEngine = (c, eid) => { const ops = c.ops; const pts = eid === 'custom' ? asPoints(c, 24) : null; for (const k of Object.keys(c)) delete c[k]; Object.assign(c, pts ? { engine: 'custom', reverse: false, inverse: false, customPoints: pts } : createTempoCurve(eid)); if (ops) c.ops = ops; };
  return [...doc.voices.map((v) => {
    const id = v.id;
    const voice = () => getTempoParams().voices.find((x) => x.id === id);
    const edVoice = (fn, ck = null) => editTempo((d) => { const x = d.voices.find((y) => y.id === id); if (x) fn(x); }, { coalesceKey: ck });
    return {
      id: `tempo.voice.${id}`,
      label: `${t('tempo.voiceTitle')} · ${v.name || id}`,
      places: [{
        key: `tempo:curve.${id}`,
        label: t('tempo.curveShape'),
        def: { unit: '×', lo: 0.01, hi: 4 },
        slot: 'tempo.curve',
        onEngine: swapEngine,
        active: () => voice()?.tempo?.mode === 'curve',
        // a constant voice becomes a flat curve at its ratio: the tempo does not change yet / 상수 보이스는 그 비율에서 평평한 곡선 — 아직 변화 없음
        enable: () => editTempo((d) => {
          const i = d.voices.findIndex((y) => y.id === id);
          const x = d.voices[i];
          if (!x) return;
          // the rate it has now: a converging voice's ρ·r₀, else its ratio / 지금 속도: 수렴 보이스는 ρ·r₀, 아니면 비율
          const now = x.tempo.mode === 'converge' ? convergeRatio(d, i) * (Number(d.converge?.r0) || 0.25) : Number(x.tempo.ratio);
          const r = Math.min(4, Math.max(0.01, now > 0 ? now : 1));
          x.tempo = { ...x.tempo, mode: 'curve', lo: r, hi: r, curve: x.tempo.curve || createTempoCurve('expo'), ...(x.tempo.mode !== 'curve' ? { before: x.tempo.mode } : {}) };
        }),
        disable: () => edVoice((x) => { const { before, ...tp } = x.tempo; x.tempo = { ...tp, mode: before !== 'curve' && hasTempoLaw(before) ? before : 'const' }; }), // back to the mode it had / 원래 모드로
        get: () => { const tp = voice()?.tempo; return tp?.mode === 'curve' ? { on: true, domain: null, dom: null, min: tp.lo, max: tp.hi, scale: tp.scale || 'lin', curve: tp.curve } : null; },
        edit: (fn, ck) => edVoice((x) => {
          const tp = x.tempo;
          const view = { on: true, domain: null, dom: null, min: tp.lo, max: tp.hi, scale: tp.scale || 'lin', curve: tp.curve };
          fn(view);
          x.tempo = { ...tp, lo: view.min, hi: view.max, scale: view.scale === 'log' ? 'log' : 'lin', curve: view.curve };
        }, ck),
        info: () => ({ range: [0, length()] }),
      }, {
        // the voice's transposition over the piece (tempo-subject.js): on = a curve from "At start" to "At end"
        // 보이스의 시간에 따른 조옮김: 켬 = “시작에서”부터 “끝에서”까지의 곡선
        key: `tempo:pitch.${id}`,
        label: t('tempo.cplace.pitch'),
        def: { unit: 'st', lo: -48, hi: 48 },
        slot: 'tempo.curve',
        onEngine: swapEngine,
        active: () => !!voice()?.pitch?.on,
        // a voice that never had one starts flat at 0: nothing changes yet / 처음이면 0에서 평평 — 아직 변화 없음
        enable: () => edVoice((x) => { x.pitch = x.pitch ? { ...x.pitch, on: true } : { on: true, lo: 0, hi: 0, tape: 0, curve: createTempoCurve('expo') }; }),
        disable: () => edVoice((x) => { if (x.pitch) x.pitch.on = false; }),
        get: () => { const p = voice()?.pitch; return p?.on ? { on: true, domain: null, dom: null, min: p.lo, max: p.hi, scale: 'lin', curve: p.curve } : null; },
        edit: (fn, ck) => edVoice((x) => {
          const p = x.pitch;
          if (!p) return;
          const view = { on: true, domain: null, dom: null, min: p.lo, max: p.hi, scale: 'lin', curve: p.curve };
          fn(view);
          x.pitch = { ...p, lo: view.min, hi: view.max, curve: view.curve };
        }, ck),
        info: () => ({ range: [0, length()] }),
      }],
    };
  }), {
    // the function subject: a curve engine as the melody / 함수 주제: 곡선 엔진이 선율
    id: 'tempo.subject',
    label: t('tempo.subjectTitle'),
    places: [{
      key: 'tempo:subjfn',
      label: t('tempo.cplace.subject'),
      def: { unit: 'MIDI', lo: 12, hi: 120 },
      slot: 'tempo.curve',
      onEngine: swapEngine,
      active: () => getTempoParams().subject.source === 'function',
      enable: () => editTempo((d) => { if (d.subject.source !== 'function') d.subject.before = d.subject.source; d.subject.source = 'function'; d.preset = 'custom'; }),
      disable: () => editTempo((d) => { const b = d.subject.before; delete d.subject.before; d.subject.source = ['editor', 'glissandoVoice', 'curve'].includes(b) ? b : 'editor'; }),
      get: () => { const f = getTempoParams().subject.fn; return f && getTempoParams().subject.source === 'function' ? { on: true, domain: null, dom: null, min: f.lo, max: f.hi, scale: 'lin', curve: f.curve } : null; },
      edit: (fn, ck) => editTempo((d) => {
        const f = d.subject.fn;
        if (!f) return;
        const view = { on: true, domain: null, dom: null, min: f.lo, max: f.hi, scale: 'lin', curve: f.curve };
        fn(view);
        Object.assign(f, { lo: view.min, hi: view.max, curve: view.curve });
        d.preset = 'custom';
      }, { coalesceKey: ck }),
      info: () => ({ range: [0, Math.max(0.25, Number(getTempoParams().subject.fn?.len) || 6)] }),
    }],
  }, (() => {
    // Voices together: each target's lane over the voices (the drawn envelope in Envelope mode, else the function)
    // 보이스 함께: 대상별 레인 (엔벨로프 모드면 그린 엔벨로프, 아니면 함수)
    const which = (l) => (l.mode === 'env' ? 'env' : 'fn');
    const lane = (k) => getTempoParams().voiceSet?.[k] || null;
    const editLane = (k, fn, ck = null) => editTempo((d) => {
      d.voiceSet = d.voiceSet || {};
      if (!d.voiceSet[k]) d.voiceSet[k] = seedVoiceSetLane(d, k);
      fn(d.voiceSet[k]);
      d.preset = 'custom';
    }, { coalesceKey: ck });
    return {
      id: 'tempo.voiceSet',
      label: t('tempo.voiceSetTitle'),
      places: VOICE_SET_KEYS.map((k) => {
        const def = VOICE_SET_TARGETS[k];
        return {
          key: `tempo:voiceSet.${k}`,
          label: t(`tempo.vs.${k}`),
          def: { unit: def.unit, lo: def.lo, hi: def.hi },
          active: () => { const l = lane(k); return laneActive(l) && (l.mode === 'env' || l.mode === 'curve'); },
          enable: () => editLane(k, (l) => { if (l.mode !== 'curve') l.mode = 'env'; }),
          disable: () => editLane(k, (l) => { l.mode = 'uniform'; }),
          get: () => { const l = lane(k); return l ? { on: true, domain: null, dom: null, min: l.min, max: l.max, scale: l.scale, curve: l[which(l)] } : null; },
          edit: (fn, ck) => editLane(k, (l) => {
            const w = which(l);
            const view = { on: true, domain: null, dom: null, min: l.min, max: l.max, scale: l.scale, curve: l[w] };
            fn(view);
            Object.assign(l, { min: view.min, max: view.max, scale: view.scale, [w]: view.curve });
          }, ck),
          info: () => { const n = Math.max(1, voiceLines(getTempoParams().voices).count); return { range: [1, Math.max(1.001, n)], markers: Array.from({ length: n }, (_, q) => q + 1) }; },
        };
      }),
    };
  })()];
});

// ==========================================================================
// Risset: looping automation lanes and the trajectory shape function / 리세: 루핑 오토메이션 레인 · 셰이핑 함수
// ==========================================================================

registerCurvePlaces('risset', () => {
  const doc = getRissetParams();
  if (!doc) return [];
  const loop = () => Math.max(0.5, Number(getRissetParams().autoLoopSec) || 8);
  // a lane is a ± deviation around the knob (y = ½: no change): shown as base ± half the swing / 노브 주변 ± 편차
  const span = (spec, base) => { const h = 0.5 * (spec.max - spec.min) * AUTO_DEPTH; return [base - h, base + h]; };
  const autos = {
    id: 'risset.auto',
    label: t('risset.autoTitle'),
    places: AUTOMATABLE_PARAMS.map((spec) => {
      const base = () => Number(getRissetParams()[spec.key]) || 0;
      const view = (lane) => { const [lo, hi] = span(spec, base()); return { on: true, domain: null, dom: null, min: lo, max: hi, scale: 'lin', curve: { engine: 'custom', customPoints: deepClone(lane.points) } }; };
      return {
        key: `risset:auto.${spec.key}`,
        label: t(spec.labelKey),
        def: { unit: '', lo: spec.min, hi: spec.max },
        range: false, // the swing is fixed by the lane depth / 폭은 레인 깊이가 정함
        active: () => !!getRissetParams().autoLanes?.[spec.key]?.enabled,
        enable: () => editRisset((d) => {
          const old = d.autoLanes?.[spec.key];
          d.autoLanes = { ...(d.autoLanes || {}), [spec.key]: old ? { ...old, enabled: true } : createFlatLane(true) }; // flat = no change yet / 평평 = 아직 변화 없음
        }),
        disable: () => editRisset((d) => { if (d.autoLanes?.[spec.key]) d.autoLanes = { ...d.autoLanes, [spec.key]: { ...d.autoLanes[spec.key], enabled: false } }; }),
        get: () => { const l = getRissetParams().autoLanes?.[spec.key]; return l?.enabled ? view(normalizeRissetLane(l)) : null; },
        edit: (fn, ck) => editRisset((d) => {
          const l = normalizeRissetLane(d.autoLanes?.[spec.key] || createFlatLane(true));
          const v = view(l);
          fn(v);
          d.autoLanes = { ...(d.autoLanes || {}), [spec.key]: normalizeRissetLane({ enabled: true, points: asPoints(v.curve) }) };
        }, { coalesceKey: ck }),
        info: () => ({ range: [0, loop()] }),
      };
    }),
  };
  const shape = {
    id: 'risset.shape',
    label: t('risset.shapeTitle'),
    places: [{
      key: 'risset:shape',
      label: t('cplace.shapeFn'),
      def: { unit: '', lo: 0, hi: 1 },
      slot: 'risset.shape',
      points: false,
      range: false, // the shape maps the period's phase 0 … 1 / 셰이핑은 주기의 위상 0 … 1을 사상
      active: () => getRissetParams().shapeKind === 'engine',
      enable: () => editRisset((d) => { d.shapeKind = 'engine'; }),
      disable: () => editRisset((d) => { d.shapeKind = 'linear'; }),
      get: () => { const p = getRissetParams(); return p.shapeKind === 'engine' ? { on: true, domain: null, dom: null, min: 0, max: 1, scale: 'lin', curve: p.shapeEngine } : null; },
      edit: (fn, ck) => editRisset((d) => { const v = { on: true, min: 0, max: 1, scale: 'lin', curve: d.shapeEngine }; fn(v); d.shapeEngine = v.curve; }, { coalesceKey: ck }),
      info: () => ({ range: [0, Math.max(0.25, Number(getRissetParams().shapePeriodSec) || 1)] }),
    }],
  };
  return [autos, shape];
});

// ==========================================================================
// Field: the guiding curve (always in use) / 필드: 가이드 곡선 (항상 쓰임)
// ==========================================================================

registerCurvePlaces('field', () => [{
  id: 'field.guide',
  label: t('field.guide'),
  places: [{
    key: 'field:guiding',
    label: t('field.guidingSub'),
    def: { unit: '', lo: 0, hi: 1 },
    slot: 'field.guiding',
    points: false,
    range: false, // y 0 … 1 runs from each voice's start pitch to its end pitch / 각 보이스의 시작 → 끝 음고
    active: () => true,
    enable: () => {},
    disable: null,
    get: () => { const g = getFieldParams()?.guiding; return g ? { on: true, domain: null, dom: null, min: 0, max: 1, scale: 'lin', curve: g } : null; },
    edit: (fn, ck) => editField((d) => { const v = { on: true, min: 0, max: 1, scale: 'lin', curve: d.guiding }; fn(v); d.guiding = v.curve; }, { coalesceKey: ck }),
    info: () => ({ range: [0, 1] }),
  }],
}]);

// ==========================================================================
// Wave: the medium c(x) along the string (always in use; up to WAVE_C_MAX_POINTS points with curvature) / 웨이브: 줄을 따른 매질 c(x)
// ==========================================================================

registerCurvePlaces('wave', () => [{
  id: 'wave.medium',
  label: t('wave.mediumTitle'),
  places: [{
    key: 'wave:c',
    label: t('cplace.mediumC'),
    def: { unit: '×', lo: 0.1, hi: 4 },
    active: () => true,
    enable: () => {},
    disable: null,
    get: () => { const p = getWaveParams(); return p?.c ? { on: true, domain: null, dom: null, min: p.cLo, max: p.cHi, scale: 'lin', curve: p.c } : null; },
    edit: (fn, ck) => editWave((d) => {
      const v = { on: true, domain: null, dom: null, min: d.cLo, max: d.cHi, scale: 'lin', curve: d.c };
      fn(v);
      // the medium keeps points with curvature handles: an engine shape is captured into them / 곡률 핸들이 있는 점으로 포착
      d.c = { engine: 'custom', customPoints: asPoints(v.curve, WAVE_C_MAX_POINTS) };
      d.cLo = v.min;
      d.cHi = v.max;
    }, { coalesceKey: ck }),
    info: () => ({ range: [0, 1] }),
  }],
}]);

// ==========================================================================
// Grid / Draw: the amount of every space-warp stage over time (stage.mixEnv) / 그리드·드로잉: 변형 단계별 시간에 따른 적용량
// ==========================================================================

/** Places of a warp stack: one amount envelope per stage. / 변형 스택의 자리: 단계마다 적용량 엔벨로프 하나 */
function warpMixPlaces(prefix, stack, edStack, span) {
  return (stack() || []).map((it) => {
    const id = it.id;
    const cur = () => (stack() || []).find((x) => x.id === id);
    const ed = (fn, ck = null) => edStack((st) => { const x = st.find((y) => y.id === id); if (x) fn(x); }, ck);
    return {
      key: `${prefix}:mix.${id}`,
      label: `${pickLocalized(SpaceWarpRegistry.get(it.type)?.name) || it.type} · ${t('warp.mix')}`,
      def: { unit: '', lo: 0, hi: 1 },
      limits: () => warpMixLimits(cur()), // ×15 / ×15
      active: () => !!cur()?.mixEnv?.on,
      // a new envelope holds the slider value: nothing changes yet / 새 엔벨로프는 슬라이더 값 유지
      enable: () => ed((x) => { x.mixEnv = x.mixEnv ? { ...x.mixEnv, on: true } : createMixEnv(x.mix); }),
      disable: () => ed((x) => { if (x.mixEnv) x.mixEnv = { ...x.mixEnv, on: false }; }),
      get: () => { const x = cur(); return x?.mixEnv?.on ? sanitizeMixEnv(x.mixEnv, x) : null; },
      edit: (fn, ck) => ed((x) => { const l = sanitizeMixEnv(x.mixEnv, x) || createMixEnv(x.mix); fn(l); x.mixEnv = l; }, ck),
      info: () => ({ range: span() }),
    };
  });
}

registerCurvePlaces('grid', () => {
  const doc = getGridParams();
  if (!doc?.space?.length) return [];
  const stack = () => getGridParams()?.space || [];
  const span = () => { const p = getGridParams(); const dm = gridDomain(p, getGridLines(p)); return [dm.t0, dm.t1]; };
  const places = warpMixPlaces('grid', stack, (fn, ck) => editGrid((d) => { fn(d.space); d.preset = ''; }, { coalesceKey: ck }), span);
  return [{ id: 'grid.space', label: t('grid.spaceTitle'), places }];
});

registerCurvePlaces('draw', () => {
  const s = getActiveStroke();
  if (!s?.fx?.length) return [];
  const sid = s.id;
  const span = () => { const x = getDrawParams()?.strokes.find((y) => y.id === sid); if (!x?.raw?.length) return [0, 1]; const e = strokeWarpEnv(applyTransform(x.raw.map((q) => ({ t: Number(q.t), p: Number(q.p), w: Number(q.w) })), x.transform)); return [e.t0, e.t1]; };
  const stack = () => getDrawParams()?.strokes.find((y) => y.id === sid)?.fx || [];
  const places = warpMixPlaces(`draw:${sid}`, stack, (fn, ck) => editDraw((d) => { const x = d.strokes.find((y) => y.id === sid); if (x) { x.fx = x.fx || []; fn(x.fx); } }, { coalesceKey: ck }), span);
  return [{ id: `draw.fx.${sid}`, label: `${t('draw.fxTitle')} · ${s.name || sid}`, places }];
});

// ==========================================================================
// Fractal: the generator's parameters, the pitch range and the level / 프랙탈: 생성기 파라미터 · 음역 · 레벨
// ==========================================================================

const FRACTAL_PLACE_LABEL = { 'seedSum.a': 'fractal.seedSum.a', 'seedSum.b': 'fractal.seedSum.b', 'fbm.H': 'fractal.fbm.H', 'weier.a': 'fractal.weier.a', 'weier.b': 'fractal.weier.b', 'cantor.gap': 'fractal.cantor.gap', 'map.lo': 'fractal.lo', 'map.hi': 'fractal.hi', 'gain.level': 'fractal.gain.level', 'lsys.angleSemitones': 'fractal.lsys.angle', 'lsys.stepSec': 'fractal.lsys.step', 'canon.ratio': 'fractal.canon.ratio', 'canon.baseNote': 'fractal.canon.baseNote', 'canon.stepSemitones': 'fractal.canon.step', 'canon.noteSec': 'fractal.canon.noteSec', 'canon.layerTranspose': 'fractal.canon.transpose' };

registerCurvePlaces('fractal', () => {
  const doc = getFractalParams();
  if (!doc) return [];
  const gen = getFractalGenerator(doc.mode);
  const labelOf = (d) => {
    const fif = d.id.match(/^fif\.d\.(\d+)$/);
    if (fif) return t('fractal.fif.d', Number(fif[1]) + 1);
    return FRACTAL_PLACE_LABEL[d.id] ? t(FRACTAL_PLACE_LABEL[d.id]) : (d.label && pickLocalized(d.label)) || d.id;
  };
  const place = (def) => ({
    key: `fractal:env.${def.id}`,
    label: labelOf(def),
    def: { unit: def.unit, lo: def.min, hi: def.max },
    limits: () => { const q = findFractalEnvDef(getFractalParams(), def.id) || def; return [q.min, q.max]; }, // ×15 range / ×15 범위
    active: () => !!getFractalParams().env?.[def.id]?.on,
    // a new lane holds the slider's value: nothing changes yet / 새 레인은 슬라이더 값 유지 — 아직 변화 없음
    enable: () => editFractal((d) => { const old = d.env[def.id]; d.env[def.id] = old ? { ...old, on: true } : createFractalEnvLane(d, findFractalEnvDef(d, def.id) || def); d.preset = ''; }),
    disable: () => editFractal((d) => { if (d.env[def.id]) d.env[def.id] = { ...d.env[def.id], on: false }; }),
    get: () => { const l = getFractalParams().env?.[def.id]; return l?.on ? l : null; },
    edit: (fn, ck) => editFractal((d) => { const l = normalizeEnvLane(findFractalEnvDef(d, def.id) || def, d.env[def.id]); fn(l); d.env[def.id] = l; d.preset = ''; }, { coalesceKey: ck }),
    // shape and range run along the line (0 … length), the level on the time of the piece / 모양·음역은 선을 따라, 레벨은 곡 시간
    info: () => ({ range: [0, def.group === 'gain' ? Math.max(1, getFractalBake().endSec) : Math.max(1, Number(getFractalParams().length) || 30)] }),
  });
  const defs = fractalEnvDefs(doc);
  const group = (g) => defs.filter((d) => d.group === g).map(place);
  // Seed sum: the seed g(u) itself (always in use; only its shape matters) / 씨앗 합: 씨앗 g(u) 자체
  const seed = doc.mode === 'seedSum' ? [{
    key: 'fractal:seedSum.curve',
    label: t('fractal.seedSum.curve'),
    def: { unit: '', lo: 0, hi: 1 },
    range: false,
    active: () => true,
    enable: () => {},
    disable: null,
    get: () => { const c = getFractalParams().seedSum?.curve; return c ? { on: true, domain: null, dom: null, min: 0, max: 1, scale: 'lin', curve: c } : null; },
    edit: (fn, ck) => editFractal((d) => { const v = { on: true, min: 0, max: 1, scale: 'lin', curve: d.seedSum.curve }; fn(v); d.seedSum.curve = v.curve; d.preset = ''; }, { coalesceKey: ck }),
    info: () => ({ range: [0, 1] }),
  }] : doc.mode === 'fif' && doc.fif.base === 'curve' ? [{
    // FIF on a base curve: the curve itself / 곡선 기준선 FIF: 그 곡선
    key: 'fractal:fif.curve',
    label: t('fractal.fif.curve'),
    def: { unit: '', lo: 0, hi: 1 },
    range: false,
    active: () => true,
    enable: () => {},
    disable: null,
    get: () => { const c = getFractalParams().fif?.curve; return c ? { on: true, domain: null, dom: null, min: 0, max: 1, scale: 'lin', curve: c } : null; },
    edit: (fn, ck) => editFractal((d) => { const v = { on: true, min: 0, max: 1, scale: 'lin', curve: d.fif.curve }; fn(v); d.fif.curve = v.curve; d.preset = ''; }, { coalesceKey: ck }),
    info: () => ({ range: [0, Math.max(1, Number(getFractalParams().length) || 30)] }),
  }] : [];
  return [
    { id: 'fractal.gen', label: `${t('fractal.cplace.gen')} · ${(gen?.name && pickLocalized(gen.name)) || t(`fractal.mode.${doc.mode}`)}`, places: [...seed, ...group('gen')] },
    { id: 'fractal.map', label: t('fractal.mapTitle'), places: group('map') },
    { id: 'fractal.sound', label: t('fractal.soundTitle'), places: group('gain') },
  ];
});

registerSelfCheck('Curve places: every studio provider lists working places (read only)', (a) => {
  const g = listCurveModules('glissando');
  a.equal(g[0]?.places.length, PER_VOICE_KEYS.length, 'Glissando: one place per per-voice setting');
  const sys = getChaosSystem(getChaosParams()?.system);
  if (sys) a.equal(listCurveModules('chaos')[0]?.places.length, sys.params.length, 'Chaos: one place per system parameter');
  a.equal(listCurveModules('cloud')[0]?.places.length, CURVE_KEYS.length, 'Cloud: the time curves');
  a.ok(listCurveModules('space').length >= 1, 'Space: the speed of sound at least');
  const tv = getTempoParams()?.voices?.length || 0;
  a.equal(listCurveModules('tempo').length, tv + 2, 'Tempo: one module per voice, the subject, Voices together');
  a.equal(listCurveModules('risset')[0]?.places.length, AUTOMATABLE_PARAMS.length, 'Risset: every automatable parameter');
  a.ok(findCurvePlace('risset', 'risset:shape')?.points === false, 'Risset shape: function only');
  a.ok(findCurvePlace('field', 'field:guiding')?.active(), 'Field: the guiding curve is always in use');
  a.ok(findCurvePlace('wave', 'wave:c')?.active(), 'Wave: the medium curve is always in use');
  a.equal(asPoints({ engine: 'trig' }, 12).length <= 12, true, 'captured shapes respect the anchor budget');
  a.ok(findCurvePlace('fractal', 'fractal:env.gain.level'), 'Fractal: the level at least (generator parameters and range with the curve generators)');
  for (const st of ['glissando', 'chaos', 'space', 'cloud', 'tempo', 'risset', 'field', 'wave', 'fractal', 'draw', 'grid']) {
    for (const p of listCurvePlaces(st)) {
      a.ok(typeof p.get === 'function' && typeof p.edit === 'function' && typeof p.active === 'function' && typeof p.enable === 'function', `${p.key}: get / edit / active / enable`);
      a.ok(Number.isFinite(p.def.lo) && Number.isFinite(p.def.hi) && p.def.hi > p.def.lo, `${p.key}: value limits`);
      const l = p.get();
      if (l) a.ok(Number.isFinite(l.min) && Number.isFinite(l.max) && l.curve && typeof l.curve.engine === 'string', `${p.key}: lane shape`);
    }
    a.equal(new Set(listCurvePlaces(st).map((p) => p.key)).size, listCurvePlaces(st).length, `${st}: keys unique`);
  }
  a.equal(findCurvePlace('glissando', 'nope'), null, 'unknown key → null');
}, { group: 'ui' });

registerSelfCheck('Curve places: Tempo — transposition over time, function subject and Voices together switch on without a change and off again', (a) => {
  withIsolatedState(() => {
    StudioRegistry.setParams('tempo', TEMPO_PRESETS.golden(), { history: false });
    const sig = () => { const d = getTempoParams(); return tempoSignature(d, resolveSubject(d).sub); };
    const s0 = sig();
    const id = getTempoParams().voices[1].id;
    const pitch = findCurvePlace('tempo', `tempo:pitch.${id}`);
    a.ok(pitch && !pitch.active() && pitch.points !== false, 'a place per voice, off at first, points or function');
    pitch.enable();
    a.ok(pitch.active() && pitch.get().min === 0 && pitch.get().max === 0, 'on: flat at 0');
    a.equal(getTempoBake().voices[1].midi.join(), (() => { pitch.disable(); const m = getTempoBake().voices[1].midi.join(); pitch.enable(); return m; })(), 'switching it on changes no pitch');
    pitch.edit((view) => { view.max = 7; });
    a.equal(getTempoParams().voices[1].pitch.hi, 7, 'the range is written to the voice');
    pitch.disable();
    a.equal(sig(), s0, 'off: the bake is what it was');
    const subj = findCurvePlace('tempo', 'tempo:subjfn');
    a.ok(subj && !subj.active(), 'function subject: off for a note subject');
    subj.enable();
    a.ok(subj.active() && getTempoParams().subject.source === 'function' && getTempoParams().subject.before === 'editor' && subj.get().curve, 'on: the function is the subject, the old source remembered');
    subj.edit((view) => { view.min = 50; view.max = 62; });
    a.equal(getTempoParams().subject.fn.lo, 50, 'pitch range written');
    subj.disable();
    a.ok(getTempoParams().subject.source === 'editor' && !('before' in getTempoParams().subject), 'off: back to the note editor');
    a.equal(sig(), s0, 'and the bake is what it was');
    const lane = findCurvePlace('tempo', 'tempo:voiceSet.transpose');
    a.ok(lane && !lane.active(), 'Voices together: a place per target');
    lane.enable();
    a.ok(lane.active() && getTempoParams().voiceSet.transpose.mode === 'env', 'on: the envelope over the voices');
    a.equal(lane.info().markers.length, 3, 'one marker per voice');
    lane.disable();
    a.ok(!lane.active() && getTempoParams().voices.every((v) => !v.own), 'off: the voices have their own values again');
    a.equal(listCurvePlaces('tempo').filter((p) => p.key.startsWith('tempo:voiceSet.')).length, VOICE_SET_KEYS.length, 'every target');
  });
}, { group: 'ui' });

registerSelfCheck('×15 range: Chaos, Fractal, Field, Warp and Tremolo keep a value outside the slider only when ticked', (a) => {
  const sys = getChaosSystem('lorenz');
  const rho = sys.params.find((p) => p.id === 'rho');
  const [, rhoHi] = wideLimits(rho.min, rho.max, true);
  a.ok(resolveSystemParams(sys, { rho: 1e9 }).rho === rho.max, 'Chaos: off → slider end');
  a.ok(resolveSystemParams(sys, { rho: 1e9 }, { wide: { rho: true } }).rho === rhoHi, `Chaos: ×15 → ${rhoHi}`);
  a.ok(resolveSystemParams(sys, { rho: rho.max * 2 }, { wide: { rho: true } }).rho === rho.max * 2, 'Chaos: ×15 keeps a value in the wide range');
  const f0 = normalizeFractalParams({ mode: 'fbm', fbm: { H: 3 } });
  const f1 = normalizeFractalParams({ mode: 'fbm', fbm: { H: 3 }, wide: { 'fbm.H': true } });
  a.ok(f0.fbm.H <= 0.95 && f1.fbm.H === 3 && f1.wide?.['fbm.H'] === true, `Fractal: H 3 → ${f0.fbm.H} off, ${f1.fbm.H} ×15`);
  a.ok(normalizeFractalParams({ gain: { level: -5 }, wide: { 'gain.level': true } }).gain.level === 0, 'Fractal: a level never goes below 0');
  a.ok(layerAmountAt({ amount: 10 }, 0) === 3 && layerAmountAt({ amount: 10, wide: { amount: true } }, 0) === 10, 'Field: layer strength 10 → 3 off, 10 ×15');
  const st = (wide) => sanitizeWarpStack([{ type: SpaceWarpRegistry.list()[0].id, mix: 3, ...(wide ? { wide: { mix: true } } : {}) }])[0];
  a.ok(st(false).mix === 1 && st(true).mix === 3 && st(true).wide?.mix === true, 'Warp: amount 3 → 1 off, 3 ×15');
  a.ok(warpMixLimits({ wide: { mix: true } }).join() === '-7,8', 'Warp: ×15 amount −7 … 8');
  const env = createMixEnv(3);
  a.ok(Math.abs(env.min + (env.max - env.min) * env.curve.customPoints[0].y - 3) < 1e-9, 'Warp: a new envelope holds an amount of 3');
  a.ok(normalizeTremolo({ rate: 100 }).rate === 40 && normalizeTremolo({ rate: 100, wide: { rate: true } }).rate === 100, 'Tremolo: rate 100 Hz → 40 off, 100 ×15');
  a.ok(tremoloHz(normalizeTremolo({ rate: 100, wide: { rate: true } })) === 100, 'Tremolo: the evaluator rate follows ×15');
}, { group: 'ui' });
