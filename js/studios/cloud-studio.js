/**
 * Flexatone — studios/cloud-studio.js
 * Layer 2 (studios): Cloud Studio plugin — Xenakis-style stochastic glissando clouds.
 * 계층 2 (studios): 클라우드 스튜디오 플러그인 — 크세나키스식 확률 글리산도 구름.
 *
 * The whole document (seed, density / pitch / glide / duration / gain / timbre, view) lives in
 * appState.studioParams.cloud, so it is saved with the project and undoable. Events are generated
 * once per signature (cloud/cloud-engine.js) and cached; the workspace UI and audio live in
 * studios/cloud/cloud-{panels,canvases,audio}.js and are mounted by ui/studio-host.js.
 * 문서는 appState.studioParams.cloud에 저장. 이벤트는 시그니처당 한 번 생성·캐시.
 *
 * Bake to Glissando Voices: events are coloured into ≤ 64 lanes; each lane (or lane chunk) is one
 * Voice with exact piecewise-linear MIDI points and the envelopes as gain points (pan is lost).
 * Imports: core/*, modules/*, studios/registry.js, studios/cloud/cloud-engine.js, cloud-i18n.js.
 */

import { deepClone } from '../core/math-utils.js';
import { appState, registerSelfCheck, withIsolatedState, createDefaultVoice } from '../core/state.js';
import { findMissingI18nKeys } from '../core/i18n.js';
import { StudioRegistry, MAX_GENERATED_VOICES } from './registry.js';
import './cloud/cloud-i18n.js'; // merges the Cloud strings into I18N before the tabs are drawn / 탭보다 먼저 문자열 병합
import {
  CLOUD_DISTS,
  createDefaultCloudParams,
  normalizeCloudParams,
  bakeCloudEvents,
  generateCloudEvents,
  getBakeCount,
  cloudEventsToVoices,
  makeCurve,
  sampleGauss,
  sampleCauchy,
  sampleLevy,
  brownianStep,
  markovMove,
  subStream,
  buildSieveSet,
  envelopeCurve,
  ENVELOPES,
  tentPoints,
  assignLanes,
  maxOverlap,
  voiceMidiAt,
  eventMidiAt,
  LANE_GAP_SEC,
  MAX_BAKE_VOICES,
} from './cloud/cloud-engine.js';

import { sanitizeModules, moduleEvents } from './cloud/cloud-modules.js';
import { cloudFormulaSections, cloudFormulaText } from './cloud/cloud-formula.js';

export const CLOUD_ID = 'cloud';

/** Cloud document (defaults deep-merged with the saved params). / 클라우드 문서 */
export function getCloudParams() {
  const d = normalizeCloudParams(StudioRegistry.has(CLOUD_ID) ? StudioRegistry.getParams(CLOUD_ID) : createDefaultCloudParams());
  d.modules = sanitizeModules(d.modules);
  d.activeModule = Math.max(0, Math.min(d.modules.length - 1, Math.round(Number(d.activeModule) || 0)));
  return d;
}

/**
 * Apply an edit: `fn(draft)` mutates a copy. View-only edits pass { history: false }.
 * 문서 편집 (뷰 전용 변경은 history:false).
 */
export function editCloud(fn, { history = true, coalesceKey = null } = {}) {
  const draft = getCloudParams();
  fn(draft);
  return StudioRegistry.setParams(CLOUD_ID, normalizeCloudParams(draft), { history, coalesceKey });
}

/** Cached event list of the current document. / 현재 문서의 이벤트 (캐시) */
export function getCloudEvents(params = getCloudParams()) {
  // modules: every audible module's cloud merged (cloud/cloud-modules.js) / 다중 모듈: 병합
  return Array.isArray(params.modules) && params.modules.length ? moduleEvents({ ...params, modules: sanitizeModules(params.modules) }) : bakeCloudEvents(params);
}

// --------------------------------------------------------------------------
// Presets / 프리셋
// --------------------------------------------------------------------------

