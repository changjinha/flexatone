/**
 * Flexatone — modules/result-tap.js
 * Layer 1 (modules, pure): the lines of a studio at one point of its Signal flow, for the Result monitors
 * (ui/result-monitors.js). The point (`at`) is SRC (the lines as the studio makes them), a stage toolbox (after
 * it) or DST (as heard). The stages are the ones whose order changes the sound (core/signal-flow.js PITCH_STAGES):
 *   disc  Discretize (modules/discretize.js): read at held times (time axis), drawn to the pitch grid (pitch axis)
 *   vib   the vibrato of Voice tremolo · vibrato (core/voice-mod.js), on voice time
 * in the order the studio plays (pitchOrder: Discretize → vibrato, or vibrato → Discretize). The same steps as the
 * renderers take, on MIDI instead of Hz: what a Result monitor shows at DST is what the studio plays.
 * 계층 1 (순수): 시그널 플로우의 한 지점에서 본 스튜디오의 선 (Result 모니터용). 지점 = SRC(만든 그대로), 단계 툴박스
 * (그 뒤), DST(들리는 그대로). 단계 = 순서가 소리를 바꾸는 툴박스(이산화, 비브라토), 스튜디오가 연주하는 순서로.
 *
 * Imports core/* and modules/discretize.js. No DOM, no audio.
 */

import { clamp } from '../core/math-utils.js';
import { registerSelfCheck } from '../core/state.js';
import { SRC, DST, PITCH_STAGES, programAt, vibKeyOf, extraKey } from '../core/signal-flow.js';
import { createVoiceModEvaluator, voiceModIndex } from '../core/voice-mod.js';
import { createDiscretizer, holdSeries } from './discretize.js';

/** A branch's box keys → stage operations (main boxes read the track's own settings). / 가지의 상자 → 단계 연산 */
export function opsOf(studio, keys, stages = []) {
  const vib = vibKeyOf(studio);
  return keys.map((k) => {
    if (k === 'discretize') return { kind: 'disc', main: true };
    if (k === vib) return { kind: 'vib', main: true };
    const st = stages.find((x) => extraKey(x.id) === k);
    return st ? { kind: st.kind, spec: st.spec } : null;
  }).filter(Boolean);
}

const MAX_SAMPLES = 6000;

/**
 * The stages applied before a point, in playing order. / 한 지점까지 적용되는 단계 (연주 순서)
 * @param {string} at SRC | stage key | DST (an unknown key counts as DST)
 * @param {boolean} vibFirst
 * @returns {Array<'disc'|'vib'>}
 */
export function stagesBefore(at, vibFirst = false) {
  const order = vibFirst ? ['vib', 'disc'] : ['disc', 'vib'];
  if (at === SRC) return [];
  const kind = PITCH_STAGES[at];
  if (!kind) return order;
  return order.slice(0, order.indexOf(kind) + 1);
}

/** Linear reader of a point list (NaN inside a gap). / 점 목록의 선형 읽기 (끊긴 곳은 NaN) */
function reader(pts) {
  let k = 0;
  return (sec) => {
    if (sec <= pts[0].t) return pts[0].m;
    const last = pts.length - 1;
    if (sec >= pts[last].t) return pts[last].m;
    if (pts[k].t > sec) k = 0;
    while (k < last - 1 && pts[k + 1].t < sec) k++;
    const a = pts[k];
    const b = pts[k + 1];
    if (!Number.isFinite(a.m) || !Number.isFinite(b.m)) return NaN;
    return b.t > a.t ? a.m + ((b.m - a.m) * (sec - a.t)) / (b.t - a.t) : b.m;
  };
}

/**
 * One line through the stages. / 선 하나를 단계에 통과시킴
 * @param {{t:number,m:number}[]} ptsIn
 * @param {Array<'disc'|'vib'>} stages
 * @param {{ quant?: object|null, voiceMod?: object|null, index?: number, rate?: number }} o  rate = samples per second
 * @returns {{t:number,m:number}[]} the input itself when nothing applies
 */
