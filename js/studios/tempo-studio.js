/**
 * Flexatone — studios/tempo-studio.js
 * Layer 2 (studios): Tempo Studio plugin — tempo canons / phasing ("템포 캐논").
 * 계층 2 (studios): 템포 스튜디오 플러그인 — 템포 캐논 / 페이징.
 *
 * Not the Tempo Manager (core/tempo.js): that one scales the playback speed of whole tracks;
 * this studio builds relative tempo structure between voices inside a piece. Both use the same
 * meaning of `rate` (× speed) and multiply when combined.
 * 템포 매니저(트랙 재생 속도)와 다름 — 보이스 간 상대 템포 구조를 생성. 배속 의미는 동일하며 곱해짐.
 *
 * The whole document lives in appState.studioParams.tempo (saved, undoable). This file reads
 * appState only to resolve a Glissando voice used as the subject (read-only) and hands plain
 * values to the pure engine. UI / audio live in studios/tempo/* and are mounted by ui/studio-host.js.
 * Imports: core/*, modules/*, studios/registry.js, studios/tempo/tempo-engine.js, tempo-i18n.js.
 */

import { splitClip, syncLinkedAfterEdit } from '../core/line-clip.js';
import { deepClone } from '../core/math-utils.js';
import { midiToFreq } from '../core/units.js';
import { findMissingI18nKeys, I18N } from '../core/i18n.js';
import { appState, registerSelfCheck, withIsolatedState } from '../core/state.js';
import { getVoiceMidiAtNormT, evaluateCurveObjectY } from '../modules/curve-engine.js';
import { MAX_GENERATED_VOICES, StudioRegistry } from './registry.js';
import { TEMPO_HELP, TEMPO_I18N_KEYS } from './tempo/tempo-i18n.js';
import {
  createDefaultTempoParams,
  normalizeTempoDoc,
  buildSubjectFromNotes,
  buildSubjectFromCurve,
  bakeTempo,
  getTempoBakeCount,
  getLastBakeMs,
  listBakeSegments,
  segmentToVoiceCurves,
  buildTrack,
  tempoSignature,
  integrateRate,
  evalS,
  invertS,
  rateAt,
  readCurve,
  voiceRateFn,
  randomSubjectNotes,
  createTempoCurve,
  TEMPO_PRESETS,
  PRESET_IDS,
  RATE_MIN,
  BAKE_RATE,
  MAX_TEMPO_VOICES,
  properRate,
  integralAt,
  PROPER_BETA_MAX,
  buildTracks,
  voicePhase,
  subjectMidiAt,
} from './tempo/tempo-engine.js';
import { timbreSpecToVoiceFields } from '../modules/timbre-spec.js';
import { buildSubjectFromFunction, transformSubject } from './tempo/tempo-subject.js';
import { tempoLawIds, getTempoLaw, meetPoints, parseMeetPoints, formatMeetPoints } from './tempo/tempo-laws.js';
import { VOICE_SET_KEYS, voiceSetValues, seedVoiceSetLane } from './tempo/tempo-voiceset.js';

export const TEMPO_ID = 'tempo';
const GLISS_SUBJECT_SAMPLES = 96;

/** Tempo document = defaults overlaid with the saved params, normalized. / 템포 문서 */
export function getTempoParams() {
  return normalizeTempoDoc(StudioRegistry.has(TEMPO_ID) ? StudioRegistry.getParams(TEMPO_ID) : createDefaultTempoParams());
}

/**
 * Apply an edit: `fn(draft)` mutates a copy. View-only edits pass { history: false }.
 * 템포 문서 편집.
 */
export function editTempo(fn, { history = true, coalesceKey = null } = {}) {
  const draft = getTempoParams();
  const before = draft.voices.some((v) => v.link?.on) ? JSON.parse(JSON.stringify(draft.voices)) : null;
  fn(draft);
  // 🔗 linked pieces of one voice keep one tempo line (core/line-clip.js) / 링크된 조각은 같은 템포 선
  if (before) syncLinkedAfterEdit(before, draft.voices, TEMPO_LINK_KEYS, draft.activeVoiceId);
  return StudioRegistry.setParams(TEMPO_ID, draft, { history, coalesceKey });
}

/** What linked pieces of a voice share (🔗): its tempo line, loop and transposition. / 링크된 조각이 공유하는 필드 */
export const TEMPO_LINK_KEYS = Object.freeze(['tempo', 'loop', 'transpose', 'octaveShift', 'subj', 'pitch']);

/**
 * ✂ Cut a voice at `sec` into two linked voices (Locate double-click on the timeline): both keep the
 * whole tempo line, their play ranges split the audible window. / 보이스를 sec에서 링크된 두 보이스로 자르기
 */
