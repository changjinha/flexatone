/**
 * Flexatone — modules/discretize.js
 * Layer 1 (modules, pure): the DISCRETIZATION operator — turns a continuous pitch line into a stepped one,
 * by a chosen amount, along a chosen axis. One operator for every studio:
 *   pitch axis: the pitch is drawn to the points of a pitch grid (modules/pitch-grid.js) — m' = Qp(m)
 *   time axis:  the line is read at held times, so it moves in steps of a time unit   — m'(t) = m(Qt(t))
 * Both have a strength (0 = unchanged … 1 = fully on the grid) and a transition (0 = hard step … 1 = the
 * widest glide between two steps). The operator changes what is HEARD; a studio "bakes" it into its document
 * only when asked (discretizePoints gives the stepped line for that).
 * 계층 1 (순수): 이산화 연산자 — 연속 음고 선을 원하는 정도만큼, 고른 축을 따라 계단형으로 바꿈. 모든 스튜디오 공용.
 *   음고 축: 음고를 음고 격자의 점으로 끌어당김.  시간 축: 선을 붙잡은 시각에서 읽어 시간 단위마다 움직이게 함.
 * 둘 다 세기(0 = 그대로 … 1 = 완전히 격자)와 전이(0 = 딱딱한 계단 … 1 = 가장 넓은 미끄러짐)가 있음.
 * 연산자는 들리는 소리만 바꾸고, 문서에 굽는 것은 요청할 때만 (discretizePoints).
 *
 * Spec / 사양 (plain data):
 *   { on, pitch: { on, grid: <pitch-grid spec>, strength, transition },
 *         time:  { on, unit (s), offset (s), strength, transition } }
 *
 * How a renderer gets both axes through its one existing hook / 렌더러가 기존 훅 하나로 두 축을 받는 방법:
 *   pitchHook(spec) returns the (sec, hz) → hz function every renderer already takes as `pitchWarp`; when the
 *   time axis is on it carries `.time` — (sec) → the time to READ the pitch line at. A renderer that samples
 *   its pitch into an array calls holdSeries(array, t0, dt, pitchWarp.time) before it applies the warp; one
 *   that does not look at `.time` simply does not hear the time axis. chainPitchWarp keeps `.time`.
 *   focusedPitchHook(studio) is the hook of the track on screen, for a studio's own Play.
 *   pitchHook(spec)는 모든 렌더러가 pitchWarp로 받는 함수를 돌려주고, 시간 축이 켜져 있으면 `.time`(읽을 시각)을 실어 보냄.
 *
 * Hooks for the renderers / 렌더러용 훅 (createDiscretizer):
 *   pitchWarp(sec, hz) → hz     the existing per-track pitch hook of every studio renderer (pitch axis)
 *   pitchTime(sec) → sec        where to read the pitch line instead of `sec` (time axis)
 *   midi(m) → m                 the pitch axis on a MIDI number (drawing, bake)
 *
 * Imports core/* and modules/pitch-grid.js. No DOM, no audio.
 */

import { clamp } from '../core/math-utils.js';
import { midiToFreq, freqToMidi } from '../core/units.js';
import { registerSelfCheck } from '../core/state.js';
import { sanitizePitchGrid, buildPitchGrid, gridFloorIndex, GRID_MIN, GRID_MAX } from './pitch-grid.js';
import { getFocusedInstance } from '../core/manager-state.js';
import { pitchProgram, programAt, vibKeyOf, extraKey } from '../core/signal-flow.js';
import { voiceModFreqCurve, createVoiceModEvaluator, lastVoiceArgs } from '../core/voice-mod.js';

export const TIME_UNIT_MIN = 0.01;
export const TIME_UNIT_MAX = 60;

const num = (x, d) => (Number.isFinite(Number(x)) ? Number(x) : d);
const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

export function createDefaultDiscretize() {
  return {
    on: false,
    mix: 1, // Curve ↔ Steps: 0 = the continuous curve, 1 = the full staircase (scales both axes) / 곡선 ↔ 계단
    pitch: { on: true, grid: sanitizePitchGrid({ kind: 'equal', root: 60, step: 1 }), strength: 1, transition: 0 },
    time: { on: false, unit: 0.25, offset: 0, strength: 1, transition: 0 },
  };
}

