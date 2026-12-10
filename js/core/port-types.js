/**
 * Flexatone — core/port-types.js
 * Layer 0 (core, pure): the TYPE of a value a Signal flow port sends or receives (core/signal-flow.js ports).
 * Every value is described by five fields, so two ports can be checked before they are connected:
 *   domain    the axes it is a function of: 't' time, 'pitch', 'partial' (harmonic number), 'x' 'y' 'z' space.
 *             [] = a constant. A field changing in time = ['x','y','t'].
 *   value     how many numbers per point: 1 scalar, 2 / 3 vector, 0 nothing (points / category)
 *   kind      'function' (a value everywhere on the domain) · 'points' (a set of points on it: events, grid points)
 *             · 'category' (a choice: scale, mode, system)
 *   topology  how values combine: 'R' plain numbers · 'S1' on a circle (phase, wraps at 1) · 'density' ≥ 0, sums
 *             to 1 · 'map' a change of coordinates (composed, not added)
 *   count     'one' · 'voices' (one per voice; the number of voices may change in time)
 * Optional `unit` ('midi' 'gain' 'hz' 's' 'cents' …) is only for display and for a scale step in the check.
 * The named PRESETS (P C A E F T …) are the common combinations; a port stores the full descriptor.
 * 계층 0 (순수): 시그널 플로우 포트가 주고받는 값의 형식. 정의역 축 · 값 차원 · 종류 · 위상 · 개수 (+ 단위).
 * 두 포트를 잇기 전에 호환성을 검사 (portCompat): 바로 연결 / 변환 단계가 필요 / 불가.
 *
 * Imports core/state.js (self-check). No DOM, no audio.
 */

import { registerSelfCheck } from './state.js';

export const AXES = Object.freeze(['t', 'pitch', 'partial', 'x', 'y', 'z']);
export const KINDS = Object.freeze(['function', 'points', 'category']);
export const TOPOLOGIES = Object.freeze(['R', 'S1', 'density', 'map']);
export const COUNTS = Object.freeze(['one', 'voices']);

const T = (domain, value, kind = 'function', topology = 'R', count = 'one', unit = '') => Object.freeze({ domain: Object.freeze(domain), value, kind, topology, count, unit });

/** Common combinations. / 자주 쓰는 조합 */
export const PORT_PRESETS = Object.freeze({
  C: T(['t'], 1), //                                  control curve: one number over time / 제어 곡선
  P: T(['t'], 1, 'function', 'R', 'voices', 'midi'), // pitch lines, one per voice / 음고 선
  A: T(['t'], 1, 'function', 'R', 'voices', 'gain'), // level per voice / 보이스별 볼륨
  E: T(['t'], 0, 'points'), //                         events: points in time / 이벤트
  phase: T(['t'], 1, 'function', 'S1'), //             a phase over time (wraps) / 위상
  pos: T(['t'], 3), //                                 a position over time (x, y, z) / 위치
  F: T(['x', 'y'], 2), //                              a 2-D vector field / 2D 벡터장
  Ft: T(['x', 'y', 't'], 2), //                        a vector field changing in time / 시간에 따라 변하는 장
  T: T(['partial'], 1), //                             timbre: strength per harmonic / 음색
  dist: T(['pitch'], 1, 'function', 'density'), //     a distribution over pitch / 음고 분포
  grid: T(['pitch'], 0, 'points'), //                  points on the pitch axis (a scale / grid) / 음고 격자
  warp: T(['t', 'pitch'], 2, 'function', 'map'), //    a change of (time, pitch) coordinates / 좌표 변형
  cat: T([], 0, 'category'), //                        a choice / 범주
});
export const PRESET_NAMES = Object.freeze(Object.keys(PORT_PRESETS));
export const DEFAULT_PORT_TYPE = PORT_PRESETS.C;

