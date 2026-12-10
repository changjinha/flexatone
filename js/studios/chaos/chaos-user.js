/**
 * Flexatone — studios/chaos/chaos-user.js
 * The Chaos user system: three typed equations ẋ, ẏ, ż (a flow, RK4) or x′, y′, z′ (a map) of x, y, z, t and the
 * variables found in them. Each definition is registered as a system of its own (id "usr…" from its content), so
 * its variables are ordinary system parameters: sliders, sweep, envelopes, bifurcation and the bake cache all work
 * as for the built-in systems. The document keeps the definition in doc.custom and the values in doc.params.
 * 카오스 사용자 시스템: 입력한 세 식 (흐름: ẋ ẏ ż, 사상: x′ y′ z′). 정의마다 내용에서 만든 id("usr…")로 시스템을
 * 등록하므로 변수는 보통의 시스템 파라미터 — 슬라이더·스윕·엔벨로프·분기도·베이킹 캐시가 그대로 작동.
 * 문서: 정의는 doc.custom, 값은 doc.params.
 *
 * Layer: studios (pure). No DOM, no audio. / DOM·오디오 없음
 */

import { clamp } from '../../core/math-utils.js';
import { compileFormula, syncFormulaVars, isFormulaVarName, FORMULA_FUNCTIONS, FORMULA_CONSTANTS, MAX_EXPR_LENGTH, MAX_FORMULA_VARS } from '../../core/formula.js';
import { registerChaosSystem, CHAOS_SYSTEMS } from './chaos-engine.js';

/** Coordinates of the equations (slots 0…3); variables follow. t = time (flow) or the step number (map). */
export const CHAOS_USER_COORDS = Object.freeze(['x', 'y', 'z', 't']);
export const CHAOS_USER_KINDS = Object.freeze(['flow', 'map']);
export const CHAOS_USER_KEYS = Object.freeze(['fx', 'fy', 'fz']);
/** Template system shown in the system list; choosing it makes the document's own user system. / 목록의 틀 */
export const CHAOS_USER_TEMPLATE = 'custom';
const ID_PREFIX = 'usr';
const VAR_DEFAULTS = Object.freeze({ value: 1, min: -10, max: 10 });
const LIMIT = 1e7; // a value past this is cut, so a blow-up stays finite / 폭주 제한

/** The Lorenz system written with a, b, c — a working start. / 시작용: a, b, c로 쓴 로렌츠 */
export function defaultChaosUser() {
  return {
    kind: 'flow',
    fx: 'a*(y - x)',
    fy: 'x*(b - z) - y',
    fz: 'x*y - c*z',
    vars: [{ name: 'a', value: 10, min: 0, max: 30 }, { name: 'b', value: 28, min: 0, max: 60 }, { name: 'c', value: 2.667, min: 0, max: 8 }],
    ic: [0.1, 0, 0],
  };
}

const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const numOr = (x, d) => (Number.isFinite(Number(x)) ? Number(x) : d);

/** Every field valid. / 정규화 */
export function normalizeChaosUser(raw) {
  const d = defaultChaosUser();
  const r = isObj(raw) ? raw : d;
  const out = { kind: CHAOS_USER_KINDS.includes(r.kind) ? r.kind : 'flow' };
  for (const k of CHAOS_USER_KEYS) out[k] = typeof r[k] === 'string' ? r[k].slice(0, MAX_EXPR_LENGTH) : (r === d ? d[k] : '0');
  out.vars = (Array.isArray(r.vars) ? r.vars : [])
    .filter((v) => v && isFormulaVarName(v.name, CHAOS_USER_COORDS))
    .slice(0, MAX_FORMULA_VARS)
    .map((v) => {
      const min = numOr(v.min, VAR_DEFAULTS.min);
      const max = numOr(v.max, min + 20) > min ? numOr(v.max, min + 20) : min + 1;
      return { name: v.name, value: clamp(numOr(v.value, VAR_DEFAULTS.value), min, max), min, max };
    });
  const ic = Array.isArray(r.ic) ? r.ic : d.ic;
  out.ic = [0, 1, 2].map((i) => clamp(numOr(ic[i], d.ic[i]), -1e4, 1e4));
  return out;
}

/** Variables in step with the three equations (prune: drop unused). / 세 식과 변수 맞춤 */
export function syncChaosUserVars(def, prune = false) {
  return syncFormulaVars(def?.vars, CHAOS_USER_KEYS.map((k) => def?.[k]), { coords: CHAOS_USER_COORDS, prune, typing: !prune, defaults: VAR_DEFAULTS });
}

/** Compile one equation (empty = 0). / 식 하나 컴파일 */
export function compileChaosUserEq(def, key) {
  const src = String(def?.[key] ?? '').trim();
  if (!src) return { ok: true, fn: () => 0, error: null };
  return compileFormula(src, (def?.vars || []).map((v) => v.name), CHAOS_USER_COORDS);
}

export const isChaosUserId = (id) => typeof id === 'string' && (id === CHAOS_USER_TEMPLATE || id.startsWith(ID_PREFIX));