/** A spec with every field valid. / 사양 정규화 */
export function sanitizeDiscretize(specIn = {}) {
  const spec = specIn && typeof specIn === 'object' ? specIn : {}; // null = no spec yet / null = 사양 없음
  const d = createDefaultDiscretize();
  const p = spec.pitch || {};
  const tm = spec.time || {};
  return {
    on: !!spec.on,
    mix: clamp(num(spec.mix, 1), 0, 1),
    pitch: { on: p.on === undefined ? d.pitch.on : !!p.on, grid: sanitizePitchGrid(p.grid || d.pitch.grid), strength: clamp(num(p.strength, 1), 0, 1), transition: clamp(num(p.transition, 0), 0, 1) },
    time: { on: !!tm.on, unit: clamp(num(tm.unit, d.time.unit), TIME_UNIT_MIN, TIME_UNIT_MAX), offset: num(tm.offset, 0), strength: clamp(num(tm.strength, 1), 0, 1), transition: clamp(num(tm.transition, 0), 0, 1) },
  };
}

/** True when the spec changes anything. / 사양이 무언가를 바꾸는지 */
export function discretizeActive(specIn) {
  if (!specIn?.on) return false;
  const s = sanitizeDiscretize(specIn);
  return s.mix > 0 && ((s.pitch.on && s.pitch.strength > 0) || (s.time.on && s.time.strength > 0));
}

/**
 * Pitch axis on one MIDI number. Between two neighbouring grid points a, b the position u = (m − a) / (b − a)
 * becomes a step at the midpoint; `transition` widens the step into a glide of that share of the interval.
 * 음고 축: 이웃한 두 격자점 사이의 위치 u를 중점의 계단으로. 전이는 계단을 그만큼 넓은 미끄러짐으로.
 */
export function quantizePitch(m, grid, strength = 1, transition = 0) {
  if (!grid.length || strength <= 0) return m;
  const i = gridFloorIndex(grid, m);
  let q;
  if (i < 0) q = grid[0];
  else if (i >= grid.length - 1) q = grid[grid.length - 1];
  else {
    const a = grid[i];
    const b = grid[i + 1];
    const u = (m - a) / (b - a);
    const w = clamp(transition, 0, 1);
    const s = w <= 1e-6 ? (u < 0.5 ? 0 : 1) : smooth((u - 0.5) / w + 0.5);
    q = a + s * (b - a);
  }
  return m + clamp(strength, 0, 1) * (q - m);
}

/**
 * Time axis: the time at which the line is read. Inside one unit the read time stays at the unit's start
 * and, in the last `transition` share of the unit, glides to the next start.
 * 시간 축: 선을 읽는 시각. 한 단위 안에서는 단위 시작에 머물고, 마지막 전이 구간에서 다음 시작으로 미끄러짐.
 */
export function quantizeTime(sec, unit, offset = 0, strength = 1, transition = 0) {
  if (!(unit > 0) || strength <= 0) return sec;
  const x = (sec - offset) / unit;
  const k = Math.floor(x);
  const u = x - k;
  const w = clamp(transition, 0, 1);
  const s = w <= 1e-6 ? 0 : smooth((u - (1 - w)) / w);
  const held = offset + (k + s) * unit;
  return sec + clamp(strength, 0, 1) * (held - sec);
}

/**
 * The operator as renderer hooks; a hook is null when its axis is off, so callers can skip the work.
 * 렌더러 훅으로 만든 연산자. 꺼진 축의 훅은 null.
 * @returns {{ active, spec, midi: ((m:number)=>number)|null, pitchWarp: ((sec:number,hz:number)=>number)|null, pitchTime: ((sec:number)=>number)|null }}
 */