/** A descriptor with every field valid (a preset name is accepted). / 형식 정규화 (프리셋 이름도 허용) */
export function normalizePortType(raw) {
  if (typeof raw === 'string') return PORT_PRESETS[raw] ? { ...PORT_PRESETS[raw], domain: [...PORT_PRESETS[raw].domain] } : normalizePortType(null);
  const r = raw && typeof raw === 'object' ? raw : DEFAULT_PORT_TYPE;
  const domain = [...new Set((Array.isArray(r.domain) ? r.domain : DEFAULT_PORT_TYPE.domain).filter((a) => AXES.includes(a)))];
  domain.sort((a, b) => AXES.indexOf(a) - AXES.indexOf(b));
  const kind = KINDS.includes(r.kind) ? r.kind : 'function';
  const value = kind === 'function' ? Math.max(1, Math.min(3, Math.round(Number(r.value) || 1))) : 0;
  return {
    domain: kind === 'category' ? [] : domain,
    value,
    kind,
    topology: kind === 'function' && TOPOLOGIES.includes(r.topology) ? r.topology : 'R',
    count: COUNTS.includes(r.count) ? r.count : 'one',
    unit: typeof r.unit === 'string' ? r.unit.slice(0, 12) : '',
  };
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The preset a descriptor is, or '' (a combination of its own). / 이 형식이 어느 프리셋인지 */
export function presetOf(type) {
  const t = normalizePortType(type);
  return PRESET_NAMES.find((n) => {
    const p = PORT_PRESETS[n];
    return same(p.domain, t.domain) && p.value === t.value && p.kind === t.kind && p.topology === t.topology && p.count === t.count && p.unit === t.unit;
  }) || '';
}

/** Short text: "t→ℝ¹ ×voices", "x·y→ℝ²", "t: points", "S¹". / 짧은 표기 */
export function portTypeText(type) {
  const t = normalizePortType(type);
  const dom = t.domain.length ? t.domain.join('·') : 'const';
  const val = t.kind === 'points' ? 'points' : t.kind === 'category' ? 'category'
    : t.topology === 'S1' ? 'S¹' : t.topology === 'density' ? 'density' : t.topology === 'map' ? `map ℝ${t.value}` : `ℝ${t.value === 1 ? '' : t.value}`;
  return `${t.kind === 'category' ? '' : `${dom}→`}${val}${t.count === 'voices' ? ' ×voices' : ''}${t.unit ? ` [${t.unit}]` : ''}`;
}

/**
 * Can an outlet of type `out` feed an inlet of type `inp`? / 출력 → 입력 호환성
 * @returns {{ ok: boolean, steps: string[], reason?: string }}
 *   ok false = impossible (reason); ok with steps = connectable after those conversions, in order:
 *   'map-axes' (the domains differ: choose how the axes correspond) · 'sample' (fewer axes: read at a point / a line)
 *   · 'extend' (more axes: hold the value along the new ones) · 'to-function' (points → impulse / step count)
 *   · 'to-points' (function → its crossings / peaks) · 'pick' (vector → one component) · 'spread' (scalar → vector)
 *   · 'reduce' (voices → one: mix) · 'pair' (one → voices: the same for each) · 'unwrap' (S¹ → ℝ) · 'wrap' (ℝ → S¹)
 *   · 'normalize' (ℝ → density) · 'scale' (the units differ)
 */
export function portCompat(outIn, inIn) {
  const o = normalizePortType(outIn);
  const i = normalizePortType(inIn);
  if ((o.kind === 'category') !== (i.kind === 'category')) return { ok: false, steps: [], reason: 'category' };
  if (o.kind === 'category') return { ok: true, steps: [] };
  if ((o.topology === 'map') !== (i.topology === 'map')) return { ok: false, steps: [], reason: 'map' };
  const steps = [];
  if (!same(o.domain, i.domain)) {
    const oSet = new Set(o.domain);
    const iSet = new Set(i.domain);
    const sub = i.domain.every((a) => oSet.has(a));
    const sup = o.domain.every((a) => iSet.has(a));
    if (sub) steps.push('sample'); else if (sup) steps.push('extend'); else steps.push('map-axes');
  }
  if (o.kind !== i.kind) steps.push(i.kind === 'points' ? 'to-points' : 'to-function');
  if (o.kind === 'function' && i.kind === 'function' && o.value !== i.value) steps.push(o.value > i.value ? 'pick' : 'spread');
  if (o.count !== i.count) steps.push(o.count === 'voices' ? 'reduce' : 'pair');
  if (o.kind === 'function' && i.kind === 'function' && o.topology !== i.topology && i.topology !== 'map') {
    if (o.topology === 'S1') steps.push('unwrap');
    if (i.topology === 'S1') steps.push('wrap');
    if (i.topology === 'density') steps.push('normalize');
  }
  if (o.unit && i.unit && o.unit !== i.unit) steps.push('scale');
  return { ok: true, steps };
}

registerSelfCheck('Port types: descriptors, presets, compatibility', (a) => {
  a.equal(presetOf('P'), 'P', 'a preset name normalizes to itself');
  a.equal(presetOf({ domain: ['t'], value: 1 }), 'C', 'a plain time function = C');
  a.equal(normalizePortType({ domain: ['y', 'x', 'q'], value: 9 }).domain.join(), 'x,y', 'axes sorted, unknown dropped');
  a.equal(normalizePortType({ kind: 'points', value: 3 }).value, 0, 'points carry no value');
  a.equal(portCompat('C', 'C').steps.length, 0, 'C → C direct');
  a.equal(portCompat('P', 'C').steps.join(), 'reduce', 'voices → one: reduce');
  a.equal(portCompat('C', 'A').steps.join(), 'pair', 'one → voices: pair');
  a.equal(portCompat('E', 'C').steps.join(), 'to-function', 'events → curve');
  a.equal(portCompat('phase', 'C').steps.join(), 'unwrap', 'phase → plain curve: unwrap');
  a.equal(portCompat('Ft', 'F').steps.join(), 'sample', 'field in time → field: sample');
  a.equal(portCompat('C', 'dist').steps.join(), 'map-axes,normalize', 'time curve → pitch distribution');
  a.equal(portCompat('pos', 'C').steps.join(), 'pick', 'position → one coordinate');
  a.equal(portCompat('cat', 'C').ok, false, 'a category feeds only a category');
  a.equal(portCompat('warp', 'F').ok, false, 'a map feeds only a map');
  a.equal(portTypeText('P'), 't→ℝ ×voices [midi]', 'short text');
}, { group: 'state' });