import { createSandpile, avalancheTimes, isingLattice, isingPersistence } from './cloud/cloud-models.js';
export const CLOUD_PRESETS = Object.freeze([
  {
    id: 'gaussRain',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(30);
      Object.assign(d.pitch, { center: makeCurve(60), width: makeCurve(7), dist: 'gauss' });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 6, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'exp', mean: 0.8, min: 0.05, max: 4 });
    },
  },
  {
    id: 'levyFlights',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(8, 26, 'harmonic');
      Object.assign(d.pitch, { center: makeCurve(64), width: makeCurve(3), dist: 'levy', levyAlpha: 1.3 });
      Object.assign(d.glide, { mode: 'target', slopeMean: 0, slopeSpread: 6, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'lognormal', mean: 0.6, min: 0.08, max: 2.5 });
      Object.assign(d.gain, { envelope: 'tukey', attack: 0.04 });
    },
  },
  {
    id: 'brownianClimb',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(40);
      Object.assign(d.pitch, { center: makeCurve(40, 86), width: makeCurve(6), dist: 'brownian', brownStep: 1.2, brownDrift: 0.15 });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 2, slopeSpread: 2, upBias: 0.8 });
      Object.assign(d.duration, { dist: 'exp', mean: 0.35, min: 0.05, max: 2 });
    },
  },
  {
    id: 'ligetiCollapse',
    apply: (d) => {
      d.length = 40;
      d.density = makeCurve(20, 80);
      Object.assign(d.pitch, { center: makeCurve(62), width: makeCurve(24, 0), dist: 'uniform' });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 1, upBias: 0.5, clusterCollapse: makeCurve(0, 1, 'expo', { expMode: 'exp', expK: 3 }) });
      Object.assign(d.duration, { dist: 'lognormal', mean: 1.5, min: 0.2, max: 4 });
      Object.assign(d.gain, { envelope: 'hann' });
    },
  },
  {
    id: 'sieveGarden',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(12);
      Object.assign(d.pitch, {
        center: makeCurve(66), width: makeCurve(10), dist: 'uniform', snapSieve: true,
        sieve: { enabled: true, op: 'union', grid: 'quarter', terms: [{ mod: 3, residues: [0], shift: 0 }, { mod: 5, residues: [0], shift: 0 }] },
      });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 0.4, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'uniform', mean: 1.2, min: 0.4, max: 2.2 });
      Object.assign(d.gain, { envelope: 'expdecay', attack: 0.01 });
    },
  },
  {
    id: 'markovRuns',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(9);
      Object.assign(d.pitch, { center: makeCurve(62), width: makeCurve(14), dist: 'markov', markovStep: 1, markovStay: 0.82 });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 0.3, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'uniform', mean: 0.3, min: 0.12, max: 0.4 });
      Object.assign(d.gain, { envelope: 'expdecay', attack: 0.01 });
      d.burst = { amount: 0, decay: 0.12 };
    },
  },
  {
    id: 'plasmaRing',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(4, 70, 'expo');
      Object.assign(d.pitch, { center: makeCurve(64), width: makeCurve(1.5), dist: 'gauss' });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 0.5, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'uniform', mean: 0.25, min: 0.15, max: 0.35 });
      Object.assign(d.gain, { envelope: 'hann', attack: 0.02 });
      d.burst = { amount: 0, decay: 0.12 };
      d.plasma = { amount: 5, rate: 0.8, damp: 0.12 };
    },
  },
  {
    id: 'avalanches',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(10);
      Object.assign(d.pitch, { center: makeCurve(64), width: makeCurve(14), dist: 'uniform' });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 0.3, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'uniform', mean: 0.12, min: 0.06, max: 0.18 });
      Object.assign(d.gain, { envelope: 'expdecay', attack: 0.005 });
      d.burst = { amount: 0, decay: 0.12 };
      d.plasma = { amount: 0, rate: 1.5, damp: 0.15 };
      d.avalanche = { amount: 0.8, spacing: 0.035, spread: 0.5 };
    },
  },
  {
    id: 'coolingBands',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(40);
      Object.assign(d.pitch, { center: makeCurve(66), width: makeCurve(16), dist: 'ising', isingTemp: 5, isingTempEnd: 0.6, isingFill: 0.3 });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 0.2, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'uniform', mean: 0.3, min: 0.2, max: 0.45 });
      Object.assign(d.gain, { envelope: 'hann', attack: 0.02 });
      d.burst = { amount: 0, decay: 0.12 };
      d.plasma = { amount: 0, rate: 1.5, damp: 0.15 };
      d.avalanche = { amount: 0, spacing: 0.04, spread: 0.7 };
    },
  },
  {
    id: 'burstSwarm',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(14);
      Object.assign(d.pitch, { center: makeCurve(70, 58), width: makeCurve(9), dist: 'gauss' });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 10, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'exp', mean: 0.18, min: 0.04, max: 1 });
      Object.assign(d.gain, { envelope: 'hann', attack: 0.02 });
      d.burst = { amount: 0.85, decay: 0.06 };
    },
  },
  {
    // tendency mask: a thin band that opens into a wedge / 경향 마스크: 가는 띠가 쐐기로 벌어짐
    id: 'tendencyWedge',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(8, 60);
      Object.assign(d.pitch, { dist: 'uniform', mask: { enabled: true, lo: makeCurve(60, 36, 'expo'), hi: makeCurve(62, 96, 'expo') } });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 2, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'lognormal', mean: 0.5, min: 0.1, max: 2 });
      Object.assign(d.gain, { envelope: 'hann' });
    },
  },
  {
    // drawn distribution: one hump in the middle crosses over to the two edges / 그린 분포: 가운데 봉우리가 양 끝으로
    id: 'drawnBands',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(35);
      Object.assign(d.pitch, { center: makeCurve(64), width: makeCurve(14), dist: 'custom', pdfMorph: true, pdf: makeCurve(0, 1, 'custom', { customPoints: tentPoints(0, 1, 0) }), pdfEnd: makeCurve(0, 1, 'custom', { customPoints: [{ x: 0, y: 1, handles: [] }, { x: 0.2, y: 0, handles: [] }, { x: 0.8, y: 0, handles: [] }, { x: 1, y: 1, handles: [] }] }) });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 0.4, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'uniform', mean: 0.4, min: 0.25, max: 0.6 });
      Object.assign(d.gain, { envelope: 'hann' });
    },
  },
  {
    // regularity as a time curve: a pulse that loosens into clumps / 규칙성 곡선: 맥박이 풀려 뭉치로
    id: 'pulseDissolve',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(7);
      d.timing = { shape: 40, shapeCurve: makeCurve(40, 0.3, 'expo') };
      Object.assign(d.pitch, { center: makeCurve(62), width: makeCurve(1, 12), dist: 'gauss' });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 0.2, upBias: 0.5 });
      Object.assign(d.duration, { dist: 'uniform', mean: 0.12, min: 0.09, max: 0.14 });
      Object.assign(d.gain, { envelope: 'expdecay', attack: 0.005 });
    },
  },
  {
    // 1/f pitch, every grain an arc (there and back) with a drawn envelope / 1/f 음고, 그레인마다 호 (갔다 돌아옴), 그린 엔벌로프
    id: 'pinkArcs',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(6);
      Object.assign(d.pitch, { center: makeCurve(66), width: makeCurve(12), dist: 'pink' });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 5, slopeSpread: 2, upBias: 0.7, shapeOn: true, shape: makeCurve(0, 1, 'custom', { customPoints: [{ x: 0, y: 0, handles: [] }, { x: 0.25, y: 0.75, handles: [] }, { x: 0.5, y: 1, handles: [] }, { x: 0.75, y: 0.75, handles: [] }, { x: 1, y: 0, handles: [] }] }) });
      Object.assign(d.duration, { dist: 'uniform', mean: 0.9, min: 0.6, max: 1.3 });
      Object.assign(d.gain, { envelope: 'curve', attack: 0.03, envCurve: makeCurve(0, 1, 'custom', { customPoints: [{ x: 0, y: 0.2, handles: [] }, { x: 0.5, y: 1, handles: [] }, { x: 1, y: 0.1, handles: [] }] }) });
    },
  },
  {
    // a walk on a lead; grains get shorter, louder and steeper over the piece / 줄에 묶인 보행; 그레인이 점점 짧고 크고 가파르게
    id: 'ouSwell',
    apply: (d) => {
      d.length = 30;
      d.density = makeCurve(10, 45);
      Object.assign(d.pitch, { center: makeCurve(55, 72), width: makeCurve(12), dist: 'ou', ouPull: 0.08, ouStep: 1.2 });
      Object.assign(d.glide, { mode: 'slope', slopeMean: 0, slopeSpread: 0.5, upBias: 0.5, slopeSpreadCurve: makeCurve(0.5, 14) });
      Object.assign(d.duration, { dist: 'lognormal', mean: 1.2, min: 0.06, max: 3, meanCurve: makeCurve(1.2, 0.15) });
      Object.assign(d.gain, { envelope: 'hann', base: 0.2, baseCurve: makeCurve(0.2, 0.7) });
    },
  },
]);

/** Preset document (keeps the seed, timbre and scheduler settings). / 프리셋 문서 */
export function buildPresetParams(presetId, base = getCloudParams()) {
  const p = CLOUD_PRESETS.find((x) => x.id === presetId);
  const d = createDefaultCloudParams();
  d.seed = base.seed;
  d.timbre = deepClone(base.timbre);
  d.sched = deepClone(base.sched);
  if (p) p.apply(d);
  d.view = { ...d.view, tMin: 0, tMax: d.length, curveTab: base.view?.curveTab || 'density' };
  return normalizeCloudParams(d);
}

export function applyCloudPreset(presetId) {
  const next = buildPresetParams(presetId);
  return editCloud((d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, next); });
}

// --------------------------------------------------------------------------
// Bake to Glissando voices / 글리산도 보이스로 베이킹
// --------------------------------------------------------------------------

let lastVoiceReport = null;
/** Report of the last generateVoices call (lanes, dropped events, anchor budget). / 마지막 보고 */
export const getLastVoiceReport = () => lastVoiceReport;

export const CloudStudio = {
  id: CLOUD_ID,
  name: { en: 'Cloud Studio', ko: '클라우드 스튜디오' },
  description: { en: 'Stochastic glissando clouds (Xenakis): density, distributions, sieves', ko: '확률 글리산도 구름 (크세나키스): 밀도·분포·체' },
  order: 60,
  status: 'ready',
  usesVoiceEditor: false,
  schema: [],
  workspace: 'cloud',
  defaultParams: createDefaultCloudParams,
  generateVoices(params, helpers) {
    const doc = normalizeCloudParams(params);
    const ev = bakeCloudEvents(doc);
    const { voices, report } = cloudEventsToVoices(ev, helpers, { maxVoices: MAX_GENERATED_VOICES, timbre: doc.timbre });
    lastVoiceReport = report;
    return voices;
  },
};

StudioRegistry.register(CloudStudio);

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

const constDoc = (over = {}) => {
  const d = createDefaultCloudParams();
  Object.assign(d, over);
  return normalizeCloudParams(d);
};
const sameArrays = (a, b) => a.n === b.n && ['t0', 'dur', 'p0', 'p1', 'gain', 'pan'].every((k) => a[k].every((x, i) => x === b[k][i]));

