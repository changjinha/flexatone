/**
 * Flexatone — core/signal-flow.js
 * Layer 0 (core): the **Signal flow** of a studio's toolboxes — a patch of cords between them, like a Max/MSP patcher.
 * Pure data + graph maths: no DOM, no audio. 계층 0 (core): 툴박스 사이의 시그널 플로우 (Max/MSP 패처처럼). 순수 데이터·그래프.
 *
 *   Flow = { custom: boolean, edges: [[from, to], …] }
 *   Nodes are toolbox keys plus two ends: SRC (the studio's monitors) and DST (Output, or the Space Studio).
 *   custom = false → the default SERIAL patch is derived from the order of the switched-on toolboxes
 *                    (SRC → ① → ② → ③ → DST), so the order tools and ▲ / ▼ keep working unchanged.
 *   custom = true  → the user's own cords. A box can have several inputs (it sums them) and several outputs
 *                    (it feeds them all): that is how a parallel branch is made. No cord = the box is unpatched.
 *   A toolbox that is switched off is bypassed: its inputs reach its outputs directly (`effectiveEdges`).
 *   꺼진 툴박스는 우회(바이패스): 그 입력이 출력으로 바로 이어짐. 입력·출력 여러 개 가능 = 병렬 분기.
 *
 * Cords never close a loop (the editor rejects them: `addEdge` → reason 'cycle').
 */

import { registerSelfCheck } from './state.js';
import { normalizePortType } from './port-types.js';

export const SRC = '@src';
export const DST = '@dst';

/** Default serial patch through `keys` (in order). / 기본 직렬 패치 */
export function serialEdges(keys) {
  const chain = [SRC, ...keys, DST];
  const out = [];
  for (let i = 0; i < chain.length - 1; i++) out.push([chain[i], chain[i + 1]]);
  return out;
}

export const createFlow = () => ({ custom: false, edges: [] });

/**
 * Result monitors of a studio (0.108.0): monitors the user adds, each showing the lines at one point of the chain —
 * `at` = SRC (as generated), a stage key (after that toolbox) or DST (as heard). Stored in the same record as the
 * cords, so they travel with the project, the undo history and Add / Replace. Up to RESULT_MAX per studio.
 * Result 모니터: 사용자가 추가하는 모니터, 각각 체인의 한 지점(at)의 선을 보여 줌. 선 기록과 같은 곳에 저장.
 */
export const RESULT_MAX = 8;
export function normalizeResults(raw) {
  const out = [];
  const ids = new Set();
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r.id !== 'string' || !/^r\d{1,4}$/.test(r.id) || ids.has(r.id)) continue;
    ids.add(r.id);
    out.push({ id: r.id, name: typeof r.name === 'string' ? r.name.slice(0, 40) : '', at: typeof r.at === 'string' && r.at ? r.at : DST });
    if (out.length >= RESULT_MAX) break;
  }
  return out;
}

/**
 * Extra stage toolboxes (0.110.0): more Discretize / vibrato boxes beside the studio's own, each with its own settings.
 * Node key `stage:<id>`. kind 'disc' → spec = a Discretize spec (modules/discretize.js); 'vib' → spec = a Voice
 * tremolo · vibrato config (core/voice-mod.js, only its vibrato lane is a stage). Up to STAGE_MAX per studio.
 * 추가 단계 툴박스: 이산화 / 비브라토 상자를 더 둠 (각자 설정). 노드 키 `stage:<id>`.
 */
export const STAGE_MAX = 8;
export const STAGE_KINDS = Object.freeze(['disc', 'vib']);
export const extraKey = (id) => `stage:${id}`;
export function normalizeStages(raw) {
  const out = [];
  const ids = new Set();
  for (const st of Array.isArray(raw) ? raw : []) {
    if (!st || typeof st.id !== 'string' || !/^s\d{1,4}$/.test(st.id) || ids.has(st.id) || !STAGE_KINDS.includes(st.kind)) continue;
    ids.add(st.id);
    out.push({ id: st.id, kind: st.kind, name: typeof st.name === 'string' ? st.name.slice(0, 40) : '', spec: st.spec && typeof st.spec === 'object' ? JSON.parse(JSON.stringify(st.spec)) : null });
    if (out.length >= STAGE_MAX) break;
  }
  return out;
}

