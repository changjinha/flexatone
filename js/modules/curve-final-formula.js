/**
 * Flexatone — modules/curve-final-formula.js
 * The "final function" of a curve object written out with the numbers it plays now: the engine's formula
 * with every slider value put in (and folded into plain coefficients where that is exact), then each
 * function operator (core/curve-ops.js) as one more step, then reverse / inverse. Shown under the engine's
 * general formula wherever a curve is chosen (ui/curve-slot.js, the Glissando parameter rack).
 * 곡선 객체의 "최종 함수": 지금 슬라이더 값을 넣은 엔진 식(정확할 때는 계수로 정리), 켜진 함수 연산자마다 한 단계,
 * 그다음 뒤집기/반전. 곡선을 고르는 모든 곳에서 엔진의 일반식 바로 아래에 표시.
 *
 * Text only, no DOM. Pure: reads the object, never changes it.
 */

import { clamp } from '../core/math-utils.js';
import { t } from '../core/i18n.js';
import { FORMULA_FUNCTIONS, FORMULA_CONSTANTS } from '../core/formula.js';
import { OP_WARP_ENGINES, CURVE_OP_TYPES } from '../core/curve-ops.js';
import { registerSelfCheck, createDefaultCurveConfig } from '../core/state.js';
import { readParam, evaluateCurveObjectY, getEngineLabel, blasiusFPrime, getActiveMorphNodes, getMorphNodeOp } from './curve-engine.js';

// ---------------------------------------------------------------- number writing / 숫자 표기

const MINUS = '−';
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };
const SUB = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];
const sub = (n) => String(n).split('').map((d) => SUB[d] || d).join('');

/** A number, shortest form up to `d` decimals, with a real minus sign. / 숫자 (소수 d자리까지, 뒤의 0 생략) */
export function fmtNum(v, d = 3) {
  if (!Number.isFinite(v)) return '?';
  let r = Number(v.toFixed(d));
  if (Object.is(r, -0) || r === 0) r = 0;
  if (Math.abs(v) >= 1e4) return v.toExponential(2).replace('-', MINUS);
  return String(r).replace('-', MINUS);
}
const neg = (v) => Number(fmtNum(v).replace(MINUS, '-')) < 0;
/** A number as a factor: negatives in parentheses. / 곱의 인자 */
export const fac = (v) => (neg(v) ? `(${fmtNum(v)})` : fmtNum(v));
const isZero = (v, d = 3) => Number(fmtNum(v, d).replace(MINUS, '-')) === 0;
const isOne = (v) => fmtNum(v) === '1';

/** base^e — integer powers as superscripts. / 거듭제곱 (정수는 위첨자) */
function pow(base, e) {
  const s = fmtNum(e);
  if (s === '1') return base;
  if (s === '0') return '1';
  if (/^−?\d+$/.test(s)) return base + s.replace(MINUS, '-').split('').map((c) => SUP[c]).join('');
  return `${base}^${s}`;
}

/**
 * A signed sum of terms [coefficient, expression] ('' = a constant). Zero terms are left out.
 * 부호 붙은 항의 합 ([계수, 식], ''는 상수항). 0인 항은 생략.
 */
export function sum(terms) {
  let out = '';
  for (const [c, x] of terms) {
    if (!Number.isFinite(c) || isZero(c)) continue;
    const a = Math.abs(c);
    const body = x === '' ? fmtNum(a) : isOne(a) ? x : `${fmtNum(a)}·${x}`;
    out += out === '' ? (c < 0 ? MINUS + body : body) : ` ${c < 0 ? MINUS : '+'} ${body}`;
  }
  return out || '0';
}
/** c·expr as one term (no sum). / 한 항 */
export const term = (c, x) => sum([[c, x]]);
/** expr − v or expr + v. / 식 ± 수 */
const shift = (x, v) => (isZero(v) ? x : `${x} ${v < 0 ? '+' : MINUS} ${fmtNum(Math.abs(v))}`);

// ---------------------------------------------------------------- engines / 엔진

