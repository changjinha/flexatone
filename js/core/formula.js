/**
 * Flexatone — core/formula.js
 * Layer 0 (core): safe expression compiler for user-typed curve formulas f(t; a, b, c …).
 * 계층 0 (core): 사용자 입력 곡선 수식 f(t; a, b, c …)의 안전한 컴파일러.
 *
 * Recursive-descent parser → closure tree. Never uses eval / new Function; only whitelisted
 * functions, constants and declared variables are accepted.
 * 재귀 하강 파서 → 클로저 트리 (eval / new Function 미사용, 화이트리스트만 허용).
 *
 * Grammar: + − × ÷ % ^ (or **), unary ±, implicit multiplication (2pi t, 3(t+1)), f(args).
 * Variables: `t` (normalized time 0…1, alias `x`) and user variables a, b, c, … (single letters,
 * excluding t, x and e). / 변수: t(=x)와 사용자 변수 a, b, c … (t·x·e 제외 한 글자)
 * Other coordinate sets (Field: x, y · Chaos: x, y, z, t) pass `coords` to compileFormula; the
 * user variables of an expression are found by detectFormulaVars and kept in step by
 * syncFormulaVars (each detected letter gets a slider). / 좌표 집합은 coords로; 변수는 자동 인식
 *
 * Imports: none. No DOM.
 */

const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const frac = (v) => v - Math.floor(v);
const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const MAX_EXPR_LENGTH = 400;
export const MAX_FORMULA_VARS = 12;

/** Whitelisted constants. / 허용 상수 */
export const FORMULA_CONSTANTS = Object.freeze({ pi: Math.PI, tau: 2 * Math.PI, e: Math.E });

/** Whitelisted functions: [arity (−1 = variadic ≥ 1), impl]. / 허용 함수 */
export const FORMULA_FUNCTIONS = Object.freeze({
  sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan],
  asin: [1, (v) => Math.asin(clampNum(v, -1, 1))], acos: [1, (v) => Math.acos(clampNum(v, -1, 1))],
  atan: [1, Math.atan], atan2: [2, Math.atan2],
  sinh: [1, Math.sinh], cosh: [1, Math.cosh], tanh: [1, Math.tanh],
  asinh: [1, Math.asinh], acosh: [1, Math.acosh], atanh: [1, Math.atanh],
  exp: [1, Math.exp], ln: [1, Math.log], log: [1, Math.log], log2: [1, Math.log2], log10: [1, Math.log10],
  sqrt: [1, Math.sqrt], cbrt: [1, Math.cbrt], abs: [1, Math.abs], sign: [1, Math.sign],
  floor: [1, Math.floor], ceil: [1, Math.ceil], round: [1, Math.round], frac: [1, frac],
  pow: [2, Math.pow], mod: [2, (a, b) => a - b * Math.floor(a / b)],
  min: [-1, Math.min], max: [-1, Math.max],
  clamp: [3, (v, lo, hi) => Math.min(hi, Math.max(lo, v))],
  lerp: [3, (a, b, s) => a + (b - a) * s],
  step: [2, (edge, v) => (v < edge ? 0 : 1)],
  smoothstep: [3, (e0, e1, v) => { const s = clampNum((v - e0) / (e1 - e0 || 1e-9), 0, 1); return s * s * (3 - 2 * s); }],
});

/** Letters usable as user variables, in the order the "+ Variable" button creates them. */
export const FORMULA_VAR_LETTERS = Object.freeze('abcdfghijklmnopqrsuvwyz'.split(''));

/** Next unused variable letter (a, b, c, d, f …; skips e, t, x). / 다음 변수 이름 */
export function nextFormulaVarName(vars = []) {
  const used = new Set(vars.map((v) => v?.name));
  return FORMULA_VAR_LETTERS.find((c) => !used.has(c)) || null;
}