/**
 * Extra ports of a box (0.110.0): inlets / outlets added with the box's ⋯ option in the patcher. An empty inlet can
 * take a value from elsewhere — a line of another studio (`{ studio, line }`) or an extra outlet of any box
 * (`{ studio, node, port }`). What a port DOES is not wired to the sound yet (see the I/O proposal); this is the record.
 * 추가 포트: 패처 상자의 ⋯ 옵션으로 더한 입력 / 출력. 빈 입력은 다른 스튜디오의 선이나 다른 상자의 추가 출력을 받을 수 있음.
 * 소리에는 아직 연결되지 않음 (기록).
 */
export const PORT_MAX = 6;
export function normalizePorts(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [node, p] of Object.entries(raw)) {
    if (typeof node !== 'string' || !p || typeof p !== 'object') continue;
    const clean = (list, pre, withSrc) => {
      const seen = new Set();
      const res = [];
      for (const x of Array.isArray(list) ? list : []) {
        if (!x || typeof x.id !== 'string' || !new RegExp(`^${pre}\\d{1,3}$`).test(x.id) || seen.has(x.id)) continue;
        seen.add(x.id);
        const item = { id: x.id, type: normalizePortType(x.type) }; // what it carries (core/port-types.js) / 실어 나르는 값의 형식
        if (withSrc && x.src && typeof x.src === 'object' && typeof x.src.studio === 'string') {
          item.src = { studio: x.src.studio, ...(typeof x.src.line === 'string' ? { line: x.src.line } : {}), ...(typeof x.src.node === 'string' ? { node: x.src.node } : {}), ...(typeof x.src.port === 'string' ? { port: x.src.port } : {}) };
        }
        res.push(item);
        if (res.length >= PORT_MAX) break;
      }
      return res;
    };
    const ins = clean(p.ins, 'i', true);
    const outs = clean(p.outs, 'o', false);
    if (ins.length || outs.length) out[node] = { ins, outs };
  }
  return out;
}

/** Validate a stored flow (unknown fields dropped, bad / duplicate / cyclic cords removed). / 저장된 플로우 검증 */
export function normalizeFlow(raw) {
  const flow = { custom: raw?.custom === true, edges: [], results: normalizeResults(raw?.results), stages: normalizeStages(raw?.stages), ports: normalizePorts(raw?.ports) };
  if (!flow.custom) return flow;
  for (const e of Array.isArray(raw.edges) ? raw.edges : []) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'string') continue;
    const r = addEdge(flow, e[0], e[1]);
    if (r.ok) flow.edges = r.flow.edges;
  }
  return flow;
}

const hasEdge = (edges, a, b) => edges.some((e) => e[0] === a && e[1] === b);

/** Can `to` reach `from` (so a cord from → to would close a loop)? */
function reaches(edges, start, goal) {
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length) {
    const n = stack.pop();
    if (n === goal) return true;
    for (const [a, b] of edges) if (a === n && !seen.has(b)) { seen.add(b); stack.push(b); }
  }
  return false;
}

/**
 * Add a cord. Returns { ok, flow, reason? }; reason: 'self' | 'dup' | 'cycle' | 'src-in' | 'dst-out'.
 * The input `flow` is never changed. 코드 추가 (사이클·중복·자기 연결 거부)
 */
export function addEdge(flow, from, to) {
  if (from === to) return { ok: false, flow, reason: 'self' };
  if (to === SRC) return { ok: false, flow, reason: 'src-in' };
  if (from === DST) return { ok: false, flow, reason: 'dst-out' };
  if (hasEdge(flow.edges, from, to)) return { ok: false, flow, reason: 'dup' };
  if (reaches(flow.edges, to, from)) return { ok: false, flow, reason: 'cycle' };
  return { ok: true, flow: { ...flow, custom: true, edges: [...flow.edges, [from, to]] } };
}

export function removeEdge(flow, from, to) {
  return { ...flow, custom: true, edges: flow.edges.filter((e) => !(e[0] === from && e[1] === to)) };
}

/**
 * The cords between the switched-on toolboxes, off boxes bypassed.
 * @param {{custom:boolean, edges:Array}} flow
 * @param {string[]} onKeys switched-on signal toolboxes in their group order (used for the default serial patch)
 */
