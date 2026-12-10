/**
 * Flexatone — studios/field/field-layers.js
 * Layer 2 (studios): Field Studio vector-field layers on the absolute pitch × time plane.
 * 계층 2 (studios): 필드 스튜디오 벡터장 레이어 — 절대 음고 × 시간 평면.
 *
 * Pure: no DOM, no Web Audio. / 순수 모듈: DOM·Web Audio 없음.
 *
 * Coordinates / 좌표
 *   Every layer, node and range lives in absolute (seconds, MIDI) — one field shared by all
 *   particles, exactly what the piano roll shows. Distances use "field units":
 *     u = sec / T_REF,  w = midi / P_REF     (T_REF = 4 s, P_REF = 24 semitones)
 *   모든 레이어·노드·범위는 절대 (초, MIDI). 거리는 필드 단위(u, w)로 계산.
 *
 * Layer / 레이어
 *   { id, name, enabled, mode: 'add' | 'multiply' | 'replace', amount ∈ [−1, 3] (replace: 0 … 1 = how far it takes over),
 *     env?: { amount } (strength over the piece, field-node-env.js),
 *     range: { full, t0, t1, m0, m1 }, shape: 'rect' | 'ellipse', invert, feather (field units, 0 = hard),
 *     nodes: [{ id, type, sec, midi, strength, radius, env? }] (env: field-node-env.js), turbulence, turbFreq, fieldPhase,
 *     flowAngle (deg, +90 = pitch up), flowStrength,
 *     fn?: { on, vx, vy, vars: [{ name, value, min, max }] } — a user function added to the layer's field:
 *          V += (vx(x, y), vy(x, y)),  x = sec / T_REF,  y = (midi − 60) / P_REF  (0 at C4), field units }
 *
 * Range weight / 범위 가중치
 *   full → 1 everywhere.  Otherwise sdf of the box/ellipse in field units,
 *   w = 1 − smoothstep(0, feather, sdf)   (feather 0 = hard cut);  invert → 1 − w.
 *
 * Stack (bottom → top, list order) / 스택 (아래 → 위, 목록 순서)
 *   acc = 0
 *   add      : acc += w · amount · V_L
 *   multiply : acc *= 1 + w · amount           (−1 = silence below, +1 = double)
 *   replace  : acc  = (1 − w) · acc + w · V_L
 */

import { clamp } from '../../core/math-utils.js';
import { nodeAt, layerAmountAt } from './field-node-env.js';
import { compileFormula, syncFormulaVars } from '../../core/formula.js'; // strength / radius / position over time (node.env) / 시간에 따른 노드 값

export const T_REF = 4;
export const P_REF = 24;
export const LAYER_MODES = Object.freeze(['add', 'multiply', 'replace']);
export const LAYER_SHAPES = Object.freeze(['rect', 'ellipse']);
export const NODE_TYPES = Object.freeze(['attractor', 'repeller', 'vortex', 'dipole', 'magnet', 'lens']);
/** Gyrations per T_REF seconds of a particle in a magnetic field of strength 1. / 세기 1인 자기장에서 T_REF초당 회전 수 */
export const MAG_TURNS = 3;

let seq = 0;
const uid = (p) => { seq += 1; return `${p}_${Date.now().toString(36).slice(-4)}${seq}`; };

export function createForceNode(type = 'vortex', sec = 1.6, midi = 60) {
  return { id: uid('fn'), type: NODE_TYPES.includes(type) ? type : 'vortex', sec, midi, strength: 1.25, radius: 0.28 };
}

/** A field layer. Local layers start with a box range; the main layer covers everything. */
export function createFieldLayer(opts = {}) {
  return {
    id: opts.id || uid('fl'),
    name: opts.name || 'Field',
    enabled: true,
    mode: LAYER_MODES.includes(opts.mode) ? opts.mode : 'add',
    amount: opts.amount ?? 1,
    range: { full: true, t0: 0, t1: 4, m0: 48, m1: 72, ...(opts.range || {}) },
    shape: 'rect',
    invert: false,
    feather: opts.feather ?? 0.08,
    nodes: opts.nodes || [],
    turbulence: opts.turbulence ?? 0,
    turbFreq: opts.turbFreq ?? 3.5,
    fieldPhase: opts.fieldPhase ?? 0,
    flowAngle: opts.flowAngle ?? 0,
    flowStrength: opts.flowStrength ?? 0,
    // uniform magnetic field through the layer (out of the time × pitch plane): it turns a moving particle sideways
    // 레이어를 관통하는 균일 자기장 (시간 × 음고 평면에 수직): 움직이는 입자를 옆으로 돌림
    bField: opts.bField ?? 0,
  };
}

// --------------------------------------------------------------------------
// User function of a layer / 레이어의 사용자 함수
// --------------------------------------------------------------------------