export function splitTempoVoice(id, sec) {
  const doc = getTempoParams();
  const bv = getTempoBake(doc)?.map?.get(id);
  if (!bv || doc.voices.length >= MAX_TEMPO_VOICES) return false;
  let ok = false;
  editTempo((d) => {
    const i = d.voices.findIndex((x) => x.id === id);
    const v = d.voices[i];
    if (!v) return;
    const cl = splitClip(v.clip, bv.uOn0, Math.max(1e-6, bv.uOff0 - bv.uOn0), sec);
    if (!cl) return;
    const linkId = v.link?.id || `ln_${Math.random().toString(36).slice(2, 8)}`;
    const b = JSON.parse(JSON.stringify(v));
    b.id = `tv_${Math.random().toString(36).slice(2, 8)}`;
    b.name = `${String(v.name || 'Voice').replace(/ ✂\d+$/, '')} ✂${Math.max(1, d.voices.filter((x) => x.link?.id === linkId).length) + 1}`.slice(0, 40);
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

export function getActiveTempoVoice(doc = getTempoParams()) {
  return doc.voices.find((v) => v.id === doc.activeVoiceId) || doc.voices[0];
}

export function isTempoVoiceAudible(v, doc = getTempoParams()) {
  return doc.voices.some((x) => x.solo) ? !!v.solo : !v.muted;
}

/**
 * Subject for the engine. 'glissandoVoice' reads appState.voices[voiceIndex] (read-only).
 * @returns {{ sub: object, fallback: boolean }}
 */
export function resolveSubject(doc, state = appState) {
  const s = doc.subject;
  if (s.source === 'glissandoVoice') {
    const v = state.voices?.[s.voiceIndex];
    if (v && v.duration > 0.05) {
      const pts = [];
      for (let i = 0; i <= GLISS_SUBJECT_SAMPLES; i++) {
        const x = i / GLISS_SUBJECT_SAMPLES;
        pts.push({ s: x * v.duration, midi: getVoiceMidiAtNormT(v, x) });
      }
      return { sub: buildSubjectFromCurve(pts, v.duration, s.bpmRef), fallback: false };
    }
    return { sub: buildSubjectFromNotes(s.notes, s.bpmRef), fallback: true };
  }
  if (s.source === 'function') return { sub: buildSubjectFromFunction(s.fn, s.bpmRef), fallback: false }; // a curve engine / 곡선 엔진
  if (s.source === 'curve') { // a received line (trajectory send) / 받은 선
    if (Array.isArray(s.curve) && s.curve.length >= 2 && s.curveLen > 0.05) return { sub: buildSubjectFromCurve(s.curve, s.curveLen, s.bpmRef), fallback: false };
    return { sub: buildSubjectFromNotes(s.notes, s.bpmRef), fallback: true };
  }
  return { sub: buildSubjectFromNotes(s.notes, s.bpmRef), fallback: false };
}

/** Baked timing + audio curves for the current document (memoised). / 현재 베이킹 결과 */
export function getTempoBake(doc = getTempoParams(), state = appState) {
  return bakeTempo(doc, resolveSubject(doc, state).sub);
}

/** Pitch offset of a voice (transpose + octaves), applied after the bake. / 음고 이동 */
export const voicePitchOffset = (v) => (Number(v.transpose) || 0) + 12 * (Number(v.octaveShift) || 0);

/** Loop segments that would become Glissando voices (≤ 64) and the overflow info. / 베이킹 계획 */
export function getBakePlan(doc = getTempoParams(), bake = getTempoBake(doc)) {
  const all = listBakeSegments(bake, doc);
  const kept = all.slice(0, MAX_GENERATED_VOICES);
  return { all, kept, total: all.length, over: all.length > MAX_GENERATED_VOICES, cutSec: kept.length ? kept[kept.length - 1].seg.u1 : 0 };
}

/** One loop segment → one Glissando Voice (engine custom). / 루프 구간 → 글리산도 보이스 */
export function segmentToGlissandoVoice(bake, item, doc, helpers, index) {
  const { bv, seg, voice } = item;
  const c = segmentToVoiceCurves(bake, bv, seg, doc.quantizeBake);
  const off = voicePitchOffset(voice);
  return helpers.createDefaultVoice(index, {
    name: `${voice.name} · ${seg.k + 1}`,
    color: voice.color,
    solo: !!voice.solo,
    muted: !!voice.muted,
    startTime: seg.u0,
    duration: seg.u1 - seg.u0,
    baseGain: voice.baseGain,
    f0Hz: midiToFreq(c.mLo + off),
    f1Hz: midiToFreq(c.mHi + off),
    f0Fine: 0,
    f1Fine: 0,
    logScale: true,
    ...timbreSpecToVoiceFields(voice.timbre), // Mix or ƒ(x) carried into the baked voice / 믹스·ƒ(x)를 베이킹 보이스에 그대로
    engine: 'custom',
    lastNonCustomEngine: 'harmonic',
    customPoints: c.customPoints,
    gainMode: 'points',
    gainPoints: c.gainPoints,
  });
}

export const TempoStudio = {
  id: TEMPO_ID,
  name: { en: 'Tempo Studio', ko: '템포 스튜디오' },
  description: { en: 'Tempo canons: one subject at several tempo curves (convergence, phasing)', ko: '템포 캐논: 하나의 주제를 여러 템포 곡선으로 (수렴, 페이징)' },
  order: 70,
  status: 'ready',
  usesVoiceEditor: false,
  schema: [],
  workspace: 'tempo',
  defaultParams: createDefaultTempoParams,
  generateVoices(params, helpers) {
    const doc = normalizeTempoDoc(params);
    const bake = getTempoBake(doc);
    return getBakePlan(doc, bake).kept.map((item, i) => segmentToGlissandoVoice(bake, item, doc, helpers, helpers.startIndex + i));
  },
};

StudioRegistry.register(TempoStudio);

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

registerSelfCheck('Tempo: proper time — at rest the clocks agree, the traveller is slowest at top speed and always ends behind', (a) => {
  a.near(properRate(0, 0.9, 1, 0), 1, 1e-12, 'leaving: at rest, same clock');
  a.near(properRate(0.5, 0.9, 1, 0), 1, 1e-12, 'at the far point: at rest again');
  a.near(properRate(0.25, 0.8, 1, 0), 0.6, 1e-12, 'top speed 0.8 c: the clock runs at √(1 − 0.64) = 0.6');
  a.near(properRate(0.5, 0, 1, 0.75), 0.5, 1e-12, 'gravity 0.75 at the far point: √(1 − 0.75) = 0.5');
  a.near(properRate(0.3, 0, 3, 0), 1, 1e-12, 'no speed, no gravity: the clock at home');
  const doc = normalizeTempoDoc(TEMPO_PRESETS.twins());
  a.equal(doc.voices.length, 4, 'four voices');
  const home = buildTrack(doc, 0);
  a.ok(home.constRate !== null, 'the voice at home takes the analytic path');
  const T = doc.length;
  let last = integralAt(home, T);
  a.near(last, T, 1e-9, 'home: one second of music per second');
  for (let i = 1; i < 4; i++) {
    const tr = buildTrack(doc, i);
    const s1 = integralAt(tr, T);
    a.ok(s1 < last - 0.5, `voice ${i + 1} (β ${doc.voices[i].tempo.beta}) ends ${(T - s1).toFixed(2)} s behind — more than the slower traveller`);
    last = s1;
    // small speed: √(1 − β² sin²) ≈ 1 − β²/4 on average; exact value by quadrature / 구적으로 정확값
    let q = 0;
    const n = 20000;
    for (let k = 0; k < n; k++) q += properRate((k + 0.5) / n, doc.voices[i].tempo.beta, 1, 0);
    a.near(s1, (T * q) / n, 2e-3 * T, 'the baked track integrates the same rate');
  }
  const two = normalizeTempoDoc({ ...TEMPO_PRESETS.twins(), voices: [{ tempo: { mode: 'proper', ratio: 1, beta: 0.8, trips: 1 } }, { tempo: { mode: 'proper', ratio: 1, beta: 0.8, trips: 4 } }] });
  a.near(integralAt(buildTrack(two, 0), T), integralAt(buildTrack(two, 1), T), 5e-3 * T, 'the same top speed costs the same time, however many trips');
  a.equal(normalizeTempoDoc({ voices: [{ tempo: { mode: 'proper', beta: 7, well: 9 } }] }).voices[0].tempo.beta, PROPER_BETA_MAX, 'speed is kept below light');
}, { group: 'studio' });

registerSelfCheck('Tempo studio: convergence canon (analytic < 1e-9, numeric < 1e-6)', (a) => {
  a.ok(StudioRegistry.has(TEMPO_ID), 'registered');
  const doc = normalizeTempoDoc(TEMPO_PRESETS.nancarrow());
  const { Tc, sc } = doc.converge;
  const bake = getTempoBake(doc);
  for (const bv of bake.voices) {
    a.ok(bv.track.constRate !== null, 'constant rates take the analytic path');
    a.near(evalS(bv.track, Tc), sc, 1e-9, `analytic s_${bv.index}(Tc)`);
    a.near(evalS(buildTrack(doc, bv.index, { numeric: true }), Tc), sc, 1e-6, `numeric s_${bv.index}(Tc)`);
  }
  const rates = bake.voices.map((b) => b.track.constRate);
  a.near(rates[0] / rates[1], 3 / 4, 1e-12, 'ratio 3:4');
  a.near(rates[2] / rates[1], 5 / 4, 1e-12, 'ratio 5:4');
  // converge with curved tempo voices (numeric integral path) / 곡선 템포 보이스 수렴
  const cur = deepClone(doc);
  cur.voices[1].tempo = { ...cur.voices[1].tempo, mode: 'curve', lo: 0.6, hi: 1.8, scale: 'log', curve: createTempoCurve('expo', { expK: 4 }) };
  const tr = buildTrack(cur, 1);
  a.ok(tr.constRate === null, 'curve → numeric');
  a.near(evalS(tr, Tc), sc, 1e-6, 'curve voice converges');
}, { group: 'studio' });

registerSelfCheck('Tempo studio: integral vs closed form, inverse round trip, monotone, r ≤ 0 guard', (a) => {
  // exp rate r = e^{ku} → s = (e^{ku} − 1)/k
  for (const [k, T] of [[0.05, 40], [0.2, 10], [-0.08, 30]]) {
    const tr = { ...integrateRate((u) => Math.exp(k * u), T), constRate: null, s0: 0 };
    for (const u of [0.37, T / 3, T / 2, T * 0.9, T]) {
      const exact = (Math.exp(k * u) - 1) / k;
      a.ok(Math.abs(evalS(tr, u) - exact) / Math.abs(exact) < 1e-6, `exp k=${k} u=${u}: rel err ${(Math.abs(evalS(tr, u) - exact) / Math.abs(exact)).toExponential(2)}`);
    }
  }
  const lin = { ...integrateRate(() => 1.7, 20), constRate: null, s0: 3 };
  a.near(evalS(lin, 12.3), 3 + 1.7 * 12.3, 1e-9, 'constant rate numeric = s0 + r·u');
  // curve track: inverse round trip + monotone / 역변환 왕복 + 단조성
  const doc = normalizeTempoDoc(TEMPO_PRESETS.fan());
  for (let i = 0; i < doc.voices.length; i++) {
    const tr = buildTrack(doc, i);
    let prev = -Infinity;
    for (let j = 0; j <= 400; j++) {
      const u = (j / 400) * doc.length;
      const s = evalS(tr, u);
      a.ok(s > prev, `monotone v${i} u=${u}`);
      prev = s;
      a.near(invertS(tr, s), u, 1e-6, `round trip v${i} u=${u}`);
    }
  }
  // r ≤ 0 is floored / r ≤ 0 방어
  const bad = normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), voices: [{ tempo: { mode: 'const', ratio: -3 } }, { tempo: { mode: 'curve', lo: 0, hi: -2, scale: 'lin', curve: createTempoCurve('expo') } }] });
  a.ok(bad.voices[0].tempo.ratio >= RATE_MIN, 'negative ratio clamped');
  const fnR = voiceRateFn(bad, 1).fn;
  for (let u = 0; u <= bad.length; u += 1) a.ok(fnR(u) >= RATE_MIN, 'curve rate floored');
  const z = integrateRate(() => -5, 10);
  a.ok(z.r.every((x) => x >= RATE_MIN), 'integrator floors rate');
}, { group: 'studio' });

