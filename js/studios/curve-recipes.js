/**
 * studios/curve-recipes.js
 * Recipes: a function preset is not a frozen list of values but a short chain you can read and change —
 *   source (an engine, or a line made by a studio's law: a Lorenz orbit, a fractal coastline …)
 *   → operators (smooth, quantize, repeat, fold …)
 * A recipe fills any curve slot (Tempo, Cloud, Field, Space, Risset, Glissando). After that it is an ordinary
 * curve: every step stays editable in the slot. Your own chains are saved as recipes on this computer.
 * 레시피: 함수 프리셋은 굳은 값 목록이 아니라 읽고 고칠 수 있는 짧은 사슬 —
 *   원천(엔진, 또는 스튜디오의 법칙이 만든 선: 로렌츠 궤도, 프랙탈 해안선 …) → 연산자(스무딩 · 양자화 · 반복 · 접기 …)
 * 레시피는 어느 곡선 슬롯에나 들어가며, 넣은 뒤에는 보통의 곡선이라 모든 단계를 슬롯에서 고칠 수 있다.
 * 직접 만든 사슬은 이 컴퓨터에 레시피로 저장된다.
 */

import { clamp, roundTo, deepClone } from '../core/math-utils.js';
import { getLang, t } from '../core/i18n.js';
import { createDefaultCurveParams, createDefaultVoice, registerSelfCheck } from '../core/state.js';
import { PARAM_SCHEMAS, evaluateCurveObjectY, getEngineLabel } from '../modules/curve-engine.js';
import { slotAccepts, measureCurveTraits } from '../modules/engine-traits.js';
import { normalizeCurveOps, normalizeLineY, CURVE_OP_TYPES, LINE_SAMPLES } from '../core/curve-ops.js';
import { clipStudioLines, resolveClipParams } from '../audio/studio-clips.js';
import { lineToTrajectory, trajectoryMidiAt } from './trajectory-link.js';
import { createDefaultChaosParams, applyChaosPreset } from './chaos-studio.js';
import { applyPresetTo as applyFractalPreset } from './fractal-studio.js';
import { createDefaultFractalParams } from './fractal/fractal-engine.js';

const D = createDefaultCurveParams();
const EXTRA_KEYS = { formula: ['formulaExpr', 'formulaVars', 'formulaNorm'], polynomial: ['polyPoints'], custom: ['customPoints'], line: ['lineY', 'lineRef', 'lineFit', 'lineFollow'] };
const op = (type, extra = {}) => ({ type, on: true, ...extra });

export const RECIPE_FAMILIES = Object.freeze(['shape', 'law', 'mine']);

/**
 * Built-in recipes. `curve` = engine + the parameters that differ from the defaults + operators.
 * `source` = a studio preset whose first line becomes the function (engine 16, a stored copy).
 * 내장 레시피. curve = 엔진 + 기본값과 다른 파라미터 + 연산자, source = 첫 선이 함수가 되는 스튜디오 프리셋.
 */