/** Coordinates of a layer function: x = time, y = pitch (field units, y = 0 at C4). / 레이어 함수의 좌표 */
export const LAYER_FN_COORDS = Object.freeze(['x', 'y']);
/** Pitch at y = 0 of a layer function. / y = 0인 음고 */
export const LAYER_FN_MIDI0 = 60;
/** Largest speed a layer function adds (field units per unit time). / 레이어 함수가 더하는 최대 속도 */
export const LAYER_FN_MAX = 20;
const FN_VAR_DEFAULTS = Object.freeze({ value: 1, min: -2, max: 2 });

/** A new layer function: a wave along time plus a pull towards C4. / 새 레이어 함수 */
export function createLayerFn() {
  return {
    on: true,
    vx: '0',
    vy: 'a*sin(2*pi*b*x) - c*y',
    vars: [{ name: 'a', value: 0.6, min: -2, max: 2 }, { name: 'b', value: 1, min: 0, max: 4 }, { name: 'c', value: 0.5, min: -2, max: 2 }],
  };
}

/** Variables of a layer function in step with its two expressions (prune: drop unused). / 변수 목록 맞춤 */
export function syncLayerFnVars(fn, prune = false) {
  return syncFormulaVars(fn?.vars, [fn?.vx, fn?.vy], { coords: LAYER_FN_COORDS, prune, typing: !prune, defaults: FN_VAR_DEFAULTS });
}

/** Compile the two expressions (empty = 0). / 두 식 컴파일 (빈 칸 = 0) */
export function compileLayerFn(fn) {
  const names = (fn?.vars || []).map((v) => v.name);
  const one = (src) => (String(src ?? '').trim() ? compileFormula(src, names, LAYER_FN_COORDS) : { ok: true, fn: () => 0, error: null });
  return { vx: one(fn?.vx), vy: one(fn?.vy) };
}

const FN_MEMO = new WeakMap();
const fin = (v) => (Number.isFinite(v) ? clamp(v, -LAYER_FN_MAX, LAYER_FN_MAX) : 0);
/**
 * The user function of layer L at (sec, midi) — { vt, vy } in field units, or null when it has none / is off.
 * An expression with an error adds nothing. / 레이어 사용자 함수의 값 (없거나 꺼짐 → null)
 */
export function layerFnVector(L, sec, midi) {
  const F = L?.fn;
  if (!F || F.on === false) return null;
  const vars = Array.isArray(F.vars) ? F.vars : [];
  let m = FN_MEMO.get(F);
  if (!m || m.vx !== F.vx || m.vy !== F.vy || m.n !== vars.length) {
    const c = compileLayerFn(F);
    m = { vx: F.vx, vy: F.vy, n: vars.length, fx: c.vx.ok ? c.vx.fn : null, fy: c.vy.ok ? c.vy.fn : null, scope: new Float64Array(2 + vars.length) };
    FN_MEMO.set(F, m);
  }
  const sc = m.scope;
  sc[0] = sec / T_REF;
  sc[1] = (midi - LAYER_FN_MIDI0) / P_REF;
  for (let i = 0; i < vars.length; i++) sc[2 + i] = Number(vars[i].value) || 0;
  return { vt: m.fx ? fin(m.fx(sc)) : 0, vy: m.fy ? fin(m.fy(sc)) : 0 };
}

const smoothstep = (e0, e1, x) => {
  if (e1 <= e0) return x <= e0 ? 0 : 1;
  const u = clamp((x - e0) / (e1 - e0), 0, 1);
  return u * u * (3 - 2 * u);
};

/** Signed distance (field units, < 0 inside) to a layer's range. / 범위 경계까지 부호 거리 */
export function layerSdf(L, sec, midi) {
  const r = L.range || {};
  const cx = (r.t0 + r.t1) / 2 / T_REF;
  const cy = (r.m0 + r.m1) / 2 / P_REF;
  const hw = Math.max(1e-3, Math.abs(r.t1 - r.t0) / 2 / T_REF);
  const hh = Math.max(1e-3, Math.abs(r.m1 - r.m0) / 2 / P_REF);
  const dx = sec / T_REF - cx;
  const dy = midi / P_REF - cy;
  if (L.shape === 'ellipse') return (Math.hypot(dx / hw, dy / hh) - 1) * Math.min(hw, hh);
  return Math.max(Math.abs(dx) - hw, Math.abs(dy) - hh);
}

/** Influence of a layer at (sec, midi) in [0, 1]. / 레이어 영향도 */
export function layerWeight(L, sec, midi) {
  if (!L || L.enabled === false) return 0;
  if (L.range?.full !== false) return 1;
  const w = 1 - smoothstep(0, Math.max(0, L.feather || 0), layerSdf(L, sec, midi));
  return L.invert ? 1 - w : w;
}

