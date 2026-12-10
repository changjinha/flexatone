/**
 * Flexatone — core/automation.js
 * Layer 0 (core): timeline automation — a parameter of a toolbox moved along the studio's time axis,
 * drawn as an envelope under a module (voice) of the Timeline. Pure data + maths (no DOM, no audio).
 * 계층 0 (core): 타임라인 오토메이션 — 툴박스 파라미터를 스튜디오 시간축을 따라 움직이는 엔벨로프.
 * 순수 데이터·수학.
 *
 * Lane / 레인
 *   { id, mod: module key (line key of the Timeline), tool: rack key of the toolbox, toolTitle,
 *     pid: parameter id inside the toolbox ("<index>|<label>"), label, min, max, step,
 *     on (read during playback), show (lane open under the module),
 *     nodes: [{ t: s, v: value, c: curvature of the segment to the next node }],
 *     choices: [{ v, label }] for a choice (mode) parameter — a row of option buttons, not a slider }
 * Choice lanes / 선택형(모드) 레인: the node value is the option's index (min 0, max n − 1, step 1) and the
 *   value *holds* from a node until the next one (a mode switches at the node, it is never interpolated).
 *   노드 값 = 선택지 번호, 다음 노드까지 유지 (보간하지 않고 노드에서 전환).
 * Segment shape / 구간 모양 (c = 0 → straight):
 *   f(u) = (e^{c·u} − 1) / (e^{c} − 1),  v = v₀ + (v₁ − v₀)·f(u),  u = (t − t₀)/(t₁ − t₀)
 *   The curve handle sits at u = ½: h = f(½) = 1 / (1 + e^{c/2})  ⇔  c = 2·ln((1 − h) / h).
 *   핸들은 u = ½: h = f(½), 핸들을 끌면 c = 2·ln((1 − h)/h).
 * Before the first node the value holds the first node, after the last node the last one.
 * Storage: studioParams._automation = { [studio]: { lanes: [...] } } ("_" is never a studio id).
 */

import { clamp, uid } from './math-utils.js';
import { registerSelfCheck } from './state.js';

export const AUTOMATION_KEY = '_automation';
export const CURVE_MAX = 12; // |c| limit (handle from ~0.25 % to ~99.75 % of the step) / 곡률 한계
export const MAX_NODES = 256;
export const MAX_CHOICES = 32;

const fin = (x, d = 0) => (Number.isFinite(Number(x)) ? Number(x) : d);

/** Segment shape f(u) for curvature c. / 구간 모양 */
export function shape(u, c) {
  const k = clamp(fin(c), -CURVE_MAX, CURVE_MAX);
  const x = clamp(u, 0, 1);
  if (Math.abs(k) < 1e-4) return x;
  return Math.expm1(k * x) / Math.expm1(k);
}

/** Handle place h = f(½) of a curvature, and back. / 곡률 ↔ 핸들 위치 */
export const handleOf = (c) => shape(0.5, c);
export function curvatureOf(h) {
  const x = clamp(fin(h, 0.5), 0.0025, 0.9975);
  return clamp(2 * Math.log((1 - x) / x), -CURVE_MAX, CURVE_MAX);
}

/** Sorted, clamped node list. / 정렬·제한된 노드 */
export function normalizeNodes(raw, min = -Infinity, max = Infinity) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((n) => ({ t: Math.max(0, fin(n?.t)), v: clamp(fin(n?.v, min), min, max), c: clamp(fin(n?.c), -CURVE_MAX, CURVE_MAX) }))
    .sort((a, b) => a.t - b.t)
    .slice(0, MAX_NODES);
}

/** A lane read from saved data (or null when it is not one). / 저장 데이터에서 레인 */
export function normalizeLane(raw) {
  if (!raw || typeof raw !== 'object' || !raw.tool || !raw.pid) return null;
  const choices = Array.isArray(raw.choices) && raw.choices.length >= 2
    ? raw.choices.slice(0, MAX_CHOICES).map((c) => ({ v: typeof c?.v === 'number' ? c.v : String(c?.v ?? ''), label: String(c?.label ?? c?.v ?? '') }))
    : null;
  let min = choices ? 0 : fin(raw.min, 0);
  let max = choices ? choices.length - 1 : fin(raw.max, 1);
  if (!(max > min)) max = min + 1;
  return {
    id: String(raw.id || uid('auto')),
    mod: String(raw.mod ?? ''),
    tool: String(raw.tool),
    toolTitle: String(raw.toolTitle || raw.tool),
    pid: String(raw.pid),
    label: String(raw.label || raw.pid),
    min,
    max,
    step: choices ? 1 : fin(raw.step, 0) > 0 ? fin(raw.step) : 0,
    choices,
    on: raw.on !== false,
    show: raw.show !== false,
    // where the slider writes: keys inside the voice (Glissando) or the studio document; null = drive the slider
    // 슬라이더가 쓰는 위치: 보이스(글리산도) 또는 스튜디오 문서 안의 키 경로; null = 슬라이더로 구동
    path: Array.isArray(raw.path) && raw.path.length ? raw.path.map(String) : null,
    nodes: normalizeNodes(raw.nodes, min, max),
  };
}