export function effectiveEdges(flow, onKeys) {
  if (!flow.custom) return serialEdges(onKeys);
  const alive = new Set([SRC, DST, ...onKeys]);
  const out = [];
  const seen = new Set();
  for (const from of alive) {
    // walk forward through boxes that are not alive (off / unknown) to the next alive ones
    const stack = flow.edges.filter((e) => e[0] === from).map((e) => e[1]);
    const visited = new Set();
    while (stack.length) {
      const n = stack.pop();
      if (visited.has(n)) continue;
      visited.add(n);
      if (alive.has(n)) {
        const id = `${from}\u0000${n}`;
        if (!seen.has(id) && from !== n) { seen.add(id); out.push([from, n]); }
      } else for (const e of flow.edges) if (e[0] === n) stack.push(e[1]);
    }
  }
  return out;
}

export const inputsOf = (edges, key) => edges.filter((e) => e[1] === key).map((e) => e[0]);
export const outputsOf = (edges, key) => edges.filter((e) => e[0] === key).map((e) => e[1]);

/** A box that has neither input nor output cord (custom patch only). / 선이 하나도 없는 상자 */
export const isUnpatched = (edges, key) => !edges.some((e) => e[0] === key || e[1] === key);

/**
 * Stage of every node = length of its longest path from SRC (SRC = 0). Boxes of one stage run in PARALLEL
 * (nothing between them); a box is always after everything it receives from. Unpatched boxes get stage −1.
 * 단계 = SRC로부터 가장 긴 경로 길이. 같은 단계의 상자는 서로 독립(병렬).
 * @returns {Map<string, number>}
 */
export function stagesOf(edges, keys) {
  const stage = new Map([[SRC, 0]]);
  const order = topoOrder(edges, [SRC, ...keys, DST]);
  for (const n of order) {
    if (n === SRC) continue;
    const ins = inputsOf(edges, n).filter((k) => stage.has(k));
    stage.set(n, ins.length ? Math.max(...ins.map((k) => stage.get(k))) + 1 : -1);
  }
  return stage;
}

/** Topological order of `nodes` over `edges` (Kahn; ties keep the order of `nodes`). */
export function topoOrder(edges, nodes) {
  const indeg = new Map(nodes.map((n) => [n, 0]));
  for (const [a, b] of edges) if (indeg.has(a) && indeg.has(b)) indeg.set(b, indeg.get(b) + 1);
  const out = [];
  const queue = nodes.filter((n) => indeg.get(n) === 0);
  while (queue.length) {
    const n = queue.shift();
    out.push(n);
    for (const [a, b] of edges) if (a === n && indeg.has(b)) { indeg.set(b, indeg.get(b) - 1); if (indeg.get(b) === 0) queue.push(b); }
  }
  return out;
}

/** True when every box has exactly one input and one output in a single line SRC → … → DST. */
export function isSerial(edges, keys) {
  const sorted = (a) => JSON.stringify([...a].sort());
  return sorted(edges.map((e) => `${e[0]}>${e[1]}`)) === sorted(serialEdges(keys).map((e) => `${e[0]}>${e[1]}`));
}

// --------------------------------------------------------------------------
// Sound stages / 소리 단계
// Most toolboxes are parameter sets of one studio engine, not stages a signal passes through, so only the
// toolboxes whose ORDER changes the sound take part in the patch: the two pitch operators every studio shares.
//   Discretize (modules/discretize.js)  and  the vibrato of Voice tremolo · vibrato (core/voice-mod.js)
// Level toolboxes (gains, Lines S / M / gain, voice tremolo, output tremolo) multiply the level — any order gives
// the same sound — so they stand as one fixed "Level" band and have no ports.
// 대부분의 툴박스는 엔진 하나의 파라미터 묶음이라 패치에는 순서가 소리를 바꾸는 툴박스만 들어감: 이산화와 비브라토.
// 레벨 툴박스(게인·선 S/M/게인·보이스 트레몰로·출력 트레몰로)는 곱셈이라 순서와 무관 — 고정된 "레벨" 띠.
// --------------------------------------------------------------------------