export const BUILTIN_RECIPES = Object.freeze([
  { id: 'stairsS', family: 'shape', name: ['S-curve in 8 steps', 'S자 8단 계단'], curve: { engine: 'harmonic', ops: [op('quantize', { steps: 8, amount: 1 })] } },
  { id: 'softSteps', family: 'shape', name: ['Soft steps', '부드러운 계단'], curve: { engine: 'ratchet', ratN: 6, ratSig: 0.15, ops: [op('smooth', { width: 0.06 })] } },
  { id: 'shiverGlide', family: 'shape', name: ['Glide with a shiver', '떨리는 글라이드'], curve: { engine: 'expo', expMode: 'log', expK: 3, ops: [op('wobble', { amp: 0.05, freq: 9, taper: 1.5 })] } },
  { id: 'lateRush', family: 'shape', name: ['Late rush (S-curve read through an exponential)', '늦은 돌진 (S자를 지수 함수로 읽기)'], curve: { engine: 'harmonic', ops: [op('warp', { engine: 'expo', amount: 1 })] } },
  { id: 'thereAndBack', family: 'shape', name: ['There and back', '갔다가 돌아오기'], curve: { engine: 'harmonic', ops: [op('repeat', { n: 2, mode: 'pingpong' })] } },
  { id: 'bounceStairs', family: 'shape', name: ['Three bouncing landings', '세 번 튀어 오르는 계단'], curve: { engine: 'bounce', bounceN: 3, ops: [op('repeat', { n: 3, mode: 'stairs' })] } },
  { id: 'springInside', family: 'shape', name: ['Wild spring kept inside 0…1', '0…1 안에 가둔 거친 스프링'], curve: { engine: 'damped', dampA: 1.2, dampN: 6, dampK: 2, ops: [op('fold', { mode: 'fold', lo: 0, hi: 1 })] } },
  { id: 'heavySteps', family: 'shape', name: ['Steps with inertia (each landing rings)', '관성이 있는 계단 (착지마다 울림)'], curve: { engine: 'ratchet', ratN: 5, ratSig: 0.05, ops: [op('induct', { tau: 0.02, ring: 0.6 })] } },
  { id: 'roughGlide', family: 'shape', name: ['Rough glide (S-curve made fractal)', '거친 글라이드 (프랙탈화한 S자)'], curve: { engine: 'harmonic', ops: [op('fractalize', { copies: 2, scale: 0.55, depth: 8, sign: 'same' })] } },
  { id: 'zigzagClimb', family: 'shape', name: ['Zigzag climb (alternating copies, kept inside 0…1)', '지그재그 오르기 (번갈아 뒤집힌 사본, 0…1 안)'], curve: { engine: 'expo', expMode: 'log', expK: 3, ops: [op('fractalize', { copies: 3, scale: 0.5, depth: 6, sign: 'alternate' }), op('fold', { mode: 'fold', lo: 0, hi: 1 })] } },
  { id: 'steppedSiren', family: 'shape', name: ['Stepped siren', '계단 사이렌'], curve: { engine: 'trig', trigFn: 'sin', trigX0: 0, trigX1: 4.5, trigNorm: true, ops: [op('quantize', { steps: 6, amount: 0.85 })] } },
  { id: 'lorenzDrift', family: 'law', name: ['Lorenz orbit, smoothed', '로렌츠 궤도 (스무딩)'], source: { studio: 'chaos', preset: 'butterfly', name: ['Lorenz orbit', '로렌츠 궤도'] }, curve: { lineFit: 'range', ops: [op('smooth', { width: 0.03 })] } },
  { id: 'lorenzSteps', family: 'law', name: ['Lorenz orbit in 12 steps', '로렌츠 궤도 12단'], source: { studio: 'chaos', preset: 'butterfly', name: ['Lorenz orbit', '로렌츠 궤도'] }, curve: { lineFit: 'range', ops: [op('quantize', { steps: 12, amount: 1 })] } },
  { id: 'rosslerSpiral', family: 'law', name: ['Rössler spiral', '뢰슬러 나선'], source: { studio: 'chaos', preset: 'twoScrolls', name: ['Rössler orbit', '뢰슬러 궤도'] }, curve: { lineFit: 'range' } },
  { id: 'coastline', family: 'law', name: ['Fractal coastline (rough)', '프랙탈 해안선 (거친)'], source: { studio: 'fractal', preset: 'coastline', name: ['Fractal coastline', '프랙탈 해안선'] }, curve: { lineFit: 'range' } },
  { id: 'slowDrift', family: 'law', name: ['Fractal drift (smooth)', '프랙탈 표류 (부드러운)'], source: { studio: 'fractal', preset: 'smoothDrift', name: ['Fractal drift', '프랙탈 표류'] }, curve: { lineFit: 'range' } },
  { id: 'devilsStair', family: 'law', name: ["Devil's staircase (Cantor)", '악마의 계단 (칸토어)'], source: { studio: 'fractal', preset: 'devilsStair', name: ["Devil's staircase", '악마의 계단'] }, curve: { lineFit: 'ends' } },
  { id: 'oneCycle', family: 'law', name: ['Settling onto one cycle (Van der Pol)', '하나의 궤도로 자리 잡기 (판데르폴)'], source: { studio: 'chaos', preset: 'limitCycle', name: ['Van der Pol orbit', '판데르폴 궤도'] }, curve: { lineFit: 'range' } },
  { id: 'fallingInStep', family: 'law', name: ['Falling into step (Kuramoto)', '발 맞추기 (구라모토)'], source: { studio: 'chaos', preset: 'syncOnset', name: ['Kuramoto gap', '구라모토 위상차'] }, curve: { lineFit: 'ends' } },
  { id: 'preyCycles', family: 'law', name: ['Predator–prey cycles', '포식자–피식자 순환'], source: { studio: 'chaos', preset: 'predatorPrey', name: ['Prey population', '피식자 수'] }, curve: { lineFit: 'range' } },
  { id: 'weierstrassLine', family: 'law', name: ['Weierstrass (nowhere smooth), softened', '바이어슈트라스 (어디서도 매끄럽지 않음), 누그러뜨림'], source: { studio: 'fractal', preset: 'weierstrass', name: ['Weierstrass function', '바이어슈트라스 함수'] }, curve: { lineFit: 'range', ops: [op('smooth', { width: 0.01 })] } },
  { id: 'neuronSpikes', family: 'law', name: ['Neuron waking up (spikes)', '깨어나는 뉴런 (스파이크)'], source: { studio: 'chaos', preset: 'neuronOnset', name: ['Neuron voltage', '뉴런 막전위'] }, curve: { lineFit: 'range' } },
  { id: 'quakeStrain', family: 'law', name: ['Earthquake strain (slow rise, sudden drops)', '지진 변형 (느린 상승, 갑작스러운 하강)'], source: { studio: 'chaos', preset: 'earthquakes', name: ['Fault strain', '단층 변형'] }, curve: { lineFit: 'range' } },
  { id: 'poleFlips', family: 'law', name: ['Pole reversals (dynamo)', '극성 역전 (발전기)'], source: { studio: 'chaos', preset: 'poleReversals', name: ['Dynamo current', '발전기 전류'] }, curve: { lineFit: 'range', ops: [op('smooth', { width: 0.01 })] } },
]);