const P = (p, k) => readParam(p, k);
const tan = (deg) => Math.tan((deg * Math.PI) / 180);

/** Lagrange polynomial multiplied out to c₀ + c₁t + c₂t² … / 라그랑주 다항식을 전개 */
export function polynomialCoefficients(pts) {
  const n = pts.length;
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let poly = [1];
    let den = 1;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = pts[i].x - pts[j].x;
      if (Math.abs(d) < 1e-5) continue; // same rule as the evaluator / 평가기와 같은 규칙
      const next = new Array(poly.length + 1).fill(0);
      for (let k = 0; k < poly.length; k++) { next[k + 1] += poly[k]; next[k] -= pts[j].x * poly[k]; }
      poly = next;
      den *= d;
    }
    for (let k = 0; k < poly.length; k++) out[k] += (pts[i].y * poly[k]) / den;
  }
  return out;
}

const polyText = (cs, v = 't') => sum(cs.map((c, k) => [c, k === 0 ? '' : pow(v, k)]));

const TRIG_ARG = { sin: true, cos: true, tan: true };

/**
 * Put the variable values into a user formula. Identifiers that are functions / constants stay;
 * a variable becomes its value; "ab" (implicit product) becomes "a·b" with values.
 * 사용자 식에 변수 값을 넣음 (함수·상수는 그대로, ab = a·b).
 */
export function substituteFormulaVars(expr, vars, coords = ['t', 'x']) {
  const val = new Map((vars || []).map((v) => [String(v.name).toLowerCase(), Number(v.value) || 0]));
  const isCoord = (c) => coords.includes(c);
  return String(expr ?? '').replace(/[A-Za-z_][A-Za-z0-9_]*/g, (word, at, all) => {
    const w = word.toLowerCase();
    const glue = /[\d.)]/.test(all[at - 1] || '') ? '·' : ''; // "2a" → 2·3 / 숫자 뒤엔 곱셈점
    if (FORMULA_FUNCTIONS[w] || FORMULA_CONSTANTS[w] !== undefined || isCoord(w)) return word;
    if (val.has(w)) return glue + fac(val.get(w));
    const parts = w.split('');
    if (parts.length > 1 && parts.every((c) => val.has(c) || FORMULA_CONSTANTS[c] !== undefined || isCoord(c))) {
      return glue + parts.map((c) => (val.has(c) ? fac(val.get(c)) : c)).join('·');
    }
    return word;
  });
}

