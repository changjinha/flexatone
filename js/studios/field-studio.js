/**
 * Flexatone — studios/field-studio.js
 * Layer 2 (studios): Field Studio plugin — vector-field particle trajectories.
 * 계층 2 (studios): 필드 스튜디오 플러그인 — 벡터장 입자 궤적.
 *
 * Registers `FieldStudio` with the StudioRegistry. Its whole document (field, guiding curve,
 * force nodes, particle voices, view) lives in appState.studioParams.field, so it is saved
 * with the project and undoable. The workspace UI (canvases, panels, audio) lives in
 * studios/field/field-canvases.js + field-audio.js and is mounted by ui/studio-host.js —
 * this file stays DOM- and audio-free (architecture DAG).
 * 문서는 appState.studioParams.field에 저장(저장·실행 취소 가능). UI/오디오는 별도 파일이며
 * ui/studio-host.js가 마운트 — 이 파일은 DOM·오디오에 의존하지 않음.
 *
 * Bake to Glissando Voices: each particle's baked trajectory becomes a standard Voice
 * (engine 'custom', log pitch F0→F1, Speed→Gain as gain points).
 * Imports: core/*, modules/*, studios/registry.js, studios/field/vector-field-engine.js.
 */

import { clipWindow, splitClip, syncLinkedAfterEdit } from '../core/line-clip.js';
import { clamp, roundTo, deepClone } from '../core/math-utils.js';
import { midiToFreq } from '../core/units.js';
import { appState, registerSelfCheck, withIsolatedState } from '../core/state.js';
import { captureCurveToCustomPoints } from '../modules/curve-engine.js';
import { normalizeTremolo } from '../core/tremolo-config.js';
import { StudioRegistry } from './registry.js';
import {
  createDefaultFieldParams,
  bakeFieldVoices,
  lookupBakedSample,
  getBakeCount,
  VectorFieldPluginEngine,
  FIELD_STEPS,
  evalGuidingCurve,
  migrateFieldDoc,
  createFieldLayer,
  transformBakedPoints,
  lookupBakedSampleExt,
} from './field/vector-field-engine.js';
import { sanitizeLocks, applyLocks, lockWeight, registerLockFinder, touchingEnds } from '../core/point-lock.js';
import { createFieldRegion, regionWeight } from './field/field-regions.js';
import { layerWeight, layerVector, createLayerFn, syncLayerFnVars, P_REF } from './field/field-layers.js';
import { setFieldEnvSpan, fieldTimeSpan, createNodeLane, nodeAt, followTimeLane, writeLanePoint, normalizeNodeLane, fadeInLane, freezeFieldAt } from './field/field-node-env.js';
import { compileLane } from './space/space-lanes.js';
const compileLaneForCheck = (lane, x) => compileLane(normalizeNodeLane('midi', lane), [0, 10])(x);
import { timbreSpecToVoiceFields } from '../modules/timbre-spec.js';

export const FIELD_ID = 'field';

/** Field document = defaults overlaid with the saved params (deep). / 필드 문서 */
export function getFieldParams() {
  // Pre-layer documents are converted to absolute layers on read / 레이어 이전 문서는 읽을 때 변환
  const p = StudioRegistry.has(FIELD_ID) ? migrateFieldDoc(StudioRegistry.getParams(FIELD_ID)) : createDefaultFieldParams();
  setFieldEnvSpan(fieldTimeSpan(p)); // x range of node envelopes without their own range / 노드 엔벨로프의 자동 x 범위
  return p;
}

/**
 * Apply an edit to the Field document. `fn(doc)` mutates a draft copy; physics edits are
 * undoable, view-only edits pass { history: false }.
 * 필드 문서 편집 (뷰 전용 변경은 history:false).
 */
export function editField(fn, { history = true, coalesceKey = null } = {}) {
  const draft = getFieldParams();
  const before = draft.voices.some((v) => v.link?.on) ? deepClone(draft.voices) : null;
  fn(draft);
  // 🔗 linked pieces of one particle keep one shape (core/line-clip.js) / 링크된 조각은 같은 모양 유지
  if (before) syncLinkedAfterEdit(before, draft.voices, FIELD_LINK_KEYS, draft.activeVoiceId);
  return StudioRegistry.setParams(FIELD_ID, draft, { history, coalesceKey });
}

