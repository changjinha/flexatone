/**
 * Flexatone — modules/engine-traits.js
 * Properties of the curve engines and the rule that decides which engines a curve slot offers.
 * 곡선 엔진의 성질과, 곡선 슬롯이 어떤 엔진을 내놓을지 정하는 규칙.
 *
 * Every studio used to keep its own hand-picked list of engines (6 … 13 of them). Now there is one list:
 * a slot (Tempo curve, Cloud curve, Space profile, Risset shape, Field guiding …) states what it NEEDS
 * (`require`) and what its panel can EDIT (`ui`), and the list follows. An engine that cannot be used stays
 * in the list, switched off, with the reason.
 * 예전에는 스튜디오마다 손으로 고른 엔진 목록(6~13개)을 따로 가졌다. 이제 목록은 하나: 슬롯이 필요한 성질
 * (`require`)과 패널이 편집할 수 있는 것(`ui`)을 밝히면 목록이 따라온다. 쓸 수 없는 엔진은 사유와 함께 꺼진 채 남는다.
 *
 * Properties are MEASURED on the curve (257 samples), never declared by hand:
 *   monotone  never goes back            bounded  stays inside 0 … 1
 *   starts    f(0) = 0                   arrives  f(1) = 1
 * 성질은 손으로 적지 않고 곡선을 표본화해 잰다: 단조, 유계(0…1), 시작 0, 도착 1.
 */

import { ENGINE_IDS, registerSelfCheck } from '../core/state.js';
import { t } from '../core/i18n.js';
import { PARAM_SCHEMAS, evaluateCurveObjectY, getEngineLabel } from './curve-engine.js';
import { TREMOLO_RATE_ENGINES } from '../core/tremolo-config.js';
import { createCurveOp, normalizeCurveOps, applyCurveOps, CURVE_OP_TYPES, evalLineTable, hasCurveOps } from '../core/curve-ops.js';

/** Family of each engine (the grouping shown in the lists). / 엔진 패밀리 */
export const ENGINE_FAMILY = Object.freeze({
  harmonic: 'ramp', expo: 'ramp', bezier: 'ramp', polynomial: 'ramp',
  damped: 'arrival', anticipation: 'arrival', bounce: 'arrival',
  chirp: 'osc', trig: 'osc',
  ratchet: 'step', plateau: 'step',
  flow: 'profile',
  line: 'source',
  formula: 'meta', custom: 'meta', morph: 'meta',
});
export const ENGINE_FAMILIES = Object.freeze(['ramp', 'arrival', 'osc', 'step', 'profile', 'source', 'meta']);
export const TRAIT_KEYS = Object.freeze(['monotone', 'bounded', 'starts', 'arrives']);

const TRAIT_N = 256;
const EPS = 2e-3;

/**
 * Measure a curve object as it is (parameters, operators, reverse / inverse included).
 * 곡선 객체를 있는 그대로 측정 (파라미터 · 연산자 · 반전 포함).
 * @returns {{ monotone: boolean, bounded: boolean, starts: boolean, arrives: boolean, min: number, max: number }}
 */
export function measureCurveTraits(obj) {
  let min = Infinity;
  let max = -Infinity;
  let up = true;
  let down = true;
  let prev = NaN;
  let first = 0;
  let last = 0;
  for (let i = 0; i <= TRAIT_N; i++) {
    const y = evaluateCurveObjectY(obj, i / TRAIT_N, { regions: false });
    if (i === 0) first = y;
    last = y;
    min = Math.min(min, y);
    max = Math.max(max, y);
    if (i > 0) { if (y < prev - 1e-6) up = false; if (y > prev + 1e-6) down = false; }
    prev = y;
  }
  return { monotone: up || down, bounded: min >= -EPS && max <= 1 + EPS, starts: Math.abs(first) <= EPS, arrives: Math.abs(last - 1) <= EPS, min, max };
}

const defaultTraits = new Map();
/** Properties of an engine with its default parameters (cached). / 기본 파라미터에서의 성질 */
export function engineTraits(id) {
  if (!defaultTraits.has(id)) defaultTraits.set(id, Object.freeze(measureCurveTraits({ engine: id, reverse: false, inverse: false })));
  return defaultTraits.get(id);
}

/** Schema entry types an engine needs an editor for. / 엔진이 필요로 하는 편집기 종류 */
export const engineUiTypes = (id) => [...new Set((PARAM_SCHEMAS[id] || []).map((s) => s.type))];

/** Editors the shared slot (ui/curve-slot.js) draws by itself. / 공용 슬롯이 스스로 그리는 편집기 */
export const SLOT_UI = Object.freeze(['range', 'toggle', 'select', 'formula', 'points', 'line']);