/** Value of a lane's nodes at time t (null without nodes); hold = step at each node (choice lanes). / t에서의 값 */
export function valueAt(nodes, t, hold = false) {
  if (!nodes?.length) return null;
  if (t <= nodes[0].t) return nodes[0].v;
  if (hold) {
    let v = nodes[0].v;
    for (const n of nodes) { if (n.t <= t) v = n.v; else break; }
    return v;
  }
  for (let i = 1; i < nodes.length; i++) {
    const b = nodes[i];
    if (t <= b.t) {
      const a = nodes[i - 1];
      const span = b.t - a.t;
      if (span <= 1e-9) return b.v;
      return a.v + (b.v - a.v) * shape((t - a.t) / span, a.c);
    }
  }
  return nodes[nodes.length - 1].v;
}

/** A lane's value at t (choice lanes hold). / 레인 값 (선택형은 유지) */
export const laneValueAt = (lane, t) => valueAt(lane.nodes, t, !!lane.choices);

/** The option of a choice lane for a node value (index, clamped). / 노드 값의 선택지 */
export function choiceOf(lane, v) {
  if (!lane?.choices) return null;
  return lane.choices[clamp(Math.round(fin(v)), 0, lane.choices.length - 1)];
}

/** Index of the segment [i, i + 1] that contains t, or -1. / t가 들어 있는 구간 */
export function segmentAt(nodes, t) {
  for (let i = 0; i < (nodes?.length || 0) - 1; i++) if (t >= nodes[i].t && t <= nodes[i + 1].t && nodes[i + 1].t > nodes[i].t) return i;
  return -1;
}

/** Snap a value to the parameter's step (from min). / 스텝에 맞추기 */
export function snap(v, lane) {
  const x = clamp(v, lane.min, lane.max);
  if (!(lane.step > 0)) return x;
  const n = Math.round((x - lane.min) / lane.step);
  return clamp(Number((lane.min + n * lane.step).toFixed(6)), lane.min, lane.max);
}

/** Numeric leaves that differ between two documents (at most `cap`). / 두 문서에서 달라진 숫자 값 */
export function diffLeaves(a, b, path = [], out = [], cap = 6) {
  if (out.length >= cap) return out;
  if (typeof a === 'number' || typeof b === 'number') {
    if (a !== b) out.push({ path, val: b });
    return out;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffLeaves(a[k], b[k], [...path, k], out, cap);
    return out;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ path, val: b });
  return out;
}

/** Write v at a key path of obj (only when the path exists and holds a value of v's kind: number, or a
 *  string for a choice). / 경로에 값 쓰기 (같은 종류의 값이 있을 때만: 숫자, 선택형은 문자열) */
export function setPath(obj, path, v) {
  let o = obj;
  for (let i = 0; i < path.length - 1; i++) { o = o?.[path[i]]; if (!o || typeof o !== 'object') return false; }
  const k = path[path.length - 1];
  if (!o || (typeof v !== 'number' && typeof v !== 'string') || typeof o[k] !== typeof v) return false;
  o[k] = v;
  return true;
}

/**
 * Offline reader of a studio's lanes (WAV / video renders have no playhead tick): the lanes that are on,
 * have nodes and a document path. apply(doc, t) writes every lane's value at t (s on the studio time axis)
 * into doc — a working copy the render owns. t is held in steps of 1/rate s (≈ live writes, which are a
 * few per second), so a moving lane does not re-run expensive state (static relaxation) every sample.
 * null when no lane can be read offline (a lane without a path drives a slider: live only).
 * 오프라인 레인 읽기 (WAV·동영상): 켜져 있고 노드·문서 경로가 있는 레인. apply(doc, t)가 t의 값을 작업 복사본에 씀.
 */
export function lanesWriter(rawLanes, { rate = 20 } = {}) {
  const lanes = (Array.isArray(rawLanes) ? rawLanes : []).map(normalizeLane).filter((l) => l && l.on && l.path && l.nodes.length);
  if (!lanes.length) return null;
  const sig = JSON.stringify(lanes.map((l) => [l.path, l.choices ? l.choices.map((c) => c.v) : 0, l.nodes]));
  const apply = (doc, t) => {
    const q = Math.floor(Math.max(0, fin(t)) * rate + 1e-9) / rate;
    for (const l of lanes) {
      const v = snap(laneValueAt(l, q), l);
      const choice = choiceOf(l, v);
      setPath(doc, l.path, choice ? choice.v : v);
    }
    return doc;
  };
  return { lanes, sig, apply, touches: (key) => lanes.some((l) => l.path[0] === key) };
}