export function createDiscretizer(specIn, { lo = GRID_MIN, hi = GRID_MAX } = {}) {
  const spec = sanitizeDiscretize(specIn);
  // Curve ↔ Steps (mix) scales the strength of both axes: the line moves from the curve towards the staircase
  // 곡선 ↔ 계단(mix)은 두 축의 세기에 곱해짐: 선이 곡선에서 계단 쪽으로 이동
  const pS = spec.pitch.strength * spec.mix;
  const tS = spec.time.strength * spec.mix;
  const pOn = spec.on && spec.pitch.on && pS > 0;
  const tOn = spec.on && spec.time.on && tS > 0;
  const grid = pOn ? buildPitchGrid(spec.pitch.grid, lo, hi) : null;
  const midi = pOn ? (m) => quantizePitch(m, grid, pS, spec.pitch.transition) : null;
  return {
    active: pOn || tOn,
    spec,
    grid,
    midi,
    pitchWarp: pOn ? (sec, hz) => midiToFreq(midi(freqToMidi(Math.max(1e-3, hz)))) : null,
    pitchTime: tOn ? (sec) => quantizeTime(sec, spec.time.unit, spec.time.offset, tS, spec.time.transition) : null,
  };
}

/** Compose two (sec, hz) → hz hooks; either may be null. `first` runs first. The time hook (`.time`) is kept. / 두 훅 합성 (.time 유지) */
export function chainPitchWarp(first, second) {
  if (!first) return second || null;
  if (!second) return first;
  const fn = (sec, hz) => second(sec, first(sec, hz));
  const time = second.time || first.time;
  if (time) fn.time = time;
  // keep the split "everything before the discretization | the discretization" when it comes last
  // 이산화가 마지막이면 "이산화 앞부분 | 이산화"로 나눈 것을 유지
  const ps = splitDiscretize(second);
  if (ps && !splitDiscretize(first)) { fn.discPart = ps.disc; fn.basePart = chainPitchWarp(first, ps.base); }
  return fn;
}

/**
 * A pitch hook cut into the part before its discretization and the discretization itself (the last step), or null
 * when the hook has no discretization or something follows it. / 이산화 앞부분과 이산화로 나눈 훅 (없으면 null)
 * @returns {{ base: ((sec:number,hz:number)=>number)|null, disc: ((sec:number,hz:number)=>number) & { time?: (sec:number)=>number } } | null}
 */
export function splitDiscretize(warp) {
  if (!warp) return null;
  if (warp.isDisc) return { base: null, disc: warp };
  if (warp.discPart) return { base: warp.basePart || null, disc: warp.discPart };
  return null;
}

// --------------------------------------------------------------------------
// Pitch program in the renderers (core/signal-flow.js pitchProgram, 0.110.0)
// Each studio scheduler runs inside eachBranch: once per branch of its patch (parallel = several, each into a gain of
// 1 / N, summed). Inside, vibratoFirst tells a voice what its branch does; the renderer builds its curve without the
// discretization and without its vibrato and finishes it with vibThenDiscretize, which runs the branch's stages in
// order. The default program (Discretize → vibrato, nothing extra) keeps the renderer's own path: vibratoFirst → null.
// A monitor's own Play (setPlayPoint) plays the program only up to that monitor's point — live contexts only, so
// a Manager / export render (OfflineAudioContext) is never touched by it.
// 각 스튜디오 스케줄러는 eachBranch 안에서 패치의 가지마다 한 번씩 (병렬 = 여러 번, 각 1/N 게인, 합산). 기본 프로그램은
// 렌더러의 원래 경로 그대로. 모니터별 재생(setPlayPoint)은 그 모니터 지점까지만 (실시간 컨텍스트에서만).
// --------------------------------------------------------------------------

let branchNow = null; // { studio, prog, br, w }
let playPoint = null; // { studio, at }
/** A monitor's Play: until cleared, the studio's LIVE playback stops at this point of its chain. / 모니터별 재생 지점 */
export function setPlayPoint(studio, at) { playPoint = studio && at ? { studio, at } : null; }
export const getPlayPoint = () => playPoint;
const isOffline = (ctx) => !!globalThis.OfflineAudioContext && ctx instanceof globalThis.OfflineAudioContext;
function programFor(studio, ctx) {
  return playPoint?.studio === studio && ctx && !isOffline(ctx) ? programAt(studio, playPoint.at) : pitchProgram(studio);
}