export function getActiveParticle(params = getFieldParams()) {
  return params.voices.find((v) => v.id === params.activeVoiceId) || params.voices[0] || null;
}

export function isParticleAudible(v, params = getFieldParams()) {
  const anySolo = params.voices.some((x) => x.solo);
  return anySolo ? !!v.solo : !v.muted;
}

/**
 * Fields linked pieces of a particle share (🔗): its physics and pitch range. Timing, play range, timbre
 * and gain stay each piece's own. / 링크된 조각이 공유하는 필드: 물리와 음고 범위.
 */
export const FIELD_LINK_KEYS = Object.freeze(['f0Midi', 'f1Midi', 'mass', 'drag', 'launchAngle', 'launchSpeed', 'restitution', 'boundaryMode', 'coupling', 'retroMode', 'reverse', 'inverse']);

/** Played window of a particle (its clip on the whole trajectory). / 입자의 재생 창 */
export function particleWindow(v) {
  return clipWindow(v.clip, v.startTime, v.duration);
}

/**
 * ✂ Cut a particle at `sec` into two linked pieces (Locate double-click). Both keep the whole
 * trajectory span; their clips split the played part. / 입자를 sec에서 링크된 두 조각으로 자르기
 */
export function splitParticle(id, sec) {
  let ok = false;
  editField((d) => {
    const i = d.voices.findIndex((x) => x.id === id);
    const v = d.voices[i];
    if (!v) return;
    const cl = splitClip(v.clip, v.startTime, v.duration, sec);
    if (!cl) return;
    const linkId = v.link?.id || `ln_${Math.random().toString(36).slice(2, 8)}`;
    const b = deepClone(v);
    b.id = `pv_${Math.random().toString(36).slice(2, 8)}`;
    b.name = `${String(v.name).replace(/ ✂\d+$/, '')} ✂${Math.max(1, d.voices.filter((x) => x.link?.id === linkId).length) + 1}`.slice(0, 40);
    b.solo = false;
    v.link = { id: linkId, on: true };
    b.link = { id: linkId, on: true };
    if (cl[0]) v.clip = cl[0]; else delete v.clip;
    if (cl[1]) b.clip = cl[1]; else delete b.clip;
    d.voices.splice(i + 1, 0, b);
    d.activeVoiceId = b.id;
    ok = true;
  });
  return ok;
}

/**
 * Heard points of every particle for the current document: the memoised physics bake with each particle's
 * Retrograde / Inverse applied (transformBakedPoints). Memoised by the bake and the switches.
 * 현재 문서의 입자별 들리는 점: 캐시된 물리 베이크 + 입자별 역행 / 반전 (베이크와 스위치로 캐시).
 */
let heardCache = { raw: null, sig: '', map: null };
export function getBakedMap(params = getFieldParams()) {
  const raw = bakeFieldVoices(params);
  const voices = migrateFieldDoc(params).voices || [];
  const locks = sanitizeLocks(params?.locks);
  let sig = voices.filter((v) => v.reverse || v.inverse).map((v) => `${v.id}:${v.reverse ? 1 : 0}${v.inverse ? 1 : 0}`).join(',');
  if (locks.ids.length) sig += `|${JSON.stringify([locks, voices.map((v) => [v.id, v.startTime, v.duration, v.f0Midi, v.f1Midi, v.clip ?? 0, v.retroMode ?? 0])])}`;
  if (!sig) return raw;
  if (heardCache.raw === raw && heardCache.sig === sig) return heardCache.map;
  const map = new Map(raw);
  for (const v of voices) if ((v.reverse || v.inverse) && raw.has(v.id)) map.set(v.id, transformBakedPoints(v, raw.get(v.id)));
  if (locks.ids.length) lockFieldLines(voices, map, locks);
  heardCache = { raw, sig, map };
  return map;
}

/**
 * Ends that touch as placed, without the vector field (the pure paths along the guide), for "Lock touching
 * ends". / 벡터장 없이(가이드만) 맞닿은 끝 — "맞닿은 점 모두 잠금"용
 */