registerSelfCheck('Automation: offline lanes writer (renders) — paths, choices held, off / pathless lanes skipped', (a) => {
  const w = lanesWriter([
    { id: 'm', tool: 'dyn', pid: 'c0|Mode', path: ['dyn', 'order'], choices: [{ v: 'off' }, { v: 'first' }, { v: 'delay' }], nodes: [{ t: 0, v: 0 }, { t: 2, v: 1 }, { t: 4, v: 2 }] },
    { id: 'k', tool: 'dyn', pid: '0|k', path: ['dyn', 'vMax'], min: 0, max: 2, nodes: [{ t: 0, v: 0 }, { t: 4, v: 2 }] },
    { id: 'x', tool: 'dyn', pid: '1|x', path: ['dyn', 'aMax'], nodes: [{ t: 0, v: 1 }], on: false },
    { id: 'y', tool: 'dyn', pid: '2|y', nodes: [{ t: 0, v: 1 }] },
  ]);
  a.equal(w.lanes.length, 2, 'off and pathless lanes are not read offline');
  a.ok(w.touches('dyn') && !w.touches('env'), 'touches() names the document branch');
  const doc = { dyn: { order: 'second', vMax: 1, aMax: 5 } };
  w.apply(doc, 1.99);
  a.equal(doc.dyn.order, 'off', 'choice held until its next node');
  a.near(doc.dyn.vMax, 0.975, 1e-9, 'value read at the held step (1/20 s)');
  w.apply(doc, 4.5);
  a.equal(doc.dyn.order, 'delay', 'last choice after the last node');
  a.equal(doc.dyn.aMax, 5, 'a lane that is off leaves its value');
  a.equal(lanesWriter([{ tool: 'x', pid: 'y', nodes: [{ t: 0, v: 1 }] }]), null, 'nothing to read → null');
});

registerSelfCheck('Automation: segment curvature, handle round trip, hold past the ends, snapping', (a) => {
  const nodes = normalizeNodes([{ t: 2, v: 1 }, { t: 0, v: 0, c: 0 }, { t: 4, v: 1 }]);
  a.equal(nodes[0].t, 0, 'nodes sorted by time');
  a.near(valueAt(nodes, 1), 0.5, 1e-9, 'straight segment = linear');
  a.equal(valueAt(nodes, -1), 0, 'held before the first node');
  a.equal(valueAt(nodes, 9), 1, 'held after the last node');
  const curved = [{ t: 0, v: 0, c: 4 }, { t: 1, v: 10, c: 0 }];
  a.ok(valueAt(curved, 0.5) < 5, 'c > 0 bends the segment below the straight line');
  a.near(valueAt(curved, 0), 0, 1e-9, 'curved segment starts at v₀');
  a.near(valueAt(curved, 1), 10, 1e-9, 'curved segment ends at v₁');
  for (const c of [-8, -1.5, 0.7, 6]) a.near(curvatureOf(handleOf(c)), c, 1e-6, `handle ↔ curvature round trip (c = ${c})`);
  a.equal(segmentAt(nodes, 3), 1, 'segment lookup');
  a.equal(snap(0.237, { min: 0, max: 1, step: 0.05 }), 0.25, 'value snapped to the step');
  a.equal(normalizeLane({ tool: 'x' }), null, 'a lane needs a parameter');
  const d = diffLeaves({ p: { k: 2, s: 'a' }, n: 1 }, { p: { k: 3, s: 'a' }, n: 1 });
  a.equal(JSON.stringify(d), JSON.stringify([{ path: ['p', 'k'], val: 3 }]), 'probe finds the one changed number');
  const doc = { p: { k: 2 } };
  a.ok(setPath(doc, ['p', 'k'], 5) && doc.p.k === 5, 'write at a path');
  a.ok(!setPath(doc, ['p', 'zz', 'k'], 5), 'a missing path is not created');
  a.ok(!setPath(doc, ['p', 'k'], 'x'), 'a number is not replaced by a string');
  const modes = { o: { order: 'off' } };
  a.ok(setPath(modes, ['o', 'order'], 'delay') && modes.o.order === 'delay', 'a choice writes its string value');
  const cl = normalizeLane({ tool: 'x', pid: 'c0|Mode', choices: [{ v: 'off' }, { v: 'first' }, { v: 'delay' }], nodes: [{ t: 0, v: 0 }, { t: 2, v: 2 }, { t: 4, v: 1 }] });
  a.ok(cl.min === 0 && cl.max === 2 && cl.step === 1, 'choice lane: index range 0 … n − 1, step 1');
  a.equal(laneValueAt(cl, 1.99), 0, 'choice lane holds until the next node (no interpolation)');
  a.equal(laneValueAt(cl, 2), 2, 'choice lane switches at the node');
  a.equal(choiceOf(cl, laneValueAt(cl, 9)).v, 'first', 'choice after the last node');
});