registerSelfCheck('Cloud: determinism, signature cache, Poisson counts', (a) => {
  a.ok(StudioRegistry.has(CLOUD_ID), 'registered');
  const p = createDefaultCloudParams();
  const before = getBakeCount();
  const e1 = bakeCloudEvents(p);
  const e2 = bakeCloudEvents(deepClone(p));
  a.ok(e1 === e2, 'same signature → cached object');
  a.ok(getBakeCount() - before <= 1, 'generated at most once');
  a.ok(sameArrays(generateCloudEvents(p), e1), 'uncached regeneration is identical');
  const timbreOnly = deepClone(p);
  timbreOnly.timbre.saw = 1;
  timbreOnly.view.tMax = 7;
  a.ok(bakeCloudEvents(timbreOnly) === e1, 'timbre / view edits keep the cache');
  const other = bakeCloudEvents({ ...deepClone(p), seed: 2 });
  a.ok(other !== e1 && !sameArrays(other, e1), 'different seed → different events');
  // Constant λ = 20, T = 60: N ~ Poisson(1200), σ ≈ 34.6 / 상수 강도
  const counts = [];
  for (let s = 1; s <= 5; s++) {
    const r = generateCloudEvents(constDoc({ seed: s, length: 60, density: makeCurve(20), maxEvents: 20000, maxPolyphony: 256 }));
    counts.push(r.stats.generated);
    a.ok(Math.abs(r.stats.generated - 1200) <= 3 * Math.sqrt(1200), `seed ${s}: ${r.stats.generated} within 1200 ± 3σ`);
    a.near(r.stats.expected, 1200, 1e-6, 'Λ(T) = λT');
  }
  const mean = counts.reduce((s, x) => s + x, 0) / counts.length;
  a.ok(Math.abs(mean - 1200) <= (3 * Math.sqrt(1200)) / Math.sqrt(5), `mean ${mean} within 1200 ± 3σ/√5`);
  // Linear ramp λ: 2 → 40 over 60 s; N(second half)/N(first half) = (a+3b)/(3a+b) / 선형 램프
  const ramp = generateCloudEvents(constDoc({ seed: 7, length: 60, density: makeCurve(2, 40), maxEvents: 20000, maxPolyphony: 256 }));
  let first = 0;
  let second = 0;
  // Count generated onsets (before any drop) from the raw times: rebuild with no cap on polyphony.
  for (let i = 0; i < ramp.n; i++) (ramp.t0[i] < 30 ? first++ : second++);
  const theory = (2 + 3 * 40) / (3 * 2 + 40);
  a.ok(Math.abs(second / first - theory) / theory <= 0.15, `ramp ratio ${(second / first).toFixed(3)} vs ${theory.toFixed(3)} (±15%)`);
  a.equal(ramp.stats.droppedPoly, 0, 'ramp check is not affected by the polyphony cap');
}, { group: 'studio' });

registerSelfCheck('Cloud: plasma swing — off = the cloud of before; RMS ≈ amount; four times the density rings twice as fast', (a) => {
  const mk = (density, plasma) => generateCloudEvents(constDoc({ seed: 9, length: 240, density: makeCurve(density), maxEvents: 20000, pitch: { ...createDefaultCloudParams().pitch, center: makeCurve(66), width: makeCurve(1), min: 12, max: 120 }, plasma }));
  const plain = mk(20);
  const off = mk(20, { amount: 0, rate: 1, damp: 0.2 });
  a.ok(plain.n === off.n && plain.p0[7] === off.p0[7], 'amount 0 = identical');
  const stats = (density) => {
    const base = mk(density);
    const ev = mk(density, { amount: 3, rate: 1, damp: 0.1 });
    a.equal(ev.n, base.n, 'the swing moves grains, it does not add or drop them');
    let sum2 = 0;
    let crossings = 0;
    let prev = 0;
    for (let i = 0; i < ev.n; i++) {
      const sh = ev.p0[i] - base.p0[i];
      sum2 += sh * sh;
      if (i && sh * prev < 0) crossings++;
      if (sh !== 0) prev = sh;
    }
    return { rms: Math.sqrt(sum2 / ev.n), hz: crossings / 2 / 240 };
  };
  const lo = stats(10);
  const hi = stats(40);
  a.near(lo.rms, 3, 0.9, `RMS swing ${lo.rms.toFixed(2)} st ≈ amount 3`);
  a.near(lo.hz, 1, 0.2, `rings at ${lo.hz.toFixed(2)} Hz at 10 grains/s (rate 1)`);
  a.near(hi.hz / lo.hz, 2, 0.35, `4× density → ${(hi.hz / lo.hz).toFixed(2)}× the frequency`);
}, { group: 'studio' });

registerSelfCheck('Cloud: sandpile avalanches come in every size and keep the mean density; off = the cloud of before', (a) => {
  const pile = createSandpile(subStream(4, 1)).warmUp();
  const sizes = [];
  for (let i = 0; i < 6000; i++) sizes.push(pile.drop());
  const sorted = sizes.slice().sort((x, y) => x - y);
  const median = sorted[sorted.length >> 1];
  const biggest = sorted[sorted.length - 1];
  const quiet = sizes.filter((x) => x === 0).length / sizes.length;
  a.ok(quiet > 0.3, `${(100 * quiet).toFixed(0)} % of the grains start nothing`);
  a.ok(biggest > 60 && biggest > 20 * Math.max(1, median), `no typical size: median ${median}, largest ${biggest}`);
  // heavy tail: avalanches ten times the mean are not rare / 두꺼운 꼬리
  const mean = sizes.reduce((s, x) => s + x, 0) / sizes.length;
  a.ok(sizes.filter((x) => x > 5 * mean).length >= 20, 'many avalanches far above the mean');
  const base = { seed: 5, length: 200, density: makeCurve(20), maxEvents: 20000 };
  const plain = generateCloudEvents(constDoc(base));
  const off = generateCloudEvents(constDoc({ ...base, avalanche: { amount: 0, spacing: 0.03, spread: 1 } }));
  a.ok(plain.n === off.n && plain.t0[9] === off.t0[9] && plain.p0[9] === off.p0[9], 'amount 0 = identical');
  const av = generateCloudEvents(constDoc({ ...base, avalanche: { amount: 0.8, spacing: 0.03, spread: 0.5 } }));
  a.near(av.n / plain.n, 1, 0.3, `mean density kept (${av.n} vs ${plain.n} grains)`);
  for (let i = 1; i < av.n; i++) if (av.t0[i] < av.t0[i - 1]) { a.ok(false, 'times sorted'); break; }
  // inside a run the pitch moves in equal steps / 열 안에서는 음고가 같은 걸음으로 움직임
  const run = avalancheTimes([1, 2, 3, 4, 5, 6, 7, 8], { amount: 1, spacing: 0.01 }, 100, subStream(1, 8), subStream(1, 9));
  a.ok(run.times.length >= 1 && run.order.every((k, i) => k === 0 || run.root[i] < i), 'every grain of a run comes after the one that started it');
}, { group: 'studio' });

registerSelfCheck('Cloud: phase separation — hot is scattered, cold holds its pitch bands; the share of cells in use is fixed', (a) => {
  const hot = isingLattice({ temp: 8, tempEnd: 8, fill: 0.3 }, subStream(3, 10));
  const cold = isingLattice({ temp: 0.7, tempEnd: 0.7, fill: 0.3 }, subStream(3, 10));
  const count = (lat) => { let n = 0; for (const v of lat.cells) n += v; return n; };
  a.equal(count(hot), hot.ones, 'hot: the number of cells in use is kept');
  a.equal(count(cold), cold.ones, 'cold: the number of cells in use is kept');
  a.ok(isingPersistence(hot) < 0.5, `hot: a pitch in use is in use next moment hardly more often than chance 0.30 (${isingPersistence(hot).toFixed(2)})`);
  a.ok(isingPersistence(cold) > 0.65 && isingPersistence(cold) > isingPersistence(hot) + 0.25, `cold: pitch regions hold (${isingPersistence(cold).toFixed(2)} against ${isingPersistence(hot).toFixed(2)} hot)`);
  const ev = generateCloudEvents(constDoc({ seed: 2, length: 60, density: makeCurve(30), pitch: { ...createDefaultCloudParams().pitch, dist: 'ising', isingTemp: 0.7, isingTempEnd: 0.7, isingFill: 0.3, center: makeCurve(60), width: makeCurve(12) } }));
  let inside = true;
  for (let i = 0; i < ev.n; i++) if (ev.p0[i] < 48 - 1e-6 || ev.p0[i] > 72 + 1e-6) inside = false;
  a.ok(inside && ev.n > 100, 'grains stay inside centre ± width');
  // cold: only about the filled share of the pitch range is ever used at one time / 한 시점에 쓰이는 음고는 채움 비율 정도
  const used = new Set();
  for (let i = 0; i < ev.n; i++) if (ev.t0[i] < 0.9) used.add(Math.floor(ev.p0[i] - 48)); // one lattice column lasts 60 / 64 s / 격자 한 열 = 60 / 64초
  a.ok(used.size >= 1 && used.size <= 14, `in the first moment only ${used.size} of 24 semitones are used`);
}, { group: 'studio' });