export function fieldTouchingEnds(params = getFieldParams()) {
  const pure = { ...params, fieldEnabled: false, locks: undefined };
  const map = getBakedMap(pure);
  const voices = migrateFieldDoc(pure).voices || [];
  const lines = [];
  for (const v of voices) {
    const pts = map.get(v.id);
    if (!pts?.length) continue;
    const w = clipWindow(v.clip, v.startTime, v.duration);
    const at = (u) => v.f0Midi + (v.f1Midi - v.f0Midi) * lookupBakedSampleExt(v, pts, u).y;
    lines.push({ id: v.id, s0: w.s0, s1: w.s1, p0: at(w.u0), p1: at(w.u1) });
  }
  return touchingEnds(lines);
}
registerLockFinder('field', (doc) => fieldTouchingEnds(doc));

/**
 * End-point locks (core/point-lock.js) on the heard trajectories: the start of the later particle stays on
 * the end of the earlier one in pitch, after the vector field moved them. / 끝점 잠금: 뒤 입자의 시작을 앞 입자의 끝에
 */
export function lockFieldLines(voices, map, locks) {
  const byId = new Map(voices.map((v) => [v.id, v]));
  const midiAt = (v, frac) => { const pts = map.get(v.id); return pts?.length ? v.f0Midi + (v.f1Midi - v.f0Midi) * lookupBakedSampleExt(v, pts, frac).y : null; };
  const win = (v) => clipWindow(v.clip, v.startTime, v.duration);
  return applyLocks(locks.ids, {
    startOf: (id) => byId.get(id)?.startTime,
    endMidi: (id) => midiAt(byId.get(id), win(byId.get(id)).u1),
    startMidi: (id) => midiAt(byId.get(id), win(byId.get(id)).u0),
    shift: (id, dMidi) => {
      const v = byId.get(id);
      const span = v.f1Midi - v.f0Midi;
      const pts = map.get(id);
      if (Math.abs(span) < 1e-6 || !pts?.length) return;
      const { u0, u1 } = win(v);
      const dy = dMidi / span;
      const n = Math.max(1, pts.length - 1);
      map.set(id, pts.map((p, i) => ({ ...p, y: p.y + dy * lockWeight(locks.mode, i / n, Math.max(0, u0), Math.min(1, u1)) })));
    },
  });
}

/**
 * Convert one particle to a Glissando Voice. The custom spline follows the trajectory as
 * it will be heard (Retrograde Mode honoured); Speed→Gain becomes the gain envelope.
 * 입자 하나를 글리산도 보이스로 변환 (역행 모드·유속→게인 반영).
 */
export function particleToGlissandoVoice(v, pts, helpers, index) {
  const n = FIELD_STEPS;
  const dense = [];
  for (let i = 0; i <= n; i++) {
    const x = i / n;
    dense.push({ x: roundTo(x, 5), y: roundTo(lookupBakedSample(v, pts, x).y, 5), handles: [] });
  }
  // includeTransforms forces a real adaptive fit (a plain custom source would be copied as-is)
  // includeTransforms: 원본을 그대로 복사하지 않고 실제 적응형 근사 수행
  const customPoints = captureCurveToCustomPoints({ engine: 'custom', customPoints: dense, reverse: false, inverse: false }, { tolerance: 0.0015, maxAnchors: 64, includeTransforms: true });
  const gainPoints = [];
  for (let i = 0; i <= 16; i++) {
    const x = i / 16;
    gainPoints.push({ x: roundTo(x, 4), y: roundTo(clamp(lookupBakedSample(v, pts, x).gainMod, 0, 1), 4), handles: [] });
  }
  // A trimmed / extended particle bakes as a Glissando voice with the same play range (core/line-clip.js)
  // 잘리거나 늘린 입자는 같은 재생 구간을 가진 글리산도 보이스로
  const win = particleWindow(v);
  const clip = v.clip ? { clip: { u0: win.u0, u1: win.u1, ext: 'tangent' } } : {};
  return helpers.createDefaultVoice(index, {
    ...clip,
    name: v.name,
    color: v.color,
    solo: !!v.solo,
    muted: !!v.muted,
    startTime: v.clip ? win.s0 : v.startTime,
    duration: v.clip ? win.s1 - win.s0 : v.duration,
    baseGain: v.baseGain,
    f0Hz: roundTo(midiToFreq(v.f0Midi), 2),
    f1Hz: roundTo(midiToFreq(v.f1Midi), 2),
    f0Fine: 0,
    f1Fine: 0,
    logScale: true,
    ...timbreSpecToVoiceFields(v.timbre), // Mix or ƒ(x) carried into the baked voice / 믹스·ƒ(x)를 베이킹 보이스에 그대로
    engine: 'custom',
    lastNonCustomEngine: 'harmonic',
    customPoints,
    gainMode: 'points',
    gainPoints,
    tremolo: normalizeTremolo(v.tremolo),
  });
}