/** The engine alone, as lines of text ("f(t) = …"). / 엔진 하나의 최종식 */
function engineLines(p, name = 'f') {
  const f = `${name}(t)`;
  switch (p?.engine) {
    case 'harmonic': {
      const x1 = P(p, 'x1');
      const x2 = p.symLock ? clamp(1 - x1, 0.52, 0.95) : P(p, 'x2');
      const c = (tan(P(p, 'alpha')) - Math.PI / 2) / (2 * Math.PI);
      return [`${f} = ${sum([[0.5, ''], [-0.5, 'cos πφ'], [c, 'sin 2πφ·sin πφ']])},  φ = φ(t; x₁ = ${fmtNum(x1)}, x₂ = ${fmtNum(x2)})`];
    }
    case 'damped': {
      const t0 = P(p, 'dampT0');
      const A = P(p, 'dampA');
      const N = P(p, 'dampN');
      const k = P(p, 'dampK');
      const c1 = p.dampC1 !== false;
      const amp = c1 ? A * 16 * Math.exp(k * 0.15) : A;
      const env = c1 ? 'τ²(1 − τ)²' : '(1 − τ)²';
      return [
        `${f} = ½(1 − cos(πt / ${fmtNum(t0)})),  t ≤ ${fmtNum(t0)}`,
        `${f} = ${sum([[1, ''], [amp, `${env}·e^(${MINUS}${fmtNum(k)}τ)·sin(${fmtNum(2 * N)}πτ)`]])},  τ = (t ${MINUS} ${fmtNum(t0)}) / ${fmtNum(1 - t0)}`,
      ];
    }
    case 'anticipation': {
      const d = P(p, 'antD');
      const tw = P(p, 'antTw');
      const pw = P(p, 'antP');
      const r = P(p, 'antR');
      const b = 2 * ((1 - tw) / Math.max(1e-4, tw));
      const peak = Math.pow(tw, 2) * Math.pow(1 - tw, b);
      return [`${f} = ${sum([[1, pow('t', pw)], [peak > 1e-12 ? -d / peak : 0, `t²${pow('(1 − t)', b)}`], [r * 9.48, 't⁴(1 − t)']])}`];
    }
    case 'ratchet': {
      const N = P(p, 'ratN');
      const s = P(p, 'ratSig');
      return [`${f} = (⌊${fmtNum(N)}t⌋ + S({${fmtNum(N)}t} / ${fmtNum(s)})) / ${fmtNum(N)},  S(u) = 3u² ${MINUS} 2u³ (u < 1), 1`];
    }
    case 'chirp': {
      const A = P(p, 'chirpA');
      const f0 = P(p, 'chirpF0');
      const f1 = P(p, 'chirpF1');
      return [`${f} = ${sum([[0.5, ''], [-0.5, 'cos πt'], [A, `sin²(πt)·sin(2π(${sum([[f0, 't'], [0.5 * (f1 - f0), 't²']])}))`]])}`];
    }
    case 'bounce': {
      const N = P(p, 'bounceN');
      const k = P(p, 'bounceK');
      const pw = P(p, 'bounceP');
      return [`${f} = 1 ${MINUS} e^(${MINUS}${fmtNum(k)}t)(1 − t⁶)·|cos(${fmtNum(N + 0.5)}π·${pow('t', pw)})|`];
    }
    case 'bezier': {
      const [x1, y1, x2, y2] = ['bezX1', 'bezY1', 'bezX2', 'bezY2'].map((k) => P(p, k));
      return [
        `${f} = By(s),  Bx(s) = t`,
        `Bx(s) = ${sum([[3 * x1, '(1 − s)²s'], [3 * x2, '(1 − s)s²'], [1, 's³']])}`,
        `By(s) = ${sum([[3 * y1, '(1 − s)²s'], [3 * y2, '(1 − s)s²'], [1, 's³']])}`,
      ];
    }
    case 'plateau': {
      const tm = P(p, 'platTm');
      const ym = P(p, 'platYm');
      const w = P(p, 'platW');
      const a = Math.max(0.02, tm - w * 0.5);
      const b = Math.min(0.98, tm + w * 0.5);
      return [
        `${f} = ${term(ym, `Q(t / ${fmtNum(a)})`)},  t ≤ ${fmtNum(a)}`,
        `${f} = ${fmtNum(ym)},  ${fmtNum(a)} < t ≤ ${fmtNum(b)}`,
        `${f} = ${sum([[ym, ''], [1 - ym, `Q((t ${MINUS} ${fmtNum(b)}) / ${fmtNum(1 - b)})`]])},  t > ${fmtNum(b)};   Q(s) = 6s⁵ ${MINUS} 15s⁴ + 10s³`,
      ];
    }
    case 'polynomial': {
      const pts = Array.isArray(p.polyPoints) && p.polyPoints.length ? p.polyPoints : [{ x: 0, y: 0 }, { x: 1, y: 1 }];
      if (pts.length === 1) return [`${f} = ${fmtNum(Number(pts[0].y) || 0)}`];
      return [`${f} = ${polyText(polynomialCoefficients(pts))}`];
    }
    case 'custom': {
      const pts = Array.isArray(p.customPoints) ? p.customPoints : [];
      const list = pts.slice(0, 8).map((q) => `(${fmtNum(q.x, 2)}, ${fmtNum(q.y, 2)})`).join(' → ');
      return [`${f} = ${t('final.spline', pts.length)}: ${list}${pts.length > 8 ? ' → …' : ''}`];
    }
    case 'expo': {
      const k = P(p, 'expK');
      const em1 = Math.expm1(k);
      return [p.expMode === 'log' ? `${f} = ln(1 + ${fmtNum(em1)}t) / ${fmtNum(k)}` : `${f} = (e^(${fmtNum(k)}t) ${MINUS} 1) / ${fmtNum(em1)}`];
    }
    case 'trig': {
      const fn = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan'].includes(p.trigFn) ? p.trigFn : 'sin';
      const x0 = P(p, 'trigX0');
      const x1 = P(p, 'trigX1');
      const A = P(p, 'trigAmp');
      const arg = sum([[x0, ''], [x1 - x0, 't']]);
      const gx = TRIG_ARG[fn] ? `${fn}(π(${arg}))` : `${fn}(${arg})`;
      const g = (x) => (fn === 'sin' ? Math.sin(Math.PI * x) : fn === 'cos' ? Math.cos(Math.PI * x) : fn === 'tan' ? clamp(Math.tan(Math.PI * x), -50, 50) : fn === 'asin' ? Math.asin(clamp(x, -1, 1)) : fn === 'acos' ? Math.acos(clamp(x, -1, 1)) : Math.atan(x));
      if (p.trigNorm === false) return [`${f} = ${sum([[A, gx], [P(p, 'trigBias'), '']])}`];
      const g0 = g(x0);
      const g1 = g(x1);
      if (Math.abs(g1 - g0) > 1e-9) return [`${f} = (${shift(gx, g0)}) / ${fac(g1 - g0)}`];
      return [`${f} = ${sum([[1, 't'], [0.5 * A, `(${shift(gx, g0)})`]])}`];
    }
    case 'formula': {
      const body = substituteFormulaVars(p.formulaExpr, p.formulaVars).trim() || 't';
      if (p.formulaNorm === false) return [`${f} = ${body}`];
      return [`${f} = (g(t) ${MINUS} g(0)) / (g(1) ${MINUS} g(0)),  g(t) = ${body}`];
    }
    case 'flow': {
      const kind = p.flowKind || 'poiseuille';
      if (kind === 'poiseuille') {
        const beta = P(p, 'flowCouette');
        const s = P(p, 'flowSlip');
        return [`${f} = ${sum([[s, ''], [(1 - s) * (1 - beta), `(1 ${MINUS} ${pow('(1 − t)', P(p, 'flowP'))})`], [(1 - s) * beta, 't']])}`];
      }
      if (kind === 'blasius') {
        const eta = P(p, 'flowEta');
        const x = `${fmtNum(eta)}·${pow('t', P(p, 'flowBlaWarp'))}`;
        return p.flowBlaInt ? [`${f} = F(${x}) / F(${fmtNum(eta)}),  F = ∫f′ (Blasius)`] : [`${f} = f′(${x}) / ${fmtNum(blasiusFPrime(eta))},  f‴ + ½ff″ = 0`];
      }
      if (kind === 'rankine') {
        const a = P(p, 'flowCore');
        const m = P(p, 'flowDecay');
        const k = P(p, 'flowSmooth');
        return [`${f} = S(t) / S(1),  S(x) = ${sum([[1 - k, `R(x)`], [k, 'L(x)']])},  R = x / ${fmtNum(a)} (x ≤ ${fmtNum(a)}), ${pow(`(${fmtNum(a)} / x)`, m)}`];
      }
      const eta = P(p, 'flowStokesEta');
      const phi = (P(p, 'flowPhase') * Math.PI) / 180;
      const kw = P(p, 'flowWaveK');
      const d = P(p, 'flowDamp');
      const g = (x) => -Math.exp(-d * eta * x) * Math.cos(kw * eta * x - phi);
      return [`${f} = (g(t) ${MINUS} ${fac(g(0))}) / ${fac(g(1) - g(0))},  g(x) = ${MINUS}e^(${MINUS}${fmtNum(d * eta)}x)·cos(${shift(`${fmtNum(kw * eta)}x`, phi)})`];
    }
    case 'line': {
      const n = Array.isArray(p.lineY) ? p.lineY.length : 0;
      // The source line's own function when it can be written (a Glissando voice) / 원본 선의 함수를 쓸 수 있으면 그것
      if (n && lineFormulaSource && lineDepth < 1) {
        lineDepth++;
        try { const own = lineFormulaSource(p, f); if (own?.length) return own; } catch { /* fall back to the table / 표로 대신 */ } finally { lineDepth--; }
      }
      return [n ? `${f} = L(t), ${t('final.line', n)}${p.lineFit === 'range' ? '' : ` — ${t('final.lineEnds')}`}` : `${f} = t`];
    }
    case 'morph': return morphLines(p, f);
    default: return [`${f} = t`];
  }
}