registerSelfCheck('Cloud: Markov walk keeps direction as asked; bursts cluster but keep the mean density', (a) => {
  const r = subStream(11, 1);
  for (const stay of [0.2, 0.8]) {
    let same = 0;
    let last = 1;
    const N = 20000;
    for (let i = 0; i < N; i++) { const m = markovMove(r, last, stay); if (m === last) same++; last = m; }
    a.near(same / N, stay, 0.015, `repeat rate ${(same / N).toFixed(3)} ≈ ${stay}`);
  }
  const base = { seed: 5, length: 120, density: makeCurve(20), maxEvents: 20000 };
  const plain = generateCloudEvents(constDoc(base));
  const again = generateCloudEvents(constDoc({ ...base, burst: { amount: 0, decay: 0.05 } }));
  a.ok(plain.n === again.n && plain.t0[10] === again.t0[10], 'bursts 0 = the cloud of before');
  const b = generateCloudEvents(constDoc({ ...base, burst: { amount: 0.8, decay: 0.05 } }));
  a.near(b.n / plain.n, 1, 0.2, `mean density kept (${b.n} vs ${plain.n} grains)`);
  // clustering: the gaps are far more uneven than for independent grains (CV = 1) / 간격이 훨씬 고르지 않음
  const cv = (ev) => { const g = []; for (let i = 1; i < ev.n; i++) g.push(ev.t0[i] - ev.t0[i - 1]); const m = g.reduce((s, x) => s + x, 0) / g.length; return Math.sqrt(g.reduce((s, x) => s + (x - m) * (x - m), 0) / g.length) / m; };
  a.near(cv(plain), 1, 0.12, `independent grains: gap CV ${cv(plain).toFixed(2)}`);
  a.ok(cv(b) > 1.6, `bursts: gap CV ${cv(b).toFixed(2)}`);
  for (let i = 1; i < b.n; i++) if (b.t0[i] < b.t0[i - 1]) { a.ok(false, 'times sorted'); break; }
  const mk = generateCloudEvents(constDoc({ seed: 2, length: 60, density: makeCurve(20), pitch: { ...createDefaultCloudParams().pitch, dist: 'markov', markovStep: 1, markovStay: 0.9, center: makeCurve(60), width: makeCurve(12) } }));
  let inside = true;
  let unit = true;
  for (let i = 0; i < mk.n; i++) { if (mk.p0[i] < 48 - 1e-6 || mk.p0[i] > 72 + 1e-6) inside = false; if (i && Math.abs(mk.p0[i] - mk.p0[i - 1]) > 1 + 1e-6) unit = false; }
  a.ok(inside, 'Markov walk stays inside centre ± width');
  a.ok(unit, 'each move is at most one step');
}, { group: 'studio' });

registerSelfCheck('Cloud: distribution samplers (gauss, cauchy, lévy α=2, brownian)', (a) => {
  const N = 100000;
  const r = subStream(42, 9);
  let s = 0;
  let s2 = 0;
  for (let i = 0; i < N; i++) { const x = sampleGauss(r); s += x; s2 += x * x; }
  const m = s / N;
  a.ok(Math.abs(m) <= 0.03, `gauss mean ${m.toFixed(4)} ≈ 0 (±3% σ)`);
  a.ok(Math.abs(Math.sqrt(s2 / N - m * m) - 1) <= 0.03, 'gauss σ ≈ 1 (±3%)');
  const c = Float64Array.from({ length: N }, () => sampleCauchy(r)).sort();
  a.ok(Math.abs(c[N >> 1]) <= 0.02, `cauchy median ${c[N >> 1].toFixed(4)} ≈ 0`);
  a.ok(Math.abs(c[Math.floor(0.75 * N)] - 1) <= 0.03, 'cauchy upper quartile ≈ γ');
  let l2 = 0;
  for (let i = 0; i < N; i++) { const x = sampleLevy(r, 2); l2 += x * x; }
  a.ok(Math.abs(Math.sqrt(l2 / N) - Math.SQRT2) / Math.SQRT2 <= 0.03, `lévy α=2 σ ${Math.sqrt(l2 / N).toFixed(4)} ≈ √2`);
  let b2 = 0;
  let bm = 0;
  for (let i = 0; i < N; i++) { const d = brownianStep(r, 2, 0.1); bm += d; b2 += (d - 0.1) * (d - 0.1); }
  a.ok(Math.abs(b2 / N - 4) / 4 <= 0.03, `brownian increment variance ${(b2 / N).toFixed(3)} ≈ step² = 4`);
  a.ok(Math.abs(bm / N - 0.1) <= 0.03, 'brownian drift');
  // In a generated cloud with a wide band the walk's increments keep that variance / 생성 구름에서도 확인
  const w = generateCloudEvents(constDoc({ seed: 3, length: 60, density: makeCurve(30), pitch: { ...createDefaultCloudParams().pitch, dist: 'brownian', brownStep: 0.5, center: makeCurve(66), width: makeCurve(48), min: 12, max: 120 }, maxPolyphony: 256 }));
  let v = 0;
  for (let i = 1; i < w.n; i++) v += (w.p0[i] - w.p0[i - 1]) ** 2;
  a.ok(Math.abs(v / (w.n - 1) - 0.25) / 0.25 <= 0.15, `cloud brownian increments ${(v / (w.n - 1)).toFixed(3)} ≈ 0.25`);
}, { group: 'studio' });

registerSelfCheck('Cloud: sieves, polyphony cap, envelopes, event cap', (a) => {
  const sieve = { enabled: true, op: 'union', grid: 'quarter', terms: [{ mod: 3, residues: [0] }, { mod: 5, residues: [0] }] };
  const U = buildSieveSet(sieve, 24, 108);
  const I = buildSieveSet({ ...sieve, op: 'inter' }, 24, 108);
  const T3 = buildSieveSet(sieve, 24, 108, [sieve.terms[0]]);
  const T5 = buildSieveSet(sieve, 24, 108, [sieve.terms[1]]);
  const has = (set, x) => set.some((y) => Math.abs(y - x) < 1e-9);
  a.ok([...T3, ...T5].every((x) => has(U, x)), 'union ⊇ each term');
  a.ok([...I].every((x) => has(T3, x) && has(T5, x)), 'intersection ⊆ each term');
  a.ok(I.length > 0 && I.length < T3.length && U.length > T3.length, 'sizes ordered');
  for (const snap of [true, false]) {
    const d = createDefaultCloudParams();
    d.pitch.sieve = sieve;
    d.pitch.snapSieve = snap;
    d.glide.mode = snap ? 'slope' : 'target';
    const ev = generateCloudEvents(d);
    a.ok(ev.n > 50, `sieve cloud has events (${ev.n})`);
    let bad = 0;
    for (let i = 0; i < ev.n; i++) if (!has(U, ev.p0[i]) || !has(U, ev.p1[i])) bad++;
    a.equal(bad, 0, `every pitch ∈ sieve (snap=${snap})`);
  }
  // Polyphony / 폴리포니
  const dense = generateCloudEvents(constDoc({ density: makeCurve(150), maxPolyphony: 16, length: 20 }));
  a.ok(dense.stats.droppedPoly > 0, 'cap engaged');
  a.ok(maxOverlap(dense) <= 16, `max simultaneous ${maxOverlap(dense)} ≤ 16`);
  // Event cap / 이벤트 상한
  const capped = generateCloudEvents(constDoc({ density: makeCurve(200), maxEvents: 500, length: 60 }));
  a.ok(capped.n <= 500 && capped.stats.truncated, `event cap (${capped.n})`);
  // Envelopes are 0 at both ends / 포락선 양끝 0
  for (const e of ENVELOPES) for (const dur of [0.05, 0.8, 4]) {
    const c = envelopeCurve(e, dur, 0.02, 64);
    a.ok(c[0] === 0 && c[63] === 0 && c.every((x) => x >= 0 && x <= 1.000001), `${e} ${dur}s ends at 0`);
  }
}, { group: 'studio' });

