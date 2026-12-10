/**
 * Flexatone — ui/pitch-ruler.js
 * Layer 4 (ui): the PITCH GRID OF THE VIEW — the grid chosen in the Discretize toolbox of the track on
 * screen (modules/pitch-grid.js spec, stored in instance.quant.pitch.grid), offered to everything that
 * marks or snaps the pitch axis: the monitors' pitch rulers and the Locate tool's Snap.
 * 계층 4 (ui): 뷰의 음고 격자 — 화면 트랙의 이산화 툴박스에서 고른 격자를 모니터 음고 눈금과 Locate 스냅이 함께 씀.
 *
 * The default grid (equal, 1 semitone, on a whole MIDI number) is what the monitors already draw, so
 * nothing extra is drawn and Snap rounds to semitones as before. Any other grid (quarter tones, a scale,
 * a harmonic series, a ratio lattice, custom ratios) is drawn as thin accent lines over the piano rows
 * and becomes what Snap pulls to. The grid is read whether or not Discretize itself is switched on.
 * 기본 격자(평균율 반음)는 이미 그려지는 것과 같으므로 추가로 그리지 않고 스냅도 기존대로. 그 밖의 격자는 얇은
 * 강조선으로 그리고 스냅이 그 격자로 끌어당김. 이산화 자체의 켜짐 여부와 무관하게 격자를 읽음.
 *
 * Imports: core/*, modules/pitch-grid.js, studios/registry.js.
 */

import { getFocusedInstance } from '../core/manager-state.js';
import { registerSelfCheck } from '../core/state.js';
import { sanitizePitchGrid, buildPitchGrid, nearestGridPitch } from '../modules/pitch-grid.js';
import { gridOn } from './monitor-grid.js';
import { StudioRegistry } from '../studios/registry.js';

const isDefault = (g) => g.kind === 'equal' && Math.abs(g.step - 1) < 1e-9 && Math.abs(g.root - Math.round(g.root)) < 1e-9;

let memo = { key: '', out: null };

/** Grid of a spec for the view: { spec, pitches } or null when it is the default semitone grid. / 사양 → 뷰 격자 */
export function viewGridOf(specIn) {
  if (!specIn) return null;
  const key = JSON.stringify(specIn);
  if (memo.key !== key) {
    const spec = sanitizePitchGrid(specIn);
    memo = { key, out: isDefault(spec) ? null : { spec, pitches: buildPitchGrid(spec) } };
  }
  return memo.out;
}

/** The grid of the track on screen (`studio` = its studio id; default: the open studio), or null. / 화면 트랙의 격자 */
export function viewPitchGrid(studio = null) {
  let id = studio;
  try { id = id || StudioRegistry.resolveStudioId(); } catch { return null; }
  return viewGridOf(getFocusedInstance(id)?.quant?.pitch?.grid);
}

/** Snap an absolute pitch (MIDI): to the view grid, or to the nearest semitone. / 절대 음고 스냅 */
export function snapPitchToView(m, studio = null) {
  const g = viewPitchGrid(studio);
  return g ? nearestGridPitch(g.pitches, m) : Math.round(m);
}

/**
 * Snap a pitch MOVE (semitones): whole steps of an equal grid; any other grid has no constant step, so a
 * move keeps whole semitones (the interval of the line is kept). / 음고 이동 스냅: 균등 격자의 단계, 그 밖에는 반음
 */
export function snapIntervalToView(d, studio = null) {
  const g = viewPitchGrid(studio);
  if (g && g.spec.kind === 'equal') return Math.round(d / g.spec.step) * g.spec.step;
  return Math.round(d);
}

/**
 * Draw the view grid over a monitor's pitch axis (nothing for the default grid, or when the marks would be
 * closer than 3 px). `midiToY` maps MIDI → canvas y; x0 … x1 is the plot. / 모니터 음고 축 위에 격자 표시
 */
export function drawPitchGridMarks(ctx, { x0, x1, midiMin, midiMax, midiToY, studio = null, color = 'rgba(96, 132, 255, 0.42)' }) {
  const g = viewPitchGrid(studio);
  if (!g || !(midiMax > midiMin)) return 0;
  if (!gridOn(ctx, 'scale')) return 0; // ⊞ hidden on this monitor (ui/monitor-grid.js) / 이 모니터에서 숨김
  const ys = [];
  for (const m of g.pitches) { if (m < midiMin || m > midiMax) continue; ys.push(midiToY(m)); }
  if (ys.length < 1) return 0;
  const span = Math.abs(midiToY(midiMin) - midiToY(midiMax));
  if (ys.length > 1 && span / ys.length < 3) return 0; // too dense to read / 너무 촘촘하면 생략
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 3]);
  ctx.beginPath();
  for (const y of ys) { const yy = Math.round(y) + 0.5; ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); }
  ctx.stroke();
  ctx.restore();
  return ys.length;
}

registerSelfCheck('Pitch ruler: the default grid adds nothing; another grid is what Snap pulls to', (a) => {
  a.ok(viewGridOf({ kind: 'equal', root: 60, step: 1 }) === null, 'semitone grid = the rows already drawn');
  a.ok(viewGridOf(null) === null, 'no track = no extra grid');
  const q = viewGridOf({ kind: 'equal', root: 60, step: 0.5 });
  a.near(nearestGridPitch(q.pitches, 61.3), 61.5, 1e-9, 'quarter-tone grid');
  const h = viewGridOf({ kind: 'harmonic', root: 36, from: 1, to: 16 });
  a.near(nearestGridPitch(h.pitches, 67), 36 + 12 * Math.log2(6), 1e-9, 'harmonic series: the 6th partial of C2 is nearest to G4');
}, { group: 'ui' });
