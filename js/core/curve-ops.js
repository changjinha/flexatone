/**
 * Flexatone — core/curve-ops.js
 * Function operators: a short chain of operations applied to any curve object (`obj.ops`), beside its
 * engine. Each operator takes the function so far, F(t), and returns a new function — so the chain is a
 * composition, and the order of the list is the order of application.
 * 함수 연산자: 곡선 객체(`obj.ops`)에 엔진과 나란히 붙는 짧은 연산 사슬. 각 연산자는 지금까지의 함수 F(t)를
 * 받아 새 함수를 돌려주므로 사슬은 합성이며, 목록 순서가 적용 순서.
 *
 *   warp     F(w(t))                 time warp by another engine g: w = t + amount·(g(t) − t)   (f∘g)
 *   repeat   F(frac(n·t))            n repeats — loop, stairs (rising by 1/n each) or ping-pong
 *   wobble   F(t) + a·sin(2πft)·win  an oscillation added on top (ramp + vibration)
 *   quantize round(F·N)/N            N value steps, blended by amount
 *   smooth   mean of F over ±w/2     moving average in time
 *   fold     into [lo, hi]           clamp, fold (reflect) or wrap — makes any curve bounded
 *   induct   ÿ = ω²(F − y) − 2ζω·ẏ   inertia: the curve resists change (like current in a coil), lags, and may ring
 *   fractalize  G = F + d·(G − b)(u)  small copies of the curve on itself (b = chord of F, u = {n·t}); ends kept
 *
 * Also here: the sample table of engine 16 "Line" (a pitch line of a studio used as a function).
 * Pure functions, no imports beyond math-utils. / 순수 함수.
 */

import { clamp } from './math-utils.js';

export const CURVE_OP_TYPES = Object.freeze(['warp', 'repeat', 'wobble', 'quantize', 'smooth', 'fold', 'induct', 'fractalize']);
export const MAX_CURVE_OPS = 6;
/** Engines a warp can use as its time map (default parameters; all run 0 → 1). / 시간 왜곡에 쓰는 엔진 */
export const OP_WARP_ENGINES = Object.freeze(['harmonic', 'expo', 'bezier', 'plateau', 'ratchet', 'bounce', 'damped', 'anticipation', 'flow']);
export const OP_REPEAT_MODES = Object.freeze(['loop', 'stairs', 'pingpong']);
export const OP_FOLD_MODES = Object.freeze(['clamp', 'fold', 'wrap']);
export const OP_FRACTAL_SIGNS = Object.freeze(['same', 'alternate']);
/** Samples of a stored line (engine 16). / 저장되는 선의 표본 수 */
export const LINE_SAMPLES = 128;
export const LINE_FITS = Object.freeze(['ends', 'range']);

const OP_LIMIT = 12;
const SMOOTH_TAPS = 9;
const INDUCT_MIN_STEPS = 96; // steps over the whole curve / 곡선 전체의 스텝 수
const INDUCT_MAX_STEPS = 480;

const R = (key, min, max, step, def, extra = {}) => ({ key, type: 'range', labelKey: `curveOp.${key}`, min, max, step, softMin: min, softMax: max, default: def, integer: !!extra.integer });
const S = (key, values, def, prefix) => ({ key, type: 'select', labelKey: `curveOp.${key}`, options: values.map((v) => ({ value: v, labelKey: `${prefix}.${v}` })), default: def });

/** Parameter schema per operator (same shape as the engine schemas). / 연산자별 파라미터 스키마 */
export const OP_SCHEMAS = Object.freeze({
  warp: [S('engine', OP_WARP_ENGINES, 'harmonic', 'engineName'), R('amount', 0, 1, 0.01, 1)],
  repeat: [R('n', 1, 32, 1, 2, { integer: true }), S('mode', OP_REPEAT_MODES, 'loop', 'curveOp.repeat')],
  wobble: [R('amp', -1, 1, 0.005, 0.08), R('freq', 0.25, 64, 0.25, 6), R('taper', 0, 4, 0.05, 1)],
  quantize: [R('steps', 1, 64, 1, 8, { integer: true }), R('amount', 0, 1, 0.01, 1)],
  smooth: [R('width', 0, 0.5, 0.005, 0.08)],
  fold: [S('mode', OP_FOLD_MODES, 'clamp', 'curveOp.fold'), R('lo', -2, 1, 0.01, 0), R('hi', 0, 3, 0.01, 1)],
  induct: [R('tau', 0.01, 0.5, 0.005, 0.06), R('ring', 0, 0.95, 0.01, 0.4)],
  fractalize: [R('copies', 2, 8, 1, 2, { integer: true }), R('scale', -0.95, 0.95, 0.01, 0.5), R('depth', 1, 10, 1, 6, { integer: true }), S('sign', OP_FRACTAL_SIGNS, 'same', 'curveOp.fractalize')],
});

/** New operator with default parameters. / 기본값 연산자 */
export function createCurveOp(type = 'warp') {
  const tp = CURVE_OP_TYPES.includes(type) ? type : 'warp';
  const op = { type: tp, on: true };
  for (const s of OP_SCHEMAS[tp]) op[s.key] = s.default;
  return op;
}

