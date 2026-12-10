/**
 * Flexatone — studios/glissando-studio.js
 * Layer 2 (studios): the Glissando Studio plugin (default studio) + registration.
 * 계층 2 (studios): 글리산도 스튜디오 플러그인(기본 스튜디오) 정의 및 등록.
 *
 * Glissando Studio edits voices directly through the shared voice editor panels
 * (usesVoiceEditor: true). On top of that it offers:
 *   - renderOverlay: dashed F₀ / F₁ guide lines for the active voice in piano-roll view
 *   - generateVoices: multi-voice presets (Converging Cluster, Staggered Canon, Mirror Pairs)
 * 공용 보이스 편집기를 사용하며, F₀/F₁ 가이드 오버레이와 다성부 프리셋 생성을 제공.
 *
 * Imports: core/*, studios/registry.js. Never ui/* or audio/*.
 */

import { getVoiceMidi, getVoiceEnd, setVoicePitch, ENGINE_IDS, appState, createDefaultVoice, createDefaultCurveConfig, createDefaultMorphNode, registerSelfCheck } from '../core/state.js';
import { slotEngineIds } from '../modules/engine-traits.js';
import { noteNameToMidi } from '../core/units.js';
import { roundTo } from '../core/math-utils.js';
import { GLISSANDO_LAYOUTS, layoutVoices, parseChord, leadVoices, varyVoices, perVoicePlan } from './glissando-layouts.js';
import { PER_VOICE_KEYS, normalizeLane, seedLane, resolvePerVoice } from './glissando-pervoice.js';
import { drawGlissandoAnalysis, intervalTrack, densityGrid, beatHz } from './glissando-overlay.js';
import { retrograde, invert, scaleTime, scaleInterval, alignVoices, snapToChord, nearestChordTone, interpolate, applyBindings, voiceMidiAtSec, groupSpan } from './glissando-transforms.js';
import { StudioRegistry, createStudioRegistry } from './registry.js';

export const GLISSANDO_PRESETS = GLISSANDO_LAYOUTS; // glissando-layouts.js: cluster, canon, mirror, fan, wedge, chords, ruled, harmonics, shepard, prolation

/** Engines offered by the generator (composite / hand-edited ones excluded). */
const GENERATOR_ENGINES = slotEngineIds('glissando.generator'); // shared list; no node / spline editor and no line picker here / 공용 목록

/**
 * Toolboxes whose settings the generator can stamp onto every new voice (☑ in the Generate panel).
 * The settings are read from the active voice as it is when Replace / Append is pressed.
 * Pitch & Timing copies the scale, f(t) / f′(t) and base gain only — F₀, F₁, start and duration
 * are what the preset lays out. / 생성기가 새 보이스에 그대로 적용할 수 있는 툴박스 (생성 직전의
 * 활성 보이스 설정). 음고·타이밍은 스케일·f/f′·기본 게인만 — F₀·F₁·시작·길이는 프리셋이 배치.
 */
const TOOLBOX_FIELDS = Object.freeze({
  engine: Object.keys(createDefaultCurveConfig()),
  pitch: ['logScale', 'audioTarget', 'baseGain'],
  timbre: ['timbreMode', 'timbre', 'timbreFunc', 'timbreSample', 'adsr'],
  gain: ['gainMode', 'gainUnit', 'dbTaper', 'dbMin', 'gainPoints', 'gainEngineObj'],
  tremolo: ['tremolo'],
});
export const GLISSANDO_TOOLBOXES = Object.freeze(Object.keys(TOOLBOX_FIELDS));

/** Copy the checked toolboxes' settings from `src` onto `voice` (pure). / 체크한 툴박스 설정 복사 */
export function applyToolboxSettings(voice, src, tools) {
  if (!src || !tools) return voice;
  for (const id of GLISSANDO_TOOLBOXES) {
    if (!tools[id]) continue;
    for (const k of TOOLBOX_FIELDS[id]) if (src[k] !== undefined) voice[k] = JSON.parse(JSON.stringify(src[k]));
  }
  // every voice owns its morph nodes / 모핑 노드 id는 보이스마다 고유
  for (const n of [...(voice.morphNodes || []), ...(voice.gainEngineObj?.morphNodes || [])]) n.id = createDefaultMorphNode().id;
  return voice;
}

const DEFAULT_PARAMS = Object.freeze({
  preset: 'cluster',
  voiceCount: 4,
  centerNote: 'C4',
  targetNote: 'G4',
  spread: 12,
  stagger: 0.5,
  duration: 4,
  engine: 'harmonic',
  startChord: 'C3 G3 E4 B4',
  endChord: 'D3 A3 F#4 C#5',
  ratio: 1.5,
  gradient: 0,
  jitter: 0,
  seed: 1,
  // Append places the new voices from the active voice's start ('voice') or from 0 s ('zero') / 추가 시 기준 시간
  appendAt: 'voice',
  // Advanced · per voice: { stagger?, interval?, duration?, level?, detune? } lanes (glissando-pervoice.js) / 고급 · 보이스별
  perVoice: Object.freeze({}),
  // analysis drawn on the monitor (ui/glissando-tools.js) / 모니터 위의 분석 표시
  show: Object.freeze({ interval: false, beats: false, density: false }),
  tools: Object.freeze({ engine: false, pitch: false, timbre: false, gain: false, tremolo: false }),
});