/** Rack key → stage kind. / 랙 키 → 단계 종류 */
export const PITCH_STAGES = Object.freeze({ discretize: 'disc', 'voice-mod': 'vib', 'risset-voice-mod': 'vib' });
/** Default serial order = the order every renderer used before the patch was heard (Discretize, then vibrato). */
export const STAGE_ORDER = Object.freeze(['discretize', 'voice-mod', 'risset-voice-mod']);
export const isStageKey = (k) => Object.prototype.hasOwnProperty.call(PITCH_STAGES, k) || /^stage:s\d+$/.test(String(k));
/** Default rank of a stage box: the studio's own first, extra boxes after them in the order they were added. / 기본 순위 */
export const stageRank = (k) => { const i = STAGE_ORDER.indexOf(k); return i >= 0 ? i : 100 + (Number(String(k).slice(7)) || 0); };
/** The stage toolboxes among `keys`, in the default order. / 기본 순서의 단계 툴박스 */
export const stageKeys = (keys) => keys.filter(isStageKey).sort((a, b) => stageRank(a) - stageRank(b));
/** Studios whose renderer can play Vibrato → Discretize (Risset runs its vibrato inside its DSP loop). */
export const VIB_FIRST_STUDIOS = Object.freeze(['glissando', 'draw', 'field', 'chaos', 'wave', 'fractal', 'cloud', 'grid', 'tempo', 'space']);

let flowSource = null;
const orderListeners = new Set();
/** The UI store hands its flows to the renderers through this (core cannot import ui). / UI 저장소 연결 */
export function setFlowSource(fn) { flowSource = typeof fn === 'function' ? fn : null; }
/** A renderer cache (the Manager mixer) listens here; the store calls flowChanged after every edit. / 패치 변경 알림 */
export function onFlowSourceChange(fn) { orderListeners.add(fn); return () => orderListeners.delete(fn); }
export function flowChanged() { for (const fn of orderListeners) { try { fn(); } catch (e) { console.error(e); } } }

/**
 * The pitch order a studio's patch asks for. Read from the stored cords (not from which toolboxes are shown):
 * vibFirst = a path runs from the vibrato box to the Discretize box; parallel = both are patched but neither
 * reaches the other (not heard yet: the default order plays). Default patch → Discretize, then vibrato.
 * 패치가 요구하는 음고 순서. 저장된 선에서 읽음 (보이는 툴박스와 무관). 병렬은 아직 기본 순서로 들림.
 * @returns {{ vibFirst: boolean, parallel: boolean, supported: boolean }}
 */
export function pitchOrder(studio, flowIn = undefined) {
  const supported = VIB_FIRST_STUDIOS.includes(studio);
  const flow = flowIn !== undefined ? flowIn : flowSource?.(studio);
  if (!flow?.custom) return { vibFirst: false, parallel: false, supported };
  const nodes = new Set(flow.edges.flat());
  const vib = ['voice-mod', 'risset-voice-mod'].find((k) => nodes.has(k));
  if (!vib || !nodes.has('discretize')) return { vibFirst: false, parallel: false, supported };
  const vd = reaches(flow.edges, vib, 'discretize');
  const dv = reaches(flow.edges, 'discretize', vib);
  return { vibFirst: vd && supported, parallel: !vd && !dv, supported };
}

/**
 * The PITCH PROGRAM of a studio (0.110.0): what its patch plays. Every path from the monitors (SRC) to the output
 * (DST) is a BRANCH — the stage toolboxes on it, in order. One branch = a serial chain; several = the voices are played
 * once per branch at 1 / N level and summed (a parallel patch, like Max/MSP: a box with two outgoing cords feeds two
 * chains). No path to the output = silent. Boxes that are not stage toolboxes of this studio pass the signal through.
 * Default patch → one branch: Discretize, vibrato, then the extra stage boxes in the order they were added.
 * `isDefault` = exactly the order every renderer plays without a program (Discretize → vibrato, no extras).
 * 피치 프로그램: SRC → DST의 모든 경로가 가지(branch). 가지 하나 = 직렬, 여럿 = 가지마다 1/N 크기로 연주해 합침(병렬).
 * 출력까지 경로가 없으면 무음. 기본 패치 = 이산화 → 비브라토 → 추가 단계(추가한 순서).
 * @returns {{ isDefault: boolean, branches: Array<{ keys: string[] }>, stages: Array, supported: boolean, key: string }}
 */