registerSelfCheck('Tempo studio: a tempo curve drawn as points (Breakpoints) is kept and read like a function', (a) => {
  const pts = [{ x: 0, y: 0, handles: [] }, { x: 0.5, y: 1, handles: [] }, { x: 1, y: 0, handles: [] }];
  const doc = normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), voices: [{ tempo: { mode: 'curve', lo: 0.5, hi: 2, scale: 'lin', curve: { engine: 'custom', reverse: false, inverse: false, customPoints: pts } } }] });
  a.equal(doc.voices[0].tempo.curve.engine, 'custom', 'drawn points survive normalisation');
  const fn = voiceRateFn(doc, 0).fn;
  a.near(fn(0), 0.5, 1e-3, 'rate at the start = lo');
  a.near(fn(doc.length / 2), 2, 1e-3, 'rate in the middle = hi (the top point)');
  a.near(fn(doc.length), 0.5, 1e-3, 'rate at the end = lo');
  const broken = normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), voices: [{ tempo: { mode: 'curve', curve: { engine: 'custom', customPoints: [pts[0]] } } }] });
  a.ok(broken.voices[0].tempo.curve.engine !== 'custom', 'fewer than two points → a function again');
}, { group: 'studio' });

registerSelfCheck('Tempo studio: phasing Δs(L/ε) = L, loop starts satisfy s(u) = kL', (a) => {
  const base = normalizeTempoDoc(TEMPO_PRESETS.reich());
  const { sub } = resolveSubject(base);
  const eps = base.phasing.epsilon;
  const doc = normalizeTempoDoc({ ...base, length: Math.min(300, sub.L / eps) });
  const T = sub.L / eps;
  a.ok(doc.length >= T - 1e-9, `length covers L/ε (${T})`);
  const t0 = buildTrack(doc, 0);
  const t1 = buildTrack(doc, 1);
  a.near(evalS(t1, T) - evalS(t0, T), sub.L, 1e-6, 'one loop of drift');
  a.near(evalS(t1, T / 2) - evalS(t0, T / 2), sub.L / 2, 1e-6, 'half way');
  for (const key of ['nancarrow', 'fan', 'golden']) {
    const d = normalizeTempoDoc(TEMPO_PRESETS[key]());
    const b = getTempoBake(d);
    for (const bv of b.voices) {
      a.ok(bv.loopStarts.length > 0 || !bv.has, `${key}: loop starts exist`);
      for (const u of bv.loopStarts) {
        const q = evalS(bv.track, u) / b.L;
        a.near(q, Math.round(q), 1e-6, `${key} v${bv.index}: s(${u.toFixed(3)}) = kL`);
      }
    }
  }
}, { group: 'studio' });