const clampNum = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** Resolve and clamp raw params (bad notes fall back to defaults). / 파라미터 정규화 */
export function resolveGlissandoParams(params = {}) {
  const p = { ...DEFAULT_PARAMS, ...params };
  return {
    preset: GLISSANDO_PRESETS.includes(p.preset) ? p.preset : DEFAULT_PARAMS.preset,
    voiceCount: Math.round(clampNum(p.voiceCount, 1, 32, DEFAULT_PARAMS.voiceCount)),
    center: noteNameToMidi(p.centerNote) ?? noteNameToMidi(DEFAULT_PARAMS.centerNote),
    target: noteNameToMidi(p.targetNote) ?? noteNameToMidi(DEFAULT_PARAMS.targetNote),
    spread: clampNum(p.spread, 0, 48, DEFAULT_PARAMS.spread),
    stagger: clampNum(p.stagger, -10, 10, DEFAULT_PARAMS.stagger), // negative = later voices enter first / 음수 = 뒤 보이스가 먼저
    duration: clampNum(p.duration, 0.05, 300, DEFAULT_PARAMS.duration),
    engine: GENERATOR_ENGINES.includes(p.engine) ? p.engine : DEFAULT_PARAMS.engine,
    startChord: parseChord(p.startChord),
    endChord: parseChord(p.endChord),
    ratio: clampNum(p.ratio, 1.01, 4, DEFAULT_PARAMS.ratio),
    gradient: clampNum(p.gradient, 0, 1, 0),
    jitter: clampNum(p.jitter, 0, 1, 0),
    seed: Math.round(clampNum(p.seed, 0, 999999, 1)),
    perVoice: resolvePerVoiceLanes(p.perVoice),
  };
}

/** Stored per-voice lanes → clean lanes (unknown targets dropped). / 저장된 보이스별 레인 정리 */
export function resolvePerVoiceLanes(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of PER_VOICE_KEYS) { const lane = normalizeLane(k, raw[k]); if (lane) out[k] = lane; }
  return out;
}

/**
 * Pitch/time layout for each preset (pure, testable). / 프리셋별 음고·시간 배치
 * @returns {Array<{ f0: number, f1: number, start: number }>} MIDI (fractional) and seconds
 */
export function layoutGlissandoPreset(r) {
  return layoutVoices({ startChord: [], endChord: [], ratio: 1.5, ...r });
}

/** Which generator settings a preset reads (the others are greyed out in the panel). / 프리셋이 읽는 설정 */
const USES = Object.freeze({
  spread: ['cluster', 'canon', 'mirror', 'fan', 'wedge', 'ruled', 'prolation'],
  stagger: ['canon', 'mirror', 'fan', 'wedge', 'chords', 'ruled', 'harmonics', 'prolation'],
  centerNote: GLISSANDO_LAYOUTS.filter((id) => id !== 'chords'),
  targetNote: GLISSANDO_LAYOUTS.filter((id) => id !== 'chords'),
  voiceCount: GLISSANDO_LAYOUTS.filter((id) => id !== 'chords'),
  startChord: ['chords'],
  endChord: ['chords'],
  ratio: ['prolation'],
});

/** Which layouts read each per-voice target (the panel dims the others). / 보이스별 대상을 읽는 배치 */
export const PER_VOICE_USES = Object.freeze({
  stagger: USES.stagger,
  interval: USES.spread,
  duration: GLISSANDO_LAYOUTS,
  level: GLISSANDO_LAYOUTS,
  detune: GLISSANDO_LAYOUTS,
});

