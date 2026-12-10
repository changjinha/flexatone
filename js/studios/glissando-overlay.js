/**
 * Flexatone — studios/glissando-overlay.js
 * Layer 2 (studios): analysis drawn over the Glissando monitor (piano-roll view) —
 *   density   where the voices crowd: a soft map of how many lines pass each pitch at each moment
 *   interval  between the two selected voices: the distance in semitones along the time they sound together,
 *             with a mark wherever they pass a unison, a fifth or an octave
 *   beats     how fast two close voices beat against each other (Hz), shown while they are within a whole tone
 * 글리산도 모니터 위의 분석 표시: 밀도 지도, 선택한 두 보이스 사이의 음정 (유니즌 · 5도 · 옥타브 통과 표시), 맥놀이 빠르기.
 */

import { getVoiceEnd } from '../core/state.js';
import { midiToFreq } from '../core/units.js';
import { voiceMidiAtSec } from './glissando-transforms.js';

/** Intervals worth a mark, in semitones. / 표시할 음정 (반음) */
export const INTERVAL_MARKS = Object.freeze([[0, 'unison'], [7, 'P5'], [12, '8ve'], [19, '8ve+P5'], [24, '2×8ve']]);
const BEAT_RANGE = 2; // semitones / 반음

/**
 * Interval between two voices along the time they overlap. → { t0, t1, samples: [{ t, a, b, d }], marks: [{ t, m, label }] }
 * (d = b − a in semitones; a mark is where |d| passes a marked interval). null when they never sound together.
 * 두 보이스가 겹치는 시간 동안의 음정. 겹치지 않으면 null.
 */
export function intervalTrack(va, vb, steps = 96) {
  const t0 = Math.max(va.startTime, vb.startTime);
  const t1 = Math.min(getVoiceEnd(va), getVoiceEnd(vb));
  if (!(t1 - t0 > 1e-3)) return null;
  const samples = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + ((t1 - t0) * i) / steps;
    const a = voiceMidiAtSec(va, t);
    const b = voiceMidiAtSec(vb, t);
    if (a === null || b === null) continue;
    samples.push({ t, a, b, d: b - a });
  }
  const marks = [];
  for (let i = 1; i < samples.length; i++) {
    const p = samples[i - 1];
    const q = samples[i];
    for (const [iv, label] of INTERVAL_MARKS) {
      for (const target of iv === 0 ? [0] : [iv, -iv]) {
        const x = p.d - target;
        const y = q.d - target;
        if (x === 0 || x * y < 0) {
          const k = x === 0 ? 0 : x / (x - y);
          marks.push({ t: p.t + k * (q.t - p.t), m: p.a + k * (q.a - p.a), m2: p.b + k * (q.b - p.b), label });
        }
      }
    }
  }
  return { t0, t1, samples, marks };
}

/** Beat rate (Hz) of two pitches. / 두 음고의 맥놀이 빠르기 */
export const beatHz = (a, b) => Math.abs(midiToFreq(a) - midiToFreq(b));

/**
 * Voices per cell of a time × pitch grid over the view. → { cols, rows, counts: Uint16Array, max }
 * 보기 영역의 시간 × 음고 격자 칸마다의 보이스 수.
 */
export function densityGrid(voices, tMin, tMax, mLo, mHi, cols = 64, rows = 48) {
  const counts = new Uint16Array(cols * rows);
  let max = 0;
  const span = mHi - mLo || 1;
  for (let c = 0; c < cols; c++) {
    const t = tMin + ((c + 0.5) / cols) * (tMax - tMin);
    for (const v of voices) {
      const m = voiceMidiAtSec(v, t);
      if (m === null) continue;
      const r = Math.floor(((m - mLo) / span) * rows);
      if (r < 0 || r >= rows) continue;
      const n = ++counts[c * rows + r];
      if (n > max) max = n;
    }
  }
  return { cols, rows, counts, max };
}

/**
 * Draw what `show` asks for. `view` is the studio view of the monitor (timeToX, midiToY, m).
 * show가 켠 것을 그림. view = 모니터의 스튜디오 뷰.
 */
export function drawGlissandoAnalysis(ctx, view, show, state) {
  if (!show || !view?.m || view.viewMode !== 'piano') return;
  const { m } = view;
  const voices = state?.voices || [];
  if (!voices.length) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(m.plotX, m.plotY, m.plotW, m.plotH);
  ctx.clip();

  if (show.density && voices.length > 1 && typeof m.yToVal === 'function' && typeof m.xToTime === 'function') {
    const tMin = m.xToTime(m.plotX);
    const tMax = m.xToTime(m.plotX + m.plotW);
    const mHi = m.yToVal(m.plotY);
    const mLo = m.yToVal(m.plotY + m.plotH);
    const g = densityGrid(voices, tMin, tMax, mLo, mHi);
    if (g.max > 1) {
      const cw = m.plotW / g.cols;
      const rh = m.plotH / g.rows;
      for (let c = 0; c < g.cols; c++) {
        for (let r = 0; r < g.rows; r++) {
          const n = g.counts[c * g.rows + r];
          if (n < 2) continue; // one line is not a crowd / 선 하나는 밀집이 아님
          ctx.fillStyle = `rgba(250, 204, 21, ${(0.05 + 0.3 * ((n - 1) / (g.max - 1 || 1))).toFixed(3)})`;
          ctx.fillRect(m.plotX + c * cw, m.plotY + (g.rows - 1 - r) * rh, cw + 0.5, rh + 0.5);
        }
      }
    }
  }

  const sel = (state.selectedVoiceIds || []).map((id) => voices.find((v) => v.id === id)).filter(Boolean);
  if ((show.interval || show.beats) && sel.length === 2) {
    const tr = intervalTrack(sel[0], sel[1]);
    if (tr) {
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textBaseline = 'middle';
      let lastX = -Infinity;
      for (const s of tr.samples) {
        const x = view.timeToX(s.t);
        if (x - lastX < 46) continue;
        lastX = x;
        const ya = view.midiToY(s.a);
        const yb = view.midiToY(s.b);
        if (show.interval) {
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath(); ctx.moveTo(x, ya); ctx.lineTo(x, yb); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
          ctx.fillText(`${Math.abs(s.d).toFixed(1)}`, x + 3, (ya + yb) / 2);
        }
        if (show.beats && Math.abs(s.d) < BEAT_RANGE && Math.abs(s.d) > 1e-3) {
          const hz = beatHz(s.a, s.b);
          ctx.fillStyle = 'rgba(251, 146, 60, 0.95)';
          ctx.fillText(`${hz < 10 ? hz.toFixed(1) : Math.round(hz)} Hz`, x + 3, Math.max(ya, yb) + 10); // below the pair; the interval marks sit above / 쌍의 아래 (음정 표시는 위)
        }
      }
      if (show.interval) {
        for (const mk of tr.marks) {
          const x = view.timeToX(mk.t);
          const y = view.midiToY(mk.m);
          const y2 = view.midiToY(mk.m2);
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.95)';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.stroke();
          if (Math.abs(y2 - y) > 2) { ctx.beginPath(); ctx.arc(x, y2, 4, 0, 2 * Math.PI); ctx.stroke(); }
          ctx.fillStyle = 'rgba(52, 211, 153, 0.95)';
          ctx.fillText(mk.label, x + 7, Math.min(y, y2) - 9);
        }
      }
    }
  }
  ctx.restore();
}