let lineFormulaSource = null;
let lineDepth = 0;
/**
 * Register what writes engine 16's line as its source function: (curve, 'f(t)') → lines | null.
 * (The studios layer knows the sources; this module must not import it.)
 * 16번 엔진의 선을 원본 함수로 쓰는 함수 등록 (원본을 아는 스튜디오 계층이 제공).
 */
export function setLineFormulaSource(fn) { lineFormulaSource = typeof fn === 'function' ? fn : null; }

/** Multi-Morph: the fold with each node written out below. / 다중 모핑: 합성식과 노드별 식 */
function morphLines(p, f) {
  const nodes = getActiveMorphNodes(p.morphNodes);
  if (!nodes.length) return [`${f} = t`];
  const blends = [];
  const chain = [];
  const lines = [];
  nodes.forEach((n, i) => {
    const nm = `E${sub(i + 1)}`;
    const node = { ...n, engine: n.engine === 'morph' ? 'harmonic' : n.engine };
    const w = Number.isFinite(Number(n.weight)) ? Number(n.weight) : 0;
    const op = getMorphNodeOp(n, p);
    if (op === 'blend') blends.push([w, `${nm}(t)`]);
    else chain.push([op, w, `${nm}(t)`]);
    const sub1 = engineLines(node, nm);
    lines.push(...sub1.map((s, k) => (k === 0 ? `  ${s}   [${getEngineLabel(node.engine)}]` : `  ${s}`)));
  });
  let acc = '';
  if (blends.length) {
    const sw = blends.reduce((s, [w]) => s + Math.abs(w), 0);
    acc = sw > 1e-9 ? (blends.length === 1 && isOne(blends[0][0] / sw) ? blends[0][1] : `(${sum(blends)}) / ${fmtNum(sw)}`) : blends[0][1];
  }
  for (const [op, w, x] of chain) {
    if (op === 'add') acc = acc ? `${acc} ${w < 0 ? MINUS : '+'} ${term(Math.abs(w), x)}` : term(w, x);
    else if (op === 'diff') acc = acc ? `${acc} ${w < 0 ? '+' : MINUS} ${term(Math.abs(w), x)}` : term(w, x);
    else acc = `${acc ? `(${acc})` : '1'}·(${sum([[1 - w, ''], [w, x]])})`;
  }
  return [`${f} = ${acc || 't'}`, ...lines];
}