const recipeName = (r) => (Array.isArray(r.name) ? r.name[getLang() === 'ko' ? 1 : 0] : String(r.name || r.id));
export { recipeName };

// ==========================================================================
// Lines made by a studio's law / 스튜디오의 법칙이 만든 선
// ==========================================================================

const PRESET_DOCS = {
  chaos: (id) => applyChaosPreset(createDefaultChaosParams(), id),
  fractal: (id) => applyFractalPreset(createDefaultFractalParams(), id),
};
const sourceCache = new Map();

/** Sample table of the first line of a studio preset (lowest = 0, highest = 1), or null. / 스튜디오 프리셋 첫 선의 표본 표 */
export function recipeSourceLine(source) {
  const key = `${source?.studio}|${source?.preset}`;
  if (sourceCache.has(key)) return sourceCache.get(key);
  let ys = null;
  try {
    const doc = PRESET_DOCS[source.studio]?.(source.preset);
    const lines = doc ? clipStudioLines(source.studio, resolveClipParams(source.studio, doc)) || [] : [];
    const line = lines.find((l) => Array.isArray(l?.pts) && l.pts.length >= 2);
    const traj = line ? lineToTrajectory(line) : null;
    if (traj) {
      const span = traj.midiHi - traj.midiLo;
      ys = [];
      for (let i = 0; i <= LINE_SAMPLES; i++) ys.push(span > 1e-6 ? roundTo(clamp((trajectoryMidiAt(traj, i / LINE_SAMPLES) - traj.midiLo) / span, 0, 1), 5) : 0.5);
    }
  } catch (err) {
    console.error('[Flexatone] recipe source failed:', source, err);
    ys = null;
  }
  sourceCache.set(key, ys);
  return ys;
}