export class FormulaError extends Error {
  constructor(code, pos = 0, arg = '', arg2 = '') {
    super(code);
    this.code = code; // 'empty' | 'syntax' | 'unknown' | 'arity'
    this.pos = pos;
    this.arg = arg;
    this.arg2 = arg2;
  }
}

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { tokens.push({ type: 'num', value: parseFloat(num[0]), pos: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) { tokens.push({ type: 'id', value: id[0].toLowerCase(), raw: id[0], pos: i }); i += id[0].length; continue; }
    if (c === '*' && src[i + 1] === '*') { tokens.push({ type: 'op', value: '^', pos: i }); i += 2; continue; }
    if (c === '×') { tokens.push({ type: 'op', value: '*', pos: i }); i++; continue; }
    if (c === '÷') { tokens.push({ type: 'op', value: '/', pos: i }); i++; continue; }
    if (c === '−') { tokens.push({ type: 'op', value: '-', pos: i }); i++; continue; }
    if (c === 'π') { tokens.push({ type: 'id', value: 'pi', raw: 'π', pos: i }); i++; continue; }
    if ('+-*/%^(),'.includes(c)) { tokens.push({ type: 'op', value: c, pos: i }); i++; continue; }
    throw new FormulaError('syntax', i + 1);
  }
  tokens.push({ type: 'end', pos: src.length });
  return tokens;
}

/**
 * Split an identifier such as "ab" or "2at" into declared single-letter variables when the
 * whole word is not a function/constant (implicit multiplication "ab" = a·b).
 * 함수·상수가 아닌 여러 글자 식별자는 한 글자 변수의 곱으로 해석 (ab = a·b).
 */
function splitVarWord(word, slots) {
  if (word.length < 2) return null;
  const parts = word.split('');
  return parts.every((ch) => own(slots, ch) || own(FORMULA_CONSTANTS, ch)) ? parts : null;
}

function parse(tokens, slots) {
  let k = 0;
  let depth = 0;
  const peek = () => tokens[k];
  const isOp = (v) => tokens[k].type === 'op' && tokens[k].value === v;
  const expect = (v) => {
    if (!isOp(v)) throw new FormulaError('syntax', tokens[k].pos + 1);
    k++;
  };
  const enter = () => { if (++depth > 64) throw new FormulaError('syntax', peek().pos + 1); };

  const leaf = (name) => {
    if (own(slots, name)) { const i = slots[name]; return (s) => s[i]; }
    if (own(FORMULA_CONSTANTS, name)) { const v = FORMULA_CONSTANTS[name]; return () => v; }
    return null;
  };

  function additive() {
    let node = multiplicative();
    while (isOp('+') || isOp('-')) {
      const op = tokens[k++].value;
      const l = node;
      const r = multiplicative();
      node = op === '+' ? (s) => l(s) + r(s) : (s) => l(s) - r(s);
    }
    return node;
  }
  function startsPrimary() {
    const tk = peek();
    return tk.type === 'num' || tk.type === 'id' || (tk.type === 'op' && tk.value === '(');
  }
  function multiplicative() {
    let node = unary();
    for (;;) {
      if (isOp('*') || isOp('/') || isOp('%')) {
        const op = tokens[k++].value;
        const l = node;
        const r = unary();
        if (op === '*') node = (s) => l(s) * r(s);
        else if (op === '/') node = (s) => l(s) / r(s);
        else node = (s) => { const a = l(s); const b = r(s); return a - b * Math.floor(a / b); };
      } else if (startsPrimary()) {
        const l = node;
        const r = power();
        node = (s) => l(s) * r(s);
      } else {
        return node;
      }
    }
  }
  function unary() {
    if (isOp('-')) { k++; enter(); const u = unary(); depth--; return (s) => -u(s); }
    if (isOp('+')) { k++; return unary(); }
    return power();
  }
  function power() {
    const base = primary();
    if (isOp('^')) {
      k++;
      enter();
      const ex = unary();
      depth--;
      return (s) => Math.pow(base(s), ex(s));
    }
    return base;
  }
  function primary() {
    const tk = peek();
    if (tk.type === 'num') { k++; const v = tk.value; return () => v; }
    if (tk.type === 'op' && tk.value === '(') {
      k++;
      enter();
      const e = additive();
      depth--;
      expect(')');
      return e;
    }
    if (tk.type === 'id') {
      k++;
      const name = tk.value;
      if (own(FORMULA_FUNCTIONS, name) && isOp('(')) {
        k++;
        enter();
        const args = [];
        if (!isOp(')')) {
          args.push(additive());
          while (isOp(',')) { k++; args.push(additive()); }
        }
        depth--;
        expect(')');
        const [arity, impl] = FORMULA_FUNCTIONS[name];
        if ((arity >= 0 && args.length !== arity) || (arity < 0 && args.length < 1)) {
          throw new FormulaError('arity', tk.pos + 1, tk.raw, arity < 0 ? '1+' : arity);
        }
        if (args.length === 1) { const a0 = args[0]; return (s) => impl(a0(s)); }
        if (args.length === 2) { const [a0, a1] = args; return (s) => impl(a0(s), a1(s)); }
        return (s) => impl(...args.map((a) => a(s)));
      }
      const direct = leaf(name);
      if (direct) return direct;
      const parts = splitVarWord(name, slots);
      if (parts) {
        const fns = parts.map(leaf);
        return (s) => fns.reduce((acc, f) => acc * f(s), 1);
      }
      throw new FormulaError('unknown', tk.pos + 1, tk.raw);
    }
    throw new FormulaError('syntax', tk.pos + 1);
  }

  const fn = additive();
  if (peek().type !== 'end') throw new FormulaError('syntax', peek().pos + 1);
  return fn;
}

