/**
 * Flexatone — studios/stack-ports.js
 * Layer 2 (studios): what each studio SENDS over a stack link (core/stack-config.js), and the resolver the
 * engines reach through core/stack-port.js. A sender is always read baked: its lines are its Send lines, its
 * field is a grid sampled from its bake — the receiver never runs the sender's physics.
 * 계층 2 (studios): 각 스튜디오가 스택 연결로 **보내는** 것과, 엔진이 core/stack-port.js를 통해 닿는 리졸버.
 * 보내는 쪽은 항상 구운 상태로 읽음: 선 = 보내기 선, 장 = 굽기에서 뽑은 격자.
 *
 *   Wave   field 'abs' = |u| / max · 'u' = u / max (signed) · 'energy' = √(W / max)      (the baked matrix itself)
 *   Field  field 'index' = ln n of its lens nodes / LENS_GAIN, clamped to ±1              (96 × 96 over its particles)
 *   lines  every studio with Send lines (studios/trajectory-link.js), without the mean line
 * To add a sender: registerFieldPort(studio, { qtys, grid(doc, qty) }) and list the quantities in
 * core/stack-config.js STACK_QTYS.
 */

import { setStackResolver, flushStackPorts, hashNums } from '../core/stack-port.js';
import { clamp } from '../core/math-utils.js';
import { subscribe, registerSelfCheck } from '../core/state.js';
import { getInstance, getInstanceDoc } from '../core/manager-state.js';
import { STACK_QTYS, normalizeStackIn } from '../core/stack-config.js';
import { listSourceLines, isTrajectorySource, MEAN_LINE } from './trajectory-link.js';
import { resolveWaveDoc } from './wave-studio.js';
import { bakeWaveDetached, createDefaultWaveParams, sanitizeWaveParams, simulateWave, waveSignature, WAVE_STACK_LN } from './wave/wave-engine.js';
import { indexStack, LENS_GAIN, createFieldLayer, createForceNode } from './field/field-layers.js';
import { VectorFieldPluginEngine, particleFrame, createDefaultFieldParams, createParticleVoice, migrateFieldDoc, fieldPhysicsSignature, FIELD_PITCH_MIN, FIELD_PITCH_MAX } from './field/vector-field-engine.js';
import { stackPorts, gridAt, gridGrad } from '../core/stack-port.js';

const ports = new Map();

/** Register what a studio sends as a field. / 스튜디오가 장으로 보내는 것 등록 */
export function registerFieldPort(studio, port) {
  if (!port || typeof port.grid !== 'function') throw new TypeError(`registerFieldPort(${studio}): grid(doc, qty) required`);
  ports.set(studio, port);
}
export const hasFieldPort = (studio) => ports.has(studio);