/**
 * Run a scheduler once per branch of the studio's program. `fn(dest)` schedules into `dest`; returns the first
 * result. Nested calls run straight through. No branch (no path to the output) = nothing is scheduled.
 * 스튜디오 프로그램의 가지마다 스케줄러를 한 번씩 실행. 가지가 없으면 (출력까지 경로 없음) 아무것도 안 함.
 */
export function eachBranch(studio, ctx, dest, fn, nodes = null) {
  if (branchNow) return fn(dest);
  const prog = programFor(studio, ctx);
  const brs = prog.branches;
  if (!brs.length) return undefined;
  if (brs.length === 1) {
    branchNow = { studio, prog, br: brs[0], w: 1 };
    try { return fn(dest); } finally { branchNow = null; }
  }
  let first;
  for (const br of brs) {
    const g = ctx.createGain();
    g.gain.value = 1 / brs.length;
    g.connect(dest);
    if (Array.isArray(nodes)) nodes.push(g);
    branchNow = { studio, prog, br, w: 1 / brs.length };
    try { const r = fn(g); if (first === undefined) first = r; } finally { branchNow = null; }
  }
  return first;
}
/** The same for a scheduler that adds voices one at a time (Cloud): `fn(weight)` per branch. / 가지마다 fn(가중치) */
export function eachBranchVoice(studio, ctx, fn) {
  if (branchNow) return fn(1);
  const brs = programFor(studio, ctx).branches;
  const prog = programFor(studio, ctx);
  for (const br of brs) {
    branchNow = { studio, prog, br, w: 1 / brs.length };
    try { fn(1 / brs.length); } finally { branchNow = null; }
  }
  return undefined;
}

/**
 * What the current branch does to one voice. Null = the renderer's own path (Discretize in the hook, its vibrato
 * after). Non-null = build the curve with `base` only, then finish with vibThenDiscretize(curve, vm, { …, disc }).
 * 현재 가지가 보이스 하나에 하는 일. null = 렌더러 원래 경로.
 * @param {string} studio @param {Function|null} warp the renderer's pitchWarp @param {object|null} vm voice-mod evaluator
 */
export function vibratoFirst(studio, warp, vm) {
  const ctxBr = branchNow?.studio === studio ? branchNow : null;
  const prog = ctxBr ? ctxBr.prog : pitchProgram(studio);
  if (prog.isDefault) return null;
  const keys = (ctxBr ? ctxBr.br : prog.branches[0])?.keys;
  if (!keys) return null;
  let base = warp;
  let mainDisc = null;
  const sp = splitDiscretize(warp);
  if (sp) { base = sp.base; mainDisc = sp.disc; }
  const vibKey = vibKeyOf(studio);
  const ops = [];
  for (const k of keys) {
    if (k === 'discretize') ops.push({ kind: 'disc', main: true });
    else if (k === vibKey) ops.push({ kind: 'vib', main: true });
    else {
      const st = prog.stages.find((x) => extraKey(x.id) === k);
      if (st) ops.push({ kind: st.kind, spec: st.spec });
    }
  }
  const disc = (sec, hz) => hz; // carrier of the branch (renderers pass it back as `disc`) / 가지 정보 운반
  disc.ops = ops;
  disc.mainDisc = mainDisc;
  disc.voice = lastVoiceArgs();
  void vm;
  return { base, disc };
}

/** One Discretize hook on a sampled Hz curve (time axis, then pitch axis). / 표본화한 Hz 곡선에 이산화 훅 하나 */
function discOnCurve(curve, hook, real0, realDur) {
  let out = curve;
  const n = out.length;
  const dt = n > 1 ? realDur / (n - 1) : 0;
  if (hook.time) out = holdSeries(out, real0, dt, hook.time);
  if (out === curve) out = Float32Array.from(curve);
  for (let i = 0; i < n; i++) out[i] = hook(real0 + i * dt, out[i]);
  return out;
}