// ---------------------------------------------------------------- operators / 연산자

const OP_NAMES = 'FGHJKMNPQ';

function opLine(op, prev, name) {
  const F = (arg) => `${prev}(${arg})`;
  switch (op.type) {
    case 'warp': {
      const id = OP_WARP_ENGINES.includes(op.engine) ? op.engine : 'harmonic';
      const a = clamp(Number(op.amount) || 0, 0, 1);
      const inner = isOne(a) ? 'w(t)' : `t + ${fmtNum(a)}·(w(t) ${MINUS} t)`;
      return `${name}(t) = ${F(inner)},  w = ${getEngineLabel(id)} (${t('final.defaults')})`;
    }
    case 'repeat': {
      const n = clamp(Math.round(Number(op.n) || 2), 1, 32);
      if (n === 1) return `${name}(t) = ${F('t')}`;
      if (op.mode === 'stairs') return `${name}(t) = (⌊${n}t⌋ + ${F(`{${n}t}`)}) / ${n}`;
      if (op.mode === 'pingpong') return `${name}(t) = ${F(`tri(${n}t)`)},  tri = 0 → 1 → 0 …`;
      return `${name}(t) = ${F(`{${n}t}`)}`;
    }
    case 'wobble': {
      const taper = clamp(Number(op.taper) || 0, 0, 4);
      const win = isZero(taper) ? '' : `·${pow('sin(πt)', taper)}`;
      return `${name}(t) = ${sum([[1, F('t')], [clamp(Number(op.amp) || 0, -1, 1), `sin(${fmtNum(2 * (Number(op.freq) || 6))}πt)${win}`]])}`;
    }
    case 'quantize': {
      const n = clamp(Math.round(Number(op.steps) || 8), 1, 64);
      const a = clamp(Number(op.amount ?? 1), 0, 1);
      const q = `round(${n}·${F('t')}) / ${n}`;
      return `${name}(t) = ${isOne(a) ? q : sum([[1 - a, F('t')], [a, `(${q})`]])}`;
    }
    case 'smooth': {
      const w = clamp(Number(op.width) || 0, 0, 0.5);
      return isZero(w, 4) ? `${name}(t) = ${F('t')}` : `${name}(t) = ${t('final.mean')} ${F('t + s')},  |s| ≤ ${fmtNum(w / 2)}`;
    }
    case 'induct': {
      const tau = clamp(Number(op.tau) || 0.06, 0.01, 0.5);
      const zeta = 1 - clamp(Number(op.ring ?? 0.4), 0, 0.95);
      const w = 1 / tau;
      return `${name}″ = ${fmtNum(w * w, 1)}·(${F('t')} ${MINUS} ${name}) ${MINUS} ${fmtNum(2 * zeta * w, 2)}·${name}′,  ${name}(0) = ${F('0')}, ${name}′(0) = 0`;
    }
    case 'fractalize': {
      const n = clamp(Math.round(Number(op.copies) || 2), 2, 8);
      const d = clamp(Number(op.scale ?? 0.5), -0.95, 0.95);
      const depth = clamp(Math.round(Number(op.depth) || 6), 1, 10);
      if (isZero(d)) return `${name}(t) = ${F('t')}`;
      const dk = op.sign === 'alternate' ? `${fmtNum(Math.abs(d))}·(${MINUS}1)^k` : fmtNum(d);
      return `${name}(t) = ${F('t')} + d·(${name} ${MINUS} b)({${n}t}),  d = ${dk}${op.sign === 'alternate' ? `, k = ⌊${n}t⌋` : ''},  b = ${t('final.chord')} ${prev},  ${t('final.depth')} ${depth}`;
    }
    default: {
      const lo = Number(op.lo) || 0;
      const hi = Math.max(lo + 0.01, Number(op.hi ?? 1));
      const fn = op.mode === 'fold' ? 'fold' : op.mode === 'wrap' ? 'wrap' : 'clamp';
      return `${name}(t) = ${fn}(${F('t')}, ${fmtNum(lo)}, ${fmtNum(hi)})`;
    }
  }
}