registerSelfCheck('Tempo studio: signature cache (sound edits = 0 re-bakes), determinism, bake < 100 ms', (a) => {
  const doc = normalizeTempoDoc(TEMPO_PRESETS.golden());
  const b1 = getTempoBake(doc);
  const n0 = getTempoBakeCount();
  a.ok(getTempoBake(deepClone(doc)) === b1, 'same timing → cached');
  const q = deepClone(doc);
  q.voices[0].timbre.saw = 1;
  q.voices[1].baseGain = 0.1;
  q.voices[2].muted = true;
  q.voices[0].transpose = 7;
  q.voices[1].octaveShift = 1;
  q.pulse = { ...q.pulse, level: 1.2, kind: 'tick' };
  a.ok(getTempoBake(normalizeTempoDoc(q)) === b1, 'sound-only edits keep the cache');
  a.equal(getTempoBakeCount(), n0, 'no re-bake for sound edits');
  q.voices[1].tempo.ratio = 1.5;
  const b2 = getTempoBake(normalizeTempoDoc(q));
  a.ok(b2 !== b1 && getTempoBakeCount() === n0 + 1, 'timing edit re-bakes once');
  a.ok(getLastBakeMs() < 100, `bake took ${getLastBakeMs().toFixed(1)} ms`);
  const b3 = getTempoBake(doc);
  a.equal(b3.voices.length, b1.voices.length);
  for (let i = 0; i < b1.voices.length; i++) {
    a.ok(b3.voices[i].midi.every((x, j) => x === b1.voices[i].midi[j]) && b3.voices[i].gain.every((x, j) => x === b1.voices[i].gain[j]), `deterministic v${i}`);
  }
  a.equal(JSON.stringify(createDefaultTempoParams()), JSON.stringify(createDefaultTempoParams()), 'defaults deterministic');
  a.equal(JSON.stringify(randomSubjectNotes(7)), JSON.stringify(randomSubjectNotes(7)), 'seeded subject deterministic');
  a.ok(JSON.stringify(randomSubjectNotes(7)) !== JSON.stringify(randomSubjectNotes(8)), 'seed changes subject');
  for (const id of PRESET_IDS) a.ok(normalizeTempoDoc(TEMPO_PRESETS[id]()).voices.length >= 2, `preset ${id}`);
}, { group: 'studio' });