export const FieldStudio = {
  id: FIELD_ID,
  name: { en: 'Field Studio', ko: '필드 스튜디오' },
  description: { en: 'Vector-field particle trajectories baked at edit time', ko: '에디팅 시점에 베이킹되는 벡터장 입자 궤적' },
  order: 30,
  status: 'ready',
  usesVoiceEditor: false,
  /** Rendered by its own workspace, not by the generic studio panel. / 전용 작업 공간 사용 */
  schema: [],
  workspace: 'field',
  defaultParams: createDefaultFieldParams,
  generateVoices(params, helpers) {
    params = migrateFieldDoc(params);
    const baked = getBakedMap(params); // with Retrograde / Inverse / 역행·반전 포함
    return params.voices.map((v, i) => particleToGlissandoVoice(v, baked.get(v.id), helpers, helpers.startIndex + i));
  },
};

StudioRegistry.register(FieldStudio);

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

registerSelfCheck('Field studio: physics, edit-time bake cache, bake to Glissando', (a) => {
  a.ok(StudioRegistry.has(FIELD_ID), 'registered');
  const p = createDefaultFieldParams();
  a.equal(JSON.stringify(createDefaultFieldParams()), JSON.stringify(createDefaultFieldParams()), 'defaults are deterministic (stable bake cache)');
  const before = getBakeCount();
  const m1 = bakeFieldVoices(p);
  const m2 = bakeFieldVoices(deepClone(p));
  a.ok(m1 === m2, 'same physics → cached (no re-integration)');
  a.equal(getBakeCount() - before <= 1, true, 'integrated at most once');
  const pts = m1.get(p.voices[0].id);
  a.equal(pts.length, FIELD_STEPS + 1, 'baked sample count');
  a.ok(pts.every((q) => Number.isFinite(q.y) && Number.isFinite(q.t)), 'finite trajectory');
  a.near(pts[0].y, 0, 1e-12, 'starts at y = 0');
  // Sonification edits never re-bake / 음향화 파라미터는 다시 베이킹하지 않음
  const q = deepClone(p);
  q.voices[0].speedToGain = 0.9;
  q.voices[0].timbre.saw = 1;
  a.ok(bakeFieldVoices(q) === m2, 'sonification change keeps the cache');
  q.voices[0].mass = 3.3;
  a.ok(bakeFieldVoices(q) !== m2, 'physics change re-bakes');
  // ODE mode marches t linearly / ODE 모드는 t가 선형 진행
  const ode = { ...deepClone(p), flowMode: 'ode' };
  const op = VectorFieldPluginEngine.bakeVoice(ode.voices[0], ode, ode.guiding, []);
  a.near(op[110].t, 0.5, 1e-12, 'ODE t = s');
  // Bake to Glissando voices (isolated) / 글리산도 보이스로 베이킹 (격리 상태)
  withIsolatedState(() => {
    const voices = StudioRegistry.generateVoices(FIELD_ID, p);
    a.equal(voices.length, p.voices.length, 'one voice per particle');
    const v = voices[0];
    a.ok(v.engine === 'custom' && v.customPoints.length >= 2 && v.customPoints.length <= 64, `adaptive spline (${v.customPoints.length} anchors)`);
    a.near(v.f0Hz, midiToFreq(p.voices[0].f0Midi), 0.01, 'F0 from particle');
    a.equal(appState.voices.length >= 1, true, 'state untouched by generateVoices');
  });
}, { group: 'studio' });