/** Clean an operator list (unknown types dropped, values clamped, at most MAX_CURVE_OPS). / 연산자 목록 정리 */
export function normalizeCurveOps(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object' || !CURVE_OP_TYPES.includes(raw.type)) continue;
    const op = { type: raw.type, on: raw.on !== false };
    for (const s of OP_SCHEMAS[raw.type]) {
      if (s.type === 'range') {
        const v = Number(raw[s.key]);
        const c = clamp(Number.isFinite(v) ? v : s.default, s.min, s.max);
        op[s.key] = s.integer ? Math.round(c) : c;
      } else {
        op[s.key] = s.options.some((o) => o.value === raw[s.key]) ? raw[s.key] : s.default;
      }
    }
    if (op.type === 'fold' && op.hi - op.lo < 0.01) op.hi = op.lo + 0.01;
    out.push(op);
    if (out.length >= MAX_CURVE_OPS) break;
  }
  return out;
}

/** Does the object carry at least one operator that is switched on? / 켜진 연산자가 있는가 */
export const hasCurveOps = (obj) => Array.isArray(obj?.ops) && obj.ops.some((o) => o && o.on !== false && CURVE_OP_TYPES.includes(o.type));

/** Short text that changes when the chain changes shape (types / order / on). / 사슬 구조 서명 */
export const curveOpsSignature = (obj) => (Array.isArray(obj?.ops) ? obj.ops.map((o) => `${o?.type}${o?.on === false ? '-' : '+'}`).join(',') : '');

const numOr = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const frac01 = (x) => x - Math.floor(x);

function foldInto(y, lo, hi, mode) {
  if (mode === 'clamp') return clamp(y, lo, hi);
  const span = hi - lo;
  if (!(span > 1e-9)) return lo;
  if (mode === 'wrap') {
    if (y >= lo && y <= hi) return y;
    return lo + frac01((y - lo) / span) * span;
  }
  const p = frac01((y - lo) / (2 * span)) * 2; // 0…2
  return lo + (p <= 1 ? p : 2 - p) * span;
}

/**
 * Value of the chain at t. `base(t)` is the engine alone on t ∈ [0, 1]; `engineAt(id, t)` evaluates a
 * plain engine with default parameters (for warp). Always finite.
 * 사슬의 t에서의 값. base(t) = 엔진만의 값, engineAt(id, t) = 기본 파라미터 엔진 (시간 왜곡용).
 */
export function applyCurveOps(ops, base, t, engineAt) {
  return evalChain(ops, ops.length - 1, base, clamp(t, 0, 1), engineAt);
}