function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${str.length}.${(h >>> 0).toString(36)}`;
}

/** The field grid an instance sends (null when it sends none). / 인스턴스가 보내는 장 격자 */
export function portGrid(instId, qty) {
  const inst = getInstance(instId);
  const port = inst ? ports.get(inst.studio) : null;
  if (!port) return null;
  const q = (STACK_QTYS[inst.studio] || []).includes(qty) ? qty : (STACK_QTYS[inst.studio] || [])[0];
  try { return port.grid(getInstanceDoc(inst), q) || null; } catch (err) { console.error(`[Flexatone] stack port ${inst.studio}:`, err); return null; }
}

/** The lines an instance sends: [{ key, name, color, pts }] (no mean line). / 인스턴스가 보내는 선 */
export function portLines(instId) {
  const inst = getInstance(instId);
  if (!inst || !isTrajectorySource(inst.studio)) return [];
  return listSourceLines(inst.studio, inst.id).filter((l) => l.key !== MEAN_LINE);
}

function linesSig(lines) {
  const flat = [];
  for (const l of lines) { flat.push(l.pts.length); for (let i = 0; i < l.pts.length; i += Math.max(1, Math.floor(l.pts.length / 64))) flat.push(l.pts[i].t, l.pts[i].m); }
  return hashNums(flat);
}

// what a sender bakes may have changed with any edit: resolve again at the next question / 어떤 편집이든 보내는 쪽이 바뀌었을 수 있음
subscribe(() => flushStackPorts());

// --------------------------------------------------------------------------
// Wave: the baked matrix / 웨이브: 구운 행렬
// --------------------------------------------------------------------------

const waveGrids = new WeakMap(); // bake → { qty → grid }
const WAVE_GRID_NT = 720;

export function waveGrid(p, qty) {
  const bake = bakeWaveDetached(p);
  let per = waveGrids.get(bake);
  if (!per) waveGrids.set(bake, per = {});
  if (per[qty]) return per[qty];
  const { N, frames } = bake;
  const stride = Math.max(1, Math.ceil(frames / WAVE_GRID_NT));
  const nt = Math.floor((frames - 1) / stride) + 1;
  const data = new Float32Array(nt * N);
  const iu = 1 / (bake.uMax || 1);
  const iw = 1 / (bake.wMax || 1);
  for (let f = 0; f < nt; f++) {
    const src = f * stride * N;
    const dst = f * N;
    for (let i = 0; i < N; i++) {
      const u = bake.U[src + i] * iu;
      data[dst + i] = qty === 'u' ? u : qty === 'energy' ? Math.sqrt(Math.max(0, bake.W[src + i] * iw)) : u < 0 ? -u : u;
    }
  }
  const t1 = ((nt - 1) * stride) / bake.rate;
  const grid = { sig: `w:${qty}:${hashStr(bake.sig)}:${bake.pLo}:${bake.dp}`, t0: 0, t1: t1 > 0 ? t1 : 1, m0: bake.pLo, m1: bake.pLo + (N - 1) * bake.dp, nt, nm: N, data };
  per[qty] = grid;
  return grid;
}
registerFieldPort('wave', { grid: (doc, qty) => waveGrid(resolveWaveDoc(doc), qty) });

// --------------------------------------------------------------------------
// Field: the refractive index of its lens nodes / 필드: 렌즈 노드의 굴절률
// --------------------------------------------------------------------------

const FIELD_GRID_N = 96;
let fieldMemo = { key: '', grid: null };

export function fieldIndexGrid(doc) {
  const p = migrateFieldDoc({ ...createDefaultFieldParams(), ...(doc && typeof doc === 'object' ? doc : {}) });
  const layers = p.layers || [];
  let t1 = 1;
  let m0 = Infinity;
  let m1 = -Infinity;
  for (const v of p.voices || []) {
    const fr = particleFrame(v);
    t1 = Math.max(t1, fr.start + fr.dur);
    m0 = Math.min(m0, fr.m0, fr.m0 + fr.span);
    m1 = Math.max(m1, fr.m0, fr.m0 + fr.span);
  }
  for (const L of layers) for (const n of L.nodes || []) if (n.type === 'lens') { t1 = Math.max(t1, n.sec + 1); m0 = Math.min(m0, n.midi - 6); m1 = Math.max(m1, n.midi + 6); }
  if (!Number.isFinite(m0)) { m0 = 36; m1 = 84; }
  m0 = clamp(m0 - 12, FIELD_PITCH_MIN, FIELD_PITCH_MAX - 1);
  m1 = clamp(m1 + 12, m0 + 1, FIELD_PITCH_MAX);
  const key = JSON.stringify([layers, t1, m0, m1]);
  if (fieldMemo.key === key) return fieldMemo.grid;
  const n = FIELD_GRID_N;
  const data = new Float32Array(n * n);
  const tmp = { ln: 0, gu: 0, gw: 0 };
  const mod = { nodes: 1, turb: 1 };
  for (let i = 0; i < n; i++) {
    const sec = (i / (n - 1)) * t1;
    for (let j = 0; j < n; j++) {
      indexStack(layers, sec, m0 + (j / (n - 1)) * (m1 - m0), mod, tmp);
      data[i * n + j] = clamp(tmp.ln / LENS_GAIN, -1, 1);
    }
  }
  const grid = { sig: `f:index:${hashStr(key)}`, t0: 0, t1, m0, m1, nt: n, nm: n, data };
  fieldMemo = { key, grid };
  return grid;
}
registerFieldPort('field', { grid: (doc) => fieldIndexGrid(doc) });

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

registerSelfCheck('Stack port: grid sampling — value, gradient, zero outside', (a) => {
  const n = 5;
  const data = new Float32Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) data[i * n + j] = 0.1 * i + 0.2 * j; // v = 0.1·t/1 + 0.2·(m − 60)/3
  const g = { sig: 't', t0: 0, t1: 4, m0: 60, m1: 72, nt: n, nm: n, data };
  a.near(gridAt(g, 2, 66), 0.1 * 2 + 0.2 * 2, 1e-6, 'value at a node');
  a.near(gridAt(g, 1.5, 64.5), 0.1 * 1.5 + 0.2 * 1.5, 1e-6, 'bilinear between nodes');
  a.equal(gridAt(g, -0.1, 66), 0, 'zero before the box');
  a.equal(gridAt(g, 2, 73), 0, 'zero above the box');
  const d = gridGrad(g, 2, 66);
  a.near(d.dt, 0.1, 1e-6, 'gradient per second');
  a.near(d.dm, 0.2 / 3, 1e-6, 'gradient per semitone');
});

registerSelfCheck('Stack link Wave → Field: uniform field leaves paths alone; index bends toward the wave; force pulls; mask gates the layers', (a) => {
  // a hand-made sender: a Gaussian ridge at MIDI 66 for all times, or a constant / 손으로 만든 보내는 쪽
  const mk = (fn) => {
    const n = 64;
    const data = new Float32Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) data[i * n + j] = fn(48 + (j / (n - 1)) * 36);
    return { sig: `test${Math.random()}`, t0: 0, t1: 20, m0: 48, m1: 84, nt: n, nm: n, data };
  };
  const ridge = mk((m) => Math.exp(-((m - 66) ** 2) / (2 * 3 * 3)));
  const flat = mk(() => 0.7);
  const v = { ...createParticleVoice(0, 'pv_test'), f0Midi: 60, f1Midi: 72, startTime: 0, duration: 4 };
  const base = { ...createDefaultFieldParams(), voices: [v], layers: [], guideAttraction: 0, wellGrid: 'none' };
  const run = (grid, use, amount, extra = {}) => {
    const stackIn = normalizeStackIn([{ id: 'l1', from: 'x', use, qty: 'abs', amount }], 'field');
    let out;
    withResolver(() => ({ sig: grid.sig, grid }), () => { out = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.25, v, { ...base, ...extra, stackIn }, base.guiding, []); });
    return out;
  };
  const none = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.25, v, base, base.guiding, []);
  // y = 0.25 → MIDI 63: below the ridge at 66 / 리지(66) 아래
  const uni = run(flat, 'index', 1);
  a.near(uni.gy, none.gy, 1e-9, 'a uniform index has no gradient: paths stay straight');
  a.near(uni.vy, none.vy, 1e-9, 'a uniform force field pulls nowhere');
  const idx = run(ridge, 'index', 1);
  a.ok(idx.gy > 1e-3, `index gradient points up toward the ridge (${idx.gy.toFixed(4)})`);
  a.near(idx.ln, LENS_GAIN * Math.exp(-(9) / 18), 0.02, 'ln n = amount · LENS_GAIN · field');
  a.ok(run(ridge, 'index', -1).gy < -1e-3, 'negative amount bends away');
  const f = run(ridge, 'force', 1);
  a.ok(f.vy > none.vy + 1e-3, `force pulls toward the ridge (${(f.vy - none.vy).toFixed(4)})`);
  a.ok(run(ridge, 'force', -1).vy < none.vy - 1e-3, 'negative amount pushes away');
  // mask: a flow layer acts fully on the ridge, hardly far from it / 마스크: 흐름 레이어가 리지 위에서만 작용
  const flow = { ...createFieldLayer({ name: 'flow' }), nodes: [], turbulence: 0, flowAngle: 90, flowStrength: 1 };
  const plain = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.25, v, { ...base, layers: [flow] }, base.guiding, []);
  a.ok(plain.vy > none.vy + 1e-3, 'the flow layer pushes up by itself');
  const far = { ...v, f0Midi: 50, f1Midi: 54 };
  const stackIn = normalizeStackIn([{ id: 'l1', from: 'x', use: 'mask', qty: 'abs', amount: 1 }], 'field');
  let on;
  let off;
  withResolver(() => ({ sig: ridge.sig, grid: ridge }), () => {
    on = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.5, v, { ...base, layers: [flow], stackIn }, base.guiding, []).vy; // MIDI 66
    off = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.5, far, { ...base, voices: [far], layers: [flow], stackIn }, base.guiding, []).vy; // MIDI 52
  });
  const onPlain = VectorFieldPluginEngine.evaluateFieldAt(0.5, 0.5, v, { ...base, layers: [flow] }, base.guiding, []).vy;
  a.near(on, onPlain, Math.abs(onPlain) * 0.05 + 1e-6, 'on the ridge the layer acts fully');
  a.ok(Math.abs(off) < Math.abs(onPlain) * 0.05, 'far from the ridge the layer is masked out');
  // the bake signature follows what the link carries / 굽기 서명이 연결이 실어 오는 것을 따라감
  let s1;
  let s2;
  const cfg = { ...base, stackIn: normalizeStackIn([{ id: 'l1', from: 'x', use: 'index', amount: 1 }], 'field') };
  withResolver(() => ({ sig: 'A', grid: ridge }), () => { s1 = fieldPhysicsSignature(cfg); });
  withResolver(() => ({ sig: 'B', grid: ridge }), () => { s2 = fieldPhysicsSignature(cfg); });
  a.ok(s1 !== s2, 'another sender bake → another signature');
  a.equal(fieldPhysicsSignature(base), fieldPhysicsSignature({ ...base, stackIn: undefined }), 'no links: the old signature');
  void createForceNode;
});

registerSelfCheck('Stack link Field → Wave: a line drives a moving source; a shared medium slows the wave', (a) => {
  const base = sanitizeWaveParams({ ...createDefaultWaveParams(), eq: 'wave', Nx: 96, pLo: 48, pHi: 84, length: 4, bakeRate: 30, init: [], drivers: [], boundary: 'absorbing', damping: 0 });
  const quiet = simulateWave(base);
  let qmax = 0;
  for (let i = 0; i < quiet.U.length; i++) qmax = Math.max(qmax, Math.abs(quiet.U[i]));
  a.ok(qmax < 1e-9, 'no shapes, no drivers: silence');
  // driver: a line rising from 54 to 78 over 4 s / 선: 4초 동안 54 → 78
  const line = { key: 'l', pts: [{ t: 0, m: 54 }, { t: 4, m: 78 }] };
  const withDrv = { ...base, stackIn: normalizeStackIn([{ id: 'd', from: 'x', use: 'driver', amount: 1 }], 'wave') };
  let bake;
  let sigA;
  withResolver(() => ({ sig: 'L1', lines: [line] }), () => { sigA = waveSignature(withDrv); bake = simulateWave(withDrv, sigA); });
  a.ok(bake.finite, 'finite');
  // the loudest bin of a late frame is near where the source is then / 늦은 프레임에서 가장 큰 칸이 그때의 음원 근처
  const at = (sec) => {
    const f = Math.round(sec * bake.rate);
    let best = 0;
    let bi = 0;
    for (let i = 0; i < bake.N; i++) { const u = Math.abs(bake.U[f * bake.N + i]); if (u > best) { best = u; bi = i; } }
    return { m: bake.pLo + bi * bake.dp, amp: best };
  };
  a.ok(at(3).amp > 1e-4, 'the line sounds');
  a.ok(at(0.5).m < at(3.5).m, `the source moved up with the line (${at(0.5).m.toFixed(1)} → ${at(3.5).m.toFixed(1)})`);
  let sigB;
  withResolver(() => ({ sig: 'L2', lines: [line] }), () => { sigB = waveSignature(withDrv); });
  a.ok(sigA !== sigB, 'another line → another signature');
  a.equal(waveSignature(base), waveSignature({ ...base, stackIn: undefined }), 'no links: the old signature');
  // medium: a pulse crosses a slow slab later than free space / 느린 판을 지나는 펄스는 더 늦게 도착
  const pulse = sanitizeWaveParams({ ...base, length: 6, speed: 12, init: [{ kind: 'gauss', x: 0.2, width: 2, amp: 1, mode: 3, velocity: 1 }] });
  const n = 32;
  const slab = { sig: 'slab', t0: 0, t1: 10, m0: 48, m1: 84, nt: n, nm: n, data: new Float32Array(n * n).fill(1) };
  const arrive = (bk) => {
    const bin = Math.round(0.8 * (bk.N - 1));
    for (let f = 0; f < bk.frames; f++) if (Math.abs(bk.U[f * bk.N + bin]) > 0.2 * bk.uMax) return f / bk.rate;
    return Infinity;
  };
  const free = simulateWave(pulse);
  let slow;
  const med = { ...pulse, stackIn: normalizeStackIn([{ id: 'm', from: 'x', use: 'medium', qty: 'index', amount: 0.5 }], 'wave') };
  withResolver(() => ({ sig: 'slab', grid: slab }), () => { slow = simulateWave(med, waveSignature(med)); });
  const t0 = arrive(free);
  const t1 = arrive(slow);
  a.ok(Number.isFinite(t0) && Number.isFinite(t1), `both arrive (${t0}, ${t1})`);
  a.near(t1 / t0, Math.exp(0.5 * WAVE_STACK_LN), 0.25, 'slower by n = exp(amount · 1.5)');
});

/** Run fn with a stand-in resolver (self-checks), then put the real one back. / 임시 리졸버로 실행 */
function withResolver(fn, body) {
  setStackResolver(fn);
  flushStackPorts();
  try { body(); } finally { setStackResolver(realResolver); flushStackPorts(); }
}
function realResolver(link) {
  const inst = getInstance(link.from);
  if (!inst) return null;
  if (link.use === 'driver') {
    const lines = portLines(inst.id).map((l) => ({ key: l.key, pts: l.pts }));
    return lines.length ? { sig: linesSig(lines), lines } : null;
  }
  const grid = portGrid(inst.id, link.qty);
  return grid ? { sig: grid.sig, grid } : null;
}
setStackResolver(realResolver);
void stackPorts;