const hash2 = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
};
function smoothNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
/** Divergence-free turbulence: v = (∂N/∂y, −∂N/∂x). / 발산 없는 컬 노이즈 */
export function curlNoise(u, w, freq, phase) {
  const eps = 0.01;
  const nx = u * freq + phase;
  const ny = w * freq - phase * 0.7;
  const dNdy = (smoothNoise(nx, ny + eps) - smoothNoise(nx, ny - eps)) / (2 * eps);
  const dNdx = (smoothNoise(nx + eps, ny) - smoothNoise(nx - eps, ny)) / (2 * eps);
  return { vt: dNdy, vy: -dNdx };
}

/**
 * A layer's own field (field units per unit time) at (sec, midi), before range and blend.
 * `mod` = region modulation { nodes, turb } (1 = unchanged).
 * 레이어 자체의 장 (범위·블렌드 적용 전).
 */
export function layerVector(L, sec, midi, mod = { nodes: 1, turb: 1 }) {
  const u = sec / T_REF;
  const w = midi / P_REF;
  let vt = 0;
  let vy = 0;
  const phase = (L.fieldPhase || 0) * Math.PI * 2;
  for (const node0 of L.nodes || []) {
    const node = nodeAt(node0, sec); // the node as it is at this moment / 이 순간의 노드
    const s = String(node.id).charCodeAt(2) || 0;
    const nx = node.sec / T_REF + 0.06 * Math.sin(phase + s);
    const ny = node.midi / P_REF + 0.06 * Math.cos(phase + s);
    const dx = nx - u;
    const dy = ny - w;
    const r2 = dx * dx + dy * dy + 0.012;
    const rad = Math.max(0.02, node.radius || 0.28);
    const str = (node.strength || 0) * Math.exp(-r2 / (2 * rad * rad)) * (mod.nodes ?? 1);
    if (node.type === 'lens') continue; // a slow zone: it bends paths, it does not push (layerIndex) / 느린 구역: 밀지 않고 경로를 휨
    if (node.type === 'magnet') continue; // no velocity of its own: it acts on moving particles (layerMagnet) / 자체 속도장 없음
    if (node.type === 'dipole') {
      // field lines of a bar magnet whose axis is the pitch axis: (3(m·r̂)r̂ − m) / 막대자석의 장선 (축 = 음고 축)
      const rx = -dx;
      const ry = -dy;
      vt += (str * 1.6 * 3 * ry * rx) / r2;
      vy += str * 1.6 * ((3 * ry * ry) / r2 - 1);
      continue;
    }
    if (node.type === 'attractor') { vt += str * dx * 2.2; vy += str * dy * 2.2; }
    else if (node.type === 'repeller') { vt -= str * dx * 2.5; vy -= str * dy * 2.5; }
    else { vt += -str * dy * 3.2; vy += str * dx * 3.2; }
  }
  const turb = (L.turbulence || 0) * (mod.turb ?? 1);
  if (turb > 0) {
    const cn = curlNoise(u, w, L.turbFreq || 3.5, phase);
    vt += turb * cn.vt * 0.6;
    vy += turb * cn.vy * 0.9;
  }
  const fs = L.flowStrength || 0;
  if (Math.abs(fs) > 1e-6) {
    const a = ((L.flowAngle || 0) * Math.PI) / 180;
    vt += fs * Math.cos(a);
    vy += fs * Math.sin(a);
  }
  const uf = layerFnVector(L, sec, midi); // the layer's own function / 레이어 사용자 함수
  if (uf) { vt += uf.vt; vy += uf.vy; }
  return { vt, vy };
}

/**
 * Magnetic field of a layer at (sec, midi): its uniform part + the magnet nodes (Gaussian spots). Signed —
 * the sign is the sense of rotation. It bends the path of a moving particle and adds no speed.
 * 레이어의 자기장: 균일 성분 + 자석 노드 (가우시안 점). 부호 = 회전 방향. 움직이는 입자의 경로를 휘게 할 뿐 속력을 더하지 않음.
 */
export function layerMagnet(L, sec, midi, mod = { nodes: 1 }) {
  let b = Number(L.bField) || 0;
  const u = sec / T_REF;
  const w = midi / P_REF;
  const phase = (L.fieldPhase || 0) * Math.PI * 2;
  for (const node0 of L.nodes || []) {
    if (node0.type !== 'magnet') continue;
    const node = nodeAt(node0, sec);
    const s = String(node.id).charCodeAt(2) || 0;
    const dx = node.sec / T_REF + 0.06 * Math.sin(phase + s) - u;
    const dy = node.midi / P_REF + 0.06 * Math.cos(phase + s) - w;
    const rad = Math.max(0.02, node.radius || 0.28);
    b += (node.strength || 0) * Math.exp(-(dx * dx + dy * dy) / (2 * rad * rad)) * (mod.nodes ?? 1);
  }
  return b;
}