const BRANCH_MAX = 16;
const progCache = new Map();
let progVersion = 0;
onFlowSourceChange(() => { progVersion++; progCache.clear(); });
export const vibKeyOf = (studio) => (studio === 'risset' ? 'risset-voice-mod' : 'voice-mod');
export function pitchProgram(studio, flowIn = undefined) {
  if (flowIn === undefined && progCache.has(studio)) return progCache.get(studio);
  const flow = flowIn !== undefined ? normalizeFlow(flowIn) : normalizeFlow(flowSource?.(studio));
  const supported = VIB_FIRST_STUDIOS.includes(studio);
  const vib = vibKeyOf(studio);
  // a box the patch does not mention (switched on after the patch was made) has no cords: it is not played
  // 패치에 없는 상자는 선이 없으므로 연주되지 않음
  const branches = pathsTo(flow, studio, DST);
  const isDefault = branches.length === 1 && branches[0].keys.join() === `discretize,${vib}`;
  const out = {
    isDefault: isDefault || !supported,
    branches: supported ? branches : [{ keys: ['discretize', vib] }],
    stages: flow.stages,
    supported,
    key: isDefault || !supported ? '' : `${JSON.stringify(branches.map((b) => b.keys))}|${JSON.stringify(flow.stages)}`,
  };
  if (flowIn === undefined) progCache.set(studio, out);
  return out;
}

/** The cords a studio's flow stands for (the default = the serial chain of its stage boxes). / 플로우의 선 */
function flowEdges(flow, studio) {
  if (flow.custom) return flow.edges;
  return serialEdges(['discretize', vibKeyOf(studio), ...flow.stages.map((st) => extraKey(st.id))]);
}
/** Every path SRC → target as the stage boxes on it (target included when it is a box). / SRC → 목표의 모든 경로 */
function pathsTo(flow, studio, target) {
  const known = new Set(['discretize', vibKeyOf(studio), ...flow.stages.map((st) => extraKey(st.id))]);
  const edges = flowEdges(flow, studio);
  const out = [];
  if (target === SRC) return [{ keys: [] }];
  const walk = (node, keys, seen) => {
    if (out.length >= BRANCH_MAX) return;
    if (node === target) { out.push({ keys }); return; }
    for (const [a, b] of edges) {
      if (a !== node || seen.has(b)) continue;
      walk(b, known.has(b) ? [...keys, b] : keys, new Set([...seen, b]));
    }
  };
  walk(SRC, [], new Set([SRC]));
  return out;
}

/**
 * The program up to one point of the chain (a monitor's own Play, the Result monitors): SRC = nothing applied,
 * a box = every path from the monitors to that box (the box included), DST = the whole program.
 * 체인의 한 지점까지의 프로그램 (모니터별 재생, Result 모니터): SRC = 아무것도, 상자 = 그 상자까지의 모든 경로, DST = 전체.
 */
export function programAt(studio, at, flowIn = undefined) {
  if (at === DST || at == null) return pitchProgram(studio, flowIn);
  const flow = normalizeFlow(flowIn !== undefined ? flowIn : flowSource?.(studio));
  const supported = VIB_FIRST_STUDIOS.includes(studio);
  let branches = pathsTo(flow, studio, at);
  if (!branches.length && at !== SRC) branches = [{ keys: [] }]; // a box off the patch shows / plays the line as generated / 패치 밖 상자 = 만든 그대로
  if (!supported) branches = at === SRC ? [{ keys: [] }] : [{ keys: ['discretize', vibKeyOf(studio)] }];
  return { isDefault: false, branches, stages: flow.stages, supported, key: `@${at}|${JSON.stringify(branches.map((b) => b.keys))}|${JSON.stringify(flow.stages)}` };
}

/** Key part for render caches: '' in the default order. / 렌더 캐시 키 조각 */
export const pitchOrderKey = (studio) => pitchProgram(studio).key || (pitchOrder(studio).vibFirst ? 'vib>disc' : '');

/** Boxes that can run side by side: groups of ≥ 2 boxes sharing a stage. / 병렬로 도는 상자 묶음 */
export function parallelGroups(edges, keys) {
  const st = stagesOf(edges, keys);
  const by = new Map();
  for (const k of keys) { const s = st.get(k); if (s > 0) by.set(s, [...(by.get(s) || []), k]); }
  return [...by.values()].filter((g) => g.length > 1);
}