const cache = new Map();
const CACHE_MAX = 256;

/** Coordinates of a curve formula: t and its alias x share slot 0. / 곡선 수식의 좌표 */
export const CURVE_COORDS = Object.freeze({ t: 0, x: 0 });

/** Coordinate map from a list of names (each its own slot, in order) or a ready { name: slot } map. */
function coordMap(coords) {
  if (Array.isArray(coords)) return Object.fromEntries(coords.map((n, i) => [n, i]));
  return coords && typeof coords === 'object' ? coords : CURVE_COORDS;
}

/** A letter that can be a user variable under these coordinates. / 이 좌표에서 변수가 될 수 있는 글자 */
export function isFormulaVarName(name, coords = CURVE_COORDS) {
  const c = coordMap(coords);
  return typeof name === 'string' && /^[a-z]$/.test(name) && !own(c, name) && name !== 'e';
}

/**
 * Compile an expression of the coordinates (and user variables) into fn(scope) where
 * scope = [coord slots…, var0, var1, …] — for a curve [t, var0, var1, …] in the order of `varNames`.
 * 좌표(와 사용자 변수)의 수식을 fn(scope)로 컴파일. 곡선은 scope = [t, 변수0, 변수1, …].
 * @param {string} expr e.g. 'a*sin(pi*t/2) + (1-a)*t^b'
 * @param {string[]} [varNames] e.g. ['a', 'b']
 * @param {string[]|Record<string, number>} [coords] e.g. ['x', 'y'] (default: t = x = slot 0)
 * @returns {{ ok: true, fn: (scope: ArrayLike<number>) => number, error: null } |
 *           { ok: false, fn: null, error: FormulaError }}
 */