/**
 * Lines of the final function of a curve object: the engine with its values, then one line per operator
 * that is switched on, then the result with reverse / inverse. Empty for a missing object.
 * 곡선 객체의 최종 함수 (엔진 → 켜진 연산자 → 뒤집기/반전).
 * @param {object} obj  curve object (voice, curve config, morph node …)
 * @param {{ flags?: boolean }} [o]  flags: include reverse / inverse (default true)
 * @returns {string[]}
 */
export function finalCurveLines(obj, { flags = true, name = '', base = 'f' } = {}) {
  if (!obj) return [];
  const ops = (Array.isArray(obj.ops) ? obj.ops : []).filter((o) => o && o.on !== false && CURVE_OP_TYPES.includes(o.type));
  const rev = flags && !!obj.reverse;
  const inv = flags && !!obj.inverse;
  // name: the symbol of the result (default y, or f when nothing follows the engine); base: the engine's
  // 결과 기호 (기본 y, 엔진 뒤에 아무것도 없으면 f) · 엔진 기호
  const b0 = name && !(ops.length || rev || inv) ? name : base;
  const lines = engineLines(obj, b0);
  let prev = b0;
  ops.forEach((op, i) => {
    const name = `${OP_NAMES[i] || 'F'}${sub(i + 1)}`;
    lines.push(opLine(op, prev, name));
    prev = name;
  });
  if (ops.length || rev || inv) {
    const arg = rev ? '1 − t' : 't';
    lines.push(`${name || 'y'}(t) = ${inv ? `1 ${MINUS} ` : ''}${prev}(${arg})`);
  }
  return lines;
}