/**
 * Finish a frequency curve with the stages of the voice's branch, in order (vibratoFirst's `disc` carries them):
 * a vibrato adds its wiggle (voice time), a Discretize reads the curve at held times and draws it to its grid.
 * Older callers (a bare Discretize hook as `disc`) get Vibrato → Discretize as before.
 * 가지의 단계를 순서대로 곡선에 적용: 비브라토는 흔들림을 더하고, 이산화는 붙잡은 시각에서 읽어 격자로 당김.
 * @param {Float32Array|number[]} curve @param {object|null} vm the voice's own evaluator (its main vibrato)
 * @param {{ vt0:number, vdur:number, real0:number, realDur:number, disc:Function }} o
 */
export function vibThenDiscretize(curve, vm, { vt0, vdur, real0, realDur, disc }) {
  if (!disc?.ops) {
    let out = voiceModFreqCurve(vm, curve, vt0, vdur);
    if (out === curve) out = Float32Array.from(curve);
    return discOnCurve(out, disc, real0, realDur);
  }
  let out = curve;
  for (const op of disc.ops) {
    if (op.kind === 'vib') {
      const ev = op.main ? vm : createVoiceModEvaluator(op.spec, disc.voice?.index ?? 0, disc.voice?.refMidi ?? 60);
      if (ev?.vib) out = voiceModFreqCurve(ev, out, vt0, vdur);
    } else {
      const hook = op.main ? disc.mainDisc : pitchHook(op.spec);
      if (hook) out = discOnCurve(out, hook, real0, realDur);
    }
  }
  return out === curve ? Float32Array.from(curve) : out;
}

/**
 * The discretization of a spec as ONE renderer hook: (sec, hz) → hz, carrying `.time` when the time axis is
 * on (identity in pitch when only the time axis is on). Null when the spec changes nothing. `timeOrigin` is
 * the time the units count from, on the clock the renderer passes (0 = the document's own time).
 * 사양의 이산화를 렌더러 훅 하나로. 시간 축이 켜져 있으면 `.time`을 실음. 바꾸는 것이 없으면 null.
 */
export function pitchHook(specIn) {
  const d = createDiscretizer(specIn);
  if (!d.active) return null;
  const fn = d.pitchWarp || ((sec, hz) => hz);
  if (d.pitchTime) fn.time = d.pitchTime;
  fn.isDisc = true; // splitDiscretize finds it in a chain / 체인 안에서 찾을 수 있게
  return fn;
}

/** The hook of the track a studio has on screen (its focused Manager instance), or null — for the studio's own Play. / 화면 트랙의 훅 (스튜디오 자체 재생용) */
export function focusedPitchHook(studio) {
  const inst = getFocusedInstance(studio);
  return inst?.quant ? pitchHook(inst.quant) : null;
}

/**
 * Studios that can DRAW the discretization in one of their monitors register a view switch here; the
 * Discretize toolbox shows it as a checkbox ("Show in Result"). The switch is the studio's own view
 * state (not the spec), so turning it on or off never changes the sound or a render-cache key.
 * 이산화를 모니터에 그릴 수 있는 스튜디오는 보기 스위치를 등록 — 툴박스에 체크박스로 보임. 스위치는 스튜디오의
 * 보기 상태라 소리·렌더 캐시 키를 바꾸지 않음.
 * @param {string} studio
 * @param {{ label: string, get: () => boolean, set: (on: boolean) => void }} view  label = an i18n key
 */
const VIEWS = new Map();
export function registerDiscretizeView(studio, view) { VIEWS.set(studio, view); }
export function discretizeViewOf(studio) { return VIEWS.get(studio) || null; }

/**
 * A pitch series sampled every `dt` seconds from `t0`, read at held times: out[k] = series(time(t0 + k·dt)),
 * linear between samples, held inside the series' own span. Values may be Hz, MIDI or normalized pitch.
 * 일정 간격으로 표본화한 음고 열을 붙잡은 시각에서 다시 읽음 (표본 사이는 선형, 열의 범위 안에서).
 */