registerSelfCheck('Tempo studio: bake to Glissando (≤ 64, timing, pitch, state untouched)', (a) => {
  withIsolatedState(() => {
    const before = JSON.stringify(appState.voices);
    for (const mode of ['continuous', 'steps']) {
      const doc = normalizeTempoDoc({ ...TEMPO_PRESETS.nancarrow(), quantizeBake: mode });
      const bake = getTempoBake(doc);
      const plan = getBakePlan(doc, bake);
      const voices = StudioRegistry.generateVoices(TEMPO_ID, doc);
      a.equal(JSON.stringify(appState.voices), before, 'generateVoices does not touch state');
      a.equal(voices.length, Math.min(MAX_GENERATED_VOICES, plan.total), `${mode}: one voice per loop (${voices.length})`);
      a.ok(voices.length <= MAX_GENERATED_VOICES, '≤ 64');
      voices.forEach((v, i) => {
        const { seg, bv, voice } = plan.kept[i];
        a.near(v.startTime, seg.u0, 1e-9, 'start time');
        a.near(v.duration, seg.u1 - seg.u0, 1e-9, 'duration');
        a.ok(v.engine === 'custom' && v.customPoints.length >= 2 && v.customPoints.length <= 64, `anchors ${v.customPoints.length}`);
        // pitch at hold mid-points / 음 중앙에서 음고 일치
        for (let j = 1; j < 8; j++) {
          const x = j / 8;
          const u = seg.u0 + x * (seg.u1 - seg.u0);
          if (readCurve(bv.gain, u) < 0.999) continue;
          const want = readCurve(bv.midi, u) + voicePitchOffset(voice);
          const sNear = Math.abs(rateAt(bv.track, u)) * 0.07;
          const tau = (evalS(bv.track, u) % bake.L + bake.L) % bake.L;
          const nearEdge = bake.subject.notes.some((nt) => Math.abs(tau - nt.s0) < sNear || Math.abs(tau - (nt.s0 + nt.glide * (nt.s1 - nt.s0))) < sNear);
          if (nearEdge) continue;
          a.near(getVoiceMidiAtNormT(v, x), want, 0.15, `${mode} v${i} x=${x} pitch`);
        }
      });
      if (mode === 'steps') a.ok(voices.some((v) => v.gainPoints.some((p) => p.y < 0.5)), 'steps: gain dips at attacks');
    }
    // overflow: > 64 loops → capped, earliest kept / 64개 초과 시 앞에서부터
    const big = normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), length: 120 });
    const plan = getBakePlan(big);
    a.ok(plan.over && plan.kept.length === MAX_GENERATED_VOICES, `overflow capped (${plan.total})`);
    a.equal(StudioRegistry.generateVoices(TEMPO_ID, big).length, MAX_GENERATED_VOICES);
    // Glissando voice as subject (read-only) / 글리산도 보이스를 주제로
    const src = appState.voices[0];
    const gd = normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), subject: { ...TEMPO_PRESETS.stagger().subject, source: 'glissandoVoice', voiceIndex: 0 } });
    const r = resolveSubject(gd);
    a.ok(!r.fallback && r.sub.kind === 'curve', 'glissando subject');
    a.near(r.sub.L, src.duration, 1e-9, 'L = voice duration');
    a.near(r.sub.pts[0].midi, getVoiceMidiAtNormT(src, 0), 1e-9, 'start pitch');
    a.equal(JSON.stringify(appState.voices), before, 'subject read is read-only');
    const miss = resolveSubject({ ...gd, subject: { ...gd.subject, voiceIndex: 999 } });
    a.ok(miss.fallback && miss.sub.kind === 'notes', 'missing voice → note editor');
  });
}, { group: 'studio' });

registerSelfCheck('Tempo studio: i18n tab label + help entries (EN/KO)', (a) => {
  a.ok(I18N.en['studio.tempo'] && I18N.ko['studio.tempo'], 'studio.tempo label');
  for (const k of TEMPO_I18N_KEYS) a.ok(k in I18N.ko, `ko: ${k}`);
  const miss = findMissingI18nKeys();
  a.ok(!miss.missingInKo.length && !miss.missingInEn.length, 'parity');
  for (const [k, v] of Object.entries(TEMPO_HELP)) a.ok(v.en?.title && v.ko?.title && v.en.summary && v.ko.summary, `help ${k}`);
  a.ok(Number.isFinite(evaluateCurveObjectY(createTempoCurve('expo'), 0.5)), 'tempo curve evaluates');
  a.equal(BAKE_RATE >= 200, true, 'bake rate ≥ 200 pts/s');
}, { group: 'studio' });

registerSelfCheck('Tempo laws: one list (labels EN/KO, defaults give a positive rate), acceleration and rubato match their closed forms', (a) => {
  const ids = tempoLawIds();
  for (const id of ['const', 'curve', 'converge', 'proper', 'accel', 'rubato', 'kuramoto', 'meet']) a.ok(ids.includes(id), `law ${id}`);
  for (const id of ids) {
    a.ok(I18N.en[`tempo.mode.${id}`] && I18N.ko[`tempo.mode.${id}`], `label of ${id}`);
    const law = getTempoLaw(id);
    for (const p of law.params) {
      const label = p.label || `tempo.${p.key}`;
      if (p.type === 'select') for (const o of p.options) a.ok(I18N.en[`${label}.${o}`] && I18N.ko[`${label}.${o}`], `${id}: option label ${label}.${o}`);
      else a.ok(I18N.en[label] && I18N.ko[label], `${id}: label ${label}`);
      const help = p.help || law.help || `tempo.law.${id}`;
      a.ok(TEMPO_HELP[help], `${id}: help ${help}`);
    }
    const doc = normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), voices: [{ tempo: { mode: id } }, { tempo: { mode: id } }] });
    a.equal(doc.voices[0].tempo.mode, id, `${id} survives normalising`);
    const tr = buildTrack(doc, 1);
    a.ok(tr.r.every((x) => x >= RATE_MIN && Number.isFinite(x)), `${id}: rate stays positive`);
    a.ok(Number.isFinite(tr.s0), `${id}: start solved`);
  }
  a.equal(normalizeTempoDoc({ voices: [{ tempo: { mode: 'nope' } }] }).voices[0].tempo.mode, 'const', 'unknown law → constant');
  // the four first laws give what they gave before the registry / 처음 네 법칙은 이전과 같은 값
  const old = normalizeTempoDoc({ ...TEMPO_PRESETS.fan(), phasing: { enabled: true, epsilon: 0.01 } });
  const v = old.voices[2].tempo;
  const want = (u) => v.lo * Math.pow(v.hi / v.lo, evaluateCurveObjectY(v.curve, u / old.length)) * 1.02;
  for (const u of [0, 7.3, 15, 29.9]) a.near(voiceRateFn(old, 2).fn(u), want(u), 1e-12, `curve law at ${u}`);
  // acceleration: s(T) = r₀(e^{aT} − 1)/a, and r₀T + aT²/2 / 가속의 닫힌 형태
  const acc = (kind) => normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), length: 36, voices: [{ tempo: { mode: 'accel', ratio: 0.6, accel: 0.03, accelKind: kind } }] });
  a.near(integralAt(buildTrack(acc('geo'), 0), 36), (0.6 * (Math.exp(0.03 * 36) - 1)) / 0.03, 1e-4, 'geometric acceleration');
  a.near(integralAt(buildTrack(acc('arith'), 0), 36), 0.6 * 36 + 0.5 * 0.03 * 36 * 36, 1e-9, 'arithmetic acceleration');
  a.ok(buildTrack(normalizeTempoDoc({ ...acc('geo'), voices: [{ tempo: { mode: 'accel', ratio: 1.3, accel: 0 } }] }), 0).constRate === 1.3, 'no acceleration → the analytic path');
  // rubato: nothing gained or lost over whole cycles / 루바토: 주기마다 얻고 잃는 것이 없음
  const rub = normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), length: 20, voices: [{ tempo: { mode: 'rubato', ratio: 1.2, depth: 0.4, cycles: 4 } }] });
  const rt = buildTrack(rub, 0);
  for (let k = 1; k <= 4; k++) a.near(integralAt(rt, 5 * k), 1.2 * 5 * k, 1e-4, `rubato: back in step after cycle ${k}`);
  a.ok(Math.abs(integralAt(rt, 1.25) - 1.2 * 1.25) > 0.1, 'rubato: ahead inside the cycle');
}, { group: 'studio' });