// ==========================================================================
// Apply / read / save / 적용 · 읽기 · 저장
// ==========================================================================

/** Engine a recipe ends up with. / 레시피가 쓰는 엔진 */
export const recipeEngine = (r) => (r.source ? 'line' : r.curve?.engine || 'harmonic');

/** Can the slot take this recipe? / 슬롯이 이 레시피를 받을 수 있는가 */
export const recipeFits = (slot, r) => slotAccepts(slot, recipeEngine(r));

/**
 * Write a recipe into a curve object (in place). Keys of the place itself (range, ids …) are kept;
 * engine, its parameters, operators and reverse / inverse are replaced. Returns false when the source
 * line could not be made.
 * 레시피를 곡선 객체에 기록. 자리 고유의 키는 유지하고 엔진 · 파라미터 · 연산자 · 반전을 바꿈.
 */
export function applyRecipe(curve, r) {
  const engine = recipeEngine(r);
  const body = r.curve || {};
  if (r.source) {
    const ys = recipeSourceLine(r.source);
    if (!ys) return false;
    curve.lineY = ys.slice();
    curve.lineRef = { recipe: r.id, name: Array.isArray(r.source.name) ? r.source.name[getLang() === 'ko' ? 1 : 0] : recipeName(r) }; // no studio: a fixed copy, nothing to follow / 고정 사본
    curve.lineFollow = false;
  }
  curve.engine = engine;
  if ('lastNonCustomEngine' in curve && engine !== 'custom') curve.lastNonCustomEngine = engine;
  for (const s of PARAM_SCHEMAS[engine] || []) {
    if (s.key in D) curve[s.key] = deepClone(D[s.key]);
    else if ('default' in s) curve[s.key] = s.default;
  }
  for (const k of EXTRA_KEYS[engine] || []) if (k in D) curve[k] = deepClone(D[k]);
  for (const [k, v] of Object.entries(body)) if (k !== 'engine' && k !== 'ops') curve[k] = deepClone(v);
  curve.reverse = !!body.reverse;
  curve.inverse = !!body.inverse;
  const ops = normalizeCurveOps(body.ops);
  if (ops.length) curve.ops = ops; else delete curve.ops;
  return true;
}

/** The recipe of a curve as it is now: only what defines the function. / 지금 곡선의 레시피 (함수를 정하는 것만) */
export function recipeFromCurve(curve, name) {
  const engine = curve.engine;
  const body = { engine, reverse: !!curve.reverse, inverse: !!curve.inverse };
  for (const s of PARAM_SCHEMAS[engine] || []) if (curve[s.key] !== undefined && s.type !== 'line') body[s.key] = deepClone(curve[s.key]);
  for (const k of EXTRA_KEYS[engine] || []) if (curve[k] !== undefined) body[k] = deepClone(curve[k]);
  if (engine === 'line') body.lineFollow = false; // a saved recipe keeps the copy it has / 저장된 레시피는 사본 유지
  const ops = normalizeCurveOps(curve.ops);
  if (ops.length) body.ops = ops;
  return { id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, family: 'mine', name: String(name || '').trim().slice(0, 60) || 'Recipe', curve: body };
}

const fmt = (v) => String(roundTo(Number(v) || 0, 2));
const OP_BRIEF = {
  warp: (o) => getEngineLabel(o.engine, { short: true }).replace(/^[^\w가-힣]*\d+\s*/, ''),
  repeat: (o) => `×${o.n}`,
  wobble: (o) => `${fmt(o.freq)}`,
  quantize: (o) => `${o.steps}`,
  smooth: (o) => fmt(o.width),
  fold: (o) => `${fmt(o.lo)}…${fmt(o.hi)}`,
  induct: (o) => fmt(o.tau),
  fractalize: (o) => `×${o.copies} d ${fmt(o.scale)}`,
};