/**
 * Curve slots of the app. `require` = properties the consumer needs; `ui` = extra editors its own panel has
 * (on top of SLOT_UI); `fallback` = engine used for an unknown id.
 * 앱의 곡선 슬롯. require = 소비자가 필요로 하는 성질, ui = 그 패널이 따로 가진 편집기, fallback = 알 수 없는 id일 때.
 */
export const CURVE_SLOTS = Object.freeze({
  'glissando.voice': { ui: ['spline', 'nodes'], require: {}, fallback: 'harmonic' },
  'glissando.generator': { ui: [], require: {}, fallback: 'harmonic', exclude: ['line'] }, // a generator has no line picker / 생성기에는 선 고르기가 없음
  // any module's parameter sent to the Curve Engine (ui/curve-target.js); drawn points are edited in its envelope window
  // 곡선 엔진으로 보낸 모듈 파라미터 — 그린 점은 엔벨로프 창에서 편집
  'curve.place': { ui: ['spline'], require: {}, fallback: 'harmonic', exclude: ['line'] },
  'glissando.perVoice': { ui: [], require: {}, fallback: 'harmonic', exclude: ['line'] }, // a setting over the generated voices (Advanced · per voice) / 생성 보이스에 걸친 설정
  // drawn points (custom) are edited in the Tempo panel's envelope window / 그린 점은 템포 패널의 엔벨로프 창에서 편집
  'tempo.curve': { ui: ['spline'], require: {}, prefer: { bounded: true }, fallback: 'expo' },
  'cloud.curve': { ui: ['spline'], require: {}, fallback: 'custom' },
  'field.guiding': { ui: [], require: {}, fallback: 'harmonic' },
  'space.profile': { ui: [], require: {}, fallback: 'harmonic' },
  'risset.shape': { ui: [], require: {}, fallback: 'harmonic' },
  // the sweep easing has no parameter editor: an engine is used with its default parameters, limited to 0 … 1
  // 스윕 이징에는 파라미터 편집기가 없음: 엔진을 기본 파라미터로 쓰고 0 … 1로 제한
  'tremolo.rate': { ui: [], require: {}, fallback: 'harmonic', exclude: ['line'] },
});

const UI_REASON = { spline: 'slot.na.spline', nodes: 'slot.na.nodes' };

/**
 * Every engine for a slot, usable or not. `ok: false` carries the reason (i18n key).
 * 슬롯의 모든 엔진 (쓸 수 있든 없든). ok: false면 사유(i18n 키) 포함.
 * @returns {{ id: string, family: string, ok: boolean, reasonKey: string|null }[]}
 */
export function slotEngines(slot) {
  const def = typeof slot === 'string' ? CURVE_SLOTS[slot] : slot;
  const can = new Set([...SLOT_UI, ...(def?.ui || [])]);
  return ENGINE_IDS.map((id) => {
    const family = ENGINE_FAMILY[id] || 'meta';
    if ((def?.exclude || []).includes(id)) return { id, family, ok: false, reasonKey: 'slot.na.here' };
    const missing = engineUiTypes(id).find((tp) => !can.has(tp));
    if (missing) return { id, family, ok: false, reasonKey: UI_REASON[missing] || 'slot.na.editor' };
    const tr = engineTraits(id);
    const lack = TRAIT_KEYS.find((k) => def?.require?.[k] && !tr[k]);
    if (lack) return { id, family, ok: false, reasonKey: `slot.na.${lack}` };
    return { id, family, ok: true, reasonKey: null };
  });
}

/** Ids a slot accepts (for document normalisers). / 슬롯이 받는 엔진 id (문서 정규화용) */
export const slotEngineIds = (slot) => slotEngines(slot).filter((e) => e.ok).map((e) => e.id);

/** Is the id usable in the slot? / 슬롯에서 쓸 수 있는 id인가 */
export const slotAccepts = (slot, id) => slotEngines(slot).some((e) => e.ok && e.id === id);

/**
 * Check the curve as it is now against the slot: properties it must have (`require`) and ones the slot
 * works best with (`prefer`). → list of { key, hard } that are not met.
 * 지금의 곡선을 슬롯과 대조: 반드시 필요한 성질(require)과 권장 성질(prefer) 중 충족하지 못한 것.
 */