registerSelfCheck('Cloud: lanes (greedy optimal) and bake to ≤ 64 Glissando voices', (a) => {
  const p = createDefaultCloudParams();
  const ev = bakeCloudEvents(p);
  const { lane, laneCount } = assignLanes(ev);
  a.equal(laneCount, maxOverlap(ev, LANE_GAP_SEC), 'lane count = max overlap (greedy is optimal)');
  const lastEnd = new Map();
  let clash = 0;
  for (let i = 0; i < ev.n; i++) {
    const prev = lastEnd.get(lane[i]);
    if (prev !== undefined && prev > ev.t0[i] + 1e-6) clash++;
    lastEnd.set(lane[i], ev.t0[i] + ev.dur[i] + LANE_GAP_SEC);
  }
  a.equal(clash, 0, 'no overlap inside a lane');
  withIsolatedState(() => {
    const snapshot = JSON.stringify(appState.studioParams?.[CLOUD_ID] ?? null);
    const before = JSON.stringify(p);
    const voices = StudioRegistry.generateVoices(CLOUD_ID, p);
    const rep = getLastVoiceReport();
    a.ok(voices.length >= 1 && voices.length <= MAX_GENERATED_VOICES, `voice count ${voices.length} ≤ 64`);
    a.ok(rep.lanes <= MAX_BAKE_VOICES, `lanes ${rep.lanes} ≤ 64 (dropped ${rep.dropped})`);
    a.ok(voices.every((v) => v.engine === 'custom' && v.customPoints.every((q, i, arr) => i === 0 || q.x > arr[i - 1].x)), 'custom anchors strictly increasing in x');
    a.ok(voices.every((v) => v.gainPoints.every((q, i, arr) => i === 0 || q.x > arr[i - 1].x) && v.gainPoints[0].y === 0), 'gain anchors increasing, start silent');
    a.equal(JSON.stringify(p), before, 'document unchanged');
    a.equal(JSON.stringify(appState.studioParams?.[CLOUD_ID] ?? null), snapshot, 'state unchanged by generateVoices');
    // Pitch is exact: compare each lane voice against its events at their midpoints / 음고 정확도
    const helpers = { createDefaultVoice, startIndex: 0 };
    const { voices: raw } = cloudEventsToVoices(ev, helpers, {});
    // Each event is tested against the voice of its own lane chunk / 각 이벤트를 자기 레인 보이스와 비교
    let worst = 0;
    let tested = 0;
    if (laneCount <= MAX_BAKE_VOICES) {
      const ownVoice = (i) => raw.find((x) => {
        const base = `Cloud L${lane[i] + 1}`;
        const named = x.name === base || x.name.startsWith(`${base}·`);
        return named && ev.t0[i] >= x.startTime - 1e-5 && ev.t0[i] + ev.dur[i] <= x.startTime + x.duration + 1e-5;
      });
      for (let i = 0; i < ev.n; i += 3) {
        const v = ownVoice(i);
        if (!v) continue;
        const mid = ev.t0[i] + 0.5 * ev.dur[i];
        worst = Math.max(worst, Math.abs(voiceMidiAt(v, mid) - eventMidiAt(ev, i, mid)));
        tested++;
      }
      a.ok(tested > 20, `pitch comparison ran (${tested} events)`);
      a.ok(worst < 0.02, `lane voice pitch matches events (max err ${worst.toFixed(4)} st)`);
    }
    // A dense cloud is thinned to 64 lanes / 조밀한 구름은 64 레인으로 솎음
    const big = bakeCloudEvents(constDoc({ density: makeCurve(120), length: 20, maxPolyphony: 200 }));
    const out = cloudEventsToVoices(big, helpers, {});
    a.ok(out.voices.length <= 64 && out.report.lanes <= 64 && out.report.dropped > 0, `dense: ${out.report.lanes} lanes, ${out.report.dropped} dropped, ${out.voices.length} voices`);
  });
  const { missingInEn, missingInKo } = findMissingI18nKeys();
  a.ok(!missingInEn.some((k) => k.startsWith('cloud.')) && !missingInKo.some((k) => k.startsWith('cloud.')), 'cloud i18n parity');
}, { group: 'studio' });