/** The chain as steps of text: [source, operator, operator …]. / 사슬을 글로: [원천, 연산자, …] */
export function describeCurveSteps(curve) {
  if (!curve) return [];
  const src = curve.engine === 'line' && curve.lineRef?.name ? curve.lineRef.name : getEngineLabel(curve.engine);
  const steps = [src];
  if (curve.reverse) steps.push(t('recipe.step.reverse'));
  for (const o of Array.isArray(curve.ops) ? curve.ops : []) {
    if (!o || o.on === false || !CURVE_OP_TYPES.includes(o.type)) continue;
    steps.push(`${t(`curveOp.type.${o.type}`).replace(/\s*\(.*\)$/, '')} ${OP_BRIEF[o.type](o)}`);
  }
  if (curve.inverse) steps.push(t('recipe.step.inverse'));
  return steps;
}

// --- your own recipes (this computer) / 직접 만든 레시피 (이 컴퓨터) -------------------------------------

const STORE_KEY = 'flexatone.curveRecipes.v1';
const MAX_USER = 64;

function cleanUser(raw) {
  if (!raw || typeof raw !== 'object' || !raw.curve || typeof raw.curve !== 'object' || typeof raw.curve.engine !== 'string') return null;
  const curve = deepClone(raw.curve);
  if (curve.ops !== undefined) curve.ops = normalizeCurveOps(curve.ops);
  if (curve.lineY !== undefined) { const ys = normalizeLineY(curve.lineY); if (!ys) return null; curve.lineY = ys; }
  return { id: typeof raw.id === 'string' && raw.id ? raw.id : `u_${Math.random().toString(36).slice(2, 9)}`, family: 'mine', name: String(raw.name || 'Recipe').slice(0, 60), curve };
}

/** Your saved recipes. / 저장한 레시피 */
export function listUserRecipes() {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(STORE_KEY) || '[]');
    return (Array.isArray(raw) ? raw : []).map(cleanUser).filter(Boolean).slice(0, MAX_USER);
  } catch {
    return [];
  }
}

function writeUser(list) {
  try { globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(list.slice(0, MAX_USER))); return true; } catch { return false; }
}

/** Save the curve as a recipe under `name` (a recipe of the same name is replaced). / 같은 이름은 교체 */
export function saveUserRecipe(curve, name) {
  const r = recipeFromCurve(curve, name);
  const list = listUserRecipes().filter((x) => x.name !== r.name);
  list.unshift(r);
  return writeUser(list) ? r : null;
}

export function deleteUserRecipe(id) {
  return writeUser(listUserRecipes().filter((x) => x.id !== id));
}

/** Built-in + your own, with `fits` for the slot. / 내장 + 직접 만든 것, 슬롯 적합 여부 포함 */
export function listRecipes(slot) {
  return [...BUILTIN_RECIPES, ...listUserRecipes()].map((r) => ({ ...r, fits: recipeFits(slot, r) }));
}

export const findRecipe = (id) => [...BUILTIN_RECIPES, ...listUserRecipes()].find((r) => r.id === id) || null;

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