registerSelfCheck('Tempo laws: meeting points (all voices at each point, apart in between) and coupled voices (lock, lead, convergence)', (a) => {
  const doc = normalizeTempoDoc(TEMPO_PRESETS.meet());
  const pts = meetPoints(doc);
  a.equal(pts.length, 4, 'four points');
  const bake = getTempoBake(doc);
  for (const bv of bake.voices) for (const q of pts) a.near(evalS(bv.track, q.T), q.s, 1e-4, `voice ${bv.index} at ${q.T} s`);
  a.ok(Math.abs(evalS(bake.voices[0].track, 12) - evalS(bake.voices[3].track, 12)) > 0.3, 'apart between two points');
  a.near(evalS(bake.voices[0].track, 10) + evalS(bake.voices[3].track, 10), 2 * (5 + (5 * 2) / 8), 1e-4, 'opposite swings mirror each other');
  for (const bv of bake.voices) { let prev = -Infinity; for (let j = 0; j <= 200; j++) { const u = (j / 200) * doc.length; const s = evalS(bv.track, u); a.ok(s > prev, 'monotone'); prev = s; a.near(invertS(bv.track, s), u, 1e-6, 'inverse through the rate jumps'); } }
  for (const q of pts) a.near(invertS(bake.voices[1].track, q.s), q.T, 1e-6, `the inverse finds the meeting at ${q.T} s`);
  a.equal(formatMeetPoints(parseMeetPoints('8:5, 16 : 10;24:20')), '8:5, 16:10, 24:20', 'points text round trip');
  a.equal(meetPoints({ length: 40, meet: { points: [{ T: 20, s: 5 }, { T: 10, s: 8 }, { T: 30, s: 9 }] } }).length, 2, 'a point that needs the music to run backwards is dropped');
  a.near(voicePhase(normalizeTempoDoc({ ...TEMPO_PRESETS.meet(), phasing: { enabled: true, epsilon: 0.05 } }), 2), 1, 1e-12, 'phasing is not multiplied into meeting voices');
  // coupled: a follower faster than its leader by 0.05 with pull 0.2 locks to the leader / 결합: 지휘자에 맞물림
  const base = TEMPO_PRESETS.stagger();
  const pair = (couple, extra = {}) => normalizeTempoDoc({ ...base, length: 60, ...extra, voices: [{ tempo: { mode: 'const', ratio: 1 } }, { tempo: { mode: 'kuramoto', ratio: 1.05, couple } }] });
  const L = resolveSubject(pair(0.2)).sub.L;
  const tr = buildTracks(pair(0.2), L);
  a.near(rateAt(tr[1], 59), 1, 1e-3, 'locked: the follower runs at the leader\'s rate');
  a.near(Math.sin((2 * Math.PI * (evalS(tr[0], 59) - evalS(tr[1], 59))) / L), -0.25, 2e-3, 'locked at the phase where the pull cancels the difference');
  const free = buildTracks(pair(0), L);
  a.near(evalS(free[1], 60), 1.05 * 60, 1e-9, 'no pull → its own rate');
  const weak = buildTracks(pair(0.02), L);
  const drift = evalS(weak[1], 60) - evalS(weak[0], 60);
  a.ok(drift > 1.5 && drift < 0.05 * 60 && Math.abs(rateAt(weak[1], 59) - 1) > 0.02, `weak pull: it keeps drifting (${drift.toFixed(2)} s in 60 s, slower than alone)`);
  const cv = pair(0.2, { converge: { ...base.converge, enabled: true, Tc: 30, sc: 12 } });
  const ct = buildTracks(cv, L);
  a.near(evalS(ct[1], 30), 12, 1e-9, 'coupled voice passes the convergence point');
  a.near(evalS(ct[0], 30), 12, 1e-9, 'and so does the leader');
  // "Listens to": voice 3 hears only voice 1, so voice 2 (far off in tempo) does not move it / 듣는 보이스
  const trio = (hear) => normalizeTempoDoc({ ...base, length: 60, voices: [{ tempo: { mode: 'const', ratio: 1 } }, { tempo: { mode: 'const', ratio: 1.4 } }, { tempo: { mode: 'kuramoto', ratio: 1.05, couple: 0.2, hear } }] });
  const one = buildTracks(trio('1'), L)[2];
  for (const u of [10, 30, 59]) a.near(evalS(one, u), evalS(tr[1], u), 1e-9, `listening to voice 1 only = the pair, at ${u} s`);
  a.ok(Math.abs(evalS(buildTracks(trio(''), L)[2], 59) - evalS(one, 59)) > 0.05, 'empty = it hears voice 2 as well');
  a.equal(trio(' 1, 3 x').voices[2].tempo.hear, ' 1, 3 x', 'the typed text is kept');
  // the swarm falls into step: spread of the loop phases shrinks / 무리가 발을 맞춤
  const sw = normalizeTempoDoc(TEMPO_PRESETS.swarm());
  const sb = getTempoBake(sw);
  const order = (u) => { let c = 0; let s = 0; for (const bv of sb.voices) { const ph = (2 * Math.PI * evalS(bv.track, u)) / sb.L; c += Math.cos(ph); s += Math.sin(ph); } return Math.hypot(c, s) / sb.voices.length; };
  a.ok(order(sw.length) > 0.9 && order(sw.length) > order(0) + 0.2, `swarm: order ${order(0).toFixed(2)} → ${order(sw.length).toFixed(2)}`);
  a.ok(getLastBakeMs() < 400, `coupled bake took ${getLastBakeMs().toFixed(1)} ms`);
}, { group: 'studio' });