export function tapLine(ptsIn, opsIn, { quant = null, voiceMod = null, index = 0, rate = 200 } = {}) {
  const pts = ptsIn.filter((p) => Number.isFinite(p.t));
  // older callers pass kinds ('disc' / 'vib') = the track's own boxes / 예전 호출: 종류 문자열 = 트랙 자신의 상자
  const ops = opsIn.map((o) => (typeof o === 'string' ? { kind: o, main: true } : o));
  if (pts.length < 2 || !ops.length) return ptsIn;
  const first = pts.find((p) => Number.isFinite(p.m));
  const live = ops.map((o) => {
    if (o.kind === 'disc') { const d = createDiscretizer(o.main ? quant : o.spec); return d.active ? { kind: 'disc', d } : null; }
    const ev = first ? createVoiceModEvaluator(o.main ? voiceMod : o.spec, index, first.m) : null;
    return ev?.vib ? { kind: 'vib', ev } : null;
  }).filter(Boolean);
  if (!live.length) return ptsIn;
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const span = Math.max(1e-6, t1 - t0);
  const want = Math.max(rate, ...live.map((o) => (o.kind === 'vib' ? o.ev.rateMax * 24 : 0)));
  const n = clamp(Math.ceil(span * want) + 1, 2, MAX_SAMPLES);
  const dt = span / (n - 1);
  const at = reader(pts);
  let m = new Float64Array(n);
  for (let i = 0; i < n; i++) m[i] = at(t0 + i * dt);
  for (const o of live) {
    if (o.kind === 'disc') {
      if (o.d.pitchTime) m = holdSeries(m, t0, dt, o.d.pitchTime);
      if (o.d.midi) for (let i = 0; i < n; i++) if (Number.isFinite(m[i])) m[i] = o.d.midi(m[i]);
    } else for (let i = 0; i < n; i++) m[i] += o.ev.cents(i * dt) / 100; // voice time / 보이스 시간
  }
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = { t: t0 + i * dt, m: m[i] };
  return out;
}

/**
 * The lines of a studio at a point of its chain: one copy per branch reaching that point (a parallel patch shows
 * each branch). / 체인의 한 지점에서 본 선: 그 지점에 닿는 가지마다 한 벌 (병렬이면 가지마다)
 * @returns {{ branches: number, lines: Array<{key:string, pts:{t:number,m:number}[]}> }}
 */
export function tapLines(lines, { studio, at, quant = null, voiceMod = null, rate = 200, flow = undefined }) {
  const prog = programAt(studio, at, flow);
  const out = [];
  prog.branches.forEach((br, b) => {
    const ops = opsOf(studio, br.keys, prog.stages);
    for (const l of lines) out.push({ ...l, key: prog.branches.length > 1 ? `${l.key}#${b}` : l.key, branch: b, pts: tapLine(l.pts, ops, { quant, voiceMod, index: voiceModIndex(l.key), rate }) });
  });
  return { branches: prog.branches.length, lines: out };
}

registerSelfCheck('Result tap: stages before a point, discretize / vibrato order on a line', (a) => {
  a.equal(stagesBefore(SRC).join(), '', 'as generated: nothing');
  a.equal(stagesBefore('discretize').join(), 'disc', 'after Discretize');
  a.equal(stagesBefore('voice-mod').join(), 'disc,vib', 'after vibrato (default order)');
  a.equal(stagesBefore('voice-mod', true).join(), 'vib', 'after vibrato, vibrato first');
  a.equal(stagesBefore(DST, true).join(), 'vib,disc', 'as heard, vibrato first');
  const ramp = [{ t: 0, m: 60 }, { t: 1, m: 62 }];
  const q = { on: true, pitch: { on: true, grid: { kind: 'equal', root: 60, step: 1 } }, time: { on: false } };
  const stepped = tapLine(ramp, ['disc'], { quant: q, rate: 100 });
  a.equal(new Set(stepped.map((p) => Math.round(p.m * 1000))).size, 3, 'a two-semitone ramp lands on 60, 61, 62');
  a.equal(tapLine(ramp, [], { quant: q }), ramp, 'no stage = the same line');
  a.equal(tapLine(ramp, ['disc'], { quant: { on: false } }), ramp, 'Discretize off = the same line');
  const vm = { on: true, vib: { on: true, rate: 5, cents: 100 } };
  const vb = tapLine([{ t: 0, m: 60 }, { t: 2, m: 60 }], ['vib'], { voiceMod: vm, rate: 50 });
  a.ok(vb.length > 2 && Math.max(...vb.map((p) => p.m)) > 60.1, 'vibrato moves the line');
  const held = tapLine(ramp, ['disc'], { quant: { on: true, pitch: { on: false }, time: { on: true, unit: 0.5 } }, rate: 100 });
  a.near(held[30].m, 60, 1e-9, 'time axis: held at the start of the unit');
  const extra = tapLine(ramp, [{ kind: 'disc', spec: { on: true, pitch: { on: true, grid: { kind: 'equal', root: 60, step: 2 } } } }], { rate: 100 });
  a.equal(new Set(extra.map((p) => Math.round(p.m * 1000))).size, 2, 'an extra Discretize box with its own grid (whole tones)');
  const par = tapLines([{ key: 'v', pts: ramp }], { studio: 'draw', at: DST, quant: q, flow: { custom: true, edges: [[SRC, 'discretize'], [SRC, DST], ['discretize', DST]] } });
  a.equal(par.branches, 2, 'parallel: one copy per branch');
  a.equal(par.lines[0].pts === ramp || par.lines[1].pts === ramp, true, 'the dry branch is the line as generated');
}, { group: 'state' });