registerSelfCheck('curve recipes: every built-in applies and stays finite', (a) => {
  a.equal(new Set(BUILTIN_RECIPES.map((r) => r.id)).size, BUILTIN_RECIPES.length, 'unique ids');
  for (const r of BUILTIN_RECIPES) {
    a.ok(RECIPE_FAMILIES.includes(r.family) && recipeName(r), `${r.id}: family and name`);
    const c = { engine: 'harmonic', reverse: true, inverse: false, lo: 3, hi: 9 };
    a.ok(applyRecipe(c, r), `${r.id}: applies`);
    a.equal(c.engine, recipeEngine(r), `${r.id}: engine`);
    a.ok(c.lo === 3 && c.hi === 9, `${r.id}: keys of the place are kept`);
    a.ok(!c.reverse, `${r.id}: reverse reset`);
    const tr = measureCurveTraits(c);
    a.ok(Number.isFinite(tr.min) && Number.isFinite(tr.max) && tr.max - tr.min > 0.05, `${r.id}: finite and not flat (${tr.min} … ${tr.max})`);
    if (r.source) a.ok(c.lineY.length === LINE_SAMPLES + 1 && !c.lineRef.studio && c.lineFollow === false, `${r.id}: a fixed copy of the line`);
    a.ok(describeCurveSteps(c).length === 1 + (c.ops || []).length, `${r.id}: one step per source / operator`);
    a.ok(recipeFits('tempo.curve', r), `${r.id}: fits a slot with the shared editor`);
  }
  const spring = {}; applyRecipe(spring, BUILTIN_RECIPES.find((r) => r.id === 'springInside'));
  a.ok(measureCurveTraits(spring).bounded, 'springInside is bounded');
  const stair = {}; applyRecipe(stair, BUILTIN_RECIPES.find((r) => r.id === 'devilsStair'));
  a.ok(measureCurveTraits(stair).monotone, "the devil's staircase never goes back");
  a.ok(!recipeFits('glissando.generator', BUILTIN_RECIPES.find((r) => r.source)), 'a law recipe needs a place that takes a line');
}, { group: 'engine' });

registerSelfCheck('curve recipes: save → apply gives the same function', (a) => {
  const src = { engine: 'damped', dampA: 0.9, dampN: 3, reverse: true, lo: 1, ops: [{ type: 'quantize', steps: 5, amount: 0.5, on: true }, { type: 'smooth', width: 0.1, on: false }] };
  const r = recipeFromCurve(src, '  my chain  ');
  a.equal(r.name, 'my chain', 'name trimmed');
  a.ok(!('lo' in r.curve), 'keys of the place are not part of the recipe');
  const dst = { engine: 'harmonic', lo: 7 };
  applyRecipe(dst, r);
  for (const x of [0, 0.13, 0.5, 0.77, 1]) a.near(evaluateCurveObjectY(dst, x), evaluateCurveObjectY(src, x), 1e-9, `same value at ${x}`);
  a.equal(dst.lo, 7, 'the place keeps its own range');
  a.equal(dst.ops.length, 2, 'switched-off operators are kept in the recipe');
  a.equal(describeCurveSteps(dst).length, 3, 'steps: source, reverse, one active operator');
  a.equal(cleanUser({ name: 'x' }), null, 'a broken stored recipe is dropped');
  a.equal(cleanUser({ name: 'x', curve: { engine: 'line', lineY: ['a', 1] } }), null, 'a broken line table is dropped');
}, { group: 'engine' });

registerSelfCheck('curve recipes: on a Glissando voice only the curve changes (timbre, pitch, gain … stay)', (a) => {
  const CURVE_KEYS = new Set(['engine', 'lastNonCustomEngine', 'reverse', 'inverse', 'ops', ...Object.keys(D), ...Object.values(EXTRA_KEYS).flat()]);
  for (const r of BUILTIN_RECIPES) {
    const v = createDefaultVoice(0, { timbreMode: 'func', timbre: { sine: 0, tri: 0, saw: 1, sqr: 0, rich: 0 }, baseGain: 0.4 });
    const before = JSON.parse(JSON.stringify(v));
    applyRecipe(v, r);
    const changed = Object.keys({ ...before, ...v }).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(v[k]));
    a.ok(changed.every((k) => CURVE_KEYS.has(k)), `${r.id}: only curve keys change (${changed.filter((k) => !CURVE_KEYS.has(k)).join(', ') || 'ok'})`);
  }
}, { group: 'engine' });