registerSelfCheck('Signal flow: serial default, multi in / out, cycles, bypass, stages', (a) => {
  const keys = ['a', 'b', 'c'];
  a.equal(JSON.stringify(serialEdges(keys)), JSON.stringify([[SRC, 'a'], ['a', 'b'], ['b', 'c'], ['c', DST]]), 'serial patch');
  a.ok(isSerial(serialEdges(keys), keys), 'serial recognised');
  a.equal(JSON.stringify(serialEdges([])), JSON.stringify([[SRC, DST]]), 'empty studio: monitors → output');
  // a parallel patch: SRC → a, SRC → b, a → c, b → c, c → DST  (c has two inputs, SRC two outputs)
  let f = { custom: true, edges: serialEdges(keys) };
  f = removeEdge(f, 'a', 'b');
  let r = addEdge(f, SRC, 'b');
  a.ok(r.ok, 'second output from the monitors');
  f = r.flow;
  r = addEdge(f, 'a', 'c');
  a.ok(r.ok, 'a → c');
  f = r.flow;
  const edges = effectiveEdges(f, keys);
  a.equal(inputsOf(edges, 'c').sort().join(), 'a,b', 'c has two inputs');
  a.equal(outputsOf(edges, SRC).sort().join(), 'a,b', 'monitors feed two boxes');
  const st = stagesOf(edges, keys);
  a.equal(st.get('a'), 1, 'a stage 1');
  a.equal(st.get('b'), 1, 'b stage 1 (parallel with a)');
  a.equal(st.get('c'), 2, 'c after both');
  a.equal(st.get(DST), 3, 'output last');
  a.equal(JSON.stringify(parallelGroups(edges, keys)), '[["a","b"]]', 'a ‖ b');
  // rejections / 거부
  a.equal(addEdge(f, 'c', 'a').reason, 'cycle', 'loop refused');
  a.equal(addEdge(f, 'a', 'c').reason, 'dup', 'duplicate refused');
  a.equal(addEdge(f, 'a', 'a').reason, 'self', 'self refused');
  a.equal(addEdge(f, 'a', SRC).reason, 'src-in', 'nothing goes into the monitors');
  a.equal(addEdge(f, DST, 'a').reason, 'dst-out', 'nothing leaves the output');
  a.equal(f.edges.length, 5, 'input flow untouched by failed / pure calls');
  // bypass: switch b off → a → c still reaches c through b? (b is off: SRC → b → c becomes SRC → c) / 바이패스
  const byp = effectiveEdges(f, ['a', 'c']);
  a.ok(byp.some((e) => e[0] === SRC && e[1] === 'c'), 'off box bypassed: monitors → c');
  a.ok(!byp.some((e) => e[0] === 'b' || e[1] === 'b'), 'off box has no cord');
  // unpatched + normalize / 미연결, 검증
  a.ok(isUnpatched([[SRC, 'a'], ['a', DST]], 'z'), 'unpatched box');
  const n = normalizeFlow({ custom: true, edges: [['a', 'b'], ['b', 'a'], ['a', 'b'], ['x'], 5, [SRC, 'a']] });
  a.equal(n.edges.length, 2, 'cycle, duplicate and junk dropped');
  a.equal(normalizeFlow({ custom: 'yes', edges: [['a', 'b']] }).custom, false, 'custom must be true');
  // Result monitors / Result 모니터
  const rs = normalizeResults([{ id: 'r1', name: 'A', at: 'discretize' }, { id: 'r1', at: SRC }, { id: 'x' }, { id: 'r2' }]);
  a.equal(rs.map((r) => `${r.id}@${r.at}`).join(), `r1@discretize,r2@${DST}`, 'results: duplicate / bad ids dropped, default = as heard');
  a.equal(normalizeFlow({ custom: false, results: [{ id: 'r3', at: SRC }] }).results.length, 1, 'results kept on the default patch');
  a.equal(addEdge({ custom: true, edges: [], results: rs }, SRC, 'a').flow.results.length, 2, 'editing cords keeps the results');
  // pitch order of the sound stages / 소리 단계의 음고 순서
  a.equal(stageKeys(['grid-timbre', 'voice-mod', 'discretize', 'studio-tremolo']).join(), 'discretize,voice-mod', 'only the pitch stages, default order');
  a.equal(pitchOrder('grid', { custom: false, edges: [] }).vibFirst, false, 'default patch: Discretize, then vibrato');
  const vd = { custom: true, edges: [[SRC, 'voice-mod'], ['voice-mod', 'discretize'], ['discretize', DST]] };
  a.equal(pitchOrder('grid', vd).vibFirst, true, 'vibrato → Discretize');
  const via = { custom: true, edges: [[SRC, 'voice-mod'], ['voice-mod', 'grid-timbre'], ['grid-timbre', 'discretize'], ['discretize', DST]] };
  a.equal(pitchOrder('grid', via).vibFirst, true, 'through an old non-stage box');
  a.equal(pitchOrder('risset', { custom: true, edges: [[SRC, 'risset-voice-mod'], ['risset-voice-mod', 'discretize'], ['discretize', DST]] }).vibFirst, false, 'Risset: not playable yet');
  const par = pitchOrder('draw', { custom: true, edges: [[SRC, 'voice-mod'], [SRC, 'discretize'], ['voice-mod', DST], ['discretize', DST]] });
  a.ok(!par.vibFirst && par.parallel, 'parallel = flagged');
  // pitch program / 피치 프로그램
  a.ok(pitchProgram('draw', { custom: false, edges: [] }).isDefault, 'default patch = the default program');
  const pp = pitchProgram('draw', { custom: true, edges: [[SRC, 'voice-mod'], [SRC, 'discretize'], ['voice-mod', DST], ['discretize', DST]] });
  a.equal(pp.branches.map((b) => b.keys.join('>')).sort().join(' | '), 'discretize | voice-mod', 'parallel = two branches');
  a.ok(!pp.isDefault && pp.key, 'parallel has a render key');
  const ex = pitchProgram('grid', { custom: false, edges: [], stages: [{ id: 's1', kind: 'disc', spec: { on: true } }] });
  a.equal(ex.branches[0].keys.join('>'), 'discretize>voice-mod>stage:s1', 'an extra box joins the default chain at its end');
  a.equal(pitchProgram('grid', { custom: true, edges: [[SRC, 'discretize']] }).branches.length, 0, 'no path to the output = silent');
  a.equal(pitchProgram('draw', { custom: true, edges: [[SRC, 'voice-mod'], ['voice-mod', 'discretize'], ['discretize', DST], [SRC, DST]] }).branches.length, 2, 'a dry cord is a branch of its own');
  a.ok(pitchProgram('risset', { custom: true, edges: [[SRC, DST]] }).isDefault, 'Risset keeps its own order');
  a.equal(normalizePorts({ discretize: { ins: [{ id: 'i1', src: { studio: 'chaos', line: 'x' } }, { id: 'bad' }], outs: [{ id: 'o1' }] } }).discretize.ins.length, 1, 'ports: bad ids dropped');
  a.equal(normalizePorts({ discretize: { ins: [{ id: 'i1', type: 'P' }], outs: [{ id: 'o1' }] } }).discretize.ins[0].type.count, 'voices', 'ports: a type is kept (preset name accepted)');
  a.equal(normalizePorts({ discretize: { outs: [{ id: 'o1' }] } }).discretize.outs[0].type.kind, 'function', 'ports: no type = a control curve');
  a.equal(normalizeStages([{ id: 's1', kind: 'disc' }, { id: 's2', kind: 'nope' }]).length, 1, 'stages: unknown kind dropped');
  a.equal(programAt('draw', SRC, { custom: false, edges: [] }).branches[0].keys.length, 0, 'at the monitors: nothing applied');
  a.equal(programAt('draw', 'discretize', { custom: false, edges: [] }).branches[0].keys.join(), 'discretize', 'after Discretize (default chain)');
  a.equal(programAt('draw', 'discretize', { custom: true, edges: [[SRC, 'voice-mod'], ['voice-mod', 'discretize'], [SRC, 'discretize'], ['discretize', DST]] }).branches.map((b) => b.keys.join('>')).sort().join(' | '), 'discretize | voice-mod>discretize', 'two paths into Discretize');
}, { group: 'state' });