export function holdSeries(series, t0, dt, time) {
  const n = series.length;
  if (!time || n < 2 || !(dt > 0)) return series;
  const out = new (series.constructor === Array ? Array : series.constructor)(n);
  for (let k = 0; k < n; k++) {
    const x = clamp((time(t0 + k * dt) - t0) / dt, 0, n - 1);
    const i = Math.min(n - 2, Math.floor(x));
    out[k] = series[i] + (series[i + 1] - series[i]) * (x - i);
  }
  return out;
}

/**
 * The stepped line of a pitch function, sampled for drawing or baking: m'(t) = Qp(m(Qt(t))).
 * 그리기·굽기용으로 표본화한 계단형 선.
 * @param {(sec:number)=>number} midiAt  the line / 선
 * @param {{ from:number, to:number, rate?:number }} range
 * @returns {{ t:number, m:number }[]}
 */
export function discretizePoints(midiAt, specIn, { from = 0, to = 1, rate = 100 } = {}) {
  const d = createDiscretizer(specIn);
  const n = Math.max(2, Math.min(200000, Math.ceil((to - from) * rate) + 1));
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = from + ((to - from) * i) / (n - 1);
    const m = midiAt(d.pitchTime ? clamp(d.pitchTime(t), from, to) : t);
    out[i] = { t, m: d.midi ? d.midi(m) : m };
  }
  return out;
}