/** @type {import('./registry.js').StudioPlugin} */
export const GlissandoStudio = {
  id: 'glissando',
  name: { en: 'Glissando Studio', ko: '글리산도 스튜디오' },
  description: {
    en: 'Edit continuous pitch & gain trajectories voice by voice.',
    ko: '보이스별 연속 음고·게인 궤적을 편집합니다.',
  },
  order: 0,
  status: 'ready',
  usesVoiceEditor: true,

  schema: [
    {
      key: 'preset',
      type: 'select',
      labelKey: 'glis.preset',
      options: GLISSANDO_PRESETS.map((id) => ({ value: id, labelKey: `glis.preset.${id}` })),
      default: DEFAULT_PARAMS.preset,
    },
    { key: 'voiceCount', type: 'range', labelKey: 'glis.voiceCount', min: 1, max: 32, step: 1, integer: true, default: DEFAULT_PARAMS.voiceCount, showFor: USES.voiceCount },
    { key: 'centerNote', type: 'note', labelKey: 'glis.centerNote', default: DEFAULT_PARAMS.centerNote, showFor: USES.centerNote },
    { key: 'targetNote', type: 'note', labelKey: 'glis.targetNote', default: DEFAULT_PARAMS.targetNote, showFor: USES.targetNote },
    { key: 'spread', type: 'range', labelKey: 'glis.spread', min: 0, max: 48, step: 0.5, default: DEFAULT_PARAMS.spread, showFor: USES.spread },
    { key: 'stagger', type: 'range', labelKey: 'glis.stagger', min: -10, max: 10, step: 0.05, default: DEFAULT_PARAMS.stagger, showFor: USES.stagger },
    { key: 'duration', type: 'range', labelKey: 'glis.duration', min: 0.05, max: 300, step: 0.05, default: DEFAULT_PARAMS.duration },
    { key: 'startChord', type: 'text', labelKey: 'glis.startChord', default: DEFAULT_PARAMS.startChord, showFor: USES.startChord },
    { key: 'endChord', type: 'text', labelKey: 'glis.endChord', default: DEFAULT_PARAMS.endChord, showFor: USES.endChord },
    { key: 'ratio', type: 'range', labelKey: 'glis.ratio', min: 1.01, max: 4, step: 0.01, default: DEFAULT_PARAMS.ratio, showFor: USES.ratio },
    // variation: voices are not identical copies / 변주: 보이스가 똑같은 복사본이 되지 않게
    { key: 'gradient', type: 'range', labelKey: 'glis.gradient', min: 0, max: 1, step: 0.01, default: DEFAULT_PARAMS.gradient },
    { key: 'jitter', type: 'range', labelKey: 'glis.jitter', min: 0, max: 1, step: 0.01, default: DEFAULT_PARAMS.jitter },
    { key: 'seed', type: 'range', labelKey: 'glis.seed', min: 0, max: 999, step: 1, integer: true, default: DEFAULT_PARAMS.seed },
    {
      key: 'appendAt',
      type: 'select',
      labelKey: 'glis.appendAt',
      options: [{ value: 'voice', labelKey: 'glis.appendAt.voice' }, { value: 'zero', labelKey: 'glis.appendAt.zero' }],
      default: DEFAULT_PARAMS.appendAt,
    },
    {
      key: 'engine',
      type: 'select',
      labelKey: 'glis.engine',
      options: GENERATOR_ENGINES.map((id) => ({ value: id, labelKey: `engineName.${id}` })),
      default: DEFAULT_PARAMS.engine,
    },
  ],

  /** ☑ list in the Generate panel (ui/panels.js): params.tools[key]. / 생성 패널의 툴박스 체크 목록 */
  toolboxes: [
    { key: 'engine', labelKey: 'engine.title' },
    { key: 'pitch', labelKey: 'glis.tool.pitch' },
    { key: 'timbre', labelKey: 'timbre.title' },
    { key: 'gain', labelKey: 'glis.tool.gain' },
    { key: 'tremolo', labelKey: 'trem.title' },
  ],

  defaultParams: () => ({ ...DEFAULT_PARAMS, tools: { ...DEFAULT_PARAMS.tools }, show: { ...DEFAULT_PARAMS.show }, perVoice: {} }),

  /**
   * Dashed F₀ / F₁ guides across the active voice's time span (piano-roll view only).
   * 활성 보이스 구간에 F₀/F₁ 점선 가이드 (피아노롤 보기에서만).
   */
  renderOverlay(ctx, view, params, state) {
    drawGlissandoAnalysis(ctx, view, params?.show, state); // interval / beats / density (glissando-overlay.js)
    if (!view || view.viewMode !== 'piano' || typeof view.timeToX !== 'function' || typeof view.midiToY !== 'function') return;
    const v = state?.voices?.find((x) => x.id === state.activeVoiceId);
    if (!v) return;
    const x0 = view.timeToX(v.startTime);
    const x1 = view.timeToX(getVoiceEnd(v));
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = v.color || '#38bdf8';
    for (const side of ['f0', 'f1']) {
      const y = view.midiToY(getVoiceMidi(v, side));
      if (!Number.isFinite(y)) continue;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  },

  /** Build preset voices; the registry normalises them. / 프리셋 보이스 생성 */
  generateVoices(params, helpers) {
    const r = resolveGlissandoParams(params);
    const base = helpers.startIndex ?? 0; // append mode continues numbering & colors / 추가 시 번호·색상 이어서
    const voices = layoutVoices(r).map((o, i) => {
      const v = helpers.createDefaultVoice(base + i, {
        name: `Voice ${base + i + 1}`,
        startTime: o.start,
        duration: o.dur ?? r.duration,
        engine: r.engine,
        lastNonCustomEngine: r.engine,
        f0Hz: helpers.midiToFreq(o.f0),
        f1Hz: helpers.midiToFreq(o.f1),
        f0Fine: 0,
        f1Fine: 0,
      });
      // ☑ toolboxes: the source voice's settings, as they were when Generate was pressed
      // (params.toolSource, handed over by the Generate panel) / 체크한 툴박스 설정 적용
      applyToolboxSettings(v, params?.toolSource, params?.tools);
      if (o.fade !== undefined) v.baseGain = Math.round(v.baseGain * (0.2 + 0.8 * o.fade) * 1000) / 1000; // Shepard: quiet edge layers / 가장자리 층은 조용히
      if (o.gainDb) v.baseGain = Math.round(v.baseGain * 10 ** (o.gainDb / 20) * 10000) / 10000; // per-voice level / 보이스별 레벨
      return v;
    });
    // per-voice variation, after the toolboxes (it varies the engine the voices really have) / 보이스별 변주
    const out = varyVoices(voices, r, { setEndPitch: (v, d) => setVoicePitch(v, 'f1', { midi: getVoiceMidi(v, 'f1') + d }) });
    // params.timeOrigin (Append from the active voice, ui/panels.js): the layout starts there, not at 0 s
    // 추가 시 기준 시간: 배치가 0초가 아니라 이 시점에서 시작
    const t0 = Number(params?.timeOrigin);
    if (Number.isFinite(t0) && t0 > 0) for (const v of out) v.startTime = Math.round((v.startTime + t0) * 1e6) / 1e6;
    return out;
  },
};

// Register with the app-wide registry (idempotent across hot reloads).
// 전역 레지스트리에 등록 (중복 등록 방지).
if (!StudioRegistry.has(GlissandoStudio.id)) StudioRegistry.register(GlissandoStudio);

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

registerSelfCheck('Glissando studio registered & schema valid', (a) => {
  a.ok(StudioRegistry.has('glissando'), 'registered');
  const tab = StudioRegistry.listTabs('en')[0];
  a.ok(tab.id === 'glissando' && tab.status === 'ready' && tab.label === 'Glissando Studio', 'first tab ready');
  for (const s of GlissandoStudio.schema) {
    a.ok(s.key in DEFAULT_PARAMS, `schema key ${s.key} has default`);
    a.equal(s.default, DEFAULT_PARAMS[s.key], `schema default ${s.key}`);
  }
  a.ok(GENERATOR_ENGINES.length === ENGINE_IDS.length - 3, 'generator engines (all but morph / custom / line)');
}, { group: 'studio' });

registerSelfCheck('Glissando presets layout & generated voices', (a) => {
  const base = resolveGlissandoParams({ voiceCount: 3, centerNote: 'C4', targetNote: 'G4', spread: 12, stagger: 1 });
  const cluster = layoutGlissandoPreset({ ...base, preset: 'cluster' });
  a.equal(cluster.map((o) => o.f0).join(), '54,60,66', 'cluster starts');
  a.ok(cluster.every((o) => o.f1 === 67 && o.start === 0), 'cluster converges');
  const canon = layoutGlissandoPreset({ ...base, preset: 'canon' });
  a.equal(canon.map((o) => o.start).join(), '0,1,2', 'canon stagger');
  a.equal(layoutGlissandoPreset({ ...base, preset: 'canon', stagger: -1 }).map((o) => o.start).join(), '2,1,0', 'negative stagger: last voice first, earliest at 0');
  a.equal(resolveGlissandoParams({ stagger: -20 }).stagger, -10, 'stagger clamped to −10');
  a.equal(canon[2].f1 - canon[2].f0, 7, 'canon keeps contour');
  const mirror = layoutGlissandoPreset({ ...base, preset: 'mirror', voiceCount: 4 });
  a.equal(mirror.length, 4);
  a.equal(mirror[1].f1, 53, 'mirror reflects target around center');
  a.equal(layoutGlissandoPreset({ ...base, preset: 'mirror', voiceCount: 3 }).length, 3, 'odd mirror count');
  a.equal(resolveGlissandoParams({ centerNote: 'zz', voiceCount: 99, engine: 'morph' }).center, 60, 'bad note → default');
  a.equal(resolveGlissandoParams({ voiceCount: 99 }).voiceCount, 32, 'count clamped');
  a.equal(resolveGlissandoParams({ engine: 'morph' }).engine, 'harmonic', 'morph not offered');

  const reg = createStudioRegistry({ state: { ...appState, voices: [createDefaultVoice(0)], studioParams: {} } });
  reg.register(GlissandoStudio);
  const voices = reg.generateVoices('glissando', { preset: 'canon', voiceCount: 5, engine: 'bounce', duration: 3 });
  // Append from the active voice: timeOrigin shifts the whole layout / 추가 기준 시간
  const shifted = reg.generateVoices('glissando', { preset: 'canon', voiceCount: 3, duration: 3, stagger: 1, timeOrigin: 2.5 }, { mode: 'append' });
  a.equal(shifted.map((v) => v.startTime).join(), '2.5,3.5,4.5', 'timeOrigin offsets starts');
  a.equal(voices.length, 5);
  a.ok(voices.every((v) => v.engine === 'bounce' && v.duration === 3), 'engine & duration applied');
  a.near(getVoiceMidi(voices[0], 'f1') - getVoiceMidi(voices[0], 'f0'), 7, 1e-9, 'interval preserved');
  a.equal(new Set(voices.map((v) => v.id)).size, 5, 'unique ids');

  // ☑ toolboxes: checked ones take the source voice's settings, the rest keep the generator's
  const src = createDefaultVoice(0, { engine: 'chirp', chirpA: 0.3, baseGain: 0.4, logScale: false, gainMode: 'engine' });
  src.timbre.saw = 0.9;
  src.tremolo.on = true;
  const stamped = reg.generateVoices('glissando', { preset: 'canon', voiceCount: 3, engine: 'bounce', duration: 3, toolSource: src, tools: { engine: true, timbre: true, tremolo: true } });
  a.ok(stamped.every((v) => v.engine === 'chirp' && v.chirpA === 0.3), 'Curve Engine copied (replaces the generator engine)');
  a.ok(stamped.every((v) => v.timbre.saw === 0.9 && v.tremolo.on === true), 'timbre & tremolo copied');
  a.ok(stamped.every((v) => v.baseGain === 0.85 && v.logScale === true && v.gainMode === 'points'), 'unchecked toolboxes untouched');
  a.ok(stamped.every((v) => v.duration === 3 && v.id !== src.id), 'layout stays the preset\'s');
  a.equal(new Set(stamped.flatMap((v) => v.morphNodes.map((n) => n.id))).size, stamped.length * src.morphNodes.length, 'morph node ids unique');
  a.ok(reg.generateVoices('glissando', { toolSource: src, tools: {} }).every((v) => v.engine === 'harmonic'), 'nothing checked → nothing copied');
}, { group: 'studio' });

registerSelfCheck('Glissando overlay draws only in piano view', (a) => {
  const ops = [];
  const ctx = new Proxy({}, {
    get: (_, k) => (k === 'setLineDash' || k === 'beginPath' || k === 'moveTo' || k === 'lineTo' || k === 'stroke' || k === 'save' || k === 'restore'
      ? (...args) => ops.push(k + (k === 'moveTo' || k === 'lineTo' ? `(${args.map((n) => Math.round(n)).join(',')})` : ''))
      : undefined),
    set: () => true,
  });
  const v = createDefaultVoice(0, { startTime: 1, duration: 2 });
  const state = { voices: [v], activeVoiceId: v.id };
  const view = { viewMode: 'piano', timeToX: (s) => s * 100, midiToY: (m) => 1000 - m * 10 };
  GlissandoStudio.renderOverlay(ctx, view, {}, state);
  a.equal(ops.filter((o) => o === 'stroke').length, 2, 'two guides');
  a.ok(ops.includes('moveTo(100,520)') && ops.includes('lineTo(300,280)'), 'F0 at 48, F1 at 72 across 1–3 s');
  ops.length = 0;
  GlissandoStudio.renderOverlay(ctx, { ...view, viewMode: 'norm' }, {}, state);
  a.equal(ops.length, 0, 'no drawing in norm view');
}, { group: 'studio' });

registerSelfCheck('Glissando layouts: fan, wedge, chords, ruled, harmonics, Shepard, prolation; variation is seeded', (a) => {
  const base = resolveGlissandoParams({ voiceCount: 5, centerNote: 'C4', targetNote: 'G4', spread: 12, stagger: 0, duration: 4 });
  const L = (preset, over = {}) => layoutVoices({ ...base, preset, ...over });
  const fan = L('fan');
  a.ok(fan.every((o) => o.f0 === 60) && fan[0].f1 === 61 && fan[4].f1 === 73, 'fan: one pitch opens to target ± spread/2');
  const open = L('wedge', { spread: 0 });
  a.ok(open.every((o) => o.f0 === 60) && open[0].f1 === 53 && open[4].f1 === 67 && open[2].f1 === 60, 'wedge opening: outer voices move apart, the middle stays');
  const close = L('wedge', { spread: 0, target: 53 });
  a.ok(close[0].f0 === 53 && close[4].f0 === 67 && close.every((o) => o.f1 === 60), 'wedge closing: they come in');
  a.equal(parseChord('C3, E3 zz G3;B3').join(), '48,52,55,59', 'chord text (unknown names skipped)');
  a.equal(JSON.stringify(leadVoices([48, 55, 64], [50, 57, 66])), '[[48,50],[55,57],[64,66]]', 'equal chords: low to low, high to high');
  const lead = leadVoices([60], [55, 62, 67, 72]);
  a.equal(lead.length, 4, 'one tone opens to four');
  a.equal(lead.map((p) => p[1]).join(), '55,62,67,72', 'every tone of the larger chord is reached');
  const ch = L('chords', { startChord: [48, 55, 64], endChord: [50, 57, 66] });
  a.ok(ch.length === 3 && ch[1].f0 === 55 && ch[1].f1 === 57, 'chords → voices');
  const ruled = L('ruled');
  a.ok(ruled.every((o) => o.f0 === 60), 'ruled: every line leaves the same pitch');
  a.ok(ruled.every((o, i) => i === 0 || o.start > ruled[i - 1].start), 'ruled: one after another');
  a.ok(ruled.every((o) => Math.abs(o.start + o.dur - 4) < 1e-9), 'ruled: they all end together');
  a.ok(ruled.every((o, i) => i === 0 || o.f1 > ruled[i - 1].f1), 'ruled: the last to leave ends highest');
  // neighbours cross, and each pair at a different time: that is what draws the curve / 이웃끼리 서로 다른 시각에 교차
  const crossAt = (p, q) => { const sp = (p.f1 - p.f0) / p.dur; const sq = (q.f1 - q.f0) / q.dur; return (sp * p.start - sq * q.start) / (sp - sq); };
  const xs = [0, 1, 2, 3].map((i) => crossAt(ruled[i], ruled[i + 1]));
  a.ok(xs.every((x, i) => x > ruled[i + 1].start && x < 4), `ruled: each line overtakes the one before it while both sound (${xs.map((x) => x.toFixed(2)).join(', ')})`);
  a.ok(xs.every((x, i) => i === 0 || x > xs[i - 1] + 1e-6), 'ruled: the crossings move along, drawing the curve');
  const hm = L('harmonics', { voiceCount: 4, center: 36, target: 38 });
  a.near(hm[1].f0 - hm[0].f0, 12, 1e-9, '2nd partial an octave up');
  a.near(hm[2].f0 - hm[0].f0, 12 * Math.log2(3), 1e-9, '3rd partial a twelfth up');
  a.ok(hm.every((o) => Math.abs(o.f1 - o.f0 - 2) < 1e-9), 'the whole spectrum moves together');
  const sh = L('shepard');
  a.ok(sh.every((o, i) => i === 0 || Math.abs(o.f0 - sh[i - 1].f0 - 12) < 1e-9), 'Shepard: layers an octave apart');
  a.ok(sh[2].fade > 0.99 && sh[0].fade < 0.2 && Math.abs(sh[0].fade - sh[4].fade) < 1e-9, 'Shepard: loud in the middle, quiet at both edges');
  const pr = L('prolation', { voiceCount: 3, ratio: 2 });
  a.equal(pr.map((o) => o.dur).join(), '4,8,16', 'prolation: lengths 1 : 2 : 4');
  for (const id of GLISSANDO_PRESETS) a.ok(L(id).every((o) => Number.isFinite(o.f0) && Number.isFinite(o.f1) && o.f0 >= 0 && o.f1 <= 127), `${id}: finite, in range`);
  // every schema key that is hidden for some preset is used by at least one / 숨김 규칙 점검
  for (const s of GlissandoStudio.schema) if (s.showFor) a.ok(s.showFor.length > 0 && s.showFor.every((id) => GLISSANDO_PRESETS.includes(id)), `showFor ${s.key}`);

  const reg = createStudioRegistry({ state: { ...appState, voices: [createDefaultVoice(0)], studioParams: {} } });
  reg.register(GlissandoStudio);
  const gen = (over) => reg.generateVoices('glissando', { preset: 'canon', voiceCount: 6, engine: 'damped', duration: 4, stagger: 1, ...over });
  const plain = gen({});
  a.ok(plain.every((v) => v.dampN === plain[0].dampN && v.duration === 4), 'no variation: identical curve settings');
  const grad = gen({ gradient: 1 });
  a.ok(grad[0].dampN === plain[0].dampN && grad[5].dampN > grad[0].dampN && grad.every((v, i) => i === 0 || v.dampN >= grad[i - 1].dampN), 'gradient: the first voice is unchanged, then step by step');
  const j1 = gen({ jitter: 0.6, seed: 4 });
  const j2 = gen({ jitter: 0.6, seed: 4 });
  const j3 = gen({ jitter: 0.6, seed: 5 });
  a.equal(j1.map((v) => v.duration).join(), j2.map((v) => v.duration).join(), 'same seed, same result');
  a.ok(j1.map((v) => v.duration).join() !== j3.map((v) => v.duration).join(), 'another seed, another result');
  a.ok(j1.some((v) => v.duration !== 4) && j1.every((v) => v.startTime >= 0 && v.duration > 0), 'jitter moves start and length, keeps them valid');
  const shep = reg.generateVoices('glissando', { preset: 'shepard', voiceCount: 5, duration: 4 });
  a.ok(shep[2].baseGain > shep[0].baseGain * 2, 'Shepard voices: edge layers are quieter');
}, { group: 'studio' });

// pitches are stored as Hz rounded to 4 decimals, so comparisons allow 1e-4 semitone / 음고는 소수 4자리 Hz로 저장
registerSelfCheck('Glissando transforms: retrograde, inversion, scaling, fill between, align, snap', (a) => {
  const mk = (i, f0, f1, start, dur, over = {}) => createDefaultVoice(i, { f0Hz: 440 * 2 ** ((f0 - 69) / 12), f1Hz: 440 * 2 ** ((f1 - 69) / 12), f0Fine: 0, f1Fine: 0, startTime: start, duration: dur, engine: 'expo', expK: 4, ...over });
  const A = mk(0, 60, 72, 0, 4);
  const B = mk(1, 64, 67, 2, 6);
  const before = (v, sec) => voiceMidiAtSec(v, sec);
  const pA = [0.5, 1.7, 3.2].map((s) => before(A, s));
  const pB = [2.5, 5, 7.4].map((s) => before(B, s));
  const span = groupSpan([A, B]);
  a.equal(`${span.t0},${span.t1}`, '0,8', 'group span');
  retrograde([A, B]);
  // pitch at t becomes the pitch at (t0 + t1 − t) / 시각 t의 음고 = 이전의 (t0 + t1 − t)의 음고
  [0.5, 1.7, 3.2].forEach((s, i) => a.near(before(A, 8 - s), pA[i], 1e-4, `retrograde A at ${s}`));
  [2.5, 5, 7.4].forEach((s, i) => a.near(before(B, 8 - s), pB[i], 1e-4, `retrograde B at ${s}`));
  a.near(A.startTime, 4, 1e-9, 'the first voice now enters last');
  retrograde([A, B]);
  [0.5, 1.7, 3.2].forEach((s, i) => a.near(before(A, s), pA[i], 1e-4, 'twice = as before'));
  invert([A, B], 66);
  a.near(getVoiceMidi(A, 'f0'), 72, 1e-4, 'inversion mirrors the start');
  a.near(getVoiceMidi(A, 'f1'), 60, 1e-4, 'and the end');
  a.near(before(A, 1.7), 132 - pA[1], 1e-4, 'every point of the line is mirrored');
  invert([A, B], 66);
  scaleTime([A, B], 2);
  a.ok(A.startTime === 0 && A.duration === 8 && B.startTime === 4 && B.duration === 12, 'time × 2 from the first start');
  scaleTime([A, B], 0.5);
  scaleInterval([A, B], 2, 60);
  a.near(getVoiceMidi(B, 'f0'), 68, 1e-4, 'intervals × 2 around the axis');
  scaleInterval([A, B], 0.5, 60);
  const mid = interpolate(A, B, 3);
  a.equal(mid.length, 3, 'three voices in between');
  a.near(getVoiceMidi(mid[1], 'f0'), 62, 1e-4, 'the middle one starts halfway in pitch');
  a.near(mid[1].startTime, 1, 1e-9, 'and halfway in time');
  a.near(mid[0].duration, 4.5, 1e-9, 'lengths in equal steps');
  a.equal(new Set([A.id, B.id, ...mid.map((v) => v.id)]).size, 5, 'new ids');
  const C = mk(2, 60, 72, 0, 4, { engine: 'damped', dampN: 2 });
  const D = mk(3, 60, 72, 0, 4, { engine: 'damped', dampN: 10 });
  a.equal(interpolate(C, D, 3).map((v) => v.dampN).join(), '4,6,8', 'the same engine: its settings go in steps too');
  const E = mk(4, 50, 55, 1, 2);
  alignVoices([A, E], A, 'end');
  a.near(E.startTime + E.duration, A.startTime + A.duration, 1e-9, 'align ends (length kept)');
  a.equal(E.duration, 2, 'length kept');
  alignVoices([A, E], A, 'endPitch');
  a.near(getVoiceMidi(E, 'f1'), getVoiceMidi(A, 'f1'), 1e-4, 'align end pitch');
  a.equal(nearestChordTone(61.2, [60, 64, 67]), 60, 'nearest chord tone');
  a.equal(nearestChordTone(70.4, [60, 64, 67]), 72, 'in any octave');
  const F = mk(5, 61.3, 70.2, 0, 3);
  snapToChord([F], [60, 64, 67], ['f1']);
  a.near(getVoiceMidi(F, 'f1'), 72, 1e-4, 'snap the end only');
  a.near(getVoiceMidi(F, 'f0'), 61.3, 1e-3, 'the start is untouched');
}, { group: 'studio' });

registerSelfCheck('Glissando bindings: parallel, follows on, meet; loops and missing sources are dropped', (a) => {
  const mk = (i, f0, f1, start, dur, over = {}) => createDefaultVoice(i, { f0Hz: 440 * 2 ** ((f0 - 69) / 12), f1Hz: 440 * 2 ** ((f1 - 69) / 12), f0Fine: 0, f1Fine: 0, startTime: start, duration: dur, engine: 'harmonic', ...over });
  const src = mk(0, 60, 67, 1, 4, { engine: 'bounce', bounceN: 3 });
  const par = mk(1, 50, 50, 0, 1);
  par.bind = { type: 'parallel', to: src.id, interval: 7 };
  const next = mk(2, 40, 45, 0, 2);
  next.bind = { type: 'chain', to: par.id };
  const voices = [next, par, src]; // order in the list does not matter / 목록 순서는 무관
  a.equal(applyBindings(voices).sort().join(), [next.id, par.id].sort().join(), 'both bound voices are rewritten');
  a.ok(par.engine === 'bounce' && par.bounceN === 3 && par.startTime === 1 && par.duration === 4, 'parallel: same shape, same time');
  for (const s of [1.3, 2.9, 4.6]) a.near(voiceMidiAtSec(par, s) - voiceMidiAtSec(src, s), 7, 1e-4, `a fifth above at ${s}`);
  a.near(next.startTime, 5, 1e-9, 'follows on: starts when the other ends');
  a.near(getVoiceMidi(next, 'f0'), 74, 1e-4, 'and where it ends');
  a.near(getVoiceMidi(next, 'f1') - getVoiceMidi(next, 'f0'), 5, 1e-4, 'keeping its own interval');
  a.equal(applyBindings(voices).length, 0, 'a second pass changes nothing');
  src.duration = 6;
  setVoicePitch(src, 'f1', { midi: 70 });
  applyBindings(voices);
  a.ok(par.duration === 6 && Math.abs(getVoiceMidi(par, 'f1') - 77) < 1e-4 && Math.abs(next.startTime - 7) < 1e-9, 'an edit of the source runs through the chain');
  const x = mk(3, 60, 72, 0, 4);
  const y = mk(4, 72, 50, 0, 4, { engine: 'expo', expK: 3 });
  y.bind = { type: 'meet', to: x.id, at: 3 };
  applyBindings([x, y]);
  a.near(voiceMidiAtSec(y, 3), voiceMidiAtSec(x, 3), 1e-4, 'meet: the same pitch at the chosen time');
  a.near(getVoiceMidi(y, 'f0'), 72, 1e-4, 'its start is untouched');
  const p = mk(5, 60, 62, 0, 1);
  const q = mk(6, 60, 62, 0, 1);
  p.bind = { type: 'chain', to: q.id };
  q.bind = { type: 'chain', to: p.id };
  applyBindings([p, q]);
  a.ok(!(p.bind && q.bind), 'a loop is cut');
  const lone = mk(7, 60, 62, 0, 1);
  lone.bind = { type: 'parallel', to: 'gone', interval: 3 };
  applyBindings([lone]);
  a.ok(!lone.bind, 'a binding to a missing voice is dropped');
}, { group: 'studio' });

registerSelfCheck('Glissando analysis: interval track with marks, beat rate, density grid', (a) => {
  const mk = (i, f0, f1, start, dur) => createDefaultVoice(i, { f0Hz: 440 * 2 ** ((f0 - 69) / 12), f1Hz: 440 * 2 ** ((f1 - 69) / 12), f0Fine: 0, f1Fine: 0, startTime: start, duration: dur, engine: 'bezier', bezX1: 0.33, bezY1: 0.33, bezX2: 0.66, bezY2: 0.66 });
  const low = mk(0, 60, 60, 0, 4);
  const up = mk(1, 58, 74, 0, 4); // rises through the unison, a fifth and an octave above / 유니즌 · 5도 · 옥타브를 지남
  const tr = intervalTrack(low, up);
  a.ok(tr && tr.t0 === 0 && tr.t1 === 4, 'overlap');
  a.equal(tr.marks.map((m) => m.label).join(), 'unison,P5,8ve', 'marks in the order they are passed');
  a.near(tr.marks[0].t, 0.5, 0.05, 'unison where the lines cross');
  a.equal(intervalTrack(low, mk(2, 60, 70, 5, 2)), null, 'no overlap, no track');
  a.near(beatHz(69, 69), 0, 1e-9, 'unison: no beats');
  a.near(beatHz(69, 69 + 12 * Math.log2(442 / 440)), 2, 1e-6, '440 against 442 Hz beats twice a second');
  const g = densityGrid([low, mk(3, 60, 60, 0, 4), mk(4, 72, 72, 0, 4)], 0, 4, 48, 84, 8, 36);
  a.equal(g.max, 2, 'two lines on the same pitch');
  a.equal(g.counts.reduce((s, x) => s + x, 0), 24, 'every voice counted once per column');
}, { group: 'studio' });

registerSelfCheck('Glissando per-voice settings: list, envelope, curve engine; uniform = as before', (a) => {
  const base = resolveGlissandoParams({ preset: 'canon', voiceCount: 4, centerNote: 'C4', targetNote: 'G4', spread: 12, stagger: 0.5, duration: 4 });
  const plain = layoutVoices(base);
  const withLanes = (perVoice, over = {}) => layoutVoices({ ...resolveGlissandoParams({ preset: 'canon', voiceCount: 4, centerNote: 'C4', targetNote: 'G4', spread: 12, stagger: 0.5, duration: 4, perVoice, ...over }) });
  // a fresh lane changes nothing until it is edited, in every mode / 새 레인은 편집 전까지 아무것도 바꾸지 않음
  const plan = perVoicePlan(base);
  for (const mode of ['uniform', 'list', 'env']) {
    const lanes = Object.fromEntries(PER_VOICE_KEYS.map((k) => [k, { ...seedLane(k, plan.uniform[k], k === 'stagger' || k === 'interval' ? plan.entries - 1 : plan.voices), mode }]));
    const got = withLanes(lanes);
    a.ok(got.every((o, i) => Math.abs(o.start - plain[i].start) < 1e-6 && Math.abs(o.f0 - plain[i].f0) < 1e-6 && Math.abs((o.dur ?? 4) - 4) < 1e-6 && !o.gainDb), `${mode}: a fresh lane keeps the layout`);
  }
  // the user's example: A→B 0.5, B→C 0.4, then the last value repeats / 예: A→B 0.5, B→C 0.4, 마지막 값 반복
  const list = withLanes({ stagger: { mode: 'list', list: '0.5 0.4' } });
  a.equal(list.map((o) => roundTo(o.start, 6)).join(), '0,0.5,0.9,1.3', 'stagger list: gaps 0.5, 0.4, 0.4');
  const iv = withLanes({ interval: { mode: 'list', list: '2 3 7' } });
  a.equal(iv.map((o) => roundTo(o.f0 - 60, 6)).join(), '0,2,5,12', 'canon interval list: 2, 3, 7 st between neighbours');
  const cl = withLanes({ interval: { mode: 'list', list: '1 1 4' } }, { preset: 'cluster' });
  a.equal(cl.map((o) => roundTo(o.f0 - 60, 6)).join(), '-3,-2,-1,3', 'cluster: the places stay centred');
  // envelope: a ramp from 1 s down to 0.25 s over the gaps / 엔벨로프: 간격에 걸쳐 1 s → 0.25 s
  const env = { mode: 'env', min: 0, max: 1, env: { engine: 'custom', customPoints: [{ x: 0, y: 1, handles: [] }, { x: 1, y: 0.25, handles: [] }] } };
  a.equal(resolvePerVoice('stagger', normalizeLane('stagger', env), 4, 0.5).map((v) => roundTo(v, 4)).join(), '1,0.75,0.5,0.25', 'envelope sampled at each gap');
  // curve engine: expo over min … max, rising, first = min, last = max / 곡선 엔진
  const curve = normalizeLane('duration', { mode: 'curve', min: 2, max: 6, fn: { engine: 'expo', expK: 3 } });
  const ds = resolvePerVoice('duration', curve, 5, 4);
  a.ok(Math.abs(ds[0] - 2) < 1e-6 && Math.abs(ds[4] - 6) < 1e-6 && ds.every((d, i) => i === 0 || d > ds[i - 1]), `curve engine: 2 → 6 s, rising (${ds.map((d) => d.toFixed(2)).join(', ')})`);
  a.ok(ds[2] < 4, 'expo bends below the straight line');
  // an engine given to the envelope (from the Curve Engine) is read as that engine / 엔벨로프에 준 엔진은 그 엔진으로
  const envEng = normalizeLane('stagger', { mode: 'env', min: 0, max: 2, env: { engine: 'expo', expK: 3 } });
  const ev = resolvePerVoice('stagger', envEng, 3, 0.5);
  a.ok(Math.abs(ev[0]) < 1e-6 && Math.abs(ev[2] - 2) < 1e-6 && ev[1] < 1, `envelope with an engine: expo 0 → 2 (${ev.map((v) => v.toFixed(2)).join(', ')})`);
  // level and detune reach the generated voices / 레벨 · 디튠이 생성 보이스에 반영
  const reg = createStudioRegistry({ state: { ...appState, voices: [createDefaultVoice(0)], studioParams: {} } });
  reg.register(GlissandoStudio);
  const vs = reg.generateVoices('glissando', { preset: 'cluster', voiceCount: 3, spread: 0, duration: 2, perVoice: { level: { mode: 'list', list: '0 -6' }, detune: { mode: 'list', list: '0 10 -10' }, duration: { mode: 'list', list: '2 3 4' } } });
  a.near(vs[1].baseGain / vs[0].baseGain, 10 ** (-6 / 20), 1e-3, 'level −6 dB');
  a.near(vs[2].baseGain, vs[1].baseGain, 1e-9, 'the last level repeats');
  a.near(getVoiceMidi(vs[1], 'f0') - getVoiceMidi(vs[0], 'f0'), 0.1, 1e-3, 'detune +10 ct');
  a.equal(vs.map((v) => v.duration).join(), '2,3,4', 'per-voice lengths');
  // mirror works in pairs; ruled keeps its own spacing when stagger is 0 / 거울은 쌍 단위
  const mir = withLanes({ stagger: { mode: 'list', list: '1 2' } }, { preset: 'mirror', voiceCount: 6 });
  a.equal(mir.map((o) => o.start).join(), '0,0,1,1,3,3', 'mirror: gaps between pairs');
  a.equal(resolveGlissandoParams({ perVoice: { bogus: { mode: 'list' }, level: 'x' } }).perVoice.level, undefined, 'bad lanes dropped');
  a.equal(resolveGlissandoParams({ perVoice: { level: { mode: 'list', min: 999 } } }).perVoice.level.min, 12, 'range clamped to the target');
}, { group: 'studio' });