/** One string (lines joined). / 한 문자열 */
export const finalCurveText = (obj, o) => finalCurveLines(obj, o).join('\n');

/**
 * A value set by a curve between `lo` and `hi`: the mapping line (`sym = lo + (hi − lo)·y(t)`, or
 * `sym = lo·(hi/lo)^y(t)` when `log`), then the curve's final function. Equal ends = one constant line.
 * 곡선이 lo…hi 사이로 정하는 값: 매핑 줄 + 최종 함수. 양 끝이 같으면 상수 한 줄.
 */
export function mappedCurveLines(sym, curve, lo, hi, { log = false, unit = '', flags = true } = {}) {
  const u = unit ? ` ${unit}` : '';
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || isZero(hi - lo, 4)) return [`${sym} = ${fmtNum(lo)}${u}`];
  const lines = finalCurveLines(curve, { flags });
  const g = lines.length && /^y\(t\) =/.test(lines[lines.length - 1]) ? 'y' : 'f';
  const map = log && lo > 0 && hi > 0 ? `${sym} = ${fmtNum(lo)}·${fmtNum(hi / lo)}^${g}(t)` : `${sym} = ${sum([[lo, ''], [hi - lo, `${g}(t)`]])}`;
  return [`${map}${u}`, ...lines];
}

// ---------------------------------------------------------------- equations with symbols / 기호 방정식

const SUBSCRIPT_LIKE = /[₀-₉₊₋ᵢⱼₙₖₘ̀-ͯ]/;
const isLetter = (c) => !!c && /\p{L}/u.test(c);
const isAscii = (c) => !!c && /[A-Za-z]/.test(c);

/**
 * Put values into a written equation (Chaos systems): every parameter symbol becomes its number, with a "·"
 * where it touches a letter or a bracket (implicit products such as "ay" or "βz"). A symbol followed by a
 * subscript or a dot accent is a different quantity (ω₀, ẋ) and stays; words (sin, mod, friction …) stay.
 * 방정식에 값을 넣음: 파라미터 기호 → 숫자 (글자·괄호와 붙으면 "·"). 아래첨자/점이 붙은 기호와 단어는 그대로.
 * @param {string} eq
 * @param {{ sym: string, text: string }[]} pairs   symbol → value text (already formatted)
 * @returns {string}
 */
export function fillEquation(eq, pairs) {
  const src = String(eq || '');
  const multi = pairs.filter((p) => [...p.sym].length > 1).sort((a, b) => b.sym.length - a.sym.length);
  const single = new Map(pairs.filter((p) => [...p.sym].length === 1).map((p) => [p.sym, p.text]));
  const chars = [...src];
  let out = '';
  let prevKind = ''; // 'val' | 'word' | other / 직전 토큰 종류
  const put = (txt) => {
    const lastCh = out.slice(-1);
    const glue = prevKind === 'val' || /[\p{L}\d)]/u.test(lastCh) ? '·' : '';
    out += (glue && lastCh !== ' ' ? glue : '') + txt;
    prevKind = 'val';
  };
  const putRaw = (txt, kind = 'raw') => {
    if (prevKind === 'val' && /^[\p{L}(]/u.test(txt)) out += '·';
    out += txt;
    prevKind = kind;
  };
  for (let i = 0; i < chars.length;) {
    const rest = chars.slice(i).join('');
    const m = multi.find((p) => rest.startsWith(p.sym) && !SUBSCRIPT_LIKE.test(chars[i + [...p.sym].length] || '') && !isLetter(chars[i - 1]));
    if (m) { put(m.text); i += [...m.sym].length; continue; }
    if (isAscii(chars[i])) {
      let j = i;
      while (isAscii(chars[j])) j++;
      const run = chars.slice(i, j);
      const derivOrSub = SUBSCRIPT_LIKE.test(chars[j] || '');
      const symbolic = run.every((c) => single.has(c) || 'xyzqrtuvw'.includes(c));
      if (run.length > 1 && !symbolic) { putRaw(run.join(''), 'word'); i = j; continue; }
      run.forEach((c, k) => {
        const last = k === run.length - 1;
        if (single.has(c) && !(last && derivOrSub)) put(single.get(c));
        else putRaw(c);
      });
      i = j;
      continue;
    }
    const c = chars[i];
    if (single.has(c) && !SUBSCRIPT_LIKE.test(chars[i + 1] || '')) { put(single.get(c)); i++; continue; }
    putRaw(c, /\s/.test(c) ? 'space' : 'raw');
    i++;
  }
  return out;
}