registerSelfCheck('Field studio: a layer user function adds its typed field (variables found in the text)', (a) => {
  const L = { id: 'fl_t', enabled: true, mode: 'add', amount: 1, range: { full: true }, nodes: [], fn: createLayerFn() };
  const F = L.fn;
  F.vx = '0'; F.vy = 'k*y'; F.vars = syncLayerFnVars(F, true);
  a.equal(F.vars.map((v) => v.name).join(','), 'k', 'k found, x / y are coordinates');
  F.vars[0].value = 2;
  a.near(layerVector(L, 1, 60 + P_REF).vy, 2, 1e-12, 'ẏ = k·y with y = 1 one P_REF above C4');
  a.near(layerVector(L, 1, 60).vy, 0, 1e-12, 'y = 0 at C4');
  a.equal(layerVector({ ...L, fn: { ...F, on: false } }, 1, 84).vy, 0, 'off adds nothing');
  a.equal(layerVector({ ...L, fn: { ...F, vy: 'k*(' } }, 1, 84).vy, 0, 'an error adds nothing');
  a.equal(layerVector({ ...L, fn: { ...F, vy: '1/0' } }, 1, 84).vy, 0, 'not finite → 0');
  const p = createDefaultFieldParams();
  const m1 = bakeFieldVoices(p);
  const q = deepClone(p);
  q.layers[0].fn = createLayerFn();
  a.ok(bakeFieldVoices(q) !== m1, 'adding a function re-bakes');
}, { group: 'studio' });

registerSelfCheck('Field studio: local regions modulate the field only inside', (a) => {
  const p = createDefaultFieldParams();
  a.ok(Array.isArray(p.regions) && p.regions.length === 0, 'no regions by default');
  const v = p.voices[0];
  const base = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.5, v, p, p.guiding, []);
  // Particle 1 = 0 → 3.2 s, C3 → C5, so (t, y) = (0.5, 0.5) is (1.6 s, MIDI 60) / 입자 1 기준
  const r = createFieldRegion('rect', 1.6, 60);
  Object.assign(r, { w: 0.4, h: 2.4, feather: 0, gain: { guide: 0, nodes: 0, turb: 0, wells: 0 } });
  const q = { ...deepClone(p), regions: [r] };
  a.near(regionWeight(r, 1.6, 60), 1, 1e-12, 'weight 1 inside');
  a.near(regionWeight(r, 3.0, 60), 0, 1e-12, 'weight 0 outside');
  a.near(regionWeight({ ...r, invert: true }, 3.0, 60), 1, 1e-12, 'invert flips');
  const inside = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.5, v, q, q.guiding, []);
  a.ok(Math.abs(inside.vy) < 1e-9, `all components off → vy = 0 inside (${inside.vy})`);
  const out0 = VectorFieldPluginEngine.evaluateFieldAt(0.05, 0.1, v, p, p.guiding, []);
  const out1 = VectorFieldPluginEngine.evaluateFieldAt(0.05, 0.1, v, q, q.guiding, []);
  a.near(out1.vy, out0.vy, 1e-12, 'unchanged outside');
  a.ok(Math.abs(base.vy - inside.vy) > 1e-6, 'region changes the field inside');
  a.ok(bakeFieldVoices(q) !== bakeFieldVoices(p), 'regions are part of the bake signature');
  const pushR = { ...r, gain: { guide: 1, nodes: 1, turb: 1, wells: 1 }, flowAngle: 90, flowStrength: 2 };
  const pushed = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.5, v, { ...p, regions: [pushR] }, p.guiding, []);
  a.near(pushed.vy - base.vy, 2, 1e-9, 'flow push adds (cos θ, sin θ)·s');
}, { group: 'studio' });

registerSelfCheck('Field studio: live view freezes the field at the moment (freezeFieldAt)', (a) => {
  const p = createDefaultFieldParams();
  const end = fieldTimeSpan(p);
  const L = p.layers.find((x) => (x.nodes || []).length);
  L.nodes[0].env = { sec: followTimeLane(end), midi: createNodeLane('midi', L.nodes[0].midi + 7, { span: end }) };
  L.env = { amount: fadeInLane('amount', 1, end, end) };
  p.fieldEnv = { amount: fadeInLane('field', 1, end / 2, end) };
  const tau = end * 0.4;
  const f = freezeFieldAt(p, tau);
  a.ok(!f.fieldEnv && !(f.layers.find((x) => x.id === L.id).env?.amount?.on) && !f.layers.flatMap((x) => x.nodes || []).some((n) => n.env), 'no envelope left');
  const v = p.voices[0];
  const fr = { s: v.startTime, d: v.duration, m0: v.f0Midi, sp: v.f1Midi - v.f0Midi };
  const tn = (tau - fr.s) / fr.d;
  for (const yn of [0.2, 0.5, 0.8]) {
    const live = VectorFieldPluginEngine.evaluateFieldAt(tn, yn, v, p, p.guiding, []);
    const frozen = VectorFieldPluginEngine.evaluateFieldAt(tn, yn, v, f, f.guiding, []);
    a.near(frozen.vy, live.vy, 1e-6, `same field at the moment (y ${yn})`);
  }
  a.ok(p.layers.find((x) => x.id === L.id).env?.amount?.on, 'the document itself is untouched');
}, { group: 'studio' });