registerSelfCheck('Tempo: Voices together — a lane writes the voices, keeps their own values and gives them back', (a) => {
  const base = TEMPO_PRESETS.golden();
  const own = normalizeTempoDoc(base).voices.map((v) => v.tempo.ratio);
  const on = normalizeTempoDoc({ ...base, voiceSet: { ratio: { mode: 'list', list: '1 1.5 2' } } });
  a.equal(JSON.stringify(on.voices.map((v) => v.tempo.ratio)), '[1,1.5,2]', 'list → the voices');
  a.equal(JSON.stringify(on.voices.map((v) => v.own.ratio)), JSON.stringify(own), 'own values kept');
  a.equal(JSON.stringify(normalizeTempoDoc(on)), JSON.stringify(on), 'normalising again changes nothing');
  a.near(buildTrack(on, 2).constRate, 2, 1e-12, 'the engine reads the lane value');
  const off = normalizeTempoDoc({ ...on, voiceSet: { ratio: { ...on.voiceSet.ratio, mode: 'uniform' } } });
  a.equal(JSON.stringify(off.voices.map((v) => v.tempo.ratio)), JSON.stringify(own), 'back to uniform → own values');
  a.ok(off.voices.every((v) => !v.own), 'nothing left behind');
  a.equal(off.voiceSet.ratio.list, '1 1.5 2', 'the lane keeps its list for next time');
  // a fresh lane changes nothing / 새 레인은 아무것도 바꾸지 않음
  for (const k of VOICE_SET_KEYS) {
    const d = normalizeTempoDoc(base);
    const lane = seedVoiceSetLane(d, k);
    const d2 = normalizeTempoDoc({ ...d, voiceSet: { [k]: { ...lane, mode: 'list' } } });
    if (k !== 'accel' && k !== 'swing' && k !== 'couple' && k !== 'eps') a.equal(tempoSignature(d2, resolveSubject(d2).sub), tempoSignature(d, resolveSubject(d).sub), `${k}: list from the voices = no change`);
    a.equal(voiceSetValues(d2, k).length, 3, `${k}: one value per voice`);
  }
  // curve engine over the voices, log range / 곡선 엔진, 로그 범위
  const cur = normalizeTempoDoc({ ...base, voiceSet: { ratio: { mode: 'curve', min: 0.5, max: 2, scale: 'log', fn: { engine: 'expo', expMode: 'exp', expK: 0.0001 } } } });
  a.near(cur.voices[0].tempo.ratio, 0.5, 1e-3, 'first voice = range start');
  a.near(cur.voices[2].tempo.ratio, 2, 1e-3, 'last voice = range end');
  a.near(cur.voices[1].tempo.ratio, 1, 2e-2, 'log range: the middle voice at the geometric mean');
  // drift ε per voice replaces the even steps of Phasing; start / transpose / gain / 보이스별 ε
  const ep = normalizeTempoDoc({ ...TEMPO_PRESETS.reich(), voiceSet: { eps: { mode: 'list', list: '0 0.03' }, start: { mode: 'list', list: '0 -2' }, transpose: { mode: 'list', list: '0 7' }, gain: { mode: 'list', list: '0.5 0.25' } } });
  a.near(voicePhase(ep, 1), 1.03, 1e-12, 'ε from the lane');
  a.near(buildTrack(ep, 1).constRate, 1.03, 1e-12, 'rate × (1 + ε)');
  a.equal(JSON.stringify([ep.voices[1].start, ep.voices[1].transpose, ep.voices[1].baseGain]), '[-2,7,0.25]', 'start, transpose, gain');
  const epOff = normalizeTempoDoc({ ...ep, voiceSet: {} });
  a.ok(!('eps' in epOff.voices[1].tempo) && Math.abs(voicePhase(epOff, 1) - 1.01) < 1e-12, 'lane removed → Phasing again');
  a.equal(JSON.stringify([epOff.voices[1].start, epOff.voices[1].transpose, epOff.voices[1].baseGain]), '[0,0,0.7]', 'own values back');
  // linked pieces of one voice are one place / 링크된 조각은 한 자리
  const lk = normalizeTempoDoc({ ...base, voices: [base.voices[0], { ...base.voices[1], link: { id: 'x', on: true } }, { ...base.voices[1], id: 'tv9', link: { id: 'x', on: true } }, base.voices[2]], voiceSet: { ratio: { mode: 'list', list: '1 2 3' } } });
  a.equal(JSON.stringify(lk.voices.map((v) => v.tempo.ratio)), '[1,2,2,3]', 'linked pieces share the value');
  for (const id of PRESET_IDS) {
    const d = normalizeTempoDoc(TEMPO_PRESETS[id]());
    a.equal(JSON.stringify(normalizeTempoDoc(JSON.parse(JSON.stringify(d)))), JSON.stringify(d), `preset ${id}: stable through save / load`);
    a.ok(getBakePlan(d).total > 0, `preset ${id} sounds`);
  }
}, { group: 'studio' });