function hashOf(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Written form of the equations. / 식의 표기 */
export function chaosUserEquation(def) {
  const names = def.kind === 'map' ? ["x′", "y′", "z′"] : ['ẋ', 'ẏ', 'ż'];
  return CHAOS_USER_KEYS.map((k, i) => `${names[i]} = ${String(def[k] ?? '').trim() || '0'}`).join(',  ');
}

const registered = []; // user ids in the order they were made (oldest are dropped past USER_CAP) / 등록 순서
const USER_CAP = 48;

function buildSystem(id, def, visible) {
  const eqs = CHAOS_USER_KEYS.map((k) => compileChaosUserEq(def, k));
  const fns = eqs.map((c) => (c.ok ? c.fn : null));
  const names = def.vars.map((v) => v.name);
  const scope = new Float64Array(4 + names.length);
  const fill = (s, p, t) => {
    scope[0] = s[0]; scope[1] = s[1]; scope[2] = s[2]; scope[3] = t;
    for (let i = 0; i < names.length; i++) scope[4 + i] = p[names[i]];
  };
  const val = (f) => { if (!f) return 0; const v = f(scope); return Number.isFinite(v) ? clamp(v, -LIMIT, LIMIT) : 0; };
  const evalInto = (out) => { const a = val(fns[0]); const b = val(fns[1]); const c = val(fns[2]); out[0] = a; out[1] = b; out[2] = c; return out; };
  const flow = def.kind !== 'map';
  return {
    id,
    name: { en: 'User function', ko: '사용자 함수' },
    family: 'user',
    user: true,
    hidden: !visible,
    userDef: def,
    kind: flow ? 'flow' : 'map',
    dim: 3,
    params: def.vars.map((v) => Object.freeze({ id: v.name, min: v.min, max: v.max, default: v.value, step: Math.max(1e-4, Number(((v.max - v.min) / 400).toPrecision(2))) })),
    ...(flow
      ? { deriv(s, p, t, out = new Float64Array(3)) { fill(s, p, t); return evalInto(out); } }
      : { step(s, p, n, out = new Float64Array(3)) { fill(s, p, n); return evalInto(out); } }),
    defaultIC: def.ic.slice(),
    scaleHint: 10,
    defaultView: 'xy',
    defaultMap: { pitch: 'x', gain: 'y', bright: flow ? 'speed' : 'z' },
    docDefaults: flow ? { dt: 0.005, transient: 20, simTime: 60 } : { transient: 200 },
    equation: chaosUserEquation(def),
  };
}

/**
 * Register (once) the system of a definition and return its id. Same content = same id, so an unchanged
 * definition keeps its bake cache. / 정의의 시스템을 (한 번) 등록하고 id 반환. 같은 내용 = 같은 id.
 */
export function ensureChaosUserSystem(raw) {
  const def = normalizeChaosUser(raw);
  const id = ID_PREFIX + hashOf(JSON.stringify([def.kind, def.fx, def.fy, def.fz, def.vars.map((v) => [v.name, v.min, v.max, v.value]), def.ic]));
  if (CHAOS_SYSTEMS.has(id)) return id;
  registerChaosSystem(buildSystem(id, def, false));
  registered.push(id);
  while (registered.length > USER_CAP) CHAOS_SYSTEMS.delete(registered.shift()); // a document using it registers it again
  return id;
}

/**
 * After an edit of doc.custom: the document moves to the system of the new definition; values of variables it
 * had are kept, new ones start at their value. / doc.custom 편집 뒤: 새 정의의 시스템으로, 있던 값은 유지.
 */
export function applyChaosUser(d) {
  d.custom = normalizeChaosUser(d.custom);
  d.system = ensureChaosUserSystem(d.custom);
  const keep = isObj(d.params) ? d.params : {};
  d.params = Object.fromEntries(d.custom.vars.map((v) => [v.name, Number.isFinite(Number(keep[v.name])) ? clamp(Number(keep[v.name]), v.min, v.max) : v.value]));
  if (d.sweep && !d.custom.vars.some((v) => v.name === d.sweep.param)) {
    const v0 = d.custom.vars[0];
    d.sweep = v0 ? { ...d.sweep, param: v0.name, from: v0.min, to: v0.max } : { ...d.sweep, on: false };
  }
  return d;
}

/**
 * The equations with the values put in. `textOf(name)` = the text for a variable (a number, a range …) or null to
 * leave the letter. / 값을 넣은 식. textOf(name) = 변수 자리에 들어갈 글 (null이면 글자 그대로)
 */
export function fillChaosUserEquation(def, textOf) {
  const sub = (expr) => String(expr ?? '').trim().replace(/[A-Za-z_][A-Za-z0-9_]*/g, (word, at, all) => {
    const w = word.toLowerCase();
    if (FORMULA_FUNCTIONS[w] || FORMULA_CONSTANTS[w] !== undefined || CHAOS_USER_COORDS.includes(w) || !/^[a-z]+$/.test(w)) return word;
    const glue = /[\d.)]/.test(all[at - 1] || '') ? '·' : '';
    const parts = w.split('').map((c) => textOf(c) ?? c);
    return glue + parts.join('·');
  }).replace(/\*\*/g, '^').replace(/\s*\*\s*/g, '·') || '0';
  const names = def.kind === 'map' ? ["x′", "y′", "z′"] : ['ẋ', 'ẏ', 'ż'];
  return CHAOS_USER_KEYS.map((k, i) => `${names[i]} = ${sub(def[k])}`).join(',  ');
}

// The template in the system list (its own family "User"). / 시스템 목록의 틀 (패밀리 "사용자")
registerChaosSystem(buildSystem(CHAOS_USER_TEMPLATE, normalizeChaosUser(defaultChaosUser()), true));
