/**
 * Flexatone — modules/pitch-grid.js
 * Layer 1 (modules, pure): definitions of a PITCH GRID — the set of pitches a line can be drawn to. One
 * definition is shared by everything that needs "the marks on the pitch axis": the discretization operator
 * (modules/discretize.js), Snap, the pitch rulers of the monitors, Grid Studio's pixelate. The grid need not
 * be uniform: it can be a scale, a harmonic series or a lattice of frequency ratios.
 * 계층 1 (순수): 음고 격자 정의 — 선이 끌려갈 수 있는 음고들의 집합. 이산화 연산자, Snap, 모니터의 음고 눈금,
 * 그리드 스튜디오의 픽셀화가 같은 정의를 씀. 균일할 필요 없음: 음계, 배음렬, 주파수 비율 격자 가능.
 *
 * Spec (plain data, safe to store in a document) / 사양 (문서에 저장 가능한 평범한 데이터)
 *   { kind: 'equal',    root, step }                 every `step` semitones from `root` (1 = semitone, 0.5 = quarter tone)
 *   { kind: 'scale',    root, degrees: [0, 2, 4, …], period }   degrees (semitones) repeated every `period` (12)
 *   { kind: 'harmonic', root, from, to }             partials from…to of the fundamental `root` (not periodic)
 *   { kind: 'ratio',    root, generators: [3/2, 5/4], steps, period }
 *                                                    every product of the generators with exponents −steps…steps,
 *                                                    folded into one `period` (12 = octave) and repeated
 *   { kind: 'custom',   root, ratios: [1, 9/8, …], period }     the listed ratios above `root`, repeated every period
 * `root` is a MIDI number (may be fractional). Pitches are MIDI numbers throughout.
 *
 * Imports core/* only. No DOM, no audio.
 */

import { clamp } from '../core/math-utils.js';
import { registerSelfCheck } from '../core/state.js';

export const PITCH_GRID_KINDS = Object.freeze(['equal', 'scale', 'harmonic', 'ratio', 'custom']);
export const GRID_MIN = -24;
export const GRID_MAX = 144;
const MAX_POINTS = 4096;
const MAX_CLASSES = 128;

/** Named degree sets for kind 'scale' (semitones in one octave). / 음계 이름표 */
export const SCALES = Object.freeze({
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonic: [0, 2, 4, 7, 9],
  wholeTone: [0, 2, 4, 6, 8, 10],
  octatonic: [0, 2, 3, 5, 6, 8, 9, 11],
  fifths: [0, 7],
  octaves: [0],
});

const num = (x, d) => (Number.isFinite(Number(x)) ? Number(x) : d);

/** Equal division of the octave (N-TET): how many steps one octave may have. / 옥타브 등분 (N평균율) 범위 */
export const EDO_MIN = 1;
export const EDO_MAX = 72;
/** A valid steps-per-octave count (integer EDO_MIN…EDO_MAX). / 옥타브당 음 수 정규화 */
export const sanitizeEdo = (n, d = 12) => Math.round(clamp(num(n, d), EDO_MIN, EDO_MAX));
/** Nearest pitch of N-TET (N steps per octave, anchored on C / MIDI 0 + root). / N평균율의 가장 가까운 음 */
export function snapEdo(m, n = 12, root = 0) {
  const step = 12 / sanitizeEdo(n);
  return root + Math.round((m - root) / step) * step;
}
const ratioToSemis = (r) => 12 * Math.log2(r);

/** A spec with every field valid (unknown kinds → 'equal'). / 사양 정규화 */
export function sanitizePitchGrid(spec = {}) {
  const kind = PITCH_GRID_KINDS.includes(spec.kind) ? spec.kind : 'equal';
  const root = clamp(num(spec.root, 60), GRID_MIN, GRID_MAX);
  const period = clamp(num(spec.period, 12), 0.5, 48);
  if (kind === 'equal') return { kind, root, step: clamp(num(spec.step, 1), 0.05, 24) };
  if (kind === 'scale') {
    const src = Array.isArray(spec.degrees) ? spec.degrees : SCALES[spec.scale] || SCALES.major;
    const degrees = [...new Set(src.map((d) => ((num(d, 0) % period) + period) % period))].sort((a, b) => a - b).slice(0, MAX_CLASSES);
    return { kind, root, period, degrees: degrees.length ? degrees : [0] };
  }
  if (kind === 'harmonic') {
    const from = Math.round(clamp(num(spec.from, 1), 1, 256));
    return { kind, root, from, to: Math.round(clamp(num(spec.to, 32), from, 256)) };
  }
  if (kind === 'ratio') {
    const generators = (Array.isArray(spec.generators) ? spec.generators : [3 / 2, 5 / 4]).map((g) => num(g, 0)).filter((g) => g > 1 && g < 64).slice(0, 4);
    return { kind, root, period, generators: generators.length ? generators : [3 / 2], steps: Math.round(clamp(num(spec.steps, 2), 1, 6)) };
  }
  const ratios = (Array.isArray(spec.ratios) ? spec.ratios : [1]).map((r) => num(r, 0)).filter((r) => r > 0).slice(0, MAX_CLASSES);
  return { kind, root, period, ratios: ratios.length ? ratios : [1] };
}