registerSelfCheck('Field studio: field strength / layer strength envelopes (fade the field in)', (a) => {
  const p = createDefaultFieldParams();
  const end = fieldTimeSpan(p);
  // strength 0 = no field: every particle rides its guiding curve / 세기 0 = 장 없음: 가이드 곡선을 그대로
  const off = { ...deepClone(p), fieldAmount: 0 };
  const m0 = bakeFieldVoices(off);
  let dev = 0;
  for (const v of off.voices) for (const q of m0.get(v.id)) dev = Math.max(dev, Math.abs(q.y - evalGuidingCurve(clamp(q.t, 0, 1), off.guiding)));
  a.ok(dev < 1e-6, `strength 0 = the guiding curve (${dev})`);
  a.ok(bakeFieldVoices({ ...deepClone(p), fieldAmount: 1 }) !== m0, 'strength is part of the bake signature');
  // fade in over the whole piece: on the curve at the start, off it later / 페이드인: 처음엔 곡선 위, 나중엔 벗어남
  const fade = { ...deepClone(p), fieldEnv: { amount: fadeInLane('field', 1, end, end) } };
  const mf = bakeFieldVoices(fade);
  const full = bakeFieldVoices(p);
  const v = p.voices[0];
  const fr = { s: v.startTime, d: v.duration };
  const atSec = (pts, sec) => pts[Math.round(clamp((sec - fr.s) / fr.d, 0, 1) * (pts.length - 1))];
  const early = atSec(mf.get(v.id), fr.s + fr.d * 0.02);
  a.ok(Math.abs(early.y - evalGuidingCurve(clamp(early.t, 0, 1), p.guiding)) < 0.02, 'fade-in: near the curve at the start');
  const late = mf.get(v.id)[mf.get(v.id).length - 1];
  a.ok(Math.abs(late.y - full.get(v.id)[full.get(v.id).length - 1].y) > 1e-4 || Math.abs(late.y - evalGuidingCurve(1, p.guiding)) > 1e-4, 'fade-in: the field acts later');
  // a layer strength envelope held at 0 = the layer at strength 0 / 레이어 세기 엔벨로프 0 = 세기 0
  const z = deepClone(p);
  z.layers[0].amount = 0;
  const ze = deepClone(p);
  ze.layers[0].env = { amount: createNodeLane('amount', 0, { span: end }) };
  const a0 = bakeFieldVoices(z);
  const a1 = bakeFieldVoices(ze);
  let dd = 0;
  for (const vv of p.voices) a0.get(vv.id).forEach((q, i) => { dd = Math.max(dd, Math.abs(q.y - a1.get(vv.id)[i].y)); });
  a.ok(dd < 1e-6, `layer envelope at 0 = strength 0 (${dd})`);
}, { group: 'studio' });