/**
 * Refraction: the lens nodes of a layer make a medium in which paths travel slower (strength > 0) or faster
 * (strength < 0). Returns ln n and its gradient in field units (per T_REF seconds, per P_REF semitones).
 * A path bends toward the slower side — Fermat's principle, the law behind lenses and mirages.
 * 굴절: 렌즈 노드는 경로가 더 느리게 (세기 > 0) 또는 빠르게 가는 매질을 만든다. ln n과 그 기울기를 돌려줌.
 * 경로는 느린 쪽으로 휜다 — 페르마의 원리.
 */
export function layerIndex(L, sec, midi, mod = { nodes: 1 }, out = { ln: 0, gu: 0, gw: 0 }) {
  out.ln = 0; out.gu = 0; out.gw = 0;
  const u = sec / T_REF;
  const w = midi / P_REF;
  const phase = (L.fieldPhase || 0) * Math.PI * 2;
  for (const node0 of L.nodes || []) {
    if (node0.type !== 'lens') continue;
    const node = nodeAt(node0, sec);
    const s = String(node.id).charCodeAt(2) || 0;
    const dx = node.sec / T_REF + 0.06 * Math.sin(phase + s) - u;
    const dy = node.midi / P_REF + 0.06 * Math.cos(phase + s) - w;
    const rad = Math.max(0.02, node.radius || 0.28);
    const g = (node.strength || 0) * LENS_GAIN * Math.exp(-(dx * dx + dy * dy) / (2 * rad * rad)) * (mod.nodes ?? 1);
    out.ln += g;
    out.gu += (g * dx) / (rad * rad); // toward the node where the index rises / 굴절률이 커지는 쪽 (노드 방향)
    out.gw += (g * dy) / (rad * rad);
  }
  return out;
}
/** ln n at the centre of a lens node of strength 1. / 세기 1인 렌즈 노드 중심의 ln n */
export const LENS_GAIN = 1.5;

/** Refraction of every layer at (sec, midi). / 모든 레이어의 굴절 */
export function indexStack(layers, sec, midi, mod, out = { ln: 0, gu: 0, gw: 0 }) {
  let ln = 0;
  let gu = 0;
  let gw = 0;
  const tmp = { ln: 0, gu: 0, gw: 0 };
  for (const L of layers || []) {
    if (!(L.nodes || []).some((n) => n.type === 'lens')) continue;
    const wt = layerWeight(L, sec, midi);
    if (wt <= 1e-6 || (L.mode || 'add') === 'multiply') continue;
    const k = wt * layerAmountAt(L, sec);
    layerIndex(L, sec, midi, mod, tmp);
    ln += k * tmp.ln; gu += k * tmp.gu; gw += k * tmp.gw;
  }
  out.ln = ln; out.gu = gu; out.gw = gw;
  return out;
}

/** Magnetic field of every layer at (sec, midi) (multiply layers scale it, replace layers take over). / 모든 레이어의 자기장 */
export function magnetStack(layers, sec, midi, mod) {
  let b = 0;
  for (const L of layers || []) {
    const wt = layerWeight(L, sec, midi);
    if (wt <= 1e-6) continue;
    const mode = L.mode || 'add';
    if (mode === 'multiply') b *= 1 + wt * layerAmountAt(L, sec, 0);
    else if (mode === 'replace') { const wa = wt * clamp(layerAmountAt(L, sec), 0, 1); b = (1 - wa) * b + wa * layerMagnet(L, sec, midi, mod); }
    else b += wt * layerAmountAt(L, sec) * layerMagnet(L, sec, midi, mod);
  }
  return b;
}

/**
 * Composite of every layer at (sec, midi), field units. / 모든 레이어의 합성 (필드 단위)
 * @returns {{ vt: number, vy: number }}
 */
export function layerStack(layers, sec, midi, mod) {
  let vt = 0;
  let vy = 0;
  for (const L of layers || []) {
    const wt = layerWeight(L, sec, midi);
    if (wt <= 1e-6) continue;
    const mode = L.mode || 'add';
    if (mode === 'multiply') {
      const f = 1 + wt * layerAmountAt(L, sec, 0);
      vt *= f;
      vy *= f;
    } else if (mode === 'replace') {
      // strength of a replace layer = how far it takes over (0 … 1) / 대체 레이어의 세기 = 넘겨받는 정도
      const wa = wt * clamp(layerAmountAt(L, sec), 0, 1);
      const V = layerVector(L, sec, midi, mod);
      vt = (1 - wa) * vt + wa * V.vt;
      vy = (1 - wa) * vy + wa * V.vy;
    } else {
      const V = layerVector(L, sec, midi, mod);
      const k = wt * layerAmountAt(L, sec);
      vt += k * V.vt;
      vy += k * V.vy;
    }
  }
  return { vt, vy };
}