export function curveSlotIssues(slot, obj, traits = null) {
  const def = typeof slot === 'string' ? CURVE_SLOTS[slot] : slot;
  if (!def || !obj) return [];
  const tr = traits || measureCurveTraits(obj);
  const out = [];
  for (const k of TRAIT_KEYS) {
    if (def.require?.[k] && !tr[k]) out.push({ key: k, hard: true });
    else if (def.prefer?.[k] && !tr[k]) out.push({ key: k, hard: false });
  }
  return out;
}

/** Options for an engine list: [id, label, { disabled, title, family }]. / 엔진 목록 옵션 */
export function slotEngineOptions(slot, { short = false } = {}) {
  return slotEngines(slot).map((e) => [e.id, getEngineLabel(e.id, { short }), { disabled: !e.ok, title: e.ok ? '' : t(e.reasonKey), family: e.family }]);
}

// ==========================================================================
// Self-checks / 자가진단
// ==========================================================================

registerSelfCheck('engine traits: every engine has a family; measured properties', (a) => {
  for (const id of ENGINE_IDS) a.ok(ENGINE_FAMILIES.includes(ENGINE_FAMILY[id]), `family ${id}`);
  a.ok(engineTraits('harmonic').monotone && engineTraits('harmonic').bounded, 'harmonic: monotone, bounded');
  a.ok(engineTraits('expo').monotone && engineTraits('expo').arrives, 'expo: monotone, arrives');
  a.ok(!engineTraits('bounce').monotone, 'bounce goes back');
  a.ok(!engineTraits('damped').bounded, 'damped overshoots');
  a.ok(engineTraits('ratchet').monotone, 'ratchet: steps never go back');
  for (const id of ENGINE_IDS) {
    if (id === 'morph') continue;
    const tr = engineTraits(id);
    a.ok(Number.isFinite(tr.min) && Number.isFinite(tr.max), `finite ${id}`);
    a.ok(tr.starts && tr.arrives, `default ${id} runs 0 → 1`);
  }
}, { group: 'engine' });

registerSelfCheck('curve slots: one list, filtered by need', (a) => {
  for (const [name, def] of Object.entries(CURVE_SLOTS)) {
    const list = slotEngines(name);
    a.equal(list.length, ENGINE_IDS.length, `${name}: every engine is listed`);
    a.ok(slotAccepts(name, def.fallback), `${name}: fallback usable`);
    for (const e of list) a.ok(e.ok || !!e.reasonKey, `${name}/${e.id}: a refusal has a reason`);
    // engines that only need sliders / toggles / selects are offered everywhere / 슬라이더류만 필요한 엔진은 어디서나
    for (const id of ['harmonic', 'damped', 'anticipation', 'ratchet', 'chirp', 'bounce', 'bezier', 'plateau', 'expo', 'trig', 'flow', 'formula', 'polynomial']) a.ok(slotAccepts(name, id), `${name} offers ${id}`);
    if (name !== 'glissando.voice') a.ok(!slotAccepts(name, 'morph'), `${name}: morph needs the node editor`);
  }
  a.ok(slotAccepts('cloud.curve', 'custom') && slotAccepts('tempo.curve', 'custom') && !slotAccepts('field.guiding', 'custom'), 'custom only where a spline editor exists');
  a.equal(TREMOLO_RATE_ENGINES.join(), ['linear', ...slotEngineIds('tremolo.rate')].join(), 'tremolo sweep easing = linear + the shared list');
  a.ok(slotAccepts('tempo.curve', 'line') && !slotAccepts('glissando.generator', 'line') && !slotAccepts('tremolo.rate', 'line'), 'line where a picker exists');
  const need = { ui: [], require: { monotone: true, bounded: true } };
  a.ok(!slotEngines(need).find((e) => e.id === 'bounce').ok && slotEngines(need).find((e) => e.id === 'harmonic').ok, 'require filters by measured property');
  a.equal(slotEngines({ ui: [], require: { bounded: true } }).find((e) => e.id === 'damped').reasonKey, 'slot.na.bounded', 'reason names the property');
  const wild = { engine: 'damped', dampA: 1.5 };
  a.ok(curveSlotIssues('tempo.curve', wild).some((x) => x.key === 'bounded' && !x.hard), 'prefer → soft issue');
  a.equal(curveSlotIssues('tempo.curve', { engine: 'harmonic' }).length, 0, 'harmonic fits Tempo');
}, { group: 'engine' });