registerSelfCheck('Field studio: force node envelopes (strength / radius / position over time)', (a) => {
  const p = createDefaultFieldParams();
  const L = p.layers.find((x) => (x.nodes || []).length);
  a.ok(!!L, 'default document has a node');
  const n = L.nodes[0];
  const raw = bakeFieldVoices(p);
  // a new lane holds the value: ticking it changes nothing / 새 레인은 값을 유지
  const q = deepClone(p);
  const qn = q.layers.find((x) => x.id === L.id).nodes[0];
  qn.env = { strength: createNodeLane('strength', qn.strength, { span: 10 }), midi: createNodeLane('midi', qn.midi, { span: 10 }) };
  const held = bakeFieldVoices(q);
  a.ok(held !== raw, 'an envelope is part of the bake signature');
  let diff = 0;
  for (const v of p.voices) raw.get(v.id).forEach((pt, i) => { diff = Math.max(diff, Math.abs(pt.y - held.get(v.id)[i].y)); });
  a.ok(diff < 1e-6, `held lanes = same paths (${diff})`);
  // a ramp moves the value over the piece / 램프는 곡 동안 값을 바꿈
  setFieldEnvSpan(10);
  const ramp = { on: true, dom: [0, 10], min: 0, max: 2, curve: { engine: 'custom', reverse: false, inverse: false, customPoints: [{ x: 0, y: 0, handles: [] }, { x: 1, y: 1, handles: [] }] } };
  const r = { ...n, env: { strength: ramp } };
  a.near(nodeAt(r, 0).strength, 0, 1e-6, 'strength at 0 s');
  a.near(nodeAt(r, 5).strength, 1, 1e-3, 'strength at 5 s');
  a.near(nodeAt(r, 10).strength, 2, 1e-6, 'strength at 10 s');
  a.ok(nodeAt(n, 3) === n, 'no envelope = the node itself');
  const f = followTimeLane(10);
  a.near(nodeAt({ ...n, env: { sec: f } }, 4).sec, 4, 1e-3, 'Follow time: X = now');
  // dragging writes points; out-of-range values widen the range / 드래그 = 점 기록, 범위 확장
  const lane = createNodeLane('midi', 60, { span: 10, midiRange: [48, 72] });
  writeLanePoint('midi', lane, 5, 90, null);
  a.near(compileLaneForCheck(lane, 5), 90, 0.05, 'written value read back');
  a.near(compileLaneForCheck(lane, 0), 60, 0.05, 'old value kept after widening');
  writeLanePoint('midi', lane, 8, 50, 5);
  a.ok(lane.curve.customPoints.every((pt) => !(pt.x > 0.51 && pt.x < 0.79)), 'points between two steps are replaced');
}, { group: 'studio' });

registerSelfCheck('Field studio: particle Retrograde / Inverse', (a) => {
  const p = createDefaultFieldParams();
  const v = p.voices[0];
  const raw = bakeFieldVoices(p).get(v.id);
  const q = deepClone(p);
  Object.assign(q.voices[0], { reverse: true, inverse: true });
  a.ok(bakeFieldVoices(q) === bakeFieldVoices(p), 'switches do not re-integrate');
  const both = getBakedMap(q).get(v.id);
  a.equal(both.length, raw.length, 'same sample count');
  a.near(both[0].y, 1 - raw[raw.length - 1].y, 1e-12, 'retrograde + inverse: first = mirrored last');
  a.near(both[0].t, 1 - raw[raw.length - 1].t, 1e-12, 'retrograde: t → 1 − t');
  a.ok(getBakedMap(p).get(v.id) === raw, 'switches off = the bake itself');
  const r = deepClone(p);
  r.voices[0].inverse = true;
  a.near(lookupBakedSample(r.voices[0], getBakedMap(r).get(v.id), 0.3).y, 1 - lookupBakedSample(v, raw, 0.3).y, 1e-9, 'inverse: y → 1 − y');
}, { group: 'studio' });

registerSelfCheck('Field studio: vector field OFF = pure guiding curve', (a) => {
  const p = { ...createDefaultFieldParams(), fieldEnabled: false };
  const map = bakeFieldVoices(p);
  for (const v of p.voices) {
    const pts = map.get(v.id);
    a.equal(pts.length, FIELD_STEPS + 1, 'baked sample count');
    a.ok(pts.every((q, i) => Math.abs(q.t - i / FIELD_STEPS) < 1e-12), 't = s (no retrograde)');
    a.ok(pts.every((q) => Math.abs(q.y - evalGuidingCurve(q.t, p.guiding)) < 1e-12), 'y = guiding curve exactly');
  }
  const q = deepClone(p);
  q.turbulence = 2; q.nodes = []; q.guideAttraction = 0;
  a.ok(bakeFieldVoices(q) === bakeFieldVoices(p), 'field settings ignored while OFF (cached)');
  const r = deepClone(p);
  r.guiding.alpha = 10;
  a.ok(bakeFieldVoices(r) !== bakeFieldVoices(p), 'guide edits re-bake while OFF');
  a.ok(bakeFieldVoices({ ...deepClone(p), fieldEnabled: true }) !== bakeFieldVoices(p), 'ON vs OFF bake differ');
}, { group: 'studio' });