export function compileFormula(expr, varNames = [], coords = CURVE_COORDS) {
  const src = String(expr ?? '').trim();
  const cm = coordMap(coords);
  const names = varNames.filter((n) => isFormulaVarName(n, cm));
  const key = `${Object.entries(cm).map(([n, i]) => `${n}${i}`).join('')}|${names.join(',')}|${src}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let result;
  try {
    if (!src) throw new FormulaError('empty');
    if (src.length > MAX_EXPR_LENGTH) throw new FormulaError('syntax', MAX_EXPR_LENGTH);
    const slots = { ...cm };
    const base = Math.max(-1, ...Object.values(cm)) + 1;
    names.forEach((n, i) => { slots[n] = base + i; });
    result = { ok: true, fn: parse(tokenize(src), slots), error: null };
  } catch (err) {
    if (!(err instanceof FormulaError)) throw err;
    result = { ok: false, fn: null, error: err };
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, result);
  return result;
}

/**
 * The user variables an expression uses, in order of first appearance: every single letter that is not a
 * coordinate, a constant or a function name; a longer word of letters that is no function or constant is read
 * as a product of letters ("ab" = a·b), as the compiler does. Words with digits or "_" are left to the compiler
 * (it reports them as unknown). Works on half-typed text too.
 * 수식이 쓰는 사용자 변수 (처음 나온 순서): 좌표·상수·함수가 아닌 한 글자. 함수·상수가 아닌 여러 글자는 글자의 곱.
 * @param {string|string[]} exprs one expression or several sharing one variable list
 * @param {string[]|Record<string, number>} [coords]
 * @returns {string[]}
 */
const NAMES = Object.freeze([...Object.keys(FORMULA_FUNCTIONS), ...Object.keys(FORMULA_CONSTANTS)]);
/** A word that could still grow into a function / constant name (s → sin). / 함수 이름이 될 수 있는 앞부분 */
const namePrefix = (w) => NAMES.some((n) => n.length > w.length && n.startsWith(w));

export function detectFormulaVars(exprs, coords = CURVE_COORDS, { typing = false } = {}) {
  const cm = coordMap(coords);
  const out = [];
  const add = (c) => { if (isFormulaVarName(c, cm) && !out.includes(c)) out.push(c); };
  for (const expr of Array.isArray(exprs) ? exprs : [exprs]) {
    const src = String(expr ?? '');
    const re = /[A-Za-z_][A-Za-z0-9_]*/g;
    let m;
    while ((m = re.exec(src))) {
      const w = m[0].toLowerCase();
      if (own(FORMULA_FUNCTIONS, w) || own(FORMULA_CONSTANTS, w) || own(cm, w)) continue;
      // typing: the word at the very end may be the start of "sin", "pow" … — it waits for the next character
      // 입력 중: 끝에 있는 단어가 함수 이름의 앞부분이면 다음 글자를 기다림
      if (typing && m.index + m[0].length === src.trimEnd().length && namePrefix(w)) continue;
      if (!/^[a-z]+$/.test(w)) continue;
      for (const c of w) add(c);
    }
  }
  return out.slice(0, MAX_FORMULA_VARS);
}

/**
 * Keep a variable list in step with its expressions: a newly typed letter gets a variable with `defaults`
 * (its slider appears), the ones already there keep their value and range. `prune` (on commit) drops the
 * variables the expressions no longer use — while typing they stay, so a letter deleted and typed again keeps
 * its value. Returns a new array; the order is that of the list, new letters at the end.
 * 변수 목록을 수식과 맞춤: 새 글자 → 기본값으로 변수 추가(슬라이더), 기존 변수는 값·범위 유지. prune(확정 시)은 안 쓰는 변수 제거.
 */
export function syncFormulaVars(vars, exprs, { coords = CURVE_COORDS, prune = false, typing = false, defaults = { value: 1, min: -2, max: 2 } } = {}) {
  const used = detectFormulaVars(exprs, coords, { typing });
  const def = (name) => (typeof defaults === 'function' ? defaults(name) : defaults);
  // while typing, an unused variable still at its defaults goes at once (a passing letter: s, si … of "sin")
  // 입력 중: 기본값 그대로인 안 쓰는 변수는 바로 제거 (지나가는 글자)
  const untouched = (v) => { const d = def(v.name); return v.value === d.value && v.min === d.min && v.max === d.max; };
  const list = (Array.isArray(vars) ? vars : []).filter((v) => v && isFormulaVarName(v.name, coords));
  const kept = prune ? list.filter((v) => used.includes(v.name)) : typing ? list.filter((v) => used.includes(v.name) || !untouched(v)) : list;
  const have = new Set(kept.map((v) => v.name));
  const fresh = used.filter((n) => !have.has(n)).map((name) => {
    const d = def(name);
    return { name, value: d.value, min: d.min, max: d.max };
  });
  return [...kept, ...fresh].slice(0, MAX_FORMULA_VARS);
}

/** Same names in the same order. / 같은 이름·순서 */
export const sameFormulaVarNames = (a, b) => (a || []).map((v) => v.name).join(',') === (b || []).map((v) => v.name).join(',');