registerSelfCheck('Tempo: subject as a function — function subject, backwards / mirrored voices, tape and transposition over time', (a) => {
  const doc = normalizeTempoDoc(TEMPO_PRESETS.mirror());
  const { sub } = resolveSubject(doc);
  const first = sub.notes[0].midi;
  const inv = transformSubject(sub, { retro: false, scale: -1, axis: 0 });
  a.equal(inv.L, sub.L, 'the length stays');
  inv.notes.forEach((x, k) => a.near(x.midi, 2 * first - sub.notes[k].midi, 1e-12, `mirrored note ${k}`));
  const back = transformSubject(sub, { retro: true, scale: 1, axis: 0 });
  a.near(back.notes[0].midi, sub.notes[sub.notes.length - 1].midi, 1e-12, 'backwards: the last note first');
  a.near(back.notes[0].s1 - back.notes[0].s0, sub.notes[sub.notes.length - 1].s1 - sub.notes[sub.notes.length - 1].s0, 1e-12, 'with its own length');
  const twice = transformSubject(back, { retro: true, scale: 1, axis: 0 });
  twice.notes.forEach((x, k) => { a.near(x.s0, sub.notes[k].s0, 1e-9, 'backwards twice = the subject'); a.near(x.midi, sub.notes[k].midi, 1e-12); });
  a.ok(transformSubject(sub, { retro: false, scale: 1, axis: 5 }) === sub, 'nothing to do → the same subject');
  a.near(transformSubject(sub, { retro: false, scale: 2, axis: 0 }).notes[2].midi, first + 2 * (sub.notes[2].midi - first), 1e-12, 'intervals doubled');
  // the bake: voice 2 (I) sounds the mirrored pitch where voice 1 (P) sounds the subject / 베이킹에서 확인
  const bake = getTempoBake(doc);
  const at = (i, tau) => readCurve(bake.voices[i].midi, invertS(bake.voices[i].track, tau));
  const mid = 0.5 * (sub.notes[3].s0 + sub.notes[3].s1) + 0.1;
  a.near(at(0, mid), sub.notes[3].midi, 1e-6, 'P');
  a.near(at(1, mid), 2 * first - sub.notes[3].midi, 1e-6, 'I');
  a.near(at(2, mid), subjectMidiAt(back, mid), 1e-6, 'R');
  a.ok(bake.voices[1].loopStarts.length === bake.voices[0].loopStarts.length || Math.abs(bake.voices[1].loopStarts.length - bake.voices[0].loopStarts.length) <= 1, 'loop starts untouched');
  const gl = StudioRegistry.generateVoices(TEMPO_ID, doc);
  a.ok(gl.length > 4 && gl.every((v) => v.customPoints.length >= 2), 'mirror canon bakes to Glissando voices');
  // tape: twice as fast = an octave higher; a transposition curve / 테이프 · 조옮김 곡선
  const plain = normalizeTempoDoc({ ...TEMPO_PRESETS.stagger(), voices: [{ tempo: { mode: 'const', ratio: 2 } }] });
  const tape = normalizeTempoDoc({ ...plain, voices: [{ ...plain.voices[0], pitch: { tape: 1 } }] });
  const up = normalizeTempoDoc({ ...plain, voices: [{ ...plain.voices[0], pitch: { on: true, lo: 0, hi: 12, curve: createTempoCurve('expo', { expMode: 'exp', expK: 0.0001 }) } }] });
  const b0 = getTempoBake(plain).voices[0].midi.slice();
  const b1 = getTempoBake(tape).voices[0].midi;
  const b2 = getTempoBake(up).voices[0].midi;
  const j = Math.round(0.37 * (b0.length - 1));
  a.near(b1[j] - b0[j], 12, 1e-4, 'tape at rate 2 = +12');
  a.near(b2[j] - b0[j], 12 * 0.37, 0.05, 'transposition curve, 37 % of the way');
  a.ok(tempoSignature(tape, resolveSubject(tape).sub) !== tempoSignature(plain, resolveSubject(plain).sub), 'pitch function is part of the bake signature');
  a.ok(!('pitch' in plain.voices[0]) && !('subj' in plain.voices[0]) && !('meet' in plain) && !('voiceSet' in plain) && !('fn' in plain.subject), 'an older document gets no new fields');
  // function subject / 함수 주제
  const fd = normalizeTempoDoc(TEMPO_PRESETS.sweep());
  const fs = resolveSubject(fd).sub;
  a.ok(fs.kind === 'curve' && Math.abs(fs.L - 4) < 1e-12 && fs.pts.every((q) => q.midi >= 57 - 1e-9 && q.midi <= 69 + 1e-9), 'continuous function subject inside its pitch range');
  const stepped = buildSubjectFromFunction({ ...fd.subject.fn, steps: 8 }, 120);
  a.ok(stepped.kind === 'notes' && stepped.notes.length === 8 && stepped.attacks.length === 8 && stepped.notes.every((x) => Number.isInteger(x.midi)), 'eight notes on semitones');
  a.near(stepped.notes[7].s1, 4, 1e-12, 'notes fill the loop');
  a.ok(buildSubjectFromFunction({ ...fd.subject.fn, steps: 8, snap: false }, 120).notes.some((x) => !Number.isInteger(x.midi)), 'snap off keeps the function values');
  a.ok(getTempoBake(fd).voices.every((bv) => bv.has), 'function subject plays');
}, { group: 'studio' });