registerSelfCheck('Field studio: absolute layer stack — modes, order, range edge, migration', (a) => {
  const p = createDefaultFieldParams();
  const v = p.voices[0];
  const main = p.layers[0];
  a.ok(main.range.full !== false && layerWeight(main, 0, 12) === 1 && layerWeight(main, 30, 120) === 1, 'main field covers the full range');
  const at = (layers, t, y) => VectorFieldPluginEngine.evaluateFieldAt(t, y, v, { ...p, layers }, p.guiding, []);
  const box = { full: false, t0: 1.2, t1: 2.0, m0: 56, m1: 64 }; // (t, y) = (0.5, 0.5) is inside
  const hardEmpty = (mode, amount) => ({ ...createFieldLayer({ mode, amount, range: box, feather: 0 }) });
  const none = at([], 0.5, 0.5);
  const base = at([main], 0.5, 0.5);
  a.ok(Math.abs(base.vy - none.vy) > 1e-6, 'main field acts at the centre');
  a.near(at([main, hardEmpty('replace')], 0.5, 0.5).vy, none.vy, 1e-12, 'replace with an empty field clears what is below (inside)');
  a.near(at([main, hardEmpty('replace')], 0.1, 0.1).vy, at([main], 0.1, 0.1).vy, 1e-12, 'hard edge: unchanged outside');
  a.near(at([main, hardEmpty('multiply', -1)], 0.5, 0.5).vy, none.vy, 1e-12, 'multiply −1 silences below');
  a.near(at([hardEmpty('multiply', -1), main], 0.5, 0.5).vy, base.vy, 1e-12, 'order: multiply below main has no effect');
  const twice = at([main, hardEmpty('multiply', 1)], 0.5, 0.5);
  a.near(twice.vy - none.vy, 2 * (base.vy - none.vy), 1e-9, 'multiply +1 doubles');
  const half = at([main, { ...deepClone(main), id: 'copy', amount: 0.5 }], 0.5, 0.5);
  a.near(half.vy - none.vy, 1.5 * (base.vy - none.vy), 1e-9, 'add × amount');
  const neg = at([main, { ...deepClone(main), id: 'neg', amount: -1 }], 0.5, 0.5);
  a.near(neg.vy, none.vy, 1e-9, 'add −1 cancels an identical layer');
  const soft = { ...hardEmpty('replace'), feather: 0.2 };
  const wMid = layerWeight(soft, 2.0 + 0.1 * 4, 60); // halfway through the feather (0.1 field units = 0.4 s)
  a.ok(wMid > 0.1 && wMid < 0.9, `soft edge blends (w = ${wMid.toFixed(3)})`);
  a.near(layerWeight({ ...soft, invert: true }, 1.6, 60), 0, 1e-12, 'invert: no effect inside');
  // Migration of a pre-layer document / 레이어 이전 문서 변환
  const old = { ...deepClone(p), layers: undefined, nodes: [{ id: 'fn_x', type: 'vortex', x: 0.5, y: 0.25, strength: 1, radius: 0.3 }], turbulence: 0.5, turbFreq: 4, fieldPhase: 0.2,
    regions: [{ id: 'r1', enabled: true, shape: 'rect', x: 0.5, y: 0.5, w: 0.1, h: 0.1, feather: 0, invert: false, gain: { guide: 1, nodes: 1, turb: 0, wells: 1 }, flowAngle: 0, flowStrength: 0 }] };
  const mig = migrateFieldDoc(old);
  const n = mig.layers[0].nodes[0];
  a.ok(mig.nodes === null && mig.layers.length === 1 && mig.layers[0].turbulence === 0.5, 'old field → one main layer');
  a.near(n.sec, 1.6, 1e-9, 'node t → seconds');
  a.near(n.midi, 54, 1e-9, 'node y → MIDI');
  a.ok(Math.abs(mig.regions[0].x - 1.6) < 1e-9 && Math.abs(mig.regions[0].h - 2.4) < 1e-9, 'region → absolute');
  a.ok(migrateFieldDoc(mig) === mig, 'migration runs once');
  a.ok(bakeFieldVoices(old).size === p.voices.length, 'old documents still bake');
}, { group: 'studio' });

registerSelfCheck('Field: N-TET pitch wells (1–72 steps per octave)', (a) => {
  const E = VectorFieldPluginEngine;
  a.near(E.wellTargetMidi(60.2, 0, 'edo', 0, 0, 24), 60, 1e-9, '24 → quarter tone below');
  a.near(E.wellTargetMidi(60.1, 0, 'edo', 0, 0, 72), 60 + 1 / 6, 1e-9, '72 → sixth tone');
  a.near(E.wellTargetMidi(60.4, 0, 'edo', 0, 0, 19), 60 + 12 / 19, 1e-9, '19-TET');
});