registerSelfCheck('curve operators: composition, order, bounds', (a) => {
  const base = (x) => x;
  const eng = (id, x) => evaluateCurveObjectY({ engine: id }, x);
  const run = (ops, x, f = base) => applyCurveOps(normalizeCurveOps(ops), f, x, eng);
  a.near(run([], 0.3), 0.3, 1e-12, 'empty chain = identity');
  a.near(run([{ type: 'warp', engine: 'expo', amount: 0 }], 0.3), 0.3, 1e-12, 'warp amount 0 = identity');
  a.near(run([{ type: 'warp', engine: 'expo', amount: 1 }], 0.3, (x) => x * x), eng('expo', 0.3) ** 2, 1e-9, 'warp = f∘g');
  a.near(run([{ type: 'repeat', n: 4, mode: 'loop' }], 0.125), 0.5, 1e-9, 'repeat loop');
  a.near(run([{ type: 'repeat', n: 4, mode: 'stairs' }], 0.625), 0.625, 1e-9, 'stairs of the identity = identity');
  a.near(run([{ type: 'repeat', n: 2, mode: 'pingpong' }], 0.75), 0.5, 1e-9, 'ping-pong comes back');
  a.near(run([{ type: 'repeat', n: 3, mode: 'loop' }], 1), 1, 1e-9, 'the last repeat arrives');
  a.near(run([{ type: 'quantize', steps: 4, amount: 1 }], 0.3), 0.25, 1e-9, 'quantize');
  a.near(run([{ type: 'quantize', steps: 4, amount: 0.5 }], 0.3), 0.275, 1e-9, 'quantize amount');
  a.near(run([{ type: 'wobble', amp: 0.2, freq: 4, taper: 1 }], 0), 0, 1e-9, 'wobble keeps the start');
  a.near(run([{ type: 'wobble', amp: 0.2, freq: 4, taper: 1 }], 1), 1, 1e-9, 'wobble keeps the end');
  a.near(run([{ type: 'smooth', width: 0.2 }], 0.5), 0.5, 1e-9, 'smoothing a straight line changes nothing inside');
  a.near(run([{ type: 'fold', mode: 'fold', lo: 0, hi: 1 }], 0.5, () => 1.3), 0.7, 1e-9, 'fold reflects');
  a.near(run([{ type: 'fold', mode: 'wrap', lo: 0, hi: 1 }], 0.5, () => 1.3), 0.3, 1e-9, 'wrap');
  a.near(run([{ type: 'fold', mode: 'clamp', lo: 0, hi: 1 }], 0.5, () => 1.3), 1, 1e-9, 'clamp');
  // order matters: quantize then wobble ≠ wobble then quantize / 순서가 결과를 바꾼다
  const q = { type: 'quantize', steps: 4, amount: 1 };
  const w = { type: 'wobble', amp: 0.2, freq: 3, taper: 0 };
  a.ok(Math.abs(run([q, w], 0.3) - run([w, q], 0.3)) > 1e-3, 'order of the list = order of application');
  a.near(run([{ ...q, on: false }], 0.3), 0.3, 1e-12, 'switched-off operator is skipped');
  a.equal(normalizeCurveOps([{ type: 'nope' }, ...Array.from({ length: 9 }, () => createCurveOp('smooth'))]).length, 6, 'unknown dropped, at most 6');
  for (const tp of CURVE_OP_TYPES) a.ok(Number.isFinite(run([createCurveOp(tp)], 0.37)), `finite ${tp}`);
  // inertia: starts on the curve, lags a jump, rings only when asked, and ends on the target / 관성: 지연 · 울림 · 수렴
  const jump = (x) => (x < 0.2 ? 0 : 1);
  const lag = { type: 'induct', tau: 0.05, ring: 0 };
  const rng = { type: 'induct', tau: 0.05, ring: 0.8 };
  a.near(run([lag], 0.1, jump), 0, 1e-12, 'before the jump: nothing');
  a.ok(run([lag], 0.22, jump) < 0.2, 'just after the jump: still far behind');
  a.near(run([lag], 1, jump), 1, 1e-3, 'in the end it arrives');
  let lagMax = 0;
  let ringMax = 0;
  for (let i = 0; i <= 100; i++) { lagMax = Math.max(lagMax, run([lag], i / 100, jump)); ringMax = Math.max(ringMax, run([rng], i / 100, jump)); }
  a.ok(lagMax <= 1 + 1e-6, `no ringing = never past the target (max ${lagMax.toFixed(4)})`);
  a.ok(ringMax > 1.3, `ringing overshoots (max ${ringMax.toFixed(3)})`);
  a.near(run([rng], 0.6, () => 0.37), 0.37, 1e-12, 'a constant stays as it is');
  // fractalize: ends and joins stay, d = 0 changes nothing, a straight line stays straight, depth 1 = one copy
  // 프랙탈화: 양 끝 · 이음점 유지, d = 0은 무변화, 직선은 직선, 깊이 1 = 사본 한 번
  const sq = (x) => x * x;
  const fz = (o) => ({ type: 'fractalize', copies: 2, scale: 0.6, depth: 8, sign: 'same', ...o });
  for (const x of [0, 0.5, 1]) a.near(run([fz()], x, sq), sq(x), 1e-12, `fractalize keeps the curve at ${x}`);
  for (const x of [0, 1 / 3, 2 / 3, 1]) a.near(run([fz({ copies: 3, sign: 'alternate' })], x, sq), sq(x), 1e-9, `three copies keep the join ${x.toFixed(2)}`);
  a.near(run([fz({ scale: 0 })], 0.37, sq), sq(0.37), 1e-12, 'fractalize d = 0 = the curve');
  a.near(run([fz()], 0.37), 0.37, 1e-12, 'a straight line has nothing to copy');
  a.near(run([fz({ depth: 1 })], 0.3, sq), sq(0.3) + 0.6 * (sq(0.6) - 0.6), 1e-12, 'depth 1 = one smaller copy of (F − chord)');
  a.near(run([fz({ depth: 2 })], 0.3, sq), sq(0.3) + 0.6 * (sq(0.6) - 0.6) + 0.36 * (sq(0.2) - 0.2), 1e-12, 'depth 2 = a copy inside the copy');
  a.near(run([fz({ depth: 1, sign: 'alternate' })], 0.8, sq), sq(0.8) - 0.6 * (sq(0.6) - 0.6), 1e-12, 'alternate: the second copy is turned over');
  // self-affine: G(t) − F(t) on the first half = d·(G − chord) of the whole, read twice as fast / 자기 아핀
  { const G = (x) => run([fz({ depth: 10 })], x, sq); const G9 = (x) => run([fz({ depth: 9 })], x, sq); a.near(G(0.21) - sq(0.21), 0.6 * (G9(0.42) - 0.42), 1e-12, 'self-affine'); }
  // roughness grows with d: total up-and-down path of the line / d가 클수록 거칠다
  const pathLen = (o) => { let s = 0; let p = run([fz(o)], 0, sq); for (let i = 1; i <= 512; i++) { const v = run([fz(o)], i / 512, sq); s += Math.abs(v - p); p = v; } return s; };
  a.ok(pathLen({ scale: 0.8 }) > pathLen({ scale: 0.3 }) * 2 && pathLen({ scale: 0.3 }) >= 1 - 1e-9, `rougher with a larger d (${pathLen({ scale: 0.3 }).toFixed(2)} → ${pathLen({ scale: 0.8 }).toFixed(2)})`);
  // through the curve engine: a fold makes an overshooting curve bounded / 접기로 유계가 된다
  const over = { engine: 'damped', dampA: 1.5 };
  a.ok(!measureCurveTraits(over).bounded, 'damped A = 1.5 leaves 0 … 1');
  a.ok(measureCurveTraits({ ...over, ops: [createCurveOp('fold')] }).bounded, 'with a fold it stays inside');
  a.ok(hasCurveOps({ ops: [createCurveOp('warp')] }) && !hasCurveOps({ ops: [{ ...createCurveOp('warp'), on: false }] }) && !hasCurveOps({}), 'hasCurveOps');
  a.near(evaluateCurveObjectY({ engine: 'harmonic', ops: [] }, 0.4), evaluateCurveObjectY({ engine: 'harmonic' }, 0.4), 1e-12, 'no operator = the engine');
}, { group: 'engine' });

registerSelfCheck('engine 16 Line: a stored line as a function', (a) => {
  const ys = [0.2, 1, 0, 0.6];
  a.near(evalLineTable(ys, 0, 'ends'), 0, 1e-12, 'ends: starts at 0');
  a.near(evalLineTable(ys, 1, 'ends'), 1, 1e-12, 'ends: arrives at 1');
  a.near(evalLineTable(ys, 1 / 3, 'range'), 1, 1e-12, 'range: the table itself');
  a.near(evalLineTable([0.5, 0.5], 0.3, 'ends'), 0.5, 1e-12, 'flat line: no rescale');
  a.near(evaluateCurveObjectY({ engine: 'line' }, 0.3), 0.3, 1e-12, 'no line yet = straight');
  a.near(evaluateCurveObjectY({ engine: 'line', lineY: ys, lineFit: 'range' }, 0.5), 0.5, 1e-9, 'through the curve engine');
  a.near(evaluateCurveObjectY({ engine: 'line', lineY: ys, lineFit: 'range', inverse: true }, 0.5), 0.5, 1e-9, 'inverse applies');
}, { group: 'engine' });