registerSelfCheck('Cloud: the Function text — every setting but the seed is in it, values and time curves are written, nothing undefined', (a) => {
  const text = (d) => cloudFormulaText(normalizeCloudParams(d));
  const clean = (txt) => !/undefined|NaN|\[object|\?/.test(txt);
  // defaults: the pitch law comes first, with the numbers of the document / 기본값: 음고 법칙이 먼저, 문서의 숫자로
  const base = createDefaultCloudParams();
  const secs = cloudFormulaSections(normalizeCloudParams(base));
  a.equal(secs[0].id, 'law', 'the pitch law is the first section');
  a.ok(secs[0].final.includes('p₀ = 60 + 7·N(0, 1)'), `default law with its values (${secs[0].final.join(' | ')})`);
  a.ok(text(base).includes('Eᵢ − Eᵢ₋₁ = Exp(1)') && text(base).includes('S(u) = u') && text(base).includes('e(u) = sin²(πu)'), 'default times, path and envelope');
  // a moving curve is written sym(t) with its definition / 움직이는 곡선은 sym(t)와 그 정의
  const mv = createDefaultCloudParams();
  mv.pitch.center.lo = 48; mv.pitch.center.hi = 72;
  a.ok(text(mv).includes('p₀ = c(t) + 7·N(0, 1)') && text(mv).includes('c(t) = 48 + 24·c*(t / T)'), 'a centre curve is c(t) = 48 + 24·c*(t / T)');
  const nc = createDefaultCloudParams();
  nc.gain.baseCurve = makeCurve(0.2, 0.8);
  a.ok(text(nc).includes('G(t)·(1 + 0.3·U(−1, 1))') && text(nc).includes('G(t) = 0.2 + 0.6·G*(t / T)'), 'a number with a time curve is G(t)');
  const old = createDefaultCloudParams();
  old.timing.exact = false;
  a.ok(text(old).includes('T / 2047 = 14.7 ms'), 'the time grid of an old document is written');
  // every preset and every law / 모든 프리셋과 모든 법칙
  for (const pr of CLOUD_PRESETS) a.ok(clean(text(buildPresetParams(pr.id))), `preset ${pr.id}: clean text`);
  // coverage: change any number of the document (not the seed, the view, the scheduler) → the text changes in at
  // least one configuration / 포괄성: 문서의 어떤 숫자를 바꿔도 (시드 · 보기 · 스케줄러 제외) 어느 설정에서는 텍스트가 바뀜
  const SKIP = /^(seed|view|sched|modules|activeModule)(\.|$)/;
  const SHAPES = ['pitch.pdf', 'pitch.pdfEnd', 'glide.shape', 'gain.envCurve']; // x is not time; lo / hi are fixed / 범위 고정
  const leaves = [];
  const walk = (o, path) => {
    if (SKIP.test(path) || SHAPES.includes(path)) return;
    if (typeof o === 'number') { leaves.push(path); return; }
    if (!o || typeof o !== 'object') return;
    if (!Array.isArray(o) && 'engine' in o && 'lo' in o) { leaves.push(`${path}.lo`, `${path}.hi`); return; }
    for (const k of Object.keys(o)) walk(o[k], path ? `${path}.${k}` : k);
  };
  walk(base, '');
  const at = (d, path) => { const ks = path.split('.'); const last = ks.pop(); return [ks.reduce((o, k) => o[k], d), last]; };
  const variants = [
    (d) => { d.glide.mode = 'slope'; d.duration.dist = 'exp'; d.gain.envelope = 'tukey'; d.third.mode = 'timbre'; d.plasma.amount = 0.5; d.burst.amount = 0.3; d.avalanche.amount = 0.3; d.pitch.sieve.enabled = true; },
    (d) => { d.glide.mode = 'target'; d.glide.shapeOn = true; d.duration.dist = 'lognormal'; d.gain.envelope = 'curve'; d.third.mode = 'space'; d.pitch.mask.enabled = true; d.pitch.pdfMorph = true; d.gain.pitchComp = 'equalLoud'; },
    (d) => { d.duration.dist = 'uniform'; d.gain.envelope = 'expdecay'; d.third.mode = 'physical'; d.gain.autoLevel = false; },
  ];
  const configs = [];
  for (const dist of CLOUD_DISTS) for (const vr of variants) { const d = createDefaultCloudParams(); d.pitch.dist = dist; vr(d); const txt = text(d); if (!clean(txt)) a.ok(false, `${dist}: text with undefined / NaN`); configs.push([d, txt]); }
  a.equal(new Set(configs.filter(([d]) => cloudFormulaSections(normalizeCloudParams(d))[0].general[0]).map(([d]) => d.pitch.dist)).size, CLOUD_DISTS.length, 'every pitch law has a general form');
  const silent = leaves.filter((path) => !configs.some(([d, txt]) => [1, -1].some((sg) => {
    const e = deepClone(d);
    const [o, k] = at(e, path);
    o[k] += sg * (Math.abs(o[k]) >= 2 ? 1 : 0.11);
    return text(e) !== txt;
  })));
  a.ok(leaves.length > 60, `numbers found in the document: ${leaves.length}`);
  a.equal(silent.join(', '), '', 'every number of the document shows in the Function text');
  // the seed does not / 시드는 나오지 않음
  const sd = createDefaultCloudParams();
  sd.seed = 777;
  a.equal(text(sd), text(base), 'the seed is not in the text');
}, { group: 'studio' });

registerSelfCheck('Cloud: numbers as time curves, regularity, drawn distribution, tendency mask, 1/f and OU, grain path and envelope', async (a) => {
  const E = await import('./cloud/cloud-engine.js');
  const base = constDoc({ seed: 4, length: 60, density: makeCurve(25), maxEvents: 20000, maxPolyphony: 256 });
  const plain = generateCloudEvents(base);
  // every number given a flat curve at its own value = the cloud of before / 숫자마다 제 값의 평평한 곡선 = 예전 구름
  const flat = deepClone(base);
  for (const k of E.EXTRA_CURVE_KEYS) E.getCurve(flat, k);
  a.ok(E.EXTRA_CURVE_KEYS.every((k) => E.storedCurve(flat, k) && !E.curveMoves(flat, k)), 'a new curve is flat at the number');
  a.ok(sameArrays(generateCloudEvents(flat), plain), 'flat curves on every number change nothing, bit for bit');
  a.ok(E.storedCurve(base, 'durMean') === undefined && plain.shapeIx === null && plain.envTable === null, 'default: no number curves, straight glides, no drawn envelope');
  E.dropCurve(flat, 'durMean');
  a.ok(E.storedCurve(flat, 'durMean') === undefined, '“back to a number” removes the curve');
  // a moving curve is followed / 움직이는 곡선을 따름
  const cres = generateCloudEvents({ ...deepClone(base), gain: { ...base.gain, spread: 0, baseCurve: makeCurve(0.1, 0.9) } });
  const meanGain = (ev, t0, t1) => { let s = 0; let n = 0; for (let i = 0; i < ev.n; i++) if (ev.t0[i] >= t0 && ev.t0[i] < t1) { s += ev.gain[i]; n++; } return s / Math.max(1, n); };
  a.near(meanGain(cres, 0, 6), 0.14, 0.03, 'gain curve 0.1 → 0.9: quiet at the start');
  a.near(meanGain(cres, 54, 60), 0.86, 0.03, 'and loud at the end');
  a.ok(cres.n === plain.n && cres.t0[20] === plain.t0[20] && cres.p0[20] === plain.p0[20], 'the gain curve moves nothing else');
  // Gamma: mean k, variance k / 감마 표본
  const r = subStream(8, 3);
  for (const k of [0.4, 1, 6]) {
    let s = 0; let s2 = 0; const N = 40000;
    for (let i = 0; i < N; i++) { const x = E.sampleGamma(r, k); s += x; s2 += x * x; }
    a.near(s / N, k, 0.04 * Math.max(1, k), `Gamma(${k}) mean`);
    a.near(s2 / N - (s / N) ** 2, k, 0.08 * Math.max(1, k), `Gamma(${k}) variance`);
  }
  // regularity: gap CV = 1 / √k, count kept / 규칙성: 간격 CV = 1 / √k, 개수 유지
  const cv = (ev) => { const g = []; for (let i = 1; i < ev.n; i++) g.push(ev.t0[i] - ev.t0[i - 1]); const m = g.reduce((s, x) => s + x, 0) / g.length; return Math.sqrt(g.reduce((s, x) => s + (x - m) * (x - m), 0) / g.length) / m; };
  const reg = generateCloudEvents({ ...deepClone(base), timing: { shape: 16 } });
  const clump = generateCloudEvents({ ...deepClone(base), timing: { shape: 0.25 } });
  a.near(cv(reg), 0.25, 0.04, `regularity 16: gap CV ${cv(reg).toFixed(3)} ≈ ¼`);
  a.near(cv(clump), 2, 0.3, `regularity ¼: gap CV ${cv(clump).toFixed(2)} ≈ 2`);
  a.near(reg.n / plain.n, 1, 0.06, `regular: the density curve still sets the count (${reg.n} vs ${plain.n})`);
  a.near(clump.n / plain.n, 1, 0.2, `clumped: the count is kept on average (${clump.n} vs ${plain.n})`);
  const dissolve = generateCloudEvents({ ...deepClone(base), length: 120, timing: { shape: 30, shapeCurve: makeCurve(30, 0.2) } });
  const part = (ev, t0, t1) => { const o = { n: 0, t0: [] }; for (let i = 0; i < ev.n; i++) if (ev.t0[i] >= t0 && ev.t0[i] < t1) { o.t0.push(ev.t0[i]); o.n++; } return o; };
  a.ok(cv(part(dissolve, 0, 20)) < 0.4 && cv(part(dissolve, 100, 120)) > 0.55 && cv(part(dissolve, 100, 120)) > 2 * cv(part(dissolve, 0, 20)), `regularity as a curve: a pulse (${cv(part(dissolve, 0, 20)).toFixed(2)}) that dissolves (${cv(part(dissolve, 100, 120)).toFixed(2)})`);
  // drawn distribution: nothing where the curve is 0; the morph crosses over / 그린 분포
  const upper = makeCurve(0, 1, 'custom', { customPoints: [{ x: 0, y: 0, handles: [] }, { x: 0.5, y: 0, handles: [] }, { x: 0.501, y: 1, handles: [] }, { x: 1, y: 1, handles: [] }] });
  const lower = makeCurve(0, 1, 'custom', { customPoints: [{ x: 0, y: 1, handles: [] }, { x: 0.499, y: 1, handles: [] }, { x: 0.5, y: 0, handles: [] }, { x: 1, y: 0, handles: [] }] });
  const smp = E.buildPdfSampler(upper);
  a.near(smp.cdf[128], 0, 0.01, 'sampler: no mass in the lower half');
  a.ok(smp.draw(0.001) > 0.49 && smp.draw(0.5) > 0.7 && smp.draw(0.5) < 0.8 && smp.draw(0.999) <= 1, 'sampler: inverse CDF');
  const zero = E.buildPdfSampler(makeCurve(0, 1, 'custom', { customPoints: tentPoints(0, 0, 0) }));
  a.near(zero.draw(0.25), 0.25, 1e-9, 'an all-zero curve is the uniform distribution');
  const pd = { ...base.pitch, center: makeCurve(60), width: makeCurve(12), dist: 'custom', pdf: upper, pdfEnd: lower };
  const drawn = generateCloudEvents({ ...deepClone(base), pitch: pd, glide: { ...base.glide, slopeSpread: 0 } });
  let low = 0;
  for (let i = 0; i < drawn.n; i++) { if (drawn.p0[i] < 60 - 0.1) low++; if (drawn.p0[i] > 72 + 1e-6) low += 1e6; }
  a.ok(drawn.n > 500 && low === 0, 'drawn distribution: every grain in the upper half of the band');
  a.ok(drawn.n === plain.n && drawn.t0[30] === plain.t0[30], 'the pitch law does not move the times');
  const morph = generateCloudEvents({ ...deepClone(base), pitch: { ...pd, pdfMorph: true }, glide: { ...base.glide, slopeSpread: 0 } });
  const share = (ev, t0, t1) => { let up = 0; let n = 0; for (let i = 0; i < ev.n; i++) if (ev.t0[i] >= t0 && ev.t0[i] < t1) { n++; if (ev.p0[i] > 60) up++; } return up / Math.max(1, n); };
  a.ok(share(morph, 0, 6) > 0.85 && share(morph, 54, 60) < 0.15, `morph: upper half at the start (${share(morph, 0, 6).toFixed(2)}), lower half at the end (${share(morph, 54, 60).toFixed(2)})`);
  a.near(share(morph, 27, 33), 0.5, 0.15, 'half and half in the middle');
  // tendency mask: every grain starts and ends between the two lines / 경향 마스크
  const lo = (tn) => 50 - 10 * tn;
  const hi = (tn) => 60 + 30 * tn;
  for (const dist of ['uniform', 'gauss', 'brownian', 'custom', 'levy']) {
    const mk = generateCloudEvents({ ...deepClone(base), pitch: { ...base.pitch, dist, mask: { enabled: true, lo: makeCurve(50, 40), hi: makeCurve(60, 90) } } });
    let out = 0;
    let top = 0;
    for (let i = 0; i < mk.n; i++) {
      const a0 = mk.t0[i] / 60;
      const a1 = (mk.t0[i] + mk.dur[i]) / 60;
      if (mk.p0[i] < lo(a0) - 0.02 || mk.p0[i] > hi(a0) + 0.02 || mk.p1[i] < lo(a1) - 0.02 || mk.p1[i] > hi(a1) + 0.02) out++;
      if (mk.t0[i] > 50 && mk.p0[i] > 75) top++;
    }
    a.ok(mk.n > 500 && out === 0, `mask, ${dist}: ${mk.n} grains, all between the lines`);
    if (dist === 'uniform') a.ok(top > 20, 'the mask opens: grains high up near the end');
  }
  const bd = E.cloudBandAt({ ...deepClone(base), pitch: { ...base.pitch, mask: { enabled: true, lo: makeCurve(50, 40), hi: makeCurve(60, 90) } } }, 0.5);
  a.ok(bd.mask && Math.abs(bd.lo - 45) < 1e-6 && Math.abs(bd.hi - 75) < 1e-6 && Math.abs(bd.c - 60) < 1e-6 && Math.abs(bd.w - 15) < 1e-6, 'band of the mask at the middle of the piece');
  const off = generateCloudEvents({ ...deepClone(base), pitch: { ...base.pitch, mask: { enabled: false, lo: makeCurve(50, 40), hi: makeCurve(60, 90) } } });
  a.ok(sameArrays(off, plain), 'mask off = the cloud of before');
  // 1/f and OU: inside the band, with memory / 1/f · OU: 띠 안, 기억 있음
  const ac1 = (ev) => { let m = 0; for (let i = 0; i < ev.n; i++) m += ev.p0[i]; m /= ev.n; let num = 0; let den = 0; for (let i = 0; i < ev.n; i++) { den += (ev.p0[i] - m) ** 2; if (i) num += (ev.p0[i] - m) * (ev.p0[i - 1] - m); } return num / den; };
  const wide = { ...base.pitch, center: makeCurve(60), width: makeCurve(12), min: 12, max: 120 };
  const white = generateCloudEvents({ ...deepClone(base), pitch: { ...wide, dist: 'uniform' } });
  const pink = generateCloudEvents({ ...deepClone(base), pitch: { ...wide, dist: 'pink' } });
  const ouLoose = generateCloudEvents({ ...deepClone(base), pitch: { ...wide, dist: 'ou', ouPull: 0.02, ouStep: 0.6 } });
  const ouTight = generateCloudEvents({ ...deepClone(base), pitch: { ...wide, dist: 'ou', ouPull: 0.6, ouStep: 0.6 } });
  const inside = (ev) => { for (let i = 0; i < ev.n; i++) if (ev.p0[i] < 48 - 1e-6 || ev.p0[i] > 72 + 1e-6) return false; return true; };
  a.ok(inside(pink) && inside(ouLoose) && inside(ouTight), '1/f and OU stay inside centre ± width');
  a.ok(Math.abs(ac1(white)) < 0.1 && ac1(pink) > 0.3 && ac1(pink) < 0.97, `1/f: between no memory (${ac1(white).toFixed(2)}) and a walk — lag-1 correlation ${ac1(pink).toFixed(2)}`);
  const rms = (ev) => { let s = 0; for (let i = 0; i < ev.n; i++) s += (ev.p0[i] - 60) ** 2; return Math.sqrt(s / ev.n); };
  a.ok(ac1(ouLoose) > 0.9 && rms(ouTight) < 0.5 * rms(ouLoose), `OU: a stronger pull keeps the walk nearer the centre (RMS ${rms(ouTight).toFixed(2)} vs ${rms(ouLoose).toFixed(2)} st)`);
  // grain path / 그레인 궤적
  a.ok(E.grainShapeTable(makeCurve(0, 1, 'custom')) === null, 'a straight path is no path');
  const arc = generateCloudEvents({ ...deepClone(base), glide: { ...base.glide, slopeMean: 6, slopeSpread: 0, shapeOn: true, shape: makeCurve(0, 1, 'custom', { customPoints: tentPoints(0, 1, 0) }) } });
  a.ok(arc.shapeIx && arc.shapes.length === 1 && sameArrays(arc, plain) === false && arc.n === plain.n, 'path on: a table, the same grains');
  let worst = 0;
  for (let i = 0; i < arc.n; i += 7) worst = Math.max(worst, Math.abs(E.eventMidiU(arc, i, 0) - arc.p0[i]), Math.abs(E.eventMidiU(arc, i, 1) - arc.p0[i]), Math.abs(E.eventMidiU(arc, i, 0.5) - arc.p1[i]));
  a.near(worst, 0, 1e-4, 'there and back: the grain leaves its pitch, reaches the end pitch half-way and returns');
  a.equal(E.eventPitchPoints(arc, 0).length, 17, 'a drawn path gets 17 points');
  a.ok(E.eventBent(arc, 0) && !E.eventBent(plain, 0), 'bent only with a path');
  const sShape = E.grainShapeTable(makeCurve(0, 1, 'custom', { customPoints: [{ x: 0, y: 0.2, handles: [] }, { x: 0.5, y: 0.3, handles: [] }, { x: 1, y: 0.7, handles: [] }] }));
  a.ok(Math.abs(sShape[0]) < 1e-6 && Math.abs(sShape[sShape.length - 1] - 1) < 1e-6 && Math.abs(sShape[32] - 0.2) < 1e-3, 'a path is read from its own first value to its last');
  // drawn envelope / 그린 엔벌로프
  const envDoc = { ...deepClone(base), gain: { ...base.gain, envelope: 'curve', attack: 0.02, envCurve: makeCurve(0, 1, 'custom', { customPoints: tentPoints(0.2, 1, 0.4) }) } };
  const envEv = generateCloudEvents(envDoc);
  a.ok(envEv.envTable && envEv.envelope === 'curve', 'drawn envelope: a table on the event list');
  const c = envelopeCurve('curve', 1, 0.02, 201, null, envEv.envTable);
  a.ok(c[0] === 0 && c[200] === 0 && Math.abs(c[100] - 1) < 1e-3 && Math.abs(c[20] - 0.36) < 0.02, 'the drawn shape, 0 at both ends');
  a.ok(sameArrays(envEv, plain), 'the envelope moves no grain');
  // exact grain times: new documents; a document from before 0.140 keeps its time grid / 정확한 그레인 시각
  a.equal(plain.stats.timeGrid, 0, 'a new cloud has exact grain times');
  const oldDoc = deepClone(base);
  delete oldDoc.pitch.mask;
  delete oldDoc.timing;
  const legacy = generateCloudEvents(oldDoc);
  a.near(legacy.stats.timeGrid, 60 / 2047, 1e-9, 'a document from before 0.140 keeps the grid of length / 2047');
  let offGrid = 0;
  for (let i = 0; i < legacy.n; i++) { const q = legacy.t0[i] / (60 / 2047); if (Math.abs(q - Math.round(q)) > 0.05) offGrid++; } // (a Float32 time may round to just before its line / Float32 반올림)
  a.equal(offGrid, 0, 'there every grain starts just after a grid line');
  a.ok(legacy.n === plain.n && legacy.p0[40] === plain.p0[40] && Math.abs(legacy.t0[40] - plain.t0[40]) < 60 / 2047, 'the same grains, each less than one grid step away');
  a.equal(generateCloudEvents({ ...deepClone(oldDoc), timing: { shape: 4 } }).stats.timeGrid, 0, 'a regularity other than 1 uses exact times');
  a.ok(E.normalizeCloudParams(E.normalizeCloudParams(oldDoc)).timing.exact === false, 'the old document stays as it was after it has been saved again');
  // presets and modules / 프리셋 · 모듈
  for (const id of ['tendencyWedge', 'drawnBands', 'pulseDissolve', 'pinkArcs', 'ouSwell']) {
    const ev = generateCloudEvents(buildPresetParams(id, createDefaultCloudParams()));
    a.ok(ev.n > 50, `preset ${id}: ${ev.n} grains`);
  }
  const two = { ...deepClone(base), modules: sanitizeModules([{ lo: 0, hi: 0.5, own: { glide: { ...base.glide, shapeOn: true, shape: makeCurve(0, 1, 'custom', { customPoints: tentPoints(0, 1, 0) }) } } }, { lo: 0.5, hi: 1, own: {} }]) };
  const merged = moduleEvents(two);
  let bent = 0;
  let straight = 0;
  for (let i = 0; i < merged.n; i++) (merged.shapeIx[i] ? bent++ : straight++);
  a.ok(bent > 20 && straight > 20 && merged.shapes.length === 1, `modules: one module's grains take the path (${bent}), the other's stay straight (${straight})`);
}, { group: 'studio' });

registerSelfCheck('Cloud: third axis — the default changes nothing, timbre / space / 3-D cloud read z, Doppler bends the pitch', async (a) => {
  const { generateCloudEvents, createDefaultCloudParams: mk, eventMidiU, eventSpaceU, eventDopplerU, eventPitchPoints, makeCurve, SOUND_SPEED, cloudEventsToVoices: toVoices } = await import('./cloud/cloud-engine.js');
  const base = { ...mk(), length: 8, seed: 7 };
  const e0 = generateCloudEvents(base);
  a.ok(e0.n > 50 && e0.third === 'timbre' && !e0.spatial && !e0.shelf && e0.doppler === 0, 'default: timbre mode, nothing to render differently');
  a.ok(e0.z.every((z) => Math.abs(z - 0.5) < 1e-7), 'default: every grain has the studio timbre (z = ½)');
  const same = (x, y) => x.n === y.n && x.t0.every((v, i) => v === y.t0[i]) && x.p0.every((v, i) => v === y.p0[i]) && x.p1.every((v, i) => v === y.p1[i]) && x.pan.every((v, i) => v === y.pan[i]);
  const tim = generateCloudEvents({ ...base, third: { ...base.third, width: makeCurve(1), dist: 'uniform' } });
  a.ok(same(e0, tim), 'the third axis has its own random stream: times, pitches and pan do not move');
  a.ok(tim.shelf && Math.min(...tim.z) < 0.2 && Math.max(...tim.z) > 0.8, 'timbre: z spreads over 0 … 1 and the shelf is used');
  const sp = generateCloudEvents({ ...base, third: { ...base.third, mode: 'space', width: makeCurve(1), dist: 'uniform', azRange: 180, distance: 4, distSpread: 0 } });
  a.ok(same(e0, sp) && sp.spatial && sp.doppler === 0, 'space: same cloud, placed around the listener, no Doppler');
  let worstD = 0;
  let left = 0;
  let right = 0;
  for (let i = 0; i < sp.n; i++) { const s = eventSpaceU(sp, i, 0.5); worstD = Math.max(worstD, Math.abs(s.gain - 0.25)); if (s.pan < -0.3) left++; if (s.pan > 0.3) right++; a.ok(eventMidiU(sp, i, 0.5) === sp.p0[i] + (sp.p1[i] - sp.p0[i]) * 0.5, 'space: pitch untouched'); if (i > 20) break; }
  a.near(worstD, 0, 1e-6, 'space: level = 1 / distance (4 m → 0.25)');
  for (let i = 0; i < sp.n; i++) { const s = eventSpaceU(sp, i, 0.5); if (s.pan < -0.3) left++; if (s.pan > 0.3) right++; }
  a.ok(left > 5 && right > 5, 'space: grains on both sides');
  const ph = generateCloudEvents({ ...base, third: { ...base.third, mode: 'physical', width: makeCurve(1), dist: 'uniform', room: 20, depth: 0, depthSpread: 0, speed: 20, doppler: 1 } });
  a.ok(same(e0, ph) && ph.spatial && ph.doppler === 1, '3-D cloud: same times and base pitches, Doppler on');
  // one hand-made particle flying past the listener: toward = sharp, away = flat / 다가오면 높게, 멀어지면 낮게
  const one = { n: 1, t0: [0], dur: [2], p0: [60], p1: [60], x0: [-20], y0: [1], vx: [20], vy: [0], doppler: 1, gain: [1] };
  const up = eventDopplerU(one, 0, 0);
  const down = eventDopplerU(one, 0, 1);
  a.near(up, 12 * Math.log2(SOUND_SPEED / (SOUND_SPEED - 20 * (20 / Math.hypot(20, 1)))), 1e-9, 'approaching at 20 m/s: +1.0 semitone');
  a.ok(up > 0.9 && down < -0.9 && Math.abs(eventDopplerU(one, 0, 0.5)) < 1e-9, 'sharp while it comes, 0 at the closest point, flat while it leaves');
  a.equal(eventPitchPoints(one, 0).length, 9, 'a bent line gets inner points');
  a.equal(eventPitchPoints(sp, 0).length, 2, 'a straight line keeps its two ends');
  // baked voices follow the bent lines / 굽힌 보이스가 휜 선을 따름
  const helpers = { createDefaultVoice: (i, o) => ({ id: `v${i}`, ...o }), startIndex: 0 };
  const { voices } = toVoices(ph, helpers, {});
  const { lane } = assignLanes(ph, {});
  let worst = 0;
  let tested = 0;
  for (let i = 0; i < ph.n; i += 2) {
    const name = `Cloud L${lane[i] + 1}`;
    const v = voices.find((x) => (x.name === name || x.name.startsWith(`${name}·`)) && ph.t0[i] >= x.startTime - 1e-5 && ph.t0[i] + ph.dur[i] <= x.startTime + x.duration + 1e-5);
    if (!v) continue;
    for (const u of [0.25, 0.5, 0.75]) { const sec = ph.t0[i] + u * ph.dur[i]; worst = Math.max(worst, Math.abs(voiceMidiAt(v, sec) - eventMidiAt(ph, i, sec))); }
    tested++;
  }
  a.ok(tested > 5 && worst < 0.05, `baked voices follow the Doppler-bent lines (${tested} grains, max err ${worst.toFixed(4)} st)`);
}, { group: 'studio' });