registerSelfCheck('Discretize: pitch grid snap, time hold, strength, transition, hooks', (a) => {
  const semis = buildPitchGrid({ kind: 'equal', root: 60, step: 1 }, 48, 72);
  a.near(quantizePitch(60.3, semis), 60, 1e-9, 'hard snap down');
  a.near(quantizePitch(60.7, semis), 61, 1e-9, 'hard snap up');
  a.near(quantizePitch(60.3, semis, 0.5), 60.15, 1e-9, 'strength 0.5 = half way');
  a.near(quantizePitch(60.3, semis, 0), 60.3, 1e-9, 'strength 0 = unchanged');
  a.near(quantizePitch(60.5, semis, 1, 1), 60.5, 1e-9, 'transition: the midpoint stays');
  a.ok(quantizePitch(60.3, semis, 1, 1) < 60.3 && quantizePitch(60.3, semis, 1, 1) > 60, 'transition 1: drawn towards the point, not onto it');
  a.near(quantizePitch(60.05, semis, 1, 0.2), 60, 1e-9, 'transition 0.2: flat near a grid point');
  let mono = true;
  for (let m = 59; m < 62; m += 0.01) if (quantizePitch(m + 0.01, semis, 1, 0.5) < quantizePitch(m, semis, 1, 0.5) - 1e-9) mono = false;
  a.ok(mono, 'never swaps the order of two pitches');
  a.near(quantizeTime(1.37, 0.25), 1.25, 1e-9, 'hold at the start of the unit');
  a.near(quantizeTime(1.37, 0.25, 0.1), 1.35, 1e-9, 'offset shifts the units');
  a.near(quantizeTime(1.37, 0.25, 0, 0.5), 1.31, 1e-9, 'time strength 0.5');
  a.near(quantizeTime(1.49, 0.25, 0, 1, 0.5), 1.25 + 0.25 * (0.92 * 0.92 * (3 - 2 * 0.92)), 1e-9, 'glide to the next unit in the last half');
  a.equal(createDiscretizer({ on: false }).active, false, 'off = no hooks');
  const d = createDiscretizer({ on: true, pitch: { on: true, grid: { kind: 'harmonic', root: 33, from: 1, to: 16 }, strength: 1 }, time: { on: true, unit: 0.5 } });
  a.near(d.pitchWarp(0, 331), 330, 1e-6, '331 Hz → the 6th partial of 55 Hz');
  a.near(d.pitchTime(0.74), 0.5, 1e-9, 'time hook holds');
  const pts = discretizePoints((t) => 60 + 12 * t, { on: true, pitch: { on: true, grid: { kind: 'scale', root: 60, scale: 'pentatonic' } }, time: { on: false } }, { from: 0, to: 1, rate: 200 });
  a.equal(new Set(pts.map((p) => Math.round(p.m * 1000))).size, 6, 'a rising octave lands on the six pentatonic points');
  const both = chainPitchWarp((s, hz) => hz * 2, (s, hz) => hz + 1);
  a.near(both(0, 100), 201, 1e-9, 'chain order');
  a.equal(chainPitchWarp(null, null), null, 'nothing to chain');
  const ramp = Float32Array.from({ length: 11 }, (_, k) => k); // 0…10 over 1 s
  const held = holdSeries(ramp, 0, 0.1, (s) => quantizeTime(s, 0.5));
  a.equal(Array.from(held).join(','), '0,0,0,0,0,5,5,5,5,5,10', 'a ramp read at held times is a staircase');
  a.equal(holdSeries(ramp, 0, 0.1, null), ramp, 'no time hook = the same array');
  const hook = pitchHook({ on: true, pitch: { on: false }, time: { on: true, unit: 0.5 } });
  a.near(hook(0, 441), 441, 1e-9, 'time axis only: pitch untouched by the hook itself');
  a.near(hook.time(0.7), 0.5, 1e-9, 'and the time hook rides on it');
  a.equal(chainPitchWarp((s, hz) => hz * 2, hook).time, hook.time, 'chaining keeps the time hook');
  a.equal(pitchHook({ on: false }), null, 'off = no hook');
  // Curve ↔ Steps / 곡선 ↔ 계단
  const half = createDiscretizer({ on: true, mix: 0.5, pitch: { on: true, grid: { kind: 'equal', root: 60, step: 1 } }, time: { on: true, unit: 0.5 } });
  a.near(half.midi(60.4), 60.2, 1e-9, 'mix 0.5: half way to the step (pitch)');
  a.near(half.pitchTime(0.7), 0.6, 1e-9, 'mix 0.5: half way to the held time');
  a.equal(discretizeActive({ on: true, mix: 0, pitch: { on: true } }), false, 'mix 0 = the curve, nothing changes');
  a.equal(sanitizeDiscretize({}).mix, 1, 'older specs without mix = full steps');
  a.equal(createDiscretizer(null).active, false, 'no spec (null) = nothing changes');
  // Signal flow order Vibrato → Discretize / 비브라토 → 이산화 순서
  const semi = pitchHook({ on: true, pitch: { on: true, grid: { kind: 'equal', root: 60, step: 1 }, strength: 1 }, time: { on: false } });
  const bend = (s, hz) => hz * 2;
  const sp = splitDiscretize(chainPitchWarp(bend, semi));
  a.ok(sp && sp.disc === semi && sp.base(0, 100) === 200, 'a chain splits into "before" and the discretization');
  a.equal(splitDiscretize(chainPitchWarp(semi, bend)), null, 'something after the discretization: no split');
  a.equal(splitDiscretize(semi).base, null, 'the hook alone: nothing before it');
  const vm = createVoiceModEvaluator({ vib: { on: true, rate: 5, cents: 50, spread: 0 } }, 0, 60);
  const line = new Float32Array(400).fill(midiToFreq(60.3)); // 1 s of a steady 60.3
  const toM = (arr) => Array.from(arr, (hz) => Math.round(freqToMidi(hz) * 1000) / 1000);
  const vf = toM(vibThenDiscretize(line, vm, { vt0: 0, vdur: 1, real0: 0, realDur: 1, disc: semi }));
  a.equal([...new Set(vf)].sort().join(), '60,61', 'vibrato first: the vibrato itself is drawn to the grid (a trill 60 ↔ 61)');
  const df = toM(voiceModFreqCurve(vm, Float32Array.from(line, (hz) => semi(0, hz)), 0, 1));
  a.ok(Math.max(...df) > 60.4 && Math.min(...df) < 59.6, 'discretize first: a vibrato around the grid point 60');
  const heldHook = pitchHook({ on: true, pitch: { on: false }, time: { on: true, unit: 0.25 } });
  const hv = toM(vibThenDiscretize(line, vm, { vt0: 0, vdur: 1, real0: 0, realDur: 1, disc: heldHook }));
  a.ok(new Set(hv).size <= 4, 'time axis after the vibrato: the vibrato is held in steps');
});