/** Pitch classes (semitones above the root, inside one period) of a periodic grid; null for 'harmonic'. / 한 주기 안의 음고류 */
export function pitchGridClasses(specIn) {
  const s = sanitizePitchGrid(specIn);
  if (s.kind === 'harmonic') return null;
  if (s.kind === 'equal') return { period: s.step, classes: [0] };
  const fold = (x) => ((x % s.period) + s.period) % s.period;
  let raw;
  if (s.kind === 'scale') raw = s.degrees;
  else if (s.kind === 'custom') raw = s.ratios.map((r) => fold(ratioToSemis(r)));
  else {
    raw = [0];
    for (const g of s.generators) {
      const next = [];
      for (const base of raw) for (let k = -s.steps; k <= s.steps; k++) next.push(fold(base + k * ratioToSemis(g)));
      raw = next.slice(0, MAX_CLASSES * 8);
    }
  }
  const sorted = raw.map(fold).sort((a, b) => a - b);
  const classes = [];
  for (const c of sorted) if (!classes.length || c - classes[classes.length - 1] > 1e-6) classes.push(c);
  if (classes.length > 1 && s.period - classes[classes.length - 1] + classes[0] < 1e-6) classes.pop();
  return { period: s.period, classes: classes.slice(0, MAX_CLASSES) };
}

/** Every grid pitch inside [lo, hi], ascending (Float64Array). / [lo, hi] 안의 모든 격자 음고 (오름차순) */
export function buildPitchGrid(specIn, lo = GRID_MIN, hi = GRID_MAX) {
  const s = sanitizePitchGrid(specIn);
  const out = [];
  if (s.kind === 'harmonic') {
    for (let n = s.from; n <= s.to && out.length < MAX_POINTS; n++) {
      const m = s.root + ratioToSemis(n);
      if (m >= lo - 1e-9 && m <= hi + 1e-9) out.push(m);
    }
  } else {
    const { period, classes } = pitchGridClasses(s);
    const k0 = Math.floor((lo - s.root) / period) - 1;
    const k1 = Math.ceil((hi - s.root) / period) + 1;
    for (let k = k0; k <= k1 && out.length < MAX_POINTS; k++) {
      for (const c of classes) {
        const m = s.root + k * period + c;
        if (m >= lo - 1e-9 && m <= hi + 1e-9) out.push(m);
      }
    }
  }
  return Float64Array.from(out);
}

/** Index of the last grid point ≤ m (−1 when m is below the grid). / m 이하의 마지막 격자점 */
export function gridFloorIndex(grid, m) {
  let a = 0;
  let b = grid.length - 1;
  if (!grid.length || m < grid[0]) return -1;
  while (a < b) {
    const mid = (a + b + 1) >> 1;
    if (grid[mid] <= m) a = mid; else b = mid - 1;
  }
  return a;
}

/** The grid point nearest to m (m itself when the grid is empty). / 가장 가까운 격자점 */
export function nearestGridPitch(grid, m) {
  if (!grid.length) return m;
  const i = gridFloorIndex(grid, m);
  if (i < 0) return grid[0];
  if (i >= grid.length - 1) return grid[grid.length - 1];
  return m - grid[i] <= grid[i + 1] - m ? grid[i] : grid[i + 1];
}

registerSelfCheck('Pitch grid: equal, scale, harmonic series, ratio lattice, custom ratios', (a) => {
  const eq = buildPitchGrid({ kind: 'equal', root: 60, step: 0.5 }, 59, 61);
  a.equal(eq.length, 5, 'quarter tones 59…61');
  a.near(nearestGridPitch(eq, 60.2), 60, 1e-9, 'nearest quarter tone below');
  a.near(nearestGridPitch(eq, 60.3), 60.5, 1e-9, 'nearest quarter tone above');
  const maj = buildPitchGrid({ kind: 'scale', root: 62, scale: 'major' }, 62, 74);
  a.equal(Array.from(maj).join(','), '62,64,66,67,69,71,73,74', 'D major, one octave');
  const har = buildPitchGrid({ kind: 'harmonic', root: 36, from: 1, to: 8 });
  a.equal(har.length, 8, 'eight partials');
  a.near(har[1] - har[0], 12, 1e-9, '2nd partial = octave');
  a.near(har[2] - har[0], 12 * Math.log2(3), 1e-9, '3rd partial = octave + pure fifth');
  a.ok(har[7] - har[6] < har[1] - har[0], 'partials get closer upwards (not uniform)');
  const ji = pitchGridClasses({ kind: 'ratio', generators: [3 / 2, 5 / 4], steps: 1 });
  a.equal(ji.classes.length, 9, '3 × 3 lattice of fifths and thirds = 9 pitch classes');
  a.ok(ji.classes.some((c) => Math.abs(c - 12 * Math.log2(5 / 4)) < 1e-9), 'pure major third 5:4 is a point');
  a.ok(ji.classes.some((c) => Math.abs(c - 12 * Math.log2(3 / 2)) < 1e-9), 'pure fifth 3:2 is a point');
  a.ok(!ji.classes.some((c) => Math.abs(c - 4) < 1e-6), 'the tempered third (400 cents) is not');
  const cu = buildPitchGrid({ kind: 'custom', root: 60, ratios: [1, 9 / 8, 5 / 4, 3 / 2] }, 60, 72);
  a.equal(cu.length, 5, 'four ratios + the octave');
  a.near(gridFloorIndex(cu, 59), -1, 0, 'below the grid');
  a.equal(buildPitchGrid({ kind: 'nonsense' }, 60, 62).length, 3, 'unknown kind falls back to semitones');
  a.near(snapEdo(60.2, 24), 60, 1e-9, '24-TET: nearest quarter tone');
  a.near(snapEdo(60.1, 72), 60 + 1 / 6, 1e-9, '72-TET: sixth-tone step');
  a.equal(sanitizeEdo(500), 72, 'steps per octave capped at 72');
  a.near(buildPitchGrid({ kind: 'equal', root: 60, step: 12 / 72 }, 60, 72).length, 73, 1e-9, '72 equal steps per octave');
});