registerSelfCheck('Final function: values put in, polynomial multiplied out, operators as steps, equations filled', (a) => {
  const pts = [{ x: 0, y: 0 }, { x: 0.3, y: 0.8 }, { x: 0.7, y: 0.2 }, { x: 1, y: 1 }];
  const cs = polynomialCoefficients(pts);
  const poly = { ...createDefaultCurveConfig('polynomial'), polyPoints: pts };
  for (const x of [0.1, 0.45, 0.9]) a.near(cs.reduce((s, c, k) => s + c * x ** k, 0), evaluateCurveObjectY(poly, x, { raw: true }), 1e-9, `expanded polynomial at ${x}`);
  const ex = finalCurveLines({ ...createDefaultCurveConfig('expo'), expK: 2, ops: [{ type: 'fold', on: true, mode: 'clamp', lo: 0, hi: 1 }], inverse: true });
  a.ok(ex[0].includes('e^(2t)') && ex[0].includes('6.389'), `expo with k put in: ${ex[0]}`);
  a.ok(ex[1].startsWith('F₁(t) = clamp(f(t), 0, 1)'), `operator step: ${ex[1]}`);
  a.equal(ex[2], 'y(t) = 1 − F₁(t)', 'inverse in the result line');
  a.equal(substituteFormulaVars('2ab t + sin(c t)', [{ name: 'a', value: 3 }, { name: 'b', value: -1 }, { name: 'c', value: 2 }]), '2·3·(−1) t + sin(2 t)', 'implicit products keep their order');
  a.equal(fillEquation('ẋ = σ(y − x),  ẏ = x(ρ − z) − y,  ż = xy − βz', [{ sym: 'σ', text: '10' }, { sym: 'ρ', text: '28' }, { sym: 'β', text: '2.667' }]), 'ẋ = 10·(y − x),  ẏ = x(28 − z) − y,  ż = xy − 2.667·z', 'Lorenz');
  a.equal(fillEquation('ẋ = −y − z,  ẏ = x + ay,  ż = b + z(x − c)', [{ sym: 'a', text: '0.2' }, { sym: 'b', text: '0.2' }, { sym: 'c', text: '5.7' }]), 'ẋ = −y − z,  ẏ = x + 0.2·y,  ż = 0.2 + z(x − 5.7)', 'Rössler');
  a.equal(fillEquation("x' = 1 − ax² + y,  y' = bx", [{ sym: 'a', text: '1.4' }, { sym: 'b', text: '0.3' }]), "x' = 1 − 1.4·x² + y,  y' = 0.3·x", 'Hénon');
  a.equal(fillEquation('ẍ − μ(1 − x²)ẋ + x = A cos(ωt)', [{ sym: 'μ', text: '1.5' }, { sym: 'A', text: '0' }, { sym: 'ω', text: '1' }]), 'ẍ − 1.5·(1 − x²)ẋ + x = 0 cos(1·t)', 'Van der Pol (words stay)');
});