function evalChain(ops, k, base, t, engineAt) {
  while (k >= 0 && (!ops[k] || ops[k].on === false || !CURVE_OP_TYPES.includes(ops[k].type))) k--;
  if (k < 0) { const y = base(t); return Number.isFinite(y) ? y : t; }
  const op = ops[k];
  const F = (x) => evalChain(ops, k - 1, base, clamp(x, 0, 1), engineAt);
  let y;
  switch (op.type) {
    case 'warp': {
      const g = clamp(numOr(engineAt(OP_WARP_ENGINES.includes(op.engine) ? op.engine : 'harmonic', t), t), 0, 1);
      y = F(t + clamp(numOr(op.amount, 1), 0, 1) * (g - t));
      break;
    }
    case 'repeat': {
      const n = clamp(Math.round(numOr(op.n, 2)), 1, 32);
      if (n === 1) { y = F(t); break; }
      const s = t * n;
      const i = Math.min(n - 1, Math.floor(s));
      const f = s - i; // the last repeat reaches 1 / 마지막 반복은 1에 도달
      if (op.mode === 'stairs') y = (i + F(f)) / n;
      else if (op.mode === 'pingpong') y = F(i % 2 ? 1 - f : f);
      else y = F(f);
      break;
    }
    case 'wobble': {
      const taper = clamp(numOr(op.taper, 1), 0, 4);
      const win = taper > 0 ? Math.sin(Math.PI * t) ** taper : 1;
      y = F(t) + clamp(numOr(op.amp, 0), -1, 1) * Math.sin(2 * Math.PI * clamp(numOr(op.freq, 6), 0.25, 64) * t) * win;
      break;
    }
    case 'quantize': {
      const n = clamp(Math.round(numOr(op.steps, 8)), 1, 64);
      const v = F(t);
      y = v + clamp(numOr(op.amount, 1), 0, 1) * (Math.round(v * n) / n - v);
      break;
    }
    case 'smooth': {
      const w = clamp(numOr(op.width, 0), 0, 0.5);
      if (w < 1e-4) { y = F(t); break; }
      let sum = 0;
      let wsum = 0;
      const h = (SMOOTH_TAPS - 1) / 2;
      for (let i = 0; i < SMOOTH_TAPS; i++) {
        const d = (i - h) / h; // −1…1
        const wt = 1 - Math.abs(d) * 0.75;
        sum += wt * F(t + d * w * 0.5);
        wsum += wt;
      }
      y = sum / wsum;
      break;
    }
    case 'induct': {
      // Inertia (induction): the output cannot jump — it is pulled toward F like a mass on a spring, starting at
      // rest on F(0). ring 0 = critically damped (a pure lag, never past the target), ring → 1 = long ringing.
      // Causal: it only knows the curve up to t, so it is integrated from 0 on every call.
      // 관성(유도): 출력은 뛰지 못하고 스프링에 달린 질량처럼 F 쪽으로 끌려간다. ring 0 = 임계 감쇠 (지나치지 않는 지연),
      // ring → 1 = 긴 울림. 인과적: t까지의 곡선만 알므로 호출마다 0부터 적분.
      const tau = clamp(numOr(op.tau, 0.06), 0.01, 0.5);
      const zeta = 1 - clamp(numOr(op.ring, 0.4), 0, 0.95);
      const w = 1 / tau;
      const n = Math.max(1, Math.min(INDUCT_MAX_STEPS, Math.ceil(t * Math.max(INDUCT_MIN_STEPS, 6 / tau))));
      const h = t / n;
      let pos = F(0);
      let vel = 0;
      for (let k2 = 1; k2 <= n && t > 0; k2++) {
        const target = F(k2 * h);
        // semi-implicit step with the damping solved exactly (stable for any ω·h) / 감쇠를 정확히 푼 반암시적 스텝
        vel = (vel + h * w * w * (target - pos)) * Math.exp(-2 * zeta * w * h);
        pos += h * vel;
      }
      y = pos;
      break;
    }
    case 'fractalize': {
      // Self-affine copies (an α-fractal function with equal pieces): the whole line, minus the straight chord
      // b between its two ends, is added again n times smaller in time and d times in height, at every depth:
      //   G(t) = F(t) + Σ_{j=1…depth} (d₁·…·d_j)·(F − b)(u_j),  u_j = {n·u_{j−1}}
      // The ends and the n − 1 joins stay on F; d = 0 leaves F as it is. With n·|d| > 1 the limit has box
      // dimension 2 + log_n|d|. Same rule as the Fractal Studio's FIF on a base curve with equal pieces.
      // 자기 아핀 사본 (같은 길이 구간의 α-프랙탈 함수): 양 끝을 잇는 현 b를 뺀 선 전체를 시간으로 1/n, 높이로 d배 줄여
      // 깊이마다 다시 더한다. 양 끝과 이음점은 F 위에 남고, d = 0이면 F 그대로. 프랙탈 스튜디오의 "곡선 기준선 FIF"와 같은 규칙.
      const n = clamp(Math.round(numOr(op.copies, 2)), 2, 8);
      const d = clamp(numOr(op.scale, 0.5), -0.95, 0.95);
      const depth = clamp(Math.round(numOr(op.depth, 6)), 1, 10);
      y = F(t);
      if (d === 0) break;
      const f0 = F(0);
      const f1 = F(1);
      const alt = op.sign === 'alternate';
      let u = t;
      let w = 1;
      for (let j = 0; j < depth; j++) {
        const s = u * n;
        const i = Math.min(n - 1, Math.floor(s));
        u = s - i;
        w *= alt && i % 2 ? -d : d;
        if (Math.abs(w) < 1e-7) break;
        if (u > 0 && u < 1) y += w * (F(u) - (f0 + u * (f1 - f0)));
      }
      break;
    }
    default: { // fold
      const lo = numOr(op.lo, 0);
      const hi = Math.max(lo + 0.01, numOr(op.hi, 1));
      y = foldInto(F(t), lo, hi, OP_FOLD_MODES.includes(op.mode) ? op.mode : 'clamp');
    }
  }
  return Number.isFinite(y) ? clamp(y, -OP_LIMIT, OP_LIMIT) : t;
}

// ==========================================================================
// Engine 16 "Line": a stored line as a function / 저장된 선을 함수로
// ==========================================================================

/** Clean a stored sample table (finite numbers, 2…1025 samples) or null. / 표본 표 정리 */
export function normalizeLineY(list) {
  if (!Array.isArray(list) || list.length < 2) return null;
  const out = [];
  for (const v of list.slice(0, 1025)) {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    out.push(clamp(n, -OP_LIMIT, OP_LIMIT));
  }
  return out;
}

/**
 * Value of a stored line at t. The table holds the line scaled to its own range (lowest = 0, highest = 1);
 * fit 'ends' rescales it so that it starts at 0 and arrives at 1 (when its two ends differ).
 * 저장된 선의 t에서의 값. 표는 선 자체의 범위로 정규화(최저 0, 최고 1); 'ends'는 시작 0 · 도착 1이 되게 다시 맞춤.
 */
export function evalLineTable(ys, t, fit = 'ends') {
  if (!Array.isArray(ys) || ys.length < 2) return t;
  const n = ys.length - 1;
  const s = clamp(t, 0, 1) * n;
  const i = Math.min(n - 1, Math.floor(s));
  const f = s - i;
  const v = ys[i] + f * (ys[i + 1] - ys[i]);
  if (fit !== 'range') {
    const a = ys[0];
    const d = ys[n] - a;
    if (Math.abs(d) > 1e-4) return (v - a) / d;
  }
  return v;
}
